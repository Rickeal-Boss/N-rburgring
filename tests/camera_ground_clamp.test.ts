/**
 * V76 · 相机避穿地保险钳位回归（任务 C · P0）。
 *
 * 背景（主理人已核）：`CameraRig.update()` 在 `cam.position.copy(anchor).add(offset)` 之后
 * 无任何地形钳位；唯一穿地通道 = orbit / free 的**用户纵向拖拽**
 * （`sph.phi = clamp(phi + userPitch, 0.2, π−0.2)` ⇒ phi>π/2 时相机落到锚点下方
 * 最多 r·cos(0.2) ≈ 7.65m @orbit r=7.8）⇒ 地下。
 *
 * 本测试只断言纯函数契约（无 three / 无 DOM）：
 *   · 默认机位（camY 高于 anchor+clearance）⇒ 恒等，不触发（构图零变化）；
 *   · 拖到地下 ⇒ 钳到 anchorY + clearance；
 *   · 腾空（anchor 抬升）⇒ 随锚点抬升。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CAM_MIN_CLEARANCE,
  clampCameraAboveGround,
  clampCameraToSurface,
  CameraRig
} from '../src/render/CameraRig';
import { setTrackMode, getTrack } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';

describe('V76 相机避穿地钳位 clampCameraAboveGround', () => {
  it('默认机位不触发：clampCameraAboveGround(1.5, 0, 0.4) === 1.5', () => {
    expect(clampCameraAboveGround(1.5, 0, 0.4)).toBe(1.5);
  });

  it('拖到地下被钳住：clampCameraAboveGround(-7.6, 0, 0.4) === 0.4', () => {
    expect(clampCameraAboveGround(-7.6, 0, 0.4)).toBe(0.4);
  });

  it('腾空随锚点抬升：clampCameraAboveGround(1.0, 2.0, 0.4) === 2.4', () => {
    expect(clampCameraAboveGround(1.0, 2.0, 0.4)).toBe(2.4);
  });

  it('缺省 clearance = CAM_MIN_CLEARANCE = 0.4', () => {
    expect(CAM_MIN_CLEARANCE).toBe(0.4);
    expect(clampCameraAboveGround(-7.6, 0)).toBe(0.4);
    expect(clampCameraAboveGround(1.5, 0)).toBe(1.5);
  });

  it('只钳 y 语义：恰好等于余量时不动（连续、无跳变）', () => {
    expect(clampCameraAboveGround(0.4, 0, 0.4)).toBe(0.4);
    expect(clampCameraAboveGround(0.4 + 1e-9, 0, 0.4)).toBe(0.4 + 1e-9);
    // 单调：camY 越高输出越高（非递减）
    let prev = -Infinity;
    for (let y = -10; y <= 10; y += 0.01) {
      const v = clampCameraAboveGround(y, 0, 0.4);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = v;
    }
  });
});

describe('V81 相机贴地钳位 clampCameraToSurface（以相机自身表面为参考）', () => {
  it('默认机位（相机高于表面）不触发、构图零变化', () => {
    setTrackMode('suedschleife');
    const s = 3600;
    const lat = 0;
    const surf = surfaceHeight(s, lat);
    expect(clampCameraToSurface(surf + 2, s, lat)).toBe(surf + 2);
  });

  it('拖到地下钳到表面 + 余量（非锚点参考）', () => {
    setTrackMode('suedschleife');
    const s = 3600;
    const lat = 0;
    const surf = surfaceHeight(s, lat);
    expect(clampCameraToSurface(surf - 10, s, lat)).toBeCloseTo(surf + CAM_MIN_CLEARANCE, 6);
  });

  it('orbit 12m 拖拽到 phi 上限不钻地（audit1 场景：r=12、phi=π−0.2）', () => {
    setTrackMode('suedschleife');
    const s = 3600;
    const carY = surfaceHeight(s, 0);
    // 拖拽到 phi=π−0.2 ⇒ 相机 y = carY+1.2 + r·cos(φ)（cos(π−0.2)=−0.980）
    const camY = carY + 1.2 + 12 * Math.cos(Math.PI - 0.2);
    const lat = 12; // 相机横向偏移（约 r·sin(φ)，取最大横向 12m）
    const clamped = clampCameraToSurface(camY, s, lat);
    expect(clamped).toBeGreaterThanOrEqual(surfaceHeight(s, lat) + CAM_MIN_CLEARANCE);
    // 且钳位后相机确实高于其所在处表面（钻地解除）
    expect(clamped).toBeGreaterThan(surfaceHeight(s, lat));
  });
});

/**
 * V83 P0 · free 飞航态穿地钳位回归。
 * 背景（V81 深度审查 §一.1 / §三 P0）：`update()` 的 flyActive 早退分支（:629-660）绕过
 * :730-737 的 clampCameraToSurface，且 `pan()`/`addZoom()` 对 flyPos.y 用世界硬下限
 * Math.max(0.2,...) ⇒ 高于 0.2m 的路段（实测北环 s=8450 中心 y=35.55m）向下拖会钻地
 * （free 穿地 −7.4m、pan 高点地下 35m）。V83 新增 clampFlyToSurface：flyActive 分支钳
 * flyPos 本身，pan/addZoom 硬下限改走该钳位。本块用真实 CameraRig（three 在 Node 纯数学）
 * 走 beginFly 播种 + update/pan/addZoom 全链路，断言相机/ flyPos 不钻地。
 */
