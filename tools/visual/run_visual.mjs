/**
 * V103 Phase 5 · 像素守卫 —— 编排脚本
 *
 * 用法：`npm run test:visual`（= `node tools/visual/run_visual.mjs`）
 *
 * 流程：build 已在 CI job 单独跑过（本编排不重复 build）→ 起 vite **dev server**
 *（端口默认 4173，`--strictPort`）→ 依次跑 4 组脚本（传 VISUAL_BASE/OUT/FIXTURES）
 * → 任一脚本 exit 非 0 则整体 exit 1（真守卫）→ 结束时杀 server。
 *
 * ⚠ 为什么用 **vite dev server** 而不是 `vite preview`：
 *   `window.__game` 只在 `import.meta.env.DEV` 下暴露（src/main.ts:21），生产构建会
 *   摇树删掉该块 ⇒ `vite preview`（dist）下 `window.__game` 为 undefined，四组脚本
 *   全部失效。V102 沙箱（vite.log：VITE v7.3.7 ready → http://127.0.0.1:5183/）就是
 *   dev server，且脚本里的 `await import('/src/core/Drive.ts')` 等也只在 dev server
 *   下可解析。构建产物正确性由主 build job 独立把关，二者不冲突。
 *
 * 阈值断言在**各脚本内部**（自检，exit 非 0）；本编排只做聚合与 exit 传播。
 * 首验在 GitHub Actions CI；本机不装 playwright、不跑浏览器（用户约束）。
 */
import { spawn } from 'node:child_process';
import { resolve, sep } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { loadEnv } from './lib/common.mjs';

const BASE_SCRIPTS = [
  ['gravel_sanity', 'tools/visual/gravel_sanity.mjs', '纯黑/纯白 12 机位有效性自检'],
  ['gravel_pairs', 'tools/visual/gravel_pairs.mjs', '受控双态 3×6 砾石 A/B（权威口径）'],
  ['visual_ab', 'tools/visual/visual_ab.mjs', '锐缘 A_detail 同帧 1×7'],
  ['chord_visual', 'tools/visual/chord_visual.mjs', 'P0 弦俯仰真同帧 4×7'],
  // V112 · 生产路面贴图可见性护栏（外审 P0 §4.1）：读 road-surface 主贴图（含 bakeRoadMarkings
  //   中线/边线/轮迹）4× 降采样后与入库 fixture 比较 —— 补上「四脚本一条都读不到 road 主贴图」
  //   的缺口（外审实测整幅回退 V110 时 test:visual 仍全绿）。⚠ 放最后，不改变既有四脚本顺序。
  ['road_lock', 'tools/visual/road_lock.mjs', '生产 road 贴图可见性（降采样 vs V112 烘焙）']
];
// V108 · 行为级判别力自证：VISUAL_SHADOW_ALBEDO=black 时只跑 visual_ab（其内部断言切到
//   d104Max ≥ 0.5），避免重复跑其它三脚本浪费 CI 时间。正常态跑全量四脚本。
// V112 · 同构：ROAD_SHADOW=flat 时只跑 road_lock（其内部断言切到 mean ≥ 1.5），
//   与 visual_ab 的自证 step 互不干扰（两态各自独立目录、互不覆盖证据）。
// V113 · 贴图导出态：DUMP_TEX=<mesh,...> 时只跑 dump_tex（把 D_v104 字节锁覆盖的贴图画布
//   按**本渲染器**导出，供 fixture 重刷）。动机（V113 实测）：fixture 若用本机 Edge 产出，
//   CI chromium 渲同一张 canvas 会差一点点（`d104Max=0.0436 > 0.01`），来自 canvas 2D 对
//   ellipse/stroke 抗锯齿的 Skia 版本差异 ⇒ 字节锁类 fixture 必须与 CI 同渲染器同源。
const SCRIPTS = process.env.DUMP_TEX
  ? [['dump_tex', 'tools/visual/dump_tex.mjs', '贴图导出（fixture 重刷通道，CI 渲染器同源）']]
  : process.env.ROAD_SHADOW === 'flat'
  ? BASE_SCRIPTS.filter(([label]) => label === 'road_lock')
  : process.env.VISUAL_SHADOW_ALBEDO === 'black'
    ? BASE_SCRIPTS.filter(([label]) => label === 'visual_ab')
    : BASE_SCRIPTS;

