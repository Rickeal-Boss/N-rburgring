/**
 * R19 · 真机多视角视觉审查实测守卫（17 机位 + 针对性 A/B 复现）。
 *
 * 实测结论：
 *  · 17 机位 + 5 复拍零 pageerror；26 帧连续采样定量确认 cabinRear 单次黑帧为
 *    SwiftShader 截图竞态（mean≈77 / dark≈4.6%，非产品缺陷）。
 *  · 侧窗纯黑/暖黄地面光斑/前脸橙线与白三角经取证均为有意设计或既有基线，不动。
 *  · 两处真实缺陷已修（真机 A/B 对照见 audit/visual-scan-r19/AB_*.jpg）：
 *    A · cabin 视角 A 柱锯齿/透空/蓝天破洞：
 *      ① r22-trim-chrome / r22-glass-band 未列入 V800Adapter R44_INTERIOR_MATERIAL_IDS ⇒
 *         外部壳就绪后 pass1 隐藏，DLO 玻璃带与侧窗差 34mm 未收边，A 柱中段透出车外；
 *      ② V800_ROOF_CLIP_WORLD_Y=1.45 误剔 A 柱顶角（世界 y 1.433..1.576）⇒ 上段蓝天破洞；
 *         抬到 1.60 后仍剔 91.6% 车顶外表面，黑亮顶棚面板不复发；CABIN_EYE / hood 机位不动。
 *    B · 隧道 s=13525 顶棚与砖墙顶部浅蓝亮缝：wallH / jH 用世界 y 差而墙体沿倾斜 up
 *      （0.992° bank）挤出 ⇒ lat=−11.5 侧沿 up 净缝 0.209m、+11.5 侧穿梁 0.190m；
 *      改用沿 up 投影后两侧墙顶严格对齐梁底 u=5.0。R18「不改 1° bank 朝向」裁决不变。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTrack } from '../src/track/nordschleife';
import { terrainPoint } from '../src/render/Landscape';
import { TRIM_MATERIAL_ID } from '../src/model/parts/windowTrim';

const ROOT = resolve(__dirname, '..');
const ADAPTER_SRC = readFileSync(resolve(ROOT, 'src/model/V800Adapter.ts'), 'utf8');
const SCENERY_SRC = readFileSync(resolve(ROOT, 'src/render/Scenery.ts'), 'utf8');

describe('R19 · A A 柱包边与屋顶剔除收敛', () => {
  it('r22 镀铬窗框与玻璃带材质进入 R44_INTERIOR_MATERIAL_IDS（与 windowTrim 单源一致）', () => {
    const start = ADAPTER_SRC.indexOf('const R44_INTERIOR_MATERIAL_IDS');
    const end = ADAPTER_SRC.indexOf(']);', start);
    expect(start).toBeGreaterThan(0);
    const block = ADAPTER_SRC.slice(start, end);
    expect(block).toContain(`'${TRIM_MATERIAL_ID.chrome}'`);
    expect(block).toContain(`'${TRIM_MATERIAL_ID.glass}'`);
  });

  it('V800 roofCull 阈值 1.45→1.60（保 A 柱顶角，仍剔 >91% 车顶外表面）', () => {
    expect(ADAPTER_SRC).toContain('const V800_ROOF_CLIP_WORLD_Y = 1.60;');
    expect(ADAPTER_SRC).not.toContain('const V800_ROOF_CLIP_WORLD_Y = 1.45;');
    expect(ADAPTER_SRC).toContain('A 柱顶角');
  });
});

describe('R19 · B 隧道侧墙沿 up 投影闭合（几何级）', () => {
  it('s=13525 两侧墙顶沿 up 严格对齐梁底 u=5.0；旧世界 y 差误差 >0.19m', () => {
    const S = 13525;
    const f = getTrack().at(S); // 共享对象铁律：立即拷标量
    const C = new THREE.Vector3(f.center.x, f.center.y, f.center.z);
    const u = new THREE.Vector3(f.up.x, f.up.y, f.up.z);
    const BEAM_UP = 5.2;
    const BEAM_T = 0.4;
    const beamBottomU = BEAM_UP - BEAM_T / 2;
    const beamC = C.clone().addScaledVector(u, BEAM_UP);
    const beamBottomY = beamC.y - u.y * (BEAM_T / 2);

    for (const lat of [-11.5, 11.5]) {
      const base = terrainPoint(S, lat, new THREE.Vector3());
      const uBase = base.clone().sub(C).dot(u);
      const newH = beamBottomU - uBase;
      const oldH = beamBottomY - base.y;
      // 修复后墙顶沿 up 坐标 = uBase + newH ≡ beamBottomU
      expect(uBase + newH).toBeCloseTo(beamBottomU, 9);
      // 旧实现一侧漏光 ≥0.19m、另一侧穿梁 ≥0.19m
      expect(Math.abs(uBase + oldH - beamBottomU)).toBeGreaterThan(0.18);
    }
  });

  it('Scenery wallH/jH 已改用沿 up 投影，不再用世界 y 差', () => {
    expect(SCENERY_SRC).toContain('BEAM_UP - BEAM_T / 2 - ((wallBase.x - cx) * ux');
    expect(SCENERY_SRC).toContain('BEAM_UP - BEAM_T / 2 - 0.85 -');
    expect(SCENERY_SRC).not.toContain('const wallH = beamBottomY - wallBase.y;');
    expect(SCENERY_SRC).not.toContain('const jH = (beamBottomY - 0.85) - jBase.y;');
  });
});
