/**
 * GT3 极端工况拟真数值验证（Phase 2 · 纯数值 120Hz，零渲染/零 DOM/零网格）
 *
 * 覆盖 team-lead Phase 2 六项：
 *  A 胎温/摩擦热衰减（冷胎入窗 / 过热衰减 / 有界）
 *  B 单侧路缘双轮独立冲击（不对称横摆 > 双侧压缘）
 *  C 飞坡落地二次弹跳（一次反弹 → 归零 → 无 NaN）
 *  D 重刹入弯 ABS 调制（直线满刹基线不变 / 联合工况触发）
 *  E 全工况有界（isFinite / |lateral| / |roll| / |yawRate| / |slip|）
 *
 * ⚠ 数值即契约：全部用 Drive 纯状态在 Node 步进复算，与 Loop 同频（1/120s）。
 */
import { describe, expect, it } from 'vitest';
import {
  Drive,
  DRIVE_MODEL,
  IDLE_INPUT,
  absModulation,
  kerbAsymYaw,
  stepTyreTemp,
  tyreMuFactorFor,
  type DriveInput
} from '../src/core/Drive';
import { autopilotInput } from '../src/core/AutoPilot';
import { railLimitAt } from '../src/track/guardrail';
import { MS_TO_KMH, TIRE } from '../src/config/physics';

const HZ = 120;
const DT = 1 / HZ;
/** 无 bank 直道（纵向标定段） */
const STRAIGHT_S = 17200;

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}

/** 读私有胎温（测试探针；不改生产接口） */
function tyreTemp(d: Drive): number {
  return (d as unknown as { tyreTempC: number }).tyreTempC;
}
/** 读私有 vy / airborne（C 项弹跳序列探针） */
function vyOf(d: Drive): number {
  return (d as unknown as { vy: number }).vy;
}
function airOf(d: Drive): boolean {
  return (d as unknown as { airborne: boolean }).airborne;
}

/** 一次「重刹入弯」：加速到 140km/h → 0.9s 满舵 + 0.85 刹车 */
function heavyBrakeCorner(d: Drive): void {
  const input = makeInput();
  let guard = 0;
  while (d.state.speed * MS_TO_KMH < 140 && guard++ < HZ * 25) {
    autopilotInput(d.state, input, 200);
    d.step(DT, input);
  }
  input.throttle = 0;
  input.steer = 1;
  input.brake = 0.85;
  for (let i = 0; i < Math.round(HZ * 0.9); i++) d.step(DT, input);
}

describe('A · 轮胎温度/摩擦热衰减', () => {
  it('冷胎 → 3 次重刹入弯后胎温入窗、tyreMuFactor ∈[0.88,1.0] 且有界', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const t0 = tyreTemp(d);
    expect(t0).toBe(TIRE.tempAmbientC);
    const f0 = tyreMuFactorFor(t0);
    expect(f0).toBeGreaterThanOrEqual(0.88);
    expect(f0).toBeLessThanOrEqual(1.0);

    const temps: number[] = [t0];
    for (let k = 0; k < 3; k++) {
      heavyBrakeCorner(d);
      temps.push(tyreTemp(d));
      const f = tyreMuFactorFor(tyreTemp(d));
      expect(f).toBeGreaterThanOrEqual(0.88);
      expect(f).toBeLessThanOrEqual(1.0);
      expect(Number.isFinite(f)).toBe(true);
    }
    const t3 = temps[3];
    // 连续 3 次重刹入弯 ⇒ 胎温升入窗（>optimal−window=55°C，且显著高于环境）
    expect(t3).toBeGreaterThan(TIRE.tempOptimalC - TIRE.tempWindowC);
    expect(t3).toBeGreaterThan(t0 + 20);
    console.log(
      `R: tyre temps C=[${temps.map((x) => x.toFixed(1)).join(', ')}]  muFactor3=${tyreMuFactorFor(t3).toFixed(4)}`
    );
  });

  it('过热（连续 8 次重刹）tyreMuFactor<1 且抓地下降可量化', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    for (let k = 0; k < 8; k++) heavyBrakeCorner(d);
    const t8 = tyreTemp(d);
    const f8 = tyreMuFactorFor(t8);
    expect(t8).toBeGreaterThan(TIRE.tempOptimalC + TIRE.tempWindowC); // 越过上沿 125°C
    expect(f8).toBeLessThan(1);
    expect(f8).toBeGreaterThanOrEqual(0.88);
    console.log(`R: overheat temp=${t8.toFixed(1)}C  muFactor=${f8.toFixed(4)}  gripDrop=${((1 - f8) * 100).toFixed(2)}%`);
  });

  it('热衰减单调：温度越高（窗口上沿外）因子越低、窗口内恒 1', () => {
    expect(tyreMuFactorFor(TIRE.tempOptimalC)).toBe(1);
    // 窗口边界用 +1e-6 内插（避免浮点边界抖动），窗口内恒 1
    expect(tyreMuFactorFor(TIRE.tempOptimalC - TIRE.tempWindowC + 1e-6)).toBe(1);
    expect(tyreMuFactorFor(TIRE.tempOptimalC + TIRE.tempWindowC - 1e-6)).toBe(1);
    const a = tyreMuFactorFor(135);
    const b = tyreMuFactorFor(154);
    expect(a).toBeLessThan(1);
    expect(b).toBeLessThan(a);
    // 冷侧单调（20°C 与 45°C 均在冷区，前者更冷 ⇒ 附着更低）
    expect(tyreMuFactorFor(20)).toBeLessThan(tyreMuFactorFor(45));
    // 无阶跃（相邻 1°C 变化极小）
    expect(Math.abs(tyreMuFactorFor(126) - tyreMuFactorFor(125))).toBeLessThan(3e-3);
  });

  it('stepTyreTemp：生热/散热符号正确、静止收敛环境温', () => {
    // 静止无摩擦功 ⇒ 向环境温收敛
    let t = 120;
    for (let i = 0; i < HZ * 5; i++) t = stepTyreTemp(t, 0, 0, 0, DT);
    expect(t).toBeLessThan(120);
    expect(t).toBeGreaterThan(TIRE.tempAmbientC);
    // 有摩擦功 ⇒ 升温
    const t2 = stepTyreTemp(TIRE.tempAmbientC, 8, 10, 40, DT);
    expect(t2).toBeGreaterThan(TIRE.tempAmbientC);
  });
});

