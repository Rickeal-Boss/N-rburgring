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
 * 阈值（报告 §七.1 留裕度）：
 *   P_v102_flat  ≥1 机位 mean ≥ 3 且 gt8 ≥ 8%（实测 6.8162 / 19.1858%）
 *   P_v102_v101  ≥1 机位 mean ≥ 0.5 且 gt8 ≥ 1%（实测 1.0733 / 5.0547%）
 *   P_v101_flat  ≥1 机位 mean ≥ 1 且 gt8 ≥ 2%（实测 3.1465 / 16.8316%，fixture 有效性自检）
 */
import { loadEnv, launch, openGame, installInPage, readGravelS, readFixture, savePng, writeJson, makeAssertor } from './lib/common.mjs';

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

// ── V104 · 零差对照进 CI（报告 §七.3）：噪声基线 + 派生阈值 ──
//   噪声基线 = 两张逐位相同的贴图（origUrl vs origUrl）经同一受控双态异步 A/B 管线的
//   帧漂移（外审实测 mean≈1.42 / gt8≈5.5%，同 evaluate 更高）。P_zero 自身必须落在
//   实测包络内（防基线被人为放大/缩小）；P_v102_v101 的版本差信号必须**显著高于**
//   同机位 P_zero（≥2× 且 ≥绝对下限），使阈值随 runner 噪声自适应，不再贴噪声之下。
const zeroRows = R.pairs.find((x) => x.tag === 'P_zero').rows;
const zeroMeans = Object.values(zeroRows).map((r) => r.mean);
const zeroGt8s = Object.values(zeroRows).map((r) => r.gt8);
const zeroMeanMax = Math.max(...zeroMeans);
const zeroGt8Max = Math.max(...zeroGt8s);
assertor.check(
  zeroMeanMax >= 0.05 && zeroMeanMax <= 10,
  'P_zero 零差基线 meanMax 落在实测包络 [0.05, 10]（防人为放大基线）',
  `zeroMeanMax=${zeroMeanMax.toFixed(4)}`
);
assertor.check(
  zeroGt8Max >= 0.05 && zeroGt8Max <= 30,
  'P_zero 零差基线 gt8Max 落在实测包络 [0.05, 30]',
  `zeroGt8Max=${zeroGt8Max.toFixed(4)}`
);

// 版本回归阈值 = 派生式（同机位零差基线 2× 与绝对下限取大）。⚠ 验收（报告 §七.3）：
//   CI5（生产绘制 of []）/ CI6（fixture 被替换）影子须转红 —— 首验在 GitHub Actions CI
//   （本机不装 playwright，见 run_visual.mjs / ci.yml；本仓库只跑代码推理）。
const v101Rows = R.pairs.find((x) => x.tag === 'P_v102_v101').rows;
const derivedSignal = Object.entries(v101Rows).some(([n, r]) => {
  const z = zeroRows[n];
  if (!z) return false;
  return r.mean >= Math.max(0.5, 2 * z.mean) && r.gt8 >= Math.max(1, 2 * z.gt8);
});
assertor.check(
  derivedSignal,
  'P_v102_v101：≥1 机位 mean ≥ max(0.5, 2×同机位 P_zero.mean) 且 gt8 ≥ max(1, 2×同机位 P_zero.gt8)（版本差显著高于噪声基线）',
  `${fmt('P_v102_v101')} zeroMeanMax=${zeroMeanMax.toFixed(4)}`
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
