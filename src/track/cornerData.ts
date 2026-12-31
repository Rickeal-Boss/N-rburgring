/**
 * 纽博格林北环（Nordschleife）逐弯物理数据 · 纯数据层（零 three / 零 Drive 依赖）
 *
 * 面向「玩家获得接近真实的驾驶体验 + 刹车点提示」，向 Assetto Corsa 式路线物理靠拢。
 * 数据来源：赛道实况调研（探针）报告 + 权威公开参考（Nordschleife 官方路段表）
 *   + R1 真实 OSM 几何（relation 38566，20.83km）曲率峰重标定。
 *   · 35 个命名弯（Sabine-Schmitz → Hohenrain，见 NORTH_CORNERS）。
 *   · R2：s 与 L/R 按真实 OSM 几何逐段重落位 —— 每个弯取 relation 38566 中**同名 way 段**内
 *     主弯的曲率峰（s）与该峰符号（>0 左弯）；官方 km 标记与本几何各段长度有 ±100–450 m 差
 *     （OSM 追踪 vs 官方里程），以几何为准，名称沿用官方。Karussell 取 KARUSSELL_S=11957。
 *   · Döttinger Höhe 为 2 135 m 直道（方向 'S'，targetSpeedKmh=电子限速，无刹）。
 *   · brakeDistanceM 由「入弯前刹车距离」推导：从该弯典型入弯速度（approachKmh）以
 *     1.1g ABS 减速度刹到 targetSpeedKmh 的纯制动距离（见 brakeM），null=无需刹。
 *     数值保守、物理一致（v²/(2a)），非编造——派生自真实弯道特性 + 本仓制动力。
 *
 * ⚠ 本文件只 import 常量（TRACK_LENGTH 只读），不 import nordschleife.ts 内部几何、
 *   不改其文件；Drive.ts 通过 nextCornerAt 消费刹车点提示。
 */

import { TRACK_LENGTH, KARUSSELL_S } from './nordschleife';

/** 数据权威度 */
export type CornerAuthority = 'official' | 'estimate' | 'unconfirmed';

/** 单弯信息 */
export interface CornerInfo {
  /** 官方命名（如 'Karussell'） */
  name: string;
  /** 近似弧长 m（起点线 s=0；环绕闭合，≤ TRACK_LENGTH） */
  s: number;
  /** 走向：L 左弯 / R 右弯 / S 直道 */
  direction: 'L' | 'R' | 'S';
  /** 弯道类型（hairpin / fast / blind / crest / banked / dip / chicane / straight …） */
  type: string;
  /** 入弯前刹车距离 m（null=无需刹） */
  brakeDistanceM: number | null;
  /** 弯心目标速度 km/h（null=未知） */
  targetSpeedKmh: number | null;
  /** 路肩/路缘特性（路肩普遍高而凸，压上易破坏动态） */
  curb: string;
  /** 坡度/倾角特性 */
  gradeBank: string;
  /** 数据来源分级 */
  authority: CornerAuthority;
  /** 备注（未定位 / 派生说明等） */
  note?: string;
}

/* ══ 刹车距离推导 ══════════════════════════════════════════════════════════ */
/** ABS/抓地极限减速度 m/s²（与 Drive 的 brakeDecelMs2 同源：1.1g） */
const BRAKE_DECEL_MS2 = 1.1 * 9.81;
/** 名义巡航量级 km/h：nextCornerAt 只把「需从巡航明显减速」的弯判为刹车点 */
export const CRUISE_REF_KMH = 130;

/**
 * 入弯刹车距离（纯制动）：v²/(2a)，v 从 approachKmh 刹到 targetKmh。
 * target ≥ approach ⇒ 无需刹，返回 null。数值保守、物理一致。
 */
function brakeM(approachKmh: number, targetKmh: number): number | null {
  if (targetKmh >= approachKmh) return null;
  const v0 = approachKmh / 3.6;
  const v1 = targetKmh / 3.6;
  const d = (v0 * v0 - v1 * v1) / (2 * BRAKE_DECEL_MS2);
  return d > 0.5 ? Math.round(d * 10) / 10 : null; // <0.5m 视为无需刹
}

