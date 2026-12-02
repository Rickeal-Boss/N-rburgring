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
  // V73：加载失败重试一次（1.2s 后）——R7/Ding 切换时大 GLB（~50MB）运行时加载偶发
  // 瞬态失败（网络/显存/竞态）会直接落占位灰盒（「高模无自动下载」）。重试兜底，
  // 占位只在最终重试仍失败后出现（车始终可见可辨识，物理不受影响）。
  const tryLoad = (attempt: number): void => {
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
      (err) => {
        if (disposed) return;
        if (attempt < 1) {
          console.warn(`[GlbCar] load attempt ${attempt + 1} failed, retrying:`, url, err);
          setTimeout(() => tryLoad(attempt + 1), 1200);
          return;
        }
        console.warn('[GlbCar] load failed after retry:', url, err);
        // H3 可见回退：GLB 加载失败（404/离线/跨域）时 model 保持 null、root 内只剩空 body 组
        // ⇒ 车隐形但物理照常（r7/ding/v800w 资产缺失时车「看不见但撞得到」）。注入程序化
        // 低模车身占位保证车始终可见可辨识（物理完全不受影响，车只是视觉）。
        // 尺寸按车辆近似（米/世界单位，与 VEHICLE lengthM/widthM/heightM 同级）；挂 body
        // （继承 body.rotation.y=π，盒体对称无方向性）；车底贴 root 原点（y 半高抬起）。
        if (disposed) return;
        const bodyBox = new THREE.Mesh(
          new THREE.BoxGeometry(2.0, 1.0, 5.5),
          new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.7, metalness: 0.25 })
        );
        bodyBox.position.y = 0.55; // 车底贴地：车身下缘 ~0.05 离地
        bodyBox.castShadow = true;
        bodyBox.receiveShadow = true;
        const cabinBox = new THREE.Mesh(
          new THREE.BoxGeometry(1.8, 0.7, 2.9),
          new THREE.MeshStandardMaterial({ color: 0x23262e, roughness: 0.55, metalness: 0.3 })
        );
        cabinBox.position.set(0, 1.35, 0.3); // 局部 +Z=车头（body rotY(π)→世界 -Z 前进），座舱略偏车头侧
        cabinBox.castShadow = true;
        cabinBox.receiveShadow = true;
        // 统一挂一个占位组，dispose 时随 model 遍历释放（几何/材质都释放，零泄漏）
        const placeholder = new THREE.Group();
        placeholder.add(bodyBox, cabinBox);
        body.add(placeholder);
        model = placeholder;
      }
    );
  };
  tryLoad(0);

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
