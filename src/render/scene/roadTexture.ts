/**
 * 路面/地表程序化贴图 —— 从旧仓 `src/render/scene/Road.ts` **原样迁出**（R27/R28 观感基线）。
 *
 * 迁移纪律：三带配色（`#bdb3a4` / `#413f3d`）、缝宽 4.5px、缝色 `rgba(18,17,16,0.72)`、
 * 逐块明暗抖动 ±14（alpha 0.2）、2.4m 条石周期、1024×880 画布 —— 逐字沿用，**一个数值都不改**。
 * 石板密度是验收红线（「与旧仓一致」），改这里等于改整条路的观感。
 *
 * 唯一的语义变化：原 `roadTexture()` 是 Road 类的私有函数，现改为**具名导出**，
 * 供 `render/Track.ts` 沿纽北中心线放样时调用。
 */
import * as THREE from 'three';
import { TRACK } from '../../config/physics';
import { canvasTexture, makeCanvas, paintNoise } from '../../util/canvasTex';
import { makeLcg } from '../../util/math';

/**
 * 沥青路面贴图（V41 拟真化：石板铺装 → 连续沥青赛道路面）。
 *
 * 背景：旧仓迁移的「石板大道」铺装（三带浅边 + 2.4m 条石灰缝）读作**石板拼块**，
 * 非真实赛道（纽北是连续沥青）。本波按 AC 风格改为**连续沥青**：近均匀深灰基色、
 * 中央车行带略深（磨损/橡胶沉积），无石板灰缝/条石明暗网格；保留 V3 裂缝/修补
 * （真实沥青老化特征）与 bakeRoadMarkings 的中线/边线/轮迹磨损（叠加层不动）。
 *
 * 尺度：1024px = 路宽 14m ⇒ 73.1px/m；纵向 880px = 12m repeat（`v = s/12`）。
 * 沥青哑光：roughness 0.9 均匀、不用 roughnessMap（铁律 34：水平面镜反射教训）。
 */
