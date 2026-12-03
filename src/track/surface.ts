/**
 * 可驾驶表面高程（AC 式道路横剖面）+ 地形高程纯函数（唯一真源）。
 *
 * 本模块是「地形高程」与「可驾驶表面」的**唯一计算真源**，同时被：
 *   · 渲染（Landscape.terrainPoint 的地形网格 / Track 的路缘与路肩 ribbon）引用；
 *   · 物理（Drive 的车身 Y）引用 —— 保证「车贴着路面/路缘/路肩走」。
 *
 * ⚠ 铁律：`terrainHeight` 的数学与旧 Landscape 内联版**逐项相同**（仅迁移，未改值）。
 *   修改剖面/起伏只改这一处（旧仓「terrainPoint 是唯一地形高程真源」的纪律延续）。
 *
 * 断面（局部横向 |x|，m，相对路面中心平面）：
 *   |x|=8  −0.38  低于土路肩外缘（−0.35），保证 3.2m 土带完整可见；
 *   |x|∈(60,1400] 叠加低频起伏；|x|∈(40,300] 再叠 ~35m 波长 ±0.6m 高频小起伏。
 *   ⚠ |x|≤24m 所有起伏恒 0（不顶穿路肩/路面），24→60m 渐入；bank 只在 |x|≤24 跟随。
 *
 * 可驾驶表面（`surfaceHeight`）横剖面（与 Track.ts ribbon 同口径）：
 *   |x| ≤ 7         路面（平面外推，y=center.y+right.y·lateral）
 *   7  < |x| ≤ 8.4  白石路缘（真实凸起石条，KERB_LIP=0.15，smooth 起坡/落坡）
 *   |x| > 8.4       路缘顶 sstep（8.4→8.85）落到**土路肩剖面** `shoulderSurfaceY`
 *                   （8.85→11.6 与渲染逐位同源）→ 11.6→13.0 sstep 落到地形高程。
 *   —— 压路缘有真实「顶一下」、跑出路面车随地形下沉，不再悬浮；深路肩不再「陷进土里」。
 */
import { getTrack, getCurrentMode, ROAD, KARUSSELL_S } from './nordschleife';

/** 基准剖面（|x| → 相对路面中心的高差，m） */
const PROFILE: readonly (readonly [number, number])[] = [
  [8, -0.38],
  [24, -0.45],
  [60, -1.2],
  [120, -2.2],
  [220, -3.6],
  [420, -7.0],
  [800, -18],
  [1400, -40]
];

/** 低频起伏包络（|x| → 振幅 m） */
const NOISE_AMP: readonly (readonly [number, number])[] = [
  [60, 0.8],
  [120, 4.0],
  [220, 7.5],
  [420, 10],
  [800, 14],
  [1400, 18]
];

const TAU = Math.PI * 2;

/** 列间平滑插值（smoothstep；x≤表头/≥表尾钳制，列间曲率连续）。
 *  ⚠ V79 起**只在列断点**被调用（terrainHeight 经 gridInterp 取列值），列处返回值 = 表值。 */
function tableAt(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * (t * t * (3 - 2 * t));
    }
  }
  return last[1];
}

/** 列断点**线性**插值（钳制；列间线性 = 地形网格渲染口径）。
 *  用于 V79 南环山体横向形状（断点恰为地形网格列，线性即「函数=网格」）。 */
function tableLin(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (x <= b[0]) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return last[1];
}

/**
 * 地形网格横向列（全列，含负半侧）—— 与 `render/Landscape.COLUMNS` **逐位一致**。
 * Landscape 网格**始终**在相邻列间**线性**渲染（列顶点由 terrainHeight 给出、列间直连）。
 * V79「函数-网格同源」：terrainHeight 的每个随 lat 变化分量都在这些列间分段线性，
 * 使纯函数值 = 已渲染网格（物件贴地误差→0），且列值不变 ⇒ 渲染画面零变化。
 */
const GRID_COLS: readonly number[] = [
  -1400, -800, -420, -220, -120, -60, -24, -8, 8, 24, 60, 120, 220, 420, 800, 1400
];

/** 列间分段线性插值（= 网格渲染口径）：在相邻 GRID_COLS 列取 fn 值后线性插值。
 *  列处返回 fn(列)（逐位 = 原始公式在列的值 ⇒ 网格顶点不变）。 */
