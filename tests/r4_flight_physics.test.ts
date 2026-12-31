/**
 * R4 · 飞坡垂向拟真数值锁（气动下压力缩短滞空 + 落地刮擦掉速 + 路肩微跳免疫）
 *
 * 背景（R4 深度审计）：①原 2660（Flugplatz 区）140/180/220 km/h 滞空 1.18/1.68/2.49s，
 * 因垂向动力学只有重力、无 GT3 气动下压（200 km/h ≈ 1g）；②落地仅弹跳 + 0.25s 抓地衰减，
 * 零纵向掉速（220 km/h 落地后仍 237 km/h）。R4 在 Drive 垂向段加：
 *   · gEff = g + DOWNFORCE_ACCEL_K·v²，仅对 **airTime ≥ 0.15s** 的真实腾空生效（0.0032 ⇒
 *     200 km/h ≈ 9.9 m/s² ≈ 1g；贴地帧与路肩高频微跳逐位不变 ⇒ 既有路肩标定零回归）；
 *   · 落地纵向刮擦 0~6%（impactVy 2 m/s 起，0.005/m/s，封顶 6%；仅 airTime ≥0.12s 的落地）。
 */
import { describe, expect, it } from 'vitest';
import { Drive, IDLE_INPUT } from '../src/core/Drive';

const HZ = 120;
const DT = 1 / HZ;
const STRAIGHT_S = 18350;

function priv(d: Drive): { airborne: boolean; vy: number; airTime: number; surfaceInit: boolean } {
  return d as unknown as { airborne: boolean; vy: number; airTime: number; surfaceInit: boolean };
}

describe('R4 · 飞坡下压力 / 落地刮擦', () => {
  it('2660 过顶（180 km/h）：滞空被下压力压到 ≤1.05s（原 1.23s+），落地贴地且有限', () => {
    const d = new Drive();
    d.teleportTo(2620);
    d.state.speed = 180 / 3.6;
    const input = { ...IDLE_INPUT, throttle: 1 };
    const p = priv(d);
    let airFrames = 0;
    let curAir = 0;
    let maxAir = 0;
    let landed = false;
    for (let i = 0; i < HZ * 8; i++) {
      d.step(DT, input);
      if (p.airborne) {
        airFrames++;
        curAir++;
        maxAir = Math.max(maxAir, curAir);
      } else {
        if (curAir > 0) landed = true;
        curAir = 0;
      }
      expect(Number.isFinite(d.state.y)).toBe(true);
      expect(Number.isFinite(d.state.speed)).toBe(true);
    }
    const airSec = airFrames / HZ;
    expect(landed).toBe(true);
    expect(airSec).toBeGreaterThan(0.3);
    expect(airSec).toBeLessThanOrEqual(1.05);
    expect(p.airborne).toBe(false);
  });

  it('长腾空（0.2s + 向下 8m/s）落地：纵向掉速 ∈ (0.5%, 6%]，并贴地', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const p = priv(d);
    p.surfaceInit = true;
    // 先跑几步让状态稳定
    for (let i = 0; i < 10; i++) d.step(DT, IDLE_INPUT);
    d.state.speed = 55; // ≈198 km/h
    p.airborne = true;
    p.airTime = 0.2;
    p.vy = -8;
    const vBefore = d.state.speed;
    let landed = false;
    let vAfter = vBefore;
    for (let i = 0; i < HZ * 2; i++) {
      d.step(DT, IDLE_INPUT);
      if (!p.airborne && !landed) {
        landed = true;
        vAfter = d.state.speed;
      }
    }
    expect(landed).toBe(true);
    const loss = 1 - vAfter / vBefore;
    expect(loss).toBeGreaterThan(0.005);
    expect(loss).toBeLessThanOrEqual(0.06);
    expect(p.airborne).toBe(false);
    // 贴地后 vy=vGround（坡面跟随速度 ∝ 坡度×车速），有界即可
    expect(Math.abs(p.vy)).toBeLessThan(2);
  });

  it('路肩微跳（airTime 0.05s）落地不掉速：≤0.5%（防连续微落地拖死）', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const p = priv(d);
    p.surfaceInit = true;
    for (let i = 0; i < 10; i++) d.step(DT, IDLE_INPUT);
    d.state.speed = 55;
    p.airborne = true;
    p.airTime = 0.05;
    p.vy = -8;
    const vBefore = d.state.speed;
    let landed = false;
    let vAfter = vBefore;
    for (let i = 0; i < HZ * 2; i++) {
      d.step(DT, IDLE_INPUT);
      if (!p.airborne && !landed) {
        landed = true;
        vAfter = d.state.speed;
      }
    }
    expect(landed).toBe(true);
    expect(1 - vAfter / vBefore).toBeLessThan(0.005);
  });
});
