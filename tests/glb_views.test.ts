/**
 * V84 P1-A · GLB 机位表过滤与切换回退（纯函数回归）。
 *
 * 背景（外部审查 V83 真机复测 + 深度审查，两源一致）：
 *   · GLB 单 mesh 无内饰：cabin 机位看到车体灰板/碎片（V83 已滤 cabin）；
 *   · 但 `views` 过滤集合漏了 **hood**（`glb_v83_hood.png` 蓝色车体碎片横穿下半屏），
 *     且 `selectCar`（菜单选车）路径完全没做机位回退（V83 只堵了 toggleCarModel 的 cabin）；
 *   · V83 回退到 **hood** 本身在 GLB 下也穿帮 ⇒ 应回退到 chase。
 *
 * 本块只测 CameraRig 导出的纯函数（无 THREE / 无 DOM），Node 直读：
 *   · glbCycleViews()：GLB 可循环表滤 cabin+hood、补 orbit（保 3 档）；
 *   · fallbackViewIndex(views, mode)：mode 不在表内 ⇒ chase 下标（回退），否则 -1。
 * Game.ts 的 views getter / ensureModeForSwitch 均为薄封装（tsc + 既有回归网保障）。
 */
import { describe, expect, it } from 'vitest';
import {
  CYCLE_VIEWS,
  fallbackViewIndex,
  glbCycleViews,
  nextViewFor,
  type CameraMode
} from '../src/render/CameraRig';
// V88 P0-3：切模占位「纯暗盒 → 带车身色+4轮近似车形」回归锁（真机「黑色方块」根因）
import { buildLowPlaceholder, createGlbCarAdapter } from '../src/model/GlbCarAdapter';

describe('V84 GLB 可循环机位表 glbCycleViews', () => {
  it('GLB 表不含 cabin 与 hood（两个穿帮机位都滤除）', () => {
    const views = glbCycleViews();
    expect(views).not.toContain('cabin');
    expect(views).not.toContain('hood');
  });

  it('GLB 表补 orbit（外部环绕机位，GLB 安全）保持 3 档', () => {
    const views = glbCycleViews();
    expect(views).toContain('orbit');
    expect(views.length).toBe(3);
    expect(views).toEqual(['chase', 'side', 'orbit']);
  });

  it('程序化车型仍用 CYCLE_VIEWS 4 档（含 cabin/hood，未被污染）', () => {
    expect(CYCLE_VIEWS).toEqual(['chase', 'hood', 'cabin', 'side']);
    expect(CYCLE_VIEWS.length).toBe(4);
  });

  it('GLB 表元素都是合法 CameraMode 且互异', () => {
    const views = glbCycleViews();
    expect(new Set(views).size).toBe(views.length);
    for (const v of views) {
      expect(['chase', 'hood', 'cabin', 'side', 'orbit', 'cabinDriver', 'cabinPassenger', 'cabinRear', 'free', 'crash']).toContain(v);
    }
  });
});

describe('V84 切换机位回退判据 fallbackViewIndex', () => {
  const glb = glbCycleViews(); // ['chase','side','orbit']

  it('机位在表内 ⇒ 不需回退（返回 -1）', () => {
    expect(fallbackViewIndex(glb, 'chase')).toBe(-1);
    expect(fallbackViewIndex(glb, 'side')).toBe(-1);
    expect(fallbackViewIndex(glb, 'orbit')).toBe(-1);
  });

  it('GLB 下 cabin/hood 不在表 ⇒ 回退到 chase 下标 0', () => {
    expect(fallbackViewIndex(glb, 'cabin')).toBe(0);
    expect(fallbackViewIndex(glb, 'hood')).toBe(0);
  });

  it('程序化（CYCLE_VIEWS）下 orbit 不在表 ⇒ 回退到 chase 下标 0', () => {
    expect(fallbackViewIndex(CYCLE_VIEWS, 'orbit')).toBe(0);
    expect(fallbackViewIndex(CYCLE_VIEWS, 'chase')).toBe(-1);
  });

  it('chase 不在表内（防御）⇒ 回退到 0 而非负/NaN', () => {
    const noChase: readonly CameraMode[] = ['side', 'orbit'];
    expect(fallbackViewIndex(noChase, 'cabin')).toBe(0);
  });

  it('C 键循环 GLB 表 wrap-around 不出现 undefined', () => {
    const views = glbCycleViews();
    for (let i = 0; i < 9; i++) {
      const next = (i % views.length) + 1; // nextViewFor 语义：从 i 前进 1
      const idx = next % views.length;
      expect(views[idx]).toBeDefined();
      expect(views[idx]).not.toBe('cabin');
      expect(views[idx]).not.toBe('hood');
    }
  });

  it('V86 P1-A 程序化 side(idx3) → GLB views 后 cycleIndex 对齐：首次 C 换档（非卡一次）', () => {
    // 根因：程序化 CYCLE_VIEWS=['chase','hood','cabin','side'] 下 side 是 idx3；切 GLB 后 mode
    //   仍 side（在 glb=['chase','side','orbit'] 表内，fallbackViewIndex=-1 不回退），但
    //   cycleIndex 残留 3（GLB 表仅 3 档）⇒ 首次 C (3+1)%3=1 → 仍 side（卡一次）。
    // 修复（Game.ensureModeForSwitch 无条件对齐）：cycleIndex = max(0, views.indexOf(mode))。
    const glb = glbCycleViews();
    const staleCi = CYCLE_VIEWS.indexOf('side'); // 程序化残留 idx3
    expect(staleCi).toBe(3);
    const alignedCi = Math.max(0, glb.indexOf('side')); // 无条件对齐 → idx1
    expect(alignedCi).toBe(1);
    // 首次 C：aligned 从 idx1 前进到 idx2（orbit），changed=true；stale 从 idx3 前进 (3+1)%3=1 → side 不变
    const nextAligned = nextViewFor(alignedCi, glb.length);
    const nextStale = nextViewFor(staleCi, glb.length);
    expect(glb[nextAligned]).toBe('orbit');
    expect(glb[nextStale]).toBe('side'); // 卡一次（stale 首次 C 仍 side）
    expect(nextAligned).not.toBe(nextStale);
  });
});

