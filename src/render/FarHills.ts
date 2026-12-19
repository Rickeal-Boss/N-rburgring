/**
 * 远景地平线 · 远山环（单圈剪影，1 mesh / 1 draw call）
 *
 * 为什么需要：Landscape 的横向剖面只铺到 ±1400m，剖面高程在 1400m 处已降到 −40m，
 * 于是天空与地面的交界是一条**平滑一刀切**的地平线（D1 截图可辨）。本模块在
 * 地形之外补低多边形山脊剪影，给地平线加「远山」层次。
 *
 * spec A3 曾用三层环（近环 ×1 / 外环 ×1.4 / 第三圈 ×1.9）互相嵌套读大气纵深，
 * 但实测（tests/farhills_probe.test.ts 赛道全周相机可达域扫描）：
 *  - 场景雾是**线性 Fog(far=2200m)**（config/environment.ts），而三环的相机距离
 *    全部 ≥2200m（近环 2201~4757m / 外环 3081~6656m / 第三圈 4181~9033m）⇒ 远山
 *    在绝大多数机位被雾完全吞没（100% 雾色），三环的**颜色差 / 顶点色渐变全失效**；
 *  - 外环只在 2.5% 方向露出、最大超出近环脊线 **0.15°**（≈1.6px @720p）；
 *    第三圈在 10.1% 方向露出、最大超出 **0.38°**（≈4px）——都是**同色雾边**，
 *    低于肉眼可辨的远景细带阈值（≈0.5°/5px）。
 *  ⇒ 外环 / 第三圈是「被雾吃掉、低价值」的纯装饰：**砍掉**，只保留近环主剪影
 *    （仰角 0.83°~3.04°，构成天际线）。省 960 tri + 2 draw call，可见观感零损。
 *
 * 几何（单圈）：闭合三角带（base 环 → 脊线环），角度分段 240（= 8~12 段可见山脊的
 * 低模感，但轮廓连续不锯齿）。每个角度：
 *   radius(θ) = max(spec 下限, 赛道在该方向的最远支撑距离) + 缓冲，再 ×radiusScale
 *   height(θ) = hMin..hMax（多个低频正弦叠加，确定性、无随机表）
 * 半径用**支撑函数**（赛道中心线在该方向上的最大投影）算，保证山脊环永远在
 * 赛道之外 —— 直接取「bbox 中心 + 2200~3200m」会在赛道最远端（离 bbox 中心
 * 约 4.0km）把山脊插进赛道中间，那是错的。
 *
 * 着色（单圈）：`MeshBasicMaterial`（不受光，颜色 = fog 色）+ `fog: false`（V114：
 * 近环到赛道任意点恒 >fog.far ⇒ 恒 100% 雾，开雾只会把颜色强制成 fog 色、把梯度吃掉；
 * 见 RIDGE_BASE_TINT 注释）+ `vertexColors`（基部 1.0 = fog 色、脊线 0.80 = 雾脊剪影，
 * 与天空 (78,86,105) 只差 ~16 级）；不投影、不接收阴影；`frustumCulled=false`。
 * 尺寸/颜色口径来自 D2 任务书 + spec A3；不改 Renderer/Lighting/Environment 任何数值。
 */
import * as THREE from 'three';
import { ACTIVE_ENV } from '../config/environment';
import { getTrack } from '../track/nordschleife';

/**
 * 雾色（**从环境预设派生**，不再写死同值副本）。
 * V112：原为字面量 `0x9a9a86` + 注释「与 config/environment.ts 的 fog.color 同值」——
 * 两处独立数字必然漂移（本轮改雾色为冷灰蓝时就撞上了）。远山环在 2200m+ 恒 100% 雾，
 * 实际观感颜色**完全由 fog.color 决定**（vertexColors 在 fogFactor=1 时被 mix 掉），
 * 所以这里必须与预设同源，否则「改了雾色但远山带不变/变了但注释还说同值」这类假象会复发。
 * V114 起 `fog: false`（理由见 RIDGE_BASE_TINT），fog 色改由**本常量显式乘顶点色**参与着色 ——
 * 同源性要求不变，反而更硬：改 fog.color 仍会同步改远山带（脚部 1.0、脊线 0.80）。
 */
