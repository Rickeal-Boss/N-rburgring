/**
 * 护栏横向位置（guardrail lateral）+ 砾石带外缘（gravel outer）—— 方案 1 分段。
 *
 * 纯函数（零 three / 零 DOM），Track.ts（渲染）与 Drive.ts（物理 railLimit）共用，
 * 保证「护栏在哪、车就能到哪」一致。
 *
 * 真实纽北横断面：多数弯 Armco 近距（Green Hell），仅少数现代化径流弯
 * （Aremberg/Brünnchen 1982-83、Flugplatz 2015）有宽砾石带。本模块把护栏外移
 * 与砾石加宽**只在现代径流弯窗口**做（护栏 11.2→14.5、砾石外缘 11.1→13.5），
 * 其余保留近距 Armco（11.2）+ 2.5m 砾石（8.6-11.1）。
 *
 * R5 · MODERN_CENTERS 已对齐**真实缓冲区**（不再用旧合成几何的 4300/5875/9500/
 * 12310/18250）：按 OSM relation 38566 named way + R2 曲率峰落位，取真实存在宽
 * 沥青/砾石径流区的 4 处：
 *   · Flugplatz 1（s=2184，右弯，2015 年扩建径流区）
 *   · Aremberg（s=3736，右弯发卡，1982-83 年扩建径流区）
 *   · Brünnchen 1（s=14160，右弯）与 Brünnchen 2（s=14324，右弯）——双右弯各一窗
 * 其余真实弯（Schwedenkreuz / Fuchsröhre / Pflanzgarten 8m 窄带 / Schwalbenschwanz
 * 等）无宽径流区，保持近距 Armco。已避 Karussell（KARUSSELL_S=11957）与起终区。
 * 不定南环（无现代径流弯，保留近距 Armco）。
 * ⚠ Brünnchen 1/2 两窗中心距 164m（< 2×(PLATEAU+TRANS)=220m）：过渡带重叠，
 *   取 max() 后全域连续；两弯中点权重 ≈0.45（护栏 ≈12.7m，仍宽于基准），无跳变。
 */
import { getCurrentMode, getTrack } from './nordschleife';
import { VEHICLE } from '../config/physics';

/** 护栏基准横向（m）——急弯近距 Armco */
export const GUARDRAIL_BASE = 11.2;
/** 现代径流弯护栏外移目标（m） */
export const GUARDRAIL_MODERN = 14.5;
/** 砾石带基准外缘（m）—— 2.5m 砾石（8.6→11.1） */
export const GRAVEL_OUTER_BASE = 11.1;
/** 现代径流弯砾石带外缘（m）—— 4.9m 砾石（8.6→13.5） */
export const GRAVEL_OUTER_MODERN = 13.5;
/** 现代弯护栏外移后 railLimit 目标（m）：车外缘 13.0、护栏内缘 14.5 余 1.5m */
export const RAIL_LIMIT_MODERN = 12.0;
/**
 * V88 P0-1 车宽单源：碰撞车体半宽上限（m）。
 * V800 高精壳 manifest.scale=4.75 / bodyBBox.min.x=−0.251205 ⇒ 半宽 1.1932m，
 * +0.0068 安全余量 ⇒ 1.20。Drive 缺省用此值（未装配半宽前的保守口径），
 * Game 装配后按当前车半宽 `setHalfWidth()` 覆盖。
 */
export const CAR_HALF_WIDTH_MAX = 1.20;
/** 现代弯窗口半宽（m）：|s−center|≤50 满值 */
const PLATEAU = 50;
/** cos² 过渡带宽（m）：50→110 平滑降到基准 */
const TRANS = 60;
/**
 * 现代径流弯窗口中心（m，对齐真实宽径流区；R5）。
 * 北环：2184(Flugplatz) / 3736(Aremberg) / 14160(Brünnchen 1) / 14324(Brünnchen 2)；
 * 南环：无现代径流弯。
 */
export const MODERN_CENTERS: Readonly<Record<string, readonly number[]>> = {
  nordschleife: [2184, 3736, 14160, 14324],
  suedschleife: []
};

function modernCenters(): readonly number[] {
  return MODERN_CENTERS[getCurrentMode()] ?? [];
}

/**
 * 单个窗口在 s 处的贡献权重（0=基准、1=满值，cos² 过渡）。
 * @param center 窗口中心
 * @param s      弧长
 */
function windowWeight(center: number, s: number): number {
  const d = Math.abs(s - center);
  if (d <= PLATEAU) return 1;
  if (d >= PLATEAU + TRANS) return 0;
  const t = (d - PLATEAU) / TRANS;
  const c = Math.cos((t * Math.PI) / 2);
  return c * c;
}

/** s 处护栏横向（m）：基准 + 各现代弯窗口抬升（取最大值，周期闭合无接缝） */
export function guardrailLateral(s: number): number {
  let lat = GUARDRAIL_BASE;
  for (const c of modernCenters()) {
    const w = windowWeight(c, s);
    if (w > 0) lat = Math.max(lat, GUARDRAIL_BASE + (GUARDRAIL_MODERN - GUARDRAIL_BASE) * w);
  }
  return lat;
}

