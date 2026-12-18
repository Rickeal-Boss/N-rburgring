/**
 * V108 · artifact 自动复核（外审 §七.1 ②「收进 tools/visual/ + 挂 CI 自动复核」）
 * V109 · 双态口径（外审 §七.1/§七.3，消除「只适配正常态但没写文档」）：本工具按
 * ARTIFACT_MODE / VISUAL_SHADOW_ALBEDO 分两态运行，判据不同：
 *
 *   · 正常态（默认；CI step「Artifact audit (normal)」）：读 VISUAL_OUT（默认 .qa/visual）下的
 *     gravel_pairs_metrics.json + visual_ab_metrics.json 两份证据，要求 gravel.ok===true +
 *     visual.ok===true + D_v104 WRAPPED/7键 + d104MeanMax<0.01（真同帧零差）。
 *     ⚠ V110：本行判据写法不带空格，使「d104MeanMax<0.01」字面在源码中唯一（判据去重计数锁）。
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
import { resolve, basename } from 'node:path';
import {
  loadEnv,
  NOISE_MEAN_MAX,
  ZERO_ENVELOPE_ABS_CAP,
  writeJson,
  judgeRoadLock,
  ROAD_LOCK_FIXTURE,
  ROAD_DS_W,
  ROAD_DS_H,
  ROAD_LOCK_MAX_MEAN,
  ROAD_LOCK_MAX_GT8,
  ROAD_LOCK_MAX_MAX,
  ROAD_SHADOW_MIN_MEAN
} from './lib/common.mjs';

// V109 · 双态开关（外审 §七.3）：CI 显式 ARTIFACT_MODE=shadow，或复用 run_visual 的
//   VISUAL_SHADOW_ALBEDO=black 环境自动进入自证态（两处入口同一口径，防漂移）。
const SHADOW = process.env.ARTIFACT_MODE === 'shadow' || process.env.VISUAL_SHADOW_ALBEDO === 'black';

// V112 · road 主贴图自证态（外审 P0 §4.1）：CI 显式 ARTIFACT_MODE=road-shadow，或复用
//   run_visual 的 ROAD_SHADOW=flat（两处入口同一口径）。⚠ 该态 run_visual **只跑 road_lock**，
//   不产生 visual_ab_metrics.json / gravel_pairs_metrics.json ⇒ 判据只读 road_lock_metrics.json。
const ROAD_SHADOW = process.env.ARTIFACT_MODE === 'road-shadow' || process.env.ROAD_SHADOW === 'flat';

// V110 · 双态口径显式化（外审 §七.2 / §4.3）：mode 标签提到启动打印之前，运行即打印
//   mode + 绝对产物目录，防「判据口径与实际读的产物目录不一致」被误读（shadow 判据读正常态
//   产物 ⇒ 必红，但此前无任何提示，只能靠人猜）。
const MODE_LABEL = ROAD_SHADOW ? 'road 贴图自证态' : SHADOW ? 'shadow 自证态' : '正常态';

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

/**
 * V110 · D_v104 判据抽取（外审 §七.3 / §4.5）：正常态与 shadow 自证态的「shape/keys/meanMax」
 * 三判据 + 三行打印原逐字重复约 20 行 ×2，抽一处防两态判据漂移（改一处漏另一处仍绿）。
 * @param visual visual_ab_metrics.json 解析结果
 * @param op 'lt' = 正常态 `< 0.01`（真同帧零差）；'ge' = shadow 自证态 `>= 0.5`（判别力硬证）
 * @returns {{problems: string[], meanMax: number, shape: string, keys: string[]}}
 */
