/**
 * R9 · 壳轮挂载姿态守卫（「亮银圆筒 / 横躺轮」回归防护）。
 *
 * 背景（R9 真机定罪）：
 *   - `mountExternalWheel` 旧式 `desired = T(hubWorld) × S(scale)` 不含任何旋转 ⇒ 壳轮几何的
 *     轮轴（X）被钉在**世界 X 轴**；车只在初始朝向（车轴≈世界 X）时轮子正，驶入任意弯道后
 *     四轮横躺（s=18100 转储 wheel-fl 基向量 bx=(0.28,−0.879,−0.387)，而车轴 = pivot 基
 *     (−0.516,0,0.857)）。R6 隐藏程序化胎后暴露成「亮银圆筒」。
 *   - 修法：desired 乘 `spin.parent`（车轮 pivot）的世界旋转（车轴随车体/转向），再乘
 *     `R_z(π)` 抵消 R47 几何 `rotateY(π)`（净效应 = 原始 GLB 按车体姿态摆放，fl/rl 轮毂面
 *     朝车左、fr/rr 朝车右）。
 * 本测试：① 纯 three 构造多车体朝向/车身姿态/前轮转角，断言轮轴与 pivot 车轴共线、
 *          轮毂面朝各自车外、缩放 = manifest.scale；② 源码契约（desired 旋转 + spinWheels
 *          符号 `+ step`）。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const SCALE = 4.75;

type MountFn = typeof import('../src/model/external/ExternalShell').mountExternalWheel;
let mountExternalWheel: MountFn;

beforeAll(async () => {
  const g = globalThis as { window?: unknown };
  if (!g.window) g.window = { location: { hash: '' } };
  ({ mountExternalWheel } = await import('../src/model/external/ExternalShell'));
});

interface Rig {
  scene: THREE.Scene;
  shellRoot: THREE.Group;
  pivot: THREE.Group;
  spin: THREE.Group;
  mesh: THREE.Mesh;
  hubModel: [number, number, number];
}

/** 车体 Group（yaw）→ pivot（车身姿态 + steer）→ spin（自转角）→ 壳轮 mesh */
function makeRig(yaw: number, pitch: number, steer: number, roll: number, spinX: number): Rig {
  const scene = new THREE.Scene();
  const car = new THREE.Group();
  car.rotation.y = yaw; // 车体航向（任意）
  scene.add(car);
  const pivot = new THREE.Group();
  pivot.rotation.set(-pitch, steer, -roll, 'XYZ');
  car.add(pivot);
  const spin = new THREE.Group();
  spin.rotation.x = spinX;
  pivot.add(spin);
  const shellRoot = new THREE.Group();
  shellRoot.position.set(1173.9, 208.1, -1447.4);
  shellRoot.rotation.y = yaw;
  scene.add(shellRoot);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.18, 0.18), new THREE.MeshBasicMaterial());
  const hubModel: [number, number, number] = [0.8, 0.3, 1.2];
  scene.updateMatrixWorld(true);
  return { scene, shellRoot, pivot, spin, mesh, hubModel };
}

