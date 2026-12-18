/**
 * P0-2 车下软接触阴影（自包含类，零外部资产）。
 *
 * 对标报告 ② 号差距：只有方向光硬阴影，车底缺大而软的环境遮蔽暗盘，车「浮」。
 * 做法：canvas 径向渐变贴图（中心黑 α~0.55 → 边缘透明）贴水平面片，
 * 无光照 MeshBasicMaterial + transparent + depthWrite:false —— 纯贴花，
 * 不受光照影响、不参与深度写入（贴在路面上不 z-fight），渲染序高于路面。
 *
 * 接口自包含（正式集成由 Game 层接线）：
 *   const shadow = new ContactShadow(scene);
 *   // 每帧（或渲染前）：
 *   shadow.update(car.body);
 *
 * ⚠️ 车身坐标口径：adapter body 自带 rotY(π)，本类只取 carBody 的**世界 xz**
 * 对位（不读局部朝向），平面自身无旋转需求（径向渐变各向同性）；
 * y 恒贴地（构造时给定，默认 0.02，略高于路面防 z-fight）。
 */
import * as THREE from 'three';

export interface ContactShadowOptions {
  /** 面片宽度（x，垂直车身纵向） */
  width?: number;
  /** 面片深度（z，车身纵向） */
  depth?: number;
  /** 中心不透明度（0..1，rgba(0,0,0,α) 的 α） */
  opacity?: number;
  /** 贴地高度（略高于路面） */
  y?: number;
  /** 渐变贴图边长（px） */
  textureSize?: number;
}

function createContactShadowTexture(size: number, opacity: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  // 径向渐变（V112 重定）：**可见的半影落在 0.63~1.0 半径带**——面片半宽 1.6m / 半长 3.3m，
  // 车身半宽 1.015m ⇒ 车外那圈可读暗带就在 r≈0.63~1.0（横向）。原曲线在 0.35 处就掉到 0.72α、
  // 0.7 处只剩 0.24α，可见带 α≈0.17，压在 L≈34 的沥青上只有 ~6 级差 ⇒ 真机读不出（V111 实测
  // on/off gt8 0.26%）。现把「高位平台」延到 0.65（α 0.48），0.85 才降到 0.18，边缘归零 ——
  // 于是车外第一圈有 α≈0.45（L 34 → ≈19，约 15 级差，肉眼可读），再向外连续渐隐无硬边。
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, `rgba(0, 0, 0, ${opacity})`);
  grad.addColorStop(0.65, `rgba(0, 0, 0, ${opacity * 0.78})`);
  grad.addColorStop(0.85, `rgba(0, 0, 0, ${opacity * 0.29})`);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class ContactShadow {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly texture: THREE.CanvasTexture;
  /** 贴地抬升（m，略高于路面防 z-fight；R-BUG2 起随车下表面高度而非固定世界 y） */
  private readonly liftY: number;

  constructor(scene: THREE.Scene, options: ContactShadowOptions = {}) {
    const {
      // R12b 修正长宽转置（外部审查 P1）：PlaneGeometry(width→x, depth→z)。
      // 原 5.6×2.6 让阴影左右各溢 1.8m、车头车尾各缺 1.3m。
      // V112：2.4×5.75 → **3.2×6.6**。原尺寸只比车身（2.03×5.61）各多 0.185/0.07m，
      //   半影几乎全被车身遮住 ⇒ 车下没有可读的「落地」暗环（V111 实测 gt8 0.26%）。
      //   3.2×6.6 给左右各 0.58m、前后各 0.49m 的外溢带（≈ 3× 原半影宽），
      //   配合放软的径向衰减读作接触遮蔽而不是黑框；+0 tri/+0 DC（同一张 2 三角面片）。
      width = 3.2, // x：车宽 2.03 + 两侧半影各 0.58
      depth = 6.6, // z：车长 5.61 + 前后半影各 0.49
      // 中心 α 0.5 → 0.62：面片 3.2×6.6 后「可见区」是车外那圈（α 由 0.48 起降），
      // 0.62 才能让第一圈落到 α≈0.45（≈15 级差，肉眼可读）；中心仍被车身遮住，不担心过黑。
      opacity = 0.62,
      y = 0.02,
      textureSize = 256
    } = options;
    this.liftY = y;
    this.texture = createContactShadowTexture(textureSize, opacity);
    const geo = new THREE.PlaneGeometry(width, depth);
    geo.rotateX(-Math.PI / 2); // 水平放倒，法线 +y
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthWrite: false,
      opacity: 1
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'contact-shadow';
    this.mesh.renderOrder = 2; // 高于路面（默认 0），透明贴花最后画
    this.mesh.position.y = y;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.matrixAutoUpdate = true;
    scene.add(this.mesh);
  }

  /**
   * 每帧对位：取传入节点的**世界位置**（只取平移，不取朝向），平面跟随。
   *
   * ⚠ V112 定罪（真机判决性实验）：**必须传 `car.root`，不能传 `car.body`**。
   *   原实现取 body 世界位置，而 body 是 root 的子节点、带模型局部 y 偏移（本车 ≈ −0.35m），
   *   于是面片落在路面**下方** ⇒ 被 depthTest 吃掉（只在路拱低处露出几片），真机逐行扫描
   *   路面亮度恒 35~38、无任何暗环（V111 外审 on/off gt8 0.26% 的真因）。
   *   验证方式：面片 6×12m / α=1.0 / 抬 0.35m 仍看不见，仅 `depthTest:false` 时出现软暗斑。
   *   `car.root.position.y` = Drive 采样的 surfaceHeight（贴地高度，与 Lighting 的 focus 同源）。
   *
   * 历史（R-BUG2）：原只写 x/z、y 恒为构造时的固定世界 y ⇒ 高程 ≠ 0 的赛段阴影被埋/悬空；
   * 现按传入节点世界 Y 写 `mesh.y = nodeY + liftY`（零重算，不依赖 s/lat 反算）。
   */
  update(node: THREE.Object3D): void {
    const p = node.getWorldPosition(ContactShadow.tmpVec);
    this.mesh.position.set(p.x, p.y + this.liftY, p.z);
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private static readonly tmpVec = new THREE.Vector3();
}
