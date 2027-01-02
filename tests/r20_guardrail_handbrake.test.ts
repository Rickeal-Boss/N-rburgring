/**
 * R20 守卫 · 护栏互卡根治 + 手刹/飘移物理真实化
 *
 * 用户报障（真机截图）：撞护栏后「两个模型互相卡住」——车斜插贴在护栏上、油门无效、永久锁死；
 * 同时「手刹介入的物理仿真度需要改进，飘移轮胎阻尼过小」。
 *
 * 护栏（Drive.ts §8）：
 *   ① 车头对齐接触力矩（railAlignK/railAlignMaxRate）：压墙时 heading 向护栏切向收敛，
 *      车角被墙顶正、沿墙滑行，不再 50°~90° 斜插卡死；对齐后按对齐后 OBB 重算 railLimit，穿透 ≤0。
 *   ② 贴墙削停/锁死仅「确实压墙」（pressingWall：运动法向压墙 或 方向盘打向墙）才生效：
 *      平行贴墙滑行/离墙倒车不再被永久中和油门（旧式 rc>0.35 无条件削到 0 = 互卡根因）。
 *   ③ 撞击反馈只在「新接触」或持续接触但法向撞速 vInto>1.2 触发（不再贴墙每 0.35s 重复撞）。
 *   ④ 法向速度被墙吸收（切向 ×cos(moveOff)）：斜撞保切向分速，平行撞击保 0.9v 契约。
 * 手刹/飘移（Drive.ts §4/§5）：
 *   ⑤ 手刹 = 后轴抱死：减速度受 后轴载荷×滑动 μ 限制（不再是 0.92g 全车满刹）并投影 cos(slip)；
 *   ⑥ 静态保持：0 速不振荡（旧式 ±0.1~0.2 m/s jitter）；
 *   ⑦ 飘移轮胎侧滑阻尼（slipScrubK）：侧滑角越大横向刮擦耗散越强（沥青甩尾也减速）；
 *   ⑧ 飘移自回正横摆阻尼（slipAlignYawK）：松手刹后车头向速度方向平稳回摆，不突然咬合。
 */
import { describe, expect, it } from 'vitest';
import { Drive, IDLE_INPUT, DRIVE_MODEL } from '../src/core/Drive';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { CAR_HALF_LENGTH, railInnerAt, railLimitAt } from '../src/track/guardrail';

const DT = 1 / 120;
const HZ = 120;
const KMH = 1 / 3.6;
const STRAIGHT_S = 18100;

function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function makeDrive(s = STRAIGHT_S, lat = 0, speed = 0, deg = 0): Drive {
  setTrackMode('nordschleife');
  const d = new Drive();
  d.teleportTo(s);
  const f = getTrack().at(s);
  const rh = Math.atan2(f.tangent.x, f.tangent.z);
  d.state.x = f.center.x + f.right.x * lat;
  d.state.z = f.center.z + f.right.z * lat;
  d.state.lateral = lat;
  d.state.speed = speed;
  d.state.heading = rh + (deg * Math.PI) / 180;
  return d;
}

function obbPen(d: Drive): number {
  const s = d.state.s;
  const f = getTrack().at(s);
  const cx = f.center.x;
  const cz = f.center.z;
  const rx = f.right.x;
  const rz = f.right.z;
  const tx = f.tangent.x;
  const tz = f.tangent.z;
  const lat = (d.state.x - cx) * rx + (d.state.z - cz) * rz;
  const off = wrap(d.state.heading - Math.atan2(tx, tz));
  const proj = d.halfWidthM * Math.abs(Math.cos(off)) + CAR_HALF_LENGTH * Math.abs(Math.sin(off));
  return Math.abs(lat) + proj - railInnerAt(s);
}

function headingOff(d: Drive): number {
  const f = getTrack().at(d.state.s);
  return wrap(d.state.heading - Math.atan2(f.tangent.x, f.tangent.z));
}