function gridInterp(lateral: number, fn: (col: number) => number): number {
  if (lateral <= GRID_COLS[0]) return fn(GRID_COLS[0]);
  const last = GRID_COLS[GRID_COLS.length - 1];
  if (lateral >= last) return fn(last);
  for (let i = 1; i < GRID_COLS.length; i++) {
    if (lateral <= GRID_COLS[i]) {
      const a = GRID_COLS[i - 1];
      const b = GRID_COLS[i];
      const t = (lateral - a) / (b - a);
      return fn(a) + (fn(b) - fn(a)) * t;
    }
  }
  return fn(last);
}

/**
 * V72 山体高于道路段（用户指令「部分地段山体比道路高」）。
 *
 * 现状：terrainHeight 的 PROFILE 全为负（地形恒低于路面），任何地段都不存在「山体高于路」。
 * 真实纽北穿行 Eifel 丘陵/林区，多处路段山体（或林坡）高出路肩 —— 本表在指定 s 窗内，
 * 于路外侧 |x|>30m 处叠加**正**高程爬升（读作车穿行于两侧丘陵/林坡之间，部分坡顶高于路面）。
 *
 * 表项 [s_center, halfWidth(m), 峰值升幅(m)]。窗用 raised-cosine（C1，无 y 台阶/折角）。
 * ⚠ 铁律「|x|≤24m 起伏恒 0」保持：升幅起点 30m（sstep(30,60)），24m 内完全不抬，
 *   不顶穿路肩/路面；30→300m 渐升（sstep(60,300)），避免路旁陡崖翻边。
 * ⚠ 选段：Fuchsröhre 盲谷林地（s≈7200）/ Klostertal 密林（s≈13400）/ Hohe Acht 爬坡
 *   （s≈16100）/ Brünnchen-Pflanzgarten 林地（s≈18800）；均按**几何**定位（勿用 km 标签）。
 */
const MOUNTAIN_SECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [7200, 900, 22],
  [13400, 800, 26],
  [16100, 700, 24],
  [18800, 1000, 20]
];

/**
 * V73 南环山体高于道路段（用户指令「南环部分山体段视觉山体比道路高未处理」）。
 * 南环（Gellhorn South）长 7.747km，其 s 帧独立（0..7747），与北环 MOUNTAIN_SECTIONS
 * （s=7200..18800 北环帧）不重叠 ⇒ 必须独立表。选 3 段沿南环均布（几何定位，
 * raised-cosine 窗，铁律 |x|≤24 起伏恒 0 保持：升幅起点 30m 同北环）。
 */
const SUED_MOUNTAIN_SECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [1500, 700, 18],
  [3600, 800, 22],
  [5800, 750, 20]
];

/**
 * V79 南环山体横向抬升形状（|x| → 相对峰值比例，列断点分段线性）。
 * 断点 [60,0]→[120,0.156]→[220,0.741]→[420,0]（保留建议书给出的 0.156/0.741 形状，
 * 仅把旧 sstep(60,300) 的「≥300 满幅延伸到 1400」改为 lat=420 衰减到 0）：
 *   · 峰在 lat=220 列 = 0.741·amp（如 s=5800 amp20 → +14.8m，仍明显高于路面）；
 *   · lat≥420 完全回到基线（无翻顶远带 → 黑天修复数值判据）；
 *   · 断点恰为地形网格列 ⇒ 与 terrainHeight 的列间线性同源。
 */
const MTN_PROFILE_SUED: readonly (readonly [number, number])[] = [
  [60, 0],
  [120, 0.156],
  [220, 0.741],
  [420, 0]
];

/** 平滑阶跃：x 在 [edge0,edge1] 内 0→1，边缘外钳制 */
function sstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * V72 山体抬升量（世界 y，m）：s 窗内路外侧 |x|>30m 的正高程（0 = 无山体）。
 * 纯函数（无 three / 无 DOM），Node 可复算。与 terrainHeight 同层叠加。
 *
 * V79：南环横向抬升改为列断点分段线性且 lat=420 衰减到 0（远带归基线 → 黑天修复、
 * 函数-网格同源）；**北环保持 sstep(60,300) 满幅**（建议书明确：只调南环表无效，
 * 北环测试 `terrainHeight(13400,300)>20` 须保持 —— 北环满幅在 lat=420 仍为 1.0，
 * 若改为衰减到 0，北环 420 列塌回基线、300 列网格插值跌到 ~12m < 20）。
 */
