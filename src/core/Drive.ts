/**
 * 纽北自由驾驶 · 玩家驾驶模型（自行车模型 + 摩擦圆 + 手刹漂移）
 *
 * 手感来源：旧仓 config/physics.ts 的 VEHICLE/DRIVE/BRAKE 与 core/FreeDrive.ts 的
 * 「灵魂 12」（maxYawRate 0.9 / refSpeedMs 5.5 / tyreMu 0.92 / driftGripFloor 0.32 /
 * aligningStiffness 9200 / gripDecayTau 0.22 / gripRecoverTau 0.45 / 转向随速收窄 18→60km/h）。
 * 差别只在「往哪儿开」：本模型跑 20.83km 的纽北中心线，用 `track.locate` 把世界位姿
 * 折算成沿路坐标 s / lateral，并据此做路面高程、横倾、路肩与护栏。
 *
 * 坐标约定（与 track/nordschleife.ts 严格一致）：
 *   世界 y 上；车头 +Z 的模型经 body.rotY(π) + root.rotY(heading+π) 摆到 heading 方向；
 *   前向 f = (sin h, cos h)，h 增大 = 向左转（左舵车头朝 +Z 时 +X 在左）。
 *   `steer` 正 = 左（与 CarLike.setSteer 视觉口径一致），`yawRate` 正 = 左转。
 *
 * 纯状态（无 three / 无 DOM / 无 Game 依赖）—— 全部渲染/音效副作用经回调上抛，
 * 保证 Node 里可直接步进复算（D2 圈速与回归测试同一入口）。
 */
import { BRAKE, DRIVE as DRIVE_POWER, GRAVITY, MS_TO_KMH, SHOULDER, TIRE, VEHICLE } from '../config/physics';
import { getTrack, startLineS } from '../track/nordschleife';
import { CAR_HALF_LENGTH, CAR_HALF_WIDTH_MAX, gravelOuter, RAIL_CLEARANCE, railInnerAt, railLimitAt } from '../track/guardrail';
import { surfaceHeight, gripAt } from '../track/surface';
import { nextCornerAt } from '../track/cornerData';
import { clamp, damp } from '../util/math';
import { FREE_BODY_IMPACT_OSC, FREE_BODY_ROAD_VIB } from '../config/freeBodyFeel';

/** V52：轮距半宽 m（manifest.hubs world |x| 实测 0.850/0.870/0.865/0.888，取 ~0.87）。
 *  用于按**左右轮迹**路面高程定车身高度/侧倾（AC 式路缘「顶一下」拟真）。 */
const HALF_TRACK_M = 0.87;

/* ── R4 · 气动下压力 / 落地刮擦（GT3 飞坡拟真）──────────────────────────────
 * ① 下压：GT3 前/尾翼 + 扩散器在高速产生 ~1–1.5 倍自重的下压力，垂向动力学上等效为
 *    额外向下加速度 `a_down = DOWNFORCE_ACCEL_K · v²`（只进**垂向**自由落体/离地判据，
 *    不进摩擦圆、不进纵向/横向标定 ⇒ 0-100、100-0、0.90g 稳态横向逐位不变）。
 *    取值：200 km/h (55.6 m/s) ⇒ ≈10 m/s²（≈1g），140 km/h ⇒ ≈4 m/s²。
 *    作用：①压制「过坡顶轻点一下上升速度就悬空 1.5s」的夸张跳台（真实 GT3 在
 *    Flugplatz/Schwedenkreuz 只轻微离地 0.2~0.5s）；②缩短滞空时间、落地更实。
 * ② 落地刮擦：触地瞬间轮胎/悬挂/底板吸收垂向动能，纵向速度按撞击垂向速度线性损失
 *    0~6%（2 m/s 以下不损失，12 m/s 封顶 6%），读作「硬着地掉速」。 */
const DOWNFORCE_ACCEL_K = 0.0032;
/** 下压力只在真实腾空 ≥0.15s 后介入（滤掉路肩/路缘高频微跳，保既有路肩标定逐位不变） */
const DOWNFORCE_MIN_AIR = 0.15;
const LAND_SCRUB_PER_MS = 0.005;
const LAND_SCRUB_MAX = 0.06;
/** 仅腾空 ≥0.12s 的落地计刮擦（滤掉路肩/路缘高频微跳，防连续微落地把车拖死） */
const LAND_SCRUB_MIN_AIR = 0.12;
/** R17 · 减震不对称冲击期时长 s（落地/压石条注入帧起；覆盖 ζ_comp 快吸 + ζ_reb 首个回摆，
 *  ω=8.5 下完整衰减 ~3/(ζω)≈0.8s，0.35s 只覆盖最不自然的初始阶段，余段回常态单值 ζ） */
const SUSP_SHOCK_S = 0.35;
/** R17 · kerb hop 注入冷却 s（离散「咚-咚」节律下限；120fps/60fps 皆至多 ~7Hz 冲击） */
const KERB_HOP_COOLDOWN_S = 0.15;
/* ── R8 · 上坡纵坡跟随速度不算「上抛」──（GT3 极端工况：上坡压路肩不再被弹飞）───────
 * 现象（R8 实测 s=12700，13% 上坡 100km/h 4° 斜压路缘）：上坡贴地时 step7 把垂直速度
 *   vy := vGround（≈ v·grade ≈ 3.5 m/s，正常的纵坡跟随）；横向跨到路缘落肩（8.4→8.85
 *   下降 0.17m）时 surfaceY 一帧下降 ⇒ 进「表面下降」分支时旧判据 `this.vy > 0.02` 成立
 *   ⇒ 车被误判腾空并带着 3.5 m/s 的「纵坡动量」上抛（实测 air=1、yaw×0.2、落地刮擦）。
 * 规则：判腾空时扣掉纵坡跟随分量 `gradeKick = 1.15·max(0, v·grade)`（grade=f.grade 上坡为正），
 *   只有「超出纵坡的向上速度」> 0.02 才算上抛。平路/下坡 gradeKick=0 ⇒ 原行为逐位不变
 *   （H 救车、V57 载荷转移、Pflanzgarten 飞坡全部不动）；上坡大坡段压路肩不再被纵坡动量弹飞。 */


/* ── V54 路面激励振动（AC 式「砾石/路缘颠簸」）──────────────────────────────
 * 确定性正弦和（弧长 s 采样，固定频率可预测）→ 纯函数，可直接测；零改路径物理，
 * 只叠视觉姿态。⚠ 不能走 rollTarget：常态悬挂二阶 ω=8.5（R156）会把 ~15Hz 高频滤掉，
 * 必须注入在 stepSuspension 输出之后（step 9 末尾，与 R126 撞墙晃动同层独立叠加）。
 * 频率 ∝ 车速（AC 式：越快颠簸越密）；正弦和近似宽频嗡嗡（非纯音）。 */
const VIB_W1 = Math.PI * 2 * FREE_BODY_ROAD_VIB.freq1; // rad/m → 13.3m/s≈12Hz
const VIB_W2 = Math.PI * 2 * FREE_BODY_ROAD_VIB.freq2; // ≈20Hz
const VIB_W3 = Math.PI * 2 * FREE_BODY_ROAD_VIB.freq3; // ≈28Hz
/** 路面激励振动（纯函数 of 弧长/横向/车速）。返回叠加到 st.roll/st.pitch 的视觉增量。 */
export function roadVibFor(s: number, latAbs: number, speedKmh: number): { roll: number; pitch: number } {
  const V = FREE_BODY_ROAD_VIB;
  // 表面粗糙度包络：路缘带（7.5→8.8，硬而规则，权重 0.7）+ 砾石带（8.8→9.8，松散满幅）
  const kerbK = latAbs >= 7.5 && latAbs < 8.8 ? clamp((latAbs - 7.5) / (V.kerbFullLat - 7.5), 0, 1) * V.kerbWeight : 0;
  // R13 · 8.8m 悬挂连续性：旧式路缘 8.8⁻ roughK=0.70 → 砾石 8.8⁺=0（振动 1.02° 瞬时消失），
  //   砾石起点接 kerbWeight 再线性爬到 1.0（gravelFullLat 9.8 锚点仍 1.0、路缘 7.5~8.8 逐位不变）。
  const gravelK =
    latAbs >= 8.8
      ? V.kerbWeight + (1 - V.kerbWeight) * clamp((latAbs - 8.8) / (V.gravelFullLat - 8.8), 0, 1)
      : 0;
  const roughK = Math.max(kerbK, gravelK);
  const vK = clamp(speedKmh / V.speedRefKmh, 0, 1); // 0→~50km/h 线性到满；静止无
  const env = roughK * vK;
  if (env < 1e-4) return { roll: 0, pitch: 0 };
  // 三频正弦和（非整倍数 ⇒ 不共拍，宽频嗡嗡感；±1 峰值包络）
  const roll =
    (Math.sin(s * VIB_W1) * 0.5 + Math.sin(s * VIB_W2 + 1.3) * 0.3 + Math.sin(s * VIB_W3 + 2.1) * 0.2) *
    V.rollAmp * env;
  const pitch =
    (Math.sin(s * VIB_W1 * 0.87 + 0.7) * 0.5 + Math.sin(s * VIB_W2 * 0.83 + 3.9) * 0.3 + Math.sin(s * VIB_W3 * 0.81 + 5.2) * 0.2) *
    V.pitchAmp * env;
  return { roll, pitch };
}

/**
 * V101 · 前后轴路面弦俯仰（P0 车穿模道路修复 · 鼻尾 crest 下沉）· 车长臂 + 轮迹平均端点。
 *
 * 背景（V89 遗留项 2c）：车是刚性体，原俯仰目标 = `atan(f.grade)`（**仅取中心线坡度**，
 * Drive step9 pitchTarget）。凹段（dip）路面弯上来、凸段（crest）路面弯下去，鼻尾
 * （车长 5.495m/2=2.7475m）相对中心线弦向错位 ⇒ 鼻尾穿地/悬浮伪影。
 * 本函数沿**车 heading** 前/后 **CAR_HALF_LENGTH**（真实鼻尾 2.7475m，非 wb/2=1.715m
 * 轴距臂）处取左右轮迹平均表面高度（同 step7 HALF_TRACK_M 口径），
 * 弦角 = atan2(hF − hR, CAR_HALF_LENGTH*2)（车长真源 5.495m）—— 让车身沿**前后鼻尾端点**
 * 路面弦对齐。
 *
 * ⚠ V101 归因订正（外审 2×2 口径矩阵独立复算，88,800 采样点 × 14 组合）：
 *     弦角 \ 端点高       单点(V100口径)     轮迹平均(V101口径)
 *     生产旧(wb/2臂)      0.101485           0.048774
 *     本函数(车长臂)      0.147598⚠          0.029946
 *     解析最优(下界)      0.065748           0.028972
 *     收益分解：只改端点(单点→轮迹平均,弦角不变) −0.052711m / 73.7%；
 *       只改臂长(wb/2→车长臂,端点不变) −0.018828m / 26.3%；
 *       合计 0.101485→0.029946。⇒「真相是臂长选错」只对 26.3%，收益大头是端点口径统一；
 *       且下界随端点口径变(0.0657 vs 0.0290,差 2.27 倍)。
 *     ⚠ 只改臂长不改端点口径(0.147598)比 V100 原始还差 45% ⇒ 两个改动必须同批做。
 *     V100 的 1.513 与 V101 的 1.038 各自口径内成立，不可混比。
 *   ⚠ 弦角差平滑（主理人 P0 裁决复核确认）：车长臂 vs 生产旧 wb/2 臂的弦角差，正常档
 *     （hOff≤0.3）max **0.81°** / mean 0.44°，极端甩尾（hOff=0.6）max **1.66°**，随 s/hOff
 *     平滑无跳变（surfaceHeight 连续 ⇒ 弦角连续）⇒ **无需额外平滑处理**（视觉俯仰无阶跃）。
 *   ⚠ 口径限定：上面数值全部是「端点水平位移一阶近似（s ± arm·cos、lat ± arm·sin，非 closestS
 *   精确投影）+ 端点高（单点或左右轮迹平均）」，曲率残差 <0.15 口径（与 railCurveMargin 同量级）；
 *   不同臂长/端点口径的 maxPen **不可混比**（如旧回归日志「0.0488m@hOff=0.15」是 wb/2 臂·
 *   单点口径，本函数新口径下 hOff=0.15 实测 ~0.029m）。
 *
 * ⚠ 只作视觉俯仰目标（step9 pitchTarget），**零改** st.y/vy/airborne（step7 垂直动力学）、
 *   摩擦圆/灵魂12/1.1g/路缘破坏/飞坡状态机/rollTarget —— 纯姿态，路径物理全不动。
 * ⚠ V102 已清理 wheelbaseM 死形参（V101 起该参数被 `void wheelbaseM` 显式忽略，接口谎言；
 *   V102 删除，行为零变——函数体一律 CAR_HALF_LENGTH）。heading 与路切线夹角 headingOffset
 *   钳 ±0.6（同 rail OBB 口径）。
 * 纯函数（无 three / 无 DOM），Node 可复算（测试探针同口径）。
 */
export function chordPitchFor(s: number, lateral: number, headingOffset: number): number {
  // V101 · 车长臂（真实鼻尾 CAR_HALF_LENGTH=2.7475m；原 wb/2=1.715m 轴距臂是生产臂长选错，
  //   弦角离物理最优差 51%（prod/下界 1.691），车长臂后 carLen/下界 1.038 达标）。
  // V102 · 已删 wheelbaseM 死形参（V101 起被 `void wheelbaseM` 显式忽略，接口谎言），
  //   函数体一律用 CAR_HALF_LENGTH 臂长，行为零变。
  const half = CAR_HALF_LENGTH;
  const c = Math.cos(headingOffset);
  const q = Math.sin(headingOffset);
  // 前/后端沿车 heading 投影到路坐标（s 沿切线、lat 沿右向）
  const sF = s + half * c;
  const sR = s - half * c;
  const latF = lateral + half * q;
  const latR = lateral - half * q;
  // 左右轮迹平均（同 step7 的 HALF_TRACK_M 口径 ⇒ 与车身贴地 surfaceY 同源）
  const hF = 0.5 * (surfaceHeight(sF, latF - HALF_TRACK_M) + surfaceHeight(sF, latF + HALF_TRACK_M));
  const hR = 0.5 * (surfaceHeight(sR, latR - HALF_TRACK_M) + surfaceHeight(sR, latR + HALF_TRACK_M));
  // 弦角分母 = 车长真源（前后鼻尾端水平距 5.495m）
  return Math.atan2(hF - hR, CAR_HALF_LENGTH * 2);
}

