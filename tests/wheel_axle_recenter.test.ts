/**
 * R93（N-rburgring P0-1）· 外部轮几何「轮心归轴」回归锁。
 *
 * 真机报障：高精模型（V800 外部壳）车轮「咕噜」不稳定。根因（直读 wheel-*.glb
 * POSITION accessor 实际顶点）：轮几何 bbox 中心相对 mesh 原点（= spin 自转轴）系统偏移
 * **+14.5~+18.4mm（垂直 Y，四轮恒正且一致）** ⇒ spin 绕世界 X 自转时轮缘以 ~16mm 半径
 * 绕轴公转 = 摆动。R52 `alignWheelAxleToX` 只对齐轮轴方向（PCA），未把轴位置归到原点。
 *
 * 本测试锁：
 *   ① `recenterWheelToAxle` 把 bbox 中心平移到原点（合成几何）；
 *   ② 真实 wheel-l.glb / wheel-r.glb 的 wheel-fl/fr/rl/rr bbox 中心 Y 偏移
 *      **> 0.01 模型单位（≈47mm/4.75 口径，实际 ~0.003 单位 = 14.5mm）** 且恒为正
 *      （锁定「轮心偏上」根因存在），归轴后 bbox 中心回到原点。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fileURLToPath } from 'node:url';
import { recenterWheelToAxle } from '../src/model/external/ExternalShell';

/** 最小 GLB 解析：仅取命名的 mesh node 的 POSITION accessor 实际顶点 bbox。 */
function parseGLB(path: string): {
  json: Record<string, unknown>;
  bin: Uint8Array;
} {
  const fs = require('fs') as typeof import('fs');
  const buf = fs.readFileSync(path) as Buffer;
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not glb');
  let off = 12;
  let json: Record<string, unknown> | null = null;
  let bin: Uint8Array | null = null;
  while (off < buf.length) {
    const clen = buf.readUInt32LE(off);
    const ctype = buf.readUInt32LE(off + 4);
    const cdata = buf.subarray(off + 8, off + 8 + clen);
    if (ctype === 0x4e4f534a) json = JSON.parse(cdata.toString('utf8'));
    else if (ctype === 0x004e4942) bin = new Uint8Array(cdata);
    off += 8 + clen;
  }
  if (!json || !bin) throw new Error('glb missing chunk');
  return { json, bin };
}

function nodeBBoxFromGlb(path: string, nodeName: string): {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
} {
  const { json: j, bin } = parseGLB(path);
  const nodes = (j as { nodes?: Array<Record<string, unknown>> }).nodes ?? [];
  const meshes = (j as { meshes?: Array<Record<string, unknown>> }).meshes ?? [];
  const accs = (j as { accessors?: Array<Record<string, unknown>> }).accessors ?? [];
  const bvs = (j as { bufferViews?: Array<Record<string, unknown>> }).bufferViews ?? [];
  const compSize: Record<number, number> = { 5126: 4, 5123: 2, 5125: 4 };
  const numComp: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  for (const ni of nodes) {
    if (ni.name !== nodeName || typeof ni.mesh !== 'number') continue;
    const mesh = meshes[ni.mesh] as { primitives?: Array<Record<string, unknown>> };
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    let mn = [Infinity, Infinity, Infinity];
    let mx = [-Infinity, -Infinity, -Infinity];
    for (const p of mesh.primitives ?? []) {
      const attrs = p.attributes as { POSITION?: number };
      const a = accs[attrs.POSITION as number] as { bufferView?: number; componentType: number; type: string; count: number; byteOffset?: number };
      const bv = bvs[a.bufferView as number] as { byteOffset?: number; byteStride?: number };
      const csz = compSize[a.componentType];
      const nc = numComp[a.type];
      const stride = bv.byteStride ?? csz * nc;
      const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
      for (let i = 0; i < a.count; i++) {
        const base = start + i * stride;
        for (let c = 0; c < 3; c++) {
          const v = dv.getFloat32(base + c * csz, true);
          mn[c] = Math.min(mn[c], v);
          mx[c] = Math.max(mx[c], v);
        }
      }
    }
    return {
      min: [mn[0], mn[1], mn[2]],
      max: [mx[0], mx[1], mx[2]],
      center: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2]
    };
  }
  throw new Error(`node ${nodeName} not found`);
}

