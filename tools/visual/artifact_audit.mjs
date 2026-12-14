/**
 * V108 · artifact 自动复核（外审 §七.1 ②「收进 tools/visual/ + 挂 CI 自动复核」）
 * V109 · 双态口径（外审 §七.1/§七.3，消除「只适配正常态但没写文档」）：本工具按
 * ARTIFACT_MODE / VISUAL_SHADOW_ALBEDO 分两态运行，判据不同：
 *
 *   · 正常态（默认；CI step「Artifact audit (normal)」）：读 VISUAL_OUT（默认 .qa/visual）下的
 *     gravel_pairs_metrics.json + visual_ab_metrics.json 两份证据，要求 gravel.ok===true +
 *     visual.ok===true + D_v104 WRAPPED/7键 + d104MeanMax < 0.01（真同帧零差）。
 *   · shadow 自证态（CI step「Artifact audit (shadow)」，ARTIFACT_MODE=shadow 或
 *     VISUAL_SHADOW_ALBEDO=black）：**只读 visual_ab_metrics.json**（shadow 态 run_visual
 *     只跑 visual_ab，不产生 gravel_pairs_metrics.json），要求 visual.ok===true +
 *     D_v104 WRAPPED/7键 + d104MeanMax ≥ 0.5（生产 shoulder 覆盖纯黑必须被 D_v104 检出
 *     —— 判别力硬证，B1b 影子实测 0.854）。
 *
 * 纯 Node、无浏览器。⚠ 兼容 V106 扁平 rows 与 V107 {rows, keys} 包装（D_v103/D_v104
 * 当前为 WRAPPED，旧复核工具需适配）。
 *
 * 用法：`node tools/visual/artifact_audit.mjs`（VISUAL_OUT 可覆盖输出目录；
 * ARTIFACT_MODE=shadow 切自证态）。
 *
 * exit 0 当且仅当当前态全部判据成立（见上），否则打印清晰原因并 exit 1（文件缺失给具体路径）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, NOISE_MEAN_MAX, ZERO_ENVELOPE_ABS_CAP } from './lib/common.mjs';

// V109 · 双态开关（外审 §七.3）：CI 显式 ARTIFACT_MODE=shadow，或复用 run_visual 的
//   VISUAL_SHADOW_ALBEDO=black 环境自动进入自证态（两处入口同一口径，防漂移）。
const SHADOW = process.env.ARTIFACT_MODE === 'shadow' || process.env.VISUAL_SHADOW_ALBEDO === 'black';

/**
 * 兼容 V106 扁平 rows 与 V107 {rows, keys} 包装。
 * @returns {[Record<string, {mean:number}>, {shape:'WRAPPED'|'FLAT', keys:string[]}]}
 */
function rows_of(json, key) {
  const x = json?.[key];
  if (x && typeof x === 'object' && x.rows && typeof x.rows === 'object') {
    return [x.rows, { shape: 'WRAPPED', keys: Array.isArray(x.keys) ? x.keys : Object.keys(x.rows) }];
  }
  return [x && typeof x === 'object' ? x : {}, { shape: 'FLAT', keys: Object.keys(x && typeof x === 'object' ? x : {})}];
}

