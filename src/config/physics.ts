/**
 * 全部物理常量 · 具名导出
 *
 * 数值来源：
 * - 整备质量 3160kg：尊界V800 工信部申报 3120/3160/3190kg 取中值（公开申报资料）
 * - 游戏载荷 +140kg（乘员/油液）→ 计算质量 3300kg
 * - 尺寸 5495×2006×1850mm、轴距 3430mm：官方公开参数
 * - 双电机 390kW（前 160 + 后 230）：官方公开参数
 * - 轮胎 255/55 R19 → 半径 0.382m（255×0.55×2/1000 + 19×0.0254/2）
 * - Cd 0.32 为 MPV 假设值；滚阻 Crr 0.010 为常规铺装路经验值
 * - 制动力学参数（breakForceN/rampBase/rampGrowth/releaseRate/decelPerNewton）
 *   沿用原版逆向基准（reverse/reverse-game-logic.beautified.js 第 925-959 行 Pd 配置），
 *   语义不变：满踏板力 1612N → 机械减速度严格 = 抓地上限 1.1g（10.791 m/s²）
 */

export const MS_TO_KMH = 3.6;
export const GRAVITY = 9.81;

/** 尊界V800 车辆参数（程序化示意复刻，非工程级精度） */
export const VEHICLE = {
  curbMassKg: 3160,
  payloadKg: 140,
  totalMassKg: 3300,
  lengthM: 5.495,
  widthM: 2.006,
  heightM: 1.85,
  wheelbaseM: 3.43,
  /** 轮胎 255/55 R19 */
  wheelRadiusM: 0.382,
  /** 电子限速 240km/h（V72 用户指令「车辆最高时速应设置在240」；Drive 读此钳制，autopilot 巡航目标 <240 不受影响） */
  maxSpeedKmh: 240,
  /** 传动效率 */
  driveEfficiency: 0.92,
  /** 单速减速器速比（程序化示意值，用于电扭矩→轮端力换算） */
  gearRatio: 11.5,
  /** 双电机峰值扭矩示意值（前/后，Nm）——恒扭矩段 */
  peakTorqueFrontNm: 310,
  peakTorqueRearNm: 430,
  /** 空气阻力：Cd×A×ρ */
  dragCd: 0.32,
  frontalAreaM2: 3.4,
  airDensity: 1.225,
  /** 滚动阻力系数 */
  rollResistCrr: 0.01
} as const;

/**
 * 双电机 390kW → **395kW**（V71 用户指令「增强加速性能」），恒扭矩→恒功率曲线，效率 0.92。
 * 仅 V800 基线生效（Drive.ts 的 R7/DING 显式覆盖 powerW，不受此值影响）。
 * ⚠ 刻意保持 **< 400kW（R7）**：R7 是更高功率的运动轿跑（400kW/1850kg），车系层级
 * （R7 功率 > V800）不可倒置（drive_model 回归 `r7.powerW > DRIVE_MODEL.powerW` 断言）。
 * V800 的提速主要来自 Drive.ts 的 driveLimitN 起步牵引裕度 0.82→0.88（0.75g→0.81g），
 * 功率只微升 390→395 补足中高速。摩擦圆/制动(≤1.1g)/限速 200 全部零改。
 */
export const DRIVE = {
  powerTotalKw: 395,
  motorFrontKw: 160,
  motorRearKw: 230
} as const;

/**
 * 制动模型。
 * 断裂机制沿用原版：b≥0.98 过载爬升 (rampBase + 2×rampGrowth×holdTime)，
 * 达 breakForceN → brake_snap；松开时以 releaseRate 向目标值松弛。
 */
/** ABS/抓地极限减速度 m/s²（μ1.10×g）——满踏板力语义上严格等于此值 */
const ABS_MAX_DECEL = 1.1 * GRAVITY;

