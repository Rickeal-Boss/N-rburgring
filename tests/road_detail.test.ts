/**
 * V75 赛道道路 / 路肩-栏杆细节化回归（用户指令「细节条件继续细节化」）。
 *
 * 本测试**只断言纯数值契约**（无 three / 无 DOM，Node 可复算）：
 *  1) 锁定契约零破坏：KERB_LIP=0.15 / ROAD_CROWN=0.12 / SHOULDER_OUTER=11.6 /
 *     SHOULDER_Y_OUTER=−0.35 / SHOULDER_INNER_Y=−0.02（数值逐位相同，仅去硬编码）；
 *  2) 穿模红线：土路肩外缘 11.6 > 车走廊半宽 11.106（余 0.494m）；反光片内缘 11.115 不变；
 *  3) **V76 渲染/物理同源**：`surfaceHeight` 在 8.85→11.6 满足
 *     `|shoulderSurfaceY(lat) − (surfaceHeight − center.y)| < 1e-6`（crown=0 段，right.y=0）；
 *     8.4 处 = KERB_LIP（与路缘分支连续）；8.4~8.85 窄带（路缘外立面）物理−渲染 ∈(0,0.17]；
 *  4) UV 世界尺度口径：路肩 160 px/m（横）/ 128 px/m（纵）、路缘 128 px/m、护栏 128 px/m（纵）；
 *  5) 贴图导出存在（源级守卫，防止后续重构把细节图删掉而无人察觉）。
 *
 * ⚠ 不断言像素（铁律：拟真符号/幅值必须数值化，vision/像素对 <1° 细动作不可靠）。
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  KERB_LIP,
  ROAD_CROWN,
  SHOULDER_INNER_Y,
  SHOULDER_OUTER,
  SHOULDER_Y_OUTER,
  shoulderSurfaceY,
  surfaceHeight,
  terrainHeight
} from '../src/track/surface';
import { getTrack, resetTrack, setTrackMode, selectApexes } from '../src/track/nordschleife';
import { gravelOuter } from '../src/track/guardrail';
import {
  KERB_WEAR_ALPHA_BASE,
  KERB_WEAR_EDGE_ALPHA,
  KERB_WEAR_RADIUS_BASE,
  LodSplitter,
  buildRailEndTriangles,
  buildRoadSurfaceGeometry,
  computeRailEndSpecs,
  kerbTexture,
  raceLineShade
} from '../src/render/Track';
import {
  ROAD_TEX_ANISOTROPY,
  RUT_BAND_ALPHA_BASE_MIN,
  RUT_EDGE_ALPHA,
  RUT_SEG_COUNT,
  RUST_EDGE_ALPHA,
  RUST_RADIUS_BASE,
  SHARP_EDGE_LINE_PX,
  SHARP_EDGE_PX,
  SHARP_STROKE_PX
} from '../src/render/scene/roadTexture';
import * as THREE from 'three';


const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

/** 车走廊半宽（Drive.railLimit 10.1 + 车半宽 1.006）—— 穿模红线 */
const CORRIDOR_HALF = 11.106;
/** 护栏反光片内缘（guardrailLateral 11.2 − 0.06 − 半厚 0.025） */
const REFL_INNER = 11.115;

describe('V75 锁定契约零破坏', () => {
  it('KERB_LIP / ROAD_CROWN 数值不变', () => {
    expect(KERB_LIP).toBe(0.15);
    expect(ROAD_CROWN).toBe(0.12);
  });

  it('SHOULDER_OUTER / SHOULDER_Y_OUTER / SHOULDER_INNER_Y 逐位等于原硬编码', () => {
    expect(SHOULDER_OUTER).toBe(11.6);
    expect(SHOULDER_Y_OUTER).toBe(-0.35);
    expect(SHOULDER_INNER_Y).toBe(-0.02);
  });

  it('土路肩外缘不侵入车走廊（11.6 > 11.106）', () => {
    expect(SHOULDER_OUTER).toBeGreaterThan(CORRIDOR_HALF);
    expect(SHOULDER_OUTER - CORRIDOR_HALF).toBeGreaterThan(0.49);
  });

  it('反光片内缘仍在红线之外（11.115 > 11.106，余 9mm）', () => {
    expect(REFL_INNER).toBeGreaterThan(CORRIDOR_HALF);
    expect(REFL_INNER - CORRIDOR_HALF).toBeCloseTo(0.009, 6);
  });
});

describe('V76 路肩剖面 · 渲染/物理同源（唯一真源 shoulderSurfaceY）', () => {
  /**
   * V75.1 遗留 P2 已修：原 `surfaceHeight` 在 |lat|>8.4 是「路缘顶 +0.15 平滑落到
   * terrainHeight(−0.39)」⇒ 深路肩 |lat|∈[9.4,10.1] 物理 Y 比渲染低 **0.221m @9.75**
   * ⇒ 车「陷进土里」。V76 把渲染/物理都收敛到 `shoulderSurfaceY()`：
   *   8.4→8.85 路缘顶 sstep 落到剖面；8.85→11.6 直接取剖面（与 ribbon 逐位同源）；
   *   11.6→13.0 sstep 落到 terrainHeight。
   *
   * ⚠ 口径（team-lead 修正版）：渲染 ribbon 在 [8.4,11.6] 就是线性 −0.02→−0.35
   *   （2 列 strip，ribbon 拓扑/数值本轮零改动），物理 `shoulderY = roadY + shoulderSurfaceY(ax)`
   *   直接相加（不乘 up.y）⇒ 四断面（right.y=0、crown=0）上
   *   `|shoulderSurfaceY − (surfaceHeight − center.y)| < 1e-6` 成立。
   * ⚠ 8.4~8.85 的 0.45m 窄带是**路缘外立面**所在：物理 = 路缘顶 +0.15 高于渲染 ≤0.17m，
   *   读作「刚压过路缘顶」，**预期且可接受**（8.4 处物理−渲染 = 0.17m）。
   * ⚠ Karussell 陡 bank（up.y≈0.951）处 ribbon y 列乘 up.y、物理直接相加 ⇒ 残差 −0.017m，
   *   属 V75.1 既有约定差（路缘顶同法），非本轮引入。
   */
  it('shoulderSurfaceY 端点逐位等于原常量（8.4→−0.02、11.6→−0.35）', () => {
    expect(shoulderSurfaceY(8.4)).toBe(SHOULDER_INNER_Y);
    expect(shoulderSurfaceY(SHOULDER_OUTER)).toBe(SHOULDER_Y_OUTER);
    // 线性中段（原 shoulderY 口径）
    expect(shoulderSurfaceY(10.0)).toBeCloseTo(-0.02 + (1.6 / 3.2) * -0.33, 9);
    // 钳制
    expect(shoulderSurfaceY(7.0)).toBe(SHOULDER_INNER_Y);
    expect(shoulderSurfaceY(99)).toBe(SHOULDER_Y_OUTER);
  });

  it('8.85→11.6：|render − (surfaceHeight − center.y)| < 1e-6（crown=0 段）', () => {
    const track = getTrack();
    for (const s of [18350, 18500, 18700, 18800]) {
      const f = track.at(s);
      expect(f.right.y).toBe(0); // 四断面均无 bank ⇒ crown=0、right.y=0
      for (const lat of [8.85, 9.0, 9.4, 9.75, 10.1, 11.0, 11.6]) {
        const physRel = surfaceHeight(s, lat) - f.center.y;
        const renderRel = shoulderSurfaceY(lat); // 渲染 = center.y + right.y·lat + up.y·shoulderY
        expect(Math.abs(renderRel - physRel)).toBeLessThan(1e-6);
      }
    }
  });

  it('8.4 处 = KERB_LIP（与路缘分支连续、不塌）', () => {
    const track = getTrack();
    for (const s of [18350, 18500, 18700, 18800]) {
      const f = track.at(s);
      expect(surfaceHeight(s, 8.4) - f.center.y).toBeCloseTo(KERB_LIP, 9);
      // 8.4 两侧连续（路缘平台 → 混合带起点）
      expect(Math.abs(surfaceHeight(s, 8.4 + 1e-6) - surfaceHeight(s, 8.4 - 1e-6))).toBeLessThan(1e-3);
    }
  });

  it('8.4~8.85 路缘外立面窄带：物理 − 渲染 ∈ (0, 0.17]', () => {
    // ⚠ 第三参 timeout=20000ms（V115 root cause，与 tests/v90_halfwidth.test.ts:106-111、
    // 以及**本文件下一条 it**（「全程连续无 Y 台阶」30s）同一约定）：
    // ① 循环体 `for (lat = 8.4+1e-4; lat <= 8.85; lat += 1e-4)` 每次迭代 **4500 次** × 4 个 s
    //    ⇒ **18,020 次 surfaceHeight / 18,028 次 expect**（已复算：每 s = 3+1+4500+1 次
    //    surfaceHeight、6+4500+1 次 expect；数字不是估的，别改成"≈1.8 万"以外的口径）。
    //    纯 CPU 密集（surfaceHeight 内部走 terrainHeight/gridInterp），不是 I/O。
    // ② 实测（同机）：孤立单跑 **909ms** / `npm test` 全量 fork 池并行 **>5000ms（争用 >5.5×）**
    //    ⇒ 默认 5s 线必红 / 显式 20s 线内通过。
    // ③ 因果证据（防被当成"随手调大"）：把上面 columns_single_source 那条超时修好之后，
    //    **本条仍然红**，而那条在同两次红跑里都是 ✓ 2630ms 通过 ⇒ 这是**另一条**既存脆弱点，
    //    不是同一个用例的余波。
    // 断言（∈ (0, 0.17]）与扫描步长一个字节未动：本条治的是**超时**，不是断言。
    const track = getTrack();
    for (const s of [18350, 18500, 18700, 18800]) {
      const f = track.at(s);
      for (const lat of [8.4, 8.6, 8.8]) {
        const d = surfaceHeight(s, lat) - f.center.y - shoulderSurfaceY(lat);
        expect(d).toBeGreaterThan(0);
        expect(d).toBeLessThanOrEqual(KERB_LIP - SHOULDER_INNER_Y + 1e-9); // ≤0.17
      }
      // 窄带内单调外降
      let prev = surfaceHeight(s, 8.4);
      for (let lat = 8.4 + 1e-4; lat <= 8.85; lat += 1e-4) {
        const y = surfaceHeight(s, lat);
        expect(y).toBeLessThanOrEqual(prev + 1e-9);
        prev = y;
      }
      // 8.85 处与剖面逐位相等（混合带终点 ⇒ 渲染值）
      expect(Math.abs(surfaceHeight(s, 8.85) - f.center.y - shoulderSurfaceY(8.85))).toBeLessThan(1e-6);
    }
  }, 20000);

  it('全程连续无 Y 台阶（8.0→13.2 @0.1mm 扫描，单步 <1e-3）', () => {
    // ⚠ 0.1mm × 5.2m × 4 s 值 ≈ 20.8 万次 surfaceHeight（其中 ~30% 经 terrainHeight/gridInterp），
    //   实测 ~5.3s 逼近 vitest 默认 5s 超时 ⇒ 显式放宽到 30s（不改断言/扫描，只防机器负载误杀）。
    for (const s of [18350, 18500, 18700, 18800]) {
      let prev = surfaceHeight(s, 8.0);
      for (let lat = 8.0 + 1e-4; lat <= 13.2; lat += 1e-4) {
        const y = surfaceHeight(s, lat);
        expect(Math.abs(y - prev)).toBeLessThan(1e-3);
        prev = y;
      }
      // 13.0 之后 = 纯地形
      expect(Math.abs(surfaceHeight(s, 13.5) - terrainHeight(s, 13.5))).toBeLessThan(1e-12);
    }
  }, 30000);

  it('路肩带内 surfaceHeight 单调外降（无台阶/翻边）', () => {
    const track = getTrack();
    const s = 18350; // 无 bank 直道
    let prev = surfaceHeight(s, 8.4);
    for (let lat = 8.5; lat <= SHOULDER_OUTER + 1e-9; lat += 0.1) {
      const y = surfaceHeight(s, lat);
      expect(y).toBeLessThanOrEqual(prev + 1e-6);
      prev = y;
    }
    expect(track.length).toBeGreaterThan(20000);
  });

  it('8.4 处 surfaceHeight 与路缘顶连续（KERB_LIP 平台 → 土路肩起点）', () => {
    const s = 18350;
    const yIn = surfaceHeight(s, 8.4 - 1e-6);
    const yOut = surfaceHeight(s, 8.4 + 1e-6);
    expect(Math.abs(yOut - yIn)).toBeLessThan(1e-3);
  });

  it('|x|≤24 起伏恒 0 不破（8.4→13.0 剖面不含地形起伏项）', () => {
    // 同 s 下 11.6 处物理 = center.y + shoulderY（地形起伏在 |x|≤24 恒 0）
    const track = getTrack();
    for (const s of [18350, 18500, 18700, 18800]) {
      const f = track.at(s);
      expect(Math.abs(surfaceHeight(s, 11.6) - (f.center.y + SHOULDER_Y_OUTER))).toBeLessThan(1e-9);
    }
  });
});

