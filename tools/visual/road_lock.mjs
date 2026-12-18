/**
 * V112 · 生产路面贴图可见性护栏（road_lock）—— 外审 P0 §4.1 收口
 *
 * ⚠ 真实像素首验在 GitHub Actions CI（权威口径，见下「CI 首验」段）。本机默认不跑像素守卫：
 *   playwright 未装浏览器二进制，且 node 直接 spawn Edge 会被沙箱判 EACCES。
 *   本机若确有需要，唯一可用通道是「由 PowerShell `Start-Process` 拉起 Edge 并开
 *   `--remote-debugging-port`，再用 playwright `connectOverCDP` 连上」（见 common.mjs 的
 *   `VISUAL_CDP`，CI 不设该变量 ⇒ 走正常 launch，不受影响）。⚠ 这只是本机调试通道，
 *   **不是**通用能力：CDP 连上的浏览器由外部管理，且本机 dev server 的 Vite 模块状态可能
 *   不新鲜 ⇒ 本机数字只作参考，不可当基线、不可据此判 CI 红绿。
 *
 * ── 为什么需要这条守卫（外审行为级硬证）──────────────────────────────────────
 * V111 首次改了**用户可见的生产路面贴图**：`src/render/scene/roadTexture.ts` 修补块
 * 8 点轮廓 + `src/render/Track.ts` bakeRoadMarkings 边线/缺口。真机 A/B 6/7 机位明显
 * 可辨（贴图域 mean 2.0332 / gt8 5.4682%，屏幕侧 side mean 7.63 / gt8 12.76%）。
 * 但 CI 的四脚本（gravel_pairs / gravel_sanity / visual_ab / chord_visual）**一条都读不到
 * road 主贴图**：visual_ab 的 A_detail 是 fixture 对 fixture，D_v103/D_v104 只覆盖
 * kerb/shoulder/armco 三张锐缘贴图；tests/road_detail.test.ts 的 7 张 fixture md5 也不含
 * road。外审实测：把 Track.ts/roadTexture.ts **整幅回退到 V110**，`test:visual` 仍全绿
 * ⇒ 最可见的那张贴图没有任何持续防线。本脚本把它收回 CI。
 *
 * ── 口径 ──────────────────────────────────────────────────────────────────
 *  1. 打开游戏（与 visual_ab 同款 hash，quality=low / gpufake=software / noprewarm）。
 *  2. 页内 traverse 找 mesh `road-surface`（src/render/Track.ts:1297），取
 *     `material.map.image` —— 一块 1024×880 的 HTMLCanvasElement，**已含** bakeRoadMarkings
 *     烘焙的中线/边线/轮迹（即用户真正看到的贴图内容）。
 *  3. **4× 降采样**到 256×220（`drawImage(img,0,0,256,220)` + imageSmoothingQuality='high'）：
 *     降采样抹平「跨 Chromium 版本 canvas 光栅化差异」（主理人本机 Edge 与 CI chromium
 *     不是同一渲染器），避免把渲染器差异误判成回归。
 *  4. 与入库 fixture `tests/visual/fixtures/road_v112_256x220.png` 用页内 `window.__metric`
 *     比较（与四脚本同一 diff 口径：per-pixel |A−B| RGB 均值）。
 *  5. 判据（常量单源见 lib/common.mjs 的 ROAD_LOCK_* 组）：
 *       · 正常态：mean ≤ 1.2 且 gt8 ≤ 3.0（外审回退态实测 mean 2.0332 / gt8 5.4682%，
 *         降采样后量级仍显著越界；**CI 干净态实测 mean 0.2517 / gt8 0**，见下「CI 首验」）。
 *       · 判别力自证态（`ROAD_SHADOW=flat`）：把 road canvas 填成沥青基色 `#413e3b`
 *         （走 `window.__paint` 异步 Image.onload 路径，**禁**同步 fillRect 影子），
 *         再与 fixture 比较，要求 mean ≥ 1.5 —— 证明这条守卫真能检出「贴图被换」。
 *  6. bootstrap（仅人工/首跳用，CI 常态绝不设）：`ROAD_LOCK_BOOTSTRAP=1` 时把降采样结果
 *     写成 fixture 并 exit 0；fixture 已存在时**拒绝覆盖**（防误刷基准把回归刷绿），
 *     除非再给 `ROAD_LOCK_FORCE=1`。决策逻辑见 common.mjs 的 bootstrapDecision（纯函数）。
 *
 * ── bootstrap 能力（保留但**当前未启用**；⚠ 勿据此往 ci.yml 加 env）────────────────
 * `ROAD_LOCK_BOOTSTRAP=1` 仍可人工生成基准（把降采样结果写成 fixture + 落
 * `${VISUAL_OUT}/road_lock_bootstrap.png`），fixture 已存在时**拒绝覆盖**（防误刷基准把
 * 回归刷绿），除非再给 `ROAD_LOCK_FORCE=1`；决策逻辑见 common.mjs bootstrapDecision（纯函数）。
 * ⚠ 历史：本轮曾计划走「CI bootstrap 两跳」（第一跳在 CI 里生成基准、第二跳人工取回提交）。
 *   **该方案已被取代** —— 本机 Edge 通道打通后基准直接在本地生成，`c5e4d3c` 起 ci.yml 里
 *   **没有** `ROAD_LOCK_BOOTSTRAP` env，守卫常态即真判据。
 *   ⚠ 若有人重新加回该 env：每轮 CI 都会只写基准、永不判据（等于关掉护栏）而 job 仍全绿，
 *   只能靠 metrics 里 `mode='bootstrap'` 发现；双重保险是「fixture 已入库 + 仍带 env」
 *   时 bootstrapDecision 会 refuse（exit 2）立刻红。**新增基准请用 `ROAD_LOCK_FORCE=1`，
 *   不要用 bootstrap env 长期挂在 CI 上。**
 *
 * ── 降采样口径（⚠ 主理人裁决 · 禁止 Node 侧二次缩放）────────────────────────────
 * 比较的两侧都必须是**同一尺寸 256×220**：
 *   · A 侧 = fixture PNG **原样解码**（256×220，`window.__metric` 内 `new Image()` 解码后
 *     按 imA.width/height 画进 canvas，不做任何缩放）；
 *   · B 侧 = 运行时 road canvas 在**浏览器内** 4× 降采样（`drawImage(img,0,0,256,220)`）。
 * ⚠ Node 侧**绝不**对 fixture 做缩放/重采样：本机与 CI 都没有 Node canvas，口径不一致
 *   （最近邻 vs 双线性 vs 面积平均）会引入假差，把跨渲染器噪声放大成假红。
 *   本脚本只用 Node 读 PNG 的 IHDR 尺寸做**形状校验**（common.mjs pngSize），不碰像素。
 *
 * ── CI 首验（权威基线，勿用本机数字替代）──────────────────────────────────────
 * run 50375942162（HEAD=c5e4d3c，visual job 全 29 step success，deploy 已发）实测：
 *   · 正常态 `mode=normal`：
 *       metric = {"mean":0.2517,"gt8":0,"gt40":0,"max":2.7,"top":0.2672,"bottom":0.2362}
 *       ⇒ PASS（阈值 mean ≤ 1.2 / gt8 ≤ 3.0，mean 余量 4.8×）
 *   · 自证态 `mode=flat`（road canvas 填 #413e3b）：
 *       metric = {"mean":6.6458,"gt8":9.5543,"gt40":2.4325,"max":169.7}
 *       ⇒ PASS（阈值 mean ≥ 1.5，余量 4.4×）
 *   · artifact_audit normal / shadow / road-shadow 三个 step 全 PASS。
 * ⚠ 本机数字不可作为基线：本机 Edge（硬件 canvas）与 runner chromium + SwiftShader 的
 *   光栅化路径不同，且 dev server 的 Vite 模块状态可能不新鲜（本波实测同一张贴图在本机
 *   出现过 0.29 / 1.28 / 1.55 三个互相矛盾的值，均作废）。**一切以 CI 实跑为准。**
 *
 * ── CI 硬证：整幅回退 V110 ⇒ 本守卫转红（外审 §4.1 的闭合凭据）────────────────────
 * 做法（一次性证据 PR，验完即关闭删除，**勿在 main 上重做**）：分支 `qa/v110-revert-guard`
 *   = `b06f460` + 只把 `src/render/scene/roadTexture.ts` / `src/render/Track.ts` 回退到
 *   V110（`66664b2`）⇒ 开 draft PR 触发 `pull_request` CI（PR #1 / run 50396593236）。
 * 结果（runner 原值，step 6 `Visual pixel guards`）：
 *   · `gravel_sanity` / `gravel_pairs` / `visual_ab` / `chord_visual` 四个旧脚本 **全 PASS**
 *     ⇒ 外审原始论断「road 主贴图整幅回退，CI 一条守卫都不红」在旧脚本上仍成立（本守卫就是补这个洞）；
 *   · `road_lock exit=1 FAIL`：`gt8=0.8434%`（阈 0.5，超 1.69×）、`max=57`（阈 20，超 2.85×）
 *     ⇒ 两个硬判据**同时**越界；`mean=0.4439`（仅记录，正说明 mean 单独不可判定）。
 *   · 对照干净态（`b06f460` run 50389665289，同 job 同 fixture）：`gt8 0 / max 2.7` 全绿。
 *   ⇒ 该守卫对「整幅回退」有 CI 内判别力，且不误伤生产贴图（干净态 CI 绿）。
 *   ⚠ 判别力上界：**比 V110 更细**的改动（如修补块 8 点轮廓 → 轴对齐矩形）尚未实测，
 *     不得据此宣称覆盖一切回归；要覆盖需按上面 A′/B2 的路线在 CI 内实测全分辨率偏差。
 *
 * ── 判别力（V112 · B1 采纳后的实测两端，零缓存测量）──────────────────────────────
 * 256×220 降采样域：
 *   · 干净态：CI 实测 mean 0.2517 / gt8 0 / max 2.7；本机独立复测 mean 0.2935 / gt8 0 / max 2.7
 *     （`max` 两边都是 2.7 ⇒ 强锚点，说明本机通道可信）
 *   · V110 整幅回退：mean 0.5066 / gt8 **0.8221%** / max **56.3**
 *     （隔离 worktree = HEAD + 只回退 roadTexture.ts/Track.ts 到 V110 + 保留确定性 paintNoise）
 * ⚠ **旧值 `mean ≈ 1.49（能抓但余量薄）` 已作废** —— 它是**噪声污染值**（拿「V110 随机噪声
 *   贴图」比「确定性 fixture」，噪声差占主导）。干净复测后回退 mean 实为 0.5066，与干净
 *   0.2935 只差 1.7× ⇒ **mean 单独根本抓不到 V110 回退**（旧判据 mean≤1.2/gt8≤3.0 对它是绿的）。
 *   ⇒ 因此 B1 改为判 `gt8`（0 vs 0.8221%）与 `max`（2.7 vs 56.3），`mean` 降为记录性。
 *
 * ── 判据（B1，当前生效）──────────────────────────────────────────────────────
 *   · 正常态：**gt8 ≤ 0.5% 且 max ≤ 20**（AND）⇒ 干净余量 gt8 无穷倍 / max 7.4×；
 *     V110 回退超阈 gt8 1.6× / max 2.8×。
 *   · `mean ≤ 1.2` 仅记录进 metrics，不参与判定（1.7× 判别力当硬判据会假绿/假红）。
 *   · 自证态（ROAD_SHADOW=flat）：mean ≥ 1.5 不变。
 *
 * ── 备选升级路径 A′（**未采纳**，降级为备选）──────────────────────────────────
 * 方案：判据改到**全分辨率 1024×880**（不降采样），以 gt8 为主判据。
 *
 *   三档尺寸判别力（同一批全分辨率捕获，各档均在同一浏览器内降采样后比）：
 *   | 尺寸        | 干净 gt8 / mean   | 回退 gt8 / mean    | gt8 判别力 |
 *   |-------------|-------------------|--------------------|-----------|
 *   | 1024×880    | 0.0024% / 0.2543  | 1.1473% / 0.3102   | ~478×     |
 *   | 512×440     | 0% / 0.2211       | 1.2003% / 0.2834   | 极大      |
 *   | 256×220     | 0% / 0.1911       | 0.8274% / 0.2338   | 极大      |
 *   ⚠ 上表 512/256 两行是「两侧都由同一浏览器降采样」，**不是** CI 真实口径
 *     （fixture 由本机 Edge 产出、runtime 由 runner chromium 产出 ⇒ 跨浏览器降采样）。
 *   ⚠ 表中数字来自本波本机通道，**未经 CI 复核**，仅作方案记录，不得当已验证事实引用。
 *
 *   机理（本波本机侧观察，⚠ 见下方前置条件）：差异主要不来自「贴图内容」而来自「降采样
 *   这一步」—— 全分辨率跨实例 mean 0.2543 / gt8 0.0024%（几乎一致），一旦各自降采样到
 *   256×220 再比就放大到 mean≈1.28；控制实验（同图同浏览器）显示「从活 canvas 降采样」与
 *   「从解码后的 PNG 降采样」结果差约 1.29，差异集中在左右白边线带（4.14 vs 内部 0.93）
 *   ⇒ `drawImage` 缩放时白线抗锯齿对「源是 canvas 还是已解码 Image」敏感。
 *
 *   若采纳 A′ 需同步改：本文件的 `ds()`（去掉降采样、直接比全图）+ `lib/common.mjs` 常量
 *   （新增全分辨率域阈值；⚠ B1 已把 `gt8` 收紧到 0.5、新增 `max` 判据，故 A′ 只需再补
 *   全图口径常量，不再重复这两项）+ `road_lock_selftest.mjs` 的 A/B 组数值 +
 *   `artifact_audit.mjs` 的 `checkRoadLock` 复算口径 + ci.yml 注释里的「256×220 / 4× 降采样」表述。
 *   代价：fixture 从 76KB（256×220）增大到 **932KB**（1024×880 全图）。
 *   收益：零降采样 ⇒ 天然规避「跨浏览器降采样」歧义，且能抓比 V110 更细的改动。
 *
 *   ⚠ 切换前置条件（未满足前不得切换）：必须先在 CI 里实测「本机 Edge 产 fixture +
 *     runner chromium 跑守卫」的**全分辨率**偏差；本机 Edge↔Edge 的数据不能代替
 *     （V112 已证明本机降采样测量在陈旧模块窗口下会产生 1.28 的假偏移，而 CI 实测只有 0.25）。
 *   ⇒ 即：降采样之所以保留，正因为它把跨渲染器偏差抹平了；拿「未测的」换「已绿的」方向错。
 *
 * ── 产物 ──────────────────────────────────────────────────────────────────
 *  · `${VISUAL_OUT}/road_lock_metrics.json`：mean/gt8/gt40/max、mode、fixture 尺寸、
 *    源 canvas 尺寸、判定明细（artifact_audit.mjs 有则校验、无则明确报缺）。
 *  · `${VISUAL_OUT}/road_lock_ds_runtime.png`：页内降采样结果（人工复核用）。
 *  · `${VISUAL_OUT}/road_lock_ds_flat.png`：自证态降采样结果（仅 ROAD_SHADOW=flat）。
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  loadEnv,
  launch,
  openGame,
  installInPage,
  readFixture,
  savePng,
  writeJson,
  makeAssertor,
  pngSize,
  judgeRoadLock,
  bootstrapDecision,
  shadowBootstrapConflict,
  ROAD_LOCK_FIXTURE,
  ROAD_DS_W,
  ROAD_DS_H,
  ROAD_LOCK_MAX_MEAN,
  ROAD_LOCK_MAX_GT8,
  ROAD_LOCK_MAX_MAX,
  ROAD_SHADOW_MIN_MEAN,
  ROAD_ASPHALT_BASE
} from './lib/common.mjs';

const env = loadEnv();
const SHADOW = process.env.ROAD_SHADOW === 'flat'; // 判别力自证态（CI 单独 step）
const BOOTSTRAP = process.env.ROAD_LOCK_BOOTSTRAP === '1';
const FORCE = process.env.ROAD_LOCK_FORCE === '1';
const MODE = SHADOW ? 'flat' : 'normal';

const fixturePath = resolve(env.fixtures, ROAD_LOCK_FIXTURE);
const boot = bootstrapDecision({ bootstrap: BOOTSTRAP, force: FORCE, exists: existsSync(fixturePath) });
console.log(`[road_lock] mode=${MODE} fixture=${fixturePath} bootstrap=${BOOTSTRAP} force=${FORCE} → ${boot.action}（${boot.reason}）`);
if (boot.action === 'refuse') {
  console.error(`[road_lock] ${boot.reason}`);
  process.exit(2);
}
// ⚠ bootstrap 只在**正常态**有意义（生成基准）。自证态（ROAD_SHADOW=flat）要的是「贴图被换能否
//   检出」的真比较，bootstrap 根本没有比较结果 —— 两者同时打开会让自证 step **静默变成写基准**
//   并 exit 0（护栏形同虚设）。判定逻辑单源在 common.mjs shadowBootstrapConflict（纯函数、可自证）。
const conflict = shadowBootstrapConflict({ mode: MODE, bootAction: boot.action });
if (conflict.conflict) {
  console.error(`[road_lock] 拒绝：${conflict.reason}`);
  console.error('          请去掉 ROAD_LOCK_BOOTSTRAP，或改用正常态 bootstrap。');
  process.exit(2);
}

const browser = await launch(env);
const { page, errors } = await openGame(browser, env, 'autostart&quality=low&gpufake=software&track=suedschleife&view=chase&s=2900&noprewarm');
await installInPage(page);

/**
 * 页内取 road 主贴图 + 降采样（单次 evaluate，⚠ playwright 只接受**单个**参数，多值包成对象）。
 * flat 自证态额外：用同尺寸纯沥青基色 dataURL 经 `window.__paint`（异步 Image.onload +
 * drawImage + needsUpdate）覆盖 map.image，再降采样 —— 严禁同步 fillRect 后立刻 render
 * （SwiftShader 下该路径不提交 canvas 改动，是 V101 伪阴性根因）。
 */
