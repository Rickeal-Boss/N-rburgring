/**
 * R15 · 胎温热源物理纠偏 + 护栏近景「立柱穿梁/双色管/反光片越顶」+ 后轮拱内衬补齐 守卫
 *
 * 1) 胎温：滑行时空气阻力/重力不做功于轮胎，旧式把净加速度 a 当 longUse ⇒ 200km/h 滑行
 *    10s 胎温 35→45.4°C。现剥离 aero + grade（保留滚动阻力=轮胎滞回）、制动/驱动不变。
 * 2) 护栏：立柱后移 0.10m（柱内缘 11.24 > 梁背 11.20）；W 梁折面 0.03→0.012 + 漫反射
 *    主导材质（roughness 0.66 / metalness 0.35）；反光片 y 0.78→0.75（顶 0.815 < 梁顶 0.83）。
 * 3) 后轮拱内衬：V800 四角全铺（rl/rr 用 270°/90° + rIn 0.383 / rOut 0.449），轴向宽
 *    保持 0.335 ⇒ 最外缘 1.150 不超 V90 halfWidth 带域（不改碰撞半宽）。R16：挡板
 *    半径 0.5→0.485（0.5 超出拱缘 ≈0.49 头注约束 10mm ⇒ 侧视胎外露 0.118m 黑弧）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { Drive, IDLE_INPUT, stepTyreTemp, tyreMuFactorFor, type DriveInput } from '../src/core/Drive';
import { MS_TO_KMH, TIRE } from '../src/config/physics';
import { createWheelArchLiner } from '../src/model/parts/wheelArchLiner';
import { WHEEL_HUB_CENTERS } from '../src/model/parts/wheelHub';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const readSrc = (p: string): string => readFileSync(resolve(ROOT, p), 'utf8');
const DT = 1 / 120;
const HZ = 120;
const tyreTemp = (d: Drive): number => (d as unknown as { tyreTempC: number }).tyreTempC;

describe('R15 · 胎温热源只计轮胎摩擦功（空气阻力/重力不加热轮胎）', () => {
  it('200km/h 直线滑行 10s：胎温仅滚动阻力微升（≤38°C，旧 45.4°C）', () => {
    const d = new Drive();
    d.teleportTo(18350);
    d.state.speed = 200 / MS_TO_KMH;
    const input: DriveInput = { ...IDLE_INPUT };
    for (let i = 0; i < Math.round(10 * HZ); i++) d.step(DT, input);
    const t = tyreTemp(d);
    expect(t).toBeGreaterThan(TIRE.tempAmbientC); // 滚动阻力仍生热
    expect(t).toBeLessThan(TIRE.tempAmbientC + 3); // 但不再被风阻抬到 +10°C
    expect(tyreMuFactorFor(t)).toBeGreaterThan(0.99);
    console.log(`R15: coast 200km/h 10s temp=${t.toFixed(2)}C mu=${tyreMuFactorFor(t).toFixed(5)}`);
  });

  it('200km/h 满刹至停：制动摩擦仍正常生热（峰值 >90°C）', () => {
    const d = new Drive();
    d.teleportTo(18100);
    d.state.speed = 200 / MS_TO_KMH;
    const input: DriveInput = { ...IDLE_INPUT, brake: 1 };
    let peak = 0;
    for (let i = 0; i < 5 * HZ && d.state.speed > 0.5; i++) {
      d.step(DT, input);
      peak = Math.max(peak, tyreTemp(d));
    }
    expect(peak).toBeGreaterThan(90);
    console.log(`R15: brake 200-0 peakTemp=${peak.toFixed(2)}C`);
  });

  it('stepTyreTemp 纯函数契约不变（0 功向环境温收敛 / 有摩擦功升温）', () => {
    let t = 100;
    for (let i = 0; i < HZ * 3; i++) t = stepTyreTemp(t, 0, 0, 0, DT);
    expect(t).toBeLessThan(100);
    expect(t).toBeGreaterThanOrEqual(TIRE.tempAmbientC);
    expect(stepTyreTemp(35, 6, 6, 30, DT)).toBeGreaterThan(35);
  });

  it('源码级：Drive 同时剥离 aeroComp 与 gradeComp、保留滚动阻力', () => {
    const src = readSrc('src/core/Drive.ts');
    expect(src).toMatch(/const gradeComp = GRAVITY \* f\.grade \* \(v < 0 \? 1 : Math\.sign\(v\)\);/);
    expect(src).toMatch(/const aeroComp = dir !== 0 \? \(dir \* drag\) \/ D\.massKg : 0;/);
    expect(src).toMatch(/const longTyre = a \+ aeroComp \+ gradeComp;/);
    expect(src).toMatch(/stepTyreTemp\(this\.tyreTempC, latUse, longTyre, v, dt\)/);
  });
});

describe('R15 · 护栏近景细节：立柱后移 / W梁折面与材质 / 反光片不越梁顶', () => {
  const trackSrc = readSrc('src/render/Track.ts');

  it('立柱后移 0.10m：内缘 > 梁背；底座仍只现代弯（railLat 判定）', () => {
    expect(trackSrc).toMatch(/const POST_BACK_OFFSET = 0\.10;/);
    expect(trackSrc).toMatch(/const lat = side \* \(railLat \+ POST_BACK_OFFSET\);/);
    expect(trackSrc).toMatch(/if \(railLat - 0\.12 > 11\.115\) \{/);
    // 数值：基准段 railLat 11.2；柱宽 0.12（半宽 0.06）；梁面最外 11.2（折面只向内凸）
    const postInner = 11.2 + 0.10 - 0.06;
    const beamBack = 11.2;
    expect(postInner).toBeGreaterThan(beamBack + 0.03);
    // 底座条件：基准段 11.2-0.12=11.08 < 11.115（不纳入）；现代弯 14.5-0.12=14.38 > 11.115
    expect(11.2 - 0.12 > 11.115).toBe(false);
    expect(14.5 - 0.12 > 11.115).toBe(true);
  });

  it('W 梁折面 0.012 + 漫反射主导材质：斜率 <5°、上下法线 y ≤0.06', () => {
    expect(trackSrc).toMatch(/const RAIL_W_BULGE = 0\.012;/);
    expect(trackSrc).toMatch(/roughness: 0\.66,/);
    expect(trackSrc).toMatch(/metalness: 0\.35,/);
    const slopeDeg = (Math.atan(0.012 / 0.2) * 180) / Math.PI;
    expect(slopeDeg).toBeLessThan(5);
    expect(Math.sin(Math.atan(0.012 / 0.2))).toBeLessThan(0.061);
    // 凸点 11.2-0.012=11.188 仍在车走廊 11.106 之外（余 82mm）
    expect(11.2 - 0.012).toBeGreaterThan(11.106 + 0.08);
  });

  it('反光片 y=0.75：顶 0.815 < 梁顶 0.83，外缘仍压梁面（不被顶出）', () => {
    expect(trackSrc).toMatch(/const reflGeo = new THREE\.BoxGeometry\(0\.07, 0\.13, 0\.22\);/);
    expect(trackSrc).toMatch(/railSurfY\(s, latR\) \+ 0\.75 - f\.center\.y/);
    const reflTop = 0.75 + 0.13 / 2;
    expect(reflTop).toBeLessThan(0.83);
    expect(reflTop).toBeLessThan(0.83 - 0.01); // 至少留 10mm 余量
    // 底 0.685 仍落在梁面（0.43~0.83）内
    expect(0.75 - 0.13 / 2).toBeGreaterThan(0.63);
  });
});

describe('R15 · 后轮拱内衬补齐（rl/rr）不越 halfWidth 带域', () => {
  const adapterSrc = readSrc('src/model/V800Adapter.ts');

  it('源码级：四角循环 + 内衬后轮覆盖参数 + 轮胎内侧挡板半径 0.485（R16 · 0.5 超拱缘约束改小）', () => {
    expect(adapterSrc).toMatch(/for \(const corner of \['fl', 'fr', 'rl', 'rr'\] as const\)/);
    expect(adapterSrc).toMatch(/spanDeg: 270,\s*centerDeg: 90,\s*width: 0\.335,\s*rIn: 0\.383,\s*rOut: 0\.449,\s*baffleRadius: 0\.485/);
    expect(adapterSrc).toMatch(/:\s*\{ baffleRadius: 0\.485 \}/);
    // 根因：内衬材质必须列入 W1 可见性表 kept，否则壳就绪后 pass1 隐藏 ⇒ 零渲染
    expect(adapterSrc).toMatch(/id === WHEEL_ARCH_LINER_MATERIAL_ID/);
  });

  it('WHEEL_HUB_CENTERS z 保持 ±1.715（=真实轮胎 bbox 中心；pivot basePos 1.333/−2.097 是节点原点，非胎心）', () => {
    // r15_arch_ray.mts 实测：轮胎 bbox z 中心 fl/fr = ±1.715、rl/rr = ±1.715（root 系），
    // 旧表正确（曾按 pivot.position 误判为 0.382 偏移，已回退；该坑写入注释防复发）。
    expect(WHEEL_HUB_CENTERS.fl.z).toBe(1.715);
    expect(WHEEL_HUB_CENTERS.fr.z).toBe(1.715);
    expect(WHEEL_HUB_CENTERS.rl.z).toBe(-1.715);
    expect(WHEEL_HUB_CENTERS.rr.z).toBe(-1.715);
    // 轴距 3.430m
    expect(WHEEL_HUB_CENTERS.fl.z - WHEEL_HUB_CENTERS.rl.z).toBeCloseTo(3.43, 6);
  });

  it('几何：后拱内衬最外缘 1.150（=前拱）≤ V90 halfWidth 上限 1.20；挡板封口不穿地', () => {
    const ov = { spanDeg: 270, centerDeg: 90, width: 0.335, rIn: 0.383, rOut: 0.449, baffleRadius: 0.485 };
    const g = createWheelArchLiner(1, ov);
    g.computeBoundingBox();
    const bb = g.boundingBox as THREE.Box3;
    const hubX = WHEEL_HUB_CENTERS.rl.x; // 0.855
    const outerX = hubX + bb.max.x;
    expect(outerX).toBeCloseTo(1.15, 5);
    expect(outerX).toBeLessThanOrEqual(1.2);
    // 与前拱内衬（含挡板）外缘同值（halfWidth 1.15 不变）
    const gf = createWheelArchLiner(1, { baffleRadius: 0.485 });
    gf.computeBoundingBox();
    expect(hubX + (gf.boundingBox as THREE.Box3).max.x).toBeCloseTo(outerX, 6);
    // 挡板半径 0.485 封拱口（R16 · 0.5→0.485，<拱缘 0.49 不外凸）：max.y = 0.485，
    //   下沿端点 −0.485·sin45° ⇒ 轮心 y 0.382 + min y = 0.039 > 0
    expect(bb.max.y).toBeCloseTo(0.485, 5);
    expect(WHEEL_HUB_CENTERS.rl.y + bb.min.y).toBeGreaterThan(0);
    // 无挡板时壳面外半径 0.449（壳仍落胎/拱之间）
    const gs = createWheelArchLiner(1, { spanDeg: 270, centerDeg: 90, width: 0.335, rIn: 0.383, rOut: 0.449 });
    gs.computeBoundingBox();
    expect((gs.boundingBox as THREE.Box3).max.y).toBeCloseTo(0.449, 5);
    g.dispose();
    gf.dispose();
    gs.dispose();
  });
});
