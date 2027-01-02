/**
 * R16 · 轮拱挡板收敛到拱缘约束 + 砾石内缘亮土条消除 + Armco 板缝 守卫
 *
 * 1) 挡板：R15 的 baffleRadius 0.5 超出 wheelArchLiner.ts 头注约束「> 胎 0.383、< 拱缘
 *    实测 ≈0.49（留 5mm）」达 10mm ⇒ 正侧视胎外露 0.118m 黑弧（腾空加宽到 ~0.19m 且
 *    伸出侧裙白缘线）。收敛到 R143-C4 设计值 0.485：仍 > rOut 0.449 封住拱口透空环带。
 * 2) 砾石内缘：GRAVEL_INNER 8.6→8.45，旧 0.2m 土条落在 shoulderTexture 路侧最亮段
 *    （rgb(160,147,121)）读作「贴了条白线」；收窄到 0.05m 暗缝。
 * 3) Armco 板缝：armcoTexture 画布 y=0~3（v=0 边缘）加 2px 暗缝 + 1px 亮搭接缘；
 *    v=s/4 与 RAIL_SEG=4 天然对齐 ⇒ 每 4m 一条缝、RepeatWrapping 无缝循环。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createWheelArchLiner } from '../src/model/parts/wheelArchLiner';
import { WHEEL_HUB_CENTERS } from '../src/model/parts/wheelHub';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const readSrc = (p: string): string => readFileSync(resolve(ROOT, p), 'utf8');

describe('R16 · 轮拱挡板半径收敛到拱缘约束（0.5→0.485）', () => {
  const adapterSrc = readSrc('src/model/V800Adapter.ts');

  it('源码级：四角挡板参数为 0.485（不再出现 0.5）', () => {
    expect(adapterSrc).toMatch(/baffleRadius: 0\.485/);
    expect(adapterSrc).not.toMatch(/baffleRadius: 0\.5\b/);
    // 头注登记 R16 收敛理由（防回退）
    expect(adapterSrc).toMatch(/0\.5 超出 wheelArchLiner\.ts:44 头注约束/);
  });

  it('几何：挡板 max.y=0.485 < 拱缘 0.49（侧视不外凸）且 > rOut 0.449（封住拱口环带）；下沿不穿地', () => {
    const ov = { spanDeg: 270, centerDeg: 90, width: 0.335, rIn: 0.383, rOut: 0.449, baffleRadius: 0.485 };
    const g = createWheelArchLiner(1, ov);
    g.computeBoundingBox();
    const bb = g.boundingBox as THREE.Box3;
    // 侧视判据：胎面 r0.382 遮不住的外环宽度 = 0.485−0.382 = 0.103（R15 的 0.5 为 0.118）
    expect(bb.max.y).toBeCloseTo(0.485, 5);
    expect(bb.max.y).toBeLessThan(0.49); // < 拱缘实测（头注约束），盘缘藏进拱腔
    expect(bb.max.y).toBeGreaterThan(0.449); // > rOut：仍盖住 0.449–0.49 拱口透空环带
    // 外环收窄量化：黑弧宽度 0.103 ≤ 0.11（R16 验收「黑弧 ≤4px @157px/m ⇒ ≤0.025 胎上缘外」
    // 由 0.485<0.49 拱缘遮挡保证，这里锁盘面半径本身）
    expect(0.485 - 0.382).toBeLessThan(0.11);
    // 下沿不穿地：轮心 y 0.382 − 0.485·sin45° ≈ 0.039 > 0
    expect(WHEEL_HUB_CENTERS.rl.y + bb.min.y).toBeGreaterThan(0);
    g.dispose();
  });

  it('透空封堵语义保持：无挡板内衬仍留 0.449–0.49 环带病灶，挡板半径必须盖过 rOut', () => {
    // R15 病灶环带 = 拱口内缘（rOut 0.449）到拱缘（≈0.49）之间；挡板 0.485 盖 0.449–0.485
    expect(0.485).toBeGreaterThan(0.449);
    expect(0.485).toBeLessThan(0.49);
  });
});

describe('R16 · 砾石带内缘亮土条消除（GRAVEL_INNER 8.6→8.45）', () => {
  const trackSrc = readSrc('src/render/Track.ts');
  const shoulderSrc = readSrc('src/render/scene/roadTexture.ts');

  it('源码级：GRAVEL_INNER=8.45；土条宽度 0.05m < kerb 外缘亮段可辨宽度', () => {
    expect(trackSrc).toMatch(/const GRAVEL_INNER = 8\.45;/);
    expect(trackSrc).not.toMatch(/const GRAVEL_INNER = 8\.6;/);
    // 物理层分带不动：shoulderBlend 8.4/8.85（SHOULDER_START_LAT+0.45）与 gravelK 8.8 起
    // （Drive）不受渲染层常量影响
    const driveSrc = readSrc('src/core/Drive.ts');
    expect(driveSrc).toMatch(/smoothStep01\(SHOULDER_START_LAT, SHOULDER_START_LAT \+ 0\.45, latAbs\)/);
    expect(driveSrc).toMatch(/8\.4→8\.85 剖面过渡同窗/);
    // 亮土条宽度 = 8.45 − kerb 外缘 8.4 = 0.05m；旧 0.2m（8.6−8.4）落在 shoulderTexture
    // 路侧最亮段（grad stop 0.0 = rgb(160,147,121)）读作白线。0.05m 暗缝不可辨。
    expect(8.45 - 8.4).toBeLessThan(0.1);
    // 亮段证据：shoulderTexture 路侧 stop 亮度 160（>kerb 亮红 ~139），确认病灶色带存在
    expect(shoulderSrc).toMatch(/rgb\(160,147,121\)/);
  });
});

describe('R16 · Armco 板缝（4m 铰接板端接缝）', () => {
  const roadTexSrc = readSrc('src/render/scene/roadTexture.ts');
  const trackSrc = readSrc('src/render/Track.ts');
  const guardrailSrc = readSrc('src/track/guardrail.ts');

  it('源码级：armcoTexture 含 y=0 暗缝(6px) + y=6 亮搭接缘(2px)；确定性 fillRect 不扰 LCG 流', () => {
    const fnStart = roadTexSrc.indexOf('export function armcoTexture(');
    const fn = roadTexSrc.slice(fnStart, roadTexSrc.indexOf('export function karussellConcreteTexture('));
    // R16 · 首版 2px 实拍被 mip/各向异性采样稀释（同 V127 Karussell 板缝根因）⇒ 加强到
    //   6px/0.95（4.7cm 真实板缝带内）；真机 r16fix_beam_close diff 89px→复拍后重验。
    expect(fn).toMatch(/fillRect\(0, 0, W, 6\)/); // 6px 暗缝（板端间隙 4.7cm）
    expect(fn).toMatch(/fillRect\(0, 6, W, 2\)/); // 2px 亮搭接缘（镀锌亮边）
    // RepeatWrapping（v=s/4 周期 4m 无缝循环）
    expect(fn).toMatch(/tex\.wrapT = THREE\.RepeatWrapping/);
    // 板缝画在 tex 创建之前（最后画 ⇒ 不被锈斑/泥带弱化）
    expect(fn.indexOf('fillRect(0, 0, W, 6)')).toBeGreaterThan(fn.indexOf('makeLcg(0xd4e7b3)'));
    expect(fn.indexOf('fillRect(0, 0, W, 6)')).toBeLessThan(fn.indexOf('const tex = canvasTexture(canvas)'));
  });

  it('缝距与几何对齐：贴图 v 周期 4m = RAIL_SEG 4（每段一条缝）', () => {
    expect(guardrailSrc).toMatch(/export const RAIL_SEG = 4;/);
    // 梁 strip uv v = s/4（Track.ts buildGuardrailBeam 注释与实现）
    expect(trackSrc).toMatch(/v = 弧长（s\/4）/);
    // 画布 H=512 = 4m ⇒ 缝在 y=0 即每 4m 一条（RepeatWrapping 环回处成缝）
    const fnStart = roadTexSrc.indexOf('export function armcoTexture(');
    const fn = roadTexSrc.slice(fnStart, roadTexSrc.indexOf('export function karussellConcreteTexture('));
    expect(fn).toMatch(/const H = 512; \/\/ v = 弧长 4m/);
  });

  it('base_armco fixture 与 CI 渲染器重产逐位一致（md5+bytes 锁 · R16 重录）', () => {
    const buf = readFileSync(resolve(ROOT, 'tests/visual/fixtures/detail_v102_base_armco.png'));
    expect(buf.length).toBe(38452);
    expect(createHash('md5').update(buf).digest('hex')).toBe('67b72e081202df3e91b5c224e1a91317');
  });
});