/* ═══════════ V88 P0-3 · 切模占位「非纯暗盒」回归锁 ═══════════
 * 真机报障（P0-3）：暂停「切换车辆模型」→ GlbCarAdapter.buildLowPlaceholder() 旧实现
 * 是 2 个纯暗盒（0x3a3f4a body + 0x23262e cabin，真机 afterToggle meshes=2 /
 * blackMats=2 / wheels=[] = 用户图 4 黑色方块）。V88 改为车身主色 body + 4 深色圆柱轮
 * + 深色座舱。本块锁：占位 mesh 数 ≥6、圆柱轮 =4、材质数 ≥3、不含纯暗盒色。
 */
describe('V88 P0-3 切模占位非纯暗盒', () => {
  it('占位含车身主色 body + 深色座舱 + 4 圆柱轮（≥6 mesh、≥3 材质、非暗盒色）', () => {
    const ph = buildLowPlaceholder();
    let meshCount = 0;
    let cylWheels = 0;
    const colors = new Set<number>();
    ph.traverse((o) => {
      const m = o as {
        isMesh?: boolean;
        geometry?: { type?: string };
        material?: { color?: { getHex?: () => number } };
      };
      if (!m.isMesh) return;
      meshCount++;
      if (m.geometry?.type === 'CylinderGeometry') cylWheels++;
      const hex = m.material?.color?.getHex?.();
      if (hex !== undefined) colors.add(hex);
    });
    expect(meshCount).toBeGreaterThanOrEqual(6); // body + cabin + 4 wheels
    expect(cylWheels).toBe(4); // 4 深色圆柱轮（近似车形可辨认）
    expect(colors.size).toBeGreaterThanOrEqual(3); // 车身/座舱/轮 三色
    // 不再用纯暗盒色（真机「黑色方块」根因）
    expect(colors.has(0x3a3f4a)).toBe(false);
    expect(colors.has(0x23262e)).toBe(false);
  });

  it('createGlbCarAdapter 占位期 body 同步挂占位（车始终可见可辨识，非空窗）', () => {
    const adapter = createGlbCarAdapter('http://127.0.0.1:1/__nope__.glb');
    expect(adapter.body.children.length).toBeGreaterThan(0); // 占位同步存在
    let meshCount = 0;
    adapter.body.traverse((o) => {
      if ((o as { isMesh?: boolean }).isMesh) meshCount++;
    });
    expect(meshCount).toBeGreaterThanOrEqual(6);
    adapter.dispose();
  });

  it('GLB 单 mesh 契约 wheels=[]（显式标注静态；wheelRadiusM 回吐程序化真源 0.382）', () => {
    const adapter = createGlbCarAdapter('http://127.0.0.1:1/__nope__.glb');
    // 契约：单 mesh 整车无法分离轮子 ⇒ wheels=[] 是设计（非缺轮 bug）
    expect(adapter.wheels.length).toBe(0);
    // P1-2：GLB 无滚动语义，但回吐 VEHICLE.wheelRadiusM（切模读数一致、不突变）
    expect(adapter.wheelRadiusM).toBeCloseTo(0.382, 4);
    adapter.dispose();
  });
});
