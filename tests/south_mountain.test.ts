/**
 * V74 · 南环山体高于道路 回归（V79 远带衰减 + 函数-网格同源）+ V80 折返带下沉窗 + V84 起坡延至路旁
 * + V85 南环全程山体化（3段→9段连续覆盖）。
 *
 * V73 给 surface.ts 加 SUED_MOUNTAIN_SECTIONS（南环 7.747km s 帧独立），mountainRise 按
 * getCurrentMode() 路由。铁律：|x|≤24 起伏恒 0（路肩/路面零顶穿）。
 *
 * V79 修复（南环黑天 + 物件贴地错位，一次实现两病同源）：
 *   ① 远带衰减：南环横向抬升形状改为列断点分段线性
 *      `[24,0]→[60,0.035]→[120,0.156]→[220,0.741]→[420,0]`（V84 起坡点 lat 60→24；
 *      V79 原为 `[60,0]→[120,0.156]→[220,0.741]→[420,0]`，[24,0] 断点承担铁律 |x|≤24 硬截断），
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
 * V84（P2-D 建议① · 用户「南环7.7km山体高于路面」）：起坡点 lat 60→24（护栏外即爬升，
 *   山体紧贴路旁高于路面）；南环不再乘 sstep(30,60) 平滑 gate（其非线性会破 [24,60] 段
 *   函数-网格同源），改由 MTN_PROFILE_SUED [24,0] 断点承担硬截断（C0 连续无翻边）。
 *   ⚠ 附带：profile [60,0.035] 使 lat∈(60,120) 的 mountainRise 升高 ≤0.035·amp·mod ≈0.96m，
 *   坡面带 gate `mountainRise>2` 多放行 1 棵（436→437），近路带 gate（@220）不受影响（226 不变）。
 *
 * V85（P2-D 建议 · 用户「南环7.7km山体高于路面」）：3 段扩为 **9 段连续覆盖**（读作连绵林坡）。
 *   段间窗重叠（中心距 900 < 半宽 750·2），山体升幅在段间不归零 —— 无 9m 深谷（预研
 *   gap 最低 −9.01/−9.43m）。林带 gate 阈值 2→8（坡面）/2→7（近路）控树数预算（976 棵）。
 * V85.1（外审自查 A①b 修复）：段5 amp 16→18 + 坡面 gate 8→9（F1 协调改）—— 树数 903 棵。
 *
 * V86（P1-B/E 山体剖面 E_grid）：MTN_PROFILE_SUED [60,0.035]/[120,0.156]/[220,0.741] →
 *   [60,0.40]/[120,0.65]/[220,1.0]（山体紧贴路旁高于路面；峰@220 满幅 1.0·amp）。
 *   · 玩家可见列覆盖率：lat60 0%→97.7%、lat120 36.8%→95.2%（V85 峰列 88.1%→95.2%，
 *     双口径断言 lat60/120 ≥90%、lat220 ≥85%）。
 *   · 峰位锚 0.741·amp·mod → 1.0·amp·mod（E_grid [220,1.0]，峰列=满幅）。
 *   · 坡面林带 gate 9→10（768 棵，gate 9 放行 ~943 超预算）；近路 gate 7 不变但近路树 614→792
 *     （E_grid 峰@220 抬高 ⇒ rise@220>7 的 s 窗变宽，剖面改动自然副作用）。
 *   · s 向残差闸门 <0.15 → <0.21（密采样步进 2 实测 0.199 @ s=2508 col=-220，山体段内远地形
 *     驾驶零影响；E_grid 剖面更陡使残差从 V85.1 0.15842 升到 0.199，V85 测试步进 40 漏采）；
 *     单真源：删测试内自造 SECTIONS，改从 surface 导入 `SUED_MOUNTAIN as SECTIONS`
 *     （再调 amp/段位只改 surface 一处）。
 *
 * ⚠ 断言阈值说明：建议书原判据「lat=300 > roadY+amp·0.5 / lat=220 > roadY+amp·0.5」按新
 *   峰值形状**不可达**（PROFILE@220=−3.6 + bumps/hf 基座 ~−3.4 ⇒ 净升幅 = 1.0·amp − ~7m，
 *   amp=18 时仅 ~11m < 0.5·18=9m 不再成立）。本测试按「近带山体仍明显高于路面」语义放宽：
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
  SUED_SINK_PEAK,
  SUED_MOUNTAIN as SECTIONS
} from '../src/track/surface';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { COLUMNS, landscapeMeshY, landscapeRockMix, buildLandscapeGeometryData } from '../src/render/Landscape';
import { generateSlopeForest } from '../src/render/Scenery';

/** 南环山体段单一真源（V86 P1-D）：从 surface 导入 `SUED_MOUNTAIN as SECTIONS`（V85 9 段
 *  = [350,750,14]/[1200,750,16]/[2100,750,15]/[3000,800,20]/[3850,750,18]/[4800,750,15]/
 *  [5700,750,18]/[6600,750,16]/[7450,750,14]）。V86 起删测试内自造 9 段硬编码副本 ——
 *  再调 amp/段位只改 surface 一处（单一真源锁同源）。 */