export const BRAKE = {
  /** 达到此车速才允许切入刹车段（原版语义不变） */
  minSpeedKmh: 100,
  breakForceN: 1612,
  rampBase: 200,
  rampGrowth: 400,
  releaseRate: 900,
  /**
   * N → m/s² 换算：满踏板力 1612N 严格等于抓地上限 1.1g（10.791 m/s²）。
   * 审查修复（B-4）：原写 10.8/1612 与 absMaxDecel 差 0.08%，满力会被 ABS
   * 钳掉一丝；现与 absMaxDecel 同源（ABS_MAX_DECEL/1612），语义完全对齐。
   */
  decelPerNewton: ABS_MAX_DECEL / 1612,
  /** 判停速度 m/s */
  stopSpeed: 0.08,
  /** 再生制动：刹车滑条 b≤0.25 段纯电回收，线性至 -0.15g */
  regenSplitRatio: 0.25,
  regenMaxDecel: 0.15 * GRAVITY,
  /**
   * ABS/抓地极限：μ1.10 与满踏板力 10.8 m/s² 语义对齐。
   * 审查修复（P0-1 制动平衡反转）：原 μ0.95 低于满力对应 1.10g，
   * 导致 b>0.862 后减速不再增长却持续升温——「踩得越狠反而越慢」。
   * 现在钳制只代表真实抓地上限，深踩始终更快。
   * 2026-10-17 摩擦圆改版：钳制改为「机械优先 + 回收按抓地余量削减」
   * （见 Vehicle.stepVehicle），原 regenFadeStart/Floor 固定退让曲线已删——
   * 它在总钳制下反而使 0.92→0.97 深踩变慢，与「踩深不更慢」契约冲突。
   */
  absMu: 1.1,
  absMaxDecel: ABS_MAX_DECEL,
  /**
   * 热衰减（审查修复 A-5/G-2，改为摩擦功物理）：
   * 温度按 F_mech × v 的时间积分累积，与「是否超过抓地上限 93%」无关——
   * 原 onset 门槛 + 0.063/s 速率上限使系统永不可触发（8s 满踩只攒 ~0.5）。
   *
   * 2026-10-18 R17 用户指令「升温减半」：2.4 → **1.2** / 5.09e6。
   * 标定：一次 200→0 满刹摩擦功 ≈10.79×3300×143 ≈ 5.09 MJ → ΔT ≈ 1.2
   * （实测 ≈0.50：回收+风阻分走约 22% 动能，踏板建压段再分摊一部分），
   * 因此**单次满刹不再必然越过红区**——连续作战（二次满刹 / R7 ×100 档）
   * 才会吃到 2s 热保护切断，见 thermalHoldSeconds。
   */
  brakeTempGain: 1.2 / 5.09e6,
  brakeTempThreshold: 1.0,
  brakeTempEfficiency: 0.85,
  brakeTempCoolRate: 0.5,
  /**
   * 热保护（R14 用户指令）：制动盘到红区 → 机械制动力被切断 N 秒，
   * 期间踏板力不产生任何机械制动（回收保留，见 Vehicle.stepVehicle 注释）。
   * 2s 后恢复；必须重新越过 thermalTriggerTemp 才会再次触发（thermalRearmTemp 迟滞），
   * 不允许「贴着阈值抖动式反复锁」。
   */
  thermalHoldSeconds: 2,
  /** 触发温度（红区）。默认与 brakeTempThreshold 同值：越过即切断 + 衰减 */
  thermalTriggerTemp: 1.0,
  /**
   * 重新布防温度：锁定期内摩擦功归零、盘温按 brakeTempCoolRate 下降，
   * 降到 0.6 以下才允许下一次触发。取值越低 → 两次锁之间需要更多摩擦功，
   * 锁定次数更少、惩罚更轻（标定见 docs/wip-play-r14.md）。
   */
  thermalRearmTemp: 0.6
} as const;

/**
 * GT3 光头胎温度/摩擦热衰减（Phase 2 · 拟真补强 A 项）。
 *
 * 依据（公开 GT3 轮胎工程常识，非厂商机密数据）：
 * - 光头赛胎（slick）有窄工作窗口：低于窗口冷胎抓地显著下降（胎面橡胶玻璃化、无法咬地）；
 *   高于窗口过热抓地衰减（胎面表层过软、油膜化/起泡，摩擦系数掉）。
 * - 环境/出场胎温取 35°C（清晨赛道 + 胎体初始余温），最佳工作温度 90°C，
 *   满抓地窗口 55~125°C（±35°C）——Pirelli/Michelin GT3 slick 的典型公开工作区间。
 * - 生热 ∝ 摩擦功（|latUse·v| + |longUse·v|，单位 W/kg 量级），标定到
 *   「连续 3 次重刹入弯后胎温升到 ~140°C」；散热 ∝ (T − T_ambient)（牛顿冷却）。
 *
 * ⚠ 冷胎系数刻意取 0.97（仅 −3%）而非 0.90：默认回归流程（placeAt 后立刻起步/满刹）
 *   胎温=ambient，若冷胎 −10% 会直接把 tyreMu 降 10% ⇒ 破坏 0-100 / 100-0 制动回归。
 *   0.97 让「起步即全力」落在 ±3% 容差内，同时保留「冷第一圈抓地略低」的可感知差。
 */
