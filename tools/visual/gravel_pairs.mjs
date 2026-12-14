/**
 * V103 Phase 5 · 像素守卫 —— 砾石贴图「受控双态异步 A/B」（3 pair × 6 机位）
 *
 * 由 V102 证据包 `qa/v102/v102_gravel_pairs.mjs` 改造（沙箱路径 → CI 参数化）。
 * 口径（报告 §七.1 / §3.4）：每对只做 paint(a)/render/paint(b)/render，全部走
 * `new Image().onload + drawImage + map.needsUpdate`，之后才恢复原图再进入下一对，
 * 最大限度隔离帧漂移。⚠ 禁止同步 `ctx.fillRect` 后立刻 render 作纯色影子
 * （SwiftShader 下是伪阴性）。
 *
 * 三对：
 *   P_v102_flat  = V102 原图 vs 纯色      （V102 贴图清晰可见，权威判据）
 *   P_v101_flat  = V101 原图贴图 vs 纯色  （V101 贴图可见但低对比）
 *   P_v102_v101  = V102 原图 vs V101 原图 （版本回归：V102 提升了对比度）
 *
 * V101 基线用提交 fixture `tests/visual/fixtures/gravel_v101.png`
 * （= V102 证据包 `v101_baseline/G_gravel_orig.png`，V101 运行时 canvas 导出的真实贴图，
 *  浏览器无关、跨环境稳定）。V102 原图是运行时 `map.image` 的实时 canvas 内容。
 *  ⚠ 不可用 `qa/v102/G_gravel_orig.png`（V102 原图）当 V101 基线：那会让
 *  P_v102_v101 = 运行时 vs 自身 ≈ 0，违背报告「版本回归 ≥0.5/≥1%」阈值。
 *
 * 阈值（报告 §七.1 留裕度；V104 修复见下）：
 *   P_v102_flat  ≥1 机位 mean ≥ 3 且 gt8 ≥ 8%（实测 6.8162 / 19.1858%）
 *   P_v101_flat  ≥1 机位 mean ≥ 1 且 gt8 ≥ 2%（实测 3.1465 / 16.8316%，fixture 有效性自检）
 *   ⚠ V104 修复（外审 §6.4/§八.3）：P_v102_v101 与 P_zero **降级为记录性**（不作硬断言）——
 *     2× 派生阈值（≥max(0.5,2×同机位 P_zero)）对干净/退化判别力为零（V104 干净实测
 *     meanMax=6.9912/gt8Max=12.7257% 反而低于 P_zero 噪声基线），提高倍数只会让干净更红。
 *     版本回归的真实判别已由 road_detail.test.ts 的 7 张 fixture md5 清单（字节级）+
 *     上方 P_v102_flat / P_v101_flat 可见性断言承担。
 */
import { loadEnv, launch, openGame, installInPage, readGravelS, readFixture, savePng, writeJson, makeAssertor, NOISE_MEAN_MAX, NOISE_GT8_MAX, ZERO_ENVELOPE_ABS_CAP } from './lib/common.mjs';

const env = loadEnv();
const browser = await launch(env);
const { page, errors } = await openGame(browser, env, 'autostart&quality=low&gpufake=software&track=suedschleife&view=chase&s=2900&noprewarm');
await installInPage(page);

const gs = readGravelS(env);
const v101Tex = readFixture(env, 'gravel_v101.png');
const shots = [
  ['gravel_a_side', 'side', gs[1] ?? gs[0]],
  ['gravel_b_orbit', 'orbit', gs[2] ?? gs[0]],
  ['gravel_c_chase', 'chase', gs[3] ?? gs[0]],
  ['gravel_d_side', 'side', gs[4] ?? gs[0]],
  ['chase_s2900', 'chase', 2900],
  ['orbit_s2900', 'orbit', 2900]
];

const setup = await page.evaluate(async (v101Tex) => {
  const g = window.__game;
  let mesh = null;
  g.scene.traverse((o) => { if (!mesh && o.name === 'gravel-runoff') mesh = o; });
  if (!mesh) return { found: false };
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const c = mat.map.image;
  const mk = (hex) => {
    const x = document.createElement('canvas');
    x.width = c.width; x.height = c.height;
    const cx = x.getContext('2d');
    cx.fillStyle = hex; cx.fillRect(0, 0, c.width, c.height);
    return x.toDataURL('image/png');
  };
  window.__gp = { mat, c, origUrl: c.toDataURL('image/png'), flatUrl: mk('#8a8478'), v101Tex };
  return { found: true, mapSize: [c.width, c.height], triangles: mesh.geometry.index.count / 3 };
}, v101Tex);
console.log('setup', JSON.stringify(setup));
if (!setup.found) {
  console.error('[gravel_pairs] 未找到 gravel-runoff mesh —— 无法执行守卫');
  await browser.close();
  process.exit(2);
}