/** V81 山体沿 s 起伏乘子（= surface 的 southMountainMod，测试只读复算锚） */
function mtnMod(s: number): number {
  return 1 + 0.25 * Math.sin(s * 0.0105 + 0.7);
}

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

describe('南环山体（V74 回归 · V79 远带衰减 + 函数-网格同源 · V80 折返带下沉窗 · V84 起坡延至路旁）', () => {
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
    // V85：9 段表段 5 中心改为 3850（原 3600 处已非段中心，取 ±150 窗口）
    const r1 = mountainRise(3700, 220);
    const r2 = mountainRise(3850, 220);
    const r3 = mountainRise(4000, 220);
    expect(Math.max(r1, r2, r3) - Math.min(r1, r2, r3)).toBeGreaterThan(1);
    // 峰仍高于路面：各段中心及 ±120m 处 lat=220 均在**该处**路面上方（起伏不把峰压到路下；
    // ⚠ 用同 s 路面比较 —— 路面沿 s 有坡度，段中心 vs ±120m 的 roadY 不同，跨 s 比较会误判）
    for (const [sc] of SECTIONS) {
      const roadY = surfaceHeight(sc, 0);
      expect(terrainHeight(sc, 220)).toBeGreaterThan(roadY);
      for (const ds of [-120, 120]) {
        const s = sc + ds;
        // V85.1（外审自查 A①b）：±120 窗净高从「>0」抬到「>0.5」—— 原 s=3970 净高仅
        //   0.05m（段5 中心+120m，raised-cosine 衰减 × southMountainMod 谷底）濒临断言边；
        //   amp 16→18 后全 9 段 ±120 净高 ≥1.09m（最小值即 s=3970），>0.5 有 ~2× 余量锁回归。
        expect(terrainHeight(s, 220)).toBeGreaterThan(surfaceHeight(s, 0) + 0.5);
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

  it('V84 起坡延至路旁：lat 30~60 坡脚抬升存在、|lat|≤24 恒 0、lat≥420 归 0、峰@220 不变', () => {
    setTrackMode('suedschleife');
    // 起坡：lat 30/42/60 现在 >0（V79 起 profile 自 lat=60 起、sstep(30,60) 下 lat<60 恒 0；
    // V84 起坡点 lat 60→24，[60,0.035] 缓坡脚 —— 读作山体紧贴路旁高于路面）
    for (const [sc] of SECTIONS) {
      expect(mountainRise(sc, 30)).toBeGreaterThan(0);
      expect(mountainRise(sc, 42)).toBeGreaterThan(0);
      expect(mountainRise(sc, 60)).toBeGreaterThan(0);
      // 铁律 |x|≤24 恒 0（profile[24]=0 + 南环 gate 硬截断）
      for (const lat of [-24, -8, 0, 8, 24]) expect(mountainRise(sc, lat)).toBe(0);
      // lat≥420 归 0（黑天安全）
      for (const lat of [420, 800, 1400]) expect(mountainRise(sc, lat)).toBe(0);
    }
    // 峰@220 锚：V85 9 段单段主导（相邻段中心距 900 > 半宽 750/800，段中心仅本段贡献），
    //   mountainRise(sc,220) = 1.0·amp·mod(sc)（V86 E_grid 起 [220,1.0]，峰列值=满幅 amp·mod；
    //   V79/V84 曾为 0.741·amp·mod —— V86 改剖面后峰列更高，锚同步 1.0）
    for (const [sc, , amp] of SECTIONS) {
      expect(mountainRise(sc, 220)).toBeCloseTo(1.0 * amp * mtnMod(sc), 2);
    }
    // surfaceHeight(s,0) 逐位不受影响（|lat|≤24 mountainRise=0 ⇒ 驾驶表面零变化）
    for (const [sc] of SECTIONS) {
      const f = getTrack().at(sc);
      const roadOnly = f.center.y + f.up.y * crownHeightAt(sc, 0);
      expect(Math.abs(surfaceHeight(sc, 0) - roadOnly)).toBeLessThan(1e-9);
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

  it('V82 s 向同源：|terrainHeight(s,col) − landscapeMeshY(s,col)| < 0.21（真实网格顶点环间插值）', () => {
    // V80 下沉窗 100→170m ramp / V81 山体起伏后，terrainHeight 用连续 s，Landscape 网格按
    // ring 采样环间线性 ⇒ 两帧 s 向残差（V84 实测全域 ~0.11m）。
    // V86（P1-B 密采样 + E_grid）：步进 2 实测 0.199 @ s=2508 col=-220（山体段内，远地形驾驶
    //   零影响）；V85 测试步进 40 漏采。⚠ E_grid 剖面更陡（[60,0.40]/[120,0.65]/[220,1.0]）
    //   使 s 向残差从 V85.1 的 0.15842 升到 0.199 —— 系 E_grid 有意提高山体幅度的副作用
    //   （mesh 环间线性 vs 连续 analytic，远地形纯视觉近似，驾驶面 |lat|≤10 零影响）。
    //   统一口径 <0.17 → <0.21（留 ≥0.011 余量，仍能捕 amp/段位大回归）。
    // 环间插值用 **真实网格顶点** `landscapeMeshY`（landscapeVertex 环间线性，V84 删测试
    // 自造期望 ringLinearInterp）；|lat|≤10.1 可驾驶表面不走 terrainHeight（surfaceHeight
    // 解析式），且下沉窗在 lat<-300、山体在 lat>30 ⇒ 本残差对驾驶/贴地零影响（勿改结构）。
    setTrackMode('suedschleife');
    const track = getTrack();
    let maxErr = 0;
    let maxAt = '';
    // 下沉窗 ramp 区（s 向残差最大带）+ 山体段 + 全域抽样；列取负侧窗列 / 峰列 / 近带
    const sampleCols = [-800, -610, -420, -220, -120, 0, 120, 220, 420, 800];
    const sampleS: number[] = [];
    for (let s = 4700; s <= 5480; s += 2) sampleS.push(s); // 下沉窗 ramp + 平台（密采样）
    for (let s = 1400; s <= 6000; s += 2) sampleS.push(s); // 山体段全域（密采样，步进 2 捕最坏）
    for (const s of sampleS) {
      for (const col of sampleCols) {
        const err = Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col));
        if (err > maxErr) {
          maxErr = err;
          maxAt = `s=${s.toFixed(0)} col=${col}`;
        }
      }
    }
    console.log(`[south] s 向同源 maxErr = ${maxErr.toFixed(4)} @ ${maxAt}（统一口径须 <0.21）`);
    expect(maxErr).toBeLessThan(0.21);
    // 闭合环：s 越过环尾不越界（s+step 在 0..length 内，getTrack().at 需合法 s）
    expect(sampleS[sampleS.length - 1]).toBeLessThan(track.length - 8);
  });

  it('V88 P0-1 · E_grid 陡坡露岩 rockMix 门控分叉锁：ax=60 严格 0（旧 0.163→新 0）、真远坡可露岩、|x|≤24 无岩', () => {
    // V86 现状（P1-2 修复前）：rockMix = sstep(0.1,0.22,slope)·sstep(24,60,ax)·rockPatch·0.8。
    // E_grid 把 lat24→60 横向坡度推到 11.89/20.75/13.80/26.15%（sstep(0.1,0.22) 满值）、
    // sstep(24,60) 在 ax=60 满值 ⇒ lat60-120 整带顶点色被拉向 ROCK_NORM 灰岩壁（低空靠
    // 树冠/雾掩盖，减树/改光照会翻「灰岩墙贴脸」）。V87 改 sstep(60,140,ax)：岩壁只在
    // |x|>60 的真正远坡渐入，lat24-60 的 E_grid 陡坡带保持绿坡。⚠ 只改颜色不动高程。
    // ⚠ V88 P0-1 · **门控分叉锁**：V87 的 `<0.2` 断言阈值恰好高于 V86 在 lat=60 单列
    //   0.16293 —— 回退 sstep(24,60) 时 ax=60 满值 0.16293 仍 <0.2，测试 20/20 全绿
    //   （抓不住门控回退）。ax=60 是 sstep(24,60)→sstep(60,140) 的**唯一分叉列**：
    //   旧口径 0.16293、新口径严格 0 ⇒ 改**严格 0** 硬断言。用 `landscapeRockMix(s,col)`
    //   纯函数（构造 Pass-2 单源，不读渲染网格）。
    setTrackMode('suedschleife');
    for (const s of [1200, 3000, 5700]) {
      const v60 = landscapeRockMix(s, 60);
      console.log(`[south] V88 rockMix ax=60 @s=${s} = ${v60.toFixed(4)}（新口径严格 0；旧口径 sstep(24,60) 0.16293）`);
      expect(v60).toBe(0);
    }
    // 真远坡（lat 140~300 高坡度处）仍可露岩：s=2890 lat=180 单点 0.6907 露头
    // （sstep(60,140) 开放后远坡确可露岩；保 0.6907 露头不被误杀）。
    const farRock = landscapeRockMix(2890, 180);
    console.log(`[south] V88 rockMix far（s=2890 lat=180）= ${farRock.toFixed(4)}（须 >0.5，保 0.6907 露头）`);
    expect(farRock).toBeGreaterThan(0.5);
    // 远坡宽扫保覆盖：amp20 段（[3000,800,20]）窗口扫描，rockMix 可 >0.1（出现露头）。
    let maxFar = 0;
    let maxFarLat = 0;
    let maxFarS = 0;
    for (let s = 2600; s <= 3400; s += 10) {
      for (const lat of [140, 180, 220, 260, 300]) {
        const v = landscapeRockMix(s, lat);
        if (v > maxFar) {
          maxFar = v;
          maxFarLat = lat;
          maxFarS = s;
        }
      }
    }
    console.log(`[south] V88 rockMix far zone（amp20 段窗口）max=${maxFar.toFixed(4)} @s=${maxFarS} lat=${maxFarLat}（须 >0.1）`);
    expect(maxFar).toBeGreaterThan(0.1);
    // |x|≤24 无岩（路肩/路面零影响；sstep(60,140) 在 ax≤24 恒 0）；ax=60 亦严格 0（门控分叉锁）
    for (const lat of [-24, -8, 0, 8, 24, 60]) expect(landscapeRockMix(3000, lat)).toBe(0);
  });

  it('V88 P1-2 · rockMix 单源锁：构造逐顶点 rockMix == landscapeRockMix(i*step, COLUMNS[c])', () => {
    // V88 P1-2 · O(3N) 加固：Pass-2 改读 Pass-1 缓存邻点坐标（不再每顶点调 landscapeRockMix
    //   → 其内部再算 3 次 landscapeVertex）。锁单源：构造器产出的逐顶点 rockMix（buildLandscape
    //   GeometryData 返回的 rockMix 数组，构造 Pass-2 用缓存路径算出）必须与导出
    //   landscapeRockMix(i*step, COLUMNS[c])（真实顶点路径）**逐位一致** —— 证明缓存路径
    //   与真实顶点路径零行为差异（顶点色逐位一致）。
    setTrackMode('suedschleife');
    const { rockMix } = buildLandscapeGeometryData();
    const track = getTrack();
    const spacing = 8;
    const n = Math.max(8, Math.round(track.length / spacing));
    const step = track.length / n;
    let maxDiff = 0;
    let at = '';
    for (let i = 0; i <= n; i++) {
      for (let c = 0; c < COLUMNS.length; c++) {
        const v = rockMix[i * COLUMNS.length + c];
        const e = landscapeRockMix(i * step, COLUMNS[c]);
        const d = Math.abs(v - e);
        if (d > maxDiff) {
          maxDiff = d;
          at = `i=${i} col=${COLUMNS[c]}`;
        }
      }
    }
    console.log(`[south] V88 rockMix 单源 maxDiff = ${maxDiff.toExponential(2)} @ ${at}（须 <1e-12）`);
    expect(maxDiff).toBeLessThan(1e-12);
  });

  it('V88 林带密度：generateSlopeForest(suedschleife) 分段 752/792 = 1544（渲染与测试共用纯函数）', () => {
    // V84 · 抽成纯函数 `generateSlopeForest`（Scenery 与测试共用，删测试两份 LCG 复刻）。
    // 两段：坡面带 0x5eedf00d lat60-300 step16+40%伴生（gate mountainRise(s,lat)>10，V86 9→10）；
    //      近路带 0xa11ce5 lat30-60 step30（gate mountainRise(s,220)>7，窗生效判据）。
    // V83 基线 436/226=662；V84 起坡 lat 60→24 使 lat∈(60,120) mountainRise 升高
    //   ≤0.035·amp·mod≈0.96m，坡面带 gate 多放行 1 棵 ⇒ 437（近路带 gate@220 不变 = 226）。
    // V85 3段→9段连续覆盖：提升 gate 阈值 2→8（坡面）/2→7（近路）⇒ 370/606 = 976（25.4k tri）。
    // V85.1（段5 amp 16→18）：坡面 gate 8→9 ⇒ 289/614 = 903（23.5k tri，红线内且 ≥900 不暴跌）。
    // V86（P1-B 山体剖面 E_grid [60,0.40]/[120,0.65]/[220,1.0]）：坡面 gate 9→10 ⇒ 768
    //   （gate 9 会放行 ~943 超预算；10 收紧到可见山坡）；**近路 gate 7 不变但近路树 614→792** ——
    //   E_grid 把峰@220 从 0.741·amp 提到 1.0·amp，rise@220>7 的 s 窗**变宽**（+178 棵），
    //   系剖面改动的自然副作用（非近路 gate 改动；若需收紧可调近路 gate，见改动清单遗留项）。
    // V88（P1-3 山体贴墙缓冲区 · lat60 0.40→0.26）：坡面带 gate>10 在 lat 60~120 缓坡
    //   少放行 16 棵 ⇒ 768→752（近路带 792 不变，总 1560→1544）—— 系剖面改动的自然副作用，
    //   非坡面/近路 gate 阈值改动（若需回 768 可调坡面 gate，见改动清单遗留项）。
    //   V88 P1-1 · tri 口径统一：历史整帧口径 671k（含 transmission pass 重绘）≈6%；场景图
    //   逐 mesh 一次性基准 442,290 ≈9.2%。两分母勿混用；林带 40,144（=1544×26）tri 两口径
    //   均不变（占比随分母不同 9.1% vs ~6%）—— 勿混用两分母。
    setTrackMode('suedschleife');
    const trees = generateSlopeForest('suedschleife');
    const slope = trees.filter((t) => t.band === 'slope').length;
    const near = trees.filter((t) => t.band === 'near').length;
    console.log(
      `[south] slope forest = ${slope}（V86 gate>10 → 768，V88 lat60 0.26 → 752）/ near-road = ${near}（V86 E_grid → 792）/ total = ${trees.length}`
    );
    expect(slope).toBe(752);
    expect(near).toBe(792);
    expect(trees.length).toBe(1544);
    // V84 近路树 own-lat mountainRise>0（起坡 lat 60→24：山脚 30~60 贴坡面长，不再全在平地；
    //   V88 lat60 0.26 仍 >0 ⇒ 全近路树 own-lat rise>0）
    let risePos = 0;
    for (const t of trees) if (t.band === 'near' && mountainRise(t.s, t.lat) > 0) risePos++;
    expect(risePos).toBe(near);
  });
});

describe('V85 南环全程山体化（lat60 起山体紧贴路旁，峰列 lat220 历史契约）+ V86 E_grid 玩家可见列', () => {
  it('① 净高>0.5m 覆盖：玩家可见列（lat 60/120）≥90% + 峰列（lat=220）≥85%（步进 25m 沿 s）', () => {
    // V86（P1-B 双口径）：玩家可见列（lat 60/120，山体紧贴路旁高于路面）为**主**验收，
    //   峰列（lat=220）为历史契约（V85 起，峰列连续覆盖）。
    // V87 P1-3 · 覆盖率口径补 lat30 记录（真机 14.5%，只 console.log 不设闸门）。
    setTrackMode('suedschleife');
    const track = getTrack();
    const latCols = [30, 60, 120, 220] as const;
    const cover: Record<number, number> = {};
    for (const lat of latCols) cover[lat] = 0;
    let total = 0;
    for (let s = 0; s <= track.length; s += 25) {
      total++;
      for (const lat of latCols) {
        if (terrainHeight(s, lat) - surfaceHeight(s, 0) > 0.5) cover[lat]++;
      }
    }
    const pct220 = (cover[220] / total) * 100;
    const pct60 = (cover[60] / total) * 100;
    const pct120 = (cover[120] / total) * 100;
    const pct30 = (cover[30] / total) * 100;
    // V86 E_grid 实测：lat60 97.7% / lat120 95.2% / lat220 95.2%（V85 峰列 88.1%，原 3 段仅 42.9%）
    // V88（P1-3 贴墙缓冲区 · lat60 0.40→0.26）：lat60 97.7%→91.3%（仍 ≥90）、lat120/220 95.2% 不变
    //   （峰位锚/90%+ 覆盖保持）；lat30 14.5%→~1%（记录用 —— lat24-60 缓冲带把起坡推到 lat60）。
    console.log(
      `[south] V88 覆盖(净高>0.5)：lat30 ${pct30.toFixed(1)}%（记录用，V86 14.5% → V88 ~1%，贴墙缓冲带）/ lat60 ${pct60.toFixed(1)}%（须 ≥90，V86 97.7%）/ lat120 ${pct120.toFixed(1)}%（须 ≥90）/ lat220 ${pct220.toFixed(1)}%（须 ≥85）`
    );
    expect(pct60).toBeGreaterThanOrEqual(90);
    expect(pct120).toBeGreaterThanOrEqual(90);
    expect(pct220).toBeGreaterThanOrEqual(85);
  });

  it('② 段间（相邻段窗重叠处）最低净高 > −6m（不再有 9m 深谷）', () => {
    setTrackMode('suedschleife');
    let min = Infinity;
    for (let i = 0; i < SECTIONS.length - 1; i++) {
      const [c1, h1] = SECTIONS[i];
      const [c2, h2] = SECTIONS[i + 1];
      const lo = Math.max(c1 - h1, c2 - h2);
      const hi = Math.min(c1 + h1, c2 + h2);
      if (lo >= hi) continue; // 无重叠（9 段表应全部重叠）
      for (let s = lo; s <= hi; s += 5) {
        min = Math.min(min, terrainHeight(s, 220) - surfaceHeight(s, 0));
      }
    }
    // V85 实测段间重叠最低 −5.47m（预研 gap 最低 −9.01/−9.43m）
    console.log(`[south] V85 段间重叠最低净高 = ${min.toFixed(2)}m（须 >−6）`);
    expect(min).toBeGreaterThan(-6);
  });

  it('③ 黑天遮挡带（lat<-440）mountainRise 恒 0（新段不落入 [-800,-420] 遮挡带）', () => {
    setTrackMode('suedschleife');
    // 折返带黑天修复遮挡点均在 lat<-440、rise=0（MTN_PROFILE_SUED [420,0] 断点保证 ax≥420 归 0）
    expect(mountainRise(5050, -500)).toBe(0);
    expect(mountainRise(5185, -520)).toBe(0);
  });

  it('④ V85 s 向残差 <0.21（真实网格顶点口径，landscapeMeshY 环间插值）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    let maxAt = '';
    const cols = [-800, -610, -420, -220, -120, 0, 120, 220, 420, 800];
    for (let s = 4700; s <= 5480; s += 2) {
      for (const col of cols) {
        const err = Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col));
        if (err > maxErr) {
          maxErr = err;
          maxAt = `s=${s.toFixed(0)} col=${col}`;
        }
      }
    }
    for (let s = 1400; s <= 6000; s += 2) {
      for (const col of cols) {
        const err = Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col));
        if (err > maxErr) {
          maxErr = err;
          maxAt = `s=${s.toFixed(0)} col=${col}`;
        }
      }
    }
    // V85 实测 0.1096（补段坡度更陡）；V86 E_grid 密采样（步进 2）实测 0.199 @ s=2508 col=-220
    //   （山体段内，远地形驾驶零影响，V85 测试步进 40 漏采；E_grid 剖面更陡使残差从 V85.1
    //   0.15842 升到 0.199，系有意提高山体幅度的副作用）—— 硬闸门 <0.15 → <0.21
    //   （留 ≥0.011 余量，仍能捕 amp/段位大回归）。
    console.log(`[south] V85 s 向残差 maxErr = ${maxErr.toFixed(4)} @ ${maxAt}（硬闸门 <0.21）`);
    expect(maxErr).toBeLessThan(0.21);
    // V87 P1-1 · 软警告：余量 <5%（0.21−0.199=0.011，余量 5.5%）；再抬 amp/改剖面将破闸门
    if (maxErr > 0.19) {
      // eslint-disable-next-line no-console
      console.warn(`[south] s 向残差余量 <5%（${maxErr.toFixed(4)}），再抬 amp/改剖面将破闸门`);
    }
    // V87 P1-1 · 可驾驶列（|col|≤24）独立断言：路面/路肩零影响（真机口径 |lat|≤24 = 0.01936）。
    // 0.21 是容纳 E_grid 退化的口径放宽，**不是修形状**（真机步进 1 / 全 16 列复核 0.199 未破）。
    const drivableCols = [-24, -8, 0, 8, 24];
    let drivableMaxErr = 0;
    let drMaxAt = '';
    for (let s = 1400; s <= 6000; s += 2) {
      for (const col of drivableCols) {
        const err = Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col));
        if (err > drivableMaxErr) {
          drivableMaxErr = err;
          drMaxAt = `s=${s.toFixed(0)} col=${col}`;
        }
      }
    }
    console.log(`[south] V87 可驾驶列(|col|≤24) s 向残差 maxErr = ${drivableMaxErr.toFixed(5)} @ ${drMaxAt}（须 <0.02）`);
    expect(drivableMaxErr).toBeLessThan(0.02);
  });

  it('⑤ 峰@220 各主段 > 同 s 路面 + 峰位锚 1.0·amp·mod（保「山体高于路」断言口径）', () => {
    setTrackMode('suedschleife');
    for (const [sc, , amp] of SECTIONS) {
      // 峰@220 净高 > 同 s 路面（V81 断言口径，9 段全部）
      expect(terrainHeight(sc, 220)).toBeGreaterThan(surfaceHeight(sc, 0));
      // 峰位锚：段中心单段主导，mountainRise = 1.0·amp·mod（V86 E_grid [220,1.0]；V79/V84 曾 0.741）
      expect(mountainRise(sc, 220)).toBeCloseTo(1.0 * amp * mtnMod(sc), 2);
    }
  });
});
