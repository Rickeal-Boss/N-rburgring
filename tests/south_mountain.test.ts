/**
 * V74 · 南环山体高于道路 回归（V79 远带衰减 + 函数-网格同源）+ V80 折返带下沉窗。
 *
 * V73 给 surface.ts 加 SUED_MOUNTAIN_SECTIONS（南环 7.747km s 帧独立），mountainRise 按
 * getCurrentMode() 路由。铁律：|x|≤24 起伏恒 0（路肩/路面零顶穿）。
 *
 * V79 修复（南环黑天 + 物件贴地错位，一次实现两病同源）：
 *   ① 远带衰减：南环横向抬升形状改为列断点分段线性 `[60,0]→[120,0.156]→[220,0.741]→[420,0]`，
 *      峰在 lat=220（0.741·amp），lat≥420 完全归基线（无翻顶远带）；
 *   ② 函数-网格同源：terrainHeight 所有随 lat 变化分量在 GRID_COLS 列间分段线性
 *      （= Landscape 网格列间线性渲染），列值不变 ⇒ 渲染零变化、物件贴地误差 → 0。
 *
 * V80（P0-1 黑天根因修法）：
 *   ③ 新增 suedFoldSink：南环折返带地形下沉窗（s∈[4940,5230]、lat∈[-800,-420]，峰值 -19m）。
 *      真根因 = 赛道高程剖面 + 闭合环地形带自相交（折返带地形从 s≈4682-5225 高段折返到
 *      s=5800 低谷相机前上方 3-110m）。因 mountainRise 在 lat>420 归 0，改山体形状修不好，
 *      只能下沉折返带地形打开天空（s=5800 相机 0-30° 视线探针实测 maxBlockedDeg=-1，全开）。
 *
 * ⚠ 断言阈值说明：建议书原判据「lat=300 > roadY+amp·0.5 / lat=220 > roadY+amp·0.5」按新
 *   峰值形状**不可达**（PROFILE@220=−3.6 + bumps/hf 基座 ~−3.4 ⇒ 净升幅 = 0.741·amp − ~7m，
 *   amp=18 时仅 ~7.5m < 0.5·18=9m）。本测试按「近带山体仍明显高于路面」语义放宽：
 *   峰 lat=220 > roadY+amp·0.25、lat=300 > roadY、lat=120 抬升存在（mountainRise>0）。
 */
import { describe, expect, it } from 'vitest';
import {
  terrainHeight,
  surfaceHeight,
  mountainRise,
  suedFoldSink,
  crownHeightAt,
  GRID_COLS,
  SUED_SINK_PEAK
} from '../src/track/surface';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { COLUMNS } from '../src/render/Landscape';
import { makeLcg } from '../src/util/math';

/** 南环山体段（SUED_MOUNTAIN_SECTIONS = [1500,700,18]/[3600,800,22]/[5800,750,20]） */
const SECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [1500, 700, 18],
  [3600, 800, 22],
  [5800, 750, 20]
];

/** Landscape.COLUMNS（render/Landscape.ts 导出）—— 与 surface.GRID_COLS 逐位一致的静态真源。
 *  V81 起从真实渲染模块导入（替代硬编码副本，P1-C），断言逐位相等锁「渲染列=函数列」同源。 */
const LANDSCAPE_COLUMNS: readonly number[] = COLUMNS;

/** 真实网格口径：列间线性插值（= 已渲染网格在 lat 处的高程；用导出 GRID_COLS 全列） */
function gridLinearInterp(s: number, lat: number): number {
  if (lat <= GRID_COLS[0]) return terrainHeight(s, GRID_COLS[0]);
  const last = GRID_COLS[GRID_COLS.length - 1];
  if (lat >= last) return terrainHeight(s, last);
  for (let i = 1; i < GRID_COLS.length; i++) {
    if (lat <= GRID_COLS[i]) {
      const a = GRID_COLS[i - 1];
      const b = GRID_COLS[i];
      const t = (lat - a) / (b - a);
      return terrainHeight(s, a) + (terrainHeight(s, b) - terrainHeight(s, a)) * t;
    }
  }
  return terrainHeight(s, last);
}

/**
 * 网格环间线性（s 向）—— Landscape 每 ~8m 一 ring、环间线性渲染 ⇒ 已渲染网格在 s 处
 * （非 ring 中心）的高程期望。⚠ 与 `gridLinearInterp`（lat 向）正交：本函数只做 s 向。
 * 注意 surface.ts 的 terrainHeight(s,col) 用**连续 s**（hf 的 sin 周期 ~35m、sink ramp 170m），
 * 而网格按 ring 采样后环间线性 ⇒ 两者在 s 向有残差（V82 P2-B 口径 ≤0.25m，对驾驶零影响）。
 */