describe('R20 · 护栏互卡根治（车头对齐 / 压墙判定 / 撞击去重 / 穿透 ≤0）', () => {
  it('(1) 斜撞护栏不再斜插锁死：车头被挤正对齐护栏、可继续驶离（旧式永久 wallLocked）', () => {
    // 真机复现口径：lat=6、朝护栏 30°（hOff=-0.5，朝 +lateral 右栏）、30m/s、油门 1、steer=0
    const d = makeDrive(STRAIGHT_S, 6, 30, -28.6);
    const input = { ...IDLE_INPUT, throttle: 1 };
    let maxPen = -Infinity;
    let hit = false;
    for (let i = 0; i < HZ * 4; i++) {
      d.step(DT, input);
      maxPen = Math.max(maxPen, obbPen(d));
      if (d.railContactTime > 0) hit = true;
    }
    expect(hit).toBe(true);
    // 穿透 ≤0（对齐后按对齐 OBB 重算钳位）
    expect(maxPen).toBeLessThanOrEqual(1e-3);
    // 车头已对齐护栏切向（|off| < 10°），不是 30°~90° 斜插
    expect(Math.abs(headingOff(d))).toBeLessThan((10 * Math.PI) / 180);
    // 不再永久锁死：末态速度 > 5 m/s（旧式被墙摩擦中和到 0 且 wallLocked=true）
    expect(Math.abs(d.state.speed)).toBeGreaterThan(5);
    expect(d.wallLocked).toBe(false);
    console.log(
      `R20 (1) crash->align: spd=${(d.state.speed / KMH).toFixed(1)} km/h off=${((headingOff(d) * 180) / Math.PI).toFixed(2)}° maxPen=${maxPen.toFixed(5)} locked=${d.wallLocked}`
    );
  });

  it('(2) 平行贴墙 + 油门：沿墙滑行可加油不被锁死（旧式 rc>0.35 无条件削到 0 = 互卡）', () => {
    setTrackMode('nordschleife');
    const d = new Drive();
    d.teleportTo(STRAIGHT_S);
    const f = getTrack().at(STRAIGHT_S);
    const limit = railLimitAt(STRAIGHT_S, DRIVE_MODEL.railLimit, d.halfWidthM, 0);
    d.state.x = f.center.x + f.right.x * limit;
    d.state.z = f.center.z + f.right.z * limit;
    d.state.lateral = limit;
    d.state.heading = Math.atan2(f.tangent.x, f.tangent.z);
    d.state.speed = 10;
    let maxPen = -Infinity;
    for (let i = 0; i < HZ * 3; i++) {
      d.step(DT, { ...IDLE_INPUT, throttle: 1 });
      maxPen = Math.max(maxPen, obbPen(d));
    }
    expect(maxPen).toBeLessThanOrEqual(1e-3);
    // 平行贴墙（steer=0、法向压墙≈0）不触发墙摩擦削停：3s 后仍在加速/行驶
    expect(d.state.speed).toBeGreaterThan(18);
    expect(d.wallLocked).toBe(false);
    console.log(
      `R20 (2) parallel glide: spd=${(d.state.speed / KMH).toFixed(1)} km/h maxPen=${maxPen.toFixed(5)} locked=${d.wallLocked}`
    );
  });

  it('(3) 撞击反馈去重：持续压墙 2.5s 只触发一次 onImpact（不再每 0.35s 冷却到期重复撞）', () => {
    // 6° 斜撞（av>6 重撞）后持续贴墙压住：旧式 cooldown 每 0.35s 到期即再触发
    const d = makeDrive(STRAIGHT_S, 8.0, 30, -25);
    let impacts = 0;
    d.onImpact = () => {
      impacts++;
    };
    const input = { ...IDLE_INPUT, throttle: 1 };
    for (let i = 0; i < HZ * 2.5; i++) d.step(DT, input);
    expect(impacts).toBeGreaterThanOrEqual(1);
    expect(impacts).toBeLessThanOrEqual(2);
    console.log(`R20 (3) sustained contact impacts=${impacts} rc=${d.railContactTime.toFixed(2)} locked=${d.wallLocked}`);
  });

  it('(4) 贴墙压墙仍锁死（V88/V89/V90 契约方向保持）：steer 打向墙 + 油门 3s ⇒ wallLocked', () => {
    const d = makeDrive(STRAIGHT_S, 10.0, 15 * KMH, 0);
    const input = { ...IDLE_INPUT, throttle: 1, steer: 0.3 };
    for (let i = 0; i < HZ * 3; i++) d.step(DT, input);
    expect(d.wallLocked).toBe(true);
    expect(Math.abs(d.state.speed)).toBeLessThan(0.06);
    console.log(`R20 (4) steer-into-wall: locked=${d.wallLocked} spd=${(d.state.speed / KMH).toFixed(3)} km/h rc=${d.railContactTime.toFixed(2)}`);
  });

  it('(5) 多场景斜撞扫描（6 s × 2 侧 × 4 角度）：穿透 ≤0 且无永久斜插锁死', () => {
    const cases = [988, 1024, 3736, 7328, 14160, 18100];
    let maxPen = -Infinity;
    let stuck = 0;
    let worstOff = 0;
    for (const s of cases) {
      for (const side of [1, -1] as const) {
        for (const h of [0.25, 0.5, 0.8, 1.2]) {
          // 车在 lat=±6 处，车头朝该侧护栏偏 h rad
          const d = makeDrive(s, side * 6, 25, ((h * side) * 180) / Math.PI);
          let pen = -Infinity;
          for (let i = 0; i < HZ * 4; i++) {
            d.step(DT, { ...IDLE_INPUT, throttle: 1 });
            pen = Math.max(pen, obbPen(d));
          }
          maxPen = Math.max(maxPen, pen);
          if (d.wallLocked && Math.abs(d.state.speed) < 0.06) {
            stuck++;
            worstOff = Math.max(worstOff, Math.abs(headingOff(d)));
          }
        }
      }
    }
    expect(maxPen).toBeLessThanOrEqual(1e-3);
    // 4s 后仍锁死的只允许「已对齐平行（|off|<5°）等待重新起步」的临界态，不允许斜插卡死
    expect(worstOff).toBeLessThan((5 * Math.PI) / 180);
    expect(stuck).toBeLessThanOrEqual(2);
    console.log(`R20 (5) scan 48 cases maxPen=${maxPen.toFixed(5)} stuck=${stuck} worstOff=${((worstOff * 180) / Math.PI).toFixed(2)}°`);
  });
});

