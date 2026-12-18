/**
 * V103 Phase 5 · 像素守卫（受控双态异步 A/B）共享基础设施
 *
 * 目的：把 V102 外审验证过的四组真同帧/受控双态脚本从沙箱（/opt/yb/... 硬编码路径）
 * 改造成 GitHub Actions CI 可移植版本。只做「脚本层面」改造，不改变验证口径：
 *
 *   · 运行环境 = vite **dev server**（不是 vite preview）。原因（关键）：
 *       `window.__game` 只在 `import.meta.env.DEV` 下暴露（src/main.ts:21），
 *       生产构建会把该块整体摇树删掉 ⇒ `vite preview`（dist）下 `window.__game`
 *       为 undefined，四组脚本全部失效。V102 沙箱（vite.log：`VITE v7.3.7 ready`,
 *       `Local: http://127.0.0.1:5183/`）就是 dev server，脚本里的
 *       `await import('/src/core/Drive.ts')` 等也只在 dev server 下可解析。
 *       因此 CI 必须用 dev server，构建产物正确性由主 build job 独立把关。
 *
 *   · 贴图 A/B 全部走 `new Image().onload + ctx.drawImage + map.needsUpdate + render`
 *     （异步任务边界才把 canvas 改动提交到 GPU texture）。⚠ 禁止「同步
 *     ctx.fillRect 后立刻 render」作纯色影子：SwiftShader 下该路径不提交 canvas
 *     改动，是 V101 报告「砾石真机几乎看不见」的伪阴性根因。
 *
 *   · 多状态 A/B 必须拆「受控双态 pair」：每对仅 paint(a)/render/paint(b)/render，
 *     之后才恢复原图再进入下一对，避免多状态连续 await 带来的帧漂移。
 *
 *   · 所有指标在**浏览器内**用 2D canvas 计算（无需 Python/PIL/PNG 解码），
 *     口径与 V102 `*_visuals.py` 的 `diff()` 逐位一致：
 *       d = per-pixel |A−B| 的 RGB 均值（灰度差）；mean / gt8 / gt40 / max / top / bottom。
 *
 * 首验在 GitHub Actions CI；本机不装 playwright、不跑浏览器测试（用户约束）。
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** V102 运行时实测 gravelS（V12_gravel.json 缺失时的默认，报告 §3.3：gravelS=[5248,3320,2136,4616,7408]） */
export const DEFAULT_GRAVEL_S = [5248, 3320, 2136, 4616, 7408];

/**
 * V104 · 统一零差噪声口径（外审 §6.4 / §八.3，必读）：像素级零差对照（P_zero / D_v103）经
 * 同一条 `PAINT_RENDER_JS` 异步管线（new Image().onload + drawImage + needsUpdate，会 yield
 * 事件循环）存在帧漂移噪声 —— V104 干净实测 P_zero meanMax=7.3787 / gt8=13.6916%、
 * D_v103 chase mean=2.2546。外审 §6.4 结论：口径自相矛盾（一处断言零差<0.01、另一处可达 10），
 * 2× 派生阈值对干净/退化判别力为零，提高倍数只会让干净更红。
 *  ⇒ 取实测包络上界作为**唯一噪声常量单源**，所有零差/宽松断言一律从它派生，不再散落字面量：
 *       NOISE_MEAN_MAX = 10   ·   NOISE_GT8_MAX = 30
 * ⚠ 字节级完整性（生产 albedo 是否被换）由 tests/road_detail.test.ts 的 7 张 fixture md5 清单
 * 保证；像素零差断言降级为**记录性/宽松包络**，不再承担「逐位相同」判别。
 *   ⚠ V107（外审 §六/§七.1）：NOISE_MEAN_MAX 不再是 P_zero 的固定上界 —— P_zero 包络改同次
 *   实跑派生式（max(NOISE_MEAN_MAX, 1.5×其它pair meanMax)，见 gravel_pairs.mjs）；本常量仍作
 *   派生下限与 D_v103 记录性口径。NOISE_GT8_MAX=30 保持（本机 21.66，余量 8.34）。
 */
