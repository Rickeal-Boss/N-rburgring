/**
 * V112 · road_lock 判据纯 Node 自证（无浏览器；CI 不跑，人工/本机可跑）
 *
 * 用法：`node tools/visual/road_lock_selftest.mjs`
 *
 * 为什么需要：本机无可用浏览器（playwright 未装浏览器 + Edge 沙箱 EACCES），
 *   `tools/visual/road_lock.mjs` 的真实像素首验只能在 CI。但「守卫本身是否真能判别」
 *   不能等 CI —— 本文件把判据抽出的纯函数（judgeRoadLock / bootstrapDecision / pngSize）
 *   用假数据三组验证：
 *     A 回退态必红：外审实测的回退数值（mean 2.0332 / gt8 5.4682%）喂进判据 ⇒ 必须红；
 *     B 干净态必绿：干净态量级（mean 0.28 / gt8 0.9%）⇒ 必须绿（且边界值两侧各有断言）；
 *     C bootstrap 拒绝覆盖：fixture 已存在且未 FORCE ⇒ refuse（防误刷基准把回归刷绿）。
 *   A/B 是判别力的**双向**自证：只证「干净绿」不证「回退红」，守卫可能恒真（V104 教训）。
 *
 * exit 0 = 三组全通过；exit 1 = 有断言失败（打印明细）。
 */
import {
  judgeRoadLock,
  bootstrapDecision,
  shadowBootstrapConflict,
  pngSize,
  ROAD_LOCK_MAX_MEAN,
  ROAD_LOCK_MAX_GT8,
  ROAD_SHADOW_MIN_MEAN
} from './lib/common.mjs';

