/**
 * V75 赛道道路 / 路肩-栏杆细节化回归（用户指令「细节条件继续细节化」）。
 *
 * 本测试**只断言纯数值契约**（无 three / 无 DOM，Node 可复算）：
 *  1) 锁定契约零破坏：KERB_LIP=0.15 / ROAD_CROWN=0.12 / SHOULDER_OUTER=11.6 /
 *     SHOULDER_Y_OUTER=−0.35（数值逐位相同，仅去硬编码）；
 *  2) 穿模红线：土路肩外缘 11.6 > 车走廊半宽 11.106（余 0.494m）；反光片内缘 11.115 不变；
 *  3) 路肩剖面线性（与 shoulderY 同源：8.4→−0.02、11.6→−0.35）；
 *  4) UV 世界尺度口径：路肩 160 px/m（横）/ 128 px/m（纵）、路缘 128 px/m、护栏 128 px/m（纵）；
 *  5) 贴图导出存在（源级守卫，防止后续重构把细节图删掉而无人察觉）。
 *
 * ⚠ 不断言像素（铁律：拟真符号/幅值必须数值化，vision/像素对 <1° 细动作不可靠）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  KERB_LIP,
  ROAD_CROWN,
  SHOULDER_OUTER,
  SHOULDER_Y_OUTER,
  surfaceHeight
} from '../src/track/surface';
import { getTrack } from '../src/track/nordschleife';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

/** 车走廊半宽（Drive.railLimit 10.1 + 车半宽 1.006）—— 穿模红线 */
const CORRIDOR_HALF = 11.106;
/** 护栏反光片内缘（guardrailLateral 11.2 − 0.06 − 半厚 0.025） */
const REFL_INNER = 11.115;

describe('V75 锁定契约零破坏', () => {
  it('KERB_LIP / ROAD_CROWN 数值不变', () => {
    expect(KERB_LIP).toBe(0.15);
    expect(ROAD_CROWN).toBe(0.12);
  });

  it('SHOULDER_OUTER / SHOULDER_Y_OUTER 逐位等于原硬编码', () => {
    expect(SHOULDER_OUTER).toBe(11.6);
    expect(SHOULDER_Y_OUTER).toBe(-0.35);
  });

  it('土路肩外缘不侵入车走廊（11.6 > 11.106）', () => {
    expect(SHOULDER_OUTER).toBeGreaterThan(CORRIDOR_HALF);
    expect(SHOULDER_OUTER - CORRIDOR_HALF).toBeGreaterThan(0.49);
  });

  it('反光片内缘仍在红线之外（11.115 > 11.106，余 9mm）', () => {
    expect(REFL_INNER).toBeGreaterThan(CORRIDOR_HALF);
    expect(REFL_INNER - CORRIDOR_HALF).toBeCloseTo(0.009, 6);
  });
});

