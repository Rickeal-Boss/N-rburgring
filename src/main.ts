/** 入口：装配 Game 并启动（质量档 auto 检测在此完成） */
import './ui/styles.css';
import type { WebGLRenderer } from 'three';
import { createQualitySettings } from './config/quality';
import { setActiveGpuClass } from './config/highDetail';
import { Game } from './core/Game';
import { byId } from './ui/dom';
import { formatPerfHudText } from './ui/perfHud';

const container = byId('app');
const quality = createQualitySettings();
// R137：把运行时 GPU 类别注入 highDetail（quality.gpuClass = #gpufake ?? detectGpuClass()）。
// R141 起该类别不再门控高精度默认（恒 on，GPU 无关），仅作诊断/遥测。
setActiveGpuClass(quality.gpuClass);
const game = new Game(container, quality, () => {
  byId('loading').classList.add('done');
});

// QA 钩子出口（DEV only）：headless 截图脚本读不到 Game 私有状态，暴露到 window 供
// puppeteer evaluate 直驱 rig.setMode + 遮挡切换（与 frame 内 wantHide 同路径）。
if (import.meta.env.DEV) {
  (window as unknown as { __game?: unknown }).__game = game;
  // QA 射线定罪：动态引 three（不进生产 bundle），供 headless 探针精确命中遮挡件
  void import('three').then((THREE) => {
    (window as unknown as { __THREE?: unknown }).__THREE = THREE;
  });
}

/* ── QA 截图通道（仅 DEV，`#shot=<name>`）：环境里 headless 浏览器不可用时，
 * 由页面自己把 canvas 编码成 PNG POST 给 tools/shot_server.mjs 落盘。
 * 等加载屏放行（#loading.done）+ 1.2s 稳定后再拍，避免拍到 loading 遮罩/首帧编译抖。 */
if (import.meta.env.DEV) {
  const shot = /[#&]shot=([\w.-]+)/.exec(window.location.hash);
  if (shot) {
    const name = shot[1];
    const shotDelay = parseInt(/[#&]shotdelay=(\d+)/.exec(window.location.hash)?.[1] ?? '1200', 10);
    const begin = performance.now();
    const waitReady = (): void => {
      const done = byId('loading').classList.contains('done');
      if (!done && performance.now() - begin < 20000) {
        // 用 setTimeout 轮询而非 rAF：IAB/后台标签 rAF 被 Chromium 冻结时仍能触发自拍
        window.setTimeout(waitReady, 250);
        return;
      }
      window.setTimeout(() => {
        game.requestCapture((url) => {
          void fetch(`http://127.0.0.1:5399/shot?name=${encodeURIComponent(name)}`, {
            method: 'POST',
            mode: 'no-cors',
            body: url
          }).catch(() => {
            /* 存图服务未起时静默（页面本身仍可人看） */
          });
        });
        // QA `#shotdelay=<ms>`：默认 1200（加载屏放行后稳定即拍）；动态工况（飞坡/压路缘）
        // 可调大，让车进入行驶态后再拍。注意倒计时 3s，车 GO 后按 autopilot 加速。
      }, shotDelay);
    };
    window.setTimeout(waitReady, 250);
  }
}

// 开发期热更新支持
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    game.dispose();
  });
}

/**
 * QA 钩子（URL hash 含 perfhud 时启用）：
 * 屏幕角标显示实测 FPS / draw call / 三角面数（renderer.info）+ 质量档，供性能验收截图用。
 * R136：移除 `import.meta.env.DEV` 门控 ⇒ **生产构建亦可用**（与 Renderer.ts R68_GLDIAG
 * 钩子对齐）。`window.location.hash` 始终可用，默认（无 hash）零开销；质量档行让用户
 * 线上 `#perfhud` 一眼确认 R133-R135 生效（GPU integrated / msaa 2 / bloom 0.375 / shadow 768）。
 */
if (window.location.hash.includes('perfhud')) {
  const renderer = (game as unknown as { renderer: WebGLRenderer }).renderer;
  // 关键：EffectComposer 一帧内多次 renderer.render()，autoReset 会让 info 只剩最后一个 pass。
  // 关闭 autoReset、由本钩子每帧末尾读取后手动清零 → 读数为「整帧累计」
  // （含阴影 pass 与 Bloom/SpeedBlur/Output 等后处理全屏 pass 的全部 draw call）。
  renderer.info.autoReset = false;
  const hud = document.createElement('div');
  hud.style.cssText =
    'position:fixed;left:8px;bottom:8px;z-index:9999;background:rgba(0,0,0,.7);color:#7fff9f;' +
    'font:12px/1.6 monospace;padding:6px 10px;border-radius:6px;pointer-events:none;white-space:pre';
  document.body.appendChild(hud);
  let frames = 0;
  let fps = 0;
  let last = performance.now();
  let calls = 0;
  let tris = 0;
  const tick = (now: number): void => {
    frames++;
    calls = Math.max(calls, renderer.info.render.calls);
    tris = Math.max(tris, renderer.info.render.triangles);
    if (now - last >= 500) {
      fps = Math.round((frames * 1000) / (now - last));
      frames = 0;
      last = now;
      const prog = performance.now() / 1000;
      const text = formatPerfHudText(quality, {
        fps,
        dpr: renderer.getPixelRatio(),
        calls,
        tris,
        t: prog
      });
      hud.textContent = text;
      // 同步写标题：QA 自动化可经 tab_title 读取（无 JS eval 通道时的实测出口）
      document.title = `[${text}]`;
      calls = 0;
      tris = 0;
    }
    renderer.info.reset();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
