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
import { CAM_MIN_CLEARANCE, clampCameraAboveGround, clampCameraToSurface } from '../src/render/CameraRig';
import { setTrackMode } from '../src/track/nordschleife';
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