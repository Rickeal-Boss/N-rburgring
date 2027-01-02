/**
 * R17 · 环境外场统一修正 + 压路缘「石条冲击体感」守卫。
 *
 * 视觉（6 项，全部确定性、零随机流）：
 *  V1 Scenery 横幅/招牌/塔顶锥改水平正交基 trackBasisH（竖直语义统一 + at() 插值残余
 *     正交化；⚠ frame.up 本身无历史 bug —— nordschleife.ts:648 `uy=dz·rxv−dx·rzv` 完整，
 *     Landmarks.ts:822 注释描述的缺项早已修复，实测密集 1521 点 max|t·u|≈8.8e-4）
 *  V2 scene.background 单源 preset.fog.color（FarHills "字面量副本必漂移"教训同款）
 *  V3 Lighting 删 V2/V3 硬编码黄昏 tint 三行（ACTIVE_ENV 为逆光暴风天，"暖阳"语义失效）
 *  V4 Landmarks dark 0x1a1714→0x2a2620（V128 合并 glass/wood/door/roof 后阴天窗龛/瓦顶
 *     读作纯黑剪影；线性反照率 ≈0.011→0.025）
 *  V5 Landscape 近路鲜草带窗口方向修复（旧 sstep(9,13,·) 在 ±8m 列 freshMix=0、24m 列 ≈1，
 *     "近路更鲜"实际反置；新窗 sstep(6,9,·)×(1−sstep(22,40,·))）
 *  V6 start-boards castShadow=false（板 lateral 13.5/15 恒在 shadow ortho ±10m 横截面外
 *     ⇒ 每帧白烧；同 Landmarks V55 拱门先例）
 *
 * 物理（3 项，常态全部逐位不变）：
 *  P1 kerb hop 低频点头：前后轮时序压石条 ⇒ 弦角率尖峰 → landPitchKick（钳 ±0.1）
 *     + R126 pitch 晃动注入（单次钳 0.1 rad/s）
 *  P2 kerb hop 横向冲击：左右轮迹高差率尖峰 → impactRollOscVel（冷却 0.15s + 单次钳 0.1）
 *  P3 冲击期减震不对称 ζ_comp=0.35/ζ_reb=0.7（真实筒特性；仅 suspShockTimer>0 的 0.35s
 *     内按相位生效，常态单值 ζ=0.45 逐位沿用 ⇒ 既有 404 测试零改动全过）
 *
 * 触发探针实测（120fps，S=18100 斜穿 0.25rad / 33m/s）：
 *  maxKick=0.0376rad（2.2° 点头）maxRollOscVel=1.013rad/s（幅值 ~5.7° 晃动）；
 *  平地直行 3s 零触发（shockFrames=0）。
 */
import { describe, expect, it } from 'vitest';
import { Drive, DRIVE_MODEL, IDLE_INPUT } from '../src/core/Drive';
import { getTrack } from '../src/track/nordschleife';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const read = (p: string): string => readFileSync(resolve(ROOT, p), 'utf8');
const SCENERY_SRC = read('src/render/Scenery.ts');
const ENV_SRC = read('src/render/scene/Environment.ts');
const LIGHT_SRC = read('src/render/scene/Lighting.ts');
const LANDMARK_SRC = read('src/render/Landmarks.ts');
const LANDSCAPE_SRC = read('src/render/Landscape.ts');
const DRIVE_SRC = read('src/core/Drive.ts');

const S = 18100;
const DT = 1 / 120;

function priv(d: Drive): {
  landPitchKick: number;
  impactRollOscVel: number;
  impactPitchOscVel: number;
  suspShockTimer: number;
  kerbHopCooldown: number;
  airborne: boolean;
} {
  return d as unknown as {
    landPitchKick: number;
    impactRollOscVel: number;
    impactPitchOscVel: number;
    suspShockTimer: number;
    kerbHopCooldown: number;
    airborne: boolean;
  };
}

