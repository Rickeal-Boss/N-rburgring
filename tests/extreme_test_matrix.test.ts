/**
 * 极端工况测试矩阵（V74 · 拟真核心 数值探针，入回归网永久保留）
 *
 * 覆盖 team-lead B 项六类：
 *  1. 多速（30/60/100/140/180 km/h）满舵定半径圆 + 全刹直线：yawRate 有界、无 NaN、无 180° 甩头。
 *  2. 多方向（前进/倒车/急倒切换）：纵向符号正确、无失控。
 *  3. 极端压路肩（#offlat=±7.5/±8.8/±10）：路缘「顶一下」侧倾 + 抓地衰减 + 横摆扰动有界，
 *     不穿护栏（|lateral| ≤ railLimitAt(s)+0.2）、无 NaN。
 *  4. 手刹拟赛（直线急刹 + 满舵手刹漂移）：甩尾 slip 有界、rearGrip 恢复、无自旋。
 *  5. 多视角（chase/hood/cabin/side）：CameraRig 只读核对机位偏移在车体内/外合理，不穿墙。
 *  6. 随处驾驶（整圈 autodrive）：全程不上路肩、无卡死、圈速闭合（另见 autopilot_lap.test.ts）。
 *
 * ⚠ 全部用 Drive 纯状态（120Hz）在 Node 步进复算，零渲染/零音效/零 DOM —— 数值即契约。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../src/render/CameraRig';
import { Drive, IDLE_INPUT, type DriveInput } from '../src/core/Drive';
import { autopilotInput } from '../src/core/AutoPilot';
import { getTrack, TRACK_LENGTH } from '../src/track/nordschleife';
import { railLimitAt } from '../src/track/guardrail';
import { clamp } from '../src/util/math';
import { GRAVITY, MS_TO_KMH } from '../src/config/physics';

const HZ = 120;
const DT = 1 / HZ;
const L = getTrack().length;
/** 无 bank 直道（纵向标定段，实测 |f.right.y|=0，up.y≈1） */
const STRAIGHT_S = 17200;

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}
function isFiniteState(d: Drive): boolean {
  const s = d.state;
  return (
    Number.isFinite(s.x) &&
    Number.isFinite(s.y) &&
    Number.isFinite(s.z) &&
    Number.isFinite(s.heading) &&
    Number.isFinite(s.speed) &&
    Number.isFinite(s.slip) &&
    Number.isFinite(s.yawRate) &&
    Number.isFinite(s.roll) &&
    Number.isFinite(s.pitch)
  );
}
/** 2π 正确模（JS % 保留符号） */
function wrapMod(a: number): number {
  return (((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

describe('B1 多速满舵定半径圆 + 全刹直线', () => {
  for (const kmh of [30, 60, 100, 140, 180]) {
    it(`${kmh}km/h 满舵圆：yawRate 有界、无 NaN、无甩头`, () => {
      const drive = new Drive();
      drive.teleportTo(STRAIGHT_S);
      drive.state.speed = kmh / MS_TO_KMH;
      const input = makeInput();
      input.steer = 1;
      let maxYaw = 0;
      let maxSlip = 0;
      let maxLat = 0;
      for (let i = 0; i < HZ * 4; i++) {
        // 速度保持（比例油门），满舵持续左转
        const target = kmh / MS_TO_KMH;
        input.throttle = clamp((target - drive.state.speed) * 1.2, 0, 1);
        input.brake = 0;
        drive.step(DT, input);
        expect(isFiniteState(drive)).toBe(true);
        maxYaw = Math.max(maxYaw, Math.abs(drive.state.yawRate));
        maxSlip = Math.max(maxSlip, Math.abs(drive.state.slip));
        maxLat = Math.max(maxLat, Math.abs(drive.state.lateral));
      }
      // yawRate 被灵魂12 maxYawRate 0.9 硬钳（friction cap = min(0.9, μg/max(v,5.5)) ≤ 0.9），
      // 满舵时摩擦圆横向饱和会耗散速度（understeer/scrub，真实推头），故以 **maxYawRate** 为界；
      // 瞬时摩擦 cap 已被 Drive 内部钳制（cap=min(0.9, gripLat/v) ≤ 0.9），这里验"有界"契约。
      expect(maxYaw).toBeLessThanOrEqual(0.9 * 1.05); // 0.945（灵魂12 上限 + 单步阻尼过冲）
      expect(maxYaw).toBeGreaterThan(0.05); // 确实在转
      expect(maxSlip).toBeLessThan(0.6); // 无 180° 甩头（slip 不爆）
      expect(maxLat).toBeLessThanOrEqual(12.8); // 未穿护栏（现代弯 12.0 + 容差）
    });

    it(`${kmh}km/h 全刹直线：无 NaN、无横向漂移失控`, () => {
      const drive = new Drive();
      drive.teleportTo(STRAIGHT_S);
      drive.state.speed = kmh / MS_TO_KMH;
      const input = makeInput();
      input.brake = 1;
      let distance = 0;
      for (let i = 0; i < HZ * 25; i++) {
        const before = drive.state.speed;
        drive.step(DT, input);
        expect(isFiniteState(drive)).toBe(true);
        distance += Math.max(0, (before + Math.max(0, drive.state.speed)) * 0.5) * DT;
        if (drive.state.speed <= 0.08) break;
      }
      // 纯制动距离 = v²/(2a)，a=1.1g=10.79；路拱/横坡小扰动 ⇒ ±30% 容差
      const v0 = kmh / MS_TO_KMH;
      const expected = (v0 * v0) / (2 * 1.1 * GRAVITY);
      expect(distance).toBeGreaterThan(expected * 0.7);
      expect(distance).toBeLessThan(expected * 1.3);
      expect(Math.abs(drive.state.lateral)).toBeLessThan(3.0); // 直道全刹不横甩（微路拱扰动）
      expect(drive.state.speed).toBeLessThan(0.5);
    });
  }
});

describe('B2 多方向（前进/倒车/急倒切换）', () => {
  it('前进：油门 → 纵向速度为正且单调升', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    const input = makeInput();
    input.throttle = 1;
    let prev = 0;
    for (let i = 0; i < HZ * 3; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      expect(drive.state.speed).toBeGreaterThan(prev - 0.1);
      prev = drive.state.speed;
    }
    expect(drive.state.speed).toBeGreaterThan(5);
  });

  it('倒车：静止踩刹车键 → 纵向速度为负且反向有限速', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    const input = makeInput();
    input.brake = 1;
    for (let i = 0; i < HZ * 3; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      expect(drive.state.speed).toBeLessThanOrEqual(0.01); // 不反向转正
    }
    expect(drive.state.speed).toBeLessThan(-0.2);
    // 倒车限速 50km/h（V73）
    expect(Math.abs(drive.state.speed)).toBeLessThanOrEqual(50 / MS_TO_KMH + 0.1);
  });

  it('前进-急倒切换：符号正确、无失控、无 NaN', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    const input = makeInput();
    input.throttle = 1;
    // 前进 2s
    for (let i = 0; i < HZ * 2; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
    }
    expect(drive.state.speed).toBeGreaterThan(5);
    // 急倒：松油门、深踩刹车（停稳转倒车）
    input.throttle = 0;
    input.brake = 1;
    let phase: 'braking' | 'reversing' | 'done' = 'braking';
    for (let i = 0; i < HZ * 8; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      if (phase === 'braking' && drive.state.speed < 0) phase = 'reversing';
      if (phase === 'reversing') {
        expect(drive.state.speed).toBeLessThan(0); // 倒车全程为负
        expect(Math.abs(drive.state.speed)).toBeLessThanOrEqual(50 / MS_TO_KMH + 0.1);
      }
      if (Math.abs(drive.state.slip) > 0.6) phase = 'done'; // 甩头 = 失控
    }
    expect(phase).not.toBe('done');
    expect(drive.state.speed).toBeLessThan(-0.5); // 确在倒车
  });
});

describe('B3 极端压路肩（#offlat 自动驾驶）', () => {
  for (const off of [7.5, -7.5, 8.8, -8.8, 10, -10]) {
    it(`offLat=${off}m：路缘顶一下/抓地衰减有界、不穿护栏、无 NaN`, () => {
      const drive = new Drive();
      drive.resetToStart();
      const input = makeInput();
      let maxLat = 0;
      let maxRoll = 0;
      let maxYaw = 0;
      let maxSlip = 0;
      let railMax = 0;
      for (let i = 0; i < HZ * 14; i++) {
        autopilotInput(drive.state, input, 50, off);
        drive.step(DT, input);
        expect(isFiniteState(drive)).toBe(true);
        const lat = Math.abs(drive.state.lateral);
        maxLat = Math.max(maxLat, lat);
        maxRoll = Math.max(maxRoll, Math.abs(drive.state.roll));
        maxYaw = Math.max(maxYaw, Math.abs(drive.state.yawRate));
        maxSlip = Math.max(maxSlip, Math.abs(drive.state.slip));
        railMax = Math.max(railMax, railLimitAt(drive.state.s, 10.1));
      }
      // 不穿护栏：车中线 ≤ railLimitAt(s)+0.2（+1 步容差余量）
      expect(maxLat).toBeLessThanOrEqual(railMax + 0.2);
      // 路缘「顶一下」侧倾有界（视觉 roll 上限 0.16 + 高频颠簸小量）
      expect(maxRoll).toBeLessThan(0.22);
      // 横摆扰动有界（摩擦圆钳 + 1 步过冲）
      expect(maxYaw).toBeLessThan(1.0);
      // 抓地衰减甩尾有界（无自旋）
      expect(maxSlip).toBeLessThan(0.6);
    });
  }
});

describe('B4 手刹拟赛', () => {
  it('直线急刹 + 满舵手刹漂移：甩尾 slip 有界、rearGrip 恢复、无自旋', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    drive.state.speed = 80 / MS_TO_KMH;
    const input = makeInput();
    let maxSlip = 0;
    let maxYaw = 0;
    // 满舵 + 手刹 + 全刹（入弯漂移）
    for (let i = 0; i < HZ * 2; i++) {
      input.steer = 1;
      input.brake = 1;
      input.handbrake = true;
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      maxSlip = Math.max(maxSlip, Math.abs(drive.state.slip));
      maxYaw = Math.max(maxYaw, Math.abs(drive.state.yawRate));
    }
    // 甩尾有界（手刹 slip 目标 clamp ±0.5，damp 一阶，不爆）
    expect(maxSlip).toBeLessThan(0.62);
    expect(maxYaw).toBeLessThan(1.1);
    expect(drive.state.rearGrip).toBeLessThan(0.5); // 手刹后轴抓地已衰减

    // 松手刹：rearGrip 应恢复向 1（2s 足够，τ=0.45）
    input.brake = 0;
    input.handbrake = false;
    input.steer = 0;
    for (let i = 0; i < HZ * 2.5; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
    }
    expect(drive.state.rearGrip).toBeGreaterThan(0.9); // 恢复
  });

  it('纯手刹（无转向）：减速有界、不甩头', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    drive.state.speed = 60 / MS_TO_KMH;
    const input = makeInput();
    input.handbrake = true;
    for (let i = 0; i < HZ * 2; i++) {
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      expect(Math.abs(drive.state.yawRate)).toBeLessThan(0.5);
      expect(Math.abs(drive.state.slip)).toBeLessThan(0.3);
    }
    expect(drive.state.speed).toBeLessThan(40 / MS_TO_KMH); // 确在减速
  });
});

