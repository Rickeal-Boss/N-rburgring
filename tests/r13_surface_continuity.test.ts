/**
 * R13 · 路面/路肩入口连续性与贴图分家守卫。
 *
 * 背景（只读调研 /workspace/audit/research/r13_phys_curves.mts、r13_visual_kerb.mjs）：
 *  1) `Drive.ts` 旧 `latAbs > 8.4` 硬开关与 `surface.ts` 8.4→8.85 连续剖面不符：
 *     200km/h 满刹跨 8.399→8.401 单步 ax −11.482→−8.586（Δ −2.897m/s²，−25.2%）。
 *  2) `roadVibFor` 8.8⁻ roughK=0.70 → 8.8⁺=0，roll 1.02° 瞬时消失。
 *  3) R12 把 Karussell 0.25m 砖缝网格烘进共享骨料单例 ⇒ 方格铺满全赛道沥青。
 *  4) V118 路缘 0.28π~0.72π 双弧在近景读作「手写花体」、椭圆读作「浅色波点」。
 */
import { describe, expect, it } from 'vitest';
import { Drive, IDLE_INPUT, roadVibFor, shoulderRearGripAt, shoulderDragDecel } from '../src/core/Drive';
import { MS_TO_KMH } from '../src/config/physics';
import { getTrack } from '../src/track/nordschleife';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const DRIVE_SRC = readFileSync(resolve(ROOT, 'src/core/Drive.ts'), 'utf8');
const ROADTEX_SRC = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
const TRACK_SRC = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
const S = 18100;
const DT = 1 / 120;

/** 单帧满刹纵向减速度（横向固定在 lat，初速 200km/h，与调研探针同口径）。 */
function brakeAxAt(lat: number): number {
  const v0 = 200 / MS_TO_KMH;
  const d = new Drive();
  d.teleportTo(S);
  const f = getTrack().at(S);
  const cx = f.center.x, cz = f.center.z, rx = f.right.x, rz = f.right.z, tx = f.tangent.x, tz = f.tangent.z;
  d.state.x = cx + rx * lat;
  d.state.z = cz + rz * lat;
  d.state.heading = Math.atan2(tx, tz);
  d.state.lateral = lat;
  d.state.speed = v0;
  d.step(DT, { ...IDLE_INPUT, brake: 1 });
  return (d.state.speed - v0) / DT;
}

describe('R13 · 路肩入口与悬挂连续性', () => {
  it('8.4m 满刹入口无硬阶跃：8.399→8.401 Δax 从 −2.897 收敛到 <0.05 m/s²', () => {
    const a = brakeAxAt(8.399);
    const b = brakeAxAt(8.401);
    expect(Math.abs(b - a)).toBeLessThan(0.05);
    // ≥8.85 与 8.849 连续（旧式在 8.4 已跳完，8.85 附近本就连续）
    const c = brakeAxAt(8.849);
    const d = brakeAxAt(8.851);
    expect(Math.abs(d - c)).toBeLessThan(0.05);
    // 路面锚：8.4 与 8.399 几乎逐位一致（blend=0；closestS 浮点可产生 <0.01m/s² 微差）
    expect(Math.abs(brakeAxAt(8.4) - a)).toBeLessThan(0.01);
  });

  it('8.4→8.85 渐入替代硬开关（源码级 + 纯函数锚点）', () => {
    expect(DRIVE_SRC).toMatch(/shoulderBlend\s*=\s*smoothStep01\(SHOULDER_START_LAT,\s*SHOULDER_START_LAT \+ 0\.45,\s*latAbs\)/);
    expect(DRIVE_SRC).not.toMatch(/const onShoulder\s*=\s*latAbs > 8\.4/);
    expect(DRIVE_SRC).toMatch(/1 - shoulderBlend \* \(1 - shoulderRearGripAt\(latAbs\)\)/);
    expect(shoulderRearGripAt(8.4)).toBe(1);
    expect(shoulderRearGripAt(8.85)).toBe(0.96);
    // 滚阻仍从 8.4 平滑起（无阶跃）
    expect(shoulderDragDecel(8.399, 200)).toBe(0);
    expect(shoulderDragDecel(8.401, 200)).toBeGreaterThan(0);
    expect(shoulderDragDecel(8.401, 200)).toBeLessThan(0.005);
  });

  it('8.8m 悬挂 roughK 连续：8.7999→8.8001 roll 差 <1e-4，8.2/9.8 锚点不变', () => {
    const lo = roadVibFor(S, 8.7999, 120);
    const hi = roadVibFor(S, 8.8001, 120);
    expect(Math.abs(hi.roll - lo.roll)).toBeLessThan(1e-4);
    expect(Math.abs(hi.pitch - lo.pitch)).toBeLessThan(1e-4);
    expect(Math.abs(lo.roll)).toBeGreaterThan(0.017);
    // 锚点 9.8 = 满幅 1.0（与 8.8 的 0.70 之比对应）
    const full = roadVibFor(S, 9.8, 120);
    expect(Math.abs(full.roll / lo.roll)).toBeCloseTo(1 / 0.7, 3);
  });
});

describe('R13 · 贴图分家与路缘去涂鸦', () => {
  it('Karussell 砖缝只归混凝土：沥青读纯骨料、内板读砖纹实例', () => {
    expect(ROADTEX_SRC).toMatch(/karussellConcreteDetailTexture\(\s*anisotropy: number,\s*withBrickGrid = true/);
    expect(ROADTEX_SRC).toMatch(/if \(withBrickGrid\) \{[\s\S]*?BRICK_PX = size \/ 24/);
    expect(ROADTEX_SRC).toMatch(/getAggregateDetailTextures[\s\S]*?karussellConcreteDetailTexture\(anisotropy, false\)/);
    expect(ROADTEX_SRC).toMatch(/getKarussellBrickDetailTextures[\s\S]*?karussellConcreteDetailTexture\(anisotropy, true\)/);
    expect(TRACK_SRC).toMatch(/const roadDetail = getAggregateDetailTextures\(anisotropy\)/);
    expect(TRACK_SRC).toMatch(/const concDetailShared = getKarussellBrickDetailTextures\(anisotropy\)/);
  });

  it('路缘磨损去长弧/圆环：短直崩边 + V95 契约常量不动', () => {
    // 旧 V118 长弧（span 0.28π~0.72π）已移除
    expect(TRACK_SRC).not.toMatch(/const span = Math\.PI \* \(0\.28/);
    expect(TRACK_SRC).not.toMatch(/ctx\.ellipse\(wx, wy/);
    expect(TRACK_SRC).toMatch(/const N = 18;/);
    expect(TRACK_SRC).toMatch(/2π\/18=0\.111π/);
    // V95 契约原样保留
    expect(TRACK_SRC).toMatch(/export const KERB_WEAR_EDGE_ALPHA = 0\.45;/);
    expect(TRACK_SRC).toMatch(/rgba\(120,112,104,\$\{KERB_WEAR_EDGE_ALPHA\.toFixed\(3\)\}\)/);
    expect(TRACK_SRC).toMatch(/ctx\.lineWidth = SHARP_STROKE_PX/);
  });
});