const results = [];
function check(cond, msg, detail) {
  results.push({ ok: !!cond, msg });
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${detail !== undefined ? `  → ${detail}` : ''}`);
}

/* ── A · 回退态必红（外审行为级硬证：Track.ts/roadTexture.ts 整幅回退 V110 的实测数值）── */
console.log('\nA · 回退态必红（外审实测 mean 2.0332 / gt8 5.4682%，全分辨率；降采样后量级仍越界）');
{
  const rollback = { mean: 2.0332, gt8: 5.4682, gt40: 0.42, max: 255, top: 1.9, bottom: 2.1 };
  const j = judgeRoadLock(rollback, 'normal');
  check(j.ok === false, `回退态判据必须红（mean ${rollback.mean} > ${ROAD_LOCK_MAX_MEAN} 且 gt8 ${rollback.gt8}% > ${ROAD_LOCK_MAX_GT8}%）`, j.problems.join('；'));
  check(j.problems.length >= 2, '回退态同时触发 mean 与 gt8 两条越界（双判据独立）', `problems=${j.problems.length}`);
  // 降采样把量级压低的保守情形（外审 4× 降采样后估计 ~1.6 量级）：仍必须红
  const rollbackDs = { mean: 1.55, gt8: 3.9 };
  check(judgeRoadLock(rollbackDs, 'normal').ok === false, `回退态降采样保守情形 mean=1.55 / gt8=3.9% 仍必须红`);
}

/* ── B · 干净态必绿（含边界值两侧）── */
console.log('\nB · 干净态必绿（干净态实测 < 0.35；含阈值边界两侧）');
{
  check(judgeRoadLock({ mean: 0.28, gt8: 0.9 }, 'normal').ok === true, '干净态 mean=0.28 / gt8=0.9% ⇒ 绿');
  check(judgeRoadLock({ mean: 0.0, gt8: 0.0 }, 'normal').ok === true, '逐位相同 mean=0 / gt8=0 ⇒ 绿');
  check(judgeRoadLock({ mean: ROAD_LOCK_MAX_MEAN, gt8: ROAD_LOCK_MAX_GT8 }, 'normal').ok === true, `阈值边界（mean=${ROAD_LOCK_MAX_MEAN} / gt8=${ROAD_LOCK_MAX_GT8}，判据为 ≤）⇒ 绿`);
  check(judgeRoadLock({ mean: ROAD_LOCK_MAX_MEAN + 0.001, gt8: 0 }, 'normal').ok === false, '边界外 mean 超 0.001 ⇒ 红（判据不是恒真）');
  check(judgeRoadLock({ mean: 0, gt8: ROAD_LOCK_MAX_GT8 + 0.001 }, 'normal').ok === false, '边界外 gt8 超 0.001 ⇒ 红（gt8 判据独立生效）');
  // 非有限数值（页内 metric 异常）必须红，不能被 NaN 比较静默放过
  check(judgeRoadLock({ mean: NaN, gt8: 0 }, 'normal').ok === false, '指标 NaN ⇒ 红（NaN 比较不会静默通过）');
}

/* ── C · 判别力自证态（ROAD_SHADOW=flat）：填沥青基色后必须 ≥ 下限 ── */
console.log(`\nC · 判别力自证态（填 ${'#413e3b'} 后 mean ≥ ${ROAD_SHADOW_MIN_MEAN}）`);
{
  check(judgeRoadLock({ mean: 6.2, gt8: 71.0 }, 'flat').ok === true, '自证态 mean=6.2 ⇒ 绿（贴图被换能被检出）');
  check(judgeRoadLock({ mean: ROAD_SHADOW_MIN_MEAN, gt8: 10 }, 'flat').ok === true, `自证态边界 mean=${ROAD_SHADOW_MIN_MEAN}（判据为 ≥）⇒ 绿`);
  check(judgeRoadLock({ mean: ROAD_SHADOW_MIN_MEAN - 0.01, gt8: 10 }, 'flat').ok === false, '自证态 mean 低于下限 ⇒ 红（守卫无判别力时自证必须红）');
}

/* ── D · bootstrap 决策（防误刷基准把回归刷绿）── */
console.log('\nD · bootstrap 决策（fixture 已存在必须拒绝覆盖，除非显式 FORCE）');
{
  const refuse = bootstrapDecision({ bootstrap: true, force: false, exists: true });
  check(refuse.action === 'refuse', 'fixture 已存在 + 未 FORCE ⇒ refuse（拒绝覆盖基准）', refuse.reason);
  const first = bootstrapDecision({ bootstrap: true, force: false, exists: false });
  check(first.action === 'write', 'fixture 不存在 ⇒ write（首次生成）', first.reason);
  const forced = bootstrapDecision({ bootstrap: true, force: true, exists: true });
  check(forced.action === 'write', 'ROAD_LOCK_FORCE=1 ⇒ write（显式覆盖）', forced.reason);
  const normal = bootstrapDecision({ bootstrap: false, force: false, exists: true });
  check(normal.action === 'run', '未设 BOOTSTRAP ⇒ run（CI 走正常守卫，绝不写基准）', normal.reason);
  const normalNoFixture = bootstrapDecision({ bootstrap: false, force: false, exists: false });
  check(normalNoFixture.action === 'run', '未设 BOOTSTRAP 且无 fixture ⇒ 仍 run（随后按缺基准报红，绝不静默跳过）', normalNoFixture.reason);
}

/* ── E · pngSize（fixture 尺寸校验的底座，防「尺寸漂移但被判绿」）── */
console.log('\nE · pngSize 解析（尺寸校验底座）');
{
  // 构造最小 PNG 头：签名 + IHDR 长度/类型 + 256×220
  const h = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(h, 0);
  h.writeUInt32BE(13, 8);
  h.write('IHDR', 12, 'latin1');
  h.writeUInt32BE(256, 16);
  h.writeUInt32BE(220, 20);
  const s = pngSize(h);
  check(s && s.width === 256 && s.height === 220, 'IHDR 256×220 正确解析', JSON.stringify(s));
  check(pngSize(Buffer.from('not a png at all.......')) === null, '非 PNG ⇒ null（不会误判尺寸）');
  check(pngSize(Buffer.alloc(4)) === null, '截断 ⇒ null（不越界读）');
}

/* ── F · 自证态 × bootstrap 冲突（防误配：自证 step 静默退化成写基准）── */
console.log('\nF · 自证态 × bootstrap 冲突判定（防自证 step 静默变成写基准）');
{
  check(shadowBootstrapConflict({ mode: 'flat', bootAction: 'write' }).conflict === true, 'flat + bootstrap(write) ⇒ 冲突（拒绝运行）');
  check(shadowBootstrapConflict({ mode: 'flat', bootAction: 'run' }).conflict === false, 'flat + 正常运行 ⇒ 不冲突（自证态正常路径）');
  check(shadowBootstrapConflict({ mode: 'normal', bootAction: 'write' }).conflict === false, 'normal + bootstrap(write) ⇒ 不冲突（两跳第一跳正常路径）');
  check(shadowBootstrapConflict({ mode: 'normal', bootAction: 'run' }).conflict === false, 'normal + 正常运行 ⇒ 不冲突');
}

const ok = results.every((r) => r.ok);
console.log(`\n[road_lock_selftest] ${ok ? 'PASS' : 'FAIL'} · ${results.filter((r) => r.ok).length}/${results.length}`);
process.exit(ok ? 0 : 1);