export const NOISE_MEAN_MAX = 10;
export const NOISE_GT8_MAX = 30;

/**
 * V109 · 派生式上界的绝对兜底 cap（外审 §七.4 + E 组影子实测）：P_zero 派生包络
 * `min(ZERO_ENVELOPE_ABS_CAP, max(NOISE_MEAN_MAX, 1.5×其它pair meanMax))`。
 * 依据：历轮干净噪声上界 7.4038 / 12.0230 / 12.2018 / 12.07、E3 影子实测 7.3855，
 * cap=20 高于全部实测上界（余量 ≥ 7.8）。为什么必须有 cap：纯派生式对「基线整体抬高」
 * 无判别力 —— E1 影子 zeroMeans.push(40) 时 otherMeanMax 同步被抬高到 28.6，
 * 40 ≤ 1.5×28.6=42.9 ⇒ 纯派生式假绿；加 cap 后 40 > 20 转红、干净 12.02 ≤ 20 仍绿。
 * ⚠ 不得随手调低：低于干净噪声上界（≈12.2）会重蹈 V104 固定 10 假红。
 */
export const ZERO_ENVELOPE_ABS_CAP = 20;

/**
 * SwiftShader 软件 GL 参数（V102 沙箱同款）。GitHub Actions ubuntu-latest 无独显，
 * 必须用 SwiftShader 才能出真帧；`--enable-unsafe-swiftshader` 用于新版 chromium
 * 屏蔽软件 GL 的告警。
 */
export const SWIFTSHADER_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
  '--disable-gpu-sandbox'
];

/** 运行环境（env/CLI 参数化，去沙箱硬编码）：OUT 目录、服务端口/base、fixtures 目录、chromium 路径 */
export function loadEnv() {
  const root = resolve(process.cwd());
  const port = Number(process.env.VISUAL_PORT ?? 4173);
  return {
    root,
    port,
    base: process.env.VISUAL_BASE ?? `http://127.0.0.1:${port}`,
    out: resolve(process.env.VISUAL_OUT ?? '.qa/visual'),
    fixtures: resolve(process.env.VISUAL_FIXTURES ?? 'tests/visual/fixtures'),
    chromiumPath: process.env.VISUAL_CHROMIUM ?? null,
    // V112 · 可选：连既有浏览器的 CDP 端点（本机沙箱实跑用；CI 不设 ⇒ null ⇒ 正常 launch）
    cdp: process.env.VISUAL_CDP ?? null
  };
}

/** 解析 playwright（仅 CI 装）。本机不装 ⇒ 给出清晰指引并退出。 */
export function resolvePlaywright() {
  try {
    const require = createRequire(import.meta.url);
    return require('playwright');
  } catch {
    console.error('[visual] 找不到 playwright —— 像素守卫仅在 CI 运行。');
    console.error('        CI 步骤：`npm i --no-save playwright && npx playwright install --with-deps chromium`。');
    console.error('        本机不装 playwright（用户约束：本机不用任何浏览器、不跑浏览器测试）。');
    process.exit(2);
  }
}

/**
 * 启动 headless chromium（SwiftShader）。VISUAL_CHROMIUM 可覆盖 executablePath。
 * V112 · 新增 `VISUAL_CDP`：给了 CDP 端点（如 `http://127.0.0.1:9333`）时改用
 *   `connectOverCDP` 连**已在运行**的浏览器，而不是自己 launch。
 *   ⚠ 这是**本机专用调试通道**，不是通用能力：本仓沙箱下 node 直接 spawn 浏览器会 EACCES，
 *   本机通道 = **Edge 由 PowerShell `Start-Process` 拉起**（带 `--remote-debugging-port=9333`）
 *   **+ playwright `connectOverCDP` 连上**。CI 不设 VISUAL_CDP ⇒ 仍走 launch（SwiftShader
 *   参数不变，CI 路径零改动）。正因为这条通道，V112 才第一次在本机端到端跑通了像素守卫
 *   （并由此实测出 paintNoise 用 Math.random 导致跨页噪声 1.55 > 判据 1.2 的假红缺陷）。
 *   ⚠ CDP 连上的浏览器由调用方负责关闭；这里返回的 browser.close() 只断开连接。
 */