export function mountainRise(s: number, lateral: number): number {
  const ax = Math.abs(lateral);
  const gate = sstep(30, 60, ax);
  if (gate <= 0) return 0;
  // V73：按赛道模式选山体表（北环 4 段 / 南环 3 段，s 帧各自独立不重叠）
  const south = getCurrentMode() === 'suedschleife';
  const sections = south ? SUED_MOUNTAIN_SECTIONS : MOUNTAIN_SECTIONS;
  let rise = 0;
  for (let i = 0; i < sections.length; i++) {
    const sc = sections[i][0];
    const hw = sections[i][1];
    const amp = sections[i][2];
    const d = Math.abs(s - sc);
    if (d < hw) {
      const w = Math.cos((Math.PI / 2) * (d / hw));
      const w2 = w * w;
      // V79：南环用衰减形状（峰 0.741@220、lat=420 归 0）；北环沿用满幅 sstep(60,300)
      const riseAmp = amp * (south ? tableLin(MTN_PROFILE_SUED, ax) : sstep(60, 300, ax));
      if (w2 * riseAmp > rise) rise = w2 * riseAmp;
    }
  }
  return rise * gate;
}

/**
 * 地形高程（世界 y）：弧长 s + 横向 lateral → 地形表面高度。
 * 与地形网格顶点**同源**（横向位置用水平右向，高程 = 中心高程 + bank 近场跟随 + 剖面 + 起伏）。
 * 纯函数（无 three / 无 DOM），Node 可复算。
 *
 * V79「函数-网格同源」：所有随 lat 变化的分量（bank / PROFILE / NOISE_AMP·bumps / hf /
 * mountainRise）都在 GRID_COLS 列间**分段线性**（gridInterp）。原理：Landscape 网格始终在
 * 列间线性渲染，列值 = 原始公式 ⇒ 网格顶点逐位不变（**渲染画面零变化**），纯函数值 = 已
 * 渲染网格 ⇒ 物件贴地误差 → 0（原山体项 maxErr 4.458m / 岩石平均错位 0.505m）。
 * ⚠ s 方向不动（网格环距 8m，s 向 sin 波周期 ≥300m，8m 内变化可忽略），只做 lat 向线性化。
 */
export function terrainHeight(s: number, lateral: number): number {
  const track = getTrack();
  const f = track.at(s);
  const L = track.length;
  const n1 = Math.sin((s / L) * TAU * 7 + 1.7);
  const n2 = Math.sin((s / L) * TAU * 23 + 0.4);
  return gridInterp(lateral, (col) => {
    const ax = Math.abs(col);
    const bankFade = ax <= 24 ? 1 : Math.max(0, 1 - (ax - 24) / 36);
    const bankY = f.right.y * col * bankFade;
    const amp = tableAt(NOISE_AMP, ax) * sstep(24, 60, ax);
    const phase = col < 0 ? 2.1 : 0;
    const bumps =
      amp * (n1 * Math.cos(col * 0.004 + phase) * 0.6 + n2 * Math.sin(col * 0.006 + phase) * 0.4);
    const hfAmp = 0.6 * sstep(40, 80, ax);
    const hf =
      hfAmp * (Math.sin(s * 0.18 + col * 0.09 + 1.2) * 0.7 + Math.sin(s * 0.12 + col * 0.15 + 4.4) * 0.3);
    // V72 山体高于道路段（|x|>30m 正高程，|x|≤24 恒 0 —— 不顶穿路肩/路面）
    const mtn = mountainRise(s, col);
    return f.center.y + bankY + tableAt(PROFILE, ax) + bumps + hf + mtn;
  });
}

/**
 * 白石路缘（真实凸起石条）顶面高度（m，相对路面平面）。
 * 数据深查（多源）：北环路缘缺乏标准化、实测 Flugplatz 出口约 12.7cm（本田翻车分析锚点）；
 * 权威建议区间 0.10–0.15m。V38 曾按"用户假设 30cm"取 0.20，现按实测修正为 **0.15**（区间上限，
 * 保留"路肩很凶、吃路肩弹跳"手感，Brünnchen 新路缘更硬更尖亦支持偏上限）。压上「过度弹跳」。
 */
export const KERB_LIP = 0.15;

/**
 * 路面拱度（road crown）：中心高差 m（≈1.7% 横坡，AC 式赛道沥青排水拱合理值）。
 * 中心高、两侧低，车贴的路面（surfaceHeight）与渲染的路面（Track buildRoad ribbon）**同源**。
 */
export const ROAD_CROWN = 0.12;

/**
 * 拱度横向剖面：ax=0 中心最高（1），ax≥halfWidth 路缘处 0（抛物线）。
 * ax≥7 恒 0 ⇒ 路缘（7<ax≤8.4）/路肩/地形段 roadY 与原值逐位相同（+f.up.y·0）。
 */
