/**
 * R18 · 待拍板项落地守卫（制作人决策：2 做 / 4 不做并关闭待办）。
 *
 * 做：
 *  A · curbTier 8.8m 断崖消除：`curbTierAt`/`kerbWinAt` 在 8.8→9.0 窄窗 smoothstep
 *      连续衰减，[7.5,8.8] 恒 1.6/1、≥9.0 恒 1.0/0 逐位不变；旧实现 8.8 处
 *      depth=0.65 非零却从 1.6 硬切 1.0（−37.5% 阻力断崖）。
 *  B · 大负荷油门一阶滞后：踩下 τ=0.1s（电子节气门/涡轮建立，消除 0→1 瞬时满扭矩），
 *      松开 τ=0.02s，再乘开度权重 smoothStep01(0.2,0.6,thCmd) ⇒ 小开度巡航/滑行/
 *      刹车逐位不变，仅大脚加速瞬态有可感迟滞（0-100 慢 ~0.1s，仍在 (4.5,6.5)s 内）。
 *
 * 不做并关闭（登记于 docs/NR_DIMENSIONS.md §22）：
 *  · 腾空横摆角动量守恒（H2 空中权威 0.2× 契约 + 落地横摆过大次生风险）
 *  · 松油动能回收（regenSplitRatio 死配置，启用即破 r15 滑行胎温 38°C 契约）
 *  · 跨路桥/隧道 1° bank 横倾（桥实测 0°；隧道随 bank 倾斜才与路面吻合）
 *  · hood 米白内饰（R65-G8 用户确认基线，消除必致机盖出画）
 */
import { describe, expect, it } from 'vitest';
import { curbTierAt, kerbWinAt, Drive, DRIVE_MODEL, IDLE_INPUT } from '../src/core/Drive';

const DT = 1 / 120;
const priv = (d: Drive) => d as unknown as { throttleEff: number };

describe('R18 · A curbTier 8.8m 断崖消除', () => {
  it('curbTierAt / kerbWinAt 分段逐位保基线，8.8→9.0 窄窗连续无跳变', () => {
    expect(curbTierAt(7.5)).toBe(1.0); // 与旧实现 `>7.5` 门控逐位一致（该处 depth=0）
    for (const x of [7.5001, 7.8, 8.4, 8.8]) expect(curbTierAt(x)).toBe(1.6);
    expect(curbTierAt(8.9)).toBeCloseTo(1.3, 6);
    for (const x of [9.0, 9.5, 10.1]) expect(curbTierAt(x)).toBe(1.0);

    expect(kerbWinAt(7.5)).toBe(0);
    for (const x of [7.6, 8.4, 8.8]) expect(kerbWinAt(x)).toBe(1);
    expect(kerbWinAt(8.9)).toBeCloseTo(0.5, 6);
    for (const x of [9.0, 10.1]) expect(kerbWinAt(x)).toBe(0);

    // 旧实现在 8.799→8.801 跳变 0.6（tier）/ 1.0（kerbWin）；新实现 0.01m 步差 <0.03。
    // 7.5 处旧门控阶跃保留（该处 depth=0 ⇒ curbMag=0，物理连续），故从 7.51 起扫。
    let maxTierStep = 0;
    let maxWinStep = 0;
    for (let x = 7.51; x < 9.5; x += 0.01) {
      maxTierStep = Math.max(maxTierStep, Math.abs(curbTierAt(x + 0.01) - curbTierAt(x)));
      maxWinStep = Math.max(maxWinStep, Math.abs(kerbWinAt(x + 0.01) - kerbWinAt(x)));
    }
    // 理论最大步差 = 幅度 × smoothstep 中点斜率(1.5/0.2) × 0.01 = 0.045 / 0.075
    expect(maxTierStep).toBeLessThan(0.05);
    expect(maxWinStep).toBeLessThan(0.08);
  });
});

describe('R18 · B 大负荷油门滞后（行为级）', () => {
  it('满油非瞬时、稳态收敛、松油即时回位、小开度逐位跟随、传送复位', () => {
    expect(DRIVE_MODEL.throttleTau).toBe(0.1);
    expect(DRIVE_MODEL.throttleReleaseTau).toBe(0.02);

    const d = new Drive();
    d.teleportTo(18100);
    const p = priv(d);
    expect(p.throttleEff).toBe(0);

    // 小开度 0.2（巡航/滑行/刹车）：权重 0 ⇒ 逐位即时跟随
    d.step(DT, { ...IDLE_INPUT, throttle: 0.2 });
    expect(p.throttleEff).toBe(0.2);

    // 满油阶跃：首帧显著低于目标（消除瞬时满扭矩窜出），但已开始建立
    d.step(DT, { ...IDLE_INPUT, throttle: 1 });
    expect(p.throttleEff).toBeGreaterThan(0.2);
    expect(p.throttleEff).toBeLessThan(0.3);

    // 0.5s 满油后收敛到 ≥0.99（稳态 0-100 / 极速基线保住）
    for (let i = 0; i < 60; i++) d.step(DT, { ...IDLE_INPUT, throttle: 1 });
    expect(p.throttleEff).toBeGreaterThan(0.99);

    // 松油：ECU 断油，权重 0 ⇒ 立即回位，不残留驱动抵消制动
    d.step(DT, IDLE_INPUT);
    expect(p.throttleEff).toBe(0);

    // teleport 复位不残留上一位置节气门
    d.step(DT, { ...IDLE_INPUT, throttle: 1 });
    d.teleportTo(18200);
    expect(p.throttleEff).toBe(0);
  });
});