export async function launch(env) {
  const { chromium } = resolvePlaywright();
  if (env.cdp) {
    console.log(`[visual] 通过 CDP 连接既有浏览器：${env.cdp}`);
    return chromium.connectOverCDP(env.cdp);
  }
  const opts = { headless: true, args: SWIFTSHADER_ARGS };
  if (env.chromiumPath) opts.executablePath = env.chromiumPath;
  return chromium.launch(opts);
}

/**
 * 打开游戏页并等待加载屏放行（#loading.done），随后冻结输入到稳态。
 * hash 与 V102 沙箱同款：#autostart&quality=low&gpufake=software&noprewarm…
 * （quality=low 强制低档预算，gpufake=software 强制软件 GPU 类别，noprewarm 跳过预热）。
 */
export async function openGame(browser, env, hash) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e?.message ?? e)}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));
  await page.goto(`${env.base}/#${hash}`, {
    waitUntil: 'domcontentloaded',
    timeout: 240000
  });
  await page.waitForFunction(
    () => document.getElementById('loading')?.classList.contains('done'),
    null,
    { timeout: 420000, polling: 300 }
  );
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const g = window.__game;
    if (g?.input) {
      g.input.throttle = 0;
      g.input.brake = 0;
      g.input.steer = 0;
      g.input.handbrake = false;
    }
    if (g?.drive) {
      g.drive.state.speed = 0;
      g.drive.state.yawRate = 0;
      g.drive.state.slip = 0;
    }
    if (g?.rig && 'snapPose' in g.rig) g.rig.snapPose = true;
  });
  return { page, errors };
}

/** 在页面里安装 A/B 工具函数（window.__paint / __render / __metric）。每个脚本 open 后调用一次。 */
export async function installInPage(page) {
  await page.evaluate(({ paintRender, metric }) => {
    // 间接 eval → 页面全局作用域，把函数挂到 window
    (0, eval)(`${paintRender}\n${metric}`);
  }, { paintRender: PAINT_RENDER_JS, metric: METRIC_JS });
}

/** 受控双态异步贴图替换：new Image().onload + drawImage + needsUpdate（禁止同步 fillRect 影子） */
export const PAINT_RENDER_JS = `
  window.__paint = (map, url) => new Promise((res, rej) => {
    const c = map.image;
    const ctx = c.getContext('2d');
    const im = new Image();
    im.onload = () => {
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(im, 0, 0, c.width, c.height);
      map.needsUpdate = true;
      res();
    };
    im.onerror = () => rej(new Error('paint image load failed'));
    im.src = url;
  });
  window.__render = (g) => {
    g.renderer.render(g.scene, g.rig.camera);
    return g.renderer.domElement.toDataURL('image/png');
  };
`;

/**
 * 浏览器内 A/B 指标：与 V102 `*_visuals.py` 的 `diff()` 逐位一致。
 * d = per-pixel |A−B| RGB 均值（灰度差）；返回 mean / gt8 / gt40 / max / top / bottom。
 */