function crownProfile(ax: number): number {
  if (ax >= ROAD.halfWidth) return 0;
  const t = ax / ROAD.halfWidth;
  return 1 - t * t;
}

/**
 * Karussell 混凝土碗底是**平面**（无排水拱）：crown 在混凝土带 [KAR±75] 内衰减为 0，
 * d∈[75,105] 平滑过渡（sstep），d>105 全拱。防混凝土贴条（+0.015m）被拱穿模。
 */
function crownFade(s: number): number {
  return sstep(75, 105, Math.abs(s - KARUSSELL_S));
}

/**
 * 拱度叠加高度（m，沿路面 up 方向），供 surfaceHeight 与 Track buildRoad ribbon 同源调用。
 * 纯函数（无 three / 无 DOM），Node 可复算。
 */
export function crownHeightAt(s: number, lateral: number): number {
  return ROAD_CROWN * crownFade(s) * crownProfile(Math.abs(lateral));
}

/** 路缘内缘 = 路面半宽（7m） */
const KERB_INNER = ROAD.halfWidth;
/** 路缘外缘 = 7 + 1.4 = 8.4m */
const KERB_OUTER = ROAD.halfWidth + ROAD.kerbWidth;
/**
 * 路缘顶→土路肩剖面混合带宽度（m）：8.4 → 8.85（0.45m）sstep 落到土路肩。
 * V76 由 1.4（8.4→9.8）收窄为 0.45 —— 原 1.4m 混合段使深路肩物理 Y 比渲染低 0.22m。
 * ⚠ 0.45m 窄带正是**路缘外立面**所在（渲染在 8.4 处两侧列 y 都=−0.02，石条 0.15m 高差
 *   由路缘 ribbon 自身承担）⇒ 该带内物理高于渲染 ≤0.17m 属预期（读作「刚压过路缘顶」）。
 */
const SHOULDER_BLEND = 0.45;
/** 土路肩外缘→地形混合带宽度（m）：11.6 → 13.0（1.4m）sstep 落到 terrainHeight */
const SHOULDER_TERRAIN_BLEND = 1.4;

/**
 * 土路肩外缘横向（m）= 路缘外缘 8.4 + 路肩宽 3.2。
 *
 * 渲染（Track.ts 土路肩 ribbon `strip(±SHOULDER_OUTER, SHOULDER_Y_OUTER, ±8.4, -0.02)`）
 * 与立柱贴地判定共用此常量 —— 数值即原硬编码 11.6，**逐位相同**，仅去硬编码。
 */
export const SHOULDER_OUTER = 11.6;

/**
 * 土路肩外缘相对路面中心平面的沉降（m）。
 * 与 `shoulderY()` 的线性剖面终点同源（原硬编码 −0.35，逐位相同）。
 */
export const SHOULDER_Y_OUTER = -0.35;

/**
 * 土路肩**内缘**（= 路缘外缘 8.4m）相对路面中心平面的沉降（m）。
 * 与渲染 ribbon 列 `strip(±8.4, -0.02, …)` 的内端点同源（原硬编码 −0.02，逐位相同）。
 */
export const SHOULDER_INNER_Y = -0.02;

/**
 * 土路肩剖面（相对路面中心平面，m）—— **渲染与物理的唯一真源**（V76）。
 *
 * |lat| ≤ 8.4 → `SHOULDER_INNER_Y`（−0.02，逐位等于原硬编码）；
 * 8.4 → 11.6 线性到 `SHOULDER_Y_OUTER`（−0.35，逐位等于原硬编码）；≥11.6 钳制。
 *
 * 被 `surfaceHeight`（物理）与 `Track.shoulderY`（渲染立柱/砾石贴地）共同调用 ⇒
 * 「车贴着可见土路肩走」不再有 0.22m 的渲染/物理错位。
 * 纯函数（无 three / 无 DOM），Node 可复算。
 */
export function shoulderSurfaceY(latAbs: number): number {
  if (latAbs <= KERB_OUTER) return SHOULDER_INNER_Y;
  if (latAbs >= SHOULDER_OUTER) return SHOULDER_Y_OUTER;
  const t = (latAbs - KERB_OUTER) / (SHOULDER_OUTER - KERB_OUTER);
  return SHOULDER_INNER_Y + t * (SHOULDER_Y_OUTER - SHOULDER_INNER_Y);
}