const pairs = [
  ['P_v102_flat', 'V102 原图 vs 纯色（受控双态 Image.onload）', ['origUrl', 'flatUrl']],
  ['P_v101_flat', 'V101 原图贴图 vs 纯色（受控双态 Image.onload）', ['v101Tex', 'flatUrl']],
  ['P_v102_v101', 'V102 原图 vs V101 原图贴图（受控双态 Image.onload）', ['origUrl', 'v101Tex']],
  // V104 · 报告 §七.3 · 零差对照：origUrl vs origUrl（逐位相同）经同一受控双态异步 A/B
  // 管线，量出**同机位**帧漂移噪声基线（外审实测 mean≈1.42 / gt8≈5.5%）。版本回归阈值
  // 不再贴噪声之下，而是「信号 ≥ 2× 同机位零差基线」（随 runner 噪声自适应）。
  ['P_zero', '零差对照：origUrl vs origUrl（受控双态帧漂移噪声基线）', ['origUrl', 'origUrl']]
];

const R = {
  errors,
  setup,
  note: '受控双态异步贴图 A/B：每个 pair 独立 paint(a)/render/paint(b)/render，之后才恢复原图；避免四态连续 await 带来的额外帧漂移。所有替换走 Image.onload + drawImage + map.needsUpdate。',
  shots,
  pairs: pairs.map((x) => ({ tag: x[0], desc: x[1], rows: {} }))
};

