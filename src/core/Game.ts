/**
 * 顶层装配（D2）：场景 + 赛道 + 地形 + 点缀 + V800 + 相机 + 驾驶 + 圈速 + HUD/菜单。
 *
 * 状态机（唯一真源 `phase`）：
 *
 *   menu ──开始──▶ countdown(3→2→1) ──GO──▶ running ⇄ paused
 *     ▲                                        │        │
 *     └──────────── Esc 回菜单？否 ─────────────┘        │
 *                          「回到起终线」→ countdown ◀───┘
 *
 *   · `countdown`：物理/计时全冻结（`tick` 直接 return），只剩相机与渲染在跑；
 *     3/2/1 各一声 `countdownBeep(false)`，GO 一声 `countdownBeep(true)`。
 *   · `paused`：同样冻结 tick，但**继续渲染**（撞车演出/动效不跳帧），HUD 仍可见。
 *   · 计时起点不是「GO」，而是**第一次正向过起终线**（LapTimer 自己启动），
 *     这样 `#s=` 传送开局也不会凭空多出一段圈时。
 *
 * 观感零改：Renderer / Lighting / Environment / ContactShadow / Postfx / vehiclePaint
 * 全部按 D1 原参数调用，本文件不碰其中任何数值。
 *
 * 车头朝向（关键，改前先读）：工厂车模在 body 上恒定 `rotation.y = π`（spec 坐标系车头
 * +Z），因此 `root.rotation.y = heading + π` 才能让车头对齐前进方向。CameraRig 的局部
 * 机位偏移是按「root 局部 −Z = 车头」标定的（旧仓同口径）⇒ 直接把 `car.root.quaternion`
 * 交给 rig 即可，offset 数值一个都不用改。
 */
import * as THREE from 'three';
import { Sfx, vibrate } from '../audio/Sfx';
import { MS_TO_KMH } from '../config/physics';
import {
  getVehicleProfile,
  resolveVehicleId,
  setActiveVehicle,
  type InteriorViews,
  type VehicleId,
  type VehicleProfile
} from '../config/vehicles';
import { resolveAssemblyPaintId } from '../config/vehiclePaint';
import { isMotionBlurEnabled } from '../config/motionBlur';
import { AdaptiveQuality, type QualitySettings } from '../config/quality';
import { readShellStatus, SHELL_NO_SHELL_STATES } from '../config/r51Perf';
import { FxSystems, impactSparkParams, type FxFrameInput } from '../fx';
import {
  CameraRig,
  canToggleCarModel,
  fallbackViewIndex,
  glbCycleViews,
  isInteriorMode,
  modelToggleToast,
  nextViewFor,
  toggleModelTarget,
  viewIndexForDigit,
  type CameraMode
} from '../render/CameraRig';
import { Postfx } from '../render/Postfx';
import { createRenderer } from '../render/Renderer';
import { createV800CarAdapter, type CarLike } from '../model/V800Adapter';
import { createGlbCarAdapter } from '../model/GlbCarAdapter';
// V88 P0-3：中止在途外部壳加载（切换模型时两套资产并发是「切模闪黑块」根因之一）
import { cancelCutoverShellLoad, cancelExternalShellLoad, r44ShellStatus } from '../model/external/ExternalShell';
import { ContactShadow } from '../render/scene/ContactShadow';
import { Environment } from '../render/scene/Environment';
import { Lighting } from '../render/scene/Lighting';
import { FarHills } from '../render/FarHills';
import { Landmarks } from '../render/Landmarks';
import { Landscape } from '../render/Landscape';
import { Scenery } from '../render/Scenery';
import { Track } from '../render/Track';
import { getTrack, setTrackMode, startLineS, type TrackMode } from '../track/nordschleife';
import { CAR_HALF_WIDTH_MAX } from '../track/guardrail'; // V89 D-2：车宽单一真源（替代两处硬编码 1.20）
import { clamp, lerp } from '../util/math';
import { Hud } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { autopilotInput } from './AutoPilot';
import { bindHalfWidthToDrive, Drive, getDriveModel, type DriveInput } from './Drive';
import { formatLapTime, LapTimer, type LapState } from './LapTimer';
import { Loop } from './Loop';

const PHYSICS_HZ = 120;
/** C 键循环机位（D2：追随/机盖/车内/侧面；orbit 仅供菜单） */
const CYCLE_VIEWS: readonly CameraMode[] = ['chase', 'hood', 'cabin', 'side'];
/** V71：机位 HUD 文案（Digit1~4 直选 / C 键循环的 toast 共用；全模式覆盖防漏键） */
const VIEW_LABELS: Record<CameraMode, string> = {
  chase: '追随',
  hood: '机盖',
  cabin: '车内',
  side: '侧面',
  orbit: '环绕',
  cabinDriver: '主驾',
  cabinPassenger: '副驾',
  cabinRear: '后排',
  free: '自由',
  crash: '远景'
};
/** 车模基准偏航（spec 车头 +Z，body 恒定 rotY(π)） */
const MODEL_BASE_YAW = Math.PI;
/** 加载屏最长等待外部壳的时间（超时即放行，绝不把用户卡在 loading） */
const SHELL_GATE_MAX_MS = 6000;
/** 倒计时时长 s */
const COUNTDOWN_S = 3;
/** 圈时 HUD 快照刷新间隔 s（文案 10Hz，与 Hud 内部节流同源） */
const LAP_VIEW_INTERVAL = 0.1;

type Phase = 'menu' | 'countdown' | 'running' | 'paused';

const EMPTY_LAP_STATE: LapState = {
  lap: 0,
  running: false,
  currentMs: 0,
  lastMs: null,
  bestMs: null,
  splits: { s1: null, s2: null, s3: null },
  bestSplits: null,
  deltaMs: null
};

/** 圈速存储 key 按赛道分轨（北环 / 南环互不污染；沿用 nr.bestLap 命名空间） */
function bestLapKey(mode: TrackMode): string {
  return mode === 'suedschleife' ? 'nr.bestLap.suedschleife' : 'nr.bestLap.nordschleife';
}

/** R4 · 绕 Y 轴 π 旋转（用于把 body 的基准 yaw=π 从全姿态四元数里对冲掉） */
const Q_Y_PI = new THREE.Quaternion(0, 1, 0, 0);

export class Game {
  private readonly scene = new THREE.Scene();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly rig: CameraRig;
  private readonly postfx: Postfx;
  private readonly env: Environment;
  private readonly lighting: Lighting;
  private readonly contactShadow: ContactShadow;
  /** 赛道场景组件（换赛道时 dispose + 重建，故非 readonly） */
  private trackScene: Track;
  private landscape: Landscape;
  private farHills: FarHills;
  private scenery: Scenery;
  /** D3：程序化白石城堡地标（北环 大门×2/塔群×3/主殿×1；南环 大门×2/塔群×2/主殿×1） */
  private landmarks: Landmarks;
  /** 当前车（selectCar 换车时 dispose + 重建，故非 readonly） */
  private car: CarLike;
  /** 当前车档位（构造由 resolveVehicleId 读 localStorage/hash/默认；selectCar 切换） */
  private carId: VehicleId = resolveVehicleId();
  /** 当前车档案（selectCar 换车时同步更新，非 readonly） */
  private profile: VehicleProfile;
  private readonly tier: QualitySettings['tier'];
  private readonly fx: FxSystems;
  private readonly sfx = new Sfx();
  private readonly hud = new Hud();
  private readonly menu: Menu;
  private readonly loop: Loop;
  private readonly qualityGovernor: AdaptiveQuality;
  /** V56+：按车注入驱动模型（`carId` 决定：r7 → R7 / ding → DING / 其它 = V800 基线）。
   *  selectCar 换车时整机替换（new Drive），故非 readonly；构造体在 setTrackMode 后赋值。 */
  private drive: Drive;
  /** 当前赛道模式（北环默认；换赛道时经 selectTrack 重设，与 nordschleife.currentMode 同步） */
  private mode: TrackMode = 'nordschleife';
  /** 圈速计时（换赛道时重设，key 按赛道分轨，互不污染） */
  private lap: LapTimer;