/** s 处砾石带外缘（m）：与护栏同窗口（11.1 基准 / 13.5 现代弯） */
export function gravelOuter(s: number): number {
  let lat = GRAVEL_OUTER_BASE;
  for (const c of modernCenters()) {
    const w = windowWeight(c, s);
    if (w > 0) lat = Math.max(lat, GRAVEL_OUTER_BASE + (GRAVEL_OUTER_MODERN - GRAVEL_OUTER_BASE) * w);
  }
  return lat;
}

/** 现代弯权重（0..1）：护栏相对基准的抬升比例，供设施/观众/喷绘离散外移 */
export function modernWeight(s: number): number {
  return Math.min(1, Math.max(0, (guardrailLateral(s) - GUARDRAIL_BASE) / (GUARDRAIL_MODERN - GUARDRAIL_BASE)));
}

/** 设施同步外移量（m）：现代弯 +3.3、其余 0 */
export function guardrailShiftAt(s: number): number {
  return guardrailLateral(s) - GUARDRAIL_BASE;
}

/** 是否在护栏外移走廊内（现代弯满值窗口内） */
export function isModernAt(s: number): boolean {
  return guardrailLateral(s) > GUARDRAIL_BASE + 0.01;
}

/**
 * V88.1 · 护栏梁半厚/内缘偏移（m）：护栏梁内缘 = guardrailLateral − RAIL_CLEARANCE。
 * 几何真源（Track.ts 梁体 / Drive.ts 硬钳 railInner / railLimitAt 内缘收敛共用），
 * 外审调优可改此单值（V87 高精壳穿 0.518m 的根因之一即此 0.10 余量不足）。
 * V91 · 改名 `RAIL_CLEARANCE`（审计 §3.7：RAIL_CLEARANCE=0.10 是**物理安全余量**（梁内缘与
 * 车外缘的最小净空），非梁半厚 —— 原名 BEAM 语义误导为「梁几何厚度」，改 CLEARANCE 表达
 * 「护栏内缘安全余量」。数值不变 0.10，纯改名零行为差异。
 */
export const RAIL_CLEARANCE = 0.10;

/**
 * V90 · 反光片横向放置偏移（m，梁内侧）：Track.ts 放置用，单一真源。
 * 原散写 `guardrailLateral(s) - 0.05`（Track.ts:1450）与 `REFLECTOR_OFFSET=0.085`
 * （tests/gt3_extreme.test.ts:753）两处不共享；本常量把放置偏移提出，渲染/测试共用。
 */
export const REFLECTOR_LAT_OFFSET = 0.05;
/** V90 · 反光片内缘相对 guardrailLateral 的偏移（m）= 放置偏移 + 半厚 0.035（Box 厚 0.07）；
 *  测试「障碍净空」用此内缘，单一真源（原散写 tests/gt3_extreme.test.ts:753）。 */
export const REFLECTOR_OFFSET = REFLECTOR_LAT_OFFSET + 0.035; // 0.085

/**
 * V90 · 车体半长（m，OBB 横向投影用）= VEHICLE.lengthM/2 = 5.495/2 = 2.7475。
 * R7/Yangwang 未细化，统一保守（取 V800 最长）；`railLimitAt` heading 参数用它把
 * 车斜置时的车长纵向投影计入横向包络（审计 §3.4.3 渲染 bbox 真源）。
 * V91 · 改 `VEHICLE.lengthM/2`（config/physics 可 import）替代写死 2.7475 —— 车长真源化，
 * 与 VEHICLE.widthM/2 半宽同族（审计 §3.7 P2/P3）。
 */
export const CAR_HALF_LENGTH = VEHICLE.lengthM / 2;

/**
 * V89 · 护栏梁段长（m）：梁体 `buildRibbon` 段长 ≈ track.length/round(L/4) ≈ 4m
 * （Track.ts:1304-1307；审计复核：立柱 5m、梁体 4m 采样）。
 */
export const RAIL_SEG = 4;

/**
 * V89 · 弯道弦切曲率余量（m）：护栏梁沿弧长按 4m 段直线采样，弯道处弦线中点相对
 * 弧线**向内偏移**（梁实际内缘比公式更靠内），内切量 ≈ (R+guardrailLateral)·(1−cos(Δs/(2R)))
 * （R=曲率半径，弦线中点近似）。审计实测：Karussell R=30.8m 内切 86.6mm > 车宽余量 6.8mm，
 * RAIL_CLEARANCE=0.10 薄带下仅余 20mm（脆弱，R<40m 或梁加厚即真穿）。railLimitAt 减此项把车在
 * 弯道钳得更靠内（防 R<40m 弯道车穿梁）。R 大时 (1−cos(Δs/(2R)))→0 **连续**（无跳变，保
 * V88.2 空气墙无跳变契约）。纯函数（getTrack().at() 复用对象，读 f.curvature 标量后即弃）。
 *
 * V90 · 改用**内弯侧最小半径**（最保守）：梁实际内缘沿弧线向圆心偏移，其半径 = R − rl
 * （非中心线 R，也非外半径 R+rl —— V89 混用外半径 (R+rl)·(1−cos(Δs/(2R))) 在内弯侧
 * 低估 13.4~17.5mm，Karussell 仍可能穿梁；审计 §3.2 P1）。
 */
