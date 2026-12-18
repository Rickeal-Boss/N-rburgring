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
  ROAD_LOCK_MAX_MAX,
  ROAD_SHADOW_MIN_MEAN
} from './lib/common.mjs';

const results = [];
function check(cond, msg, detail) {
  results.push({ ok: !!cond, msg });
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${detail !== undefined ? `  → ${detail}` : ''}`);
}

/* ── A · 回退态必红（V112 · B1：干净实测，非噪声污染值）────────────────────────
 * 回退态来源：隔离 worktree = HEAD + 只回退 roadTexture.ts/Track.ts 到 V110 + 保留确定性
 * paintNoise（= 外审「整幅回退 V110」在 CI 里的真实形态），256×220 域零缓存实测。
 * ⚠ 旧用例用的 {mean 2.0332, gt8 5.4682%} 是**全分辨率噪声污染值**，已作废（见 common.mjs 注释）。 */
console.log('\nA · 回退态必红（V110 回退实测 mean 0.5066 / gt8 0.8221% / max 56.3）');
{
  const rollback = { mean: 0.5066, gt8: 0.8221, gt40: 0, max: 56.3 };
  const j = judgeRoadLock(rollback, 'normal');
  check(j.ok === false, `回退态判据必须红（gt8 ${rollback.gt8}% > ${ROAD_LOCK_MAX_GT8}% 且 max ${rollback.max} > ${ROAD_LOCK_MAX_MAX}）`, j.problems.join('；'));
  check(j.problems.length >= 2, '回退态同时触发 gt8 与 max 两条越界（双判据独立）', `problems=${j.problems.length}`);
  // 只越 gt8、max 正常的情形：单靠 gt8 也必须红（证明 gt8 判据独立生效）
  check(judgeRoadLock({ mean: 0.3, gt8: 0.8221, max: 2.7 }, 'normal').ok === false, '仅 gt8 越界（max 正常）⇒ 仍红');
  // 只越 max、gt8 正常的情形：单靠 max 也必须红
  check(judgeRoadLock({ mean: 0.3, gt8: 0, max: 56.3 }, 'normal').ok === false, '仅 max 越界（gt8 正常）⇒ 仍红');
  // ⚠ 关键回归用例：旧判据（mean≤1.2）放过的回退态，新判据必须抓住
  check(rollback.mean <= ROAD_LOCK_MAX_MEAN, `回退态 mean ${rollback.mean} 本就在记录阈值 ${ROAD_LOCK_MAX_MEAN} 之内 ⇒ 证明「靠 mean 抓不到」，新判据靠 gt8/max 才抓到`);
}

/* ── B · 干净态必绿（干净实测 mean 0.2935 / gt8 0 / max 2.7）+ 边界两侧 ── */
console.log('\nB · 干净态必绿（CI 实测 0.2517/0/2.7；本机复测 0.2935/0/2.7；含边界两侧）');
{
  check(judgeRoadLock({ mean: 0.2935, gt8: 0, max: 2.7 }, 'normal').ok === true, '干净态实测值（本机）⇒ 绿');
  check(judgeRoadLock({ mean: 0.2517, gt8: 0, max: 2.7 }, 'normal').ok === true, '干净态实测值（CI）⇒ 绿');
  check(judgeRoadLock({ mean: 0, gt8: 0, max: 0 }, 'normal').ok === true, '逐位相同 mean=0 / gt8=0 / max=0 ⇒ 绿');
  // 边界：判据为 ≤，故「等于阈值」必须绿
  check(judgeRoadLock({ mean: 0.29, gt8: ROAD_LOCK_MAX_GT8, max: ROAD_LOCK_MAX_MAX }, 'normal').ok === true, `边界值 gt8=${ROAD_LOCK_MAX_GT8}% 且 max=${ROAD_LOCK_MAX_MAX}（判据为 ≤）⇒ 绿`);
  check(judgeRoadLock({ mean: 0.29, gt8: 0.5001, max: 2.7 }, 'normal').ok === false, 'gt8 超边界 0.0001 ⇒ 红（判据不是恒真）');
  check(judgeRoadLock({ mean: 0.29, gt8: 0, max: 20.01 }, 'normal').ok === false, 'max 超边界 0.01 ⇒ 红（max 判据独立生效）');
  // ⚠ mean 已降为记录性：mean 单独越界、gt8/max 干净 ⇒ 必须绿（否则等于没降级）
  check(judgeRoadLock({ mean: ROAD_LOCK_MAX_MEAN + 5, gt8: 0, max: 2.7 }, 'normal').ok === true, `mean 单独越界（${ROAD_LOCK_MAX_MEAN + 5}）但 gt8/max 干净 ⇒ 绿（证明 mean 仅记录、不参与判定）`);
  // 非有限数值（页内 metric 异常）必须红，不能被 NaN 比较静默放过
  check(judgeRoadLock({ mean: NaN, gt8: 0, max: 0 }, 'normal').ok === false, 'mean NaN ⇒ 红（指标非有限值即异常）');
  check(judgeRoadLock({ mean: 0.29, gt8: 0, max: NaN }, 'normal').ok === false, 'max NaN ⇒ 红（页内 __metric 形状异常不得静默放过）');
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
