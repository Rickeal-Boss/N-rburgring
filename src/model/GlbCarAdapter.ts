/**
 * V53 GLB 整车适配器 —— 接入用户重绘的「全新更细腻纹理」整车模型。
 *
 * 与 V800Adapter（分件程序化车，body/glass/lamp/wheel 各自独立、可 spin/steer/灯光联动）
 * 不同：本适配器加载**单 mesh 整车 GLB**（车身+4轮+玻璃+灯全部烘焙，~150万 tri，
 * 贴图 8192² → 4096² 重打包）。单 mesh 无法分离轮子/灯 ⇒ spinWheels/setSteer/
 * setBrakeLights/updateCluster 均为空操作（GLB 车无轮子旋转/前轮转向/独立尾灯/仪表）。
 *
 * 契约对齐（与 V800 完全一致，Game 直接操作）：
 *   · root.position = 车世界位置；root.rotation.y = heading + MODEL_BASE_YAW(π)
 *   · body.rotation.y = π（恒，车头 +Z → -Z 前进方向）；body.rotation.x/z = pitch/roll
 *   · GLB 车头原生 +Z（实测，与 body.glb 同构），直接放 body 内即可
 *   · scale = 4.75（与 manifest.scale 一致，GLB bbox 与 body.glb 逐位相同）
 *   · 贴地：GLB bbox.min.y = 0（模型），scale 后仍 0 ⇒ 车底在 root 原点，与 Drive 贴地一致
 *
 * ⚠ 限制（单 mesh 的固有代价，已注明）：无轮子旋转动画/前轮转向/独立尾灯/仪表盘/
 *   内饰三机位（走内置 cabin 单机位）/簧下轮跳。物理（Drive）完全不受影响 —— 车只是视觉。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CarLike } from './V800Adapter';

/** 与 manifest.scale 一致（GLB bbox 与 body.glb 逐位相同，勿改） */
const GLB_SCALE = 4.75;

export function createGlbCarAdapter(url: string, opts?: { scale?: number }): CarLike {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.rotation.y = Math.PI; // 车头 +Z → -Z（游戏前进方向，与 V800 契约一致）
  root.add(body);

  let model: THREE.Object3D | null = null;
  let disposed = false;
  const loader = new GLTFLoader();
  loader.load(
    url,
    (gltf) => {
      if (disposed) return;
      const m = gltf.scene;
      m.scale.setScalar(opts?.scale ?? GLB_SCALE);
      m.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = true;
        }
      });
      body.add(m);
      model = m;
    },
    undefined,
    (err) => console.warn('[GlbCar] load failed:', url, err)
  );

  return {
    root,
    body,
    wheels: [],
    currentHeat: 0,
    // 单 mesh 整车：以下均为空操作（无法分离轮子/灯/内饰/仪表）
    spinWheels() {},
    applyWheelSuspension() {},
    setBrakeLights() {},
    flashBrakeSnap() {},
    setHeadlights() {},
    setBrakeHeat() {},
    updateCluster() {},
    setSteer() {},
    snapPedal() {},
    resetPedal() {},
    update() {},
    dispose() {
      disposed = true;
      if (model) {
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.geometry?.dispose();
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mt of mats) mt?.dispose();
          }
        });
      }
      root.removeFromParent();
    }
  };
}
