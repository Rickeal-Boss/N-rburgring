/**
 * R5 · 起点直道（T13→Sabine 官方线后 20667.1–20830.9）不被地形面覆盖的回归守卫。
 *
 * 背景（R5 真机实锤）：官方起终点线迁到 T13 后，起点直道 20704–20760 被 Sabine 弯外侧
 * （s=112..184 × col=-220）的地形 quad 压住 0.4–1.4m（车半埋、路面全被草皮盖住）。
 * 根因是 (s,lat) 放样地形在「两段赛道直线距离 < 横向列宽」时同一世界点被两组 (s,lat)
 * 覆盖。修复见 Landscape.ts `landscapeVertex` 的**跨段压顶**（CROSS_CAP_*）。
 *
 * 本守卫用**真实保留三角**（buildLandscapeGeometryData 的 pos + index，与渲染同一份）
 * 在路面中心线上做点内插值，断言覆盖高度 ≤ center.y + 0.3（路拱 0.12 + 余量 0.18）。
 */
import { describe, it, expect } from 'vitest';
import { setTrackMode, getTrack } from '../src/track/nordschleife';
import { buildLandscapeGeometryData, landscapeVertex } from '../src/render/Landscape';
import { terrainHeight } from '../src/track/surface';
import { COLUMNS } from '../src/track/columns';
import * as THREE from 'three';

function coverMaxY(
  tris: { a: number; b: number; c: number; minx: number; maxx: number; minz: number; maxz: number }[],
  pos: Float32Array,
  px: number,
  pz: number
): number {
  let maxY = -Infinity;
  for (const tr of tris) {
    if (px < tr.minx || px > tr.maxx || pz < tr.minz || pz > tr.maxz) continue;
    const a = tr.a, b = tr.b, c = tr.c;
    const ax = pos[a * 3], az = pos[a * 3 + 2], bx = pos[b * 3], bz = pos[b * 3 + 2], cx = pos[c * 3], cz = pos[c * 3 + 2];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d;
    const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) {
      const y = w0 * pos[a * 3 + 1] + w1 * pos[b * 3 + 1] + w2 * pos[c * 3 + 1];
      if (y > maxY) maxY = y;
    }
  }
  return maxY;
}

describe('R5 起点直道地形净空（跨段压顶）', () => {
  it('T13 弯–官方线–旧切口 20560–20831 每 2m 路面中心：地形覆盖 ≤ center.y + 0.3（含出生点 20627）', () => {
    setTrackMode('nordschleife');
    const t = getTrack();
    const data = buildLandscapeGeometryData() as any;
    const pos: Float32Array = data.pos ?? data.position;
    const index: number[] = data.index;
    const tris: { a: number; b: number; c: number; minx: number; maxx: number; minz: number; maxz: number }[] = [];
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2];
      const ax = pos[a * 3], az = pos[a * 3 + 2], bx = pos[b * 3], bz = pos[b * 3 + 2], cx = pos[c * 3], cz = pos[c * 3 + 2];
      tris.push({ a, b, c, minx: Math.min(ax, bx, cx), maxx: Math.max(ax, bx, cx), minz: Math.min(az, bz, cz), maxz: Math.max(az, bz, cz) });
    }
    const bad: string[] = [];
    let n = 0;
    for (let s = 20560; s <= 20830; s += 2) {
      const f = t.at(s);
      const cx = f.center.x, cy = f.center.y, cz = f.center.z;
      const y = coverMaxY(tris, pos, cx, cz);
      n++;
      if (y > cy + 0.3) bad.push(`${s}:${y.toFixed(2)}>${(cy + 0.3).toFixed(2)}`);
    }
    expect(bad).toEqual([]);
    expect(n).toBe(136);
    // 20710 具体点：修复前覆盖 284.72（路面 283.29），修复后应 ≤ 283.5
    // ⚠ at() 返回共享复用对象：两点的标量必须先各自拷出，不能跨第二次 at() 再用
    const f710 = t.at(20710);
    const x710 = f710.center.x, y710c = f710.center.y, z710 = f710.center.z;
    const f627 = t.at(20627);
    const x627 = f627.center.x, y627c = f627.center.y, z627 = f627.center.z;
    const y710 = coverMaxY(tris, pos, x710, z710);
    const y627 = coverMaxY(tris, pos, x627, z627);
    console.log('[R5/R6-clearance] 20710 coverMaxY =', y710.toFixed(2), 'center.y =', y710c.toFixed(2), '| 20627 coverMaxY =', y627.toFixed(2), 'center.y =', y627c.toFixed(2), 'tests =', n);
    expect(y710).toBeLessThan(y710c + 0.3);
    expect(y627).toBeLessThan(y627c + 0.3);
  });

  it('跨段压顶只压「落在别段 45m 走廊上方」的顶点：Sabine 外列 s=128 col=-220 被压、不越位', () => {
    setTrackMode('nordschleife');
    const v = new THREE.Vector3();
    landscapeVertex(128, -220, v);
    const raw = terrainHeight(128, -220);
    // 原值 ~284.7（压在 20710 上方）；压顶后必须明显低于原值且低于 T13 路面
    expect(raw).toBeGreaterThan(284);
    expect(v.y).toBeLessThan(raw - 2);
    expect(v.y).toBeLessThan(getTrack().at(20710).center.y - 1.5);
    // R6：远列 -420（200m 宽 quad 横跨 T13 弯 20620–20654）也被压顶
    const rawFar = terrainHeight(128, -420);
    landscapeVertex(128, -420, v);
    console.log('[R6-clearance] s128/c-420 raw', rawFar.toFixed(2), '-> capped', v.y.toFixed(2));
    expect(rawFar).toBeGreaterThan(281);
    expect(v.y).toBeLessThan(rawFar - 5);
    expect(v.y).toBeLessThan(getTrack().at(20630).center.y - 1.5);
    // 近列（本赛道旁）不被误压：20710 处 col=±8 仍逐位 = terrainHeight
    for (const col of [-8, 8, -24, 24]) {
      landscapeVertex(20710, col, v);
      expect(Math.abs(v.y - terrainHeight(20710, col))).toBeLessThan(1e-3);
    }
    // 南环不触发跨段压顶（全列 y = terrainHeight）
    setTrackMode('suedschleife');
    const ts = getTrack();
    for (const s of [1000, 3000, 5000, 7000]) {
      for (const col of COLUMNS) {
        landscapeVertex(s, col, v);
        expect(Math.abs(v.y - terrainHeight(s, col))).toBeLessThan(1e-3);
      }
    }
    setTrackMode('nordschleife');
    expect(ts.length).toBeGreaterThan(0);
  });
});