/**
 * V110 · 证据目录先清（环境细节收口，非外审条目）：audit 读的是 VISUAL_OUT 下的 metrics JSON，若上一轮残留
 * （本轮脚本中途崩/提前 exit 没写新 metrics），audit 会把**旧 metrics 当本轮证据** ⇒ 假绿。
 * ⚠ 只清 .qa 之内：out 必须是 .qa 的**子目录**；等于 .qa 根本身一律拒绝（V111 · 外审 §4.3 P2，
 *   否则误配会删掉整棵证据树），不在 .qa 内则**跳过**并警告，防 rmSync 删源码
 *   （本函数不触碰 .qa 之外任何路径）。
 */
function cleanOut(env) {
  const qaRoot = resolve(env.root, '.qa');
  const out = resolve(env.out);
  // V111 · 外审 §4.3 P2：原条件 `out === qaRoot || out.startsWith(qaRoot + sep)` 把 `.qa` 根与
  //   其子目录并为一支 ⇒ VISUAL_OUT 误配成 `.qa` 时 rmSync 会删掉**整个 .qa 证据树**（含
  //   visual-shadow / 历轮产物 / 人工留档）。拆两支：根 ⇒ 拒绝并 return（只清子目录）。
  if (out === qaRoot) {
    console.warn(`[run_visual] VISUAL_OUT=${out} 等于 .qa 根，拒绝清空整个 .qa 证据树（只清子目录）；请把 VISUAL_OUT 指到 .qa/<子目录>`);
    return;
  }
  if (out.startsWith(qaRoot + sep)) {
    rmSync(out, { recursive: true, force: true });
    console.log(`[run_visual] 清理证据目录 ${out}（防上一轮残留 metrics 被 audit 误读）`);
  } else {
    console.warn(`[run_visual] VISUAL_OUT=${out} 不在 .qa 内，跳过清理（防误删源码）`);
  }
}

const env = loadEnv();
const viteBin = resolve(env.root, 'node_modules/vite/bin/vite.js');
let server = null;
let serverStarted = false;

// V110 · 起 dev server 之前先清证据目录（顺序敏感：清完再跑脚本才保证本轮证据自洽）。
cleanOut(env);

if (!process.env.VISUAL_BASE) {
  if (!existsSync(viteBin)) {
    console.error(`[run_visual] 找不到 vite bin（${viteBin}）。请先 npm ci。`);
    process.exit(2);
  }
  console.log(`[run_visual] 启动 vite dev server @ http://127.0.0.1:${env.port} (strictPort, host=127.0.0.1)`);
  server = spawn(process.execPath, [viteBin, '--port', String(env.port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: env.root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env }
  });
  serverStarted = true;
  server.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
  server.stderr.on('data', (d) => process.stderr.write(`[vite!] ${d}`));
}

/**
 * V106 · `#loading` 遮罩预探（报告 §七.6）：HTTP 200 只说明 dev server 已响应，不代表页面
 * 已挂载 app 壳（`#loading` 遮罩仍在 / 首帧未编译）。⚠ 编排进程是纯 Node、无浏览器，无法探
 * DOM 的 `#loading.done` 类（那是运行时由 src/main.ts 在 Game 就绪后添加）—— 此预探只是
 * **壳级尽力而为日志**：fetch 页面 HTML，确认含 `id="loading"`（SPA fallback 恒含该元素，
 * 不作错误页判别），仅记录是否已服务 app 壳，不阻断后续脚本。真正的就绪栅栏由各脚本
 * `openGame` 的 waitForFunction（240s/420s 超时）兜底。
 * ⚠ 本预探**尽力而为**（若 200 已就绪可跳过）：壳级检查失败不阻断就绪判定，仅记录警告。
 */
