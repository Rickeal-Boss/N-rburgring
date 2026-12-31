/**
 * V61 AC 式路面拱度（road crown）回归。
 *
 * 双证（V52 铁律：拟真符号/幅值必须数值测试，vision/像素对 <1° 细动作不可靠）：
 *  1) 纯函数 —— surfaceHeight 的 crown 叠加：中心高 / 边缘低（抛物线 1-(ax/7)²）、
 *     中心高差≈ROAD_CROWN、Karussell 混凝土碗底 crown 全抑制（平面）、左右对称、
 *     路缘（ax≥7）/路肩零改动、KERB_LIP/gripAt 零改。
 *  2) 积分探针 —— Drive 在无 bank 直道：居中（lat=0，crown 对称 ⇒ 无附加 surfTilt）
 *     |roll|<0.01；偏置（lat=3.5，crown 坡度 ⇒ 可测 ~1° 拱度侧倾）|roll|>0.005 且
 *     偏置滚转幅值 > 居中（⚠ 不断言符号，V52 铁律）。
 *
 * ⚠ 与 spec 差异（已报 team-lead）：Karussell「碗底平面」不比较 sh(0)-sh(7)≈0 ——
 *    Karussell 有 30° bank（right.y≈-0.29），center 与 edge 的 bank 项 right.y·7≈2.05m
 *    不抵消，该断言数学上不成立；改为直接断言 crownHeightAt 在 concrete 带中心/中/缘
 *    全为 0（真「无拱凸起的平面」契约）。
 */
import { describe, expect, it } from 'vitest';
import { surfaceHeight, KERB_LIP, gripAt, ROAD_CROWN, crownHeightAt } from '../src/track/surface';
import { getTrack, KARUSSELL_S } from '../src/track/nordschleife';
import { Drive, IDLE_INPUT, type DriveInput } from '../src/core/Drive';
import { clamp } from '../src/util/math';

const HZ = 120;
const DT = 1 / HZ;
/** 无 bank 直道（实测 |f.right.y|=0，up.y≈1，见探针） */
const STRAIGHT_S = 18350;

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}

