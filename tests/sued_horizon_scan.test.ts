/**
 * V87 P0-1 · 南环黑天回归：地形网格翻折翻转（fold-over flip）后，s∈[3700,3950]
 * 相机向上射线（前向面剔除）不命中 ~1.1m 翻折三角（黑天根因）。
 *
 * ⚠ V86 自证假阳性根因（外审报告）：本测试原**自复刻** Landscape 网格（rings=n+1、
 * n=round(L/8)、step=L/n、cols=COLUMNS、vertex=landscapeVertex(s,col)、index 同绕序）
 * 并**同样应用**翻折翻转 —— 若把 Landscape.ts 的翻折翻转删掉（影子验证过），测试仍全绿，
 * 真机重新 85% 黑。V87 起删掉自复刻 index（93-102 行）+ 自应用翻折（103-112 行），
 * 改为 import `buildLandscapeGeometryData`（Landscape.ts 导出纯函数，构造器同源）：
 *   · 断言 `flipped > 100`（修复在工作 —— 删掉 Landscape 翻折 ⇒ flipped=0 ⇒ 立刻红）；
 *   · 断言返回的 pos/index 上 down-facing（归一化法线 y<0）三角形数 === 0
 *     （真实网格无朝下面；判据与实现一致，用 `<0`，V87 P2-1 从 <-0.05 收紧）；
 *   · 射线扫描沿用 Möller–Trumbore 但打在**返回的 pos/index** 上
 *     （断言最近命中 >50m；修复前 s=3850 命中 1.1m）。
 *
 * ⚠ setTrackMode('suedschleife')；vitest 下运行（零 canvas / 零 DOM）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';
import { buildLandscapeGeometryData } from '../src/render/Landscape';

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

describe('V87 P0-A 南环黑天（翻折翻转）回归 —— 真源消费', () => {
  // V88 P2 · mode 泄漏收口：本测试 setTrackMode('suedschleife')，不复原会污染同进程后续
  //   测试（如 south_mountain 的北环用例）→ afterEach 强制回 nordschleife 默认。
  afterEach(() => setTrackMode('nordschleife'));

  it('flipped>2000（基线挂钩）、down-facing=0、s∈[3700,3950] 上向射线不命中 <50m', () => {
    setTrackMode('suedschleife');
    const track = getTrack();
    // ⚠ 真源：Landscape 构造器同一纯函数（含 index 生成 + 翻折翻转）。不再自复刻。
    const { pos, index, flipped } = buildLandscapeGeometryData();
    // 顶点数组转 V3（供法线/射线复算）
    const P: V3[] = new Array(pos.length / 3);
    for (let i = 0; i < pos.length; i += 3) {
      P[i / 3] = { x: pos[i], y: pos[i + 1], z: pos[i + 2] };
    }
    // 断言一：修复在工作。⚠ V88 P2 · 阈值 >100 → >2000（与南环基线挂钩：V86 实测 2574、
    //   V88 lat60 0.26 剖面改动后实测 2583 —— 阈值 >2000 既锁「翻折逻辑在工作」（删掉翻折 ⇒ 0
    //   ⇒ 立刻红），又收紧到不随剖面小改漂移到 <100 的弱断言；若未来剖面大改使 flipped 剧降，
    //   应复核是真降还是翻折失效。downs===0 保持硬断言（真实网格无朝下面）。
    console.log(`[sued_horizon] flipped = ${flipped}（须 >2000；V86 南环 2574 / V88 lat60 0.26 实测 2583，阈值 <0 后更多）`);
    expect(flipped).toBeGreaterThan(2000);
    // 断言二：真实网格无朝下面（判据与实现一致：归一化法线 y<0，V87 P2-1 从 <-0.05 收紧）
    let downs = 0;
    for (let i = 0; i < index.length; i += 3) {
      const nrm = norm(cross(sub(P[index[i + 1]], P[index[i]]), sub(P[index[i + 2]], P[index[i]])));
      if (nrm.y < 0) downs++;
    }
    console.log(`[sued_horizon] 真源网格 down-facing(ny<0) = ${downs}（须 0）`);
    expect(downs).toBe(0);
    // 断言三：射线扫描（打在返回的 pos/index 上）s∈[3700,3950] 每 25m，相机在路面 +2.1m，
    // 正上 + 仰角 30° 四方位，最近命中均 >50m（修复前 s=3850 命中 1.1m；修复后应 NONE）。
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
