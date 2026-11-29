/**
 * 车辆档位（主线①：三车正式选车菜单）
 *
 * 档位：尊界 V800（行政旗舰 MPV，程序化分件）/ R7（用户 GLB 运动轿跑）/ 鼎new（用户 GLB
 * 更低轿跑轿车）。`VehicleId` 扩为三字面量，`resolveVehicleId()` 读 localStorage（`nr.car`）
 * 优先、`#car=` hash（QA 覆盖）其次、默认 V800。
 *
 * 保留 `VehicleProfile` 的字段形状（含 `brakeBreakable` / `brakeTempGainScale`）是为了
 * 不把「档位 → 装配/物理」的接口在 D1 就拆散；这两个字段在自由驾驶里不再被消费。
 */
export type VehicleId = 'v800' | 'r7' | 'ding';

/** 单个内饰机位（**装配局部坐标**，与 CameraRig MODES 的 local 偏移同口径） */
export interface InteriorViewPose {
  /** 眼点 [x, y, z] */
  eye: [number, number, number];
  /** 注视点 [x, y, z] */
  target: [number, number, number];
}

/**
 * 车模装配层注入的三个内饰视角（CarLike.interiorViews?）。
 * V800 不提供 → CameraRig 退回内置 cabin 偏移；类型保留供结构型访问。
 */
export type InteriorViews = Record<'driver' | 'passenger' | 'rear', InteriorViewPose>;

export interface VehicleProfile {
  id: VehicleId;
  /** 菜单/HUD 展示名 */
  name: string;
  /** 菜单副标题（一句话定位） */
  subtitle: string;
  /** 踏板是否可能机械断裂（自由驾驶不再消费） */
  brakeBreakable: boolean;
  /** 制动盘升温倍率（自由驾驶不再消费） */
  brakeTempGainScale: number;
  massKg: number;
  maxSpeedKmh: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  /** 视距/机位微调（可选；未设则 1） */
  cameraScale?: number;
}

export const VEHICLE_PROFILES: Record<VehicleId, VehicleProfile> = {
  v800: {
    id: 'v800',
    name: '鼎奢 V680',
    subtitle: 'auto7 · 行政旗舰 MPV · 390kW 双电机 · 计算质量 3300kg',
    brakeBreakable: true,
    brakeTempGainScale: 0.75,
    massKg: 3300,
    maxSpeedKmh: 200,
    lengthM: 5.495,
    widthM: 2.006,
    heightM: 1.85,
    cameraScale: 1
  },
  r7: {
    id: 'r7',
    name: 'R7',
    subtitle: 'GLB 运动轿跑 · 400kW 双电机 · 1850kg · 更低风阻',
    brakeBreakable: true,
    brakeTempGainScale: 0.75,
    massKg: 1850,
    maxSpeedKmh: 200,
    // 尺寸 = R7 GLB bbox [0.516, 0.38, 1.168] × 4.75 ≈ 2.45 / 1.81 / 5.55 m（含后视镜等，
    // 仅作 HUD 口径；与 V800 的官方尺寸同列展示，非工程级精度）
    lengthM: 5.55,
    widthM: 2.45,
    heightM: 1.81,
    cameraScale: 1
  },
  ding: {
    id: 'ding',
    name: '鼎new',
    subtitle: 'GLB 轿跑轿车 · 450kW 双电机 · 2100kg · 更低车身',
    brakeBreakable: true,
    brakeTempGainScale: 0.75,
    massKg: 2100,
    maxSpeedKmh: 200,
    // 尺寸 = 鼎new GLB bbox [0.498, 0.346, 1.172] × 4.75 ≈ 2.37 / 1.64 / 5.57 m（含后视镜等，
    // 仅作 HUD 口径；Y 高 1.64m 明显低于 V800 1.85 与 R7 1.81，是更低车身）
    lengthM: 5.57,
    widthM: 2.37,
    heightM: 1.64,
    cameraScale: 1
  }
};

export const VEHICLE_IDS: VehicleId[] = ['v800', 'r7', 'ding'];

/** localStorage 持久化 key（与圈速 key `nr.bestLap` 同前缀风格） */
const STORAGE_KEY = 'nr.car';

/** hash `#car=` 值 → VehicleId（`v800w` 是 V800 GLB 版 QA 钩子，归 `v800` 档位） */
function hashToVehicleId(v: string): VehicleId | null {
  if (v === 'v800' || v === 'v800w') return 'v800';
  if (v === 'r7') return 'r7';
  if (v === 'ding') return 'ding';
  return null;
}

function isVehicleId(v: unknown): v is VehicleId {
  return v === 'v800' || v === 'r7' || v === 'ding';
}

/**
 * 当前生效车型：localStorage（`nr.car`，跨会话持久）优先 → `#car=` hash（QA 覆盖，
 * 便于测试与截图钩子）→ 默认 V800。
 */
export function resolveVehicleId(): VehicleId {
  const hash = /[#&]car=([a-zA-Z0-9_-]+)/.exec(window.location.hash)?.[1];
  const fromHash = hash ? hashToVehicleId(hash) : null;
  if (fromHash) return fromHash;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && isVehicleId(stored)) return stored;
  } catch {
    /* localStorage 不可用（隐私模式/禁用）时静默回退默认 */
  }
  return 'v800';
}

export function getVehicleProfile(id: VehicleId = 'v800'): VehicleProfile {
  return VEHICLE_PROFILES[id] ?? VEHICLE_PROFILES.v800;
}

/** 写入选择（localStorage 持久化，`#car=` hash 覆盖仍优先于下次启动的读值） */
export function setActiveVehicle(id: VehicleId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* 写失败静默（下次启动回退默认/hash） */
  }
}
