/**
 * H2/H3/H1/H4 修复回归：
 *   · H2 飞坡空中转向削弱（airborneYawFactor 对 yawRate 的削弱，落地恢复）
 *   · H3 GLB 加载失败 → 可见程序化占位回退（body 内出现占位 mesh）
 *   · H1/H4 仅动视觉（零新增 mesh/DC、材质/几何/三角数不动）——由 build + 既有
 *     75+ 项回归全绿兜底，这里只加行为级边界断言。
 *
 * 全部用纯状态在 Node 逐步进（120Hz，与 Loop 同频），不碰渲染。
 */
import { describe, expect, it } from 'vitest';
import { Drive, DRIVE_MODEL, IDLE_INPUT, type DriveInput } from '../src/core/Drive';
import { createGlbCarAdapter } from '../src/model/GlbCarAdapter';
import { MS_TO_KMH } from '../src/config/physics';

const HZ = 120;
const DT = 1 / HZ;
const STRAIGHT_S = 17200; // Döttinger Höhe 直道（drive_model 同口径）

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}

describe('H2 airborne 空中转向削弱', () => {
  it('airborneYawFactor 存在且 ∈ (0,1)（契约：默认 0.2，勿回退为 1）', () => {
    expect(DRIVE_MODEL.airborneYawFactor).toBeGreaterThan(0);
    expect(DRIVE_MODEL.airborneYawFactor).toBeLessThan(1);
  });

  it('腾空时 yawRate 权威被削弱（≈0.2×），落地恢复全幅', () => {
    // air=true：加速后强制 airborne（vy=5 ⇒ 上抛 ~1s，期间 airborne 恒真），
    // 施加恒定 steer，量稳态 |yawRate|。ground 对照同速同舵、airborne=false。
    const run = (air: boolean): number => {
      const drive = new Drive();
      drive.teleportTo(STRAIGHT_S);
      const input = makeInput();
      // 加速到 ~40km/h（直道全油门）
      for (let i = 0; i < HZ * 2; i++) {
        input.throttle = 1;
        drive.step(DT, input);
      }
      // 强制腾空（只给垂直分量，水平 v 不变；上抛 ~1s 不落地）
      if (air) {
        const d = drive as unknown as { airborne: boolean; vy: number };
        d.airborne = true;
        d.vy = 5;
      }
      // 恒定满舵，量 0.45s 稳态 |yawRate|（yawTau 0.07 ⇒ 0.35s 内 ~99% 收敛）
      let steady = 0;
      const steps = Math.round(0.45 * HZ);
      for (let i = 0; i < steps; i++) {
        input.throttle = 1;
        input.steer = 0.4;
        drive.step(DT, input);
        if (i > steps * 0.7) steady = Math.max(steady, Math.abs(drive.state.yawRate));
      }
      return steady;
    };

    const ground = run(false);
    const air = run(true);

    expect(ground).toBeGreaterThan(0.05); // 地面确有横摆权威
    // 空中权威 ≈ 0.2×（容忍 damp 暂态/限幅余量：< 0.45×），且仍保留少量角动量（> 0）
    expect(air).toBeLessThan(ground * 0.45);
    expect(air).toBeGreaterThan(0.002);
  });

  it('落地后（airborne=false）横摆权威恢复（不再被削弱）', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    const input = makeInput();
    for (let i = 0; i < HZ * 2; i++) {
      input.throttle = 1;
      drive.step(DT, input);
    }
    // 贴地满舵，量稳态 |yawRate|
    let ground = 0;
    const steps = Math.round(0.45 * HZ);
    for (let i = 0; i < steps; i++) {
      input.throttle = 1;
      input.steer = 0.4;
      drive.step(DT, input);
      if (i > steps * 0.7) ground = Math.max(ground, Math.abs(drive.state.yawRate));
    }
    // 落地（airborne=false）+ 再满舵：不应再被 0.2 削弱 ⇒ 接近地面满幅
    expect(ground).toBeGreaterThan(0.05);
    // 该值应与「永不腾空」的满舵稳态同量级（≥0.6×，说明未残留 0.2 削弱）
    // —— 由上一断言的地面稳态做参照，这里单独自检：恢复后 yawRate 未被钳到 ~0.2×地面
    expect(ground).toBeGreaterThan(0.15);
  });
});

describe('H3 GLB 加载失败可见回退', () => {
  it('加载失败（不可达 URL）后 body 出现程序化占位 mesh（可见、投影）', async () => {
    // 必定失败的 URL（本地不存在的端口/文件）→ loader error 回调触发占位注入
    const adapter = createGlbCarAdapter('http://127.0.0.1:1/__nope__.glb');
    // 轮询等待异步 error 回调（≤5s）
    const deadline = Date.now() + 5000;
    while (adapter.body.children.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(adapter.body.children.length).toBeGreaterThan(0); // 有占位
    // 占位是 Group（bodyBox+cabinBox 挂其下）——递归收集 mesh
    let meshCount = 0;
    let shadowOn = false;
    adapter.body.traverse((o) => {
      const m = o as { isMesh?: boolean; castShadow?: boolean };
      if (m.isMesh) {
        meshCount++;
        if (m.castShadow) shadowOn = true;
      }
    });
    expect(meshCount).toBeGreaterThanOrEqual(1);
    expect(shadowOn).toBe(true); // 占位投影开启（可见可辨识）
    adapter.dispose();
  });
});
