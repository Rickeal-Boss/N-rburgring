/**
 * V116 P2b 守卫 · 地形剔除**不破洞**（`Landscape.buildLandscapeGeometryData` 的 culled 段）。
 *
 * ── 这条守卫替代不了什么（必读）────────────────────────────────────────────
 * `tests/sued_horizon_scan.test.ts` 的「正上 + 仰角 30° 四方位、最近命中 >50m」射线口径
 * **对本类剔除没有判别力**：V116_t 实测整环 1045（北）/ 390（南）条射线在**剔除前后
 * 100% 全是 miss（Infinity）** —— 该口径期望的本来就是"远/无命中"（北环谷地向外侧下沉、
 * 无山可挡），所以「命中 Infinity ⇒ 有洞」会把剔除前后同样 100% 的点都判成洞。
 * ⇒ 别指望 `sued_horizon_scan` 能拦住"剔过头"。本文件才是那条守卫。
 *
 * ── 它锁的是什么 ─────────────────────────────────────────────────────────
 * 剔除判据 `f = 质心 y − terrainHeight(最近 (s,lat)) > 2m 且 Δs > 60m`（按 quad 判、两三角同剔）。
 * 判据一旦被放宽（例如 `CULL_FLOAT_M` 2→0.5、`CULL_DS_M` 60→10），会把**脚下那片**
 * 也剔掉 ⇒ 地形出现真正的破洞（能看穿到天空/远山）。本守卫锁：
 *   ① 每个被剔 quad 的**面内 4×4 采样**都必须还有地面覆盖 ⇒ 硬判据 `holes === 0`；
 *   ② 覆盖率均值 `hitFracMean ≥ 0.95`（当前北 0.9832 / 南 1.0000；**不写 1.0** —— 北环已知
 *      76 个 quad 部分覆盖，最差 8/16，见 V116_t 报告）；
 *   ③ 不出现"只剔一半"（同一 quad 只有一个三角被剔）⇒ `orphanQuads === 0`；
 *   ④ 「剔过头」的直接判据：被剔 quad 数 ≤ 基线 ×1.1（北 1095 / 南 680）。
 *
 * ── 判别力实测（注入对照，2026-12-20 本机）──────────────────────────────
 * · `CULL_FLOAT_M` 2.0→0.5：被剔 1095→1489（北）/ 680→782（南），**holes 仍 0**
 *   （覆盖率由"另一条 strip 自己那片"保证）⇒ 只靠 ① 抓不到，靠 ④ 变红 ✅；
 * · `CULL_DS_M` 60→0（= 单用 f 判据）：被剔 1095→1099 / 680→685，**holes 仍 0**
 *   （Δs 条件几乎不额外剔任何东西：f>2 集合与 f>2∧Δs>60 只差 4/5 个 quad）⇒ ①④ 都不红；
 * · `CULL_FLOAT_M=-1e9 且 CULL_DS_M=-1`（剔到覆盖层本身）：holes=39060/39060、14520/14520
 *   ⇒ ① 立刻红 ✅（失败信息含 holes/最差 quad/hitFracMean/当前阈值）。
 * ⇒ 结论：**"放宽阈值"不一定产生破洞，但一定扩大剔除范围**；所以 ① 与 ④ 必须成对存在。
 *
 * ── 被剔集合怎么来的（关键：不复用生产判据）──────────────────────────────
 * 剔除段只**删索引**、不动 `pos`（顶点数组仍是完整 ring×col 网格）。所以：
 *   **一个 quad 的 4 个顶点都还在、但它的两个三角都不在索引里 ⇒ 它只可能是被剔的。**
 * 这等价于拿「改前完整索引」做差集，但**不需要**改前那份源码（不必内联 619620b 的
 * `Landscape.ts`、也不依赖 git 历史），因此不会随生产判据一起写错。
 * quad 的两个三角按 `Landscape.ts` 里记录的绕序取顶点集合：
 *   T1 = {b, b+cols, b+1}、T2 = {b+1, b+cols, b+cols+1}（b = ring i、col j 的基顶点）。
 * ⚠ 唯一假设：索引生成对每个 quad 恰好产出这 2 个三角 —— 由下面 `keptTri + culled*2 ===
 *   quads*2` 这条不变量当场自证（若不成立会先红在这条上）。
 *
 * ── 判别力上界（它抓不到什么）─────────────────────────────────────────────
 * · 抓不到「浮空层没剔干净」（残留浮空层，V116_t 实测北 4 / 南 5 片，浮空 2.08~7.04m）——
 *   那是"少了暗片"不是"破洞"，观感问题不归本守卫；
 * · 抓不到「剔除让远处轮廓少了一圈」（只在 lat≥800 远列，4×4 采样能覆盖但判据只管有没有地面）；
 * · 抓不到「部分覆盖的**大小**」—— 只按 0.95 的均值下限兜，单点最差 8/16 是记录项。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { buildLandscapeGeometryData } from '../src/render/Landscape';
import { COLUMNS } from '../src/track/columns';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

/** 空间网格边长（m）：被剔 quad 沿 lat 可达 200m ⇒ 50m 足够细 */
const CELL = 50;
/** 每 quad 面内 N×N 采样（取 (k/(N+1)) 分位，避开边界/共享顶点，防数值假 miss） */
const SAMPLE_N = 4;
/** 覆盖率软下限（当前 0.98/1.00；北环已知 76 个部分覆盖，故不写 1.0） */
const HIT_FRAC_MIN = 0.95;
/**
 * 「被剔 quad 数」基线（数值即契约 · 与 `sued_horizon_scan` 的 `flipped > 2000` 同款基线钩子）。
 * V116_t 旧合成地形（CULL_FLOAT_M=2.0 / CULL_DS_M=60）：北 1095、南 680。
 * ⚠ 真实赛道地形重标定（OSM 20.83km 几何 + SRTM/EU-DEM 真实高程 290m 高差）：北环被剔 quad
 *   5169（holes=0 / partial=25 / hitFracMean=0.9991 / orphan=0，本测试实测）。R9 南环启用盖路
 *   剔除后实测南环 737（= 原 680 + 57 盖路 quad；holes=0、hitFracMean=1.0000）。
 *   真实高程起伏远大于旧合成剖面（~54m）⇒ 远离赛道的下坡地形 quad 更多落在赛道高程以下，
 *   属正常剔除范围扩大；基线据实测显式抬到 5169（保留 ×1.1 上限防放宽阈值）。
 * 放宽任一阈值都会**只增不减**，所以这条是「剔过头」最直接的判据：
 *   · CULL_FLOAT_M 2.0→0.5 实测 → 北 1489 / 南 782（+36%/+15%，**不产生破洞**但暗片变多）；
 *   · 上限取基线 ×1.1 ⇒ 上面那档立刻红。
 * 改剖面/放宽判据导致超限时，必须重跑破洞检查 + 真机目检，再显式抬这个基线。
 */
