/**
 * V113 · 贴图导出工具（CI 渲染器专用）—— 为「入库 fixture 必须与 CI 渲染器同源」而建。
 *
 * 背景（V113 实测）：`detail_v102_base_kerb.png` 若用本机 Edge 的 `#texdump` 产出，
 *   CI 的 chromium 渲同一张 kerb canvas 会差一点点（D_v104 实测 `d104Max=0.0436 > 0.01`）
 *   —— 差异来自 canvas 2D 对 ellipse/stroke 的抗锯齿实现随 Skia 版本漂移。
 *   ⇒ **凡进入 D_v104 字节锁的 fixture，必须由与 CI 相同的渲染器产出**（本脚本就是那条通道）。
 *
 * 用法（在 visual job 里，dev server 已在 4173）：
 *   DUMP_TEX=kerb VISUAL_OUT=.qa/dump node tools/visual/dump_tex.mjs
 *   → 写 `${VISUAL_OUT}/<mesh>.png`（原尺寸 canvas）+ `${VISUAL_OUT}/dump_tex_metrics.json`
 *   产物随 `visual-qa-artifacts`（if: always()）上传，人工取回后提交为 fixture。
 *
 * 支持逗号分隔多个 mesh：`DUMP_TEX=kerb,shoulder,guardrail-beam`。
 * ⚠ 只导出 `material.map.image` 是 HTMLCanvasElement 的 mesh（与 `#texdump` 同口径）。
 */
import { resolve } from 'node:path';
import { loadEnv, launch, openGame, savePng, writeJson } from './lib/common.mjs';

const env = loadEnv();
const names = (process.env.DUMP_TEX ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (names.length === 0) {
  console.error('[dump_tex] 未设 DUMP_TEX（例：DUMP_TEX=kerb）');
  process.exit(2);
}

const browser = await launch(env);
const { page, errors } = await openGame(
  browser,
  env,
  'autostart&quality=low&gpufake=software&track=suedschleife&view=chase&s=2900&noprewarm'
);

const out = {};
for (const name of names) {
  // ⚠ playwright 的 page.evaluate 只接受**单个**参数（多值必须包对象，V108 CI 首验踩过）
  const r = await page.evaluate((meshName) => {
    const g = window.__game;
    const found = { img: null, material: null };
    g.scene.traverse((o) => {
      if (found.img || o.name !== meshName) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      const im = mat?.map?.image;
      if (im instanceof HTMLCanvasElement) {
        found.img = im;
        found.material = mat?.name || mat?.type || 'unknown';
      }
    });
    if (!found.img) return { ok: false, reason: `${meshName} 未命中或无 canvas map` };
    return {
      ok: true,
      material: found.material,
      size: [found.img.width, found.img.height],
      url: found.img.toDataURL('image/png')
    };
  }, name);

  if (!r.ok) {
    console.error(`[dump_tex] ${r.reason}`);
    out[name] = { ok: false, reason: r.reason };
    continue;
  }
  savePng(env.out, `${name}.png`, r.url);
  out[name] = { ok: true, material: r.material, size: r.size, file: `${name}.png` };
  console.log(`[dump_tex] ${name} → ${resolve(env.out, `${name}.png`)}（${r.size.join('×')}, ${r.material}）`);
}

writeJson(env.out, 'dump_tex_metrics.json', { ok: Object.values(out).every((v) => v.ok), dumped: out, errors });
await browser.close();
process.exit(Object.values(out).every((v) => v.ok) ? 0 : 1);
