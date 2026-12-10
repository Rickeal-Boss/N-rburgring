/**
 * R46 / Phase 2 · 高精度车模加载偏好与取消信号（LOAD-A 配置真源）。
 *
 * 设计口径（REPORT_PHASE1B.md §2.3 / §2.4）：
 *  - 偏好 key `v800.highDetail`，值 `'on' | 'off'`，缺省/脏值一律回落 `'on'`；
 *    优先级 URL `#highDetail=on|off` > localStorage > 默认 on —— 与
 *    `config/vehicles.ts`（`v800.vehicle`）/ `config/vehiclePaint.ts`（`v800.paint`）同风格。
 *  - 取消信号用**发布订阅**放在本模块（配置真源），`ExternalShell.ts` 订阅、
 *    `Menu.ts` 发布 ⇒ UI 线不依赖 ExternalShell 内部实现，加载控制仍由几何/运行时线
 *    在 ExternalShell.ts 统一实现（BRIEF.md:47 接口契约）。
 *
 * ⚠ Node / vitest 隔离（BRIEF.md:53）：模块顶层**绝不**访问 window / localStorage；
 * 所有读写入口都在函数内带 `typeof window/localStorage === 'undefined'` 守卫 + try/catch。
 * `ExternalShell.inTestEnv()` 是 `loadExternalShell` 的第一条语句，测试环境下新门禁根本
 * 不会被执行，故不会触碰本地存储、也不会发 fetch。
 *
 * ══ R141 · 默认不回落程序化模型（用户裁决，撤销 R137 GPU 感知默认）══════
 * R137 曾处方（数据驱动，承 R133 核显像素预算）：实测本机 Arc iGPU + 生产 #perfhud，高精度
 * 外部壳 `body.glb 966,484 + 4 轮 303,521 = 1,270,005 tri`（V800Adapter.ts:5598），整帧
 * `tris 1,503,898`（车 1.27M + 城 185k + 地形/路 ~30k）；`#highDetail=off` 对照 145,900 ⇒
 * 车模 GLB 是核显几何成本主因（8.7×），非建筑。R137 曾让核显/软渲默认回落程序化 82k 车模。
 * R141（用户裁决，V800_R110-R138 深度审查 §0-A / §4 头号发现）：**默认一律不回落程序化
 * 模型，无论 GPU 类别（核显/软渲/离散/未知）——优先保留完整观感**，性能让位于画质。
 * 显式 `#highDetail=off` / localStorage='off' 仍保留（性能优先的显式选择 / QA A/B 构造回退态）。
 * 默认优先级：`hash > 存储 > 恒 on`。
 */
export type ShellCancelReason = 'user' | 'preference';

import type { GpuClass } from './quality';

/**
 * 各车高精度资产总量（MB，解压后口径）—— HUD 进度文案与菜单恢复文案的**单一真源**。
 *
 * ══ R141/V88 · 实测口径（P1-1 HUD 资产口径失真修复）══════════════════════════
 * 原 v800=48 是「body 38M + glass 6M + 语义件/贴图」的估算（偏大），真机 HUD 收 84.1MB
 * = 常量 ×1.75（用户报障）。按 V88 实测求和改常量（不再按估算）：
 *   body.glb 29M + wheel-l/r 各 4.7M（双轮 9.4M）+ glass 6M + 灯 1.34M ≈ **45.7M**。
 *   ⚠ 这是**解压后几何口径**（manifest/tri 汇总），非网络字节；HUD 显示的是「已接收
 *   字节」，可能略高于本常量（含 glTF 容器 header/JSON chunk/贴图 PNG 头等冗余），
 *   且若 `#r83wheelhub=on` / `#r91steermaster=on` 会再叠加大约 +19M（wheel-hub-hi）/
 *   +45M（master 方向盘）——两者默认 OFF，不并进基础常量。
 *   （V90 · 删除「进度条略超 100% 属正常」误导句：真机 45.28 vs 45.7 并未超，
 *   且该句会误导下一轮把「未超」误判成「口径失真」。）
 *
 * r7 ≈47M（body 27M + 双轮 15.1M + …）、yangwang 单 GLB ≈40M 保持原值（本波未实测，
 * 属 r7/yangwang 线路，不在 V88 修复范围）。
 */
export const SHELL_TOTAL_MB: Readonly<Record<'v800' | 'r7' | 'yangwang', number>> = {
  // V88 实测求和（body 29M + 双轮 9.4M + glass 6M + 灯 1.34M ≈ 45.7M），勿回估算 48
  v800: 45.7,
  r7: 47,
  yangwang: 40
};

const STORAGE_KEY = 'v800.highDetail';
const HASH_RE = /(?:^|[#&])highDetail=(on|off)/i;

/** URL hash 覆盖（QA / 分享链接直达）；Node 下返回 null 交给 localStorage/默认值 */
function readHashOverride(): boolean | null {
  if (typeof window === 'undefined') return null;
  const m = HASH_RE.exec(window.location.hash);
  return m ? m[1].toLowerCase() === 'on' : null;
}

/**
 * 本地偏好；`null` = 无存储值（区分「未设置」与「显式 off」，R137 需要把「未设置」交给
 * GPU 感知默认）。存储不可用 / 脏值 → `null`（回落默认）。
 */
function readStoredPreference(): boolean | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === null) return null;
    return v !== 'off';
  } catch {
    // Safari 无痕 / 禁用存储：静默降级，不允许把主流程搞崩
    return null;
  }
}