/**
 * 35 个官方命名弯覆盖（Antoniusbuche → Döttinger Höhe），行驶方向沿 +s。
 * s 按官方公里数映射（km×1000 ≈ 米）并由真实 OSM 几何曲率峰校准；Karussell 用 KARUSSELL_S。
 * 每个弯的 approachKmh/targetKmh 取权威公开参考的弯道特性，经 brakeM 派生出
 * 入弯刹车距离（保守、物理一致）。无法精确定位的弯 s 仍按 km 标记近似。
 */
export const NORTH_CORNERS: readonly CornerInfo[] = [
  // ── 起终线（T13，s=0 在 Sabine 前）→ Hatzenbach ─────────────────────────
  // R2 说明：s 与 L/R 全部按真实 OSM 几何（relation 38566 的 53 个命名 way 区间）重新落位：
  // 每个弯取「同名 way 段内主弯的曲率峰」，方向取该峰符号（>0 左弯）。官方 km 标记与本几何
  // 存在 ±100–450 m 的分段长度差（OSM 追踪 vs 官方里程），故以几何为准、名称沿用官方。
  { name: 'Sabine-Schmitz-Kurve', s: 90, direction: 'L', type: 'medium', brakeDistanceM: brakeM(140, 85), targetSpeedKmh: 85, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '起终线后第一弯（2021 命名，T13 左弯；R≈22m）' },
  { name: 'Hatzenbach 1', s: 684, direction: 'L', type: 'fast', brakeDistanceM: brakeM(180, 140), targetSpeedKmh: 140, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: 'Hatzenbach 段首左弯（R≈103m）' },
  { name: 'Hatzenbach 2', s: 880, direction: 'R', type: 'medium', brakeDistanceM: brakeM(145, 115), targetSpeedKmh: 115, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: 'Hatzenbach-Geschlägel 双右（872/892）' },
  { name: 'Hocheichen', s: 1348, direction: 'R', type: 'medium', brakeDistanceM: brakeM(140, 100), targetSpeedKmh: 100, curb: 'raised', gradeBank: 'crest', authority: 'official', note: '右小弯上盲顶（R≈44m）' },
  // ── Flugplatz → Schwedenkreuz 高速段 ──────────────────────────────────
  { name: 'Quiddelbacher Höhe', s: 2120, direction: 'R', type: 'crest', brakeDistanceM: brakeM(160, 140), targetSpeedKmh: 140, curb: 'raised', gradeBank: 'crest', authority: 'estimate', note: 'B257 桥台地顶（直线起伏）' },
  { name: 'Flugplatz 1', s: 2184, direction: 'R', type: 'fast', brakeDistanceM: brakeM(175, 150), targetSpeedKmh: 150, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '高速右弯（R≈70m，桥/起飞点）' },
  { name: 'Schwedenkreuz', s: 2990, direction: 'L', type: 'fast', brakeDistanceM: brakeM(200, 175), targetSpeedKmh: 175, curb: 'raised', gradeBank: 'crest', authority: 'official', note: '高速左弯越顶（R≈585m，几乎全油门）' },
  { name: 'Aremberg', s: 3736, direction: 'R', type: 'medium-hairpin', brakeDistanceM: brakeM(150, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '下坡右急弯（R≈52m）' },
  // ── Fuchsröhre → Adenauer Forst 盲谷段 ───────────────────────────────
  { name: 'Fuchsröhre 1', s: 4272, direction: 'L', type: 'fast', brakeDistanceM: brakeM(190, 150), targetSpeedKmh: 150, curb: 'raised', gradeBank: 'dip', authority: 'official', note: '高速左弯入谷（R≈85m，谷底 −10%）' },
  { name: 'Fuchsröhre 2', s: 4444, direction: 'R', type: 'fast', brakeDistanceM: brakeM(160, 130), targetSpeedKmh: 130, curb: 'raised', gradeBank: 'dip', authority: 'estimate' },
  { name: 'Fuchsröhre 3', s: 4656, direction: 'L', type: 'blind-dip', brakeDistanceM: brakeM(150, 115), targetSpeedKmh: 115, curb: 'raised', gradeBank: 'dip', authority: 'estimate', note: '谷底后左弯（R≈101m）' },
  { name: 'Adenauer Forst', s: 5108, direction: 'L', type: 'medium', brakeDistanceM: brakeM(140, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '慢速左弯（R≈30m）+ 紧跟右弯 5156–5188' },
  { name: 'Metzgesfeld', s: 5720, direction: 'L', type: 'medium', brakeDistanceM: brakeM(130, 100), targetSpeedKmh: 100, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '左弯（R≈156m）' },
  { name: 'Kallenhard', s: 6396, direction: 'R', type: 'medium-hairpin', brakeDistanceM: brakeM(120, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '下坡右弯（R≈37m）' },
  { name: 'Wehrseifen', s: 7328, direction: 'L', type: 'hairpin', brakeDistanceM: brakeM(110, 55), targetSpeedKmh: 55, curb: 'raised', gradeBank: 'valley', authority: 'official', note: '全线最紧弯（左，R≈20m），下坡入谷' },
  { name: 'Breidscheid', s: 7830, direction: 'L', type: 'medium', brakeDistanceM: brakeM(110, 80), targetSpeedKmh: 80, curb: 'raised', gradeBank: 'valley', authority: 'official', note: '左弯（R≈43m）；s≈7.88 km 为全线最低点（≈335 m MSL）' },
  { name: 'Ex-Mühle', s: 8032, direction: 'R', type: 'medium', brakeDistanceM: brakeM(110, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '右弯出谷（R≈31m，+6%）' },
  // ── Lauda-Links → Kesselchen 谷底/爬坡段 ─────────────────────────────
  { name: 'Bergwerk', s: 8836, direction: 'R', type: 'medium', brakeDistanceM: brakeM(125, 85), targetSpeedKmh: 85, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '右弯（R≈41m）；Lauda 1976 事故处' },
  { name: 'Kesselchen', s: 10388, direction: 'R', type: 'fast', brakeDistanceM: brakeM(170, 140), targetSpeedKmh: 140, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '高速上坡段（R≈150m，可全油门）' },
  { name: 'Klostertal 1', s: 11180, direction: 'R', type: 'medium', brakeDistanceM: brakeM(140, 100), targetSpeedKmh: 100, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '右弯（R≈80m）' },
  { name: 'Steilstrecke', s: 11532, direction: 'R', type: 'medium-hairpin', brakeDistanceM: brakeM(130, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '原名 Klostertal 2；OSM 分段名 Steilstrecke（右弯 R≈34m）' },
  // ── Karussell → Hohe Acht ────────────────────────────────────────────
  {
    name: 'Karussell', s: KARUSSELL_S, direction: 'L', type: 'banked-hairpin',
    brakeDistanceM: brakeM(90, 45), targetSpeedKmh: 45,
    curb: 'banked-concrete', gradeBank: 'banked-in', authority: 'official',
    note: 'Caracciola-Karussell：真实左弯 210° 发卡，内混凝土坡约 17–18.5°；s=几何曲率峰（R≈33m）'
  },
  { name: 'Hohe Acht', s: 12960, direction: 'R', type: 'medium', brakeDistanceM: brakeM(120, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '右弯（R≈64m）；北环最高点（≈617 m MSL）' },
  { name: 'Wippermann', s: 13360, direction: 'L', type: 'medium', brakeDistanceM: brakeM(140, 95), targetSpeedKmh: 95, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '左弯（R≈83m，−8% 下坡）' },
  { name: 'Eschbach', s: 13692, direction: 'R', type: 'medium', brakeDistanceM: brakeM(130, 90), targetSpeedKmh: 90, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '右弯（R≈62m）' },
  // ── Brünnchen → Pflanzgarten 跳台段 ──────────────────────────────────
  { name: 'Brünnchen 1', s: 14160, direction: 'R', type: 'medium', brakeDistanceM: brakeM(130, 95), targetSpeedKmh: 95, curb: 'raised', gradeBank: 'downhill', authority: 'official', note: '右弯（R≈104m）' },
  { name: 'Brünnchen 2', s: 14324, direction: 'R', type: 'medium', brakeDistanceM: brakeM(120, 85), targetSpeedKmh: 85, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '右弯（R≈54m，出弯上坡）' },
  { name: 'Eiskurve', s: 14648, direction: 'L', type: 'medium', brakeDistanceM: brakeM(130, 90), targetSpeedKmh: 90, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '左弯（R≈45m）' },
  { name: 'Pflanzgarten 1', s: 15220, direction: 'R', type: 'blind-crest', brakeDistanceM: brakeM(140, 90), targetSpeedKmh: 90, curb: 'raised', gradeBank: 'crest', authority: 'official', note: '右弯（R≈41m，跳台前）' },
  { name: 'Pflanzgarten 2', s: 15624, direction: 'L', type: 'blind-crest', brakeDistanceM: brakeM(120, 95), targetSpeedKmh: 95, curb: 'raised', gradeBank: 'crest', authority: 'official', note: 'Sprunghügel / Stefan-Bellof-S（跳台组合，左弯 R≈86m）' },
  { name: 'Schwalbenschwanz', s: 16448, direction: 'R', type: 'medium', brakeDistanceM: brakeM(130, 95), targetSpeedKmh: 95, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '右弯（R≈76m）' },
  { name: 'Kleines Karussell', s: 16868, direction: 'L', type: 'banked', brakeDistanceM: brakeM(110, 75), targetSpeedKmh: 75, curb: 'banked-concrete', gradeBank: 'banked-in', authority: 'official', note: 'Mini-Karussell（小卡鲁索，左弯 R≈34m）' },
  { name: 'Galgenkopf', s: 17232, direction: 'R', type: 'medium', brakeDistanceM: brakeM(130, 85), targetSpeedKmh: 85, curb: 'raised', gradeBank: 'uphill', authority: 'official', note: '右弯（R≈43m）' },
  // ── Döttinger Höhe 2135 m 直道（17.8–20.0 km）→ 回到 T13 ──────────────
  {
    name: 'Döttinger Höhe', s: 17780, direction: 'S', type: 'straight',
    brakeDistanceM: null, targetSpeedKmh: 240,
    curb: 'none', gradeBank: 'flat', authority: 'official',
    note: '2135 m 直道（OSM 段 17.8–20.0 km）；加速段，无刹'
  },
  { name: 'Antoniusbuche', s: 19460, direction: 'R', type: 'fast', brakeDistanceM: brakeM(180, 165), targetSpeedKmh: 165, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '高速微右 kink（R>400m，几乎直线）' },
  { name: 'Tiergarten', s: 20116, direction: 'L', type: 'medium', brakeDistanceM: brakeM(165, 120), targetSpeedKmh: 120, curb: 'raised', gradeBank: 'flat', authority: 'official', note: '左弯（R≈122m）' },
  { name: 'Hohenrain', s: 20476, direction: 'R', type: 'chicane', brakeDistanceM: brakeM(150, 90), targetSpeedKmh: 90, curb: 'raised', gradeBank: 'flat', authority: 'official', note: 'R-L 减速弯（20476 R R≈34m / 20548 L R≈45m）' }
];

/**
 * 南环（Südschleife）弯表（s 0~7747，按南环分段名 + 特征建模）。
 * ⚠ 南环无官方逐弯刹车距离数据 ⇒ 全部 authority='estimate'：
 *   s 按南环分段公里标记映射，approach/target 按发卡/中速/快速特征合理取值，
 *   brakeDistanceM 经 brakeM() 派生（物理一致，非编造精确值）。
 * 走向（suedschleife.ts）：入口发卡陡降→密林→连续弯→Müllenbach 发夹→长爬坡→东南大弯→长左弯→起终点直道。
 */
export const SUED_CORNERS: readonly CornerInfo[] = [
  { name: 'Bränkekopf', s: 800, direction: 'R', type: 'hairpin', brakeDistanceM: brakeM(130, 55), targetSpeedKmh: 55, curb: 'raised', gradeBank: 'downhill', authority: 'estimate', note: '入口发卡陡降（km1）' },
  { name: 'Aschenschlag', s: 1600, direction: 'L', type: 'medium', brakeDistanceM: brakeM(120, 80), targetSpeedKmh: 80, curb: 'raised', gradeBank: 'flat', authority: 'estimate', note: '密林连续弯（km2）' },
  { name: 'Seifgen', s: 2145, direction: 'R', type: 'medium', brakeDistanceM: brakeM(115, 75), targetSpeedKmh: 75, curb: 'raised', gradeBank: 'flat', authority: 'estimate', note: '连续弯（km2-3）· 校准：曲率峰值 s=2145' },
  { name: 'Bocksberg', s: 2900, direction: 'L', type: 'medium', brakeDistanceM: brakeM(110, 70), targetSpeedKmh: 70, curb: 'raised', gradeBank: 'flat', authority: 'estimate', note: '连续弯（km3）' },
  { name: 'Müllenbach', s: 3500, direction: 'R', type: 'hairpin', brakeDistanceM: brakeM(100, 50), targetSpeedKmh: 50, curb: 'raised', gradeBank: 'valley', authority: 'estimate', note: 'Müllenbach 发夹（km4）' },
  { name: 'Rassrück', s: 4100, direction: 'R', type: 'medium', brakeDistanceM: brakeM(110, 85), targetSpeedKmh: 85, curb: 'raised', gradeBank: 'uphill', authority: 'estimate', note: '长爬坡起点（km4）' },
  { name: 'Scharfer Kopf', s: 5170, direction: 'L', type: 'fast', brakeDistanceM: brakeM(130, 110), targetSpeedKmh: 110, curb: 'raised', gradeBank: 'uphill', authority: 'estimate', note: '长爬坡高点（km5）· 校准：曲率峰值 s=5170' },
  { name: 'Gegengerade', s: 6000, direction: 'R', type: 'medium', brakeDistanceM: brakeM(120, 90), targetSpeedKmh: 90, curb: 'raised', gradeBank: 'flat', authority: 'estimate', note: '东南大弯/长左弯（km6）' },
  { name: 'Nordkehre', s: 7000, direction: 'R', type: 'hairpin', brakeDistanceM: brakeM(105, 55), targetSpeedKmh: 55, curb: 'raised', gradeBank: 'flat', authority: 'estimate', note: '发卡（km7）' },
  { name: 'Zielgerade', s: 7400, direction: 'S', type: 'straight', brakeDistanceM: null, targetSpeedKmh: 160, curb: 'none', gradeBank: 'flat', authority: 'estimate', note: '回程直道（km7.5）' }
];

/** 按 s 排序（防御：调用方不保证顺序） */
const SORTED_NORTH = [...NORTH_CORNERS].sort((a, b) => a.s - b.s);
const SORTED_SUED = [...SUED_CORNERS].sort((a, b) => a.s - b.s);

/**
 * 前方（s 之后、含跨过终点环绕）第一个刹车点。
 * 刹车点 = 该弯入弯前 brakeDistanceM 处（弯心 s 往前推 brakeDistanceM 米），
 * 且 targetSpeedKmh < CRUISE_REF_KMH（需从巡航明显减速）。
 * distanceToBrake = (弯心 s − brakeDistanceM) − 当前 s，环绕取正。
 * 返回 { corner, distanceToBrake }，无刹车点（全在巡航内 / 纯直道）返回 null。
 */
export function nextCornerAt(
  s: number,
  length: number
): { corner: CornerInfo; distanceToBrake: number } | null {
  // 按赛道长度分流弯表（北环 20831 / 南环 7747；>15000 判为北环，防御默认北环）
  const table = length > 15000 ? SORTED_NORTH : SORTED_SUED;
  const L = length > 0 ? length : TRACK_LENGTH;
  let best: CornerInfo | null = null;
  let bestD = Infinity;
  for (const c of table) {
    if (c.brakeDistanceM === null || c.targetSpeedKmh === null) continue;
    if (c.targetSpeedKmh >= CRUISE_REF_KMH) continue; // 从巡航无需明显减速
    const brakePoint = c.s - c.brakeDistanceM;
    let d = brakePoint - s;
    if (d < 0) d += L; // 跨过终点环绕取正
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (!best) return null;
  return { corner: best, distanceToBrake: bestD };
}
