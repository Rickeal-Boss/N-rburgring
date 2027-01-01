/**
 * R12 守卫 · 相机打磨三件：
 *   1) chase snap 阈值动态化（高速滞空不再空中整帧下跳；传送吸附语义保留）；
 *   2) orbit 贴地钳位余量 0.4→1.1（护栏梁顶+余量，侧下坡拖拽视线不被截断）；
 *   3) 头部注释与死代码状态一致（crash 不可达，防后续轮误判回归）。
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CameraRig } from '../src/render/CameraRig';
import { getTrack, setTrackMode } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';

const ROOT = resolve(__dirname, '..');

describe('R12 · chase snap 阈值动态化（Flugplatz 落地不再空中硬台阶）', () => {
  /** 飞坡轨迹：0~2s 平路 y=0（50m/s），2s 起跳 vy=+2.5、gEff=17.8（R4 口径）滞空 0.94s，
   *  落地 y=−5.5（落坡段落差）后平稳。返回每帧 target.y 与相机 y。 */
  function flyFlight(): { maxJump: number; snapFrames: number; yEnd: number } {
    setTrackMode('nordschleife');
    const f = getTrack().at(2660);
    const heading = Math.atan2(f.tangent.x, f.tangent.z);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const target = new THREE.Vector3(f.center.x, 0, f.center.z);
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    rig.snapPose = true;
    const DT = 1 / 60;
    const G = 17.8;
    const VY0 = 2.5;
    let maxJump = 0;
    let snapFrames = 0;
    let prevY = NaN;
    let y = 0;
    let vy = 0;
    let airborne = false;
    for (let i = 0; i < 60 * 6; i++) {
      const t = i * DT;
      if (t < 2) {
        y = 0;
      } else {
        const ta = t - 2;
        if (airborne) {
          vy -= G * DT;
          y += vy * DT;
        } else {
          y = 0;
        }
        if (ta >= 0 && !airborne) {
          airborne = true;
          vy = VY0;
          y = 0;
        }
        if (y <= -5.5 && airborne) {
          y = -5.5;
          airborne = false;
        }
      }
      target.y = y;
      rig.update(DT, target, 50, quat);
      const camY = rig.camera.position.y;
      if (Number.isFinite(prevY)) {
        const j = Math.abs(camY - prevY);
        if (j > maxJump) maxJump = j;
        if (j > 0.9) snapFrames++; // 低通自然步长 ≤0.3m ⇒ >0.9 判 snap 硬台阶
      }
      prevY = camY;
    }
    return { maxJump, snapFrames, yEnd: target.y };
  }

  it('180km/h 飞坡滞空+落地全程无 snap 硬台阶（旧固定 1.5m 阈值在 vy≈−14 时空中误触发）', () => {
    const r = flyFlight();
    console.log(`R12 snap: maxJump=${r.maxJump.toFixed(3)}m snapFrames=${r.snapFrames} yEnd=${r.yEnd.toFixed(2)}`);
    expect(r.snapFrames).toBe(0);
    expect(r.maxJump).toBeLessThan(0.35); // 低通自然步长上限（gap 1.7 × (1−e^{−1/7.2}) ≈ 0.22）
  });

  it('传送/落位吸附语义保留：snapPose=true 时 1 帧到位（真实 teleport 均走 snapPrevPose）', () => {
    setTrackMode('nordschleife');
    const f = getTrack().at(18350);
    const heading = Math.atan2(f.tangent.x, f.tangent.z);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    // ⚠ target.y 必须取真实路面高（s=18350 海拔 ~250m）——相机钳位按 surface 钳，
    //   手工 y=0 会被抬回路面造成假差（R12 实测教训）。
    const y0 = surfaceHeight(18350, 0);
    const target = new THREE.Vector3(f.center.x, y0, f.center.z);
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    rig.snapPose = true;
    const DT = 1 / 60;
    for (let i = 0; i < 30; i++) {
      rig.update(DT, target, 10, quat);
      rig.snapPose = i === 0; // 首帧落位后不再吸附
    }
    // 真实传送路径：g.snapPrevPose() → rig.snapPose=true（Game.ts teleportTo 后调用）
    target.y += 50;
    rig.snapPose = true;
    rig.update(DT, target, 10, quat);
    expect(Math.abs(rig.camera.position.y - (target.y + 2.2))).toBeLessThan(1.0);
  });

  it('慢速落地（|vy|≈3m/s）无 snap 硬台阶：逐帧相机 y 变化 ≤ 低通自然步长', () => {
    setTrackMode('nordschleife');
    const f = getTrack().at(2660);
    const heading = Math.atan2(f.tangent.x, f.tangent.z);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const y0 = surfaceHeight(2660, 0);
    const target = new THREE.Vector3(f.center.x, y0, f.center.z);
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    rig.snapPose = true;
    const DT = 1 / 60;
    let maxJump = 0;
    let prevY = NaN;
    for (let i = 0; i < 120; i++) {
      target.y = y0 - i * DT * 3; // 缓降 3m/s（|vy| < 7.8 ⇒ snapTh 恒 1.5）
      rig.update(DT, target, 20, quat);
      const camY = rig.camera.position.y;
      if (Number.isFinite(prevY)) maxJump = Math.max(maxJump, Math.abs(camY - prevY));
      prevY = camY;
    }
    expect(maxJump).toBeLessThan(0.3); // 低通自然步长（gap ≤ τ·vy ≈ 0.36 ⇒ 单帧 ≤ 0.05m）
  });
});

