/**
 * V83 P1-C · GRID_COLS / Landscape.COLUMNS / columns.COLUMNS 单一真源 + 真实网格顶点断言 + s 向断言。
 *
 * V81 深度审查 §一.1.5 / §三 P1-C：`track/surface.GRID_COLS`（函数真源）与
 * `render/Landscape.COLUMNS`（渲染列）是两份**逐位相等的硬编码副本**，V81 只让测试能
 * 发现不同步、非单一真源。V83 新建 `track/columns.COLUMNS` 为唯一真源，两处都 import
 * 它（surface 的 GRID_COLS 与 Landscape 的 COLUMNS 均为别名 / re-export，指向同一常量）。
 *
 * V84（P1-C 升级）· Landscape Pass-1 顶点生成式抽成**纯函数** `landscapeVertex`
 * （只依赖 terrainHeight + COLUMNS + track，不碰 canvas），构造与测试共用 ⇒ 断言
 * **真实网格顶点** y = terrainHeight(i·step, COLUMNS[c])（<1e-3）+ 水平位置（<1e-3），
 * 替代旧「terrainPoint/terrainY 薄封装自证」（自证式断言，删）。s 向环间插值用
 * `landscapeMeshY`（真实网格顶点，V84 删测试自造期望 ringLinearInterp），阈值统一
 * **<0.15**（V84 实测全域 ~0.11m，留余量）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GRID_COLS, terrainHeight } from '../src/track/surface';
import { COLUMNS as LANDSCAPE_COLUMNS, landscapeVertex, landscapeMeshY } from '../src/render/Landscape';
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

describe('V84 真实网格顶点（landscapeVertex = Landscape Pass-1 生成式，构造与测试共用）', () => {
  it('真实网格顶点 y = terrainHeight(i·step, COLUMNS[c])（<1e-3，全 ring×列）', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    const spacing = 8;
    const n = Math.max(8, Math.round(track.length / spacing));
    const step = track.length / n;
    const v = new THREE.Vector3();
    let maxY = 0;
    for (let i = 0; i <= n; i++) {
      const s = i * step;
      for (const col of SHARED_COLUMNS) {
        landscapeVertex(s, col, v);
        const err = Math.abs(v.y - terrainHeight(s, col));
        if (err > maxY) maxY = err;
        expect(err).toBeLessThan(1e-3);
      }
    }
    console.log('[cols] 真实网格顶点 y vs terrainHeight maxErr =', maxY.toFixed(6), '（V84 锁 <1e-3）');
  });

  it('顶点水平位置复现轨道水平右向（Landscape Pass-1 pos 生成式，<1e-3）', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    const v = new THREE.Vector3();
    for (const s of [1500, 3600, 5000]) {
      const f = track.at(s);
      const rl = Math.hypot(f.tangent.x, f.tangent.z) || 1;
      const rhx = f.tangent.z / rl;
      const rhz = -f.tangent.x / rl;
      for (const col of SHARED_COLUMNS) {
        landscapeVertex(s, col, v);
        expect(Math.abs(v.x - (f.center.x + rhx * col))).toBeLessThan(1e-3);
        expect(Math.abs(v.z - (f.center.z + rhz * col))).toBeLessThan(1e-3);
      }
    }
  });
});

describe('V84 s 向残留（函数-网格 s 向同源，统一 <0.15；用真实网格顶点 landscapeMeshY 环间插值）', () => {
  it('下沉窗区 s∈[4800,5400] maxErr < 0.15（V84 实测 ~0.11）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    for (let s = 4800; s <= 5400; s += 4) {
      for (const col of [-800, -610, -420, -220, -120, 0]) {
        maxErr = Math.max(maxErr, Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col)));
      }
    }
    console.log('[cols] 下沉窗 s 向 maxErr =', maxErr.toFixed(5), '（统一口径须 <0.15）');
    expect(maxErr).toBeLessThan(0.15);
  });

  it('全域抽样 maxErr < 0.15（V84 实测 ~0.11）', () => {
    setTrackMode('suedschleife');
    let maxErr = 0;
    for (let s = 1400; s <= 6000; s += 40) {
      for (const col of [-800, -420, 0, 220, 800]) {
        maxErr = Math.max(maxErr, Math.abs(terrainHeight(s, col) - landscapeMeshY(s, col)));
      }
    }
    console.log('[cols] 全域 s 向 maxErr =', maxErr.toFixed(5), '（统一口径须 <0.15）');
    expect(maxErr).toBeLessThan(0.15);
  });
});