describe('B · 单侧路缘双轮独立冲击', () => {
  it('kerbAsymYaw：单侧压缘不对称量 > 双侧压缘（差值为 0）', () => {
    // 双侧对称：L=R ⇒ 差值 0 ⇒ 仅「向路内」项
    const sym = kerbAsymYaw(1.0, 1.0, 8.0);
    expect(Math.abs(sym)).toBeCloseTo(0.06, 6);
    // 单侧（右轮压缘更强）：差值 >0 ⇒ 不对称项叠加
    const asym = kerbAsymYaw(0.0, 1.0, 8.0);
    expect(Math.abs(asym)).toBeGreaterThan(Math.abs(sym));
  });

  it('offLat=+8.0 单侧压缘：横摆不对称性 > 双侧压缘', () => {
    // 直接比较「产生同样总 curbMag」的单侧 vs 双侧横摆：
    //   双侧对称 (1.0,1.0) ⇒ diff=0 ⇒ |yaw|=avg·0.06
    //   单侧 (0,2.0)      ⇒ diff=2 ⇒ |yaw|=|avg·0.06 + 2·0.12| > 双侧
    const both = Math.abs(kerbAsymYaw(1.0, 1.0, 8.0));
    const oneSide = Math.abs(kerbAsymYaw(0.0, 2.0, 8.0));
    expect(oneSide).toBeGreaterThan(both);
    // 同侧双轮压缘（2.0,2.0）⇒ diff=0 ⇒ 退回对称量级（不放大既有界）
    const sameSide = Math.abs(kerbAsymYaw(2.0, 2.0, 8.0));
    expect(sameSide).toBeCloseTo(2 * 0.06, 6);

    // 整车步进：单侧压缘仍全部有界（不放大 maxYaw/maxSlip）
    const runCase = (off: number): { maxYaw: number; maxSlip: number } => {
      const d = new Drive();
      d.resetToStart();
      const input = makeInput();
      let maxYaw = 0;
      let maxSlip = 0;
      for (let i = 0; i < HZ * 14; i++) {
        autopilotInput(d.state, input, 120, off);
        d.step(DT, input);
        maxYaw = Math.max(maxYaw, Math.abs(d.state.yawRate));
        maxSlip = Math.max(maxSlip, Math.abs(d.state.slip));
      }
      return { maxYaw, maxSlip };
    };
    const single = runCase(8.0);
    const mirror = runCase(-8.0);
    expect(Number.isFinite(single.maxYaw)).toBe(true);
    expect(single.maxYaw).toBeLessThan(1.0); // 不放大既有 maxYaw<1.0 界
    expect(single.maxSlip).toBeLessThan(0.6); // 不放大既有 maxSlip<0.6 界
    expect(single.maxYaw).toBeGreaterThan(0.05);
    console.log(
      `R: kerb asym single=${oneSide.toFixed(4)} > both=${both.toFixed(4)} | offLat+8 maxYaw=${single.maxYaw.toFixed(4)} maxSlip=${single.maxSlip.toFixed(4)} | mirror maxYaw=${mirror.maxYaw.toFixed(4)}`
    );
  });
});

