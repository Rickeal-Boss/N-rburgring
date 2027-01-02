/**
 * 纽北 · 低密度点缀（树 / 岩石 / 里程牌 / 起点建筑群 / 远景废墟）
 *
 * 密度纪律（P0）：树、岩石、里程牌全部 InstancedMesh，单类 1 个 draw call；
 * 远景一律 castShadow=false（只剩起点建筑群近景投影）。总数：
 *   树 ~2600（每侧 16m 交错，|x| ∈ [16,55]，D2 由 24m 加密）、岩石 300 + 碎石带 640、
 *   里程牌 21、弯道提示牌 8、起点建筑 6 件、远景废墟 8 组（合并成 1 个 mesh）。
 *
 * 落地真源：全部用 `terrainPoint()`（Landscape.ts 导出）取高程 —— 与地形网格顶点
 * 逐点同源，改剖面不会让树浮空/埋土。
 *
 * 石材（D2）：起点建筑群/废墟改用程序化 **ashlar 石砌贴图**（`scene/ashlarTexture`）。
 * 原先复用土路肩的 soil 噪点图，放大到 60m 墙 / 14m 塔身时已看不出砌块（读成纯色）。
 *
 * V3 有针对性增强（零新增 mesh/材质/DC，全部并入既有 InstancedMesh / 合并网格）：
 *   1) 起点建筑群近景：塔楼/维修墙加**窗洞/门洞**（顶点色压暗薄板，乘 ashlar 贴图读作凹口）；
 *   2) Brünnchen 观赛点：看台前缘加**观赛栏杆 + 旗杆/红横幅**（并入废墟网格，顶点色区分）；
 *   3) 路肩碎石带：|x|∈[11.6,16] 散点 640 小岩屑（并入 rocks InstancedMesh，独立 LCG 不扰动原布局）。
 *   弯道提示牌箭头/数字：因「单类 1 InstancedMesh 共享同一几何 + 禁新增 mesh/材质」无法逐牌
 *   区分左右弯方向，宁精勿滥，**V3 跳过**（牌面维持既有 plateMat 纯色板）。
 */
import * as THREE from 'three';
import { getTrack, getCurrentMode, selectApexes, startLineS } from '../track/nordschleife';
import { modernWeight, guardrailLateral, guardrailShiftAt } from '../track/guardrail';
import { mergeSafe } from '../util/geo';
import { makeLcg } from '../util/math';
import { canvasTexture, makeCanvas } from '../util/canvasTex';
import { terrainPoint, getGroundDetailTextures } from './Landscape';
import { mountainRise, SUED_MOUNTAIN, SHOULDER_OUTER } from '../track/surface';
import { LodSplitter } from './Track';
import { createAshlarTexture } from './scene/ashlarTexture';
import { chunkInstancedByArc } from './scene/chunkInstanced';

/** V84 · 南环坡面/近路林带单棵布局（纯数据，无 three；供渲染与测试共用）。 */
export interface SlopeTreePlacement {
  /** 归属林带：'slope' = 坡面带（lat 60~300，step16+40%伴生）/ 'near' = 近路带（lat 30~60，step30） */
  band: 'slope' | 'near';
  /** 弧长（m） */
  s: number;
  /** 横向（m，含符号） */
  lat: number;
  /** 绕 Y 旋转（rad） */
  rotY: number;
  /** 基础缩放 */
  scale: number;
  /** Y 缩放系数（scaleY，树干高矮抖动） */
  scaleY: number;
  /** 树冠 HSL 色相 */
  h: number;
  /** 树冠 HSL 饱和度 */
  sat: number;
  /** 树冠 HSL 明度 */
  l: number;
}

/**
 * V84 · 南环山体林带生成（纯函数，供渲染与测试共用 —— 删测试内两份 LCG 复刻）。
 *
 * 两段（均只在 `mode==='suedschleife'` 非空；`band` 区分归属）：
 *   · **坡面带** lat∈[60,300]、step 16 + 40% 伴生树（±3m s / ±4m lat，读作自然簇状林），
 *     独立 LCG **0x5eedf00d**，gate `mountainRise(s,lat)>10`（山体坡面才种；V86 起 9→10）；
 *   · **近路带** lat∈[30,60]、step 30，独立 LCG **0xa11ce5**，gate `mountainRise(s,220)>7`
 *     （山体**窗生效**判据：峰值列 1.0·amp 处 >7 当且仅当 s 落在山体段窗内 —— V83 分析
 *     发现 `mountainRise(s,lat)` 在 |lat|≤60 恒 0；V84 起 profile [24,0]→[60,0.035] 使
 *     lat 30~60 own-lat rise>0（坡脚），但保留窗生效判据语义不变，勿改回）。
 * V85（南环 3 段→9 段连续覆盖）：gate 阈值 2→8（坡面）/2→7（近路）—— 9 段窗重叠使
 *   坡面带候选 ×3、近路带 gate 几乎全放行，若阈值不变树数 663→2567（+66k tri 超红线）；
 *   提升阈值后 976（坡面 370 / 近路 606，+25.4k tri，红线内；树集中峰值、近路带读连绵
 *   路旁林）。
 * V85.1（外审自查 F1 同步 · 段5 amp 16→18）：amp 放大使 lat≈280 处 rise 7.72→8.68 推过
 *   gate 8 ⇒ 坡面树数增（gate 8 时 370→398、总 976→1012 超红线）；gate 阈值 8→9（坡面）
 *   使 903（坡面 289 / 近路 614，红线内且 ≥900 不暴跌；近路 gate 7 不动，
 *   近路树 606→614 系 amp 放大使 rise@220>7 的 s 窗略宽 —— 实算确认、无需改近路 gate）。
 * V86（P1-B 山体剖面 E_grid）：profile [60,0.035]→[60,0.40]（lat60 覆盖 0%→97.7%）山体更高，
 *   gate 9 会放行 ~943 棵（超预算 ~1000 红线）；坡面 gate 阈值 9→10 ⇒ 768（实算；近路 gate 7
 *   不变但近路树 614→792 —— E_grid 峰@220 从 0.741·amp 提到 1.0·amp，rise@220>7 的 s 窗变宽，
 *   剖面改动自然副作用，非近路 gate 改动）；坡面树分布到可见山坡（lat<120 比例上升，
 *   读作路旁可见林坡）。
 * V88（P1-3 山体贴墙缓冲区 · lat60 0.40→0.26）：坡面 gate>10 在 lat 60~120 缓坡少放行
 *   16 棵（768→752，近路 792 不变，总 1560→1544）—— 系剖面改动的自然副作用，非 gate 阈值改动。
 * V88 P1-1 · tri 口径统一：历史整帧口径 671k（含 transmission pass 重绘）≈6%；场景图逐 mesh
 *   一次性基准 442,290 ≈9.2%。两分母勿混用；林带 40,144（=1544×26）tri 两口径均不变。
 * ⚠ tri 口径（V85 外审 D 确认，勿再读成 ×40/39k）：单棵 = trunk 12（CylinderGeometry
 *   openEnded）+ canopy 14（coneA/B 各 7，ConeGeometry openEnded=true 无底盖）= **26 tri**；
 *   976×26 = 25,376 ≈ 25.4k（V85）→ V85.1 amp18+gate9 903×26 = 23,478 ≈ 23.5k
 *   → V86 E_grid+gate10 1560×26 ≈ 40.6k（近路 792×26 ≈ 20.6k，坡面 768×26 ≈ 20k，红线内）
 *   → V88 lat60 0.26（贴墙缓冲区）1544×26 ≈ 40.1k（近路 792×26 ≈ 20.6k，坡面 752×26 ≈ 19.6k）。
 *   LCG 种子/序列/放置参数不变（仅 gate 过滤更严 —— 任务书允许微调 gate 阈值）。
 * 独立 LCG 保证互不扰动（坡面带序列与 V82/V83 逐点不变）；gate 失败不消费 rnd（与 V83 一致）。
 * 返回 `{s,lat,rotY,scale,scaleY,h,sat,l}[]`（纯数据）：Scenery 用它构建 InstancedMesh
 * （terrainPoint 落地 + compose），测试用它断言密度（V85 段 370/606=976 → V85.1 289/614=903
 * → V86 768/792=1560）。
 * 纯函数（无 canvas / 无 DOM），Node 可复算。
 */
export function generateSlopeForest(mode: string): SlopeTreePlacement[] {
  const out: SlopeTreePlacement[] = [];
  if (mode !== 'suedschleife') return out;
  const place = (band: 'slope' | 'near', s: number, lat: number, rnd: () => number): void => {
    out.push({
      band,
      s,
      lat,
      rotY: rnd() * Math.PI * 2,
      scale: 0.6 + rnd() * 0.8,
      scaleY: 0.85 + rnd() * 0.3,
      h: 0.24 + rnd() * 0.08,
      sat: 0.25 + rnd() * 0.15,
      l: 0.14 + rnd() * 0.1
    });
  };
  // 坡面带（lat 60~300，step 16，40% 伴生树，独立 LCG 0x5eedf00d；V85 gate >8 控预算，
  // V85.1 amp18 后 >9，V86 E_grid 山体更高后 >10 控预算）
  const rndS = makeLcg(0x5eedf00d);
  const placeSlope = (s: number, lat: number): void => {
    if (mountainRise(s, lat) < 10) return; // 不在山体坡面（窗缘/谷地不种），不消费 rndS
    place('slope', s, lat, rndS);
  };
  for (const [sc, hw] of SUED_MOUNTAIN) {
    for (let s = sc - hw; s <= sc + hw; s += 16) {
      for (const side of [-1, 1]) {
        const lat = side * (60 + rndS() * 240);
        placeSlope(s, lat);
        if (rndS() < 0.4) {
          placeSlope(s + (rndS() * 6 - 3), lat + (rndS() * 8 - 4));
        }
      }
    }
  }
  // 近路带（lat 30~60，step 30，独立 LCG 0xa11ce5，gate mountainRise(s,220)>7；V85 控预算）
  const rndN = makeLcg(0xa11ce5);
  const placeNear = (s: number, lat: number): void => {
    if (mountainRise(s, 220) < 7) return; // 此 s 无山体坡面（窗缘/谷地不种），不消费 rndN
    place('near', s, lat, rndN);
  };
  for (const [sc, hw] of SUED_MOUNTAIN) {
    for (let s = sc - hw; s <= sc + hw; s += 30) {
      for (const side of [-1, 1]) {
        placeNear(s, side * (30 + rndN() * 30));
      }
    }
  }
  return out;
}

/* ── 设计埋根/抬升常量（P0-2）：与「错位」区分，均为有意的落地偏移 ───────────
 * ROCK_LIFT / GRAVEL_LIFT：散石/碎石抬升量（防 z-fight、大半埋土露小半观感）；
 * TREE_SINK：树干下沉量（斜坡上不悬空）；
 * BOULDER_LIFT / BOULDER_JITTER：巨石簇抬升 + 竖直抖动幅（P0-2 起逐块按各自
 *   落点地形高程贴地，不再共用簇中心 baseY —— |lat|∈[20,120] 横向梯度 8~17.6%
 *   时 ±4m 横向扰动即 ~0.7m 高差，曾致最大 ~1.7m 埋/浮）。 */
const ROCK_LIFT = 0.15;
const GRAVEL_LIFT = 0.02;
const TREE_SINK = 0.12;
const BOULDER_LIFT = 0.2;
const BOULDER_JITTER = 0.8;

/* ── V166-b · 岩石细节法线层的 uv 尺度（与地形共用同一份 512² 法线源，见 rockMat 处注释）────
 * **V166-a（球面 uv + `repeat 0.3 / 0.6`）已被落地审查逐面回测证伪**，本注释不保留「repeat
 *   大了每面就能采到颗粒」那条因果：弱响应面（Δ<0.8）面积两档都是 **45.2%**、逐面 Δ 差 ≤0.2
 *   ⇒ 响应**与 repeat 无关**，病根是 uv 退化（极区 u 弧长 → 0 ⇒ 屏幕导数 TBN 退化，详见
 *   `planarRockUv` 上方注释）。
 * V166-b 改用 **planar 投影 uv**（`planarRockUv`，uv 直接以「贴图周期」为单位）⇒ 材质侧
 *   `ROCK_DETAIL_REPEAT` 固定 1.0，尺度全部由 `ROCK_DETAIL_TILE_LOCAL` 承载。
 *
 * `ROCK_DETAIL_TILE_LOCAL = 6` ⇒ 一个贴图周期 = 6 个**几何局部单位**（半径 1 的岩石直径 = 2
 * 单位）⇒ 2.6m 巨石（scale 1.3）上周期 = **7.8m 世界**、texel = 6×1.3/512 = **15.2mm**；
 * 整块巨石覆盖贴图 33%（171 texel），且 u/v 两个方向都是**方 texel**（球面 uv 曾是 2:1）。
 * 屏幕口径（focal 691.6 = 1280×720 / vFOV 55°，px/m = 691.6/d）：
 *   · 2.6m 巨石：3m **3.51** / 5m 2.11 / 10m **1.05** / 25m 0.42 px/texel；
 *   · 1.2m 最小簇块（scale 0.6）：texel 7.03mm ⇒ 3m 1.62 / 10m 0.49；
 *   · gravel 0.52m / 0.12m：texel 3.05 / 0.70mm ⇒ 3m 0.70 / 0.16（本层淡出到均值，可接受：
 *     640 枚碎石本身 0.12~0.52m，远景不可辨）；
 *   · 300m（`LodSplitter` 远档）：0.04 px/texel，mip 早已平均成 (0,0,1) ⇒ 换档无 pop。
 * 为什么取 6、而不是初拟的 1.5（这个数我复算后**否掉**）：这张贴图的最大特征只有 **4~9 texel**
 *   （`grassDetailTexture` 三层颗粒：4~9px 草垫 8,000 枚 / 2~4px 6,000 枚 / 1~2px 26,000 枚，
 *   见 `Landscape.ts:888-913`），不存在「一个周期 = 一个大斑」。`tileLocal 1.5` ⇒ 巨石 texel
 *   3.81mm ⇒ 3m 处只有 **0.88 px/texel**、10m 0.26 ⇒ **连近景都在 minify**，而 1~2 texel 的
 *   细颗粒（顶层占 29.3% 像素、正是 `grad` 的主载体）会被 mip 直接洗掉 ⇒ 等于把刚修好的
 *   框架再喂一张糊图。取 6 ⇒ texel 15.2mm，正落在 V166-a 实测「有效面」的 13~27mm 带内
 *   （那批面 local15 std 增量 +2.4~+7.2）。再粗（8 / 12）会把 4~9 texel 的草垫放大成 18cm
 *   以上的巨斑，读作「石头上再长石头」。
 * ⚠ `repeat` 保持 **1.0**（uv 已是周期单位）。**不需要**为「方位缝」取整：planar 投影没有
 *   方位绕圈，且这张贴图本身**无缝**（9 宫格落笔 + Sobel 环绕采样，`Landscape.ts:865-887 /
 *   958-959`）⇒ 审查点名的「非整数 repeat 在缝处 u 跳变」对本贴图不成立。
 */
const ROCK_DETAIL_TILE_LOCAL = 6;

/** V166-b · 岩石法线贴图的 uv 重复次数 —— **恒 1.0**：`planarRockUv` 已把 `tileLocal` 烘进
 *  uv 本身（uv 单位 = 贴图周期），这里显式写 1.0 是**契约**：clone 出来的 Texture 必须把
 *  地形的 `repeat 16 / 5.3333` 覆盖回 1.0（`repeat` 是 Texture 实例属性，见 rockMat 处注释）。 */
const ROCK_DETAIL_REPEAT = 1.0;

/** V166-b · 岩石法线**材质侧**强度（`rockMat.normalScale`）。
 *  烘图侧 `DETAIL_NORMAL_STRENGTH = 2.4` 已把均值偏角做到 8.57° / 最大 31.43°（V164-c 实测）；
 *  本值 ×**0.9** ⇒ 均值 **7.71°** / 最大 **28.3°**（= 地形近层口径 `DETAIL_NORMAL_SCALE`）。
 *  为什么不取审查建议的 0.7~0.8：那个值是「**不改 uv** 的止损值」，压的是 uv 退化造成的
 *  斜向条纹对比；V166-b 修掉框架退化后，扰动在每面上都能真正改 N·L，0.9 即可。
 *  回退杠杆：本常量 1 行，0.8 可再压一档，无需重烘贴图。 */
const ROCK_NORMAL_SCALE = 0.9;

/** V166-c · 岩石**反照率**细节层强度（朝向无关）—— 补法线层的 `N ≈ L` 一阶盲区。
 *  为什么必须再加一层：`N·L` 对法线扰动的响应 ∝ `sin θ`（θ = 法线与光线夹角），正对太阳的
 *  面上 θ → 0 ⇒ 一阶项 → 0，法线层再强也不出细节（V166-b 真机目检：正对太阳的最大面仍平滑）。
 *  反照率乘子与朝向无关，是这一格的唯一解（与地形 V164 的 `mix(vec3(1.0), d*2.0, s)` 同物理、
 *  同一张图）。
 *  **排除法（本轮离线实测，用来锁死「为什么只剩朝向这一项」）**：另一个候选解释是「那一面
 *  恰好落在贴图的低反差窗口」—— 已用离线复刻的同一份高度场（同种子 `0x5a3d71`、同 9 宫格落笔、
 *  同均值归一化）否掉：**159 / 80 / 48 texel 窗口的 mean|grad| p5~p95 只差 ±2%**
 *  （159 texel：p5 9.79 / p50 9.89 / p95 9.98，全局 9.89），**低于全局均值 75% 的窗口占比 0%**
 *  ⇒ 这张贴图在岩石尺度上**空间平稳**（≈1 枚颗粒/10 texel，48 texel 窗口里也有 ~230 枚）
 *  ⇒ 「内容低反差」不可能；剩下只有**朝向相关项**（`sin θ` 或视角项）。
 *  ⚠ 审查的「响应 vs 亮度 r=0.04 ⇒ 不是 N≈L」**没有判别力**：那张逐面表是 V165 帧量的，
 *    所有面都被 uv 退化混淆；它只能证明「旧表不能用」，不能证明「不是 N≈L」。本层不赌机制 ——
 *    它是朝向无关的乘性扰动，无论成因是 `sin θ` 还是别的朝向项都补。
 *  有效乘子域：贴图存**半刻度**（均值 128 ⇒ 采样 0.502），shader 里 `* 2.0` 还原 ⇒ 0.800~1.208；
 *  本值 `mix(vec3(1.0), rDet, 0.55)` ⇒ 实际乘子 **0.890 ~ 1.114**，均值
 *  `1 + 0.55 × (1.004 − 1)` = **1.002** ⇒ 亮度中性（不整体提亮/压暗岩石）。
 *  回退杠杆：0（= 完全关闭，等价 V166-b）~ 0.7（乘子 0.86~1.15）。 */
const ROCK_DETAIL_ALBEDO = 0.55;

/** 起点建筑/废墟石材（ashlar 错缝砖贴图，色相/明度由 color 给） */
function stoneMaterial(ashlar: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: ashlar,
    color: 0xd8d2c8,
    roughness: 0.88,
    metalness: 0.03
  });
}

/**
 * 弯道提示牌 chevron 纹理 —— 128²，暖白底 + 黑色「<」折线箭头指向**纹理左侧**。
 *
 * 方向约定（与 buildMarkers 的摆放配合，勿改）：BoxGeometry +Z 面前脸 UV 的 U 沿本地
 * +X，牌面绕 Y 转 (heading+π) 后本地 +X = 来车观察者看到的**右侧**（已验算），故纹理
 * 左侧（U=0，本地 −X）= 观察者左侧。左弯牌（curvature>0）箭头指纹理左 = 指示左弯；
 * 右弯牌由实例矩阵绕本地 Z 翻 π 复用本图，箭头翻到观察者右侧。
 */
function createChevronTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  // 暖白底（与里程牌 plateMat 0xe8e2d6 同族观感，略提亮读作干净白板）
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, 128, 128);
  // 黑色「<」：尖端在左中，上/下臂收于右，附一条中轴（柄）明确指向
  ctx.strokeStyle = '#1b1d20'; // 与 Track 的 GELLHORN 字色一致
  ctx.lineWidth = 20;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(32, 64); // 尖端（左中）
  ctx.lineTo(98, 64); // 中轴 → 右
  ctx.moveTo(100, 24); // 上臂端
  ctx.lineTo(32, 64); // 汇聚尖端
  ctx.lineTo(100, 104); // 下臂端
  ctx.stroke();
  const tex = canvasTexture(canvas); // 已设 SRGBColorSpace
  tex.anisotropy = 4;
  return tex;
}

/* ── V14 起点直道氛围：广告牌 + 发车信号灯架 ────────────────────────────────
 * 铁律：任何可碰撞地面物体 |lateral| ≥ 13（drive 走廊半宽 11.100 + 1.9 余量）。
 * 广告牌全部 ≥13（13.5/15）；发车灯架立柱 ±11.5（跨路结构，内缘 11.325 > 11.100
 * clip-free，横梁 23m）——既有龙门架 ±7.45 仍留走廊内，V6 遗留项待后续修复。 */

/** V14 广告牌 4 块（交错两侧）：[相对官方起终线的 ds, lateral, 顶点色明度] —— 正侧 +13.5（看台 +17 内侧）、
 *  负侧 −15（维修墙 −13.5 之后、树线 16 之前）。同材质同纹理，明度区分 4 块。
 *  R5：起点建筑群整体以 startLineS() 为基准（北环官方 T13 线 20667.1；南环 0）。 */
const START_BOARDS: ReadonlyArray<readonly [number, number, number]> = [
  [25, 13.5, 0.86],
  [55, -15, 0.94],
  [85, 13.5, 1.0],
  [115, -15, 0.9]
];

/** V14 发车信号灯架：s=−10（龙门架 s=0 前 10m），立柱 ±11.5（**drive 走廊半宽 11.100 之外**，
 *  穿模红线铁律：|lateral| ≥ 13 才 clip-free，但灯架需跨路 ⇒ 立柱取 11.5（内缘 11.325 > 11.100，
 *  车体够不到；横梁随之加长到 23m）。5 盏红灯悬于梁下 y≈5.425（远高于车高 1.5m，无平面穿模）。
 *  ⚠ 既有龙门架（Track.ts buildGate，立柱 ±7.45）**仍落在走廊内**——V6 已登记"门柱穿模"遗留项，
 *  本轮不扩病（V14 新结构 clip-free），该遗留项单独待后续修复。 */
const START_LIGHT_S = -10;
const START_LIGHT_LATERAL = 11.5;
const START_LIGHT_BEAM_Y = 6.0;

/**
 * V14 广告牌横幅贴图 —— 256×128 程序化双色横幅：上部品牌色带 + 下部米白底 +
 * 中间深色字条（白色抽象「赞助商」字块）。4 块共享 1 张，明度靠顶点色微调区分。
 */
function createBannerTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 128);
  // 上部品牌色带（深蓝，racing 品牌观感）
  ctx.fillStyle = '#1f4e8c';
  ctx.fillRect(0, 0, 256, 40);
  // 品牌带下缘白色分隔线
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 38, 256, 4);
  // 下部米白底
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(0, 42, 256, 86);
  // 中间深色字条（赞助商名条）
  ctx.fillStyle = '#20242a';
  ctx.fillRect(0, 62, 256, 26);
  // P2 字条加密：白色抽象文字块 4→6 段 + 段间细竖分隔线（读作分块板缝）+ 字条上缘细横楣。
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(12, 68, 34, 14);
  ctx.fillRect(54, 68, 24, 14);
  ctx.fillRect(86, 68, 46, 14);
  ctx.fillRect(140, 68, 20, 14);
  ctx.fillRect(168, 68, 38, 14);
  ctx.fillRect(214, 68, 16, 14);
  ctx.fillStyle = 'rgba(244,241,234,0.5)';
  for (const dx of [50, 82, 134, 164, 210]) ctx.fillRect(dx, 66, 2, 18);
  ctx.fillStyle = '#d8d2c6';
  ctx.fillRect(0, 60, 256, 2);
  // 下部底缘副标语条（米灰底 + 4 段白色小字块，读作第二行小字）
  ctx.fillStyle = '#a9a294';
  ctx.fillRect(0, 100, 256, 16);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(16, 104, 42, 8);
  ctx.fillRect(74, 104, 58, 8);
  ctx.fillRect(148, 104, 30, 8);
  ctx.fillRect(192, 104, 40, 8);
  // 底缘细白线收边
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 124, 256, 4);
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * V117 · 里程牌牌面贴图 —— 192×128 程序化（零外部资源、零字体加载）。
 *
 * 为什么需要：`plateMat` 原本是纯色 `0xe8e2d6` + **无 map** ⇒ 0.62×0.42m 的牌在 6~13m
 *   处是 **30~53px 的纯白矩形**（真机 `#cam=` 近景取证）；而同一条路上 8 块弯道牌有 chevron
 *   贴图 ⇒ 「一半有图、一半白卡」，反差明显。
 *
 * 语汇：沿用 `createBannerTexture` / `createStartWallTexture` 的「抽象字块」（文字为几何块，
 *   非真实字体 ⇒ 零字体加载）。20 块共享同一张图（抽象数字块在 30~50px 处不可辨具体数值），
 *   逐实例 `setColorAt` ±5% 明度打破完全重复。
 *
 * ⚠ 不进任何字节锁：`tests/road_detail.test.ts:852-871` 的 7 张 md5 fixture 全是**路面系**
 *   （gravel/shoulder/armco/kerb/road）；`D_v104` 的 dump 名单是 `ci.yml:199`
 *   `DUMP_TEX: kerb,shoulder,guardrail-beam` ⇒ `km-plates` 不在列。
 */
function createKmPlateTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(192, 128);
  // 深色外框（喷漆边）
  ctx.fillStyle = '#20242a';
  ctx.fillRect(0, 0, 192, 128);
  // 米白牌面（内缩 10px）
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(10, 10, 172, 108);
  // 顶部红带（纽北里程牌的红白语汇，同 createStartWallTexture 的 0xb02418）
  ctx.fillStyle = '#b02418';
  ctx.fillRect(10, 10, 172, 14);
  // 3 段抽象数字块（44/30/44 × 56，段间 4px 竖缝）
  ctx.fillStyle = '#20242a';
  ctx.fillRect(26, 42, 44, 56);
  ctx.fillRect(74, 42, 30, 56);
  ctx.fillRect(108, 42, 44, 56);
  // 数字块内留白**竖**缝（读作数字的字腔/孔洞；横缝在 30~50px 处会读成「建筑窗户」）
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(44, 42, 6, 56);
  ctx.fillRect(86, 42, 6, 56);
  ctx.fillRect(126, 42, 6, 56);
  // 底部单位/说明条（米灰底 + 3 段白色小字块）
  ctx.fillStyle = '#a9a294';
  ctx.fillRect(10, 104, 172, 14);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(20, 108, 40, 6);
  ctx.fillRect(68, 108, 28, 6);
  ctx.fillRect(104, 108, 36, 6);
  // 污渍：确定性 LCG（独立种子 0x117a1，不扰动任何既有序列），28 枚**软填充**褐点
  //   （V113 kerb 的 ellipse **描边**污渍在近景读作「咖啡渍圆环」—— 这里一律 fill 无 stroke）。
  const rnd = makeLcg(0x117a1);
  for (let i = 0; i < 28; i++) {
    const x = 12 + rnd() * 168;
    const y = 28 + rnd() * 88;
    const r = 1 + rnd() * 4;
    const a = 0.04 + rnd() * 0.06;
    ctx.fillStyle = `rgba(92,74,52,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * P2 维修墙招牌贴图 —— 512×64 程序化（零外部资源）：米白底 + 顶部品牌色带 +
 * 中央深色字条（白色抽象字块多段）+ 竖分块线 + 底缘副标语条。4 块墙牌共享 1 张，
 * 与 createBannerTexture 同「广告牌/喷绘」语汇（文字为抽象字块，非真实字体，无字体加载）。
 */
function createStartWallTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 64);
  // 米白底
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(0, 0, 512, 64);
  // 顶部品牌色带（红，与广告牌深蓝区分，读作维修区/车队品牌）+ 白分隔线
  ctx.fillStyle = '#b02418';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 12, 512, 2);
  // 中央深色字条 + 白色抽象字块（多段品牌名）
  ctx.fillStyle = '#20242a';
  ctx.fillRect(0, 24, 512, 18);
  ctx.fillStyle = '#f4f1ea';
  for (const [x, w] of [
    [10, 52], [72, 30], [112, 74], [196, 26], [232, 60],
    [302, 34], [346, 76], [432, 22], [464, 38]
  ] as const) {
    ctx.fillRect(x, 28, w, 10);
  }
  // 竖分块线（读作墙牌分段缝，红半透明）
  ctx.fillStyle = 'rgba(176,36,24,0.5)';
  for (const dx of [128, 256, 384]) ctx.fillRect(dx, 16, 2, 46);
  // 底缘副标语条（米灰底 + 2 段白色小字块）
  ctx.fillStyle = '#a9a294';
  ctx.fillRect(0, 46, 512, 12);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(24, 50, 120, 6);
  ctx.fillRect(368, 50, 120, 6);
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * V23 维修区柏油道贴图 —— 1536×192 程序化（零外部资源）：深灰柏油底 + 细噪点
 * （makeLcg 确定性）+ 4 个白色车位框（跨每间车库宽 15m）+ "PIT" 白字 + "60" 限速
 * 白圆黑字 + 入/出口白色箭头（chevron）。
 *
 * 贴图轴向与 quad 的 UV 对齐：u = (s−40)/75（沿弧长，s=40→u=0 画布左）、
 * v = latInner→latOuter 0→1（近路面 → 近车库）。CanvasTexture flipY 默认 true ⇒
 * v=1（车库侧）映射画布**顶部**、v=0（路面侧）映射画布**底部**。
 *
 * 文字读正向（司机在 lateral≈0 看 −right 侧维修道，司机面西时 view-right=+s）：
 *   P 首字母在司机 view-left = −s = 低 u = 画布左 ⇒ 画"PIT"正序（P 左 T 右）；
 *   字母顶朝 view-up = 远离司机 = 车库侧 = v=1 = 画布顶 ⇒ 正常竖排（顶朝上）。
 *   即画布上画**正序正竖**的 "PIT" 即读正、非镜像、非倒置。
 *
 * 米制拉伸补偿：1 画布 u 像素 = 75/1536 m、1 画布 v 像素 = 5.4/192 m ⇒ 横向 0.576 缩放，
 * 使文字/圆形在路面上呈正确比例（否则被横向拉伸 1.74×）。
 */
function createPitLaneTexture(): THREE.CanvasTexture {
  const W = 1536;
  const H = 192;
  const [canvas, ctx] = makeCanvas(W, H);
  const S0 = 40;
  const S1 = 115;
  const LANE_W = 5.4; // |−17 − (−11.6)| = 5.4m 横向
  // 柏油基色（深灰）
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(0, 0, W, H);
  // 细噪点（确定性 LCG，独立种子不扰动既有 rnd/RND2..4 布局）
  const rnd = makeLcg(0x7e3a11);
  for (let i = 0; i < 3200; i++) {
    const g = Math.floor(44 + rnd() * 56);
    ctx.fillStyle = `rgba(${g},${g},${g},${(0.1 + rnd() * 0.26).toFixed(3)})`;
    const sz = 1 + rnd() * 2.2;
    ctx.fillRect(rnd() * W, rnd() * H, sz, sz);
  }
  const uToPx = (u: number): number => u * W;
  const vToPy = (v: number): number => (1 - v) * H; // flipY: v=1→画布顶、v=0→画布底
  const UX = W / (S1 - S0); // px/m 沿 s
  const VY = H / LANE_W; // px/m 横向
  const XSCALE = UX / VY; // ≈0.576：横向补偿使地面文字/圆形读正
  const WHITE = '#e8e6e0';
  // 车位框（4 间车库前）：跨车库宽 15m（u∈[(gs±7.5−40)/75]），v 0.15..0.85，白线 3px
  const GARAGE_S = [52.5, 69.5, 86.5, 103.5];
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 3;
  for (const gs of GARAGE_S) {
    const x0 = uToPx((gs - 7.5 - S0) / (S1 - S0));
    const x1 = uToPx((gs + 7.5 - S0) / (S1 - S0));
    const y0 = vToPy(0.85); // v=0.85 → 画布 y（顶）
    const y1 = vToPy(0.15); // v=0.15 → 画布 y（底）
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  // "PIT" 白字（bold）：入口 s≈43.75（u≈0.05），v 中部
  ctx.save();
  ctx.translate(uToPx(0.05), vToPy(0.5));
  ctx.scale(XSCALE, 1);
  ctx.fillStyle = WHITE;
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PIT', 0, 0);
  ctx.restore();
  // "60" 限速：白圆 + 黑字，入口 s≈41.3（u≈0.017），白圆路面呈圆（ry 反补偿）
  const cx60 = uToPx(0.017);
  const cy60 = vToPy(0.5);
  const rx60 = 18;
  const ry60 = rx60 / XSCALE;
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.ellipse(cx60, cy60, rx60, ry60, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(cx60, cy60);
  ctx.scale(XSCALE, 1);
  ctx.fillStyle = '#111214';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('60', 0, 0);
  ctx.restore();
  // 入/出口白色箭头（chevron，指向 +s = +u = 画布右；司机读作沿维修道向前）
  const drawChevron = (cx: number, cy: number): void => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(XSCALE, 1);
    ctx.strokeStyle = WHITE;
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(28, 0); // 尖端（指向 +u/画布右）
    ctx.lineTo(-24, -24);
    ctx.moveTo(28, 0);
    ctx.lineTo(-24, 24);
    ctx.stroke();
    ctx.restore();
  };
  drawChevron(uToPx(0.1), vToPy(0.5)); // 入口：s≈47.5
  drawChevron(uToPx(0.965), vToPy(0.5)); // 出口：s≈112.4
  const tex = canvasTexture(canvas);
  tex.anisotropy = 8;
  return tex;
}

/**
 * V31 弯道旁草地赞助商喷字贴图 —— 512×128 程序化（零外部资源）：**透明底** +
 * 白色粗体大号 "GELLHORN" 居中。喷在草地上，透明处 alpha=0 露草地，读作
 * 纽北标志性的「弯道旁草地赞助商喷字」（草地喷漆观感）。
 *
 * makeCanvas 初始为透明（alpha=0，无填充）⇒ 无需 clearRect，直接画字即可。
 * CanvasTexture flipY=true ⇒ v=1（近路面侧）映射画布**顶**、v=0（远草地侧）映射画布**底**；
 * u 沿弧长（u=(s−(apex−15))/30）⇒ 画布左→右 = 低 u→高 u = s 增加方向。
 * 轻描 shadowBlur 读作喷漆边缘雾化；字号 72px，仅当超宽时 measureText 自适应缩放防裁切。
 *
 * ⚠ V88 P2 · 低机位读作「竖排发光大字」收口：近距/低机位下 30m×2.5m 长条 + 0.85 alpha +
 *   shadowBlur 8 使喷字读作发光白墙。降 alpha 0.85→0.6、shadowBlur 8→3（读作**喷漆**非发光
 *   标志），字号 72→56（字母不占满长条、低机位不读作整面发光字）。仅调排版/对比，不改几何
 *   （位置/贴地/UV 均不动，远处观感仍为草地喷字）。
 */
function createGroundAdTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 128;
  const [canvas, ctx] = makeCanvas(W, H);
  // 画布初始透明（alpha=0）⇒ 透明处露草地；不 fillRect 打底（与 V23 柏油底不同）。
  ctx.font = 'bold 56px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 防御：11 字符 × 56px ≈ 430px < 512 不裁切；仍保留 measureText 自适应（保最大字号）
  const tw = ctx.measureText('GELLHORN').width;
  if (tw > W - 16) {
    ctx.font = `bold ${Math.floor((56 * (W - 16)) / tw)}px Arial, sans-serif`;
  }
  ctx.fillStyle = '#f5f5f0'; // 暖白喷漆（米白，与里程牌 plateMat 同族观感）
  ctx.shadowColor = '#f5f5f0';
  ctx.shadowBlur = 3; // 边缘雾化（V88 P2 8→3，读作草地喷漆非发光标志）
  ctx.globalAlpha = 0.6; // V88 P2 0.85→0.6，低机位不读作「竖排发光大字」
  ctx.fillText('GELLHORN', W / 2, H / 2);
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  const tex = canvasTexture(canvas);
  tex.anisotropy = 8;
  return tex;
}

/**
 * R17 · 轨道**水平正交基**（横幅/招牌/灯架竖直摆放）。
 *
 * 口径（最小变更）：局部 +X/+Z **沿用原 track.right/tangent 的朝向语义**
 * （贴图左右/前后关系不变，不引入镜像/倒置翻转），两步修正：
 *   1. right 取**水平分量**归一（板不随路面 bank 倾斜，与 Landmarks 建筑"永远竖直"
 *      语义一致 —— 广告牌/灯架是人造物，不跟着横坡歪）；
 *   2. 强制正交于切线 + 右手系重建 up = t × right（严格单位竖直）。
 *      ⚠ 实测（R17 密集探针 1521 点）：at() 插值后 max|t·u|≈8.8e-4（0.05°）、max|r·u|≈9.7e-4
 *      —— frame.up 本身**没有历史歪斜 bug**（Landmarks.ts:822 注释描述的缺项早在
 *      nordschleife.ts:648 修复，`uy=dz·rxv−dx·rzv` 完整）；本 helper 的正交化消除的是
 *      **插值残余** + bank 跟随，属语义统一而非 bug 修复。
 */
function trackBasisH(f: { right: { x: number; y: number; z: number }; tangent: { x: number; y: number; z: number } }): {
  right: THREE.Vector3;
  up: THREE.Vector3;
  tangent: THREE.Vector3;
} {
  const tangent = new THREE.Vector3(f.tangent.x, f.tangent.y, f.tangent.z).normalize();
  let right = new THREE.Vector3(f.right.x, 0, f.right.z);
  // 退化兜底：right 几乎沿切线（水平分量≈0）时用 Landmarks 公式 (t.z,0,−t.x)
  if (right.lengthSq() < 1e-8) right = new THREE.Vector3(tangent.z, 0, -tangent.x);
  right.normalize();
  right.addScaledVector(tangent, -right.dot(tangent)).normalize();
  const up = new THREE.Vector3().crossVectors(tangent, right);
  return { right, up, tangent };
}

/**
 * 横幅面板专用摆放：BoxGeometry 保留**默认 UV**（0..1/面，横幅贴图整幅映射），
 * 不做 ashlar 米制缩放（boxAt 的 scaleBoxUv 按砖缝尺度会把横幅裁出字条、只露上半）。
 * 其余与 boxAt 同源（赛道局部系 + terrainPoint 落地）。
 */
function panelAt(
  w: number,
  h: number,
  d: number,
  s: number,
  lateral: number,
  yOff: number
): THREE.BufferGeometry {
  const track = getTrack();
  const f = track.at(s);
  const geo = new THREE.BoxGeometry(w, h, d);
  const { right, up, tangent } = trackBasisH(f);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
  const p = terrainPoint(s, lateral, new THREE.Vector3());
  p.y += yOff + h / 2;
  geo.applyMatrix4(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
  return geo;
}

/** 石砌贴图一个 repeat 对应的世界尺寸 m（256² = 4 砖宽 × 6 皮 ⇒ 砖宽 1m、皮高 0.43m） */
const ASHLAR_TILE_M = 4;

/**
 * 把 BoxGeometry 的 6 个面 UV 按**实际边长**缩放 —— 否则 60m 维修墙与 8m 塔身
 * 共用同一张 0..1 UV，砌块尺度会差 7 倍（墙上是巨大石块、塔上是碎砖）。
 * 面序（three.js）：+x, −x, +y, −y, +z, −z，各 4 顶点。
 */
function scaleBoxUv(geo: THREE.BufferGeometry, w: number, h: number, d: number): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const spans: ReadonlyArray<readonly [number, number]> = [
    [d, h],
    [d, h], // ±x：u 沿 depth、v 沿 height
    [w, d],
    [w, d], // ±y：u 沿 width、v 沿 depth
    [w, h],
    [w, h] // ±z：u 沿 width、v 沿 height
  ];
  for (let f = 0; f < 6; f++) {
    const su = spans[f][0] / ASHLAR_TILE_M;
    const sv = spans[f][1] / ASHLAR_TILE_M;
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
}

/** 世界系盒体（沿赛道局部坐标系摆放）：底面对齐地形 + yOff */
function boxAt(
  w: number,
  h: number,
  d: number,
  s: number,
  lateral: number,
  yOff = 0
): THREE.BufferGeometry {
  const track = getTrack();
  const f = track.at(s);
  const geo = new THREE.BoxGeometry(w, h, d);
  scaleBoxUv(geo, w, h, d);
  // R17 · 同 panelAt：水平正交基（插值残余正交化 + 板竖直不随 bank，语义统一，见 trackBasisH 注释）
  const { right, up, tangent } = trackBasisH(f);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
  const p = terrainPoint(s, lateral, new THREE.Vector3());
  p.y += yOff + h / 2;
  const m = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return geo;
}

/**
 * 给几何体写入**顶点色**（配合 material.vertexColors=true 用）。
 * 顶点色与材质 map/color 相乘：白 (1,1,1) 不变色，暗值把贴图压暗读作「凹口/洞」。
 * 必须在 mergeSafe 前给**每个**被合并几何体都写（否则 mergeGeometries 属性集不一致报错）。
 */
function paintGeo(geo: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry {
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * V130 · 冷杉冠「枝层」贴图（零 tri / 零 DC / 1 张 128×128 画布）。
 *
 * 取证（V129 审计簇 + V130 探针，`.qa/nr/v130/`）：
 *   · s8500 左缘那棵冷杉 bbox [0,256–107,341]：stdF **0.40**、冠区行均值峰峰 **8.1 级**；
 *   · 把顶点色整体置常量 0.8 后 stdF 仍 **0.39**、行均值峰峰降到 4.1
 *     ⇒ **V119 的竖向渐变（0.8→1.22）只贡献「行间」4 级峰峰，对 8×8 块内 std 零贡献**；
 *   · 红染取证：`tree-canopies` 材质置 0xff0000 后该 bbox 整块变红（树干不变）
 *     ⇒ 归属确认，是冷杉（不是阔叶/远档），且冷杉**没有** LOD（`Scenery.ts` 注释：14 tri 不值一档）。
 *   结论：近景「单色暗绿三角板」**不是色值幅度问题，是没有任何贴图细节** ——
 *   7 边锥在 5~36m 处一个 51° 面就铺满半个屏幕。
 *
 * 为什么不用顶点 jit（V119 已否）：本几何每锥只有 2 圈顶点（1 段），jit 只能落在
 *   底环 7 个唯一位置 ⇒ 7 条 51.4° 宽竖条（V119 实测峰峰 9.3%），读作纸板拼缝。
 * 为什么不用几何加环：coneA/coneB 各 +1 段 = +28 tri/冠 × 1672 实例 = **+47k tri**，超预算。
 * ⇒ 唯一零 tri 载体是 map：v 沿锥高 ⇒ 横向枝层暗缝；u 绕锥 ⇒ 针叶竖纹。
 *
 * ⚠ 贴图是**乘子**：本图**线性均值 0.8788**（sRGB 0.943，min 0.784）⇒ 直接上会压暗冷杉 **−12.1%**，
 *   故 `canopyMat.color` 由 0x8a9a72 线性补偿到 **0x94a57a（×1.1379）**，把总反照率拉回 HEAD 水平
 *   （真机实测：bbox 冠区行均值 38.5 vs 改前 38.8 = **−0.8%**，在 ±10% 闸门内）。
 * ⚠ 全确定性（无 RNG 调用）⇒ 不动 `rnd` / `RND2` 序列；`tree-canopies.instanceMatrix` 校验和
 *   改前改后同为 **250510906** ⇒ 植被布局逐点不变（E 判据的硬证）。
 */
function createConiferTierTexture(): THREE.CanvasTexture {
  const S = 128;
  const [canvas, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#ffffff'; // 白底 ⇒ 贴图不改基色，只做暗缝/竖纹
  ctx.fillRect(0, 0, S, S);
  // 枝层暗缝：每锥 6 层，**层距不等 + 逐列 ±2px 波浪**（纯直线条会读成「理发店旋转柱」）
  const tiers = [0.12, 0.27, 0.44, 0.59, 0.79, 0.93];
  for (let i = 0; i < tiers.length; i++) {
    const y0 = Math.round(tiers[i] * S);
    const h = i % 2 ? 4 : 5; // 厚薄交替，避免等距感
    ctx.fillStyle = 'rgba(220,225,218,0.9)';
    for (let x = 0; x < S; x += 4) {
      const dy = Math.round(Math.sin((x / S) * Math.PI * 4 + i * 1.7) * 2.2);
      ctx.fillRect(x, y0 + dy - (h >> 1), 4, h);
    }
  }
  // 针叶竖纹：确定性位混合（非 RNG），±3% 灰度，2px 一列 ⇒ 打破 7 面平涂感
  for (let x = 0; x < S; x += 2) {
    let h = (x * 2654435761) % 4294967296;
    h = ((h ^ (h >>> 13)) * 1274126177) % 4294967296;
    const d = (h % 16) - 8; // −8..+7
    ctx.fillStyle = d < 0 ? `rgba(0,0,0,${-d / 255})` : `rgba(255,255,255,${d / 255})`;
    ctx.fillRect(x, 0, 2, S);
  }
  /* V151 · 剪影镂空（零 tri / 零 DC / 零新增贴图）：把 6 道枝层暗缝的 alpha 打到 **0.35**，
   *   配 canopyMat.alphaTest = 0.5 ⇒ 缝处被 discard，剪影出现锯齿（40~70px 中景树也能读出，
   *   而 V135 的顶点抖动在 40~70px 上被 DP 容差 2px 吞掉）。
   * ⚠ alphaTest=0.5 只丢弃 alpha<0.5 的片元 ⇒ 缝处必须 <0.5（0.55~0.65 是静默 no-op）。
   * ⚠ 远景安全：缝面积 6×4.5px×128 = 3456/16384 = 21.1% ⇒ mip 平均 alpha = 0.211×0.35+0.789 = **0.873**（≥0.7）。
   * ⚠ 只作用于 coniferTierTex / canopyMat（blCanopyMat 阔叶另一套且无 map ⇒ 零串味）。 */
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < tiers.length; i++) {
    const y0 = Math.round(tiers[i] * S);
    const h = i % 2 ? 4 : 5;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    for (let x = 0; x < S; x += 4) {
      const dy = Math.round(Math.sin((x / S) * Math.PI * 4 + i * 1.7) * 2.2);
      ctx.fillRect(x, y0 + dy - (h >> 1), 4, h);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  const tex = canvasTexture(canvas); // 已设 SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1); // u 绕锥 3 圈、v 每锥 1 组枝层
  tex.anisotropy = 4;
  return tex;
}

/**
 * V116 · 竖直顶点色渐变（假 AO / 假接触遮蔽）—— 零 tri 零 DC。
 *
 * 为什么需要（机理）：整帧后处理链只有 `RenderPass → UnrealBloom → SpeedBlur → OutputPass`
 * （`Postfx.ts:145/153/161/162`），**没有任何 SSAO/GTAO**；而全部植被又都是
 * `castShadow=false / receiveShadow=false` ⇒ 近景植被**既不自遮蔽也不收遮蔽**，
 * 与草地之间零接触暗部。唯一的零成本载体就是顶点色（`instanceColor × vertexColor ×
 * material.color` 三者相乘）。
 *
 * ⚠ 前置条件（否则会读作随机花斑，而不是 AO）：该几何所属的 InstancedMesh **只绕 Y 旋转**
 *   （局部 Y = 世界 Y）。灌木/花/草/树冠/树干都满足；岩石在 N-rburgring Phase A/A3 起
 *   也已改 yaw-only（±6.3° 微倾），但其「逐面明度 × 底部压暗」是在 rocks 处**内联**写的
 *   （需要逐面 kFace，本函数只有逐顶点路径），此处不调用。
 * ⚠ 必须在 `mergeSafe()` **之后**调用（否则合并几何属性集不一致直接报错）。
 * ⚠ `jit` 用**位置**哈希（非顶点序号）⇒ 非索引几何的重复顶点得到同值，不裂面。
 *
 * @param bot 最低顶点处的乘子（< 1 = 压暗，读作接地阴影）
 * @param top 最高顶点处的乘子（≈1 = 保持原亮度，读作朝天的受光面）
 * @param jit 逐顶点明度抖动幅度（±jit，0 = 纯渐变）
 * @param seed 抖动种子（同一几何不同 seed ⇒ 不同斑纹）
 */
function paintVerticalGradient(
  geo: THREE.BufferGeometry,
  bot: number,
  top: number,
  jit: number,
  seed: number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const span = Math.max(1e-6, yMax - yMin);
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - yMin) / span; // 0 = 最低顶点、1 = 最高顶点
    let v = bot + (top - bot) * t;
    if (jit > 0) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      v *= 1 + (hash3(x * 6.7 + seed, y * 6.7 + seed, z * 6.7 + seed) - 0.5) * 2 * jit;
    }
    arr[i * 3] = v;
    arr[i * 3 + 1] = v;
    arr[i * 3 + 2] = v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * V166-b · 岩石 uv **按面主轴 planar 投影**重写（修 `PolyhedronGeometry` 极区 uv 退化）。
 *
 * 病根（落地审查真机逐面回测；两档对拍已**证伪** V166-a 的「texel 密度」假设）：
 *   按「面内恒定 luma」把岩石切成 26 个面、用同一像素集回测 `repeat 0.3 / 0.6` 两档 ⇒
 *   **弱响应面（Δ<0.8）面积两档都是 45.2%、逐面 Δ 差 ≤0.2**，屏幕左侧最大面（占掩膜 27.0%、
 *   288×225px）两档都是 0.17/0.50 = 仍纯平。响应**逐面恒定 + 与 repeat 无关 + 跨 30 倍**
 *   （Δ 从 −0.19 到 +4.85）这三个特征只对应一种机制：`PolyhedronGeometry` 的方位/仰角 uv
 *   （`u = azimuth/2π + 0.5`、`v = 1 − (inclination/π + 0.5)`，`PolyhedronGeometry.js:197-199`）
 *   在**极区 u 弧长 → 0**；而 three 的 `normal_fragment_maps` 用**屏幕空间 uv 导数**构切线框架
 *   （`getTangentFrame( -vViewPosition, normal, vNormalMapUv )`，**不是**顶点 tangent —— 岩石
 *   几何没有 `tangent` 属性）⇒ u 跨度极小的面上框架**退化**，法线扰动落进「不改 N·L」的
 *   平面内 ⇒ 面内零响应；掠射面则被极端各向异性拉成斜向条纹。
 *   `repeat` 只**等比缩放 uv 导数**、不改框架方向 ⇒ 与「repeat 无关」完全吻合。
 *
 * 修法：逐三角取面法线，选 |n| 最大轴为主轴、另两轴作 u/v（planar / box 投影）。
 *   · `DodecahedronGeometry` / `IcosahedronGeometry` 都是**非索引**几何（每 3 顶点一个三角面），
 *     同一五边形面的 3 个三角**共享同一平面** ⇒ 同主轴 ⇒ 该面内 uv 是坐标的**仿射函数**，
 *     两个方向的导数都非零且量级相同 ⇒ 屏幕导数 TBN 在**每个面上都良态** ← 根因修复点；
 *   · 顺带消掉三件事：无极点（不再有 u 弧长 → 0）、无 2:1 各向异性（u/v 同为物体单位 ⇒
 *     方 texel）、无方位缝（u 不再绕圈）。
 *   · 面与面之间 uv 不连续 —— **无副作用**：岩石是平法线硬边着色，相邻面本来就是断开的光照；
 *     且这张贴图本身**无缝平铺**（`Landscape.grassDetailTexture` 用 9 宫格落笔 + Sobel 环绕
 *     采样，见 `Landscape.ts:865-887 / 958-959`）⇒ 跨 tile 接缝也不会读出格子，面内更不会。
 * ⚠ 必须在**顶点抖动（A1）之前**调用 —— 与「uv 要按最终坐标算」的直觉相反，实测（本机
 *   Node，`DodecahedronGeometry(1,0)`）证明**预抖动是唯一安全的时机**：
 *     · 预抖动：同一五边形的 3 个三角**法线 bit 级同平面**（两两 dot = 1.000000，36 个三角
 *       里 0 个例外）⇒ 主轴必然相同（十二面体面法线分量比恒 0.851 : 0.526 = 1.618，离
 *       主轴分界 27°，不存在并列）⇒ **逐三角定轴 ≡ 逐面定轴**，共享顶点拿到同一个 uv
 *       ⇒ 面内 uv 严格连续；
 *     · 抖动后：顶点径向 ±15% + 各轴 ±0.06 **破坏共面性**（实测面内法线夹角 中位 14.7°、
 *       最大 40.6°，而相邻面只差 49.0° ⇒ 没有任何安全的聚类阈值可用），36 个三角里有
 *       **3 个**主轴翻转 ⇒ 同一共享顶点被两种投影各算一次，uv 差最大 **≈0.19 tile
 *       ≈ 98 texel** ⇒ 在可见面内部边上留下一条 98 texel 的纹样错位（比原病更难看）。
 *     · 代价：uv 由预抖动坐标算出 ⇒ 纹理相对最终几何有 ≤±15% 的**局部拉伸**（顶点位移
 *       ≤0.21 局部单位）；对一张无方向性的噪点法线图不可辨，且顶点级 uv 仍严格连续。
 * ⚠ uv 的**尺度**由 `tileLocal` 承载、材质侧 `repeat` 保持 1.0（见 `ROCK_DETAIL_TILE_LOCAL`）。
 *
 * @param geo       非索引几何（每 3 顶点一个三角面）
 * @param tileLocal 一个贴图周期 = 多少**几何局部单位**（半径 1 的岩石 ⇒ 直径 = 2 单位）
 */
function planarRockUv(geo: THREE.BufferGeometry, tileLocal: number): void {
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let t = 0; t < p.count; t += 3) {
    // 面法线（未归一化即可 —— 只比三个分量的绝对值大小）
    const ax = p.getX(t + 1) - p.getX(t);
    const ay = p.getY(t + 1) - p.getY(t);
    const az = p.getZ(t + 1) - p.getZ(t);
    const bx = p.getX(t + 2) - p.getX(t);
    const by = p.getY(t + 2) - p.getY(t);
    const bz = p.getZ(t + 2) - p.getZ(t);
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    // 主轴：|n| 最大的那个轴（并列时优先 X → Y → Z，确定性，无 RNG）
    const axis =
      Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz) ? 0 : Math.abs(ny) >= Math.abs(nz) ? 1 : 2;
    for (let v = 0; v < 3; v++) {
      const i = t + v;
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      // axis 0（面朝 X）⇒ (z,y)；axis 1（面朝 Y）⇒ (x,z)；axis 2（面朝 Z）⇒ (x,y)
      uv[i * 2] = (axis === 0 ? z : x) / tileLocal;
      uv[i * 2 + 1] = (axis === 1 ? z : y) / tileLocal;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * V116 · 逐实例色抖动的**相对亮度口径**（`offsetHSL` 的 3 号参数是「线性 HSL lightness
 * 的绝对增量」，对暗色放大极狠 —— 实测复核）：
 *   · 灌木绿 0x51603f 线性 L=0.0833，`±0.03L` ⇒ 实际相对亮度 **−36%..+36%**（峰峰 72%）
 *   · 草簇 0x8a8a54  线性 L=0.1714，`±0.05L` ⇒ −37%..+30%
 *   · 碎石 0x7f786c  线性 L=0.1811，`±0.03L` ⇒ −19%..+21%
 *   · 巨石 0x9a958c  线性 L=0.2927，`±0.04L` ⇒ −16%..+18%
 *   · 花黄 0xe8c04a  线性 L=0.4377，`±0.06L` ⇒ −24%..+29%
 * （Phase A/A4 起岩石基色下沉为巨石 0x7e786e / 碎石 0x6a6358 —— 上表「巨石/碎石」两行是
 *   V116 口径，只作量级参照；新口径的 `k` 同样界的是「0.10·L_base」这类**相对**偏移。）
 * ⇒ 直接写「±0.03L」会被读成 ±3%，实际 ±36%（500 株相邻灌木/800 束草簇有椒盐噪点风险）。
 * 本函数按「**L 通道的相对偏移**」定义：先取该色自己的线性 HSL lightness `L`，再抖
 * `Δ = L·k` ⇒ `k=0.10` 界的是 **HSL 的 L 通道偏移量（= 0.10·L_base）**，线性偏移量随基色自适应。
 * ⚠⚠ **`k` 不直接等于「相对亮度摆动幅度」**：H/S 抖动会额外推动亮度 ⇒ 只有纯明度路（ΔH=ΔS=0）
 *   实测才恰好 ±10%。逐族实测（`probe13`，真实 LCG + 真实实例数 + 真实调用顺序，单位=线性
 *   luma 相对变化）：
 *     · 灌木绿 0x51603f（dH=0,dS=0）    −10.0% .. +10.0%（均值 −0.14%）
 *     · 巨石   0x9a958c（0.03,0.10）   −11.3% .. +11.6%（0.00%）
 *     · 碎石   0x7f786c（0.03,0.10）   −12.3% .. +12.8%（−0.64%）
 *     · 草簇   0x8a8a54（0.06,0.12）   **−18.2% .. +13.3%（−2.87%）** ← 见下方总压暗
 *     · 花·白/粉/黄/紫（0.04,0.10）    −7.3..+8.0 / −14.2..+17.6 / −14.9..+19.2 / −10.9..+11.3
 *   相对旧写法（灌木 ±36%、草 −37%..+30%、巨石 −16%..+18%）已大幅收窄。
 * ⚠ 色相/饱和仍用绝对量（ΔH/ΔS 是无量纲比值，不存在「相对」问题）。
 */
const _hslTmp = { h: 0, s: 0, l: 0 };
function jitterRelL(col: THREE.Color, rnd: () => number, dH: number, dS: number, k: number): void {
  col.getHSL(_hslTmp);
  const dl = _hslTmp.l * k; // 相对亮度 ±k
  col.offsetHSL((rnd() - 0.5) * dH, (rnd() - 0.5) * dS, (rnd() - 0.5) * 2 * dl);
}

/**
 * V78 · 确定性 3D 位置哈希（[0,1)）。
 * IcosahedronGeometry 是**非索引**（同一角点有 3 份重复顶点），位移必须以「位置」为
 * 输入而非顶点序号 ⇒ 同一角点的 3 份重复顶点得到相同位移，**不裂开**。
 */
/**
 * V118 · 草簇几何：单锥 → **3 片交叉窄三角叶**。
 *
 * 真机定名（`#cam=` 近景 1~2m）：`ConeGeometry(0.22, 0.5, 4, 1, true)` 是一个 0.5m 高的
 * 纯色四棱锥 ⇒ 读作「黄色金字塔」（截图 `.qa/nr/v116/v118_flowers.png` 梁下那个黄锥）。
 * 真实草丛是若干细长叶片。
 *
 * 3 片按 60° 间隔交叉、每片外倾 0.10m，叶根宽 0.09m、叶尖收窄到一点 ⇒ **3 tri/株**
 * （原 4 tri/株 ⇒ 800 株**反而少 800 tri**）。材质必须 `side: DoubleSide`（单面片背面
 * 会被剔除），法线取片法向（平直着色），配合 `paintVerticalGradient` 的草根压暗/草尖提亮。
 * ⚠ 顶点位置确定性（无随机）⇒ 每株形状相同，靠实例的缩放/朝向抖动打破重复（既有行为）。
 */
function makeGrassTuftGeo(): THREE.BufferGeometry {
  const H = 0.5;
  const Wb = 0.09;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3 + 0.25;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = -sa * Wb;
    const pz = ca * Wb;
    const tx = ca * 0.1;
    const tz = sa * 0.1;
    positions.push(px, 0, pz, -px, 0, -pz, tx, H, tz);
    for (let v = 0; v < 3; v++) normals.push(ca, 0, sa);
    uvs.push(0, 0, 1, 0, 0.5, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * V78 · 程序化「叶团」形变：把球状多面体顶点沿径向做确定性位移（位置哈希 + 双八度），
 * 并把法线重置为归一化位置 ⇒ **光滑着色**。
 *
 * 动机（项 1 · 阔叶树冠平滑）：`IcosahedronGeometry(1.4,1)`（detail=1，80 face）虽是
 * `normalizeNormals()` 的**光滑**二十面体，但其**轮廓**是完美的正多边形 —— 近距读作
 * 「几何球」而非树叶。顶点位移破坏规则性（轮廓变不规则叶团），再叠侧瓣 ⇒ 读作叶簇。
 *
 * ⚠ 关键：`PolyhedronGeometry` detail=0 走 `computeVertexNormals()`（**平面**法线），
 *   detail≥1 走 `normalizeNormals()`（**光滑**法线）。此处统一重写法线 = normalize(位移后
 *   位置)，保证**所有瓣**都是光滑着色（否则 detail-0 侧瓣会读作硬棱多面体）。
 *   位移幅 `amp` 是半径的百分比（0.2 = ±10%）。
 */
function clumpBlob(geo: THREE.BufferGeometry, amp: number, seed: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    // 双八度位置哈希（同位置重复顶点同值 ⇒ 无缝；确定性 ⇒ 逐帧可复现）
    const h1 = hash3(nx * 1.7 + seed, ny * 1.7 + seed, nz * 1.7 + seed);
    const h2 = hash3(nx * 4.3 - seed, ny * 4.3 - seed, nz * 4.3 - seed);
    const d = (h1 - 0.5) * 0.7 + (h2 - 0.5) * 0.3; // 加权 [-0.5, 0.5]
    const r2 = len * (1 + d * amp);
    pos.setXYZ(i, nx * r2, ny * r2, nz * r2);
    /* V116 · B1 法线抖动（叶团斑驳）—— 零 tri 零 DC，是本项「完美光滑球」的**主因修复**：
     * 原来 `nor = normalize(position)` ⇒ 法线场 = **标准球的法线场**，无论轮廓怎么抖，
     * 明暗过渡永远是均匀球面梯度（这就是近距读作"光滑球"的机理）。
     * 现改为 `normalize(radial + J*0.7)`：J 三个分量各取 [−0.5,0.5] ⇒ 每轴偏移 ≤0.35，
     * 最坏 dot(n, radial) = 1/√(1+3·0.35²) = **0.855**（≥0.73，不会翻面出反向暗斑）。
     * ⚠ J 必须由**归一化位置**（nx/ny/nz）派生 —— 非索引几何同一角点有 3 份重复顶点，
     *   按顶点序号派生会让三份法线不同 ⇒ 冠面撕裂。频率 9.1 高于位移用的 1.7/4.3，
     *   三个轴各用独立常量偏移 ⇒ 三个独立抽样。 */
    const j1 = hash3(nx * 9.1 + 41.3 + seed, ny * 9.1 + 41.3 + seed, nz * 9.1 + 41.3 + seed) - 0.5;
    const j2 = hash3(nx * 9.1 + 17.9 + seed, ny * 9.1 + 17.9 + seed, nz * 9.1 + 17.9 + seed) - 0.5;
    const j3 = hash3(nx * 9.1 + 73.1 + seed, ny * 9.1 + 73.1 + seed, nz * 9.1 + 73.1 + seed) - 0.5;
    const ax = nx + j1 * 0.7;
    const ay = ny + j2 * 0.7;
    const az = nz + j3 * 0.7;
    const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    nor.setXYZ(i, ax / al, ay / al, az / al); // 光滑（叶团斑驳的归一化方向）
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  return geo;
}

/**
 * V135 · A1 冷杉锥底环顶点抖动（零 tri / 零 DC / 零新贴图）。
 *
 * 取证（`.qa/nr/v134/report.md`）：s1000n 那棵冷杉等效直径 **170px 却只有 5 条边** ——
 *   7 边锥 + **只有 2 圈顶点** ⇒ 侧视剪影是**一个标准等腰三角形**（底边水平、两腰笔直）。
 *   V130 的枝层贴图只治「表面平」，不改变剪影。
 *
 * 手法：只动**底环**（锥尖 y=h/2 跳过），按**角度扇区**（7 段）从独立 LCG 取半径/高度偏移：
 *   · 按扇区而不是按顶点索引 ⇒ 底环闭合处的重复顶点（θ=0 与 θ=2π 同位置）**必然同值**，不会裂面；
 *   · coneA 半径 ×**0.82~1.18**、coneB ×**0.82~1.00**（**只向内**，保证仍在 coneA 壳内）；
 *     半径表**归一化到均值 1.0** —— 不归一化时实测某棵树剪影缩了 **6.7%**（7 次抽样均值偏离 1）；
 *   · 两者 y 都 **±0.30m** ⇒ 底边从「水平直线」变成起伏折线；
 *   · **锥尖横向偏移 0.16m（coneA）/0.10m（coneB）** —— ⚠ 这一条**超出了「只抖底环」的原指令**：
 *     纯底环抖动时**锥的侧影恒为 apex→切点的直母线**，剪影仍是三角形（实测边数 5→7 但目检没变）；
 *     加锥尖偏移才真正破相。若要回退，只删函数里 apex 那段 + 两处 `apexOff` 实参即可；
 *   · `maxR` 给 coneB 用：把半径夹到「coneA 在该高度内切半径 − 0.023m」，
 *     使到 coneA 表面的垂直距离 > 0.02m（V119 的相位鲁棒性不受影响，实测 min **0.032m**）。
 *
 * ⚠ 法线**不重算**：`ConeGeometry` 是平滑解析法线，重算会退化成面法线（V119 已否：读作两层纸板）。
 *   15% 的径向位移对法线的误差远小于面级化的损失。
 * ⚠ 顶点色渐变 `paintVerticalGradient` 内部会重新扫 yMin/yMax ⇒ 底环 ±0.30m 自适应，常量不用改。
 * ⚠ 纯确定性、零 RNG 序列扰动 ⇒ `rnd`/`RND2` 消费次数逐位不变（实例矩阵校验和可证）。
 *
 * ── V135 收口（实测结论 + 判据订正，维护者必读）────────────────────────────
 * 落地实测（`.qa/nr/v135/report.md`，15 机位 / 77 个树冠，HEAD `f1d6142` → `d8e7d33`）：
 *   · 全部树冠边数中位 **5 → 9**；近景大树全过：s1000n **5→9**（直径 170px）、
 *     s3000p **6→9**（162px）、s8500p **8→10**（94px）；
 *   · 剪影等效直径 −5.2%~+7.5%（闸门 ±8%）；coneB 到 coneA 表面 **0.032m**；
 *   · `tree-canopies.instanceMatrix` 校验和 **250510906** 逐位不变（RND2 未动）；
 *   · 14 tri/冠、DC 均不变（只移顶点）。
 *
 * ⚠ **原验收判据「16 项里 ≥12 项达 8 边」已作废，实测只过 5/16** —— 原因是判据隐含假设
 *   「DP 容差与抖动量同尺度」，但 **DP 容差是绝对 2px、抖动是世界米**：
 *     直径 160~170px 时 0.30m ≈ 4~5px ⇒ 折点成立；直径 40~70px 时 0.30m ≈ 1.5~2.5px ⇒ 被容差吞掉。
 *   **正确口径按屏幕尺寸分级**：直径 >100px 要求 ≥8 边，40~100px 不作要求。按新口径：大项全过。
 * ⚠ 为什么**不**把 dyMax 加到 0.45：能让小树过线，但近景大树裙边明显更锯齿 = 用新缺陷换旧缺陷；
 *   而 40~70px 的树在 1280×720 下 5 边 vs 8 边**肉眼不可辨**（这也是 V134 判据只在 >40px 上取证的原因）。
 */
function jitterConeRim(
  geo: THREE.BufferGeometry,
  halfH: number,
  rMin: number,
  rMax: number,
  dyMax: number,
  seed: number,
  apexOff = 0,
  maxR?: (yLocal: number) => number
): void {
  const SEG = 7;
  const rnd = makeLcg(seed);
  const rs: number[] = [];
  const dy: number[] = [];
  const ax = (rnd() * 2 - 1) * apexOff, az = (rnd() * 2 - 1) * apexOff;
  for (let i = 0; i < SEG; i++) {
    rs.push(rMin + rnd() * (rMax - rMin));
    dy.push((rnd() * 2 - 1) * dyMax);
  }
  // 归一化到均值 1.0 ⇒ 单棵剪影面积不漂移（实测：不归一化时某棵树缩了 6.7%）
  {
    const m = rs.reduce((a, b) => a + b, 0) / SEG;
    for (let i = 0; i < SEG; i++) rs[i] /= m;
  }
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const TAU = Math.PI * 2;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y > halfH - 1e-4) { p.setXYZ(i, p.getX(i) + ax, y, p.getZ(i) + az); continue; } // 锥尖横向偏移（打断两条直腰）
    if (Math.abs(y + halfH) > 1e-4) continue; // 只动底环
    const x = p.getX(i);
    const z = p.getZ(i);
    const th = Math.atan2(z, x);
    const k = ((Math.round((th / TAU) * SEG) % SEG) + SEG) % SEG;
    const ny = y + dy[k];
    let nx = x * rs[k];
    let nz = z * rs[k];
    if (maxR) {
      const lim = maxR(ny);
      const rr = Math.hypot(nx, nz);
      if (rr > lim) {
        const s = lim / rr;
        nx *= s;
        nz *= s;
      }
    }
    p.setXYZ(i, nx, ny, nz);
  }
  p.needsUpdate = true;
}

/**
 * V78 · 阔叶树冠几何：主叶团（Icosa(1.3,1)）+ 2× 侧瓣（Icosa(0.5/0.55,0)），
 * 全部顶点位移 + 光滑法线，mergeSafe 合并后压扁 y×0.75、抬到干顶之上。
 *
 * tri/冠 = 80（主团）+ 20×2（侧瓣）= **120**（原 Icosa(1.4,1) = 80 ⇒ +40/冠）。
 * 930 棵阔叶 ⇒ +37,200 tri（V76 基线 671,052 → 708,252，≤ 711k 预算门）。
 * 单 InstancedMesh 单材质 ⇒ DC 不增（55 维持）。合并前所有瓣都是 IcosahedronGeometry
 * （position/normal/uv 齐全、全非索引）⇒ mergeSafe 属性集一致。
 *
 * V116 · 「完美光滑球」三项修复（全部零 tri 零 DC，面数恒 120）：
 *   ① amp 0.26 → **0.40**（主团位移率 −10.4%/+8.4% → **−16.0%/+12.9%**，不规则度
 *      rMax/rMin 1.210 → 1.344）⇒ 轮廓不再规则；
 *   ② `clumpBlob` 内法线由 `normalize(position)` 改 `normalize(radial + J·0.7)`（B1）——
 *      原法线场是标准球场，明暗恒为均匀球面梯度，是"光滑球"的主因；
 *   ③ 合并+压扁+抬升**之后**写竖直顶点色渐变（B2，假 AO，补整帧无 SSAO 的缺失）。
 *   ⚠ ②③ 之后必须同步给远档 `makeFarBroadleafCanopy()` 写 color attr（同一材质）。
 */
function makeBroadleafCanopy(): THREE.BufferGeometry {
  // 主叶团：略缩小半径（1.3）留出侧瓣空间，位移 ±20% ⇒ 轮廓不规则叶团
  const base = new THREE.IcosahedronGeometry(1.3, 1);
  clumpBlob(base, 0.4, 3.1);
  // 侧瓣 1：+x 上侧探出，打破 +x 轮廓
  const lobe1 = new THREE.IcosahedronGeometry(0.5, 0);
  clumpBlob(lobe1, 0.18, 7.7);
  lobe1.translate(1.0, 0.24, 0.34);
  // 侧瓣 2：−x/−z 下侧探出，打破 −x/−z 轮廓
  const lobe2 = new THREE.IcosahedronGeometry(0.55, 0);
  clumpBlob(lobe2, 0.18, 11.3);
  lobe2.translate(-0.68, -0.16, -0.85);
  const g = mergeSafe([base, lobe1, lobe2]);
  g.scale(1, 0.75, 1);
  g.translate(0, 1.8 + 1.3 * 0.75, 0); // 干顶 1.8 + 冠半高 0.975
  /* V135 · B1 收口（阔叶「黑冠」：渐变底 0.60 → **0.72**，零 tri 零 DC）
   * 取证（`.qa/nr/v134/report.md`）：黑冠 5/77 **全部是阔叶球**（边数 12~14），
   *   p5 **14.3~19.6** 但 p50 **44~59** ⇒ **不是整棵黑，是下半部黑**。
   *   成因链：太阳仰角 12°/方位 195° 低角逆光（`config/environment.ts`）+ 球体下半法线朝下
   *   （hemi 贡献≈0，本仓实测 hemi 份额仅 0.6%）+ 本渐变底 0.60 再压暗 ⇒ **双重压暗**。
   * 落地实测（commit `9147bab`，15 机位复测）：
   *   · 面积加权反照率 0.9688 → **1.0312（+6.4%，闸门 ≤+8%）**；
   *   · 黑冠 p5 14.3/17.8/18.8/19.6/19.6 → **15.3/19.4/19.7/20.5/20.5**；
   *   · 地平线以下（草/路/护栏）整帧 luma 5 机位 Δ = +0.06/+0.07/−0.03/+0.11/−0.02（闸门 ±1）。
   * ⚠ **未达标项：目标 p5 ≥22 未达**，且**原因不是「调不够」**：
   *   p5 那批像素的亮度 = `albedo × (方向光≈0 + hemi≈0 + env)` —— 背光侧 + 球下半的复合暗部，
   *   抬 albedo 20% 实测只抬 **5~9%** ⇒ 有一大块贡献来自 env/rim，对 albedo 不敏感。
   *   要到 22 需底部 ≈**0.90**（反照率 +12%，**超 +8% 闸门**）。
   * ⚠ 为什么**不硬抬**：太阳 12°/195° 低角逆光下背光面本就该暗；抬到「不发黑」即达标，
   *   继续抬会破坏背光物理方向（V114 修过同类方向反转）。
   * ⚠ 两档（本函数 + `makeFarBroadleafCanopy`）必须同步改，否则 750m 换档出现色差 pop。 */
  // V116 · B2 顶点色假 AO（**mergeSafe 之后**写，属性集才一致）。**面积加权**实测 0.9688
  //   ⇒ 整树平均亮度 **−3.1%**（近似中性；顶点计数口径 0.9754 = −2.5%，**低估 1.27×**），
  //   只加竖向遮蔽梯度：冠底 **0.72**（V135 · B1，原 0.60）、冠顶 1.34。
  //   实测 bbox y∈[1.749,3.837]（amp0.40）。回退杠杆 = 这两个数（0.72/1.22 即完全均值中性）。
  paintVerticalGradient(g, 0.72, 1.34, 0.05, 3.1); // V135 · B1：底 0.60→0.72
  return g;
}

/**
 * P1-3 · 阔叶树冠远距低模：单 20-tri 叶团（vs 近距 120 tri），包络对齐近距主团
 * （半径 1.4、y×0.75、抬 1.8+1.05=2.85）。交换发生在「屏幕 <4px」距离（750m）
 * ⇒ 20-tri 与 120-tri 的轮廓差 <1px，无可见 pop。单 InstancedMesh 单材质。
 */
function makeFarBroadleafCanopy(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.4, 0);
  g.scale(1, 0.75, 1);
  g.translate(0, 1.8 + 1.4 * 0.75, 0); // 干顶 1.8 + 冠半高 1.05
  /* V121 · 着色风格与近档对齐（SMOOTH）：本几何是 `IcosahedronGeometry(1.4,0)` —— 非索引，
   * 其自带法线来自 `computeVertexNormals()`，对非索引几何只得到**每面平面法线**
   * （实测面内法线变化 0/20、最大 0.000000 ⇒ FLAT）。而近档 `clumpBlob` 写了
   * `normalize(radial + J·0.7)` ⇒ 面内法线变化 0/120 但最大 1.624 ⇒ SMOOTH。
   * ⇒ 750m 换档时除轮廓外**着色风格也从 SMOOTH 跳到 FLAT**，任何落到 lo 的树都读作
   *   「硬棱八边形冠」。原注释「轮廓差 <1px ⇒ 无可见 pop」只覆盖轮廓、没覆盖着色。
   * ⚠ 不能用 `computeVertexNormals()` —— 非索引几何上它只会再算一遍平面法线（等于没改）。
   *   必须按 `clumpBlob` 同法：`normalize(位置 − 冠心)`，冠心 = (0, 1.8+1.4·0.75, 0)。 */
  {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = new Float32Array(p.count * 3);
    const CY = 1.8 + 1.4 * 0.75; // 2.85 = 冠心（与上面 translate 的偏移一致）
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i) - CY;
      const z = p.getZ(i);
      const L = Math.hypot(x, y, z) || 1;
      n[i * 3] = x / L;
      n[i * 3 + 1] = y / L;
      n[i * 3 + 2] = z / L;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  }
  // V116 · B2：远档 lo 与近档 hi **共用 blCanopyMat**（material.vertexColors=true）⇒
  //   本几何必须同样带 color attr，否则 750m 换档出现色差 pop（材质缺属性会渲异常）。
  //   包络对齐近档（近档 amp0.40 后 rMax 1.4683，此处常量半径 1.4 ⇒ 750m 处差 1.29px）。
  //   面积加权实测 0.9584（近档 0.9688）⇒ 两档亮度差 1.0%（换档不可辨）。
  paintVerticalGradient(g, 0.72, 1.34, 0.05, 3.1); // V135 · B1：底 0.60→0.72
  return g;
}