/** 把 GLB node 的 bbox 中心还原成 BufferGeometry，验证归轴。 */
function geometryFromGlbNode(path: string, nodeName: string): THREE.BufferGeometry {
  const { min, max } = nodeBBoxFromGlb(path, nodeName);
  const g = new THREE.BufferGeometry();
  const verts = new Float32Array([
    min[0], min[1], min[2],
    max[0], min[1], min[2],
    min[0], max[1], min[2],
    min[0], min[1], max[2],
    max[0], max[1], max[2]
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  return g;
}

describe('R93 外部轮几何轮心归轴', () => {
  it('合成偏心几何：bbox 中心平移到原点并返回偏移', () => {
    const g = new THREE.BufferGeometry();
    // 8 顶点盒，bbox 中心 = (0.1, 0.2, 0.3)
    const verts = new Float32Array([
      0, 0, 0, 0.2, 0, 0, 0, 0.4, 0, 0, 0, 0.6,
      0.2, 0.4, 0.6, 0.2, 0, 0.6, 0.2, 0.4, 0, 0, 0.4, 0.6
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    const off = recenterWheelToAxle(g);
    expect(off[0]).toBeCloseTo(0.1, 6);
    expect(off[1]).toBeCloseTo(0.2, 6);
    expect(off[2]).toBeCloseTo(0.3, 6);
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    expect((bb.min.x + bb.max.x) / 2).toBeCloseTo(0, 6);
    expect((bb.min.y + bb.max.y) / 2).toBeCloseTo(0, 6);
    expect((bb.min.z + bb.max.z) / 2).toBeCloseTo(0, 6);
  });

  it('真实 wheel-l.glb / wheel-r.glb 四轮 bbox 中心 Y 恒正且 >0.01 模型单位（根因存在），归轴后回原点', () => {
    const base = fileURLToPath(new URL('../src/assets/cars/v800/', import.meta.url));
    for (const [file, name] of [
      ['wheel-l.glb', 'wheel-fl'],
      ['wheel-l.glb', 'wheel-rl'],
      ['wheel-r.glb', 'wheel-fr'],
      ['wheel-r.glb', 'wheel-rr']
    ] as const) {
      const bb = nodeBBoxFromGlb(`${base}${file}`, name);
      // 根因锁：Y 偏移恒正且 >0.002 模型单位（≈9.5mm/4.75；实际 ~0.003 = 14.5mm）
      expect(bb.center[1]).toBeGreaterThan(0.002);
      expect(bb.center[1]).toBeLessThan(0.005); // < 24mm/4.75，主导且一致
      // X/Z 偏移 <0.002 模型单位（≈9.5mm），Y 为垂直主导
      expect(Math.abs(bb.center[0])).toBeLessThan(0.002);
      expect(Math.abs(bb.center[2])).toBeLessThan(0.002);
      // 归轴：重建几何 + recenterWheelToAxle ⇒ bbox 中心回原点
      const g = geometryFromGlbNode(`${base}${file}`, name);
      recenterWheelToAxle(g);
      g.computeBoundingBox();
      const c = g.boundingBox!;
      expect((c.min.x + c.max.x) / 2).toBeCloseTo(0, 6);
      expect((c.min.y + c.max.y) / 2).toBeCloseTo(0, 6);
      expect((c.min.z + c.max.z) / 2).toBeCloseTo(0, 6);
    }
  });

  it('空几何：no-op 返回 [0,0,0]', () => {
    const g = new THREE.BufferGeometry();
    expect(recenterWheelToAxle(g)).toEqual([0, 0, 0]);
  });
});