describe('B5 多视角（CameraRig 只读机位核对）', () => {
  it('chase/hood/cabin/side 四机位偏移在车体内/外合理、无 NaN', () => {
    const rig = new CameraRig(16 / 9);
    const target = new THREE.Vector3(0, 0, 0);
    const ident = new THREE.Quaternion();
    const cases: Record<string, { inside: boolean; assert: (o: THREE.Vector3) => void }> = {
      chase: {
        inside: false,
        assert: (o) => {
          expect(o.z).toBeGreaterThan(4); // 车后
          expect(o.y).toBeGreaterThan(1.2); // 高于车顶以下
          expect(Math.abs(o.x)).toBeLessThan(4); // 不偏太多
        }
      },
      hood: {
        inside: true, // 机盖上方（车身包络内，前方）
        assert: (o) => {
          expect(o.y).toBeGreaterThan(0.8); // 高于机盖面
          expect(o.y).toBeLessThan(1.85); // 低于车顶
          expect(o.z).toBeLessThan(-0.8); // 车头侧
          expect(o.z).toBeGreaterThan(-2.6); // 未穿出车头
          expect(Math.abs(o.x)).toBeLessThan(1.1);
        }
      },
      cabin: {
        inside: true,
        assert: (o) => {
          expect(Math.abs(o.x)).toBeLessThan(1.003); // 半宽内
          expect(o.y).toBeGreaterThan(0.6); // 眼高 > 座面
          expect(o.y).toBeLessThan(1.85); // 低于车顶
          expect(Math.abs(o.z)).toBeLessThan(2.75); // 半长内
        }
      },
      side: {
        inside: false,
        assert: (o) => {
          expect(Math.abs(o.x)).toBeGreaterThan(1.5); // 车侧外
          expect(o.y).toBeGreaterThan(0.8);
          expect(Math.abs(o.z)).toBeLessThan(3);
        }
      }
    };
    for (const mode of ['chase', 'hood', 'cabin', 'side'] as const) {
      rig.setMode(mode);
      // 收敛 2s（0.4~0.6s 过渡），读相机-车锚点相对偏移
      for (let i = 0; i < HZ * 2; i++) rig.update(DT, target, 0, ident);
      const off = rig.camera.position.clone().sub(target);
      expect(Number.isFinite(off.x) && Number.isFinite(off.y) && Number.isFinite(off.z)).toBe(true);
      cases[mode].assert(off);
    }
  });
});