/**
 * 可驾驶表面高程（世界 y）：弧长 s + 横向 lateral → 车应贴着的表面高度。
 *
 * 横剖面（与 Track.ts ribbon 同口径）：
 *   |x| ≤ 7         路面平面（center.y + right.y·lateral）；
 *   7 < |x| ≤ 8.4   白石路缘：smooth 起坡（7→7.5）到 KERB_LIP，平台到 8.4；
 *   |x| > 8.4       8.4→8.85 由路缘顶（roadY+KERB_LIP）sstep 落到**土路肩剖面**
 *                   （`shoulderSurfaceY`，与渲染 ribbon 逐位同源）；8.85→11.6 直接取
 *                   该剖面；11.6→13.0 sstep 过渡到 terrainHeight，之后纯地形。
 * 全程连续（无 Y 台阶），车压路缘「顶一下」、深路肩不再「陷进土里」（V76 修 0.22m 错位）。
 */
export function surfaceHeight(s: number, lateral: number): number {
  const track = getTrack();
  const f = track.at(s);
  const ax = Math.abs(lateral);
  // 路面平面（含横倾 bank + 排水拱 crown，与 buildRibbon 路面 ribbon 同源：
  // f.center + f.right·x + f.up·crownHeightAt(s,x)）
  const roadY = f.center.y + f.right.y * lateral + f.up.y * crownHeightAt(s, lateral);
  if (ax <= KERB_INNER) return roadY;
  if (ax <= KERB_OUTER) {
    // 路缘凸起：7→7.5 平滑起坡（sstep），平台 KERB_LIP 到 8.4
    const t = sstep(KERB_INNER, KERB_INNER + 0.5, ax);
    return roadY + KERB_LIP * t;
  }
  // 路缘之外：土路肩剖面（渲染同源真源 shoulderSurfaceY）。
  // ⚠ 直接相加（不乘 f.up.y）—— 与 team-lead 口径 `shoulderY = roadY + shoulderSurfaceY(ax)`
  //   一致；Karussell 陡 bank（up.y≈0.951）处残差 −0.017m 属 V75.1 既有约定差（路缘顶同法）。
  const shoulderY = roadY + shoulderSurfaceY(ax);
  if (ax <= KERB_OUTER + SHOULDER_BLEND) {
    // 8.4→8.85（0.45m）：路缘顶（+KERB_LIP）sstep 落到土路肩剖面（8.85 处 ⇒ 逐位相等）
    const t = sstep(KERB_OUTER, KERB_OUTER + SHOULDER_BLEND, ax);
    const kerbTop = roadY + KERB_LIP;
    return kerbTop + (shoulderY - kerbTop) * t;
  }
  if (ax <= SHOULDER_OUTER) return shoulderY; // 8.85→11.6：与渲染逐位同源
  // 11.6→13.0：土路肩外缘 sstep 过渡到地形高程，之后纯地形
  const t2 = sstep(SHOULDER_OUTER, SHOULDER_OUTER + SHOULDER_TERRAIN_BLEND, ax);
  const terr = terrainHeight(s, lateral);
  const y = shoulderY + (terr - shoulderY) * t2;
  return y;
}

/**
 * 赛道局部抓地乘数（AC 式材质 μ 分区 + 赛车线 + 修补面差异）。
 * 返回乘数（基 1.0 = 干燥沥青），Drive 的 μ = tyreMu·shoulderFactor·gripAt(s,lat)。
 *
 * · Karussell 混凝土内坡（s≈20675）：μ 降 10%（混凝土干 0.5-0.7 < 沥青 0.6-0.8，数据深查），
 *   渐变 60→80m 防跳变；
 * · 赛车线橡胶积碳带（|lat|<2.6）：μ +2%（光头胎压积碳线抓地略升，AC 式 racing line）；
 * · 修补面/新旧沥青差异：沿 s 低频空间噪声 ±3%（老旧翻新段 μ 有差异）。
 * 路肩/草地降抓地由 Drive 的 shoulderFactor 处理，此处只管路面局部 μ。
 */
export function gripAt(s: number, lateral: number): number {
  const dK = Math.abs(s - KARUSSELL_S);
  const karr = dK <= 80 ? 1 - 0.1 * (1 - sstep(60, 80, dK)) : 1;
  const racingLine = Math.abs(lateral) < 2.6 ? 1.02 : 1;
  const patch = 1 + 0.03 * Math.sin(s * 0.013 + 2.2) * Math.sin(s * 0.0061 + 0.7);
  return karr * racingLine * patch;
}
