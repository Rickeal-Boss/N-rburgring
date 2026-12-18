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
 * ⚠ V106（报告 §七.1）：D_v104 真同帧零差对照**进 CI**承担字节级判别 —— base fixture vs
 *   运行时生产贴图，预解码 + 同步 drawImage paint + 连续两次 render（中间无 await）⇒ 真同帧
 *   零差（全 7 机位 mean 最大 < 0.01）。D_v103 降级为**纯记录性**（不硬断言）—— 其异步管线带
 *   帧漂移噪声（V104 干净实测 chase mean=2.2546 ≫ 0.01），字节级判别改由 D_v104 真同帧零差
 *   + road_detail.test.ts 的 7 张 fixture md5 清单承担。
 * 历史演进（V103→V106）见各版报告；D_v103 纯记录性、D_v104 真同帧零差，勿再焊回硬断言。
 * V108（外审 §七.2 ①）：VISUAL_SHADOW_ALBEDO=black 自证判别力 —— D_v104 由「fixture vs 生产」
 *   变「fixture vs 纯黑 shoulder」，要求 d104Max ≥ 0.5（B1b 影子实测 0.854）；正常态 <0.01 保持。
 *
 * 阈值（报告 §七.1 留裕度）：默认 chase gt8 ≥ 0.9% 且 max ≥ 45（实测 1.2222% / 51.0）。
 *
 * ⚠ V113 · A_detail 的 kerb 分量语义变宽（已知，非回归）：`detail_v102_base_kerb.png` 已按
 *   「kerb 去糖果条」重出（红漆 #c0392b→#9d4a3d 等五项，见 road_detail.test.ts 的 fixture 注释），
 *   而 `detail_shadow_kerb.png` **未同步重出**（仓内无生成器，V103 外部沙箱产物不可复现）。
 *   于是 kerb 那一路的 delta 从「纯细节量」变成「细节量 + 去饱和色差」。
 *   影响方向是**单向**的：色差只会让 delta 变大 ⇒ 两条下界判据（gt8 ≥ 0.9% / max ≥ 45）不会假红；
 *   反向代价是它不再单独证明「细节可见」。若将来要恢复纯细节口径，需重做 shadow fixture。
 */
import { loadEnv, launch, openGame, installInPage, readFixture, savePng, writeJson, makeAssertor } from './lib/common.mjs';

const env = loadEnv();
const SHADOW = process.env.VISUAL_SHADOW_ALBEDO === 'black'; // V108 · 行为级判别力自证（外审 §七.2 ①）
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

// ⚠ playwright page.evaluate 只接受**单个**参数（多值必须包成对象，否则抛
//   "Too many arguments"——V108 CI 首验实测）。故 V108 的 shadow 标志与 payload 一起包进 ctx。
const setup = await page.evaluate(async (ctx) => {
  const payload = ctx.payload;
  const SHADOW = ctx.shadow;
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
  // V108 · VISUAL_SHADOW_ALBEDO=black：把生产 shoulder albedo 覆盖成同尺寸纯黑 dataURL
  //   （在捕获 __rt 之后、任何 paint 之前）—— D_v104 由「fixture vs 生产」变成「fixture vs 黑」，
  //   用于自证 D_v104 载体有真实判别力（B1b 影子实测 d104Max=0.854 ≥ 0.5）。仅覆盖 shoulder。
  if (SHADOW && mats.shoulder) {
    const c = mats.shoulder.map.image;
    const x = document.createElement('canvas');
    x.width = c.width; x.height = c.height;
    const cx = x.getContext('2d');
    cx.fillStyle = '#000000'; cx.fillRect(0, 0, c.width, c.height);
    window.__rt.shoulder = x.toDataURL('image/png');
  }
  // V106 · D_v104 真同帧零差对照（报告 §七.1）：预解码全部所需 Image（HTMLImageElement）。
  //   base fixture 三张（payload）+ 运行时生产三张（window.__rt）。⚠ 必须在任何 A_detail/D_v103
  //   paint 覆盖 map 前 decode —— decode 的 dataURL 是字符串，不受后续 paint 影响，但 decode
  //   动作必须在此一次完成（后续 D_v104 循环只做同步 drawImage，两 render 间无 await ⇒ 真同帧）。
  const dec = {};
  const decUrls = {
    base_shoulder: payload.base_shoulder,
    base_armco: payload.base_armco,
    base_kerb: payload.base_kerb,
    rt_shoulder: window.__rt.shoulder,
    rt_armco: window.__rt.armco,
    rt_kerb: window.__rt.kerb
  };
  for (const [key, url] of Object.entries(decUrls)) {
    if (!url) continue;
    const im = new Image();
    im.src = url;
    await im.decode();
    dec[key] = im;
  }
  window.__dec = dec;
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
}, { payload, shadow: SHADOW });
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

