/**
 * 数值探针：FarHills 远山环的可见性 / 雾遮蔽 / 剪影轮廓贡献。
 *
 * 目的（dev-env 环境场景修剪）：
 *  - 验证远山环半径是否全部落在线性雾 far 之外（=> 100% 雾色，颜色/顶点色渐变失效）；
 *  - 量化各圈脊线相对赛道机位的仰角（谁构成天际线主剪影、谁只是谷底点缀）；
 *  - 为「砍掉不可见/低价值圈」提供数字依据。
 *
 * 纯复算，不 import FarHills（内部函数未导出），逻辑与 FarHills.ts 逐位一致。
 */
import { describe, expect, it } from 'vitest';
import { getTrack } from '../src/track/nordschleife';
import { ACTIVE_ENV } from '../src/config/environment';

const SEGMENTS = 240;
const BUFFER = 900;
const R_MIN = 2200;
const BASE_DROP = 160;
/**
 * V129 订正：此值长期写作 `0.5`，是**过期口径**（FarHills 自 V114 起真实值就是 `RIDGE_BASE_TINT
 * = 1.0`：山脚 = fog 色，与 1400m 地形远缘软融合）。本探针不 import FarHills，副本漂移无人发现。
 * 现与 `src/render/FarHills.ts` 同源为 1.0。本文件不使用该常量做断言，仅作口径留痕。
 */
const RIDGE_BASE_TINT = 1.0;
/**
 * 三圈参数：radiusScale / [hMin,hMax] / phase（V85 近环 H 80~200 → 95~230，剪影稍高读连绵远山；
 *  外环/第三圈仅探针保留历史口径，FarHills 实际只建近环 + V130 的第二圈）。
 * V130：半径公式统一为 `max(rFloor, support*scale + BUFFER*bufScale)` ——
 *  历史三圈的 `max(R_MIN, support+BUFFER)*scale` 等价于 `rFloor=R_MIN*scale, bufScale=scale`（k>0 可提公因子）；
 *  第二圈是 FarHills 里**真实存在**的几何：`rFloor=R_MIN+220, bufScale=0.60, scale=0.92`
 *  ⇒ 实测半径 2420~4085m，任何方向都 >fog.far(2200m)，且 225/240 方向上比近环更近（见 RING_SPECS 注释）。
 */
const RINGS: ReadonlyArray<{
  name: string;
  scale: number;
  rFloor: number;
  bufScale: number;
  /** 相对**近环同角度半径**的绝对偏移 m（null = 用 scale/bufScale 公式；见 FarHills.SECOND_RADIUS_OFFSET） */
  offsetFromNear: number | null;
  h: readonly [number, number];
  phase: number;
  heightMul: number;
  modAmp: number;
  /** 是否参与渲染（false = 历史探针口径，无渲染意义） */
  rendered: boolean;
}> = [
  { name: '近环', scale: 1, rFloor: R_MIN, bufScale: 1, offsetFromNear: null, h: [95, 230], phase: 0, heightMul: 1, modAmp: 0, rendered: true },
  { name: '外环(历史)', scale: 1.4, rFloor: R_MIN * 1.4, bufScale: 1.4, offsetFromNear: null, h: [100, 150], phase: 1.3, heightMul: 1, modAmp: 0, rendered: false },
  { name: '第三圈(历史)', scale: 1.9, rFloor: R_MIN * 1.9, bufScale: 1.9, offsetFromNear: null, h: [130, 200], phase: 2.6, heightMul: 1, modAmp: 0, rendered: false },
  { name: '第二圈(V130)', scale: 1, rFloor: R_MIN + 220, bufScale: 1, offsetFromNear: -150, h: [95, 230], phase: 0, heightMul: 0.62, modAmp: 0.1, rendered: true }
];

/**
 * V129：与 `FarHills.ts` 的 `ridgeShape` / `RIDGE_HARMONICS` **逐位一致**（5 项，权重和 = 1.0）。
 * 旧版 3 项（0.5/0.3/0.2）真机上沿读作直尺线，V129 加入 23θ/37θ 两档高频承担山脊锯齿。
 * ⚠ 改 `FarHills.ts` 的权重必须同步改这里，否则本探针的仰角/露出角数字全部失真。
 */
const RIDGE_HARMONICS: ReadonlyArray<{ k: number; phase: number; w: number }> = [
  { k: 3, phase: 0.7, w: 0.4 },
  { k: 7, phase: 2.1, w: 0.24 },
  { k: 11, phase: 4.3, w: 0.18 },
  { k: 23, phase: 1.3, w: 0.13 },
  { k: 37, phase: 5.1, w: 0.05 }
];