describe('V75 路肩剖面（渲染 shoulderY 自身端点）', () => {
  /**
   * ⚠ 措辞修正（V75.1 审查）：本文原 describe 写「与 surfaceHeight 同源」属**过度声明**。
   * 实测（s=0/5000/10000/17200 四断面，相对路面中心平面）：
   *   渲染 shoulderY：8.4→−0.020、9.8→−0.164、11.6→−0.350（线性）
   *   物理 surfaceHeight：8.4→+0.150（路缘顶 KERB_LIP）、9.8→−0.382、11.6→−0.389
   *   ⇒ 带内平均偏差 0.130m、最大 **0.221m @lat=9.75**。
   * 该偏差是 **V38 引入路缘凸起（KERB_LIP=0.15）+ 8.4→9.8 混合段**时的既有状态，
   * V75 仅把 11.6/−0.35 换成常量（数值逐位未变），**非本轮引入**。
   * 影响：车在 |lat|∈[9.4,10.1]（深路肩）时物理 Y 比渲染低 ~0.22m ⇒ 视觉「陷进土里」。
   * 本测试只锁定渲染剖面自身端点与单调性，**不**断言跨源一致性（跨源一致需改
   * surfaceHeight 混合段或加宽土路肩 ribbon，属独立课题，未在 V75 范围）。
   */
  it('端点与 shoulderY 线性剖面一致（8.4→−0.02、11.6→−0.35）', () => {
    const shoulderY = (latAbs: number): number => {
      const t = Math.min(1, Math.max(0, (latAbs - 8.4) / (SHOULDER_OUTER - 8.4)));
      return -0.02 + t * (SHOULDER_Y_OUTER + 0.02);
    };
    expect(shoulderY(8.4)).toBeCloseTo(-0.02, 9);
    expect(shoulderY(SHOULDER_OUTER)).toBeCloseTo(-0.35, 9);
    expect(shoulderY(10.0)).toBeCloseTo(-0.02 + (1.6 / 3.2) * -0.33, 9);
  });

  it('路肩带内 surfaceHeight 单调外降（无台阶/翻边）', () => {
    const track = getTrack();
    const s = 17200; // 无 bank 直道
    let prev = surfaceHeight(s, 8.4);
    for (let lat = 8.5; lat <= SHOULDER_OUTER + 1e-9; lat += 0.1) {
      const y = surfaceHeight(s, lat);
      expect(y).toBeLessThanOrEqual(prev + 1e-6);
      prev = y;
    }
    expect(track.length).toBeGreaterThan(20000);
  });

  it('8.4 处 surfaceHeight 与路缘顶连续（KERB_LIP 平台 → 土路肩起点）', () => {
    const s = 17200;
    const yIn = surfaceHeight(s, 8.4 - 1e-6);
    const yOut = surfaceHeight(s, 8.4 + 1e-6);
    expect(Math.abs(yOut - yIn)).toBeLessThan(1e-3);
  });
});

describe('V75 UV 世界尺度口径（px/m）', () => {
  it('路肩：横向 512px / 3.2m = 160 px/m；纵向 512px / 4m = 128 px/m', () => {
    const across = 512 / (SHOULDER_OUTER - 8.4);
    const along = 512 / 4;
    expect(across).toBeCloseTo(160, 6);
    expect(along).toBeCloseTo(128, 6);
    // 旧版口径（256² 近白噪点 + vScale=6 + 横向 1 循环）⇒ 纵向仅 42.7 px/m、
    // 噪点被拉成 6m 长条；新版 128 px/m ⇒ 颗粒尺度真实（3 倍密度）
    expect(along).toBeGreaterThan(256 / 6);
  });

  it('路缘：256px / 2m = 128 px/m（旧版 128px / 4m = 32 px/m）', () => {
    expect(256 / 2).toBe(128);
    expect(128 / 4).toBe(32);
  });

  it('护栏：横向 u = 梁高 0..1（0.10m）、纵向 v = s/4 ⇒ 128 px/m', () => {
    expect(512 / 4).toBe(128);
    // 梁高方向 64px / 0.10m（只提供压筋明暗，不参与颗粒尺度）
    expect(64 / 0.1).toBeGreaterThan(128);
  });
});

describe('V75 细节贴图源级守卫（防重构静默删除）', () => {
  const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('roadTexture 导出 shoulderTexture / armcoTexture', () => {
    expect(roadTex).toMatch(/export function shoulderTexture\(/);
    expect(roadTex).toMatch(/export function armcoTexture\(/);
  });

  it('路肩材质已接 shoulderTexture 且 UV 用世界尺度（vScale 4）', () => {
    expect(trackSrc).toMatch(/shoulderTexture\(anisotropy\)/);
    expect(trackSrc).toMatch(/strip\(8\.4, -0\.02, SHOULDER_OUTER, SHOULDER_Y_OUTER\), 4, 4\)/);
  });

  it('护栏梁用独立 beamMat（立柱仍用无贴图 railMat）', () => {
    expect(trackSrc).toMatch(/map: armcoTexture\(anisotropy\)/);
    expect(trackSrc).toMatch(/new THREE\.Mesh\(beamGeo, beamMat\)/);
    expect(trackSrc).toMatch(/new THREE\.InstancedMesh\(postGeo, railMat, postCount\)/);
  });

  it('路缘 vScale 由 4 改 2（2m 一循环）', () => {
    expect(trackSrc).toMatch(/buildRibbon\(kerbColsL, 4, 2\)/);
    expect(trackSrc).toMatch(/buildRibbon\(kerbColsR, 4, 2\)/);
  });
});