/* ══ 标定表（集中一处，便于复算） ══════════════════════════════════════════ */
export const DRIVE_MODEL = {
  /** 计算质量（VEHICLE.totalMassKg 同源） */
  massKg: VEHICLE.totalMassKg,
  /** 双电机总功率 W */
  powerW: DRIVE_POWER.powerTotalKw * 1000,
  /** 传动效率 */
  driveEfficiency: VEHICLE.driveEfficiency,
  /** 风阻/滚阻 */
  dragCd: VEHICLE.dragCd,
  frontalAreaM2: VEHICLE.frontalAreaM2,
  airDensity: VEHICLE.airDensity,
  rollCrr: VEHICLE.rollResistCrr,
  /** 轴距 */
  wheelbaseM: VEHICLE.wheelbaseM,
  /** 轮胎附着系数（摩擦圆半径 = μ·g） */
  tyreMu: 0.92,
  /** 最大偏航角速度 rad/s（低速满舵上限） */
  maxYawRate: 0.9,
  /** 转向效能参考速度 m/s（低于此不因速度削弱转角） */
  refSpeedMs: 5.5,
  /** 低速最大前轮转角 rad（34°） */
  steerLowRad: (34 * Math.PI) / 180,
  /**
   * 高速最大前轮转角 rad —— D2 手感校准：6°(0.1047) → **0.48 rad（27.5°）**。
   * 旧仓 FREE 表口径：满舵转动量随速收窄的是**响应**，不是把方向盘变成微调旋钮；
   * 6° 在 120km/h 只剩 0.1rad，转向像「坏了的助力」。0.48 配合下面 60km/h 的收窄
   * 上限，高速真正的限幅来自摩擦圆（gripLat / v），不是转角表（见文件头第 3 步）。
   */
  steerHighRad: 0.48,
  /** 转角收窄区间（km/h）：18 → 60（旧仓 FREE 表；120 时仍按满收窄值 0.48 处理） */
  steerLowKmh: 18,
  steerHighKmh: 60,
  /** 转向输入一阶时间常数（低速/高速）
   *  V2 手感微调：steerTauHigh 0.14 → **0.134**（−4.3%，±5% 内）——高速转向略更利落，
   *  减轻「120km/h 打舵等半拍」的肉感；低速 steerTauLow 0.07 不动（低速已够跟手）。 */
  steerTauLow: 0.07,
  steerTauHigh: 0.134,
  /** caster 自回正：回正方向 τ 比率 */
  steerReturnRatio: 0.7,
  /**
   * 横摆响应一阶滞后 s —— D2：0.22 → **0.07**。
   * 0.22 是「打舵后要等 ~0.7s 车头才转」的橡皮感；涡扇电车该跟手。
   * 高频抖动由转向输入自身的一阶 τ（0.07/0.14）+ 摩擦圆钳制兜住，不靠这里。
   */
  yawResponseTau: 0.07,
  /** R18 · 油门一阶滞后时间常数 s（踩下：电子节气门 + 涡轮增压建立，真实车辆非瞬时满扭矩；
   *  松开：ECU 断油回位远快于建立，故 τ_release 更短；刹车优先直接切断，保住 100-0 制动基线） */
  throttleTau: 0.1,
  throttleReleaseTau: 0.02,
  /** H2 飞坡空中转向削弱系数：腾空（airborne）时轮胎离地、无侧向抓地 ⇒ 横摆权威降到
   *  0.2×（保留角动量，由下方 damp 一阶滞后提供惯性 → 落地平滑恢复）。
   *  只削 yawTarget，**不动**地面抓地/摩擦圆/灵魂 12 数值（地面 airborne=false ⇒ 恒 1）。 */
  airborneYawFactor: 0.2,
  /** 手刹后轴抓地下限 */
  driftGripFloor: 0.32,
  /** 后轴抓地衰减/恢复时间常数 */
  gripDecayTau: 0.22,
  gripRecoverTau: 0.45,
  /** 手刹减速度 m/s²（受摩擦圆钳制） */
  handbrakeDecel: 9,
  /**
   * R20 · 手刹真实化（后轴抱死 ≠ 全车满刹）：手刹只锁后轴 ⇒ 减速度上限 = 后轴载荷占比 ×
   * 滑动附着 μ（mu 已含路面/路肩/胎温），并沿车头方向投影 cos(slip)（车尾横甩时后轮滑动方向
   * 偏斜、纵向制动分量下降 ⇒ 漂移中保速）。旧式固定 9 m/s²（0.92g 全车满刹）低速/砾石/漂移
   * 均不合物量；handbrakeDecel 9 仍作硬上限键保留。
   */
  handbrakeRearLoadFrac: 0.45,
  /**
   * R20 · 飘移轮胎侧滑阻尼（用户：飘移轮胎阻尼过小）：侧滑角越大橡胶横向刮擦耗散越强。
   * slipScrubK × μ·g × smoothStep(|sin(slip)|, 0.04, 0.25)（≈0.3g @30° 满量级）；
   * 只在明显侧滑区生效，正常驾驶 |sin(slip)|≤0.04 ⇒ 恒 0（制动/加速/转弯半径逐位不变）。
   */
  slipScrubK: 0.35,
  slipScrubStart: 0.04,
  slipScrubFull: 0.25,
  /**
   * R20 · 飘移轮胎自回正横摆阻尼：车头受后轴侧向力回摆向速度方向（yawTarget += K·rearGrip²·slip，
   * 随后被 yaw 上限 cap 钳制）。只在 |slip|>0.08 渐入且低速渐出（<30km/h）；乘 rearGrip²：
   * 手刹锁后轴(0.32)时 ≈0.10 倍几乎不干预甩尾、松手刹抓地恢复后（0.8²=0.64）强回正不突然咬合。
   */
  slipAlignYawK: 1.6,
  slipAlignStart: 0.08,
  slipAlignFull: 0.3,
  /** 电子限速 240 km/h（VEHICLE.maxSpeedKmh=240，R16 · 注释与常量对齐，旧写 200 为笔误） */
  maxSpeedMs: VEHICLE.maxSpeedKmh / MS_TO_KMH,
  /** 倒车限速 50 km/h（V73 用户指令「R 档后退速度限制为 50」；倒车也按电子限速口径钳制） */
  reverseMaxMs: 50 / MS_TO_KMH,
  /** 倒车驱动力（恒值 m/s²；V73 提高到 2.5 使 50km/h 倒车可达且不拖沓） */
  reverseAccelMs2: 2.5,
  /** ABS 制动减速度 1.1g（与 BRAKE.absMaxDecel 同源） */
  brakeDecelMs2: BRAKE.absMaxDecel,
  /**
   * 驱动极限（轮胎附着 × 0.82 稳定裕度）。
   * V71 加速增强：**0.82 → 0.85**（起步牵引 0.75g→0.78g，V800 提速）。
   * 仍 < 附着极限 μ·g=0.92g（0.88 裕度），不突破摩擦圆；只影响驱动纵向力上限，
   * 制动（1.1g ABS 独立于 driveLimit）与摩擦圆/灵魂12 零改。
   * R7/DING 各自显式覆盖 driveLimitN（0.82 不变），仅 V800 基线生效。
   */
  driveLimitN: 0.92 * GRAVITY * VEHICLE.totalMassKg * 0.85,
  /** 视觉侧倾上限 rad（3.5°，仅「横向 g」分量；另叠加路面横倾） */
  rollMaxRad: (3.5 * Math.PI) / 180,
  /** 视觉俯仰上限 rad（2.0°，仅「纵向 g」分量；另叠加路面坡度） */
  pitchMaxRad: (2.0 * Math.PI) / 180,
  /** 侧倾灵敏度：横向加速度参考值 m/s²（R157 重标定 6.0） */
  rollRefMs2: 6.0,
  /** 俯仰灵敏度（R156：pitchMaxRad / 7.756） */
  pitchRefMs2: 7.756,
  /**
   * V73 底盘（重心高度）侧倾增益 ——「轿车底盘物理改低」。
   * 轿车（R7/Ding）重心低 ⇒ 同等横向 g 下车身侧倾更小（更贴地/更稳）。1.0 = V800 MPV
   * 基线；R7/Ding 覆盖 <1。**只缩视觉侧倾（suspensionTarget 的 roll 分量），零改摩擦圆/
   * 抓地/横摆/纵向 1.1g** —— 纯姿态特性，回归不敏感（roll 只进视觉 st.roll）。
   */
  rollGain: 1.0,
  /**
   * V73 漂移细化：速度渐进甩尾增益（0 = 速度无关，沿用旧值）。高速手刹甩尾更「转」、
   * 低速手刹掉头更温和 —— 真实漂移的转速随速感。0.25 ⇒ 120km/h 手刹 yaw 增益 +25%。
   * ⚠ 只加 cap（driftYawBoost），仍被 maxYawRate 钳，摩擦圆/灵魂12 零改。
   */
  driftSpeedGain: 0.25,
  /** V73 漂移细化：甩尾（slip 高）时后轴抓地恢复变慢系数（0 = 无）。0.4 ⇒ 满 slip
   * 恢复 τ 0.45→0.63（车保持甩尾姿态稍久，滑移更可控渐进回稳），slip 衰减后恢复原速。 */
  slipRecoverSlowK: 0.4,
  /** 二阶悬挂（R156：ω=8.5 / ζ=0.45） */
  susOmega: 8.5,
  susZeta: 0.45,
  /**
   * R17 · 冲击期减震**压缩/回弹不对称**（真实筒特性：压缩 ζ≈0.35「快吸」、回弹 ζ≈0.7
   * 「慢放」，0.45 为二者均值 ⇒ 常态逐位沿用旧值）。只在冲击期（suspShockTimer>0：
   * 落地/压石条帧起 0.35s）按相位 `vel·(target−body)>0`（压缩）取 ζ_comp，否则 ζ_reb。
   * 常态（timer≤0）仍单值 susZeta ⇒ 既有全部标定/契约零改动。
   */
  susZetaComp: 0.35,
  susZetaReb: 0.7,
  /**
   * R17 · kerb hop（压路缘石条的低频体感）：前后轮**时序**压上/离开 0.15m 石条
   * （KERB_LIP）时鼻尾弦角帧间突变速率 ⇒ landPitchKick 一次点头 + R126 撞墙晃动通道
   * 小注入。旧实现只有 12/20/28Hz 常频 roadVibFor 高频嗡嗡 + 准静态 surfTilt（ω=8.5
   * 滤成平滑侧倾），缺「咚-咚」离散冲击。
   * 标定依据：kerb 分段段长 ~1.5m、横越 ~0.019s（40m/s）⇒ 弦角率尖峰 0.5~2 rad/s；
   * 普通纵坡弦角率 ≈0.012 rad/s（3% 坡/100m 波长 × 40m/s），阈值余量 ~33×。
   */
  /** 弦角速率触发阈值 rad/s（rate 尖峰 0.5~2，普通坡 0.012 ⇒ 余量 30×+） */
  kerbHopRateMin: 0.4,
  /** 点头增益 rad per (rad/s)：rate 1.4 → kick 0.049 rad ≈2.8°（可感点头，钳 ±0.1） */
  kerbHopK: 0.035,
  /** 触发横向带 |lat|（kerb 内缘 7.0 − 车半宽余量：车心 6.0 时右轮已近石条） */
  kerbHopLatMin: 6.0,
  /** R126 晃动通道换算系数：等效前端点竖直冲击速度 = chordRate × CAR_HALF_LENGTH，
   *  × pitchGain 换角速度，×0.35 收敛（与撞墙 gain 同源不同例，防连续段叠加过猛） */
  kerbHopOscK: 0.35,
  /** 最终姿态限位（含路面坡度/横倾） */
  rollLimitRad: 0.16,
  pitchLimitRad: 0.2,
  /** 路肩抓地衰减（|lateral| > 8.4） */
  shoulderGrip: 0.86,
  /**
   * V80 后轴路肩松散面抓地目标（GT3 极端工况拟真）：压土路肩（|lateral|>8.4）时
   * 后轴抓地目标降到 **0.96** —— 读作「上车肩车尾发飘」：后轴先于前轴失去附着。
   * V82 · 深度渐变：**平台 [8.4,9.6] 恒 0.96**（F(c)/I 块在 9.5 采样处逐位不变），
   * **(9.6,10.1] 线性渐降至 0.90**（深砾石带更松散，GT3 压到护栏前真正脱附；V103 由 0.93 加深）。
   * ⚠ 0.96 为「保持既有 A-H 契约全绿」的最小值：保守初值 0.93 / 回调 0.95 会把
   *    F(c) 镜像恒 0 契约（coast +9.5 vs −9.5 差 <0.0005）推过阈值（0.93→1.1e-3、
   *    0.95→8.2e-4；root：rearGrip→slip 与镜像反号的 kerbAsymYaw 相互作用）。
   *   V82 分段保「9.5 处 = 0.96 ≥ 0.95」锁定决策（禁回线性 0.98@8.4→0.93@10.1，
   *   那会在 9.5 处 ≈0.948 < 0.95 破坏 F(c)），只把渐降段压在 (9.6,10.1] 深砾石带。
   * **不改** shoulderFactor/μ、shoulderDragDecel、后轴恢复 τ（gripRecoverTau 系）
   * ⇒ 摩擦圆 / 灵魂 12 / 路缘破坏 / 纵向 1.1g 铁律逐位不变。离开路肩后由 damp 拉回 1（I-3）。
   */
  shoulderRearGrip: 0.96,
  /** V82 深砾石带后轴抓地下限（护栏前 |lateral|=10.1 处，见 shoulderRearGripAt） */
  shoulderRearGripDeep: 0.90,
  /** V82 渐降段起点（>此值才开始从 0.96 下降；F(c)/I 块采样 9.5 < 9.6 ⇒ 逐位不变） */
  shoulderRearGripDeepLat: 9.6,
  /** V82 渐降段终点（护栏极限，|lateral|≥此值 = 下限 0.90；V103 由 0.93 加深） */
  shoulderRearGripDeepEnd: 10.1,
  /**
   * V21 砾石抓地下限（护栏前 |lateral|=10.1）：8.4→0.86 线性渐降至 10.1→0.62。
   * V71 路肩路感增强：**0.72 → 0.62**（砾石带附着更弱，「跑出路面真正打滑」更拟真）。
   * ⚠ 只作用于横向可用抓地（μ 乘子），**不改纵向制动 1.1g 上限**（longAvail 用
   * brakeDecelMs2 独立于 gripLat）⇒ 摩擦圆/总减速 ≤1.1g 单调契约零破坏。
   */
  gravelGripFloor: 0.62,
  /** 护栏碰撞横向极限：护栏梁在 ±11.2（Track.ts），车身半宽 ~1.0（V800 2.006m）
   *  ⇒ clamp = railOffset − halfWidth − 0.1 余量 = 10.1，车身外缘 11.1 < 11.2 不穿梁。
   *  测试断言 |lateral| ≤ 10.7（10.1 + 1 步容差仍兼容）。 */
  railLimit: 10.1,
  /** 护栏碰撞速度保留比例（V73：0.82 → **0.9**，减轻撞护栏阻尼——撞后保留更多前进速度） */
  railKeep: 0.9,
  /** V73 物理撞击反弹：撞护栏时沿右向（背离墙）注入的横向反弹速度系数（每 m/s 法向撞击速度）。
   *  latBounce = −sign·railBounceK·av（m/s），随后按 railBounceTau 指数衰减 ⇒ 车真正「弹回」路内，
   *  非纯贴墙刮擦。零改摩擦圆/纵向 1.1g（只作用于横向位置，向路内推）。 */
  railBounceK: 0.32,
  /** 反弹横向速度衰减率（1/s）：railBounceTau=4 ⇒ 半衰期 ~0.17s，一次清晰回弹后衰减 */
  railBounceTau: 4,
  /** 反弹横向速度上限 m/s（防高速撞墙瞬移） */
  railBounceMax: 3.5,
  /**
   * R20 · 贴墙接触「车头对齐护栏切向」恢复率（1/s）：硬钳接触帧 heading 向护栏切向
   * （headingOffset→0）指数收敛，限速 railAlignMaxRate。物理依据：车角顶住护栏后，
   * 墙法向力经前/后角点形成回正横摆力矩，把车头挤正沿墙滑行（真实撞墙不会「斜插卡死」）。
   * 只作用接触帧；对齐后 |headingOffset| 稳态 ≈ |yawRate| / railAlignK（≤0.15 rad）。
   */
  railAlignK: 6,
  /** R20 · 贴墙对齐角速度上限 rad/s（防单帧甩头；6×0.15=0.9 常态低于此值） */
  railAlignMaxRate: 1.4,
  /** 碰撞事件冷却 s（防 120Hz 每步触发） */
  impactCooldown: 0.35,
  /**
   * V88.1 栏杆体验细化 · 护栏梁内缘偏移（m）：护栏梁内缘 = guardrailLateral − railClearance。
   * 真源 = guardrail 的 RAIL_CLEARANCE（0.10，Track.ts 梁体 / railLimitAt 内缘收敛共用），
   * 外审调优改 guardrail RAIL_CLEARANCE 单值即可（此处引用保持一致）。
   */
  railClearance: RAIL_CLEARANCE,
  /** V88.1 沿墙刮擦速度封顶（m/s = 9 km/h）：贴墙刮擦时油门不能超（修 P0-2 沿墙加速 bug） */
  scrapeVMax: 2.5,
  /** V88.1 刮擦渐进摩擦（1/s）：贴墙刮擦 st.speed ×= exp(−scrapeDragK·dt)（速度平滑衰减，不硬停） */
  scrapeDragK: 1.5,
  /**
   * V89 · 贴墙强摩擦减速度（m/s²，≈0.7g 墙体刮擦）：持续顶墙（railContactTime>0.35）后
   * 速度按**恒定减速度**削到 0（替代 V88.1「恒 9km/h 滑行」—— 用户真机报障「撞栏杆速度
   * 不会停止、车轮依旧滚动」不接受恒速滑行）。从 scrapeVMax 2.5 → 0 约需 2.5/7≈0.36s；
   * 到达 0 后保持 0（wallLocked=true，油门不能沿墙爬升），倒车/转向离开恢复正常。
   */
  scrapeStopDecel: 7,
  /** V88.1 空气墙软区宽度（m）：护栏内缘前 softZone 区间渐进横向阻力 + 纵向微减速（防砸硬墙） */
  softZone: 0.3,
  /** V88.1 空气墙软区横向推回系数（m/s·满深度）：向路内渐进推回速度（速度加权：低速可贴 railInner） */
  softWallK: 0.8,
  /**
   * V90 · 贴墙硬钳迟滞（m）：railLimitAt 钳位后 outerEdge=railInner，`outerEdge > railInner`
   * 判据在浮点/软区推回下不稳（审计 §3.0 P0：真实转向顶墙时 wallLocked 一次都不触发）。
   * 用 −wallHysteresis 迟滞让硬钳判据可靠触发（真实转向顶墙 ⇒ rc 连续累计 ⇒ wallLocked）。
   * 不影响穿透≤0（钳位仍 ≤ railInner，车被更早 5mm 钳住，更保守）。
   */
  wallHysteresis: 0.005,
  /** V88.1 重撞阈值（m/s 法向撞击速度）：av>此值 = 重撞（强 latBounce + 强晃动 + onImpact 强）；
   *  1.2<av≤此值 = 中撞（现 railKeep 0.9 + 二阶晃动）；av≤1.2 = 刮擦（onScrape，不触发撞击演出）。 */
  impactStrong: 6,
  /** 起步位置（起终线前 40m） */
  startOffsetM: 40,
  /** 飞坡落地冲击（AC 式）：腾空落地后侧向抓地瞬降的时长 s / 系数（落地后须稳住重心） */
  landingGripTime: 0.25,
  landingGripFactor: 0.8,
  /**
   * V57 AC 式载荷转移→抓地耦合（understeer/oversteer）—— 拟真核心，勿回退。
   * 纵向加速度 a_x 使前后轴垂向载荷转移 ΔFz ∝ m·a_x·hCG/L。亚线性轮胎（抓地随载荷
   * 上升但不及比例）⇒ 载荷高的一轴先饱和、低的一轴后饱和：
   *   · 制动入弯（a_x<0）：前轴加载/后轴卸载 → 后轴先饱和 → 甩尾（转向过度）→ 放宽 yaw
   *   · 出弯加速（a_x>0）：后轴加载/前轴卸载 → 前轴先饱和 → 推头（转向不足）→ 收窄 yaw
   * 幅值 = loadBalanceGain·|a_x/brakeDecel|，钳 ±loadBalanceGain；随速渐入（低速无意义，
   * 转弯半径回归@18km/h 不受影响）。⚠ 只调 yaw 分配（driftYawBoost），**不动总摩擦圆
   * gripLat** ⇒ 制动距离/0-100/转弯半径基线不变（drive_model 回归断言覆盖）。
   */
  loadBalanceGain: 0.1,
  /** 载荷转移耦合渐入速度（km/h）：balanceStartKmh → +20 线性渐入 */
  balanceStartKmh: 40,
  /**
   * V59 AC 式轮胎力椭圆（grip circle）联合工况横向抓地**增益**。
   * 椭圆 (Fx/Fx_max)²+(Fy/Fy_max)²=1 ⇒ 纵向已用 axNorm 份时横向上限降为
   * gripLat·(1 - gripEllipseGain·(1 - sqrt(1-axNorm²)))。
   * ⚠ 增益 0.3（联合工况适度）：全刹(axNorm=1)时横向降 ~18%，但**弱于 V57 载荷转移
   * 过转信号**——物理上载荷转移过转可主导、轮胎联合滑移是次级软化，二者合理共存；
   * 保 V57「制动入弯甩尾」回归（axN≈0.33 时椭圆削 ~1.7% < V57 的 +3.3%，净仍过转）。
   * 只削横向（cap/latUse），纵向（longAvail/driveAvail）仍用原 gripLat ⇒ 直线制动/
   * 0-100/18km/h 定半径稳态回归基线。
   */
  gripEllipseGain: 0.3,
  /**
   * V84 压缘**顶起**抓地增益（GT3 压缘手感调优 · K-1 根因修复）。
   * 单侧前轮压上高凸路缘（7.5~8.8 凸起带，tier 1.6）时该侧轮被顶起、垂直载荷短暂
   * 增强 ⇒ 有效横向抓地**不对称增强** ⇒ cap（yaw 上限）随压缘深度**升**。
   * K-1 根因：原 kerbAsymYaw 的 curbYaw 扰动被 cap 完全钳掉（kin 恒远超 cap，
   * yawTarget=clamp(kin,-cap,cap)=cap 对 curbYaw 无感），导致 maxYaw 随压缘深度单调降、
   * 0/9 无层次。V84 让**单侧压缘不对称量 kerbAsym 直接进 cap**（顶起压载 ⇒ 抓地 ↑ ⇒
   * yaw 上限升 ⇒ maxYaw 不再单调降）。⚠ 只乘 cap（yaw 上限），**不动 gripLatEff/latUse/
   * longAvail/driveAvail** ⇒ 摩擦圆（mech=min(demand,μg)）、总减速≤1.1g、制动距离逐位不变；
   * 且 cap ≤ maxYawRate(0.9) 硬顶 ⇒ 有界。窗口外（路面 |lat|≤7.5 或路肩 ≥8.8）恒 1
   * ⇒ 0-100 / 100-0 / 18km/h 定半径 / K-2 / I / F(c) 契约逐位不变。
   */
  kerbGripGain: 0.07,
  /**
   * V84 压缘**脱附**滑移增益（GT3 压缘手感调优 · K-1 根因修复）。
   * 单侧前轮压缘（kerbAsym≠0）⇒ 该侧前轮卸载（Fz↓）⇒ 有效侧向抓地不对称 ⇒
   * 该侧滑移（脱附），直接注入 slipTarget（slip 通道原不读 curbYaw —— 这就是 K-1
   * maxSlip 只涨 0.0014 的根因）。项 = −sign(lateral)·K·kerbAsym：单侧压缘时非零、
   * 双侧对称（diff=0）时归零、镜像反号（lateral→−lateral 时 sign·kerbAsym 不变）
   * ⇒ 不破坏 F(c) 镜像恒等。slip 被 clamp ±0.35 有界（maxSlip<0.6 断言兼容）。
   * 窗口 [7.5,8.8] 外恒 0 ⇒ 路肩（≥8.8）/路面（≤7.5）逐位不变。
   */
  kerbSlipGain: 0.022
} as const;

