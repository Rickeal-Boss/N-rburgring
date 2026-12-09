/**
 * V90 · 车宽按车模注入（审计 §3.3/§五.5 P1）—— CarLike.halfWidthM 回归锁。
 *
 * 根因：`Game` 构造/selectCar 都只 `setHalfWidth(CAR_HALF_WIDTH_MAX)`（1.20 保守上限），
 * 非当前车模实际半宽；`CarLike` 已有 `wheelRadiusM` 却无 `halfWidthM` getter。
 *
 * V90 修法：`CarLike.halfWidthM?` + V800/GLB 适配器按本地 bbox 提供 + Game 三处注入点
 * `setHalfWidth(car.halfWidthM ?? CAR_HALF_WIDTH_MAX)`。
 *
 * 本文件锁：
 *   · GLB 单 mesh：异步加载完成前回退 `VEHICLE.widthM/2`（=1.003）—— Node 可测（占位
 *     无 canvas 纹理，构造即得）。
 *   · V800 程序化：车身在护栏碰撞高度带的实测半宽 ≈1.15（前轮拱内衬最宽；审计「1.006」
 *     是车门标称宽 VEHICLE.widthM/2，但轮拱内衬实测 1.15 才是碰撞最宽点，用 1.006 会致
 *     穿梁 0.144m 违背 P0-1 契约）。Node 需 canvas 2D stub（程序化模型建 canvas 贴图）。
 *
 * ⚠ 外部壳装配后 halfWidthM = manifest.scale×|bodyBBox.min[0]| ≈1.1932 —— 需真实 GLB fetch
 *   （本环境无网络资产），由运行时装配回调真源 + 审计交叉核验覆盖，不在本文件断言。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createGlbCarAdapter } from '../src/model/GlbCarAdapter';
import { VEHICLE } from '../src/config/physics';

// ── V800 模型在 Node 需 canvas 2D：最小 stub（只用于 bbox 测量，几何与纹理无关）──
function make2DContext(): unknown {
  const grad = { addColorStop: () => {} };
  const ctx: Record<string, unknown> = {
    canvas: null,
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    font: '', textAlign: '', textBaseline: '', lineCap: '', lineJoin: '',
    shadowBlur: 0, shadowColor: '', shadowOffsetX: 0, shadowOffsetY: 0,
    measureText: () => ({ width: 10 }),
    fillText: () => {}, strokeText: () => {},
    getImageData: (x: number, y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4), width: w, height: h
    }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: () => {},
    fillRect: () => {}, strokeRect: () => {}, clearRect: () => {},
    beginPath: () => {}, closePath: () => {}, moveTo: () => {}, lineTo: () => {},
    arc: () => {}, arcTo: () => {}, ellipse: () => {}, rect: () => {},
    bezierCurveTo: () => {}, quadraticCurveTo: () => {},
    fill: () => {}, stroke: () => {}, clip: () => {},
    translate: () => {}, rotate: () => {}, scale: () => {}, transform: () => {},
    setTransform: () => {}, resetTransform: () => {}, save: () => {}, restore: () => {},
    drawImage: () => {}, setLineDash: () => {}, getLineDash: () => []
  };
  return ctx;
}

function makeCanvasStub(): unknown {
  const canvas: Record<string, unknown> = {
    width: 0, height: 0,
    style: {},
    getContext: (id: string) => (id === '2d' ? make2DContext() : null),
    toDataURL: () => '',
    addEventListener: () => {}, removeEventListener: () => {},
    setAttribute: () => {}, getAttribute: () => null
  };
  return canvas;
}

beforeAll(() => {
  const canvas = makeCanvasStub();
  const documentStub = {
    createElement: (tag: string) => (tag === 'canvas' ? canvas : {}),
    createElementNS: (ns: string, tag: string) => (tag === 'canvas' ? canvas : {}),
    getElementById: () => null,
    body: {},
    addEventListener: () => {}, removeEventListener: () => {}
  };
  vi.stubGlobal('window', {
    devicePixelRatio: 1, innerWidth: 960, innerHeight: 540,
    location: { hash: '' },
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => ({ matches: false })
  });
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('navigator', { userAgent: 'node' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('HTMLCanvasElement', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('Image', class {});
});

describe('V90 · CarLike.halfWidthM 车宽真源', () => {
  it('GLB 单 mesh：异步加载完成前回退 VEHICLE.widthM/2（=1.003）', () => {
    // 占位（低模）是纯几何无 canvas 纹理 ⇒ Node 构造即得；fetch 到 127.0.0.1:1 必失败 ⇒ model
    // 恒为 placeholder，halfWidthM 走回退分支（与 Game 构造时序一致：切模瞬间异步壳未就绪）。
    const adapter = createGlbCarAdapter('http://127.0.0.1:1/__nope__.glb');
    expect(adapter.halfWidthM).toBe(VEHICLE.widthM / 2);
    expect(adapter.halfWidthM).toBeCloseTo(1.003, 9);
    adapter.dispose();
  });

  it('V800 程序化：护栏碰撞高度带实测半宽 ≈1.15（前轮拱内衬最宽，非审计 1.006 车门标称）', async () => {
    // V90 · 碰撞半宽 = 车身在护栏梁高度带最宽 mesh 的 |x|（见 V800Adapter halfWidthM 注释）。
    // 审计「程序化 1.006」是车门标称宽（VEHICLE.widthM/2），但前轮拱内衬 r22-arch-liner-*
    // 实测 1.15 才是碰撞最宽点（高后视镜 min.y≈1.08 在梁顶上方穿过、不参与碰撞）。
    // ±0.05 容差吸收材质/细节差异；若用 1.006 会致轮拱内衬穿梁 0.144m（违背 P0-1 契约）。
    // ⚠ 第三参 timeout=20000ms（V90 root cause）：V800Adapter 程序化整车构建 ~4.5s 较重，
    // 全量 fork 池并行争 CPU 时曾跨过 5000ms 默认 testTimeout 线（tester 复跑 2/2 触发
    // ~5.15s 超时；孤立单跑 4.2~4.6s 通过、值恒 1.1500 正确）。显式提超时治**超时**根因。
    const { createV800CarAdapter } = await import('../src/model/V800Adapter');
    const car = createV800CarAdapter('high', 'v800');
    expect(typeof car.halfWidthM).toBe('number');
    // V90 · 护栏碰撞高度带实测 ≈1.15（前轮拱内衬最宽）。用**带域断言**而非 toBeCloseTo(1.15,1)/
    // toBe(1.15)：实测值恒 1.1500，带域 [1.08,1.20] 保留**几何微调余量**（防未来材质/细节
    // 改窄/改宽导致脆断），同时仍严格区分「轮拱内衬带 1.15」与「车门标称 1.006」（相距
    // ≥0.074），上界 1.20 = 旧保守上限（不更宽）。勿改回 toBe(1.15) 精确值。
    const hw = car.halfWidthM!;
    expect(hw).toBeGreaterThan(1.08); // > 车门标称 1.006（轮拱内衬带，非审计标称宽）
    expect(hw).toBeLessThanOrEqual(1.20); // ≤ 旧保守上限（不更宽）
    expect(hw).toBeGreaterThanOrEqual(VEHICLE.widthM / 2); // ≥ 车门标称宽（安全）
    console.log(`[V90 halfWidth] programmatic halfWidthM=${hw.toFixed(4)} (rail band, expect ≈1.15)`);
    car.dispose();
  }, 20000);
});