const setup = await page.evaluate(async ({ dsW, dsH, shadow, asphalt }) => {
  const g = window.__game;
  let found = null;
  g.scene.traverse((o) => {
    if (found || o.name !== 'road-surface') return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m && m.map && m.map.image) found = { map: m.map, mesh: o.name, material: m.name || m.type || 'unknown' };
  });
  if (!found) return { ok: false, reason: '未找到 road-surface（或该 mesh 无 material.map.image）' };
  const img = found.map.image;
  if (typeof img.toDataURL !== 'function') {
    return { ok: false, reason: `road-surface map.image 不是 canvas/image（ctor=${img?.constructor?.name}），无法降采样` };
  }
  const srcSize = [img.width, img.height];
  const ds = (src) => {
    const c = document.createElement('canvas');
    c.width = dsW; c.height = dsH;
    const cx = c.getContext('2d');
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, 0, 0, dsW, dsH);
    return c.toDataURL('image/png');
  };
  // ① 生产态降采样（必须在任何 paint 覆盖 map.image 之前取）
  const runtime = ds(img);
  const original = img.toDataURL('image/png');
  let flat = null;
  if (shadow) {
    // ② 自证态：同尺寸纯沥青基色 dataURL → 走 window.__paint 异步路径覆盖生产 canvas
    const s = document.createElement('canvas');
    s.width = srcSize[0]; s.height = srcSize[1];
    const sx = s.getContext('2d');
    sx.fillStyle = asphalt;
    sx.fillRect(0, 0, s.width, s.height);
    await window.__paint(found.map, s.toDataURL('image/png'));
    window.__render(g); // 提交 canvas 改动（paint 已 await 完成，此处仅确保 GPU 侧刷新）
    flat = ds(found.map.image);
    // ③ 恢复生产贴图（走同一异步路径；守卫跑完不留副作用）
    await window.__paint(found.map, original);
  }
  return {
    ok: true,
    mesh: found.mesh,
    material: found.material,
    srcSize,
    runtime,
    flat,
    // 恢复校验：shadow 态额外给出「恢复后降采样」（restoredDs），由 Node 侧用页内 __metric
    // 与 runtime 比像素（而不是比 toDataURL 字符串 —— PNG 编码器实现细节差异会让字符串不等
    // 但像素完全相同，那样会误报「未恢复」）。
    restoredDs: shadow ? ds(found.map.image) : null
  };
}, { dsW: ROAD_DS_W, dsH: ROAD_DS_H, shadow: SHADOW, asphalt: ROAD_ASPHALT_BASE });