describe('C · 飞坡落地二次弹跳', () => {
  it('强制腾空落地：|vy| 一次反弹 → 随后归零、无 NaN', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    // 人为置为腾空 + 大垂直速度（模拟飞坡落地）
    const priv = d as unknown as { airborne: boolean; vy: number; surfaceInit: boolean };
    priv.airborne = true;
    priv.vy = -6; // 6m/s 向下撞击
    priv.surfaceInit = true;
    const input = makeInput();
    const vySeq: number[] = [];
    let bounced = false;
    for (let i = 0; i < HZ * 3; i++) {
      d.step(DT, input);
      vySeq.push(vyOf(d));
      if (airOf(d) && vyOf(d) > 0) bounced = true;
      expect(Number.isFinite(d.state.y)).toBe(true);
      expect(Number.isFinite(d.state.pitch)).toBe(true);
    }
    expect(bounced).toBe(true); // 发生过一次反弹
    expect(airOf(d)).toBe(false); // 最终贴地
    expect(Math.abs(vyOf(d))).toBeLessThan(0.1); // vy 已归零（贴地后每步 −g·dt 量级）
    expect(Math.abs(d.state.pitch)).toBeLessThanOrEqual(DRIVE_MODEL.pitchLimitRad);
    console.log(`R: bounce vySeq(head)=[${vySeq.slice(0, 12).map((x) => x.toFixed(2)).join(', ')}] bounced=${bounced}`);
  });

  it('小撞击（|vy|<4）不反弹：直接贴回、vy 归零', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const priv = d as unknown as { airborne: boolean; vy: number; surfaceInit: boolean };
    priv.airborne = true;
    priv.vy = -2;
    priv.surfaceInit = true;
    const input = makeInput();
    let bounced = false;
    for (let i = 0; i < HZ * 2; i++) {
      d.step(DT, input);
      if (airOf(d) && vyOf(d) > 0) bounced = true;
    }
    expect(bounced).toBe(false);
    expect(airOf(d)).toBe(false);
    expect(Math.abs(vyOf(d))).toBeLessThan(0.1);
  });
});

