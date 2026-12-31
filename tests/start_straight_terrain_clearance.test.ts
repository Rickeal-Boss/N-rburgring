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
  it('官方线 20667.1–20831 每 2m 路面中心：地形覆盖 ≤ center.y + 0.3', () => {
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
    for (let s = 20668; s <= 20830; s += 2) {
      const f = t.at(s);
      const cx = f.center.x, cy = f.center.y, cz = f.center.z;
      const y = coverMaxY(tris, pos, cx, cz);
      n++;
      if (y > cy + 0.3) bad.push(`${s}:${y.toFixed(2)}>${(cy + 0.3).toFixed(2)}`);
    }
    expect(bad).toEqual([]);
    expect(n).toBe(82);
    // 20710 具体点：修复前覆盖 284.72（路面 283.29），修复后应 ≤ 283.5
    const f710 = t.at(20710);
    const y710 = coverMaxY(tris, pos, f710.center.x, f710.center.z);
    console.log('[R5-clearance] 20710 coverMaxY =', y710.toFixed(2), 'center.y =', f710.center.y.toFixed(2), 'tests =', n);
    expect(y710).toBeLessThan(f710.center.y + 0.3);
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
