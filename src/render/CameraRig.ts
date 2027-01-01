/**
 * 多视角相机 rig（P3 扩展为六模式，注册表驱动）：
 * - chase  追随（动态 FOV 55→68 随速度 + 震屏）
 * - hood   机盖前视（前挡下沿上方，向前看）
 * - cabin  车内驾驶员视角（左舵目高 ~1.15m，near 降到 0.05 防内饰裁剪）
 * - orbit  环绕（菜单/结算）
 * - side   电影侧机位（车侧平行跟拍；仅 `#view=side` 直选可达）
 * - crash  翻滚远景（R12 核实：Game views/CYCLE_VIEWS 均不含 ⇒ 不可达死代码；y 钳位
 *   0.6 作保值代码保留，若未来恢复撞车演出需另加横向钳位）
 * hood/cabin/side 使用车体局部偏移（local=true，随车体朝向旋转）；
 * 切换通过指数阻尼做 0.4~0.6s 的位置/朝向插值，不瞬跳。
 */
import * as THREE from 'three';
import type { InteriorViews } from '../config/vehicles';
import { clamp } from '../util/math';
import { surfaceHeight } from '../track/surface';
import { getTrack } from '../track/nordschleife';

export type CameraMode =
  | 'orbit'
  | 'chase'
  | 'hood'
  | 'cabin'
  | 'cabinDriver'
  | 'cabinPassenger'
  | 'cabinRear'
  | 'side'
  /** R29 自由探索专用：**车体局部**跟随第三人称（在车后 9.5m / 高 3.4m）。
   *  为什么不复用 chase：chase 是 `local:false`（世界系偏移），车头一转向相机就
   *  留在世界 +Z 侧 =「车横着开镜头不跟」；side 虽是 local 但只在车侧 4.6m，
   *  自由驾驶时整屏都是车身（verify/r29_free/c_free_driving.png 实证）。
   *  本机位把 local 跟随与第三人称距离合到一起，专供自由探索。 */
  | 'free'
  | 'crash';

/** V 键在 ACCEL/BRAKE 段可循环的视角（orbit 仅供菜单/结算） */
export const CYCLE_VIEWS: readonly CameraMode[] = ['chase', 'hood', 'cabin', 'side'];

/** 车内机位集合（前挡遮挡件要在这些模式下隐藏；自由视角走「转头」而非「环绕」） */
const INTERIOR_MODES: ReadonlySet<CameraMode> = new Set<CameraMode>([
  'cabin',
  'cabinDriver',
  'cabinPassenger',
  'cabinRear'
]);

/** 是否车内机位（前挡从内部看是一块灰板，需隐藏；拖拽=转头而非环绕） */
export function isInteriorMode(mode: CameraMode): boolean {
  return INTERIOR_MODES.has(mode);
}

/** 按车型生成 V 键循环表：V800 5 档（含 orbit）；R7 7 档（三内饰机位）。
 *  ⚠ 未启用/历史保留（V84 P1-A 起 CYCLE_VIEWS/glbCycleViews 为真源）：本函数无调用方
 *  （Game.views getter 直接读 CYCLE_VIEWS / glbCycleViews），仅保留作回滚通道参考；
 *  若要改机位表请改 CYCLE_VIEWS / glbCycleViews，勿改本函数（游离死代码）。 */
export function cycleViewsFor(hasInteriorViews: boolean): readonly CameraMode[] {
  return hasInteriorViews
    ? ['chase', 'hood', 'cabinDriver', 'cabinPassenger', 'cabinRear', 'orbit', 'side']
    : ['chase', 'hood', 'cabin', 'orbit', 'side'];
}

/**
 * V84 P1-A · GLB 可循环机位表（C 键/数字键共享）。GLB 单 mesh 无内饰：cabin（车内）与
 * hood（机盖）在 GLB 下都会看到车体碎片/蓝色块穿帮，一并滤除；补 orbit（外部环绕机位，
 * GLB 安全）避免只剩 2 档。程序化车型用 CYCLE_VIEWS（4 档，含 cabin/hood）。
 */
export function glbCycleViews(): readonly CameraMode[] {
  return [...CYCLE_VIEWS.filter((v) => v !== 'cabin' && v !== 'hood'), 'orbit'];
}

/**
 * V84 P1-A · 机位有效性回退（selectCar / toggleCarModel 共用判据，纯函数）：
 * 若 `mode` 不在 `views` 表内 ⇒ 返回 chase 在表内下标（供 cycleIndex 同步），否则 -1（不需回退）。
 * 语义：GLB 下 cabin/hood 已滤除、程序化下 orbit 不在 CYCLE_VIEWS —— 两种切换方向都兜住。
 */
export function fallbackViewIndex(views: readonly CameraMode[], mode: CameraMode): number {
  if (views.includes(mode)) return -1;
  const ci = views.indexOf('chase');
  return ci >= 0 ? ci : 0;
}

/* ── V71 · 输入/相机/模型 可单测纯函数 ────────────────────────────────────────
 * 这些函数无 THREE / 无 DOM 依赖（纯逻辑），Game.ts 与单测共用同一真源，
 * 避免「按键序列 → 机位/模型状态」的分流逻辑散落两端、各写一套漂移。
 * 全 node 可 import（本模块顶层 window 访问均带 typeof 守卫）。 */

/**
 * 纯函数：机位循环「下一下标」（wrap-around）。
 * - 正常：`(current+1) % count`（chase→hood→cabin→side→chase）。
 * - 防御：count ≤ 0（无机位表）恒返回 0；current 越界按 mod 收进合法域。
 */
export function nextViewFor(current: number, count: number): number {
  if (count <= 0) return 0;
  return ((current % count) + 1) % count;
}

/**
 * 纯函数：数字键 `1..count` 直选机位下标（0-based）。
 * - digit ∈ [1, count] → `digit - 1`（Digit1→0=chase, Digit2→1=hood, ...）。
 * - digit < 1 或 > count → `-1`（调用方忽略，不越界）。
 */
export function viewIndexForDigit(digit: number, count: number): number {
  if (digit < 1 || digit > count) return -1;
  return digit - 1;
}

/**
 * 纯函数：KeyM 是否可切换 V800 程序化↔GLB 高精模型。
 * - 强制 GLB（`#car=v800w`）：V800 被锁死在 GLB，无程序化版本 → 不可切。
 * - r7/ding：仅 GLB 整车（无程序化双版本）→ 不可切。
 * - v800 且非强制：可切（程序化 ↔ GLB）。
 */
export function canToggleCarModel(carId: string, forcedGlb: boolean): boolean {
  // V74：三车都可切（GLB↔程序化双表示，暂停「切换车辆模型」/KeyM 通用）；仅
  // `#car=v800w` 对 v800 强制锁死（r7/ding 不受该 QA 钩子影响）。
  return !(carId === 'v800' && forcedGlb);
}

/** 纯函数：模型切换目标（程序化↔GLB 互斥，布尔翻转）。 */
export function toggleModelTarget(current: boolean): boolean {
  return !current;
}

/**
 * 纯函数：模型切换不可切时的 HUD 提示文案（可切则返回 null，调用方不 toast）。
 * V74：唯一不可切根因是 `#car=v800w` 对 v800 强制锁死（r7/ding 现可切）。
 */
export function modelToggleToast(carId: string, forcedGlb: boolean): string | null {
  if (canToggleCarModel(carId, forcedGlb)) return null;
  return '已强制 GLB 高精（#car=v800w），无法切换';
}

interface ModePose {
  offset: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  /** 偏移追踪刚度（仅用于机位切换的位姿过渡） */
  k: number;
  near: number;
  /** true = 偏移在车体局部坐标系（随车头朝向旋转） */
  local: boolean;
}