const CULL_QUAD_BASELINE = { nordschleife: 5169, suedschleife: 737 } as const;
const CULL_QUAD_HEADROOM = 1.1;

type Grid = { map: Map<number, number[]>; cell: number; key: (ix: number, iz: number) => number };

/** 顶点编号三元组编码（排序后压成 number：a,b,c < 1e5 ⇒ 精确可表示） */
function enc(a: number, b: number, c: number): number {
  if (a > b) { const t = a; a = b; b = t; }
  if (b > c) { const t = b; b = c; c = t; }
  if (a > b) { const t = a; a = b; b = t; }
  return a * 1e10 + b * 1e5 + c;
}

function buildGrid(pos: Float32Array, index: number[], cell: number): Grid {
  const map = new Map<number, number[]>();
  const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t];
    const b = index[t + 1];
    const c = index[t + 2];
    let x0 = pos[a * 3];
    let x1 = x0;
    let z0 = pos[a * 3 + 2];
    let z1 = z0;
    for (let k = 1; k < 3; k++) {
      const v = k === 1 ? b : c;
      const x = pos[v * 3];
      const z = pos[v * 3 + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    for (let ix = Math.floor(x0 / cell); ix <= Math.floor(x1 / cell); ix++) {
      for (let iz = Math.floor(z0 / cell); iz <= Math.floor(z1 / cell); iz++) {
        const k = key(ix, iz);
        const arr = map.get(k);
        if (arr) arr.push(t);
        else map.set(k, [t]);
      }
    }
  }
  return { map, cell, key };
}

