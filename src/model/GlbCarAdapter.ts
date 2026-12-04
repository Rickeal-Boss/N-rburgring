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

/**
 * P1-1 车窗贴膜：可辨识玻璃材质名的**白名单**（导出供测试静态推演）。
 * ⚠ 精确匹配（而非 `/glass|window/i` 黑名单）：旧正则会把 `window-frame`/
 * `windshield-wiper` 等不透明件误伤成半透明。当前三 GLB 材质未命名故 no-op，
 * 待 GLB 重导出生效；不误伤窗框/雨刮。
 */
export const GLASS_RE = /^(glass|glass-dark|rear-glass|windshield)$/i;

/**
 * P1-1 车窗贴膜：命中白名单则克隆并加透明贴膜（transparent=true、depthWrite=false、
 * opacity≥0.80，参考现有 glass-dark 0.80 做法）；未命中返回原材质（不克隆不透明化）。
 * ⚠ 不改车漆/金属/其它材质；物理零影响（车只是视觉）；克隆共享贴图引用（不重复上传）。
 */
export function applyGlassTint(mat: THREE.Material): THREE.Material {
  const nm = (mat as { name?: string }).name ?? '';
  if (!GLASS_RE.test(nm)) return mat;
  const c = mat.clone();
  c.transparent = true;
  c.depthWrite = false;
  c.opacity = Math.max(c.opacity, 0.8);
  return c;
}

/**
 * V74：低模占位（加载期间 + 最终失败后共用）。灰色车体 + 深色座舱，车底贴 root 原点。
 * 尺寸按车辆近似（米/世界单位，与 VEHICLE lengthM/widthM/heightM 同级）；挂 body
 * （继承 body.rotation.y=π，盒体对称无方向性）。
 */
function buildLowPlaceholder(): THREE.Group {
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
  const g = new THREE.Group();
  g.add(bodyBox, cabinBox);
  return g;
}

/** V74：遍历释放占位/模型（几何+材质，零泄漏）。 */
function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mt of mats) mt?.dispose();
    }
  });
}

export function createGlbCarAdapter(url: string, opts?: { scale?: number }): CarLike {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.rotation.y = Math.PI; // 车头 +Z → -Z（游戏前进方向，与 V800 契约一致）
  root.add(body);

  // V74：加载期间车不可见（body 空）→ 切换/选车后车「消失」数秒（50MB GLB）。立即放
  // 低模占位保证车始终可见；GLB 就绪时移除释放；最终失败保留占位。物理零影响（车只是视觉）。
  const placeholder = buildLowPlaceholder();
  body.add(placeholder);
  let model: THREE.Object3D | null = placeholder;
  let disposed = false;
  const loader = new GLTFLoader();
  // V73：加载失败重试一次（1.2s 后）——R7/Ding 切换时大 GLB（~50MB）运行时加载偶发
  // 瞬态失败（网络/显存/竞态）会直接落占位灰盒（「高模无自动下载」）。重试兜底，
  // 占位已在加载期间显示，最终重试仍失败时保留（车始终可见可辨识，物理不受影响）。
  const tryLoad = (attempt: number): void => {
    loader.load(
      url,
      (gltf) => {
        if (disposed) return;
        // 移除并释放加载期占位
        body.remove(placeholder);
        disposeObject(placeholder);
        const m = gltf.scene;
        m.scale.setScalar(opts?.scale ?? GLB_SCALE);
        // P1-1 车窗贴膜（V79 修正）：只对**可辨识玻璃**材质（白名单 GLASS_RE，模块级
        // 导出供测试）克隆并加透明贴膜。逻辑收敛在 applyGlassTint（见文件头注释），
        // 此处仅委托；数组材质逐槽替换、单材质直接替换。
        const tintGlass = (mat: THREE.Material): THREE.Material => applyGlassTint(mat);
        m.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = true;
            // 贴膜：数组材质逐槽替换，单材质直接替换
            if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(tintGlass);
            else mesh.material = tintGlass(mesh.material);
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
        // 占位已在加载期间显示并保留（model 仍指向 placeholder），车始终可见可辨识。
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
        disposeObject(model);
      }
      root.removeFromParent();
    }
  };
}
