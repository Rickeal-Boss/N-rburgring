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
  for (let c = 0; c < crackCount; c++) {
    let x = 70 + crackRng() * (size - 140);
    let y = 70 + crackRng() * (height - 140);
    let dir = crackRng() * Math.PI * 2;
    ctx.strokeStyle = `rgba(20,18,15,${(0.42 + crackRng() * 0.22).toFixed(3)})`;
    ctx.lineWidth = 1.1 + crackRng() * 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 5 + Math.floor(crackRng() * 5);
    for (let sIdx = 0; sIdx < segs; sIdx++) {
      dir += (crackRng() - 0.5) * 0.9; // 随机游走拐弯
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

  // 修补补丁：深色矩形沥青块（不同明度），带边界缝与内部噪点 —— 低频（每周期约 2-3 块）
  // V85 · B5 修补密度 3→5（用户指令「路面裂缝/修补密度」）：种子不动（保确定性）、
  //   只增块数 ⇒ 每 12m tile 多 2 块修补，读作更多补丁的旧沥青。+0 tri/+0 DC（贴图烘焙）。
  const patchRng = makeLcg(0x9b7de1);
  const patchCount = 5;
  for (let p = 0; p < patchCount; p++) {
    const pw = (1.3 + patchRng() * 1.2) * pxPerM; // 1.3~2.5m 宽
    const ph = (1.5 + patchRng() * 1.9) * pxPerM; // 1.5~3.4m 长
    const px0 = 60 + patchRng() * (size - 120 - pw);
    const py0 = 60 + patchRng() * (height - 120 - ph);
    // 补丁基色：比周边略深、色相偏冷灰（新旧沥青明度差），半透明以柔和融入
    const shade = Math.floor(58 + patchRng() * 26);
    ctx.fillStyle = `rgba(${shade},${shade - 2},${shade - 4},${(0.32 + patchRng() * 0.16).toFixed(3)})`;
    ctx.fillRect(px0, py0, pw, ph);
    // 边界缝（补丁周边一圈暗边，读得出补丁轮廓）
    ctx.strokeStyle = 'rgba(16,15,14,0.5)';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(px0, py0, pw, ph);
    // 补丁内细微噪点（不同明度沥青质感）
    const pr = makeLcg(0x5c1 + p * 97);
    for (let i = 0; i < 42; i++) {
      const g = Math.floor(72 + pr() * 44);
      ctx.fillStyle = `rgba(${g},${g - 2},${g - 4},${(0.06 + pr() * 0.11).toFixed(3)})`;
      ctx.fillRect(px0 + pr() * pw, py0 + pr() * ph, 2, 2);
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
 *  绘制引用 + 数值断言，防 P 组影子「改回 1~2px 仍 286 用例全绿」的静默回退。 */
export const SHARP_EDGE_PX = 4;       // 车辙带锐利亮缘宽度 px
export const SHARP_EDGE_LINE_PX = 2;  // 车辙暗线 / 锈斑·磨损斑描边宽度 px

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
  // ⚠ 本 albedo 同时是法线贴图高度源（normalTextureFromCanvas 取同一画布灰度），改动连带影响
  // normalMap（审查 §3.5，条带状法线伪影已按横向 soft 渐变+低段 α 缓解）。
  // ⚠ 契约常量（RUT_BAND_ALPHA_BASE_MIN / RUT_SEG_COUNT）即数值契约，road_detail 数值守卫断言，
  //   删/削弱/调淡任一即红（S1 修复，防「alpha=0 仍绿」）。
  // ── V95 · 局部高对比（审查 §七.5：单像素 max 32<40，面积达标但对比度差一口气）──
  // 车辙带两缘各加 1.5~2px 锐利亮缘（压缩土亮脊，rgba(214,200,176,RUT_EDGE_ALPHA)）+ 紧贴内侧
  // 1px 暗线（凹槽暗缘，rgba(40,34,26,RUT_EDGE_ALPHA*1.15)），v 全高 ⇒ v 无缝保持；读作
  // 压缩土亮脊/凹槽暗缘，局部单点差>40 目标。⚠ 同时是法线高度源，改动连带影响 normalMap（§3.5）。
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
    //   保持，颜色/alpha/随机序列不动。+0 tri/+0 DC。⚠ 同时是法线高度源，连带影响 normalMap
    //   （交外审复核观感）。
    ctx.fillStyle = `rgba(214,200,176,${RUT_EDGE_ALPHA.toFixed(3)})`;
    ctx.fillRect(x0 - 2, 0, SHARP_EDGE_PX, H);
    ctx.fillRect(x1 - 4, 0, SHARP_EDGE_PX, H);
    ctx.fillStyle = `rgba(40,34,26,${(RUT_EDGE_ALPHA * 1.15).toFixed(3)})`;
    ctx.fillRect(x0 + 1, 0, SHARP_EDGE_LINE_PX, H);
    ctx.fillRect(x1 - 5, 0, SHARP_EDGE_LINE_PX, H);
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
 *  单像素差>40 目标）。⚠ 同时是法线贴图高度源，改动连带影响 normalMap（§3.5）。 */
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
  // rgba(110,104,80) 保留。⚠ 本 albedo 同时是法线贴图高度源，改动连带影响 normalMap（§3.5）。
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
    ctx.lineWidth = SHARP_EDGE_LINE_PX; // V98 · 锈斑锐边描边 1px→2px（审查 §七.3 杠杆，常量引用防静默回退）
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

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
 * 尺度：256×256。横 = 路宽 14m；纵 = 8m/tile（带网格 v=s/8），bake 2 条横向板缝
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
  const joint = (y: number): void => {
    ctx.strokeStyle = 'rgba(56,54,50,0.80)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    // 缝旁 1px 浅色高光（读作板缘磨损）
    ctx.strokeStyle = 'rgba(212,211,207,0.42)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, y + 2.8);
    ctx.lineTo(size, y + 2.8);
    ctx.stroke();
  };
  joint(1.5);
  joint(size / 2 + 1.5);
  // P4 混凝土内壁纵向分缝（补板格网）：横向主缝已 4m 一道（v=0/0.5），本次补**纵向次缝**
  // （u=0.25/0.5/0.75，跨宽 14m ⇒ 3.5m 一道），读作 Karussell 内坡混凝土板格（分块）。
  // 浅一档（主缝横、次缝纵），视觉-only，零物理/赛道数值改动。
  const crossJoint = (x: number): void => {
    ctx.strokeStyle = 'rgba(70,68,64,0.45)';
    ctx.lineWidth = 1.6;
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

/* ═══════════════════════════════════════════════════════════════════════
 * V76 · 程序化法线贴图（任务 D · P1 画面观感）
 *
 * 现状：road / kerb / shoulder / armco 四张贴图**只有 albedo**，近景（chase 2.2m、
 * side 1.5m、压路肩）缺少微观起伏，读作「平贴纸」。
 *
 * 高度源（铁律「albedo / normal / roughness 同源」）：直接取各 albedo **画布自身的
 * 灰度**（Rec.601 亮度）作高度场 —— 不另造一套高度噪声，保证三者逐像素同源。
 * 代价：法线只在 albedo 已有的明暗处起伏（骨料/裂缝/压筋/板缝），这正是想要的
 * 「微观起伏」；不会凭空长出与 albedo 无关的凹凸。
 *
 * ⚠ 性能红线：每像素 +1 次 normalMap 采样；不改 flatShading；不新增贴图尺寸档位
 *   （4 张均沿用原 albedo 尺寸：road 1024×880 / kerb 256×256 / shoulder 512×512 /
 *   armco 64×512）。
 * ═══════════════════════════════════════════════════════════════════════ */

/** 四张贴图的法线强度（= Track.ts 的 normalScale，两处必须一致） */
export const NORMAL_STRENGTH = {
  road: 0.4,
  kerb: 0.65,
  shoulder: 0.7,
  armco: 0.6
} as const;

/**
 * 高度画布 → 法线画布（Sobel 3×3；RGB = 切线空间法线，A=255）。
 *
 * 高度取源画布灰度（Rec.601：0.299R + 0.587G + 0.114B）/255。
 * 采样**环绕**（x±w / y±h）⇒ 平铺接缝无缝（4 张贴图全部 RepeatWrapping）。
 * 切线空间（+X 右 / +Y 上，OpenGL 约定）：
 *   n = normalize(−∂h/∂u, −∂h/∂v, 1)，其中 v 与画布 y 反向（three flipY=true）
 *   ⇒ n.y = +∂h/∂y_canvas。
 * ⚠ colorSpace 由调用方设（法线必须是 `THREE.NoColorSpace` 线性数据，铁律）。
 */
export function heightToNormalCanvas(height: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const w = height.width;
  const h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  // 灰度高度场（0..1）
  const hf = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    hf[i] = (src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114) / 255;
  }
  const at = (x: number, y: number): number => {
    const xx = x < 0 ? x + w : x >= w ? x - w : x;
    const yy = y < 0 ? y + h : y >= h ? y - h : y;
    return hf[yy * w + xx];
  };
  const [canvas, ctx] = makeCanvas(w, h);
  const out = ctx.createImageData(w, h);
  const d = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Sobel 3×3 梯度（中心差分 ×2 权重）
      const tl = at(x - 1, y - 1), tc = at(x, y - 1), tr = at(x + 1, y - 1);
      const cl = at(x - 1, y), cr = at(x + 1, y);
      const bl = at(x - 1, y + 1), bc = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = tr + 2 * cr + br - (tl + 2 * cl + bl);
      const dy = bl + 2 * bc + br - (tl + 2 * tc + tr);
      // n = normalize(−dx·s, +dy·s, 1)（+Y 上，见上注释）
      const nx = -dx * strength;
      const ny = dy * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const p = (y * w + x) * 4;
      d[p] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[p + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/**
 * 高度画布 → 法线贴图（NoColorSpace + RepeatWrapping + anisotropy）。
 * ⚠ 铁律：`colorSpace = THREE.NoColorSpace`（法线/粗糙度等线性数据不得走 sRGB 解码）。
 */
export function normalTextureFromCanvas(
  height: HTMLCanvasElement,
  anisotropy: number,
  strength: number
): THREE.CanvasTexture {
  const tex = canvasTexture(heightToNormalCanvas(height, strength));
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/** 取 albedo 生成器的画布（不保留贴图对象；画布内容由固定 LCG 种子决定 ⇒ 确定性） */
function albedoCanvasOf(gen: (a: number) => THREE.CanvasTexture, anisotropy: number): HTMLCanvasElement {
  const tex = gen(anisotropy);
  const canvas = tex.image as HTMLCanvasElement;
  tex.dispose(); // 从未上传 GPU，仅释放 JS 引用
  return canvas;
}

/** 沥青路面法线贴图（高度源 = roadTexture 的 albedo 画布灰度） */
export function roadNormalTexture(anisotropy: number): THREE.CanvasTexture {
  return normalTextureFromCanvas(albedoCanvasOf(roadTexture, anisotropy), anisotropy, NORMAL_STRENGTH.road);
}

/**
 * 路缘法线贴图（高度源 = `karussellConcreteTexture` 的混凝土骨料灰度）。
 * ⚠ 结构说明（铁律「同源」的落地口径）：Track 的路缘 albedo 是 `Track.ts` 内的局部
 *   `kerbTexture()`（红白交替，不在本模块）⇒ 实际材质由 Track 用
 *   `normalTextureFromCanvas(kerbTex.image, …)` 取**同一张画布**保证逐像素同源；
 *   本导出供独立调用/测试使用，高度源取同为硬质路缘的混凝土骨料灰度（近似，已写明）。
 */
export function kerbNormalTexture(anisotropy: number): THREE.CanvasTexture {
  return normalTextureFromCanvas(albedoCanvasOf(karussellConcreteTexture, anisotropy), anisotropy, NORMAL_STRENGTH.kerb);
}

/** 土路肩法线贴图（高度源 = shoulderTexture 的 albedo 画布灰度） */
export function shoulderNormalTexture(anisotropy: number): THREE.CanvasTexture {
  return normalTextureFromCanvas(albedoCanvasOf(shoulderTexture, anisotropy), anisotropy, NORMAL_STRENGTH.shoulder);
}

/** 护栏 Armco 法线贴图（高度源 = armcoTexture 的 albedo 画布灰度） */
export function armcoNormalTexture(anisotropy: number): THREE.CanvasTexture {
  return normalTextureFromCanvas(albedoCanvasOf(armcoTexture, anisotropy), anisotropy, NORMAL_STRENGTH.armco);
}