/**
 * 机位姿态表。P4 性能：写入共享 POSE 对象而非每帧 new（每帧省 2 个 Vector3 + 1 个对象字面量）。
 * 同一时刻只有一种机位生效，共享写入安全。
 */
const POSE: ModePose = {
  offset: new THREE.Vector3(),
  look: new THREE.Vector3(),
  fov: 55,
  k: 2,
  near: 0.1,
  local: false
};

/**
 * 内置车内机位（未注入 interiorViews 时的统一回退 = 原 cabin 偏移）
 *
 * R15 实证：原眼点 (−0.55, 1.33, −0.58) 落在**第一排靠背前方 12cm**——
 * leather-warm 合批（含菱格座椅）世界 z 从 −0.456 起，眼点 −0.58 正好贴着靠背，
 * 车里看到的那块「中央隔板实体模块」就是它（挂上参考图后被读成一面绗缝大墙）。
 * 眼点前移 27cm 到 −0.85 越过靠背，并略降 5cm，正前方视野才落到仪表台+路面上。
 *
 * R27（用户反馈「V800 车内视角需要抬高一些」）：y 1.20 → 1.34。坐姿眼点应高于
 * 腰带线（greenhouse-glass 下沿 1.095）约 0.25m（实车约 0.25~0.30m），原 1.20 只高出
 * 0.10m，仪表台/方向盘占比过大、前方路面被 cowl 吃掉；抬到 1.34 后视线越过 cowl
 * （z1.63, y1.108）的余量从 9cm 增到 19cm，路面视野显著扩大（三机位截图复核）。
 */
const CABIN_EYE: readonly [number, number, number] = [-0.40, 1.34, -0.72];
const CABIN_TARGET: readonly [number, number, number] = [-0.30, 0.98, -9];

/* ── R71 · cabin 近平面根治方向盘黑帧（渲染层，与 R7/V800Adapter 的距离门控同补位）──────
 * 根因：52k-tri 高精盘挂 body 下随俯仰/侧倾，cabin 相机只随偏航、near=0.05 ⇒ 盘面逼近/
 *   扫过近平面时 near 区深度精度极差（far/near = 12000/0.05 = 24 万），盘自身三角深度冲突
 *   ⇒ 整帧高频闪烁（黑帧）。增大 near 收紧 near 区、大幅提升近区深度精度。
 * 取值：主驾眼点到盘心 ≈0.55m，near 0.1 远小于该距离，不裁盘/不裁内饰近景（R17b 眼点余量
 *   仍满足）；相比 0.05 把近区深度精度提约 2 倍。
 * 回滚钩子：`#r71steerrender=off` ⇒ 回 near=0.05（模块顶层求值一次，每帧只读常数）。 */