describe('B6 随处驾驶（整圈闭合 + 快速段无卡死）', () => {
  it('60km/h 整圈：圈速闭合、不上路肩（同 autopilot_lap 契约，快扫校验）', { timeout: 240_000 }, () => {
    // 与 autopilot_lap.test.ts 同源但独立运行：确认 autodrive 全程稳定、圈时在合理区间
    const drive = new Drive();
    drive.resetToStart();
    const input = makeInput();
    let prevS = drive.state.s;
    let progress = 0;
    let maxLat = 0;
    const maxSteps = HZ * 60 * 40;
    let closed = false;
    for (let i = 0; i < maxSteps; i++) {
      autopilotInput(drive.state, input, 60);
      drive.step(DT, input);
      expect(isFiniteState(drive)).toBe(true);
      let ds = drive.state.s - prevS;
      if (ds > L / 2) ds -= L;
      else if (ds < -L / 2) ds += L;
      progress += ds;
      prevS = drive.state.s;
      maxLat = Math.max(maxLat, Math.abs(drive.state.lateral));
      if (progress >= TRACK_LENGTH) {
        closed = true;
        break;
      }
    }
    expect(closed).toBe(true); // 圈速闭合（无卡死/无跳圈）
    expect(maxLat).toBeLessThan(8.4); // 全程不上路肩
  });
});