/**
 * 竖直向下射线的**最高命中面** y（前向面剔除，与渲染同口径）。
 * 沿 -y 的射线只需在该 (x,z) 所在格取候选三角，再做 Möller–Trumbore（比 2D 包含性测试稳，
 * 能正确处理近竖直的三角）。
 */
function downTopY(
  pos: Float32Array,
  index: number[],
  grid: Grid,
  x: number,
  z: number,
  yTop: number
): number {
  const arr = grid.map.get(grid.key(Math.floor(x / grid.cell), Math.floor(z / grid.cell)));
  if (!arr) return NaN;
  let bestY = NaN;
  const dy = -1;
  for (const t of arr) {
    const a = index[t];
    const b = index[t + 1];
    const c = index[t + 2];
    const ax = pos[a * 3];
    const ay = pos[a * 3 + 1];
    const az = pos[a * 3 + 2];
    const e1x = pos[b * 3] - ax;
    const e1y = pos[b * 3 + 1] - ay;
    const e1z = pos[b * 3 + 2] - az;
    const e2x = pos[c * 3] - ax;
    const e2y = pos[c * 3 + 1] - ay;
    const e2z = pos[c * 3 + 2] - az;
    // rd = (0, -1, 0) ⇒ pvec = cross(rd, e2) = (−e2z, 0, e2x)
    const px = -e2z;
    const py = 0;
    const pz = e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const tx = x - ax;
    const ty = yTop - ay;
    const tz = z - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dy * qy) * inv; // rd.x=rd.z=0
    if (v < -1e-6 || u + v > 1 + 1e-6) continue;
    const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (dist <= 1e-4) continue;
    // 前向面：面法线 y 分量 > 0（向下射线 n·rd < 0 ⇔ n.y > 0）
    const ny = e1z * e2x - e1x * e2z;
    if (ny <= 0) continue;
    const y = yTop - dist;
    if (Number.isNaN(bestY) || y > bestY) bestY = y;
  }
  return bestY;
}

/** 从源码读出两个阈值（它们是函数内 const，不导出；失败信息里要能看见现值） */
function readCullThresholds(): { float: string; ds: string } {
  const src = readFileSync(resolve(ROOT, 'src/render/Landscape.ts'), 'utf8');
  return {
    float: /const CULL_FLOAT_M = (-?[\d.eE+]+)/.exec(src)?.[1] ?? '(未匹配)',
    ds: /const CULL_DS_M = (-?[\d.eE+]+)/.exec(src)?.[1] ?? '(未匹配)'
  };
}

interface RingResult {
  mode: string;
  quads: number;
  tri: number;
  culledReported: number;
  culledQuads: number;
  orphanQuads: number;
  holes: number;
  hitFracMean: number;
  partial: number;
  worst: { s: number; lat: number; covered: number; uncoveredM2: number } | null;
  keptTri: number;
}