function checkD104(visual, op) {
  const [d104rows, d104meta] = rows_of(visual, 'D_v104');
  const d104Means = Object.values(d104rows).map((r) => r.mean);
  const d104MeanMax = d104Means.length ? Math.max(...d104Means) : NaN;
  console.log(`    D_v104 shape=${d104meta.shape} n=${d104meta.keys.length}`);
  console.log(`    D_v104 d104MeanMax=${d104MeanMax}`);
  console.log(`    D_v104 每机位 mean：${JSON.stringify(Object.fromEntries(Object.entries(d104rows).map(([k, v]) => [k, v.mean])))}`);
  const probs = [];
  if (d104meta.shape !== 'WRAPPED') probs.push(`D_v104 shape=${d104meta.shape}（应 WRAPPED {rows,keys} 包装）`);
  if (d104meta.keys.length !== 7) probs.push(`D_v104 keys 长度=${d104meta.keys.length}（应 7 机位）`);
  if (op === 'lt') {
    if (!(d104MeanMax < 0.01)) probs.push(`D_v104 d104MeanMax=${d104MeanMax}（应 < 0.01，正常态真同帧零差）`);
  } else {
    if (!(d104MeanMax >= 0.5)) probs.push(`D_v104 d104MeanMax=${d104MeanMax}（shadow 自证态应 ≥ 0.5：生产 shoulder 覆盖纯黑必须被 D_v104 检出，判别力硬证）`);
  }
  return { problems: probs, meanMax: d104MeanMax, shape: d104meta.shape, keys: d104meta.keys };
}

/**
 * V112 · road 主贴图可见性证据复核（外审 P0 §4.1）：读 road_lock_metrics.json，**用与实跑侧
 * 同一判据函数**（common.mjs judgeRoadLock）复算，不信自报 ok —— 与 V110「zeroEnvelope 复算」
 * 同构：只伪造 ok=true 不改数值 ⇒ 过不了。
 * 「有则校验、无则明确报缺」：缺失必须给**具体路径**，不静默跳过（静默跳过 = 删证据即恒绿）。
 * @param {string} out 产物目录
 * @param {'normal'|'flat'} mode 'normal'=正常态（≤阈值）；'flat'=判别力自证态（≥下限）
 * @returns {{problems:string[], metric:object|null}}
 */