/** `#r71steerrender=off` ⇒ 回退 near=0.05（旧行为）；默认 ON ⇒ near=0.1 */
const R71_STEER_RENDER: boolean =
  typeof window === 'undefined' || !/(?:^|[#&])r71steerrender=off/i.test(window.location.hash);
/** cabin 系机位（cabin / cabinDriver/Passenger/Rear）的近平面：R71 由 0.05 提到 0.1 */
const CABIN_NEAR: number = R71_STEER_RENDER ? 0.1 : 0.05;

/**
 * QA 机位标定钩子：`#eye=x,y,z,tx,ty,tz` 覆盖内建 cabin 机位（世界坐标）。
 * 用途：车内视角「被某块面挡住」时，沿纵深逐点扫描找可行的眼点，
 * 比反复改源码再重启快一个数量级。仅在 hash 显式给出时生效。
 */
const CABIN_EYE_OVERRIDE: readonly [number, number, number] | null = (() => {
  if (typeof window === 'undefined') return null;
  const m = /[#&]eye=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+),(-?[\d.]+),(-?[\d.]+))?/.exec(
    window.location.hash
  );
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
})();
const CABIN_TARGET_OVERRIDE: readonly [number, number, number] | null = (() => {
  if (typeof window === 'undefined') return null;
  const m = /[#&]eye=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+),(-?[\d.]+),(-?[\d.]+))?/.exec(
    window.location.hash
  );
  if (!m || m[4] === undefined) return null;
  return [Number(m[4]), Number(m[5]), Number(m[6])];
})();

/**
 * R65 · 机盖机位（hood）标定。
 *
 * R65-G8 回退定案（用户 11-10 真机截图）：R65-F/G 把机位改到 z+1.4/z+2.0（误判 local z
 * 符号/朝向）⇒ 相机**落进座舱**（真机截图拍到座椅+顶棚，非机盖）。回退到**最初**
 * offset(0,1.45,-1.45)→look(0,0.95,-16)：该值真机确认机盖正确入画。用户「机盖退太后」
 * 是相对官图视角的微调诉求，非错位 ⇒ 先恢复正确机盖态，微调留 `#hoodcam=` 扫参。
 *
 * `#hoodcam=y,z,ly` 供真机 A/B 扫参；`#hoodcam=off` 逐位回 R65-F 机位 (0,1.55,1.4)→look(0,0.9,-16)。
 */
const HOOD_POSE_OVERRIDE: { y: number; z: number; lookY: number } | null = (() => {
  if (typeof window === 'undefined') return null;
  if (/(?:^|[#&])hoodcam=off/i.test(window.location.hash)) return { y: 1.55, z: 1.4, lookY: 0.9 };
  const m = /[#&]hoodcam=(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?/.exec(window.location.hash);
  if (!m) return null;
  return { y: Number(m[1]), z: Number(m[2]), lookY: m[3] !== undefined ? Number(m[3]) : 0.95 };
})();
/* ── R81 · 撤销 R80 机盖回退，恢复 R65-G8 用户真机确认基线 −1.45 ──────────────
 * R80 曾把 HOOD_Z 由 −1.45 改 −1.30（`#r80hood=off` 回 −1.45）；用户 11-13 真机
 * 读作「机盖后移 / 机盖不入画」。R65-G8 的 (0,1.45,−1.45)→look(0,0.95,−16) 是
 * **用户真机确认机盖正确入画**的唯一基线，优先于外部审查组的几何探针结论
 * （该组按 greenhouse-glass Z=4.43m 推断 −1.45/−1.30/−2.45 全在玻璃舱内，建议
 *  `#hoodcam=1.2,-2.9,0.8`；该结论与真机基线矛盾，审查人亦建议重截屏核对）。
 * ⇒ R81 默认恢复 −1.45；−1.30 改由显式开关 `#r81hood=on` 才启用；`#r80hood=off`
 *   仍强制回 −1.45（「回退基线」语义保留，现与默认一致）；几何探针分歧留
 *   `#hoodcam=y,z,ly` 扫参钩子原样保留供真机定案，`#hoodcam=off` 语义不变。
 * 回滚：`#r81hood=on` ⇒ R80 的 −1.30；不带任何钩子 ⇒ R65-G8 的 −1.45。
 * ⚠ 常量名 R80_HOOD_BACK 保留（护栏三元正则按符号引用），语义反转为默认 false。 */
const R80_HOOD_BACK: boolean =
  typeof window !== 'undefined' &&
  /(?:^|[#&])r81hood=on/i.test(window.location.hash) &&
  !/(?:^|[#&])r80hood=off/i.test(window.location.hash);
const HOOD_Y = HOOD_POSE_OVERRIDE?.y ?? 1.45;
const HOOD_Z = HOOD_POSE_OVERRIDE?.z ?? (R80_HOOD_BACK ? -1.30 : -1.45);
const HOOD_LOOK_Y = HOOD_POSE_OVERRIDE?.lookY ?? 0.95;
/**
 * R71 · 照片模式自由飞行回滚钩子：`#r71freefly=off` 逐位回 R70 绕车轨道。
 * off 时 beginFly() 直接 no-op（flyActive 恒 false），update() 不走飞行早退分支，
 * 照片平移退回 panOffset 叠加链路 —— 全部原轨道代码保留不删，便于 A/B 与回滚。
 */
const FREE_FLY_DISABLED = (() => {
  if (typeof window === 'undefined') return false;
  return /(?:^|[#&])r71freefly=off/i.test(window.location.hash);
})();

/**
 * R97 · 自由探索机位动态 FOV（速度感）。纽北改造后 Game 已不再使用 free 机位，
 * 但 `cycleViewsFor`/MODES 表里的 free 分支保留（回滚通道），FOV 函数一并保留。
 */
export function freeFovForSpeed(speed: number): number {
  return 60 + Math.min(speed / 55, 1) * 12;
}

/**
 * V76 · 相机避穿地保险钳位的最小离地余量（m）。
 *
 * 唯一穿地通道 = orbit / free 的**用户纵向拖拽**：`sph.phi = clamp(phi + userPitch, 0.2, π−0.2)`
 * ⇒ phi>π/2 时相机落到锚点下方最多 r·cos(0.2)≈11.76m（orbit r=12）⇒ 地下。
 * 0.4m 余量：远小于默认姿态最低离地 0.780m（free 2,268 组合实测）⇒ 钳位恒不触发、
 * 构图零变化，只在用户把相机拖到地下时兜底。
 */
export const CAM_MIN_CLEARANCE = 0.4;

/**
 * 相机避穿地保险钳位（纯函数，Node 可复算）：返回 `max(camY, anchorY + clearance)`。
 * ⚠ 只钳 **y**（不改 x/z、不改视线）⇒ 默认构图逐位不变；free-fly 早退分支不调用（飞航自由）。
 */
export function clampCameraAboveGround(
  camY: number,
  anchorY: number,
  clearance: number = CAM_MIN_CLEARANCE
): number {
  return Math.max(camY, anchorY + clearance);
}

/**
 * V81 P1-A · 相机贴地钳位（以相机自身 (s,lat) 处的**可驾驶/地形表面**为参考）。
 * 背景：V80 orbit 半径 7.8→12m 后，用户纵向拖拽到 `phi=π−0.2` 时相机落到锚点下方
 * 最多 `r·cos(0.2)≈11.76m`。`clampCameraAboveGround` 以**锚点（车）**为参考，但 orbit
 * 相机横向偏移可达 12m —— 相机所在处的地形可能远低于/高于锚点，锚点参考不够
 * （audit1 实测相机 y=−9.421m vs 地形 0.64m ⇒ 地下 ~10m）。本函数改以相机自身
 * (s,lat) 的 `surfaceHeight`（覆盖路面/路缘/路肩/地形全剖面）为参考，只钳 y、
 * 不改 x/z 与注视点（钳位后 lookAt 会随位置变视线方向，属正确语义）；默认机位
 * （相机高于表面）恒不触发、构图零变化。
 * 纯函数（Node 可复算），供 update() orbit/free 分支调用 + 单测。
 */
export function clampCameraToSurface(
  camY: number,
  s: number,
  lateral: number,
  clearance: number = CAM_MIN_CLEARANCE
): number {
  return Math.max(camY, surfaceHeight(s, lateral) + clearance);
}

const MODES: Record<CameraMode, (speed: number, portrait: boolean, time: number) => void> = {
  orbit: (_speed, portrait, time) => {
    // 相位 3π/4：t=0 机位落在右前 45°（游戏里车头朝 -Z，无相位时 t=0 正对车尾，
    // 菜单首印象是屁股——2026-10-17 第四轮审查 S5④）
    const phase = Math.PI * 0.75;
    // P1-1 相机轨道半径：audit1 §3.3 石墙贴脸。orbit 绕车 7.8m 太近，放宽到 12m
    // （portrait 保持同比例 14.5）。纯机位、零物理影响；只改半径，不改俯仰/焦点。
    const radius = portrait ? 14.5 : 12;
    POSE.offset.set(Math.sin(time * 0.16 + phase) * radius, portrait ? 2.4 : 1.5, Math.cos(time * 0.16 + phase) * radius);
    POSE.look.set(0, portrait ? -1.6 : 0.85, 0);
    POSE.fov = portrait ? 58 : 42;
    POSE.k = 2;
    POSE.near = 0.1;
    POSE.local = false;
  },
  chase: (speed) => {
    // 动态 FOV：55 → 68 随速度
    const e = Math.min(speed / 72, 1);
    // 车距 = 基准 8.2 − 1.4e + 显式速度回拉 speed/5。
    // 最后这项是把旧 anchor 阻尼（anchorK=5）的**稳态**滞后 v/5 显式搬到姿态里：
    // 构图与 R13 完全一致（55 m/s 时相机在车后 17.9 m），但它现在是确定性的
    // 速度函数，不再由 dt 逐帧积分 —— 既不抖，也不会把 dt 尖刺写进相对位移。
    POSE.offset.set(1.6 - e * 1.2, 2.2 - e * 0.5, 8.2 - e * 1.4 + speed / 5);
    POSE.look.set(0, 1, -6);
    POSE.fov = 55 + e * 13;
    POSE.k = 2.5;
    POSE.near = 0.1;
    // 纽北改造：chase 改**车体局部**（以前是世界系偏移，车头一转向相机就留在世界 +Z 侧
    // = 「车横着开镜头不跟」）。构图数值一个不动，只换坐标系。
    POSE.local = true;
  },
  hood: () => {
    // 引擎盖正上方（R65：前移到机盖中段、抬过车顶 ~1.6 ⇒ 车顶内壁几何上落到相机背后，
    // V800 headliner-suede / R7 suede-ivory 顶棚不再悬挂入画；机盖面在画面下半铺开）。
    // `#hoodcam=y,z,ly` 扫参 / `#hoodcam=off` 回旧机位 (0,1.45,-1.45)→look(0,0.95,-16)。
    // R81 二轮 · 图1（image#16「机盖」下半纯黑）诊断留痕：`hood` ∉ INTERIOR_MODES
    //   ⇒ applyVisibility 收 interior=false ⇒ bodyMesh FrontSide / visible=true、
    //   applyRoofCull(false) 恢复 full index、cabin 专属件（isPoke/isBlock）全隐
    //   ⇒ 下半纯黑**不是** cabin 态 DoubleSide 内壁。R80 的 HOOD_Z=−1.30 是该视角
    //   唯一变化量，R81 已恢复用户真机基线 −1.45；若仍黑，`#r81hood=on` 逐位回
    //   R80 机位做 A/B，`#hoodcam=y,z,ly` 扫参供真机定案（不臆断黑面归属）。
    // R84 · R7 独立机盖机位：两车共用绝对 HOOD_Z=−1.45 时，R7 车头比 V800 短 0.47m
    //   ⇒ 相机相对贴前 0.47m，用户读作「机盖后移 / 不入画」。按「相机距车头等距」补偿：
    //   R7_HOOD_Z = −(R7_front − HOOD_FRONT_SETBACK) = −(2.52 − 1.12) = −1.40。
    //   `#r84r7hood=off` ⇒ 回共用 HOOD_Z=−1.45（R84 之前基线）。
    POSE.offset.set(0, HOOD_Y, HOOD_Z);
    POSE.look.set(0, HOOD_LOOK_Y, -16);
    POSE.fov = 66;
    POSE.k = 4;
    POSE.near = 0.1;
    POSE.local = true;
  },
  cabin: () => {
    // 驾驶位头枕前方，目高 1.20m（R17b：原 1.32 高于方向盘顶 1.173 → 只见轮缘弧
    // 不见盘辐/轮毂 =「香蕉弧」；降到 1.20 与方向盘顶 1.225 齐平后盘面正对眼点，
    // 盘辐/轮毂/仪表全部入画。R15b 的座椅靠背外移约束（minDist 0.15m）仍满足。
    POSE.offset.set(...(CABIN_EYE_OVERRIDE ?? CABIN_EYE));
    POSE.look.set(...(CABIN_TARGET_OVERRIDE ?? CABIN_TARGET));
    POSE.fov = 68;
    POSE.k = 4;
    POSE.near = CABIN_NEAR;
    POSE.local = true;
  },
  cabinDriver: () => setInteriorPose('driver'),
  cabinPassenger: () => setInteriorPose('passenger'),
  cabinRear: () => setInteriorPose('rear'),
  free: (speed) => {
    // 自由探索：车后 9.5m / 高 3.4m 的局部跟随（转向时整体绕车旋转）
    // R97：补回自由机位速度感 —— Game.ts 已传 absSpeed，此前 free 写成 () 未消费该参数，
    // FOV 恒定 60 ⇒ 自由探索零速度感。现按 freeFovForSpeed 随速度 60→72；构图量全部不动。
    POSE.offset.set(0, 3.4, 9.5);
    POSE.look.set(0, 1.3, -9);
    POSE.fov = freeFovForSpeed(speed);
    POSE.k = 3;
    POSE.near = 0.1;
    POSE.local = true;
  },
  side: () => {
    // 车侧平行跟拍机位
    POSE.offset.set(4.6, 1.5, 0.6);
    POSE.look.set(0, 0.85, -0.6);
    POSE.fov = 45;
    POSE.k = 3;
    POSE.near = 0.1;
    POSE.local = true;
  },
  crash: () => {
    POSE.offset.set(9, 4.5, 13);
    POSE.look.set(0, 0, 0);
    POSE.fov = 55;
    POSE.k = 2.2;
    POSE.near = 0.1;
    POSE.local = false;
  }
};

const IDENT = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * 装配注入的内饰三机位（模块级单例：进程内只有一个 rig，见 Game）。
 * 未注入时各槽位回退到内置 cabin 偏移（CABIN_EYE/CABIN_TARGET）。
 */
let INTERIOR_VIEWS: InteriorViews | null = null;

function setInteriorPose(slot: keyof InteriorViews): void {
  // R17b：#eye 覆盖对 R7 三内饰机位同样生效（headless QA 免重建标定钩子，
  // 仅 hash 显式给出时存在，正常游玩永远走下面两条正常路径）
  if (CABIN_EYE_OVERRIDE) {
    POSE.offset.set(...CABIN_EYE_OVERRIDE);
    POSE.look.set(...(CABIN_TARGET_OVERRIDE ?? CABIN_TARGET));
  } else if (!INTERIOR_VIEWS?.[slot]) {
    POSE.offset.set(...CABIN_EYE);
    POSE.look.set(...CABIN_TARGET);
  } else {
    const v = INTERIOR_VIEWS[slot];
    // 装配层给的是**装配局部坐标**（spec 口径：+Z 车头）。运行时 POSE 是**世界偏移**
    // （Game 传入的 carQuat 取 root.quaternion = 恒等，车身 π 偏航在 body 内部），
    // 两者差一个绕 Y 的 180°：x、z 全部取反。内置 CABIN_EYE 已是反好的世界值。
    POSE.offset.set(-v.eye[0], v.eye[1], -v.eye[2]);
    POSE.look.set(-v.target[0], v.target[1], -v.target[2]);
  }
  POSE.fov = 68;
  POSE.k = 4;
  POSE.near = CABIN_NEAR;
  POSE.local = true;
}
/** 自由视角限位：偏航 ±225°（可绕到车后再多半圈）、俯仰 ±63°（防过顶翻转/钻地） */
const YAW_LIMIT = Math.PI * 1.25;
const PITCH_LIMIT = 1.1;

/* 纽北改造：free 机位的世界边界钳位（旧城走廊 BOUNDS/corridorHalfWidth）随
 * core/FreeDrive 一起下线 —— 本作没有城市走廊，护栏由 Drive 的 |lateral|>10.6 承担。 */

/* ── R110 · 柔化碰撞抖动（探测实证「僵硬」四根因之一/二/三的通用修）──────────
 * 原实现瞬时起步 + 线性硬衰减 + 高频 sin 直叠 position ⇒ 用户读作「僵硬的
 * 碰撞时镜头抖动」。这里只改**通用实现**一处，全场景注入点同时生效：
 *  · SHAKE_TAU：指数衰减时间常数（τ=0.18 ⇒ 0.8 抖到 0.1 约 0.55s，比线性
 *    平滑且结尾软收敛，不硬切）。取代 :619/:560 的 `shake -= dt*1.4`。
 *  · SHAKE_MAX：幅度上限，防 0.8 级注入爆幅（叠加 0.45 → 抖幅上限 0.225m）。 */
const SHAKE_TAU = 0.18;
const SHAKE_MAX = 0.45;
/* R162 · 撞击 shake 攻击斜坡：施加幅度从 0 缓升到 shake 包络（τ=0.04 ≈ 3 帧 @60fps），
 * 消除撞帧满幅瞬跳「两帧无过渡突兀」。攻击斜坡只作用于施加幅度（shakeAmp），
 * 包络/取大/衰减语义（SHAKE_TAU/SHAKE_MAX/addShake）不动。 */
const SHAKE_ATTACK_TAU = 0.04;
/* R164 · 撞击 FOV punch：碰撞帧视场被"撞"的瞬时冲击（比位置震屏更贴撞击体感）。
 * FOV_PUNCH_TAU：冲击包络指数回落（τ=0.14 ⇒ 约 200ms 收敛）；
 * FOV_PUNCH_ATTACK_TAU：施加幅度攻击缓升（τ=0.03 ⇒ ≈2 帧 @60fps），与 SHAKE_ATTACK_TAU 同理防撞帧瞬跳；
 * FOV_PUNCH_MAX：冲击上限（度），防 0.5×20=10° 封顶；
 * FOV_PUNCH_DEG_PER_SHAKE：每单位 shake 强度映射的 FOV 度数（撞击强度→视场冲击）。 */
const FOV_PUNCH_TAU = 0.14;
const FOV_PUNCH_ATTACK_TAU = 0.03;
const FOV_PUNCH_MAX = 10;
const FOV_PUNCH_DEG_PER_SHAKE = 20;

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'orbit';
  /** R84 · 车型标记：R7 车身比 V800 短 0.47m ⇒ hood 机位需独立 z/y（见 R7_HOOD_Z 注）。
   *  Game.ts 现有 `new CameraRig(aspect)` 不传第 2 参 ⇒ 默认 v800 ⇒ 不破 V800 行为。
   *  R7 接线：Game.ts 需在 R7 模式下传 `new CameraRig(aspect, 'r7')`（主理人兜底接线）。 */
  private shake = 0;
  /** R162 · 施加幅度（攻击缓升用）：shakeAmp 以 SHAKE_ATTACK_TAU 向 shake 包络收敛，
   *  施加偏移用 shakeAmp 而非 shake ⇒ 撞帧满幅不瞬跳（≈3 帧缓升到包络）。 */
  private shakeAmp = 0;
  /** R164 · 撞击 FOV punch：fovBase 为 FOV 收敛基线（punch 不污染 lerp 状态，防二次叠加）；
   *  fovPunch 为冲击包络（指数回落），fovPunchAmp 为施加幅度（攻击缓升）。 */
  private fovBase = 55;
  private fovPunch = 0;
  private fovPunchAmp = 0;
  private time = 0;
  private offset = new THREE.Vector3(6, 1.6, 6);
  private lookOffset = new THREE.Vector3(0, 0.85, 0);
  private anchor = new THREE.Vector3();
  /** R65 · 照片模式方向键平移偏移（世界系）。加到相机位与注视点 ⇒ 平移不旋转视线。 */
  private panOffset = new THREE.Vector3();
  /**
   * R71 · 照片模式自由飞行状态（相机脱离车锚点，全世界游动）。
   * flyPos 为世界坐标；flyYaw/flyPitch 由视线反解，驱动 lookAt 而非 Spherical 环绕。
   * flyActive=true 时 update() 走早退分支，绕过 anchor+offset 绕车链路与 free 世界钳位。
   */
  private flyPos = new THREE.Vector3();
  private flyYaw = 0;
  private flyPitch = 0;
  private flyActive = false;
  private tmpOffset = new THREE.Vector3();
  private tmpLook = new THREE.Vector3();
  /** 自由视角：用户拖拽产生的偏航/俯仰偏移与缩放（双击或切机位复位） */
  private userYaw = 0;
  private userPitch = 0;
  private userZoom = 1;
  private dragging = false;
  private tmpSph = new THREE.Spherical();
  private tmpRight = new THREE.Vector3();
  /** R4 · 车内/机盖/侧拍机位随车身姿态（roll+pitch）倾斜用的暂存上向量 */
  private tmpUp = new THREE.Vector3();
  /** 车型视距微调（profile.cameraScale ?? 1），只作用于外部机位 */
  private viewScale = 1;
  /**
   * 涉内机位切换的落位标志（R31 C 线修「座舱黑屏」真因）：
   * 外部↔内部切换时相机必须穿越车体，指数阻尼的 0.4~8s 过渡期全程相机位于壳体
   * 内部/背后 —— FrontSide 把外板背面剔除、内舱漆是暗面克隆 ⇒ 满屏黑/暗带，
   * 数秒后才收敛到正确眼点。R19 起该现象被反复误报为「座舱黑屏回归」
   * （根因是过渡期而非稳态；QA 截图早于收敛也会采到同一假象）。
   * 置位后下一帧 offset/lookOffset 直接落位（s=1），不做穿越式过渡；
   * 外部↔外部切换不受影响，保留原平滑阻尼。
   */
  private snapPose = false;
  /**
   * R7 · chase 竖直低通状态（世界 y，NaN=未播种）。过坡顶/飞坡腾空时 anchor.y 逐帧阶跃，
   * chase 相机 y 直接复制 ⇒ 画面上下抽动；只对 chase 相机位的 y 做 τ=0.12s 一阶低通，
   * 注视点仍用真实 anchor.y（车始终框在画面里），x/z 与构图数值零改动。
   */
  private chaseY = NaN;
  /** R12 · anchor.y 上一帧值：chase snap 阈值动态化用（vyEst 差分；非 chase 帧也更新，
   *  保证回到 chase 的首帧 vyEst 反映真实落差 ⇒ 阈值放宽、吸附语义保留）。 */
  private lastAnchorY = NaN;
  /** R12 · vyEst 的 EMA（τ=0.3s）：持续缓降（飞坡）收敛放宽阈值；单帧瞬移脉冲被抑制
   *  ⇒ 与 R7「>1.5m 阶跃吸附」守卫兼容（vyEst 取 min(单帧, EMA)，见 update 内注释）。 */
  private vyEstEma = NaN;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.1, 12000);
    this.camera.position.copy(this.offset);
  }

  /**
   * 注入装配局部坐标的三个内饰机位（CarLike.interiorViews?）。
   * 传 null / 未调用 → cabinDriver/Passenger/Rear 退回内置 cabin 偏移（不会白屏）。
   */
  setInteriorViews(views: InteriorViews | null): void {
    INTERIOR_VIEWS = views;
  }

  /** 车型视距微调（profile.cameraScale；默认 1 = 原机位距离） */
  setViewScale(scale: number): void {
    this.viewScale = scale > 0 ? scale : 1;
  }

  setMode(mode: CameraMode): void {
    // 外部↔内部（或反向）切换：首帧落位，避免相机穿越车体时的满屏黑过渡期
    // R7 · 机盖（hood）虽是外部可见性，但眼点位于车壳内 ⇒ 与 chase/side/orbit 互切时
    //   同样会穿车体；把 hood 并入「涉内」一侧触发落位（外部机位之间的小切换不受影响）。
    const crossesBody = (a: CameraMode, b: CameraMode): boolean =>
      isInteriorMode(a) !== isInteriorMode(b) || a === 'hood' || b === 'hood';
    if (this.mode !== mode && crossesBody(this.mode, mode)) this.snapPose = true;
    this.mode = mode;
    // 切机位（V 键 / HUD 按钮 / 结算自动机位）时自由视角归零
    this.resetLook();
  }

  addShake(amount: number): void {
    // R110：保留「取大」合并语义（多源叠加），加幅度上限防爆幅
    this.shake = Math.min(SHAKE_MAX, Math.max(this.shake, amount));
  }

  /** R164 · 撞击 FOV punch：多源取大合并 + 上限（与 addShake 同语义），
   *  shakeAmount 与 addShake 同源 ⇒ 调用处并排写 addShake(x); addFovPunch(x)。 */
  addFovPunch(shakeAmount: number): void {
    this.fovPunch = Math.min(
      FOV_PUNCH_MAX,
      Math.max(this.fovPunch, shakeAmount * FOV_PUNCH_DEG_PER_SHAKE)
    );
  }

  /** 拖拽增量：dx→偏航，dy→俯仰（外部机位为环绕惯例：上拖 = 相机升高俯视）。
   *  R71 自由飞行态：直接驱动 flyYaw/flyPitch（FPS 惯例：右拖右转、上拖抬视线），
   *  不走 Spherical 环绕 ⇒ 照片模式鼠标拖拽仍可转视线。 */
  addLook(dx: number, dy: number): void {
    this.dragging = true;
    if (this.flyActive) {
      this.flyYaw -= dx * 0.005;
      this.flyPitch = clamp(this.flyPitch - dy * 0.004, -1.45, 1.45); // 防过顶/穿地（±83°）
      return;
    }
    this.userYaw = clamp(this.userYaw - dx * 0.005, -YAW_LIMIT, YAW_LIMIT);
    this.userPitch = clamp(this.userPitch + dy * 0.004, -PITCH_LIMIT, PITCH_LIMIT);
  }

  endLook(): void {
    this.dragging = false;
  }

  /** 滚轮 / 捏合缩放（仅外部机位生效）。
   *  R71 自由飞行态：滚轮映射为沿视线前后移动 flyPos（推近/拉远），不改 FOV。 */
  addZoom(deltaY: number): void {
    if (this.flyActive) {
      const cp = Math.cos(this.flyPitch);
      const step = deltaY > 0 ? -1.5 : 1.5; // 上滚(拉远)为正前进的逆：deltaY>0 = 后退
      this.flyPos.x += -Math.sin(this.flyYaw) * cp * step;
      // V83 P0 · 防钻地：去掉世界硬下限 Math.max(0.2,...)，改按 flyPos 自身表面钳 y。
      this.flyPos.y += Math.sin(this.flyPitch) * step;
      this.flyPos.z += -Math.cos(this.flyYaw) * cp * step;
      this.clampFlyToSurface(this.flyPos);
      return;
    }
    this.userZoom = clamp(this.userZoom * (deltaY > 0 ? 1.1 : 0.9), 0.55, 2.2);
  }

  resetLook(): void {
    this.userYaw = 0;
    this.userPitch = 0;
    this.userZoom = 1;
    this.dragging = false;
  }

  /** R65 · 照片模式方向键平移：按相机右向/前向(水平投影)/上向平移 panOffset。
   *  strafe 左右沿右向、fwd 前后沿视线水平投影、up 升降。世界系累计，逐帧调小步长。
   *  平移相机+注视点 ⇒ 场景自由移动而非控制车辆（车由 FreeDrive.photoMode 冻结）。
   *  R71 自由飞行态：平移量加到 flyPos（沿 flyYaw 水平朝向算前后/左右），脱离车锚点。 */
  pan(strafe: number, fwd: number, up: number, dt: number): void {
    const speed = 6; // m/s
    const step = speed * dt;
    const cam = this.camera;
    if (this.flyActive) {
      const sy = Math.sin(this.flyYaw);
      const cy = Math.cos(this.flyYaw);
      // forward_h = (-sin yaw, -cos yaw)，right = forward_h × up = (cos yaw, -sin yaw)
      this.flyPos.x += (cy * strafe - sy * fwd) * step;
      this.flyPos.z += (-sy * strafe - cy * fwd) * step;
      // V83 P0 · 防钻地：去掉世界硬下限 Math.max(0.2,...)（高于 0.2m 的路段向下拖即钻地），
      // 改按 flyPos 自身 (s,lat) 表面钳 y（clampFlyToSurface）。
      this.flyPos.y += up * step;
      this.clampFlyToSurface(this.flyPos);
      return;
    }
    // 右向 = 视线 × 上，水平投影归一
    const fwdV = this.tmpLook.copy(cam.getWorldDirection(this.tmpRight)).setY(0).normalize();
    const rightV = this.tmpRight.crossVectors(fwdV, UP).normalize();
    this.panOffset.addScaledVector(rightV, strafe * step);
    this.panOffset.addScaledVector(fwdV, fwd * step);
    this.panOffset.y = Math.max(0.2, this.panOffset.y + up * step); // 防钻地
  }

  resetPan(): void {
    this.panOffset.set(0, 0, 0);
  }

  /** R71 · 进入照片模式：以当前相机位姿播种自由飞行（flyPos=眼点，yaw/pitch 由视线反解）。
   *  `#r71freefly=off` 时 no-op，保持绕车轨道。 */
  beginFly(): void {
    if (FREE_FLY_DISABLED) return;
    const cam = this.camera;
    this.flyPos.copy(cam.position);
    const d = cam.getWorldDirection(this.tmpRight);
    this.flyPitch = Math.asin(clamp(d.y, -1, 1));
    this.flyYaw = Math.atan2(-d.x, -d.z);
    this.flyActive = true;
  }

  /** R71 · 退出照片模式：交还绕车轨道（flyActive=false，flyPos/flyYaw/flyPitch 保留待复用）。 */
  endFly(): void {
    this.flyActive = false;
  }

  /**
   * V83 P0 · free 飞航态穿地钳位：以 flyPos 自身 (s,lat) 处 surfaceHeight 为参考钳 y。
   * 与 update() orbit/free 分支（clampCameraToSurface 调用点）同一 closestS/at/clat 公式，
   * 只钳 y、不改 x/z 与注视点（钳位后 lookAt 会随位置变视线方向，属正确语义）。
   * V81 深度审查实测：free 穿地 −7.4m、pan 高点地下 35m —— flyActive 早退分支此前绕过
   * clampCameraToSurface，且 pan()/addZoom() 用世界硬下限 Math.max(0.2,...)（高于 0.2m 的
   * 路段向下拖即钻地）。本钳位按相机自身 (s,lat) 表面钳 y，pan/addZoom 硬下限改走本钳位。
   */
  private clampFlyToSurface(pos: THREE.Vector3): void {
    const cs = getTrack().closestS(pos.x, pos.z);
    const cf = getTrack().at(cs);
    const clat =
      ((pos.x - cf.center.x) * cf.right.x + (pos.z - cf.center.z) * cf.right.z) /
      (cf.right.x * cf.right.x + cf.right.z * cf.right.z || 1);
    pos.y = clampCameraToSurface(pos.y, cs, clat);
  }

  /** R7 · 以当前相机位 (s,lat) 的表面钳 y（orbit/free 与 side 共用，同 clampFlyToSurface 口径）。
   *  R9：加 clearance 形参（默认 CAM_MIN_CLEARANCE；chase/crash 用 0.6 防横坡遮挡）。
   *  R10：lateralClamp 形参 —— 相机 |lat| 超限时沿道路 right 拉回（保持相对路面抬升与
   *  s 不变），side 机位用（车贴护栏时固定 +4.6m 偏移会把相机推到护栏 |lat|≈10.6+，
   *  视野被护栏/边坡挡住）。⚠ cf 是 at() 共享对象，clampCameraToSurface 内部再 at() 会
   *  覆写引用 ⇒ center/right 全部先拷标量再用（铁律）。 */
  private clampCamToSurfaceAt(clearance: number = CAM_MIN_CLEARANCE, maxLat: number = Infinity, lateralClamp: number = Infinity): void {
    const p = this.camera.position;
    const cs = getTrack().closestS(p.x, p.z);
    const cf = getTrack().at(cs);
    const cx = cf.center.x;
    const cy = cf.center.y;
    const cz = cf.center.z;
    const rx = cf.right.x;
    const ry = cf.right.y;
    const rz = cf.right.z;
    const rr = rx * rx + rz * rz || 1;
    const clat = ((p.x - cx) * rx + (p.z - cz) * rz) / rr;
    // R9：maxLat 护栏（相机离赛道中心线过远 ⇒ closestS 不可信，不钳；测试/非赛道路点安全）
    if (Math.abs(clat) > maxLat) return;
    // R10：横向钳位（side 护栏避让）：沿 right 把相机拉回 lateralClamp，y 保持
    // 「相对路面抬升」并落到新 lat 的路面高（横坡/纵坡连续，无台阶跳变）。
    if (Math.abs(clat) > lateralClamp) {
      const newLat = Math.sign(clat) * lateralClamp;
      const yLift = p.y - (cy + ry * clat);
      p.x = cx + rx * newLat;
      p.z = cz + rz * newLat;
      p.y = clampCameraToSurface(cy + ry * newLat + yLift, cs, newLat, clearance);
      return;
    }
    p.y = clampCameraToSurface(p.y, cs, clat, clearance);
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  /** 只读锚点（perf-r14 帧探针判定相机-车相对位移用；外部勿写） */
  get anchorView(): THREE.Vector3 {
    return this.anchor;
  }

  update(
    dt: number,
    target: THREE.Vector3,
    speed: number,
    carQuat: THREE.Quaternion = IDENT,
    bodyQuat?: THREE.Quaternion
  ): void {
    const cam = this.camera;
    const portrait = cam.aspect < 1;
    // R4 · 车内系 / 机盖 / 侧拍机位随**车身姿态**（root·body 含 roll+pitch）：旧式只吃 root
    // （仅航向）⇒ 车身 20.5° 横倾时相机仍世界水平，Karussell 机盖视角被甩进座舱顶棚
    // 读作整屏黑、车内视角顶棚压掉上半屏。chase/orbit 保持世界水平（跟随=地平线稳定）。
    const bodyAttitude =
      bodyQuat !== undefined &&
      (this.mode === 'hood' || this.mode === 'side' || isInteriorMode(this.mode));
    cam.up.set(0, 1, 0);
    this.time += dt;
    MODES[this.mode](speed, portrait, this.time);
    const pose = POSE;

    // R71 · 照片模式自由飞行早退分支：相机脱离车锚点，全世界游动。绕过 anchor+offset
    // 绕车链路；near/fov 写回仍沿用当前机位 POSE。
    // V83 P0 · 飞航态穿地钳位：此前本分支绕过下方 :730-737 的 clampCameraToSurface（该钳位
    // 只在非 flyActive 的 orbit/free 分支执行）⇒ 高空路段向下拖会钻地。现先钳 flyPos 本身
    // （状态连续、后续帧不残留地下），再 copy 到 cam.position；lookPt 由钳前 flyPos 算出 ⇒
    // 钳位只升相机、视线随位置变化（正确语义），lookAt 保持在钳位后。
    if (this.flyActive) {
      const cp = Math.cos(this.flyPitch);
      const dir = this.tmpLook.set(
        -Math.sin(this.flyYaw) * cp,
        Math.sin(this.flyPitch),
        -Math.cos(this.flyYaw) * cp
      );
      this.clampFlyToSurface(this.flyPos);
      cam.position.copy(this.flyPos);
      // V84 P2-A · lookPt 改由钳后 cam.position 算出：此前基于钳前 flyPos，钳位那帧视线
      // 被拉向地下（直接注入/beginFly 播种地下时第 0 帧 pitch 达 −82.69°）。钳后重算 ⇒
      // 视线方向恒等于 flyPitch，首帧即正常。稳态（无钳位）逐位不变。
      const lookPt = this.tmpOffset.copy(cam.position).add(dir);
      this.shake *= Math.exp(-dt / SHAKE_TAU);
      if (this.shake < 1e-4) this.shake = 0;
      // R162 · 飞航态不施加偏移，但保持 shakeAmp 跟随包络 ⇒ 退出飞航不残留满幅。
      this.shakeAmp += (this.shake - this.shakeAmp) * (1 - Math.exp(-dt / SHAKE_ATTACK_TAU));
      if (this.shakeAmp < 1e-4) this.shakeAmp = 0;
      // R164 · 飞航态不施加 FOV punch，但保持 fovBase/fovPunchAmp 跟随 ⇒ 退出飞航连续。
      this.fovBase += (pose.fov - this.fovBase) * Math.min(1, dt * 2);
      this.fovPunch *= Math.exp(-dt / FOV_PUNCH_TAU);
      if (this.fovPunch < 1e-4) this.fovPunch = 0;
      this.fovPunchAmp += (this.fovPunch - this.fovPunchAmp) * (1 - Math.exp(-dt / FOV_PUNCH_ATTACK_TAU));
      if (this.fovPunchAmp < 1e-4) this.fovPunchAmp = 0;
      cam.lookAt(lookPt);
      if (cam.near !== pose.near) {
        cam.near = pose.near;
        cam.updateProjectionMatrix();
      }
      const fov = cam.fov + (pose.fov - cam.fov) * Math.min(1, dt * 2);
      if (Math.abs(fov - cam.fov) > 0.001) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
      }
      return;
    }

    // 局部视角（hood/cabin*/side）偏移随车体朝向旋转（R4：车内系/机盖/侧拍取车身全姿态）
    const q = pose.local ? (bodyAttitude ? bodyQuat! : carQuat) : IDENT;
    const off = this.tmpOffset.copy(pose.offset).applyQuaternion(q);
    const look = this.tmpLook.copy(pose.look).applyQuaternion(q);
    // 车型视距微调（profile.cameraScale，默认 1）：只作用于**外部**机位的机位距离，
    // 车内机位不动 —— 眼点是装配给的实测坐标，缩放会把相机塞进座椅/台面里。
    if (this.viewScale !== 1 && !isInteriorMode(this.mode)) off.multiplyScalar(this.viewScale);

    // 自由视角覆盖层：第一人称（hood/cabin*）偏转视线方向；外部机位绕锚点环绕 + 缩放。
    // 叠加在既有阻尼机位系统之上，不改动任何原插值逻辑（每帧零分配）。
    if (this.userYaw !== 0 || this.userPitch !== 0 || this.userZoom !== 1) {
      if (isInteriorMode(this.mode) || this.mode === 'hood') {
        if (this.userYaw !== 0) look.applyAxisAngle(UP, this.userYaw);
        if (this.userPitch !== 0) {
          const right = this.tmpRight.copy(look).cross(UP).normalize();
          look.applyAxisAngle(right, -this.userPitch); // 上拖 = 抬视线
        }
      } else {
        const sph = this.tmpSph.setFromVector3(off);
        sph.theta += this.userYaw;
        sph.phi = clamp(sph.phi + this.userPitch, 0.2, Math.PI - 0.2); // 防过顶/穿地
        off.setFromSpherical(sph).multiplyScalar(this.userZoom);
      }
    }

    // 锚点**直接跟随**（perf-r14）：原实现 anchor.lerp(target, 1-exp(-dt*anchorK))
    // 在 anchorK=5 下形成 v/5 的稳态滞后（30 m/s → 6 m、55 m/s → 11 m），
    // 且滞后量随加速持续漂移 = 相机-车相对位移单向拉长（仿真实测 3s 内 3.0 m /
    // 满载 11 m）。这层二次阻尼没有任何构图收益（构图由 pose.offset 决定），
    // 却让「车距」变成速度的函数、并把任何 dt 抖动直接写进相对位移。
    // 改为刚性跟随：机位切换的平滑仍由下面的 offset/lookOffset 指数阻尼负责。
    this.anchor.copy(target);
    // R7 · chase 竖直低通（τ=0.12s）：只平滑相机位 y（见 chaseY 字段注释）；落位/大落差
    // （切机位、传送、>1.5m 阶跃）直接吸附，避免长距离追赶。非 chase 机位恒不触发。
    // R12 · 吸附阈值动态化：固定 1.5m 在高速滞空（Flugplatz 180km/h 落地 vy≈−14m/s）时
    //   会被低通稳态滞后 τ·|vy|≈1.7m>1.5 误触发 ⇒ 空中 1~2 次整帧下跳硬台阶。
    //   阈值改 max(1.5, τ·1.6·|vyEst|)：vyEst 由 anchor.y 上一帧差分（切机位后首帧
    //   lastAnchorY 久远 ⇒ vyEst 巨大 ⇒ 阈值放宽 ⇒ 吸附语义保留）。慢速落地
    //   （|vy|≤7.8m/s）阈值仍 1.5 逐位不变；180km/h → 2.69、220km/h → 3.17（滞后
    //   1.7/2.0m 均不再触发 snap，落地由低通 0.3s 自然下压 = 落地感）。
    let chaseYOff = 0;
    if (this.mode === 'chase') {
      // vyEst = min(单帧差分, EMA(0.3s))：持续缓降（飞坡滞空 vy≈−14 持续 0.9s ⇒ EMA
      // 收敛 −13.8 ⇒ 阈值 2.65 放宽不 snap）；单帧瞬移脉冲（R7 守卫的 0→5m 阶跃）
      // 被 EMA 抑制（300→16）⇒ 阈值 3.1 < gap 5 仍 snap —— 「>1.5m 阶跃吸附」语义保留。
      const vyInst = Number.isFinite(this.lastAnchorY) && dt > 0 ? (target.y - this.lastAnchorY) / dt : 0;
      this.vyEstEma = Number.isFinite(this.vyEstEma)
        ? this.vyEstEma + (vyInst - this.vyEstEma) * (1 - Math.exp(-dt / 0.3))
        : vyInst;
      const vyEst = Math.min(Math.abs(vyInst), Math.abs(this.vyEstEma));
      const snapTh = Math.max(1.5, vyEst * 0.12 * 1.6);
      if (this.snapPose || !Number.isFinite(this.chaseY) || Math.abs(target.y - this.chaseY) > snapTh) {
        this.chaseY = target.y;
      } else {
        this.chaseY += (target.y - this.chaseY) * (1 - Math.exp(-dt / 0.12));
      }
      chaseYOff = this.chaseY - this.anchor.y;
    } else {
      this.chaseY = NaN;
      this.vyEstEma = NaN;
    }
    this.lastAnchorY = target.y;
    // 指数阻尼 → 模式切换约 0.4~0.6s 内收敛，不瞬跳；
    // 涉内机位切换（snapPose）例外：s=1 直接落位，不穿越车体（见字段注释）。
    const s = this.snapPose ? 1 : 1 - Math.exp(-dt * pose.k);
    this.snapPose = false;
    this.offset.lerp(off, s);
    this.lookOffset.lerp(look, Math.min(1, s * 1.5));
    cam.position.copy(this.anchor).add(this.offset);
    cam.position.y += chaseYOff;
    // R65 · 照片模式方向键平移：把相机与其注视点一起平移 panOffset ⇒ 场景自由移动
    //   （控相机不控车，车由 FreeDrive.photoMode 冻结）。加在 anchor+offset 之后、
    //   lookAt 之前 ⇒ 平移不旋转视线；free 机位边界钳位在其后仍生效（pan 后再钳）。
    if (this.panOffset.x !== 0 || this.panOffset.y !== 0 || this.panOffset.z !== 0) {
      cam.position.add(this.panOffset);
    }
    this.shake *= Math.exp(-dt / SHAKE_TAU);
    if (this.shake < 1e-4) this.shake = 0;
    // R162 · 攻击斜坡：施加幅度以 SHAKE_ATTACK_TAU 向包络收敛（撞帧不从 0 瞬跳满幅）。
    // 只作用于施加幅度，包络（shake）/取大/衰减语义不动。
    this.shakeAmp += (this.shake - this.shakeAmp) * (1 - Math.exp(-dt / SHAKE_ATTACK_TAU));
    if (this.shakeAmp < 1e-4) this.shakeAmp = 0;
    if (this.shakeAmp > 0) {
      // R110 · 频率降 + 高频项缩幅 + 总幅值减半：主频 23.3→9.0、41.7→17.0、
      // 29.1→10.5、47.9→19.0（≈1.4~3.0Hz，避开被读作僵硬的高频区）；
      // 系数 0.6/0.4 → 0.72/0.28（低主频占比）；总幅值 ×0.5。
      // 配合 SHAKE_MAX=0.45 ⇒ max 抖幅 ≈0.45×0.5=0.225m（旧 0.4m 更柔）。
      const t = this.time;
      const sh = this.shakeAmp;
      cam.position.x += sh * (Math.sin(t * 9.0) * 0.72 + Math.sin(t * 17.0 + 1.3) * 0.28) * 0.5;
      cam.position.y += sh * (Math.sin(t * 10.5 + 0.7) * 0.72 + Math.sin(t * 19.0 + 2.1) * 0.28) * 0.5;
    }
    // V76 · 避穿地保险钳位（P0）：只改 y，施加在 shake 之后、lookAt 之前 ⇒ 平移/抖动脉冲
    //   不旋转视线；默认姿态最低离地 0.780m ⇒ 恒不触发、构图零变化。
    //   free-fly 早退分支（:592）不调用 —— 飞航态自由。
    cam.position.y = clampCameraAboveGround(cam.position.y, this.anchor.y);
    // V81 P1-A · orbit/free 以相机自身表面为参考（audit1：orbit 12m 拖拽钻地 ~10m；
    //   锚点参考不够，改按相机 (s,lat) 处 surfaceHeight 钳 y）。只影响 orbit/free 用户
    //   拖拽到 phi 上限的通道 + V83 P0 起 free 飞航态也纳入（flyActive 分支钳 flyPos），
    //   默认机位恒不触发、构图零变化。
    // R12 · orbit 钳位余量 0.4→1.1（多视角调研核算：侧下坡/内板把相机 y 钳到 surface+0.4
    //   时视线低于护栏梁顶 ~1m ⇒ 视线被梁截断挡车；抬到梁顶+0.1 余量。护栏梁顶 = 柱顶
    //   1.0m，见 guardrail.ts RAIL_HEIGHT）。free 保持 0.4（飞航态贴地玩法不顶起）。
    //   默认平地机位 y=anchor+1.5 恒不触发、构图零变化。
    if (this.mode === 'orbit') {
      this.clampCamToSurfaceAt(1.1);
    } else if (this.mode === 'free') {
      this.clampCamToSurfaceAt();
    }
    // R7 · side 机位同样以相机自身 (s,lat) 表面钳 y：side 偏移 4.6m 随车身 20.5° 侧倾
    // 旋转（Karussell 内板）或车贴护栏时相机可越到路面/护栏外低地以下，旧式只有相对
    // 锚点的 +0.4m 钳位 ⇒ 相机贴地/入地、构图被整体顶起跳变。默认机位不触发、构图零变化。
    // R10 · side 加横向护栏避让（lateralClamp 9.5 < 护栏内缘 9.907）：车 lat≈+6 时固定
    //   +4.6m 偏移把相机推到 lat≈10.6+（护栏外），视野被护栏/边坡挡住；拉回 9.5 保持
    //   相机-车距离 3.2~5.2m、相对路面抬升与 s 不变。默认路面 |lat_cam|≈4.6 ⇒ 不触发。
    if (this.mode === 'side') {
      this.clampCamToSurfaceAt(CAM_MIN_CLEARANCE, 60, 9.5);
    }
    // R10 · hood 兜底表面钳位（余量 0.3m）：hood 随车身姿态（bodyQuat），坡顶飞坡/陡坎
    //   时车头上翘可让机盖相机短暂低于地形；正常姿态机盖高 ~1.45m ≫ 0.3 ⇒ 恒不触发。
    if (this.mode === 'hood') {
      this.clampCamToSurfaceAt(0.3, 60);
    }
    /* R9 · chase/crash 以相机自身 (s,lat) 表面钳 y（余量 0.6m）：Karussell 内板 20.5° 横坡上
     *   chase 机位落点（车后 8.2m + 外偏 1.6m）处路面比车高 Δlat·sin20.5° ≈ 0.8–1.4m，而相机
     *   只抬世界 +2.2m ⇒ 坡面楔入视线遮住下半车（R8 残留 ext_kar_inner_chase）。默认平地/
     *   缓坡机位 y≈锚点+2.2m ≫ 表面+0.6m ⇒ 恒不触发、构图逐位不变。 */
    if (this.mode === 'chase' || this.mode === 'crash') {
      this.clampCamToSurfaceAt(0.6, 60);
    }
    // R4 · 车身姿态机位：相机 up 随车身（roll 一起倾）⇒ 视角与路面横倾对齐、座舱内壁不遮镜头
    if (bodyAttitude) this.tmpUp.set(0, 1, 0).applyQuaternion(bodyQuat!);
    else this.tmpUp.set(0, 1, 0);
    cam.up.copy(this.tmpUp);
    cam.lookAt(
      this.anchor.x + this.lookOffset.x + this.panOffset.x,
      this.anchor.y + this.lookOffset.y + this.panOffset.y,
      this.anchor.z + this.lookOffset.z + this.panOffset.z
    );
    cam.up.set(0, 1, 0);
    // cabin 系 near 由 R71 提到 0.1（CABIN_NEAR，根治方向盘黑帧）；其余模式维持 0.1
    if (cam.near !== pose.near) {
      cam.near = pose.near;
      cam.updateProjectionMatrix();
    }
    // R164 · 撞击 FOV punch：FOV 用独立基线 fovBase 收敛（punch 不污染 lerp 状态，
    // 防「lerp 回拉 + 再叠加」二次膨胀），撞击时在基线叠加瞬时冲击 fovPunchAmp；
    // punch→0 ⇒ cam.fov→fovBase→pose.fov（空闲行为与旧逐位一致）。
    this.fovBase += (pose.fov - this.fovBase) * Math.min(1, dt * 2);
    this.fovPunch *= Math.exp(-dt / FOV_PUNCH_TAU);
    if (this.fovPunch < 1e-4) this.fovPunch = 0;
    this.fovPunchAmp += (this.fovPunch - this.fovPunchAmp) * (1 - Math.exp(-dt / FOV_PUNCH_ATTACK_TAU));
    if (this.fovPunchAmp < 1e-4) this.fovPunchAmp = 0;
    const fovFinal = this.fovBase + this.fovPunchAmp;
    if (Math.abs(fovFinal - cam.fov) > 0.001) {
      cam.fov = fovFinal;
      cam.updateProjectionMatrix();
    }
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
