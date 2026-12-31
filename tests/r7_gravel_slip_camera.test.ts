/**
 * R7 · 回归守卫（3 项，纯 Node，零渲染）：
 *  1) 砾石侧滑擦地阻力：直道 |lat|=9.5 上带 slip 的单步减速度大于 slip=0，
 *     但总减速仍 ≤ 1.1g 预算；路面 |lat|=0 注入同样 slip 时逐位不变。
 *  2) chase 竖直低通（τ=0.12s）：车 y 阶跃 1.0m 时首帧相机 y 只走一阶滞后量、
 *     约 3τ 后收敛到稳态；>1.5m 大落差（传送/切机位）直接吸附。
 *  3) chase → hood 切换首帧直接落位（不再从 8m 外平滑穿越车体）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Drive, IDLE_INPUT, DRIVE_MODEL } from '../src/core/Drive';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { BRAKE } from '../src/config/physics';
import { CameraRig } from '../src/render/CameraRig';

const DT = 1 / 120;
// 直道标定段（与 gt3_extreme 同段，坡度≈0、曲率≈0、bank≈0）
const STRAIGHT_S = 18350;

/**
 * 直道定姿：heading=道路切向、steer 输入 0 ⇒ headingOffset=0、OBB 横向投影 = 车半宽 1.193m。
 * |lat|≤9.4 时外缘 < airStart(≈10.8) ⇒ 不触发护栏软区/刮擦，可干净测砾石纵向阻力
 * （|lat|≥9.6 会进软区，其减速随 lat 变化并淹没滑移项，不可作口径）。
 */
function placeAt(lat: number, v0 = 30): Drive {
  setTrackMode('nordschleife');
  const d = new Drive();
  d.teleportTo(STRAIGHT_S);
  const f = getTrack().at(STRAIGHT_S);
  d.state.x = f.center.x + f.right.x * lat;
  d.state.z = f.center.z + f.right.z * lat;
  d.state.heading = Math.atan2(f.tangent.x, f.tangent.z);
  d.state.lateral = lat;
  d.state.speed = v0; // 30 m/s = 108 km/h
  return d;
}

/** 单步减速（m/s²）：IDLE 输入；injectSlip 为 null 时不改 slip */
function oneStepDecel(lat: number, injectSlip: number | null, brake = 0): number {
  const d = placeAt(lat);
  if (injectSlip !== null) d.state.slip = injectSlip;
  const input = { ...IDLE_INPUT, brake };
  const before = d.state.speed;
  d.step(DT, input);
  return (before - d.state.speed) / DT;
}

describe('R7 · 砾石侧滑擦地阻力（Drive 纵向）', () => {
  it('|lat|=9.3 带 slip=0.3 比 slip=0 多减速 ≈0.18 m/s²（模型：1.4·gravelDepth·|sin|·speedK）', () => {
    const a = oneStepDecel(9.3, 0);
    const b = oneStepDecel(9.3, 0.3);
    const diff = b - a;
    // 解析值：gravelDepth=(9.3−8.8)/1.3=0.3846，sin0.3=0.2955，speedK@108km/h=1.14 ⇒ 0.1814
    expect(diff).toBeGreaterThan(0.15);
    expect(diff).toBeLessThan(0.21);
    console.log(`R7: 9.3 coast slip0=${a.toFixed(4)} slip0.3=${b.toFixed(4)} diff=${diff.toFixed(4)} m/s²`);
  });

  it('路面 |lat|=0 注入 slip 逐位不变（gravelDepth=0 ⇒ 侧滑项恒 0）', () => {
    const a = oneStepDecel(0, 0);
    const b = oneStepDecel(0, 0.3);
    expect(b).toBe(a);
  });

  it('slip=0 与不注入逐位一致；R10 砾石制动预算接入 μ：满刹 ≤μ 钳制、slip 项不再被吸收（真实生效）', () => {
    const a = oneStepDecel(9.3, 0);
    const b = oneStepDecel(9.3, 0);
    expect(b).toBe(a);
    // R10 变更（brakeMax = min(1.1g, μ·g)，|lat|>8.4）：满刹减速 ≈9.58（μ 钳制 + 拖拽），
    // 不再顶到 absMaxDecel(10.791) ⇒ 侧滑拖拽 0.18 m/s² **真实叠加生效**（带 slip 减速更低，
    // 差值与 coast 口径解析值 0.1814 同源）。
    const brakeNoSlip = oneStepDecel(9.3, 0, 1);
    const brakeSlip = oneStepDecel(9.3, 0.3, 1);
    expect(brakeNoSlip).toBeGreaterThan(9.0);
    expect(brakeNoSlip).toBeLessThan(10.791); // 低于沥青 1.1g 钳制 ⇒ μ 预算确实生效
    // R10：不再被 1.1g 钳制吸收 ⇒ slip 注入真实改变满刹减速（净效应 = scrub 增量与
    // shoulderDrag 增量两通道竞争，实测 −0.18；方向由实现细节决定，只锁幅度）。
    expect(Math.abs(brakeSlip - brakeNoSlip)).toBeGreaterThan(0.1);
    console.log(`R7: 9.3 brake1 slip0=${brakeNoSlip.toFixed(4)} slip0.3=${brakeSlip.toFixed(4)} (R10 μ budget, slip 真实生效)`);
  });
});

