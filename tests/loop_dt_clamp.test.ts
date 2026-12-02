/**
 * Loop 单帧 dt 钳制回归（BUG-4 加固）。
 *
 * 原实现 `Math.min(maxFrameTime, (now - lastTime)/1000)` 只 clamp 上界；若首帧
 * rAF now < start() 的 performance.now()（不同时间域 / 极端调度），dt 为负 ⇒
 * accumulator 减小、countdownLeft -= dt 回退。本测试锁定下界钳制 `Math.max(0,...)`
 * 不回归（负 dt → 0、正常帧、超大 dt → 上界三种行为）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Loop } from '../src/core/Loop';

describe('Loop dt clamp', () => {
  let rafQueue: FrameRequestCallback[] = [];
  let now = 0;

  beforeEach(() => {
    rafQueue = [];
    now = 1000;
    // node 环境无 requestAnimationFrame：捕获回调以便手动驱动
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function pump(ms: number): void {
    now = ms;
    const cb = rafQueue.shift();
    if (!cb) throw new Error('no queued rAF callback');
    cb(now);
  }

  it('负 dt（首帧 now < start now）被钳到 0，不产生负累加/回退', () => {
    const frames: number[] = [];
    const ticks: number[] = [];
    const loop = new Loop(
      {
        tick: (step) => ticks.push(step),
        frame: (dt) => frames.push(dt)
      },
      120,
      0.1
    );
    loop.start(); // lastTime = performance.now() = 1000
    // 模拟首帧 now 略早于 start 时刻（时间域漂移 / 极端调度）：原始 dt = -0.005
    pump(995);
    expect(frames[0]).toBe(0);
    expect(ticks.length).toBe(0); // 无物理步被负 dt 倒灌
    // 随后正常帧：dt = (1016 - 995)/1000 = 0.021 → 累积触发物理步
    pump(1016);
    expect(frames[1]).toBeCloseTo(0.021, 5);
    expect(ticks.length).toBeGreaterThan(0);
  });

  it('超大 dt 仍被上界 0.1 钳制（切后台回归不追帧）', () => {
    const frames: number[] = [];
    const loop = new Loop(
      {
        tick: () => {},
        frame: (dt) => frames.push(dt)
      },
      120,
      0.1
    );
    loop.start(); // lastTime = 1000
    pump(1000 + 5000); // dt = 5s → 应钳 0.1
    expect(frames[0]).toBeCloseTo(0.1, 5);
  });
});