/** 驱动模型形状：DRIVE_MODEL 各键放宽为 number（供按车覆盖，R7 与 V800 同构） */
export type DriveModel = { readonly [K in keyof typeof DRIVE_MODEL]: number };

/**
 * V82 后轴路肩松散面抓地目标（|lateral| → rearGrip 目标，分段）。
 * 纯函数（无 three / 无 DOM），Node 可复算。
 *   · |lat| ≤ SHOULDER_START_LAT(8.4)：路面，返回 1（不在路肩，不降抓地）；
 *   · 8.4 < |lat| ≤ 9.6：平台 **0.96**（与 V80 常量逐位一致 —— F(c)/I 块采样 9.5 处零变化，
 *     尊重「9.5 处 ≥0.95」锁定决策，禁回线性 0.98@8.4→0.93@10.1）；
 *   · 9.6 < |lat| < 10.1：线性 0.96→0.90（深砾石带更松散，GT3 压到护栏前真正脱附）；
 *   · |lat| ≥ 10.1：下限 **0.90**（护栏极限）。
 * ⚠ 只降后轴抓地**目标**，不动 shoulderFactor/μ、shoulderDragDecel、恢复 τ ⇒ 摩擦圆 /
 *   灵魂 12 / 路缘破坏 / 纵向 1.1g 铁律逐位不变（测试 I / J 契约）。
 */
export function shoulderRearGripAt(latAbs: number): number {
  if (latAbs <= SHOULDER_START_LAT) return 1;
  const plat = DRIVE_MODEL.shoulderRearGrip;
  const deep = DRIVE_MODEL.shoulderRearGripDeep;
  const s0 = DRIVE_MODEL.shoulderRearGripDeepLat;
  const s1 = DRIVE_MODEL.shoulderRearGripDeepEnd;
  if (latAbs <= s0) return plat;
  if (latAbs >= s1) return deep;
  const t = (latAbs - s0) / (s1 - s0);
  return plat + (deep - plat) * t;
}

/**
 * R7 每车物理（V53 登记待续①，本轮落地）——用户 GLB 紫色 R7 为**运动轿跑**（非旧仓
 * 智界R7 SUV），按轿跑合理假设并注明：更轻（1850 vs 3300kg）、更高功率（400 vs 390kW）、
 * 更短轴距（2.92 vs 3.43m）、更低风阻（Cd 0.30 / 迎风 2.2㎡）、运动胎更高附着（μ0.95 vs
 * 0.92）、转向更利落（yawResponseTau 0.06 vs 0.07 / maxYawRate 1.0 vs 0.9）。极速保持
 * 200km/h（赛道一致，圈速可比）。轨道属性（railLimit / shoulderGrip / gravelGripFloor /
 * landingGrip 系 / startOffsetM）继承 V800 —— 赛道不变，勿改。
 */
export const DRIVE_MODEL_R7: DriveModel = {
  ...DRIVE_MODEL,
  massKg: 1850,
  powerW: 400000,
  dragCd: 0.3,
  frontalAreaM2: 2.2,
  wheelbaseM: 2.92,
  tyreMu: 0.95,
  maxYawRate: 1.0,
  yawResponseTau: 0.06,
  driveLimitN: 0.92 * GRAVITY * 1850 * 0.82,
  // V57 AC 式载荷转移耦合：运动轿跑重心低/轴距短 ⇒ 载荷转移响应更敏感（V800 0.10）
  loadBalanceGain: 0.14,
  // V73 底盘物理改低：运动轿跑重心更低 ⇒ 车身侧倾更小（V800 1.0）
  rollGain: 0.82
};

/**
 * 鼎new 每车物理（用户「鼎」轿车 GLB）——按轿跑/轿车合理假设并注明：
 * 更低车身（Y 高 0.346 vs V800 0.385 ⇒ 更低的运动轿车），介于 V800 行政旗舰与
 * R7 运动轿跑之间：质量 2100kg（轻于 V800 3300、重于 R7 1850）、功率 450kW（高于
 * V800 390 / R7 400）、轴距 3.0m（介于 R7 2.92 与 V800 3.43）、低风阻（Cd 0.30 /
 * 迎风 2.3㎡）、运动胎 μ0.94（介于 V800 0.92 与 R7 0.95）、转向更利落但略稳于 R7
 * （yawResponseTau 0.065 vs V800 0.07 / R7 0.06；maxYawRate 0.95 vs 0.9 / 1.0）、
 * 载荷转移耦合 0.12（介于 V800 0.10 与 R7 0.14 —— 重心高度/轴距居中）。
 * 极速 200km/h 继承（赛道一致，圈速可比）。轨道属性（railLimit / shoulderGrip /
 * gravelGripFloor / landingGrip 系 / startOffsetM）继承 V800 —— 赛道不变，勿改。
 * ⚠ 这是按车模类型（更低轿跑车身）的合理假设，非工程实测参数，仅供档位手感区分。
 */
export const DRIVE_MODEL_DING: DriveModel = {
  ...DRIVE_MODEL,
  massKg: 2100,
  powerW: 450000,
  dragCd: 0.3,
  frontalAreaM2: 2.3,
  wheelbaseM: 3.0,
  tyreMu: 0.94,
  maxYawRate: 0.95,
  yawResponseTau: 0.065,
  driveLimitN: 0.92 * GRAVITY * 2100 * 0.82,
  // V57 AC 式载荷转移耦合：重心/轴距居中 ⇒ 介于 V800 0.10 与 R7 0.14
  loadBalanceGain: 0.12,
  // V73 底盘物理改低：轿车重心低 ⇒ 车身侧倾更小（V800 1.0；Ding 比 R7 更低更稳）
  rollGain: 0.8
};

/** 按车取驱动模型（缺省/未知 = V800 基线，逐位不变） */
export function getDriveModel(carId: string): DriveModel {
  return carId === 'r7' ? DRIVE_MODEL_R7 : carId === 'ding' ? DRIVE_MODEL_DING : DRIVE_MODEL;
}

/**
 * V59 AC 式轮胎力椭圆横向抓地因子（纯函数，可单测）。
 * `1 - gain·(1 - sqrt(max(0.16, 1-axNorm²)))`：
 *   · axNorm=0（纯横向/直线稳态）→ 1（基线不变）
 *   · axNorm→1（全纵）→ 1 - gain·0.6（gain=0.3 ⇒ 0.82，横向降 ~18%，不锁死）
 *   · 随 axNorm 单调递减（联合工况横向抓地沿椭圆下滑）
 * ⚠ 增益 0.3 弱于 V57 载荷转移过转信号 ⇒ 保「制动入弯甩尾」回归（V52 铁律：数值为准）。
 */
export function gripEllipseFactor(axNorm: number, gain: number): number {
  const a = Math.min(1, Math.abs(axNorm));
  return 1 - gain * (1 - Math.sqrt(Math.max(0.16, 1 - a * a)));
}

/** 甩尾 slip 视觉增益（V57 AC 载荷转移耦合的甩尾分量；手刹漂移另由 rearGrip 通道驱动） */
const SLIP_OVERSTEER_GAIN = 1.5;

/* ══ Phase 2 · GT3 极端工况拟真（A 胎温 / B 单侧路缘 / C 落地弹跳 / D ABS） ══════ */

