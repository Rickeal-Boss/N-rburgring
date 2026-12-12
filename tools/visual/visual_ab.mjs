/**
 * V103 Phase 5 · 像素守卫 —— 锐缘细节单通道真同帧 A/B（A_detail 1×7 机位）
 *
 * 由 V102 证据包 `qa/v102/v102_visual_ab.mjs` 改造（沙箱路径 → CI 参数化）。
 * 口径（报告 §七.1 / §3.3）：V102 法线通道已移除（材质无 normalMap 槽）⇒ 只做
 * albedo 单通道。单次 evaluate 内 paint(base)/render/paint(shadow)/render/paint(base)，
 * 两次 render 间无跨进程往返 ⇒ 真同帧。A_detail = 全部锐缘细节 vs 全无细节
 * （单通道总贡献）。⚠ 贴图替换统一走 `new Image().onload + drawImage + needsUpdate`
 * （`window.__paint`），不用同步 fillRect 影子。
 *
 * ⚠ D_v101（V102 vs V101 三张锐缘 albedo，报告里全 0.0000）**不固化进 CI**：
 *   证据包 `v101_baseline/` 只有 G_gravel_orig.png（V101 砾石），**没有**
 *   `D_detail_base_tex_*.png`（V101 锐缘 albedo）⇒ 无 V101 基线可提交。
 *   「三张锐缘 albedo 逐位相同（P0 零改）」已由 `road_detail.test.ts` 冻结契约锚
 *   覆盖（报告 §3.3 独立证据 ②）。
 * ⚠ V104 · D_v103 零差对照**进 CI**（报告 §七.2）：A_detail 是 fixture 对 fixture、
 *   不读生产 albedo（本轮 ALBEDO_SWAP 影子 PASS 4/4 且数值逐位不变）⇒ 补 D_v103 =
 *   base fixture 覆盖 vs 运行时生产贴图覆盖。⚠ V104 修复（外审 §6.4/§七）：D_v103 断言
 *   降级为**宽松噪声包络** mean<NOISE_MEAN_MAX —— 像素零差带帧漂移噪声（V104 干净实测
 *   chase mean=2.2546 ≫ 原 0.01 门槛），「生产 albedo 是否仍为 V102 fixture」的**字节级**
 *   判别由 road_detail.test.ts 的 7 张 fixture md5 清单承担；本断言只作记录性 + 宽松包络
 *   守卫（生产 albedo 被**整体**替换 ⇒ 显著超包络 ⇒ 红）。
 *
 * 阈值（报告 §七.1 留裕度）：默认 chase gt8 ≥ 0.9% 且 max ≥ 45（实测 1.2222% / 51.0）。
 */
import { loadEnv, launch, openGame, installInPage, readFixture, savePng, writeJson, makeAssertor, NOISE_MEAN_MAX } from './lib/common.mjs';

const env = loadEnv();
const browser = await launch(env);
const { page, errors } = await openGame(browser, env, 'autostart&quality=low&gpufake=software&track=suedschleife&view=chase&s=2900&noprewarm');
await installInPage(page);

// V102 锐缘 albedo 三张（base）+ 无细节影子三张（shadow）—— 全部走提交 fixture
const payload = {
  base_shoulder: readFixture(env, 'detail_v102_base_shoulder.png'),
  base_armco: readFixture(env, 'detail_v102_base_armco.png'),
  base_kerb: readFixture(env, 'detail_v102_base_kerb.png'),
  shadow_shoulder: readFixture(env, 'detail_shadow_shoulder.png'),
  shadow_armco: readFixture(env, 'detail_shadow_armco.png'),
  shadow_kerb: readFixture(env, 'detail_shadow_kerb.png')
};

