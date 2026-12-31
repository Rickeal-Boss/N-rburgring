/**
 * R10 守卫 · side 机位护栏横向避让 + hood 表面兜底钳位（`CameraRig.clampCamToSurfaceAt`）。
 *
 * 背景（R9 调研核实）：side 固定横向 4.6m（随车身姿态旋转）——车贴护栏（lat≈+6）时相机
 *   落点 lat≈10.6+，越过护栏内缘 9.907，视野被护栏/边坡挡住（仅 y 钳位无横向避让）。
 *   R10：side 加 `lateralClamp=9.5`（< 护栏内缘 9.907，拉回时保持相对路面抬升与 s 不变）；
 *   hood 加表面兜底钳位 0.3m（飞坡/陡坎时车头上翘可短暂低于地形；正常姿态 ~1.45m 恒不触发）。
 * 默认路面 |lat_cam|≈4.6 ⇒ 两者恒不触发、构图逐位不变。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../src/render/CameraRig';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';

function place(S: number, lat: number, mode: 'side' | 'hood', speed = 0, frames = 300, headingDeg = 0) {
  setTrackMode('nordschleife');
  const track = getTrack();
  const f0 = track.at(S);
  const cx = f0.center.x;
  const cz = f0.center.z;
  const rx = f0.right.x;
  const rz = f0.right.z;
  const tx = f0.tangent.x;
  const tz = f0.tangent.z;
  const y = surfaceHeight(S, lat);
  const target = new THREE.Vector3(cx + rx * lat, y, cz + rz * lat);
  const quat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.atan2(tx, tz) + (headingDeg * Math.PI) / 180
  );
  const rig = new CameraRig(16 / 9);
  rig.setMode(mode);
  for (let i = 0; i < frames; i++) rig.update(1 / 60, target, speed, quat, quat);
  const p = rig.camera.position;
  const sCam = track.closestS(p.x, p.z);
  const cf = track.at(sCam);
  const rxx = cf.right.x;
  const rzz = cf.right.z;
  const latCam = ((p.x - cf.center.x) * rxx + (p.z - cf.center.z) * rzz) / (rxx * rxx + rzz * rzz || 1);
  const dist = p.distanceTo(target);
  return { rig, ty: y, sCam, latCam, dist, pos: p.clone() };
}

describe('R10 · side 护栏横向避让（lateralClamp 9.5）', () => {
  it('车贴护栏 lat=+6（s=18100）：相机被拉回 |lat_cam| ≤ 9.5 + ε，距离保持在 3.2~5.2m', () => {
    const r = place(18100, 6, 'side', 30 / 3.6);
    console.log(
      `R10 side guard: latCam=${r.latCam.toFixed(2)} dist=${r.dist.toFixed(2)} camY=${r.pos.y.toFixed(2)}`
    );
    expect(Math.abs(r.latCam)).toBeLessThanOrEqual(9.5 + 1e-3);
    expect(r.dist).toBeGreaterThan(3.2);
    expect(r.dist).toBeLessThan(5.2);
    // y 仍在表面余量之上（横向拉回后保持相对路面抬升）
    const surf = surfaceHeight(r.sCam, r.latCam);
    expect(r.pos.y).toBeGreaterThanOrEqual(surf + 0.4 - 1e-3);
  });

  it('默认路面 lat=0：|lat_cam|≈4.6 不触发钳位（构图逐位不变）', () => {
    const r = place(18100, 0, 'side');
    expect(Math.abs(r.latCam)).toBeGreaterThan(4.0);
    expect(Math.abs(r.latCam)).toBeLessThan(5.2);
    expect(r.dist).toBeGreaterThan(4.0);
    expect(r.dist).toBeLessThan(5.4);
  });

  it('Karussell 内板 lat=−4.5（左弯内侧）：side 落车右侧 ⇒ latCam≈0（几何正确），钳位兜底 |lat|≤9.5', () => {
    const r = place(11957, -4.5, 'side', 30 / 3.6);
    // Karussell 左弯：车在内板（lat −4.5），side 沿车身**右侧** +4.6m ⇒ 弯外侧 ≈ 中心附近
    // （−4.5+4.6≈0.1；实测 0.41 含切线外移）。横向钳位语义=「不越过 ±9.5」兜底。
    expect(Math.abs(r.latCam)).toBeLessThanOrEqual(9.5 + 1e-3);
  });
});

describe('R10 · hood 表面兜底钳位（0.3m）', () => {
  it('Karussell 内板 hood：camY ≥ 自身表面 + 0.3 − ε（正常姿态不触发、只兜底）', () => {
    const r = place(11957, -4.5, 'hood', 60 / 3.6, 300);
    const surf = surfaceHeight(r.sCam, r.latCam);
    console.log(`R10 hood: latCam=${r.latCam.toFixed(2)} camY=${r.pos.y.toFixed(2)} surf=${surf.toFixed(2)}`);
    expect(r.pos.y).toBeGreaterThanOrEqual(surf + 0.3 - 1e-3);
  });

  it('平路直道 hood：camY = 车 y + HOOD_Y·cos+HOOD_Z 分量（不触发钳位、高于表面 1m+）', () => {
    const r = place(18350, 0, 'hood');
    const surf = surfaceHeight(r.sCam, r.latCam);
    expect(r.pos.y - surf).toBeGreaterThan(1.0);
  });
});
