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

/**
 * V91 · 车体米制半宽（审计 §3.0 P0 修复）：**body 局部系** AABB 半宽。
 *
 * ⚠ 旧实现用 `Box3.setFromObject(model)` 取**世界 AABB**，把车 root 世界平移当半宽
 * （实测 239.47m）——车挂任意世界坐标即爆表，手动重注入 railLimit=-228.4m 车被钳出赛道。
 *
 * 修法：**逐 mesh** 把几何 bbox 反变换回 body 局部系（`bodyInv × mesh.matrixWorld`）再取并。
 * 等价于 `setFromObject` 但相对 body，**与 root 世界位置/heading 完全无关**（mesh.matrixWorld
 * 中 root 平移/旋转被 bodyInv 精确抵消，mesh 相对 body 的变换恒定）——挂任意世界坐标/任意
 * heading 都返回同一车体米制半宽 max(|min.x|,|max.x|)（rotY π 只翻转 X 符号，量值不变）。
 *
 * ⚠ 不采用「世界 AABB 整体反变换」（`b.applyMatrix4(bodyInv)`）：车斜置时世界 AABB 含旋转
 * 放大，反变换回 body 系会**高估**半宽（45° 时 1.0 → ~2.65），非车体真宽；逐 mesh 反变换
 * 才得到 body 局部系真实 AABB。
 *
 * 纯函数（无闭包、无 DOM）：供单测「挂任意世界位置/heading 不爆表 + 加载后同量级」，
 * 也供 GlbCarAdapter.halfWidthM getter 与加载完成回调共用（T1/T4）。
 */
export function measureCollisionHalfWidth(body: THREE.Group, model: THREE.Object3D): number {
  model.updateWorldMatrix(true, true);
  const bodyInv = new THREE.Matrix4().copy(body.matrixWorld).invert();
  const b = new THREE.Box3();
  // V92 · 空 mesh 边界（审计 §4.6）：`b` 保持空盒时 `max(|min.x|,|max.x|)` = max(|+∞|,|−∞|) =
  // Infinity（爆表）。置 found 标记，至少一个 mesh 成功 union 才回半宽；全空返回 0
  //（GlbCarAdapter.halfWidthM getter 只在 model≠placeholder 时调用本函数，0 会被
  // Drive.setHalfWidth 的 `w>0` 守卫忽略 ⇒ 安全回落，不污染碰撞口径）。
  let found = false;
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundingBox();
    const gb = mesh.geometry.boundingBox;
    if (!gb) return;
    const m = new THREE.Matrix4().copy(bodyInv).multiply(mesh.matrixWorld);
    b.union(gb.clone().applyMatrix4(m));
    found = true;
  });
  if (!found) return 0;
  return Math.max(Math.abs(b.min.x), Math.abs(b.max.x));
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
  // V91 · 外部壳/模型加载完成后半宽从占位回退切到实测 ⇒ 通知 Game 重注入 Drive
  //（T2：CarLike.onHalfWidthChanged，异步半宽不靠轮询）。占位加载期间不通知（回退分支稳定）。
  let onHalfWidthChanged: ((w: number) => void) | undefined;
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
        // V91 · 模型加载完成：半宽切到实测（body 局部系，非世界污染），通知 Game 重注入 Drive
        onHalfWidthChanged?.(measureCollisionHalfWidth(body, m));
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
    // config/physics 真源）；加载完成后用 body 局部系 AABB 半宽（V91 修世界污染：
    // `measureCollisionHalfWidth`，审计 §3.0 P0 —— 旧世界 AABB 把 root 平移当半宽 239.47m）。
    get halfWidthM() {
      if (!model || model === placeholder) return VEHICLE.widthM / 2;
      return measureCollisionHalfWidth(body, model);
    },
    // V91 · 半宽异步变化回调（模型加载完成切实测时触发；Game 订阅重注入 Drive.setHalfWidth）
    set onHalfWidthChanged(fn: ((w: number) => void) | undefined) {
      onHalfWidthChanged = fn;
      // V92 · 订阅竞态收口（审计 §4.2 选项①setter 兜底）：createGlbCarAdapter 在 tryLoad(0)
      // 就启动 GLTFLoader，若命中缓存、在 Game「setHalfWidth(回退)→bindHalfWidthChange()」
      // 之间完成加载，:193 的 `onHalfWidthChanged?.(...)` 因未订阅而**丢失**，Drive 停在占位
      // 回退 1.003。订阅时若模型**已加载完成**（非占位）立即以当前实测值**同步一次**——
      // 幂等「当前值同步」而非一次性事件（重复绑定安全，值恒定不重复漂移）。
      // ⚠ 占位（model===placeholder，加载中/失败）不触发：订阅时 Game 已按回退半宽注入，
      // 不重复重注入。真正触发仍需 GLB 就绪（Node 无网络资产），由运行时装配回调 + 外部
      // 视觉审查覆盖（非占位同步分支靠代码审查确认）。
      if (fn && model && model !== placeholder) fn(measureCollisionHalfWidth(body, model));
    },
    get onHalfWidthChanged(): ((w: number) => void) | undefined {
      return onHalfWidthChanged;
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