export const TIRE = {
  /** 环境/胎温初值 °C（出场第一圈 = 环境温） */
  tempAmbientC: 35,
  /** 最佳工作温度 °C */
  tempOptimalC: 90,
  /** 满抓地窗口半宽 °C（⇒ 55~125°C 为满抓地） */
  tempWindowC: 35,
  /** 冷胎最低附着乘数（窗口下沿以下 smoothstep 降到此值） */
  muColdFactor: 0.97,
  /** 过热最低附着乘数（窗口上沿以上 smoothstep 降到此值） */
  muHotFactor: 0.9,
  /**
   * 生热率（°C 每 (J/kg) 比摩擦功）。量纲与 stepTyreTemp 的
   * `powerPerKg = |latUse·v| + |longUse·v|`（W/kg）一致。
   * 标定：重刹入弯 latUse≈8.1 + longUse≈6.7 m/s² @v≈31 ⇒ ≈459 W/kg ⇒ 0.9s ≈ 413 J/kg
   * ⇒ 单次 ≈ +41°C（扣散热后实测 ~+30°C）。
   * 实测（gain 0.10 / cool 0.40）：
   *   3 次 ⇒ 122.1°C（窗口 55~125°C 内、μ=1.0000 —— 冷胎第一圈是「爬进窗口」而非过热）；
   *   8 次 ⇒ 127.5°C（μ=0.9981 <1，过热惩罚可量化）。
   * ⚠ 勿回 0.18（3 次即 162°C ⇒ 第一圈掉 10% 抓地，读作惩罚过重而非拟真）。
   */
  heatGainDegPerSec: 0.1,
  /**
   * 散热率（1/s，牛顿冷却 ∝ T−T_ambient）。取 **0.4** ⇒ 时间常数 τ=2.5s
   * （真实 GT3 胎体热时间常数几十秒量级，此处为可玩性压缩）。
   * ⚠ 6/s（τ≈0.17s）会「每步散热 = 每步生热」把胎温钉死在环境温（实测 35.00 不动）；
   *   0.5 时 8 次重刹饱和在 ~118°C，永远越不过热断言 ⇒ 「连续作战才过热」须配弱散热。
   */
  coolRateDegPerSec: 0.4
} as const;

/**
 * 紧急制动安全冗余（踏板断裂后接管）——玩法改版（2026-10-15 锁定规格 决策①）。
 *
 * 断裂语义：踏板脱开 → 驾驶员踩空（pedalForce 归零）→ 冗余回路以满载 1/4 力度
 * 建压介入，车辆继续行驶直至停稳。**不再翻滚、不再 crash**，翻滚演出只留给撞主殿
 * 撞击面（R28 语义：CrashReason='barrier' 的撞击体 = 主殿正面，枚举值冻结）。
 * 结算语义：冗余刹停 = success=false / reason='brake_pedal_failed' / 计分 0
 * （制动系统已失效，属「侥幸逃生」而非成功刹停；本机最佳成绩不因此被污染）。
 *
 * 实测（Node 同源物理仿真，见 tests/redundancy.test.ts）：
 * 200 km/h 切入满踩 1.77s 断裂（断点 163 km/h）→ 纯机械 1/4 需 ≈17.4s / ≈442m。
 */
export const REDUNDANCY = {
  /** 冗余制动力 = 满载踏板力 × 此比例（0.25 → 403 N → 2.70 m/s² ≈ 0.275g） */
  forceRatio: 0.25,
  /** 建压时间 s：断裂后从 0 平滑升到目标制动力，避免制动力阶跃 */
  rampSeconds: 0.35,
  /**
   * 冗余回路是否叠加电回收。
   * 电机回收不依赖踏板机械连接，物理上冗余启动时应一并工作；但叠加后总制动力
   * 约为满载的 34% 而非 25%，惩罚偏轻。默认 false（严格对齐「满载 1/4」）。
   */
  includeRegen: false,
  /** 冗余为独立回路：默认不累积制动盘热量（不因「被救」再叠加一层热衰减惩罚） */
  heatless: true,
  /** 断裂后车内视角停留时长 s（看踏板脱落特写），之后交还常规机位 */
  cabinHoldSeconds: 2
} as const;