function probeRing(mode: 'nordschleife' | 'suedschleife'): RingResult {
  setTrackMode(mode);
  const track = getTrack();
  const { pos, index, culled } = buildLandscapeGeometryData();
  const cols = COLUMNS.length;
  const rows = Math.floor(pos.length / 3 / cols) - 1;
  const quads = rows * (cols - 1);
  const step = track.length / Math.max(8, Math.round(track.length / 8));

  const kept = new Set<number>();
  let maxY = -Infinity;
  for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] > maxY) maxY = pos[i + 1];
  for (let t = 0; t < index.length; t += 3) kept.add(enc(index[t], index[t + 1], index[t + 2]));

  const culledBase: number[] = [];
  let orphan = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const b = i * cols + j;
      const k1 = kept.has(enc(b, b + cols, b + 1));
      const k2 = kept.has(enc(b + 1, b + cols, b + cols + 1));
      if (!k1 && !k2) culledBase.push(b);
      else if (k1 !== k2) orphan++;
    }
  }

  const grid = buildGrid(pos, index, CELL);
  const yTop = maxY + 50;
  let holes = 0;
  let partial = 0;
  let sumFrac = 0;
  let worst: RingResult['worst'] = null;
  for (const b of culledBase) {
    const b0 = b * 3;
    const b1 = (b + 1) * 3;
    const b2 = (b + cols) * 3;
    const b3 = (b + cols + 1) * 3;
    let covered = 0;
    let samples = 0;
    for (let a = 1; a <= SAMPLE_N; a++) {
      for (let c2 = 1; c2 <= SAMPLE_N; c2++) {
        const u = a / (SAMPLE_N + 1);
        const v = c2 / (SAMPLE_N + 1);
        const px = (pos[b0] * (1 - u) + pos[b1] * u) * (1 - v) + (pos[b2] * (1 - u) + pos[b3] * u) * v;
        const pz =
          (pos[b0 + 2] * (1 - u) + pos[b1 + 2] * u) * (1 - v) +
          (pos[b2 + 2] * (1 - u) + pos[b3 + 2] * u) * v;
        samples++;
        if (!Number.isNaN(downTopY(pos, index, grid, px, pz, yTop))) covered++;
      }
    }
    const frac = covered / samples;
    sumFrac += frac;
    if (covered === 0) holes++;
    else if (covered < samples) partial++;
    if (!worst || frac < worst.covered / (SAMPLE_N * SAMPLE_N)) {
      // quad 面积（两个三角，用叉积）
      const ax = pos[b0], az = pos[b0 + 2];
      const bx = pos[b1], bz = pos[b1 + 2];
      const cx = pos[b2], cz = pos[b2 + 2];
      const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
      worst = {
        s: Number(((Math.floor(b / cols) + 0.5) * step).toFixed(1)),
        lat: COLUMNS[b % cols],
        covered,
        uncoveredM2: Number((area * 2 * (1 - frac)).toFixed(0))
      };
    }
  }
  return {
    mode,
    quads,
    tri: index.length / 3,
    culledReported: culled,
    culledQuads: culledBase.length,
    orphanQuads: orphan,
    holes,
    hitFracMean: culledBase.length ? sumFrac / culledBase.length : 1,
    partial,
    worst,
    keptTri: index.length / 3
  };
}

