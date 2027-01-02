/**
 * R8 守卫 · 极端工况两则（GT3 压路肩 + 贴墙甩尾）
 *
 * ① 上坡压路肩不再被「纵坡跟随速度」弹飞（Drive.ts `gradeKick = 1.15·max(0, v·grade)`）：
 *    s=12700（13% 上坡，Ex-Mühle 段）100km/h 4° 斜压路缘，旧版 `this.vy > 0.02` 把上坡贴地时
 *    vy≈v·grade≈3.5 m/s 当作上抛初速 ⇒ 26 帧 airborne、maxYaw 0.093（yaw×0.2）；R8 贴表
 *    ⇒ air=0、maxYaw 0.136（方向校正保留）。
 * ② 护栏 OBB 不再截断 headingOffset（±0.6 → ±π/2，Drive.ts）：
 *    s=18100 直道（基准护栏内缘 11.1），车在 lat=9.7 以 45°/60°/75° 斜贴墙 60km/h：
 *    旧版钳 0.6 使 proj 低估 ⇒ 车角点越护栏内缘 0.25/0.44/0.42 m；R8 全 0。
 */
import { describe, expect, it } from 'vitest';
import { Drive, IDLE_INPUT } from '../src/core/Drive';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { CAR_HALF_LENGTH, railInnerAt } from '../src/track/guardrail';

const DT = 1 / 120;

function wrap(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

type Priv = { airborne: boolean; vy: number; halfWidthM?: number };

function place(S: number, lat: number, speed: number, deg = 0): Drive {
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
  d.state.speed = speed;
  d.state.heading = rh + (deg * Math.PI) / 180;
  return d;
}

describe('R8 · 上坡压路肩不被纵坡跟随速度误判腾空', () => {
  it('s=12700 13% 上坡 100km/h 4° 斜压路缘 0.9s：airborne 0 帧（旧版 26 帧）、yaw 不被削', () => {
    const d = place(12700, 7.2, 100 / 3.6, 4);
    const priv = d as unknown as Priv;
    let air = 0;
    let maxYaw = 0;
    for (let i = 0; i < Math.round(0.9 / DT); i++) {
      d.step(DT, { ...IDLE_INPUT });
      if (priv.airborne) air++;
      maxYaw = Math.max(maxYaw, Math.abs(d.state.yawRate));
    }
    console.log(`R8: 上坡压缘 air=${air} maxYaw=${maxYaw.toFixed(3)} (旧版 air=26 / maxYaw=0.093)`);
    expect(Number.isFinite(d.state.x + d.state.y + d.state.speed + d.state.lateral)).toBe(true);
    expect(air).toBe(0);
    expect(maxYaw).toBeGreaterThan(0.11);
  });

  it('平路对照（s=18100 下坡/平段）中心线 100km/h 2s 不误触发腾空、数值有界', () => {
    const d = place(18100, 0, 100 / 3.6);
    const priv = d as unknown as Priv;
    let air = 0;
    for (let i = 0; i < Math.round(2.0 / DT); i++) {
      d.step(DT, { ...IDLE_INPUT });
      if (priv.airborne) air++;
    }
    console.log(`R8: 平路中心线直行 air=${air} maxVy=${Math.abs(priv.vy).toFixed(2)}`);
    expect(air).toBe(0);
  });
});

describe('R8 · 护栏 OBB 大角度甩尾不被 headingOffset 钳截断', () => {
  for (const deg of [45, 60, 75]) {
    it(`lat=9.7、${deg}° 斜贴墙 60km/h 0.6s：车 OBB 角点不越护栏内缘（旧版残差 0.25~0.44m → 0）`, () => {
      setTrackMode('nordschleife');
      const d = place(18100, 9.7, 60 / 3.6, deg);
      const priv = d as unknown as Priv;
      const hw = priv.halfWidthM ?? 1.1932;
      let maxPen = -Infinity;
      for (let i = 0; i < Math.round(0.6 / DT); i++) {
        d.step(DT, { ...IDLE_INPUT });
        const ff = getTrack().at(d.state.s);
        // 铁律：at() 返回共享对象 ⇒ 立刻拷出标量
        const cx = ff.center.x;
        const cz = ff.center.z;
        const rxx = ff.right.x;
        const rzz = ff.right.z;
        const tx = ff.tangent.x;
        const tz = ff.tangent.z;
        const lat = (d.state.x - cx) * rxx + (d.state.z - cz) * rzz;
        const off = wrap(d.state.heading - Math.atan2(tx, tz));
        const proj = hw * Math.abs(Math.cos(off)) + CAR_HALF_LENGTH * Math.abs(Math.sin(off));
        const pen = Math.abs(lat) + proj - railInnerAt(d.state.s);
        if (pen > maxPen) maxPen = pen;
      }
      console.log(`R8: OBB ${deg}° maxPen=${maxPen.toFixed(4)}m`);
      expect(Number.isFinite(maxPen)).toBe(true);
      expect(maxPen).toBeLessThanOrEqual(1e-3);
    });
  }

  it('小角度（10/20/34°）贴墙行为重定基线（R20 车头对齐后，遮挡残差 0；maxLat 9.46/9.87/9.82）', () => {
    // ⚠ R20 重定基线：旧契约 [9.44, 9.03, 8.57] 是「首帧直接钳到 railInner−proj(初始角)」的
    //   静态值（无接触回正力矩 ⇒ 车保持 10/20/34° 斜插，OBB 投影恒定偏大、被钳得更靠内）。
    //   R20 贴墙接触力学（Drive.ts §8 railAlignK/railAlignMaxRate）：斜贴墙时车头被墙挤正
    //   沿墙滑行，headingOffset→0、OBB 投影随之减小 ⇒ 车可贴到真正的平行极限（≈railInner−半宽
    //   =11.10−1.20=9.90）：10° 基本不变（9.46），20°/34° 对齐后滑到 9.87/9.82。
    //   物理方向正确（真实撞墙不斜插卡死）；穿透 ≤1e-3 仍由上方循环内断言锁定（实测 maxPen=0）。
    setTrackMode('nordschleife');
    const out: number[] = [];
    for (const deg of [10, 20, 34]) {
      const d = place(18100, 9.7, 60 / 3.6, deg);
      const priv = d as unknown as Priv;
      const hw = priv.halfWidthM ?? 1.1932;
      let maxPen = -Infinity;
      let maxLat = 0;
      for (let i = 0; i < Math.round(0.6 / DT); i++) {
        d.step(DT, { ...IDLE_INPUT });
        const ff = getTrack().at(d.state.s);
        const cx = ff.center.x;
        const cz = ff.center.z;
        const rxx = ff.right.x;
        const rzz = ff.right.z;
        const tx = ff.tangent.x;
        const tz = ff.tangent.z;
        const lat = (d.state.x - cx) * rxx + (d.state.z - cz) * rzz;
        const off = wrap(d.state.heading - Math.atan2(tx, tz));
        const proj = hw * Math.abs(Math.cos(off)) + CAR_HALF_LENGTH * Math.abs(Math.sin(off));
        const pen = Math.abs(lat) + proj - railInnerAt(d.state.s);
        if (pen > maxPen) maxPen = pen;
        maxLat = Math.max(maxLat, Math.abs(d.state.lateral));
      }
      expect(maxPen).toBeLessThanOrEqual(1e-3);
      out.push(Number(maxLat.toFixed(2)));
    }
    console.log(`R8: OBB 小角度 maxLat=${out.join('/')}`);
    expect(out).toEqual([9.46, 9.87, 9.82]);
  });
});