async function probeLoadingShell(base) {
  try {
    const r = await fetch(base + '/', { method: 'GET' });
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` };
    const html = await r.text();
    return html.includes('id="loading"')
      ? { ok: true, reason: 'app shell served（含 #loading 遮罩元素）' }
      : { ok: false, reason: 'app shell 缺 id="loading"' };
  } catch (e) {
    return { ok: false, reason: String(e?.message ?? e) };
  }
}

async function waitReady(base, timeoutMs) {
  // ⚠ 报告 §七.6：只探 HTTP 200 不等 vite optimize deps —— 真正的就绪栅栏由各脚本
  // `openGame` 内的 `#loading.done` waitForFunction（240s/420s 超时）兜底；此处只需确认
  // dev server 已起（spawn 后未 crash），避免脚本在 server 未就绪时提前失败。
  const deadline = Date.now() + timeoutMs;
  let shellProbed = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(base + '/', { method: 'GET' });
      if (r.ok) {
        // V106 · `#loading` 遮罩预探（一次性，尽力而为）：HTTP 200 后做一次壳级检查，仅记录
        // dev server 是否已服务含 `id="loading"` 的 app 壳（SPA fallback 恒含，不作错误页判别）。
        // 真正的 `.done` 栅栏由各脚本 openGame 兜底。
        if (!shellProbed) {
          shellProbed = true;
          const shell = await probeLoadingShell(base);
          if (shell.ok) {
            console.log(`[run_visual] ${shell.reason}`);
          } else {
            console.warn(`[run_visual] #loading 遮罩预探未通过（${shell.reason}）—— 继续（真栅栏由 openGame 兜底）`);
          }
        }
        return true;
      }
    } catch {
      /* 未就绪，重试 */
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  return false;
}

function runScript(label, scriptPath) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: env.root,
      stdio: 'inherit',
      env: {
        ...process.env,
        VISUAL_BASE: env.base,
        VISUAL_OUT: env.out,
        VISUAL_FIXTURES: env.fixtures
      }
    });
    child.on('exit', (code) => resolvePromise({ label, code }));
    child.on('error', (e) => {
      console.error(`[run_visual] ${label} 启动失败: ${e.message}`);
      resolvePromise({ label, code: 2 });
    });
  });
}

async function main() {
  if (serverStarted) {
    const ready = await waitReady(env.base, 120000);
    if (!ready) {
      console.error(`[run_visual] dev server ${env.base} 未就绪（120s 超时）`);
      process.exitCode = 2;
      return;
    }
    console.log(`[run_visual] dev server 就绪 @ ${env.base}`);
  }

  const results = [];
  for (const [label, scriptPath, desc] of SCRIPTS) {
    console.log(`\n━━━ ${label} · ${desc} ━━━`);
    const r = await runScript(label, scriptPath);
    results.push(r);
    console.log(`─── ${label} exit=${r.code} ${r.code === 0 ? 'PASS' : 'FAIL'}`);
  }

  const failed = results.filter((r) => r.code !== 0);
  console.log(`\n[run_visual] ${failed.length === 0 ? 'ALL PASS' : 'FAILED ' + failed.map((f) => f.label).join(', ')}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

function shutdown() {
  if (serverStarted && server && !server.killed) {
    try { server.kill('SIGTERM'); } catch { /* 已退出 */ }
  }
}

process.on('SIGINT', () => { shutdown(); process.exit(130); });
process.on('SIGTERM', () => { shutdown(); process.exit(143); });

main().then(async () => {
  if (serverStarted) {
    shutdown();
    // 给 dev server 一点退出时间，然后兜底 SIGKILL
    await new Promise((r) => setTimeout(r, 1200));
    try { if (server && !server.killed) server.kill('SIGKILL'); } catch { /* noop */ }
  }
  process.exit(process.exitCode ?? 0);
});