if (!setup.ok) {
  console.error(`[road_lock] setup 失败：${setup.reason}`);
  writeJson(env.out, 'road_lock_metrics.json', { ok: false, mode: MODE, setup, errors });
  await browser.close();
  process.exit(2);
}
console.log(`[road_lock] road-surface 命中：mesh=${setup.mesh} material=${setup.material} srcCanvas=${setup.srcSize.join('×')}`);

// ── bootstrap：把降采样结果写成入库 fixture（仅人工/首跳用；CI 常态绝不设 ROAD_LOCK_BOOTSTRAP）──
if (boot.action === 'write') {
  const bytes = Buffer.from(setup.runtime.split(',')[1], 'base64');
  mkdirSync(env.fixtures, { recursive: true });
  writeFileSync(fixturePath, bytes);
  const sz = pngSize(bytes);
  console.log(`[road_lock] bootstrap 写入 fixture：${fixturePath}（${bytes.length}B，${sz ? `${sz.width}×${sz.height}` : '尺寸未知'}）`);
  // ⚠ 关键（主理人裁决 · CI bootstrap 两跳的第一跳）：bootstrap 模式**必须**把降采样 PNG 同时
  //   落到 `${VISUAL_OUT}/road_lock_bootstrap.png`。理由：CI 里写进 tests/visual/fixtures/ 的文件
  //   只存在于 runner 的临时工作树（不会回传仓库），主理人唯一能取回基准的通道就是已 `if: always()`
  //   的 visual-qa-artifacts 上传 ⇒ 不落进 VISUAL_OUT 就拿不到 fixture，第二跳无法进行。
  savePng(env.out, 'road_lock_bootstrap.png', setup.runtime);
  // bootstrap 模式也写 metrics（mode='bootstrap'）：让 artifact_audit 能**显式**识别「本轮只生成
  //   基准、未做真判据」，而不是把「没有 metrics」误报成护栏缺失。
  const written = writeJson(env.out, 'road_lock_metrics.json', {
    ok: true,
    mode: 'bootstrap',
    bootstrap: true,
    shadow: false,
    // ⚠ 本态**没有**与既有基准的比较结果（基准就是本轮刚写的）⇒ metric 显式置 null，
    //   禁止填 0 之类的假数值（否则 audit 会把「未比较」误读成「零差通过」）。
    metric: null,
    fixture: { name: ROAD_LOCK_FIXTURE, path: fixturePath, size: sz ? [sz.width, sz.height] : null, bytes: bytes.length },
    downsample: [ROAD_DS_W, ROAD_DS_H],
    source: { mesh: setup.mesh, material: setup.material, canvas: setup.srcSize },
    thresholds: { normalMaxMean: ROAD_LOCK_MAX_MEAN, normalMaxGt8: ROAD_LOCK_MAX_GT8, normalMaxMax: ROAD_LOCK_MAX_MAX, shadowMinMean: ROAD_SHADOW_MIN_MEAN },
    artifactPng: `${env.out}/road_lock_bootstrap.png`,
    note: 'bootstrap 两跳第一跳：只生成基准，未做真判据。第二跳必须从 visual-qa-artifacts 取回 road_lock_bootstrap.png 提交为 tests/visual/fixtures/road_v112_256x220.png 并删除 ci.yml 里的 ROAD_LOCK_BOOTSTRAP env，否则守卫永远只写基准、永不判据。',
    errors
  });
  if (!written) {
    console.error('[road_lock] bootstrap 产物 road_lock_metrics.json 落盘失败（主理人将拿不到基准来源记录）');
    await browser.close();
    process.exit(2);
  }
  await browser.close();
  process.exit(0);
}

