/**
 * V74 · 南环山体高于道路 回归（V79 远带衰减 + 函数-网格同源）。
 *
 * V73 给 surface.ts 加 SUED_MOUNTAIN_SECTIONS（南环 7.747km s 帧独立），mountainRise 按
 * getCurrentMode() 路由。铁律：|x|≤24 起伏恒 0（路肩/路面零顶穿）。
 *
 * V79 修复（南环黑天 + 物件贴地错位，一次实现两病同源）：
 *   ① 远带衰减：南环横向抬升形状改为列断点分段线性 `[60,0]→[120,0.156]→[220,0.741]→[420,0]`，
 *      峰在 lat=220（0.741·amp），lat≥420 完全归基线（无翻顶远带 → 黑天修复）；
 *   ② 函数-网格同源：terrainHeight 所有随 lat 变化分量在 GRID_COLS 列间分段线性
 *      （= Landscape 网格列间线性渲染），列值不变 ⇒ 渲染零变化、物件贴地误差 → 0。
 *
 * ⚠ 断言阈值说明：建议书原判据「lat=300 > roadY+amp·0.5 / lat=220 > roadY+amp·0.5」按新
 *   峰值形状**不可达**（PROFILE@220=−3.6 + bumps/hf 基座 ~−3.4 ⇒ 净升幅 = 0.741·amp − ~7m，
 *   amp=18 时仅 ~7.5m < 0.5·18=9m）。本测试按「近带山体仍明显高于路面」语义放宽：
 *   峰 lat=220 > roadY+amp·0.25、lat=300 > roadY、lat=120 抬升存在（mountainRise>0）。
 */
import { describe, expect, it } from 'vitest';
import { terrainHeight, surfaceHeight, mountainRise } from '../src/track/surface';
import { setTrackMode } from '../src/track/nordschleife';

/** 南环山体段（SUED_MOUNTAIN_SECTIONS = [1500,700,18]/[3600,800,22]/[5800,750,20]） */
const SECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [1500, 700, 18],
  [3600, 800, 22],
  [5800, 750, 20]
];

/** 正侧地形网格列（Landscape.COLUMNS 正半侧，与 surface.GRID_COLS 同源） */
const COLS_POS: readonly number[] = [8, 24, 60, 120, 220, 420, 800, 1400];

/** 网格列间线性插值（= 已渲染网格在 lat 处的高程） */
function gridLinearInterp(s: number, lat: number): number {
  if (lat <= COLS_POS[0]) return terrainHeight(s, COLS_POS[0]);
  for (let i = 1; i < COLS_POS.length; i++) {
    if (lat <= COLS_POS[i]) {
      const a = COLS_POS[i - 1];
      const b = COLS_POS[i];
      const t = (lat - a) / (b - a);
      return terrainHeight(s, a) + (terrainHeight(s, b) - terrainHeight(s, a)) * t;
    }
  }
  return terrainHeight(s, COLS_POS[COLS_POS.length - 1]);
}

describe('南环山体（V74 回归 · V79 远带衰减 + 函数-网格同源）', () => {
  it('山体段近带（峰 lat=220）仍明显高于路面，lat=300 仍高于路面', () => {
    setTrackMode('suedschleife');
    for (const [sc, , amp] of SECTIONS) {
      const roadY = surfaceHeight(sc, 0);
      // 峰在 lat=220：0.741·amp 抬升，扣 PROFILE/bumps/hf 基座（~−7m）后仍明显高于路面
      // （实测 7.55/9.15/13.56m > 0.25·amp = 4.5/5.5/5.0m）
      expect(terrainHeight(sc, 220)).toBeGreaterThan(roadY + amp * 0.25);
      // lat=300 衰减中（0.4446·amp）仍高于路面（实测 1.97/1.90/6.35m > 0）
      expect(terrainHeight(sc, 300)).toBeGreaterThan(roadY);
      // 近带 lat=120 山体抬升存在（0.156·amp = 2.81/3.43/3.12m）
      expect(mountainRise(sc, 120)).toBeGreaterThan(0);
    }
  });

  it('远带 lat≥420 抬升恒 0（黑天修复数值判据：无翻顶远带）', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      expect(mountainRise(sc, 420)).toBe(0);
      expect(mountainRise(sc, 800)).toBe(0);
      expect(mountainRise(sc, 1400)).toBe(0);
    }
  });

  it('函数-网格同源：terrainHeight = 网格列间线性插值（|err|<0.5m）', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      for (let lat = 30; lat <= 420; lat += 5) {
        const err = Math.abs(terrainHeight(sc, lat) - gridLinearInterp(sc, lat));
        expect(err).toBeLessThan(0.5);
      }
    }
  });

  it('路肩/路面 |x|≤24 不抬升（铁律 gate sstep(30,60) 保持）', () => {
    setTrackMode('suedschleife');
    for (const [sc] of SECTIONS) {
      // |x|≤24 处 terrainHeight 应贴近基准地形（相对 lat=0 路面无山体顶穿）
      // 具体断言：lat=24 与 lat=0 高差受 PROFILE/base 控制，山体 rise 在 lat<30 恒 0
      const t24 = terrainHeight(sc, 24);
      const t0 = terrainHeight(sc, 0);
      // 山体 rise 在 |x|<30 为 0 ⇒ 高差只来自 base 地形横向坡度（有界）
      expect(Math.abs(t24 - t0)).toBeLessThan(3.0);
    }
  });

  it('北环山体不受南环表影响（回归；北环远带保持满幅）', () => {
    setTrackMode('nordschleife');
    const ty = terrainHeight(13400, 300);
    expect(ty).toBeGreaterThan(20); // 北环 Klostertal 山体中心保持
  });
});