export function railCurveMargin(s: number): number {
  const f = getTrack().at(s);
  const k = Math.abs(f.curvature); // 曲率（带符号，取绝对值；单位 1/m）
  if (k < 1e-6) return 0;
  // V90 · 用内弯侧最小半径（最保守）：梁实际内缘沿弧线向圆心偏移，r = R − rl；
  // 修复 V89 混用外半径 (R+rl) 导致内弯侧低估 13~18mm（Karussell 穿梁风险）。
  const r = Math.max(1, 1 / k - guardrailLateral(s));
  return r * (1 - Math.cos(RAIL_SEG / (2 * r)));
}

/**
 * V89 · 护栏**实际**梁内缘（m）：弯道弦切内移后，梁渲染/物理内缘 = guardrailLateral − RAIL_CLEARANCE − railCurveMargin。
 * ⚠ 与 `railLimitAt` **必须同源**（同减 railCurveMargin），否则车被 railLimitAt 钳到 railInner 内侧
 * （V89 实测：外缘 11.0997 < 判定 11.10 ⇒ `outerEdge>railInner` 永假 ⇒ 贴墙累计/刮擦失效）。
 * Drive 碰撞判定用本函数（护栏实际内缘），railLimitAt = min(modern, railInnerAt − halfWidth)。
 */
export function railInnerAt(s: number): number {
  return guardrailLateral(s) - RAIL_CLEARANCE - railCurveMargin(s);
}

/**
 * 护栏碰撞横向极限（m）：车中线钳制（收敛值）。
 * 基准 = base（Drive model railLimit 10.1）；现代弯线性升到 RAIL_LIMIT_MODERN（12.0）。
 * V88 P0-1 车宽单源：再与「护栏内缘 − 车半宽」取 min —— 车外缘（|lat|+halfWidth）
 * 不得越过护栏内缘（guardrailLateral − RAIL_CLEARANCE）：
 *   · 基准段（11.2）：11.2 − halfWidth − RAIL_CLEARANCE（halfWidth 1.20 ⇒ 9.90，外缘 11.10 = 内缘，
 *     不穿 0.10 梁；高精壳 1.1932 ⇒ 9.907，与报告口径一致）；
 *   · 现代弯满值（14.5）：min(12.0 设计上限, 14.5 − halfWidth − RAIL_CLEARANCE) = 12.0
 *     （外缘 13.20 < 内缘 14.40，余 1.2m，保持设计）。
 * @param s        弧长
 * @param base     基准 railLimit（车中线，无现代弯处）
 * @param halfWidth 车体半宽 m（缺省 CAR_HALF_WIDTH_MAX；Game 装配后按当前车半宽）
 * @param headingOffset 车 heading 与道路切向夹角（rad）；0 = 车与墙平行（缺省，与原行为逐位一致）
 * @param innerOverride V91 · 本帧已算的 `railInnerAt(s)`（Drive 每帧只算一次复传，避免
 *    railLimitAt/railInnerAt 各自 getTrack().at(s) 重复采样）；缺省则内部算（行为逐位一致）。
 */
export function railLimitAt(
  s: number,
  base: number,
  halfWidth: number = CAR_HALF_WIDTH_MAX,
  headingOffset = 0, // V90 · 车 heading 与道路切向夹角（rad）；0 = 车与墙平行
  innerOverride?: number // V91 · Drive 复传本帧 railInnerAt(s)，避免重复采样
): number {
  const modern = base + (RAIL_LIMIT_MODERN - base) * modernWeight(s);
  // V90 · OBB 横向半宽（含车长投影项）：车斜置（heading≠road tangent）时外接半宽 =
  // halfWidth·|cos| + halfLength·|sin|（车身局部 OBB 在道路右向的投影）。
  // ⚠ headingOffset=0 时 proj=halfWidth（与原行为逐位一致，不破坏既有断言）。
  const proj = halfWidth * Math.abs(Math.cos(headingOffset)) + CAR_HALF_LENGTH * Math.abs(Math.sin(headingOffset));
  // V89 弯道弦切曲率余量（护栏梁 4m 采样内切 ⇒ 弯道钳更靠内，防车穿梁；R 大时连续 →0）。
  // ⚠ 判定/钳位同源：railInnerAt 同减 railCurveMargin（车外缘=护栏实际内缘，贴墙判定可触发）。
  const inner = innerOverride ?? railInnerAt(s);
  return Math.min(modern, inner - proj);
}