const setup = await page.evaluate(async (payload) => {
  const g = window.__game;
  const names = { shoulder: 'shoulder', armco: 'guardrail-beam', kerb: 'kerb' };
  const mats = {};
  for (const [k, nm] of Object.entries(names)) {
    let found = null;
    g.scene.traverse((o) => {
      if (found || o.name !== nm) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.map && m.map.image) found = { map: m.map, normal: m.normalMap || null, mesh: o.name };
    });
    if (found) mats[k] = found;
  }
  let rt = null;
  try { rt = await import('/src/render/scene/roadTexture.ts'); } catch { /* dev server 上应有 */ }
  window.__mats = mats;
  window.__imgs = payload; // dataURL 字典（paint 经 window.__paint 异步 Image.onload 路径）
  // V104 · D_v103 零差对照（报告 §七.2）：捕获**运行时生产贴图** —— A_detail 循环会把
  //   map 覆盖为 fixture，故必须在任何 paint 前捕获。生产未变 ⇒ 与 V102 fixture 逐位相同
  //   ⇒ D_v103=0；生产 albedo 被替换 ⇒ 显著非零（ALBEDO_SWAP 影子须转红）。
  window.__rt = {
    shoulder: mats.shoulder?.map.image.toDataURL('image/png'),
    armco: mats.armco?.map.image.toDataURL('image/png'),
    kerb: mats.kerb?.map.image.toDataURL('image/png')
  };
  const normalState = {};
  for (const [k, m] of Object.entries(mats)) {
    normalState[k] = {
      hasNormalMap: !!m.normal,
      hasNormalScale: !!(m.map && m.map.__owner && m.map.__owner.normalScale)
    };
  }
  return {
    mats: Object.fromEntries(Object.entries(mats).map(([k, v]) => [k, { mesh: v.mesh, mapSize: [v.map.image.width, v.map.image.height], hasNormal: !!v.normal }])),
    normalState,
    loaded: Object.keys(payload),
    exportedSymbols: rt ? {
      NORMAL_STRENGTH: typeof rt.NORMAL_STRENGTH,
      heightToNormalCanvas: typeof rt.heightToNormalCanvas,
      normalTextureFromCanvas: typeof rt.normalTextureFromCanvas,
      roadNormalTexture: typeof rt.roadNormalTexture,
      constants: {
        RUT_EDGE_ALPHA: rt.RUT_EDGE_ALPHA,
        RUST_EDGE_ALPHA: rt.RUST_EDGE_ALPHA,
        SHARP_EDGE_PX: rt.SHARP_EDGE_PX,
        SHARP_EDGE_LINE_PX: rt.SHARP_EDGE_LINE_PX,
        SHARP_STROKE_PX: rt.SHARP_STROKE_PX,
        ROAD_TEX_ANISOTROPY: rt.ROAD_TEX_ANISOTROPY
      }
    } : null
  };
}, payload);
console.log('setup', JSON.stringify(setup));
if (Object.keys(setup.mats).length < 3) {
  console.error('[visual_ab] 锐缘材质未找齐（shoulder/guardrail-beam/kerb）—— 无法执行守卫');
  await browser.close();
  process.exit(2);
}

const shots = [
  ['chase_s2900', 'chase', 2900],
  ['side_s2900', 'side', 2900],
  ['orbit_s2900', 'orbit', 2900],
  ['chase_s1500', 'chase', 1500],
  ['kerb_close', 'chase', 2900],
  ['rail_close', 'side', 2900],
  ['shoulder_close', 'chase', 2900]
];

const R = {
  errors,
  setup,
  note: 'V102 法线通道已移除（材质无 normalMap 槽）⇒ 只做 albedo 单通道。单次 evaluate 内 paint(base)/render/paint(shadow)/render/paint(base)，两次 render 间无跨进程往返 ⇒ 真同帧。A_detail = 全部锐缘细节 vs 全无细节（单通道总贡献）。',
  rows: {}
};