  /** 复用载荷（零每帧分配） */
  private readonly fxInput: FxFrameInput = {
    carRoot: null as unknown as THREE.Object3D,
    brakeIntensity: 0,
    speedMs: 0,
    braking: false
  };
  private readonly input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private readonly keys = new Set<string>();
  /** 适配器可选入口（CarLike 上未声明，按结构读取；V800 恒有；selectCar 换车时同步） */
  private applyVisibility:
    | ((state: { interior: boolean }) => void)
    | undefined;

  /** HUD 用的圈时快照（10Hz 刷新，避免每帧 state() 分配） */
  private lapView: LapState = EMPTY_LAP_STATE;
  /** R4 · 车身全姿态复用之四元数（root × body） */
  private readonly tmpBodyQuat = new THREE.Quaternion();
  private lapViewAt = -1;

  private phase: Phase = 'menu';
  private countdownLeft = 0;
  private countdownShown = 0;
  /** GO 字样隐藏时刻（time 口径，0 = 无） */
  private goHideAt = 0;
  private started = false;
  private time = 0;
  /** 上一物理步位姿快照（alpha 插值，防「每帧 tick 数化」抖动） */
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;
  private prevHeading = 0;
  private cycleIndex = 0;
  /**
   * V83 · GLB 车型机位表：cabin 系机位对 GLB 回退（GLB 单 mesh 无内饰，cabin 机位玩家会
   * 看到车体碎片/蓝色块 —— V82 复测建议 A 观察项）。GLB 下把 cabin 从 C 键循环/数字直选
   * 表中滤除；程序化车型保持原四机位。
   */
  private get views(): readonly CameraMode[] {
    // V84 P1-A · GLB 单 mesh 无内饰：cabin（车内）与 hood（机盖）在 GLB 下都会看到车体
    // 碎片/蓝色块穿帮，一并滤除；补 orbit（外部环绕机位，GLB 安全）避免只剩 2 档。
    // 真源在 CameraRig.glbCycleViews（纯函数，单测可验）。
    return this.useGlb ? glbCycleViews() : CYCLE_VIEWS;
  }
  /**
   * V84 P1-A · 切换车/模型后机位有效性回退（selectCar 与 toggleCarModel 共用，缺一不可）：
   * 若当前机位不在新 useGlb 对应的可循环表内（GLB 下 cabin/hood 已滤除；程序化下 orbit
   * 不在 CYCLE_VIEWS），立即回退 chase 并同步 cycleIndex。⚠ 调用方必须先设好 this.useGlb，
   * 否则 views 还是旧表。V83 只堵了 toggleCarModel 的 cabin（漏 selectCar 路径、漏 hood）。
   * 判据真源在 CameraRig.fallbackViewIndex（纯函数）。
   */
  private ensureModeForSwitch(): void {
    const ci = fallbackViewIndex(this.views, this.rig.mode);
    if (ci >= 0) this.rig.setMode('chase');
    // V86 P1-A · 无条件对齐 cycleIndex：原只在 ci>=0（回退发生）时同步，程序化 side(idx3)→GLB 时
    // mode 仍 side（在 GLB 表内，ci=-1 不回退）但 cycleIndex 残留 3（GLB views 仅 3 档）⇒
    // 首次 C 键 (3+1)%3=1 → 仍 side（卡一次）。无条件 `max(0, views.indexOf(mode))` 把
    // cycleIndex 对齐到当前机位在**当前 views 表**的下标（side 在 GLB 表 idx1 ⇒ 首 C 换档）。
    this.cycleIndex = Math.max(0, this.views.indexOf(this.rig.mode)); // 无条件
  }
  private readonly startedAt = performance.now();
  private loadGateDone = false;
  /**
   * V88 P0-3 · 模型切换进行中标志（幂等闸门）。toggleCarModel 在切模完成前连续触发会
   * 反复 dispose/重建适配器（每 1.6s 一次 GLB 加载），真机「一辆车几十秒换 4 次外观」
   * 正是连点+异步竞态。切模期间再次触发 → toast「模型切换中」+ return（幂等）。
   * 完成清窗：切 GLB 取 1.6s 均值 + 2×余量 ≈ 2.8s 时间窗；程序化重建更快（同步）。
   * ⚠ 时间窗非精确「加载完成」事件（CarLike 无 onReady 契约），仅防连点；GLB 失败
   * 保留占位（车始终可见可辨识），窗尽后允许再次切换（无卡死）。
   */
  private modelSwitchInProgress = false;
  private onReadyCallback: (() => void) | null = null;
  /** QA 仅 DEV：下一帧 postfx.render 之后回吐 canvas dataURL（截图探针用，零常驻开销） */
  private captureCb: ((url: string) => void) | null = null;
  /** QA：`#autostart` 直达驾驶；`#view=<mode>` 指定机位；`#topcam=h,dist` 高处俯瞰 */
  private readonly autoStart = window.location.hash.includes('autostart');
  /** QA：`#autodrive` 自动驾驶跑圈（生产构建同样可用，默认零开销） */
  private readonly autoDrive = window.location.hash.includes('autodrive');
  /** QA：`#track=<mode>` 直达指定赛道（nordschleife 默认 / suedschleife）；在场景组件构建前设好激活模式 */
  private readonly trackHash = /[#&]track=(nordschleife|suedschleife)/.exec(window.location.hash)?.[1] as
    | TrackMode
    | undefined;
  private readonly viewHash = /[#&]view=([a-zA-Z]+)/.exec(window.location.hash)?.[1] as CameraMode | undefined;
  private readonly topCam = /[#&]topcam=([\d.]+),([\d.]+)/.exec(window.location.hash);
  /** V117 QA：`#cam=s,lat,y,ts,tlat,ty[,fov]` 自由相机（**DEV only**，参数为**赛道坐标**）。
   *  为什么需要：`#view=` 只收 `CYCLE_VIEWS` 四档（chase/hood/cabin/side，全锚在车上），
   *  `#topcam` 只能车后上方 ⇒ 花丛（150 株 / 20.8km，平均 139m 一株）、草簇（14~32px）、
   *  树冠近景、kerb 剖面、里程牌牌面 这些**近景取证**全部给不出机位。
   *  赛道坐标（s, lat, y）经 `track.toWorld(lat, y, s)` 转世界，省掉「先算世界坐标」这一步。
   *  每帧在 `rig.update` 之后覆写 position/lookAt（与 `applyTopCam` 同一通道、同帧覆盖 rig 的写值），
   *  不写 `near`（near 由 POSE 每帧写）⇒ 不碰 `frameZunjieV800LuxuryMPVCamera` 的 near 契约。
   *  生产构建里 `import.meta.env.DEV` 为常量 false ⇒ 整块被摇树删除、零开销。 */
  private readonly freeCam = import.meta.env.DEV
    ? /[#&]cam=([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)(?:,([\d.]+))?/.exec(
        window.location.hash
      )
    : null;
  /** 上次已应用的 fov（避免每帧 updateProjectionMatrix） */
  private freeCamFov = -1;
  /** QA：`#s=<米>` 直接把车放到指定弧长（截图/分段目检用） */
  private readonly teleportS = /[#&]s=([\d.]+)/.exec(window.location.hash)?.[1];
  /** QA：`#offlat=<米>` 自动驾驶目标横向偏移（压路缘/草地极端工况测试，默认 0 中心线） */
  private readonly offLat = parseFloat(/[#&]offlat=([-\d.]+)/.exec(window.location.hash)?.[1] ?? '0');
  /** V53：`#car=v800w|r7` 选择用户重绘的 GLB 整车（更细腻纹理）；缺省 V800 程序化分件 */
  private readonly carHash = /[#&]car=([a-zA-Z0-9_-]+)/.exec(window.location.hash)?.[1];
  /** V71：当前车是否用 GLB 高精模型（V74 泛化到三车：v800w/r7/ding ⇒ GLB，v800 ⇒ 程序化）。
   *  selectCar / toggleCarModel 同步；KeyM 与暂停「切换车辆模型」翻转（仅 `#car=v800w` 强制锁死）。
   *  V79 修复：原 `this.carHash === 'v800w'` 只对 `#car=v800w` 恒真，`#car=r7|ding` 走 GLB 但
   *  用 Glb 标志未同步 ⇒ useGlb=false 但 buildCarAdapter 建了 GLB（状态标志 bug，真机审查实锤）。
   *  改走 `Game.usesGlb(carId, carHash)`（与 buildCarAdapter 的 GLB 分支同源；carId(133)/carHash(202)
   *  先于本字段(205)初始化，次序安全）。 */
  private useGlb = Game.usesGlb(this.carId, this.carHash);

  private readonly onResize = (): void => this.resize();
  private readonly onOrientation = (): void => {
    window.setTimeout(() => this.resize(), 250);
  };
  private readonly onKeyDown = (e: KeyboardEvent): void => this.keyDown(e);
  private readonly onKeyUp = (e: KeyboardEvent): void => this.keyUp(e);
  /** V71：滚轮缩放（菜单 orbit + 驾驶所有机位；addZoom 按机位分流，车内/机盖缩放为 no-op） */
  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.rig.addZoom(e.deltaY);
  };
  /** 窗口失焦：清空按键，防「切出去再回来油门还踩着」 */
  private readonly onBlur = (): void => {
    this.keys.clear();
    this.readInput();
  };

  constructor(container: HTMLElement, quality: QualitySettings, onFirstFrame: () => void) {
    this.onReadyCallback = onFirstFrame;
    // QA `#track=<mode>`：在场景组件构建前设好激活模式（getTrack() 自此返回对应赛道）
    this.mode = this.trackHash ?? 'nordschleife';
    setTrackMode(this.mode);
    // 车辆档位（构造由 resolveVehicleId 读 localStorage/hash/默认；selectCar 切档）
    this.profile = getVehicleProfile(this.carId);
    // ⚠ 同 track 修正逻辑：drive 必须在此（setTrackMode 之后）构造，否则 resetToStart
    //   把车放到默认北环起点；`#track=suedschleife` 时菜单背景车会错位。
    this.drive = new Drive(getDriveModel(this.carId));
    // V88 · dev-phys 协作：贴墙判定车宽（CAR_HALF_WIDTH_MAX=1.20 保守上限，涵盖 V800
    // 宽 2.006/2=1.003 与更窄 R7）。未落地时 no-op（类型守卫可选调用）；落地后按车宽钳位。
    // V88 · dev-phys 协作（Drive.ts:637 setHalfWidth）：贴墙判定车宽。
    // V89 D-2：单一真源 CAR_HALF_WIDTH_MAX（1.20，V800 高精壳半宽 1.1932 + 0.0068 余量）。
    // V90 · 构造时 `this.car` 尚未 build（见下方 308 行），此处只能先落保守上限；待
    // `this.car` build 完成后（309 行后）按当前车 `halfWidthM`（CarLike getter）覆盖注入
    // —— 程序化 V800 实测 1.1500（护栏碰撞高度带 [0.5,0.9]m 轮拱内衬最宽；旧口径恒注入
    // 1.20 上限，窄车实测 1.15 被提前钳位/软区提前触发；车门标称 VEHICLE.widthM/2=1.003 非碰撞口径）。
    // 无 `halfWidthM` 的车型（R7/Yangwang）回落 CAR_HALF_WIDTH_MAX。
    this.drive.setHalfWidth(CAR_HALF_WIDTH_MAX);
    // Hud 是字段初始化器（早于本构造体、按默认北环建图）⇒ 按实际模式重算小地图/标签
    this.hud.setTrack(this.mode);
    this.renderer = createRenderer(container, quality);
    this.tier = quality.tier;
    // 圈速计时（key 按赛道分轨：北环 / 南环互不污染）
    this.lap = new LapTimer(getTrack(), bestLapKey(this.mode), startLineS(this.mode));
    this.qualityGovernor = new AdaptiveQuality(quality);
    this.rig = new CameraRig(window.innerWidth / window.innerHeight);
    this.env = new Environment(this.scene, this.renderer, quality.envMapSize);
    this.lighting = new Lighting(this.scene, quality, this.env.sunDirection);
    this.contactShadow = new ContactShadow(this.scene);

    // 赛道 / 地形 / 点缀 / 远山（全部程序化，零外部资源）
    this.trackScene = new Track(this.scene, this.renderer.capabilities.getMaxAnisotropy());
    this.landscape = new Landscape(this.scene);
    this.farHills = new FarHills(this.scene);
    this.scenery = new Scenery(this.scene);
    // D3 地标：低质量档连近景大门也降装饰密度（几何尺寸不变）；按赛道模式选地标表
    this.landmarks = new Landmarks(this.scene, this.tier === 'low', this.mode);

    // 车（主线①：三档。`#car=v800w` 是 V800 GLB 版 QA 钩子；`#car=r7|ding` 走 GLB 整车；
    //   缺省按 carId：v800 → V800 程序化分件。GLB 车外部壳异步挂载（同 V800 模式），
    //   车只是视觉，Drive 物理不受影响。selectCar 换车时重建本适配器）
    this.car = this.buildCarAdapter(this.carId, this.carHash);
    this.scene.add(this.car.root);
    // V90 · 构造后按当前车半宽重注入（`this.car` 此时已 build，程序化半宽可用；
    // 详见 284 行注释 —— 旧口径恒注入 CAR_HALF_WIDTH_MAX 1.20，窄车被提前钳位）。
    this.drive.setHalfWidth(this.car.halfWidthM ?? CAR_HALF_WIDTH_MAX);
    // V91 · 订阅半宽异步变化（外部壳装配/GLB 加载完成 → 重注入 Drive，审计 §3.1 P1）
    this.bindHalfWidthChange();
    this.fx = new FxSystems(this.scene, quality.tier);
    this.postfx = new Postfx(this.renderer, this.scene, this.rig.camera, quality);

    // 相机初始注入（V800 无内饰三机位 → 内置 cabin 偏移）
    const interiorViews = (this.car as CarLike & { interiorViews?: InteriorViews }).interiorViews ?? null;
    this.applyVisibility = (
      this.car as CarLike & { applyVisibility?: (state: { interior: boolean }) => void }
    ).applyVisibility;
    this.rig.setInteriorViews(interiorViews);
    this.rig.setViewScale(this.profile.cameraScale ?? 1);

    // 驾驶回调：撞击（震屏/FOV punch/音效/火花）+ 刮擦（V88.1 轻震）+ 车身姿态（簧下轮跳）
    this.drive.onImpact = (strength, x, y, z) => this.onImpact(strength, x, y, z);
    // V88.1 · dev-phys 刮擦回调（Drive.ts:671，av≤1.2 低速贴墙刮擦触发，s=scrapeFeedback 0..1）
    this.drive.onScrape = (s) => this.onScrape(s);
    this.drive.onBodyPose = (roll, pitch, surfTilt, chordPitch) =>
      this.car.applyWheelSuspension?.(roll, pitch, surfTilt, chordPitch);

    this.menu = new Menu(
      {
        onStart: () => this.startRun(),
        onResume: () => this.resume(),
        onRestart: () => this.restartFromLine(),
        onToggleMute: () => this.toggleMute(),
        onSelectTrack: (mode) => this.selectTrack(mode),
        onSelectCar: (carId) => this.selectCar(carId as VehicleId),
        onToggleModel: () => this.toggleCarModel(),
        onMainMenu: () => this.backToMenu()
      },
      this.mode,
      this.carId
    );
    this.hud.setVisible(false);
    this.menu.showStart(this.lap.best);
    this.rig.setMode('orbit');

    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onOrientation);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    // V71：滚轮缩放（canvas 捕获；passive:false 才能 preventDefault 停页滚）。
    // 不挡 window 滚轮 —— 菜单/页面试图滚页时 canvas 已全屏，此处吞掉合理。
    this.renderer.domElement.addEventListener('wheel', this.onWheel, { passive: false });

    // 车先摆到起点（菜单 orbit 相机围着它转）
    this.snapPrevPose();
    this.car.setHeadlights(true);

    // QA 圈时探针（仅 DEV：headless 读不到私有字段）
    if (import.meta.env.DEV) {
      (window as unknown as { __lap?: () => LapState }).__lap = () => this.lap.state();
    }

    this.loop = new Loop(
      { tick: (step) => this.tick(step), frame: (dt, alpha) => this.frame(dt, alpha) },
      PHYSICS_HZ
    );
    // 加载期 GPU 预热（收益项，失败不影响启动）
    if (!import.meta.env.DEV || !window.location.hash.includes('noprewarm')) this.prewarm();
    this.loop.start();
  }

  /**
   * 按档位建车适配器（构造 + selectCar 共用，保证单一分支）。
   * `#car=v800w` 是 V800 GLB 版 QA 钩子（优先于档位）；否则 r7/ding 走 GLB 整车，
   * v800（缺省）走程序化分件。GLB 车外部壳异步挂载（同 V800 模式）。
   */
  /**
   * V74：GLB 资产基路径。站点部署在子路径（vite `base:'./'`），绝对 `/cars/...` 会解析到
   * 站点根 → 404（R7/Ding 高模不加载、切到 GLB 落灰盒占位，实锤）。用 BASE_URL 拼相对路径：
   * 页在 `N-rburgring/` 下 `./cars/x.glb` → `N-rburgring/cars/x.glb`。vitest 下 BASE_URL 亦被
   * Vite 注入（'./'），Node fetch 对相对 URL 报错 → 占位回退，H3 测试语义不变。
   */
  private static glbAssetUrl(file: string): string {
    const base = (import.meta.env.BASE_URL as string | undefined) ?? './';
    return `${base}cars/${file}`;
  }

  /**
   * 当前 (carId, carHash) 是否走 GLB 高精（与 buildCarAdapter 的 GLB 分支同源）。
   * `#car=v800w` 只对 v800 生效；r7/ding 恒 GLB；v800 缺省程序化。
   */
  private static usesGlb(carId: VehicleId, carHash?: string): boolean {
    if (carHash === 'v800w') return carId === 'v800';
    return carId === 'r7' || carId === 'ding';
  }

  private buildCarAdapter(carId: VehicleId, carHash?: string): CarLike {
    // P2-2 边界同源：与 usesGlb（343-345）逐位一致 —— `#car=v800w` 只对 v800 生效，
    // 其它 carId 组合走各自分支（r7/ding 恒 GLB；v800 缺省程序化）。原 `carHash==='v800w'`
    // 不带 carId 判据：`#car=v800w&...` 配非 v800 档位会错建 GLB 而 usesGlb 判 false。
    if (carHash === 'v800w' && carId === 'v800')
      return createGlbCarAdapter(Game.glbAssetUrl('V800NEWbai_4k.glb'));
    if (carId === 'r7') return createGlbCarAdapter(Game.glbAssetUrl('R7newpurple_4k.glb'));
    if (carId === 'ding') return createGlbCarAdapter(Game.glbAssetUrl('鼎new_4k.glb'));
    // v800：程序化分件（resolveAssemblyPaintId 只接受 v800/r7，此处 carId 已收窄为 'v800'）
    return createV800CarAdapter(this.tier, resolveAssemblyPaintId(carId) ?? undefined);
  }

  /**
   * V91 · 半宽异步变化订阅（审计 §3.1 P1 修复）：外部壳装配完成 / GLB 模型加载完成后
   * `halfWidthM` 切实测值，CarLike 触发 `onHalfWidthChanged` ⇒ 重注入 Drive 贴墙半宽。
   * 旧口径只在外壳装配成功改 `halfWidthM`、无回调通知 Game ⇒ 默认高精态 car=1.1932 /
   * drive=1.15，碰撞低估 4.32cm，高精壳贴墙穿梁 ~4cm。三处建车点（构造/selectCar/
   * toggleCarModel）后调用；Drive 在 selectCar 重建时同步重绑（this.drive 已更新）。
   */
  private bindHalfWidthChange(): void {
    // V92 · 经 DI 纯函数绑定（审计 §4.6 落地审查打回）：生产绑定逻辑单点、单测 import 真函数，
    // 删/改本绑定测试即红（修复 V91 T7「复刻生产逻辑、删生产逻辑仍绿」恒等式问题）。
    bindHalfWidthToDrive(this.car, this.drive);
  }

  /**
   * 首屏选车（主线①）：点卡片即时重建车 + 换 drive 模型 + 换 profile/机位。
   *
   * 只在**菜单相位**由选择器触发（卡片仅首屏可见）；若恰在驾驶/暂停/倒计时中调用则
   * 先回菜单（换车作废当前圈时，物理模型已变，圈时不可比；最佳圈按赛道 key 保留）。
   *
   * 流程：① 回菜单（若在驾驶中）→ ② dispose 旧车 → ③ 按档位重建适配器 → ④ 换 drive
   * （new Drive，重绑 onImpact/onBodyPose + resetToStart 到当前赛道起点）→ ⑤ 更新
   * profile/cameraScale/interiorViews/applyVisibility → ⑥ 持久化 + 菜单高亮 → ⑦ 位姿吸附。
   * 换车保留当前赛道模式（不碰 trackScene/mode/lap key）；与 selectTrack 互不破坏。
   */
  private selectCar(carId: VehicleId): void {
    if (carId === this.carId) return;
    const wasActive = this.phase !== 'menu';
    // ① 若在驾驶中：回菜单（清输入/作废当前圈）
    if (wasActive) {
      this.phase = 'menu';
      this.clearInput();
    }
    // ② dispose 旧车（geometry/material/texture 逐个释放 + removeFromParent）
    this.car.dispose();
    // ③ 按档位重建（carHash 只对初始 `#car=v800w` 生效；卡片选择始终按档位分支）
    this.carId = carId;
    this.car = this.buildCarAdapter(carId, this.carHash === 'v800w' && carId === 'v800' ? this.carHash : undefined);
    this.scene.add(this.car.root);
    // V71/V74：同步模型档标记（buildCarAdapter 的 GLB 分支同源：v800w/r7/ding ⇒ GLB）
    this.useGlb = Game.usesGlb(carId, this.carHash === 'v800w' && carId === 'v800' ? this.carHash : undefined);
    // V84 P1-A · selectCar 漏机位回退（此前菜单选 r7/ding 从 cabin 切到 GLB 仍停 cabin，
    // 下半屏灰板）：设 useGlb 后立即校验机位有效性（ensureModeForSwitch 内部读 this.views）。
    this.ensureModeForSwitch();
    // ④ 换 drive 模型（new Drive 构造已 resetToStart 到当前赛道起点）
    this.drive = new Drive(getDriveModel(carId));
    // V88 · dev-phys 协作：换车（selectCar）重建 Drive，同样注入贴墙车宽（语义同构造）。
    // V90 · 按当前车 `halfWidthM`（CarLike getter）注入；无则回落 CAR_HALF_WIDTH_MAX。
    // 旧口径恒注入 1.20 保守上限，窄车（程序化 1.15 / R7 更窄）被提前钳位、
    // 空气墙软区提前触发（审计 §3.3 P1）。
    this.drive.setHalfWidth(this.car.halfWidthM ?? CAR_HALF_WIDTH_MAX);
    // V91 · 订阅半宽异步变化（新 Drive 已重建，重绑到新 drive；审计 §3.1 P1）
    this.bindHalfWidthChange();
    this.drive.onImpact = (strength, x, y, z) => this.onImpact(strength, x, y, z);
    this.drive.onScrape = (s) => this.onScrape(s);
    this.drive.onBodyPose = (roll, pitch, surfTilt, chordPitch) =>
      this.car.applyWheelSuspension?.(roll, pitch, surfTilt, chordPitch);
    // ⑤ 更新 profile / 机位 / 内饰视角 / 可见性入口
    this.profile = getVehicleProfile(carId);
    this.rig.setViewScale(this.profile.cameraScale ?? 1);
    const interiorViews = (this.car as CarLike & { interiorViews?: InteriorViews }).interiorViews ?? null;
    this.applyVisibility = (
      this.car as CarLike & { applyVisibility?: (state: { interior: boolean }) => void }
    ).applyVisibility;
    this.rig.setInteriorViews(interiorViews);
    // ⑥ 持久化 + 菜单高亮 + 灯光
    setActiveVehicle(carId);
    this.menu.setActiveCar(carId);
    this.car.setHeadlights(true);
    // 作废当前圈（物理模型已变，圈时不可比；最佳按赛道 key 保留）
    if (wasActive) {
      this.lap.resetLap();
      this.lapView = EMPTY_LAP_STATE;
      this.lapViewAt = -1;
      this.hud.setVisible(false);
    }
    // ⑦ 位姿吸附（首帧直接贴新位姿，无横移）
    this.snapPrevPose();
  }

  /* ══ 运行控制 ═══════════════════════════════════════════════════════════ */

  /** 首屏「开始驾驶」：复位到起终线 → 3-2-1 → GO（already started 时等价于继续） */
  private startRun(): void {
    this.sfx.unlock();
    this.sfx.uiClick();
    if (!this.started) {
      this.started = true;
      this.drive.resetToStart();
      if (this.teleportS !== undefined) this.drive.teleportTo(Number(this.teleportS));
      this.lap.resetLap();
      this.cycleIndex = 0;
      this.fx.clear();
      this.rig.setMode(this.viewHash && this.views.includes(this.viewHash) ? this.viewHash : 'chase');
      this.snapPrevPose();
    }
    this.menu.hide();
    this.hud.setVisible(true);
    this.hud.setPaused(false);
    this.car.setHeadlights(true);
    this.beginCountdown();
  }

  private beginCountdown(): void {
    this.phase = 'countdown';
    this.countdownLeft = COUNTDOWN_S;
    // 已经显示并播过「3」⇒ 记录当前档位，避免下一帧 ceil 仍是 3 时重复 beep
    this.countdownShown = COUNTDOWN_S;
    this.lapView = this.lap.state();
    this.hud.setCountdown(String(COUNTDOWN_S));
    this.clearInput();
    this.sfx.countdownBeep(false);
  }

  /** Esc：暂停（running → paused）/ 继续（paused → running） */
  private pause(): void {
    if (this.phase !== 'running') return;
    this.phase = 'paused';
    this.clearInput();
    this.menu.showPause(this.sfx.isMuted);
    this.hud.setPaused(true);
    this.sfx.updateEngine(0, false);
    this.sfx.updateWind(0);
    this.sfx.updateSqueal(0, 0);
  }

  private resume(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'running';
    this.menu.hide();
    this.hud.setPaused(false);
    this.sfx.uiClick();
  }

  /** 暂停浮层「回到起终线」：本圈作废 + 车回起点 + 重新倒计时 */
  private restartFromLine(): void {
    this.sfx.uiClick();
    this.drive.resetToStart();
    this.lap.resetLap();
    this.fx.clear();
    this.snapPrevPose();
    this.menu.hide();
    this.hud.setVisible(true);
    this.hud.setPaused(false);
    this.hud.showToast('已回到起终线', false, 1600);
    this.beginCountdown();
  }

  /**
   * 暂停浮层「回主菜单」：作废本圈 + 回首屏（**不换车**，复用 selectCar 的回菜单语义）。
   *
   * 与 selectCar 的区别：不动 car / profile / drive / 赛道，只把状态机打回 menu、
   * 清输入、作废当前圈时，并隐藏 HUD / 暂停浮层、亮起首屏（menu.showStart 内部
   * setVisible(pausePanel,false)）。车停在本位（不 resetToStart），用户重新「开始
   * 驾驶」时经 startRun 的 resetToStart 回起点。
   */
  private backToMenu(): void {
    if (this.phase === 'menu') return;
    this.phase = 'menu';
    this.clearInput();
    this.rig.setMode('orbit'); // 回菜单相机转回环绕（与 selectCar 回菜单一致）
    this.lap.resetLap();
    this.lapView = EMPTY_LAP_STATE;
    this.lapViewAt = -1;
    this.hud.setVisible(false);
    this.menu.showStart(this.lap.best);
    this.car.setHeadlights(true);
  }

  /**
   * 切换赛道（首屏选择器 / QA `#track=` 运行时路径）。
   *
   * 只在**菜单相位**由选择器触发；若恰在驾驶/暂停/倒计时中调用则先回菜单
   * （换赛道作废当前圈时，用户重新「开始驾驶」）。
   *
   * 流程：① 回菜单 → ② dispose 场景组件 → ③ setTrackMode → ④ 重建（Landmarks 传 mode）→
   * ⑤ 车复位 → ⑥ 重设圈速计时（新 key）→ ⑦ HUD 小地图重算 → ⑧ GPU 预热（新 bounds）→ ⑨ 刷新。
   * Drive/AutoPilot 走 getTrack() 无参自动跟随当前赛道，本方法零改动它们。
   */
  private selectTrack(mode: TrackMode): void {
    if (mode === this.mode) return;
    const wasActive = this.phase !== 'menu';
    // ① 若在驾驶中：回菜单（清输入/作废当前圈）
    if (wasActive) {
      this.phase = 'menu';
      this.clearInput();
    }
    // ② dispose 场景组件（全部带 dispose，逐组释放 geometry/material/texture）
    this.landmarks.dispose();
    this.scenery.dispose();
    this.farHills.dispose();
    this.landscape.dispose();
    this.trackScene.dispose();
    // ③ 切赛道（getTrack() 自此返回新赛道）
    setTrackMode(mode);
    this.mode = mode;
    // ④ 重建场景组件（Landmarks 传 mode；其余按 getTrack() 内部取当前赛道）
    this.trackScene = new Track(this.scene, this.renderer.capabilities.getMaxAnisotropy());
    this.landscape = new Landscape(this.scene);
    this.farHills = new FarHills(this.scene);
    this.scenery = new Scenery(this.scene);
    this.landmarks = new Landmarks(this.scene, this.tier === 'low', mode);
    // ⑤ 车复位到新赛道起点
    this.drive.resetToStart();
    // ⑥ 重设圈速计时（新赛道 key，互不污染）
    this.lap = new LapTimer(getTrack(), bestLapKey(mode), startLineS(mode));
    this.lapView = EMPTY_LAP_STATE;
    this.lapViewAt = -1;
    // ⑦ HUD 小地图重算（新 bounds / 中心线 / 起终线）+ 回菜单隐藏 HUD
    this.hud.setTrack(mode);
    this.hud.setVisible(false);
    // ⑧ GPU 预热（新 bounds）
    this.prewarm();
    // ⑨ 刷新：位姿吸附 + 特效清空 + 菜单高亮/文案 + 回菜单
    this.snapPrevPose();
    this.fx.clear();
    this.menu.setTrack(mode);
    this.menu.showStart(this.lap.best);
    if (wasActive) this.rig.setMode('orbit');
  }

  private toggleMute(): boolean {
    const muted = this.sfx.setMuted(!this.sfx.isMuted);
    if (!muted) this.sfx.uiClick();
    return muted;
  }

  private clearInput(): void {
    this.keys.clear();
    this.input.throttle = 0;
    this.input.brake = 0;
    this.input.steer = 0;
    this.input.handbrake = false;
  }

  private keyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (code === 'Escape') {
      if (this.phase === 'running') this.pause();
      else if (this.phase === 'paused') this.resume();
      e.preventDefault();
      return;
    }
    // C 键循环机位：menu 除外（那是 orbit 菜单相机），countdown/running/paused 均可用。
    if (this.phase !== 'menu' && code === 'KeyC') {
      this.cycleCamera();
      e.preventDefault();
      return;
    }
    // V71 · Digit1~4 直选机位（与 KeyC 同门控：menu 除外；countdown/running/paused 均可用）。
    if (this.phase !== 'menu') {
      const digit =
        code === 'Digit1' ? 1 : code === 'Digit2' ? 2 : code === 'Digit3' ? 3 : code === 'Digit4' ? 4 : 0;
      const idx = digit !== 0 ? viewIndexForDigit(digit, this.views.length) : -1;
      if (idx >= 0) {
        this.selectViewByIndex(idx);
        e.preventDefault();
        return;
      }
    }
    // V71 · M 键：V800 程序化↔GLB 高精模型切换（仅 v800 且非强制；r7/ding 仅提示）。
    // 与 KeyC 同门控（menu 除外）：HUD 隐藏时 toast 不可见，故不进 menu。
    if (this.phase !== 'menu' && code === 'KeyM') {
      this.toggleCarModel();
      e.preventDefault();
      return;
    }
    // R 键回到赛道：仅 running 语义（countdown 物理冻结、menu 无车道）。
    if (this.phase === 'running' && code === 'KeyR') {
      this.drive.resetToTrack();
      this.lap.resetLap();
      this.lapView = this.lap.state();
      this.snapPrevPose();
      this.hud.showToast('已复位（本圈作废）', false, 1600);
      e.preventDefault();
      return;
    }
    // 移动键（WASD/方向键/空格）：在 countdown 提前注册（否则按住 W 跨过
    // countdown→running 时，要等下一次 keydown 重复事件才写入 keys，表现为
    // 「只视角动而车辆不动」——相机已动、车却没动）。paused 下也注册（恢复即可开）。
    // menu 相位不注册（开始驾驶时 beginCountdown 会 clearInput，无泄漏、无误驱动）。
    if (this.phase !== 'menu') {
      if (code === 'Space' || code.startsWith('Arrow')) e.preventDefault();
      this.keys.add(code);
      this.readInput();
    }
  }

  private keyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
    this.readInput();
  }

  private readInput(): void {
    const k = this.keys;
    this.input.throttle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    this.input.brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    // steer>0=左转（Drive 口径：yawRate 正=左转、h 增大=左转、车头朝 +Z 时 +X 在左）。
    // 故 A→+1（左）、D→−1（右）；方向键同理。
    this.input.steer =
      (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) - (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0);
    this.input.handbrake = k.has('Space');
  }

  private cycleCamera(): void {
    this.selectViewByIndex(nextViewFor(this.cycleIndex, this.views.length));
  }

  /** V71 · 直选/循环机位落点共用：同步 cycleIndex + setMode + 音效 + HUD toast */
  private selectViewByIndex(index: number): void {
    this.cycleIndex = index;
    this.rig.setMode(this.views[index]);
    this.sfx.uiClick();
    this.hud.showToast(`机位 ${VIEW_LABELS[this.views[index]]}`, false, 1200);
  }

  /**
   * V71/V74 · M 键与暂停「切换车辆模型」：当前车 程序化分件 ↔ GLB 高精整车 运行时切换。
   *
   * 只换**视觉**（车只是外观）：Drive 物理 / profile / 圈速 / 机位全部不动。
   * V74 泛化到三车（v800/r7/ding 均有 GLB↔程序化双表示）；仅 `#car=v800w` 对 v800
   * 强制锁死（toast 不切换，文案由 modelToggleToast 单源给出）。
   *
   * 流程（与 selectCar 换车同构，但 profile/drive 不换）：
   *  ① dispose 旧车（geometry/material/texture 逐个释放 + removeFromParent）
   *  ② 按 useGlb 翻转建目标适配器（GLB 高精 / 程序化分件）
   *  ③ scene.add → 重绑 interiorViews / applyVisibility / rig.setInteriorViews
   *  ④ setHeadlights + snapPrevPose（首帧贴位姿，无横移）
   *  ⑤ HUD toast 说明切换后的动画能力。
   */
  private toggleCarModel(): void {
    // V88 P0-3 · 幂等闸门：切模进行中（GLB 加载 ~1.6s 时间窗）连续触发 → 反复
    // dispose/重建适配器 = 「一辆车几十秒换 4 次外观」真机病根。切模完成前幂等 return。
    if (this.modelSwitchInProgress) {
      this.hud.showToast('模型切换中，请稍候…', false, 1200);
      return;
    }
    const forcedGlb = this.carHash === 'v800w';
    if (!canToggleCarModel(this.carId, forcedGlb)) {
      const msg = modelToggleToast(this.carId, forcedGlb);
      if (msg) this.hud.showToast(msg, false, 1600);
      return;
    }
    // V88 P0-3 · 中止在途外部壳（ExternalShell.ts:48 re-export）：切换前取消当前车
    // 未完成的壳加载（AbortController 全链路 abort），避免「旧壳加载中 + 新资产并发」
    // 双套资产抢占（切模闪黑块根因之一）。取消后 loadExternalShell 走 null 回退（返回
    // null ⇒ 适配器保持程序化外观），无泄漏、无新资产并发。
    // V90 · persist=false：只中止当前在途外部壳加载，**不清除会话取消偏好**（新适配器
    // 仍可加载高精壳）—— 审计 §3.1 P0：此前 `persist=true` 把 lastCancelReason 写成
    // 会话级锁，切一次模后高精壳本会话永久不再加载（只能刷新页面恢复）。菜单「停止
    // 下载」仍用 `persist=true`（那是用户真实取消偏好）。
    cancelCutoverShellLoad(cancelExternalShellLoad); // V92 · 调用点收口（审计§4.6）：经 DI 纯函数锁定 ('user',false)；V90 abort 在途、不落会话取消锁（新适配器仍可加载高精壳）
    this.modelSwitchInProgress = true;
    const next = toggleModelTarget(this.useGlb);
    // ① dispose 旧车（含 GLB 异步加载中：dispose 置 disposed 标志，加载回调早退零泄漏）
    this.car.dispose();
    // ② 重建目标适配器（视觉不变；Drive 物理零影响）。V74 泛化到三车：GLB 按车选资产，
    //    程序化用 createV800CarAdapter（r7 取其涂装，ding/v800 用默认）。
    this.useGlb = next;
    // V91 · 每次切模（GLB↔程序化**双向** reset，非仅「切到 GLB」）：r44ShellStatus[car] 若残留
    // 上一适配器的 'ready'，HUD/QA 会误读「外部壳已就绪」而当前适配器装配态无关（审计 §3.5 P2 口径失真）。
    // 显式 reset 为 'idle'（初始态）：GLB 车无外部壳装配、程序化车随后 loadExternalShell 重新置
    // 'loading'→'ready'，QA 台账回到「无活动」而非陈旧 'ready'。⚠ R51 加载 gate 读 status：
    // 'idle' 下 `failed=false/ready=false` ⇒ 仍走 6s 超时放行（与 hasMountedShell()=false 时原行为
    // 逐位一致，不提前/不推迟放行）。
    if ((this.carId === 'v800' || this.carId === 'r7') && r44ShellStatus[this.carId]) {
      r44ShellStatus[this.carId] = { state: 'idle' };
    }
    // V84 P1-A · GLB 机位回退（cabin+hood 均已滤除）：切到 GLB 时若正处 cabin/hood 系机位
    // （含程序化车看内饰/机盖），立即回退 chase（V83 回退到 hood 但 hood 在 GLB 下也穿帮），
    // 并同步 cycleIndex；ensureModeForSwitch 同时兜住 GLB→程序化时 orbit 不在 CYCLE_VIEWS 的情形。
    this.ensureModeForSwitch();
    this.car = next
      ? createGlbCarAdapter(
          Game.glbAssetUrl(
            this.carId === 'r7' ? 'R7newpurple_4k.glb' : this.carId === 'ding' ? '鼎new_4k.glb' : 'V800NEWbai_4k.glb'
          )
        )
      : createV800CarAdapter(
          this.tier,
          (this.carId === 'r7'
            ? resolveAssemblyPaintId('r7')
            : this.carId === 'v800'
              ? resolveAssemblyPaintId('v800')
              : undefined) ?? undefined
        );
    this.scene.add(this.car.root);
    // V90 · 切模后按新适配器半宽重注入（切模只换视觉，Drive 物理零影响；但车宽是
    // 碰撞口径，程序化↔高精壳半宽不同（1.15 vs 1.1932）⇒ 重建适配器后必须按当前
    // car.halfWidthM 覆盖 Drive 半宽，否则旧半宽残留（审计 §3.3 P1）。
    this.drive.setHalfWidth(this.car.halfWidthM ?? CAR_HALF_WIDTH_MAX);
    // V91 · 订阅半宽异步变化（切模只换视觉、Drive 不重建 ⇒ 重绑到既有 drive；审计 §3.1 P1）
    this.bindHalfWidthChange();
    // ③ 重绑 interiorViews / applyVisibility / rig 内饰机位（profile/cameraScale 不变）
    const interiorViews = (this.car as CarLike & { interiorViews?: InteriorViews }).interiorViews ?? null;
    this.applyVisibility = (
      this.car as CarLike & { applyVisibility?: (state: { interior: boolean }) => void }
    ).applyVisibility;
    this.rig.setInteriorViews(interiorViews);
    // ④ 灯光 + 位姿吸附（首帧直接贴新位姿，无横移）
    this.car.setHeadlights(true);
    this.snapPrevPose();
    // ⑤ HUD toast
    this.hud.showToast(
      next ? '高精模型：轮子/转向/尾灯/内饰为静态烘焙，仅外观' : '程序化模型：分件动画完整',
      false,
      2400
    );
    // V88 P0-3 · 切模完成清窗（幂等闸门复位）：GLB 加载 ~1.6s 均值 + 2×余量 ≈ 2.8s
    // （程序化同步重建更快，同窗覆盖）。窗尽后允许再次切换——GLB 失败保留占位
    // （车始终可见可辨识，物理零影响），无卡死。⚠ 非精确「加载完成」事件（CarLike
    // 无 onReady 契约），仅防连点，故用保守时间窗而非事件回调。
    window.setTimeout(() => {
      this.modelSwitchInProgress = false;
    }, 2800);
  }

  /* ══ 物理 / 渲染 ═══════════════════════════════════════════════════════ */

  /** 固定步长 1/120s：只推驾驶模型 + 圈速（位姿写回放渲染帧做插值） */
  private tick(step: number): void {
    if (this.phase !== 'running') return;
    const st = this.drive.state;
    this.prevX = st.x;
    this.prevY = st.y;
    this.prevZ = st.z;
    this.prevHeading = st.heading;

    if (this.autoDrive) autopilotInput(st, this.input, 60, this.offLat);
    this.drive.step(step, this.input);

    const ev = this.lap.step(this.drive.state.s, this.drive.state.speed, step * 1000);
    if (ev === null) return;
    const view = this.lap.state();
    this.lapView = view;
    if (ev === 'sector') {
      this.hud.flashSector();
    } else if (ev === 'best') {
      this.hud.flashBest();
      this.sfx.success();
      this.hud.showToast(`新最快圈 ${formatLapTime(view.bestMs)}`, false, 3000);
    } else {
      this.sfx.uiClick();
      this.hud.showToast(`第 ${view.lap} 圈 ${formatLapTime(view.lastMs)}`, false, 2600);
    }
  }

  private frame(dt: number, alpha: number): void {
    this.time += dt;
    this.updatePhaseTimers(dt);

    const st = this.drive.state;
    const a = clamp(alpha, 0, 1);
    // 航向 wrap 感知插值；位移/航向跳变（复位、首帧）直接吸附
    let dh = st.heading - this.prevHeading;
    if (dh > Math.PI) dh -= Math.PI * 2;
    else if (dh < -Math.PI) dh += Math.PI * 2;
    const jx = st.x - this.prevX;
    const jz = st.z - this.prevZ;
    if (jx * jx + jz * jz > 25 || Math.abs(dh) > 0.5) {
      this.prevX = st.x;
      this.prevY = st.y;
      this.prevZ = st.z;
      this.prevHeading = st.heading;
      dh = 0;
    }
    this.applyPose(
      lerp(this.prevX, st.x, a),
      lerp(this.prevY, st.y, a),
      lerp(this.prevZ, st.z, a),
      this.prevHeading + dh * a
    );

    const driving = this.phase === 'running';
    const absSpeed = Math.abs(st.speed);
    const speedKmh = absSpeed * MS_TO_KMH;
    const braking = driving && this.input.brake > 0 && st.speed > 0.2;
    const reverse = st.speed < -0.2;

    // ---- 车体视觉 ----
    this.car.body.rotation.x = st.pitch;
    this.car.body.rotation.z = st.roll;
    // V89 · 贴墙锁死轮速：持续顶墙且速度已削到 ≈0（Drive.wallLocked）⇒ 轮速钳 0（车停轮停，
    // 修「撞栏车轮依旧滚动」）；非锁死时按当前速度（V88.1 封顶后 st.speed 慢转，正常路面随速）。
    const wheelSpeed = this.drive.wallLocked ? 0 : st.speed;
    this.car.spinWheels((driving ? wheelSpeed : 0) * dt, dt);
    this.car.setSteer(st.steer);
    this.car.setBrakeLights(braking || (driving && this.input.handbrake) ? 8 : 1.6);
    this.car.updateCluster(speedKmh, 0, Math.abs(st.accel) / 9.81, reverse ? 'R' : 'D');
    this.car.update(this.rig.camera, dt);

    // ---- 灯光 / 接地阴影 / 环境 ----
    const focus = this.car.root.position;
    this.lighting.update(focus);
    // V112 · 接触阴影：传 (s, lateral) 让面片**逐顶点贴合路面**（见 ContactShadow.update 的定罪注释）。
    //   纯 `mesh.y = 车体Y + 0.02` 的刚性平面在 6.6m footprint 内跨不过纵坡（半长 3.3m × 2% = 66mm），
    //   上坡侧会整片埋进路面被 depth 吃掉、只剩 α→0 的外缘 ⇒ V111 实测 on/off gt8 仅 0.26%。
    //   ⚠ 别再怀疑「body 带局部 y 偏移」：V800Adapter 里 body 只有 rotation.y = π、**无 position
    //     偏移** ⇒ body/root 的 getWorldPosition 逐位等价（本轮已核实，勿重复这条弯路）。
    this.contactShadow.update(this.car.root, this.drive.state.s, this.drive.state.lateral);

    // ---- 相机 ----
    // R4 · 车身全姿态（root 航向 × body 的 pitch/roll）供车内系/机盖/侧拍机位跟随横倾
    // 口径：root=航向+π、body=基准 π×俯仰×侧倾 ⇒ root·body·Ry(π) = 保留 rig 的「局部 -Z 朝前」
    // 约定且带上真实车身横倾/俯仰的世界姿态（不加 Ry(π) 会被 body 的 π 翻成朝后）。
    this.tmpBodyQuat
      .copy(this.car.root.quaternion)
      .multiply(this.car.body.quaternion)
      .multiply(Q_Y_PI);
    this.rig.update(dt, focus, this.phase !== 'menu' ? absSpeed : 0, this.car.root.quaternion, this.tmpBodyQuat);
    this.applyTopCam();
    this.applyFreeCam();
    this.env.update(this.rig.camera.position);
    this.car.updateSteeringGate?.(this.rig.camera);
    this.applyVisibility?.({ interior: isInteriorMode(this.rig.mode) });

    // ---- 音效（暂停/倒计时静音链条：engine 只在跑起来后给油）----
    this.sfx.updateEngine(driving ? speedKmh : 0, driving && this.input.throttle > 0);
    this.sfx.updateWind(driving ? Math.min(absSpeed / (70 / MS_TO_KMH), 1) : 0);
    this.sfx.updateSqueal(driving && this.input.handbrake && absSpeed > 3 ? 0.55 : 0, absSpeed);

    // ---- 特效（烟/刹车痕；低档内部自动关闭）----
    const fx = this.fxInput;
    fx.carRoot = this.car.root;
    // 强度按**实际踏板量**给（D1 键盘 0/1 口径下等价于 0.7；自动驾驶/半踩时不再满屏白烟）
    fx.brakeIntensity = braking ? 0.7 * clamp(this.input.brake, 0, 1) : 0;
    fx.speedMs = absSpeed;
    fx.braking = braking;
    this.fx.update(dt, fx);

    // ---- 后处理（动态模糊默认关；开启才按真实渲染跳距给强度）----
    const blurOn = isMotionBlurEnabled();
    const blur = blurOn ? Math.min(0.18, ((absSpeed * dt) / 0.925) * 0.12) : 0;
    this.postfx.setSpeedBlur(blur, blurOn ? dt : 0, blurOn);
    this.postfx.setFlash(0);

    // ---- HUD（快照 10Hz，正文案节流在 Hud 内部）----
    const tele = this.drive.telemetry;
    if (this.time - this.lapViewAt >= LAP_VIEW_INTERVAL) {
      this.lapViewAt = this.time;
      this.lapView = this.lap.state();
    }
    this.hud.update(this.lapView, tele.speedKmh, tele.s, st.heading, tele.gear, tele.cornerHint);

    // ---- 渲染 ----
    this.postfx.render();
    const capture = this.captureCb;
    if (capture) {
      this.captureCb = null;
      capture(this.renderer.domElement.toDataURL('image/png'));
    }
    this.pollLoadGate();

    // ---- 自适应画质（迟滞在 AdaptiveQuality 内，本文件不改参数）----
    const dr = this.qualityGovernor.update(dt);
    if (dr !== 0) {
      this.renderer.setPixelRatio(this.qualityGovernor.pixelRatio);
      this.postfx.setPixelRatio(this.qualityGovernor.pixelRatio);
    }
  }

  /** 倒计时推进 + GO 字样回收（与渲染帧同频，物理仍冻结） */
  private updatePhaseTimers(dt: number): void {
    if (this.phase === 'countdown') {
      this.countdownLeft -= dt;
      const n = Math.ceil(this.countdownLeft);
      if (n > 0 && n !== this.countdownShown) {
        this.countdownShown = n;
        this.hud.setCountdown(String(n));
        this.sfx.countdownBeep(false);
      }
      if (this.countdownLeft <= 0) {
        this.phase = 'running';
        this.hud.setCountdown('GO!');
        this.sfx.countdownBeep(true);
        this.goHideAt = this.time + 0.9;
      }
    } else if (this.goHideAt > 0 && this.time >= this.goHideAt) {
      this.goHideAt = 0;
      this.hud.setCountdown(null);
    }
  }

  /** 位姿写回（root 承载 heading+π + 世界位置；body 只承载基准 π 与视觉俯仰/侧倾） */
  private applyPose(x: number, y: number, z: number, heading: number): void {
    this.car.root.position.set(x, y, z);
    this.car.root.rotation.set(0, heading + MODEL_BASE_YAW, 0);
    if (this.car.body.rotation.y !== MODEL_BASE_YAW) this.car.body.rotation.y = MODEL_BASE_YAW;
  }

  /** 插值快照清零（复位/传送后第一帧直接吸附，不出现横移） */
  private snapPrevPose(): void {
    const st = this.drive.state;
    this.prevX = st.x;
    this.prevY = st.y;
    this.prevZ = st.z;
    this.prevHeading = st.heading;
    this.applyPose(st.x, st.y, st.z, st.heading);
    this.car.body.rotation.x = st.pitch;
    this.car.body.rotation.z = st.roll;
  }

  /** QA：`#topcam=高度,水平距离` 高处俯瞰（截图用，不进正常玩法） */
  private applyTopCam(): void {
    if (!this.topCam) return;
    const h = Number(this.topCam[1]);
    const d = Number(this.topCam[2]);
    const p = this.car.root.position;
    this.rig.camera.position.set(p.x - d * 0.7, p.y + h, p.z - d * 0.7);
    this.rig.camera.lookAt(p.x, p.y, p.z);
  }

  /** QA：`#cam=s,lat,y,ts,tlat,ty[,fov]` 自由相机（DEV only，赛道坐标；见字段注释） */
  private applyFreeCam(): void {
    const m = this.freeCam;
    if (!m) return;
    const track = getTrack();
    const p = track.toWorld(Number(m[2]), Number(m[3]), Number(m[1]));
    this.rig.camera.position.set(p.x, p.y, p.z);
    const t = track.toWorld(Number(m[5]), Number(m[6]), Number(m[4]));
    this.rig.camera.lookAt(t.x, t.y, t.z);
    if (m[7] !== undefined) {
      const fov = Number(m[7]);
      if (fov !== this.freeCamFov) {
        this.freeCamFov = fov;
        this.rig.camera.fov = fov;
        this.rig.camera.updateProjectionMatrix();
      }
    }
  }

  private onImpact(strength: number, x: number, y: number, z: number): void {
    if (this.phase !== 'running') return;
    this.sfx.impact(Math.max(0.12, 0.5 * strength));
    this.rig.addShake(0.25 * strength);
    this.rig.addFovPunch(0.25 * strength);
    vibrate([30, 20, 60]);
    const spark = impactSparkParams('wall', strength);
    if (spark) this.fx.burstSparks(new THREE.Vector3(x, y, z), spark);
    this.hud.showToast('撞到护栏！', true, 1200);
  }

  /**
   * V88.1 · dev-phys 刮擦回调（Drive.ts:671 onScrape；av≤1.2 低速贴墙刮擦触发，
   * `s = scrapeFeedback` 0..1）。轻震**复用现有 rig.addShake 通道**（撞击 0.25×，
   * 刮擦更轻 0.08×，持续贴墙 addShake 取大+衰减平衡在 0.08·s 附近、不累积）。
   * ⚠ 禁 Edge 无法目检震屏：最小可验证 = 信号触发（onScrape 收到 s）+ 轻震通道复用，
   * **不新开复杂震屏通道 / 不新增 UI**（team-lead 约束）。刮擦不触发撞击演出
   * （onImpact 保留），无火花/音效/慢动作——只轻震，区分「蹭」与「撞」。
   */
  private onScrape(s: number): void {
    if (this.phase !== 'running') return;
    this.rig.addShake(0.08 * s);
  }

  /* ══ 加载 / 预热 / 生命周期 ════════════════════════════════════════════ */

  /** 加载屏放行：首帧已渲染 且（外部壳就绪 / 失败 / 停用 / 6s 超时） */
  private pollLoadGate(): void {
    if (this.loadGateDone) return;
    const status = readShellStatus(this.profile.id);
    const failed = status !== null && SHELL_NO_SHELL_STATES.includes(status);
    const ready = status === 'ready' && this.hasMountedShell();
    const timedOut = performance.now() - this.startedAt > SHELL_GATE_MAX_MS;
    if (!ready && !failed && !timedOut) return;
    this.loadGateDone = true;
    if (ready) {
      // 壳首次进主 pass 的 program/贴图首传留在加载屏内（旧仓 R51-A 同语义）
      try {
        this.renderer.compile(this.scene, this.rig.camera);
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[load] 壳 program 预热失败（已忽略）:', e);
      }
    }
    requestAnimationFrame(() => {
      this.onReadyCallback?.();
      this.onReadyCallback = null;
      if (this.autoStart && !this.started) this.startRun();
      if (this.viewHash && this.views.includes(this.viewHash)) {
        this.rig.setMode(this.viewHash);
        this.cycleIndex = this.views.indexOf(this.viewHash);
      }
    });
  }

  /** 外部壳「已挂树」硬证据（只读标记，不瘦身、不重排场景树） */
  private hasMountedShell(): boolean {
    const found = { yes: false };
    this.car.root.traverse((o) => {
      if (found.yes) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.userData as { r44External?: boolean }).r44External === true) found.yes = true;
    });
    return found.yes;
  }

  /** 加载期 GPU 预热：全场景离屏 8×8 渲染把 geometry/贴图首传 + program 编译吃掉 */
  private prewarm(): void {
    try {
      const t0 = performance.now();
      this.renderer.compile(this.scene, this.rig.camera);
      const cam = new THREE.PerspectiveCamera(120, 1, 1, 30000);
      const b = getTrack().bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      cam.position.set(cx, 6200, cz);
      cam.lookAt(cx, 0, cz);
      const rt = new THREE.WebGLRenderTarget(8, 8);
      this.renderer.setRenderTarget(rt);
      this.renderer.render(this.scene, cam);
      this.renderer.setRenderTarget(null);
      rt.dispose();
      this.postfx.prewarm();
      if (import.meta.env.DEV) {
        console.info(`[load] GPU 预热 ${(performance.now() - t0).toFixed(0)}ms`);
      }
    } catch (e) {
      console.warn('[load] GPU 预热失败（已忽略，退回惰性上传）：', e);
    }
  }

  /**
   * QA 截图出口（仅 DEV 调用）：在**本帧渲染完成后**回吐 canvas dataURL。
   * 这样无需给 renderer 开 preserveDrawingBuffer（那会影响所有帧的观感/性能）。
   */
  requestCapture(cb: (url: string) => void): void {
    this.captureCb = cb;
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.qualityGovernor.pixelRatio);
    this.renderer.setSize(w, h);
    this.rig.resize(w / h);
    this.postfx.setPixelRatio(this.qualityGovernor.pixelRatio);
    this.postfx.resize(w, h);
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onOrientation);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    // V71：滚轮监听（与 addEventListener 同目标，必须对称移除，防重复挂载泄漏）
    this.renderer.domElement.removeEventListener('wheel', this.onWheel);
    this.loop.dispose();
    this.sfx.dispose();
    this.fx.dispose();
    this.postfx.dispose();
    this.contactShadow.dispose();
    this.trackScene.dispose();
    this.landscape.dispose();
    this.farHills.dispose();
    this.scenery.dispose();
    this.landmarks.dispose();
    this.car.dispose();
    this.renderer.dispose();
  }
}