function checkRoadLock(out, mode) {
  const f = resolve(out, 'road_lock_metrics.json');
  if (!existsSync(f)) {
    return { problems: [`road_lock_metrics.json：文件缺失 ${f}（road 主贴图可见性护栏未产出证据）`], metric: null };
  }
  let j;
  try {
    j = JSON.parse(readFileSync(f, 'utf8'));
  } catch (e) {
    return { problems: [`road_lock_metrics.json：解析失败 ${e.message}`], metric: null };
  }
  const probs = [];
  const metric = j?.metric ?? null;
  console.log(`    road_lock mode=${j?.mode} metric=${JSON.stringify(metric)}`);
  // ⓪ V112 · bootstrap 两跳第一跳（主理人裁决）：metrics 的 mode='bootstrap' 表示「本轮只生成
  //   基准、未做真判据」（metric 显式为 null）。此时**不判**判据，但必须显式告警并落进报告 ——
  //   「静默通过」会让「忘删 bootstrap env ⇒ 守卫永远只写基准」这一坑无告警。
  //   ⚠ 真正的防线不在 audit（它允许 bootstrap 过），而在实跑侧：fixture 已入库却仍带
  //   bootstrap env 时 road_lock.mjs 的 bootstrapDecision 会 refuse（exit 2）⇒ visual step 红。
  if (j?.mode === 'bootstrap') {
    // ⚠ 但自证态（mode='flat'）**绝不接受** bootstrap 产物：那里要求的是「贴图被换能否检出」的
    //   真判别力硬证，bootstrap 根本没有比较结果（metric=null）⇒ 直接转红。
    if (mode !== 'normal') {
      probs.push(`road_lock mode=bootstrap 出现在 ${mode} 口径（自证态必须有真比较结果 mean，bootstrap 无比较 ⇒ 不能充当判别力硬证）`);
      return { problems: probs, metric, bootstrap: true };
    }
    console.warn('    ⚠ road_lock mode=bootstrap：本轮只生成基准、未做真判据（CI bootstrap 两跳第一跳）。');
    console.warn('      第二跳必须：取回 road_lock_bootstrap.png → 提交为 fixture → 删除 ci.yml 的 ROAD_LOCK_BOOTSTRAP env。');
    return { problems: probs, metric, bootstrap: true };
  }
  // ① 态口径一致（自证态读正常态产物 ⇒ 判据必错，显式转红而不是靠数值反推）
  if (j?.mode !== mode) probs.push(`road_lock mode=${j?.mode}（当前审计口径应为 ${mode}；两态产物/判据配错）`);
  // ② 复算判据（不信自报 ok）
  const judge = judgeRoadLock(metric, mode);
  probs.push(...judge.problems);
  if (j?.ok !== judge.ok) probs.push(`road_lock ok=${j?.ok} 与复算 judge.ok=${judge.ok} 不一致（自报字段被伪造或判据漂移）`);
  // ③ 基准形状（防基准尺寸/降采样口径漂移后「比较了不同尺寸的图」）
  const fsz = j?.fixture?.size;
  if (!(Array.isArray(fsz) && fsz[0] === ROAD_DS_W && fsz[1] === ROAD_DS_H)) {
    probs.push(`road_lock fixture 尺寸=${JSON.stringify(fsz)}（应 ${ROAD_DS_W}×${ROAD_DS_H}，降采样口径）`);
  }
  if (j?.fixture?.name !== ROAD_LOCK_FIXTURE) probs.push(`road_lock fixture.name=${j?.fixture?.name}（应 ${ROAD_LOCK_FIXTURE}）`);
  // ④ 阈值自报一致性（防「实跑侧阈值被调宽、audit 仍按常量判」两处漂移）
  //   ⚠ 判据本体一律走 judgeRoadLock（函数复用，不复制判据字面）；此处只校验 metrics 自报的
  //   阈值与常量一致，防止有人只改实跑侧把判据放宽而 audit 仍按旧常量放行。
  const th = j?.thresholds ?? {};
  if (
    th.normalMaxMean !== ROAD_LOCK_MAX_MEAN ||
    th.normalMaxGt8 !== ROAD_LOCK_MAX_GT8 ||
    th.normalMaxMax !== ROAD_LOCK_MAX_MAX ||
    th.shadowMinMean !== ROAD_SHADOW_MIN_MEAN
  ) {
    probs.push(`road_lock thresholds=${JSON.stringify(th)}（应与 common.mjs 常量一致：mean=${ROAD_LOCK_MAX_MEAN}(仅记录)/gt8=${ROAD_LOCK_MAX_GT8}/max=${ROAD_LOCK_MAX_MAX}/shadowMinMean=${ROAD_SHADOW_MIN_MEAN}）`);
  }
  return { problems: probs, metric };
}

const env = loadEnv();
const out = env.out;
const problems = [];
// V110 · audit 结论随产物落盘（外审 §七.2 / §4.3）：报告与 metrics 一起进 CI artifact，
//   外审可在 artifact 里直接读到判定与两态口径，而非只能翻 job 日志。
let d104Report = null;
let zeroReport = null;
console.log(`[artifact_audit] mode=${MODE_LABEL} out=${out}`);

let visual = null;
// V112 · road 自证态 run_visual 只跑 road_lock ⇒ 不产生 visual_ab_metrics.json（不要求它，
//   否则复核链在 road 自证态恒断）。
if (!ROAD_SHADOW) {
  try {
    visual = readJson(resolve(out, 'visual_ab_metrics.json'));
  } catch (e) {
    problems.push(`visual_ab_metrics.json：${e.message}`);
  }
}

let roadReport = null;

