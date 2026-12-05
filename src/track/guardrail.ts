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
 * ⚠ 窗口中心为**几何定位**（selectApexes 最急弯，V40：km 标签与几何非线性错位，
 * 勿用 cornerData km）。前 3 窗（5875/9500/12310）为 selectApexes 最急弯；18250 为
 * Brünnchen **谷地径流带**（Phase 2：场景无 Brünnchen 几何弯，|c|<0.002 近直，故非
 * 弯道径流而是「谷地径流带」——桥 18000 在窗外 140m 无冲突、看台 18250 居中已
 * clip-safe（最内 15.755>14.5 余 1.255m）、零设施同步因无 apex）。已避看台
 * （6400 Aremberg / 19700 Schwalbenschwanz）、避 Karussell（20675）、避起终线发夹
 * （<2000）。南环无现代径流弯（保留近距 Armco）。
 */
import { getCurrentMode } from './nordschleife';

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
 * 现代径流弯窗口中心（m，几何定位）。
 * 北环：5875（Aremberg 区，Schwedenkreuz crest 后最急右弯）/ 9500 / 12310（中段最急左弯）
 * / 18250（Brünnchen 谷地径流带——Phase 2：无几何弯、桥 18000 窗外 140m、看台居中已
 * clip-safe、零设施同步）。
 * 南环：无现代径流弯。
 */
const MODERN_CENTERS: Readonly<Record<string, readonly number[]>> = {
  nordschleife: [4300, 5875, 9500, 12310, 18250],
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
 * V88.1 护栏梁半厚/内缘偏移（m）：护栏梁内缘 = guardrailLateral − RAIL_BEAM。
 * 几何真源（Track.ts 梁体 / Drive.ts 硬钳 railInner / railLimitAt 内缘收敛共用），
 * 外审调优可改此单值（V87 高精壳穿 0.518m 的根因之一即此 0.10 余量不足）。
 */
export const RAIL_BEAM = 0.10;

/**
 * 护栏碰撞横向极限（m）：车中线钳制（收敛值）。
 * 基准 = base（Drive model railLimit 10.1）；现代弯线性升到 RAIL_LIMIT_MODERN（12.0）。
 * V88 P0-1 车宽单源：再与「护栏内缘 − 车半宽」取 min —— 车外缘（|lat|+halfWidth）
 * 不得越过护栏内缘（guardrailLateral − RAIL_BEAM）：
 *   · 基准段（11.2）：11.2 − halfWidth − RAIL_BEAM（halfWidth 1.20 ⇒ 9.90，外缘 11.10 = 内缘，
 *     不穿 0.10 梁；高精壳 1.1932 ⇒ 9.907，与报告口径一致）；
 *   · 现代弯满值（14.5）：min(12.0 设计上限, 14.5 − halfWidth − RAIL_BEAM) = 12.0
 *     （外缘 13.20 < 内缘 14.40，余 1.2m，保持设计）。
 * @param s        弧长
 * @param base     基准 railLimit（车中线，无现代弯处）
 * @param halfWidth 车体半宽 m（缺省 CAR_HALF_WIDTH_MAX；Game 装配后按当前车半宽）
 */
export function railLimitAt(s: number, base: number, halfWidth: number = CAR_HALF_WIDTH_MAX): number {
  const modern = base + (RAIL_LIMIT_MODERN - base) * modernWeight(s);
  return Math.min(modern, guardrailLateral(s) - halfWidth - RAIL_BEAM);
}