// ── 正常/自证态：与 fixture 比较 ──
if (!existsSync(fixturePath)) {
  // ⚠ 缺失 fixture 必须**红**：若「缺基准 ⇒ 跳过」，删掉 fixture 就静默关掉整条守卫，
  //   正是本守卫要修的那类失效（无持续防线）。此处给出可执行的补救指令。
  console.error(`[road_lock] fixture 缺失：${fixturePath}`);
  console.error('          补救（人工一次，需浏览器）：ROAD_LOCK_BOOTSTRAP=1 node tools/visual/road_lock.mjs');
  console.error('          ⚠ CI 绝不设 ROAD_LOCK_BOOTSTRAP —— 基准必须入库并与生产贴图同版审查。');
  writeJson(env.out, 'road_lock_metrics.json', {
    ok: false, mode: MODE, fixtureMissing: fixturePath, setup: { mesh: setup.mesh, srcSize: setup.srcSize }, errors
  });
  await browser.close();
  process.exit(2);
}
const fixtureBuf = readFileSync(fixturePath);
const fixtureSize = pngSize(fixtureBuf);
if (!fixtureSize) {
  console.error(`[road_lock] fixture 不是合法 PNG：${fixturePath}`);
  await browser.close();
  process.exit(2);
}

const target = SHADOW ? setup.flat : setup.runtime;
savePng(env.out, `road_lock_ds_${MODE}.png`, target);