if (ROAD_SHADOW) {
  // ── road 主贴图自证态（外审 P0 §4.1）：只读 road_lock_metrics.json ──
  //   判据：mode='flat' + 复算 judgeRoadLock(metric,'flat').ok（mean ≥ 1.5）+ 基准形状/阈值一致。
  //   ⚠ 目录口径与 albedo shadow 同构：只看**末级目录名**（basename），不对绝对路径子串判。
  if (!basename(out).toLowerCase().includes('shadow')) {
    problems.push(`ARTIFACT_MODE=road-shadow 但 VISUAL_OUT=${out} 未指向 shadow 产物目录（会按自证判据读正常态产物 ⇒ 必红；请同时设 VISUAL_OUT=.qa/visual-shadow-road）`);
  }
  const r = checkRoadLock(out, 'flat');
  problems.push(...r.problems);
  roadReport = { mode: 'flat', metric: r.metric };
} else if (SHADOW) {
  // ── shadow 自证态（外审 §七.3 P1）：只读 visual_ab_metrics.json ──
  //   shadow 态 run_visual 只跑 visual_ab（BASE_SCRIPTS.filter），不产生
  //   gravel_pairs_metrics.json —— 不要求它，否则复核链在自证态恒断。
  //   判据切到 d104MeanMax ≥ 0.5（判别力硬证）。
  // V110 · 双态口径硬提示（外审 §七.2 / §4.3）：shadow 判据读正常态产物必红，此处显式告知，
  //   不再让人靠「d104MeanMax 超小 ⇒ 判据错」反推口径配错。
  //   ⚠ V110 回归补丁：判据只看**末级目录名**（basename），不对绝对路径做子串匹配 —— 否则
  //   仓库/runner 路径本身含 `shadow`（如 …/shadow-repo/…）时校验静默失效（假 PASS）。
  if (!basename(out).toLowerCase().includes('shadow')) {
    problems.push(`ARTIFACT_MODE=shadow 但 VISUAL_OUT=${out} 未指向 shadow 产物目录（会按自证判据读正常态产物 ⇒ 必红；请同时设 VISUAL_OUT=.qa/visual-shadow）`);
  }
  if (visual) {
    if (visual.ok === true) {
      console.log('① visual_ab ok=true（shadow 自证态）');
    } else {
      problems.push(`visual_ab ok=${visual.ok}（应 true）`);
    }
    const r = checkD104(visual, 'ge');
    problems.push(...r.problems);
    d104Report = { meanMax: r.meanMax, shape: r.shape, keys: r.keys };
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
    // V110 · 派生包络在 audit 层生效（外审 §七.1 / §4.2 P1）：cap 原只在 gravel_pairs.mjs 内部
    //   判，audit 只 console.log 复算值 ⇒ 影子 S2（gravel.ok=true + zeroEnvelope.meanMax=40）
    //   实测 audit PASS，属「证据伪造」纵深缺口。此处复算 derivedMeanMax 后**同步判** metrics 里
    //   自报的 zeroEnvelope.meanMax —— 防基线人为放大 + ok 字段同步伪造（两者一起改也过不了）。
    const zeroMeanMax = Number(zero.meanMax);
    console.log(`    zeroEnvelope meanMax=${zeroMeanMax} gt8Max=${zero.gt8Max ?? '?'} derivedMeanMax=${derivedMeanMax}（cap=${ZERO_ENVELOPE_ABS_CAP}, otherMeanMax=${otherMeanMax}）`);
    if (!Number.isFinite(zeroMeanMax)) {
      problems.push(`zeroEnvelope.meanMax=${zero.meanMax}（应为有限数值，metrics 形状异常）`);
    } else if (zeroMeanMax > derivedMeanMax) {
      problems.push(`zeroEnvelope.meanMax=${zeroMeanMax} > derivedMeanMax=${derivedMeanMax}（派生包络在 audit 层生效：防基线人为放大 + ok 字段同步伪造）`);
    } else if (zeroMeanMax < 0.05) {
      // V111 · 下限对称（外审 §4.2 P1）：此前只判上界 ⇒ 「基线被人为清零（meanMax≈0）+ ok=true」
      //   在 audit 层恒绿。实跑侧 gravel_pairs.mjs:169 的 P_zero 下界此处抄一份，两侧同源
      //   （上限 = 派生包络 cap；下限 = 固定防清零下界）。⚠ 下界数值字面在本文件内仅此 1 处
      //   （tests/road_detail.test.ts 有对应唯一性计数锁）。
      problems.push(`zeroEnvelope.meanMax=${zeroMeanMax} 低于下限（与 gravel_pairs.mjs:169 实跑侧 P_zero 下界同源，防人为清零基线）`);
    }
    zeroReport = {
      meanMax: Number.isFinite(zeroMeanMax) ? zeroMeanMax : null,
      gt8Max: zero.gt8Max ?? null,
      derivedMeanMax,
      otherMeanMax
    };
  }

  // ── ② visual_ab：D_v103/D_v104 shape/n/meanMax + 每机位 mean ──
  if (visual) {
    if (visual.ok === true) {
      console.log('② visual_ab ok=true');
    } else {
      problems.push(`visual_ab ok=${visual.ok}（应 true）`);
    }
    const r = checkD104(visual, 'lt');
    problems.push(...r.problems);
    d104Report = { meanMax: r.meanMax, shape: r.shape, keys: r.keys };
    const [d103rows, d103meta] = rows_of(visual, 'D_v103');
    console.log(`    D_v103 shape=${d103meta.shape} n=${d103meta.keys.length} d103MeanMax=${(Object.values(d103rows).length ? Math.max(...Object.values(d103rows).map((r) => r.mean)) : NaN)}`);
  }

  // ── ③ road 主贴图可见性（V112 · 外审 P0 §4.1）：正常态跑全量脚本 ⇒ road_lock_metrics.json
  //   必然存在；缺失即「road 贴图可见性护栏没跑/证据被删」⇒ 明确报缺（不静默跳过）。
  //   ⚠ 用 checkRoadLock 复算（不信自报 ok），与实跑侧同一判据函数 judgeRoadLock。
  const rl = checkRoadLock(out, 'normal');
  problems.push(...rl.problems);
  // ⚠ bootstrap 态（两跳第一跳）在报告里必须保留真实 mode，不能记成 'normal' ——
  //   否则复核者只看 artifact_audit_report.json 会误以为「本轮已做真判据」。
  roadReport = rl.bootstrap ? { mode: 'bootstrap', metric: null } : { mode: 'normal', metric: rl.metric };
}