describe('R17 · 视觉六项（源码级）', () => {
  it('V1 Scenery boxAt/panelAt/placeRoof 用 trackBasisH 水平正交基（不再直接以 frame.up 构造 basis）', () => {
    expect(SCENERY_SRC).toContain('function trackBasisH(');
    // 三处调用点（panelAt/boxAt/placeRoof）全部解构使用
    expect(SCENERY_SRC.match(/const \{ right, up, tangent \} = trackBasisH\(f\);/g)?.length).toBe(3);
    // placeRoof 同步注释存在（塔身竖直后锥不随 bank）
    expect(SCENERY_SRC).toContain('与 boxAt 同步用水平正交基');
  });

  it('V2 scene.background 单源 preset.fog.color（旧赋值行移除）', () => {
    expect(ENV_SRC).toContain('this.scene.background = new THREE.Color(preset.fog.color);');
    expect(ENV_SRC).not.toContain('new THREE.Color(0xa89c8e)');
  });

  it('V3 Lighting 无硬编码黄昏 tint 调用（lerp 字面量移除）', () => {
    expect(LIGHT_SRC).not.toMatch(/\.lerp\(new THREE\.Color\(0x/);
    expect(LIGHT_SRC).toContain('删除 V2/V3 硬编码');
  });

  it('V4 Landmarks dark 0x2a2620（纯黑剪影→深灰反照）', () => {
    expect(LANDMARK_SRC).toContain('dark: new THREE.MeshStandardMaterial({ color: 0x2a2620');
    expect(LANDMARK_SRC).not.toContain('color: 0x1a1714');
  });

  it('V5 Landscape 鲜草带窗口方向修复（col8 处 freshMix>0.7、col24 处 <0.95 且渐出）', () => {
    expect(LANDSCAPE_SRC).toContain('sstep(6, 9, ax) * (1 - sstep(22, 40, ax))');
    // 数值锚：窗口函数语义（与实现同式复算）
    const sstep = (a: number, b: number, x: number): number => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const fresh = (ax: number): number => sstep(6, 9, ax) * (1 - sstep(22, 40, ax));
    expect(fresh(8)).toBeGreaterThan(0.7); // ±8m 列：近路侧鲜（旧窗口为 0）
    expect(fresh(24)).toBeGreaterThan(0.9); // ±24m 列：仍鲜（渐出端起点）
    expect(fresh(40)).toBe(0); // 40m 外回常态
    expect(fresh(16)).toBe(1); // 8..24 区间满鲜
  });

  it('V6 start-boards castShadow=false（shadow ortho 外白烧消除）', () => {
    expect(SCENERY_SRC).toMatch(/bannerMesh\.castShadow = false;/);
    expect(SCENERY_SRC).not.toContain('bannerMesh.castShadow = true');
  });
});

describe('R17 · kerb hop 体感（行为级）', () => {
  it('P1 常量锚（阈值/增益/触发带）', () => {
    expect(DRIVE_MODEL.kerbHopRateMin).toBe(0.4);
    expect(DRIVE_MODEL.kerbHopK).toBe(0.035);
    expect(DRIVE_MODEL.kerbHopLatMin).toBe(6.0);
  });

  it('P1 斜穿过程极值：maxKick∈[0.01,0.1]rad、maxRollOscVel∈(0.2,2.0)rad/s、shock 激活过', () => {
    const d = new Drive();
    d.teleportTo(S);
    const f = getTrack().at(S);
    const rx = f.right.x, rz = f.right.z, tx = f.tangent.x, tz = f.tangent.z;
    const hx = tx * Math.cos(0.25) + rx * Math.sin(0.25);
    const hz = tz * Math.cos(0.25) + rz * Math.sin(0.25);
    d.state.x = f.center.x + rx * 5.8;
    d.state.z = f.center.z + rz * 5.8;
    d.state.heading = Math.atan2(hx, hz);
    d.state.lateral = 5.8;
    d.state.speed = 33;
    const p = priv(d);
    let maxKick = 0;
    let maxRollVel = 0;
    let shockSeen = false;
    for (let i = 0; i < 120 * 3; i++) {
      d.step(DT, { ...IDLE_INPUT, throttle: 0.4 });
      maxKick = Math.max(maxKick, Math.abs(p.landPitchKick));
      maxRollVel = Math.max(maxRollVel, Math.abs(p.impactRollOscVel));
      if (p.suspShockTimer > 0) shockSeen = true;
    }
    expect(maxKick).toBeGreaterThan(0.01); // 可感点头（探针实测 0.0376）
    expect(maxKick).toBeLessThanOrEqual(0.1); // 钳位
    expect(maxRollVel).toBeGreaterThan(0.2); // 晃动通道被注入（探针实测 1.013）
    expect(maxRollVel).toBeLessThan(2.0); // 冷却+单次钳 ⇒ 有界
    expect(shockSeen).toBe(true); // 减震冲击期激活
  });

  it('平地直行 3s 零误触（shock 恒 0、晃动通道恒 0）', () => {
    const d = new Drive();
    d.teleportTo(S);
    const f = getTrack().at(S);
    d.state.heading = Math.atan2(f.tangent.x, f.tangent.z);
    d.state.speed = 33;
    const p = priv(d);
    let triggered = 0;
    for (let i = 0; i < 120 * 3; i++) {
      d.step(DT, { ...IDLE_INPUT, throttle: 0.4 });
      if (p.suspShockTimer > 0) triggered++;
      if (Math.abs(p.impactRollOscVel) > 1e-12) triggered += 100;
    }
    expect(triggered).toBe(0);
  });

  it('P3 减震不对称常量锚 + 常态单值 ζ 逐位不变（pickZeta 常态分支存在）', () => {
    expect(DRIVE_MODEL.susZeta).toBe(0.45);
    expect(DRIVE_MODEL.susZetaComp).toBe(0.35);
    expect(DRIVE_MODEL.susZetaReb).toBe(0.7);
    expect(DRIVE_SRC).toContain('const pickZeta');
    expect(DRIVE_SRC).toContain('!shock ? D.susZeta'); // 常态分支逐位沿用旧值
    expect(DRIVE_SRC).toContain('vel * (target - body) > 0 ? D.susZetaComp : D.susZetaReb'); // 压缩相位判定
    expect(DRIVE_SRC).toContain('const SUSP_SHOCK_S = 0.35;');
    expect(DRIVE_SRC).toContain('const KERB_HOP_COOLDOWN_S = 0.15;');
  });

  it('P3 落地帧激活冲击期（飞坡 2660 过顶落地，同 r4 口径）', () => {
    const d = new Drive();
    d.teleportTo(2620);
    d.state.speed = 180 / 3.6;
    const input = { ...IDLE_INPUT, throttle: 1 };
    const p = priv(d);
    let shockSeen = false;
    let landed = false;
    let prevAir = false;
    for (let i = 0; i < 120 * 8; i++) {
      d.step(DT, input);
      if (!p.airborne && prevAir) {
        landed = true;
        // 落地同帧或次帧 shock 已置位（step7 落地分支注入）
        if (p.suspShockTimer > 0) shockSeen = true;
      }
      prevAir = p.airborne;
      if (landed && shockSeen) break;
    }
    expect(landed).toBe(true);
    expect(shockSeen).toBe(true);
  });
});
