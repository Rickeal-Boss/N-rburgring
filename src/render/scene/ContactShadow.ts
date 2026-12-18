/**
 * P0-2 车下软接触阴影（自包含类，零外部资产）。
 *
 * 对标报告 ② 号差距：只有方向光硬阴影，车底缺大而软的环境遮蔽暗盘，车「浮」。
 * 做法：canvas 径向渐变贴图（中心黑 α → 边缘透明）贴**逐顶点贴合路面**的分段面片，
 * 无光照 MeshBasicMaterial + transparent + depthWrite:false —— 纯贴花，
 * 不受光照影响、不参与深度写入（贴在路面上不 z-fight），渲染序高于路面。
 *
 * 接口（Game 层每帧接线）：
 *   const shadow = new ContactShadow(scene);
 *   shadow.update(car.root, st.s, st.lateral);   // 赛道内：逐顶点贴合路面
 *   shadow.update(model);                        // 棚拍（model/preview）：退回刚性平面
 *
 * ⚠️ 坐标口径（V112 修正）：adapter 的 `body` 只有 rotY(π)、**无 position 偏移**，
 * 其 getWorldPosition 与 `root` 逐位等价；真正的坑是「刚性平面 vs 路面纵坡/横倾/路拱」，
 * 见 `update()` 的定罪注释。传入节点只取其世界平移，面片自身不跟车体旋转（径向渐变各向同性）。
 */
import * as THREE from 'three';
import { getTrack } from '../../track/nordschleife';
import { surfaceHeight } from '../../track/surface';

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
  /** 贴地抬升（m，略高于路面防 z-fight；V112 起每顶点都按 surfaceHeight 抬，见 update） */
  private readonly liftY: number;
  /** 面片网格密度（u 横向 / v 纵向分段数）—— 逐顶点贴合路面用，见 update 的注释 */
  private static readonly SEG_X = 4;
  private static readonly SEG_Z = 6;

  constructor(scene: THREE.Scene, options: ContactShadowOptions = {}) {
    const {
      // R12b 修正长宽转置（外部审查 P1）：PlaneGeometry(width→x, depth→z)。
      // 原 5.6×2.6 让阴影左右各溢 1.8m、车头车尾各缺 1.3m。
      // V112：2.4×5.75 → **3.2×6.6**。原尺寸只比车身（2.03×5.61）各多 0.185/0.07m，
      //   半影几乎全被车身遮住 ⇒ 车下没有可读的「落地」暗环（V111 实测 gt8 0.26%）。
      //   3.2×6.6 给左右各 0.58m、前后各 0.49m 的外溢带（≈ 3× 原半影宽），
      //   配合放软的径向衰减读作接触遮蔽而不是黑框；+0 DC（仍是 1 个透明贴花 draw call）。
      width = 3.2, // x：车宽 2.03 + 两侧半影各 0.58
      depth = 6.6, // z：车长 5.61 + 前后半影各 0.49
      // 中心 α 0.5 → 0.62：面片 3.2×6.6 后「可见区」是车外那圈（α 由 0.48 起降），
      // 0.62 才能让第一圈落到 α≈0.45（≈15 级差，肉眼可读）；中心仍被车身遮住，不担心过黑。
      opacity = 0.62,
      y = 0.03,
      textureSize = 256
    } = options;
    this.liftY = y;
    this.texture = createContactShadowTexture(textureSize, opacity);
    // V112：2 tri 刚性平面 → 4×6 分段（48 tri，+46 tri / +0 DC），为的是**逐顶点贴合路面**：
    //   刚性水平面在 6.6×3.2m footprint 内跨不过纵坡（半长 3.3m × 2% 坡 = 66mm ≫ liftY 0.02）
    //   ⇒ 上坡侧整片埋进路面被不透明 road-surface 深度吃掉，只剩 α→0 的外缘几个像素露出，
    //   这正是 V111「贴花 on/off gt8 仅 0.26%」的真因（真机判决：6×12m/α=1.0 仍读不出，
    //   而 depthTest:false 时立刻出现软暗斑 ⇒ 不是没渲染，是被深度埋掉）。
    const geo = new THREE.PlaneGeometry(width, depth, ContactShadow.SEG_X, ContactShadow.SEG_Z);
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
    // 顶点 y 每帧改写 ⇒ 几何 boundingSphere 必然过期，关掉视锥剔除（单对象，代价为零）
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /**
   * 每帧对位 + 逐顶点贴合路面。
   *
   * ⚠ V112 定罪（真机 + 逐顶点几何复核，务必保留）：**刚性水平面片在赛道上必然被埋**。
   *   原实现只写 `mesh.y = 车体世界Y + liftY`，而面片沿 s 伸 ±3.3m：2% 纵坡就有 ±66mm，
   *   远大于 liftY 0.02 ⇒ 上坡侧整片沉到路面下被不透明路面 depth 吃掉，只有下坡侧
   *   α 已归零的外缘露出 ⇒ V111 外审「castShadow+贴花 on/off 同帧 gt8 仅 0.26%」。
   *   （另：曾怀疑对位点取错（body vs root），已核实 `V800Adapter` 里 `body` 只有
   *    `rotation.y = π`、**没有位置偏移** ⇒ 两者 getWorldPosition 逐位等价，不是根因。）
   *
   * 做法：按传入的 (s, lateral) 把每个顶点投影回赛道参数空间，y 直接取 `surfaceHeight`：
   *   顶点世界偏移 (lx, lz) → Δs = lx·tangent + lz·tangent、Δlat = lx·right + lz·right
   *   （用 `track.at(s)` 的切向/右向把世界偏移分解到 s/lat，弯道也准）→
   *   `y = surfaceHeight(s+Δs, lat+Δlat) − nodeY + liftY`。纵坡/横倾/排水拱一次全覆盖，
   *   零悬空零埋没，且与路面 ribbon 同一真源（surface.ts）。
   * 成本：1 次 `track.at` + 35 次 `surfaceHeight`/帧（纯标量插值），仍是 1 个 draw call。
   */
  update(node: THREE.Object3D, s?: number, lateral?: number): void {
    const p = node.getWorldPosition(ContactShadow.tmpVec);
    this.mesh.position.set(p.x, p.y, p.z);
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    if (s === undefined || lateral === undefined) {
      // 无赛道参数（`model/preview.ts` 的棚拍场景：车模摆在平地上，不在赛道上）⇒
      // 退回刚性平面：所有顶点 y = liftY。这样同一类在两处用法都自洽，不必各写一份。
      for (let i = 0; i < pos.count; i++) pos.setY(i, this.liftY);
      pos.needsUpdate = true;
      return;
    }
    // ⚠ track.at() 返回共享 scratch 对象（铁律 15）⇒ 先拷标量再进循环。
    //   只取水平分量并归一：面片偏移是纯水平向量 (lx,lz)，而 tangent/right 是 3D 单位向量
    //   （含纵坡/横倾的 y 分量），不归一会在陡坡段把 Δs 系统性地算小。
    const f = getTrack().at(s);
    const tl = Math.hypot(f.tangent.x, f.tangent.z) || 1;
    const rl = Math.hypot(f.right.x, f.right.z) || 1;
    const tx = f.tangent.x / tl;
    const tz = f.tangent.z / tl;
    const rx = f.right.x / rl;
    const rz = f.right.z / rl;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const ds = lx * tx + lz * tz;
      const dl = lx * rx + lz * rz;
      pos.setY(i, surfaceHeight(s + ds, lateral + dl) - p.y + this.liftY);
    }
    pos.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private static readonly tmpVec = new THREE.Vector3();
}