// ── ③ 结论（打印区分两态，防误读判据口径）──
// V110 · 结论落盘（外审 §七.2 / §4.3）：判定写进 OUT 下 artifact_audit_report.json，随 metrics
//   一起进 CI artifact（writeJson 自带 best-effort mkdir，失败仅警告不阻断判定）。
// V111 · 落盘失败转红（外审 §4.5 P2）：writeJson 现返回落盘结果，失败即 problems.push ⇒ 判定
//   无法留痕时 audit 不再 PASS（此前只能翻 job 日志才发现报告缺失）。⚠ 必须在下方
//   `problems.length === 0` 判定**之前**执行，否则恒 PASS。
const reportOk = writeJson(out, 'artifact_audit_report.json', {
  mode: MODE_LABEL,
  shadow: SHADOW,
  roadShadow: ROAD_SHADOW,
  out,
  problems,
  d104: d104Report,
  zero: zeroReport,
  road: roadReport
});
if (!reportOk) problems.push('artifact_audit_report.json 落盘失败（判定无法留痕 ⇒ 复核链断裂）');
if (problems.length === 0) {
  const passNote = ROAD_SHADOW
    ? 'road_lock ok + 复算 mean≥1.5（road 贴图被换必被检出）'
    : SHADOW
      ? 'visual_ab ok + D_v104 WRAPPED/7键/d104MeanMax≥0.5'
      : roadReport?.mode === 'bootstrap'
        // ⚠ 两跳第一跳：必须显式说「未做真判据」，否则读者会把 PASS 误读成「road 贴图已验证」
        ? 'gravel_pairs ok + visual_ab ok + D_v104 WRAPPED/7键/d104MeanMax<0.01 + road_lock **bootstrap（只写基准、未做真判据，需第二跳）**'
        : 'gravel_pairs ok + visual_ab ok + D_v104 WRAPPED/7键/d104MeanMax<0.01 + road_lock ok（road 主贴图仍等于 V112 烘焙）';
  console.log(`\n[artifact_audit] PASS（${MODE_LABEL}）· ${passNote} 全符合`);
  process.exit(0);
} else {
  console.error(`\n[artifact_audit] FAIL（${MODE_LABEL}）`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