// ── V106 · D_v104 真同帧零差对照（报告 §七.1 P0）──
//   base fixture vs 运行时生产贴图（window.__rt，setup 时已捕获 dataURL）。与 A_detail/D_v103
//   不同：这里用**预解码 Image + 同步 drawImage paint + 连续两次 render**（中间无任何 await）
//   ⇒ 真同帧零差。生产 albedo 与 base fixture 逐位一致 ⇒ 全 7 机位 mean ≈ 0；被任意替换 ⇒ 显著非零。
//   外部权威实现（外审真同帧 D_v104，全 0.0000）：qa/v105/v105_visual_ab.mjs。
const D104 = { rows: {} };
for (const [name, mode, s] of shots) {
  await page.evaluate(({ mode, s }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s);
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const out = await page.evaluate(async () => {
    const g = window.__game, mats = window.__mats, dec = window.__dec;
    const paintSync = (prefix) => {
      for (const [k, m] of Object.entries(mats)) {
        const im = dec[prefix + '_' + k];
        if (im && m.map) {
          const c = m.map.image, ctx = c.getContext('2d');
          ctx.clearRect(0, 0, c.width, c.height);
          ctx.drawImage(im, 0, 0, c.width, c.height);
          m.map.needsUpdate = true;
        }
      }
    };
    paintSync('base');           // 基准 fixture
    const a = window.__render(g);
    paintSync('rt');             // 运行时生产贴图（真同帧：两 render 间无 await）
    const b = window.__render(g);
    paintSync('base');           // 恢复
    return { a, b, m: await window.__metric(a, b) };
  });
  savePng(env.out, `D_v104_fixture_${name}.png`, out.a);
  savePng(env.out, `D_v104_runtime_${name}.png`, out.b);
  D104.rows[name] = out.m;
  console.log(`[visual_ab] D_v104 shot ${name} mean=${out.m.mean}`);
}

const assertor = makeAssertor('visual_ab');
// V107 · D_v104 行为级自检（外审 §七.3 ②）：删 D_v104 七机位循环/改全 0 桩即红 ——
//   断言 rows 键集合与 shots 一致（7 机位齐全），并把键集合写进 metrics 供复核。
assertor.check(
  Object.keys(D104.rows).length === shots.length &&
    shots.every(([name]) => Object.prototype.hasOwnProperty.call(D104.rows, name)),
  'D_v104 行为级自检：rows 键集合与 shots 一致（7 机位，删循环/改桩即红）',
  `n=${Object.keys(D104.rows).length} keys=${Object.keys(D104.rows).join(',')}`
);
const chase = R.rows.chase_s2900;
assertor.check(
  chase.gt8 >= 0.9 && chase.max >= 45,
  '默认 chase A_detail：gt8 ≥ 0.9% 且 max ≥ 45（锐缘细节总贡献真实可辨）',
  `gt8=${chase.gt8}% max=${chase.max}`
);
// V106 · D_v103 降级为纯记录性（报告 §七.1）：像素级零差对照经异步管线带帧漂移噪声
//   （V104 干净实测 chase mean=2.2546，远超原 0.01 门槛 ⇒ 假红 254×）。D_v103 不再硬断言
//   mean<NOISE_MEAN_MAX；字节级「生产 albedo 是否仍为 V102 fixture」判别由 road_detail.test.ts
//   的 7 张 fixture md5 清单 + 下面 D_v104 真同帧零差承担。
console.log('[visual_ab] D_v103 记录性对照（不硬断言）：' + JSON.stringify(Object.fromEntries(Object.entries(D103.rows).map(([k, v]) => [k, v.mean]))));
// V106 · D_v104 真同帧零差对照（报告 §七.1 P0）：base fixture vs 运行时生产贴图，预解码 +
//   同步 drawImage paint + 连续两次 render（中间无 await）⇒ 真同帧零差。生产 albedo 与 base
//   fixture 逐位一致 ⇒ 全 7 机位 mean ≈ 0（< 0.01）；生产 albedo 被任意替换 ⇒ 显著非零。
const d104Means = Object.values(D104.rows).map((r) => r.mean);
const d104Max = Math.max(...d104Means);
assertor.check(
  SHADOW ? d104Max >= 0.5 : d104Max < 0.01,
  SHADOW
    ? 'D_v104 行为级判别力自证：VISUAL_SHADOW_ALBEDO=black 下 d104Max ≥ 0.5（生产 shoulder 覆盖纯黑能被检出）'
    : 'D_v104 真同帧零差对照：全 7 机位 mean 最大 < 0.01（生产 albedo 与 base fixture 逐位一致）',
  `d104Max=${d104Max}`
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
  D_v104: { rows: D104.rows, keys: Object.keys(D104.rows) },
  D_v103: { rows: D103.rows, keys: Object.keys(D103.rows) },
  setup: { mats: setup.mats, normalState: setup.normalState, exportedSymbols: setup.exportedSymbols }
});
const ok = assertor.results.every((r) => r.ok);
console.log(`\n[visual_ab] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}`);
await browser.close();
process.exit(ok ? 0 : 1);