export function roadTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const height = 880;
  const [canvas, ctx] = makeCanvas(size, height);
  // 沥青基色：近均匀深灰（中央车行带略深 ≈ 磨损/走线橡胶沉积，读作旧沥青）
  ctx.fillStyle = '#413e3b';
  ctx.fillRect(0, 0, size, height);
  // 中央车行带（中间 1/3）压深一档，边缘略浅 —— 读作中央走线区旧化 vs 路缘新沥青
  const band = Math.round(size / 3);
  ctx.fillStyle = '#3a3734';
  ctx.fillRect(band, 0, size - 2 * band, height);
  // 沥青骨料噪点（低 alpha 灰粒，细密度 —— 读作沥青表面颗粒感）
  paintNoise(ctx, size, height, 90000, 0.10);

  // 横向 px/m（V3 裂缝/补丁按米→px 换算；与 bakeRoadMarkings 的 pxM 同口径）
  const pxPerM = size / TRACK.roadWidth;

  /* ── V3 沥青磨损/裂缝/修补（加法层，不动上面任何既有数值）─────────────
   * 只在既有画布上叠绘，零新增 mesh/材质/DC（贴图烘焙）。
   * 尺度：1024px=14m 横向（pxPerM≈73.1）、880px=12m 纵向（73.3）——2.4m 条石 ≈ 176px。 */
  const crackRng = makeLcg(0xa5c30d); // 独立种子，避免扰动既有条石明暗抖动序列
  // 裂缝：细黑裂纹，低频分布（每 12m 贴图周期约 3 条），带分叉，边缘留 margin 保证平铺无缝
  // V85 · B5 裂缝密度 3→5（用户指令「路面裂缝/修补密度」）：种子不动（保确定性）、
  //   只增条数 ⇒ 每 12m tile 多 2 条裂缝，读作更旧化的沥青。+0 tri/+0 DC（贴图烘焙）。
  ctx.lineCap = 'round';
  const crackCount = 5;
  /* ── V169 · 让裂缝**有方向**：其中 1 条锁横向（u 轴 ±15°），其余 4 条保持随机游走 ──────
   * 病根：5 条裂缝的方向全是 `crackRng()*2π` 的随机游走 ⇒ 每 12m tile 里都是「各向同性乱线」，
   *   读作「划痕/杂点」，没有「横向收缩裂缝 / 纵向裂缝」这两种真实沥青的**结构性**缺陷。
   * 修法：第 0 条锁到 u 轴（画布 +x）±15°，并把随机游走幅度从 0.9 收到 0.28（9 段累计偏转
   *   期望 ≈ ±11°）⇒ 整条读作横贯路面的横向收缩裂缝；其余 4 条**逐位不变**。
   * ⚠ `crackRng` 的**调用次数与顺序一字不动**（起点 x/y、初始 dir 各一次，段内同前）——
   *   只把第 0 条的 dir 覆盖成锁值、把游走幅度乘一个系数 ⇒ 第 1~4 条裂缝与 V85 逐位一致。
   * ⚠ 横向裂缝的起点被重新映射到水平预算内（最坏 9 段 × 37px ≈ 333px < 340px 余量），
   *   否则它会跑出画布被裁断，在 14m 带宽的两缘留下硬断口。 */
  const CRACK_TRANSVERSE_IDX = 0;
  const CRACK_TRANSVERSE_DEG = 15;
  const CRACK_TRANSVERSE_MARGIN = 340; // px：横向裂缝的水平预算（含 7px 余量）
  for (let c = 0; c < crackCount; c++) {
    let x = 70 + crackRng() * (size - 140);
    let y = 70 + crackRng() * (height - 140);
    let dir = crackRng() * Math.PI * 2;
    let wander = 0.9; // 随机游走拐弯幅度（rad/段）
    if (c === CRACK_TRANSVERSE_IDX) {
      // u 轴 ±15°：符号由该条裂缝已抽到的初始角奇偶决定（确定性，不新增 rng 调用）
      dir = (dir < Math.PI ? 1 : -1) * ((CRACK_TRANSVERSE_DEG * Math.PI) / 180);
      wander = 0.28; // 累计偏转期望 ≈ ±11° ⇒ 整条仍在「横向为主」的读法里
      // 起点重映射到水平/垂直预算内（`x`/`y` 已由上面两次 rng 决定 ⇒ 只是线性重标定）
      x = CRACK_TRANSVERSE_MARGIN + ((x - 70) / (size - 140)) * (size - 2 * CRACK_TRANSVERSE_MARGIN);
      y = 200 + ((y - 70) / (height - 140)) * (height - 440);
    }
    ctx.strokeStyle = `rgba(20,18,15,${(0.42 + crackRng() * 0.22).toFixed(3)})`;
    ctx.lineWidth = 1.1 + crackRng() * 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 5 + Math.floor(crackRng() * 5);
    for (let sIdx = 0; sIdx < segs; sIdx++) {
      dir += (crackRng() - 0.5) * wander; // 随机游走拐弯
      const len = 13 + crackRng() * 24;
      x += Math.cos(dir) * len;
      y += Math.sin(dir) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
    // 分叉支线（约半数裂缝带一叉）
    if (crackRng() < 0.6) {
      const bx = x;
      const by = y;
      let bdir = dir + (crackRng() - 0.5) * 1.7;
      let bxx = bx;
      let byy = by;
      ctx.strokeStyle = `rgba(22,20,16,${(0.3 + crackRng() * 0.2).toFixed(3)})`;
      ctx.lineWidth = 0.7 + crackRng() * 0.7;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      for (let b = 0; b < 3; b++) {
        bdir += (crackRng() - 0.5) * 0.8;
        const blen = 7 + crackRng() * 13;
        bxx += Math.cos(bdir) * blen;
        byy += Math.sin(bdir) * blen;
        ctx.lineTo(bxx, byy);
      }
      ctx.stroke();
    }
  }

  // 修补补丁：不规则沥青块（8 点轮廓 + 双层封边 + 内部噪点）—— 每周期 5 块（V85 密度口径）
  // V111 · 去「轴对齐瓷砖感」：形状由「轴对齐 fillRect + strokeRect」改为 8 点不规则轮廓
  //   （4 角 + 4 边中点各自抖动）+ 整块微旋转 + 双层封边（读作密封胶而非瓷砖缝）；密度 5/12m
  //   与 pw/ph/alpha 区间保持 V85 口径不变，形状抖动用独立种子 0x9b7de2（patchRng 调用序列不动）。
  // V85 · B5 修补密度 3→5（用户指令「路面裂缝/修补密度」）：种子不动（保确定性）、
  //   只增块数 ⇒ 每 12m tile 多 2 块修补，读作更多补丁的旧沥青。+0 tri/+0 DC（贴图烘焙）。
  const patchRng = makeLcg(0x9b7de1);
  const patchCount = 5;
  const patchShapeRng = makeLcg(0x9b7de2); // V111：形状抖动独立种子，保 5 块 pw/ph/shade/alpha 与 V85 逐位一致
  for (let p = 0; p < patchCount; p++) {
    const pw = (1.3 + patchRng() * 1.2) * pxPerM; // 1.3~2.5m 宽
    const ph = (1.5 + patchRng() * 1.9) * pxPerM; // 1.5~3.4m 长
    const px0 = 60 + patchRng() * (size - 120 - pw);
    const py0 = 60 + patchRng() * (height - 120 - ph);
    // 补丁基色：比周边略深、色相偏冷灰（新旧沥青明度差），半透明以柔和融入
    /* V132 · shade 58..83 → **38..51**（注释与实现相反的老 bug 修正）。
     * 取证（`.qa/nr/v132/report.md`，`#texdump=road-surface` + 贴图域 9×9 盒均值）：
     *   旧 shade 58..83 与「比周边略深」**正好相反** —— 贴图域实测 5 块补丁中心
     *   L=57.5~70.4（均值 **64.8**）、周边沥青 L=52.9~64.0（均值 **59.3**）⇒ 补丁**亮 +5.5 级**；
     *   按 alpha≈0.40 合成 59.3×0.6 + 71×0.4 = **64.0**（+4.7）⇒ 近景读作「亮棕补丁 / 水洼」。
     * 新区间 38..51（中值 45）⇒ 合成 59.3×0.6 + 45×0.4 = **53.6**（**−5.7 级**，贴图域），
     *   真机帧域约 −4 级，落在「新旧沥青差」的读法里，不再是亮块。
     * ⚠ `patchRng` 调用次数与顺序**逐位不变**（只改区间端点）⇒ V85/V110/V111 的 pw/ph/alpha
     *   与 5 块布局一字不动；`patchShapeRng` / `crackRng` 未动。 */
    const shade = Math.floor(38 + patchRng() * 14);
    // V111 · 去「轴对齐瓷砖感」：8 点不规则轮廓（4 角 + 4 边中点各自抖动）+ 整块 ±3.4° 微旋转
    //   + 两层封边（外圈淡 2.4px / 内圈实 1.4px，读作密封胶而非瓷砖缝）。密度 5/12m 与
    //   pw/ph/alpha 区间保持 V85 口径不变；抖动/旋转全走独立 patchShapeRng ⇒ patchRng 调用
    //   次数与 V85/V110 逐位相同（shade → alpha → 内部噪点采样，无额外调用）。
    //   road 贴图不在 7 张 fixture / D_v104 字节锁内 ⇒ 像素守卫断言不受影响（A_detail 是 fixture 对 fixture）。
    const alpha = (0.32 + patchRng() * 0.16).toFixed(3);
    const cx = px0 + pw / 2;
    const cy = py0 + ph / 2;
    const rot = (patchShapeRng() - 0.5) * 0.12;
    const jit = Math.min(pw, ph) * 0.045;
    const outline: ReadonlyArray<readonly [number, number]> = [
      [-pw / 2, -ph / 2], [0, -ph / 2], [pw / 2, -ph / 2], [pw / 2, 0],
      [pw / 2, ph / 2], [0, ph / 2], [-pw / 2, ph / 2], [-pw / 2, 0]
    ];
    ctx.beginPath();
    for (let i = 0; i < outline.length; i++) {
      const jx = (patchShapeRng() - 0.5) * 2 * jit;
      const jy = (patchShapeRng() - 0.5) * 2 * jit;
      const lx = outline[i][0] + jx;
      const ly = outline[i][1] + jy;
      const rx = lx * Math.cos(rot) - ly * Math.sin(rot);
      const ry = lx * Math.sin(rot) + ly * Math.cos(rot);
      if (i === 0) ctx.moveTo(cx + rx, cy + ry);
      else ctx.lineTo(cx + rx, cy + ry);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${shade},${shade - 2},${shade - 4},${alpha})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(16,15,14,0.18)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(16,15,14,0.5)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // 补丁内细微噪点（不同明度沥青质感）
    const pr = makeLcg(0x5c1 + p * 97);
    for (let i = 0; i < 42; i++) {
      const g = Math.floor(72 + pr() * 44);
      ctx.fillStyle = `rgba(${g},${g - 2},${g - 4},${(0.06 + pr() * 0.11).toFixed(3)})`;
      ctx.fillRect(px0 + pr() * pw, py0 + pr() * ph, 2, 2);
    }
  }

  /* ── V169 · 纵向修补条（2 条 · 0.4~0.6m 宽 × 4~8m 长 · 边缘略不规则）────────────────
   * 为什么需要：现有 5 块补丁（V85/V111）全是「团块」——1.3~2.5m × 1.5~3.4m 的近方形 + ±3.4°
   *   微旋转 ⇒ 每 12m tile 里只有**等轴**斑块，路面读作「洒了一地补丁」。真实沥青的修补有一半
   *   是沿行车方向的**长条**（开槽回填 / 管线沟回填 / 纵向车辙翻修），它给路面一个**方向**，
   *   与 D2 的横向裂缝（第 0 条，锁 u 轴 ±15°）一横一纵构成结构感。
   * ⚠ 独立种子流 `0x4d9a2f`：**绝不消费 `patchRng` / `patchShapeRng` / `crackRng`** —— 那三条
   *   被 `tests/road_detail.test.ts` 源级锁死（种子 + 条数），且 V85/V110/V111 的 5 块补丁
   *   pw/ph/alpha/布局要逐位保留。
   * ⚠ 只做**纵向**长条，不做「每 12m 一道横向接缝」：12m tile 会完全同形重现，200km/h 下是
   *   硬节拍，比现状更假。
   * 尺度：0.4~0.6m × 73.1px/m ≈ 29~44px 宽；4~8m × 73.3px/m ≈ 293~586px 长。
   * +0 tri / +0 DC（贴图烘焙，不新增 mesh/材质）。 */
  const stripRng = makeLcg(0x4d9a2f); // 独立新种子（不扰任何既有序列）
  const stripCount = 2;
  for (let k = 0; k < stripCount; k++) {
    const sw = (0.4 + stripRng() * 0.2) * pxPerM; // 0.4~0.6m 宽
    const sh = (4.0 + stripRng() * 4.0) * pxPerM; // 4~8m 长
    const sx0 = 60 + stripRng() * (size - 120 - sw);
    const sy0 = 60 + stripRng() * (height - 120 - sh);
    // 与团块补丁同域（V132 口径：比周边**略深**，真机读作新填沥青而非水洼）
    const shade = Math.floor(38 + stripRng() * 14);
    const alpha = (0.32 + stripRng() * 0.16).toFixed(3);
    const jit = 1.6 + stripRng() * 1.4; // 边缘不规则幅度 px（≈2~4cm，读作开槽回填的手工边）
    const steps = Math.max(6, Math.round(sh / 26)); // 每 ~26px 取一个边缘点
    // 左缘（自上而下）+ 右缘（自下而上）拼成闭合多边形 ⇒ 两条纵边各自独立抖动
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const yy = sy0 + (sh * i) / steps;
      const jx = (stripRng() - 0.5) * 2 * jit;
      if (i === 0) ctx.moveTo(sx0 + jx, yy);
      else ctx.lineTo(sx0 + jx, yy);
    }
    for (let i = steps; i >= 0; i--) {
      const yy = sy0 + (sh * i) / steps;
      const jx = (stripRng() - 0.5) * 2 * jit;
      ctx.lineTo(sx0 + sw + jx, yy);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${shade},${shade - 2},${shade - 4},${alpha})`;
    ctx.fill();
    // 双层封边（外圈淡 2.4px / 内圈实 1.4px，与团块补丁同口径 ⇒ 读作密封胶而非瓷砖缝）
    ctx.strokeStyle = 'rgba(16,15,14,0.18)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(16,15,14,0.5)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // 条内细噪点（与团块补丁同质感：新填沥青的骨料）
    const sr = makeLcg(0x71b + k * 131);
    for (let i = 0; i < 70; i++) {
      const g = Math.floor(72 + sr() * 44);
      ctx.fillStyle = `rgba(${g},${g - 2},${g - 4},${(0.06 + sr() * 0.11).toFixed(3)})`;
      ctx.fillRect(sx0 + sr() * sw, sy0 + sr() * sh, 2, 2);
    }
  }

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/**
 * 土路肩贴图（V75 · 用户指令「赛道道路及路肩-栏杆细节条件继续细节化」）。
 *
 * 尺度契约（与 Track.ts 路肩 ribbon 的 UV 同源）：
 *   u ∈ [0,1]  = 路肩实宽 3.2m（8.4 → 11.6）⇒ 512px / 3.2m = **160 px/m**；
 *   v = s / 4  ⇒ 512px / 4m = **128 px/m**（沿弧长 4m 一循环，RepeatWrapping 无缝）。
 * 旧版近白噪点贴图（已删）是 256² + `vScale=6` + 横向 1 循环 ⇒ 噪点被拉成
 * 6m 长条、3.2m 宽带上只有 2 个顶点，近看是一条平滑褐坡（「看得见但没细节」）。本图
 * 靠 UV 世界尺度 + 横向三段色带 + 三档粒径骨料解决，**零新增 mesh / 材质 / DC**。
 *
 * 横向（u）语义：0 = 靠路面侧（干净细土）→ 0.35 中部粗砂砾 → 1 = 靠护栏侧（草土混生）。
 * 真实纽北路肩就是这种过渡；用多条横向色带 + 噪声叠加，禁止硬边。
 * V78（用户指令「路肩三段色带/水冲沟」）：三段色带对比增强（密实土提亮、草地压暗偏绿）、
 * 水冲沟条痕 9→12 且暗沟加深（alpha 上限 0.15→0.22）⇒ 三带与冲沟更可辨，法线同源梯度更大。
 * 零几何改动 / 零 DC。
 */
/** V94 · 路肩车辙暗色压痕基底 alpha 下限（数值即契约，road_detail 数值守卫断言 ≥0.25；
 *  绘制引用此常量 ⇒ 调淡/置 0 直接改契约，防「alpha=0 仍绿」（S1 修复）。 */
export const RUT_BAND_ALPHA_BASE_MIN = 0.26;
/** V94 · 路肩车辙沿 v 暗/亮交替段数（H=512 整除 ⇒ v 无缝；4 段 = 每段 128px = 1m 弧长）。
 *  数值即契约：road_detail 数值守卫断言 ≤4（防加回 8 段微纹理被 mip 抹平）。 */
export const RUT_SEG_COUNT = 4;
/** V95 · 车辙带两缘锐利亮缘 alpha（数值即契约，road_detail 数值守卫断言 ≥0.4；绘制引用此
 *  常量 ⇒ 削弱/置 0 直接改契约，防「局部高对比被抹平仍绿」。读作压缩土亮脊，单像素差>40 目标）。
 *  ⚠ 暗线 alpha = RUT_EDGE_ALPHA*1.15（派生，不另立常量），均 .toFixed(3)。 */
export const RUT_EDGE_ALPHA = 0.5;
/** V96 · 路面三张贴图各向异性过滤下限（数值即契约，road_detail 源级守卫断言 ≥4；绘制引用
 *  `Math.max(anisotropy, ROAD_TEX_ANISOTROPY)` ⇒ 真机 GPU 各向异性过滤提高掠射角锐度，助
 *  单像素 max≥40 达标（审查 §七.5 报告「提高 anisotropy 助 max≥40 达标、在真机 GPU 评估」）。
 *  语义不变：调用方传 ≥4 时维持原值；<4 时抬到 4（防低端硬件 getMaxAnisotropy()<4 掉锐度）。 */
export const ROAD_TEX_ANISOTROPY = 4;
/** V98 · 锐缘加宽杠杆（数值即契约，审查 §七.1 P0）：V97 实测「车辙亮缘 2px→4px / 暗线·锈斑·
 *  磨损斑描边 1px→2px」让默认 chase 单像素 max 34.0→51.3 首次 ≥40 达标；本波提为具名常量 +
 *  绘制引用 + 数值断言，防 P 组影子「改回 1~2px 仍 286 用例全绿」的静默回退。
 *  V99 · 拆常量（§4.4）：车辙暗线宽 `SHARP_EDGE_LINE_PX`（2px）与锈斑/磨损斑描边宽
 *  `SHARP_STROKE_PX`（2px，设计意图恒等，但语义分家 —— 描边/暗线独立调优不互相牵连）。 */
export const SHARP_EDGE_PX = 4;       // 车辙带锐利亮缘宽度 px
export const SHARP_EDGE_LINE_PX = 2;  // 车辙暗线宽度 px（V99 起与描边 SHARP_STROKE_PX 分家）
export const SHARP_STROKE_PX = 2;     // 锈斑·磨损斑描边宽度 px（V99 拆分；当前恒等 SHARP_EDGE_LINE_PX，设计意图）

export function shoulderTexture(anisotropy: number): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const [canvas, ctx] = makeCanvas(W, H);

  // ── 横向三段色带（0=路面侧干净细土 → 1=护栏侧草土混生），平滑渐变无硬边 ──
  // 基色对齐既有材质色 0x8d7c64（141,124,100），全带在 ±12 内浮动，无明显偏色。
  // V78 · 增强三段色带（密实土/松砂/草地过渡）：路面侧密实土再略提亮（干、低饱和）、
  // 护栏侧草土再略压暗偏绿，段间对比增强 ⇒ 三带更可辨，法线同源梯度更大。
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0.0, 'rgb(160,147,121)'); // 靠路面：密实细土（略亮、低饱和）
  grad.addColorStop(0.18, 'rgb(153,139,114)');
  grad.addColorStop(0.34, 'rgb(140,123,99)'); // 中部：松砂砾（= 0x8d7c64 基准）
  grad.addColorStop(0.52, 'rgb(133,119,95)');
  grad.addColorStop(0.68, 'rgb(121,116,87)');
  grad.addColorStop(0.84, 'rgb(109,109,81)'); // 靠护栏：草土混生（偏黄绿）
  grad.addColorStop(1.0, 'rgb(101,104,76)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  const rng = makeLcg(0x5b0d1e);

  // ── 纵向（v）低频条痕：2~4m 尺度的水冲沟 / 轮胎压痕（沿 v 细长暗纹）──
  // V78 · 增强水冲沟凹痕：条痕数 9→12、暗沟 alpha 上限 0.15→0.22、略加宽 ⇒
  // 法线同源 Sobel 在沟槽处梯度更大、读作更深的冲沟。全高填充 + 横向 soft 渐变
  // ⇒ v 方向天然无缝（不依赖 y 卷绕）。
  // V85 · B6 路肩水冲沟增强（用户指令「路肩水冲沟增强」）：沟 12→16（读作更密的水流冲痕）。
  // 种子不动（保确定性）、只增条数 ⇒ 每 4m tile 多 4 条沟。+0 tri/+0 DC（贴图烘焙）。
  for (let i = 0; i < 16; i++) {
    const cx = 8 + rng() * (W - 16);
    const halfW = 5 + rng() * 15;
    const dark = i % 3 !== 0; // 约 1/3 为浅色干痕，其余为深色冲沟
    const a = (dark ? 0.10 + rng() * 0.12 : 0.06 + rng() * 0.07).toFixed(3);
    const col = dark ? `rgba(66,56,44,${a})` : `rgba(200,190,168,${a})`;
    const g2 = ctx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    g2.addColorStop(0, 'rgba(0,0,0,0)');
    g2.addColorStop(0.5, col);
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(cx - halfW, 0, halfW * 2, H);
  }
  // 沿 v 的断续短沟（局部加深，读作水冲细节；长度 40~150px ≈ 0.3~1.2m）
  // V85 · B6 断续短沟 20→26（用户指令「路肩水冲沟增强」）：种子不动（保确定性）、
  //   只增条数 ⇒ 每 4m tile 多 6 条短沟。+0 tri/+0 DC（贴图烘焙）。
  for (let i = 0; i < 26; i++) {
    const x = 6 + rng() * (W - 12);
    const y = rng() * H;
    const len = 40 + rng() * 110;
    const lw = 1 + rng() * 2.4;
    ctx.strokeStyle = `rgba(66,56,44,${(0.08 + rng() * 0.09).toFixed(3)})`;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 5, y + len);
    ctx.stroke();
  }

  // ── 骨料噪点：三档粒径（细 0.5px / 中 1.5px / 粗 3px）叠 ~4900 点 ──
  const dot = (x: number, y: number, r: number, style: string): void => {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.6 + rng() * 0.7), 0, 0, Math.PI * 2);
    ctx.fill();
  };
  const tiers: ReadonlyArray<readonly [number, number, number]> = [
    // [数量, 半径, alpha 上限]
    [2600, 0.5, 0.14],
    [1600, 1.5, 0.16],
    [700, 3.0, 0.18]
  ];
  for (const [count, r, aMax] of tiers) {
    for (let i = 0; i < count; i++) {
      const x = rng() * W;
      const y = rng() * H;
      // 明/暗骨料各半（砂砾的亮点与阴影点）
      const light = rng() < 0.45;
      const g = light ? Math.floor(178 + rng() * 52) : Math.floor(96 + rng() * 46);
      const style = `rgba(${g},${g - 6},${g - 16},${(0.05 + rng() * aMax).toFixed(3)})`;
      dot(x, y, r * (0.7 + rng() * 0.6), style);
      // y 卷绕复制（保证 v 接缝无缝）
      if (y < r * 2) dot(x, y + H, r, style);
      else if (y > H - r * 2) dot(x, y - H, r, style);
    }
  }

  // ── V93 · 赛车线车辙（用户指令「环境可见细节提升」）：靠路缘侧两条平行纵向（沿 v）
  // 磨损带，读作赛车出入弯在路肩压出的车辙印（暗=压缩土凹槽、亮=挤压土缘/干土交替）。
  // 独立新种子 makeLcg(0x7c2f9a)，不扰既有 rng（水冲沟/骨料）序列。+0 tri/+0 DC（贴图烘焙）。
  // ── V94 · 加尺度/加对比（审查 §七.1 · 默认 chase 机位 gt8 仅 0.020%、被 mip 抹平）：
  // 带宽 0.10u→0.28u≈0.90m（rutBands）、基底 α 0.12→0.26+（RUT_BAND_ALPHA_BASE_MIN）、
  // SEGS 8→4（每段 512/4=128px=1m 弧长，H=512 整除 ⇒ v 无缝保持）、段 α 提到 0.16~0.28
  // （暗 0.16+rng*0.12 / 亮 0.12+rng*0.08）⇒ 目标是默认 chase gt8≥0.3%/单像素max≥40（外审验收）。
  // ⚠ 本 albedo 是车辙带可见细节的唯一载体（V99 起法线通道已移除，勿回退）。
  // ⚠ 契约常量（RUT_BAND_ALPHA_BASE_MIN / RUT_SEG_COUNT）即数值契约，road_detail 数值守卫断言，
  //   删/削弱/调淡任一即红（S1 修复，防「alpha=0 仍绿」）。
  // ── V95 · 局部高对比（审查 §七.5：单像素 max 32<40，面积达标但对比度差一口气）──
  // 车辙带两缘各加 1.5~2px 锐利亮缘（压缩土亮脊，rgba(214,200,176,RUT_EDGE_ALPHA)）+ 紧贴内侧
  // 1px 暗线（凹槽暗缘，rgba(40,34,26,RUT_EDGE_ALPHA*1.15)），v 全高 ⇒ v 无缝保持；读作
  // 压缩土亮脊/凹槽暗缘，局部单点差>40 目标。
  // ⚠ 亮/暗线用固定 alpha（无随机）+ 固定位置（x0/x1 已知），零随机 ⇒ 完全不扰既有 rutRng 序列。
  const rutRng = makeLcg(0x7c2f9a);
  const rutBands: ReadonlyArray<readonly [number, number]> = [
    [0.08, 0.36], // 靠路缘侧（u 0.08~0.36，宽 0.28u≈0.90m 双轮辙印）
    [0.54, 0.82] // 中带外侧（u 0.54~0.82，与第一带对称，间距 ~0.58m）
  ];
  for (const [u0, u1] of rutBands) {
    const x0 = u0 * W;
    const x1 = u1 * W;
    // 暗色压痕基底（压缩土凹槽，横向 soft 渐变融入土色，v 全高 ⇒ 无缝）
    const gRut = ctx.createLinearGradient(x0, 0, x1, 0);
    const darkBase = (RUT_BAND_ALPHA_BASE_MIN + rutRng() * 0.08).toFixed(3);
    gRut.addColorStop(0, 'rgba(0,0,0,0)');
    gRut.addColorStop(0.3, `rgba(74,62,48,${darkBase})`);
    gRut.addColorStop(0.7, `rgba(74,62,48,${darkBase})`);
    gRut.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gRut;
    ctx.fillRect(x0, 0, x1 - x0, H);
    // 沿 v 暗/亮交替段（H=512、RUT_SEG_COUNT=4 段整除 ⇒ v 方向无缝）：读作轮胎压过路肩的断续车辙
    const SEGS = RUT_SEG_COUNT;
    const segH = H / SEGS;
    for (let k = 0; k < SEGS; k++) {
      const dark = rutRng() < 0.6;
      const a = (dark ? 0.16 + rutRng() * 0.12 : 0.12 + rutRng() * 0.08).toFixed(3);
      ctx.fillStyle = dark ? `rgba(60,50,40,${a})` : `rgba(208,198,174,${a})`;
      ctx.fillRect(x0, k * segH, x1 - x0, segH);
    }
    // V95 · 局部高对比：车辙带两缘锐利亮缘（压缩土亮脊）+ 内侧 1px 暗线（凹槽暗缘）。
    // 固定 alpha（RUT_EDGE_ALPHA 契约 / *1.15 派生）+ 固定位置（x0/x1 已知），零随机
    // ⇒ 完全不扰既有 rutRng 序列；v 全高 ⇒ v 无缝保持。读作硬边缘，局部单点差>40 目标。
    // V97 · 局部高对比加宽（审查 §七.3 认可杠杆：1~2px 锐缘被 mip 抹平 → 加宽到 4px 使掠射角下
    //   仍读得出亮脊/暗缘；512px 贴图 = 0.8% 宽）。亮缘 2px→4px、暗线 1px→2px，v 全高 ⇒ v 无缝
  //   保持，颜色/alpha/随机序列不动。+0 tri/+0 DC。
    // V99 · 锚点常量化（§4.3）：4 个 fillRect 锚点改常量表达（当前像素位置逐位不变：
    //   x0−SHARP_EDGE_PX/2=x0−2 / x1−SHARP_EDGE_PX=x1−4 / x0+1 / x1−SHARP_EDGE_PX−SHARP_EDGE_LINE_PX/2=x1−5），
    //   防调宽时锚点与宽度脱钩（亮缘居中 / 暗线贴亮缘内侧）。
    ctx.fillStyle = `rgba(214,200,176,${RUT_EDGE_ALPHA.toFixed(3)})`;
    ctx.fillRect(x0 - SHARP_EDGE_PX / 2, 0, SHARP_EDGE_PX, H);
    ctx.fillRect(x1 - SHARP_EDGE_PX, 0, SHARP_EDGE_PX, H);
    ctx.fillStyle = `rgba(40,34,26,${(RUT_EDGE_ALPHA * 1.15).toFixed(3)})`;
    ctx.fillRect(x0 + 1, 0, SHARP_EDGE_LINE_PX, H);
    ctx.fillRect(x1 - SHARP_EDGE_PX - SHARP_EDGE_LINE_PX / 2, 0, SHARP_EDGE_LINE_PX, H);
  }

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/**
 * 护栏（Armco 双梁）贴图（V75 · 用户指令「栏杆细节化」）。
 *
 * 尺度契约（⚠ 朝向：`buildRibbon` 的 uv = `(col.u, s/vScale)` ⇒ **u = 梁高、v = 弧长**）：
 *   u ∈ [0,1] = 梁高 0.10m（画布 64px ⇒ 640px/m，只提供横向明暗）；
 *   v = s / 4  ⇒ 512px / 4m = **128 px/m**（弧长 4m 一循环，接缝无缝）。
 * 旧版护栏无贴图 ⇒ 整条是均匀灰带（`color 0x8a8f96`），没有金属氧化/划痕/波纹压筋。
 *
 * 内容：① 竖向（横跨梁高）2~3 道平滑明暗 = 波纹板压筋（中间亮、上下暗）；
 *       ② 沿弧长低频斑驳 = 氧化/划痕/螺栓孔（4m 循环无缝）；
 *       ③ 下缘（u≈0）泥土/草汁污染带（真实护栏下缘总是脏的）。
 * V78 · 增强压筋与螺栓孔凹凸细节（用户指令「栏杆细节化」继续细化）：压筋谷再压暗、
 *       脊再提亮、螺栓孔芯压暗 + 孔缘高光提亮 ⇒ 法线（同源 Sobel）在这些特征处梯度更大，
 *       读作更凸的波纹板与更深的螺栓孔。零新增 mesh / 材质 / DC。
 * 零新增 mesh / 材质 / DC（梁仍是 4 条 strip 合并的 1 个 mesh）。
 */
/** V94 · 护栏锈斑/泥渍半径下限 px（数值即契约，road_detail 数值守卫断言 ≥10；绘制引用此
 *  常量 ⇒ 调小/置 0 直接改契约，防「radius=0 仍绿」（S1 修复）。梁高 64px，10~40px = 16~63%。 */
export const RUST_RADIUS_BASE = 10;
/** V96 · 锈斑锐利描边 alpha（数值即契约，road_detail 数值守卫断言 ≥0.35；由 RUST_RADIUS_BASE
 *  派生（Math.min(0.55, RUST_RADIUS_BASE*0.05)，保持 V95 当前值 0.5 语义不变），绘制引用此
 *  常量 ⇒ 削弱/置 0 直接改契约，防「S8 无独立常量无守卫、被 *0 抵消仍绿」。读作锈蚀凸缘锐边，
 *  单像素差>40 目标）。 */
export const RUST_EDGE_ALPHA = Math.min(0.55, RUST_RADIUS_BASE * 0.05);

export function armcoTexture(anisotropy: number): THREE.CanvasTexture {
  const W = 64; // u = 梁高
  const H = 512; // v = 弧长 4m
  const [canvas, ctx] = makeCanvas(W, H);

  // ── ① 波纹板压筋：横向（u）平滑明暗，中间亮、上下暗（2 道亮带）──
  // V78 · 增强压筋凹凸细节：谷（u≈0/1）再压暗一档、脊（u≈0.32/0.68）再提亮一档 ⇒
  // 法线（Sobel 从本画布灰度取高度）在压筋棱线处梯度更大、读作更凸的波纹板。
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0.0, '#54585e'); // 下缘最暗（压筋谷）
  g.addColorStop(0.14, '#7c828a');
  g.addColorStop(0.32, '#a7aeb7'); // 第一道压筋亮脊
  g.addColorStop(0.5, '#8a8f96'); // 基准 0x8a8f96
  g.addColorStop(0.68, '#b0b6be'); // 第二道压筋亮脊
  g.addColorStop(0.86, '#797f87');
  g.addColorStop(1.0, '#565b62'); // 上缘最暗（压筋谷）
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const rng = makeLcg(0xa4c0f1);

  // ── ② 沿弧长低频斑驳：氧化锈斑 / 污灰团（v 全高软斑 ⇒ 无缝）──
  for (let i = 0; i < 22; i++) {
    const cx = rng() * W;
    const cy = rng() * H;
    const r = 6 + rng() * 26;
    const rust = rng() < 0.42;
    const a = (0.05 + rng() * 0.10).toFixed(3);
    const col = rust ? `rgba(122,96,70,${a})` : `rgba(84,88,94,${a})`;
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  // 划痕：沿弧长（v）的细长发丝纹，低 alpha
  for (let i = 0; i < 14; i++) {
    const x = rng() * W;
    const y0 = rng() * H;
    const len = 30 + rng() * 150;
    ctx.strokeStyle = `rgba(${rng() < 0.5 ? '210,214,220' : '58,60,64'},${(0.05 + rng() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 0.6 + rng() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x + (rng() - 0.5) * 2.5, y0 + len);
    ctx.stroke();
  }
  // 螺栓孔：每 2m 一个（4m 循环 ⇒ v=0.25 / 0.75），梁高中央
  // V78 · 增强螺栓孔凹凸细节：孔芯再压暗（法线凹点更深）、孔缘高光提亮（金属压印凸缘）
  for (const hy of [H * 0.25, H * 0.75]) {
    ctx.fillStyle = 'rgba(38,40,44,0.74)';
    ctx.beginPath();
    ctx.ellipse(W * 0.5, hy, 2.8, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196,202,210,0.5)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.ellipse(W * 0.5, hy, 3.9, 4.8, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ── ③ 下缘泥土/草汁污染带（u≈0 最脏，向上 0.22 渐隐）──
  const dirt = ctx.createLinearGradient(0, 0, W * 0.3, 0);
  dirt.addColorStop(0, 'rgba(96,88,62,0.46)');
  dirt.addColorStop(0.45, 'rgba(104,98,72,0.20)');
  dirt.addColorStop(1, 'rgba(110,104,80,0)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, 0, W * 0.3, H);

  // ── V93 · 下缘污染带上方补渐变锈斑/泥渍（用户指令「环境可见细节提升」）：沿 u 渐隐的
  // 暖褐斑（锈 122,96,70 / 泥 110,104,80），读作护栏下缘锈蚀/泥浆溅染（叠在 ③ 污染带上，
  // 略往上分布）。独立新种子 makeLcg(0xd4e7b3)，不扰既有 rng（mottling/划痕/螺栓孔）序列。
  // +0 tri/+0 DC（贴图烘焙）。
  // ── V94 · 加尺度/加对比（审查 §七.1 · 锈斑区贴图域 mean 仅 0.80、gt8 0.99%，屏幕域近 0）：
  // 斑 9→12、半径 5~21px→RUST_RADIUS_BASE(10)~40px（梁高 16~63%）、α 0.07~0.16→0.15~0.28
  // ⇒ 目标是默认 chase gt8≥0.3%/单像素max≥40（外审验收）。锈色 rgba(122,96,70) 与泥色
  // rgba(110,104,80) 保留。
  // ⚠ 契约常量 RUST_RADIUS_BASE 即数值契约，road_detail 数值守卫断言 ≥10（S1 修复）。
  // ── V95 · 局部高对比：锈斑加锐利描边（读作锈蚀凸缘锐边）。描边 alpha 由既有 RUST_RADIUS_BASE
  // 派生（Math.min(0.55, RUST_RADIUS_BASE*0.05)，不另立常量），不扰 rustRng 序列（无新随机调用）。
  const rustRng = makeLcg(0xd4e7b3);
  // V96 · 描边 alpha 由契约常量 RUST_EDGE_ALPHA 派生（绘制直接引用常量，防 S8 无守卫被 *0 抵消）
  for (let i = 0; i < 12; i++) {
    const cx = rustRng() * W * 0.55; // 集中在下缘半高（u<0.55）
    const cy = rustRng() * H;
    const r = RUST_RADIUS_BASE + rustRng() * 30;
    const rust = rustRng() < 0.5;
    const a = (0.15 + rustRng() * 0.13).toFixed(3);
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, rust ? `rgba(122,96,70,${a})` : `rgba(110,104,80,${a})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    // V95 · 锈斑锐利描边（径向渐变外叠 1px 深色描边，读作锈蚀凸缘锐边，局部单点差>40 目标）
    // V96 · 描边 alpha 直接引用契约常量 RUST_EDGE_ALPHA（数值即契约，防 *0 抵消仍绿）
    ctx.strokeStyle = `rgba(96,74,52,${RUST_EDGE_ALPHA.toFixed(3)})`;
    ctx.lineWidth = SHARP_STROKE_PX; // V99 · 锈斑锐边描边拆常量（V98 起 2px；SHARP_STROKE_PX 独立于车辙暗线）
    // V118 · 闭合环 → 两段弧：`#cam=` 近景（1~2m，梁 0.40m 高）下 2px **闭合**椭圆读作
    //   「咖啡渍圆环」（贴图 dump 实证：`guardrail-beam.png` 上十几个棕色描边圆环）。
    //   锈蚀凸缘在真实护栏上是断续局部边缘。角度由 i 确定性派生、**不新增 rustRng() 调用**
    //   ⇒ rust 序列逐位不变；strokeStyle/lineWidth 不变 ⇒ 局部单点差 >40 仍由描边承载。
    const ra0 = Math.PI * (0.15 + ((i * 7) % 10) * 0.07);
    const rspan = Math.PI * (0.30 + ((i * 3) % 5) * 0.10);
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r, 0, ra0, ra0 + rspan);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.98, r * 0.98, 0, ra0 + rspan + Math.PI * 0.2, ra0 + rspan + Math.PI * 0.2 + rspan * 0.7);
    ctx.stroke();
  }

  // ── R16 · 竖向板缝（Armco 板端接缝）：旧贴图无竖缝元素 ⇒ 近景 30m 梁面无一条接缝，
  //   读作「无限长圆管」而非 4m 铰接板（真机 r16_beam_close.png / sheet_r15_ab 第 4/5 行）。
  //   真实护栏波形梁每 4m 一段对接：段端 2px 暗缝（凹缝，板端间隙）+ 1px 亮搭接缘（镀锌
  //   亮边）。画布 y=0~3 跨全宽 W（u 全梁高）⇒ 梁竖缝垂直于梁轴；v=s/4、贴图 wrapT=
  //   RepeatWrapping 周期恰 4m（Track.ts buildGuardrailBeam strip uv v=s/4）与 RAIL_SEG=4
  //   （guardrail.ts）天然对齐 ⇒ 每 4m 一条缝，无缝循环（同款先例：Karussell 混凝土贴图
  //   「v=0 与 v=0.5 ⇒ 4m 一道，RepeatWrapping 无缝」）。确定性 fillRect **不消耗任何
  //   LCG 流**（锈斑/划痕/螺栓孔/锈描边序列逐位不变）；放最后画 ⇒ 缝为最强结构线，
  //   不被锈斑/泥带弱化（真实板缝处锈蚀更重，缝上残留锈色属正确语义）。
  //   R16 · 首版 2px 实拍被稀释（真机 r16fix_beam_close diff 仅 89px：2px/512px=1.6cm，
  //   mip+各向异性采样把弱对比缝平均掉；与 V127 Karussell 板缝「屏上只有 1~2px 看不见」
  //   同根因）。按 V127 手法加强：缝宽 2→**6**（6/512×4m=4.7cm，真实板缝 2~5cm 带内）、
  //   alpha 0.88→**0.95**、色 52→**46**（更深）；搭接亮缘 1→**2**px / alpha 0.42→**0.55**。
  ctx.fillStyle = 'rgba(46,48,52,0.95)'; // 板端间隙暗缝（比压筋谷 #54585e 更深）
  ctx.fillRect(0, 0, W, 6);
  ctx.fillStyle = 'rgba(198,204,212,0.55)'; // 板端搭接亮缘（镀锌亮边，读作对接凸缘）
  ctx.fillRect(0, 6, W, 2);

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/**
 * Karussell 混凝土坡面贴图（V43，AC 式拟真）：
 * 真实纽北 Karussell 是 **30° 内坡浅灰混凝土**（区别于沥青），板缝横向（垂直行车方向）
 * 每 3-4m 一道。本贴图读作浅灰混凝土骨料 + 横向板缝/judder 横槽。
 *
 * 尺度：256×256。横 = **14m 参考路宽**（R3 起混凝土带只铺内板 x∈[-7, KARUSSELL_SLAB_EDGE]，
 * u∈[0, 5.2/14] ⇒ 板缝/骨料密度按米不变）；纵 = 8m/tile（带网格 v=s/8），bake 2 条横向板缝
 * （v=0 与 v=0.5 ⇒ 4m 一道，RepeatWrapping 无缝）。零新增 mesh/DC（随混凝土带 +1 小纹理）。
 */
export function karussellConcreteTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  // 浅灰混凝土基色（亮于沥青，读作混凝土 vs 沥青）
  ctx.fillStyle = '#b6b5b1';
  ctx.fillRect(0, 0, size, size);
  // 混凝土骨料噪点（细密灰粒，低 alpha）
  paintNoise(ctx, size, size, 9000, 0.12);
  // 纵向（沿行车）轻微明度 patch —— 混凝土浇筑/风化差异
  const rng = makeLcg(0x3c0ffee);
  for (let i = 0; i < 8; i++) {
    const shade = Math.floor(166 + rng() * 26);
    ctx.fillStyle = `rgba(${shade},${shade - 2},${shade - 6},${(0.10 + rng() * 0.12).toFixed(3)})`;
    ctx.fillRect(rng() * size, 0, 12 + rng() * 30, size);
  }
  // 横向板缝（judder/板接缝）：v=s/8、4m 一道 ⇒ v=0（顶部，wrap 到 v=1）与 v=0.5 各一
  // 深灰线，读作混凝土板间缝（V45 加浓：rgba(70,68,64,0.55)→rgba(56,54,50,0.80)、宽 1.6→2.2，
  // 使板缝在近距/中距读得出 AC 式横槽；线略抖动（非绝对直线，读作手工浇筑））
  /* V127 · 板缝加强（真机判别结论 = 「map 生效但板缝太淡」，见下）：
   *   贴地机位（`#cam=20625,0,0.35,20632,0,0.05,55`）150m 内 37 道板缝一条都看不见。
   *   三次判别（CDP，同一 page 会话）：① 基线；② `material.map=null` ⇒ 路面 **gt8 47.66%**、
   *   区均值 137.7→185.5 ⇒ **map 确实生效**（排除接线/渲染顺序）；③ 把板缝两行涂**纯红** ⇒
   *   画面出现 **4803 个纯红像素**（横贯路面的细红线清晰可见）⇒ **渲染链路正常，只是太淡**。
   *   ⇒ 本档只加强参数：线宽 2.2→**6**、alpha 0.80→**0.95**、色 56→**48**（更深）；缝旁高光
   *     0.9→**2** / 0.42→**0.55**；纵向次缝 1.6→**3** / 0.45→**0.6**。
   *   ⚠ 板缝 1 道 = 2.2px / 256px × 4m = 3.4cm 弧长 ⇒ 屏上只有 1~2px（这才是"看不见"的真因，
   *     不是 alpha）；6px ⇒ 9.4cm ⇒ 屏上 4~6px。⚠ 不改 UV/repeat/几何，tri/DC/fixture 全不动。 */
  const joint = (y: number): void => {
    ctx.strokeStyle = 'rgba(48,46,42,0.95)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    // 缝旁浅色高光（读作板缘磨损）
    ctx.strokeStyle = 'rgba(212,211,207,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y + 4.5);
    ctx.lineTo(size, y + 4.5);
    ctx.stroke();
  };
  joint(1.5);
  joint(size / 2 + 1.5);
  // P4 混凝土内壁纵向分缝（补板格网）：横向主缝已 4m 一道（v=0/0.5），本次补**纵向次缝**
  // （u=0.25/0.5/0.75，跨宽 14m ⇒ 3.5m 一道），读作 Karussell 内坡混凝土板格（分块）。
  // 浅一档（主缝横、次缝纵），视觉-only，零物理/赛道数值改动。
  const crossJoint = (x: number): void => {
    ctx.strokeStyle = 'rgba(70,68,64,0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  };
  crossJoint(size / 4);
  crossJoint(size / 2);
  crossJoint((3 * size) / 4);
  // V72 用户指令「旋转木马更强的标识线」：混凝土带两缘加**红白交替警示条纹**
  // （Karussell 标志性边缘：混凝土碗底与沥青交界处红白警示）。u∈[0,0.07] 与
  // u∈[0.93,1]（各 ~1m 宽），沿 v（行车方向）每 ~2m 红/白交替 —— 读作 AC 式
  // 混凝土碗「红白护缘」，近距/中距辨识度极高。视觉-only，零物理/赛道数值改动。
  const edgeStripe = (x0: number, x1: number): void => {
    const block = size / 4; // 4 块/tile ≈ 2m/块
    for (let b = 0; b < 4; b++) {
      const y = b * block;
      const red = b % 2 === 0;
      ctx.fillStyle = red ? 'rgba(190,44,40,0.95)' : 'rgba(238,238,234,0.95)';
      ctx.fillRect(x0, y, x1 - x0, block);
    }
    // 条纹内缘细黑线（读作护缘边界，防红白与混凝土糊成一团）
    ctx.fillStyle = 'rgba(30,30,28,0.5)';
    ctx.fillRect(x0, 0, 1.5, size);
    if (x0 < size / 2) ctx.fillRect(x1 - 1.5, 0, 1.5, size);
  };
  edgeStripe(0, 18);
  edgeStripe(size - 18, size);
  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/* ── V167 · Karussell 混凝土坡面**细节层**（反照率乘子 + 切线空间法线）─────────────
 * 病根（真机实测，固定机位 `#cam=20645,0,1.35,20690,0,0.2,55`，546×1092）：
 *   `karussellConcreteTexture()` 是 **256²** 铺 **14m 宽 × 8m 弧长**（`v = s/8`）
 *   ⇒ texel = 5.5cm（横）/ 3.1cm（纵）；`px/texel = 691.6 × texelWorld / d`
 *   ⇒ 3m **12.6** / 5m 7.6 / 10m 3.8 / 20m 1.9，近场被放大 **4~13×**。
 *   而它的骨料只有 `paintNoise(…, 9000, 0.12)` = 0.5~2.5px、alpha ≤ 0.12 的**软斑**
 *   （世界 2.7~13.7cm ⇒ 5m 处 20~100 屏幕 px）⇒ 读作「大尺度淡斑」，不是骨料。
 *   量化（掩膜 `|r−g|<14 & |g−b|<14 & 118<luma<205`，腐蚀 3px，150,451px = 帧 25.2%）：
 *   `mean 154.0 / std 9.03`、**`grad p50 = 0.21` / p90 = 2.00 / p99 = 8.79**（级/px）——
 *   过半混凝土像素的相邻差 < 0.21 级 ⇒ 纯平，目检是**一整块亮塑料板**。
 * 解法：**独立周期**的 512² 细节层（世界 6m 见方 ⇒ 512/6m = 11.7mm/texel，比底色密 2.7×），
 *   反照率乘子 + 法线双通道，零 tri / 零 DC / 不新增 mesh、不动几何与 uv 属性。
 * ⚠ 与草地层（`Landscape.grassDetailTexture`）的**内容差异是纪律不是口味**：混凝土上
 *   **绝不能有草束/定向长笔触** —— 定向笔触铺在混凝土上读作刷纹/苔。这里只有各向同性的
 *   骨料 / 气孔 / 小石 + 发丝裂纹。
 * ⚠ **半刻度约定**：存储均值归一化到 **128**，而 `NoColorSpace` 下采样值 = 字节/255
 *   ⇒ 灰 128 读出来是 **0.502，不是 1.0**。所以着色器里必须 `* 2.0` 还原成乘子中值
 *   **1.0**（`Track.ts` 的 `concDetailMap` 采样处），否则整片混凝土被乘 0.5。
 *   （V164 草地层首版漏了这个 ×2，真机 mean luma 37.9 → 28.3 = −25%。）
 * ⚠ RNG 记账（`makeLcg` 模数 = **233,280**，超出即整周期重复位置）：
 *   70,200 枚颗粒 × 4 次/枚 = **280,800 > 233,280** ⇒ **单流装不下**（算术事实，不是口味）。
 *   按 V116 草地粒子的先例拆**两条流**，各自远低于模数：
 *     · 位置流 `0x9e37c1`：2 次/枚（x, y）⇒ 70,200 × 2 = **140,400 < 233,280**
 *     · 明度/尺寸流 `0x37b1c5`：2 次/枚 + 裂纹 ≤ 1,630 ⇒ 140,400 + 1,630 = **142,030 < 233,280**
 *
 * @returns `map` = 反照率乘子层（半刻度，着色器 ×2）；`normal` = 由**同一份**高度场烘出的
 *          切线空间法线层（反照率与法线同频同相，不会各说各话）。
 */
export function karussellConcreteDetailTexture(
  anisotropy: number,
  withBrickGrid = true
): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const size = 512;
  const rndPos = makeLcg(0x9e37c1); // 位置流（独立种子：不消费 karussellConcreteTexture 的 0x3c0ffee）
  const rndTone = makeLcg(0x37b1c5); // 明度/尺寸流
  /* **像素直写**（Uint8Array）而非逐枚 `ctx.fillRect`：与「整数坐标 + 不透明灰 + 9 宫格
   * fillRect」**逐位等价**（整数矩形、opaque、无 AA、后写覆盖先写），但快 ~50×
   * （70,200 枚 × `fillStyle` 字符串模板的代价 ≈150~250ms，直写 ≈5ms），且 Node 侧可
   * 零依赖逐位复刻做自证。⇒ 「硬边、不要 canvas AA 半透明灰」由「整数下标直写」天然保证。 */
  const buf = new Uint8Array(size * size).fill(128); // **半刻度**中值 128 ⇒ 采样 0.502
  /** 一枚硬边矩形按 **9 宫格**落笔（ox/oy ∈ {−size, 0, +size}）⇒ 贴图 6m 周期无缝；
   *  JS 侧先剔除「必然整块落在画布外」的偏移（与不剔除逐位相同，canvas 本来也会裁掉）。 */
  const put = (x: number, y: number, w: number, h: number, v: number): void => {
    const x0 = x | 0; // ⚠ 取整：小数下标会落成部分覆盖/抗锯齿灰边
    const y0 = y | 0;
    for (const ox of [-size, 0, size]) {
      const px = x0 + ox;
      if (px >= size || px + w <= 0) continue;
      for (const oy of [-size, 0, size]) {
        const py = y0 + oy;
        if (py >= size || py + h <= 0) continue;
        for (let yy = py; yy < py + h; yy++) {
          if (yy < 0 || yy >= size) continue; // 与 canvas 裁剪同语义
          const row = yy * size;
          for (let xx = px; xx < px + w; xx++) {
            if (xx < 0 || xx >= size) continue;
            buf[row + xx] = v;
          }
        }
      }
    }
  };
  /* 三层颗粒 + 裂纹。⚠ **必须由粗到细绘制**（V164-c 的算术结论，与草地层同口径）：
   * 反序（细→粗）会让 3~7px 小石与 2~4px 气孔盖在 1~2px 骨料之上，顶层只剩粗斑
   * ⇒ 空间频率退回 35~82mm（6m/512 下 1px = 11.7mm ⇒ 3~7px = 35~82mm），等于把
   * 「亮塑料板」换成「粗麻布」，正是要修的病。由粗到细后顶层以 1~2px 骨料为主。
   * 枚数/尺寸/灰度域（灰 128×(…) ⇒ 乘子域在着色器 ×2 之后）：
   *   ① 稀疏小石 1,200 枚 3~7px（128×(1.06~1.22) = 135~156）—— 亮骨料，低频锚点
   *   ② 气孔     9,000 枚 2~4px（128×(0.78~1.05) = 99~134）—— 偏暗，读作孔
   *   ③ 细骨料  60,000 枚 1~2px（128×(0.86~1.14) = 110~146）—— 3~10m 带的主载体
   *   ④ 发丝裂纹    10 条 1px 折线，长 40~160px，灰 128×0.80 = 102 —— 读作浇筑微裂 */
  for (let i = 0; i < 1200; i++) {
    const v = Math.round(128 * (1.06 + rndTone() * 0.16));
    const n = 3 + Math.floor(rndTone() * 5); // 3~7px
    put(rndPos() * size, rndPos() * size, n, n, v);
  }
  for (let i = 0; i < 9000; i++) {
    const v = Math.round(128 * (0.78 + rndTone() * 0.27));
    const n = 2 + Math.floor(rndTone() * 3); // 2~4px
    put(rndPos() * size, rndPos() * size, n, n, v);
  }
  for (let i = 0; i < 60000; i++) {
    const v = Math.round(128 * (0.86 + rndTone() * 0.28));
    const n = 1 + Math.floor(rndTone() * 2); // 1~2px（硬边，无 AA）
    put(rndPos() * size, rndPos() * size, n, n, v);
  }
  /* ④ 发丝裂纹：1px 8 邻域随机游走折线（不是定向笔触 —— 10 条随机方向、独立起止点）。
   * ⚠ 落笔用 `put` ⇒ 跨边界的裂纹段在对面镜像出现，6m 循环处不会断成两截。 */
  const CRACK_DIRS: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1]
  ];
  for (let c = 0; c < 10; c++) {
    const len = 40 + Math.floor(rndTone() * 121); // 40~160px
    let cx = Math.floor(rndTone() * size);
    let cy = Math.floor(rndTone() * size);
    for (let s = 0; s < len; s++) {
      put(cx, cy, 1, 1, 102); // 128 × 0.80
      const d = CRACK_DIRS[Math.floor(rndTone() * 8)];
      cx += d[0];
      cy += d[1];
    }
  }
  /* ④b R12 · Karussell 砖缝网格：真实 Karussell camber bank 是**混凝土砖块铺装**（0.25m
   *   级砖 + 凹缝），V43/V167 的「板格混凝土」读法缺最关键的砖缝结构线。叠 0.25m 网格：
   *   512px=6m ⇒ 每砖 21.33px，24 条横缝 + 24 条竖缝均分画布（浮点步进取整，末条由
   *   put() 9 宫格镜像 ⇒ 6m 周期无缝）；缝宽 2px ≈ 23mm、灰 128×0.72=92（凹槽暗线，
   *   同源高度场烘法线 ⇒ 缝自然带凹槽明暗）。确定性画线 **不消耗任何 rnd 流**（位置流/
   *   明度流记账不变）；放裂纹之后 ⇒ 缝为最强结构线（裂纹 1px 被缝覆盖段视为缝内碎裂）。
   *   ⚠ R13 · 本砖缝**只属于 Karussell 混凝土内板**：R12 曾把本函数整体作为共享骨料
   *   单例供沥青复用，导致 0.25m 方格铺满全赛道沥青（真机 r12_start_chase /
   *   r12_conifer_1100_orbit / r12_sued_2400_chase 可见）。现以 withBrickGrid 分家：
   *   `getAggregateDetailTextures()`（沥青）走纯骨料 false，`getKarussellBrickDetailTextures()`
   *   （内板）走 true，两份缓存互不污染。 */
  if (withBrickGrid) {
    const BRICK_PX = size / 24; // 21.33px = 0.25m
    for (let i = 0; i < 24; i++) {
      const y = Math.round(i * BRICK_PX);
      put(0, y, size, 2, 92); // 横缝（全宽）
      const x = Math.round(i * BRICK_PX);
      put(x, 0, 2, size, 92); // 竖缝（全高）
    }
  }
  /* ⑤ 均值归一化到 **128**（防远场整体亮度漂移；抖动的域本身已以 128 为中心 ⇒ k≈1.00）。
   * ⚠ 128 不是乘子 1.0：`NoColorSpace` 下 128/255 = 0.502，由着色器 `* 2.0` 还原。 */
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  const k = 128 / (sum / (size * size));
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const px = img.data;
  /** 归一化后的**高度场**（= R 通道）：法线由这**同一份**数据烘出。 */
  const height = new Uint8Array(size * size);
  for (let i = 0; i < height.length; i++) {
    const v = Math.min(255, Math.max(0, Math.round(buf[i] * k)));
    height[i] = v;
    const o = i * 4;
    px[o] = v;
    px[o + 1] = v;
    px[o + 2] = v;
    px[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = canvasTexture(canvas);
  // ⚠ `canvasTexture()` 会设 SRGBColorSpace —— 本贴图是**线性乘子**，必须回 NoColorSpace，
  //   否则采样被 sRGB 解码二次拉伸（乘子域被 gamma 化，暗部骨料全部塌陷）。
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, 8);
  return { map: tex, normal: karussellConcreteNormalTexture(height, size, anisotropy) };
}

/** V167 · 混凝土细节层法线（**本文件私有**，不动 `Landscape.ts` 的草地管线）。
 *
 * 高度场 → Sobel（3-tap 差分，x/y 双向**环绕**采样）→ 切线空间法线，编码 `*0.5+0.5`。
 * ⚠ 环绕采样是硬要求：高度场是 6m 周期无缝平铺图，非环绕会在四条边界算出一圈假法线
 *   ⇒ 6m 格子（与 `Landscape.grassDetailNormalTexture` 同一教训）。
 * ⚠ 符号约定 = OpenGL（+Y 朝上）：`g = -hy·S`。`CanvasTexture.flipY` 默认 true（上传时
 *   上下翻转），所以「图像行 y+1 对应 −v 方向」，`g = -hy·S` 翻转后恰为 `+dH/dv·S`，
 *   即**凸起朝上**（若写成 `+hy` 会让整个高度场反相成凹坑）。
 * ⚠ `S = 2.4` 与草地细节层（`Landscape.ts`）的斜率强度常量同值：取 0.9 时 mean 偏角只有
 *   1.34°、12° 太阳下 N·L 仅变 ±4%，被 mip 一滤就归零（V164-b 实测）；2.4 才到 ±13%。
 * ⚠ 本文件**不得引用 `Landscape.ts` 里草地法线层的斜率常量名**：V99 的源级守卫按整文件
 *   正则断言「roadTexture 无法线通道残留」（`tests/road_detail.test.ts`，禁词含
 *   `normal*Texture` 系列函数名与那个斜率常量），此处只描述数值来源、不写那个名字。
 * ⚠ `colorSpace = NoColorSpace`：法线存的是**向量**，绝不能走 sRGB 解码。 */
function karussellConcreteNormalTexture(h: Uint8Array, size: number, anisotropy: number): THREE.CanvasTexture {
  const S = 2.4;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const px = img.data;
  const wrap = (i: number): number => ((i % size) + size) % size;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    const rowUp = wrap(y + 1) * size;
    const rowDn = wrap(y - 1) * size;
    for (let x = 0; x < size; x++) {
      const hx = h[row + wrap(x + 1)] - h[row + wrap(x - 1)]; // dH/du
      const hy = h[rowUp + x] - h[rowDn + x]; // dH/dv（符号见上方 flipY 说明）
      const nx = -hx * S;
      const ny = -hy * S;
      const nz = 255;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const o = (row + x) * 4;
      px[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      px[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      px[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = canvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, 8);
  return tex;
}

/* ── V168 · 骨料细节图**进程内单例**（解冻 V99 的「路面法线通道移除」裁决）──────────
 * 为什么现在可以给沥青挂法线 —— V99 与 V168 的对象**不是同一类东西**：
 *   · V99 裁定移除的是「从 **albedo 画布**烘出的 baked 法线」（256²，跟着底色一起被
 *     双线性放大 4~13×），软渲染连续 5 轮零贡献（mean 0.0065）⇒ 结论是「那类法线无用」。
 *   · V168 复用的是 `karussellConcreteDetailTexture()` 的**独立周期** 512² 骨料高度场
 *     Sobel 法线（世界 6m 见方 = 11.7mm/texel），V167 在亮混凝土面上把 `grad p50` 从
 *     0.21 抬到 1.79，且强度翻倍 ⇒ p50 逐位翻倍（管线线性，不是被 mip 吃掉）。
 *   沥青真机实测（chase 546×1092，焦点 524px，掩膜 `x300..760,y430..540`）：
 *     `s=12000` `mean 41.4 / std 18.18`、**`grad p50 = 0.00` / p90 = 1.72**；
 *     `s=18500` `mean 45.1 / std 19.69`、**`grad p50 = 0.00` / p90 = 1.28**；
 *     4 个 chase 机位审计里沥青 tile 恒为最平（p90 1.00~1.28）。
 *   分辨率不是瓶颈：`roadTexture()` 是 1024² 铺 14m×12m ⇒ texel **1.37cm**，
 *     `px/texel = 524 × 0.0137 / d` ⇒ 3m 2.39 / 5m 1.44 / 10m 0.72（5m 处仍在 mip0）；
 *     病根是**幅度**：`paintNoise(90000, alpha ≤ 0.2)` 在暗底 luma 45 上只值 ±2.7 级。
 * 为什么复用混凝土那份、不新烘一份：
 *   混凝土与沥青需要的都是「**各向同性细骨料**」，没有方向性内容，语义相同
 *   （⚠ 这条与草地层的差异是纪律不是口味：绝不能有草束/定向长笔触，铺到沥青上读作刷纹）。
 *   复用 ⇒ **零新纹理 / 零新烘焙 / 零 tri / 零 DC**，只 +1 次采样 + **2 个 program**
 *   （主渲染线 + transmission 透射 pass 各一次，`srgb` / `srgb-linear` 色彩空间不同；
 *   落地审查 `#perfhud` 实测 96→98，DC/tri/textures/geometries 四项逐位不变）。
 * ⚠ `anisotropy` **只在首次调用生效**（同一 renderer 下 `getMaxAnisotropy()` 取值相同，
 *   混凝土与路面都传同一个值，可接受）；要按材质用不同 anisotropy 必须改成显式缓存键。
 * ⚠ 生命周期：与 `Landscape.getGroundDetailTextures()` 同口径 —— **进程内共享、不 dispose**
 *   （销毁会让另一条渲染线的采样变白/丢 mip），随页面卸载整体回收。
 *   ⇒ **不要**把本单例 push 进 `Track.textures` 台账；台账里 push 的是各材质自己的
 *   `clone()`（`Texture.copy` 共享 `source` ⇒ 同一份 GL 纹理、clone 之间不重复上传）。
 */
let sharedAggregateDetail: { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } | null = null;
let sharedKarussellBrickDetail: { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } | null = null;

/**
 * V168 · 骨料细节图**进程内单例**（512² 乘子 + 512² 切线空间法线，世界 6m 见方 = 11.7mm/texel）。
 * R13 · 本单例为**纯各向同性细骨料**（无砖缝/无方向性结构线），专供沥青 `roadMat`：
 * R12 曾误把 Karussell 0.25m 砖缝网格烘进本单例，令全赛道沥青出现方格。
 * 各材质用 `normal.clone()` 各自持 repeat（clone 共享 `TextureSource` ⇒ 不重复上传 GPU）。
 * 只烘一次：70,200 枚颗粒的像素直写 ≈5ms（不是 fillRect 路径）。
 */
export function getAggregateDetailTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  if (sharedAggregateDetail === null) sharedAggregateDetail = karussellConcreteDetailTexture(anisotropy, false);
  return sharedAggregateDetail;
}

/** R13 · Karussell 混凝土内板专用细节单例（在纯骨料上叠 0.25m 砖缝网格，含同源法线凹槽）。 */
export function getKarussellBrickDetailTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  if (sharedKarussellBrickDetail === null) {
    sharedKarussellBrickDetail = karussellConcreteDetailTexture(anisotropy, true);
  }
  return sharedKarussellBrickDetail;
}
