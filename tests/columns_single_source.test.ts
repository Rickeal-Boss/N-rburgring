/**
 * V83 P1-C · GRID_COLS / Landscape.COLUMNS / columns.COLUMNS 单一真源 + 真实网格顶点断言 + s 向断言。
 *
 * V81 深度审查 §一.1.5 / §三 P1-C：`track/surface.GRID_COLS`（函数真源）与
 * `render/Landscape.COLUMNS`（渲染列）是两份**逐位相等的硬编码副本**，V81 只让测试能
 * 发现不同步、非单一真源。V83 新建 `track/columns.COLUMNS` 为唯一真源，两处都 import
 * 它（surface 的 GRID_COLS 与 Landscape 的 COLUMNS 均为别名/ re-export，指向同一常量）。
 *
 * 真实几何顶点断言：Landscape 构造调用 `grassTexture()` → `makeCanvas()`（`document`），
 * 无法在 Node（vitest 默认 node 环境）跑 ⇒ 按任务书退路：断言 `terrainPoint`/`terrainY`
 * 与 `terrainHeight` 逐位一致（网格顶点 y = 函数列值），且顶点水平位置复现轨道水平右向
 * （Landscape Pass-1 的 pos 数组生成式）。s 向残差（函数用连续 s vs 网格环间线性）锁 <0.2
 * （V81 实测 0.12581 窗区 / 0.12938 全域，留余量）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GRID_COLS, terrainHeight } from '../src/track/surface';
import { COLUMNS as LANDSCAPE_COLUMNS, terrainPoint, terrainY } from '../src/render/Landscape';
import { COLUMNS as SHARED_COLUMNS } from '../src/track/columns';
import { getTrack, setTrackMode } from '../src/track/nordschleife';

describe('V83 单一真源：GRID_COLS / Landscape.COLUMNS / columns.COLUMNS 同一常量', () => {
  it('三者指向同一常量引用（不再逐位相等的两份副本）', () => {
    expect(GRID_COLS).toBe(SHARED_COLUMNS);
    expect(LANDSCAPE_COLUMNS).toBe(SHARED_COLUMNS);
    expect(GRID_COLS).toBe(LANDSCAPE_COLUMNS);
  });

  it('值逐位相等（防御）', () => {
    expect(GRID_COLS).toEqual(SHARED_COLUMNS);
    expect(LANDSCAPE_COLUMNS).toEqual(SHARED_COLUMNS);
    expect(GRID_COLS).toEqual([
      -1400, -800, -420, -220, -120, -60, -24, -8, 8, 24, 60, 120, 220, 420, 800, 1400
    ]);
  });
});

describe('V83 真实网格顶点（无 DOM 回退：Landscape 构造依赖 canvas，改断言 terrainPoint/terrainY）', () => {
  it('terrainPoint/terrainY 与 terrainHeight 逐位一致（网格顶点 y = 函数列值）', () => {
    setTrackMode('suedschleife');
    const v = new THREE.Vector3();
    for (const s of [1500, 3600, 5000, 5800]) {
      for (const col of SHARED_COLUMNS) {
        terrainPoint(s, col, v);
        expect(v.y).toBeCloseTo(terrainHeight(s, col), 9);
        expect(terrainY(s, col)).toBeCloseTo(terrainHeight(s, col), 9);
      }
    }
  });

  it('顶点水平位置复现轨道水平右向（Landscape Pass-1 pos 生成式）', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    const v = new THREE.Vector3();
    for (const s of [1500, 3600, 5000]) {
      const f = track.at(s);
      const rl = Math.hypot(f.tangent.x, f.tangent.z) || 1;
      const rhx = f.tangent.z / rl;
      const rhz = -f.tangent.x / rl;
      for (const col of SHARED_COLUMNS) {
        terrainPoint(s, col, v);
        expect(v.x).toBeCloseTo(f.center.x + rhx * col, 6);
        expect(v.z).toBeCloseTo(f.center.z + rhz * col, 6);
      }
    }
  });
});

describe('V83 s 向残留（函数-网格 s 向同源，锁 <0.2）', () => {
  /** 网格环间线性（Landscape 每 ~8m 一 ring、环间线性渲染）—— 复刻 south_mountain.ringLinearInterp */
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

  it('下沉窗区 s∈[4800,5400] maxErr < 0.2（V81 实测 0.12581）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    for (let s = 4800; s <= 5400; s += 4) {
      for (const col of [-800, -610, -420, -220, -120, 0]) {
        maxErr = Math.max(maxErr, Math.abs(terrainHeight(s, col) - ringLinearInterp(s, col)));
      }
    }
    console.log('[cols] 下沉窗 s 向 maxErr =', maxErr.toFixed(5));
    expect(maxErr).toBeLessThan(0.2);
  });

  it('全域抽样 maxErr < 0.2（V81 实测 0.12938）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    for (let s = 1400; s <= 6000; s += 40) {
      for (const col of [-800, -420, 0, 220, 800]) {
        maxErr = Math.max(maxErr, Math.abs(terrainHeight(s, col) - ringLinearInterp(s, col)));
      }
    }
    console.log('[cols] 全域 s 向 maxErr =', maxErr.toFixed(5));
    expect(maxErr).toBeLessThan(0.2);
  });
});