for (const [name, mode, s] of shots) {
  await page.evaluate(({ mode, s }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s, 9.5);
    else { g.drive.state.s = s; g.drive.state.lateral = 9.5; }
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const all = await page.evaluate(async (pairs) => {
    const g = window.__game, G = window.__gp;
    const { mat, c, origUrl, flatUrl, v101Tex } = G;
    const urls = { origUrl, flatUrl, v101Tex };
    const out = {};
    for (const [tag, , keys] of pairs) {
      await window.__paint(mat.map, urls[keys[0]]);
      const a = window.__render(g);
      await window.__paint(mat.map, urls[keys[1]]);
      const b = window.__render(g);
      out[tag] = { a, b, m: await window.__metric(a, b) };
      await window.__paint(mat.map, origUrl); // 恢复原图后再进入下一 pair
    }
    return out;
  }, pairs.map((x) => [x[0], x[1], x[2]]));

  for (const [tag] of pairs) {
    const pair = all[tag];
    savePng(env.out, `${tag}_base_${name}.png`, pair.a);
    savePng(env.out, `${tag}_var_${name}.png`, pair.b);
    R.pairs.find((x) => x.tag === tag).rows[name] = pair.m;
  }
  console.log(`[gravel_pairs] done shot ${name} s=${s}`);
}

// ── 阈值断言（报告 §七.1 留裕度）──
const assertor = makeAssertor('gravel_pairs');
const summary = {};
for (const [tag] of pairs) {
  const rows = R.pairs.find((x) => x.tag === tag).rows;
  const means = Object.values(rows).map((r) => r.mean);
  const gt8s = Object.values(rows).map((r) => r.gt8);
  summary[tag] = {
    meanAvg: +(means.reduce((a, b) => a + b, 0) / means.length).toFixed(4),
    meanMax: +Math.max(...means).toFixed(4),
    gt8Max: +Math.max(...gt8s).toFixed(4),
    rows
  };
}
const anyShot = (tag, fn) => Object.entries(R.pairs.find((x) => x.tag === tag).rows).some(([n, r]) => fn(r, n));
const fmt = (tag) => `meanMax=${summary[tag].meanMax} gt8Max=${summary[tag].gt8Max}`;

assertor.check(
  anyShot('P_v102_flat', (r) => r.mean >= 3 && r.gt8 >= 8),
  'P_v102_flat：≥1 机位 mean≥3 且 gt8≥8%（V102 贴图清晰可见）',
  fmt('P_v102_flat')
);

// ── V104 · 零差对照进 CI（报告 §七.3）：噪声基线（记录性 + 包络）──
//   噪声基线 = 两张逐位相同的贴图（origUrl vs origUrl）经同一受控双态异步 A/B 管线的
//   帧漂移（外审实测 mean≈1.42 / gt8≈5.5%，同 evaluate 更高）。P_zero 自身必须落在
//   实测包络内（防基线被人为放大/缩小）—— 记录性 + 包络，不作版本回归判别。
//   ⚠ V104 修复（外审 §6.4）：P_v102_v101 的 2× 派生阈值已删（判别力为零，见下）。
const zeroRows = R.pairs.find((x) => x.tag === 'P_zero').rows;
const zeroMeans = Object.values(zeroRows).map((r) => r.mean);
const zeroGt8s = Object.values(zeroRows).map((r) => r.gt8);
const zeroMeanMax = Math.max(...zeroMeans);
const zeroGt8Max = Math.max(...zeroGt8s);
// V107 · P_zero 包络改同次实跑派生式（外审 §七.1 方案 A）：不再用固定上界当「零差」判据
//   （V105→V106 两次假红同源：10 不是全域噪声上界，本机 12.2018 已破界）。改由本次其它
//   pair 的实测 meanMax 派生：zeroMeanMax <= max(NOISE_MEAN_MAX, 1.5 × 其它pair meanMax)。
//   ⚠ 1.5× 派生阈值对「基线人为放大」仍有判别力（放大到 50 ⇒ 50 > 15.49 ⇒ 红），
//   且随 runner 噪声自适应；≥0.05 下界保留防人为清零。gt8 保持固定 [0.05, NOISE_GT8_MAX]。
// V109 · 派生式上界加绝对兜底 cap（外审 §七.4 + E 组影子实测）：纯派生式对「基线整体抬高」
//   无判别力（E1 影子 zeroMeans.push(40)：40 ≤ 1.5×28.6=42.9 ⇒ 假绿），故再套
//   min(ZERO_ENVELOPE_ABS_CAP=20, …)：40 > 20 转红、干净实测 12.02 ≤ 20 仍绿。
//   cap 依据见 common.mjs ZERO_ENVELOPE_ABS_CAP 注释（历轮干净上界 7.40~12.20，cap=20）。
const otherMeanMax = Math.max(summary.P_v102_flat.meanMax, summary.P_v101_flat.meanMax, summary.P_v102_v101.meanMax);
const derivedMeanMax = Math.min(ZERO_ENVELOPE_ABS_CAP, Math.max(NOISE_MEAN_MAX, 1.5 * otherMeanMax));
assertor.check(
  zeroMeanMax >= 0.05 && zeroMeanMax <= derivedMeanMax,
  `P_zero 零差基线 meanMax 落在同次实跑派生包络 [0.05, min(ZERO_ENVELOPE_ABS_CAP=${ZERO_ENVELOPE_ABS_CAP}, max(NOISE_MEAN_MAX=${NOISE_MEAN_MAX}, 1.5×其它pair meanMax=${otherMeanMax.toFixed(4)}))=${derivedMeanMax.toFixed(4)}]（防人为放大基线；cap 绝对兜底见 common.mjs V109 注释）`,
  `zeroMeanMax=${zeroMeanMax.toFixed(4)}`
);
assertor.check(
  zeroGt8Max >= 0.05 && zeroGt8Max <= NOISE_GT8_MAX,
  `P_zero 零差基线 gt8Max 落在实测包络 [0.05, NOISE_GT8_MAX=${NOISE_GT8_MAX}]`,
  `zeroGt8Max=${zeroGt8Max.toFixed(4)}`
);

// ── V104 · P_v102_v101 降级为**记录性**（外审 §6.4/§八.3）──
//   原派生阈值（≥max(0.5, 2×同机位 P_zero)）对干净/退化判别力为零：V104 干净实测
//   P_v102_v101 meanMax=6.9912 / gt8Max=12.7257%，反而低于同机位 P_zero 噪声基线
//   （meanMax=7.3787 / gt8=13.6916%）⇒ 恒假红；提高倍数只会让干净更红。版本回归的真实判别
//   已由 road_detail.test.ts 的 7 张 fixture md5 清单（字节级）+ 上方 P_v102_flat /
//   P_v101_flat 可见性断言承担。P_v102_v101 与 P_zero 的 rows 仍写进 metrics（下方 writeJson
//   summary 含全部 pair），供外审与 CI 追溯，但**不作硬断言**。
const v101Rows = R.pairs.find((x) => x.tag === 'P_v102_v101').rows;
console.log(
  `[gravel_pairs] P_v102_v101 记录性对照（不硬断言）：${fmt('P_v102_v101')} ` +
    `zeroMeanMax=${zeroMeanMax.toFixed(4)} zeroGt8Max=${zeroGt8Max.toFixed(4)} (rows=${Object.keys(v101Rows).length})`
);
assertor.check(
  anyShot('P_v101_flat', (r) => r.mean >= 1 && r.gt8 >= 2),
  'P_v101_flat：≥1 机位 mean≥1 且 gt8≥2%（V101 fixture 有效、A/B 工具非伪阴性）',
  fmt('P_v101_flat')
);
assertor.check(errors.length === 0, '无 pageerror / requestfailed', `errors=${errors.length}`);

writeJson(env.out, 'gravel_pairs_metrics.json', { ok: assertor.results.every((r) => r.ok), summary, setup, errors, zeroEnvelope: { meanMax: +zeroMeanMax.toFixed(4), gt8Max: +zeroGt8Max.toFixed(4) } });
const ok = assertor.results.every((r) => r.ok);
console.log(`\n[gravel_pairs] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}`);
await browser.close();
process.exit(ok ? 0 : 1);