describe('V116 P2b · 地形剔除不破洞（被剔 quad 面内 4×4 下向射线覆盖率）', () => {
  // mode 泄漏收口（与 south_mountain / sued_horizon_scan 同款）
  afterEach(() => setTrackMode('nordschleife'));

  for (const mode of ['nordschleife', 'suedschleife'] as const) {
    it(`${mode}：被剔 quad 无整片缺失（holes=0）+ 覆盖率 ≥${HIT_FRAC_MIN} + 剔除范围 ≤基线×1.1 + 无半剔 quad`, () => {
      const r = probeRing(mode);
      const th = readCullThresholds();
      const label = mode === 'nordschleife' ? '北环' : '南环';
      console.log(
        `[landscape_cull] ${label} tri=${r.tri}（quad ${r.quads}）| 被剔 quad=${r.culledQuads}` +
          `（生产计数 culled=${r.culledReported} tri = ${r.culledReported / 2} quad）| 整片缺失 holes=${r.holes}` +
          ` | 部分覆盖=${r.partial} | hitFracMean=${r.hitFracMean.toFixed(4)}` +
          (r.worst ? ` | 最差 s=${r.worst.s} lat=${r.worst.lat} 覆盖 ${r.worst.covered}/${SAMPLE_N * SAMPLE_N}` : '')
      );

      const diag =
        `\n[${label} · 剔除不破洞] holes=${r.holes}/${r.culledQuads}（4×4 全 miss 的被剔 quad 数，须 0）` +
        `\n  hitFracMean=${r.hitFracMean.toFixed(4)}（软下限 ${HIT_FRAC_MIN}；北环已知 76 个部分覆盖、最差 8/16）` +
        `\n  orphanQuads=${r.orphanQuads}（同一 quad 只剔了一个三角，须 0）` +
        (r.worst
          ? `\n  worst quad: s=${r.worst.s} lat=${r.worst.lat} 覆盖 ${r.worst.covered}/${SAMPLE_N * SAMPLE_N}` +
            `（未覆盖面积 ≈ ${r.worst.uncoveredM2} m²）`
          : '') +
        `\n  当前阈值：CULL_FLOAT_M=${th.float}、CULL_DS_M=${th.ds}` +
        `\n  ⇒ 实测：放宽 CULL_FLOAT_M 2→0.5 不产生破洞但被剔 quad +36%（由"超基线"拦）；` +
        `\n     只有剔到覆盖层本身（如 -1e9/-1）才产生破洞（由"holes=0"拦）。先看这两个值有没有被改。`;

      // ① 不变量自证：索引对每个 quad 恰好 2 个三角（这条先红说明索引拓扑变了，不是剔除坏了）
      expect(
        r.keptTri + r.culledQuads * 2,
        `quad 三角数不守恒：keptTri(${r.keptTri}) + culledQuads×2(${r.culledQuads * 2}) ≠ quads×2(${r.quads * 2})`
      ).toBe(r.quads * 2);

      // ② 守卫不是空转：本轮确实剔了东西（判据被改成"不剔"时这条先红）
      expect(r.culledQuads, `${label} 一个 quad 都没剔 ⇒ 守卫失去被测对象${diag}`).toBeGreaterThan(0);

      // ③ 生产计数器与独立差集一致（防"计数说剔了 N 实际剔了 M"）
      expect(r.culledQuads * 2, `独立差集 ${r.culledQuads * 2} tri ≠ 生产计数 ${r.culledReported}${diag}`).toBe(
        r.culledReported
      );

      // ③' 「剔过头」的直接判据：剔除范围不得超过基线 ×1.1（放宽阈值只增不减）
      const cap = Math.round(CULL_QUAD_BASELINE[mode] * CULL_QUAD_HEADROOM);
      expect(
        r.culledQuads,
        `剔除范围超基线：${r.culledQuads} > ${cap}（基线 ${CULL_QUAD_BASELINE[mode]} × ${CULL_QUAD_HEADROOM}）` +
          `\n  ⇒ 判据被放宽或剖面被改。先按 V116_t 报告重跑破洞检查 + 真机目检（横杆/暗片），再显式抬基线。${diag}`
      ).toBeLessThanOrEqual(cap);

      // ④ 硬判据：不许出现整片缺失
      expect(r.holes, `破洞！${diag}`).toBe(0);

      // ⑤ 软下限：面内覆盖率
      expect(r.hitFracMean, `面内覆盖率低于软下限${diag}`).toBeGreaterThanOrEqual(HIT_FRAC_MIN);

      // ⑥ 不许半剔（只剔一个三角）
      expect(r.orphanQuads, `出现半剔 quad${diag}`).toBe(0);
    });
  }
});
