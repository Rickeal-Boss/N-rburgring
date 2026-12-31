/**
 * R8 守卫 · 地形不得盖住路面（「盖路四边形剔除」`Landscape.cullRoadCoveringQuads`）。
 *
 * 背景：地形是 (s,lat) 参数化放样，|col|>420 远列四边形（宽 380/600m）在折返处横跨到
 * 另一赛段上空（R6 扫描：北环每 8m 中心线 213/2604 坏点；每 2m×7 lat 5,819/72,912 坏点）。
 * R8 在 `buildLandscapeGeometryData` 的 V116 剔除之后新增：每 2m×lat{0,±4,±7,±9} 采样路面点，
 * 保留 quad 任一三角内插 y > 路面高（center.y+right.y·lat）+0.3 ⇒ 该 quad 两三角同剔。
 *
 * 本守卫独立重建空间网格（不复用生产判据）做「最高覆盖面」下向射线测试：
 *   ① 北环全环 2m×7 lat：坏点数 === 0（关掉剔除则红，实测 5,819）；
 *   ② 南环不启用（getCurrentMode 门控）：culled 计数不变（1360），南环盖路是既知遗留；
 *   ③ 剔除只删索引：北环 tri 67,950（V116 后 68,034 − 42 quad×2），culled 10,170。
 * 破洞（被剔 quad 是否仍有地面）由 `landscape_cull_coverage.test.ts` 的 holes=0 覆盖。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { buildLandscapeGeometryData } from '../src/render/Landscape';

const CELL = 32;
const COVER_M = 0.3;
const LAT_S = [0, 4, -4, 7, -7, 9, -9];
const S_STEP = 2;

type CoverGrid = {
  top: (x: number, z: number) => number;
};

function buildCoverGrid(pos: Float32Array, index: number[]): CoverGrid {
  const map = new Map<number, number[]>();
  const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3;
    const b = index[t + 1] * 3;
    const c = index[t + 2] * 3;
    const x0 = Math.min(pos[a], pos[b], pos[c]);
    const x1 = Math.max(pos[a], pos[b], pos[c]);
    const z0 = Math.min(pos[a + 2], pos[b + 2], pos[c + 2]);
    const z1 = Math.max(pos[a + 2], pos[b + 2], pos[c + 2]);
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const k = key(ix, iz);
        const arr = map.get(k);
        if (arr) arr.push(t);
        else map.set(k, [t]);
      }
    }
  }
  const triY = (t: number, px: number, pz: number): number => {
    const a = index[t] * 3;
    const b = index[t + 1] * 3;
    const c = index[t + 2] * 3;
    const ax = pos[a];
    const az = pos[a + 2];
    const v0x = pos[b] - ax;
    const v0z = pos[b + 2] - az;
    const v1x = pos[c] - ax;
    const v1z = pos[c + 2] - az;
    const v2x = px - ax;
    const v2z = pz - az;
    const den = v0x * v1z - v1x * v0z;
    if (Math.abs(den) < 1e-9) return -Infinity;
    const inv = 1 / den;
    const u = (v2x * v1z - v1x * v2z) * inv;
    const v = (v0x * v2z - v2x * v0z) * inv;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) return -Infinity;
    return pos[a + 1] + u * (pos[b + 1] - pos[a + 1]) + v * (pos[c + 1] - pos[a + 1]);
  };
  return {
    top(x: number, z: number): number {
      const arr = map.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
      if (!arr) return -Infinity;
      let best = -Infinity;
      for (const t of arr) {
        const y = triY(t, x, z);
        if (y > best) best = y;
      }
      return best;
    }
  };
}

function scan(mode: 'nordschleife' | 'suedschleife'): {
  tri: number;
  culled: number;
  total: number;
  bad: number;
  worst: { s: number; lat: number; over: number } | null;
} {
  setTrackMode(mode);
  const track = getTrack();
  const { pos, index, culled } = buildLandscapeGeometryData();
  const grid = buildCoverGrid(pos, index);
  let bad = 0;
  let total = 0;
  let worst: { s: number; lat: number; over: number } | null = null;
  for (let s = 0; s < track.length; s += S_STEP) {
    const f = track.at(s);
    // 铁律：at() 返回共享对象 ⇒ 立刻拷出标量
    const cx = f.center.x;
    const cy = f.center.y;
    const cz = f.center.z;
    const rx = f.right.x;
    const ry = f.right.y;
    const rz = f.right.z;
    for (const lat of LAT_S) {
      const x = cx + rx * lat;
      const z = cz + rz * lat;
      const y = cy + ry * lat;
      total++;
      const top = grid.top(x, z);
      if (top > y + COVER_M) {
        bad++;
        if (!worst || top - y > worst.over) worst = { s: +s.toFixed(1), lat, over: +(top - y).toFixed(2) };
      }
    }
  }
  return { tri: index.length / 3, culled, total, bad, worst };
}

describe('R8 · 盖路四边形剔除（北环地形不覆盖路面）', () => {
  afterEach(() => setTrackMode('nordschleife'));

  it('北环 2m×lat{0,±4,±7,±9} 全环 72,912 样本：地形最高覆盖 y ≤ 路面+0.3 ⇒ 坏点 0', () => {
    const r = scan('nordschleife');
    console.log(
      `[r8_cover] 北环 tri=${r.tri} culled=${r.culled} 样本=${r.total} 坏点=${r.bad}` +
        (r.worst ? ` 最差 s=${r.worst.s} lat=${r.worst.lat} 超 ${r.worst.over}m` : '')
    );
    expect(r.total).toBe(72912);
    expect(r.bad).toBe(0);
    // 剔除只删索引：V116 后 68,034 − 42 quad×2 = 67,950；culled 10,086+84 = 10,170
    expect(r.tri).toBe(67950);
    expect(r.culled).toBe(10170);
  });

  it('R9 · 南环同样启用盖路剔除：全环样本坏点 0（旧 3,416）、tri 27,566、culled 1,474', () => {
    const r = scan('suedschleife');
    console.log(
      `[r9_cover] 南环 tri=${r.tri} culled=${r.culled} 样本=${r.total} 坏点=${r.bad}` +
        (r.worst ? ` 最差 s=${r.worst.s} lat=${r.worst.lat} 超 ${r.worst.over}m` : '')
    );
    expect(r.bad).toBe(0);
    // 原 V116 后 27,680 / culled 1,360 → 剔 57 quad×2=114 tri / +114 culled
    expect(r.tri).toBe(27566);
    expect(r.culled).toBe(1474);
  });
});