const HILL_COLOR_NEAR = ACTIVE_ENV.fog.color;
/** 角度分段（三角带 2 面/段 ⇒ 480 面/圈，低模剪影足够平滑） */
const SEGMENTS = 240;
/** 近环山脊高度区间 m（spec A3：60→80 / 140→200；V85 剪影稍高读连绵远山） */
const NEAR_H_MIN = 95;
const NEAR_H_MAX = 230;
/**
 * V114 · 山脊/山脚顶点色（**梯度方向按空气透视纠正**）。
 *
 * 真机定罪（`.qa/nr/v114/v114_orbit_2900.png` 逐行扫描）：远山带 y∈[224,280] 恒为
 * **(118,122,136)** —— 正是 fog.color 渲染值，而带上方天空是 **(78,86,105)**：
 * 带比天空亮 40 级、上沿 8px 内从 94 跳到 119（硬边）⇒ 读作一条「灰白平墙」。
 *
 * 机理：`farhills_probe` 已证近环到赛道任意点的**最小距离 > fog.far(2200m)**
 * ⇒ 远山环在全部机位都是 **100% 雾**，`mix(color, fogColor, 1) = fogColor`
 * ⇒ `vertexColors` 与 `material.color` 全部被雾吃掉，旧梯度（基 0.5 / 脊 1.0）
 * 在画面上**完全不存在**，只剩一条 fog 色的均匀色带。
 *
 * 纠正：`fog: false`（100% 雾下 fog 开关零损失，只是把颜色决定权收回）+ 显式梯度：
 *   · 山脚 = 1.0（= fog 色）⇒ 与地形远缘（1400m、63% 雾、实测 ≈103~108）软融合，
 *     不再出现「地形暗 → 远山亮」的直线硬边；
 *   · 山脊 = 0.80 ⇒ (94,98,107)，只比天空亮 ~16 级，读作**雾脊剪影**而不是亮墙。
 * 方向与真实空气透视一致：脊线是整片远山最「实」的一条（大气路径最短处相对最暗），
 * 往下逐渐沉入雾霭 —— 旧口径（脚暗脊亮）是反的，那正是「亮墙」的直接来源。
 */
const RIDGE_BASE_TINT = 1.0;
/** 脊线顶点色（<1 ⇒ 比 fog 色暗；0.80 由真机天空 (78,86,105) 反推：脊 ≈ +16 级） */
const RIDGE_TOP_TINT = 0.8;
/** 赛道支撑距离之外再留的缓冲 m（保证环永远在赛道外侧） */
const BUFFER = 900;
/** 半径下限 m（任务书 2200~3200 的下沿；赛道不占的方向就按这个来） */
const R_MIN = 2200;
/** 环底面相对赛道最低点再下沉 m（脊线以下全是实心「山体」，避免露底） */
const BASE_DROP = 160;

/** 确定性低频叠加（3 个互质周期，值域归一到 0..1）；`phase` 让外环与近环错峰（可见度） */
function ridgeShape(theta: number, phase = 0): number {
  const a = Math.sin(theta * 3 + 0.7 + phase);
  const b = Math.sin(theta * 7 + 2.1 + phase);
  const c = Math.sin(theta * 11 + 4.3 + phase);
  return Math.min(1, Math.max(0, 0.5 + (a * 0.5 + b * 0.3 + c * 0.2) * 0.5));
}

interface RingParts {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
}

export class FarHills {
  private readonly parts: RingParts[] = [];

  constructor(scene: THREE.Scene) {
    const track = getTrack();
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const { min } = track.elevationRange();
    const baseY = min - BASE_DROP;

    // 赛道中心线采样（每 ~64m 一点，足够算支撑函数）
    const stride = Math.max(1, Math.round(64 / track.spacing));
    const samples: number[] = [];
    for (let i = 0; i < track.count; i += stride) {
      samples.push(track.center[i * 3] - cx, track.center[i * 3 + 2] - cz);
    }

    // 单圈：近环 H 80~200、略偏绿（远森林），相位 0，基部雾霭 tint 0.5（山脚沉入雾带）。
    // spec A3 的第三层 / 第二层外环已砍（见文件头：雾 far=2200 吞没、露出角 ≤0.38°
    // 同色雾边、低于肉眼可辨阈值），只保留近环主剪影（仰角 0.83°~3.04°）。
    this.parts.push(this.buildRing(scene, samples, cx, cz, baseY, 1, NEAR_H_MIN, NEAR_H_MAX, HILL_COLOR_NEAR, 'far-hills', 0, RIDGE_BASE_TINT));
  }