function ridgeShape(theta: number, phase = 0): number {
  let s = 0;
  for (const h of RIDGE_HARMONICS) s += h.w * Math.sin(theta * h.k + h.phase + phase);
  return Math.min(1, Math.max(0, 0.5 + s * 0.5));
}

interface RingStat {
  idx: number;
  radiusMin: number;
  radiusMax: number;
  ridgeYMin: number;
  ridgeYMax: number;
  /** 从赛道中心机位（y=+2m 相机高）看，脊线最高仰角（度） */
  ridgeMaxElevDeg: number;
  ridgeMinElevDeg: number;
}

describe('FarHills 可见性探针', () => {
  const track = getTrack();
  const b = track.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const elev = track.elevationRange();
  const baseY = elev.min - BASE_DROP;

  // 赛道中心线采样（与 FarHills 一致：每 ~64m）
  const stride = Math.max(1, Math.round(64 / track.spacing));
  const samples: number[] = [];
  for (let i = 0; i < track.count; i += stride) {
    samples.push(track.center[i * 3] - cx, track.center[i * 3 + 2] - cz);
  }

  // 各圈逐角度 radius / 脊线高（V130：环数由 RINGS 决定，含 FarHills 里真实的第二圈）
  const ringRadii: number[][] = RINGS.map(() => []);
  const ringRidge: number[][] = RINGS.map(() => []);
  const nearRadius: number[] = [];
  const supportArr: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const th = (i / SEGMENTS) * Math.PI * 2;
    const dx = Math.sin(th);
    const dz = Math.cos(th);
    let support = 0;
    for (let k = 0; k < samples.length; k += 2) {
      const p = samples[k] * dx + samples[k + 1] * dz;
      if (p > support) support = p;
    }
    supportArr.push(support);
    nearRadius.push(Math.max(RINGS[0].rFloor, support * RINGS[0].scale + BUFFER * RINGS[0].bufScale));
  }
  for (let ring = 0; ring < RINGS.length; ring++) {
    const spec = RINGS[ring];
    for (let i = 0; i < SEGMENTS; i++) {
      const th = (i / SEGMENTS) * Math.PI * 2;
      // V130：与 FarHills.buildRing 逐位一致（第二圈半径 = 近环 + 绝对偏移，不能写比例）
      const radius = spec.offsetFromNear !== null
        ? Math.max(spec.rFloor, nearRadius[i] + spec.offsetFromNear)
        : Math.max(spec.rFloor, supportArr[i] * spec.scale + BUFFER * spec.bufScale);
      const base = spec.h[0] + (spec.h[1] - spec.h[0]) * ridgeShape(th, spec.phase);
      const mod = spec.modAmp > 0 ? 1 + spec.modAmp * (2 * ridgeShape(th, 1.7) - 1) : 1;
      ringRadii[ring].push(radius);
      ringRidge[ring].push(baseY + base * spec.heightMul * mod + BASE_DROP);
    }
  }

  it('输出几何与雾遮蔽数值', () => {
    const fog = ACTIVE_ENV.fog;
    // eslint-disable-next-line no-console
    console.log('[probe] track bounds', JSON.stringify(b));
    // eslint-disable-next-line no-console
    console.log('[probe] bbox center', cx.toFixed(0), cz.toFixed(0), 'elev', elev.min.toFixed(1), elev.max.toFixed(1));
    // eslint-disable-next-line no-console
    console.log('[probe] baseY', baseY.toFixed(1), 'fog', fog.near, fog.far);

    // 支撑函数最大值（赛道最远投影）
    let supportMax = 0;
    for (let i = 0; i < SEGMENTS; i++) {
      const th = (i / SEGMENTS) * Math.PI * 2;
      const dx = Math.sin(th);
      const dz = Math.cos(th);
      let s = 0;
      for (let k = 0; k < samples.length; k += 2) {
        const p = samples[k] * dx + samples[k + 1] * dz;
        if (p > s) s = p;
      }
      if (s > supportMax) supportMax = s;
    }
    // eslint-disable-next-line no-console
    console.log('[probe] supportMax(赛道最远投影)', supportMax.toFixed(0));

    // 相机高度代表：车顶/追随机位 y≈+2.2m（相对赛道中心 y=0 基准）
    const camY = 2.2;
    const stats: RingStat[] = [];
    for (let ring = 0; ring < RINGS.length; ring++) {
      const rMin = Math.min(...ringRadii[ring]);
      const rMax = Math.max(...ringRadii[ring]);
      const rYMin = Math.min(...ringRidge[ring]);
      const rYMax = Math.max(...ringRidge[ring]);
      // 仰角 = atan((ridgeY - camY) / radius)，取脊线在半径最近处（仰角最大）
      let maxElev = 0;
      let minElev = 90;
      for (let i = 0; i < SEGMENTS; i++) {
        const r = ringRadii[ring][i];
        const y = ringRidge[ring][i];
        const elevDeg = (Math.atan2(y - camY, r) * 180) / Math.PI;
        if (elevDeg > maxElev) maxElev = elevDeg;
        if (elevDeg < minElev) minElev = elevDeg;
      }
      stats.push({ idx: ring, radiusMin: rMin, radiusMax: rMax, ridgeYMin: rYMin, ridgeYMax: rYMax, ridgeMaxElevDeg: maxElev, ridgeMinElevDeg: minElev });
    }

    for (const s of stats) {
      const tag = RINGS[s.idx].name + (RINGS[s.idx].rendered ? '' : '（无渲染意义）');
      // eslint-disable-next-line no-console
      console.log(
        `[probe] ${tag}: radius ${s.radiusMin.toFixed(0)}~${s.radiusMax.toFixed(0)}m  ` +
          `ridgeY ${s.ridgeYMin.toFixed(0)}~${s.ridgeYMax.toFixed(0)}m  ` +
          `仰角 ${s.ridgeMinElevDeg.toFixed(2)}°~${s.ridgeMaxElevDeg.toFixed(2)}°  ` +
          `3D距离 ${Math.hypot(s.radiusMin, s.ridgeYMin - camY).toFixed(0)}~${Math.hypot(s.radiusMax, s.ridgeYMax - camY).toFixed(0)}m`
      );
      // 断言：所有远山环都在雾 far 之外（3D 距离 > fog.far => 100% 雾色）
      const minDist = Math.hypot(s.radiusMin, Math.abs(s.ridgeYMin - camY));
      expect(minDist).toBeGreaterThan(fog.far);
      // V130 硬约束：**第二圈**（环内更近那道，rFloor > R_MIN）半径下限必须对 fog.far 留 ≥200m 余量
      //   （第二圈 = max(R_MIN+220, support*0.92+BUFFER*0.60) ⇒ 2420m，见 FarHills.RING_SPECS）
      if (RINGS[s.idx].rFloor > R_MIN) expect(s.radiusMin).toBeGreaterThan(2400);
    }
  });

  it('各圈谷底处，外层脊线是否高出内层脊线（可见点缀量）', () => {
    // ⚠ 历史探针口径：FarHills 实际只建近环，外环/第三圈三圈可见性**无渲染意义**
    // （远山环仅近环参与天际线）。本断言保留作几何表征，不作为渲染验收。
    const camY = 2.2;
    // 对每个角度，计算「近环脊线仰角」与「外环/第三圈脊线仰角」之差
    let outerAboveNear = 0;
    let thirdAboveNear = 0;
    let outerMaxOver = 0;
    let thirdMaxOver = 0;
    for (let i = 0; i < SEGMENTS; i++) {
      const nearElev = (Math.atan2(ringRidge[0][i] - camY, ringRadii[0][i]) * 180) / Math.PI;
      const outerElev = (Math.atan2(ringRidge[1][i] - camY, ringRadii[1][i]) * 180) / Math.PI;
      const thirdElev = (Math.atan2(ringRidge[2][i] - camY, ringRadii[2][i]) * 180) / Math.PI;
      if (outerElev > nearElev) { outerAboveNear++; if (outerElev - nearElev > outerMaxOver) outerMaxOver = outerElev - nearElev; }
      if (thirdElev > nearElev) { thirdAboveNear++; if (thirdElev - nearElev > thirdMaxOver) thirdMaxOver = thirdElev - nearElev; }
    }
    // eslint-disable-next-line no-console
    console.log(
      `[probe] 历史探针，无渲染意义 · 外环高出近环: ${outerAboveNear}/${SEGMENTS} 段, 最大超出 ${outerMaxOver.toFixed(2)}°; ` +
        `第三圈高出近环: ${thirdAboveNear}/${SEGMENTS} 段, 最大超出 ${thirdMaxOver.toFixed(2)}°`
    );
    // 断言：外环/第三圈只在近环谷底方向少量露出（最大超出 < 3°）
    expect(outerMaxOver).toBeLessThan(3);
    expect(thirdMaxOver).toBeLessThan(3);
  });

  it('赛道全周相机可达域：外环/第三圈被近环遮挡的可见性扫描', () => {
    // ⚠ 历史探针口径：FarHills 实际只建近环，外环/第三圈三圈可见性**无渲染意义**。
    // 本断言保留作几何表征，不作为渲染验收。
    const camY = 2.2;
    // 赛道每个采样点作相机位置；对每个方向的远山墙做「上边缘仰角」对比。
    // 相机只在环内（赛道半径 << 近环半径），看向外环/第三圈若其仰角 <= 近环仰角 + 0.05°
    // 则被近环遮挡（同雾色下不可辨）。统计露出比例与最大露出角。
    const DIRS = 90; // 方向粗粒度
    let outerVisibleSamples = 0;
    let thirdVisibleSamples = 0;
    let total = 0;
    let outerMaxExpose = 0;
    let thirdMaxExpose = 0;
    for (let i = 0; i < track.count; i += 4) {
      const px = track.center[i * 3] - cx;
      const pz = track.center[i * 3 + 2] - cz;
      for (let d = 0; d < DIRS; d++) {
        const th = (d / DIRS) * Math.PI * 2;
        const dx = Math.sin(th);
        const dz = Math.cos(th);
        // 该方向各环墙的径向位置（取该方向角度索引对应的 radius/ridgeY）
        // 环的 θ 网格与方向对齐（SEGMENTS=240，DIRS=90 用最近索引近似）
        const nearIdx = Math.round((th / (Math.PI * 2)) * SEGMENTS) % SEGMENTS;
        const outerIdx = Math.round((th / (Math.PI * 2)) * SEGMENTS) % SEGMENTS;
        const thirdIdx = Math.round((th / (Math.PI * 2)) * SEGMENTS) % SEGMENTS;
        // 相机到该方向环墙的切向投影距离（环墙在 radius 处，相机在 px,pz）
        const nearR = ringRadii[0][nearIdx];
        const outerR = ringRadii[1][outerIdx];
        const thirdR = ringRadii[2][thirdIdx];
        const nearDist = Math.max(1, nearR - (px * dx + pz * dz));
        const outerDist = Math.max(1, outerR - (px * dx + pz * dz));
        const thirdDist = Math.max(1, thirdR - (px * dx + pz * dz));
        const nearElev = (Math.atan2(ringRidge[0][nearIdx] - camY, nearDist) * 180) / Math.PI;
        const outerElev = (Math.atan2(ringRidge[1][outerIdx] - camY, outerDist) * 180) / Math.PI;
        const thirdElev = (Math.atan2(ringRidge[2][thirdIdx] - camY, thirdDist) * 180) / Math.PI;
        total++;
        if (outerElev > nearElev + 0.05) {
          outerVisibleSamples++;
          if (outerElev - nearElev > outerMaxExpose) outerMaxExpose = outerElev - nearElev;
        }
        if (thirdElev > nearElev + 0.05) {
          thirdVisibleSamples++;
          if (thirdElev - nearElev > thirdMaxExpose) thirdMaxExpose = thirdElev - nearElev;
        }
      }
    }
    // eslint-disable-next-line no-console
    console.log(
      `[probe] 历史探针，无渲染意义 · 赛道全周扫描: 外环可见 ${outerVisibleSamples}/${total} (${((outerVisibleSamples / total) * 100).toFixed(1)}%), ` +
        `最大露出 ${outerMaxExpose.toFixed(2)}°; 第三圈可见 ${thirdVisibleSamples}/${total} ` +
        `(${((thirdVisibleSamples / total) * 100).toFixed(1)}%), 最大露出 ${thirdMaxExpose.toFixed(2)}°`
    );
    // 断言：外环/第三圈从赛道可达域的最大露出角低于肉眼可辨的远景细带阈值。
    // 0.5° ≈ 5px @720p(68°FOV)（0.1°≈1px），0.15°/0.38° 均远低于此 ⇒ 砍掉不破坏观感。
    expect(outerMaxExpose).toBeLessThan(0.5);
    expect(thirdMaxExpose).toBeLessThan(0.5);
    expect(outerVisibleSamples / total).toBeLessThan(0.2);
    expect(thirdVisibleSamples / total).toBeLessThan(0.2);
  });
});
