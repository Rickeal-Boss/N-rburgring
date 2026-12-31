/**
 * R9 守卫 · 横坡 chase 机位不被坡面遮挡（Karussell 内板 20.5° 横坡）。
 *
 * 背景（R8 残留）：chase 机位落点 = 车后 8.2m + 外偏 1.6m + 世界 +2.2m，不感知路面横坡；
 *   Karussell 内板（lat≈−4.5，bank −20.5°）相机落点处路面比车高 ~1m ⇒ 坡面楔入视线遮住
 *   下半车。R9：chase/crash 加 `clampCamToSurfaceAt(0.6, 60)`（以相机自身 (s,lat) 表面 +0.6m
 *   钳 y，离赛道 >60m 不钳）。平路/缓坡恒不触发（R7 构图逐位不变）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../src/render/CameraRig';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';

function placeChase(S: number, lat: number, speed = 0, frames = 400): { rig: CameraRig; ty: number; sCam: number; latCam: number } {
  setTrackMode('nordschleife');
  const track = getTrack();
  const f = track.at(S);
  const cx = f.center.x;
  const cz = f.center.z;
  const rx = f.right.x;
  const rz = f.right.z;
  const tx = f.tangent.x;
  const tz = f.tangent.z;
  const y = surfaceHeight(S, lat);
  const target = new THREE.Vector3(cx + rx * lat, y, cz + rz * lat);
  const heading = Math.atan2(tx, tz);
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
  const rig = new CameraRig(16 / 9);
  rig.setMode('chase');
  for (let i = 0; i < frames; i++) rig.update(1 / 60, target, speed, quat);
  const p = rig.camera.position;
  const sCam = track.closestS(p.x, p.z);
  const cf = track.at(sCam);
  const latCam = ((p.x - cf.center.x) * cf.right.x + (p.z - cf.center.z) * cf.right.z) / (cf.right.x ** 2 + cf.right.z ** 2 || 1);
  return { rig, ty: y, sCam, latCam };
}

describe('R9 · Karussell 内板 chase 机位（横坡遮挡）', () => {
  it('lat=−4.5（bank −20.5°）chase：相机 y ≥ 相机自身表面 + 0.6 − 1e-3，且高于车锚点 >1.0m', () => {
    const r = placeChase(11957, -4.5, 85 / 3.6); // 85km/h：chase 后退 12.5m 落点更靠弯外
    const surf = surfaceHeight(r.sCam, r.latCam);
    const camY = r.rig.camera.position.y;
    console.log(
      `R9 chase: sCam=${r.sCam.toFixed(1)} latCam=${r.latCam.toFixed(2)} camY=${camY.toFixed(2)} surf=${surf.toFixed(2)} ` +
        `above=${(camY - surf).toFixed(2)} camY-carY=${(camY - r.ty).toFixed(2)}`
    );
    expect(camY).toBeGreaterThanOrEqual(surf + 0.6 - 1e-3);
    expect(camY - surf).toBeLessThan(0.65); // 钳位确实触发（否则 R8 遮挡回归）
    expect(camY - r.ty).toBeGreaterThan(1.0);
  });

  it('平路直道对照（18350 lat 0）：chase 构图不触发钳位，camY = 车 y + 2.2（逐位不变）', () => {
    const r = placeChase(18350, 0);
    const camY = r.rig.camera.position.y;
    expect(camY).toBeCloseTo(r.ty + 2.2, 3);
  });
});
