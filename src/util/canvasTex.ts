/** Canvas 2D 贴图生成工具（全部资产程序化生成，零外部图片） */
import * as THREE from 'three';
import { makeLcg } from './math';

export function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

/**
 * 沥青噪点：随机灰点。
 *
 * ⚠ V112 · **必须确定性**（像素守卫的前置条件）：原实现用 `Math.random()` 逐点取色/取位置，
 *   于是同一张贴图**每次页面加载都不同**（跨页逐像素 mean≈1.55 的噪声底，比「真回退」信号
 *   mean 2.03 只低 25%）⇒ 任何「运行时贴图 vs 入库基准」的守卫都必然假红，调阈值则同时吃掉
 *   判别力（这是 `tools/visual/road_lock.mjs` 首轮端到端实测到的，不是推测）。
 *   改用固定种子的 LCG：图案统计特性不变（同色域/同粒径/同密度），但**逐位可复现**。
 *   影响面：仅 `roadTexture()`（沥青 90000 点）与 `karussellConcreteTexture()`（9000 点）——
 *   7 张锐缘 fixture（kerb/shoulder/armco）走各自的 `makeLcg`，md5 不受影响（已实测）。
 */
export function paintNoise(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  count: number,
  alpha: number
): void {
  const rng = makeLcg(0x4a17c3); // 固定种子（与任何既有 LCG 种子不撞）
  for (let i = 0; i < count; i++) {
    const g = Math.floor(rng() * 255);
    ctx.fillStyle = `rgba(${g},${g},${g},${(alpha * rng()).toFixed(3)})`;
    const size = rng() * 2 + 0.5;
    ctx.fillRect(rng() * w, rng() * h, size, size);
  }
}

export function canvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 发光文字贴图（车标/标牌通用） */
export function textTexture(
  lines: string[],
  bg: string,
  fg: string,
  width = 512,
  height = 256
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, width - 28, height - 28);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.floor(height / (lines.length + 1.2))}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  lines.forEach((line, i) => {
    ctx.fillText(line, width / 2, (height / (lines.length + 1)) * (i + 1));
  });
  return canvasTexture(canvas);
}