describe('V75 UV 世界尺度口径（px/m）', () => {
  it('路肩：横向 512px / 3.2m = 160 px/m；纵向 512px / 4m = 128 px/m', () => {
    const across = 512 / (SHOULDER_OUTER - 8.4);
    const along = 512 / 4;
    expect(across).toBeCloseTo(160, 6);
    expect(along).toBeCloseTo(128, 6);
    // 旧版口径（256² 近白噪点 + vScale=6 + 横向 1 循环）⇒ 纵向仅 42.7 px/m、
    // 噪点被拉成 6m 长条；新版 128 px/m ⇒ 颗粒尺度真实（3 倍密度）
    expect(along).toBeGreaterThan(256 / 6);
  });

  it('路缘：256px / 2m = 128 px/m（旧版 128px / 4m = 32 px/m）', () => {
    expect(256 / 2).toBe(128);
    expect(128 / 4).toBe(32);
  });

  it('护栏：横向 u = 梁高 0..1（0.10m）、纵向 v = s/4 ⇒ 128 px/m', () => {
    expect(512 / 4).toBe(128);
    // 梁高方向 64px / 0.10m（只提供压筋明暗，不参与颗粒尺度）
    expect(64 / 0.1).toBeGreaterThan(128);
  });
});

describe('V75 细节贴图源级守卫（防重构静默删除）', () => {
  const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('roadTexture 导出 shoulderTexture / armcoTexture', () => {
    expect(roadTex).toMatch(/export function shoulderTexture\(/);
    expect(roadTex).toMatch(/export function armcoTexture\(/);
  });

  it('路肩材质已接 shoulderTexture 且 UV 用世界尺度（vScale 4）', () => {
    expect(trackSrc).toMatch(/shoulderTexture\(anisotropy\)/);
    expect(trackSrc).toMatch(/strip\(8\.4, -0\.02, SHOULDER_OUTER, SHOULDER_Y_OUTER\), 4, 4\)/);
  });

  it('护栏梁用独立 beamMat（立柱仍用无贴图 railMat）', () => {
    expect(trackSrc).toMatch(/map: armcoTexture\(anisotropy\)/);
    // R4 · 梁按弧长分块（splitRibbonByRings → mergeSafe → addRibbonChunkMeshes），端头三角独立 mesh
    expect(trackSrc).toMatch(/addRibbonChunkMeshes\(this\.group, beamChunks, beamMat, 'guardrail-beam', true/);
    expect(trackSrc).toMatch(/new THREE\.Mesh\(beamEndGeo, beamMat\)/);
    expect(trackSrc).toMatch(/new THREE\.InstancedMesh\(postGeo, railMat, postCount\)/);
  });

  it('路缘 vScale 由 4 改 2（2m 一循环）', () => {
    expect(trackSrc).toMatch(/buildRibbon\(kerbColsL, 4, 2\)/);
    expect(trackSrc).toMatch(/buildRibbon\(kerbColsR, 4, 2\)/);
  });
});
describe('V99 法线通道取舍（报告 §七.5 · 连续 5 轮零贡献）', () => {
  /**
   * 背景（报告 §七.5）：软渲染连续 5 轮零贡献（B_normal mean 0.0065 / gt8 0% / max 3.7），
   * 法线通道被裁定**移除**（用户「看不见部分无需下功夫」；真 GPU 留外审）。
   * ⚠ 只移除法线；**albedo 生成逻辑不动**（锐缘/锈斑/车辙亮脊单像素 max≥40 主载体）。
   * ⚠ 源级守卫：断言法线通道已移除（防静默回退/残留引用），且 albedo 契约常量仍在。
   */
  const roadTexSrc = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('法线通道已移除：roadTexture 无法线导出、Track 材质无 normalMap（albedo 保留）', () => {
    // 法线专用导出已删除（防静默回退）
    expect(roadTexSrc).not.toMatch(/NORMAL_STRENGTH/);
    expect(roadTexSrc).not.toMatch(/heightToNormalCanvas/);
    expect(roadTexSrc).not.toMatch(/normalTextureFromCanvas/);
    expect(roadTexSrc).not.toMatch(/roadNormalTexture/);
    expect(roadTexSrc).not.toMatch(/kerbNormalTexture/);
    expect(roadTexSrc).not.toMatch(/shoulderNormalTexture/);
    expect(roadTexSrc).not.toMatch(/armcoNormalTexture/);
    // Track 材质无 normalMap / normalScale（法线通道移除）
    /* V167 · 守卫收窄（**不是放松**，是把 V99 的适用范围写准）：
     * V99 的裁决对象是「沥青 / 路缘 / 路肩 / 护栏」四张 **baked** 法线贴图（软渲染连续
     * 5 轮零贡献）。V167 给 Karussell 混凝土（`concMat`）挂的是**另一类东西**：由独立
     * 512² 骨料高度场 Sobel 烘出的细节法线，与那四张无关，真机实测贡献 p50 +0.51 /
     * p90 +1.00（分离实验：`CONC_NORMAL_SCALE` 归零后 p50 1.79→1.28）。
     * ⇒ 由「整文件禁词」改为「**按行豁免**」：只有明确属于混凝土细节层的行可以出现
     *   `normalMap` / `normalScale`，其余全文仍受约束 —— 任何人把 normalMap 加回
     *   kerb/shoulder/armco 的材质行（不含 `concMat`/`concDetail` 标识符）立即变红。
     *   （V168 起 `roadMat` 也进了白名单，见下一块注释 —— 那条人工闸门仍在。）
     * 另加两条**正向锁**：豁免不是空洞，混凝土那两行必须真的在（删掉也不许变绿）。 */
    /* V168 · 白名单再扩一项：沥青路面（`roadMat`）获准挂**独立 512² 骨料细节法线**
     * （`getAggregateDetailTextures()`，与混凝土同一份烘焙，零新纹理）。
     * V99 的裁决对象是「从 albedo 画布烘出的 baked 法线」—— 那类仍然由本块上面的
     * `roadNormalTexture` / `kerbNormalTexture` / `shoulderNormalTexture` / `armcoNormalTexture`
     * 四条断言封死（那些导出至今不存在）。本块只封「谁可以持有 normalMap 槽」。
     * ⚠ 新增第三个材质必须同时加进 ALLOWED 并加一条正向锁 —— 这是刻意的人工闸门。 */
    const ALLOWED_NORMAL_OWNERS = ['concMat', 'roadMat'];
    const normalLines = trackSrc.split('\n').filter((ln) => /normalMap|normalScale/.test(ln));
    const unexempt = normalLines.filter(
      (ln) => !ALLOWED_NORMAL_OWNERS.some((o) => ln.includes(o)) && !/concDetail|CONC_|roadDetail|ROAD_DETAIL/.test(ln)
    );
    expect(unexempt).toEqual([]);
    expect(trackSrc).toMatch(/concMat\.normalMap = concDetail\.normal;/);
    expect(trackSrc).toMatch(/concMat\.normalScale = new THREE\.Vector2\(CONC_NORMAL_SCALE, CONC_NORMAL_SCALE\);/);
    expect(trackSrc).toMatch(/roadMat\.normalMap = roadNormal;/);
    expect(trackSrc).toMatch(/roadMat\.normalScale = new THREE\.Vector2\(ROAD_DETAIL_NORMAL_SCALE, ROAD_DETAIL_NORMAL_SCALE\);/);
    // albedo 生成逻辑保留（契约常量仍在，主载体不因法线移除而删）
    expect(roadTexSrc).toMatch(/export const RUT_EDGE_ALPHA = 0\.5;/);
    expect(roadTexSrc).toMatch(/export const SHARP_EDGE_PX = 4;/);
  });
});

describe('V85 赛道细节（P1/P2）· 数值断言', () => {
  const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('路面裂缝 5 / 修补 5（每 12m tile，种子不动保确定性）', () => {
    expect(roadTex).toMatch(/const crackCount = 5;/);
    expect(roadTex).toMatch(/const patchCount = 5;/);
    // 种子不变（保确定性，只增条数）
    expect(roadTex).toMatch(/makeLcg\(0xa5c30d\)/); // crackRng
    expect(roadTex).toMatch(/makeLcg\(0x9b7de1\)/); // patchRng
  });

  it('路肩水冲沟 16 / 断续短沟 26（每 4m tile）', () => {
    expect(roadTex).toMatch(/for \(let i = 0; i < 16; i\+\+\)/);
    expect(roadTex).toMatch(/for \(let i = 0; i < 26; i\+\+\)/);
  });

  it('护栏端头三角 count=8 且内缘>11.106（4 窗 × 2 端头）', () => {
    resetTrack();
    setTrackMode('nordschleife');
    const specs = computeRailEndSpecs();
    expect(specs.length).toBe(8);
    for (const sp of specs) {
      // 端头内缘 = lat（只下压外折、不内移）≫ 11.106 穿模红线
      expect(sp.lat).toBeGreaterThan(11.106);
      expect(sp.lat).toBeCloseTo(14.5, 1); // 满值窗口边缘
    }
    // 几何：8 端 × 3 三角 × 3 索引 = 72，位置全部有限
    const geo = buildRailEndTriangles();
    expect((geo.getIndex() as { count: number }).count).toBe(72);
    const pos = geo.getAttribute('position') as { array: Float32Array };
    for (let i = 0; i < pos.array.length; i++) {
      expect(Number.isFinite(pos.array[i])).toBe(true);
    }
    // V87 P0-2 · 端头**真下压**语义锁（V86 P1-C 纠正：原 C/D ly=0.43 是水平外折楔非下压）。
    // 几何每端头 4 顶点顺序 = A(梁顶 0.83) / B(梁底 0.43) / C(下压外折点 0.05) / D(沿 tangent
    // 收尾 0.05)。用**高度差**避开 bank 基准平移（世界 y = center.y + up.y·ly，减 B 消 center）：
    //   · a−b = 梁高 0.40·up.y ≈ 0.40（端头在近直道，up.y≈1）；
    //   · |c−b| / |d−b| = 下压 0.38·up.y ≈ 0.38 > 0.30（C/D 真下压 ≥0.30m，读作 turned-down end）。
    const pp = geo.getAttribute('position') as unknown as { getY: (i: number) => number };
    for (let k = 0; k < 8; k++) {
      const a = pp.getY(k * 4);
      const b = pp.getY(k * 4 + 1);
      const c = pp.getY(k * 4 + 2);
      const d = pp.getY(k * 4 + 3);
      expect(a - b).toBeCloseTo(0.40, 2); // 梁高（0.40·up.y ≈ 0.40）
      expect(Math.abs(c - b)).toBeGreaterThan(0.30); // C 真下压 ≥0.30m
      expect(Math.abs(d - b)).toBeGreaterThan(0.30); // D 真下压 ≥0.30m
    }
    // V87 P0-2 · 南环不折回：computeRailEndSpecs 北环专用（RAIL_END_CENTERS 是北环现代径流弯
    // 特征，南环无现代弯、不生成端头 —— 否则 9500/12310 被 %L 折回 1703/4513 错位）。
    setTrackMode('suedschleife');
    expect(computeRailEndSpecs()).toHaveLength(0);
    setTrackMode('nordschleife');
  });

  it('弯心磨损带存在（racing-line 深磨：弯心色更暗）', () => {
    // 直道 0.32 → 满切入 0.18 → 弯心最深 0.06（读作深色积碳线）
    expect(raceLineShade(0)).toBeCloseTo(0.32, 9);
    expect(raceLineShade(0.006)).toBeCloseTo(0.18, 9);
    expect(raceLineShade(0.01)).toBeCloseTo(0.06, 9);
    expect(raceLineShade(0.01)).toBeLessThan(raceLineShade(0.006)); // 弯心更深
    // 源级守卫：深磨代码存在（防重构删除）+ 并入既有 racing-line IM（+0 DC）
    expect(trackSrc).toMatch(/raceLineShade\(ac\)/);
    expect(trackSrc).toMatch(/RACE_WEAR_DARKEN/);
    expect(trackSrc).toMatch(/marks\.setColorAt\(idx, col\)/);
  });

  it('反光片微反光增强（B3 · emissive 0x2c2a24，黄昏/夜视更亮）', () => {
    expect(trackSrc).toMatch(/emissive: 0x2c2a24/);
  });

  it('路缘石分段磨边（B4 · 红白交界 1px 深灰，读作磨边/污渍）', () => {
    expect(trackSrc).toMatch(/rgba\(48,44,40,0\.72\)/);
    expect(trackSrc).toMatch(/V85 · B4 红白交界边缘磨边/);
  });
});

describe('V93 环境可见细节（贴图 · 用户指令「环境可见细节提升」）· 源级守卫（防重构静默删除）', () => {
  /**
   * 背景（team-lead 延续任务）：V93 为路肩/护栏/路缘三处贴图补细节（赛车线车辙 /
   * 渐变锈斑泥渍 / 红白漆面磨损斑驳），全部贴图烘焙 ⇒ +0 tri/+0 DC。本块源级守卫锁定
   * 新增细节代码存在（独立新种子 + 特征模式串），防后续重构把细节静默删掉而无人察觉。
   * ⚠ 铁律：新增纹理元素必须独立新种子（0x7c2f9a / 0xd4e7b3 / 0x9e2c5b），不扰既有序列。
   */
  const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('路肩赛车线车辙：独立新种子 + 两条磨损带（0.08~0.36 / 0.54~0.82，V94 加宽 0.10u→0.28u≈0.90m）', () => {
    expect(roadTex).toMatch(/makeLcg\(0x7c2f9a\)/); // 独立新种子（不扰既有 rng）
    expect(roadTex).toMatch(/const rutBands/);
    expect(roadTex).toMatch(/\[0\.08, 0\.36\]/);
    expect(roadTex).toMatch(/\[0\.54, 0\.82\]/);
    // 暗/亮交替段（RUT_SEG_COUNT=4 段整除 H=512 ⇒ v 无缝；V94 8→4 加尺度，防 mip 抹平）
    expect(roadTex).toMatch(/const SEGS = RUT_SEG_COUNT;/);
  });

  it('护栏渐变锈斑/泥渍：独立新种子 + 暖褐斑（沿 u 渐隐）', () => {
    expect(roadTex).toMatch(/makeLcg\(0xd4e7b3\)/); // 独立新种子
    expect(roadTex).toMatch(/rgba\(122,96,70/); // 锈色
    expect(roadTex).toMatch(/rgba\(110,104,80/); // 泥色
  });

  it('路缘红白漆面磨损斑驳：独立新种子 + 低 alpha 露底灰斑', () => {
    expect(trackSrc).toMatch(/makeLcg\(0x9e2c5b\)/); // 独立新种子（不扰既有 chip/random）
    expect(trackSrc).toMatch(/V93 · 红白漆面磨损斑驳/);
  });

  it('三处细节全部贴图烘焙（零新增 mesh/材质/DC 的源级佐证：未新增 InstancedMesh/几何创建调用）', () => {
    // 源级佐证：roadTexture/Track 的贴图细节只调用 canvas 绘制（无新 mesh 构造）。
    // 具体 +0 tri/+0 DC 由「贴图烘焙不改几何」纪律保证（本块只防细节被删）。
    expect(roadTex).toMatch(/makeLcg\(0x7c2f9a\)/);
    expect(trackSrc).toMatch(/makeLcg\(0x9e2c5b\)/);
  });

  it('岩石距离 LOD 源级守卫（V93 续做 · 主理人裁决「砍看不见」落地，防重构静默删除）', () => {
    const scenerySrc = readFileSync(resolve(ROOT, 'src/render/Scenery.ts'), 'utf8');
    // R10 分块 + 逐块 LOD：LodSplitter 仍以 300/360 双阈包装岩石块（hi=Dodecahedron 36 tri，
    // lo=远距低模 Icosahedron(1,0) 20 tri），只是对象从整圈 IM 变为每块 sub IM。
    expect(scenerySrc).toMatch(/const rockChunks = chunkInstancedByArc\(rocks, 1300\)/);
    expect(scenerySrc).toMatch(/new LodSplitter\(sub, farRockGeo, 300, 360\)/);
    expect(scenerySrc).toMatch(/const farRockGeo = new THREE\.IcosahedronGeometry\(1, 0\)/);
    expect(scenerySrc).toMatch(/group\.add\(rockLod\.lo\)/);
    expect(scenerySrc).not.toMatch(/group\.add\(rocks\);/);
    // 计数守恒：LodSplitter._apply 把全部 n 实例分写 hi/lo ⇒ hi.count+lo.count=n 恒成立
    // （源码级守卫：LodSplitter 的 _total 与 _apply 存在，位置序列由既有 LCG 决定不重排）。
    const trackSrc2 = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    expect(trackSrc2).toMatch(/_total\(\): number \{/);
    expect(trackSrc2).toMatch(/this\.hi\.count \+ this\.lo\.count/);
  });
});

describe('V94 · 数值即契约守卫（防削弱 · 审查 §七.3 · S1 修复）', () => {
  /**
   * 背景（审查 §4.3 / §七.3）：既有 V93 守卫是纯字符串（`toMatch(/makeLcg(0x7c2f9a)/)` 等），
   * 「防删不防削弱」—— S1 影子把三处新增绘制的 alpha 全置 0、细节完全消失，5 条用例仍全绿。
   * 本块把「可辨度参数」提为**具名导出常量**（roadTexture / Track），绘制引用这些常量，
   * 测试 import 断言其值达到「可见」门槛 —— 删/削弱/调淡任一即红（**数值即契约，防削弱**）。
   * ⚠ 本仓 vitest 纯 node 无 canvas 依赖（makeCanvas 用 document.createElement）—— 数值契约
   *   守卫是 §七.3 的零依赖落地（真实像素守卫留待外部视觉审查/后续，勿引入 @napi-rs/canvas）。
   * ⚠ V99 · 法线通道已移除（报告 §七.5）—— albedo 契约常量改动不再连带 normalMap，
   *   仅直接决定可见细节（单像素 max≥40 主载体）。
   */
  it('路肩车辙：基底 α≥0.25、SEGS≤4（加对比/加尺度，默认 chase gt8≥0.3% 目标）', () => {
    expect(RUT_BAND_ALPHA_BASE_MIN).toBeGreaterThanOrEqual(0.25);
    expect(RUT_SEG_COUNT).toBeLessThanOrEqual(4);
  });

  it('护栏锈斑：半径≥10px（加尺度，梁高 64px ⇒ ≥16%）', () => {
    expect(RUST_RADIUS_BASE).toBeGreaterThanOrEqual(10);
  });

  it('路缘磨损：半径≥6px、α≥0.20（加尺度/加对比）', () => {
    expect(KERB_WEAR_RADIUS_BASE).toBeGreaterThanOrEqual(6);
    expect(KERB_WEAR_ALPHA_BASE).toBeGreaterThanOrEqual(0.2);
  });

  it('V95 局部高对比：锐利亮缘 α≥0.4、磨损斑描边 α≥0.35（单像素差>40 目标）', () => {
    // 审查 §七.5：V94 单像素 max 32<40（大面积低对比偏移），V95 补局部高对比
    // （车辙带锐利亮缘 + 磨损斑锐利描边）。数值即契约：削弱/置 0 直接改契约即红。
    expect(RUT_EDGE_ALPHA).toBeGreaterThanOrEqual(0.4);
    expect(KERB_WEAR_EDGE_ALPHA).toBeGreaterThanOrEqual(0.35);
  });

  it('V95 绘制端确实引用契约常量（S1b/S6 反例验红）', () => {
    // 背景（审查 §4.1/§五）：既有 V94 守卫锁「声明值」不锁「绘制是否消费常量」—— S1b 影子把
    // 绘制点常量引用换成硬编码 alpha=0、S6 影子把 rockLod.lo.visible=false，声明值一字不改仍全绿。
    // 本块锁**绘制端引用关系**：四个绘制表达式必须引用契约常量名，S1b/S6 影子在此变红。
    const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
    const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    // 路肩车辙暗色压痕基底引用 RUT_BAND_ALPHA_BASE_MIN（S1b 影子替换成 0+ 即红）
    expect(roadTex).toMatch(/const darkBase = \(RUT_BAND_ALPHA_BASE_MIN \+/);
    // armco 锈斑半径引用 RUST_RADIUS_BASE（绘制消费常量，防「radius=0 仍绿」）
    expect(roadTex).toMatch(/const r = RUST_RADIUS_BASE \+/);
    // 路缘磨损斑半径/alpha 引用 KERB_WEAR_RADIUS_BASE / KERB_WEAR_ALPHA_BASE
    expect(trackSrc).toMatch(/const wr = KERB_WEAR_RADIUS_BASE \+/);
    expect(trackSrc).toMatch(/KERB_WEAR_ALPHA_BASE \+ wear\(\)/);
    // S6 影子：每块 rockLod.lo 必须被 add（存在），且不得被 visible=false 隐藏（LOD 计数守卫下仍绿）
    const scenerySrc = readFileSync(resolve(ROOT, 'src/render/Scenery.ts'), 'utf8');
    expect(scenerySrc).toMatch(/group\.add\(rockLod\.lo\)/);
    expect(scenerySrc).not.toMatch(/rockLod\.lo\.visible\s*=\s*false/);
  });

  it('V95 源级守卫：RUT_EDGE_ALPHA / KERB_WEAR_EDGE_ALPHA 出现在绘制（防削弱仍绿）', () => {
    // 反例验红：若把绘制里 RUT_EDGE_ALPHA / KERB_WEAR_EDGE_ALPHA 引用改成 0（模拟削弱），
    // 本块 /rgba(...RUT_EDGE_ALPHA...)/ /rgba(...KERB_WEAR_EDGE_ALPHA...)/ 不匹配即红。
    const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
    const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    expect(roadTex).toMatch(/export const RUT_EDGE_ALPHA = 0\.5;/);
    expect(roadTex).toMatch(/rgba\(214,200,176,\$\{RUT_EDGE_ALPHA\.toFixed\(3\)\}\)/);
    expect(trackSrc).toMatch(/export const KERB_WEAR_EDGE_ALPHA = 0\.45;/);
    expect(trackSrc).toMatch(/rgba\(120,112,104,\$\{KERB_WEAR_EDGE_ALPHA\.toFixed\(3\)\}\)/);
  });

  it('kerbTexture 已导出（§七.4 可测性 · 供像素级 A/B 直接调用，零渲染行为变化）', () => {
    expect(typeof kerbTexture).toBe('function');
    const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    expect(trackSrc).toMatch(/export function kerbTexture\(/);
  });

  it('buildRoadSurfaceGeometry 已导出（§七.2 · 道路穿模探针① 从真实网格顶点独立插值）', () => {
    expect(typeof buildRoadSurfaceGeometry).toBe('function');
    const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    expect(trackSrc).toMatch(/export function buildRoadSurfaceGeometry\(/);
    expect(trackSrc).toMatch(/const ROAD_COLUMNS/);
  });

  it('岩石 LOD 数值守卫：LodSplitter._total()===956 且计数守恒（node 可构造，纯 three）', () => {
    // 审查 §七.3：`_total()===956` 从字符串守卫抬到机制数值守卫（S5 把 lo.visible=false 仍绿的
    // 反例）。构造 956 实例的合成 InstancedMesh（真实 rocks 计数由审查 v93_lod.mjs 真机专项
    // 佐证；本守卫锁**机制**守恒：_total 恒 = 传入 count，且 _partition 后 hi+lo 仍守恒）。
    // ⚠ 文档口径（审查 §4.5 / §七.8②）：message/Scenery 注释「远距 ~97% / ~15k tri」偏乐观，
    //   基线机位实测远档 **91.63%**（hi=80/lo=876）、收益 **14,016 tri**（比例随相机位置变化，
    //   非固定值；Scenery.ts 确在 V94 变更文件内且已改口径）。
    const rocks = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 956);
    const farGeo = new THREE.IcosahedronGeometry(1, 0);
    const lod = new LodSplitter(rocks, farGeo, 300, 360);
    expect(lod._total()).toBe(956);
    expect(lod.hi.count).toBe(956);
    expect(lod.lo.count).toBe(0);
    // _partition 后 hi/lo 守恒（任意相机位重分不丢实例）
    lod._partition(0, 0, 0);
    expect(lod._total()).toBe(956);
    lod._partition(100000, 0, 0); // 极远 ⇒ 全部翻 lo
    expect(lod._total()).toBe(956);
    expect(lod.lo.count).toBeGreaterThan(0);
    expect(lod._total()).toBe(956);
  });
});

describe('V96 · S8 结构性修复 + anisotropy 提高 + 验收口径文档（用户指令 · 防削弱/防语义抵消）', () => {
  /**
   * 背景（team-lead V96 任务 B/G/E）：
   *  · S8：roadTexture 里锈斑描边 `rustEdgeA = Math.min(0.55, RUST_RADIUS_BASE*0.05)` 原**无独立
   *    常量无守卫**（可被 `*0` 或 `+(−X)` 语义抵消穿过）—— V96 提为具名导出 `RUST_EDGE_ALPHA`，
   *    绘制端直接引用常量（与 RUT_EDGE_ALPHA / KERB_WEAR_EDGE_ALPHA 同法），并加**反模式守卫**。
   *  · G：三张路面贴图（shoulder/armco/kerb）anisotropy 提高 —— `ROAD_TEX_ANISOTROPY=4` 契约下限，
   *    `Math.max(anisotropy, ROAD_TEX_ANISOTROPY)`（kerb 原默认 1 现提到 ≥4；真机 GPU 评估）。
   *  · E：验收口径文档 —— **V97 起实测 chase max 51.3→51.0（V101 51.0 / gt8 1.2222%）逐位保持，
   *    七机位 max 44.0~69.7 全部 ≥40**（实测）；像素守卫进 CI 仍挂账（makeCanvas 需 DOM），
   *    真 GPU 观感交外部审查。V102 未改锐缘 ⇒ chase 目标保持 **≥45 / gt8 ≥0.9%**。
   * ⚠ 真实像素守卫需 canvas/浏览器（makeCanvas 用 document.createElement，纯 Node 不可行，
   *   本仓无 canvas npm 包）—— **交外部视觉审查**；本块是**结构性守卫**（防手滑改值 + 防常见语义抵消）。
   */
  const roadTex = readFileSync(resolve(ROOT, 'src/render/scene/roadTexture.ts'), 'utf8');
  const trackSrc = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');

  it('B · S8 结构性修复：RUST_EDGE_ALPHA 具名导出 + 绘制引用 + 数值契约（防削弱仍绿）', () => {
    // ① 声明存在（具名导出，防重构静默删除）
    expect(roadTex).toMatch(/export const RUST_EDGE_ALPHA/);
    // ② 绘制端直接引用常量（S1b 影子替换成 0+ 即红；与 RUT/KERB 同法）
    expect(roadTex).toMatch(/rgba\(96,74,52,\$\{RUST_EDGE_ALPHA\.toFixed\(3\)\}\)/);
    // ③ 数值守卫：≥0.35 + 语义不变（Math.min(0.55, RUST_RADIUS_BASE*0.05)=Math.min(0.55,0.5)=0.5）
    expect(RUST_EDGE_ALPHA).toBeGreaterThanOrEqual(0.35);
    expect(RUST_EDGE_ALPHA).toBeCloseTo(0.5, 3);
  });

  it('B · 反模式守卫：全部绘制契约常量不得被 *0 或 +(−X) 语义抵消穿过', () => {
    // 防「常量声明值不变但绘制端被 ×0 抵消仍绿」（S8 根因）。
    // V97 · 补齐全部绘制契约常量（审查 §5.2/§5.4：V96 只列三个锐边 alpha，漏 RUT_BAND_ALPHA_BASE_MIN /
    //   KERB_WEAR_RADIUS_BASE / KERB_WEAR_ALPHA_BASE —— 影子 B′/M′ 在这三个常量上稳定漏网）。
    expect(roadTex).not.toMatch(/(RUT_EDGE_ALPHA|KERB_WEAR_EDGE_ALPHA|RUST_EDGE_ALPHA|RUT_BAND_ALPHA_BASE_MIN)\s*\*\s*0/);
    expect(trackSrc).not.toMatch(/(KERB_WEAR_EDGE_ALPHA|KERB_WEAR_RADIUS_BASE|KERB_WEAR_ALPHA_BASE)\s*\*\s*0/);
    // 防「+ (−X) 抵消穿零」（如 alpha + (−RUST_RADIUS_BASE)）
    expect(roadTex).not.toMatch(/\+ *\( *- *(RUT_EDGE_ALPHA|RUST_RADIUS_BASE|KERB_WEAR_EDGE_ALPHA|RUT_BAND_ALPHA_BASE_MIN)/);
    expect(trackSrc).not.toMatch(/\+ *\( *- *(KERB_WEAR_EDGE_ALPHA|KERB_WEAR_RADIUS_BASE|KERB_WEAR_ALPHA_BASE)/);
    // V97 · 防「删除绘制执行行仍绿」（审查 §4.6：直接删 ctx.stroke() 行可穿过字符串守卫；
    //   真实像素守卫交外审，此处先堵常见写法作过渡止损）。
    expect(roadTex).toMatch(/ctx\.stroke\(\)/);
    expect(trackSrc).toMatch(/ctx\.stroke\(\)/);
  });

  it('G · 路面贴图 anisotropy 契约下限 ≥4（ROAD_TEX_ANISOTROPY 源级守卫，真机 GPU 评估）', () => {
    // 数值即契约：ROAD_TEX_ANISOTROPY ≥4（各向异性过滤，掠射角锐度，助单像素 max≥40 达标）
    expect(ROAD_TEX_ANISOTROPY).toBeGreaterThanOrEqual(4);
    // 源级守卫：声明 + 绘制用 Math.max(anisotropy, ROAD_TEX_ANISOTROPY)（≥3 处：road/shoulder/armco/karussell）
    expect(roadTex).toMatch(/export const ROAD_TEX_ANISOTROPY = 4;/);
    // V97 · 审查 §4.7：「五处纹理」实际 6 处（roadTexture.ts 5 + Track.ts 1）；原 >=3 锁不下全部。
    //   收紧：roadTexture.ts 恰 5 处（road/shoulder/armco/karussell/normal），Track.ts 恰 1 处（kerb）。
    // V99 · 法线通道已移除（报告 §七.5）⇒ roadTexture.ts 恰 **4** 处（road/shoulder/armco/karussell），
    //   Track.ts 仍恰 1 处（kerb）。normal 的 anisotropy 随法线导出一并删除。
    // V102 · 砾石贴图加入后 Track.ts 恰 **2** 处（kerb + gravel；gravelTexture 已改回标准一行）。
    const anisoDrawCount = roadTex.match(/tex\.anisotropy = Math\.max\(anisotropy, ROAD_TEX_ANISOTROPY\);/g)?.length ?? 0;
    expect(anisoDrawCount).toBe(4);
    const anisoDrawCountTrack = trackSrc.match(/tex\.anisotropy = Math\.max\(anisotropy, ROAD_TEX_ANISOTROPY\);/g)?.length ?? 0;
    expect(anisoDrawCountTrack).toBe(2);
    // kerb 贴图（Track.ts）同样接 anisotropy 契约（原默认 1 现提到 ≥4）
    expect(trackSrc).toMatch(/export function kerbTexture\(anisotropy = ROAD_TEX_ANISOTROPY\)/);
    expect(trackSrc).toMatch(/tex\.anisotropy = Math\.max\(anisotropy, ROAD_TEX_ANISOTROPY\);/);
    // 调用处传 anisotropy（=getMaxAnisotropy，非丢弃）—— 三张贴图 + kerb 全部消费
    expect(trackSrc).toMatch(/kerbTexture\(anisotropy\)/);
    expect(trackSrc).toMatch(/shoulderTexture\(anisotropy\)/);
    expect(trackSrc).toMatch(/armcoTexture\(anisotropy\)/);
  });

  it('V103 · 砾石跑偏带贴图结构护栏（gravelFn/runoffFn 作用域切片 + 执行级 + 几何计数）', () => {
    // V101 起 buildGravelRunoff 砾石带贴图化（+0 tri/+0 DC）。V102 对比度提升、V103 alpha 显式钳位
    // （Math.min(1,…)）+ 深带脱附/滚阻（物理另见 gt3_extreme.test.ts）。本护栏沿 V98「具名常量 +
    // 绘制引用 + 反模式守卫」范式，但**升级为函数体作用域切片 + 执行级 + 几何计数**：
    //   · gravelFn：绘制执行行（ctx.fill / fillStyle）、三档粒径、V103 钳位、LCG 独立全收进函数体；
    //   · runoffFn：几何结构（uv / index.push / setAttribute）与材质对象（color+map）收进函数体，
    //     而非全文正则 —— Track.ts 另有多处同名 uv / color 行，全文匹配会漏改。
    // 防影子：删绘制行 / 改 `of []` / 删 uv / 改 index / 材质改纯色不带 map 均会在作用域内转红。
    // ① gravelFn 函数体作用域切片（从 `function gravelTexture` 到其 return tex）
    const gStartIdx = trackSrc.indexOf('function gravelTexture');
    const gEndIdx = trackSrc.indexOf('  return tex;', gStartIdx);
    expect(gStartIdx).toBeGreaterThanOrEqual(0);
    const gravelFn = trackSrc.slice(gStartIdx, gEndIdx);
    // ② gravelFn 执行级 + 参数：三档粒径（V102 aMax 0.55/0.65/0.75）+ 循环体存在 + 绘制执行 + V103 钳位
    expect(gravelFn).toMatch(/for \(const \[count, r, aMax\] of tiers\)/); // 防 S2 `of []`
    expect(gravelFn).toMatch(/\[1500, 1, 0\.55\]/);
    expect(gravelFn).toMatch(/\[700, 2, 0\.65\]/);
    expect(gravelFn).toMatch(/\[250, 4, 0\.75\]/);
    expect(gravelFn).toMatch(/ctx\.fillStyle = style/); // 防 S3（绘制设置执行在函数内）
    expect(gravelFn).toMatch(/ctx\.fill\(\)/); // 防 D1（绘制提交执行在函数内）
    expect(gravelFn).toMatch(/Math\.min\(1, 0\.30 \+ rnd\(\) \* aMax\)/); // 锁 V103 A 钳位
    expect(gravelFn).toMatch(/for \(const u of \[0\.28, 0\.72\]\)/); // 车辙带双条
    expect(gravelFn).toMatch(/rgba\(40,34,26,\$\{\(0\.16 \+ rnd\(\) \* 0\.14\)\.toFixed\(3\)\}\)/); // 车辙加深
    expect(gravelFn).toMatch(/makeLcg\(0x51a7b3\)/); // LCG 独立性（不共享既有 rnd/RND 序列）
    expect(gravelFn).not.toMatch(/RND2|RND4/); // 反模式：不引用既有序列（防污染三张 albedo）
    // ③ buildGravelRunoff 函数体作用域切片（非全文 —— Track.ts 另有 3 处同名 uv 行）
    const rStartIdx = trackSrc.indexOf('private buildGravelRunoff(');
    const rEndIdx = trackSrc.indexOf('this.group.add(mesh);', rStartIdx);
    expect(rStartIdx).toBeGreaterThanOrEqual(0);
    const runoffFn = trackSrc.slice(rStartIdx, rEndIdx);
    // ③a 几何结构（作用域限定，防 S5/S6）：R4 起横向 3 列（内缘 / 11.6 肩部折点 / 外缘），
    //    R14 起 uv 按物理横向尺度 (|lat|−GRAVEL_INNER)/4（与 v=s/4 同为 64px/m），
    //    + 每段 (nCol-1) 个 quad × 6 索引。
    expect(runoffFn).toMatch(/outer > 11\.6 \? \[GRAVEL_INNER, 11\.6, outer\] : \[GRAVEL_INNER, outer\]/);
    expect(runoffFn).toMatch(/const uv = Float32Array\.from\(uvArr\)/);
    expect(runoffFn).toMatch(/uvArr\.push\(\(al - GRAVEL_INNER\) \/ 4, si \/ 4\)/);
    expect(runoffFn).toMatch(/geo\.setAttribute\('uv', new THREE\.BufferAttribute\(uv, 2\)\)/);
    expect(runoffFn).toMatch(/geo\.setIndex\(index\)/);
    expect((runoffFn.match(/index\.push/g) || []).length).toBe(1); // 单处 push（每 quad 6 索引）
    expect(runoffFn).toMatch(/index\.push\(a, a2, b, b, a2, b2\)/);
    // ③b 每弯段数 + index.count 复算：80m/4m=20 段；当前 sudschleife 7 apex ⇒ 140 段；
    //   每段列数 = 外缘 >11.6 ? 3 : 2（由 gravelOuter(s) 决定，独立调用复算）
    const gStart = Number(trackSrc.match(/const GRAVEL_START = (-?\d+)/)?.[1]);
    const gEnd = Number(trackSrc.match(/const GRAVEL_END = (-?\d+)/)?.[1]);
    const gStep = Number(trackSrc.match(/const GRAVEL_STEP = (-?\d+)/)?.[1]);
    expect(gEnd - gStart).toBe(80);
    expect(gStep).toBe(4);
    const segs = Math.floor((gEnd - gStart) / gStep);
    expect(segs).toBe(20);
    expect(selectApexes('nordschleife').length).toBeGreaterThan(0); // index.count 结构非空
    // 南环口径必须切到南环模式再试算 gravelOuter（其窗口按当前 mode 取；R5 北环真实窗口
    // 2184/3736 会误与本试算的南环 s 重叠 ⇒ 3 列计数漂移）；算完复原北环。
    setTrackMode('suedschleife');
    const apexList = selectApexes('suedschleife').map((p) => p.s);
    const apexS = apexList.length; // 南环 0.0025 阈值实测 7 个
    expect(apexS).toBeGreaterThan(0);
    expect(apexS).toBe(7); // 改动即转红，几何计数漂移不可静默
    const totalSegs = apexS * segs;
    expect(totalSegs).toBe(140);
    let expVerts = 0;
    let expIdx = 0;
    for (const apex of apexList) {
      for (let k = 0; k < segs; k++) {
        const s0 = apex + gStart + k * gStep;
        const s1 = s0 + gStep;
        const nCol = Math.max(gravelOuter(s0) > 11.6 ? 3 : 2, gravelOuter(s1) > 11.6 ? 3 : 2);
        expVerts += 2 * nCol;
        expIdx += (nCol - 1) * 6;
      }
    }
    setTrackMode('nordschleife'); // 复原当前模式（后续断言按北环默认）
    // R4 三列口径实测（南环无现代径流窗、外缘全 ≤11.6 ⇒ 2 列，与旧 4 顶点/段等价）：verts=560 / idx=840 / tri=280
    expect(expVerts).toBe(560);
    expect(expIdx).toBe(840);
    expect(expIdx / 3).toBe(280);
    // ③c 材质对象（非全文正则，收进 runoffFn 作用域）：color=白 + map=gravelTexture（载色同源）
    expect(runoffFn).toMatch(/color: 0xffffff,[\s\S]{0,40}?map: gravelTexture\(anisotropy\)/);
  });

  it('V103 已达成：chase 51.0 / 全机位 44~68 ≥40（不改代码逻辑，仅文档）', () => {
    // ⚠ 文档口径（审查 §七.1/§七.5，V97 锐缘加宽后**已达成**）：默认 chase gt8≥0.3% 已达成；
    //   单像素 max 默认 chase 51.0 已达成、全机位 44.0~68.0 均 ≥40（实测）—— V97 原始 51.3、
    //   V101~V103 实测 51.0。真实像素守卫交外部视觉审查（canvas/浏览器）。
    expect(RUT_EDGE_ALPHA).toBeGreaterThanOrEqual(0.4); // 车辙锐边（V95 已有，保持）
    expect(KERB_WEAR_EDGE_ALPHA).toBeGreaterThanOrEqual(0.35); // 路缘磨损描边（V95 已有，保持）
    expect(roadTex).toMatch(/Math\.min\(0\.55, RUST_RADIUS_BASE \* 0\.05\)/); // RUST 语义派生保留
  });

  it('V97 · CI --no-file-parallelism 单一真源（读 ci.yml 断言，防 flag 被静默移除）', () => {
    // 审查 §4.3/§七.4：V96 改了 ci.yml 但仓库内无测试读它 —— 去掉 flag 单测仍全绿（影子 L）。
    // 该 flag 是 V95 审计「并行 worker 争抢下重测试偶超 5s/30s」的去争抢口径（文件级串行）。
    const ci = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8');
    // V98 · 审查 §七.2 P0-2：原 /--no-file-parallelism/ 命中 ci.yml 第 33 行**注释**，删 run 行仍绿。
    //   改为锚定执行行（run: npm test -- --no-file-parallelism），注释已去字面 flag 防歧义。
    expect(ci).toMatch(/^\s*run:\s*npm test -- --no-file-parallelism\s*$/m);
  });

  it('V98 · 锐缘加宽守卫：SHARP_EDGE_PX=4 / SHARP_EDGE_LINE_PX=2 / SHARP_STROKE_PX=2 数值 + 常量名引用（防 P 组静默回退）', () => {
    // 审查 §七.1 P0：P 组影子把 4px/2px 精确改回 1~2px 后三张贴图与 V96 md5 逐位相同、50/50+57/57 全绿 ——
    //   删掉让 max 34.0→51.3 的改动 286 用例一个都不红。本守卫锁数值 + 绘制端**常量名**引用，
    //   P 影子回退（改回字面量 / 调值）即红。V99 · 锚点常量化 + 拆常量（§4.3/§4.4）：4 个 fillRect
    //   锚点改常量表达、锈斑/磨损斑描边拆 SHARP_STROKE_PX（当前恒等 SHARP_EDGE_LINE_PX，设计意图）。
    //   ① 数值契约
    expect(SHARP_EDGE_PX).toBe(4);
    expect(SHARP_EDGE_LINE_PX).toBe(2);
    expect(SHARP_STROKE_PX).toBe(2);
    // ② 描边与车辙暗线分家（语义独立；当前恒等，防互相牵连的静默回退）
    expect(SHARP_STROKE_PX).toBe(SHARP_EDGE_LINE_PX);
    // ③ 绘制端引用常量名（非整串字面量锁死；锚点 = 常量表达，防硬编码回退）
    expect(roadTex).toMatch(/fillRect\(x0 - SHARP_EDGE_PX \/ 2, 0, SHARP_EDGE_PX, H\)/);
    expect(roadTex).toMatch(/fillRect\(x1 - SHARP_EDGE_PX, 0, SHARP_EDGE_PX, H\)/);
    expect(roadTex).toMatch(/fillRect\(x0 \+ 1, 0, SHARP_EDGE_LINE_PX, H\)/);
    expect(roadTex).toMatch(/fillRect\(x1 - SHARP_EDGE_PX - SHARP_EDGE_LINE_PX \/ 2, 0, SHARP_EDGE_LINE_PX, H\)/);
    // ④ 锈斑（armco）/磨损斑（kerb）描边宽均引用 SHARP_STROKE_PX（V99 拆常量）
    expect(roadTex).toMatch(/ctx\.lineWidth = SHARP_STROKE_PX/);
    expect(trackSrc).toMatch(/ctx\.lineWidth = SHARP_STROKE_PX/);
  });
});

describe('V104 · CI 视觉守卫结构护栏（守卫自身 · 报告 §七.1 P0）', () => {
  /**
   * 背景（报告 §4.1 / §5.2）：V103 把像素验收写进 ci.yml / package.json / tools/visual/*.mjs，
   * 但 289 个单测里没有一条断言锁住这些新资产本身 —— CI1~CI4 四个影子实测全绿
   * （deploy.needs 改回 build、删 visual job 的 run、删 test:visual script、阈值全改 0），
   * 即「守卫自身」无护栏。本块把 CI 资产本身纳入源级锁定（沿用 V98 具名常量/反模式 +
   * V103 函数体切片范式）。⚠ 本块只做源码级结构护栏；真实像素守卫进 CI 实跑（报告 §七.1
   * 验收：CI1~CI4 影子须转红）首验在 GitHub Actions CI（本机不装 playwright）。
   */
  const ci = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const runVisual = readFileSync(resolve(ROOT, 'tools/visual/run_visual.mjs'), 'utf8');
  const gravelPairs = readFileSync(resolve(ROOT, 'tools/visual/gravel_pairs.mjs'), 'utf8');
  const visualAb = readFileSync(resolve(ROOT, 'tools/visual/visual_ab.mjs'), 'utf8');
  const chordVisual = readFileSync(resolve(ROOT, 'tools/visual/chord_visual.mjs'), 'utf8');
  const gravelSanity = readFileSync(resolve(ROOT, 'tools/visual/gravel_sanity.mjs'), 'utf8');
  const common = readFileSync(resolve(ROOT, 'tools/visual/lib/common.mjs'), 'utf8');

  it('ci.yml：deploy 依赖 build+visual、visual job 真跑像素守卫、失败上传 QA 产物', () => {
    // CI1：deploy.needs 必须含 visual（防「Pages 在像素守卫红时照发」）
    expect(ci).toMatch(/^\s*needs:\s*\[build, visual\]\s*$/m);
    // CI2：visual job 的 run 必须真跑 test:visual（防「job 恒绿、deploy 恒通」）
    expect(ci).toMatch(/- name: Visual pixel guards/);
    expect(ci).toMatch(/^\s*run:\s*npm run test:visual\s*$/m);
    // 失败/成功均上传 QA 产物（V107 改 always()：成功也上传两份 metrics JSON 供 artifact 复核）
    expect(ci).toMatch(/Upload visual QA artifacts \(all runs\)/);
    expect(ci).toMatch(/if: always\(\)/);
    expect(ci).toMatch(/path: \.qa\/visual/);
    // V104 · playwright 真 pin（防回退无 pin：chromium/SwiftShader 随上游漂移破坏像素守卫）
    expect(ci).toMatch(/npm i --no-save playwright@\$\{PLAYWRIGHT_PIN\}/);
    expect(ci).toMatch(/PLAYWRIGHT_PIN: 1\.49\.1/);
    // V108 · 行为级判别力自证 step + artifact 形状口径注释（外审 §七.2/§七.1）
    expect(ci).toMatch(/Visual pixel guard shadow self-check/);
    expect(ci).toMatch(/VISUAL_SHADOW_ALBEDO: black/);
    expect(ci).toMatch(/D_v103\/D_v104 = \{rows, keys\} 包装/);
    // V109 · artifact 自动复核两 step + shadow 产物上传（外审 §七.1/§七.2/§七.3）：
    // 复核链接线进 CI——正常态主证据自动复核 + shadow 自证态产物复核，exit 0/1 参与 job 判定。
    expect(ci).toMatch(/- name: Artifact audit \(normal\)/);
    expect(ci).toMatch(/- name: Artifact audit \(shadow\)/);
    expect(ci).toMatch(/run: node tools\/visual\/artifact_audit\.mjs/);
    expect(ci).toMatch(/ARTIFACT_MODE: shadow/);
    // V109 · shadow 自证态产物上传（外审 §七.2 P0）：d104Max 七机位明细与 A/B PNG 进 artifact
    expect(ci).toMatch(/Upload visual shadow QA artifacts/);
    expect(ci).toMatch(/visual-shadow-qa-artifacts/);
    expect(ci).toMatch(/path: \.qa\/visual-shadow/);
    // V109 · step 顺序断言（复核链时序不可乱：正常态跑完才审计，shadow 自检完才审 shadow）
    const iGuards = ci.indexOf('Visual pixel guards');
    const iAuditN = ci.indexOf('Artifact audit (normal)');
    const iShadow = ci.indexOf('Visual pixel guard shadow self-check');
    const iAuditS = ci.indexOf('Artifact audit (shadow)');
    const iUpload = ci.indexOf('Upload visual QA artifacts');
    expect(iGuards).toBeGreaterThanOrEqual(0);
    expect(iAuditN).toBeGreaterThan(iGuards);
    expect(iShadow).toBeGreaterThan(iAuditN);
    expect(iAuditS).toBeGreaterThan(iShadow);
    expect(iUpload).toBeGreaterThan(iAuditS);
  });

  it('package.json：test:visual script 存在（CI3 影子：删 script ⇒ job 恒绿）', () => {
    expect(pkg.scripts['test:visual']).toBe('node tools/visual/run_visual.mjs');
  });

  it('run_visual.mjs：SCRIPTS 四脚本齐全 + exitCode 聚合传播（防编排吞掉失败 exit）', () => {
    // SCRIPTS 必须含四组（gravel_sanity / gravel_pairs / visual_ab / chord_visual）
    expect(runVisual).toMatch(/\['gravel_sanity', 'tools\/visual\/gravel_sanity\.mjs'/);
    expect(runVisual).toMatch(/\['gravel_pairs', 'tools\/visual\/gravel_pairs\.mjs'/);
    expect(runVisual).toMatch(/\['visual_ab', 'tools\/visual\/visual_ab\.mjs'/);
    expect(runVisual).toMatch(/\['chord_visual', 'tools\/visual\/chord_visual\.mjs'/);
    // 聚合 exit：failed.length===0 ? 0 : 1（CI4 影子：恒 0 ⇒ job 恒绿、deploy 恒通）
    expect(runVisual).toMatch(/process\.exitCode = failed\.length === 0 \? 0 : 1/);
    // V108 · shadow 自证只跑 visual_ab（外审 §七.2 ①）
    expect(runVisual).toMatch(/VISUAL_SHADOW_ALBEDO === 'black'/);
    expect(runVisual).toMatch(/BASE_SCRIPTS\.filter/);
    // V108 · artifact 复核脚本存在（外审 §七.1 ②）
    expect(existsSync(resolve(ROOT, 'tools/visual/artifact_audit.mjs'))).toBe(true);
  });

  it('gravel_pairs.mjs：阈值字面量不被静默改零 + P_zero 包络(常量单源) + P_v102_v101 降级记录性（报告 §七.3/V104）', () => {
    // P_v102_flat / P_v101_flat 绝对下限（保留，防改 0 恒真）
    expect(gravelPairs).toMatch(/r\.mean >= 3 && r\.gt8 >= 8/);
    expect(gravelPairs).toMatch(/r\.mean >= 1 && r\.gt8 >= 2/);
    // P_zero 零差对照（V104 新增）—— 仍作记录性 + 包络（不删 pair）
    expect(gravelPairs).toMatch(/\['P_zero', '零差对照：origUrl vs origUrl/);
    // P_v102_v101 仍记录进 metrics（pair 保留），但不再作派生硬断言
    expect(gravelPairs).toMatch(/\['P_v102_v101', 'V102 原图 vs V101 原图贴图/);
    // V104 · 派生阈值已删（外审 §6.4：判别力为零）—— 锁「不出现」，防回退恒假红
    expect(gravelPairs).not.toMatch(/Math\.max\(0\.5, 2 \* z\.mean\)/);
    expect(gravelPairs).not.toMatch(/Math\.max\(1, 2 \* z\.gt8\)/);
    // P_zero 包络断言（防基线被人为放大）—— V107 改同次实跑派生式（外审 §七.1 方案 A）
    expect(gravelPairs).toMatch(/zeroMeanMax >= 0\.05 && zeroMeanMax <= derivedMeanMax/);
    expect(gravelPairs).toMatch(/1\.5 \* otherMeanMax/);
    // V108 · 派生式整行锁（外审 §七.3）→ V109 升级（外审 §七.4）：整行套绝对兜底 cap
    //   + otherMeanMax 三项来源，防语义等价改写（退回无 cap 旧式即红）
    expect(gravelPairs).toMatch(/const derivedMeanMax = Math\.min\(ZERO_ENVELOPE_ABS_CAP, Math\.max\(NOISE_MEAN_MAX, 1\.5 \* otherMeanMax\)\)/);
    expect(gravelPairs).toMatch(/const otherMeanMax = Math\.max\(summary\.P_v102_flat\.meanMax, summary\.P_v101_flat\.meanMax, summary\.P_v102_v101\.meanMax\)/);
    expect(gravelPairs).toMatch(/zeroGt8Max >= 0\.05 && zeroGt8Max <= NOISE_GT8_MAX/);
    // 统一噪声常量单源（common.mjs 必须导出，防字面量散落回 10/30）
    expect(common).toMatch(/export const NOISE_MEAN_MAX = 10/);
    expect(common).toMatch(/export const NOISE_GT8_MAX = 30/);
    // V109 · 派生式上界绝对兜底 cap（外审 §七.4）：cap=20 高于历轮干净噪声上界 7.40~12.20，
    //   E1 影子 zeroMeans.push(40) 被纯派生式放过（40 ≤ 1.5×28.6=42.9），cap 后 40 > 20 转红
    expect(common).toMatch(/export const ZERO_ENVELOPE_ABS_CAP = 20/);
  });

  it('visual_ab.mjs：A_detail 阈值 + D_v104 真同帧零差 + 法线通道移除（报告 §七.1/V106）', () => {
    expect(visualAb).toMatch(/chase\.gt8 >= 0\.9 && chase\.max >= 45/);
    // V106 · D_v104：真同帧零差对照进 CI 承担字节级判别（外审真同帧 D_v104 全 0.0000）
    expect(visualAb).toMatch(/D_v104/);
    expect(visualAb).toMatch(/d104Max < 0\.01/);
    // V108 · {rows,keys} 包装结构断言（外审 §七.1 ③：防下次静默换形状）+ shadow 分支源锁
    expect(visualAb).toMatch(/D_v104: \{ rows: D104\.rows, keys: Object\.keys\(D104\.rows\) \}/);
    expect(visualAb).toMatch(/VISUAL_SHADOW_ALBEDO/);
    expect(visualAb).toMatch(/d104Max >= 0\.5/);
    // V107 · D_v104 行为级元断言（外审 §七.3 ①）：锁 D_v104 数据流链 —— 执行循环真的跑过
    // （paintSync('rt') + D104.rows 赋值 + 保存 fixture/runtime 证据图 同时出现）。
    // S1/S13 影子（删七机位循环改全 0 桩）⇒ 三项同时消失 ⇒ 红。
    expect(visualAb).toMatch(/const D104 = \{ rows: \{\} \};/);
    expect(visualAb).toMatch(/D104\.rows\[name\] = out\.m/);
    expect(visualAb).toMatch(/paintSync\('rt'\)/);
    expect(visualAb).toMatch(/savePng\(env\.out, `D_v104_fixture_\$\{name\}\.png`/);
    expect(visualAb).toMatch(/savePng\(env\.out, `D_v104_runtime_\$\{name\}\.png`/);
    // V106 · D_v103 已降级为纯记录性（不硬断言）—— 锁「不出现」，防回退成硬断言/宽松包络
    expect(visualAb).not.toMatch(/d103Chase\.mean < NOISE_MEAN_MAX/);
    // 零差不再断言 mean<0.01（噪声不兼容，外审 §6.4）—— 锁「不出现」
    expect(visualAb).not.toMatch(/d103Chase\.mean < 0\.01/);
    // V107 · D_v103 纯记录性字符串正锁（防「不出现」误锁删掉记录行）：记录性对照必须存在
    expect(visualAb).toMatch(/D_v103 记录性对照（不硬断言）/);
    // 法线通道移除断言（V99 契约，防回退）
    expect(visualAb).toMatch(/hasNormalMap/);
    expect(visualAb).toMatch(/NORMAL_STRENGTH/);
    // V109 · page.evaluate 单参数行为锁（外审 §七.6 P2）：playwright 只接受 1 参，
    //   payload+shadow 必须包成单对象传（V108 CI 首验 "Too many arguments"）；
    //   S9 影子退两参数 `}, payload, SHADOW)` 即红。
    expect(visualAb).toMatch(/payload, shadow: SHADOW/);
    expect(visualAb).not.toMatch(/\}, payload, SHADOW\)/);
  });

  it('chord_visual.mjs / gravel_sanity.mjs：阈值字面量（防改 0 恒真）', () => {
    expect(chordVisual).toMatch(/maxMean\('toV100'\) >= 0\.5/);
    expect(chordVisual).toMatch(/maxMean\('toGrade'\) >= 1\.0/);
    expect(chordVisual).toMatch(/maxMean\('lift03'\) >= 1\.0/);
    expect(chordVisual).toMatch(/maxMean\('sanity'\) >= 1\.0/);
    expect(gravelSanity).toMatch(/blackMax >= 1/);
    expect(gravelSanity).toMatch(/whiteMax >= 1/);
  });

  it('common.mjs：PAINT_RENDER_JS 走异步 Image.onload + drawImage + needsUpdate，禁同步 fillRect 伪阴性', () => {
    // 异步路径（报告 §七.1：受控双态 A/B 必须异步，禁同步 fillRect 后立刻 render）
    expect(common).toMatch(/PAINT_RENDER_JS/);
    expect(common).toMatch(/new Image\(\)/);
    expect(common).toMatch(/im\.onload/);
    expect(common).toMatch(/drawImage/);
    expect(common).toMatch(/needsUpdate/);
    // 反模式：PAINT_RENDER_JS 内不得有 fillRect（同步纯色影子 —— V101 报告「砾石真机
    //   几乎看不见」伪阴性根因，V102 已撤回该判定）。提取 PAINT_RENDER_JS 模板体检查。
    const paintBlock = common.match(/PAINT_RENDER_JS = `([\s\S]*?)`;/)?.[1] ?? '';
    expect(paintBlock).not.toMatch(/fillRect/);
  });
});

describe('V104 · 像素守卫基准 md5 清单（防基准被整体替换 · 报告 §七.2/§七.3）', () => {
  /**
   * 背景（报告 §1.3 / §4.2 / §5.4）：7 张 CI fixture 与外审基准 md5 逐位相同（V103 已证）。
   *   ⚠ 但这些 fixture 的 md5 未登记进仓库 —— CI6 影子（把 gravel_v101.png 换成 V103 原图）
   *   实测 `gravel_pairs` 仍 PASS 4/4（版本对照基准失效零告警）。本块把 7 张 fixture 的
   *   md5 + 字节数锁进单测（防基准被整体替换）。⚠ V104 不动 fixture 本身（报告 §8.1）。
   */
  const FIXTURES_DIR = resolve(ROOT, 'tests/visual/fixtures');
  const EXPECTED = {
    'gravel_v101.png': ['e29af27a361af15cf363939f1fdce7a4', 69173],
    'detail_v102_base_shoulder.png': ['da44706cb69224e07565615173a6af16', 377808],
    // V118 · armco 锈斑「闭合环 → 断续弧段」后重出（近景 2px 闭合椭圆描边读作「咖啡渍圆环」）。
    //   ⚠ 同样必须由 **CI 渲染器**产出（`texture-dump` artifact），理由见下方 kerb 条目。
    // R16 · Armco 板缝（armcoTexture 画布 y=0~3 加 2px 暗缝 + 1px 亮搭接缘，确定性 fillRect
    //   不扰 LCG 流）后重出：`DUMP_TEX=guardrail-beam`（CI 同版 playwright 1.49.1），
    //   64×512、38452B（首版 2px 实拍被 mip/各向异性稀释 → V127 手法加强 6px/0.95）。⚠ `detail_shadow_armco.png` 同 `detail_shadow_kerb` 先例**未同步
    //   重出**（仓内无生成器）⇒ A_detail 的 delta 语义同款变宽（细节量 + 去饱和色差），
    //   仍是下界判据；板缝让 delta 增大只会更易过下界，守卫方向安全。
    'detail_v102_base_armco.png': ['67b72e081202df3e91b5c224e1a91317', 38452],
    // V113 · kerb 去「糖果条」后重出（红漆 #c0392b→#9d4a3d、白漆降纯、横向 u 明暗、
    //   低频污渍斑、逐段老化；细节层只叠加不削弱）。贴图域实测：红半 mean (190,67,53)/sat 122
    //   → (139,73,62)/sat 66；与旧基准 diff mean 28.0 / gt8 99.5% / max 78。
    //   ⚠ **本 fixture 由 CI 渲染器产出**（`ci.yml` 的 `Dump texture canvases` step +
    //   `texture-dump` artifact），不是本机 `#texdump`：同一段 canvas 2D 绘制在 Edge 与
    //   CI chromium（playwright pin 1.49.1）之间会在 **49% 像素**上有 1~22 级的抗锯齿差异
    //   （ellipse/stroke 的 Skia 版本漂移）⇒ D_v104 的 0.01 阈值必然假红。凡进入本字节锁的
    //   fixture 都必须走 CI dump 通道重出（`DUMP_TEX=<mesh> npm run test:visual`）。
    //   ⚠ `detail_shadow_kerb.png` **未同步重出**（仓内无生成器，V103 外部沙箱产物不可复现）
    //   ⇒ A_detail 的 delta 语义从「纯细节量」变宽为「细节量 + 去饱和色差」，仍是下界判据。
    // V118 → R13 · kerb 磨损斑「闭合环 → 两段弧 → 不规则崩缺石屑 + 短直崩边」后重出
    //   （真机近景长弧读作手写花体、椭圆读作浅色波点；CI 同版 playwright 1.49.1 dump 通道）。
    //   V95 契约常量/描边宽与 wear LCG 调用序列逐位不变 ⇒ A_detail 的
    //   `gt8≥0.9% ∧ max≥45` 仍由去饱和红漆 + 短崩边承载。
    'detail_v102_base_kerb.png': ['a063f7b829e8dfdfd096ee99605e77ad', 62430],
    'detail_shadow_shoulder.png': ['a6a1f73bc67ed38b52c1b0e609ea41f0', 383550],
    'detail_shadow_armco.png': ['ca7ea9b9ea3b8f1c386006ee12ada48e', 43405],
    'detail_shadow_kerb.png': ['eb3e8fb08094e5f9a3845ddff191f98b', 29105]
  };

  it('7 张 fixture 的 md5 + 字节数与 V103 外审基准逐位相同（基准被整体替换即红）', () => {
    for (const [name, [md5, bytes]] of Object.entries(EXPECTED)) {
      const buf = readFileSync(resolve(FIXTURES_DIR, name));
      expect(createHash('md5').update(buf).digest('hex')).toBe(md5);
      expect(buf.length).toBe(bytes);
    }
  });
});

describe('V104 · 元断言（守卫的守卫 · 报告 §七.1 P0）', () => {
  /**
   * 背景（外审 §4.1 / §八.3 + V103 元断言范式）：V104 在 road_detail.test.ts 加了
   * 「CI 视觉守卫结构护栏」describe（7 it）与「像素守卫基准 md5 清单」describe（1 it），
   * 在 gt3_extreme.test.ts 加了「(e) F(e) 基线重定因果账本」it —— 但这三个目标自身无护栏
   * （删掉任何一个，其余单测仍全绿 ⇒ 影子）。本块按 V103 的 A↔B 双向互锁范式给这三个目标
   * 装「存在性 + 计数」元断言：
   *   · 元断言 A：锁结构护栏 describe（出现 1 次 + 块内 it( 计数 7）+ 锁 F(e) it（1 次）+ 锁 B 反自证；
   *   · 元断言 B：锁 md5 清单 describe（出现 1 次 + 块内 it( 计数 1）+ 锁 F(e) it（1 次）+ 锁 A 反自证。
   * 互锁：A 体内抽 B 函数体切片断言含关键串，B 体内抽 A 函数体切片断言含关键串（防「删任一
   * 目标仍全绿」与「留名清空体」两阶段绕过）。⚠ 定位声明串用**字符串拼接**（V103 元断言范式），
   * 避免元断言体内同名子串自证。验收：删除任意一个 describe/it → 单测红。
   */
  const SRC = readFileSync(resolve(ROOT, 'tests/road_detail.test.ts'), 'utf8');
  const GT = readFileSync(resolve(ROOT, 'tests/gt3_extreme.test.ts'), 'utf8');
  // 字符串拼接：const 定义在源码里被拆成两段，完整声明串只出现在真实 describe/it 声明处，
  // 使下面的 indexOf/split 不会被本块自身的常量定义自证命中。
  const GUARD_MARK = "describe('V104 · CI 视觉守卫" + "结构护栏";
  const MD5_MARK = "describe('V104 · 像素守卫基准" + " md5 清单";
  const FE_MARK = "it('(e) V104 · 基线重定" + "因果账本";
  const GRASS_MARK = "describe('V106 · 草地单源化" + "与路肩间距契约";
  const GRAVEL_MARK = "describe('V106 · 砾石绘制结构护栏" + "（报告 §七.4 P1）";
  const AUDIT_MARK = "describe('V109 · artifact 复核链" + "内容护栏";

  it('V104 元断言 A · 锁结构护栏 describe(1×/7it) + 锁 F(e) 因果账本 it(1×) + 锁 B 反自证', () => {
    // ① 结构护栏 describe：出现 1 次，块内 it( 计数 = 7
    expect(SRC.split(GUARD_MARK).length - 1).toBe(1);
    const gStart = SRC.indexOf(GUARD_MARK);
    expect(gStart).toBeGreaterThanOrEqual(0);
    const gEnd = SRC.indexOf('\n});', gStart);
    expect(gEnd).toBeGreaterThan(gStart);
    const gBody = SRC.slice(gStart, gEnd);
    expect((gBody.match(/\n  it\(/g) || []).length).toBe(7);
    // ② F(e) 因果账本 it：出现 1 次（gt3_extreme.test.ts）
    expect(GT.split(FE_MARK).length - 1).toBe(1);
    // ③ 反自证（B3/C1b）：锁 B（md5 describe）函数体切片含关键串 —— 防「B 留名清空体」两阶段绕过
    const bStart = SRC.indexOf(MD5_MARK);
    expect(bStart).toBeGreaterThanOrEqual(0);
    const bEnd = SRC.indexOf('\n});', bStart);
    expect(bEnd).toBeGreaterThan(bStart);
    expect(SRC.slice(bStart, bEnd)).toMatch(/V104 · 像素守卫基准/);
    // ④ 元断言自身存在（Q4 影子：删掉任一元断言 it 仍全绿；A 锁 B 也在）
    expect(SRC.match(/it\('V104 元断言 [AB] ·/g)?.length).toBe(2);
    // ⑤ V107 · 两个 V106 新 describe 纳入互锁（外审 §七.4）：各 1×/1it + 反自证
    expect(SRC.split(GRASS_MARK).length - 1).toBe(1);
    expect(SRC.split(GRAVEL_MARK).length - 1).toBe(1);
    const grStart = SRC.indexOf(GRASS_MARK), grEnd = SRC.indexOf('\n});', grStart);
    const gvStart = SRC.indexOf(GRAVEL_MARK), gvEnd = SRC.indexOf('\n});', gvStart);
    // ⚠ V107 修正：源内断言把目标串写在 toMatch 正则字面量里（转义形式），故这里按
    //   「字面反斜杠+字符」匹配原始源文本（外审 §七.4 语义不变：锁表达式在块内存在）。
    expect(SRC.slice(grStart, grEnd)).toMatch(/SHOULDER_OUTER \\\+ 0\\\.8 \\\+ RND2\\\(\\\) \\\* 8/);
    expect((SRC.slice(grStart, grEnd).match(/\n  it\(/g) || []).length).toBe(1);
    expect(SRC.slice(gvStart, gvEnd)).toMatch(/for \\\(const \\\[count, r, aMax\\\] of tiers\\\)/);
    expect((SRC.slice(gvStart, gvEnd).match(/\n  it\(/g) || []).length).toBe(1);
    // ⑥ V109 · artifact 复核链内容护栏 describe 纳入互锁（外审 §七.5）：1×/1it + 反自证
    expect(SRC.split(AUDIT_MARK).length - 1).toBe(1);
    const auStartA = SRC.indexOf(AUDIT_MARK), auEndA = SRC.indexOf('\n});', auStartA);
    expect(SRC.slice(auStartA, auEndA)).toMatch(/artifact_audit\.mjs/);
    expect((SRC.slice(auStartA, auEndA).match(/\n  it\(/g) || []).length).toBe(1);
    console.log('[V106] 元断言 A：结构护栏 describe=1×/7it · F(e)=1× · 锁 B 反自证 全锁定');
  });

  it('V104 元断言 B · 锁 md5 清单 describe(1×/1it) + 锁 F(e) 因果账本 it(1×) + 锁 A 反自证', () => {
    // ① md5 清单 describe：出现 1 次，块内 it( 计数 = 1
    expect(SRC.split(MD5_MARK).length - 1).toBe(1);
    const mStart = SRC.indexOf(MD5_MARK);
    expect(mStart).toBeGreaterThanOrEqual(0);
    const mEnd = SRC.indexOf('\n});', mStart);
    expect(mEnd).toBeGreaterThan(mStart);
    const mBody = SRC.slice(mStart, mEnd);
    expect((mBody.match(/\n  it\(/g) || []).length).toBe(1);
    // ② F(e) 因果账本 it：出现 1 次（gt3_extreme.test.ts）
    expect(GT.split(FE_MARK).length - 1).toBe(1);
    // ③ 反自证（B3/C1b）：锁 A（结构护栏 describe）函数体切片含关键串 —— 防「A 留名清空体」
    const aStart = SRC.indexOf(GUARD_MARK);
    expect(aStart).toBeGreaterThanOrEqual(0);
    const aEnd = SRC.indexOf('\n});', aStart);
    expect(aEnd).toBeGreaterThan(aStart);
    expect(SRC.slice(aStart, aEnd)).toMatch(/V104 · CI 视觉守卫/);
    // ④ 元断言自身存在（Q4 影子：删掉任一元断言 it 仍全绿；B 锁 A 也在）
    expect(SRC.match(/it\('V104 元断言 [AB] ·/g)?.length).toBe(2);
    // ⑤ V107 · 两个 V106 新 describe 纳入互锁（外审 §七.4）：各 1×/1it + 反自证
    expect(SRC.split(GRASS_MARK).length - 1).toBe(1);
    expect(SRC.split(GRAVEL_MARK).length - 1).toBe(1);
    const grStart = SRC.indexOf(GRASS_MARK), grEnd = SRC.indexOf('\n});', grStart);
    const gvStart = SRC.indexOf(GRAVEL_MARK), gvEnd = SRC.indexOf('\n});', gvStart);
    // ⚠ V107 修正：源内断言把目标串写在 toMatch 正则字面量里（转义形式），故这里按
    //   「字面反斜杠+字符」匹配原始源文本（外审 §七.4 语义不变：锁表达式在块内存在）。
    expect(SRC.slice(grStart, grEnd)).toMatch(/SHOULDER_OUTER \\\+ 0\\\.8 \\\+ RND2\\\(\\\) \\\* 8/);
    expect((SRC.slice(grStart, grEnd).match(/\n  it\(/g) || []).length).toBe(1);
    expect(SRC.slice(gvStart, gvEnd)).toMatch(/for \\\(const \\\[count, r, aMax\\\] of tiers\\\)/);
    expect((SRC.slice(gvStart, gvEnd).match(/\n  it\(/g) || []).length).toBe(1);
    // ⑥ V109 · artifact 复核链内容护栏 describe 纳入互锁（外审 §七.5）：1×/1it + 反自证
    expect(SRC.split(AUDIT_MARK).length - 1).toBe(1);
    const auStartB = SRC.indexOf(AUDIT_MARK), auEndB = SRC.indexOf('\n});', auStartB);
    expect(SRC.slice(auStartB, auEndB)).toMatch(/artifact_audit\.mjs/);
    expect((SRC.slice(auStartB, auEndB).match(/\n  it\(/g) || []).length).toBe(1);
    console.log('[V106] 元断言 B：md5 清单 describe=1×/1it · F(e)=1× · 锁 A 反自证 全锁定');
  });
});

describe('V106 · 草地单源化与路肩间距契约（报告 §七.3 P0）', () => {
  it('草簇下限单源化 SHOULDER_OUTER+0.8 不回退 12；底缘离路肩 >0.45m 契约', () => {
    const scenery = readFileSync(resolve(ROOT, 'src/render/Scenery.ts'), 'utf8');
    // ① 表达式锁定（防字面量回退）
    expect(scenery).toMatch(/Math\.max\(SHOULDER_OUTER \+ 0\.8 \+ RND2\(\) \* 8, guardrailLateral\(s\) \+ 0\.6\)/);
    expect(scenery).toMatch(/Math\.max\(SHOULDER_OUTER \+ 1\.4 \+ RND2\(\) \* 15, guardrailLateral\(s\) \+ 1\.0\)/);
    // ② 防回退旧字面量（S15 影子：回退 12+RND2()*8 即红；S16 纯单源化回退 13+ 即红）
    expect(scenery).not.toMatch(/Math\.max\(12 \+ RND2\(\) \* 8/);
    expect(scenery).not.toMatch(/Math\.max\(13 \+ RND2\(\) \* 15/);
    // ③ 契约：底缘（min|lat| − 锥半径×最大scale）必须离路肩外缘 >0.45m。
    //    实测 12.4012(min|lat|) − 0.308(0.22×1.4) = 12.0932 > 11.6+0.45=12.05 ✓
    expect(SHOULDER_OUTER).toBe(11.6);
    const coneRadius = 0.22;            // ConeGeometry(0.22,0.5,4,1,true)
    const maxScale = 0.7 + 0.7;         // gs = 0.7+RND2()*0.7 → max 1.4
    const minLat = SHOULDER_OUTER + 0.8; // 草簇下限
    expect(minLat - coneRadius * maxScale).toBeGreaterThan(SHOULDER_OUTER + 0.45);
  });
});

describe('V106 · 砾石绘制结构护栏（报告 §七.4 P1）', () => {
  it('Track.ts gravelTexture tiers 三档循环 + 椭圆绘制存在（防绘制被废）', () => {
    const track = readFileSync(resolve(ROOT, 'src/render/Track.ts'), 'utf8');
    expect(track).toMatch(/const tiers: ReadonlyArray<readonly \[number, number, number\]> = \[/);
    expect(track).toMatch(/\[1500, 1, 0\.55\], \/\/ 细砂砾/);
    expect(track).toMatch(/\[700, 2, 0\.65\], \/\/ 中砾石/);
    expect(track).toMatch(/\[250, 4, 0\.75\] \/\/ 粗石/);
    expect(track).toMatch(/for \(const \[count, r, aMax\] of tiers\)/);
    expect(track).toMatch(/ctx\.ellipse\(x, y, r \* \(0\.7 \+ rnd\(\) \* 0\.6\), r \* \(0\.55 \+ rnd\(\) \* 0\.6\), rnd\(\) \* Math\.PI, 0, Math\.PI \* 2\)/);
  });
});

describe('V109 · artifact 复核链内容护栏（外审 §七.1/§七.3/§七.5）', () => {
  /**
   * 背景（外审 §七.5）：artifact_audit.mjs 是 CI artifact 复核链的执行体（V109 起
   * normal/shadow 两态 audit step 都进 ci.yml）。若它被「留名清空体」（保留文件/函数名、
   * 清空判据）静默废掉，CI 的 audit step 恒绿 ⇒ 复核链名存实亡且无告警。本块锁其内容：
   * rows_of 双分支、正常态五判据、shadow 自证态判据、派生式 cap 复算行、exit(1) 结尾。
   * ⚠ 本 describe 已纳入 V104 元断言 A/B 互锁（删除/清空整个 describe 也红）。
   */
  const audit = readFileSync(resolve(ROOT, 'tools/visual/artifact_audit.mjs'), 'utf8');
  it('artifact_audit.mjs：rows_of 双分支 + 正常态五判据 + shadow 判据 + cap 复算 + exit(1)（留名清空体即红）', () => {
    // rows_of 兼容 V106 扁平 rows 与 V107 {rows, keys} 包装（WRAPPED/FLAT 双分支）
    expect(audit).toMatch(/function rows_of\(json, key\)/);
    expect(audit).toMatch(/shape: 'WRAPPED'/);
    expect(audit).toMatch(/shape: 'FLAT'/);
    // 正常态五判据（problems.push 全在，缺一即复核链漏判）
    expect(audit).toMatch(/gravel\.ok === true/);
    expect(audit).toMatch(/visual\.ok === true/);
    expect(audit).toMatch(/d104meta\.shape !== 'WRAPPED'/);
    expect(audit).toMatch(/d104meta\.keys\.length !== 7/);
    expect(audit).toMatch(/d104MeanMax < 0\.01/);
    // shadow 自证态判据（外审 §七.3）：ARTIFACT_MODE 开关 + d104Max ≥ 0.5 判别力硬证
    expect(audit).toMatch(/ARTIFACT_MODE === 'shadow'/);
    expect(audit).toMatch(/d104MeanMax >= 0\.5/);
    // 派生式上界复算 cap 行（与 gravel_pairs.mjs 同源整行，外审 §七.4）+ exit(1) 结尾
    expect(audit).toMatch(/const derivedMeanMax = Math\.min\(ZERO_ENVELOPE_ABS_CAP, Math\.max\(NOISE_MEAN_MAX, 1\.5 \* otherMeanMax\)\)/);
    expect(audit).toMatch(/process\.exit\(1\)/);
    // ── V110 · 工具链纵深补丁（外审 §七.1/§七.2/§七.3）追加护栏（同一 it 内追加，不新增 it）──
    // ③ 抽 checkD104 消两态重复：函数体存在 + 两态各恰 1 次调用（'lt' 正常态 / 'ge' shadow 自证态）
    expect(audit).toMatch(/function checkD104\(/);
    expect((audit.match(/checkD104\(visual, 'lt'\)/g) || []).length).toBe(1);
    expect((audit.match(/checkD104\(visual, 'ge'\)/g) || []).length).toBe(1);
    // ③ 判据文案去重锁：抽函数后两态判据字面各恰 1 次（防判据再分叉成两份）
    expect((audit.match(/d104MeanMax < 0\.01/g) || []).length).toBe(1);
    expect((audit.match(/d104MeanMax >= 0\.5/g) || []).length).toBe(1);
    // ① cap 在 audit 层生效（外审 §七.1/§4.2）：复算 derivedMeanMax 后同步判 zeroEnvelope.meanMax
    //   （影子 S2：gravel.ok=true + zeroEnvelope.meanMax=40 此前 audit PASS 的证据伪造缺口）
    expect(audit).toMatch(/zeroMeanMax > derivedMeanMax/);
    expect(audit).toMatch(/zeroEnvelope\.meanMax/);
    // ② 双态口径显式化（外审 §七.2/§4.3）：shadow 态 VISUAL_OUT 未指向 shadow 产物目录即显式转红
    //   ⚠ V110 回归补丁：判据必须对**末级目录名**（basename）判，不对绝对路径子串判 ——
    //   父路径含 shadow（如 …/shadow-repo/…）时子串判会静默失效（假 PASS）。
    expect(audit).toMatch(/import \{ resolve, basename \} from 'node:path'/);
    expect(audit).toMatch(/!basename\(out\)\.toLowerCase\(\)\.includes\('shadow'\)/);
    // ② 结论随产物落盘（artifact_audit_report.json 随 metrics 一起进 CI artifact）
    expect(audit).toMatch(/artifact_audit_report\.json/);
    // ④ run_visual 证据目录先清（防上一轮残留 metrics 被 audit 当本轮证据 ⇒ 假绿；且限 .qa 之内）
    const runVisualSrc = readFileSync(resolve(ROOT, 'tools/visual/run_visual.mjs'), 'utf8');
    expect(runVisualSrc).toMatch(/rmSync\(out, \{ recursive: true, force: true \}\)/);
    expect(runVisualSrc).toMatch(/startsWith\(qaRoot \+ sep\)/);
    // 调用点锁（V110 回归补丁 → V111 加固，外审 §4.1 P0）：函数体存在 ≠ 被调用 —— 删掉
    // cleanOut 调用行后行为级反证为「上一轮残留 metrics 被 audit 当本轮证据」⇒ 假绿完整复活。
    // ⚠ 原单条计数锁可被「注释掉调用行但保留字符串」绕过（影子 M1 实测 60/60 全绿：match 仍
    //   命中注释里的字符串），故升级为三道 + 一道去注释计数：
    //   ① 语句级行锚定（调用行独占一行，前后无其它代码/尾随注释）
    //   ② 去注释反向锁（同一行 `//`/`/*` 之后出现该调用即红 —— M1 影子形态）
    //   ③ 原计数锁（原文字面恰好 1 次；「注释掉再补一份」会变 2 ⇒ 亦红）
    //   ④ 去注释后计数锁（把注释整段剥掉仍须恰好 1 次 ⇒ 堵「块注释独占多行、把调用行包在
    //      注释体内部」这种 ①② 都漏的形态）
    // ⚠ 本文件**不得出现该调用行的字面**（会污染 ③④ 计数）：正则一律由字符拼接构造，
    //   CLEAN_CALL = 「cleanOut」+「(env);」的转义形式。
    const CLEAN_CALL = 'cleanOut' + '\\(env\\);';
    expect(runVisualSrc).toMatch(new RegExp(`^\\s*${CLEAN_CALL}\\s*$`, 'm'));
    expect(runVisualSrc).not.toMatch(new RegExp(`(//|/\\*)[^\\n]*${CLEAN_CALL}`));
    expect((runVisualSrc.match(new RegExp(CLEAN_CALL, 'g')) || []).length).toBe(1);
    const noComment = runVisualSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect((noComment.match(new RegExp(CLEAN_CALL, 'g')) || []).length).toBe(1);
    // ⑤ cleanOut 不删 .qa 根（V111 · 外审 §4.3 P2）：根分支必须 warn + return，只有子目录分支 rmSync
    expect(runVisualSrc).toMatch(/out === qaRoot\) \{/);
    expect(runVisualSrc).toMatch(/拒绝清空整个 \.qa 证据树/);
    // ⑥ audit 下限对称（V111 · 外审 §4.2 P1）：上界之外必须同时判下界（防基线人为清零 + ok 同步伪造）
    //   ⚠ 该判据字面在 artifact_audit.mjs 内恰 1 次（防两态/两处判据分叉）
    expect(audit).toMatch(/zeroMeanMax < 0\.05/);
    expect((audit.match(/zeroMeanMax < 0\.05/g) || []).length).toBe(1);
    // ⑦ writeJson 落盘可见（V111 · 外审 §4.5 P2）：返回 boolean（失败带具体路径 warn）+ audit
    //   落盘失败即 problems.push，且该 push 必须在 `problems.length === 0` 判定**之前**
    const commonSrc = readFileSync(resolve(ROOT, 'tools/visual/lib/common.mjs'), 'utf8');
    expect(commonSrc).toMatch(/export function writeJson\(out, name, obj\)/);
    expect(commonSrc).toMatch(/写 JSON 失败 \$\{file\}/);
    expect(commonSrc).toMatch(/export function writeJson[\s\S]*?return false;/);
    expect(audit).toMatch(/const reportOk = writeJson\(out, 'artifact_audit_report\.json'/);
    expect(audit).toMatch(/if \(!reportOk\) problems\.push\(/);
    // ⑨ 判据块位置锁（V112 · 外审 §4.2 P1）：上面两条只锁「字符串存在」，挡不住**位置**攻击 ——
    //   把 `if (!reportOk) problems.push(...)` 整行挪进 PASS 判定块内后，判定早已发生、push 不影响
    //   exit(0)，而两条 toMatch 仍全绿（影子 M7 实测 60/60 全绿，A9「报告路径 EISDIR ⇒ 无法落盘」
    //   由红变假 PASS）。故本处补三段顺序锁：writeJson 落盘 → 落盘失败判据 → PASS 判定块。
    // ⚠ 三处 indexOf 一律在**去注释**源码上算：否则「把真判据注释掉 + 在 PASS 块内补一份」
    //   仍能命中注释里的字面而假绿（与 ④ cleanOut 去注释计数锁同一个踩坑）。
    // ⚠ 每个锚点都必须先断言 >= 0：锚点漂移（改名/改写法）时 indexOf 返回 -1，
    //   `-1 < passAt` 会静默通过 —— 本仓已踩过「锚点不存在 ⇒ 断言假绿」的陷阱，宁可红。
    const auditNoComment = audit.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const reportAt = auditNoComment.indexOf('const reportOk = writeJson(');
    const reportPushAt = auditNoComment.indexOf('if (!reportOk) problems.push(');
    const passAt = auditNoComment.indexOf('if (problems.length === 0)');
    const passExitAt = auditNoComment.indexOf('process.exit(0)');
    // 锚点自证：passAt 之后确实紧跟 exit(0)（防锚点指向别处却「顺序成立」而假绿）
    expect(reportAt).toBeGreaterThan(-1);
    expect(reportPushAt).toBeGreaterThan(-1);
    expect(passAt).toBeGreaterThan(-1);
    expect(passExitAt).toBeGreaterThan(passAt);
    // 位置锁本体：落盘 → 落盘失败判据 → PASS 判定（判据块挪进 PASS 块内即 push 位置 > passAt ⇒ 红）
    expect(reportAt).toBeLessThan(reportPushAt);
    expect(reportPushAt).toBeLessThan(passAt);
    // ⑧ ci.yml job 超时上限（防 dev server 挂死烧满 runner 6h；顺序/needs/step 名不动）
    const ciSrc = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ciSrc).toMatch(/timeout-minutes: 25/);
    expect(ciSrc).toMatch(/timeout-minutes: 60/);
  });
});