/** 读 JSON，文件缺失给具体路径的友好错误。 */
function readJson(path) {
  if (!existsSync(path)) throw new Error(`文件缺失: ${path}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

const env = loadEnv();
const out = env.out;
const problems = [];

let visual = null;
try {
  visual = readJson(resolve(out, 'visual_ab_metrics.json'));
} catch (e) {
  problems.push(`visual_ab_metrics.json：${e.message}`);
}

if (SHADOW) {
  // ── shadow 自证态（外审 §七.3 P1）：只读 visual_ab_metrics.json ──
  //   shadow 态 run_visual 只跑 visual_ab（BASE_SCRIPTS.filter），不产生
  //   gravel_pairs_metrics.json —— 不要求它，否则复核链在自证态恒断。
  //   判据切到 d104MeanMax ≥ 0.5（判别力硬证）。
  if (visual) {
    if (visual.ok === true) {
      console.log('① visual_ab ok=true（shadow 自证态）');
    } else {
      problems.push(`visual_ab ok=${visual.ok}（应 true）`);
    }
    const [d104rows, d104meta] = rows_of(visual, 'D_v104');
    const d104Means = Object.values(d104rows).map((r) => r.mean);
    const d104MeanMax = d104Means.length ? Math.max(...d104Means) : NaN;
    console.log(`    D_v104 shape=${d104meta.shape} n=${d104meta.keys.length}`);
    console.log(`    D_v104 d104MeanMax=${d104MeanMax}`);
    console.log(`    D_v104 每机位 mean：${JSON.stringify(Object.fromEntries(Object.entries(d104rows).map(([k, v]) => [k, v.mean])))}`);
    if (d104meta.shape !== 'WRAPPED') problems.push(`D_v104 shape=${d104meta.shape}（应 WRAPPED {rows,keys} 包装）`);
    if (d104meta.keys.length !== 7) problems.push(`D_v104 keys 长度=${d104meta.keys.length}（应 7 机位）`);
    if (!(d104MeanMax >= 0.5)) problems.push(`D_v104 d104MeanMax=${d104MeanMax}（shadow 自证态应 ≥ 0.5：生产 shoulder 覆盖纯黑必须被 D_v104 检出，判别力硬证）`);
  }
} else {
  // ── 正常态（外审 §七.1）：gravel_pairs + visual_ab 双证据 ──
  let gravel = null;
  try {
    gravel = readJson(resolve(out, 'gravel_pairs_metrics.json'));
  } catch (e) {
    problems.push(`gravel_pairs_metrics.json：${e.message}`);
  }

  // ── ① gravel_pairs：ok + zeroEnvelope + otherMeanMax/derivedMeanMax ──
  if (gravel) {
    if (gravel.ok === true) {
      console.log('① gravel_pairs ok=true');
    } else {
      problems.push(`gravel_pairs ok=${gravel.ok}（应 true）`);
    }
    const zero = gravel.zeroEnvelope ?? {};
    const s = gravel.summary ?? {};
    const p102 = s.P_v102_flat?.meanMax ?? 0;
    const p101 = s.P_v101_flat?.meanMax ?? 0;
    const p102v101 = s.P_v102_v101?.meanMax ?? 0;
    const otherMeanMax = Math.max(p102, p101, p102v101);
    // V109 · 派生式上界加绝对兜底 cap（外审 §七.4，与 gravel_pairs.mjs 同源）：纯派生式
    //   对「基线整体抬高」无判别力（E1 影子 40 ≤ 1.5×28.6=42.9 假绿），套 cap=20 后
    //   40 > 20 转红、干净 12.02 ≤ 20 仍绿。依据见 common.mjs ZERO_ENVELOPE_ABS_CAP 注释。
    const derivedMeanMax = Math.min(ZERO_ENVELOPE_ABS_CAP, Math.max(NOISE_MEAN_MAX, 1.5 * otherMeanMax));
    console.log(`    zeroEnvelope meanMax=${zero.meanMax ?? '?'} gt8Max=${zero.gt8Max ?? '?'}`);
    console.log(`    otherMeanMax=${otherMeanMax} derivedMeanMax=${derivedMeanMax}（cap=${ZERO_ENVELOPE_ABS_CAP}）`);
  }

  // ── ② visual_ab：D_v103/D_v104 shape/n/meanMax + 每机位 mean ──
  if (visual) {
    if (visual.ok === true) {
      console.log('② visual_ab ok=true');
    } else {
      problems.push(`visual_ab ok=${visual.ok}（应 true）`);
    }
    const [d104rows, d104meta] = rows_of(visual, 'D_v104');
    const d104Means = Object.values(d104rows).map((r) => r.mean);
    const d104MeanMax = d104Means.length ? Math.max(...d104Means) : NaN;
    console.log(`    D_v104 shape=${d104meta.shape} n=${d104meta.keys.length}`);
    console.log(`    D_v104 d104MeanMax=${d104MeanMax}`);
    console.log(`    D_v104 每机位 mean：${JSON.stringify(Object.fromEntries(Object.entries(d104rows).map(([k, v]) => [k, v.mean])))}`);
    const [d103rows, d103meta] = rows_of(visual, 'D_v103');
    console.log(`    D_v103 shape=${d103meta.shape} n=${d103meta.keys.length} d103MeanMax=${(Object.values(d103rows).length ? Math.max(...Object.values(d103rows).map((r) => r.mean)) : NaN)}`);

    if (d104meta.shape !== 'WRAPPED') problems.push(`D_v104 shape=${d104meta.shape}（应 WRAPPED {rows,keys} 包装）`);
    if (d104meta.keys.length !== 7) problems.push(`D_v104 keys 长度=${d104meta.keys.length}（应 7 机位）`);
    if (!(d104MeanMax < 0.01)) problems.push(`D_v104 d104MeanMax=${d104MeanMax}（应 < 0.01，正常态真同帧零差）`);
  }
}

// ── ③ 结论（打印区分两态，防误读判据口径）──
const MODE_LABEL = SHADOW ? 'shadow 自证态' : '正常态';
if (problems.length === 0) {
  console.log(`\n[artifact_audit] PASS（${MODE_LABEL}）· ${SHADOW ? 'visual_ab ok + D_v104 WRAPPED/7键/d104MeanMax≥0.5' : 'gravel_pairs ok + visual_ab ok + D_v104 WRAPPED/7键/d104MeanMax<0.01'} 全符合`);
  process.exit(0);
} else {
  console.error(`\n[artifact_audit] FAIL（${MODE_LABEL}）`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
