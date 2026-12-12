/**
 * V103 Phase 5 · 像素守卫 —— 砾石贴图「纯黑/纯白强对比有效性自检」（12 机位）
 *
 * 由 V102 证据包 `qa/v102/v102_gravel_sanity.mjs` 改造（沙箱路径 → CI 参数化）。
 * 口径（报告 §七.1 / §3.3）：真同帧 sanity —— 单次 evaluate 内把砾石 `map` 换成
 * 纯黑/纯白强对比，验证「砾石带确实进入相机视野 + 渲染确实响应贴图」。若纯黑 A/B
 * 也接近 0 ⇒ 机位没看到砾石带（A/B 工具缺陷）；若纯黑明显而原图 vs 纯色接近 0 ⇒
 * 贴图对比度太低是真实结论。全部替换走 `new Image().onload + drawImage + needsUpdate`。
 *
 * 阈值（报告 §七.1 留裕度）：
 *   black_max_mean ≥ 1 且 white_max_mean ≥ 1（实测 6.7106 / 13.4055）
 *   ⇒ gravel_in_view / render_responds 有效。
 */
import { loadEnv, launch, openGame, installInPage, readGravelS, savePng, writeJson, makeAssertor } from './lib/common.mjs';

const env = loadEnv();
const browser = await launch(env);
const { page, errors } = await openGame(browser, env, 'autostart&quality=low&gpufake=software&track=suedschleife&view=side&s=2900&noprewarm');
await installInPage(page);

const gs = readGravelS(env);
// 机位：3 个砾石 s × side/orbit × lat 9.5 / 10.5（外侧），确认砾石带是否在视野内
const shots = [];
for (const [i, s] of [gs[1], gs[2], gs[3]].entries()) {
  for (const mode of ['side', 'orbit']) {
    for (const lat of [9.5, 10.5]) shots.push([`sanity_${i}_${mode}_lat${String(lat).replace('.', '')}`, mode, s, lat]);
  }
}

const setup = await page.evaluate(async () => {
  const g = window.__game;
  let mesh = null;
  g.scene.traverse((o) => { if (!mesh && o.name === 'gravel-runoff') mesh = o; });
  if (!mesh) return { found: false };
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const c = mat.map.image;
  const mk = (hex) => {
    const cv = document.createElement('canvas');
    cv.width = c.width; cv.height = c.height;
    const cx = cv.getContext('2d');
    cx.fillStyle = hex; cx.fillRect(0, 0, c.width, c.height);
    return cv.toDataURL('image/png');
  };
  window.__gs = {
    mat,
    c,
    blackUrl: mk('#000000'),
    whiteUrl: mk('#ffffff'),
    origUrl: c.toDataURL('image/png')
  };
  return { found: true, mapSize: [c.width, c.height], triangles: mesh.geometry.index.count / 3, color: '#' + mat.color.getHexString() };
});
console.log('setup', JSON.stringify(setup));
if (!setup.found) {
  console.error('[gravel_sanity] 未找到 gravel-runoff mesh —— 无法执行守卫');
  await browser.close();
  process.exit(2);
}

const R = {
  errors,
  setup,
  shots: [],
  note: '真同帧 sanity：单次 evaluate 内把砾石 map 换成纯黑/纯白强对比，验证「砾石带确实进入相机视野 + 渲染确实响应贴图」。若纯黑 A/B 也接近 0 ⇒ 机位没看到砾石带（A/B 工具缺陷）；若纯黑明显而 V101 原图 vs 纯色接近 0 ⇒ 贴图对比度太低是真实结论。'
};

for (const [name, mode, s, lat] of shots) {
  await page.evaluate(({ mode, s, lat }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s, lat);
    else { g.drive.state.s = s; g.drive.state.lateral = lat; }
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s, lat });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const q = await page.evaluate(async () => {
    const g = window.__game, G = window.__gs;
    const { mat } = G;
    await window.__paint(mat.map, G.origUrl);
    const a = window.__render(g);
    await window.__paint(mat.map, G.blackUrl);
    const b = window.__render(g);
    await window.__paint(mat.map, G.whiteUrl);
    const d = window.__render(g);
    await window.__paint(mat.map, G.origUrl);
    return {
      black: await window.__metric(a, b),
      white: await window.__metric(a, d),
      a, b, d
    };
  });
  savePng(env.out, `gravel_sanity_orig_${name}.png`, q.a);
  savePng(env.out, `gravel_sanity_black_${name}.png`, q.b);
  savePng(env.out, `gravel_sanity_white_${name}.png`, q.d);
  R.shots.push({ name, mode, s, lat, black: q.black, white: q.white });
  console.log(`[gravel_sanity] shot ${name} s=${s} lat=${lat}`);
}

const assertor = makeAssertor('gravel_sanity');
const blackMeans = R.shots.map((x) => x.black.mean);
const whiteMeans = R.shots.map((x) => x.white.mean);
const blackMax = Math.max(...blackMeans);
const whiteMax = Math.max(...whiteMeans);

assertor.check(blackMax >= 1, 'black_max_mean ≥ 1（纯黑响应：砾石带在视野内）', `blackMax=${blackMax.toFixed(4)}`);
assertor.check(whiteMax >= 1, 'white_max_mean ≥ 1（纯白响应：渲染确实响应贴图）', `whiteMax=${whiteMax.toFixed(4)}`);
assertor.check(errors.length === 0, '无 pageerror / requestfailed', `errors=${errors.length}`);

writeJson(env.out, 'gravel_sanity_metrics.json', {
  ok: assertor.results.every((r) => r.ok),
  blackMax,
  whiteMax,
  gravel_in_view: blackMax > 0.5,
  render_responds: blackMax > 0.5,
  shots: R.shots
});
const ok = assertor.results.every((r) => r.ok);
console.log(`\n[gravel_sanity] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}`);
await browser.close();
process.exit(ok ? 0 : 1);
