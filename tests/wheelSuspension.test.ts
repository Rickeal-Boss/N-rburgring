/**
 * wheelSuspension.test.ts —— V85 车辆轮毂枢轴检查（C2 · B-1 后轮银色板状物翻出）
 *
 * 只做纯几何/纯常量校验（零渲染/零 DOM/零网格）：
 *  B-1 判据（防盘体外凸）：
 *    · createWheelHub(side) 后轮 side=±1 时 group.rotation.y === ±π/2（局部 +Z 车外侧→世界 ±X）；
 *    · 制动盘（r22-hub-steel）z 中心/外缘 ≤ 胎外端面 z=0.1275（局部 & 世界双口径）；
 *    · WHEEL_HUB_CENTERS 后轮 side 映射 rl=+1 / rr=−1。
 *
 * ⚠ 结论（V85 预研复核，dev-physcar）：**非枢轴问题** —— 4 轮共用 buildBrakeDisc、
 *   前轮同逻辑也无翻出，盘体 z 中心 0.088 ≤ 0.1275 全程落在胎深内；「银色板状物」读感
 *   属资产/材质（透窗见金属灰盘），不是轮毂枢轴偏/朝向错。本文件为枢轴几何**回归护栏**
 *   （若未来改 wheelHub / V800Adapter 枢轴引入偏移，此断言即红）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWheelHub, WHEEL_HUB_CENTERS } from '../src/model/parts/wheelHub';

/** 胎外端面（wheelHub.ts 头注：z=+0.1275 = 胎宽 0.255 半宽，hub 与胎外端面齐平不外凸） */
const TIRE_OUTER_FACE_Z = 0.1275;
/** 制动盘材质 id（R36-B1 拆出 steel 档） */
const STEEL_ID = 'r22-hub-steel';

function findSteelDisc(group: THREE.Group): THREE.Mesh {
  let disc: THREE.Mesh | null = null;
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || disc) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const id = mats.find((mt) => (mt as THREE.Material)?.userData?.sculptMaterial?.id === STEEL_ID);
    if (id) disc = m;
  });
  expect(disc).not.toBeNull();
  return disc as THREE.Mesh;
}

describe('C2 · 车辆轮毂枢轴检查（B-1 后轮银色板状物翻出）', () => {
  it('createWheelHub 后轮 side=±1 朝向：group.rotation.y === ±π/2（局部 +Z→世界 ±X）', () => {
    expect(createWheelHub(1).rotation.y).toBeCloseTo(Math.PI / 2, 9);
    expect(createWheelHub(-1).rotation.y).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('制动盘局部 z 中心/外缘 ≤ 胎外端面 z=0.1275（防盘体外凸，本地系口径）', () => {
    for (const side of [1, -1] as const) {
      const g = createWheelHub(side);
      const disc = findSteelDisc(g);
      disc.geometry.computeBoundingBox();
      const bb = disc.geometry.boundingBox as THREE.Box3;
      // 盘体（buildBrakeDisc）z∈[0.088−0.007, 0.088+0.007]，必须 ≤ 胎外端面 0.1275
      expect(bb.min.z).toBeLessThanOrEqual(TIRE_OUTER_FACE_Z + 1e-9);
      expect(bb.max.z).toBeLessThanOrEqual(TIRE_OUTER_FACE_Z + 1e-9);
    }
  });

  it('制动盘世界位姿不凸出胎外端面（rl/rr 落位轮心后，车外侧 extent ≤ 胎外端面）', () => {
    for (const corner of ['rl', 'rr'] as const) {
      const c = WHEEL_HUB_CENTERS[corner];
      const g = createWheelHub(c.side);
      g.position.set(c.x, c.y, c.z); // 落位轮心（spin 原点=轮心）
      g.updateMatrixWorld(true);
      const disc = findSteelDisc(g);
      const bb = new THREE.Box3().setFromObject(disc);
      // 车外侧（outboard）：rl 在 +X（side=1）取 bb.max.x；rr 在 −X（side=−1）取 bb.min.x。
      // 胎外端面世界 x = 轮心 x ± 0.1275。盘外缘必须严格落在胎深内（不外凸）。
      if (c.side === 1) {
        expect(bb.max.x).toBeLessThanOrEqual(c.x + TIRE_OUTER_FACE_Z + 1e-9);
      } else {
        expect(bb.min.x).toBeGreaterThanOrEqual(c.x - TIRE_OUTER_FACE_Z - 1e-9);
      }
    }
  });

  it('WHEEL_HUB_CENTERS 后轮 side 映射：rl=+1 / rr=−1（V800Adapter :4290 同源）', () => {
    expect(WHEEL_HUB_CENTERS.fl.side).toBe(1);
    expect(WHEEL_HUB_CENTERS.fr.side).toBe(-1);
    expect(WHEEL_HUB_CENTERS.rl.side).toBe(1);
    expect(WHEEL_HUB_CENTERS.rr.side).toBe(-1);
  });

  it('制动盘 r 落在窗带区间（透窗必见，R34 黑洞假开口修复口径）', () => {
    for (const side of [1, -1] as const) {
      const g = createWheelHub(side);
      const disc = findSteelDisc(g);
      disc.geometry.computeBoundingBox();
      const bb = disc.geometry.boundingBox as THREE.Box3;
      // 盘半径 = 窗带中径 0.262：落在窗带 0.203–0.283 内 ⇒ 每个窗都透见盘体
      const r = Math.max(bb.max.x, bb.max.y);
      expect(r).toBeGreaterThan(0.203);
      expect(r).toBeLessThan(0.283);
    }
  });
});
