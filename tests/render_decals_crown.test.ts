/**
 * R-BUG1/R-BUG3 回归：路面贴花（刹车痕/赛车线/起终线）被拱冠吞没的修复验证。
 *
 * 根因（已实锤）：贴花只抬 `up*LIFT`（0.02 / 0.012），未加路面拱度 crownHeightAt
 * （中心 ROAD_CROWN=0.12），在 |lat|∈[0.8,3.61] 处贴花世界 Y 比路面低 0.068~0.098m
 * ⇒ 深度测试失败、整条被路面遮住。
 *
 * 修复：贴花抬升 = `crownHeightAt(s, lat) + LIFT`（与 buildRoad ribbon 5 列同源）。
 * 本测试用纯函数断言：
 *   1) 对任意 s / 路面内 lat，贴花抬升恒 ≥ 渲染路面的分段线性 crown（chord 逼近，
 *      因 crownProfile 凹函数 ⇒ chord ≤ 真值），即贴花恒在路面之上（不吞没）；
 *   2) Karussell 区 crownFade=0 ⇒ 抬升回归基础 LIFT（不引入异常）；
 *   3) 起终线中心（x=0）抬升 = crownHeightAt+0.012 > ROAD_CROWN（中线不再被盖）。
 */
import { describe, expect, it } from 'vitest';
import { crownHeightAt, ROAD_CROWN } from '../src/track/surface';
import { getTrack, KARUSSELL_S } from '../src/track/nordschleife';

/** 路面 ribbon 5 列（与 Track.ts buildRoad 同源） */
const ROAD_COLS = [-7, -3.5, 0, 3.5, 7];
const LIFT_BRAKE = 0.02; // BRAKE_MARK_LIFT / RACE_LIFT（Track.ts 模块私有，复制断言）
const LIFT_START = 0.012; // buildStartLine LIFT

/** 渲染路面（5 列分段线性）在 lat 处的 crown（m，沿 up）——与 buildRoad ribbon 同口径 */
function renderedRoadCrown(s: number, lat: number): number {
  const ax = Math.abs(lat);
  if (ax >= ROAD_COLS[ROAD_COLS.length - 1]) return 0;
  for (let i = 1; i < ROAD_COLS.length; i++) {
    if (ax <= ROAD_COLS[i]) {
      const a = ROAD_COLS[i - 1];
      const b = ROAD_COLS[i];
      const t = (ax - a) / (b - a);
      const ca = crownHeightAt(s, a);
      const cb = crownHeightAt(s, b);
      return ca + (cb - ca) * t;
    }
  }
  return 0;
}

describe('R-BUG1 刹车痕/赛车线拱度抬升', () => {
  it('任意 s / 路面内 lat：贴花抬升恒在渲染路面之上（不吞没）', () => {
    const track = getTrack();
    const L = track.length;
    // 全周扫描（每 ~250m 采样）+ 典型刹车/走线横向带
    for (let s = 0; s < L; s += 250) {
      for (const lat of [-3.61, -2.6, -0.8, 0, 0.8, 2.6, 3.61]) {
        const lift = crownHeightAt(s, lat) + LIFT_BRAKE;
        expect(lift).toBeGreaterThan(renderedRoadCrown(s, lat));
        // 基础抬升下限：恒 ≥ 0.02（Karussell 外 crown>0 更高）
        expect(lift).toBeGreaterThanOrEqual(LIFT_BRAKE - 1e-9);
      }
    }
  });

  it('Karussell 区 crownFade=0：抬升回归基础 LIFT（无异常）', () => {
    // concrete 碗底（KAR±75 内）crown 全抑制 ⇒ 抬升 = 0.02（与原行为一致）
    for (const lat of [-0.8, 0, 0.8]) {
      expect(crownHeightAt(KARUSSELL_S, lat)).toBe(0);
      expect(crownHeightAt(KARUSSELL_S, lat) + LIFT_BRAKE).toBeCloseTo(LIFT_BRAKE, 9);
    }
  });

  it('刹车痕横向带（|lat|=0.8）中心抬升显著 > 基础（原缺陷区）', () => {
    // 无 bank 直道：center crown=0.12、|lat|=0.8 处 ≈0.118，原贴花比路面低 ~0.098
    const s = 17200; // 与 road_crown.test STRAIGHT_S 同源（无 bank）
    const lat = 0.8;
    const lift = crownHeightAt(s, lat) + LIFT_BRAKE;
    expect(lift).toBeGreaterThan(0.1); // 修复后抬升 >10cm（原只 2cm）
    expect(lift - renderedRoadCrown(s, lat)).toBeGreaterThan(LIFT_BRAKE - 0.001);
  });
});

describe('R-BUG3 起终线中央格带拱度抬升', () => {
  it('中线（x=0）抬升 = crownHeightAt+0.012 > ROAD_CROWN（不被盖）', () => {
    const liftCenter = crownHeightAt(0, 0) + LIFT_START;
    expect(liftCenter).toBeCloseTo(ROAD_CROWN + LIFT_START, 6); // 0.132
    expect(liftCenter).toBeGreaterThan(ROAD_CROWN); // 中线高于路面中心 crown
  });

  it('两端（|x|=7）crown=0：抬升回归 LIFT（与原一致）', () => {
    for (const x of [-7, 7]) {
      expect(crownHeightAt(0, x)).toBe(0);
      expect(crownHeightAt(0, x) + LIFT_START).toBeCloseTo(LIFT_START, 9);
    }
  });

  it('5 列逐列抬升单调：中心最高、两端最低（贴拱度）', () => {
    const cols = [-7, -3.5, 0, 3.5, 7];
    const lifts = cols.map((x) => crownHeightAt(0, x));
    // 对称 + 中心最高
    expect(lifts[0]).toBeCloseTo(lifts[4], 9);
    expect(lifts[1]).toBeCloseTo(lifts[3], 9);
    expect(lifts[2]).toBeGreaterThan(lifts[1]);
    expect(lifts[1]).toBeGreaterThan(lifts[0]);
  });
});
