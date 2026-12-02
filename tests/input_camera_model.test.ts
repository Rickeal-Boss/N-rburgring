/**
 * V71 · 输入/相机/模型 纯函数回归（按键序列 → 机位/模型状态）。
 *
 * 覆盖 team-lead 三项需求的可测部分，全部为**纯逻辑**（无 THREE / 无 DOM），
 * 在 Node 直读 CameraRig 导出的纯函数，锁定「按键 → 期望状态」的分流真源：
 *  1. 机位循环 wrap-around（C 键：chase→hood→cabin→side→chase）
 *  2. 数字键 1..4 直选机位下标（Digit1~4 → 0..3；越界返回 -1）
 *  3. KeyM 模型切换门控（v800 可切 / r7·ding·#car=v800w 强制 不可切）
 *  4. KeyM 模型切换目标翻转（程序化↔GLB 互斥）
 *  5. KeyM 不可切换的 HUD 文案（区分两种根因，不误导）
 *
 * ⚠ 不实例化 CameraRig（避免 three 的 WebGL/Canvas 依赖），只测导出纯函数；
 *   Game.ts 的挂监听 / 换车流程属集成路径，由 tsc + 既有回归网保障。
 */
import { describe, expect, it } from 'vitest';
import {
  canToggleCarModel,
  modelToggleToast,
  nextViewFor,
  toggleModelTarget,
  viewIndexForDigit
} from '../src/render/CameraRig';

const VIEW_COUNT = 4; // CYCLE_VIEWS = ['chase','hood','cabin','side']

describe('V71 机位循环（nextViewFor）', () => {
  it('正常循环 wrap-around：chase→hood→cabin→side→chase', () => {
    expect(nextViewFor(0, VIEW_COUNT)).toBe(1); // chase→hood
    expect(nextViewFor(1, VIEW_COUNT)).toBe(2); // hood→cabin
    expect(nextViewFor(2, VIEW_COUNT)).toBe(3); // cabin→side
    expect(nextViewFor(3, VIEW_COUNT)).toBe(0); // side→chase（wrap）
  });

  it('当前下标越界按 mod 收进合法域后再 +1', () => {
    expect(nextViewFor(4, VIEW_COUNT)).toBe(1); // 4%4=0 → 1
    expect(nextViewFor(-1, VIEW_COUNT)).toBe(0); // -1%4=-1 → 0
  });

  it('空机位表（count<=0）防御返回 0，不 NaN', () => {
    expect(nextViewFor(0, 0)).toBe(0);
    expect(nextViewFor(0, -3)).toBe(0);
  });
});

describe('V71 数字键直选（viewIndexForDigit）', () => {
  it('Digit1~4 → 0..3（0-based）', () => {
    expect(viewIndexForDigit(1, VIEW_COUNT)).toBe(0); // chase
    expect(viewIndexForDigit(2, VIEW_COUNT)).toBe(1); // hood
    expect(viewIndexForDigit(3, VIEW_COUNT)).toBe(2); // cabin
    expect(viewIndexForDigit(4, VIEW_COUNT)).toBe(3); // side
  });

  it('越界返回 -1（调用方忽略，不越界访问）', () => {
    expect(viewIndexForDigit(0, VIEW_COUNT)).toBe(-1);
    expect(viewIndexForDigit(5, VIEW_COUNT)).toBe(-1);
    expect(viewIndexForDigit(99, VIEW_COUNT)).toBe(-1);
  });

  it('表长 < 数字时同样越界返回 -1（count=2 时 Digit3 无效）', () => {
    expect(viewIndexForDigit(3, 2)).toBe(-1);
    expect(viewIndexForDigit(2, 2)).toBe(1);
  });
});

describe('V71/V74 KeyM 模型切换门控（canToggleCarModel）', () => {
  it('v800 且非强制 → 可切换（程序化↔GLB）', () => {
    expect(canToggleCarModel('v800', false)).toBe(true);
  });

  it('v800 但 #car=v800w 强制 GLB → 不可切换（QA 钩子锁死）', () => {
    expect(canToggleCarModel('v800', true)).toBe(false);
  });

  it('V74：r7 / ding → 可切换（GLB↔程序化双表示）', () => {
    expect(canToggleCarModel('r7', false)).toBe(true);
    expect(canToggleCarModel('ding', false)).toBe(true);
  });

  it('V74：r7/ding 不受 #car=v800w 强制钩子影响（仅锁 v800）', () => {
    expect(canToggleCarModel('r7', true)).toBe(true);
    expect(canToggleCarModel('ding', true)).toBe(true);
  });
});

describe('V71 KeyM 模型切换目标（toggleModelTarget）', () => {
  it('布尔翻转：程序化(false)→GLB(true)，GLB(true)→程序化(false)', () => {
    expect(toggleModelTarget(false)).toBe(true);
    expect(toggleModelTarget(true)).toBe(false);
  });

  it('恒等两次翻转回原值（幂等往返）', () => {
    expect(toggleModelTarget(toggleModelTarget(true))).toBe(true);
    expect(toggleModelTarget(toggleModelTarget(false))).toBe(false);
  });
});

describe('V71/V74 KeyM 不可切换 HUD 文案（modelToggleToast）', () => {
  it('可切换（v800/r7/ding 非强制）→ null（调用方不 toast）', () => {
    expect(modelToggleToast('v800', false)).toBeNull();
    expect(modelToggleToast('r7', false)).toBeNull();
    expect(modelToggleToast('ding', false)).toBeNull();
  });

  it('v800 强制 GLB → 提示被 hash 锁死', () => {
    const msg = modelToggleToast('v800', true);
    expect(msg).toContain('强制');
    expect(msg).toContain('v800w');
  });

  it('V74：r7/ding 受强制钩子时仍可切 → null（钩子仅锁 v800）', () => {
    expect(modelToggleToast('r7', true)).toBeNull();
    expect(modelToggleToast('ding', true)).toBeNull();
  });
});