describe('R20 · 手刹物理真实化 + 飘移轮胎阻尼', () => {
  it('(1) 纯手刹直线：减速度受后轴载荷×μ 限制（≈0.4g 而非旧 0.92g 全车满刹）', () => {
    const d = makeDrive(STRAIGHT_S, 0, 100 * KMH);
    for (let i = 0; i < HZ * 0.5; i++) d.step(DT, { ...IDLE_INPUT, handbrake: true });
    const v0 = d.state.speed;
    for (let i = 0; i < HZ * 0.5; i++) d.step(DT, { ...IDLE_INPUT, handbrake: true });
    const decel = (v0 - d.state.speed) / 0.5;
    const expected = DRIVE_MODEL.handbrakeRearLoadFrac * DRIVE_MODEL.tyreMu * 9.81;
    expect(decel).toBeGreaterThan(expected * 0.9);
    expect(decel).toBeLessThan(expected * 1.35);
    expect(decel).toBeLessThan(6); // 非旧式 9+ m/s²
    console.log(`R20 HB (1) straight handbrake decel=${decel.toFixed(2)} m/s² (rear-axle limit ≈${expected.toFixed(2)})`);
  });

  it('(2) 手刹停车无振荡：30km/h 手刹 4s 终速 0、无符号穿越、静止保持', () => {
    const d = makeDrive(STRAIGHT_S, 0, 30 * KMH);
    let crossings = 0;
    let prev = d.state.speed;
    for (let i = 0; i < HZ * 4; i++) {
      d.step(DT, { ...IDLE_INPUT, handbrake: true });
      const v = d.state.speed;
      if (v * prev < 0) crossings++;
      prev = v;
    }
    expect(crossings).toBe(0);
    expect(Math.abs(d.state.speed)).toBeLessThan(1e-6);
    // 倒车状态拉手刹同样停住不振荡
    const r = makeDrive(STRAIGHT_S, 0, -8);
    for (let i = 0; i < HZ * 3; i++) r.step(DT, { ...IDLE_INPUT, handbrake: true });
    expect(Math.abs(r.state.speed)).toBeLessThan(1e-6);
    console.log(`R20 HB (2) stop: crossings=${crossings} v=${d.state.speed.toFixed(6)} revV=${r.state.speed.toFixed(6)}`);
  });

  it('(3) 手刹后轴锁止减速度受路面 μ 限制：砾石「手刹增量减速度」< 沥青（后轴抱死跟着 μ 走）', () => {
    // 扣除各自路面滑行阻力（砾石滚动阻力本身更大），比较「纯手刹增量」：
    //   road: μ≈0.92 ⇒ 0.45·0.92·g ≈ 4.06；gravel(9.3): shoulderFactor≈0.65 ⇒ ≈2.6~3.0
    const oneStep = (lat: number, hb: boolean): number => {
      const d = makeDrive(STRAIGHT_S, lat, 80 * KMH);
      const v0 = d.state.speed;
      d.step(DT, { ...IDLE_INPUT, handbrake: hb });
      return (v0 - d.state.speed) / DT;
    };
    const roadInc = oneStep(0, true) - oneStep(0, false);
    const gravelInc = oneStep(9.3, true) - oneStep(9.3, false);
    expect(roadInc).toBeGreaterThan(3.5);
    expect(gravelInc).toBeGreaterThan(0.5);
    expect(gravelInc).toBeLessThan(roadInc);
    console.log(`R20 HB (3) handbrake increment road=${roadInc.toFixed(2)} gravel=${gravelInc.toFixed(2)} m/s²`);
  });

  it('(4) 飘移轮胎侧滑阻尼：沥青 0.3 slip 比直行多减速 ≈ slipScrubK·μ·g（飘移不再像滑冰）', () => {
    const a0 = makeDrive(STRAIGHT_S, 0, 100 * KMH);
    const b0 = makeDrive(STRAIGHT_S, 0, 100 * KMH);
    b0.state.slip = 0.3;
    const v1 = a0.state.speed;
    const v2 = b0.state.speed;
    a0.step(DT, { ...IDLE_INPUT });
    b0.step(DT, { ...IDLE_INPUT });
    const decelA = (v1 - a0.state.speed) / DT;
    const decelB = (v2 - b0.state.speed) / DT;
    const diff = decelB - decelA;
    const expected = DRIVE_MODEL.slipScrubK * DRIVE_MODEL.tyreMu * 9.81;
    expect(diff).toBeGreaterThan(expected * 0.85);
    expect(diff).toBeLessThan(expected * 1.15);
    console.log(`R20 DRIFT (4) slip scrub diff=${diff.toFixed(3)} m/s² expected≈${expected.toFixed(3)}`);
  });

  it('(5) 手刹起漂后松手刹：后轴抓地恢复 + 车头自回正（yaw 反向阻尼）且滑移角衰减、无自旋', () => {
    const d = makeDrive(STRAIGHT_S, 0, 80 * KMH);
    const input = { ...IDLE_INPUT, steer: 1 };
    let maxSlip = 0;
    let maxYaw = 0;
    for (let i = 0; i < HZ * 1.2; i++) {
      input.handbrake = true;
      d.step(DT, input);
      maxSlip = Math.max(maxSlip, Math.abs(d.state.slip));
      maxYaw = Math.max(maxYaw, Math.abs(d.state.yawRate));
    }
    expect(d.state.rearGrip).toBeLessThan(0.5);
    const slipEndDrift = Math.abs(d.state.slip);
    expect(slipEndDrift).toBeGreaterThan(0.25);
    input.handbrake = false;
    input.steer = 0;
    let sawAlignYaw = false;
    for (let i = 0; i < HZ * 1.5; i++) {
      d.step(DT, input);
      // 松手刹后自回正：滑移角为负、yaw 出现反向（回正方向）分量（旧式 yaw 直接指数归零）
      if (d.state.slip < -0.05 && d.state.yawRate < -0.02) sawAlignYaw = true;
    }
    expect(d.state.rearGrip).toBeGreaterThan(0.9);
    expect(Math.abs(d.state.slip)).toBeLessThan(0.06);
    expect(sawAlignYaw).toBe(true);
    expect(maxSlip).toBeLessThan(0.62);
    expect(maxYaw).toBeLessThan(1.1);
    console.log(
      `R20 DRIFT (5) maxSlip=${maxSlip.toFixed(3)} maxYaw=${maxYaw.toFixed(3)} slipEnd=${d.state.slip.toFixed(3)} grip=${d.state.rearGrip.toFixed(3)} alignYaw=${sawAlignYaw}`
    );
  });
});