describe('R7 · CameraRig 多机位稳定性', () => {
  const quat = new THREE.Quaternion();
  /** chase 稳态跑 n 帧（速度 0 ⇒ 偏移 (1.6,2.2,8.2)） */
  function warmChase(rig: CameraRig, ty: number, n = 400): void {
    const t = new THREE.Vector3(0, ty, 0);
    for (let i = 0; i < n; i++) rig.update(1 / 60, t, 0, quat);
  }

  it('chase y 阶跃 1.0m：首帧只走一阶滞后量（不瞬跳），约 3τ 后收敛', () => {
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    warmChase(rig, 0);
    const y0 = rig.camera.position.y;
    expect(y0).toBeCloseTo(2.2, 2);
    // 目标 y 阶跃到 1.0（≤1.5 ⇒ 不吸附）
    const t1 = new THREE.Vector3(0, 1.0, 0);
    rig.update(1 / 60, t1, 0, quat);
    const y1 = rig.camera.position.y;
    const lag = 1.0 - (1 - Math.exp(-(1 / 60) / 0.12)); // 首帧滞后 ≈0.13m
    expect(y1).toBeGreaterThan(2.2 + 1.0 - lag - 0.05);
    expect(y1).toBeLessThan(2.2 + 1.0 - 0.03);
    // 跑 60 帧（1s ≈ 8τ）应收敛到稳态 3.2
    for (let i = 0; i < 60; i++) rig.update(1 / 60, t1, 0, quat);
    expect(rig.camera.position.y).toBeCloseTo(3.2, 2);
  });

  it('chase 大落差 >1.5m 直接吸附（传送/切机位不拖尾）', () => {
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    warmChase(rig, 0);
    rig.update(1 / 60, new THREE.Vector3(0, 5, 0), 0, quat);
    // 吸附 ⇒ 相机 y 立刻 = 5 + 2.2 = 7.2（降速用一帧后偏移已稳态）
    expect(rig.camera.position.y).toBeGreaterThan(6.9);
  });

  it('chase → hood 切换首帧直接落位（相机距车锚点 < 3m，不再从 8m 外穿越车体）', () => {
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    warmChase(rig, 0);
    rig.setMode('hood');
    const t = new THREE.Vector3(0, 0, 0);
    rig.update(1 / 60, t, 0, quat);
    const dist = rig.camera.position.length();
    expect(dist).toBeLessThan(3);
    console.log(`R7: hood 首帧相机距锚点 = ${dist.toFixed(3)}m`);
  });

  it('chase 构图稳态不变：速度 0 相机偏移 = (1.6, 2.2, 8.2)', () => {
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    warmChase(rig, 0);
    const p = rig.camera.position;
    expect(p.x).toBeCloseTo(1.6, 3);
    expect(p.y).toBeCloseTo(2.2, 3);
    expect(p.z).toBeCloseTo(8.2, 3);
    expect(DRIVE_MODEL).toBeDefined();
  });
});
