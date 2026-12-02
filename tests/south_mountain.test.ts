/**
 * V74 · 南环山体高于道路 回归。
 *
 * V73 给 surface.ts 加 SUED_MOUNTAIN_SECTIONS（南环 7.747km s 帧独立），mountainRise 按
 * getCurrentMode() 路由。铁律：|x|≤24 起伏恒 0（路肩/路面零顶穿）。
 * 本测试锁定：① 山体段 far-lateral 高于路面；② 路肩（|x|≤24）不抬升；③ 北环山体不受影响。
 */
import { describe, expect, it } from 'vitest';
import { terrainHeight, surfaceHeight } from '../src/track/surface';
import { setTrackMode } from '../src/track/nordschleife';

describe('南环山体（V74 回归）', () => {
  it('山体段 far-lateral 高于路面（SUED_MOUNTAIN_SECTIONS 生效）', () => {
    setTrackMode('suedschleife');
    // 三个山体中心（SUED_MOUNTAIN_SECTIONS = [1500,700,18]/[3600,800,22]/[5800,750,20]）
    for (const [sc, , amp] of [
      [1500, 700, 18],
      [3600, 800, 22],
      [5800, 750, 20]
    ] as const) {
      const roadY = surfaceHeight(sc, 0);
      const ty300 = terrainHeight(sc, 300);
      // 山体中心 lat=300 应明显高于路面（gate 满值处）
      expect(ty300).toBeGreaterThan(roadY + amp * 0.5);
    }
  });

  it('路肩/路面 |x|≤24 不抬升（铁律 gate sstep(30,60) 保持）', () => {
    setTrackMode('suedschleife');
    for (const sc of [1500, 3600, 5800]) {
      // |x|≤24 处 terrainHeight 应贴近基准地形（相对 lat=0 路面无山体顶穿）
      // 具体断言：lat=24 与 lat=0 高差受 PROFILE/base 控制，山体 rise 在 lat<30 恒 0
      const t24 = terrainHeight(sc, 24);
      const t0 = terrainHeight(sc, 0);
      // 山体 rise 在 |x|<30 为 0 ⇒ 高差只来自 base 地形横向坡度（有界）
      expect(Math.abs(t24 - t0)).toBeLessThan(3.0);
    }
  });

  it('北环山体不受南环表影响（回归）', () => {
    setTrackMode('nordschleife');
    const ty = terrainHeight(13400, 300);
    expect(ty).toBeGreaterThan(20); // 北环 Klostertal 山体中心保持
  });
});