const metric = await page.evaluate(
  async ({ a, b }) => window.__metric(a, b),
  { a: `data:image/png;base64,${fixtureBuf.toString('base64')}`, b: target }
);
const judge = judgeRoadLock(metric, MODE);

const assertor = makeAssertor('road_lock');
assertor.check(
  fixtureSize.width === ROAD_DS_W && fixtureSize.height === ROAD_DS_H,
  `fixture 尺寸 = ${ROAD_DS_W}×${ROAD_DS_H}（降采样口径，防基准尺寸漂移）`,
  `${fixtureSize.width}×${fixtureSize.height}`
);
assertor.check(
  judge.ok,
  MODE === 'flat'
    ? `判别力自证态：road 贴图填 ${ROAD_ASPHALT_BASE} 后 mean ≥ ${ROAD_SHADOW_MIN_MEAN}（证明能检出被换）`
    : `正常态：生产 road 贴图 = 已批准的 V112 烘焙（gt8 ≤ ${ROAD_LOCK_MAX_GT8}% 且 max ≤ ${ROAD_LOCK_MAX_MAX}；mean=${ROAD_LOCK_MAX_MEAN} 仅记录不判定）`,
  `mean=${metric.mean}（记录性） gt8=${metric.gt8}% max=${metric.max}${judge.problems.length ? ' · ' + judge.problems.join('；') : ''}`
);
if (SHADOW) {
  // 恢复校验（像素级，不比 toDataURL 字符串）：restoredDs vs runtime 的降采样域 mean 必须 ≈ 0。
  // ⚠ 阈值用 NOISE_MEAN_MAX 太宽（10）—— 恢复是「同一 canvas 同一像素序列」，用 0.01 级别；
  //   但降采样经 canvas 两次重绘可能有 ±1 LSB 抖动，取 0.5 留足余量仍远小于「未恢复」（沥青基色
  //   与正常贴图差 ≫ 1.5，见自证态判据）。
  const restoredMetric = await page.evaluate(
    async ({ a, b }) => window.__metric(a, b),
    { a: setup.runtime, b: setup.restoredDs }
  );
  assertor.check(
    restoredMetric.mean <= 0.5,
    '自证态结束后生产贴图已恢复（守卫无副作用；restoredDs vs runtime 像素级 mean ≤ 0.5）',
    `restoreMean=${restoredMetric.mean}`
  );
}
assertor.check(errors.length === 0, '无 pageerror / requestfailed', `errors=${errors.length}`);

const ok = assertor.results.every((r) => r.ok);
writeJson(env.out, 'road_lock_metrics.json', {
  ok,
  mode: MODE,
  shadow: SHADOW,
  metric,
  judge,
  fixture: { name: ROAD_LOCK_FIXTURE, path: fixturePath, size: [fixtureSize.width, fixtureSize.height], bytes: fixtureBuf.length },
  downsample: [ROAD_DS_W, ROAD_DS_H],
  source: { mesh: setup.mesh, material: setup.material, canvas: setup.srcSize },
  thresholds: { normalMaxMean: ROAD_LOCK_MAX_MEAN, normalMaxGt8: ROAD_LOCK_MAX_GT8, normalMaxMax: ROAD_LOCK_MAX_MAX, shadowMinMean: ROAD_SHADOW_MIN_MEAN },
  checks: assertor.results,
  errors
});
console.log(`\n[road_lock] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}（mode=${MODE}）`);
await browser.close();
process.exit(ok ? 0 : 1);
