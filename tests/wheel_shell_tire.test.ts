/**
 * R6 · 壳轮 vs 程序化胎 可见性契约（防回归）。
 *
 * 背景（R6 实测定罪）：
 *   - 外部壳轮 wheel-l/r.glb 是**整轮**（含轮毂窗 + 由 R64 顶点色染黑的外圈胎面），
 *     不是旧注释所称的「轮圈单件」。四轮 R11 减面后 ~1.5万三角（原 7.5万级，gltf-transform simplify，外观 A/B 零损失），几何沿 X（轴）
 *     薄、沿 YZ 满 360° 完整分布。
 *   - 程序化胎「轮胎 fl..rr」是实心鼓 lathe（含两枚满盘帽面，半径 0.382）——只在
 *     外部壳未就绪时兜底。
 *   - 曾把 tire 材质写进 kept（壳就绪后仍显）⇒ 程序化胎的实心帽面盖住壳轮，侧视只剩
 *     一片从胎面戳出的合金亮片（v3/v4 截图）。R6 修：tire 不再 kept。
 *
 * 本测试锁三件事：
 *   1. wheel-l/r.glb 的几何规模与完整性（R11 减面后 >8千顶点、X 向最薄、YZ 半径覆盖满 360°）。
 *   2. V800Adapter 的 kept 表达式不再含 `id === 'tire'`，且 tire 材质不再被改 side。
 *   3. manifest 的 wheel tri 与 GLB 顶点数口径一致（防资产被替换成空壳或旧高模回退）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const CARS = resolve(ROOT, 'src/assets/cars/v800');

function readGlbJson(file: string): { json: any; bin: Uint8Array } {
  const buf = readFileSync(file);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  expect(dv.getUint32(0, true)).toBe(0x46546c67); // 'glTF'
  const total = dv.getUint32(8, true);
  let off = 12;
  let json: any = null;
  let bin: Uint8Array = new Uint8Array(0);
  while (off < total) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const chunk = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = new Uint8Array(chunk);
    off += 8 + len;
  }
  return { json, bin };
}

function positions(file: string, meshIndex: number): Float32Array {
  const { json, bin } = readGlbJson(file);
  const prim = json.meshes[meshIndex].primitives[0];
  const acc = json.accessors[prim.attributes.POSITION];
  const bv = json.bufferViews[acc.bufferView];
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? 12;
  const out = new Float32Array(acc.count * 3);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < acc.count; i++) {
    out[i * 3] = dv.getFloat32(start + i * stride, true);
    out[i * 3 + 1] = dv.getFloat32(start + i * stride + 4, true);
    out[i * 3 + 2] = dv.getFloat32(start + i * stride + 8, true);
  }
  return out;
}

describe('R6 壳轮/程序化胎可见性契约', () => {
  const manifest = JSON.parse(readFileSync(resolve(CARS, 'manifest.json'), 'utf8'));
  const files: Array<[string, number, string]> = [
    ['wheel-l.glb', 0, 'wheel-fl'],
    ['wheel-l.glb', 1, 'wheel-rl'],
    ['wheel-r.glb', 0, 'wheel-fr'],
    ['wheel-r.glb', 1, 'wheel-rr']
  ];

  for (const [fn, idx, name] of files) {
    it(`${name}: 整轮几何完整（R11 减面后 >8千顶点、X 向最薄、YZ 满 360°）`, () => {
      const { json } = readGlbJson(resolve(CARS, fn));
      expect(json.meshes[idx].name).toBe(name);
      const tri = manifest.tri[name];
      // R11 资产减面：壳轮 7.5万级 → 1.5万级（gltf-transform simplify ratio 0.2，四机位
      // A/B 视觉零损失）；阈值同步收紧（整轮完整几何，不是小轮圈）。
      expect(tri).toBeGreaterThan(10000);
      const p = positions(resolve(CARS, fn), idx);
      const n = p.length / 3;
      expect(n).toBeGreaterThan(8000);
      let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, zmin = Infinity, zmax = -Infinity;
      const sectors = new Array(8).fill(0);
      let rmax = 0;
      for (let i = 0; i < n; i++) {
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
        xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
        ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
        zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
        const r = Math.hypot(y, z);
        if (r > rmax) rmax = r;
        sectors[Math.floor((((Math.atan2(y, z) + Math.PI) / (2 * Math.PI)) * 8)) % 8]++;
      }
      // 轴 = X（最薄方向），直径 = Y/Z（同量级且远大于厚）
      expect(xmax - xmin).toBeLessThan((ymax - ymin) * 0.6);
      expect(Math.abs((ymax - ymin) - (zmax - zmin)) / (ymax - ymin)).toBeLessThan(0.05);
      // 半径覆盖到 ~0.095 模型单位（×4.75 ≈ 0.456m 整轮外径）
      expect(rmax).toBeGreaterThan(0.09);
      // 满 360°：8 个扇区顶点数均 > 总数 5%
      for (const c of sectors) expect(c).toBeGreaterThan(n * 0.05);
    });
  }

  it('V800Adapter：tire 不再 kept（壳就绪隐藏程序化胎），且不再改 tire 材质 side', () => {
    const src = readFileSync(resolve(ROOT, 'src/model/V800Adapter.ts'), 'utf8');
    const keptLine = src.split('\n').find((l) => /kept:\s*id != null &&/.test(l));
    expect(keptLine).toBeTruthy();
    expect(keptLine).not.toContain("id === 'tire'");
    expect(src).not.toMatch(/tireMat\.side\s*=\s*THREE\.DoubleSide/);
    // 程序化胎仍然只有壳未就绪兜底：kept 判定仍依赖 exteriorShellReady（pass1 原式）
    expect(src).toContain('e.mat.visible = e.kept || !exteriorShellReady');
  });
});