describe('V83 free 飞航态不钻地', () => {
  /** 在 s 处 lat=0 播种相机并进入 free 飞航态，返回 rig（flyPos=camera.position 播种值） */
  function seedFly(s: number, yOff: number): CameraRig {
    setTrackMode('suedschleife');
    const rig = new CameraRig(16 / 9);
    rig.setMode('free');
    const f = getTrack().at(s);
    rig.camera.position.set(f.center.x, surfaceHeight(s, 0) + yOff, f.center.z);
    rig.beginFly(); // flyPos = camera.position（V83 前 flyActive 分支不钳 y）
    return rig;
  }

  /** 按源码同一公式复算相机自身 (s,lat) 表面（closestS + at + clat） */
  function surfaceAt(pos: THREE.Vector3): { cs: number; clat: number; surf: number } {
    const cs = getTrack().closestS(pos.x, pos.z);
    const cf = getTrack().at(cs);
    const clat =
      ((pos.x - cf.center.x) * cf.right.x + (pos.z - cf.center.z) * cf.right.z) /
      (cf.right.x * cf.right.x + cf.right.z * cf.right.z || 1);
    return { cs, clat, surf: surfaceHeight(cs, clat) };
  }

  it('update() 飞航态把 flyPos 钳到表面 + 余量（不再绕过 clampCameraToSurface）', () => {
    const s = 8450;
    const rig = seedFly(s, -10); // 高空段（s=8450 中心 y≈35.55m）下方 10m
    rig.update(1 / 60, new THREE.Vector3(), 0);
    const { surf } = surfaceAt(rig.camera.position);
    expect(rig.camera.position.y).toBeGreaterThanOrEqual(surf + CAM_MIN_CLEARANCE - 1e-9);
    // 且确实高于表面（钻地解除）
    expect(rig.camera.position.y).toBeGreaterThan(surf);
  });

  it('pan 向下 40 次不钻地（flyPos 被 clampFlyToSurface 钳住）', () => {
    const s = 8450;
    const rig = seedFly(s, 2); // 表面上方 2m
    rig.update(1 / 60, new THREE.Vector3(), 0);
    for (let i = 0; i < 40; i++) rig.pan(0, 0, -1, 1 / 60); // 每次降 0.1m ×40 = 4m
    const flyPos = (rig as unknown as { flyPos: THREE.Vector3 }).flyPos;
    const { surf } = surfaceAt(flyPos);
    expect(flyPos.y).toBeGreaterThanOrEqual(surf + CAM_MIN_CLEARANCE - 1e-9);
  });

  it('addZoom 向下 40 次不钻地（低头前进，flyPos 被钳住）', () => {
    const s = 8450;
    const rig = seedFly(s, 2);
    rig.addLook(0, 100); // 低头 flyPitch = −0.4（addZoom 前进时向下）
    rig.update(1 / 60, new THREE.Vector3(), 0);
    for (let i = 0; i < 40; i++) rig.addZoom(-1); // 前进（step=+1.5）
    const flyPos = (rig as unknown as { flyPos: THREE.Vector3 }).flyPos;
    const { surf } = surfaceAt(flyPos);
    expect(flyPos.y).toBeGreaterThanOrEqual(surf + CAM_MIN_CLEARANCE - 1e-9);
  });

  it('V84 P2-A 钳位首帧视线沿 flyPitch（不再被拉向地下）', () => {
    // V83 修复后遗留单帧瞬态：lookPt 基于**钳前** flyPos 计算 ⇒ 直接注入/beginFly 播种
    // 地下时，钳位那帧视线被拉向地下（实测首帧 pitch −82.69°，第 1~3 帧才回 0°）。
    // V84 改为钳后 cam.position 重算 lookPt ⇒ 首帧视线即沿 flyPitch（seedFly 下 flyPitch=0）。
    const s = 8450;
    const rig = seedFly(s, -10); // 地下 10m（触发钳位）
    rig.update(1 / 60, new THREE.Vector3(), 0);
    const dir = new THREE.Vector3();
    rig.camera.getWorldDirection(dir);
    const pitchDeg = (Math.asin(clampUnit(dir.y)) * 180) / Math.PI;
    // flyPitch=0 ⇒ 首帧 pitch≈0°（修复前 −82.69°）；容差 1°
    expect(Math.abs(pitchDeg)).toBeLessThan(1);
  });
});

/** clampUnit：钳 dir.y 到 [-1,1]（getWorldDirection 归一化后应已满足，防御 asin NaN） */
function clampUnit(v: number): number {
  return Math.max(-1, Math.min(1, v));
}