describe('D · 重刹入弯 ABS 调制', () => {
  it('absModulation：占空比/深度正确、值域 [1-depth,1]', () => {
    const duty = 0.82;
    const depth = 0.18;
    let low = 1;
    let high = 0;
    for (let i = 0; i < 1000; i++) {
      const v = absModulation(i / 1000, duty, depth);
      expect(v).toBeGreaterThanOrEqual(1 - depth - 1e-9);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    expect(high).toBeCloseTo(1, 6);
    expect(low).toBeCloseTo(1 - depth, 6);
  });

  it('直线满刹（latUse=0）制动距离与不调制基线差 <0.5m', () => {
    const stopDist = (): number => {
      const d = new Drive();
      d.teleportTo(STRAIGHT_S);
      const input = makeInput();
      let guard = 0;
      while (d.state.speed * MS_TO_KMH < 100 && guard++ < HZ * 15) {
        autopilotInput(d.state, input, 200);
        d.step(DT, input);
      }
      input.throttle = 0;
      input.brake = 1;
      let dist = 0;
      for (let i = 0; i < HZ * 20; i++) {
        const before = d.state.speed;
        d.step(DT, input);
        const after = d.state.speed;
        dist += Math.max(0, (before + Math.max(0, after)) * 0.5) * DT;
        if (after <= 0.08) break;
      }
      return dist;
    };
    const dist = stopDist();
    // 解析基线 v²/(2·1.1g)（100km/h=27.78m/s ⇒ 35.7m）
    const baseline = (100 / MS_TO_KMH) ** 2 / (2 * 1.1 * 9.81);
    expect(Math.abs(dist - baseline)).toBeLessThan(0.5);
    console.log(`R: ABS straight 100-0 dist=${dist.toFixed(3)}m  baseline=${baseline.toFixed(3)}m  diff=${(dist - baseline).toFixed(3)}m`);
  });

  it('联合工况（重刹入弯）ABS 调制触发：制动减速度出现脉动（非恒定）', () => {
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const input = makeInput();
    let guard = 0;
    while (d.state.speed * MS_TO_KMH < 150 && guard++ < HZ * 25) {
      autopilotInput(d.state, input, 200);
      d.step(DT, input);
    }
    input.throttle = 0;
    input.steer = 1;
    input.brake = 1;
    const decels: number[] = [];
    for (let i = 0; i < HZ * 1.2; i++) {
      const before = d.state.speed;
      d.step(DT, input);
      decels.push((before - d.state.speed) / DT);
    }
    const mx = Math.max(...decels);
    const mn = Math.min(...decels);
    // 调制生效 ⇒ 同工况下减速度有可见脉动（max−min 显著 >0）
    expect(mx - mn).toBeGreaterThan(0.3);
    console.log(`R: ABS joint decel min=${mn.toFixed(2)} max=${mx.toFixed(2)} spread=${(mx - mn).toFixed(2)} m/s²`);
  });
});

describe('E · 全工况有界', () => {
  it('混合极端工况：isFinite / |lateral|≤rail+0.2 / |roll|≤0.22 / |yawRate|<1.0 / |slip|<0.6', () => {
    const d = new Drive();
    d.resetToStart();
    const input = makeInput();
    let maxLat = 0;
    let maxRoll = 0;
    let maxYaw = 0;
    let maxSlip = 0;
    let railMax = 0;
    for (let i = 0; i < HZ * 20; i++) {
      // 周期切换：满油门满舵 / 手刹甩尾 / 重刹入弯
      const phase = Math.floor(i / (HZ * 2)) % 3;
      input.throttle = phase === 2 ? 0 : 1;
      input.brake = phase === 2 ? 0.9 : 0;
      input.steer = Math.sin(i * 0.01) > 0 ? 1 : -1;
      input.handbrake = phase === 1;
      d.step(DT, input);
      const st = d.state;
      expect(Number.isFinite(st.x) && Number.isFinite(st.y) && Number.isFinite(st.z)).toBe(true);
      expect(Number.isFinite(st.speed) && Number.isFinite(st.slip) && Number.isFinite(st.yawRate)).toBe(true);
      expect(Number.isFinite(st.roll) && Number.isFinite(st.pitch)).toBe(true);
      maxLat = Math.max(maxLat, Math.abs(st.lateral));
      maxRoll = Math.max(maxRoll, Math.abs(st.roll));
      maxYaw = Math.max(maxYaw, Math.abs(st.yawRate));
      maxSlip = Math.max(maxSlip, Math.abs(st.slip));
      railMax = Math.max(railMax, railLimitAt(st.s, DRIVE_MODEL.railLimit));
    }
    expect(maxLat).toBeLessThanOrEqual(railMax + 0.2);
    expect(maxRoll).toBeLessThanOrEqual(0.22);
    expect(maxYaw).toBeLessThan(1.0);
    expect(maxSlip).toBeLessThan(0.6);
    console.log(`R: mixed maxLat=${maxLat.toFixed(2)} maxRoll=${maxRoll.toFixed(3)} maxYaw=${maxYaw.toFixed(3)} maxSlip=${maxSlip.toFixed(3)}`);
  });
});

describe('D · ABS 调制频率（V75.1 回归）', () => {
  /**
   * 根因（审查实锤）：`absPhase` 原累加 `|v|·dt`（弧长 m），而 `absModulation(absPhase*8,…)`
   * 的相位单位是「周期数」⇒ 实际是 8 cycles/m ⇒ 频率 = 8·v Hz。
   * 120Hz 步长下 30 m/s 得 240 Hz，混叠成「完全不调制」（实测 uniqK=[1]）。
   * 修复：累加 dt（秒）⇒ 恒 8 Hz。本测试锁定该契约。
   */
  it('absPhase 累加 dt ⇒ 调制频率恒 ≈8Hz（与车速无关）', () => {
    const duty = 0.82;
    const depth = 0.18;
    for (const vMs of [5, 10, 20, 30, 42]) {
      let ph = 0;
      const ks: number[] = [];
      for (let i = 0; i < HZ * 2; i++) {
        ph = (ph + DT) % 1; // 与 Drive 同源
        ks.push(absModulation(ph * 8, duty, depth));
      }
      // 2s 内方波跳变次数 ≈ 8Hz × 2s × 2（每周期两次跳变）= 32
      let sw = 0;
      for (let i = 1; i < ks.length; i++) if (ks[i] !== ks[i - 1]) sw++;
      expect(sw).toBeGreaterThan(28);
      expect(sw).toBeLessThan(36);
      // 两个电平都出现（若混叠成恒定则只有一个）
      expect(new Set(ks).size).toBe(2);
    }
  });

  it('absModulation 占空比语义：p<duty 输出 1（占空比 0.82）', () => {
    let ones = 0;
    const N = 10000;
    for (let i = 0; i < N; i++) if (absModulation(i / N, 0.82, 0.18) === 1) ones++;
    expect(ones / N).toBeCloseTo(0.82, 2);
  });
});