  /**
   * 造一圈远山（base 环 → 脊线环），并挂到场景；返回部件供 dispose。
   * V3：`baseTint` 控制基部雾霭强度（基部顶点色 = baseTint，与 material.color 相乘）。
   * 越远的圈 baseTint 越低 ⇒ 山脚越沉入雾霭（谷底雾带读法），空气透视逐层增强。
   */
  private buildRing(
    scene: THREE.Scene,
    samples: number[],
    cx: number,
    cz: number,
    baseY: number,
    radiusScale: number,
    hMin: number,
    hMax: number,
    color: number,
    name: string,
    phase: number,
    baseTint: number
  ): RingParts {
    const count = SEGMENTS;
    const pos = new Float32Array(count * 2 * 3);
    const col = new Float32Array(count * 2 * 3);
    const index: number[] = [];
    for (let i = 0; i < count; i++) {
      const th = (i / count) * Math.PI * 2;
      const dx = Math.sin(th);
      const dz = Math.cos(th);
      // 支撑函数：赛道在该方向上的最远投影
      let support = 0;
      for (let k = 0; k < samples.length; k += 2) {
        const p = samples[k] * dx + samples[k + 1] * dz;
        if (p > support) support = p;
      }
      const radius = Math.max(R_MIN, support + BUFFER) * radiusScale;
      const height = hMin + (hMax - hMin) * ridgeShape(th, phase);
      const o = i * 6;
      // 底环
      pos[o] = cx + dx * radius;
      pos[o + 1] = baseY;
      pos[o + 2] = cz + dz * radius;
      // 脊线环
      pos[o + 3] = cx + dx * radius;
      pos[o + 4] = baseY + height + BASE_DROP;
      pos[o + 5] = cz + dz * radius;
      // V114：顶点色方向纠正 —— 基部 = fog 色（1.0，与地形远缘软融合）、脊线 0.80
      //   （比天空亮 ~16 级的雾脊剪影）。理由见 RIDGE_BASE_TINT 上方注释。
      col[o] = baseTint;
      col[o + 1] = baseTint;
      col[o + 2] = baseTint;
      col[o + 3] = RIDGE_TOP_TINT;
      col[o + 4] = RIDGE_TOP_TINT;
      col[o + 5] = RIDGE_TOP_TINT;
    }
    for (let i = 0; i < count; i++) {
      const a = i * 2;
      const b2 = a + 1;
      const c = ((i + 1) % count) * 2;
      const d = c + 1;
      // 双面（材质 DoubleSide）⇒ 绕序不影响可见性
      index.push(a, b2, c, c, b2, d);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.setIndex(index);
    // MeshBasicMaterial 不用法线 ⇒ 不算法线（省一次 480 顶点的遍历）
    geometry.computeBoundingSphere();

    const material = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      // V114：**关雾**。近环到赛道任意点的最小距离 > fog.far(2200m)（farhills_probe 断言），
      //   即全部机位都是 100% 雾 ⇒ `fog: true` 只会把颜色强制成 fog 色、把 vertexColors
      //   梯度完全吃掉（实测远山带恒 (118,122,136)）。关掉后由顶点色显式给
      //   「脚 = fog 色 / 脊 = 0.80·fog 色」，才能消掉「比天空亮 40 级的平墙」。
      fog: false,
      vertexColors: true // V2：山脊剪影 / 基部雾霭渐变（V114 起是唯一着色通道）
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false; // 环包住整个场景，包围球判可见性只会白算
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    return { geometry, material, mesh };
  }

  dispose(): void {
    for (const p of this.parts) {
      p.mesh.removeFromParent();
      p.geometry.dispose();
      p.material.dispose();
    }
  }
}