describe('R12 · orbit 贴地钳位余量 1.1（护栏梁顶不被视线截断）', () => {
  it('Karussell 内板 orbit：相机落点低于表面+1.1 时被抬到 ≥ surface+1.05', () => {
    setTrackMode('nordschleife');
    const track = getTrack();
    const f = track.at(11957);
    const lat = -4.5;
    const y = surfaceHeight(11957, lat);
    const target = new THREE.Vector3(f.center.x + f.right.x * lat, y, f.center.z + f.right.z * lat);
    const heading = Math.atan2(f.tangent.x, f.tangent.z);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const rig = new CameraRig(16 / 9);
    rig.setMode('orbit');
    rig.snapPose = true;
    let touched = false;
    for (let i = 0; i < 1200; i++) {
      rig.update(1 / 60, target, 0, quat); // time 推进 ⇒ offset 绕车旋转，覆盖内/外侧落点
      const p = rig.camera.position;
      const cs = track.closestS(p.x, p.z);
      const cf = track.at(cs);
      const clat =
        ((p.x - cf.center.x) * cf.right.x + (p.z - cf.center.z) * cf.right.z) /
        (cf.right.x * cf.right.x + cf.right.z * cf.right.z || 1);
      const surf = surfaceHeight(cs, clat);
      if (p.y < surf + 1.05) {
        touched = true;
        break;
      }
    }
    expect(touched).toBe(false); // 旧 0.4 余量时内板落点会被坡面顶到 surf+0.4 < 1.05
  });

  it('源码级：orbit 分支 clearance 1.1、free 保持默认、头部注释不再声称 crash 自动切入', () => {
    const src = readFileSync(resolve(ROOT, 'src/render/CameraRig.ts'), 'utf8');
    expect(src).toMatch(/if \(this\.mode === 'orbit'\) \{\s*\n\s*this\.clampCamToSurfaceAt\(1\.1\);/);
    expect(src).toMatch(/else if \(this\.mode === 'free'\) \{\s*\n\s*this\.clampCamToSurfaceAt\(\);/);
    expect(src).not.toMatch(/结算段由 Game 自动切入/);
    expect(src).toMatch(/lastAnchorY/);
    expect(src).toMatch(/Math\.max\(1\.5, vyEst \* 0\.12 \* 1\.6\)/);
    expect(src).toMatch(/vyEstEma/);
  });
});