function ringLinearInterp(s: number, col: number): number {
  const track = getTrack();
  const spacing = 8;
  const n = Math.max(8, Math.round(track.length / spacing));
  const step = track.length / n;
  const s0 = Math.floor(s / step) * step;
  const s1 = s0 + step;
  const t = (s - s0) / step;
  return terrainHeight(s0, col) + (terrainHeight(s1, col) - terrainHeight(s0, col)) * t;
}

describe('南环山体（V74 回归 · V79 远带衰减 + 函数-网格同源 · V80 折返带下沉窗）', () => {
  it('GRID_COLS 与 Landscape 渲染列逐位一致（函数-网格同源的静态锚）', () => {
    expect(GRID_COLS).toEqual(LANDSCAPE_COLUMNS);
  });

  it('山体段近带（峰 lat=220）仍明显高于路面，lat=300 仍高于路面', () => {
    setTrackMode('suedschleife');
    for (const [sc, , amp] of SECTIONS) {
      const roadY = surfaceHeight(sc, 0);
      // 峰在 lat=220：0.741·amp 抬升，扣 PROFILE/bumps/hf 基座（~−7m）后仍明显高于路面
      expect(terrainHeight(sc, 220)).toBeGreaterThan(roadY + amp * 0.25);
      // lat=300 衰减中（0.4446·amp）仍高于路面
      expect(terrainHeight(sc, 300)).toBeGreaterThan(roadY);
      // 近带 lat=120 山体抬升存在（0.156·amp）
      expect(mountainRise(sc, 120)).toBeGreaterThan(0);
    }
  });

  it('远带 lat≥420 抬升恒 0（V79 判据：无翻顶远带）', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      expect(mountainRise(sc, 420)).toBe(0);
      expect(mountainRise(sc, 800)).toBe(0);
      expect(mountainRise(sc, 1400)).toBe(0);
    }
  });

  it('函数-网格同源：terrainHeight = GRID_COLS 列间线性插值（真实网格口径，maxErr≈0）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    const check = (s: number, lat: number) => {
      const err = Math.abs(terrainHeight(s, lat) - gridLinearInterp(s, lat));
      if (err > maxErr) maxErr = err;
      expect(err).toBeLessThan(0.5);
    };
    // 负侧 lat（-30..-420）+ 下沉窗内 s（含折返带）
    for (let lat = -30; lat >= -420; lat -= 5) {
      check(5200, lat);
      check(5000, lat);
      check(5050, lat);
    }
    // 远带 420/800/1400（正负两侧）
    for (const lat of [420, 800, 1400, -420, -800, -1400]) {
      check(5200, lat);
      check(3600, lat);
    }
    // 非峰中心 s（2200/4300）+ 既有山体段
    for (const s of [2200, 4300, 1500, 3600, 5800]) {
      for (let lat = 30; lat <= 420; lat += 10) check(s, lat);
      for (let lat = -420; lat <= -30; lat += 10) check(s, lat);
    }
    console.log('[south] 网格同源 maxErr =', maxErr, '（真实网格口径期望≈0）');
    expect(maxErr).toBeLessThan(0.5);
  });

  it('V81 山体沿 s 起伏（打破均匀圆顶）且峰仍高于路面（「山体高于路」保持）', () => {
    setTrackMode('suedschleife');
    // 起伏：同一段窗内 mountainRise@220 随 s 变化（非均匀圆顶；裸坡读作人工坡的修法）
    const r1 = mountainRise(3600, 220);
    const r2 = mountainRise(3450, 220);
    const r3 = mountainRise(3750, 220);
    expect(Math.max(r1, r2, r3) - Math.min(r1, r2, r3)).toBeGreaterThan(1);
    // 峰仍高于路面：各段中心及 ±120m 处 lat=220 均在**该处**路面上方（起伏不把峰压到路下；
    // ⚠ 用同 s 路面比较 —— 路面沿 s 有坡度，段中心 vs ±120m 的 roadY 不同，跨 s 比较会误判）
    for (const [sc] of SECTIONS) {
      const roadY = surfaceHeight(sc, 0);
      expect(terrainHeight(sc, 220)).toBeGreaterThan(roadY);
      for (const ds of [-120, 120]) {
        const s = sc + ds;
        expect(terrainHeight(s, 220)).toBeGreaterThan(surfaceHeight(s, 0));
      }
    }
    // 驾驶表面零影响：|x|≤24 起伏 gate 恒 0（山体不顶穿路肩/路面）
    for (const [sc] of SECTIONS) {
      for (const lat of [-24, -8, 0, 8, 24]) {
        expect(mountainRise(sc, lat)).toBe(0);
      }
    }
  });

  it('V81 铁律保持：远带 lat≥420 抬升恒 0、北环满幅不受南环起伏影响', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      expect(mountainRise(sc, 420)).toBe(0);
      expect(mountainRise(sc + 120, 420)).toBe(0);
    }
    setTrackMode('nordschleife');
    expect(terrainHeight(13400, 300)).toBeGreaterThan(20);
    setTrackMode('suedschleife');
  });

  it('路肩/路面 |x|≤24 不抬升（铁律 gate sstep(30,60) 保持）', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      const t24 = terrainHeight(sc, 24);
      const t0 = terrainHeight(sc, 0);
      expect(Math.abs(t24 - t0)).toBeLessThan(3.0);
    }
  });

  it('北环山体不受南环表影响（回归；北环远带保持满幅）', () => {
    setTrackMode('nordschleife');
    expect(terrainHeight(13400, 300)).toBeGreaterThan(20);
  });

  it('V80 suedFoldSink：|lat|≤13 恒 0、窗中心深、北环恒 0、窗外交界 0', () => {
    setTrackMode('suedschleife');
    // 可驾驶表面内 |lat|≤13 完全不受影响
    for (const lat of [0, 7, 13, -13, -8]) expect(suedFoldSink(5200, lat)).toBe(0);
    // 窗中心 = 峰值（s=5200/lat=-610 均处满幅平台）
    expect(suedFoldSink(5200, -610)).toBeLessThan(-5);
    expect(suedFoldSink(5200, -610)).toBeCloseTo(SUED_SINK_PEAK, 6);
    // ⚠ lat 平台边 -420/-800 = 峰：GRID_COLS 恰为列，必须列值=峰网格才能整带下沉
    //   （任务书原拟「lat 边界 ≈0」与「网格下沉」不相容，详见改动清单遗留项）
    expect(suedFoldSink(5200, -420)).toBeCloseTo(SUED_SINK_PEAK, 6);
    expect(suedFoldSink(5200, -800)).toBeCloseTo(SUED_SINK_PEAK, 6);
    // s 窗外交界 → 0（V81 加宽后 ramp 端点 4770/5400；满幅平台 [4940,5230] 不动）
    expect(suedFoldSink(4770, -610)).toBe(0);
    expect(suedFoldSink(5400, -610)).toBe(0);
    // 北环恒 0
    setTrackMode('nordschleife');
    expect(suedFoldSink(5200, -610)).toBe(0);
    setTrackMode('suedschleife');
  });

  it('V80 suedFoldSink：窗边界 1m 步长平滑（C1 边缘，|Δ|<0.05）', () => {
    setTrackMode('suedschleife');
    // s 平台边（4940/5230）与 lat 平台边（-420/-800）：C1 处斜率≈0 ⇒ 1m 步长 |Δ|<0.05
    for (const lat of [-420, -800]) {
      for (const s of [4939, 4940, 5229, 5230]) {
        expect(Math.abs(suedFoldSink(s + 1, lat) - suedFoldSink(s, lat))).toBeLessThan(0.05);
      }
    }
    for (const s of [5000, 5200]) {
      for (const lat of [-420, -800]) {
        expect(Math.abs(suedFoldSink(s, lat + 1) - suedFoldSink(s, lat))).toBeLessThan(0.05);
      }
    }
  });

  it('V80 surfaceHeight(s,0) 与下沉窗无关（s∈[4900,5280] 逐位=路面解析式）', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    for (let s = 4900; s <= 5280; s += 10) {
      const f = track.at(s);
      const roadOnly = f.center.y + f.right.y * 0 + f.up.y * crownHeightAt(s, 0);
      // surfaceHeight(s,0) 在 |lat|≤7 不走 terrainHeight ⇒ 逐位等于路面解析式（无 sink 泄漏）
      expect(Math.abs(surfaceHeight(s, 0) - roadOnly)).toBeLessThan(1e-9);
    }
  });

  it('V82 s 向同源：|terrainHeight(s,col) − 网格环间线性| < 0.25（P2-B 口径，对驾驶零影响）', () => {
    // V80 下沉窗 100→170m ramp / V81 山体起伏后，terrainHeight 用连续 s，Landscape 网格按
    // ring 采样环间线性 ⇒ 两帧 s 向残差（实测 V80 全域 0.1669m / 下沉窗区 0.1834m）。
    // 断言 < 0.25m（P2-B）；|lat|≤10.1 可驾驶表面不走 terrainHeight（surfaceHeight 解析式），
    // 且下沉窗在 lat<-300、山体在 lat>30 ⇒ 本残差对驾驶/贴地零影响（勿改结构，只锁口径）。
    setTrackMode('suedschleife');
    const track = getTrack();
    let maxErr = 0;
    let maxAt = '';
    // 下沉窗 ramp 区（s 向残差最大带）+ 山体段 + 全域抽样；列取负侧窗列 / 峰列 / 近带
    const sampleCols = [-800, -610, -420, -220, -120, 0, 120, 220, 420, 800];
    const sampleS: number[] = [];
    for (let s = 4700; s <= 5480; s += 4) sampleS.push(s); // 下沉窗 ramp + 平台
    for (let s = 1400; s <= 6000; s += 40) sampleS.push(s); // 山体段全域
    for (const s of sampleS) {
      for (const col of sampleCols) {
        const err = Math.abs(terrainHeight(s, col) - ringLinearInterp(s, col));
        if (err > maxErr) {
          maxErr = err;
          maxAt = `s=${s.toFixed(0)} col=${col}`;
        }
      }
    }
    console.log(`[south] s 向同源 maxErr = ${maxErr.toFixed(4)} @ ${maxAt}（P2-B 须 <0.25）`);
    expect(maxErr).toBeLessThan(0.25);
    // 闭合环：s 越过环尾不越界（s+step 在 0..length 内，getTrack().at 需合法 s）
    expect(sampleS[sampleS.length - 1]).toBeLessThan(track.length - 8);
  });

  it('V82 坡面林带密度：存活数 ∈ [340,520]（步长16 + 40%伴生树，mountainRise≥2 门槛）', () => {
    // 复刻 Scenery.ts 坡面林带循环（V82：步长16 + 40%伴生树 + 独立 LCG 0x5eedf00d），
    // 只依赖纯函数 mountainRise（无 DOM）⇒ Node 可复算。V81 基线 26m 无伴生 ≈181 棵；
    // V82 目标 ~400 棵（审查建议①「步长16~18m 或每点小簇」）；预算 436×40tri≈1.74 万 tri。
    // ⚠ 若 Scenery 改 LCG 消费顺序/步长/概率，本断言会红 —— 正是要锁「密度契约」。
    setTrackMode('suedschleife');
    const rndS = makeLcg(0x5eedf00d);
    let survived = 0;
    const place = (s: number, lat: number): void => {
      if (mountainRise(s, lat) < 2) return; // gate out，不消费 rndS（与 Scenery 一致）
      survived++;
      rndS(); rndS(); rndS(); rndS(); rndS(); rndS(); // rotY/scale/scaleY/HSL×3
    };
    for (const [sc, hw] of SECTIONS) {
      for (let s = sc - hw; s <= sc + hw; s += 16) {
        for (const side of [-1, 1]) {
          const lat = side * (60 + rndS() * 240);
          place(s, lat);
          if (rndS() < 0.4) {
            const ds = rndS() * 6 - 3;
            const dlat = rndS() * 8 - 4;
            place(s + ds, lat + dlat);
          }
        }
      }
    }
    console.log(`[south] slope forest survived = ${survived}（V82 目标 ~400，预算红线内）`);
    expect(survived).toBeGreaterThanOrEqual(340);
    expect(survived).toBeLessThanOrEqual(520);
  });

  it('V83 近路林带密度：新增 ∈ [180,260]（步长30 + 独立 LCG 0xa11ce5 + mountainRise(s,220)≥2 gate）', () => {
    // 复刻 Scenery.ts V83 近路林带循环（lat∈[30,60]、步长 30、独立 LCG 0xa11ce5、gate
    // mountainRise(s,220)≥2 —— 山体窗生效判据）。⚠ 坡面带（0x5eedf00d）序列不受影响。
    // 预算：≤250 棵 × 26 tri/棵 ≈ 6.5k tri（单棵 trunk 12 + canopy 14 = 26 ≤32）。新增
    // +0 DC（并入既有 sTrunks/sCanopies InstancedMesh）。
    setTrackMode('suedschleife');
    const rndN = makeLcg(0xa11ce5);
    let nearSurvived = 0;
    const place = (s: number, lat: number): void => {
      if (mountainRise(s, 220) < 2) return; // 此 s 无山体坡面，不消费 rndN（与 Scenery 一致）
      nearSurvived++;
      rndN(); rndN(); rndN(); rndN(); rndN(); rndN(); // rotY/scale/scaleY/HSL×3
    };
    for (const [sc, hw] of SECTIONS) {
      for (let s = sc - hw; s <= sc + hw; s += 30) {
        for (const side of [-1, 1]) {
          place(s, side * (30 + rndN() * 30));
        }
      }
    }
    console.log(`[south] near-road forest survived = ${nearSurvived}（V83 目标 ≤250，tri 增量 ≤6.5k）`);
    expect(nearSurvived).toBeGreaterThanOrEqual(180);
    expect(nearSurvived).toBeLessThanOrEqual(260);
    // 总数（坡面 436 + 近路）供 slopeForestCount 口径
    console.log(`[south] slopeForestCount 总数 ≈ 436 + ${nearSurvived} = ${436 + nearSurvived}`);
  });
});