export const METRIC_JS = `
  window.__metric = (aUrl, bUrl) => new Promise((res, rej) => {
    const imA = new Image();
    imA.onload = () => {
      const imB = new Image();
      imB.onload = () => {
        try {
          const w = imA.width, h = imA.height;
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          const cx = cv.getContext('2d', { willReadFrequently: true });
          cx.drawImage(imA, 0, 0);
          const da = cx.getImageData(0, 0, w, h).data;
          cx.clearRect(0, 0, w, h);
          cx.drawImage(imB, 0, 0);
          const db = cx.getImageData(0, 0, w, h).data;
          const half = Math.floor(h / 2);
          const n = w * h;
          let sum = 0, topSum = 0, botSum = 0, gt8 = 0, gt40 = 0, mx = 0;
          for (let i = 0; i < n; i++) {
            const o = i * 4;
            const d = (Math.abs(da[o] - db[o]) + Math.abs(da[o + 1] - db[o + 1]) + Math.abs(da[o + 2] - db[o + 2])) / 3;
            sum += d;
            if (d > 8) gt8++;
            if (d > 40) gt40++;
            if (d > mx) mx = d;
            if ((i / w | 0) < half) topSum += d; else botSum += d;
          }
          res({
            mean: +(sum / n).toFixed(4),
            gt8: +((gt8 / n) * 100).toFixed(4),
            gt40: +((gt40 / n) * 100).toFixed(4),
            max: +mx.toFixed(1),
            top: +(topSum / (half * w)).toFixed(4),
            bottom: +(botSum / (n - half * w)).toFixed(4)
          });
        } catch (e) { rej(e); }
      };
      imB.onerror = () => rej(new Error('metric B decode failed'));
      imB.src = bUrl;
    };
    imA.onerror = () => rej(new Error('metric A decode failed'));
    imA.src = aUrl;
  });
`;

/** gravelS：CI 恒定走 DEFAULT_GRAVEL_S（报告 §4.6/§七.6 —— 原读历史名 V12_gravel.json
 *  的外审产物分支已删，避免后人误以为 CI 依赖外审产物；env 保留签名稳定，调用方不变）。 */
export function readGravelS(env) {
  void env;
  return DEFAULT_GRAVEL_S;
}

/** 读 fixture 成 data URL（data:image/png;base64,..） */
export function readFixture(env, name) {
  const f = resolve(env.fixtures, name);
  if (!existsSync(f)) throw new Error(`fixture 缺失: ${f}`);
  return `data:image/png;base64,${readFileSync(f).toString('base64')}`;
}

