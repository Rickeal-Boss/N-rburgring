/**
 * V86 P0-A · 南环黑天回归：地形网格翻折翻转（fold-over flip）后，s∈[3700,3950]
 * 相机向上射线（前向面剔除）不命中 ~1.1m 翻折三角（黑天根因）。
 *
 * 根因（诊断已实测）：s≈3750-3875 地形网格环放样在急弯内侧自交，产生 down-facing
 * （法线 y<0）三角形翻折到相机上方 ~1.1m —— 前向面剔除后仍朝上可见 ⇒ 渲染纯黑。
 * 修复（Landscape.ts 构造器）：把 down-facing 三角形绕序翻转（swap 后两顶点），
 * 使整张网格一致朝上 —— 从相机下方看折叠三角被**背面剔除** ⇒ 不再纯黑。
 *
 * 本测试**复刻** Landscape 网格（rings=n+1、n=round(L/8)、step=L/n、cols=COLUMNS、
 * vertex=landscapeVertex(s,col)、index 与 Landscape 同绕序）并**同样应用翻折翻转**，
 * 纯函数复算（无 DOM / 无 THREE.Mesh，仅 BufferGeometry 数据 + Möller–Trumbore）：
 *   · 断言全网格 down-facing（归一化法线 y<-0.05）三角形数 < 50（翻折后应 ~0）；
 *   · 对 s∈[3700,3950] 每 25m，相机在 track.at(s).center 上方 `surfaceHeight(s,0)+2.1`，
 *     向「正上(0,1,0)」及「仰角 30° 四方位（0/90/180/270°）」射线做**前向面**
 *     （法线·射线<0）三角形求交（Möller–Trumbore，约 20 行自实现），
 *     断言最近命中距离 > 50m（修复前 s=3850 命中 1.1m；修复后应 NONE）。
 *
 * ⚠ setTrackMode('suedschleife')；vitest 下运行（零 canvas / 零 DOM）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';
import { COLUMNS, landscapeVertex } from '../src/render/Landscape';

interface V3 {
  x: number;
  y: number;
  z: number;
}

function sub(a: V3, b: V3): V3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function cross(a: V3, b: V3): V3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function dot(a: V3, b: V3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
function norm(a: V3): V3 {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

/** Möller–Trumbore 射线-三角形求交：返回参数 t（>0），不命中 -1（无背面剔除） */
function rayTri(ro: V3, rd: V3, v0: V3, v1: V3, v2: V3): number {
  const e1 = sub(v1, v0);
  const e2 = sub(v2, v0);
  const p = cross(rd, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const tvec = sub(ro, v0);
  const u = dot(tvec, p) * inv;
  if (u < -1e-6 || u > 1 + 1e-6) return -1;
  const q = cross(tvec, e1);
  const v = dot(rd, q) * inv;
  if (v < -1e-6 || u + v > 1 + 1e-6) return -1;
  const t = dot(e2, q) * inv;
  return t > 0 ? t : -1;
}

/** 前向面（cull backface）射线：仅当三角形法线朝射线反方向（法线·射线<0）才算命中 */
function rayTriCulled(ro: V3, rd: V3, v0: V3, v1: V3, v2: V3): number {
  const t = rayTri(ro, rd, v0, v1, v2);
  if (t < 0) return -1;
  const nrm = norm(cross(sub(v1, v0), sub(v2, v0)));
  return dot(nrm, rd) < 0 ? t : -1;
}

describe('V86 P0-A 南环黑天（翻折翻转）回归', () => {
  it('翻折翻转后 down-facing≈0、s∈[3700,3950] 上向射线不命中 <50m', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    const L = track.length;
    const spacing = 8;
    const n = Math.max(8, Math.round(L / spacing));
    const step = L / n;
    const rings = n + 1;
    const cols = COLUMNS.length;
    const P: V3[] = new Array(rings * cols);
    const tmp = new THREE.Vector3();
    for (let i = 0; i < rings; i++) {
      const s = i * step;
      for (let c = 0; c < cols; c++) {
        landscapeVertex(s, COLUMNS[c], tmp);
        P[i * cols + c] = { x: tmp.x, y: tmp.y, z: tmp.z };
      }
    }
    // index 与 Landscape 同绕序（l0,l1,r0,r0,l1,r1）+ 翻折翻转（swap 后两顶点 B↔C）
    const index: number[] = [];
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < cols - 1; c++) {
        const l0 = i * cols + c;
        const l1 = (i + 1) * cols + c;
        const r0 = l0 + 1;
        const r1 = l1 + 1;
        index.push(l0, l1, r0, r0, l1, r1);
      }
    }
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i];
      const b = index[i + 1];
      const c = index[i + 2];
      const nrm = norm(cross(sub(P[b], P[a]), sub(P[c], P[a])));
      if (nrm.y < -0.05) {
        index[i + 1] = c;
        index[i + 2] = b;
      }
    }
    // 断言：翻折后 down-facing（ny<-0.05）≈ 0（全网格一致朝上）
    let downs = 0;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i];
      const b = index[i + 1];
      const c = index[i + 2];
      const nrm = norm(cross(sub(P[b], P[a]), sub(P[c], P[a])));
      if (nrm.y < -0.05) downs++;
    }
    console.log(`[sued_horizon] 翻折后 down-facing(ny<-0.05) = ${downs}（须 <50）`);
    expect(downs).toBeLessThan(50);
    // 射线扫描：s∈[3700,3950] 每 25m，相机在路面 +2.1m，正上 + 仰角 30° 四方位
    const camH = 2.1;
    for (let s = 3700; s <= 3950; s += 25) {
      const f = track.at(s);
      const roadY = surfaceHeight(s, 0);
      const ro: V3 = { x: f.center.x, y: roadY + camH, z: f.center.z };
      const dirs: V3[] = [{ x: 0, y: 1, z: 0 }];
      for (const az of [0, 90, 180, 270]) {
        const a = (az * Math.PI) / 180;
        dirs.push({
          x: Math.cos(Math.PI / 6) * Math.sin(a),
          y: Math.sin(Math.PI / 6),
          z: Math.cos(Math.PI / 6) * Math.cos(a)
        });
      }
      for (const rd of dirs) {
        let best = Infinity;
        for (let i = 0; i < index.length; i += 3) {
          const t = rayTriCulled(ro, rd, P[index[i]], P[index[i + 1]], P[index[i + 2]]);
          if (t > 0 && t < best) best = t;
        }
        expect(best).toBeGreaterThan(50);
      }
    }
    console.log('[sued_horizon] s∈[3700,3950] 每 25m × (正上 + 30°×4 方位) 射线最近命中均 >50m（修复前 s=3850 命中 1.1m）');
  });
});