/**
 * 土路肩 / 砾石滚动阻力（V76 · GT3 极端工况拟真 B 项）。
 *
 * 现状（V75.1）：`Drive.shoulderFactor` 只降 μ（8.4 起 0.86 → 砾石外缘 0.72/0.32），
 * **无额外滚动阻力** ⇒ 压土路肩不掉速，不像真实赛车。
 *
 * 数值来源（公开 GT3/房车赛常识 + 松散路面滚动阻力经验区间，**非厂家数据**）：
 * - 沥青铺装 Crr≈0.010；干燥土/砾石路肩 Crr≈0.05~0.08（松散层剪切 + 轮胎下陷）。
 *   以 3300kg 车换算：0.06·g ≈ 0.59 m/s²；GT3 光头胎在深砾石里下陷更深、
 *   且车手通常带刹车/收油，实测「压深路肩掉速明显」→ 取 **2.0 m/s²**（≈0.20g）作满深度上限
 *   （初值 2.0；V103 提至 2.5 ≈0.255g，见 SHOULDER.dragDecelMs2）
 *   （V79 由 1.6 提高，建议书 §2.2「+13% 惩罚」口径：高速冲上路肩是大事故）。
 * - 随速增益：0 速 0（防起步拖死）、40km/h 渐入点起线性爬升；180km/h≈1.30 倍、
 *   252km/h≈1.60 倍（建议书 §2.1 语义，详见 Drive.shoulderDragDecel）。
 * - 深度饱和：8.4m（路缘外缘）起算，9.6m（土路肩中段）饱和 ⇒ 与渲染土路肩带 [8.4,11.6] 对齐。
 *
 * ⚠ 只增纵向阻力，**零改横向抓地/摩擦圆**；总纵向减速仍受
 *   `min(brakeDecel + shoulderDrag, ABS_MAX_DECEL)` 钳制（≤1.1g、对 demand 单调）。
 */
export const SHOULDER = {
  /** 土路肩满深度附加滚动阻力减速度 m/s²（≈0.255g，GT3 深砾石经验值，非厂家数据；V103 由 2.0 加浓） */
  dragDecelMs2: 2.5,
  /** 随速增益渐入点 km/h（低于此不附加，避免低速起步被拖死；不再是饱和阈值） */
  dragSpeedKmh: 40,
  /** 深度饱和 |lat| m（8.4 起算 → 9.6 饱和；土路肩带 [8.4,11.6] 中段） */
  dragDepthK: 9.6
} as const;

/**
 * 赛道参数。
 * R28 语义=主殿撞击面（.qa/r28_audit.md §2）：`barrierDistance` 的撞击体由「路障块」
 * 换皮为「主殿正面」（r28Layout.CRASH_WALL.z=−1300），**本值与下方余量表契约冻结**。
 * `barrierDistance` 由 2600m 收紧为 **1300m**（2026-10-15 玩法改版，Node 同源仿真标定）：
 * 2600m 下「断裂 → 冗余制动」最远也只走 1107m，撞障结局数学上不可达 —— 锁定规格
 * 决策① 想要的「结局随断裂时刻变化」张力是空的。1300m 实测余量表：
 *
 * | 场景 | 停车点 | 距路障余量 |
 * |---|---|---|
 * | 正常刹停 b=0.97（限速自动切入） | 834 m | 466 m ✅ |
 * | 满踩断裂 → 冗余制动拖停 | 1107 m | 193 m ✅（惊险停住 = 「侥幸逃生」） |
 * | 断裂前额外巡航 300 m 再切入 | — | ❌ 撞障（1297 m 处） |
 * | 完全不刹车 | — | ❌ 撞障 |
 *
 * 即：正常打法安全、踩断后惊险获救、刻意贴近路障晚切才翻滚 —— 三档结局全部可达。
 */
export const TRACK = {
  barrierDistance: 1300,
  roadWidth: 14,
  laneWidth: 3.6
} as const;

/** 撞车节奏（原版数值不变） */
export const CRASH = {
  slowMoScale: 0.28,
  slowMoSeconds: 1.6,
  resultDelaySeconds: 5.5
} as const;

/** 计分（原版公式不变）：score = round(v0² / t)，v0 单位 km/h，t 单位 s */
export function calcScore(v0Kmh: number, stopSeconds: number): number {
  return stopSeconds <= 0 ? 0 : Math.round((v0Kmh * v0Kmh) / stopSeconds);
}
