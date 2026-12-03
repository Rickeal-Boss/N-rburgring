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
import { CAM_MIN_CLEARANCE, clampCameraAboveGround } from '../src/render/CameraRig';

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