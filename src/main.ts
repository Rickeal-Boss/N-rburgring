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

/* V149 · 稳态探测（DEV 的 `#shot` 门与生产的 `data-steady` 信号**同源**，避免两处漂移）：
 *   ① `#loading.done`；② `renderer.info.programs.length` 连续 `STEADY_FRAMES` 次调用不变（shader 编译完）；
 *   ③ `scene.environment != null`（PMREM 已烘焙）。
 * V150 · ④ `renderer.info.render.frame > 0`：③ 只证「PMREM 纹理对象已赋值」，而 equirect 天空烘焙
 *   （`Environment.ts:546 bakeSkyEquirect`）与 PMREM（`:553`）都只是**提交 GPU 命令**、不 readPixels ⇒
 *   对象就绪 ≠ 首帧已画。`frame > 0` 证明至少上屏过一帧（天空真的可见），成本一个数字比较。
 *   顺序已实测：equirect(546) → PMREM(553)，同步同帧、无分帧 ⇒ `hasEnv` 严格蕴含 equirect 完成，
 *   不需要单独的 skyBakeDone 标志。
 * 消费方按固定 50ms 间隔调用 ⇒ 内部「稳定窗口」按调用次数计，两处口径一致。 */
const STEADY_FRAMES = 30;
const STEADY_TIMEOUT_MS = 60000;
const steadyProbe = ((): (() => { ok: boolean; why: string }) => {
  const host = game as unknown as {
    renderer?: { info?: { programs?: unknown[]; render?: { frame?: number } } };
    scene?: { environment?: unknown };
  };
  let last = -1;
  let stable = 0;
  return (): { ok: boolean; why: string } => {
    const done = byId('loading').classList.contains('done');
    const programs = host.renderer?.info?.programs?.length ?? -1;
    const hasEnv = host.scene?.environment != null;
    const frames = host.renderer?.info?.render?.frame ?? 0;
    if (programs === last) stable++;
    else {
      last = programs;
      stable = 0;
    }
    return {
      ok: done && hasEnv && frames > 0 && stable >= STEADY_FRAMES,
      why: `done=${done} programs=${programs} stable=${stable} env=${hasEnv} frames=${frames}`
    };
  };
})();

/* V149 · **生产**稳态信号（零 UI / 零渲染开销，只写一个 data 属性）：
 * 外部截图工具（Edge 扩展 / cua_execute）读 `document.documentElement.dataset.steady === '1'`
 * 即可判断「环境已就绪」，不必靠「等久一点」猜 —— 后者正是把加载中间态当稳态的根因。
 * 满足后**自停**（不再排队）；60s 超时则不设属性（外部读到 undefined ⇒ 知道没就绪）。
 * V162 · 同时给 `document.title` 加 ` · ready` 后缀：实测 `dom_cua_get_visible_dom`
 * 只返回**可见元素**（三个链接），读不到 `<html>` 的 data 属性 ⇒ 而 `tab_title`
 * 在 Edge 扩展与内置浏览器**两边都支持**。标题后缀是这两条通道唯一可靠的就绪信号。 */
if (!import.meta.env.DEV) {
  const t0 = performance.now();
  const tick = (): void => {
    if (steadyProbe().ok) {
      document.documentElement.dataset.steady = '1';
      if (!document.title.includes(' · ready')) document.title += ' · ready';
      return;
    }
    if (performance.now() - t0 > STEADY_TIMEOUT_MS) return;
    window.setTimeout(tick, 50);
  };
  window.setTimeout(tick, 50);
}

/* ── QA 截图通道（仅 DEV，`#shot=<name>`）：环境里 headless 浏览器不可用时，
 * 由页面自己把 canvas 编码成 PNG POST 给 tools/shot_server.mjs 落盘。
 * 等加载屏放行（#loading.done）+ 1.2s 稳定后再拍，避免拍到 loading 遮罩/首帧编译抖。 */