/** 平滑阶跃（smoothstep）：edge0→edge1 之间 0→1，边缘外钳制；三次 ⇒ C1 连续无跳变 */
function smoothStep01(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** R18 · 路缘凸起强度 / 单侧不对称窗的连续衰减（导出纯函数，物理与守卫单源）。
 *  旧实现在 latAbs=8.8 处硬切 tier 1.6→1.0（−37.5% 纵向阻力断崖）与 kerbWin 1→0，
 *  但此处 depth=(8.8−7.5)/2=0.65 非零 ⇒ 车压过 kerb 外缘瞬间阻力突降，非物理。
 *  窄窗 8.8→9.0（kerb 外缘到砾石带 8.8/8.45 的衔接过渡带）smoothstep 平滑衰减：
 *  [7.5,8.8] 恒 1.6 / 1（V25b / V84 主场逐位不变），≥9.0 恒 1.0 / 0（砾石带逐位不变）。 */
const CURB_TIER_FADE_START = 8.8;
const CURB_TIER_FADE_END = 9.0;
export function curbTierAt(latAbs: number): number {
  return latAbs <= 7.5 ? 1.0 : 1.6 - 0.6 * smoothStep01(CURB_TIER_FADE_START, CURB_TIER_FADE_END, latAbs);
}
export function kerbWinAt(latAbs: number): number {
  return latAbs > 7.5 ? 1 - smoothStep01(CURB_TIER_FADE_START, CURB_TIER_FADE_END, latAbs) : 0;
}

/**
 * R10 · 高横坡**严格斜面**横向极限（导出纯函数，物理与守卫测试单源）。
 *
 * 旧式 `μg·cosθ + help·g·sinθ` 是小角线性近似：把重力坡面分量直接加进可用横向力，
 * 但漏了向心加速度本身的离心效应会**削减法向载荷**（N = m(g·cosθ − a_h·sinθ)）。
 * 严格解（斜面动力学，沿坡面 + 法向联立）：
 *   · 内倾帮助（help=+1，Karussell 20.46°）：a_h = g(sinθ + μcosθ)/(cosθ + μsinθ)；
 *   · off-camber 反倾（help=−1）：a_h = g(μcosθ − sinθ)/(cosθ − μsinθ)（μ<tanθ ⇒ 0，
 *     μ>cotθ 无限制 ⇒ 用 max(ct−μst, 1e-6) 防除零，结果经调用处与旧式混合保持非负）。
 * 两个退化极限自洽（这是采用本式而非其它「精确式」的判据）：
 *   · μ=0 ⇒ a_h = g·tanθ（无摩擦锥摆极限）；
 *   · μ→∞ ⇒ a_h = g/tanθ（离心抬离上限：g·cosθ − a_h·sinθ ≥ 0）。
 * θ=20.46°、μ≈0.83（Karussell 内板 0.92×gripAt 0.9）：旧 11.04 → 严格 9.00 m/s²
 * （内板极限 68.8→62.2 km/h）。⚠ cornerData「目标 75km/h」需 μ≈1.6（GT3 热熔胎工作
 * 温度口径），当前 μ 标定（0.92×0.9）下不可达 —— 如实记录，不硬凑数字（docs §13.2）。
 */
export function bankedGripCap(mu: number, bankAbs: number, help: number): number {
  const st = Math.sin(bankAbs);
  const ct = Math.cos(bankAbs);
  return help >= 0
    ? (GRAVITY * (st + mu * ct)) / (ct + mu * st)
    : Math.max(0, (GRAVITY * (mu * ct - st)) / Math.max(ct - mu * st, 1e-6));
}

/**
 * A · 轮胎温度附着乘数（纯函数，0..1）。
 * 窗口 [optimal−window, optimal+window] 内 = 1；低于下沿 smoothstep 降到 muColdFactor；
 * 高于上沿 smoothstep（125→185°C）降到 muHotFactor。全程 C1 连续，无阶跃。
 */
export function tyreMuFactorFor(tempC: number): number {
  const lo = TIRE.tempOptimalC - TIRE.tempWindowC;
  const hi = TIRE.tempOptimalC + TIRE.tempWindowC;
  if (tempC <= lo) {
    // 冷区：0°C 达下限 → 环境温度(35) 线性升到窗口下沿(55) 处 1.0；窗口内恒 1
    const t = clamp(tempC / Math.max(lo, 1), 0, 1);
    return TIRE.muColdFactor + (1 - TIRE.muColdFactor) * (t * t * (3 - 2 * t));
  }
  if (tempC >= hi) {
    return 1 - (1 - TIRE.muHotFactor) * smoothStep01(hi, hi + 30, tempC);
  }
  return 1;
}

/**
 * A · 胎温单步（°C）：生热 ∝ 摩擦功（|latUse·v| + |longUse·v|，W/kg），
 * 散热 ∝ (T − T_ambient)。纯函数，便于标定/单测。
 */
export function stepTyreTemp(tempC: number, latUse: number, longUse: number, v: number, dt: number): number {
  const powerPerKg = Math.abs(latUse * v) + Math.abs(longUse * v); // W/kg（比摩擦功）
  const heat = TIRE.heatGainDegPerSec * powerPerKg * dt; // °C
  const cool = (tempC - TIRE.tempAmbientC) * TIRE.coolRateDegPerSec * dt; // °C
  return tempC + heat - cool;
}

/**
 * B · 单侧路缘横摆扰动（纯函数）。按左右轮各自 |lateral| 分别算 curbMag，取差值：
 *   · 双侧压缘（对称）⇒ 差≈0 ⇒ 退回「向路内」量级（与旧 curbYaw 同量级）；
 *   · 单侧压缘（offLat=+8.0，左轮在缘、右轮在路面）⇒ 差值非 0 ⇒ 更强的不对称推头/甩尾。
 * 幅值仍由调用方 cap 钳住（不绕过摩擦圆）。
 */
export function kerbAsymYaw(curbMagL: number, curbMagR: number, lateral: number): number {
  const diff = curbMagR - curbMagL; // >0 = 右轮压缘更强
  const avg = 0.5 * (curbMagL + curbMagR);
  // V87 P2-2 · 双侧对称向路内修正（物理意图，镜像反号正确）：
  //   · 双侧压缘（curbMagL≈curbMagR，diff≈0）时，车骑在双轮压高的路缘上，路缘高差
  //     产生的**对称**抬升/侧倾需要一个向路内的稳定分量（+sign(lateral)·avg·0.06）；
  //   · lateral→-lateral 时 sign 反号 ⇒ 该分量镜像反号 ⇒ F(c) 镜像恒等成立（J-6 断言
  //     |Δslip|≈1.4e-2（A1 跨骑路缘窗耦合放大后，相对 3.99 m/s² 信号 ≈0.36%≪4%，F(c) 语义
  //     保持；V103 实测 0.0142）、|finalLat 和|<0.15 保持）；
  //   · ⚠ 删除该分量会使 kerbAsymYaw(1.0,1.0,8.0)=0，B 块「双侧对称=向路内 0.06」契约
  //     （gt3_extreme.test.ts:138 toBeCloseTo(0.06,6)）变红 ⇒ 保留（V87 评估：合理物理）。
  // V103 · 反转对称项符号：原 -sign 在 lateral>0 给 -0.06（向路外，与「向路内」注释意图
  //   相反）；+sign 在 lateral=+8 给 +0.06（正 yaw=左转=向路内）。不对称项 diff*0.12 方向
  //   本就向路内，不动。测试 gt3_extreme.test.ts C 块新增方向锁定断言防静默回退。
  const inward = +Math.sign(lateral) * avg * 0.06;
  return inward + diff * 0.12; // 不对称分量（单轮压缘的额外横摆）
}

/**
 * D · ABS 方波调制（纯函数）。8Hz、占空比 duty、深度 depth（≤0.18）：
 * 相位 p∈[0,1)，p<duty 输出 1，否则 1−depth ⇒ 制动力循环脉动（踏板脉动感）。
 */
export function absModulation(phase: number, duty: number, depth: number): number {
  const p = phase - Math.floor(phase);
  return p < duty ? 1 : 1 - depth;
}

/** 驾驶输入（0..1 / −1..1） */
export interface DriveInput {
  /** 油门 0..1 */
  throttle: number;
  /** 刹车 0..1（停稳后自动转倒车） */
  brake: number;
  /** 转向 −1..1（正 = 左） */
  steer: number;
  handbrake: boolean;
}

/** 路肩起始 |lat|（= 路缘外缘 8.4m，与 track/surface.KERB_OUTER 同值） */
const SHOULDER_START_LAT = 8.4;

/**
 * 路肩附加滚动阻力减速度（m/s²，纯函数 of |lat| / 车速）——V76 GT3 极端工况拟真。
 *
 * `SHOULDER.dragDecelMs2 · depthFactor · speedGain`：
 *   depthFactor = clamp((latAbs−8.4)/(dragDepthK−8.4), 0, 1)（8.4→9.6 渐入）
 *   speedGain   = 0.55·clamp(speedKmh/40,0,1) + 0.75·clamp(speedKmh/180,0,1.4)
 *                 （V79 随速增益：0 速 0（防起步拖死）、180km/h≈1.30、252km/h≈1.60）
 * |lat| ≤ 8.4 ⇒ **恒 0（逐位）** ⇒ 100-0 制动 / 0-100 / 转弯半径基线不变。
 * 数值来源见 `config/physics.SHOULDER`（GT3 深砾石经验值，非厂家数据）。
 */
export function shoulderDragDecel(latAbs: number, speedKmh: number): number {
  const ax = Math.abs(latAbs); // 左右镜像恒等（中心线标量模型）
  const depth = clamp((ax - SHOULDER_START_LAT) / (SHOULDER.dragDepthK - SHOULDER_START_LAT), 0, 1);
  // 随速增益：0 速 0（防起步拖死），180km/h≈1.30，252km/h≈1.60（建议书 §2.1 语义；
  // 0.55 项也乘 clamp(speed/40) 使 0 速→0，仅 >40km/h 后与建议书曲线一致）。
  const gain = 0.55 * clamp(speedKmh / 40, 0, 1) + 0.75 * clamp(speedKmh / 180, 0, 1.4);
  return SHOULDER.dragDecelMs2 * depth * gain;
}

export const IDLE_INPUT: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

export interface DriveState {
  /** 世界 x / z */
  x: number;
  z: number;
  /** 路面高程（世界 y） */
  y: number;
  /** 航向 rad（0 = 车头 +Z，正 = 左转） */
  heading: number;
  /** 有符号纵向速度 m/s（+ 前进） */
  speed: number;
  /** 前轮转角 rad（正 = 左） */
  steer: number;
  /** 侧滑角 rad（速度方向 = heading + slip；正 = 速度偏在车头左侧） */
  slip: number;
  /** 偏航角速度 rad/s（正 = 左转） */
  yawRate: number;
  /** 后轴抓地系数 0..1 */
  rearGrip: number;
  /** 本步纵向加速度 m/s² */
  accel: number;
  /** 视觉侧倾 rad（body.rotation.z） */
  roll: number;
  /** 视觉俯仰 rad（body.rotation.x） */
  pitch: number;
  /** 沿路弧长 m */
  s: number;
  /** 横向偏移 m（+ = 路右侧，与 track API 同号） */
  lateral: number;
}

/** HUD/遥测快照（复用对象，逐帧读，勿持有引用） */
export interface DriveTelemetry {
  speedKmh: number;
  lateral: number;
  s: number;
  heading: number;
  gear: 'D' | 'R' | 'N';
  y: number;
  throttle: number;
  brake: number;
  /** 前方刹车点提示（cornerData.nextCornerAt 逐帧刷新；null=无刹车点/全在巡航内） */
  cornerHint: { name: string; distanceToBrake: number } | null;
}

/**
 * R156 常态悬挂二阶单步（簧上质量弹簧-阻尼积分，纯函数）。
 * 加速度 = ω²·(target−body) − 2ζω·vel；稳态 body = target，阶跃有 ~20% 过冲（ζ=0.45）。
 */
export function stepSuspension(
  body: number,
  vel: number,
  target: number,
  omega: number,
  zeta: number,
  dt: number
): readonly [number, number] {
  const acc = omega * omega * (target - body) - 2 * zeta * omega * vel;
  const nextVel = vel + acc * dt;
  return [body + nextVel * dt, nextVel];
}

/**
 * R157 悬挂目标曲线：软区线性 + bump stop 平滑饱和（无 clamp 硬顶）。
 * |input| ≤ aSoft 线性（斜率 maxRad/refMs2）；aSoft..aHard smoothstep 到 maxRad；≥aHard 饱和。
 */
export function suspensionTarget(
  input: number,
  maxRad: number,
  refMs2: number,
  aSoftFrac: number,
  aHard: number
): number {
  const a = Math.abs(input);
  const k = maxRad / refMs2;
  const aSoft = aSoftFrac * refMs2;
  let mag: number;
  if (a <= aSoft) {
    mag = k * a;
  } else if (a >= aHard) {
    mag = maxRad;
  } else {
    const t = (a - aSoft) / (aHard - aSoft);
    mag = k * aSoft + (maxRad - k * aSoft) * (t * t * (3 - 2 * t));
  }
  return Math.sign(input) * mag;
}

/** 速度敏感转角上限（18km/h 34° → 60km/h 27.5°(0.48rad)，中间线性；D2 校准） */
export function steerLimitFor(speedKmh: number, model: DriveModel = DRIVE_MODEL): number {
  const t = clamp(
    (speedKmh - model.steerLowKmh) / (model.steerHighKmh - model.steerLowKmh),
    0,
    1
  );
  return model.steerLowRad + (model.steerHighRad - model.steerLowRad) * t;
}

/** 转向输入一阶时间常数（回正更快：× steerReturnRatio） */
export function steerTauFor(speedKmh: number, returning = false, model: DriveModel = DRIVE_MODEL): number {
  const t = clamp(
    (speedKmh - model.steerLowKmh) / (model.steerHighKmh - model.steerLowKmh),
    0,
    1
  );
  const base = model.steerTauLow + (model.steerTauHigh - model.steerTauLow) * t;
  return returning ? base * model.steerReturnRatio : base;
}

/** 角度归一到 (−π, π] */
function wrapAngle(a: number): number {
  const t = (a + Math.PI) % (Math.PI * 2);
  return (t < 0 ? t + Math.PI * 2 : t) - Math.PI;
}

/**
 * V92 · bind 机制护栏（审计 §4.6，落地审查打回）：把「订阅 car.onHalfWidthChanged →
 * 重注入 drive.setHalfWidth」抽成 **DI 纯函数**（与 cancelCutoverShellLoad 同范式），
 * Game.bindHalfWidthChange 与单测共用 —— 删/改生产绑定逻辑测试即红（修复 V91 T7
 * 「测试复刻生产逻辑、删生产逻辑仍绿」的恒等式同类问题）。
 * 放置于 Drive.ts 顶层导出：Drive 本身 Node-safe（无 DOM 副作用），单测可直接 import
 * 真函数 + `new Drive()`；不引循环依赖（Drive 不 import Game）。
 * 纯函数（无闭包、无 DOM），结构类型即契约：car 只需可写 `onHalfWidthChanged` 属性。
 */
export function bindHalfWidthToDrive(
  car: { onHalfWidthChanged?: ((w: number) => void) | undefined },
  drive: { setHalfWidth(w: number): void }
): void {
  car.onHalfWidthChanged = (w) => drive.setHalfWidth(w);
}

export class Drive {
  readonly state: DriveState = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    speed: 0,
    steer: 0,
    slip: 0,
    yawRate: 0,
    rearGrip: 1,
    accel: 0,
    roll: 0,
    pitch: 0,
    s: 0,
    lateral: 0
  };

  /** 撞击回调（Game 负责震屏/FOV punch/音效/火花） */
  onImpact: ((strength: number, x: number, y: number, z: number) => void) | null = null;
  /** 车身姿态回调（Game 写 body.rotation + car.applyWheelSuspension；R14 增传路面基态 surfTilt/chordPitch） */
  onBodyPose: ((roll: number, pitch: number, surfTilt?: number, chordPitch?: number) => void) | null = null;

  private rollBody = 0;
  private rollVel = 0;
  private pitchBody = 0;
  private pitchVel = 0;
  /** R126 撞墙「被顶晃动」欠阻尼二阶通道（目标=0 自由振荡，叠加在 rollBody/pitchBody 上） */
  private impactRollOsc = 0;
  private impactRollOscVel = 0;
  private impactPitchOsc = 0;
  private impactPitchOscVel = 0;
  /** 飞坡垂直动力学（AC 式）：垂直速度 m/s、腾空标志、上一帧表面高程、落地抓地恢复计时 s */
  private vy = 0;
  private airborne = false;
  /** R4 · 本次腾空时长 s（只有 ≥LAND_SCRUB_MIN_AIR 的落地才计刮擦掉速） */
  private airTime = 0;
  private lastSurfaceY = 0;
  /** R12 · 上一帧横向位置：bankKick 横坡跟随扣除用（latRate 差分；首帧 NaN ⇒ 0）。 */
  private latPrev = NaN;
  /** R17 · kerb hop：上一帧路面弦俯仰角 rad（前后轮压石条时序差分；首帧 NaN ⇒ 0 差分）。 */
  private lastRoadChordPitch = NaN;
  /** R17 · kerb hop：上一帧左右轮迹高差 m（横向冲击差分；首帧 NaN ⇒ 0 差分）。 */
  private lastDH = NaN;
  /** R17 · kerb hop 注入冷却 s（防 kerb 平台上 dH 连续缓变帧反复注入累积过猛；
   *  真实压石条是离散「咚-咚」，冷却后每 ~0.15s 至多一次冲击注入）。 */
  private kerbHopCooldown = 0;
  /** R17 · 减震冲击期计时 s（>0 时按压缩/回弹相位取不对称 ζ；常态 ζ 逐位不变）。 */
  private suspShockTimer = 0;
  /** R18 · 有效节气门开度 0..1（对 input.throttle 做一阶滞后；teleport/reset 归零） */
  private throttleEff = 0;
  private landingTimer = 0;
  /** 首帧表面初始化标志（防 lastSurfaceY=0 导致 vGround 爆掉误腾空） */
  private surfaceInit = false;
  /** V54 路面激励振动：连续弧长累加器 m（st.s 被 closestS 量化到 ~4m 档，不能直接用；
   *  累加 |speed|·dt 得单调连续弧长，正弦平滑振荡，频率∝车速，AC 式） */
  private vibDist = 0;
  /** V73 物理撞击反弹：撞护栏沿右向（背离墙）注入的横向速度 m/s（指数衰减，向路内弹回） */
  private latBounce = 0;
  private impactCooldown = 0;
  /**
   * V88 P0-1 车宽单源：碰撞车体半宽 m。
   * 缺省 CAR_HALF_WIDTH_MAX=1.20（高精壳 1.1932 + 余量）；Game 装配后按当前车半宽
   * `setHalfWidth()` 覆盖（V90 程序化壳实测 **1.15** ⇒ railLimit ~9.95、高精壳 1.1932 ⇒ 9.907，
   * 均按护栏内缘 11.10 反推；原 V88 注释「程序化 1.006」是车门标称，已由 V90 实测 1.15
   * 取代——轮拱内衬才是碰撞最宽点）。
   * 护栏碰撞用真实外缘（|lateral|+halfWidthM）判定/推回 —— 修复 V87 高精壳
   * 「车宽错配（程序化 vs 1.1932）」致车穿 0.518m 双梁横杆。
   */
  halfWidthM: number = CAR_HALF_WIDTH_MAX;
  /** V88 P0-2 贴墙钳停：护栏持续接触累计 s（getter 只读，Game 读：>0.35 ⇒ 停轮） */
  private _railContactTime = 0;
  /**
   * R20 · 上一帧是否处于护栏硬钳接触：撞击反馈只在「新接触」（或持续接触但法向撞速
   * >1.2 m/s）触发，避免贴着墙每 0.35s 冷却到期就重复触发一次撞击/反弹（旧行为）。
   */
  private _railHardContact = false;
  /** 护栏持续接触累计 s（只读；Game 用 railContactTime>0.35 ⇒ wheelSpeed=0 停轮） */
  get railContactTime(): number {
    return this._railContactTime;
  }
  /**
   * V89 · 贴墙锁死状态（只读）：持续顶墙（railContactTime>0.35）且速度已削到 ≈0
   * （|speed|<0.06）。Game 据此把轮速钳 0（车停轮停，修「撞栏车轮依旧滚动」）；
   * 倒车/转向离开（不再贴墙或 rc 复位）后自动解除。
   */
  private _wallLocked = false;
  get wallLocked(): boolean {
    return this._wallLocked;
  }
  /** V88 P0-1：按当前车半宽设置护栏碰撞外缘（Game 装配后调用；非正/非有限值忽略） */
  setHalfWidth(w: number): void {
    if (Number.isFinite(w) && w > 0) this.halfWidthM = w;
  }
  /**
   * V88.1 刮擦反馈强度 0..1（只读；Game 读驱动贴墙振动/刮擦音效）。
   * 软区=弱（×0.3）、硬钳刮擦=av/scrapeVMax 钳 0..1（贴墙越猛反馈越强）。
   */
  private _scrapeFeedback = 0;
  get scrapeFeedback(): number {
    return this._scrapeFeedback;
  }
  /** V88.1 最近一次撞击强度（只读，0..1；Game 读分级反馈：av>impactStrong 重撞/1.2<av 中撞） */
  private _lastImpactStrength = 0;
  get lastImpactStrength(): number {
    return this._lastImpactStrength;
  }
  /** V88.1 刮擦回调（Game 接线：贴墙振动/音效；强度 0..1）。软区/低速刮擦触发。 */
  onScrape: ((strength: number) => void) | null = null;
  /** A · GT3 胎温状态 °C（私有；placeAt 复位为 TIRE.tempAmbientC） */
  private tyreTempC: number = TIRE.tempAmbientC;
  /**
   * D · ABS 调制相位累加器（**秒**，不用 st.s —— closestS 量化 ~4m 会走阶梯）。
   * ⚠ 必须累加 dt（时间）而非 |v|·dt（弧长）：`absModulation(absPhase*8,…)` 的相位单位是
   * 「周期数」，累加弧长会得到 8 cycles/**m** ⇒ 频率 = 8·v Hz（30 m/s 时 240 Hz），
   * 被 120 Hz 步长混叠成「完全不调制」（实测 v=30 uniqK=[1]）。累加 dt 才是 8 Hz。
   */
  private absPhase = 0;
  /** C · 落地悬挂压缩余韵幅值 rad（复用 pitch 通道，|值| ≤ pitchLimitRad·0.5） */
  private landPitchKick = 0;
  /** C · 落地二次弹跳：已用弹跳标志（每次腾空最多 1 次反弹） */
  private bounceUsed = false;
  private readonly telemetryObj: DriveTelemetry = {
    speedKmh: 0,
    lateral: 0,
    s: 0,
    heading: 0,
    gear: 'N',
    y: 0,
    throttle: 0,
    brake: 0,
    cornerHint: null
  };
  /** 复用的 cornerHint 对象（避免每帧新分配；telemetryObj.cornerHint 指向它） */
  private cornerHintObj: { name: string; distanceToBrake: number } | null = null;

  /** V56：按车注入驱动模型（缺省 V800 基线，逐位不变；R7 传 DRIVE_MODEL_R7） */
  constructor(private readonly model: DriveModel = DRIVE_MODEL) {
    this.resetToStart();
  }

  /** 回到起点（官方起终线前 40m、中线、朝 +s、速度 0；北环线=T13 官方线，南环线=s=0） */
  resetToStart(): void {
    const track = getTrack();
    const s = (((startLineS() - this.model.startOffsetM) % track.length) + track.length) % track.length;
    this.placeAt(s);
  }

  /** QA/调试：把车放到指定弧长（中线、朝 +s、速度 0） */
  teleportTo(s: number): void {
    this.placeAt(s);
  }

  /** R 键复位：回到**当前最近 s** 的中线，速度 0（圈时由 D2 的 LapTimer 决定是否清） */
  resetToTrack(): void {
    const st = this.state;
    const s = Number.isFinite(st.s) ? st.s : 0;
    this.placeAt(s);
  }

  private placeAt(s: number): void {
    const track = getTrack();
    const f = track.at(s);
    const st = this.state;
    st.s = ((s % track.length) + track.length) % track.length;
    st.lateral = 0;
    st.x = f.center.x;
    st.z = f.center.z;
    st.y = f.center.y;
    st.heading = Math.atan2(f.tangent.x, f.tangent.z);
    st.speed = 0;
    st.steer = 0;
    st.slip = 0;
    st.yawRate = 0;
    st.rearGrip = 1;
    st.accel = 0;
    st.roll = 0;
    st.pitch = 0;
    this.rollBody = 0;
    this.rollVel = 0;
    this.pitchBody = 0;
    this.pitchVel = 0;
    this.impactRollOsc = 0;
    this.impactRollOscVel = 0;
    this.impactPitchOsc = 0;
    this.impactPitchOscVel = 0;
    this.impactCooldown = 0;
    this.vy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.lastSurfaceY = 0;
    this.latPrev = st.lateral; // R12 · 与传送落点横向对齐（否则首帧 latRate=NaN 豁免剥离 ⇒ vy 写入横坡攀爬峰值）
    this.landingTimer = 0;
    this.surfaceInit = false;
    this.vibDist = 0; // 传送重置振动相位（连续性对感知无碍，测试可复现）
    this.latBounce = 0; // V73 撞墙反弹复位
    this._railContactTime = 0; // V88 P0-2 贴墙钳停复位（传送/R 复位后不残留停轮）
    this._railHardContact = false; // R20 · 硬钳接触记忆复位（传送后首次贴墙按新接触触发撞击）
    this._wallLocked = false; // V89 贴墙锁死复位（传送/R 后不残留停轮）
    this._scrapeFeedback = 0; // V88.1 刮擦反馈复位
    this._lastImpactStrength = 0; // V88.1 撞击强度复位
    this.tyreTempC = TIRE.tempAmbientC; // A · 胎温复位（冷胎 = 环境温）
    this.absPhase = 0; // D · ABS 相位复位
    this.landPitchKick = 0; // C · 落地悬挂余韵复位
    this.bounceUsed = false; // C · 落地反弹标志复位
    this.lastRoadChordPitch = NaN; // R17 · kerb hop 差分状态复位（首帧零差分）
    this.lastDH = NaN; // R17 · kerb hop 横向差分状态复位
    this.kerbHopCooldown = 0; // R17 · kerb hop 注入冷却复位
    this.suspShockTimer = 0; // R17 · 减震冲击期复位
    this.throttleEff = 0; // R18 · 油门滞后状态复位（传送后不残留上一位置节气门）
    this.onBodyPose?.(0, 0);
  }

  /** 固定步长推进（1/120s） */
  step(dt: number, input: DriveInput): void {
    if (dt <= 0) return;
    const track = getTrack();
    const D = this.model;
    const st = this.state;

    /* ── 0. 沿路坐标（步进前）：s / lateral / 路面高程 ─────────────────── */
    let s = track.closestS(st.x, st.z);
    let f = track.at(s);
    let dx = st.x - f.center.x;
    let dz = st.z - f.center.z;
    const rn = f.right.x * f.right.x + f.right.z * f.right.z || 1;
    let lateral = (dx * f.right.x + dz * f.right.z) / rn;
    const bank = f.bank;

    const v = st.speed;
    const av = Math.abs(v);
    const dir = v > 0 ? 1 : v < 0 ? -1 : 0;
    const speedKmh = av * MS_TO_KMH;

    /* ── 1. 转向输入（随速收窄 + 一阶平滑 + caster 自回正）─────────────── */
    const steerMax = steerLimitFor(speedKmh, this.model);
    const steerTarget = clamp(input.steer, -1, 1) * steerMax;
    const returning = Math.abs(steerTarget) < Math.abs(st.steer);
    st.steer = damp(st.steer, steerTarget, 1 / steerTauFor(speedKmh, returning, this.model), dt);

    /* ── 2. 后轴抓地（手刹收紧 / 路肩松散面降抓地 / 松开恢复）────────────── */
    // V80：后轴抓地响应路肩松散面——压土路肩（|lateral|>8.4）时后轴目标抓地降到
    // shoulderRearGripAt(|lateral|)（V82 分段：[8.4,9.6] 恒 0.96、（9.6,10.1] 渐降至 0.93，
    // 见 DRIVE_MODEL / shoulderRearGripAt 注释），读作「上车肩车尾发飘」：
    // 后轴先于前轴失去附着的 GT3 层次，压到护栏前深砾石带真正脱附。
    // ⚠ 只降后轴抓地**目标**，不动 shoulderFactor/μ、不动 shoulderDragDecel、不动恢复 τ；
    //    既有摩擦圆 / 灵魂 12 / 路缘破坏 / 1.1g 纵向铁律逐位不变（测试 I / J 契约）。
    //    lateral 为步进前横向偏移（本步 0 段已算好，位于 8.4 判定可用作用域内）。
    const latAbs = Math.abs(lateral);
    // R13 · 路肩入口连续化（与 track/surface.ts:482 的 8.4→8.85 剖面过渡同窗）：
    //   旧式 `latAbs > 8.4` 硬开关令 200km/h 满刹跨 8.399→8.401 单步 ax 骤降 2.897m/s²
    //   (−25.2%)、gripLat −14.0%，而表面高度/滚阻在该段均连续。按 0.45m smoothstep
    //   渐入后 ≤8.4 与 ≥8.85 两端锚点逐位不变，中间无阶跃。
    const shoulderBlend = smoothStep01(SHOULDER_START_LAT, SHOULDER_START_LAT + 0.45, latAbs);
    const gripTarget = input.handbrake
      ? D.driftGripFloor
      : 1 - shoulderBlend * (1 - shoulderRearGripAt(latAbs));
    // V73 漂移细化：甩尾（slip 高）时后轴抓地恢复变慢（τ 随 slip 增大至
    // gripRecoverTau·(1+slipRecoverSlowK)）——车保持甩尾姿态稍久、渐进回稳，不瞬间咬合。
    const slipAbs = Math.abs(st.slip);
    const recoverTau =
      D.gripRecoverTau * (1 + D.slipRecoverSlowK * clamp(slipAbs / 0.5, 0, 1));
    st.rearGrip = damp(st.rearGrip, gripTarget, 1 / (input.handbrake ? D.gripDecayTau : recoverTau), dt);

    /* ── 3. 横向：yawRate = v·tan(δ)/L，摩擦圆钳 |v·yawRate| ≤ μg ─────── */
    // V21 砾石抓地深度渐变：|lateral| 8.4→0.86 .. 砾石带外缘(gravelOuter(s))→0.72，路面恒 1.0。
    // 现代径流弯砾石带加宽（外缘 13.5）⇒ 抓地随深度滑到带外缘；急弯砾石带外缘 11.1。
    // 跑宽上砾石（弯道外侧跑偏区）抓地随深度线性下滑，真正付出抓地代价。
    // R13 · 用 shoulderBlend 把 8.4→8.85 的入口渐入，≤8.4 恒 1、≥8.85 与旧式逐位相同。
    const gOuter = gravelOuter(s);
    const shoulderRaw =
      D.shoulderGrip - (D.shoulderGrip - D.gravelGripFloor) * clamp((latAbs - 8.4) / (gOuter - 8.4), 0, 1);
    const shoulderFactor = 1 - shoulderBlend * (1 - shoulderRaw);
    const mu =
      D.tyreMu *
      shoulderFactor *
      // A · GT3 胎温附着乘数（冷/热两端降、窗口内 1.0，smoothstep 无阶跃）
      tyreMuFactorFor(this.tyreTempC) *
      // V39 赛道局部抓地（AC 式材质 μ 分区：Karussell 混凝土 0.9 / 赛车线 1.02 / 修补面 ±3%）
      gripAt(s, lateral) *
      // 飞坡落地冲击：腾空落地后侧向抓地瞬降（0.25s 内 0.8×），落地后须稳住重心
      (this.landingTimer > 0 ? D.landingGripFactor : 1);
    // V6 横倾（bank）内倾帮助过弯（AC 式「倾角」物理）：路面朝弯内倾斜，重力沿坡面
    // 产生向弯内分力 g·sin(|bank|)，净可用横向抓地 = mu·g·cos(bank) + help·g·sin(bank)。
    // help = −sign(curv)·sign(bank)：内倾（sign 相反）⇒ help=+1 恒帮助（普通弯 |bank|≤5.5°，
    // +≤0.94 m/s²）；**V40 off-camber（反倾斜）注入段 sign 相同 ⇒ help=−1 恒减抓地**
    // （读作「反斜易滑/转向过度」——纽北 Hocheichen/Eschbach/Pflanzgarten/Brünnchen 标志）。
    // V39 Karussell 混凝土内坡（真实几何 s=KARUSSELL_S≈11957；注入 15°+基础横坡≈20°，内倾）⇒ help=+1
    // （掉入陡坡 AC 式拟真）。直道/起点 bank≈0 ⇒ help 项为 0，对 0-100/转弯半径回归无影响。
    const bankAbs = Math.abs(bank);
    const help = bankAbs > 1e-6 && (f.curvature ?? 0) !== 0 ? -Math.sign(f.curvature ?? 0) * Math.sign(bank) : 0;
    // R10 · 高横坡严格斜面极限（`bankedGripCap`，见其注释）：混合因子 t=smoothStep01
    //   (0.12,0.25,θ) —— 普通弯 |bank|≤5.5°(<0.12 rad) ⇒ t=0 **逐位不变**；Karussell
    //   0.357 rad ⇒ t=1 全严格式。help=0（直道 bank≠0 罕见）走 help≥0 分支保守值。
    const gripLatLin = mu * GRAVITY * Math.cos(bankAbs) + help * GRAVITY * Math.sin(bankAbs);
    const bankedT = smoothStep01(0.12, 0.25, bankAbs);
    const gripLat =
      bankedT > 0 ? gripLatLin * (1 - bankedT) + bankedGripCap(mu, bankAbs, help || 1) * bankedT : gripLatLin;
    // 路肩破坏动态 V2 —— 报告：路肩普遍高而凸，压上破坏动态强（比 V1 更真实）。
    // 分带（|lateral|）：
    //   路缘凸起（curb lip） 7.5~8.8 —— 高而凸，压上「顶一下」，向内推很强（×1.6）；
    //   土路肩（gravel）    8.8~10.1 —— 松散，持续拖拽（railLimit 之前，草地不可达）。
    // V25b 路缘惩罚加强（真实纽北「路肩很高，绝逼不能有吃路肩的想法」）：
    //   路缘带（7.5~8.8）curbTier 1.2 → **1.6**（更强向内推），curbYaw 系数 0.04 → **0.06**
    //   （更强横摆失稳，读作「压路缘弹跳失控前兆」）；砾石带（8.8~10.1）curbTier 仍 1.0 不动。
    // 随速增强：≤60km/h 无破坏（正常路面 / 低速完全不受影响），80km/h 达 V1 基线 1.0，
    //           160km/h 饱和 1.4×（速度越高破坏越强）。
    // 方向恒为向路内（减小 |lateral|）；整量被下方 cap 钳住 ⇒ 不突破摩擦圆 / yawRate 断言。
    const speedK =
      speedKmh <= 60 ? 0 : speedKmh >= 160 ? 1.4 : clamp((speedKmh - 60) / 20, 0, 1) * (1 + 0.4 * clamp((speedKmh - 80) / 80, 0, 1));
    const depth = latAbs > 7.5 ? clamp((latAbs - 7.5) / 2, 0, 1) : 0; // 7.5→0 .. 9.5→1
    const curbTier = curbTierAt(latAbs); // 路缘凸起很强（V25b：1.2→1.6；R18 8.8→9.0 连续衰减，消除断崖）
    const curbMag = depth * curbTier * speedK; // 0..2.24（速度/分带增强）
    // B · 单侧路缘双轮独立冲击：按左右轮各自 |lateral| 分别算 curbMag，横摆取差值
    // （单轮压缘 ⇒ 更强的不对称推头/甩尾）；双侧对称压缘时 diff≈0，退回旧「向路内」量级。
    // 幅值仍由下方 cap 钳住（不绕过摩擦圆）。
    const latL = lateral - HALF_TRACK_M;
    const latR = lateral + HALF_TRACK_M;
    const absL = Math.abs(latL);
    const absR = Math.abs(latR);
    const depthL = absL > 7.5 ? clamp((absL - 7.5) / 2, 0, 1) : 0;
    const depthR = absR > 7.5 ? clamp((absR - 7.5) / 2, 0, 1) : 0;
    const tierL = curbTierAt(absL);
    const tierR = curbTierAt(absR);
    const curbMagL = depthL * tierL * speedK;
    const curbMagR = depthR * tierR * speedK;
    const curbYaw = curbMag > 0 || curbMagL > 0 || curbMagR > 0 ? kerbAsymYaw(curbMagL, curbMagR, lateral) : 0;
    // V84 单侧压缘不对称量（K-1 根因修复）：kerbAsym = curbMagR − curbMagL。
    //   · 双侧对称压缘（diff=0）⇒ 0（退回「向路内」对称分量，B 块口径）；
    //   · 单侧右前轮压缘（curbMagR>curbMagL）⇒ >0（该侧轮顶起/卸载的不对称）。
    // 只作用于**压缘凸起带** [7.5,8.8]（kerbWin=1；路缘凸起带 tier 1.6 的主场）。
    //   ⚠ 窗口外：路面 |lat|≤7.5 或路肩 ≥8.8（9.5/10.1）⇒ kerbWin=0 ⇒ 逐位不变
    //   （0-100 / 100-0 / 18km/h 定半径 / K-2 后轴失附 / I 发飘 / F(c) 镜像恒等契约）。
    const kerbWin = kerbWinAt(latAbs);
    const kerbAsymEff = (curbMagR - curbMagL) * kerbWin;
    const kin = (v * Math.tan(st.steer)) / D.wheelbaseM + curbYaw;
    // 手刹时后轴抓地下降 ⇒ 允许比前轮附着略大的横摆（甩尾的「转」分量）
    // V57 AC 式载荷转移耦合（understeer/oversteer，勿回退）：弯中纵向载荷转移 ΔFz ∝ m·a_x·hCG/L，
    // 亚线性轮胎 ⇒ 载荷转移改变前后轴抓地不对称：
    //   · 制动入弯（a_x<0）：前轴加载/后轴卸载 → 后轴先饱和 → **甩尾（转向过度）→ 放宽 yaw**
    //   · 出弯加速（a_x>0）：后轴加载/前轴卸载 → 前轴先饱和 → **推头（转向不足）→ 收窄 yaw**
    // ⚠ 原 arcade 式 `loadK·0.06` 符号反了（制动收窄 yaw=「刹车稳」的街机稳定味）——
    //   V57 改为 AC 符号（制动放宽 yaw=trail-braking 甩尾）。幅值钳 ±loadBalanceGain、
    //   随速渐入（40→60km/h），**只调 yaw 分配，不动总摩擦圆 gripLat** ⇒ 制动距离/0-100/
    //   转弯半径@18km/h 基线不变（speedGate=0 时耦合为 0，drive_model 回归覆盖）。
    const axN = clamp(st.accel / D.brakeDecelMs2, -1, 1); // −1 急刹 .. +1 急加速
    // V59 AC 式轮胎力椭圆（grip circle）联合工况：横向抓地上限被纵向使用削。
    // (Fx/Fx_max)²+(Fy/Fy_max)²=1 ⇒ 纵向已用 axNorm 份时，横向上限沿椭圆降为
    // gripLat·(1 - gripEllipseGain·(1 - sqrt(1-axNorm²)))（增益 0.3，全刹降 ~18%，
    // 弱于 V57 过转信号 ⇒ 保 V57「制动入弯甩尾」回归）。
    // ⚠ 只削**横向**上限（cap/latUse），**不动纵向**（longAvail/driveAvail 仍用原 gripLat）：
    //   纯直线制动（latUse=0）/0-100（latUse=0）/18km/h 定半径稳态（axN≈0）均回归基线；
    //   联合工况（制动入弯/出弯加速）横向上限沿椭圆下降 ⇒ 拟真联合滑移（V52 铁律：数值为准）。
    const axNorm = Math.min(1, Math.abs(axN));
    const gripLatEff = gripLat * gripEllipseFactor(axNorm, D.gripEllipseGain);
    const balanceGate = clamp((speedKmh - D.balanceStartKmh) / 20, 0, 1);
    const loadBal =
      1 + clamp(-D.loadBalanceGain * axN, -D.loadBalanceGain, D.loadBalanceGain) * balanceGate;
    // V73 漂移细化：速度渐进甩尾增益（driftSpeedGain）——高速手刹甩尾更「转」，
    // 低速手刹掉头更温和。driftSpeedK：0@≤40km/h → 1@≥120km/h 线性。仍被 maxYawRate 钳。
    const driftSpeedK = clamp((speedKmh - 40) / 80, 0, 1);
    const driftYawBoost =
      (1 + (1 - st.rearGrip) * (0.35 + D.driftSpeedGain * driftSpeedK)) * loadBal;
    // V59：横向 yaw 上限用椭圆修正后的 gripLatEff（纵向占用削横向）——联合工况下
    // 制动入弯/出弯加速时横摆能力沿椭圆下降（AC 联合滑移），单轴稳态回归 gripLat。
    const cap = Math.min(
      D.maxYawRate,
      // V84 压缘顶起：单侧压缘（kerbAsymEff≠0）该侧轮压载增强 ⇒ 横向抓地不对称增强
      // ⇒ cap（yaw 上限）随压缘深度**升**（K-1 根因：原 curbYaw 被 cap 钳掉，maxYaw
      // 随深度单调降；现 cap 直接升 ⇒ maxYaw 不再单调降）。
      // ⚠ 只乘 cap（yaw 上限），不动 gripLatEff/latUse/longAvail/driveAvail ⇒ 摩擦圆
      // mech=min(demand,μg) / 总减速≤1.1g / 制动距离逐位不变；cap ≤ maxYawRate(0.9) 硬顶 ⇒ 有界。
      (gripLatEff / Math.max(av, D.refSpeedMs)) * driftYawBoost * (1 + D.kerbGripGain * Math.abs(kerbAsymEff))
    );
    // V3 轮胎侧偏非线性过渡：载荷利用率 u = |yawRate·v|/gripLat 接近极限（>0.85）时
    // 前轮侧偏角增大 → 抓地渐进下滑 → 转向响应渐钝（推头/滑移前兆），幅值 ≤4%。
    // 低速转弯利用率仅 ~0.5（不触发），故转弯半径 / 低速手感不受影响；只软化高速极限区。
    let yawTarget = clamp(kin, -cap, cap);
    const util = Math.min(1, Math.abs(st.yawRate * v) / gripLat);
    const soften = 1 - 0.04 * clamp((util - 0.85) / 0.15, 0, 1);
    yawTarget *= soften;
    // R20 · 飘移轮胎自回正横摆阻尼：后轴侧向力把车头向速度方向回摆（+K·rearGrip·slip），
    // 只在明显侧滑区(|slip|>0.08)渐入且低速渐出；正常驾驶 slope=0 ⇒ 逐位不变。
    const driftGate = smoothStep01(D.slipAlignStart, D.slipAlignFull, Math.abs(st.slip));
    if (driftGate > 0) {
      const alignYaw =
        D.slipAlignYawK * st.rearGrip * st.rearGrip * st.slip * driftGate * clamp(speedKmh / 30, 0, 1);
      yawTarget = clamp(yawTarget + alignYaw, -cap, cap);
    }
    // H2 飞坡空中转向削弱：腾空时轮胎离地无侧向抓地，横摆权威大降（0.2×）。
    //   · 保留角动量：下方 damp（yawResponseTau≈0.07s）是一阶滞后逼近 target，
    //     故 yawRate 不瞬跳，只平滑衰减到削弱后的 target（惯性保留）。
    //   · 落地平滑恢复：airborne 由阶跃 0.2→1，但 damp 把 yawRate 平滑拉回
    //     全幅（无 yawRate 跳变），配合 landingTimer 抓地瞬降语义不冲突。
    //   · 只削 yawTarget，不改 ground 抓地/摩擦圆/灵魂 12（空中无地面力，物理照常）。
    yawTarget *= this.airborne ? D.airborneYawFactor : 1;
    // 横摆响应随速度微调（±5% 内）：高速略增阻尼（更稳不飘），低速更跟手。
    const yawTau = D.yawResponseTau * (1 + 0.05 * clamp((speedKmh - 80) / 120, 0, 1));
    st.yawRate = damp(st.yawRate, yawTarget, 1 / yawTau, dt);

    /* 推头：请求横摆超过抓地上限 ⇒ 削速（前轮侧偏饱和的耗散） */
    const over = Math.abs(kin) - cap;
    const scrub = over > 0 ? Math.min(1.5, 0.02 * over * av) : 0;

    /* ── 4. 纵向力：电机（恒扭矩→恒功率）+ 制动（1.1g ABS）+ 阻力 ─────── */
    // V59 椭圆：横向实际使用 latUse 用椭圆修正后的 gripLatEff（纵占横削）；
    // 纵向可用 longAvail/driveAvail 仍用**原** gripLat（横轴）——纵向基线
    // （直线制动/0-100）不受椭圆影响，只受联合工况的横向占用削（AC 椭圆对称）。
    // R4 · 摩擦圆闭合修复（联合工况实测 1.27g > 预算 1.1g）：
    //   旧口径 `latUse = min(gripLatEff, |yaw·v|)` 只算椭圆削后的 0.82×μ（≈0.78g），
    //   而 `loadBal` 又把 yaw 上限抬 +10% ⇒ 实际横向已达 0.90g，但纵向预算只按 0.78g 扣；
    //   再加上 `scrub`（前轮侧偏饱和耗散 ≤1.5m/s²）在预算外另加 ⇒ 综合 √(0.90²+0.92²)=1.29g。
    //   R4：横向占用改按**真实横向加速度** `min(gripLat, |yaw·v|)`（含 loadBal 溢出），
    //   并把 scrub 计入同一摩擦预算（制动可用 = √(brakeMax²−lat²) − scrub）⇒
    //   √(lat² + (brake+scrub)²) ≤ brakeMax = 1.1g 恒成立；直线（lat=scrub=0）逐位不变。
    const latUse = Math.min(gripLat, Math.abs(st.yawRate * v));
    // R10 · 砾石制动预算接入 μ（旧：满刹恒按沥青 1.1g=10.79 与 μ 无关 ⇒ lat=9.5 砾石上
    //   制动上限是 μ·g≈6.8 的 1.59 倍，物理失真）。路面（|lat|≤8.4）**逐位不变**；
    //   路肩/砾石带（>8.4）brakeMax = min(1.1g, μ·g)（μ 已含 shoulderFactor 砾石衰减）。
    //   手刹经 :1123 min(handbrakeDecel, longAvail) 自动同步；driveAvail 不动（横向抓地
    //   本就走砾石 μ）。R7「满刹吸收」断言口径随之更新（slip 项不再被 1.1g 预算吸收）。
    // R13 · 同 shoulderBlend 渐入制动上限：≤8.4 恒 D.brakeDecelMs2、≥8.85 与旧式逐位相同。
    const brakeMax =
      D.brakeDecelMs2 - shoulderBlend * (D.brakeDecelMs2 - Math.min(D.brakeDecelMs2, mu * GRAVITY));
    const longAvail = Math.sqrt(Math.max(0, brakeMax * brakeMax - latUse * latUse));
    const driveAvail = Math.sqrt(Math.max(0, gripLat * gripLat - latUse * latUse));
    // V3 起步扭矩爬坡：0→12km/h 驱动极限从 90% 线性爬满（重车起步沉稳不窜，
    // 而非瞬时满扭矩「窜出去」）；≥12km/h 全扭矩（不影响 0-100 主体，见回归）。
    // 幅度 10%（±5% 内保守微调）——起步初段略柔、不窜，12km/h 后与 V2 一致。
    const launchK = speedKmh <= 12 ? 0.9 + 0.1 * (speedKmh / 12) : 1;
    const driveLimit = D.driveLimitN * launchK;
    // R18 · 大负荷电子节气门/涡轮一阶滞后：踩下 τ=0.1s（涡轮增压与进气填充建立，
    //   消除「0→1 瞬时满扭矩窜出去」），松开 τ=0.02s（ECU 断油回位快）；
    //   再乘开度权重 smoothStep01(0.2,0.6,thCmd) ⇒ 小开度巡航/滑行/刹车零滞后逐位保基线，
    //   仅大脚加速瞬态有可感迟滞（0-100 慢 ~0.1s，落在 (4.5,6.5)s 容差内）。
    const thCmd = clamp(input.throttle, 0, 1);
    const tauBase = thCmd > this.throttleEff ? D.throttleTau : D.throttleReleaseTau;
    const tau = tauBase * smoothStep01(0.2, 0.6, thCmd);
    this.throttleEff = tau > 1e-6 ? damp(this.throttleEff, thCmd, 1 / tau, dt) : thCmd;
    const motorForce =
      Math.min((D.powerW * D.driveEfficiency) / Math.max(av, 1), driveLimit) * this.throttleEff;

    // D · ABS 调制相位累加（**秒**；⚠ 勿改回 |v|·dt 弧长 —— 那是 8 cycles/m，
    // 频率 = 8·v Hz 会被 120Hz 步长混叠掉，实测 30m/s 时调制完全消失）。
    // 环绕到 [0,1) 防长时间运行浮点精度退化（absModulation 内部再取小数位）。
    this.absPhase = (this.absPhase + dt) % 1;
    let a = 0;
    // 本步机械制动减速度幅值（m/s²，≥0）——供路肩阻力合并后统一钳制（铁律 ≤1.1g）
    let brakeDecel = 0;
    // V3 怠速蠕行：D 挡松油门/松刹车低速缓慢滑行（≤5km/h），模拟液力变矩器怠速带
    // （重车蠕行沉稳不窜）；只在前进/静止、无刹车无手刹时生效，超 5km/h 即停（不叠加驱动）。
    // 幅度 0.45 m/s²（≈0.05g）—— 低速蠕行真实感；对 0-100 / 制动 / 巡航均无实质影响。
    if (v >= 0 && input.brake <= 0 && !input.handbrake && speedKmh < 5) a += 0.45;
    if (motorForce > 0) a += Math.min(motorForce / D.massKg, driveAvail);
    if (input.brake > 0) {
      if (v > BRAKE.stopSpeed) {
        // V3 渐进制动踏板感：brake 经 smoothstep 映射（小脚更渐进、大脚近线性），
        // brake=1 → 映射=1（制动距离 / ABS 1.1g 基线不变，见 drive_model 回归）。
        const b = clamp(input.brake, 0, 1);
        const bEff = b * b * (3 - 2 * b);
        // D · GT3 ABS 调制：联合工况（|axN|>0.92 且 latUse/gripLat>0.35）8Hz 方波
        // （占空比 0.82、深度 0.18）。直线满刹 latUse=0 ⇒ 不触发 ⇒ 100-0 基线逐位不变。
        // R12 · 横向占用阈值 0.55→0.35：旧值与 axN>0.92 的稳态窗宽仅 (0.55, 0.567]
        //   （解析：axN>0.92 ⇒ latUse ≤ √(10.79²−9.53²)=5.12=0.567·gripLat）⇒
        //   trail-braking（弯中重刹）ABS 几乎不可达（160km/h 全刹+转向 sweep 仅 2~3 帧）。
        //   0.35 后稳态窗 (0.35, 0.567]，联合重刹可持续 8Hz 调制；≤1.1g 契约由
        //   min(brakeDecelMs2, longAvail−scrub) 钳制不变；直线（latUse=0）逐位不变。
        const absActive = Math.abs(axN) > 0.92 && latUse / Math.max(gripLat, 1e-6) > 0.35;
        const absK = absActive ? absModulation(this.absPhase * 8, 0.82, 0.18) : 1;
        // R4 · scrub 计入摩擦预算（见 latUse 注释）：制动 + 侧偏耗散合计不越 1.1g 圆
        brakeDecel = Math.min(D.brakeDecelMs2, Math.max(0, longAvail - scrub)) * bEff * absK;
        a -= brakeDecel;
      } else a -= D.reverseAccelMs2; // 停稳后同键转倒车
    }
    if (input.handbrake) {
      // R20 · 手刹真实化：只锁后轴 ⇒ 减速度受后轴载荷 × 滑动 μ 限制（mu 含路面/路肩/胎温），
      // 并沿车头方向投影 cos(slip)（横甩时后轮滑动方向偏斜 ⇒ 纵向制动分量下降）。
      const hbRear = mu * GRAVITY * D.handbrakeRearLoadFrac * Math.abs(Math.cos(st.slip));
      a -= dir * Math.min(D.handbrakeDecel, hbRear, longAvail);
    }
    const drag = 0.5 * D.airDensity * D.dragCd * D.frontalAreaM2 * v * v;
    const roll = D.rollCrr * D.massKg * GRAVITY;
    if (dir !== 0) {
      a -= dir * ((drag + roll) / D.massKg);
      a -= dir * scrub;
      // 路肩附加阻力（V2 随速/分带增强，≤0.25 m/s²）
      // V21 砾石带（8.8-10.1）拖拽略增：max 0.12*1.4≈0.17 m/s²，跑宽上砾石真正变慢。
      // V71 路肩路感增强：砾石拖拽系数 0.12 → **0.20**（深砾石明显拖慢，AC「松散面
      // 吃轮」），随速 speedK 增强保留。只增纵向阻力，零改横向抓地/摩擦圆。
      const gravelDepth = latAbs > 8.8 ? clamp((latAbs - 8.8) / 1.3, 0, 1) : 0;
      a -= dir * (curbMag * 0.15 + gravelDepth * 0.2 * speedK);
      // V76 路肩/砾石滚动阻力（GT3 极端工况拟真 B 项，见 config/physics.SHOULDER）：
      //   压土路肩（|lat|>8.4）附加滚动阻力，深度 8.4→9.6 渐入、随速 0→40km/h 渐入。
      //   |lat|≤8.4 ⇒ 恒 0 ⇒ 100-0 制动 / 0-100 / 转弯半径基线逐位不变。
      // ⚠ 铁律：总纵向减速 = min(brakeDecel + shoulderDrag, ABS_MAX_DECEL) ——
      //   对 demand 单调、上限 1.1g（brakeDecel 已含 ABS 调制，此处只并入不放大）。
      // R7 · 侧滑砾石擦地阻力（GT3 切弯甩尾上砾石）：横向滑移角 slip 让轮胎在松散面上
      //   侧向刮削，额外吃掉纵向速度；旧式纵向阻力只看 |lat| 与车速，甩尾上砾石反而
      //   不掉速。Δa = 1.4·gravelDepth·|sin(slip)|·speedK（slip=0.3 @100km/h ≈ 0.41 m/s²），
      //   并入同一 shoulderDrag 预算（制动满额时被 min(…, ABS_MAX) 吸收 ⇒ 不叠加、不放大
      //   brakeDecel 上限；滑行时按预算外同额叠加，量级 ≤0.2 m/s²）；
      //   gravelDepth=0（路面）或 slip=0 ⇒ 恒 0，路面/直线基线逐位不变；左右镜像恒等。
      const gravelSlipDrag = gravelDepth * Math.abs(Math.sin(st.slip)) * 1.4 * speedK;
      // R20 · 飘移轮胎侧滑阻尼（全路面）：侧滑角越大横向刮擦耗散越强（旧式仅砾石有侧滑擦地，
      // 沥青甩尾不掉速 = 轮胎阻尼过小/滑冰感）。仅明显侧滑区渐入，正常驾驶（slip≈0）恒 0。
      const slipScrub =
        D.slipScrubK *
        mu *
        GRAVITY *
        smoothStep01(D.slipScrubStart, D.slipScrubFull, Math.abs(Math.sin(st.slip)));
      const shoulderDrag = shoulderDragDecel(latAbs, speedKmh) + gravelSlipDrag;
      a -= dir * slipScrub;
      a += brakeDecel - Math.min(brakeDecel + shoulderDrag, BRAKE.absMaxDecel);
    }

    // V4 纵向重力分量（AC 式「斜坡/倾角」物理）：上坡减速 / 下坡加速。
    // f.grade = 中心差分 dy/ds = sin(坡度角)；重力沿坡分量 g·sin α = g·grade。
    // 方向恒沿 ±s（重力只随坡向、不随车头）；乘 sign(v) 使掉头/倒车符号正确，
    // v=0 静止不滑（简化，无坡道溜车模型）。纽北 |grade|max≈0.072 ⇒ ≤0.71 m/s²，
    // 真实直道标定段 s=18350 |grade|≈0.003（旧合成 17200 作废）⇒ 重力项 ≤0.1 m/s²，落在回归容差内。
    // R9 · 倒车（v<0）不再反号：旧式乘 sign(v) 使「车头朝 +s 倒车」时重力沿坡分量反向
    //   （s=6745 grade=−0.150、v=−5m/s：倒车上坡反而 +1.47 m/s² 加速）；v>0 与静止 v=0
    //   逐位保持旧式（v=0 仍不溜车）。
    a -= GRAVITY * f.grade * (v < 0 ? 1 : Math.sign(v));

    let vNext = v + a * dt;
    if (vNext > D.maxSpeedMs) vNext = D.maxSpeedMs;
    if (vNext < -D.reverseMaxMs) vNext = -D.reverseMaxMs;
    if (input.brake > 0 && v > 0 && vNext < 0) vNext = 0; // 制动不一步跨进倒车
    if (
      input.throttle === 0 &&
      input.brake === 0 &&
      !input.handbrake &&
      dir !== 0 &&
      vNext * dir <= 0
    ) {
      vNext = 0; // 滑行阻力不把车推过零点
    }
    // R20 · 手刹静态保持：手刹是制动保持，不把车推过零点（旧式把 handbrake 排除在归零钳制外，
    // 0 速附近反复反向 ±0.1~0.2 m/s 振荡）；静止 + 手刹 ⇒ 恒 0（等同驻车制动）。
    if (input.handbrake) {
      if ((v > 0 && vNext < 0) || (v < 0 && vNext > 0)) vNext = 0;
      else if (v === 0) vNext = 0;
    }
    // A · 胎温单步（生热 ∝ 摩擦功，散热 ∝ T−ambient）。
    // ⚠ 用**本步**纵向力合力 a（含电机/制动/阻力）作 longUse —— 此刻 a 已积分完毕。
    // R15 · 生热源只计**轮胎摩擦功**：旧式把净加速度 a 直接当 longUse，滑行时 a 里含
    //   空气阻力（200km/h ≈1.1 m/s²，占滑行减速度 90%+）与重力沿坡分量 ⇒ 200km/h 纯
    //   滑行 10s 胎温 35→45.4°C（空气阻力不做功于轮胎，重力也不加热轮胎，违背物理）。
    //   现从 a 中剥离空气阻力与重力项（滚动阻力 = 轮胎滞回损耗，仍计生热；制动/驱动/
    //   路肩拖拽/侧滑擦地逐位不变）。直线滑行 10s/30s 温升 → 仅滚动阻力的 ~1°C 量级。
    const gradeComp = GRAVITY * f.grade * (v < 0 ? 1 : Math.sign(v));
    const aeroComp = dir !== 0 ? (dir * drag) / D.massKg : 0;
    const longTyre = a + aeroComp + gradeComp;
    this.tyreTempC = clamp(stepTyreTemp(this.tyreTempC, latUse, longTyre, v, dt), TIRE.tempAmbientC, 260);
    st.accel = (vNext - v) / dt;
    st.speed = vNext;

    /* ── 5. 侧滑角（手刹甩尾 / 恢复）──────────────────────────────────── */
    // 正 slip = 速度方向偏在车头左侧。左转（steer>0）时车尾右滑 ⇒ 速度偏右 ⇒ slip<0
    // V57 AC 载荷转移甩尾分量：制动入弯（loadBal>1）时后轴饱和、车尾滑出，slip 增负
    // （与 -st.steer 同向 ⇒ 左转甩尾 slip 更负），幅值 = oversteer·SLIP_OVERSTEER_GAIN。
    const oversteer = Math.max(0, loadBal - 1) * balanceGate;
    const slipTarget = input.handbrake
      ? clamp(-st.steer * 1.6, -0.5, 0.5)
      : clamp(
          // V84 压缘脱附滑移注入（K-1 根因修复）：单侧压缘（kerbAsymEff≠0）该侧前轮
          // Fz 卸载 ⇒ 有效侧向抓地不对称 ⇒ 该侧滑移（脱附），直接注入 slipTarget
          // （原 slip 通道不读 curbYaw —— 这是 K-1 maxSlip 只涨 0.0014 的根因）。
          // V86 P0-B（影子已验证）：删 `Math.sign(lateral)` —— 原 −sign·K·kerbAsymEff 在
          //   lateral→−lateral 时 sign 与 kerbAsymEff（=(curbMagR−curbMagL)·kerbWin，R/L 交换）
          //   同时反号 ⇒ 乘积**不变**，slip 项不随镜像反号 ⇒ F(c) 镜像恒等被破坏
          //   （mirrorSlipErr 0.01453）。删 sign 后 lateral→−lateral 时 kerbAsymEff 反号
          //   ⇒ slip 镜像恒等成立，F(c) 恢复（mirrorSlipErr 0.000398，36×；K-1 3/3 保持）。
          //   · −K·kerbAsymEff：单侧压缘非零、双侧对称（diff=0）归零，镜像反号 ⇒ F(c) 恒等；
          //   · 随深度单调（kerbAsym ∝ depthR·tierR·speedK）⇒ slip 单调递增可测；
          //   · 窗口 [7.5,8.8] 外恒 0（路肩 ≥8.8 / 路面 ≤7.5 逐位不变）；
          //   · slip 被 clamp ±0.35 有界（maxSlip<0.6 断言兼容）。
          -st.steer * (1 - st.rearGrip) * 0.9 -
            st.steer * oversteer * SLIP_OVERSTEER_GAIN -
            D.kerbSlipGain * kerbAsymEff,
          -0.35,
          0.35
        );
    st.slip = damp(st.slip, slipTarget, 1 / (input.handbrake ? 0.35 : D.gripRecoverTau), dt);

    /* ── 6. 积分（梯形速度；位移用 heading+slip）──────────────────────── */
    const vAvg = 0.5 * (v + vNext);
    const moveHeading = st.heading + st.slip;
    st.x += Math.sin(moveHeading) * vAvg * dt;
    st.z += Math.cos(moveHeading) * vAvg * dt;
    st.heading = wrapAngle(st.heading + st.yawRate * dt);
    // V73 物理撞击反弹：沿当前右向注入横向速度（撞护栏后向路内弹回，指数衰减）。
    // 正=朝 +right；撞墙时 latBounce 设为 −sign·railBounceK·av（背离墙向路内），
    // 只作用于横向位置（下步 closestS 重算 lateral），零改纵向速度/摩擦圆/1.1g。
    if (this.latBounce !== 0) {
      st.x += f.right.x * this.latBounce * dt;
      st.z += f.right.z * this.latBounce * dt;
      this.latBounce *= Math.exp(-D.railBounceTau * dt);
    }

    /* ── 7. 步进后沿路坐标 + 路面高程 ─────────────────────────────────── */
    s = track.closestS(st.x, st.z);
    f = track.at(s);
    dx = st.x - f.center.x;
    dz = st.z - f.center.z;
    const rn2 = f.right.x * f.right.x + f.right.z * f.right.z || 1;
    lateral = (dx * f.right.x + dz * f.right.z) / rn2;
    st.s = s;
    st.lateral = lateral;
    // V39 飞坡垂直动力学（AC 式）：坡顶 crest 腾空 / 自由落体 / 落地冲击。
    // 原实现 st.y=surfaceHeight 每帧硬贴（车永不腾空）。真实北环 Flugplatz/Schwedenkreuz/
    // Pflanzgarten 是标志性飞坡：过坡顶时表面骤降、车保留上坡垂直惯性 → 腾空（轮胎离地），
    // 落地后侧向抓地瞬降（landingGrip），须稳住重心再转向 —— 读作「跳台」手感。
    // V52 AC 式路缘/路肩拟真：按**左右轮迹**路面高程定车身高度与侧倾（原只按车中心采样）。
    // 压路缘时车中心在路缘内缘(lat≈7.0)：原 body 贴 roadY、右轮在 8.0 石条平台(roadY+0.15)
    // ⇒ 右轮沉入石条 0.15m 且无侧倾（AC 应读作「顶一下」右高左低）。现按左右轮迹平均定高、
    // 按高程差定侧倾：右轮上石条 → body 升 (hL+hR)/2、右高左低 atan((hR−hL)/轮距)。
    // 车中心在路面（正常驾驶/横坡/飞坡对称）hL≈hR ⇒ 零变化；仅近路缘/路肩边缘生效，
    // 故 V39 飞坡垂直动力学、横坡、正常手感均不受影响（回归断言覆盖）。
    const hL = surfaceHeight(s, lateral - HALF_TRACK_M);
    const hR = surfaceHeight(s, lateral + HALF_TRACK_M);
    const surfaceY = (hL + hR) / 2;
    const surfTilt = Math.atan2(hR - hL, HALF_TRACK_M * 2); // 右高=+（step9 视觉 roll 取 +surfTilt）
    // R17 · kerb hop 横向冲击：左右轮迹高差的帧间变化率尖峰（右轮横越石条内缘瞬间
    //  dH 0→0.15+bank，60fps 下 ~1-2 帧完成 ⇒ dHRate ≈4.5 m/s；普通弯 dH 恒定 ≈0）。
    //  注入 R126 撞墙晃动通道（impactRollOscVel，ω=8/ζ=0.5 ⇒ 一次清晰「哐当」回摆），
    //  同 surfTilt 同号（右被顶起 → 朝右倾摆）；只贴地帧生效，腾空/首帧零差分。
    //  ⚠ 零改 step7 垂直动力学（st.y/vy/airborne）与摩擦圆 —— 纯体感通道。
    if (!this.airborne && this.surfaceInit) {
      const dh = hR - hL;
      this.kerbHopCooldown = Math.max(0, this.kerbHopCooldown - dt);
      if (
        Number.isFinite(this.lastDH) &&
        dt > 0 &&
        Math.abs(st.lateral) > D.kerbHopLatMin &&
        this.kerbHopCooldown <= 0
      ) {
        const dhRate = (dh - this.lastDH) / dt;
        if (Math.abs(dhRate) > D.kerbHopRateMin) {
          // 单次注入钳 0.1 rad/s（撞墙单次量级 rollGain·av≈0.044~0.088）+ 冷却 0.15s，
          //  防 kerb 平台/路肩剖面上 dH 连续缓变帧反复叠加（探针实测无冷却累积 0.957 rad/s 过猛）
          const kick = clamp(FREE_BODY_IMPACT_OSC.rollGain * dhRate * D.kerbHopOscK, -0.1, 0.1);
          this.impactRollOscVel += kick;
          this.suspShockTimer = SUSP_SHOCK_S;
          this.kerbHopCooldown = KERB_HOP_COOLDOWN_S;
        }
      }
      this.lastDH = dh;
    } else {
      this.lastDH = NaN; // 腾空期清差分（落地帧不与腾空前状态差分）
    }
    this.landingTimer = Math.max(0, this.landingTimer - dt);
    if (!this.surfaceInit) {
      // 首帧：直接贴地初始化（不计算 vGround，防 lastSurfaceY=0 爆掉）
      st.y = surfaceY;
      this.vy = 0;
      this.lastSurfaceY = surfaceY;
      this.surfaceInit = true;
    } else {
      // R4 · 气动下压等效重力：gEff = g + k·v² —— 只在**真实腾空**（airTime ≥ DOWNFORCE_MIN_AIR）生效，
      // 缩短滞空/加大落地冲击；贴地帧与路肩/路缘高频微跳（<0.15s，属悬挂行程吸收）逐位沿用 GRAVITY
      // ⇒ 路面/路肩/路缘既有标定（含 V79 救车、微起伏触发条件）零改动。
      const gEff = GRAVITY + (this.airborne && this.airTime >= DOWNFORCE_MIN_AIR ? DOWNFORCE_ACCEL_K * vAvg * vAvg : 0);
      this.vy -= gEff * dt;
      if (this.airborne) {
        // 腾空：自由落体（重力已加）
        this.airTime += dt;
        st.y += this.vy * dt;
        if (st.y <= surfaceY) {
          // C · 落地：撞击垂直速度 |vy| 注入一次悬挂压缩（复用 pitch 通道点头/抬头余韵，
          // 幅值有界 ≤ pitchLimitRad·0.5）；|vy|>4m/s 且本次腾空未弹跳过 ⇒ 一次小反弹
          // （restitution 0.18），弹起后 airborne 保持、bounceUsed 置位 ⇒ 下次落地 vy 归零。
          const impactVy = Math.abs(this.vy);
          st.y = surfaceY;
          // R4 · 落地刮擦掉速：硬着地按撞击垂向速度线性损失 0~6%（2 m/s 阈值，同步扣 vNext
          // 使本节余下护栏分支与下一步同口径）
          const landScrub =
            this.airTime >= LAND_SCRUB_MIN_AIR ? Math.min(LAND_SCRUB_MAX, Math.max(0, (impactVy - 2) * LAND_SCRUB_PER_MS)) : 0;
          if (landScrub > 0) {
            vNext *= 1 - landScrub;
            st.speed = vNext;
          }
          this.landPitchKick = clamp(-this.vy * 0.02, -D.pitchLimitRad * 0.5, D.pitchLimitRad * 0.5);
          this.suspShockTimer = SUSP_SHOCK_S; // R17 · 落地帧起减震不对称（快吸慢放）
          if (impactVy > 4 && !this.bounceUsed) {
            this.vy = impactVy * 0.18; // 反弹（向上）
            this.bounceUsed = true;
            this.landingTimer = D.landingGripTime;
          } else {
            this.airborne = false;
            this.vy = 0;
            this.airTime = 0;
            this.landingTimer = D.landingGripTime;
          }
        }
      } else if (surfaceY >= st.y) {
        // 贴地且表面抬升/持平：车被托上，记录向上垂直速度（上坡惯性，供过顶腾空）
        const vGround = (surfaceY - this.lastSurfaceY) / dt;
        st.y = surfaceY;
        // R12 · 横坡攀爬分量剥离（写入端）：横跨横坡（Karussell 内板 20.5°）时 vGround 含
        //   |latRate|·tan(|bank|) 的「坡面攀爬速度」——车仍贴坡、不是上抛初速。若保留进
        //   vy，越过横坡回平处（下降沿、当帧 bank→0）判据端 bankKick 扣不到攀爬峰值
        //   （探针实测：攀爬期 vy/climb=0.94~0.99 稳定 ⇒ 跟随假设成立；越板下降沿 vy
        //   保留峰值 9.58 而当帧 climb≈0 ⇒ maxVy 4.35 假起飞 + 落地抓地损失 0.26s）。
        //   剥离后 vy 只保留台阶/纵坡跟随分量；普通弯 bank≤0.12 因子 0（逐位不变）。
        const bankAbsW = Math.abs(f.bank ?? 0);
        const latRateW = Number.isFinite(this.latPrev) && dt > 0 ? (st.lateral - this.latPrev) / dt : 0;
        const climbW = smoothStep01(0.12, 0.25, bankAbsW) * Math.abs(latRateW) * Math.tan(bankAbsW);
        this.vy = Math.max(this.vy, Math.max(0, vGround - climbW));
      } else {
        // 表面下降：车保留垂直惯性 —— 若仍在上抛（vy>0）则腾空，否则跟随缓坡
        // R8 · 扣掉纵坡跟随分量（gradeKick，上坡为正）：上坡贴地时 vy≈v·grade 是纵坡跟随
        //   速度、不是上抛初速（见文件顶部 R8 注释）；平路/下坡 gradeKick=0 ⇒ 原行为不变
        //   ×1.15 余量：vy 由上几帧（更大 grade/横向抬升叠加）写入，略高于当前 v·grade
        // R9 · 路缘带下坡/S 弯小台阶保护：surfaceY 在这里含左右轮迹的**横向路缘台阶**
        //   （0.15m，|lat|∈[7,8.85] 的 KERB_LIP），压缘横越时 vGround 先正后负，vy 保留的
        //   那一点正值（0.1~0.5 m/s）在下降沿被误判腾空（实测 s=7330 下坡 S 弯 120km/h
        //   压内缘 1.5s 内 94/180 帧 airborne、连续 0.72s 飞出 13m；s=6360 下坡满刹 61 帧）。
        //   阈值：真坡顶（中心线）仍 0.02；路缘带内要求 vy−gradeKick > 0.9 m/s（≈4cm 跳高）
        //   才起飞 ⇒ 小台阶按贴地跟随，真实强上抛（>0.9）仍保留。
        //   ⚠ 只对**明显下坡**（grade ≤ −2%）的路缘带生效：平路压缘的小跳是现有标定（gt3 H
        //   路肩救车 180km/h 等）的一部分，平路逐位保持 R8 基线。
        const inKerbBand = Math.abs(st.lateral) >= 7.0 && Math.abs(st.lateral) <= 8.85;
        const kerbDescend = inKerbBand && (f.grade ?? 0) <= -0.02;
        const liftThresh = kerbDescend ? 0.9 : 0.02;
        const gradeKick = Math.max(0, v * (f.grade ?? 0)) * 1.15;
        // R12 · 横坡跟随扣除（bankKick，判据端兜底）：横坡中段的局部表面下降仍需扣除
        //   当帧攀爬分量（越板下降沿的治本在写入端剥离，见 surfaceY>=st.y 分支注释）。
        //   混合因子沿用 bankedGripCap 的 smoothStep01(0.12,0.25,|bank|)：普通弯
        //   bank≤5.5° 项精确为 0（逐位不变）；latRate 由上一帧 lateral 差分
        //   （latPrev 在分支链尾统一更新；teleport/reset 后首帧 NaN ⇒ 0，不误扣）。
        const bankAbs2 = Math.abs(f.bank ?? 0);
        const latRate = Number.isFinite(this.latPrev) && dt > 0 ? (st.lateral - this.latPrev) / dt : 0;
        const bankKick = smoothStep01(0.12, 0.25, bankAbs2) * Math.max(0, Math.abs(latRate) * Math.tan(bankAbs2)) * 1.15;
        if (this.vy > liftThresh && this.vy - gradeKick - bankKick > liftThresh) {
          this.airborne = true;
          this.airTime = 0;
          this.bounceUsed = false; // 新一次腾空 ⇒ 允许一次落地反弹
          st.y += this.vy * dt;
        } else {
          const vGround = (surfaceY - this.lastSurfaceY) / dt;
          st.y = surfaceY;
          this.vy = vGround;
        }
      }
      this.lastSurfaceY = surfaceY;
      // R12 · latPrev 统一更新：写入端剥离与判据端 bankKick 共用同一帧差分基准
      //（写入/下降两分支互斥 ⇒ 在分支链尾更新保证两处读到的都是上一帧 lateral）。
      this.latPrev = st.lateral;
    }

    /* ── 8. 护栏碰撞（空气墙软区 + 实体硬钳 + 分级撞击 + 柔化刮擦）────────── */
    // V88.1 栏杆体验细化（用户「空气墙、实体边界细化、分级撞击反馈、柔化低速蹭栏杆」）：
    //   · 空气墙软区：车外缘 ∈ [railInner−softZone, railInner] 渐进横向阻力（向路内推，
    //     速度加权：高速先软减速防砸硬墙、低速可贴到 railInner）+ 纵向微减速。
    //   · 实体硬钳：车外缘 > railInner（= guardrailLateral − railClearance）⇒ 推回 railLimit
    //     （= min(现代弯设计上限, 护栏内缘−半宽)，P0-1 穿透≤0 保持）。
    //   · 分级撞击反馈（按法向撞击速度 av）：av>impactStrong 重撞（强 latBounce ×1.5 +
    //     强二阶晃动 ×1.5 + onImpact 强）；1.2<av≤impactStrong 中撞（现 railKeep 0.9 +
    //     二阶晃动，保持）；av≤1.2 刮擦（onScrape，不触发撞击演出）。
    //   · 柔化低速蹭栏杆：刮擦分支 scrapeVMax 封顶 + exp(−scrapeDragK·dt) 渐进摩擦
    //     （替换 railContactTime>0.35 ⇒ speed=0 硬钳；高速单次撞击 railKeep 0.9 保速不封顶，
    //     不破坏护栏 0 帧 / 100-0 / K-1）。
    // V90 · ①硬钳判据带 wallHysteresis 迟滞（railLimitAt 钳位后 OBB 外缘=railInner，`>` 在
    //   浮点/软区推回下不稳 ⇒ 真实转向顶墙 wallLocked 一次都不触发，审计 §3.0 P0）；
    //   ②软区**不清零** rc（仅远离护栏的 else 分支才清零）——真实顶墙 rc 连续累计 >0.35；
    //   ③判据/钳位用 OBB 外接横向半宽（含车长投影项，车斜置时角点才是真正贴墙点），
    //   与 railLimitAt 的 heading 参数同源（审计 §3.4.3 渲染 bbox 真源）。
    this.impactCooldown = Math.max(0, this.impactCooldown - dt);
    const roadHeading = Math.atan2(f.tangent.x, f.tangent.z);
    // V90 · 车 heading 与道路切向夹角（rad）；headingOffset=0（车平行墙）走原口径逐位一致。
    // R8 · 放宽 ±0.6(34°) → ±π/2：旧钳在 45°/60° 甩尾时把 OBB 横向投影截断，车角点真实
    //   越过护栏内缘 —— 45° 残差 ≈0.25m、60° ≈0.44m（proj 真值 2.786/3.189 m vs 钳后
    //   2.536/2.720 m）。proj 公式 (半宽·|cos| + 半长·|sin|) 在 [0, π/2] 单调增，到 π/2
    //   达最大（=半长 2.7475），|offset|>π/2 仍 clamp π/2 保守不低估 ⇒ 任意 heading 穿透 ≤0。
    //   · 正常行驶 |offset|<0.3（17°）与全部既有 wallLocked/railKeep/软区测试（车平行墙顶墙）
    //     逐位不变；仅「贴墙 + 大角度甩尾」时更早被钳回（≤0.26m 内缩）、sustainedGraze 的
    //     |sin|≤0.16 判据也不再误把小角度规则套到大甩尾上。
    const headingOffset = clamp(wrapAngle(st.heading - roadHeading), -Math.PI / 2, Math.PI / 2);
    // V89 · 护栏**实际**梁内缘（弯道弦切内移后，guardrail.ts 单源 railInnerAt）。
    // ⚠ 必须与 railLimitAt 同源（同减 railCurveMargin）：车被钳到 railLimit 时外缘 = 梁实际
    // 内缘（贴墙判定 `outerEdge>railInner` 可靠触发，否则 railLimit 钳到判定内侧 0.3mm ⇒
    // 贴墙累计/刮擦静默失效 —— V89 实测 railInner 用 guardrailLateral−railClearance 时 rc 0.12s）。
    // V91 · 先算一次 railInner，复传给 railLimitAt（innerOverride）——避免两函数各自
    // getTrack().at(s) 重复采样（审计 §3.7：每帧 3 次 → 1 次 railCurveMargin 采样）。
    const railInner = railInnerAt(s); // 护栏梁内缘（guardrailLateral − railClearance − 曲率余量）
    const airStart = railInner - D.softZone; // 空气墙软区内缘（车外缘越过即进入软区）
    // V90 · OBB 外接横向半宽（含车长投影项）：车斜置时角点才是真正贴墙点，判据/钳位同源。
    const obbHalfWidth =
      this.halfWidthM * Math.abs(Math.cos(headingOffset)) +
      CAR_HALF_LENGTH * Math.abs(Math.sin(headingOffset));
    const outerEdge = Math.abs(lateral) + obbHalfWidth; // OBB 角点横向投影（真实车外缘）
    // R20 · 本帧「运动方向压向护栏」的法向分量比例（0=平行贴墙，1=垂直压墙）：
    //  用于区分「压墙顶住」（持续墙摩擦/停住）与「平行贴墙滑行」（可加油沿墙驶离，不锁死）。
    let pressIntoWall = 0;
    /** R20 · 是否在「压墙」：运动法向压墙分量 >0.02 或方向盘打向护栏（低速停住时 yawRate→0
     *  仍保持压墙判定，避免停下后松开墙摩擦又被油门蠕动）。平行贴墙（steer=0/离墙舵）为 false。 */
    let pressingWall = false;
    const wasHard = this._railHardContact;
    if (outerEdge > railInner - D.wallHysteresis) {
      // ── 实体硬钳（P0-1 穿透≤0：车 OBB 角点不越护栏内缘）──
      this._railHardContact = true;
      // R4 · 小角度高速贴墙 = 刮擦而非顶墙：rc>0.35 旧式一视同仁按墙摩擦削停（实测 200km/h
      // 贴墙 2–5° 0.3s 内 141→3km/h 直接停死）。现仅「明显顶墙（|headingOffset|>6.9° 或
      // 低速<29km/h）」才进入削停/重置撞击；小角度持续贴墙走轻耗散 + 保留切向速度。
      const sustainedGraze =
        this._railContactTime > 0.35 && Math.abs(Math.sin(headingOffset)) <= 0.16 && av >= 8;
      const sign = lateral > 0 ? 1 : -1;
      // R20 · 贴墙接触力学（根治「车与护栏两个模型互卡」）：
      //  ① 车头对齐（接触力矩）：heading 向护栏最近切向指数收敛——撞墙时车角被墙顶回、
      //     车头被挤正沿墙滑行，不再斜插 50°~90° 卡死在护栏上。仅在「确实在压墙」时作用
      //     （前进/倒车运动方向压墙，或方向盘打向护栏）；倒车离墙 + 反打方向时墙不产生
      //     回正力矩（否则车永远转不出去，V92(2) 倒车脱困失效）。
      //  ② 对齐后用**对齐后的 OBB** 重新求 railLimit 再钳位（OBB 横向投影在 66.5° 附近
      //     取极大：>66.5° 向 0 对齐时 proj 反而变大，必须用新 heading 重算，穿透仍 ≤0）
      const offPre = wrapAngle(st.heading + st.slip + (vNext < 0 ? Math.PI : 0) - roadHeading);
      const pressPre = Math.max(0, sign * Math.sin(offPre));
      const steerIntoWall = input.steer * sign > 0.05;
      if (pressPre > 0.004 || steerIntoWall) {
        let alignOff = wrapAngle(st.heading - roadHeading);
        if (alignOff > Math.PI / 2) alignOff -= Math.PI;
        else if (alignOff < -Math.PI / 2) alignOff += Math.PI;
        st.heading = wrapAngle(
          st.heading +
            clamp(-alignOff * D.railAlignK * dt, -D.railAlignMaxRate * dt, D.railAlignMaxRate * dt)
        );
      }
      const offAligned = clamp(wrapAngle(st.heading - roadHeading), -Math.PI / 2, Math.PI / 2);
      const railLimitAligned = railLimitAt(s, D.railLimit, this.halfWidthM, offAligned, railInner);
      const lat = sign * railLimitAligned;
      st.x = f.center.x + f.right.x * lat;
      st.z = f.center.z + f.right.z * lat;
      // R4 · 硬钳车高改左右轮迹平均（同 step7 / 软区口径）并归零垂直速度：
      //   旧式 `st.y = surfaceHeight(s, lat)` 单点取值，与 step7 的轮迹均值差 ~0.02–0.15m
      //   ⇒ 贴墙多帧后 lastSurfaceY 与 surfaceY 错位、vGround 累积虚假 vy（180km/h 贴栏 0.45s
      //   实测 vy +6.9m/s → 离墙瞬间弹起 2.4m）。现与软区同源：轮迹均值贴地 + vy=0 + airborne=false。
      const hLR = 0.5 * (surfaceHeight(s, lat - HALF_TRACK_M) + surfaceHeight(s, lat + HALF_TRACK_M));
      st.y = hLR;
      this.vy = 0;
      this.airborne = false;
      // V77 P1 修复：护栏推回后同步表面基准（lastSurfaceY）与垂直状态，否则下一帧 step7 的
      // vGround=(surfaceY−lastSurfaceY)/dt 把横向位置跳变造成的表面高差放大成虚假垂直速度。
      this.lastSurfaceY = st.y;
      st.lateral = lat;
      st.slip *= 0.5;
      // ③ 运动方向相对道路切向（倒车 +π）；法向压墙比例 pressIntoWall ∈[0,1]（平行=0，垂直=1）
      const moveOff = wrapAngle(st.heading + st.slip + (vNext < 0 ? Math.PI : 0) - roadHeading);
      const sinMove = Math.sin(moveOff);
      const cosMove = Math.cos(moveOff);
      pressIntoWall = Math.max(0, sign * sinMove);
      pressingWall = pressIntoWall > 0.02 || steerIntoWall;
      // R20 · 贴墙接触累计只统计「压墙」（压向护栏或方向盘打向护栏）；平行滑行/离墙倒车
      //   按同速率回落（不再一贴几何边界就永久累计 ⇒ 贴墙平行滑行可加油驶离不被锁死）。
      if (pressingWall) this._railContactTime += dt;
      else this._railContactTime = Math.max(0, this._railContactTime - dt);
      const vInto = Math.abs(vNext) * pressIntoWall;
      if (
        this.impactCooldown <= 0 &&
        av > 1.2 &&
        !sustainedGraze &&
        (!wasHard || vInto > 1.2)
      ) {
        // ── 中撞 / 重撞（分级撞击反馈）──
        this.impactCooldown = D.impactCooldown;
        // R20 · 法向速度被墙吸收：只保留切向分量（平行撞击 cos=1 ⇒ 逐位保持 0.9v 契约）
        st.speed = vNext * D.railKeep * Math.abs(cosMove);
        const strength = clamp(av / 25, 0.12, 1);
        this._lastImpactStrength = strength;
        this.onImpact?.(strength, st.x, st.y + 0.7, st.z);
        if (av > D.impactStrong) {
          // V88.1 重撞（av>6）：强 latBounce（×1.5）+ 强二阶晃动（×1.5）—— 砸墙反馈更硬。
          this.latBounce = clamp(-sign * D.railBounceK * av * 1.5, -D.railBounceMax, D.railBounceMax);
          this.impactRollOscVel += FREE_BODY_IMPACT_OSC.rollGain * av * 1.5;
          this.impactPitchOscVel -= FREE_BODY_IMPACT_OSC.pitchGain * av * 1.5;
        } else {
          // V88.1 中撞（1.2<av≤6）：现 railKeep 0.9 + 二阶晃动（保持 V73/V88 契约）。
          this.latBounce = clamp(-sign * D.railBounceK * av, -D.railBounceMax, D.railBounceMax);
          this.impactRollOscVel += FREE_BODY_IMPACT_OSC.rollGain * av;
          this.impactPitchOscVel -= FREE_BODY_IMPACT_OSC.pitchGain * av;
        }
      } else if (av > 1.2) {
        // 冷却中高速刮擦（撞后 0.35s 内）：轻微耗散，**不封顶**（保 0.9v 衰减，单次撞击演出）
        // R4：持续小角度贴墙（sustainedGraze）改 0.35× 耗散（约 −1.2% 速度/0.05s，可恢复）。
        st.speed = vNext * Math.exp(-D.scrapeDragK * (sustainedGraze ? 0.2 : 0.5) * dt);
      } else {
        // V88.1 低速刮擦（av≤1.2）：柔化 —— 渐进摩擦 + scrapeVMax 封顶（油门不能超，
        // 修 P0-2 沿墙加速 bug「不再 101km/h」）。不硬停（替换 railContactTime>0.35⇒0）。
        st.speed = vNext * Math.exp(-D.scrapeDragK * dt);
        if (Math.abs(st.speed) > D.scrapeVMax) st.speed = Math.sign(st.speed) * D.scrapeVMax;
      }
      // V88.1 刮擦反馈 0..1（贴墙刮擦强度；Game 读驱动振动/音效）
      this._scrapeFeedback = clamp(av / D.scrapeVMax, 0, 1);
      if (av <= 1.2) this.onScrape?.(this._scrapeFeedback);
      // V88 低速持续顶墙不再一帧弹离（av<4 ⇒ 清除 latBounce，车贴墙顶住而非反复弹回）
      if (av < 4) this.latBounce = 0;
      // V90 · 持续贴墙锁死（rc>0.35）速度削到 0 统一在分支外应用（见下方注释）——
      // 原实现放本分支 ⇒ 软区帧油门重加速、平衡 ~1.7km/h，wallLocked 永不触发。
    } else if (outerEdge > airStart) {
      // ── 空气墙软区（渐进横向阻力 + 纵向微减速）──
      // V90 · 软区**不清零** rc（审计 §3.0 P0：软区无条件 `_railContactTime=0` 使真实转向
      // 顶墙时 rc 被反复清零，连续 0.35s 永远凑不满 ⇒ wallLocked 恒 false、Game 轮速钳 0
      // 永不执行）。仅远离护栏的 else 分支（outerEdge ≤ airStart）才清零。软区其余逻辑
      // （横向 push、纵向微减速）保持；_wallLocked 在分支外统一计算。
      const sign = lateral > 0 ? 1 : -1;
      // R20 · 软区帧同样记录运动压墙分量（供分支外贴墙摩擦判定：远离墙/平行滑行不锁死）；
      //   软区是贴墙接触的缓冲近似，压墙时同样给「车头对齐护栏切向」接触力矩（否则车以
      //   10°~30° 斜角停在软区里被墙摩擦削到 0、油门永远顶不动 = 另一形态的「卡住」）。
      const steerIntoWall2 = input.steer * sign > 0.05;
      const off2Pre = wrapAngle(st.heading + st.slip + (st.speed < 0 ? Math.PI : 0) - roadHeading);
      const pressPre2 = Math.max(0, sign * Math.sin(off2Pre));
      // ⚠ 仅「运动压墙且方向盘未继续打向墙」时才给软区对齐力矩：持续打舵顶墙（steer·sign>0.05）
      //   是驾驶者主动压墙，车辆应被墙摩擦削停（V88/V89/V90/V92 契约），软区不额外回正。
      if (pressPre2 > 0.004 && input.steer * sign <= 0.05) {
        let alignOff2 = wrapAngle(st.heading - roadHeading);
        if (alignOff2 > Math.PI / 2) alignOff2 -= Math.PI;
        else if (alignOff2 < -Math.PI / 2) alignOff2 += Math.PI;
        st.heading = wrapAngle(
          st.heading +
            clamp(-alignOff2 * D.railAlignK * dt, -D.railAlignMaxRate * dt, D.railAlignMaxRate * dt)
        );
      }
      const off2 = wrapAngle(st.heading + st.slip + (st.speed < 0 ? Math.PI : 0) - roadHeading);
      pressIntoWall = Math.max(0, sign * Math.sin(off2));
      pressingWall = pressIntoWall > 0.02 || steerIntoWall2;
      // R20 · 软区「压墙」同样累计贴墙时间（V90 审计：真实转向顶墙需连续累计 >0.35 才锁死）；
      //   压墙中断则同速回落（贴墙平行滑行/离墙不累计 ⇒ 可加油沿墙驶离）。
      if (pressingWall) this._railContactTime += dt;
      else this._railContactTime = Math.max(0, this._railContactTime - dt);
      const t = (outerEdge - airStart) / D.softZone; // 0..1 渐进（软区深度）
      // 纵向微减速（高速接近先软减速防砸硬墙；渐进 t，低速微乎其微可贴 railInner）
      st.speed *= Math.exp(-D.scrapeDragK * 0.4 * t * dt);
      // 横向渐进推回路内：位置修正（每帧小量，渐进 t × 速度加权）—— 高速强（先软减速）、
      // 低速弱（可贴到 railInner 硬钳）。⚠ 用**位置修正**而非 latBounce（速度惯性）：软区
      // 推回后 lat 变化 → surfaceHeight 变化，若走 latBounce 会 vGround 尖峰致短暂 airborne
      // （实测 softZone=0.3 ⇒ G 块 airFrames 0→5）。同步 st.y/lastSurfaceY（同 V77 P1 硬钳口径）。
      const push = D.softWallK * t * clamp(av / 5, 0, 1) * dt;
      const newLat = lateral - sign * push;
      st.x = f.center.x + f.right.x * newLat;
      st.z = f.center.z + f.right.z * newLat;
      // ⚠ 车高须用**左右轮迹平均**（同 step7 口径 surfaceHeight(newLat±HALF_TRACK)），
      // 不能用单点 surfaceHeight(s,newLat)—— 路肩横坡下单点 vs 左右轮迹平均差 ~0.019m，
      // lastSurfaceY 错位 ⇒ 下帧 vGround=(surfaceY−lastSurfaceY)/dt 尖峰 ⇒ vy 2.37 ⇒ 腾空
      // （G 块 airFrames 0→23）。同步 st.y/lastSurfaceY（同 V77 P1 硬钳口径）。
      const hL2 = surfaceHeight(s, newLat - HALF_TRACK_M);
      const hR2 = surfaceHeight(s, newLat + HALF_TRACK_M);
      st.y = (hL2 + hR2) / 2;
      st.lateral = newLat; // ⚠ 同步 lateral（否则下帧 st.lateral 旧值 ≠ st.y 表面，车 y 与表面错位）
      this.lastSurfaceY = st.y;
      // ⚠ 软区推回是**横向**（路肩剖面表面随 lat 变化），非真实上坡 —— 钳 vy=0 + 贴地
      // （airborne=false），车贴地横向推回；真实 s 前进上坡惯性由下帧 step7 重算。
      this.vy = 0;
      this.airborne = false;
      // 软区弱刮擦反馈（×0.3，非贴墙刮擦）
      this._scrapeFeedback = clamp(av / D.scrapeVMax, 0, 1) * 0.3;
    } else {
      // V90 · 仅**远离护栏**（outerEdge ≤ airStart）才清零 rc / wallLocked —— 软区不清零、
      // 硬钳累计（见上方软区注释），真实转向顶墙 rc 才能连续累计凑满 0.35s。
      this._railContactTime = 0; // 远离护栏重置贴墙累计
      this._wallLocked = false; // 远离护栏解除贴墙锁死
      this._scrapeFeedback = 0;
      this._railHardContact = false; // R20 · 离开硬接触（下次贴墙按新撞击触发反馈）
    }

    // V90 · 持续贴墙锁死（统一在硬钳/软区分支外应用）：railContactTime>0.35（持续顶墙，
    // OBB 角点仍贴梁，无论当帧落硬钳还是软区）⇒ 沿墙速度**先封顶 scrapeVMax**（油门不能超，
    // 修 P0-2 沿墙加速 bug），再按**墙摩擦恒定减速度 scrapeStopDecel**削到 0（替代 V88.1
    // 「恒 9km/h 滑行」—— 用户真机报障「撞栏杆速度不会停止、车轮依旧滚动」）。
    // ⚠ 原实现只在硬钳分支 ⇒ 软区帧油门重加速，真实转向顶墙平衡 ~1.7km/h、wallLocked 恒
    // false（审计 §2.4 W7）；现移出统一应用（rc>0.35 才进，远离护栏 else 分支已把 rc 清零）。
    // 到达 ≈0 后保持 0 且置 wallLocked（Game 据此钳轮速 0，车停轮停）；倒车/转向离开
    // （不再贴墙，rc 复位）自动解除。单次撞击（弹离 rc<0.35）不触发 —— 保留高速单次
    // 撞击 railKeep 0.9 切向保速（断言「av>6 后 speed≈0.9v」）。
    // R20 · 仅「确实在压墙」（pressingWall：运动法向压墙 pressIntoWall>0.02 或方向盘打向护栏
    //   steer·sign>0.05）才应用墙摩擦削停：
    //   旧实现 rc>0.35 无条件中和油门 ⇒ 撞墙后即使车头已对齐护栏、只按油门想沿墙驶离，
    //   也被永久削到 0（车与护栏「粘连/互卡」的根因）。现在平行贴墙（steer=0 直行）可
    //   正常加油沿墙驶离（仅轻刮擦耗散）；持续压墙/打舵压墙才削停并 wallLocked
    //   （V88/V89/V90/V92 契约：低速顶墙锁死）。高速小角度（≤9.2° 且 av≥8m/s）仍按
    //   sustainedGraze 走轻耗散保速（R4 契约）。
    if (
      this._railContactTime > 0.35 &&
      !(Math.abs(Math.sin(headingOffset)) <= 0.16 && av >= 8) &&
      pressingWall
    ) {
      if (st.speed > 0) {
        // 前进：油门被墙摩擦**中和**（用步进前速度 v 作基线，油门不能超 scrapeVMax）——
        // 否则 V800 低速牵引 ~6m/s² 与 scrapeStopDecel=7 平衡在 ~0.3m/s，车永不真停
        // （审计 §2.4 W7「速度不会停止」残留根因）。
        const base = Math.min(v, D.scrapeVMax);
        st.speed = Math.max(0, base - D.scrapeStopDecel * dt);
        if (st.speed < 0.06) st.speed = 0;
      } else if (st.speed < 0) {
        // 倒车：允许离开（墙不阻倒退 —— 倒车驱动 2.5m/s² < scrapeStopDecel 7，若也削
        // 会困车；只封顶 scrapeVMax，不额外摩擦，玩家倒车/转向离开自动解除 wallLocked）。
        st.speed = Math.max(-D.scrapeVMax, st.speed);
      }
      // st.speed === 0：保持 0（wallLocked，油门被墙中和；倒车输入下一步走 <0 分支逃逸）
    }
    this._wallLocked = this._railContactTime > 0.35 && Math.abs(st.speed) < 0.06;

    /* ── 9. 视觉姿态（R156 二阶悬挂 + 路面坡度/横倾）─────────────────── */
    const latAccel = st.yawRate * vAvg; // 正 = 左转（与旧仓 roll 目标同号）
    // 路肩「顶一下」侧倾扰动：压上高凸路缘，车身朝路内微倾（视觉小颠簸，≤0.012rad）。
    // V52：路缘/路肩侧倾由物理高程差驱动 `+surfTilt`（surfTilt=atan((hR−hL)/轮距)，
    // 已含横坡；右轮上石条 surfTilt>0 → 右高左低，与压路缘「顶一下」AC 读法一致）。
    // ⚠ 原式 `-bank - surfTilt` 双重计横坡（surfTilt≈bank）且 kerb 方向反（×4 放大+vision
    // 判「物理错误」实锤）。现弃独立 `-bank`（坡道 +surfTilt ≡ 原 -bank，KARR 同被 0.16 钳制），
    // 只由 surfTilt 一个项表达横坡+路缘总侧倾。curbMag 的**物理**破坏（curbYaw 横摆推内 +
    // 纵向 drag）保留不动（「保持我们自己的」）。
    const rollTarget =
      suspensionTarget(latAccel, D.rollMaxRad, D.rollRefMs2, 0.7, 7.0) * D.rollGain + surfTilt;
    // R14 · 路面弦俯仰提出局部变量，与路面横坡 surfTilt 一同传给 onBodyPose 供簧下轮基态补偿。
    const roadChordPitch = chordPitchFor(st.s, st.lateral, headingOffset);
    // R17 · kerb hop 低频点头：前后轮**时序**压上/离开石条 ⇒ 弦角帧间突变速率尖峰。
    //  注入 landPitchKick（同落地余韵通道，τ~0.25s 指数衰减，幅值钳 ±0.1 rad）+ R126
    //  俯仰晃动小注入（等效前端点竖直冲击速度 = rate × 半臂换算）。只贴地 + 路缘带生效；
    //  普通纵坡/横坡弦角率 ≈0.012 rad/s 低于阈值 30×+ 不触发（零改既有姿态标定）。
    if (!this.airborne && Math.abs(st.lateral) > D.kerbHopLatMin && dt > 0) {
      const prev = Number.isFinite(this.lastRoadChordPitch) ? this.lastRoadChordPitch : roadChordPitch;
      const chordRate = (roadChordPitch - prev) / dt;
      // ⚠ 不共享 kerbHopCooldown：landPitchKick 有 τ~0.25s 自衰减 + kick 钳 ±0.1 +
      //  rate 阈值三重保险，kerb 分段 gap 的离散「咚-咚」重复注入正是期望节律
      //  （探针实测稳态 kick ~0.038 rad ≈2.2° 点头，体感正确）。
      if (Math.abs(chordRate) > D.kerbHopRateMin) {
        this.landPitchKick = clamp(
          this.landPitchKick + D.kerbHopK * chordRate,
          -D.pitchLimitRad * 0.5,
          D.pitchLimitRad * 0.5
        );
        this.impactPitchOscVel += clamp(
          FREE_BODY_IMPACT_OSC.pitchGain * chordRate * CAR_HALF_LENGTH * D.kerbHopOscK,
          -0.1,
          0.1
        );
        this.suspShockTimer = SUSP_SHOCK_S;
        this.kerbHopCooldown = KERB_HOP_COOLDOWN_S;
      }
    }
    this.lastRoadChordPitch = roadChordPitch;
    const pitchTarget =
      suspensionTarget(st.accel, D.pitchMaxRad, D.pitchRefMs2, 0.7, 11.0) +
      // V101 · 前后轴路面弦俯仰（鼻尾 crest 下沉修复）：替代原「中心线坡度 atan(f.grade)」。
      // 凹段路面弯上来、凸段弯下去时，鼻尾相对中心线弦向错位 ⇒ 穿地/悬浮伪影；弦俯仰让
      // 车身沿**前后鼻尾端点**路面弦对齐，鼻尾贴路（车长臂 + 轮迹平均端点口径实测上界
      // **0.0299m** @s=20725，carLen/下界 1.038 达标；maxFloat 0.106m < 0.11 双边契约达标）。
      // ⚠ 旧 V100 口径（wb/2 轴距臂 · 单点端点）上界 0.099m @s=20715；V101 归因订正：收益大头
      //   是端点口径统一（单点→轮迹平均，73.7%），「臂长选错」只占 26.3% —— 两改动必须同批做
      //   （见 chordPitchFor 注释 2×2 口径矩阵）。
      // ⚠ 只改视觉俯仰目标（step9），**零改** st.y/vy/airborne（step7 垂直动力学）、摩擦圆/
      //   灵魂12/1.1g/路缘破坏/飞坡状态机/rollTarget —— 纯姿态，路径物理全不动。
      roadChordPitch +
      // C · 落地悬挂压缩余韵（复用 pitch 通道；指数衰减 τ~0.25s，幅值已 ≤ pitchLimitRad·0.5）
      this.landPitchKick;
    this.landPitchKick *= Math.exp(-4 * dt);
    // R17 · 冲击期减震不对称（快吸慢放）：suspShockTimer>0（落地/压石条帧起 0.35s）时
    //  按相位 vel·(target−body)>0（压缩行程）取 ζ_comp=0.35、回弹取 ζ_reb=0.7 —— 真实筒
    //  特性；常态（timer≤0）单值 ζ=0.45 逐位不变 ⇒ 既有标定/契约零改动。
    const shock = this.suspShockTimer > 0;
    if (shock) this.suspShockTimer = Math.max(0, this.suspShockTimer - dt);
    const pickZeta = (vel: number, target: number, body: number): number =>
      !shock ? D.susZeta : vel * (target - body) > 0 ? D.susZetaComp : D.susZetaReb;
    [this.rollBody, this.rollVel] = stepSuspension(
      this.rollBody,
      this.rollVel,
      rollTarget,
      D.susOmega,
      pickZeta(this.rollVel, rollTarget, this.rollBody),
      dt
    );
    [this.pitchBody, this.pitchVel] = stepSuspension(
      this.pitchBody,
      this.pitchVel,
      pitchTarget,
      D.susOmega,
      pickZeta(this.pitchVel, pitchTarget, this.pitchBody),
      dt
    );
    // R126 撞墙「被顶晃动」二阶自由振荡（目标=0 衰减；与 R156 常态二阶独立叠加）。
    // ζ=0.5 ⇒ 一次清晰回摆 ~16%，不过冲失控；幅值由 FREE_BODY_IMPACT_OSC 参数有界。
    {
      const oi = FREE_BODY_IMPACT_OSC;
      const rollAcc = oi.omega * oi.omega * -this.impactRollOsc - 2 * oi.zeta * oi.omega * this.impactRollOscVel;
      this.impactRollOscVel += rollAcc * dt;
      this.impactRollOsc += this.impactRollOscVel * dt;
      const pitchAcc = oi.omega * oi.omega * -this.impactPitchOsc - 2 * oi.zeta * oi.omega * this.impactPitchOscVel;
      this.impactPitchOscVel += pitchAcc * dt;
      this.impactPitchOsc += this.impactPitchOscVel * dt;
    }
    // V54 路面激励振动（AC 式「砾石/路缘颠簸」）：高频噪声叠加在最终视觉姿态上。
    // 只叠 st.roll/st.pitch（body.rotation + applyWheelSuspension），零改路径物理
    // （摩擦圆/灵魂 12/off-camber/飞坡/路缘物理破坏全部不动）。包络随表面带 × 速度
    // 平滑进出（env 连续，无跳变）；与 R126 撞墙晃动独立叠加。⚠ 勿回退——若改回走
    // rollTarget，常态悬挂二阶会把高频滤掉，颠簸消失（V53 探针 adjDiff=0.00081 实锤）。
    // ⚠ 用 vibDist（连续弧长）非 st.s（closestS 量化 ~4m 档，正弦走阶梯不振荡，实锤）。
    this.vibDist += Math.abs(st.speed) * dt;
    const vib = roadVibFor(this.vibDist, Math.abs(st.lateral), Math.abs(st.speed) * MS_TO_KMH);
    // R3 · 视觉 roll 上限跟随路面横坡：Karussell 等效 20.5°（≈0.358 rad）坡上若仍按 0.16 rad
    // 钳，车身相对路面歪 ≥11°（单侧轮悬空/吃进路面，读作「车不随碗面倾斜」）。
    // 仅在**帧级 bank > 0.12 rad（≈6.9°）**时放宽——普通弯 bank ≤5.5°（0.096）+ crown 不触发
    // （上限仍 0.16，压路肩/路缘侧倾契约 B3 不变）；放宽上限 |surfTilt|+0.06 余量、封顶 0.45
    // （Karussell 内板正常 ≈0.358+悬挂 0.05）。
    const rollLimit =
      Math.abs(bank) > 0.12 ? Math.min(0.45, Math.abs(surfTilt) + 0.06) : D.rollLimitRad;
    st.roll = clamp(this.rollBody + this.impactRollOsc + vib.roll, -rollLimit, rollLimit);
    st.pitch = clamp(this.pitchBody + this.impactPitchOsc + vib.pitch, -D.pitchLimitRad, D.pitchLimitRad);
    this.onBodyPose?.(st.roll, st.pitch, surfTilt, roadChordPitch);
  }

  /** HUD/遥测（复用对象） */
  get telemetry(): DriveTelemetry {
    const st = this.state;
    const t = this.telemetryObj;
    t.speedKmh = Math.abs(st.speed) * MS_TO_KMH;
    t.lateral = st.lateral;
    t.s = st.s;
    t.heading = st.heading;
    t.gear = st.speed < -0.2 ? 'R' : Math.abs(st.speed) < 0.05 ? 'N' : 'D';
    t.y = st.y;
    // 前方刹车点提示（cornerData.nextCornerAt，按当前赛道 length 分流；环绕取正；复用对象避免每帧分配）
    const hint = nextCornerAt(st.s, getTrack().length);
    if (hint) {
      if (!this.cornerHintObj) this.cornerHintObj = { name: '', distanceToBrake: 0 };
      this.cornerHintObj.name = hint.corner.name;
      this.cornerHintObj.distanceToBrake = hint.distanceToBrake;
      t.cornerHint = this.cornerHintObj;
    } else {
      t.cornerHint = null;
    }
    return t;
  }
}
