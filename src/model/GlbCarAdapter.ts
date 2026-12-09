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
 *
 * ⚠ 已收口（V83）：三份 GLB（V800NEWbai_4k / R7newpurple_4k / 鼎new_4k）均**单 mesh 单材质、
 *   材质名为空** ⇒ 玻璃白名单（GLASS_RE）永不命中，`applyGlassTint`/加载回调里的 tint 遍历
 *   是死代码 + 每次加载无谓遍历。车窗深色系**贴图本身绘制**（非材质透明度），贴膜路径已移除。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VEHICLE } from '../config/physics';
import type { CarLike } from './V800Adapter';

/** 与 manifest.scale 一致（GLB bbox 与 body.glb 逐位相同，勿改） */
const GLB_SCALE = 4.75;

/**
 * V88（P0-3）：低模占位（加载期间 + 最终失败后共用）不再用 2 个纯暗盒
 * （0x3a3f4a body + 0x23262e cabin，真机切模瞬态报「黑色方块」），改为
 * **车身主色 body + 4 深色圆柱轮 + 深色座舱**的近似车形，至少切模加载期
 * 用户能辨认出「一辆车」而非「两块黑盒」。尺寸按车辆近似（米/世界单位，
 * 与 VEHICLE lengthM/widthM/heightM 同级真源）；车底贴 root 原点，挂 body
 * （继承 body.rotation.y=π，车头 +Z → 世界 -Z 前进，与契约一致）。
 *
 * ⚠ 占位**不建 spin 枢轴**（契约单 mesh 静态：adapter.wheels=[]），4 个轮
 * 只是静态视觉圆柱（径向 16 段，深色橡胶色）；GLB 就绪时随 placeholder 整体
 * remove+dispose（disposeObject 遍历覆盖圆柱几何/材质）。
 *
 * 导出（V88 测试锁）：测试断言占位非纯暗盒（材质数 ≥3、圆柱轮数 =4、不含
 * 0x3a3f4a/0x23262e 纯暗色），锁定「切模不再闪黑块」。
 */
export function buildLowPlaceholder(): THREE.Group {
  const g = new THREE.Group();
  // 车身：主色银灰（非暗盒），近似长宽取自 VEHICLE 真源（程序化模型尺寸口径）
  const w = VEHICLE.widthM * 0.94; // ≈1.886（轮距外缘近似）
  const len = VEHICLE.lengthM * 0.95; // ≈5.22
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xb8bcc4, // 车身主色（浅银灰，明暗可辨，非暗盒）
    roughness: 0.45,
    metalness: 0.35
  });
  const bodyBox = new THREE.Mesh(new THREE.BoxGeometry(w, 1.0, len), bodyMat);
  bodyBox.position.y = 0.62; // 车底贴地：车身下缘 ~0.12 离地
  bodyBox.castShadow = true;
  bodyBox.receiveShadow = true;
  g.add(bodyBox);
  // 座舱：深色玻璃色，略偏车头侧（局部 +Z=车头）
  const cabinMat = new THREE.MeshStandardMaterial({
    color: 0x1e232b,
    roughness: 0.4,
    metalness: 0.25
  });
  const cabinBox = new THREE.Mesh(
    new THREE.BoxGeometry(w * 0.8, 0.55, len * 0.5),
    cabinMat
  );
  cabinBox.position.set(0, 1.35, len * 0.02);
  cabinBox.castShadow = true;
  cabinBox.receiveShadow = true;
  g.add(cabinBox);
  // V89 D-5 · 腰线色带（审查建议：side 机位贴太近只见车身侧面大色块，加一条深色横带提升
  // 低模辨识度）。复用座舱深色材质（+0 新材质）；占位仅在加载期/失败回退显示，GLB 就绪即移除。
  const belt = new THREE.Mesh(new THREE.BoxGeometry(w * 1.01, 0.10, len * 1.01), cabinMat);
  belt.position.y = 0.72; // 腰线高度（车身 0.62±0.5 中部）
  belt.castShadow = true;
  belt.receiveShadow = true;
  g.add(belt);
  // 4 深色圆柱轮（深色橡胶）：轴向 X（CylinderGeometry 默认 Y，绕 Z 转 π/2）
  const wheelR = 0.36; // 轮胎 255/55 R19 → 0.382，占位略小 0.36（视觉圆柱）
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x14161a,
    roughness: 0.9,
    metalness: 0.0
  });
  const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.3, 16);
  wheelGeo.rotateZ(Math.PI / 2); // Y 轴 → X 轴（轮轴横置）
  const wheelX = w / 2 - 0.18; // 左右轮（略收进车身）
  const wheelZ = len * 0.36; // 前后轮（车头 +Z）
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(sx * wheelX, wheelR, sz * wheelZ);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      g.add(wheel);
    }
  }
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
        // V83 收口 · 贴膜路径已移除（单 mesh 单材质、材质名为空 ⇒ 白名单永不命中，见文件头注释）。
        // 仅保留阴影/裁剪设置。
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
    // V88 P1-2：GLB 单 mesh 静态轮（wheels=[]，spinWheels 空操作），半径无滚动语义；
    // 仍回吐程序化真源（VEHICLE.wheelRadiusM），供 Game 切换模型时读到一致半径、不突变。
    get wheelRadiusM() {
      return VEHICLE.wheelRadiusM;
    },
    // V90 · 当前车体半宽（GLB 单 mesh）：异步加载完成前回退 VEHICLE.widthM/2（=1.003，
    // config/physics 真源）；加载完成后用 Box3.setFromObject(model) 世界 bbox 测 max.x
    // （model 已带 GLB_SCALE 挂 body 树，setFromObject 经 world matrix 含 scale，无需再乘）。
    // ⚠ 车体绕 Y 轴 π 对称（body.rotation.y=π ⇒ x→−x），世界 AABB 半宽 = max(|min.x|,|max.x|)。
    get halfWidthM() {
      if (!model || model === placeholder) return VEHICLE.widthM / 2;
      model.updateWorldMatrix(true, true);
      const b = new THREE.Box3().setFromObject(model);
      return Math.max(Math.abs(b.min.x), Math.abs(b.max.x));
    },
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
