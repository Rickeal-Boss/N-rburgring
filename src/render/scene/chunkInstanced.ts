import * as THREE from 'three';
import { getTrack } from '../../track/nordschleife';

/* ── R4 · InstancedMesh 按弧长分块（≈1.3km/块）──────────────────────────────
 * 整圈一个 InstancedMesh 的包围球覆盖 20.8km ⇒ 视锥剔除恒命中（实测每帧提交全部
 * 树 1672×2 + 940 干 + 灌木 500 + 草 3000，其中绝大多数在相机身后/雾外）。按实例中心
 * closestS 分桶为多个 InstancedMesh（共享 geometry/material）⇒ three 按块包围球剔除，
 * 每帧只画相机前后 1–2 块。矩阵/颜色逐实例原样复制 ⇒ 外观逐位不变。
 * 同一 helper 也被 Track（反光片 / 赛车线）复用。 */
export function chunkInstancedByArc(im: THREE.InstancedMesh, chunkMeters = 1300): THREE.InstancedMesh[] {
  const t = getTrack();
  const L = t.length;
  const K = Math.max(1, Math.ceil(L / chunkMeters));
  const buckets: number[][] = Array.from({ length: K }, () => []);
  const arr = im.instanceMatrix.array as Float32Array;
  const v = new THREE.Vector3();
  for (let i = 0; i < im.count; i++) {
    v.set(arr[i * 16 + 12], arr[i * 16 + 13], arr[i * 16 + 14]);
    let s = t.closestS(v.x, v.z);
    if (s < 0) s = 0;
    if (s >= L) s = L - 1e-6;
    buckets[Math.min(K - 1, Math.floor((s / L) * K))].push(i);
  }
  const out: THREE.InstancedMesh[] = [];
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const ca = im.instanceColor ? (im.instanceColor.array as Float32Array) : null;
  for (let k = 0; k < K; k++) {
    const ids = buckets[k];
    if (ids.length === 0) continue;
    const sub = new THREE.InstancedMesh(im.geometry, im.material, ids.length);
    sub.name = `${im.name || 'inst'}-c${k}`;
    sub.castShadow = im.castShadow;
    sub.receiveShadow = im.receiveShadow;
    for (let j = 0; j < ids.length; j++) {
      m.fromArray(arr, ids[j] * 16);
      sub.setMatrixAt(j, m);
      if (ca) {
        c.setRGB(ca[ids[j] * 3], ca[ids[j] * 3 + 1], ca[ids[j] * 3 + 2]);
        sub.setColorAt(j, c);
      }
    }
    sub.instanceMatrix.needsUpdate = true;
    if (sub.instanceColor) sub.instanceColor.needsUpdate = true;
    sub.computeBoundingSphere();
    out.push(sub);
  }
  return out.length > 0 ? out : [im];
}