if (import.meta.env.DEV) {
  const shot = /[#&]shot=([\w.-]+)/.exec(window.location.hash);
  if (shot) {
    const name = shot[1];
    const shotDelay = parseInt(/[#&]shotdelay=(\d+)/.exec(window.location.hash)?.[1] ?? '1200', 10);
    /* V148 · 稳态门（DEV only，生产零影响）。
     * 事故背景：`loading.done` 只表示**车模下完**，之后还有 PMREM 烘焙 + shader 编译；
     *   在 `?v=145` 线上取帧时拍到中间态 ⇒ 同一份天空代码读出「阴天」，本地稳态读出「多云白天」。
     * 三条件全满足 + 再静默 500ms 才拍：
     *   ① `#loading.done`；② `renderer.info.programs.length` 连续 30 帧不变（shader 编译完）；
     *   ③ `scene.environment !== null`（PMREM 已烘焙）。
     * `#shot=x&steady=0` 关闭稳态门（对照实验用）。
     * ⚠ 兜底改成「超时 60s **放弃取帧** + console.warn」—— 旧的「20s 后硬拍」会产出
     *   尺寸正常但内容全黑/半成品的图（V129 审计里 20831B 全 0 帧的成因），比不拍更糟。 */
    const steadyOff = /[#&]steady=0/.test(window.location.hash);
    const begin = performance.now();
    const STEADY_QUIET_MS = 500;
    let quietFrom = 0;

    const giveUp = (why: string): void => {
      console.warn(`[shot] steady gate timeout — 放弃取帧（避免产出黑图/半成品）：${why}`);
    };

    const capture = (): void => {
      game.requestCapture((url) => {
        void fetch(`http://127.0.0.1:5399/shot?name=${encodeURIComponent(name)}`, {
          method: 'POST',
          mode: 'no-cors',
          body: url
        }).catch(() => {
          /* 存图服务未起时静默（页面本身仍可人看） */
        });
      });
    };

    const waitReady = (): void => {
      const elapsed = performance.now() - begin;
      const done = byId('loading').classList.contains('done');
      if (!done) {
        if (elapsed < STEADY_TIMEOUT_MS) {
          window.setTimeout(waitReady, 250);
          return;
        }
        giveUp(`loading.done 未置位（${Math.round(elapsed)}ms）`);
        return;
      }
      if (steadyOff) {
        // 对照实验：跳过稳态门，但仍保留「加载未完成就放弃」的兜底。
        window.setTimeout(capture, shotDelay);
        return;
      }
      const probe = steadyProbe();
      if (!probe.ok) quietFrom = 0;
      const ready = probe.ok;
      if (ready && quietFrom === 0) quietFrom = performance.now();
      if (ready && performance.now() - quietFrom >= STEADY_QUIET_MS) {
        // 稳态达成 ⇒ 再叠加 #shotdelay（动态工况用；默认 1200 会额外等，故这里用 0 起算）
        window.setTimeout(capture, Math.max(0, shotDelay - 1200));
        return;
      }
      if (elapsed < STEADY_TIMEOUT_MS) {
        window.setTimeout(waitReady, 50);
        return;
      }
      giveUp(probe.why);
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

/* ── QA 贴图导出通道（仅 DEV，`#texdump=<meshName>`）：把指定 mesh 的 `material.map.image`
 * （HTMLCanvasElement）编码成 PNG，POST 给 tools/shot_server.mjs —— 与 `#shot` 共用同一个
 * 落盘服务与协议。为什么需要：`#shot` 只能拍到 renderer 的**最终画面**，拍不到某一张贴图
 * 本身；而 tools/visual 的贴图守卫（`road_lock.mjs`，外审 §4.1）需要「生产烘焙贴图」的基准 PNG。
 * 同时导出 4× 降采样版（256×220，与 `tools/visual/lib/common.mjs` 的 ROAD_DS_W/H 及
 * `drawImage(img,0,0,256,220)` + imageSmoothingQuality='high' **完全同参数**）：基准与守卫
 * 都在同一渲染器上算，跨浏览器光栅化差异不会外溢进判据。
 * 用法：`#autostart&track=suedschleife&texdump=road-surface`
 *   → 落 `<meshName>.png`（原尺寸）与 `<meshName>_256x220.png`（守卫基准口径）。 */
/** 贴图导出通道遍历 scene 所需的最小结构（不为 DEV 钩子 import three 的运行时类型） */
interface MeshLike {
  name: string;
  material?: unknown;
}

if (import.meta.env.DEV) {
  const texMatch = /[#&]texdump=([\w.-]+)/.exec(window.location.hash);
  if (texMatch) {
    const meshName = texMatch[1];
    const post = (name: string, url: string): void => {
      void fetch(`http://127.0.0.1:5399/shot?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        mode: 'no-cors',
        body: url
      }).catch(() => {
        /* 存图服务未起时静默 */
      });
    };
    const begin = performance.now();
    const waitTex = (): void => {
      const ready = byId('loading').classList.contains('done');
      if (!ready && performance.now() - begin < 20000) {
        window.setTimeout(waitTex, 250);
        return;
      }
      window.setTimeout(() => {
        // `scene` 在 Game 上是 private（生产不该暴露）；本钩子仅 DEV，用结构化断言取只读引用，
        // 避免为 QA 通道在 Game 上开 public 访问器（与 `#shot` 走 requestCapture 的口径一致）。
        const found: { img?: HTMLCanvasElement } = {};
        const scene = (game as unknown as { scene: { traverse(cb: (o: MeshLike) => void): void } }).scene;
        scene.traverse((o) => {
          if (found.img || o.name !== meshName) return;
          const mat = (Array.isArray(o.material) ? o.material[0] : o.material) as
            | { map?: { image?: unknown } }
            | undefined;
          const im = mat?.map?.image;
          if (im instanceof HTMLCanvasElement) found.img = im;
        });
        if (!found.img) return;
        post(meshName, found.img.toDataURL('image/png'));
        const ds = document.createElement('canvas');
        ds.width = 256;
        ds.height = 220;
        const cx = ds.getContext('2d');
        if (cx) {
          cx.imageSmoothingEnabled = true;
          cx.imageSmoothingQuality = 'high';
          cx.drawImage(found.img, 0, 0, 256, 220);
          post(`${meshName}_256x220`, ds.toDataURL('image/png'));
        }
      }, 1500);
    };
    window.setTimeout(waitTex, 250);
  }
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