for (const [name, mode, s] of shots) {
  await page.evaluate(({ mode, s }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s);
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const out = await page.evaluate(async () => {
    const g = window.__game, mats = window.__mats, imgs = window.__imgs;
    const paint = async (prefix) => {
      for (const [k, m] of Object.entries(mats)) {
        const url = imgs[prefix + '_' + k];
        if (url && m.map) await window.__paint(m.map, url);
      }
    };
    await paint('base');
    const a = window.__render(g);
    await paint('shadow');
    const b = window.__render(g);
    await paint('base'); // 恢复
    return { a, b, m: await window.__metric(a, b) };
  });
  savePng(env.out, `A_detail_base_${name}.png`, out.a);
  savePng(env.out, `A_detail_var_${name}.png`, out.b);
  R.rows[name] = out.m;
  console.log(`[visual_ab] done shot ${name}`);
}

// ── V104 · D_v103 零差对照（报告 §七.2）──
//   A_detail 是 fixture 对 fixture（不读生产 albedo —— 本轮 ALBEDO_SWAP 影子 PASS 4/4 且
//   gt8/max 逐位不变）。D_v103 = 已入库 base fixture 覆盖 vs **运行时生产贴图**覆盖，同帧 A/B：
//   生产未变（fixture == 运行时 canvas 逐位）⇒ 0；生产 albedo 被任意替换 ⇒ 显著非零。
//   口径与 A_detail 同（单次 evaluate 内成对渲染，无跨进程往返 ⇒ 真同帧）。
const D103 = { rows: {} };
for (const [name, mode, s] of shots) {
  await page.evaluate(({ mode, s }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s);
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const out = await page.evaluate(async () => {
    const g = window.__game, mats = window.__mats, imgs = window.__imgs, rt = window.__rt;
    const paint = async (src) => {
      for (const [k, m] of Object.entries(mats)) {
        const url = src[k];
        if (url && m.map) await window.__paint(m.map, url);
      }
    };
    const base = { shoulder: imgs.base_shoulder, armco: imgs.base_armco, kerb: imgs.base_kerb };
    await paint(base); // fixture（= 生产应逐位相同）
    const a = window.__render(g);
    await paint({ shoulder: rt.shoulder, armco: rt.armco, kerb: rt.kerb }); // 运行时生产贴图
    const b = window.__render(g);
    await paint(base); // 恢复
    return { a, b, m: await window.__metric(a, b) };
  });
  savePng(env.out, `D_v103_fixture_${name}.png`, out.a);
  savePng(env.out, `D_v103_runtime_${name}.png`, out.b);
  D103.rows[name] = out.m;
  console.log(`[visual_ab] D_v103 shot ${name} mean=${out.m.mean}`);
}

const assertor = makeAssertor('visual_ab');
const chase = R.rows.chase_s2900;
assertor.check(
  chase.gt8 >= 0.9 && chase.max >= 45,
  '默认 chase A_detail：gt8 ≥ 0.9% 且 max ≥ 45（锐缘细节总贡献真实可辨）',
  `gt8=${chase.gt8}% max=${chase.max}`
);
// V104 · D_v103 零差对照**降级为宽松噪声包络**（外审 §6.4/§七）：像素级零差对照经同一
//   PAINT_RENDER_JS 异步管线带帧漂移噪声（V104 干净实测 chase mean=2.2546，远超原 0.01 门槛
//   ⇒ 假红 254×）。生产 albedo 是否被换的**字节级**判别由 road_detail.test.ts 的 7 张 fixture
//   md5 清单承担；本断言不再 assert mean<0.01，改记录性 + 宽松包络（mean<NOISE_MEAN_MAX=10，
//   与 P_zero 噪声包络同源）。生产 albedo 被**整体**替换 ⇒ 显著超包络 ⇒ 仍红。
const d103Chase = D103.rows.chase_s2900;
assertor.check(
  d103Chase.mean < NOISE_MEAN_MAX,
  `D_v103 chase_s2900 mean<NOISE_MEAN_MAX(${NOISE_MEAN_MAX})（零差宽松包络：噪声兼容；字节级判别已由 md5 清单承担）`,
  `mean=${d103Chase.mean}`
);
const allNormalRemoved = Object.values(setup.normalState).every((s) => !s.hasNormalMap);
assertor.check(allNormalRemoved, '法线通道已移除（全部材质无 normalMap 槽）', JSON.stringify(setup.normalState));
const normalGone = setup.exportedSymbols && setup.exportedSymbols.NORMAL_STRENGTH === 'undefined';
assertor.check(normalGone, 'roadTexture 无 NORMAL_STRENGTH 导出（法线通道移除契约）', JSON.stringify(setup.exportedSymbols?.NORMAL_STRENGTH));
assertor.check(errors.length === 0, '无 pageerror / requestfailed', `errors=${errors.length}`);

writeJson(env.out, 'visual_ab_metrics.json', {
  ok: assertor.results.every((r) => r.ok),
  chase,
  rows: R.rows,
  D_v103: D103.rows,
  setup: { mats: setup.mats, normalState: setup.normalState, exportedSymbols: setup.exportedSymbols }
});
const ok = assertor.results.every((r) => r.ok);
console.log(`\n[visual_ab] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}`);
await browser.close();
process.exit(ok ? 0 : 1);