/* ───────────────────────── R137 · GPU 类别注入（诊断/遥测） ─────────────────────────
 * main.ts 在 `createQualitySettings()` 后调用 `setActiveGpuClass(quality.gpuClass)` 注入
 * 运行时 GPU 类别（`quality.gpuClass = #gpufake ?? detectGpuClass()`）。
 * R141 起不再门控高精度默认（恒 on，GPU 无关），保留仅供诊断/遥测读取。
 */
let activeGpuClass: GpuClass = 'unknown';

export function setActiveGpuClass(gpu: GpuClass): void {
  activeGpuClass = gpu;
}

export function getActiveGpuClass(): GpuClass {
  return activeGpuClass;
}

/**
 * 当前是否允许下载高精度车模：URL > localStorage > 恒 on（R141）。
 * R141（用户指令）：默认**不回落程序化模型**，无论 GPU 类别（核显 / 软渲 / 离散 / 未知）
 * ——优先保留完整观感。显式 `#highDetail=off` / localStorage='off' 仍让位（显式选择优先，
 * QA A/B 亦用它构造回退态）。
 */
export function isHighDetailEnabled(): boolean {
  const hash = readHashOverride();
  if (hash !== null) return hash;
  const stored = readStoredPreference();
  if (stored !== null) return stored;
  // 缺省一律高精度 GLB：GPU 无关（R141 撤销 R137 `(核显 ? off : on)`）
  return true;
}

/** 写入偏好（调用方：Menu 的停止/恢复按钮；调用方随后按需 location.reload()） */
export function setHighDetailEnabled(on: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* 存储不可用时忽略：本次会话仍以 URL hash / 默认值运行 */
  }
}

/* ───────────────────────────── 取消信号（发布订阅） ───────────────────────────── */

type CancelListener = (reason: ShellCancelReason, persist: boolean) => void;
const cancelListeners = new Set<CancelListener>();
let lastCancelReason: ShellCancelReason | null = null;

/** 订阅取消事件；返回 unsubscribe（调用方在加载结束时注销，防泄漏） */
export function onShellCancel(listener: CancelListener): () => void {
  cancelListeners.add(listener);
  return () => {
    cancelListeners.delete(listener);
  };
}

/**
 * 发布取消。幂等：重复调用只是重复通知订阅者（AbortController.abort 本身幂等）。
 * `reason='user'` = 菜单点「停止下载」；`reason='preference'` = 落盘的默认普通车模。
 *
 * V90 · `persist` 语义：
 *   · `persist=true`（默认）：写 `lastCancelReason`（会话取消偏好，`loadExternalShell`
 *     开头 `isShellLoadCancelled()` 使新适配器**本会话不再下载**高精壳）+ 通知订阅者；
 *     —— 菜单「停止下载」/ 偏好落盘用此。
 *   · `persist=false`：只**通知订阅者**（abort 在途 AbortController），**不写**
 *     `lastCancelReason` —— 语义 = 「中止在途请求」，不是「用户停止下载」。
 *     Game.toggleCarModel 切模取消用此（审计 §3.1 P0：切一次模后高精壳会话内永久
 *     不再加载，只能刷新页面恢复；`persist=false` 让新适配器仍可加载高精壳）。
 */
export function cancelExternalShellLoad(reason: ShellCancelReason = 'user', persist = true): void {
  // V90：persist=false 只通知订阅者（abort 在途 AbortController），不写 lastCancelReason
  //（切模取消是「中止在途请求」，不是「用户停止下载」——后者才落会话偏好）。
  if (persist) lastCancelReason = reason;
  for (const fn of [...cancelListeners]) {
    try {
      fn(reason, persist);
    } catch (err) {
      console.warn('[highDetail] cancel listener failed:', err);
    }
  }
}

/**
 * V92 · 切模取消调用点（审计 §4.6 调用点护栏）：把「谁、以什么参数」抽成 DI 纯函数，
 * 供 v90_cancel_lock.test.ts 锁 `cancelExternalShellLoad('user', false)` —— 删/改调用参数即红。
 * `persist=false` 语义 = 只中止在途外部壳加载、不落会话取消锁（新适配器仍可加载高精壳）。
 * Game.toggleCarModel 用此（唯一 persist=false 调用方，审计 §4.3.1 已 grep 确认）。
 */
export function cancelCutoverShellLoad(cancel: (reason: ShellCancelReason, persist: boolean) => void): void {
  cancel('user', false);
}

/** 本次会话是否已取消（reload 后模块级状态自然复位） */
export function isShellLoadCancelled(): boolean {
  return lastCancelReason !== null;
}

export function shellCancelReason(): ShellCancelReason | null {
  return lastCancelReason;
}
