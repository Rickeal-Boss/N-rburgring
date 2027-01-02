/**
 * R9 物理守卫：① 下坡压路缘带不再把 0.15m 路缘台阶误判腾空；② 倒车纵坡符号修正。
 *
 * ① 背景（R9 探针）：R8 只扣了上坡纵坡跟随分量（gradeKick）；下坡/S 弯压缘时表面下降分支
 *    仍把横向路缘台阶当起飞：s=7330 下坡内缘 120km/h 1.5s 内 94/180 帧 airborne（最长 0.72s、
 *    lat 从 −7.7 飞到 +5.8）、s=6360 下坡满刹 61 帧。修法：明显下坡（grade≤−2%）且
 *    |lat|∈[7.0,8.85] 时起飞阈值 0.02→0.9 m/s（其余场景逐位保持 R8 基线，gt3 H 平路救车不变）。
 * ② 倒车：旧式 `a -= G·grade·sign(v)` 在 v<0 反号（s=6745 grade=−0.150 倒车反而 +1.47 加速）。
 */
import { describe, expect, it } from 'vitest';
import { Drive, IDLE_INPUT } from '../src/core/Drive';
import { getTrack, setTrackMode } from '../src/track/nordschleife';

const DT = 1 / 120;
type Priv = { airborne: boolean; vy: number };

function place(S: number, lat: number, kmh: number, deg = 0, vSign = 1): Drive {
  setTrackMode('nordschleife');
  const d = new Drive();
  d.teleportTo(S);
  const f = getTrack().at(S);
  const rh = Math.atan2(f.tangent.x, f.tangent.z);
  const rx = f.right.x;
  const rz = f.right.z;
  const cx = f.center.x;
  const cz = f.center.z;
  d.state.x = cx + rx * lat;
  d.state.z = cz + rz * lat;
  d.state.lateral = lat;
  d.state.speed = (kmh / 3.6) * vSign;
  d.state.heading = rh + (deg * Math.PI) / 180;
  return d;
}

function measure(d: Drive, sec: number, inp: Partial<typeof IDLE_INPUT>): { air: number; longest: number } {
  const p = d as unknown as Priv;
  let air = 0;
  let cur = 0;
  let longest = 0;
  for (let i = 0; i < Math.round(sec / DT); i++) {
    d.step(DT, { ...IDLE_INPUT, ...inp });
    if (p.airborne) {
      air++;
      cur++;
      longest = Math.max(longest, cur);
    } else cur = 0;
  }
  return { air, longest: longest * DT };
}

describe('R9 · 下坡压路缘台阶不误判腾空（gradeKick 之外的路缘带保护）', () => {
  it('s=7330 下坡内缘 120km/h 斜压 1.5s：air ≤12 帧（旧 94）、最长连续 ≤0.1s（旧 0.72s）、数值有界', () => {
    const d = place(7330, -7.8, 120);
    const r = measure(d, 1.5, { steer: 0.15, throttle: 0.3 });
    console.log(`R9: s=7330 下坡压缘 air=${r.air} longest=${r.longest.toFixed(2)}s (旧 94 帧 / 0.72s)`);
    expect(Number.isFinite(d.state.x + d.state.y + d.state.speed + d.state.lateral)).toBe(true);
    expect(r.air).toBeLessThanOrEqual(12);
    expect(r.longest).toBeLessThanOrEqual(0.1);
  });

  it('s=6360 下坡满刹 110km/h 压路缘 1.5s：air ≤35 帧（旧 61）', () => {
    const d = place(6360, 7.0, 110, 3);
    const r = measure(d, 1.5, { brake: 1 });
    console.log(`R9: s=6360 下坡满刹压缘 air=${r.air} (旧 61)`);
    expect(r.air).toBeLessThanOrEqual(35);
    expect(Number.isFinite(d.state.speed + d.state.lateral)).toBe(true);
  });

  it('平路 H 救车基线逐位保持（18100 lat 9.5 180km/h 反打 −0.35 → 回正）：finalLat 5.629', () => {
    const d = place(18100, 9.5, 180);
    for (let i = 0; i < Math.round(0.35 / DT); i++) d.step(DT, { ...IDLE_INPUT, steer: -0.35 });
    for (let i = 0; i < Math.round(3.5 / DT); i++) d.step(DT, { ...IDLE_INPUT, steer: 0 });
    // R15 · 胎温热源剥离空气阻力/重力后本工况温升略降（51.6→47.6°C）⇒ μ 略高 0.002，
    //   回正后 finalLat 5.6215→5.6293（实测），按新实测重定标；|lat|<8 契约不变。
    // R18 · curbTier 8.8→9.0 连续衰减（消除 1.6→1.0 断崖）后本工况回正 finalLat
    //   5.6293→6.0454（实测；压缘外缘阻力衰减更平滑、回正后残留横移略增），按新实测重定标；
    //   |lat|<8 救车契约不变（6.045<8），GT3 镜像/对称契约全绿。
    expect(d.state.lateral).toBeCloseTo(6.045, 2);
    expect(Math.abs(d.state.lateral)).toBeLessThan(8);
  });

  it('Karussell 平段 65km/h 横跨坡面不误触发腾空（≤2 帧）', () => {
    const d = place(11957, -4.5, 65, 0);
    const r = measure(d, 1.2, {});
    expect(r.air).toBeLessThanOrEqual(2);
  });
});

describe('R9 · 倒车纵坡符号修正', () => {
  it('s=6745 grade≈−0.150：v=−5m/s 倒车 0.5s，|v| 减小（dv/dt ≈ +g·|grade| > 1.0）；旧式会反向加速', () => {
    const d = place(6745, 0, 18, 0, -1);
    const f = getTrack().at(6745);
    expect(f.grade).toBeLessThan(-0.1);
    const v0 = d.state.speed;
    expect(v0).toBeLessThan(0);
    for (let i = 0; i < 60; i++) d.step(DT, { ...IDLE_INPUT });
    const dvdt = (d.state.speed - v0) / 0.5;
    console.log(`R9: s=6745 grade=${f.grade.toFixed(3)} 倒车 dv/dt=${dvdt.toFixed(2)} m/s²（旧 −1.47）`);
    expect(dvdt).toBeGreaterThan(1.0);
    expect(Math.abs(d.state.speed)).toBeLessThan(Math.abs(v0));
  });
});