describe('V61 road crown', () => {
  it('平坦段拱度：中心明显高于边缘（抛物线，>5cm）', () => {
    const track = getTrack();
    const f = track.at(STRAIGHT_S);
    expect(Math.abs(f.right.y)).toBeLessThan(0.01); // 确为无 bank 段
    // sh(0)-sh(6.5) = up.y·(crown(0)-crown(6.5)) ≈ 1·(0.12-0.0165) = 0.1035 > 0.05
    expect(surfaceHeight(STRAIGHT_S, 0) - surfaceHeight(STRAIGHT_S, 6.5)).toBeGreaterThan(0.05);
    // 单调：中心 > 半宽 > 近缘
    expect(surfaceHeight(STRAIGHT_S, 0)).toBeGreaterThan(surfaceHeight(STRAIGHT_S, 3.5));
    expect(surfaceHeight(STRAIGHT_S, 3.5)).toBeGreaterThan(surfaceHeight(STRAIGHT_S, 6.5));
  });

  it('中心高差≈ROAD_CROWN（无 bank 段 sh(0)-sh(7)）', () => {
    // ax=7 处 crownProfile(7)=0 ⇒ sh(0)-sh(7)=up.y·ROAD_CROWN·fade ≈ 0.12（±0.01）
    const d = surfaceHeight(STRAIGHT_S, 0) - surfaceHeight(STRAIGHT_S, 7);
    expect(Math.abs(d - ROAD_CROWN)).toBeLessThan(0.01);
  });

  it('Karussell 碗底平面：concrete 带内 crown 全抑制（中心/中/缘全 0）', () => {
    // 真实 Karussell 碗底是平面混凝土（无排水拱）。crownFade 在 d<75 内恒 0，
    // 故 center/mid/edge 的 crownHeightAt 全 0 ⇒ 无拱凸起，混凝土贴条不穿模。
    expect(crownHeightAt(KARUSSELL_S, 0)).toBe(0);
    expect(crownHeightAt(KARUSSELL_S, 3.5)).toBe(0);
    expect(crownHeightAt(KARUSSELL_S, 7)).toBe(0);
    // 过渡区（d∈[75,105]）平滑渐变：d=80 微拱、d=90 半拱、d=110 全拱
    expect(crownHeightAt(KARUSSELL_S - 80, 0)).toBeGreaterThan(0);
    expect(crownHeightAt(KARUSSELL_S - 80, 0)).toBeLessThan(ROAD_CROWN);
    expect(Math.abs(crownHeightAt(KARUSSELL_S - 90, 0) - ROAD_CROWN / 2)).toBeLessThan(0.01);
    expect(crownHeightAt(KARUSSELL_S - 110, 0)).toBeCloseTo(ROAD_CROWN, 6);
  });

  it('左右对称：sh(l)-sh(0) ≈ sh(-l)-sh(0)（无 bank 段，±1e-9）', () => {
    const l = 3.0;
    const dl = surfaceHeight(STRAIGHT_S, l) - surfaceHeight(STRAIGHT_S, 0);
    const dm = surfaceHeight(STRAIGHT_S, -l) - surfaceHeight(STRAIGHT_S, 0);
    expect(Math.abs(dl - dm)).toBeLessThan(1e-9);
  });

  it('零改：KERB_LIP===0.15、路缘 ax≥7 无 crown、gripAt 与 crown 无关', () => {
    expect(KERB_LIP).toBe(0.15);
    // 路缘段（7<ax≤8.4）与之外：crownProfile(ax≥7)=0 ⇒ crownHeightAt=0（剖面逐位同原）
    expect(crownHeightAt(STRAIGHT_S, 7.5)).toBe(0);
    expect(crownHeightAt(STRAIGHT_S, 8.4)).toBe(0);
    // gripAt 纯函数（签名不变，不依赖 crown）：确定性 + 量级带 + Karussell μ 降
    expect(gripAt(STRAIGHT_S, 0)).toBe(gripAt(STRAIGHT_S, 0));
    for (const l of [0, 2, 5]) {
      const g = gripAt(STRAIGHT_S, l);
      expect(g).toBeGreaterThan(0.9);
      expect(g).toBeLessThan(1.1);
    }
    // R3：Karussell μ 降只在**内板带**（lateral ≤ KARUSSELL_SLAB_EDGE=-1.8）；外沥青不降
    // （同 s 的 patch 因子相同 ⇒ 比值精确 = karr 乘数 0.9）
    const slab = gripAt(KARUSSELL_S, -4.5);
    const asph = gripAt(KARUSSELL_S, 4.0);
    expect(asph).toBeGreaterThan(0.95); // 外沥青：无 10% 降（仅 patch ±3%）
    expect(slab / asph).toBeCloseTo(0.9, 9); // 内板混凝土：μ 降 10%（<沥青 1.02 基线）
  });

  it('Drive 积分探针：居中 |roll| 小、偏置 |roll|>0.005 且幅值大于居中', () => {
    const track = getTrack();
    const runDrive = (lat: number): { rollAvg: number; lateral: number } => {
      const drive = new Drive();
      drive.teleportTo(STRAIGHT_S);
      const f = track.at(STRAIGHT_S);
      drive.state.x = f.center.x + f.right.x * lat;
      drive.state.z = f.center.z + f.right.z * lat;
      drive.state.heading = Math.atan2(f.tangent.x, f.tangent.z);
      const input = makeInput();
      const tail: number[] = [];
      for (let i = 0; i < HZ * 3.0; i++) {
        input.throttle = clamp((13.3 - drive.state.speed) * 1.5, 0, 1);
        drive.step(DT, input);
        tail.push(drive.state.roll);
      }
      const win = tail.slice(HZ * 2); // 稳态后 1s（已过加速段）
      const avg = win.reduce((a, b) => a + b, 0) / win.length;
      return { rollAvg: avg, lateral: drive.state.lateral };
    };
    const cen = runDrive(0);
    const off = runDrive(3.5);
    // 居中：crown 对称 ⇒ 无附加 surfTilt（仅残余悬挂），|roll|<0.01
    expect(Math.abs(cen.rollAvg)).toBeLessThan(0.01);
    // 偏置：crown 造成可测 ~1° 拱度侧倾
    expect(Math.abs(off.rollAvg)).toBeGreaterThan(0.005);
    // 偏置滚转幅值 > 居中（只比幅值，不断言符号）
    expect(Math.abs(off.rollAvg)).toBeGreaterThan(Math.abs(cen.rollAvg));
    // 车仍留在偏置位（lat≈3.5，未滑回中心）
    expect(Math.abs(off.lateral)).toBeGreaterThan(2.5);
  });
});