describe('R9 · 壳轮挂载姿态（轮轴随车体）', () => {
  it('任意车体航向/姿态/前轮转角：轮轴与 pivot 车轴共线（旧实现仅在 yaw≈0/π 成立）', () => {
    const cases: Array<[number, number, number, number, number]> = [
      [0, 0, 0, 0, 0],
      [Math.PI / 2, 0, 0, 0, -1.547],
      [Math.PI / 4, 0.011, 0.3, -0.02, 2.1],
      [1.029 + Math.PI, 0.018, 0, -0.336, -0.8],
      [4.2, -0.02, -0.5, 0.03, 0.4],
      [5.6, 0.01, 0.12, 0, 3.0]
    ];
    for (const [yaw, pitch, steer, roll, spinX] of cases) {
      const { scene, shellRoot, pivot, spin, mesh, hubModel } = makeRig(yaw, pitch, steer, roll, spinX);
      mountExternalWheel(shellRoot, hubModel, spin, mesh, SCALE);
      scene.updateMatrixWorld(true);
      const pivotX = new THREE.Vector3(1, 0, 0).transformDirection(pivot.matrixWorld).normalize();
      // 几何轮轴 = 局部 X（R47 的 rotateY(π) 不改变 X 轴）
      const wheelX = new THREE.Vector3(1, 0, 0).transformDirection(mesh.matrixWorld).normalize();
      expect(Math.abs(wheelX.dot(pivotX))).toBeGreaterThan(0.9999);
      // 缩放 = manifest.scale（三轴）
      const e = mesh.matrixWorld.elements;
      expect(Math.hypot(e[0], e[1], e[2])).toBeCloseTo(SCALE, 5);
      expect(Math.hypot(e[4], e[5], e[6])).toBeCloseTo(SCALE, 5);
      expect(Math.hypot(e[8], e[9], e[10])).toBeCloseTo(SCALE, 5);
    }
  });

  it('轮毂正面朝各自车外：fl/rl（wheel-l，R47 后正面 −x）→ 车左 +pivotX；fr/rr（wheel-r → +x）→ 车右 −pivotX', () => {
    for (const yaw of [0.3, 1.029 + Math.PI, 3.9]) {
      const { scene, shellRoot, pivot, spin, mesh, hubModel } = makeRig(yaw, 0.01, 0.2, -0.01, -0.9);
      mountExternalWheel(shellRoot, hubModel, spin, mesh, SCALE);
      scene.updateMatrixWorld(true);
      const pivotX = new THREE.Vector3(1, 0, 0).transformDirection(pivot.matrixWorld).normalize();
      // 左轮（wheel-l：原正面 +x，经 R47 rotateY(π) 变 −x）
      const leftFace = new THREE.Vector3(-1, 0, 0).transformDirection(mesh.matrixWorld).normalize();
      expect(leftFace.dot(pivotX)).toBeGreaterThan(0.9999);
      // 右轮（wheel-r：原正面 −x，经 R47 变 +x）
      const rightFace = new THREE.Vector3(1, 0, 0).transformDirection(mesh.matrixWorld).normalize();
      expect(rightFace.dot(pivotX)).toBeLessThan(-0.9999);
    }
  });

  it('自转轴绕车轴：spin.rotation.x 变化只让轮子绕车轴滚动（轮轴方向恒不变）', () => {
    const { scene, shellRoot, pivot, spin, mesh, hubModel } = makeRig(2.0, 0, 0, 0, 0);
    mountExternalWheel(shellRoot, hubModel, spin, mesh, SCALE);
    scene.updateMatrixWorld(true);
    const axis0 = new THREE.Vector3(1, 0, 0).transformDirection(mesh.matrixWorld).normalize();
    spin.rotation.x = 1.1;
    scene.updateMatrixWorld(true);
    const axis1 = new THREE.Vector3(1, 0, 0).transformDirection(mesh.matrixWorld).normalize();
    expect(axis0.dot(axis1)).toBeGreaterThan(0.9999);
    const pivotX = new THREE.Vector3(1, 0, 0).transformDirection(pivot.matrixWorld).normalize();
    expect(Math.abs(axis1.dot(pivotX))).toBeGreaterThan(0.9999);
  });

  it('源码契约：desired 含 pivot 世界旋转 + R_z(π)；spinWheels 前进符号 +step；R47 仍在', () => {
    const ext = readFileSync(resolve(ROOT, 'src/model/external/ExternalShell.ts'), 'utf8');
    expect(ext).toMatch(/extractRotation\(spin\.parent!\.matrixWorld\)/);
    expect(ext).toMatch(/makeRotationZ\(Math\.PI\)/);
    expect(ext).toMatch(/mesh\.geometry\.rotateY\(Math\.PI\)/);
    const adapter = readFileSync(resolve(ROOT, 'src/model/V800Adapter.ts'), 'utf8');
    expect(adapter).toMatch(/const next = w\.spin\.rotation\.x \+ step;/);
  });
});