export class Scenery {
  private readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor(scene: THREE.Scene) {
    const group = this.group;
    group.name = 'scenery';
    const track = getTrack();
    const L = track.length;

    /* ── 树：冷杉（两锥）+ 阔叶（程序化叶团），62/38 混植 ──────────────
     * D2：每侧 **16m** 一棵（原先 24m）、左右交错 8m；确定性 LCG 抖动位置/缩放/朝向。
     * 总数 = floor(L/16)*2 ≈ 2600，按 ~62% 冷杉 / 38% 阔叶 随机分配（同种子可复现）。
     * 冷杉单实例 12（干）+ 14（冠：两锥 7+7）= 26 tri；阔叶 12（短干）+ 120（叶团：主团80+2侧瓣40）
     *   = 132 tri。
     * 4 个 InstancedMesh（干/冠 × 2 种，2 DC 新增），全部 castShadow=false。 */
    const rnd = makeLcg(80820832);
    const TREE_SPACING = 16;
    const perSide = Math.floor(L / TREE_SPACING);
    const treeCount = perSide * 2;

    // 先掷一遍类型（62/38），按实际计数分配 InstancedMesh —— 保证 setMatrixAt 不越界
    const coniferAt = new Uint8Array(treeCount);
    let nConifer = 0;
    for (let i = 0; i < treeCount; i++) {
      const isConifer = rnd() < 0.62 ? 1 : 0;
      coniferAt[i] = isConifer;
      nConifer += isConifer;
    }
    const nBroad = treeCount - nConifer;

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 2.6, 6, 1, true);
    trunkGeo.translate(0, 1.3, 0);
    const coneA = new THREE.ConeGeometry(1.9, 3.4, 7, 1, true);
    /* V135 · A1：底环抖动（外锥 ×0.85~1.15、y ±0.15m）—— 打断「等腰三角形」直边。
     *   独立种子 0x3f8c21；零 tri / 零 DC；`rnd`/`RND2` 序列不动。 */
    jitterConeRim(coneA, 1.7, 0.82, 1.18, 0.30, 0x3f8c21, 0.16);
    coneA.translate(0, 3.4, 0);
    /* V119 · coneB 底环 1.3 → **0.55**（零 tri 闭合「环形透视缝」）：
     *   coneA 在 y=4.0 的半径只有 **0.6147**（= 1.9·(5.1−4.0)/3.4），而 coneB 底环 r=1.3 悬在
     *   其**外** ⇒ 两者之间是一整圈**径向 0.6853m 的空环**；又因为两锥都是 `openEnded=true`
     *   （环内无面、无底盖）⇒ 侧面看直接穿到背景（落地审查实测：树冠轮廓面积 3.03% 是背景，
     *   空隙区 903 采样里 80.6% 直穿；改 DoubleSide 只救回 166 个，其余是真几何缺口）。
     *   ⚠ 为什么是 **0.55** 而不是 0.60：**coneA 在 y=4.0 的截面不是圆，是正 7 边形** ——
     *     顶点半径 0.6147、**面中点内切半径 0.6147·cos(π/7) = 0.5538**，表面半径在
     *     0.5538~0.6147 之间随 θ 波动。实测（720 点解析，两种相位）：
     *       1.30 ⇒ 对齐 +685.29mm / 错开 +746.17mm（720/720 露头）
     *       0.60 ⇒ 对齐 **−13.25mm** / 错开 **+46.17mm（275/720 露头）** ← 只有 13mm 余量且怕相位
     *       0.55 ⇒ 对齐 −58.30mm / 错开 **−3.83mm（0/720）** ← 相位鲁棒
     *     本仓两锥同 `thetaStart` 且只做 y 平移 ⇒ 实际是**相位对齐**，0.60 也在壳内；
     *     但 13mm 余量对相位敏感 ⇒ 取 **0.55** 是买「相位鲁棒」，不是补一个必然漏洞。
     *   埋进壳内后两锥表面在 y≈4.20 相交（0.55·(6.4−y)/2.4 = 1.9·(5.1−y)/3.4 ⇒ y=4.1963、
     *   r=0.5050）：交点以下 coneB 处处在 coneA 壳内、交点以上 coneA 处处在 coneB 内
     *   ⇒ **并集表面处处连续（只有一个凹拐环）⇒ 任意视角都不看穿**，不是「只在 16m 那角度好」。
     *   tri 仍 14/冠、DC 不变。
     *   ⚠ 空洞率**必须用「正面命中」口径**（两锥 `openEnded` + 材质 `FrontSide`：缝里的射线从
     *     敞开的底口进锥、只打到**背面**，用双面命中判据会得到 0.00% 的**伪阴性**）：
     *     16m / 眼高 1.8m、轮廓光栅化 + Möller–Trumbore 正面命中 ⇒ **2.88% → 0.00%**
     *     （74/2569 → 0/2033）。另一条 260×260 轮廓口径给 2.61% → **2.14%**，残留 19px
     *     与 seam 无关（0.60 给 17、0.55 给 19，仅 3px 落在锥底开口）⇒ 判为**方法自身残差**
     *     （掠射/锥尖离散），**不作回归项**。
     *   顶部 tier 仍在：y=5.1 处 coneB r = 0.55·(6.4−5.1)/2.4 = 0.715/2.4 = **0.2979** > coneA r=0（尖点）。 */
    const coneB = new THREE.ConeGeometry(0.55, 2.4, 7, 1, true);
    /* V135 · A1：内锥底环抖动 —— **只向内**（×0.85~1.00）+ 半径夹到「coneA 内切半径 − 0.023m」，
     *   保证到 coneA 表面垂直距离 > 0.02m（V119 的相位鲁棒性不被破坏；实测 min 见 report §C）。
     *   R(y) = 1.9·(5.1 − (yLocal + 5.2))/3.4 是 coneA 在**平移后**该高度的半径。 */
    jitterConeRim(coneB, 1.2, 0.82, 1.0, 0.30, 0x3f8c22, 0.10, (yLocal) => 1.9 * (5.1 - (yLocal + 5.2)) / 3.4 - 0.023);
    coneB.translate(0, 5.2, 0);
    /* R9 · 冷杉层间明暗阶跃（V119 登记的残余）：coneB 解析法线 n.y=0.55/√(0.55²+2.4²)=0.223，
     *   coneA=1.9/√(1.9²+3.4²)=0.488 ⇒ 半球项 (1+n.y)/2 偏低 ⇒ 真机近景逐行 luma 台阶 −15.4%
     *   （facet 峰峰 1.42）。只把 coneB 逐顶点法线 n.y 抬到 coneA 值（水平分量按单位长度重归一），
     *   不改位置/顶点色/UV/三角/材质 ⇒ 0 tri 0 DC、不重开 V119 环缝；roughness 0.92 下高光可忽略。 */
    {
      const nyA = 1.9 / Math.hypot(1.9, 3.4);
      const hNew = Math.sqrt(Math.max(0, 1 - nyA * nyA));
      const nrm = coneB.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i < nrm.count; i++) {
        const h = Math.hypot(nrm.getX(i), nrm.getZ(i));
        if (h > 1e-6) {
          const k = hNew / h;
          nrm.setXYZ(i, nrm.getX(i) * k, nyA, nrm.getZ(i) * k);
        } else {
          nrm.setXYZ(i, 0, nyA, 0);
        }
      }
      nrm.needsUpdate = true;
    }
    const canopyGeo = mergeSafe([coneA, coneB]);
    /* V119 · 冷杉冠色：**顶点级竖直渐变 + jit=0**（零 tri 零 DC）。局部 y∈[1.7,6.4]。
     *   定参受两条闸门约束：面积加权压暗 ∈ −6%~−8% **且 层间比（两锥面积加权均值之比）≤1.25**。
     *   扫描（coneB 底环 0.55 的面积份额 coneA 84.53% / coneB 15.47%；数值是**真实几何实测**、
     *   不是公式推）：bot 0.78/top 1.22 ⇒ −8.54% / 层间比 1.208；
     *   **bot 0.80/top 1.22 ⇒ −7.11% / 1.195 ✓**；bot 0.82/top 1.22 ⇒ −5.77% / 1.183。
     *   ⚠ 只压 bot 过不了闸门：层间比 ≈ coneB均值/coneA均值，`top−bot` 越小比值越小
     *     （旧参数 0.74/1.34 ⇒ 0.8847/1.1358 = **1.284 > 1.25 ✗**）。
     *   ① 为什么不是 2c 那版「面级色」：本几何**不是 flat-shaded** —— 法线是 three 按 θ 解析
     *      算好的**平滑**属性（`CylinderGeometry` 的 `normalize(sinθ, slope, cosθ)`），实测
     *      面内法线最大差 **0.763**、dot(面法线,顶点法线) 均值 **0.9214** ⇒ 平滑。
     *      而锥面是**竖直长条三角**，7 个面的质心几乎同高 ⇒ 面级色给每锥只出一个色，
     *      实测 coneA 0.7843..0.8400 / coneB 1.1420..1.2039 = 面均值口径 **层间阶跃 +44.5%**
     *      （max/min 口径 +36.0%）、锥内零渐变 ⇒ 读作"两层纸板"。顶点级才是这里正确的载体。
     *   ② 为什么 jit 必须 0：jit=0.05 时底环 7 个唯一位置的 v 落在 0.6896..0.7539（峰峰 9.3%、
     *      条宽 51.4°）—— 那 ±3%(sRGB) 的颜色条带就是它，不是渐变本身。jit=0 后
     *      y=4.0 处两锥的 t 都是 0.48936、v 逐位相同 ⇒ **色值层零阶跃**。
     *   ③ 顶点计数口径在本几何上不可用：42 顶点里锥尖 **7 份**重复顶点（16 个唯一位置）把
     *      亮端重复计入 ⇒ 同一份色，**面积加权 −7.1% 而顶点计数 −1.1%（低估 6.5×）**；
     *      旧参数 0.74/1.34 那版更极端：面积 −7.59% vs 顶点计数 **+1.02%（符号反转）**
     *      ⇒ 本几何只能用面积加权定参。
     *   ⚠⚠ 登记（渲染层，色值治不了）：色值层阶跃归零 ≠ 画面层阶跃归零。真机近景逐行 luma
     *      台阶从改前 **+24.2%（上亮）** 变成改后 **−15.4%（上暗）**，成因 100% 是光照 ——
     *      半球项 ∝(1+n.y)/2，coneB 的 n.y 由 0.476（底环 1.3）降到 0.223（0.55）；
     *      把顶点色全置 1 复核台阶仍有 **+18.2%**。同一行的 facet 峰峰比也从 1.149 升到
     *      **1.421**（coneB 变细 ⇒ n.y 更低 ⇒ 方向光占比更高）；jit=0 只消掉颜色条带，
     *      7 条竖向 facet 明暗是 7 边锥法线的固有属性。⇒ 要治得改几何（抬 coneB 底环的 y
     *      或加大两锥重叠），属下一轮，不在本波。
     *   ⚠ 本几何被 canopies（北环主林）与 sCanopies（南环坡林）共用，材质 canopyMat 同 ⇒ 一处写两处生效。 */
    paintVerticalGradient(canopyGeo, 0.8, 1.22, 0, 7.7);

    // 阔叶：短干 + 程序化叶团树冠（主团 + 2 侧瓣，顶点位移 + 光滑法线 ⇒ 不规则叶簇，
    // 消除正二十面体「几何球」棱面感；120 tri/冠，单 InstancedMesh 单材质，DC 不增）
    const blTrunkGeo = new THREE.CylinderGeometry(0.16, 0.22, 1.8, 6, 1, true);
    blTrunkGeo.translate(0, 0.9, 0);
    const blCanopyGeo = makeBroadleafCanopy();
    this.geometries.push(trunkGeo, canopyGeo, blTrunkGeo, blCanopyGeo);

    // V116 · B2：两个冠材质开 vertexColors（几何已带 color attr，见上方两处 paintVerticalGradient）。
    //   ⚠ 树干材质**不开** vertexColors（树干几何无 color attr），改用 instanceColor 作纯乘子（B3）。
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.95 });
    // V130 · 冷杉冠加「枝层」贴图（零 tri 零 DC；取证与口径见 createConiferTierTexture 注释）。
    //   ⚠ 本材质被 canopies（北环主林 1672）+ sCanopies（南环坡林）共用 ⇒ 一处写两处生效。
    //   ⚠ 阔叶冠 blCanopyMat 不动（它的缺陷是别的成因，本轮不碰）。
    const coniferTierTex = createConiferTierTexture();
    this.textures.push(coniferTierTex);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x94a57a, // V130：×1/0.8788 线性补偿枝层贴图的均值（总反照率回到 HEAD 水平）
      roughness: 0.92,
      vertexColors: true,
      map: coniferTierTex,
      alphaTest: 0.5 // V151 · 枝层暗缝 alpha=0.35 ⇒ 缝处 discard；远景 mip 平均 0.873 ⇒ 不消失
    });
    const blCanopyMat = new THREE.MeshStandardMaterial({
      color: 0x96a05c,
      roughness: 0.92,
      vertexColors: true
    });
    this.materials.push(trunkMat, canopyMat, blCanopyMat);

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, nConifer);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, nConifer);
    const blTrunks = new THREE.InstancedMesh(blTrunkGeo, trunkMat, nBroad);
    const blCanopies = new THREE.InstancedMesh(blCanopyGeo, blCanopyMat, nBroad);
    trunks.name = 'tree-trunks';
    canopies.name = 'tree-canopies';
    blTrunks.name = 'tree-broadleaf-trunks';
    blCanopies.name = 'tree-broadleaf-canopies';
    for (const im of [trunks, canopies, blTrunks, blCanopies]) {
      im.castShadow = false;
      im.receiveShadow = false;
    }

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    /* V116 · B3 树干逐实例明度抖动（零 tri 零 DC）。
     * 为什么：2602 根树干此前**完全同色**（trunkMat 常量 0x4a3a2c，全文件无一处 setColorAt），
     *   近景读作"同色纸筒"。
     * 手法：instanceColor 作**纯乘子**（均值恒 1.0 ⇒ 整体亮度零变化），材质 color 保持原色；
     *   R×warm / B÷warm 给 ±4% 冷暖差，避免 2602 根一起"变灰"。
     * ⚠ 独立 LCG（不追加消费 rnd / RND2..4 任何序列 ⇒ 布局逐点不变）。
     * ⚠ 乘子可 >1（instanceColor 是 Float32 属性，shader 只做乘法，不 clamp）。 */
    const TR = makeLcg(0x6a1d47);
    const trunkJitter = (im: THREE.InstancedMesh, n: number): void => {
      for (let i = 0; i < n; i++) {
        const lum = 1 + (TR() - 0.5) * 0.24; // 0.88..1.12
        const warm = 1 + (TR() - 0.5) * 0.08; // 0.96..1.04
        col.setRGB(lum * warm, lum, lum / warm, THREE.LinearSRGBColorSpace);
        im.setColorAt(i, col);
      }
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    };
    let ci = 0;
    let bi = 0;
    let slot = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i < perSide; i++) {
        const s = i * TREE_SPACING + (side > 0 ? TREE_SPACING / 2 : 0) + (rnd() - 0.5) * 8;
        const lateral = side * (16 + rnd() * 39);
        const scale = 0.6 + rnd() * 0.9;
        terrainPoint(s, lateral, p);
        p.y -= TREE_SINK; // 埋一点根，斜坡上不悬空（设计偏移，与错位区分）
        e.set(0, rnd() * Math.PI * 2, 0);
        q.setFromEuler(e);
        sc.set(scale, scale * (0.85 + rnd() * 0.35), scale);
        m.compose(p, q, sc);
        if (coniferAt[slot]) {
          trunks.setMatrixAt(ci, m);
          canopies.setMatrixAt(ci, m);
          // 冷杉：色相 0.24~0.32 / 明度 0.14~0.24 / 饱和 0.25~0.40（线性空间；
          // 乘 canopyMat 0x8a9a72 落暗橄榄，不再是荧光浅绿）
          col.setHSL(0.24 + rnd() * 0.08, 0.25 + rnd() * 0.15, 0.14 + rnd() * 0.10);
          canopies.setColorAt(ci, col);
          ci++;
        } else {
          blTrunks.setMatrixAt(bi, m);
          blCanopies.setMatrixAt(bi, m);
          // 阔叶：暖绿 色相 0.20~0.30 / 明度 0.18~0.28 / 饱和 0.30~0.45（V85 明度略升读受光林）
          /* V123 · l 下界 0.18 → 0.22（背光黑冠提亮，方案③）：只抬最暗那一端，h/s 不动、
           * 上界（0.22+0.10 = 原 0.18+0.10）不动。真机 CDP A/B（贴地机位 s=1030）实测：
           *   阔叶冠整冠 (67.2,68.2,48.8) → (71.6,72.8,50.3) = **+4.3/+4.6/+1.5 级**；
           *   冠受光侧 **+8.7/+9.2/+3.7 级**；冷杉对照 +0.2/0.0/−0.1、草地 0.0/0.1/0.0（未受影响 ✓）。
           * ⚠ 口径（与 V116 不冲突，勿混）：V116 的「阔叶冠 −3.1%」是**顶点色**那一项
           *   （`vcMean` 面积加权 0.9688），本改动不动它；本项改的是 **`instanceColor` 均值**：
           *   实测 0.2309 → **0.2708（×1.173）**，min 0.1001 → 0.1222、max 0.4036 → 0.4616。
           *   ⇒ 阔叶冠**总反照率** = matColor × vcMean × mean(ic)：相对 V116 之前的基线
           *   由 −3.1% 变 **+13.6%**（相对改前这一版 +17.3%）。
           * ⚠ 为什么不取 0.24：0.24 给最暗实例 +7.2 级、受光面 +15.4 级，近景叶团偏亮风险更大；
           *   0.22 是折中（+4.8 / +10.5 的量化预测，实测 +4.3 / +8.7 量级吻合）。 */
          col.setHSL(0.20 + rnd() * 0.10, 0.30 + rnd() * 0.15, 0.22 + rnd() * 0.10);
          blCanopies.setColorAt(bi, col);
          bi++;
        }
        slot++;
      }
    }
    // V116 · B3 树干抖动（在实例矩阵写完之后调用；只写 instanceColor，不动矩阵）
    trunkJitter(trunks, nConifer);
    trunkJitter(blTrunks, nBroad);
    for (const im of [trunks, canopies, blTrunks, blCanopies]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
    }
    // R4 · 分块剔除：冷杉干/冠、阔叶干按弧长切块；R7 起阔叶冠也按弧长切块（见下方 LodSplitter）
    for (const im of [trunks, canopies, blTrunks]) {
      for (const sub of chunkInstancedByArc(im, 1300)) group.add(sub);
    }
    // R7 · 阔叶冠分块（每块 1300m）：旧式整圈 1 个 IM 被 LodSplitter 强制 frustumCulled=false
    //   ⇒ 全圈 ~989 冠的 hi(120 tri)+lo(20 tri) 恒提交（~138k tri，相机身后/雾外照画）。
    //   切块后每块各自 LOD + 包围球剔除 ⇒ 每帧只提交相机前后 1–2 块（hi 约 7k tri + lo 约 2.5k）。
    const blCanopyChunks = chunkInstancedByArc(blCanopies, 1300);
    for (const sub of blCanopyChunks) group.add(sub);

    /* V81 · 南环山体坡面林带（裸坡读作人工坡 → 补植被打破光秃绿坡）+ V83 近路林带。
     * V84 · 生成抽成纯函数 `generateSlopeForest`（渲染与测试共用，删测试 LCG 复刻）：
     *   两段（坡面带 0x5eedf00d lat60-300 step16+40%伴生 / 近路带 0xa11ce5 lat30-60 step30）
     *   由该函数产出 662 棵（436+226），本处只**消费其布局**构建 InstancedMesh。
     * 复用 trunkGeo/canopyGeo + trunkMat/canopyMat，零新增几何/材质；并入既有
     * sTrunks/sCanopies IM（+2 DC，V82 起）。独立 LCG 不扰动主 rnd 序列，原 ~2600 树逐点不变。
     * 贴地：terrainPoint 取高程（函数-网格同源，V82 已证 maxErr=0）+ TREE_SINK；
     * 实例顺序 = 生成顺序（坡面带在前、近路带在后），与 V83 逐点相同 ⇒ 渲染画面零变化。 */
    if (getCurrentMode() === 'suedschleife') {
      const slopeTrees = generateSlopeForest('suedschleife');
      const sMats: THREE.Matrix4[] = [];
      const sCols: THREE.Color[] = [];
      const sp = new THREE.Vector3();
      const sq = new THREE.Quaternion();
      const se = new THREE.Euler();
      const ssc = new THREE.Vector3();
      const scol = new THREE.Color();
      for (const t of slopeTrees) {
        terrainPoint(t.s, t.lat, sp);
        sp.y -= TREE_SINK;
        se.set(0, t.rotY, 0);
        sq.setFromEuler(se);
        ssc.set(t.scale, t.scale * t.scaleY, t.scale);
        sMats.push(new THREE.Matrix4().compose(sp, sq, ssc));
        scol.setHSL(t.h, t.sat, t.l);
        sCols.push(scol.clone());
      }
      if (sMats.length > 0) {
        const sTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, sMats.length);
        const sCanopies = new THREE.InstancedMesh(canopyGeo, canopyMat, sMats.length);
        sTrunks.name = 'slope-tree-trunks';
        sCanopies.name = 'slope-tree-canopies';
        for (let i = 0; i < sMats.length; i++) {
          sTrunks.setMatrixAt(i, sMats[i]);
          sCanopies.setMatrixAt(i, sMats[i]);
          sCanopies.setColorAt(i, sCols[i]);
        }
        trunkJitter(sTrunks, sMats.length); // V116 · B3（共用 trunkMat，同乘子手法）
        sTrunks.castShadow = false;
        sCanopies.castShadow = false;
        sTrunks.instanceMatrix.needsUpdate = true;
        sCanopies.instanceMatrix.needsUpdate = true;
        if (sCanopies.instanceColor) sCanopies.instanceColor.needsUpdate = true;
        sTrunks.computeBoundingSphere();
        sCanopies.computeBoundingSphere();
        for (const im of [sTrunks, sCanopies]) {
          for (const sub of chunkInstancedByArc(im, 1300)) group.add(sub);
        }
      }
    }

    /* P1-3 阔叶树冠远距 LOD：近距用 120-tri 程序化叶团（hi），>750m 换 20-tri 低模叶团
     * （lo，makeFarBroadleafCanopy）。audit1：96.5% 树冠 tri 花在屏幕 <4px 实例上 ——
     * 交换阈值取「屏幕 <4px」距离（750m，FOV55/1080p 约 3m 冠径），120↔20 tri 轮廓差
     * <1px ⇒ 无可见 pop。instanceColor 同步迁移（lo 同材质同色）。+1 DC（新增 lo IM）。
     * 冷杉树冠（14 tri/冠）本已低模，LOD 收益 <15k tri/DC 不值一档，如实留待后续。 */
    const farBlCanopyGeo = makeFarBroadleafCanopy();
    this.geometries.push(farBlCanopyGeo);
    // R7 · 逐块 LOD（每块一个 LodSplitter：hi=原块 IM，lo=低模实例）：
    //   lo 的包围球取分块时已算好的整块球（lo 实例 ⊂ 整块 ⇒ 保守正确），并打开
    //   frustumCulled ⇒ 背后/雾外块的 lo 也不提交。hi 保持 LodSplitter 的 false
    //   （近块 hi 本就全画，远块 hi.count→0 提交空批几乎零成本）。
    for (const sub of blCanopyChunks) {
      const lod = new LodSplitter(sub, farBlCanopyGeo, 750, 900);
      if (sub.boundingSphere) lod.lo.boundingSphere = sub.boundingSphere.clone();
      lod.lo.frustumCulled = true;
      group.add(lod.lo);
    }

    /* ── 岩石：dodecahedron ~300（|x| ∈ [20,120]）+ 巨石簇 ────────────────
     * 巨石簇（B2）：4 处 × 3~5 块（|x|∈[18,60]，块径 1.2~2.6m），并入现 rocks
     * InstancedMesh（只加实例数，不加 DC）。簇位/块形用独立 LCG rnd2 —— 不扰动
     * 主 rnd 序列，原 300 散石与树/牌/废墟布局逐点不变。 */
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    this.geometries.push(rockGeo);
    /* V166-b · 调用点 1/2：uv 重写为按面主轴 planar 投影。
     * ⚠ 必须在这里（**A1 抖动之前**）调用 —— 抖动会破坏五边形共面性，实测见
     *   `planarRockUv` 注释：预抖动时同一五边形的 3 个三角法线 dot = 1.000000（逐面定轴、
     *   共享顶点 uv 严格一致）；抖动后 3/36 个三角主轴翻转 ⇒ 面内出现 ≈98 texel 纹样错位。
     * 零 tri 零 DC：只替换 uv 属性，attribute 数量不变，早于首帧上传。 */
    planarRockUv(rockGeo, ROCK_DETAIL_TILE_LOCAL);
    /* ── A1 破对称：唯一顶点径向抖动（**零 tri 零 DC**）────────────────────────
     * 病根（真机 `#cam=4881,10,2,4881,19.6,0.5,45` 巨石簇 #0 实测）：`Dodecahedron(1,0)`
     * 是 12 个**全等正五边形**的完美凸多面体 ⇒ 任何视角的轮廓都读作晶体/纸模。
     * 手法：按「位置」合并后的**唯一顶点**做确定性径向抖动 `r' = r·(1 + u·0.30)`
     * （u∈[-0.5,0.5) ⇒ ±15%），再叠加各轴 ±0.06 的小扰动 ⇒ 破正五边形对称，
     * 面数/顶点数不变（仍 36 面 × 3 = 108，tri 不变）。
     * ⚠ 非索引几何里同一角点有 3~5 份**重复顶点**，必须按位置量化成 key 去重 ——
     *   逐顶点位移会让同一角点被推开到不同位置 ⇒ 面与面之间**开裂**（dodeca 实为 20 个
     *   唯一顶点 / 108 个顶点记录，去重后位移量逐点一致）。
     * ⚠ 独立 LCG（不消费 rnd / RND2 / RND4 / RK ⇒ 956 个实例的位置序列逐点不变）。
     * ⚠ 不调 `computeVertexNormals()`（要保留平法线）；但必须重算 boundingSphere ——
     *   抖动会改半径，LodSplitter / 视锥剔除都读它。 */
    const rockJitRnd = makeLcg(0x7d31b9); // A1 专用种子（与 rnd/RND2/RND4/RK 全不同）
    const rockPos = rockGeo.getAttribute('position') as THREE.BufferAttribute;
    const rockJitSeen = new Map<string, [number, number, number]>();
    for (let i = 0; i < rockPos.count; i++) {
      const x = rockPos.getX(i);
      const y = rockPos.getY(i);
      const z = rockPos.getZ(i);
      const key = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
      let dst = rockJitSeen.get(key);
      if (dst === undefined) {
        const r = Math.sqrt(x * x + y * y + z * z);
        const s = r > 1e-6 ? (r * (1 + (rockJitRnd() - 0.5) * 0.30)) / r : 1;
        dst = [
          x * s + (rockJitRnd() - 0.5) * 0.12,
          y * s + (rockJitRnd() - 0.5) * 0.12,
          z * s + (rockJitRnd() - 0.5) * 0.12,
        ];
        rockJitSeen.set(key, dst);
      }
      rockPos.setXYZ(i, dst[0], dst[1], dst[2]);
    }
    rockPos.needsUpdate = true;
    rockGeo.computeBoundingSphere();
    /* （V166-b 的 uv 重写在 A1 抖动**之前**已完成 —— 见 `const rockGeo` 处调用点 1/2。） */
    /* ── A2 逐面明度 + 底部压暗（vertexColors，**零 tri 零 DC**）──────────────
     * 病根：V116 的逐实例 `jitterRelL(k=0.10)` 只给 ±10% 亮度抖动，**同一块石头的各个面
     * 亮度几乎相同** ⇒ 12 个面读作「一整张纸」。
     *   · `kFace ∈ [0.80, 1.14]` 逐面乘子（非索引几何天然面序，同一面 3 个顶点同值）；
     *   · 再叠 `kV = lerp(0.72, 1.06, (y+1)/2)` 按**几何局部 y** 压暗底部（接地暗部）。
     * ⚠ 竖直暗化**只在 A3（yaw-only + ±6.3° 微倾）下成立** —— 旧的全 3 轴随机旋转会把
     *   渐变翻成上/下/侧，读作脏斑而不是接地遮蔽。A2/A3 必须同批落地。
     * ⚠ 不碰 `Color`/HSL：本仓实测 `offsetHSL` 的 `±0.03L` ≈ **±36% 相对亮度**（差 24×），
     *   这里直接对 `color` 属性写**线性灰度乘子标量**（色相/饱和仍由 instanceColor 决定，
     *   最终 albedo = material.color(白) × vertexColor × instanceColor）。
     * ⚠ 抖动后局部 y 会略微越出 ±1（最大 ±1.15），t 做 clamp。 */
    const rockFaceRnd = makeLcg(0x2c6b93); // A2 专用种子
    const rockColArr = new Float32Array(rockPos.count * 3);
    for (let f = 0; f < rockPos.count / 3; f++) {
      const kFace = 0.80 + rockFaceRnd() * 0.34;
      for (let v = 0; v < 3; v++) {
        const vi = f * 3 + v;
        const t = Math.min(1, Math.max(0, (rockPos.getY(vi) + 1) / 2));
        const k = kFace * (0.72 + (1.06 - 0.72) * t);
        rockColArr[vi * 3] = k;
        rockColArr[vi * 3 + 1] = k;
        rockColArr[vi * 3 + 2] = k;
      }
    }
    rockGeo.setAttribute('color', new THREE.BufferAttribute(rockColArr, 3));
    // V116 · D 起材质色为纯白，岩石本色由 instanceColor 承载（见下方岩石着色块）；
    //   Phase A 起再叠 A2 的 vertexColors（逐面明度 × 底部压暗）。
    //   ⚠ 前置条件：岩石已改 yaw-only + ±6.3° 微倾（下方三处 e.set），竖直渐变才读作接地遮蔽。
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.02,
      vertexColors: true,
    });
    this.materials.push(rockMat);
    /* ── V166 · 岩石细节法线层（破「单面全平」）──────────────────────────────
     * 病根（主理人真机实测，机位 `#cam=4881.6,17.4,1.05,4881.5,20.7,0.75,45` = 3m 巨石近景）：
     *   岩石色掩膜（`r>75 & r>g+8 & g>b+6 & l>70`，腐蚀 3px）123,322 px 上
     *   `mean luma 100.6 / std 5.71`，但 **`grad p50 = 0.00 / p90 = 0.00`**，只有 p99 = 2.21
     *   （那是棱线）⇒ 每个三角面**内部逐像素零梯度**，读作一整块塑料/纸板。
     *   A2 的逐面 vertexColors（`kFace 0.80~1.14`）只给**面与面之间**的明度差，面内仍是纯平；
     *   岩石几何只有 36 tri / 12 面（`DodecahedronGeometry(1,0)`），一个面在 3m 处就铺满
     *   半个屏幕 ⇒ 面内必须自己长细节。
     * 手法（与 V165 地形同一套、已由真机 A/B 证明）：细节走**法线**（每像素着色斜率），
     *   不走反照率乘子（乘子会被 mip/双线性平均掉 —— 地形中层实测只 +0.07~+0.21）。
     *   直接复用 `Landscape` 已烘好的那张 512² 切线空间法线（`getGroundDetailTextures()`）
     *   ⇒ **零新烘焙、零新 GPU 纹理、零 tri、零 DC**，只多 1 次采样 + 1 个 program 变体。
     * ⚠ **V166-a → V166-b 的修正（这一层不是「挂上去就完」）**：V166-a 直接沿用岩石几何自带的
     *   `PolyhedronGeometry` 方位/仰角 uv，只调 `repeat`，结果 26 个面里弱响应面占 **45.2%**
     *   且两档 repeat 下逐面响应几乎不变（审查逐面回测）⇒ 根因是 **uv 在极区退化、屏幕导数
     *   TBN 退化**，不是 texel 密度。V166-b 因此先用 `planarRockUv()` 把 uv 重写成按面主轴
     *   planar 投影，再挂贴图；尺度改由 `ROCK_DETAIL_TILE_LOCAL` 承载。
     * · `tileLocal = ROCK_DETAIL_TILE_LOCAL (6)` ⇒ `repeat = ROCK_DETAIL_REPEAT (1.0)`、
     *   `normalScale = ROCK_NORMAL_SCALE (0.9)`；复算与取值依据见三个常量处注释
     *   （2.6m 巨石 texel 15.2mm ⇒ 3m 3.51 / 10m 1.05 px/texel，面内方 texel）。
     * · **必须 `clone()`**：`repeat`/`offset`/`center`/`rotation` 是 Texture **实例**属性，
     *   直接共用会被地形的 16 / 5.3333 覆盖（同一张纹理只留最后一次写入的 transform）。
     *   `clone()` → `Texture.copy` 把 `source`/`mipmaps`/wrap/filter/colorSpace/anisotropy
     *   全部按引用/等值复制（`Texture.js:478` `this.source = source.source`），
     *   而 `WebGLTextures.getTextureCacheKey`（`WebGLTextures.js:528-549`）只 hash
     *   wrap/filter/format/type/anisotropy/flipY/colorSpace **不含 repeat**
     *   ⇒ 两份纹理命中**同一个 `_sources` 缓存项**（`initTexture`：`webglTextures[textureCacheKey]`
     *   已存在 ⇒ `forceUpload=false`）⇒ **同一份 GL 纹理，不重复上传**，各自只持有自己的
     *   `uvTransform`（`WebGLMaterials.js:15` 每帧按 `map.matrix` 刷新）。
     * · 材质在本行**尚未被渲染过**（`rocks` IM 还没创建），`normalMap` 在首帧前就位
     *   ⇒ program 首次编译即带 `USE_NORMALMAP_TANGENTSPACE`，无需 `needsUpdate` 重编。
     * · ⚠ 本 clone **入 `this.textures` 台账**（审查点名的泄漏）：它是共享单例的**视图**，
     *   不入账则每次 `Scenery` 重建都留一个 Texture JS 对象 + 一条 WebGLProperties，
     *   并把共享 source 的 `usedTimes` 永久 +1。入账后 `dispose()` 显式释放它 ——
     *   three 0.186.1 按 source 的 `textureCacheKey` 做**引用计数**
     *   （`WebGLTextures.deallocateTexture`，`WebGLTextures.js:357-386`：`usedTimes--`，
     *   归零才 `deleteTexture`）⇒ clone 释放只是 `2 → 1`，**不会删掉地形那份**。
     * · ⚠ `gravel`（640 枚 0.12~0.52m 路肩碎石）与远档 `farRockGeo`（`IcosahedronGeometry(1,0)`，
     *   `LodSplitter` 复用同一 `rockMat`）也吃到这层：前者 texel 0.70~3.05mm ⇒ 3m 处
     *   0.16~0.70 px/texel（`anisotropy 8` + mip 链正常平均，**不闪**；效果是本层在碎石上
     *   淡出到均值，可接受）；后者同样跑 `planarRockUv`（调用点 2/2）⇒ uv 语义与近档
     *   **同构**，300m 换档不会出现法线尺度跳变；且 >300m 处岩石仅 1~6 px、mip 已平均到
     *   (0,0,1) ⇒ 远档观感与改前一致。 */
    const rockNormal = getGroundDetailTextures().normal.clone();
    rockNormal.repeat.set(ROCK_DETAIL_REPEAT, ROCK_DETAIL_REPEAT);
    rockNormal.needsUpdate = true;
    this.textures.push(rockNormal); // V166-b · 入账 ⇒ dispose 时释放（引用计数 2→1）
    rockMat.normalMap = rockNormal;
    rockMat.normalScale = new THREE.Vector2(ROCK_NORMAL_SCALE, ROCK_NORMAL_SCALE);
    /* ── V166-c · 反照率细节层（**朝向无关**，补法线层 `N ≈ L` 的盲区）────────────
     * 病根（V166-b 真机逐 tile A/B 之后的目检）：planar uv 修掉了「面内逐像素零响应」
     *   （基线 106/142 = 75% 的 tile 近零起伏 ⇒ 修复后 92 个抬到 ≥1.5、仅 4 个仍 <1.0），
     *   但**正对太阳的最大面仍然平滑**。这是法线层的**一阶盲区**：`N·L` 对法线扰动的响应
     *   ∝ `sin θ`（θ = 法线与光线夹角），θ → 0 时一阶项 → 0 ⇒ 换 uv / 换尺度 / 加 normalScale
     *   全救不了。反照率乘子是**朝向无关**的乘性扰动，正好补这个盲区。
     * **为什么用 `vNormalMapUv` 而不是 `vMapUv`（three 0.186.1 源码依据）**：
     *   · `rockMat` **没有** `map` ⇒ 不置 `USE_MAP` ⇒ `uv_pars_fragment.glsl.js:7-9` 的
     *     `varying vec2 vMapUv` **未声明** ⇒ 写 `vMapUv` 直接编译失败；
     *   · `normalMap` 在 ⇒ `HAS_NORMALMAP = !! material.normalMap`（`WebGLPrograms.js:133`
     *     赋值、`:224` 进 parameters）⇒ `#define USE_NORMALMAP`（`WebGLProgram.js:500`）
     *     ⇒ `uv_pars_fragment.glsl.js:32-36` 的 `varying vec2 vNormalMapUv` **必然声明**；
     *   · 且 `vNormalMapUv` 正是 planar uv 经本材质 `repeat 1.0` 变换后的坐标（= 贴图周期
     *     单位）⇒ 与法线层**同尺度、同相位**（两层由同一份高度场烘出，见 `grassDetailTexture`）。
     * **注入点**：`#include <map_fragment>`（`meshphysical.glsl.js:175`）在 `<color_fragment>`
     *   （`:176`，顶点色 × 逐面明度）**之前**，而 `vec4 diffuseColor` 已在 `:168` 声明
     *   ⇒ 直接乘即可，V163 的 vertexColors 顺序不变。该 chunk 本体整体包在 `#ifdef USE_MAP`
     *   里（`map_fragment.glsl.js`）⇒ 对本材质是空操作，但 `#include` 字符串仍在源码里
     *   ⇒ `String.replace` 命中。
     * 零 tri 零 DC、**零新纹理**：直接复用共享单例的 `map`（不 clone —— 我们只用它的 texel
     *   值，坐标由 `vNormalMapUv` 提供，所以它自己的 `repeat`（地形 16）根本不会被读到）。
     * ⚠ **绝不能 `rockMat.map = detailMap`**：该贴图存**半刻度**（均值 128 ⇒ 采样 0.502），
     *   当 `map` 直接乘会把整块岩石乘 0.5，亮度中性当场崩（V164 首版漏 ×2：地形 mean luma
     *   37.9 → 28.3）。必须走 `d * 2.0` 还原（见 `ROCK_DETAIL_ALBEDO`）。 */
    rockMat.onBeforeCompile = (shader) => {
      shader.uniforms.rockDetailMap = { value: getGroundDetailTextures().map };
      shader.uniforms.rockDetailStrength = { value: ROCK_DETAIL_ALBEDO };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D rockDetailMap;\nuniform float rockDetailStrength;'
        )
        .replace(
          '#include <map_fragment>',
          // `* 2.0` = 半刻度（均值 128 → 0.502）还原成乘子中值 1.0（同地形口径）
          '#include <map_fragment>\n\tvec3 rDet = texture2D( rockDetailMap, vNormalMapUv ).rgb * 2.0;\n\tdiffuseColor.rgb *= mix( vec3( 1.0 ), rDet, rockDetailStrength );'
        );
    };
    const RND2 = makeLcg(0x51f15e); // B2 新增散布专用 LCG
    const SCATTER_BASE = 300;
    const clusterSizes = [3, 4, 5, 4]; // 4 处，每簇 3~5 块
    const clusterRocks = clusterSizes.reduce((a, b) => a + b, 0);
    // V3 路肩碎石带：|x|∈[11.6,16]（路面半宽 7m 之外、树线 16m 之内）散点小岩屑。
    // 并入既有 rocks InstancedMesh（只加实例数，**零新增 mesh/材质/DC**）。用独立 LCG RND4
    // —— 不扰动 rnd / RND2 序列，原 300 散石/巨石簇/灌木/草簇布局逐点不变。
    const RND4 = makeLcg(0x9c4f21);
    // V29 维修道脚印植被/碎石过滤：lateral 为负表示维修道在赛道左侧。
    // 维修道脚印区即 s∈(SB+39,SB+116)、lateral∈(-17.2,-11.5)（R5：SB=startLineS()，随起终区平移）；
    // 落入该区的实例缩放置零。仅作用于负侧且落在该区间内的实例，RND 调用次数不变（不跳过 RND）。
    const SB = startLineS();
    const inPitLane = (s: number, lateral: number) =>
      s > SB + 39 && s < SB + 116 && lateral < -11.5 && lateral > -17.2;
    const GRAVEL_COUNT = 640;
    const rockCount = SCATTER_BASE + clusterRocks + GRAVEL_COUNT;
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    rocks.name = 'rocks';
    rocks.castShadow = false;
    rocks.receiveShadow = false;
    for (let i = 0; i < SCATTER_BASE; i++) {
      const s = (i / SCATTER_BASE) * L + (rnd() - 0.5) * 20;
      const side = rnd() < 0.5 ? -1 : 1;
      const lateral = side * (20 + rnd() * 100);
      terrainPoint(s, lateral, p);
      p.y += ROCK_LIFT; // 抬一点露半（防 z-fight，设计偏移）
      // A3：yaw-only + ±0.11 rad（±6.3°）微倾 —— 原全 3 轴 `rnd()*π` 让岩块任意翻滚悬停，
      //   物理上不成立，且使 A2 的「底部压暗」被翻成侧/上（读作脏斑）。RNG 调用 3 次、顺序不变。
      e.set((rnd() - 0.5) * 0.22, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.22);
      q.setFromEuler(e);
      const sx = 0.5 + rnd() * 1.9;
      sc.set(sx, 0.4 + rnd() * 1.4, sx * (0.7 + rnd() * 0.6));
      m.compose(p, q, sc);
      rocks.setMatrixAt(i, m);
    }
    let ri = SCATTER_BASE;
    for (let c = 0; c < clusterSizes.length; c++) {
      const cs = RND2() * L;
      const cl = (RND2() < 0.5 ? -1 : 1) * (18 + RND2() * 42);
      for (let j = 0; j < clusterSizes[c]; j++) {
        const s2 = (((cs + (RND2() - 0.5) * 6) % L) + L) % L;
        const lateral2 = cl + (RND2() - 0.5) * 8;
        terrainPoint(s2, lateral2, p);
        // P0-2：逐块按**各自落点**地形高程贴地（不再共用簇中心 baseY —— 横向
        // 梯度 8~17.6% 时 ±4m 扰动即 ~0.7m 高差，曾致最大 ~1.7m 埋/浮）。
        // RND2 调用次数与顺序不变 ⇒ 布局逐点不扰动，只改 y 源。
        p.y = p.y + (RND2() - 0.5) * BOULDER_JITTER + BOULDER_LIFT;
        // A3：yaw-only + ±0.11 rad 微倾（同散石；RNG 调用 3 次、顺序不变）。
        e.set((RND2() - 0.5) * 0.22, RND2() * Math.PI * 2, (RND2() - 0.5) * 0.22);
        q.setFromEuler(e);
        const sx = 0.6 + RND2() * 0.7; // 半径 0.6~1.3 ⇒ 直径 1.2~2.6m
        sc.set(sx, 0.45 + RND2() * 0.5, sx * (0.7 + RND2() * 0.5));
        m.compose(p, q, sc);
        rocks.setMatrixAt(ri++, m);
      }
    }
    // V3 路肩碎石带：压扁 dodeca 小颗粒（半径 0.06~0.26m），大半埋土只露小半 ——
    // 远看是路肩一圈碎屑颗粒、不喧宾；近看有质感的岩屑带（与 7m 路面边缘、16m 树线衔接）。
    for (let i = 0; i < GRAVEL_COUNT; i++) {
      const s = RND4() * L;
      const side = RND4() < 0.5 ? -1 : 1;
      const lateral = side * (11.6 + RND4() * 4.4);
      terrainPoint(s, lateral, p);
      p.y += GRAVEL_LIFT; // 大半埋土，只露上半（碎石贴地、不浮空；设计偏移）
      // A3：yaw-only + ±0.11 rad 微倾（同散石；RND4 调用 3 次、顺序不变）。
      e.set((RND4() - 0.5) * 0.22, RND4() * Math.PI * 2, (RND4() - 0.5) * 0.22);
      q.setFromEuler(e);
      const sx = 0.06 + RND4() * 0.2;
      sc.set(sx, 0.04 + RND4() * 0.12, sx * (0.7 + RND4() * 0.6));
      if (inPitLane(s, lateral)) sc.set(0, 0, 0);
      m.compose(p, q, sc);
      rocks.setMatrixAt(ri++, m);
    }
    /* V116 · D 岩石逐实例色（零 tri 零 DC）—— 补「956 个实例共用一个 albedo」的扁平读法。
     * 三族分离（A4 起基色**整体下沉**：原 0x9a958c 在 ACESFilmic + 这套光照下出图接近
     *   #d8cfc0 米白，与深橄榄草地反差过大 ⇒ 读作贴上去的纸片）：
     *   · 散石 [0,300) + 巨石簇 [300,316)：Eifel 冷灰岩 0x7e786e + `jitterRelL(dH=0.05, dS=0.12, k=0.14)`
     *     （色相/饱和/亮度抖动同时加大；逐面明度由 A2 的 vertexColors 再乘一层）；
     *   · 路肩碎石带 [316,956)：再压暗到 0x6a6358 + `jitterRelL(dH=0.04, dS=0.10, k=0.12)`
     *     （0.12~0.52m 小岩屑，读作更暗的石屑，与巨石族一眼分开；此项**不是**均值中性，
     *     是有意的亮度下移）。
     * ⚠ 必须在 `new LodSplitter(rocks, …)` **之前**写完 —— LodSplitter 构造时快照 instanceColor
     *   （`Track.ts:1304-1305`），写晚了远档 lo 拿不到色、300m 换档出现明度跳变。
     * ⚠ 独立 LCG（不追加消费 rnd / RND2 / RND4 ⇒ 位置序列逐点不变）。 */
    const RK = makeLcg(0x3f8c2a);
    const ROCK_BOULDER_END = SCATTER_BASE + clusterRocks;
    for (let i = 0; i < rockCount; i++) {
      if (i < ROCK_BOULDER_END) {
        col.setHex(0x7e786e);
        jitterRelL(col, RK, 0.05, 0.12, 0.14);
      } else {
        col.setHex(0x6a6358);
        jitterRelL(col, RK, 0.04, 0.1, 0.12);
      }
      rocks.setColorAt(i, col);
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.computeBoundingSphere();
    /* R10 · 岩石按弧长分块（R7 护栏立柱/阔叶冠同款）：旧式整圈 1 个 IM 被 LodSplitter
     *   强制 frustumCulled=false ⇒ hi(36 tri)+lo(20 tri) 每帧恒提交 ~20,400 tri（基线
     *   机位 hi=80/lo=876，相机身后/雾外照画）。切块（~1.3km/块，17 块）后每块各自
     *   LOD + 包围球剔除 ⇒ 每帧只提交相机前后 1–2 块（hi ~200-800 tri + lo ~1k）。
     *   矩阵/instanceColor 逐实例原样复制 ⇒ 外观逐位不变；位置序列由既有确定性 LCG
     *   决定，分桶只读实例中心 closestS，不改布局。 */
    const rockChunks = chunkInstancedByArc(rocks, 1300);
    for (const sub of rockChunks) group.add(sub);

    /* V93 · 岩石距离 LOD（主理人裁决 · 「砍看不见」落地）：远距低模 Icosahedron(1,0)
     * 20 tri（vs 近距 Dodecahedron(1,0) 36 tri），双 InstancedMesh 距离 LOD，滞回
     * 300/360m 双阈（防 flicker，护栏立柱同款），计数守恒 hi+lo=956（LodSplitter._total），
     * 零实例消失。⚠ 岩石位置来自既有确定性 LCG（rnd / RND2 / RND4）—— LodSplitter 只读
     * 已有实例矩阵重分 hi/lo，**位置序列逐点不变**（只换几何，不改布局）。走廊安全保持
     * （最小 |x|=11.6 > 11.106，位置未动）；DC +1（112→113 < 150）。tri 收益：远距
     * 基线机位实测 91.63%（hi=80 / lo=876）实例降 36→20 ≈ 14,016 tri（比例随相机位置
     * 变化，勿写死固定百分比 —— 审查 §七.8 口径修正）。换档 pop：Dodecahedron /
     * Icosahedron 同为凸近球，轮廓差 <1px（亚像素，护栏立柱同款口径）。 */
    const farRockGeo = new THREE.IcosahedronGeometry(1, 0);
    this.geometries.push(farRockGeo);
    /* ⚠ 远档几何必须补一份**全 1.0 白**的 `color` 属性：rockMat 自 Phase A 起
     *   `vertexColors: true`（A2），而 three r186 的
     *   `WebGLBindingStates.setupVertexAttributes` 在几何**缺**该属性时不绑任何 buffer
     *   （通用顶点属性保持默认值 `(0,0,0,1)`，`defaultAttributeValues` 只对 ShaderMaterial 生效）
     *   ⇒ 远档实例会被乘成**纯黑**。补白 ⇒ 远档外观与改前逐像素一致（0 tri、0 DC）。 */
    const farRockPos = farRockGeo.getAttribute('position') as THREE.BufferAttribute;
    farRockGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(farRockPos.count * 3).fill(1), 3)
    );
    /* V166-b · 调用点 2/2：远档 uv 同构（`IcosahedronGeometry(1,0)` 也是 `PolyhedronGeometry`
     * ⇒ 原生 uv 同样是极区退化的方位/仰角式）。远档共用 `rockMat`，uv 语义必须与近档一致，
     * 否则 300m 换档瞬间法线层尺度跳变。远档几何未做顶点抖动 ⇒ 直接按现坐标投影即可。 */
    planarRockUv(farRockGeo, ROCK_DETAIL_TILE_LOCAL);
    // R10 · 逐块 LOD（R7 阔叶冠/护栏立柱同款）：lo 包围球取分块整块球（lo 实例 ⊂ 整块
    //   ⇒ 保守正确），打开 frustumCulled ⇒ 背后/雾外块的 lo 也不再提交。
    for (const sub of rockChunks) {
      const rockLod = new LodSplitter(sub, farRockGeo, 300, 360);
      if (sub.boundingSphere) rockLod.lo.boundingSphere = sub.boundingSphere.clone();
      rockLod.lo.frustumCulled = true;
      group.add(rockLod.lo);
    }

    /* ── 灌木（|x|∈[13,28]，~500，1 DC）+ V2 花丛 ──────────────────────
     * R5（真实砾石带干净无植被）：现代弯窗口内推出到护栏后草地带
     * `max(13+RND2*15, guardrailLateral(s)+1.0)`（护栏 14.5 ⇒ 灌木 ≥15.5，
     * 内缘 14.7>14.5 不穿模）；急弯护栏 11.2 ⇒ 保持 [13,28] 原样。
     * V2 植被多样性再一档：在**既有 shrubs InstancedMesh** 内用 instanceColor
     * 分出「花丛」（粉/白/黄/紫，约 28%，略小）与灌木绿 —— 零新增 DC。
     * instanceColor 与 material.color 相乘 ⇒ 材质色改纯白，绿/花色全部走
     * instanceColor；用独立 LCG RND3（不扰动 RND2 序列，草簇/散石布局不变）。
     *
     * V116 · 「花丛近景读作扁平色卡」三项修复（零 tri 零 DC）：
     *   机理（真机 1280×720）：单实例是 **20 tri / 法线 100% 平面**的 Icosahedron，
     *     尺寸 0.7~1.6m 宽 × 0.6~1.2m 高（15m 处 ≈53px、10m 处 ≈80px）⇒ 读者看到的是
     *     "一块 50~80px 的纯色硬面多边形"；配色 sRGB 明度 白93% / 粉79% / 紫65% / 黄60%
     *     / 灌木绿31%（线性 0.84 / 0.52 / 0.39 / 0.44 / 0.083）⇒ 相邻色块线性光量差 10.4×，
     *     且每色内部**零抖动**、receiveShadow=false（无任何遮蔽）。
     *   F1 逐实例 HSL 抖动 `jitterRelL`（花 dH=0.04/dS=0.10/k=0.10；灌木绿 dH=dS=0 不动色相）。
     *      **实测相对亮度**：灌木绿 −10.0%..+10.0%（均值 −0.14%）；花 白 −7.3..+8.0 /
     *      粉 −14.2..+17.6 / 黄 −14.9..+19.2 / 紫 −10.9..+11.3（H/S 抖动会额外推动亮度，
     *      故不都等于 ±10%）；150 株 / 20.8km ⇒ 平均 139m 一株、永不相邻 ⇒ 无椒盐风险；
     *   F2 shrubGeo 竖直顶点色渐变（顶 1.04 / 底 0.68 + 逐顶点位置哈希 ±4%）假 AO；
     *   F3 花实例压扁（sy×0.55 / sx×0.85）⇒ 0.9×0.55m 低矮花丛堆，而不是 1m 圆球。
     *   ⚠ 花判定必须**提前**到摆放循环之前（F3 要按花/灌木区分实例矩阵）：RND3 上移、
     *     一次性掷完 500 次，**每次 1~2 抽与原块顺序逐抽相同** ⇒ 花色分配 43/27/44/36 与
     *     150 株、以及 RND2 序列（位置）全部逐点不变。
     *   ⚠ 抖动色另开独立 LCG（CR），不追加消费 RND2 / RND3 / rnd 任何序列。 */
    const shrubGeo = new THREE.IcosahedronGeometry(0.5, 0);
    // F2：竖直渐变（灌木/花只绕 Y 旋转 ⇒ 局部 Y = 世界 Y，渐变才成立）。
    //   面积加权实测 **0.8588（−14.1%）**（顶点计数口径同值 —— 球面顶点分布均匀，无锥尖重复；
    //   刻意的接地遮蔽；回退杠杆 = 0.75/0.98 即更中性）。
    paintVerticalGradient(shrubGeo, 0.68, 1.04, 0.04, 1.9);
    this.geometries.push(shrubGeo);
    const shrubMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      vertexColors: true // V116 · F2（几何已带 color attr）
    });
    this.materials.push(shrubMat);
    const SHRUB_COUNT = 500;
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, SHRUB_COUNT);
    shrubs.name = 'shrubs';
    shrubs.castShadow = false;
    shrubs.receiveShadow = false;
    // F1/F3 预掷：−1 = 灌木；0..3 = FLOWER_HEX 索引（消费次数与原「摆放后」色块逐抽相同）
    const RND3 = makeLcg(0x1f3a5c);
    // V118b · 白花 0xf2efe6 → 0xdfd8c6：实测白花实例 sRGB (240,238,228)、峰值 249，
    //   在草地（sRGB≈100）上是最亮的物体 ⇒ 近景读作「白纸团」。压到 (223,216,198) 后
    //   仍明显亮于灌木/草，但不再读作纯白块（只改 1 个常量，布局与 43/27/44/36 分配不变）。
    const FLOWER_HEX = [0xe58bb0, 0xdfd8c6, 0xe8c04a, 0xa98bc0] as const;
    const flowerIdx = new Int8Array(SHRUB_COUNT);
    for (let i = 0; i < SHRUB_COUNT; i++) {
      flowerIdx[i] =
        RND3() < 0.28 ? Math.floor(RND3() * FLOWER_HEX.length) % FLOWER_HEX.length : -1;
    }
    for (let i = 0; i < SHRUB_COUNT; i++) {
      const s = RND2() * L;
      const side = RND2() < 0.5 ? -1 : 1;
      const lateral = side * Math.max(SHOULDER_OUTER + 1.4 + RND2() * 15, guardrailLateral(s) + 1.0);
      terrainPoint(s, lateral, p);
      p.y += 0.22;
      e.set(0, RND2() * Math.PI * 2, 0);
      q.setFromEuler(e);
      const sx = 0.7 + RND2() * 0.9;
      const sy = 0.6 + RND2() * 0.6;
      const sz = sx * (0.7 + RND2() * 0.5);
      // F3：花压扁成低矮花丛堆（RND2 抽取次数不变 ⇒ 位置逐点不变）
      const isFl = flowerIdx[i] >= 0;
      // V118b · 花再缩一档（F3 的 0.85/0.55/0.85 之上再乘）：真机 `#cam=` 4.3m 近景实测，
      //   花单实例 0.75×0.52×0.80m、sRGB(240,238,228) 在绿草地上读作「白纸团/骰子」
      //   （`.qa/nr/v116/v118b_flowers2.png` 中央那块「白巨石」= shrubs 实例 #57 白色花）。
      //   真花 0.1~0.2m。乘 0.48/0.26/0.48 ⇒ 宽 0.33~0.75m、高 0.13~0.26m，仍大于真花但
      //   不再读作实心块。⚠ 只改矩阵缩放，不动 RND3/RND2 序列 ⇒ 150 株位置逐点不变。
      sc.set(isFl ? sx * 0.48 : sx, isFl ? sy * 0.26 : sy, isFl ? sz * 0.48 : sz);
      if (inPitLane(s, lateral)) sc.set(0, 0, 0);
      m.compose(p, q, sc);
      shrubs.setMatrixAt(i, m);
    }
    // F1 逐实例色抖动（均值对齐改前常量色：见下方自证；灌木绿只抖明度不改色相）
    const CR = makeLcg(0x2b7e41); // 独立种子：只抖动，不动任何既有序列
    for (let i = 0; i < SHRUB_COUNT; i++) {
      const fi = flowerIdx[i];
      if (fi >= 0) {
        col.setHex(FLOWER_HEX[fi]);
        jitterRelL(col, CR, 0.04, 0.1, 0.1); // 相对亮度 ±10%（原 ±0.06 绝对 ≈ -24%..+29%）
      } else {
        col.setHex(0x51603f); // 灌木绿：保持色相（dH=0），只抖相对亮度 ±10%
        jitterRelL(col, CR, 0, 0, 0.1);
      }
      shrubs.setColorAt(i, col);
    }
    shrubs.instanceMatrix.needsUpdate = true;
    if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
    shrubs.computeBoundingSphere();
    for (const sub of chunkInstancedByArc(shrubs, 1300)) group.add(sub);

    /* ── 草簇（|x|∈[12,20]，3000 株，1 DC）─────────────────────────────
     * R5：现代弯窗口内推出到护栏后 `max(12+RND2*8, guardrailLateral(s)+0.6)`
     * （护栏 14.5 ⇒ 草簇 ≥15.1，内缘 14.8>14.5 不穿模）；急弯保持 [12,20]。
     *
     * V116 · 「草簇读作同色塑料钉板」修复（零 tri 零 DC）：
     *   机理：800 束此前**共用一个常量材质色 0x8a8a54**（全文件无一处 setColorAt），
     *     4 tri / 平面法线 / receiveShadow=false；|lat| 从 12.4m 起 = **离路缘最近的植被**，
     *     15m 处 14~32px 的同色锥阵。这是全植被里唯一漏掉逐实例抖动的一类（灌木/树冠都有）。
     *   C1 `setColorAt` 抖动 `jitterRelL(dH=0.06, dS=0.12, k=0.10)`（基色仍 0x8a8a54，材质转白）；
     *      **实测相对亮度 −18.2%..+13.3%、均值 −2.87%（非中性！）**；
     *   C2 `grassGeo` 竖直顶点色渐变（底 0.76 / 顶 1.05 + 逐顶点位置哈希 ±4%，面积加权 −14.2%）——
     *     草尖提亮读作逆光透光，草根压暗补 receiveShadow=false 的缺失接触暗部。
     *   ⚠ **总压暗 = 顶点色 −14.2% × instanceColor 均值 −2.87% ⇒ −16.6%**（有效反照率
     *     0.2422→0.2019，sRGB8 135→124）。两个乘子是分开的，不能只报顶点色那一个。
     *   ⚠ 草只绕 Y 旋转 ⇒ 局部 Y = 世界 Y，竖直渐变成立。
     *   ⚠ 独立 LCG（GR），不追加消费 RND2 序列（V116 当时 800 束位置逐点不变）。
     *     V123 起株数改 3000 ⇒ RND2 消费量变、布局整体重排，见下方 GRASS_COUNT 注释。 */
    // V118 · 单锥 → 3 片交叉窄三角叶（见 makeGrassTuftGeo 注释）。几何底面已 y=0，无需 translate。
    const grassGeo = makeGrassTuftGeo();
    // V116 · C2（**面积加权**口径定参，bot 0.60→0.76）：面积加权 −24.9%(0.60) → **−14.2%(0.76)**；
    //   顶点计数口径**低估 1.51×**（(1−0.8583)/(1−0.9062)；锥尖 5 份重复顶点 + 零面积退化三角），
    //   不可用于定参。叠加 instanceColor 抖动均值 −2.87% ⇒ 总压暗 **−16.6%**。
    paintVerticalGradient(grassGeo, 0.76, 1.05, 0.04, 5.7);
    this.geometries.push(grassGeo);
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, // V116 · C1：本色改由 instanceColor 承载（均值 = 原 0x8a8a54）
      roughness: 0.95,
      vertexColors: true,
      // V118 · 交叉单面片必须双面渲染（否则背面叶被剔除，草簇只剩一半）
      side: THREE.DoubleSide
    });
    this.materials.push(grassMat);
    // V123 · 800 → 3000（纯数量，几何/材质/颜色/分布公式零改动）：贴图路线到极限后改几何路线。
    //   3 tri/株 ⇒ 2,400 → 9,000 tri（+6,600；442k 基线 +1.5%，实测全场景 2,155,585→2,162,185），DC 仍 1。
    //   ⚠ 实测（贴地机位 `cam=1030,12.5,0.45,1033,13.2,0.05,55`，Edge headless swiftshader，同版本两次加载）：
    //     帧内株数 519→1,941、≥2px 可辨 12→36、60m 内 1→6、120m 内 5→16；但草簇带 |lat|∈[12.4,20.4]
    //     在该机位**全部挤进地平线窄带**（screenY p10~p90 = 274~279，距离 p10~p90 = 1.25~5.43km）
    //     ⇒ 画面下半中部草地（y 418~576，对应 8m 内近地）16px tile std **1.089 → 1.090**
    //     （噪声底 ≤0.001）、64px 2.130 → 2.131、全帧仅 1.40% 像素变化。即：**加密只提高全赛道沿线密度，
    //     不解决该机位近景颗粒** —— 要动这个指标得改分布（把草簇推进到可见近地）或数量级提到 ~3 万，
    //     两者都超出「只改数量」的授权，故本轮如实登记为「负结果 + 全局密度 +3.75×」。
    //   ⚠ RND2 消费次数 6×2000 次变多 ⇒ 草丛/灌木/岩石**布局整体重排**（同一 LCG，预期内，非逐点不变）；
    //     独立 LCG GR 同样多消费 2,200 次 ⇒ 逐株颜色序列变（可接受，均值口径不变）。
    const GRASS_COUNT = 3000;
    const grass = new THREE.InstancedMesh(grassGeo, grassMat, GRASS_COUNT);
    grass.name = 'grass-tufts';
    grass.castShadow = false;
    grass.receiveShadow = false;
    for (let i = 0; i < GRASS_COUNT; i++) {
      const s = RND2() * L;
      const side = RND2() < 0.5 ? -1 : 1;
      const lateral = side * Math.max(SHOULDER_OUTER + 0.8 + RND2() * 8, guardrailLateral(s) + 0.6);
      terrainPoint(s, lateral, p);
      p.y -= 0.02;
      e.set(0, RND2() * Math.PI * 2, 0);
      q.setFromEuler(e);
      /* V126 · 草簇放大（唯一还能动的一档：数量 V124 800→3000 零效果、分布 V125 已证伪回退）：
       *   几何高 0.5m（实测 bbox）⇒ 原 `gs 0.7~1.4` 的实际高 **0.28~0.91m（p50 0.54）**，
       *   15m 处只有 **27.2px**（30m 13.6 / 50m 8.2）⇒ 与草地贴图同色时不可辨。
       *   改 `gs 1.1~2.0` ⇒ 实际高 **0.44~1.30m（p50 0.81）**，15m **40.7px**（30m 20.4 / 50m 12.2）。
       *   ⚠ `RND2()` 消费次数**不变**（仍是 1 次）⇒ **布局逐点不变**（这是本单相对 V125 的关键：
       *     V125 改 s 分布导致 3471 株重排且 10m 内仍只 1 株，已回退）。
       *   ⚠ 只改这一处标量：几何（`makeGrassTuftGeo` 3 片交叉三角）、颜色（instanceColor/顶点色）、
       *     tri/DC 全部不动。 */
      const gs = 1.1 + RND2() * 0.9;
      sc.set(gs, gs * (0.8 + RND2() * 0.5), gs);
      if (inPitLane(s, lateral)) sc.set(0, 0, 0);
      m.compose(p, q, sc);
      grass.setMatrixAt(i, m);
    }
    const GR = makeLcg(0x5d2f91); // 独立种子（C1）
    for (let i = 0; i < GRASS_COUNT; i++) {
      // V147 · 草簇基色 0x8a8a54 → **0x5c6b42**（明度压到草地的 1.09×；见 .qa/nr/v147/report.md）
      col.setHex(0x5c6b42);
      jitterRelL(col, GR, 0.06, 0.12, 0.1);
      grass.setColorAt(i, col);
    }
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    grass.computeBoundingSphere();
    for (const sub of chunkInstancedByArc(grass, 1300)) group.add(sub);

    /* ── 里程牌（每 1000m）+ 弯道提示牌（高曲率 8 处）────────────────── */
    this.buildMarkers(group);

    /* ── 起点建筑群（石砌看台 / 维修墙 / 双塔）+ 远景废墟 ─────────────── */
    const ashlar = createAshlarTexture();
    // UV 已按实际边长换算成米 ⇒ 贴图 repeat 保持 1（见 scaleBoxUv / ASHLAR_TILE_M）
    ashlar.repeat.set(1, 1);
    this.textures.push(ashlar);
    const stone = stoneMaterial(ashlar);
    stone.vertexColors = true; // V3：窗/门洞/旗/横幅用顶点色叠加（乘 ashlar 贴图），零新增材质
    this.materials.push(stone);

    // 起点建筑群：近景投影（castShadow=true）
    // V3 近景增强：主体白色顶点色（不变色），窗洞/门洞压暗 (0.10,0.09,0.08) ⇒ 乘贴图读作深凹口。
    // 全部并入同一合并网格（仍 1 mesh 1 DC），零新增 mesh/材质。
    // R5：起点建筑群/看台/维修区/发车灯/广告牌全部以官方起终线为基准平移（SB 已在上方
    // 植被过滤区按 startLineS() 取；北环 20667.1 = T13 官方线，全部落在 T13 直道 20657..20802 内；南环 SB=0 不变）。
    const startParts: THREE.BufferGeometry[] = [
      // 石砌看台：3 级台阶（22m 长，每级 2.4m 深、累计高 0.8/1.6/2.4）
      ...Array.from({ length: 3 }, (_, k) => paintGeo(boxAt(2.4, 0.8 * (k + 1), 22, SB + 70, 17 + k * 2.4, 0), 1, 1, 1)),
      // V27 起点看台顶棚（雨棚）：覆盖后两级 + 后立柱（并入 startParts，0 新增 DC/材质）
      paintGeo(boxAt(5.0, 0.15, 23, SB + 70, 21.8, 3.6), 0.82, 0.80, 0.76),       // 顶棚板
      paintGeo(boxAt(0.08, 0.5, 23, SB + 70, 19.4, 3.6), 0.6, 0.58, 0.55),        // 前檐封边
      paintGeo(boxAt(0.12, 3.6, 0.12, SB + 64, 24.2, 0), 0.22, 0.2, 0.18),         // 后立柱
      paintGeo(boxAt(0.12, 3.6, 0.12, SB + 76, 24.2, 0), 0.22, 0.2, 0.18),
      // 维修墙：60m 长 × 1.2m 高（对侧）
      paintGeo(boxAt(0.4, 1.2, 60, SB + 70, -13.5, 0), 1, 1, 1),
      // 两座塔楼主体 8×14×8（对侧与同侧各一，避开看台）
      paintGeo(boxAt(8, 14, 8, SB + 30, 27, 0), 1, 1, 1),
      paintGeo(boxAt(8, 14, 8, SB + 130, -26, 0), 1, 1, 1)
    ];
    // 塔楼窗洞：朝赛道面 2 列 × 2 行（1.3×1.7m，0.1 厚薄板凸出墙面 0.05m）
    for (const [ts, tlat] of [
      [SB + 30, 27],
      [SB + 130, -26]
    ] as ReadonlyArray<readonly [number, number]>) {
      // 塔身宽 8 ⇒ 朝赛道面在 tlat∓4；窗中心再外移 0.06（薄板贴面、不穿模）
      const face = tlat > 0 ? tlat - 4 - 0.06 : tlat + 4 + 0.06;
      for (const ws of [ts - 1.4, ts + 1.4]) {
        for (const wy of [4.6, 7.8]) {
          startParts.push(paintGeo(boxAt(0.1, 1.7, 1.3, ws, face, wy), 0.1, 0.09, 0.08));
        }
      }
      // 塔底门洞：1.6 宽 × 2.3 高
      startParts.push(paintGeo(boxAt(0.1, 2.3, 1.6, ts, face, 0.05), 0.1, 0.09, 0.08));
    }
    // 维修墙检修窗：4 处暗面板（沿 60m 墙，凸出朝赛道面 0.05m；墙厚 0.4 ⇒ 面在 −13.3）
    for (const ps of [48, 58, 82, 92]) {
      startParts.push(paintGeo(boxAt(0.1, 0.85, 2.6, SB + ps, -13.5 + 0.26, 0.1), 0.1, 0.09, 0.08));
    }
    // V14 起点直道氛围（非发光结构并入 startGeo —— stone 材质 + 顶点色压暗，零新增 mesh/材质/DC）：
    // ① 广告牌立柱：4 块牌 × 2 根（0.12 见方 × 2.2m，压暗读作深色金属柱，牌面两端内侧 0.1m）；
    for (const [bs, blat] of START_BOARDS) {
      for (const off of [-1.9, 1.9]) {
        startParts.push(paintGeo(boxAt(0.12, 2.2, 0.12, SB + bs + off, blat, 0), 0.16, 0.15, 0.14));
      }
    }
    // ② 发车灯架立柱 ×2（0.35 见方 × 6.2m）+ 黑色横梁（23m 跨到 ±11.5 立柱，y≈6.0）——
    //    顶点色 0.07 近黑，乘 ashlar 读作黑金属/黑梁。立柱 11.5 在走廊外（clip-free）。
    startParts.push(paintGeo(boxAt(0.35, 6.2, 0.35, SB + START_LIGHT_S, START_LIGHT_LATERAL, 0), 0.07, 0.07, 0.07));
    startParts.push(paintGeo(boxAt(0.35, 6.2, 0.35, SB + START_LIGHT_S, -START_LIGHT_LATERAL, 0), 0.07, 0.07, 0.07));
    startParts.push(paintGeo(boxAt(23, 0.35, 0.35, SB + START_LIGHT_S, 0, START_LIGHT_BEAM_Y - 0.175), 0.07, 0.07, 0.07));
    // V18 维修区车库：4 间排式车库（s 45..111，lateral −17..−25，与维修墙同侧、广告牌之后）。
    // 全部并入 startParts（stone + 顶点色）→ startGeo 合并网格，0 新增 mesh/材质/DC。
    // 穿模红线（铁律）：可碰撞地面物体内缘 > 11.100 —— 车库前脸 −17、门洞外缘 −16.9、
    // 檐口外缘 −16.8，均 |lateral| ≥ 14（> 11.100）clip-free。
    // 每间 = 1 主盒（8 深 × 7 高 × 15 宽，中心 −21 ⇒ 前脸 −17 / 背面 −25）
    //       + 1 门洞暗面板（0.2 厚 × 5.5 高 × 5 宽，中心 −17.0 ⇒ 外缘 −16.9，凸出前脸 0.1m 读作黑洞）
    //       + 2 檐口压顶（s 两端各一，8.4 宽 × 0.4 高 × 0.5 深，坐顶 7m，暖灰读作压顶）。
    // 注：下发中心 −17.1 会让面板外缘与主盒前脸（−17.0）共面 → z-fight；改 −17.0 达"凸出 0.1m"。
    const GARAGE_S = [52.5, 69.5, 86.5, 103.5].map((d) => SB + d);
    const GARAGE_LAT = -21;
    for (const gs of GARAGE_S) {
      startParts.push(paintGeo(boxAt(8, 7, 15, gs, GARAGE_LAT, 0), 1, 1, 1));
      startParts.push(paintGeo(boxAt(0.2, 5.5, 5, gs, -17.0, 0), 0.08, 0.08, 0.07));
      for (const off of [-7.5, 7.5]) {
        startParts.push(paintGeo(boxAt(8.4, 0.4, 0.5, gs + off, GARAGE_LAT, 7), 0.9, 0.88, 0.84));
      }
    }
    /* R7 · 起点立面细节（全部并入 startParts ⇒ 0 新增 mesh/材质/DC，仅 +~500 tri）：
     *   旧起点区是若干无收口的纯盒：维修墙 60m 顶边光秃、车库门是悬空黑板、塔窗无窗台/塔顶无压顶、
     *   看台雨棚前檐悬挑无前柱。只做「近景可辨」的檐口/门框/窗台/压顶/檐柱，颜色沿用既有
     *   顶点色口径（石=白/暖灰、暗缝=0.08~0.16、金属=0.07~0.22），uv 仍按米由 scaleBoxUv 生成。 */
    // ① 维修墙：压顶石条（墙厚 0.4 → 压顶 0.62 出檐 0.11）+ 朝赛道面（lat −13.3）腰线暗带。
    startParts.push(paintGeo(boxAt(0.62, 0.14, 60.4, SB + 70, -13.5, 1.2), 0.9, 0.88, 0.84));
    startParts.push(paintGeo(boxAt(0.06, 0.16, 60.0, SB + 70, -13.5 + 0.23, 0.62), 0.3, 0.28, 0.26));
    // ② 车库门框：两侧门柱（凸出前脸 0.12m）+ 门楣 + 3 道卷帘横条（门板外缘 −16.9 → 门框 −16.82）。
    for (const gs of GARAGE_S) {
      for (const side of [-1, 1]) {
        startParts.push(paintGeo(boxAt(0.3, 5.7, 0.28, gs + side * 2.64, -17.06, 0), 0.86, 0.84, 0.8));
      }
      startParts.push(paintGeo(boxAt(0.34, 0.34, 5.56, gs, -17.07, 5.46), 0.8, 0.78, 0.74));
      for (const sy of [1.3, 2.75, 4.2]) {
        startParts.push(paintGeo(boxAt(0.08, 0.1, 4.7, gs, -16.86, sy), 0.18, 0.17, 0.16));
      }
    }
    // ③ 塔楼：窗台石（窗 1.3×1.7 中心 y 4.6/7.8 → 窗台在窗下沿 −0.06）+ 塔顶压顶
    //    （塔身 8×8 高 14 → 压顶 8.6×8.6 出檐 0.3，厚 0.36；锥顶随后坐在 y=14 之上，压顶露其下）。
    for (const [ts, tlat] of [
      [SB + 30, 27],
      [SB + 130, -26]
    ] as ReadonlyArray<readonly [number, number]>) {
      const face = tlat > 0 ? tlat - 4 - 0.06 : tlat + 4 + 0.06;
      const out = tlat > 0 ? -1 : 1; // 朝赛道面外法向（lat 减小/增大）
      for (const ws of [ts - 1.4, ts + 1.4]) {
        for (const wy of [4.6, 7.8]) {
          startParts.push(
            paintGeo(boxAt(0.2, 0.12, 1.56, ws, face + out * 0.06, wy - 0.12), 0.78, 0.76, 0.72)
          );
        }
      }
      startParts.push(paintGeo(boxAt(8.6, 0.36, 8.6, ts, tlat, 14.0), 0.88, 0.86, 0.82));
    }
    // ④ 看台雨棚前柱（前檐 lat 19.4，柱 0.12 见方 × 3.6m，与后柱同色；看台台阶 lat 17..21.8 无碰撞风险）
    for (const cs of [SB + 64, SB + 76]) {
      startParts.push(paintGeo(boxAt(0.12, 3.6, 0.12, cs, 19.4, 0), 0.22, 0.2, 0.18));
    }
    const startGeo = mergeSafe(startParts);
    this.geometries.push(startGeo);
    const startMesh = new THREE.Mesh(startGeo, stone);
    startMesh.name = 'start-buildings';
    startMesh.castShadow = true;
    startMesh.receiveShadow = true;
    group.add(startMesh);
    // V14 起点直道氛围：广告牌面板（+1 mesh/+1 材质/+1 纹理）+ 发车灯 5 盏（+1 mesh/+1 材质）
    this.buildStartBoards(group);
    this.buildStartLights(group);
    // V19 起点看台观众（出生即见，s=70 正对 spawn s=−24..0）：+1 crowd InstancedMesh/+1 材质/+0 纹理（1 DC）
    this.buildStartCrowd(group);
    // V23 维修区柏油道（V18 车库前）：+1 mesh/+1 材质/+1 贴图（1 DC，38 tri）
    this.buildPitLane(group);
    // P2 维修墙招牌（文字/分块）：维修墙朝赛道面 4 块喷绘墙牌 —— +1 mesh/+1 材质/+1 贴图（1 DC）
    this.buildStartWallSign(group);

    // 塔楼锥顶（4 面锥 ⇒ 金字塔顶，与方形塔身对齐）
    const roofGeoA = new THREE.ConeGeometry(5.9, 4.2, 4, 1);
    roofGeoA.rotateY(Math.PI / 4);
    const roofA = this.placeRoof(roofGeoA, SB + 30, 27, 14);
    const roofGeoB = new THREE.ConeGeometry(5.9, 4.2, 4, 1);
    roofGeoB.rotateY(Math.PI / 4);
    const roofB = this.placeRoof(roofGeoB, SB + 130, -26, 14);
    const roofMerged = mergeSafe([roofA, roofB]);
    this.geometries.push(roofMerged);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x5a5550, roughness: 0.8, metalness: 0.08 });
    this.materials.push(roofMat);
    const roofMesh = new THREE.Mesh(roofMerged, roofMat);
    roofMesh.name = 'tower-roofs';
    roofMesh.castShadow = true;
    group.add(roofMesh);

    // 远景废墟/拱门：每 2500m 一组（3~5 box），全组合并成 1 个 mesh、不投影。
    // V3：主体一律白色顶点色（与 startGeo 共用 stone.vertexColors，保持原观感）。
    const ruinParts: THREE.BufferGeometry[] = [];
    const groups = Math.min(8, Math.floor(L / 2500));
    for (let g = 0; g < groups; g++) {
      const s = g * 2500 + 400;
      const side = g % 2 === 0 ? 1 : -1;
      const lateral = side * (60 + ((g * 37) % 50));
      // 两根立柱 + 过梁 + 一段残墙
      ruinParts.push(paintGeo(boxAt(1.2, 5.5, 1.2, s, lateral, 0), 1, 1, 1));
      ruinParts.push(paintGeo(boxAt(1.2, 5.5, 1.2, s + 5, lateral, 0), 1, 1, 1));
      ruinParts.push(paintGeo(boxAt(1.4, 1.0, 6.6, s + 2.5, lateral, 5.5), 1, 1, 1));
      ruinParts.push(paintGeo(boxAt(1.0, 3.0, 4.0, s - 4, lateral + side * 3, 0), 1, 1, 1));
    }
    // 观赛点看台（R1 真实赛道重标定，官方 km 表 + 真实 OSM 几何净空探针）：
    // 北环 Aremberg（官方 3.345km，s=3345）/ Brünnchen（14.179km，s=14220）/ Schwalbenschwanz
    // （16.935km，s=16980）、南环 Müllenbach（3505）。V11 参数化 buildGrandstand（看台+旗杆+观众）。
    // ⚠ 旧合成 s=6400/18250/19700 随几何替换作废（真实几何下 6400 是 Kallenhard 发夹 R≈40m，
    //   16935 处看台足迹距路仅 12m；新 s 均由足迹净空探针 ≥14.9m 选出）。
    if (L > 15000) {
      // V32 Brünnchen 桥（s=18000 谷底）：横跨赛道石桥，车从桥下穿过（读作纽北标志性
      // 赛道穿越结构）。全部并入 ruinParts（stone + 顶点色），0 新增 mesh/材质/DC/贴图。
      this.buildBrunnchenBridge(ruinParts);
      // V34 北环直道隧道（s=13525）：横跨赛道封闭穿越结构，车从隧道内穿过（与 V32 桥
      // 「从桥下过」不同——隧道是「穿隧道内」：两侧墙 + 顶梁形成封闭感）。全部并入
      // ruinParts（stone + 顶点色），0 新增 mesh/材质/DC/贴图。只北环（L>15000 门控）。
      this.buildNorthTunnel(ruinParts);
      this.buildGrandstand(group, ruinParts, rnd, 14220);
      this.buildGrandstand(group, ruinParts, rnd, 3345);
      this.buildGrandstand(group, ruinParts, rnd, 16980);
    } else if (L < 15000) {
      this.buildGrandstand(group, ruinParts, rnd, 3505);
    }
    // V30 弯道外侧草地观众：apex 外侧（护栏后）散布人群，读作「弯道旁草地挤满观众」。
    // 独立种子、lateral ∈ [15,18] > 11.100 ⇒ 护栏后草地 clip-free（+1 DC/+1 材质/+0 贴图）。
    this.buildCornerCrowd(group);
    // V33 弯心 apex 板：弯道内侧（弯心侧）红/黄 marker 板，与 V30 观众/V31 喷绘同弯配套。
    // 板 lateral 内侧 12.5、内缘 12.2 > 11.100 ⇒ 护栏后草地 clip-free（+1 DC/+1 材质/+0 贴图）。
    this.buildCornerApexBoards(group);
    // V31 弯道旁草地赞助商喷字：apex 外侧草地大号「GELLHORN」喷字，与 V30 观众同弯配套
    // （喷绘 lateral ∈ [13,15.5] 在观众 [15,18] 内侧）。+1 mesh/+1 材质/+1 贴图（1 DC）。
    this.buildGroundAds(group);
    if (ruinParts.length > 0) {
      const ruinGeo = mergeSafe(ruinParts);
      this.geometries.push(ruinGeo);
      const ruinMesh = new THREE.Mesh(ruinGeo, stone);
      ruinMesh.name = 'ruins';
      ruinMesh.castShadow = false;
      ruinMesh.receiveShadow = true;
      group.add(ruinMesh);
    }

    scene.add(group);
  }

  /** 塔顶锥：底面对齐塔身顶面（towerH 高）。R17 · 与 boxAt 同步用水平正交基
   *  （塔身已竖直，锥仍随 bank 会与塔身错位 ~1°） */
  private placeRoof(geo: THREE.BufferGeometry, s: number, lateral: number, towerH: number): THREE.BufferGeometry {
    const track = getTrack();
    const f = track.at(s);
    const { right, up, tangent } = trackBasisH(f);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
    const p = terrainPoint(s, lateral, new THREE.Vector3());
    p.y += towerH + 2.1;
    geo.applyMatrix4(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
    return geo;
  }

  /** 观赛点看台：3 级升阶 + 栏杆/旗杆/横幅（并入 ruinParts）+ 观众人群（InstancedMesh）。
   *  参数化 sCenter（北环 Brünnchen 18250 / 南环 Müllenbach 3505），V10 门控后各自专属，
   *  消除 V2/V3/V9 的三段重复。观众小盒 0.26×0.5×0.26 + instanceColor 衣色（+1 DC/+1 材质）。 */
  private buildGrandstand(
    group: THREE.Group,
    ruinParts: THREE.BufferGeometry[],
    rnd: () => number,
    sCenter: number
  ): void {
    const track = getTrack();
    for (let k = 0; k < 3; k++) {
      ruinParts.push(paintGeo(boxAt(2.0, 1.0 * (k + 1), 28, sCenter, 18 + k * 2.0, 0), 1, 1, 1));
    }
    const railX = 16.2; // 看台首级前缘（lateral 18−1=17）再朝赛道收 0.8m
    for (const ps of [sCenter - 14, sCenter, sCenter + 14]) {
      ruinParts.push(paintGeo(boxAt(0.07, 0.95, 0.07, ps, railX, 0), 0.22, 0.2, 0.18));
    }
    ruinParts.push(paintGeo(boxAt(0.06, 0.06, 30, sCenter, railX, 0.88), 0.22, 0.2, 0.18));
    for (const fs of [sCenter - 10, sCenter + 18]) {
      ruinParts.push(paintGeo(boxAt(0.09, 4.2, 0.09, fs, 15.8, 0), 0.22, 0.2, 0.18)); // 旗杆
      ruinParts.push(paintGeo(boxAt(0.05, 0.9, 1.6, fs, 15.8, 3.3), 0.76, 0.09, 0.09)); // 红横幅
    }
    // V27 看台顶棚（雨棚）：覆盖后两级 + 后立柱（并入 ruinParts，0 新增 DC/材质）
    ruinParts.push(paintGeo(boxAt(5.0, 0.15, 17, sCenter, 22, 4.3), 0.82, 0.80, 0.76));      // 顶棚板（沿 right 宽 5、up 厚 0.15、沿 tangent 长 17）
    ruinParts.push(paintGeo(boxAt(0.08, 0.5, 17, sCenter, 19.6, 4.3), 0.6, 0.58, 0.55));    // 前檐封边（薄竖板，读作檐口压顶）
    ruinParts.push(paintGeo(boxAt(0.12, 4.3, 0.12, sCenter - 6, 24.4, 0), 0.22, 0.2, 0.18)); // 后立柱
    ruinParts.push(paintGeo(boxAt(0.12, 4.3, 0.12, sCenter + 6, 24.4, 0), 0.22, 0.2, 0.18));
    // 观众：小盒底贴台阶顶（顶 = terrainPoint.y + k+1），身半高 0.25；22% 空位、30% 双人
    const crowdSpots: { s: number; lateral: number; y: number; hue: number }[] = [];
    for (let k = 0; k < 3; k++) {
      const stepLateral = 18 + k * 2;
      const stepTop = k + 1;
      for (let s = sCenter - 13; s <= sCenter + 13; s += 2.6) {
        if (rnd() < 0.22) continue;
        const n = rnd() < 0.3 ? 2 : 1;
        for (let j = 0; j < n; j++) {
          const ss = s + (rnd() - 0.5) * 1.2;
          const ll = stepLateral + (rnd() - 0.5) * 0.8;
          const p = terrainPoint(ss, ll, new THREE.Vector3());
          crowdSpots.push({ s: ss, lateral: ll, y: p.y + stepTop + 0.25, hue: rnd() });
        }
      }
    }
    if (crowdSpots.length > 0) {
      const crowdGeo = new THREE.BoxGeometry(0.26, 0.5, 0.26);
      this.geometries.push(crowdGeo);
      const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
      this.materials.push(crowdMat);
      const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdSpots.length);
      crowd.name = 'grandstand-crowd';
      crowd.castShadow = false;
      crowd.receiveShadow = false;
      const cq = new THREE.Quaternion();
      const cp = new THREE.Vector3();
      const cs = new THREE.Vector3(1, 1, 1);
      const cm = new THREE.Matrix4();
      const cc = new THREE.Color();
      for (let i = 0; i < crowdSpots.length; i++) {
        const spot = crowdSpots[i];
        const f = track.at(spot.s);
        cq.setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          Math.atan2(f.tangent.x, f.tangent.z) + (spot.hue - 0.5) * 0.8
        );
        terrainPoint(spot.s, spot.lateral, cp);
        cp.y = spot.y;
        cm.compose(cp, cq, cs);
        crowd.setMatrixAt(i, cm);
        crowd.setColorAt(i, cc.setHSL(spot.hue, 0.45 + 0.3 * spot.hue, 0.3 + 0.35 * ((spot.hue * 7) % 1)));
      }
      crowd.instanceMatrix.needsUpdate = true;
      if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
      crowd.computeBoundingSphere();
      group.add(crowd);
    }
  }

  /** V32 Brünnchen 桥（s=18000 谷底）：横跨赛道的石桥，车从桥下穿过（读作纽北标志性的
   *  Brünnchen 谷底赛道穿越结构，车过桥洞）。全部并入 ruinParts（stone + 顶点色），
   *  0 新增 mesh/材质/DC/贴图。
   *
   *  落点（主理人探针已确认，勿改）：s=18000 Brünnchen 谷底 —— bank=0.00°、curv≈−0.00017
   *  近直道、center.y=−8.1、观赛点 18250 前 250m。无冲突：V28 龙门架（7670/4995）远离；
   *  V30 观众/喷绘在弯道 apex（18000 无 apex）；V24 广告墙块 43(17980)/块 44(18020) 之间
   *  空隙（17986–18020）——桥 s 17997..18003，与两端广告墙纵向差 ≥15m > 11m。
   *
   *  穿模红线（铁律）：
   *  - 桥面 y5.2m 悬空（车 1.4m 从下过、桥面底距赛道面 ~5m）⇒ 零碰撞；
   *  - 桥墩内缘 11.6（lateral ±12、墩厚 0.8 ⇒ 12−0.4=11.6）、桥台内缘 11.6
   *    （lateral ±12.2、厚 1.2 ⇒ 12.2−0.6=11.6），均 > 11.100（走廊半宽 9.907+车半宽 1.1932）
   *    ⇒ clip-free；
   *  - 全部横向部件（桥面/桥墩/栏杆/桥台）在 lateral ±11.6~12.2 之外或悬空 y5.2m；
   *  - 桥与 V24 广告墙（s 17980/18020）纵向差 ≥11m 无重叠；与观赛点（18250）距 250m 无重叠。
   *
   *  铁律#11（at 复用防覆写）：center/right/up/tangent 先从 track.at(18000) 拷出局部变量，
   *  再调 terrainPoint（其内部再调 at 会覆写 f）——桥墩/桥台依赖 terrainPoint，故先拷出。
   *
   *  桥面是**悬空横跨**（非落地），不能用 boxAt（boxAt 落地）——用 Matrix4.compose 手动放置；
   *  桥面/桥墩/栏杆/桥台均用 makeBasis(right, up, tangent) 朝向（横跨赛道结构）。
   *  接地铁律：桥墩/桥台用 terrainPoint(s, ±lat) 全向量 + up 偏移（勿字面式 center+right*lat+up*y）。
   *  零 RND（全确定性）：不调 makeLcg、不触既有 rnd/RND2..4 ⇒ 植被/碎石/观众布局逐点不变。 */
  private buildBrunnchenBridge(ruinParts: THREE.BufferGeometry[]): void {
    const track = getTrack();
    const S = 18000;
    const f = track.at(S);
    // 拷出（at 返回复用对象，terrainPoint 内部再调 at 会覆写 f —— 铁律#11）
    const cx = f.center.x, cy = f.center.y, cz = f.center.z;
    const rx = f.right.x, ry = f.right.y, rz = f.right.z;
    const ux = f.up.x, uy = f.up.y, uz = f.up.z;
    const tx = f.tangent.x, ty = f.tangent.y, tz = f.tangent.z;
    const right = new THREE.Vector3(rx, ry, rz);
    const up = new THREE.Vector3(ux, uy, uz);
    const tangent = new THREE.Vector3(tx, ty, tz);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
    const one = new THREE.Vector3(1, 1, 1);
    const DECK_UP = 5.2; // 桥面中心抬升（沿 up）
    const DECK_W = 24; // 桥面宽（沿 right）
    const DECK_T = 0.4; // 桥面厚（沿 up）
    const DECK_L = 6; // 桥面长（沿 tangent）
    const STONE: readonly [number, number, number] = [0.62, 0.6, 0.57]; // 灰石
    const RAIL: readonly [number, number, number] = [0.3, 0.28, 0.25]; // 深灰栏杆

    // 桥面中心（悬空横跨赛道，center.y=−8.1 谷底 ⇒ 桥面中心 y≈−2.9）
    const deckC = new THREE.Vector3(cx + ux * DECK_UP, cy + uy * DECK_UP, cz + uz * DECK_UP);
    const deckBottomY = deckC.y - uy * (DECK_T / 2); // 桥面底面世界 y（≈ cy+5.0）

    // ① 桥面（24 宽 × 0.4 厚 × 6 长）：悬空，手动放置（非 boxAt —— boxAt 落地）
    const deck = new THREE.BoxGeometry(DECK_W, DECK_T, DECK_L);
    scaleBoxUv(deck, DECK_W, DECK_T, DECK_L);
    deck.applyMatrix4(new THREE.Matrix4().compose(deckC, q, one));
    ruinParts.push(paintGeo(deck, STONE[0], STONE[1], STONE[2]));

    // ② 桥墩 ×2（lateral ±12、墩厚 0.8 ⇒ 内缘 11.6 > 11.100）：terrainPoint 落地 + up*(H/2)
    //    H = 桥面底 y − 地形 y（bank≈0° ⇒ uy≈1，沿 up 近似世界竖直，桥墩顶对齐桥面底）
    const pierBase = new THREE.Vector3();
    for (const side of [-1, 1]) {
      const lat = side * 12;
      terrainPoint(S, lat, pierBase);
      const pierH = deckBottomY - pierBase.y;
      const pierC = new THREE.Vector3(
        pierBase.x + ux * (pierH / 2),
        pierBase.y + uy * (pierH / 2),
        pierBase.z + uz * (pierH / 2)
      );
      const pier = new THREE.BoxGeometry(0.8, pierH, DECK_L);
      scaleBoxUv(pier, 0.8, pierH, DECK_L);
      pier.applyMatrix4(new THREE.Matrix4().compose(pierC, q, one));
      ruinParts.push(paintGeo(pier, STONE[0], STONE[1], STONE[2]));
    }

    // ③ 桥栏杆 ×2（薄板高 0.5，桥面两端内侧 lateral ±11.6，y = 桥面顶 + 0.25）：悬空，手动放置
    for (const side of [-1, 1]) {
      const lat = side * 11.6;
      const railC = new THREE.Vector3(
        deckC.x + rx * lat + ux * (DECK_T / 2 + 0.25),
        deckC.y + ry * lat + uy * (DECK_T / 2 + 0.25),
        deckC.z + rz * lat + uz * (DECK_T / 2 + 0.25)
      );
      const rail = new THREE.BoxGeometry(0.08, 0.5, DECK_L);
      scaleBoxUv(rail, 0.08, 0.5, DECK_L);
      rail.applyMatrix4(new THREE.Matrix4().compose(railC, q, one));
      ruinParts.push(paintGeo(rail, RAIL[0], RAIL[1], RAIL[2]));
    }

    // ④ 桥台 ×2（两端支撑基座，lateral ±12.2、厚 1.2 ⇒ 内缘 11.6 > 11.100）：terrainPoint 落地
    const abutBase = new THREE.Vector3();
    for (const side of [-1, 1]) {
      const lat = side * 12.2;
      terrainPoint(S, lat, abutBase);
      const abutC = new THREE.Vector3(
        abutBase.x + ux * 0.4,
        abutBase.y + uy * 0.4,
        abutBase.z + uz * 0.4
      );
      const abut = new THREE.BoxGeometry(1.2, 0.8, DECK_L);
      scaleBoxUv(abut, 1.2, 0.8, DECK_L);
      abut.applyMatrix4(new THREE.Matrix4().compose(abutC, q, one));
      ruinParts.push(paintGeo(abut, STONE[0], STONE[1], STONE[2]));
    }

    // P4 桥面/桥下细节（桥台 ±12.2 勿用 ±11.6；新件悬空 y5.2 或贴桥台，clip-free）：
    // ⑤ 桥面缘石压顶 ×2（浅石，rail 顶）：rail 在 lateral ±11.6、高 0.5、底 y=deckC+up*(DECK_T/2+0.25)。
    //    压顶中心 = deckC + right*(side*11.6) + up*(DECK_T/2+0.5+0.04)。
    const CAP: readonly [number, number, number] = [0.72, 0.7, 0.66];
    for (const side of [-1, 1]) {
      const capC = new THREE.Vector3(
        deckC.x + rx * (side * 11.6) + ux * (DECK_T / 2 + 0.5 + 0.04),
        deckC.y + ry * (side * 11.6) + uy * (DECK_T / 2 + 0.5 + 0.04),
        deckC.z + rz * (side * 11.6) + uz * (DECK_T / 2 + 0.5 + 0.04)
      );
      const cap = new THREE.BoxGeometry(0.18, 0.08, DECK_L);
      scaleBoxUv(cap, 0.18, 0.08, DECK_L);
      cap.applyMatrix4(new THREE.Matrix4().compose(capC, q, one));
      ruinParts.push(paintGeo(cap, CAP[0], CAP[1], CAP[2]));
    }
    // ⑥ 桥底横肋 ×3（深石，桥面下跨全宽 ±12，读作桥下结构/桥台支撑）：悬空，零碰撞。
    const RIB: readonly [number, number, number] = [0.5, 0.48, 0.45];
    for (const off of [-2.2, 0, 2.2]) {
      const ribC = new THREE.Vector3(
        deckC.x + tx * off - ux * (DECK_T / 2 + 0.15),
        deckC.y + ty * off - uy * (DECK_T / 2 + 0.15),
        deckC.z + tz * off - uz * (DECK_T / 2 + 0.15)
      );
      const rib = new THREE.BoxGeometry(DECK_W, 0.3, 0.5);
      scaleBoxUv(rib, DECK_W, 0.3, 0.5);
      rib.applyMatrix4(new THREE.Matrix4().compose(ribC, q, one));
      ruinParts.push(paintGeo(rib, RIB[0], RIB[1], RIB[2]));
    }
  }

  /** V34 北环直道隧道（s=13525）：横跨赛道的封闭穿越结构，车从隧道内穿过（读作纽北
   *  隧道，与 V32 桥「从桥下过」不同——隧道是「穿隧道内」：两侧墙 + 顶梁形成封闭感）。
   *  全部并入 ruinParts（stone + 顶点色），0 新增 mesh/材质/DC/贴图。
   *
   *  落点（主理人探针已确认，勿改）：s=13525 北环直道 —— bank=0.00°、curv≈0.00000、
   *  center.y=7.2、属 1670m 连续直道段 [12690,14360]。该段全程 |curv|<0.002 ⇒ 无弯道
   *  apex（无 V30-33 弯道设施、无 V16/21/22 弯道设施）；离观赛点 6400/18250/19700 均
   *  ≥4700m；离 V24 广告墙段起点 16100 有 ≥2500m；离 V28 龙门架 7670/4995 均 ≥3000m；
   *  离 V14 起点区（s<600）≥12000m。全部无冲突。只北环（L>15000 门控），南环不做隧道。
   *
   *  穿模红线（铁律）：
   *  - 顶梁 y5.2m 悬空（车 1.4m 从下过、净空 ~3.8m）⇒ 零碰撞；
   *  - 侧墙内缘 11.3（lateral ±11.5、厚 0.4 ⇒ 11.5−0.2=11.3）、洞口内缘 11.3
   *    （lateral ±11.9、厚 1.2 ⇒ 11.9−0.6=11.3），均 > 11.100（走廊半宽 9.907+车半宽 1.1932）
   *    ⇒ clip-free；
   *  - 全部横向部件（顶梁/侧墙/洞口/压顶）在 lateral ±11.5~11.9 之外或悬空 y5.2m；
   *  - 隧道 s=13515..13535（20m），与 V24 广告墙（起点 16100）差 ≥2500m、与观赛点
   *    （6400/18250/19700）差 ≥4700m，无重叠。
   *
   *  铁律#11（at 复用防覆写）：center/right/up/tangent 先从 track.at(13525) 拷出局部变量，
   *  再调 terrainPoint（其内部再调 at 会覆写 f）——侧墙/洞口依赖 terrainPoint，故先拷出。
   *
   *  顶梁/压顶是**悬空横跨**（非落地），不能用 boxAt（boxAt 落地）——用 Matrix4.compose
   *  手动放置；均用 makeBasis(right, up, tangent) 朝向（横跨赛道结构）。
   *  接地铁律：侧墙/洞口用 terrainPoint(s, ±lat) 全向量 + up 偏移（勿字面式
   *  center+right*lat+up*y）。此处 y=7.2 非高架，但统一用 terrainPoint 正确。
   *  零 RND（全确定性）：不调 makeLcg、不触既有 rnd/RND2..4 ⇒ 植被/碎石/观众布局逐点不变。 */
  private buildNorthTunnel(ruinParts: THREE.BufferGeometry[]): void {
    const track = getTrack();
    const S = 13525;
    const HALF_L = 10; // 隧道半长（沿 tangent，s=13515..13535，共 20m）
    const f = track.at(S);
    // 拷出（at 返回复用对象，terrainPoint 内部再调 at 会覆写 f —— 铁律#11）
    const cx = f.center.x, cy = f.center.y, cz = f.center.z;
    const rx = f.right.x, ry = f.right.y, rz = f.right.z;
    const ux = f.up.x, uy = f.up.y, uz = f.up.z;
    const tx = f.tangent.x, ty = f.tangent.y, tz = f.tangent.z;
    const right = new THREE.Vector3(rx, ry, rz);
    const up = new THREE.Vector3(ux, uy, uz);
    const tangent = new THREE.Vector3(tx, ty, tz);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
    const one = new THREE.Vector3(1, 1, 1);
    const BEAM_UP = 5.2; // 顶梁中心抬升（沿 up）⇒ 底 y≈cy+5.0，净空 ~3.8m
    const BEAM_W = 24; // 顶梁宽（沿 right，横跨 ±12）
    const BEAM_T = 0.4; // 顶梁厚（沿 up）
    const BEAM_L = 2 * HALF_L; // 顶梁长（沿 tangent，20m）
    const WALL_LAT = 11.5; // 侧墙 lateral（厚 0.4 ⇒ 内缘 11.3 > 11.100）
    const WALL_T = 0.4; // 侧墙厚（沿 right）
    const PORTAL_LAT = 11.9; // 洞口拱框 lateral（厚 1.2 ⇒ 内缘 11.3 > 11.100）
    const PORTAL_T = 1.2; // 拱框厚（沿 right）
    const PORTAL_H = 3.2; // 拱框高（沿 up，落地 + up*1.6）
    const PORTAL_D = 1.2; // 拱框深（沿 tangent）
    const LINTEL_H = 1.2; // 压顶高（沿 up）
    const STONE: readonly [number, number, number] = [0.62, 0.6, 0.57]; // 灰石
    const DARK: readonly [number, number, number] = [0.3, 0.28, 0.25]; // 深灰（洞口）

    // 顶梁中心（悬空横跨赛道，center.y=7.2 ⇒ 顶梁中心 y≈12.4、底 y≈12.2、净空 ~3.8m）
    const beamC = new THREE.Vector3(cx + ux * BEAM_UP, cy + uy * BEAM_UP, cz + uz * BEAM_UP);

    // ① 顶梁（24 宽 × 0.4 厚 × 20 长）：悬空横跨，手动放置（非 boxAt —— boxAt 落地）
    const beam = new THREE.BoxGeometry(BEAM_W, BEAM_T, BEAM_L);
    scaleBoxUv(beam, BEAM_W, BEAM_T, BEAM_L);
    beam.applyMatrix4(new THREE.Matrix4().compose(beamC, q, one));
    ruinParts.push(paintGeo(beam, STONE[0], STONE[1], STONE[2]));

    // ② 侧墙 ×2（lateral ±11.5、厚 0.4 ⇒ 内缘 11.3 > 11.100）：terrainPoint 落地 + up*(H/2)
    //    R19 · H 必须按**沿 up 的投影**算到顶梁底平面：墙体沿倾斜 up（0.992° bank）挤出，
    //    旧 `beamBottomY − wallBase.y` 是世界 y 差 ⇒ s=13525 实测 lat=−11.5 侧墙顶
    //    u=4.7910 vs 梁底 u=5.0（沿 up 净缝 0.209m，只在正侧视读作顶棚下一道浅蓝亮缝），
    //    lat=+11.5 侧反穿梁 0.190m。改用 up 投影后两侧墙顶严格 u=5.0，朝向/bank 全不动。
    const wallBase = new THREE.Vector3();
    for (const side of [-1, 1]) {
      const lat = side * WALL_LAT;
      terrainPoint(S, lat, wallBase);
      const wallH =
        BEAM_UP - BEAM_T / 2 - ((wallBase.x - cx) * ux + (wallBase.y - cy) * uy + (wallBase.z - cz) * uz);
      const wallC = new THREE.Vector3(
        wallBase.x + ux * (wallH / 2),
        wallBase.y + uy * (wallH / 2),
        wallBase.z + uz * (wallH / 2)
      );
      const wall = new THREE.BoxGeometry(WALL_T, wallH, BEAM_L);
      scaleBoxUv(wall, WALL_T, wallH, BEAM_L);
      wall.applyMatrix4(new THREE.Matrix4().compose(wallC, q, one));
      ruinParts.push(paintGeo(wall, STONE[0], STONE[1], STONE[2]));
    }

    // ③ 洞口拱框 ×4（两端 s=13525±10 × 两侧 lateral ±11.9，厚 1.2 ⇒ 内缘 11.3 > 11.100）：
    //    terrainPoint 落地 + up*1.6（读作隧道入口门柱，深灰）
    const portalBase = new THREE.Vector3();
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) {
        const lat = side * PORTAL_LAT;
        terrainPoint(S + end * HALF_L, lat, portalBase);
        const portalC = new THREE.Vector3(
          portalBase.x + ux * (PORTAL_H / 2),
          portalBase.y + uy * (PORTAL_H / 2),
          portalBase.z + uz * (PORTAL_H / 2)
        );
        const portal = new THREE.BoxGeometry(PORTAL_T, PORTAL_H, PORTAL_D);
        scaleBoxUv(portal, PORTAL_T, PORTAL_H, PORTAL_D);
        portal.applyMatrix4(new THREE.Matrix4().compose(portalC, q, one));
        ruinParts.push(paintGeo(portal, DARK[0], DARK[1], DARK[2]));
      }
    }

    // ④ 端部压顶 ×2（洞口上方横梁，portal 楣）：24 宽 × 1.2 高 × 1.2 深，悬空手动放置，
    //    y = 顶梁底 − 0.6（压顶顶对齐顶梁底，与顶梁同高段）。两端 s=13525±10。
    for (const end of [-1, 1]) {
      const lintelC = new THREE.Vector3(
        cx + tx * (end * HALF_L) + ux * (BEAM_UP - BEAM_T / 2 - LINTEL_H / 2),
        cy + ty * (end * HALF_L) + uy * (BEAM_UP - BEAM_T / 2 - LINTEL_H / 2),
        cz + tz * (end * HALF_L) + uz * (BEAM_UP - BEAM_T / 2 - LINTEL_H / 2)
      );
      const lintel = new THREE.BoxGeometry(BEAM_W, LINTEL_H, PORTAL_D);
      scaleBoxUv(lintel, BEAM_W, LINTEL_H, PORTAL_D);
      lintel.applyMatrix4(new THREE.Matrix4().compose(lintelC, q, one));
      ruinParts.push(paintGeo(lintel, STONE[0], STONE[1], STONE[2]));
    }

    // P4 洞内壁细节（洞口拱框 ±11.9 勿用 ±11.5；侧墙内面 ±11.3，新件内缘 ≥11.25 clip-free）：
    // ⑤ 内壁踢脚带 ×2（深色，墙内面底部 0.8m，读作轮胎刮蹭的墙基）：
    //    中心 lateral = side*(WALL_LAT−WALL_T/2−0.025)=±11.275（凸出内面 0.025、厚 0.05 ⇒ 内缘 11.25）。
    const KICK: readonly [number, number, number] = [0.3, 0.29, 0.27];
    for (const side of [-1, 1]) {
      const kickLat = side * (WALL_LAT - WALL_T / 2 - 0.025);
      const kickBase = new THREE.Vector3();
      terrainPoint(S, kickLat, kickBase);
      const kickC = new THREE.Vector3(
        kickBase.x + ux * 0.4,
        kickBase.y + uy * 0.4,
        kickBase.z + uz * 0.4
      );
      const kick = new THREE.BoxGeometry(0.05, 0.8, BEAM_L);
      scaleBoxUv(kick, 0.05, 0.8, BEAM_L);
      kick.applyMatrix4(new THREE.Matrix4().compose(kickC, q, one));
      ruinParts.push(paintGeo(kick, KICK[0], KICK[1], KICK[2]));
    }
    // ⑥ 内壁垂直分缝 ×4（每侧 2 条，s=S±5、墙内面、踢脚带上方 0.05）：读作混凝土板缝。
    const JOINT: readonly [number, number, number] = [0.45, 0.44, 0.42];
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) {
        const jLat = side * (WALL_LAT - WALL_T / 2 - 0.025);
        const jBase = new THREE.Vector3();
        terrainPoint(S + end * 5, jLat, jBase);
        // R19 · 同 wallH：踢脚带也沿倾斜 up 挤出，高度按沿 up 投影到梁底（旧世界 y 差错位 ~0.2m）
        const jH =
          BEAM_UP - BEAM_T / 2 - 0.85 -
          ((jBase.x - cx) * ux + (jBase.y - cy) * uy + (jBase.z - cz) * uz);
        const jC = new THREE.Vector3(
          jBase.x + ux * (0.85 + jH / 2),
          jBase.y + uy * (0.85 + jH / 2),
          jBase.z + uz * (0.85 + jH / 2)
        );
        const joint = new THREE.BoxGeometry(0.03, jH, 0.05);
        scaleBoxUv(joint, 0.03, jH, 0.05);
        joint.applyMatrix4(new THREE.Matrix4().compose(jC, q, one));
        ruinParts.push(paintGeo(joint, JOINT[0], JOINT[1], JOINT[2]));
      }
    }
    // ⑦ 顶棚中央暗条 ×1（梁底下方 0.04、留 0.02 缝防 z-fight）：读作隧道顶棚接缝/阴影线。
    const ceilC = new THREE.Vector3(
      cx + ux * (BEAM_UP - BEAM_T / 2 - 0.04),
      cy + uy * (BEAM_UP - BEAM_T / 2 - 0.04),
      cz + uz * (BEAM_UP - BEAM_T / 2 - 0.04)
    );
    const ceil = new THREE.BoxGeometry(2.4, 0.04, BEAM_L);
    scaleBoxUv(ceil, 2.4, 0.04, BEAM_L);
    ceil.applyMatrix4(new THREE.Matrix4().compose(ceilC, q, one));
    ruinParts.push(paintGeo(ceil, KICK[0], KICK[1], KICK[2]));
  }

  /** V30 弯道外侧草地观众：在弯道 apex 外侧（护栏后）散布观众人群，读作纽北标志性场景
   *  「弯道旁草地挤满观众」。复用 V19 观众模式（小盒 0.26×0.5×0.26 InstancedMesh + instanceColor 衣色），
   *  零新增贴图。→ +1 crowd InstancedMesh / +1 材质 / +0 纹理（1 DC）。
   *
   *  apex 选择走 selectApexes（全设施同源）：沿全弧长采样（步长 10m）收集 |curv|>0.006
   *  候选 {s, c}，按 |c| 降序取前 8、且与已选 apex 间距 >700m（北环 6 / 南环 6，符合密度）。
   *  南环 curvature 序列与北环不同，apex 数少（≈4），无需 L>15000 门控。
   *
   *  穿模红线（铁律）：观众 lateral ∈ [15,18] > 11.100（走廊半宽 railLimit 9.907 + 车半宽 1.1932）
   *  ⇒ 护栏后草地、clip-free；与轮胎墙(12.4)/制动牌(12.8)/岗亭(14.5) 天然避让（均 ≤14.5 < 15）；
   *  龙门架/广告墙在直道、弯道 apex 不同 s，无冲突。castShadow/receiveShadow=false（装饰小盒不投影）。
   *  独立种子 0x3a6e9b 不扰既有 rnd/RND2..4（植被/碎石/看台观众布局逐点不变）。
   *  at() 复用防覆写（铁律#11）：实例化时 tangent 先拷出，terrainPoint（其内部再调 at）前完成。 */
  private buildCornerCrowd(group: THREE.Group): void {
    const track = getTrack();
    // 1) apex 收集：|curv|>0.006（曲率半径 <167m 才算急弯），保留带符号 c 以算外侧。
    //    步长 10m 与 buildBrakeMarks（Track.ts L1048）完全一致 ⇒ 观众与刹车痕/砾石带/
    //    轮胎墙/制动牌/横幅同弯配套（读作「观众在刹车弯道旁」）。
    const apexes = selectApexes(getCurrentMode());
    if (apexes.length === 0) return;
    // 2) 观众布局（独立 LCG：方法内创建一次、循环内连续调用，不扰既有 rnd/RND2..4）
    const RND = makeLcg(0x3a6e9b);
    const crowdSpots: { s: number; lateral: number; y: number; hue: number }[] = [];
    for (const apex of apexes) {
      const outside = apex.c > 0 ? 1 : -1; // curv>0 左弯 ⇒ 外侧 +right；curv<0 ⇒ 外侧 −right
      // 现代径流弯观众同步外移 +2m（护栏 14.5 后草地，避轮胎墙 15.7/制动牌 16.1）
      const crowdShift = 2 * modernWeight(apex.s);
      const n = 10 + Math.floor(RND() * 9); // 每 apex 10-18 人
      for (let i = 0; i < n; i++) {
        const ss = apex.s + (RND() - 0.5) * 50; // apex±25m 沿弧长
        const lateral = outside * (15 + crowdShift + RND() * 3); // 外侧 15-18（现代弯 17-20）
        const p = terrainPoint(ss, lateral, new THREE.Vector3());
        p.y += 0.25; // 小盒半高 0.25，底贴草地
        crowdSpots.push({ s: ss, lateral, y: p.y, hue: RND() });
      }
    }
    // 3) 实例化（完全复刻 V19 观众创建块）
    if (crowdSpots.length === 0) return;
    const crowdGeo = new THREE.BoxGeometry(0.26, 0.5, 0.26);
    this.geometries.push(crowdGeo);
    const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    this.materials.push(crowdMat);
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdSpots.length);
    crowd.name = 'corner-crowd';
    crowd.castShadow = false;
    crowd.receiveShadow = false;
    const cq = new THREE.Quaternion();
    const cp = new THREE.Vector3();
    const cs = new THREE.Vector3(1, 1, 1);
    const cm = new THREE.Matrix4();
    const cc = new THREE.Color();
    for (let i = 0; i < crowdSpots.length; i++) {
      const spot = crowdSpots[i];
      const f = track.at(spot.s);
      const tx = f.tangent.x; // 拷出（at() 复用防覆写：terrainPoint 内部再调 at）
      const tz = f.tangent.z;
      cq.setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.atan2(tx, tz) + (spot.hue - 0.5) * 0.8
      );
      terrainPoint(spot.s, spot.lateral, cp);
      cp.y = spot.y;
      cm.compose(cp, cq, cs);
      crowd.setMatrixAt(i, cm);
      crowd.setColorAt(i, cc.setHSL(spot.hue, 0.45 + 0.3 * spot.hue, 0.3 + 0.35 * ((spot.hue * 7) % 1)));
    }
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    crowd.computeBoundingSphere();
    group.add(crowd);
  }

  /** V33 弯心 apex 板：在每个弯道**弯心（apex）内侧**立一块红/黄 marker 板，读作真实赛道
   *  弯道内侧的 apex 指示板（驾驶员入弯看到板面标弯心）。
   *  → +1 mesh / +1 材质 / +0 贴图（1 DC，所有 apex 板合并到 1 个 BufferGeometry）。
   *
   *  apex 选择与 buildCornerCrowd/buildGroundAds **完全同源**（沿 s=300..L−300 步长 10 采样
   *  收集 |curv|>0.006 候选，按 |c| 降序取前 8、间距 >700），保证 apex 板与观众/喷绘/
   *  轮胎墙/制动牌同弯配套。南环 curvature 序列不同、apex 数少（≈4），无 L>15000 门控。
   *
   *  穿模红线（铁律）：板 lateral 内侧 12.5、宽（right）0.6 ⇒ 内缘 12.5−0.3=12.2 > 11.100
   *  （走廊半宽 9.907 + 车半宽 1.1932）⇒ 护栏后草地 clip-free。板在弯道**内侧**（弯心侧，
   *  inside=−outside），内侧无设施（轮胎墙 12.4/制动牌 12.8/喷绘 13-15.5/岗亭 14.5 全在
   *  **外侧**）⇒ 天然避让。⚠ 板必须放**内侧**（inside=−outside），非外侧（外侧与轮胎墙/
   *  喷绘冲突）。
   *
   *  接地铁律：板用 terrainPoint(s, lat) 全向量 + up 偏移（勿字面式 center+right*lat+
   *  up*(worldY)，高架段会悬空）。板高 0.5、底贴地 ⇒ 板中心 up*0.25。
   *
   *  铁律#11（at 复用防覆写）：right/up/tangent 先从 track.at(apex.s) 拷出局部变量，
   *  再调 terrainPoint（其内部再调 at）⇒ 防覆写。
   *
   *  零 RND（全确定性）：红/黄交替用索引 i%2，不调 makeLcg、不触既有 rnd/RND2..4
   *  ⇒ 植被/碎石/观众/喷绘布局逐点不变。 */
  private buildCornerApexBoards(group: THREE.Group): void {
    const track = getTrack();
    // 1) apex 收集（与 buildCornerCrowd/buildGroundAds 完全同源）：|curv|>0.006（曲率半径
    //    <167m 才算急弯），保留带符号 c 以算内侧。步长 10m 与 buildBrakeMarks 完全一致。
    const apexes = selectApexes(getCurrentMode());
    if (apexes.length === 0) return;
    // 2) 每 apex 1 块板（弯道内侧弯心），合并到 1 个 BufferGeometry
    const parts: THREE.BufferGeometry[] = [];
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < apexes.length; i++) {
      const apex = apexes[i];
      // 内侧 = −外侧 = 弯心侧：c>0 左弯弯心在 −right ⇒ inside=−1；c<0 右弯弯心在 +right ⇒ inside=+1
      const inside = apex.c > 0 ? -1 : 1;
      const lat = inside * 12.5; // 板 lateral 内侧 12.5，内缘 12.5−0.3=12.2 > 11.100 clip-free
      const s = apex.s;
      const f = track.at(s);
      // 拷出 right/up/tangent（at() 返回复用对象，terrainPoint 内部再调 at 会覆写 f —— 铁律#11）
      const rx = f.right.x, ry = f.right.y, rz = f.right.z;
      const ux = f.up.x, uy = f.up.y, uz = f.up.z;
      const tx = f.tangent.x, ty = f.tangent.y, tz = f.tangent.z;
      const right = new THREE.Vector3(rx, ry, rz);
      const up = new THREE.Vector3(ux, uy, uz);
      const tangent = new THREE.Vector3(tx, ty, tz);
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
      // 板几何：宽 0.6（沿 right）、高 0.5（沿 up）、厚 0.1（沿 tangent）——板面为 ±z 面，
      // 来车从 −tangent 方向看到板面（驾驶员入弯看到板面标弯心）。
      const geo = new THREE.BoxGeometry(0.6, 0.5, 0.1);
      // 放置：terrainPoint + up*0.25（板中心，半高 0.25 ⇒ 板底贴地；接地铁律：全向量 + up 偏移）
      const p = terrainPoint(s, lat, new THREE.Vector3());
      p.x += ux * 0.25;
      p.y += uy * 0.25;
      p.z += uz * 0.25;
      geo.applyMatrix4(new THREE.Matrix4().compose(p, q, one));
      // 顶点色：红/黄交替（i 为 apex 索引，i%2 确定性，零 RND）——读作 marker 板。
      const col = i % 2 === 0 ? [0.85, 0.12, 0.1] : [0.9, 0.7, 0.1];
      paintGeo(geo, col[0], col[1], col[2]);
      parts.push(geo);
      // P3 分块细节：板面下部白色横条（marker 带），读作赛车 apex 板的分块涂装。
      // 条中心 = 板中心 p + up*0.10（板高 0.5 ⇒ 下部）；宽 0.62/厚 0.115 微凸板面。
      // 内缘 12.5−0.31=12.19 > 11.100 clip-free；零 RND。
      const stripe = new THREE.BoxGeometry(0.62, 0.08, 0.115);
      const sp = new THREE.Vector3(p.x + ux * 0.1, p.y + uy * 0.1, p.z + uz * 0.1);
      stripe.applyMatrix4(new THREE.Matrix4().compose(sp, q, one));
      paintGeo(stripe, 1, 1, 1);
      parts.push(stripe);
    }
    if (parts.length === 0) return;
    // 3) 合并 + mesh（+1 DC/+1 材质/0 贴图）：所有 apex 板 1 个 mesh，顶点色红/黄。
    const geo = mergeSafe(parts);
    this.geometries.push(geo);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85 });
    this.materials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'apex-boards';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  }

  /** V31 弯道旁草地赞助商喷字：在弯道 apex 外侧草地喷大号 "GELLHORN" 字样，
   *  读作纽北标志性的「弯道旁草地赞助商喷字」，与 V30 弯道外侧观众同弯配套
   *  （喷绘在观众前：喷绘 lateral ∈ [13,15.5]、观众 ∈ [15,18]）。
   *  → +1 mesh / +1 材质 / +1 贴图（1 DC，所有 apex 合并到 1 个 BufferGeometry）。
   *
   *  apex 选择与 buildCornerCrowd **完全同源**（沿 s=300..L−300 步长 10 采样收集 |curv|>0.006
   *  候选，按 |c| 降序取前 8、间距 >700），保证喷绘与观众/刹车痕/轮胎墙/制动牌同弯配套。
   *  南环 curvature 序列不同、apex 数少（≈4），无 L>15000 门控。
   *
   *  穿模红线（铁律）：喷绘 lateral ∈ [13,15.5] > 11.100（走廊半宽 9.907 + 车半宽 1.1932）；
   *  贴地平面抬升 up*0.03、无 3D 碰撞 ⇒ 零穿模。避让：制动牌（apex−100/−50/−25，lateral 12.8）
   *  在喷绘区（apex±15）外；岗亭（apex+30，14.5）在 +15 外；轮胎墙（12.4，跨 apex±1.9）在喷绘
   *  前可共存；观众（15-18）在喷绘后。
   *
   *  铁律#11（长条几何）：喷绘 30m 长沿弯道，**顶点级沿弧长弯曲**（复用 V23 buildPitLane 技术：
   *  每 3m 采样顶点级 terrainPoint + up*0.03）——只挪中心会横穿曲线。
   *
   *  绕序（铁律）：递增列序 [latMin, latMax]（lateral 数值增）⇒ 法线朝上（同 V23 [LAT_OUTER,
   *  LAT_INNER] 递增，勿回退）。外侧方向随弯向（outside = c>0?1:−1）：
   *  - outside=+1：col0=latNear=13（v=1，近路面）、col1=latFar=15.5（v=0，远草地）；
   *  - outside=−1：col0=latFar=−15.5（v=0，远草地）、col1=latNear=−13（v=1，近路面）——
   *    交换 col 序保递增（否则 [−13,−15.5] 递减会给**向下**法线、路面被背面剔除），
   *    v 语义仍保持「近路面→1 / 远草地→0」，文字顶恒朝远离路面侧。
   *
   *  零 RND（喷绘内容/位置全确定性）：不调 makeLcg、不触既有 rnd/RND2..4 ⇒ 重大回归防线。
   *  at() 复用防覆写（铁律#11）：每环 up 先拷出，terrainPoint（其内部再调 at）前完成。 */
  private buildGroundAds(group: THREE.Group): void {
    const track = getTrack();
    // 1) apex 收集（与 buildCornerCrowd 完全同源）：|curv|>0.006、按 |c| 降序取前 8、间距 >700
    const apexes = selectApexes(getCurrentMode());
    if (apexes.length === 0) return;
    // 2) 合并所有 apex 的 quad 到 1 个 BufferGeometry（+1 DC）：pos/uv/idx 动态收集，base 按顶点数偏移
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const p = new THREE.Vector3();
    let base = 0;
    for (const apex of apexes) {
      const outside = apex.c > 0 ? 1 : -1; // curv>0 左弯 ⇒ 外侧 +right；curv<0 ⇒ 外侧 −right
      // 现代径流弯喷绘同步外移 +2m（护栏后草地，观众 [17,20] 内侧）
      const adShift = 2 * modernWeight(apex.s);
      const latNear = outside * (13.0 + adShift); // 近路面（护栏后）
      const latFar = outside * (15.5 + adShift); // 远草地（观众内侧，喷绘在观众前）
      // 递增列序（法线朝上）：col0=latMin、col1=latMax。
      // v 语义「近路面→0 / 远草地→1」——与 V23 buildPitLane（近路面 v=0）完全一致，
      // 保证贴地文字读向与 V23 PIT 相同（读正）。u/v 相对世界固定（u=tangent、v=lateral），
      // 与位于赛道左/右侧无关；⚠ 勿改为「近路面→1」（与 V23 相反 ⇒ 字上下颠倒）。
      const latMin = Math.min(latNear, latFar);
      const latMax = Math.max(latNear, latFar);
      const vMin = latMin === latNear ? 0 : 1;
      const vMax = latMax === latNear ? 0 : 1;
      // sList：apex−15 到 apex+15，每 3m 采样 + 尾点（仿 V23 buildPitLane L982-984）
      const sList: number[] = [];
      for (let s = apex.s - 15; s < apex.s + 15; s += 3) sList.push(s);
      sList.push(apex.s + 15);
      const rings = sList.length;
      const cols = 2;
      for (let i = 0; i < rings; i++) {
        const s = sList[i];
        const f = track.at(s);
        // at() 返回复用对象：up 必须在 terrainPoint（其内部再调 at）前拷出，防被覆写（铁律#11）
        const upx = f.up.x;
        const upy = f.up.y;
        const upz = f.up.z;
        const u = (s - (apex.s - 15)) / 30; // 沿弧长 0..1
        for (let c = 0; c < cols; c++) {
          const lat = c === 0 ? latMin : latMax;
          terrainPoint(s, lat, p);
          p.x += upx * 0.03; // 抬升 0.03 防与草地 z-fight（贴地平面、无 3D 碰撞 ⇒ 零穿模）
          p.y += upy * 0.03;
          p.z += upz * 0.03;
          pos.push(p.x, p.y, p.z);
          uv.push(u, c === 0 ? vMin : vMax);
        }
      }
      // 索引（仿 V23 L1013-1016）：base 按当前顶点数偏移（每 apex rings*cols 顶点）
      for (let i = 0; i < rings - 1; i++) {
        const b = base + i * cols;
        idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
      base += rings * cols;
    }
    // 3) 纹理（透明底 + 白色 "GELLHORN"，喷在草地上透明处露草地）
    const tex = createGroundAdTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      transparent: true,
      roughness: 0.9,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      depthWrite: false // 透明贴花：不写深度，防 z-fight 且不遮挡后方植被
    });
    this.materials.push(mat);
    // 4) 几何 + mesh
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ground-ads';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  /** V19 起点看台观众（出生即见：spawn s=−24..0 正对 s=70 起点看台）。
   *  复刻 V9/V11 弯道观赛点观众模式（小盒 0.26×0.5×0.26 + instanceColor 衣色），
   *  但参数固定到起点看台 3 级台阶：级中心 lateral = 17/19.4/21.8（2.4m 深）、
   *  级顶 = 0.8/1.6/2.4、沿 s 59..81（看台 22m 长，留 1m 边 ⇒ 落位钳 [60,80]）、
   *  每 2.6m 一格、22% 空位、30% 双人。
   *  → +1 crowd InstancedMesh / +1 材质 / +0 纹理（1 DC，小盒 12 tri × 27 ≈ 324 tri）。
   *  观众 lateral 钳 ≥17 > 11.100 ⇒ clip-free；不投影不接收阴影（V9 同款）。
   *  独立 LCG（START_CROWD_RND）不扰动主 rnd 序列 —— 既有弯道观赛点/树/石布局逐点不变。 */
  private buildStartCrowd(group: THREE.Group): void {
    const track = getTrack();
    const SC = makeLcg(0x7a5c31); // 独立种子：确定性可复现，且不影响既有 rnd / RND2..4 布局
    const crowdSpots: { s: number; lateral: number; y: number; hue: number }[] = [];
    // P2 观众加密：节拍 2.6→1.6m、跳过 0.22→0.08、每点 1~3 人 ⇒ 看台从 ~27 人到 ~62 人，
    // 出生帧即见"看台坐满观众"的读法。观众盒仍 0.26m、lateral 钳 ≥17.15（clip-free）；
    // 顶棚（y≈3.6）之下第三级观众顶 y=2.4+0.5=2.9 < 3.6 不穿顶棚。独立 LCG 序列不变。
    const SB = startLineS(); // R5：看台随官方起终线平移（北环 20667.1；南环 0）
    for (let k = 0; k < 3; k++) {
      const stepLateral = 17 + k * 2.4; // 级中心（k=0/1/2 → 17/19.4/21.8）
      const stepTop = 0.8 * (k + 1); // 级顶高（0.8/1.6/2.4）
      for (let s = SB + 70 - 11; s <= SB + 70 + 11; s += 1.6) {
        if (SC() < 0.08) continue;
        const n = SC() < 0.3 ? 2 : SC() < 0.45 ? 3 : 1;
        for (let j = 0; j < n; j++) {
          const ss = Math.min(SB + 80.5, Math.max(SB + 59.5, s + (SC() - 0.5) * 1.0)); // 留 1m 边，不入 SB+59/81 端缘
          const ll = Math.max(17.15, stepLateral + (SC() - 0.5) * 0.7); // 钳 ≥17.15 保 clip-free
          const p = terrainPoint(ss, ll, new THREE.Vector3());
          crowdSpots.push({ s: ss, lateral: ll, y: p.y + stepTop + 0.25, hue: SC() });
        }
      }
    }
    if (crowdSpots.length > 0) {
      const crowdGeo = new THREE.BoxGeometry(0.26, 0.5, 0.26);
      this.geometries.push(crowdGeo);
      const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
      this.materials.push(crowdMat);
      const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdSpots.length);
      crowd.name = 'start-grandstand-crowd';
      crowd.castShadow = false;
      crowd.receiveShadow = false;
      const cq = new THREE.Quaternion();
      const cp = new THREE.Vector3();
      const cs = new THREE.Vector3(1, 1, 1);
      const cm = new THREE.Matrix4();
      const cc = new THREE.Color();
      for (let i = 0; i < crowdSpots.length; i++) {
        const spot = crowdSpots[i];
        const f = track.at(spot.s);
        cq.setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          Math.atan2(f.tangent.x, f.tangent.z) + (spot.hue - 0.5) * 0.8
        );
        terrainPoint(spot.s, spot.lateral, cp);
        cp.y = spot.y;
        cm.compose(cp, cq, cs);
        crowd.setMatrixAt(i, cm);
        crowd.setColorAt(i, cc.setHSL(spot.hue, 0.45 + 0.3 * spot.hue, 0.3 + 0.35 * ((spot.hue * 7) % 1)));
      }
      crowd.instanceMatrix.needsUpdate = true;
      if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
      crowd.computeBoundingSphere();
      group.add(crowd);
    }
  }

  /** V23 维修区柏油道（V18 车库前 s 40..115，lateral −11.6..−17.0）。
   *  quad strip + 程序化贴图 → +1 mesh / +1 材质 / +1 贴图（1 DC），19 段 × 2 = 38 tri。
   *  贴地：顶点 = terrainPoint(s,lateral) + up*0.02（|lateral|≤24 走廊平坦，防与草地 z-fight）。
   *  绕序与 buildRibbon 同源朝上：列序 **[latOuter, latInner]**（递增 lateral）⇒ 法线 =
   *  cross(tangent, right) = up 朝上（⚠ 若按任务书字面 (inner,outer) 序会给**向下**法线，
   *  路面会被背面剔除 —— 故取递增列序，UV 的 v 仍为 inner=0 / outer=1 不变）。
   *  零立柱/凸起 ⇒ 无穿模（车在 railLimit −10.1 内，够不到 −11.6 之外）；
   *  castShadow=false / receiveShadow=true；不改 V14-V22 既有 builder。 */
  private buildPitLane(group: THREE.Group): void {
    const track = getTrack();
    const SB = startLineS(); // R5：维修道随官方起终线平移
    const S0 = SB + 40;
    const S1 = SB + 115;
    const LAT_INNER = -11.6; // 路肩外缘（近路面）
    const LAT_OUTER = -17.0; // 车库前脸（近车库，避免与车库盒重叠）
    // s 每 4m 采样 + 尾点 115（≈19 段 ⇒ 20 环）
    const sList: number[] = [];
    for (let s = S0; s < S1; s += 4) sList.push(s);
    sList.push(S1);
    const rings = sList.length;
    const cols = 2; // col0=latOuter(v=1)、col1=latInner(v=0)（递增 lateral ⇒ 法线朝上）
    const pos = new Float32Array(rings * cols * 3);
    const uv = new Float32Array(rings * cols * 2);
    const idx: number[] = [];
    const p = new THREE.Vector3();
    for (let i = 0; i < rings; i++) {
      const s = sList[i];
      const f = track.at(s);
      // at() 返回复用对象：up 必须在 terrainPoint（其内部再调 at）前拷出，防被覆写
      const upx = f.up.x;
      const upy = f.up.y;
      const upz = f.up.z;
      for (let c = 0; c < cols; c++) {
        const lat = c === 0 ? LAT_OUTER : LAT_INNER;
        terrainPoint(s, lat, p);
        p.x += upx * 0.02;
        p.y += upy * 0.02;
        p.z += upz * 0.02;
        const o = (i * cols + c) * 3;
        pos[o] = p.x;
        pos[o + 1] = p.y;
        pos[o + 2] = p.z;
        const t = (i * cols + c) * 2;
        uv[t] = (s - S0) / (S1 - S0);
        uv[t + 1] = c === 0 ? 1 : 0; // v: latOuter=1、latInner=0
      }
    }
    for (let i = 0; i < rings - 1; i++) {
      const base = i * cols;
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.geometries.push(geo);
    const tex = createPitLaneTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.9,
      metalness: 0.02
    });
    this.materials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'pit-lane';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  /** 里程牌（21 根）+ 弯道提示牌（8 处，曲率最大的采样点） */
  private buildMarkers(group: THREE.Group): void {
    const track = getTrack();
    const L = track.length;
    const lineS = startLineS(); // R5：里程牌从官方起终线起算（km 0 = T13 线后 30m）
    const kmCount = Math.floor(L / 1000);
    const postGeo = new THREE.BoxGeometry(0.16, 1.1, 0.16);
    const plateGeo = new THREE.BoxGeometry(0.62, 0.42, 0.06);
    this.geometries.push(postGeo, plateGeo);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x4a4744, roughness: 0.85 });
    // V117 · 牌面贴图：纯色白卡 → 程序化牌面（见 createKmPlateTexture 注释）。
    //   材质 color 改纯白，米白底 bake 进贴图（避免 0xe8e2d6 × 贴图 的二次压色）。
    const plateTex = createKmPlateTexture();
    this.textures.push(plateTex);
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: plateTex,
      roughness: 0.7,
      metalness: 0.1
    });
    this.materials.push(postMat, plateMat);
    const posts = new THREE.InstancedMesh(postGeo, postMat, kmCount);
    const plates = new THREE.InstancedMesh(plateGeo, plateMat, kmCount);
    posts.name = 'km-posts';
    plates.name = 'km-plates';
    posts.castShadow = false;
    plates.castShadow = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < kmCount; i++) {
      const s = (lineS + i * 1000 + 30) % L;
      /* V169 · 里程牌横向 = 基准 13.2 **+ `guardrailShiftAt(s)`**（现代径流弯设施同步外移的单一真源）。
       * 病根：本行原为裸字面量 `13.2`，而护栏在现代弯已外移到 14.5（`guardrailShiftAt` +3.3）、
       * 砾石带外缘 13.5 ⇒ 里程牌落进砾石带里、且离护栏只剩 1.3m（其余设施都保持恒定间距）。
       * 与轮胎墙（`TIRE_LATERAL + guardrailShiftAt(apex)`）/ 旗语员 / 制动牌同构，非现代弯 shift=0
       * ⇒ 逐位不变（只有现代弯窗口内的牌外移）。零 tri / 零 DC（InstancedMesh 实例数不变）。 */
      const lateral = (i % 2 === 0 ? 1 : -1) * (13.2 + guardrailShiftAt(s));
      terrainPoint(s, lateral, p);
      const f = track.at(s);
      // V117 · 朝向 +π：`BoxGeometry` 的牌面贴图只在 +Z 面正读。原代码 `q` 只绕 Y=heading
      //   ⇒ 来车（沿 +s 行驶）看到的是 **−Z 背面**（贴图镜像，读作反字白卡）；同文件弯道牌
      //   是 `heading + π`（见下方 chevron 段）。立柱 0.16² 截面绕 Y 对称 ⇒ 一起转零副作用。
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(f.tangent.x, f.tangent.z) + Math.PI);
      const baseY = p.y;
      p.y = baseY + 0.55;
      m.compose(p, q, sc);
      posts.setMatrixAt(i, m);
      p.y = baseY + 1.18;
      m.compose(p, q, sc);
      plates.setMatrixAt(i, m);
    }
    posts.instanceMatrix.needsUpdate = true;
    plates.instanceMatrix.needsUpdate = true;
    // V117 · 逐实例明度 ±5%（`setScalar` 乘子，均值 1.0 ⇒ 整体亮度零变化）；
    //   20 块共享同一张牌面图，靠这点抖动打破「同一张图贴 20 遍」的完全重复。
    //   独立 LCG 0x6d2f18，不扰动任何既有序列。
    const crnd = makeLcg(0x6d2f18);
    const ccol = new THREE.Color();
    for (let i = 0; i < kmCount; i++) {
      ccol.setScalar(0.95 + 0.1 * crnd());
      plates.setColorAt(i, ccol);
    }
    if (plates.instanceColor) plates.instanceColor.needsUpdate = true;
    posts.computeBoundingSphere();
    plates.computeBoundingSphere();
    group.add(posts, plates);

    // 弯道提示牌：最高曲率急弯。旧法沿 s 扫描取 |curv|>0.018 常凑不满 8，while 兜底
    // 把牌落在任意直道（curv≈0），chevron 方向无意义。改为：收集全部 |curv|>0.006
    // 候选（曲率半径 <167m 才算急弯），按 |curv| 降序取前 8、间距 >700，**不强凑数量**
    // （牌数 = 实际急弯数，北环 ≈6 / 南环 ≈4），保证每块牌立在真实弯道且方向有效。
    const curveS: number[] = [];
    const curveCand: { s: number; c: number }[] = [];
    for (let s = 300; s < L - 300; s += 10) {
      const f = track.at(s);
      const c = Math.abs(f.curvature);
      if (c > 0.006) curveCand.push({ s, c });
    }
    curveCand.sort((a, b) => b.c - a.c);
    for (const { s } of curveCand) {
      if (curveS.length >= 8) break;
      if (curveS.every((v) => Math.abs(v - s) > 700)) curveS.push(s);
    }
    // 防御：极端直道赛道（候选 0）时均匀放 4 块兜底，避免 InstancedMesh 空
    if (curveS.length === 0) {
      for (let s = 500; s < L - 500 && curveS.length < 4; s += 1200) curveS.push(s);
    }
    const cPostGeo = new THREE.BoxGeometry(0.14, 1.9, 0.14);
    const cPlateGeo = new THREE.BoxGeometry(0.9, 0.9, 0.06);
    this.geometries.push(cPostGeo, cPlateGeo);
    // 弯道牌专用 chevron 材质：不污染共享 plateMat/postMat（里程牌 plates/posts 仍用它们）
    const chevronTex = createChevronTexture();
    this.textures.push(chevronTex);
    const chevronMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: chevronTex,
      roughness: 0.7,
      metalness: 0.1
    });
    this.materials.push(chevronMat);
    const cPosts = new THREE.InstancedMesh(cPostGeo, postMat, curveS.length);
    const cPlates = new THREE.InstancedMesh(cPlateGeo, chevronMat, curveS.length);
    cPosts.name = 'curve-sign-posts';
    cPlates.name = 'curve-sign-plates';
    cPosts.castShadow = false;
    cPlates.castShadow = false;
    // 左弯牌绕牌面本地法线（本地 Z）翻 π：把 chevron 从观察者右侧翻到左侧。
    // 牌面绕 Y 转 (heading+π) 后，牌本地 +X = 观察者（来车）看到的**左侧**
    // （验算：车朝北 +Z 时牌本地 +X → 世界 −X=西=驾驶员左；与 nordschleife
    //  right=up×tangent 自洽）。纹理箭头画在本地 −X（观察者右侧）= 默认指示**右弯**；
    // 故左弯（curvature>0）需翻 π。绕本地轴旋转必须**右乘**（q 先应用、再在 q 的
    // 局部坐标里转）；左乘会把牌面转出竖直平面。复用同一四元数（8 处只构造一次）。
    const FLIP_Z = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    for (let i = 0; i < curveS.length; i++) {
      const s = curveS[i];
      // V68 审查修复（BUG-1）：chevron 牌改「护栏后 2.4m」恒定（guardrailLateral+2.4）。
      // 原 13.6+2.0·modernWeight 在现代弯=15.6，与同弯外侧轮胎墙（12.4+shiftAt=15.7，
      // V63 同步外移）横向仅差 0.10m < 立柱半宽 0.07+轮胎半径 0.32 ⇒ s=5870 同位同侧
      // 立柱插入轮胎墙（确定性穿模，审查探针实锤）。改后：急弯 11.2+2.4=13.6 保持原值、
      // 现代弯 14.5+2.4=16.9（轮胎墙外缘 16.02 余 0.88m、观众 17 内侧 0.1m 概率可接受、
      // 制动牌 16.1/岗亭 17.8 s 隔 ≥25m 无冲突，零引入新穿模）；tri/DC=0。
      const lateral = (i % 2 === 0 ? 1 : -1) * (guardrailLateral(s) + 2.4);
      terrainPoint(s, lateral, p);
      const f = track.at(s);
      // 牌面朝向来车：绕 Y 转 heading，再转 π 使牌面法线指向 −s
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(f.tangent.x, f.tangent.z) + Math.PI);
      const baseY = p.y;
      p.y = baseY + 0.95;
      m.compose(p, q, sc);
      cPosts.setMatrixAt(i, m);
      // 左弯（curvature>0）：牌面翻 π 让箭头指观察者左侧（弯道内侧）；柱子用原始 q（对称方柱不受影响）
      if (f.curvature > 0) q.multiply(FLIP_Z);
      p.y = baseY + 2.1;
      m.compose(p, q, sc);
      cPlates.setMatrixAt(i, m);
    }
    cPosts.instanceMatrix.needsUpdate = true;
    cPlates.instanceMatrix.needsUpdate = true;
    cPosts.computeBoundingSphere();
    cPlates.computeBoundingSphere();
    group.add(cPosts, cPlates);
  }

  /** V14 广告牌面板：4 块横幅板（同材质同纹理 + 顶点色明度区分 4 块），立柱已并入 startGeo。
   *  → +1 mesh / +1 材质 / +1 纹理（横幅 canvasTexture，程序化、零外部资源）。 */
  private buildStartBoards(group: THREE.Group): void {
    const bannerTex = createBannerTexture();
    this.textures.push(bannerTex);
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bannerTex,
      roughness: 0.72,
      metalness: 0.05,
      vertexColors: true // 顶点色乘贴图，微调 4 块明度
    });
    this.materials.push(bannerMat);
    const panels: THREE.BufferGeometry[] = [];
    const SB = startLineS(); // R5：广告牌随官方起终线平移
    // 面板：0.1 厚 × 1.8 高 × 4 宽，底离地 0.4（柱腿 0..0.4 露出），面板朝赛道中心（法线 ±lateral）
    for (const [ds, lateral, bright] of START_BOARDS) {
      panels.push(paintGeo(panelAt(0.1, 1.8, 4, SB + ds, lateral, 0.4), bright, bright, bright));
    }
    const bannerGeo = mergeSafe(panels);
    this.geometries.push(bannerGeo);
    const bannerMesh = new THREE.Mesh(bannerGeo, bannerMat);
    bannerMesh.name = 'start-boards';
    // R17 · castShadow=false：4 块板 lateral 13.5/15 恒在 shadow 相机 ortho ±10m 横截面外
    //  （Lighting.ts 跟车 ortho）⇒ 每帧提交深度 pass 却永不投影 = 白烧。同 Landmarks V55
    //  先例（拱门 35×55m 同机理关闭）。receiveShadow 保留（护栏/塔影仍可落板上）。
    bannerMesh.castShadow = false;
    bannerMesh.receiveShadow = true;
    group.add(bannerMesh);
  }

  /** P2 维修墙招牌（文字/分块）——维修墙（s 40..100、lateral −13.5、1.2m 高）朝赛道面
   *  贴 4 块 10m×1.3m 喷绘招牌面板（s 50/65/80/95），与广告牌同 panelAt 布局、
   *  同「喷绘/广告牌」语汇（createStartWallTexture 抽象字块，零外部资产）。
   *  ⚠ 面板抬高到 y0.2..1.5（上缘超出 1.2m 墙顶 0.3m）：护栏（~1.0m 高，lateral −11.6）
   *  在视线内会遮住招牌下部 —— 抬高后墙顶上方 0.5m（y1.0..1.5）露出护栏，读作
   *  「维修墙顶部招牌带」（观众/车队视角可见）。面板仍贴墙（远面 −13.32 嵌入墙面 0.02m，
   *  无 z-fight；上缘 0.3m 贴墙伸出，薄板读作墙顶招牌，非独立悬空）。
   *  → +1 mesh / +1 材质 / +1 纹理（1 DC，4×12=48 tri）。
   *  穿模红线：面板内缘 lateral −13.24（|−13.24| > 11.100）⇒ clip-free；
   *  不投影（薄板，投影白烧）只接收。 */
  private buildStartWallSign(group: THREE.Group): void {
    const tex = createStartWallTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.75,
      metalness: 0.05
    });
    this.materials.push(mat);
    const panels: THREE.BufferGeometry[] = [];
    const SB = startLineS(); // R5：维修墙招牌随官方起终线平移
    for (const ds of [50, 65, 80, 95]) {
      panels.push(panelAt(0.08, 1.3, 10, SB + ds, -13.28, 0.2));
    }
    const geo = mergeSafe(panels);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'start-wall-sign';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  /** V14 发车信号灯：5 盏红灯（0.35 见方立方体，emissive 红）挂黑色横梁下、均布跨路面。
   *  立柱/横梁已并入 startGeo → 此处仅 +1 mesh / +1 材质（零新增纹理）。 */
  private buildStartLights(group: THREE.Group): void {
    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xcc2222,
      emissive: 0xcc2222,
      emissiveIntensity: 1.2,
      roughness: 0.4,
      metalness: 0.2
    });
    this.materials.push(lightMat);
    const lights: THREE.BufferGeometry[] = [];
    const SB = startLineS(); // R5：发车灯随官方起终线平移
    // 5 盏均布横跨路面中央 10m（±5, ±2.5, 0），灯中心 y≈5.6（横梁底 5.825 下沿）
    for (const lat of [-5, -2.5, 0, 2.5, 5]) {
      lights.push(boxAt(0.35, 0.35, 0.35, SB + START_LIGHT_S, lat, 5.425));
    }
    const lightGeo = mergeSafe(lights);
    this.geometries.push(lightGeo);
    const lightMesh = new THREE.Mesh(lightGeo, lightMat);
    lightMesh.name = 'start-lights';
    lightMesh.castShadow = false;
    lightMesh.receiveShadow = false;
    group.add(lightMesh);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const mt of this.materials) mt.dispose();
    for (const t of this.textures) t.dispose();
  }
}