/** 保存 A/B PNG 到 OUT（尽力而为，失败仅警告，不阻断指标计算） */
export function savePng(out, name, dataUrl) {
  try {
    mkdirSync(out, { recursive: true });
    writeFileSync(resolve(out, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
  } catch (e) {
    console.warn(`[visual] 保存 PNG 失败 ${name}: ${e.message}`);
  }
}

/**
 * 写 JSON 到 OUT（尽力而为：不抛异常、不阻断指标计算）。
 * V111 · 外审 §4.5 P2：原实现无返回值，落盘失败只 warn ⇒ 调用方无法区分「判定已留痕」与
 *   「判定只存在于日志」（artifact_audit_report.json 落盘失败时 audit 仍 PASS，复核者只能翻
 *   job 日志）。改为返回落盘是否成功，失败时 warn 里给出**具体路径**；忽略返回值的老调用方
 *   （gravel_pairs / gravel_sanity / visual_ab / chord_visual）行为不变。
 * @returns {boolean} true=已落盘；false=失败（已 warn）
 */
export function writeJson(out, name, obj) {
  const file = resolve(out, name);
  try {
    mkdirSync(out, { recursive: true });
    writeFileSync(file, JSON.stringify(obj, null, 2));
    return true;
  } catch (e) {
    console.warn(`[visual] 写 JSON 失败 ${file}: ${e.message}`);
    return false;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
 * V112 · 生产路面贴图可见性护栏（road_lock）—— 判据常量单源 + 纯 Node 可导入判据
 *
 * 背景（外审 P0 §4.1）：V111 首次改了**用户可见的生产路面贴图**
 * （`src/render/scene/roadTexture.ts` 修补块 8 点轮廓 + `src/render/Track.ts`
 *  bakeRoadMarkings 边线/缺口），真机 A/B 6/7 机位明显可辨（贴图域 mean 2.0332 /
 * gt8 5.4682%，屏幕侧 side mean 7.63 / gt8 12.76%）。但 CI 四脚本一条都读不到 road
 * 主贴图：visual_ab 的 A_detail 是 fixture 对 fixture，D_v103/D_v104 只覆盖
 * kerb/shoulder/armco 三张锐缘贴图；tests/road_detail.test.ts 的 7 张 fixture md5
 * 也不含 road。外审行为级硬证：把 Track.ts/roadTexture.ts 整幅回退到 V110，
 * `test:visual` 仍全绿 —— 即「最可见的那张贴图」无任何持续防线。
 *
 * 本组常量 + 判据把「road 主贴图仍是已批准的 V112 烘焙」收回 CI：
 *   · 页内取 `road-surface` 的 `map.image`（1024×880 HTMLCanvasElement，已含
 *     bakeRoadMarkings 中线/边线/轮迹），**4× 降采样**到 256×220 后与入库 fixture
 *     `tests/visual/fixtures/road_v112_256x220.png` 比较。
 *   · 降采样动机：抹平「跨 Chromium 版本 canvas 光栅化差异」—— 主理人本机 Edge 与
 *     CI chromium 不是同一渲染器，全分辨率逐位比较会把渲染器差异误判成回归。
 *
 * ⚠ 判据数值来源（勿随手改）：
 *   正常态阈值（mean ≤ 1.2 / gt8 ≤ 3.0）比外审「回退态」实测（mean 2.0332 /
 *   gt8 5.4682%，全分辨率）留 1.7×/1.8× 余量：真回退必越界（降采样只是把量级
 *   从 2.03 压到 ~1.5~1.9 量级，仍远高于 1.2），而干净态实测 < 0.35（见 CI 首验
 *   实跑 road_lock_metrics.json 的 mode=normal 行）。
 *   判别力自证态（ROAD_SHADOW=flat）下把 road canvas 填成沥青基色 #413e3b，与 fixture
 *   比较 mean 必须 ≥ 1.5 —— 证明这条守卫真能检出「贴图被换」，不是恒真断言。
 *   ⚠ 这条自证态的意义与 V108 `VISUAL_SHADOW_ALBEDO=black` 同构：正常态的
 *   「≤ 阈值」只证无差异，不证有差异时能检出。
 * ══════════════════════════════════════════════════════════════════════════════ */

/** road 主贴图 fixture 名（与 tests/visual/fixtures/ 下入库文件同名；不含任何既有 7 张） */
export const ROAD_LOCK_FIXTURE = 'road_v112_256x220.png';

/** 降采样目标尺寸（源 1024×880 ÷ 4 = 256×220；硬编码以避免运行时尺寸漂移） */
export const ROAD_DS_W = 256;
export const ROAD_DS_H = 220;

/**
 * 正常态判据（V112 · B1 采纳后的双硬判据：`gt8` 与 `max`，**AND**）。
 *
 * ⚠ 数值来源（全部为「零缓存」实测，且干净值与 CI 独立吻合 ⇒ 可信）：
 *   · 干净态：CI run 50375942162 实测 `mean 0.2517 / gt8 0 / max 2.7`；
 *             本机独立复测 `mean 0.2935 / gt8 0 / max 2.7` ⇒ `max` 两边都是 2.7（强锚点）。
 *   · 回退态：隔离 worktree = HEAD + 只回退 `roadTexture.ts`/`Track.ts` 到 V110 + 保留确定性
 *             paintNoise（= 外审「整幅回退 V110」在 CI 里的真实形态），256×220 域实测
 *             `mean 0.5066 / gt8 0.8221% / max 56.3`。
 *
 * 为什么判 `gt8` + `max` 而**不判 `mean`**（关键，勿改回）：
 *   干净 mean 0.2935 vs 回退 mean 0.5066 只有 **1.7×** 差距 —— 当硬判据会假绿（回退放过）
 *   或假红（渲染器抖动即误报）。而 `gt8` 是 0 vs 0.8221%（无穷倍），`max` 是 2.7 vs 56.3
 *   （20.9×），两个都有数量级余量 ⇒ 只有它们承担判定。`mean` 仍写进 metrics 与日志供人工
 *   追溯，但**不参与判定**。
 *   ⚠ 历史值作废：曾用的 `mean ≈ 1.49（能抓但余量薄）` 是**噪声污染值**（拿「V110 随机噪声
 *   贴图」比「确定性 fixture」，噪声差占主导）；干净复测后回退 mean 实为 0.5066，
 *   即旧判据 `mean ≤ 1.2 / gt8 ≤ 3.0` 对 V110 回退是**绿的**（没抓到）。
 */
export const ROAD_LOCK_MAX_MEAN = 1.2;
export const ROAD_LOCK_MAX_GT8 = 0.5;
/** 回退态 max=56.3 ⇒ 阈值 20 留 2.8× 余量；干净 2.7 ⇒ 7.4× 余量 */
export const ROAD_LOCK_MAX_MAX = 20;

/** 判别力自证态判据：road canvas 填沥青基色 #413e3b 后 mean 必须 ≥ 1.5（证明能检出被换） */
export const ROAD_SHADOW_MIN_MEAN = 1.5;

/** 沥青基色（与 roadTexture.ts:30 `ctx.fillStyle = '#413e3b'` 同源；自证态用同一基色） */
export const ROAD_ASPHALT_BASE = '#413e3b';

/**
 * 纯 Node 判据（无浏览器依赖，可被 road_lock.mjs / artifact_audit.mjs / 自证脚本直接 import）：
 * 给定页内 __metric 返回的 {mean, gt8, max} 与运行态，返回是否通过 + 明细。
 *   · 'normal'：**gt8 ≤ ROAD_LOCK_MAX_GT8 且 max ≤ ROAD_LOCK_MAX_MAX**（双硬判据 AND）；
 *               `mean` 仅记录（见上方常量的「为什么不判 mean」）——越界不判红，只进 metrics。
 *   · 'flat'  ：判别力自证态，mean ≥ ROAD_SHADOW_MIN_MEAN。
 * ⚠ audit 侧必须复用本函数（不要复制判据字面），否则两处口径会漂移。
 * @param {{mean:number, gt8:number, max:number}} m 页内 __metric 结果（降采样域）
 * @param {'normal'|'flat'} mode 'normal'=正常态；'flat'=判别力自证态
 * @returns {{ok:boolean, problems:string[], mode:string, meanRecord:number|null}}
 */
export function judgeRoadLock(m, mode) {
  const problems = [];
  const mean = Number(m?.mean);
  const gt8 = Number(m?.gt8);
  const max = Number(m?.max);
  if (!Number.isFinite(mean) || !Number.isFinite(gt8)) {
    problems.push(`指标非有限数值：mean=${m?.mean} gt8=${m?.gt8}`);
    return { ok: false, problems, mode, meanRecord: null };
  }
  if (mode === 'flat') {
    if (!(mean >= ROAD_SHADOW_MIN_MEAN)) {
      problems.push(`判别力自证态 mean=${mean}（应 ≥ ${ROAD_SHADOW_MIN_MEAN}：road 贴图被换必须被检出）`);
    }
  } else {
    if (!(gt8 <= ROAD_LOCK_MAX_GT8)) {
      problems.push(`正常态 gt8=${gt8}%（应 ≤ ${ROAD_LOCK_MAX_GT8}：生产 road 贴图仍等于已批准的 V112 烘焙；V110 回退实测 0.8221%）`);
    }
    // max 非有限时视为异常（页内 metric 应恒返回数值）⇒ 判红，不静默放过
    if (!Number.isFinite(max)) {
      problems.push(`正常态 max=${m?.max}（应为有限数值：页内 __metric 形状异常）`);
    } else if (!(max <= ROAD_LOCK_MAX_MAX)) {
      problems.push(`正常态 max=${max}（应 ≤ ${ROAD_LOCK_MAX_MAX}：同上；V110 回退实测 56.3，干净态 2.7）`);
    }
    // mean 仅记录：不产生 problem（见常量注释）
  }
  return { ok: problems.length === 0, problems, mode, meanRecord: Number.isFinite(mean) ? mean : null };
}

/**
 * 纯 Node 的 bootstrap 决策（人工生成 fixture 用，CI 绝不设 ROAD_LOCK_BOOTSTRAP）：
 *   · 非 bootstrap ⇒ 'run'（走正常守卫判据）；
 *   · bootstrap 且 fixture 已存在且未 ROAD_LOCK_FORCE=1 ⇒ 'refuse'（防误刷基准把回归刷绿）；
 *   · 其余 ⇒ 'write'（首次生成 / 显式 force 覆盖）。
 * @param {{bootstrap:boolean, force:boolean, exists:boolean}} st
 * @returns {{action:'run'|'write'|'refuse', reason:string}}
 */
export function bootstrapDecision({ bootstrap, force, exists }) {
  if (!bootstrap) return { action: 'run', reason: '未设 ROAD_LOCK_BOOTSTRAP ⇒ 按正常守卫判据运行' };
  if (exists && !force) {
    return { action: 'refuse', reason: `fixture 已存在且未设 ROAD_LOCK_FORCE=1 ⇒ 拒绝覆盖（防误刷基准）` };
  }
  return { action: 'write', reason: exists ? 'ROAD_LOCK_FORCE=1 ⇒ 覆盖既有基准' : 'fixture 不存在 ⇒ 首次生成基准' };
}

/**
 * 纯 Node：自证态 × bootstrap 冲突判定（两跳流程的防误配）。
 * 自证态（ROAD_SHADOW=flat）要的是「贴图被换能否检出」的**真比较**；bootstrap 没有比较结果
 * （基准就是本轮刚写的，metric=null）。两者同时打开会让自证 step 静默变成「写基准 + exit 0」
 * ⇒ 判别力自证形同虚设。故视为冲突，由调用方 exit 2。
 * @param {{mode:'normal'|'flat', bootAction:'run'|'write'|'refuse'}} st
 * @returns {{conflict:boolean, reason:string}}
 */
export function shadowBootstrapConflict({ mode, bootAction }) {
  if (mode === 'flat' && bootAction === 'write') {
    return {
      conflict: true,
      reason: 'ROAD_SHADOW=flat 与 ROAD_LOCK_BOOTSTRAP=1 互斥（自证态必须有真比较结果，bootstrap 无比较 ⇒ 会静默退化成只写基准）'
    };
  }
  return { conflict: false, reason: '' };
}

/**
 * 纯 Node 读 PNG 尺寸（只解析 IHDR，无第三方依赖；用于校验入库 fixture 尺寸未被漂移）。
 * PNG 结构：8B 签名 + 4B 长度 + 4B 'IHDR' + 4B width + 4B height（大端）。
 * @param {Buffer} buf PNG 字节
 * @returns {{width:number, height:number}|null} 非 PNG / 截断 ⇒ null
 */
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  // 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  if (buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** 阈值断言收集器：记录 ok/msg，最终聚合决定 exit code */
export function makeAssertor(label) {
  const results = [];
  return {
    results,
    check(cond, msg, detail) {
      const ok = !!cond;
      results.push({ ok, msg, ...(detail !== undefined ? { detail } : {}) });
      console.log(`  ${ok ? '✓' : '✗'} ${msg}${detail !== undefined ? `  → ${detail}` : ''}`);
    },
    finalize(extra) {
      const ok = results.every((r) => r.ok);
      return { ok, results };
    }
  };
}
