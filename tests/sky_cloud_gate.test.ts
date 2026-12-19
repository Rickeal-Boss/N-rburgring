/**
 * V115 · 天空云分支「总闸门」护栏（源级 + 常量级）。
 *
 * ── 为什么需要这条护栏 ────────────────────────────────────────────────────
 * V115 给云带加了 domain-warp，同时去掉了旧的 2.7× 单向轴拉伸、并羽化了云缘。
 * 这三处改动**共用同一份 `SKY_COLOR_GLSL`**，而这份 GLSL 有两个消费方：
 *   ① `SKY_BAKE_FRAG`        → 启动烘 1024×512 equirect → 天空球逐帧采样（**可见天空**）
 *   ② `SKY_FRAG_PROCEDURAL`  → PMREM 环境球 → `scene.environment` → **车漆反射**
 * ② 的云亮度分布是 R10b/R26 起多轮视觉审查锁定的**授权值**（柔光板 + 云顶亮边一起决定
 * 漆面上横向亮带的位置与强度）。所以 ② 必须传 `uCloudV115 = 0`：mix 在 0 档精确回落到
 * 本轮之前的字面量（`mix(x,y,0)=x`、`w*(2·0.9·0)=±0`、`uv+±0=uv`，IEEE754 下精确），
 * PMREM 输出与 V114 逐位相同（开发者已用 float32 复算 32,400 方向 max|Δ| = 0）。
 *
 * **风险（本测试的存在理由）**：`CLOUD_V115_ENV` 只要被从 0 改成 1，车漆反射就
 * 静默回归（云等值线方向 + 覆盖面积 + 云缘全部变），而**任何既有测试都拦不住** ——
 * 现有回归网全是数值/几何/音效契约，没有一条读过这个 shader 的源码。
 * 静态视觉审查也防不了：源码级护栏必须在 CI 里，靠人眼盯不住一个数字。
 *
 * ── 本文件锁的 5 组契约 ────────────────────────────────────────────────────
 * 1. 两个闸门常量值：SKY = 1、ENV = 0（写法容纳 `1` / `1.0` / `1.00`）。
 * 2. 两处调用点**按函数切片**传参正确（PMREM 用 ENV、bake 用 SKY）——不用全文
 *    `toMatch`，因为全文匹配会被注释里的字面量骗过（本仓踩过：注释写着判据文案会让
 *    断言假绿）。本文件在扫描前先剥掉块注释与整行 `//` 注释，双重保险。
 * 3. 三处 V115 改动**全部**在 `SKY_COLOR_GLSL` 里用 `uCloudV115` 门控（防「只门控
 *    warp」的老 bug 复发 —— 主理人已驳回首版）。
 * 4. 反向守卫：裸的旧式 uv 拉伸（不带闸门）、裸的旧云缘上沿（0.36/0.94）不得出现。
 * 5. 逐帧路径 `SKY_FRAG_SAMPLED` 不得含 `SKY_COLOR_GLSL` / fbm（R29/O4 性能契约：
 *    每帧只做 1 次 equirect 采样，不跑 fbm）。
 *
 * ⚠ 本文件只读源码字符串，不 import 任何渲染模块（不需要 WebGL 上下文）。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const ENV_REL = 'src/render/scene/Environment.ts';
const ENV_PATH = resolve(ROOT, ENV_REL);

const RAW = readFileSync(ENV_PATH, 'utf8');

/**
 * 剥注释：块注释（含 `/** *\/` 文档块）与**整行** `//` 注释都抹成空格。
 * 目的：本仓的注释里写着大量判据文案与旧字面量（例如旧 uv 拉伸、0.36/0.94 的复算表），
 * 全文 `toMatch` / `not.toMatch` 会被它们骗过 —— 剥掉注释后只对**可执行源码**下断言。
 * 只处理整行 `//`，不动行尾 `//`（GLSL 模板串里有行尾 `//` 注释，截断会误伤源码）。
 */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, ' ');
}

const SRC = stripComments(RAW);

/** 取 `startMarker` 起、到其后第一个**列 0** 的 `}`（含）为止的源码片段。 */
function sliceFn(startMarker: string): string {
  const i = SRC.indexOf(startMarker);
  expect(
    i,
    `未在 ${ENV_REL} 中找到函数声明 \`${startMarker}\` —— 若函数被改名/内联，请同步更新 tests/sky_cloud_gate.test.ts（本护栏按函数名切片，改名即失效）`
  ).toBeGreaterThanOrEqual(0);
  const j = SRC.indexOf('\n}', i + startMarker.length);
  return SRC.slice(i, j < 0 ? SRC.length : j);
}

/** 取 ``const <name> = ` ... `;`` 这段模板串（GLSL 常量）的内容。 */
function sliceTemplate(name: string): string {
  const marker = `const ${name} =`;
  const i = SRC.indexOf(marker);
  expect(
    i,
    `未在 ${ENV_REL} 中找到 \`${marker}\` —— 常量改名会让本护栏失效，请同步更新测试`
  ).toBeGreaterThanOrEqual(0);
  const j = SRC.indexOf('`;', i);
  expect(
    j,
    `常量 ${name} 的模板串没有以 \`\`\`;\`\` 结尾 —— 解析失败，护栏失效，请检查源码结构`
  ).toBeGreaterThan(i);
  return SRC.slice(i, j);
}

/** 读 `const NAME = <数字>;` 的声明次数与数值（注释已剥，只认可执行源码）。 */
function constDecl(name: string): { count: number; value: number } {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*(-?[0-9]+(?:\\.[0-9]+)?)\\s*;`, 'g');
  const ms = [...SRC.matchAll(re)];
  return { count: ms.length, value: ms.length === 1 ? Number(ms[0][1]) : Number.NaN };
}

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 ① 闸门常量值（唯一真源：改这一对常量即可整体回退/开启云形）', () => {
  it('CLOUD_V115_SKY 必须是 1（可见天空 = 新云形）', () => {
    const { count, value } = constDecl('CLOUD_V115_SKY');
    expect(
      count,
      `${ENV_REL} 中应恰好有 1 处 \`const CLOUD_V115_SKY = <数字>;\`，实际 ${count} 处（0 处=常量被删/改名，>1 处=出现第二真源）`
    ).toBe(1);
    expect(
      value,
      `CLOUD_V115_SKY 必须为 1（1 = 可见天空走 V115 新云形：去 2.7× 拉伸 + 云缘 0.36/0.88 + domain-warp）；实际为 ${value}`
    ).toBe(1);
  });

  it('CLOUD_V115_ENV 必须是 0（PMREM 环境球 / 车漆反射 = R10b·R26 授权的 legacy 值）', () => {
    const { count, value } = constDecl('CLOUD_V115_ENV');
    expect(
      count,
      `${ENV_REL} 中应恰好有 1 处 \`const CLOUD_V115_ENV = <数字>;\`，实际 ${count} 处（0 处=常量被删/改名，>1 处=出现第二真源）`
    ).toBe(1);
    expect(
      value,
      `CLOUD_V115_ENV 必须为 0。0 档让三处 V115 改动逐式回落到本轮之前的字面量 ⇒ PMREM 环境球输出与 V114 逐位相同 ⇒ 车漆反射（R10b/R26 多轮视觉审查锁定的授权值）不回归。` +
        `改成 1 会静默让车漆反射回归，且没有任何既有测试能拦住。若确需改新云形进环境球，请先拿到 R10b/R26 视觉审查授权，再同步更新本测试。实际为 ${value}`
    ).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 ② 两处消费方的传参（按函数切片匹配，防注释里的字面量假绿）', () => {
  it('makeProceduralSkyMaterial（PMREM 环境球）传 CLOUD_V115_ENV', () => {
    const slice = sliceFn('function makeProceduralSkyMaterial');
    expect(
      /skyUniforms\(\s*sunDir\s*,\s*preset\s*,\s*CLOUD_V115_ENV\s*\)/.test(slice),
      'makeProceduralSkyMaterial 里必须写 `skyUniforms(sunDir, preset, CLOUD_V115_ENV)` —— 它是 PMREM 环境球（车漆反射）的唯一传参点，传错常量即等于关掉闸门'
    ).toBe(true);
    expect(
      /CLOUD_V115_SKY/.test(slice),
      'makeProceduralSkyMaterial（PMREM 车漆反射）内不得出现 CLOUD_V115_SKY —— 传 1 就是让新云形进环境球，车漆反射回归'
    ).toBe(false);
  });

  it('bakeSkyEquirect（可见天空烘焙）传 CLOUD_V115_SKY', () => {
    const slice = sliceFn('function bakeSkyEquirect');
    expect(
      /skyUniforms\(\s*sunDir\s*,\s*preset\s*,\s*CLOUD_V115_SKY\s*\)/.test(slice),
      'bakeSkyEquirect 里必须写 `skyUniforms(sunDir, preset, CLOUD_V115_SKY)` —— 它烘出天空球逐帧采样的 equirect，传 0 会让可见天空退回 legacy 云形（V115 白做）'
    ).toBe(true);
    expect(
      /CLOUD_V115_ENV/.test(slice),
      'bakeSkyEquirect（可见天空）内不得出现 CLOUD_V115_ENV —— 传 0 会让可见天空退回 legacy 云形'
    ).toBe(false);
  });

  it('skyUniforms 的 cloudV115 形参禁止默认值（必须显式传，避免漏传静默走 legacy）', () => {
    const slice = sliceFn('function skyUniforms');
    expect(
      /cloudV115\s*:\s*number\s*=\s*[^,)\s]/.test(slice),
      'skyUniforms 的 `cloudV115: number` 不得带默认值 —— 两条消费方必须各自显式声明闸门档位，默认值会让漏传变成静默 legacy（可见天空不生效、或车漆反射回归，二者都不报错）'
    ).toBe(false);
    expect(
      /uCloudV115\s*:\s*\{\s*value\s*:\s*cloudV115\s*\}/.test(slice),
      'skyUniforms 必须把形参喂进 uniform：`uCloudV115: { value: cloudV115 }` —— 否则闸门常量传进来了也不生效'
    ).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 ③ 三处 V115 改动全部由 uCloudV115 门控（防「只门控 warp」复发）', () => {
  const GLSL = sliceTemplate('SKY_COLOR_GLSL');

  it('uniform 声明：SKY_UNIFORMS_GLSL 含 `uniform float uCloudV115;`', () => {
    expect(
      /uniform\s+float\s+uCloudV115\s*;/.test(sliceTemplate('SKY_UNIFORMS_GLSL')),
      'SKY_UNIFORMS_GLSL 必须声明 `uniform float uCloudV115;`（三处共用的总闸门）'
    ).toBe(true);
  });

  it('门控 1/3 · 云 uv 参数化：mix(vec2(0.6,1.6), vec2(1,1), uCloudV115)', () => {
    expect(
      /mix\(\s*vec2\(\s*0\.6\s*,\s*1\.6\s*\)\s*,\s*vec2\(\s*1(?:\.0+)?\s*,\s*1(?:\.0+)?\s*\)\s*,\s*uCloudV115\s*\)/.test(
        GLSL
      ),
      'SKY_COLOR_GLSL 的云分支必须用 `mix(vec2(0.6, 1.6), vec2(1.0, 1.0), uCloudV115)` 门控 uv 参数化（0 档 = legacy 2.7× 单向拉伸，1 档 = 各向同性）—— 漏门控会让 env map 的云等值线方向变，「PMREM 逐位不变」不成立'
    ).toBe(true);
  });

  it('门控 2/3 · domain-warp：w * (2.0 * uCloudWarp * uCloudV115)', () => {
    expect(
      /2(?:\.0+)?\s*\*\s*uCloudWarp\s*\*\s*uCloudV115/.test(GLSL),
      'SKY_COLOR_GLSL 必须用 `w * (2.0 * uCloudWarp * uCloudV115)` 门控 domain-warp（0 档 ⇒ w*(2·0.9·0)=±0.0，uv 精确不变）'
    ).toBe(true);
  });

  it('门控 3/3 · 云缘上下沿：mix(0.42,0.36,·) 与 mix(0.84,0.88,·)', () => {
    expect(
      /mix\(\s*0\.42\s*,\s*0\.36\s*,\s*uCloudV115\s*\)/.test(GLSL),
      'SKY_COLOR_GLSL 的云缘下沿必须门控为 `mix(0.42, 0.36, uCloudV115)`（0 档 legacy 0.42）'
    ).toBe(true);
    expect(
      /mix\(\s*0\.84\s*,\s*0\.88\s*,\s*uCloudV115\s*\)/.test(GLSL),
      'SKY_COLOR_GLSL 的云缘上沿必须门控为 `mix(0.84, 0.88, uCloudV115)`（0 档 legacy 0.84；1 档 0.88 而非 0.94 —— 0.94 被真机判「天空偏空」）'
    ).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 ④ 反向守卫：裸改（去掉闸门）即红', () => {
  it('不得出现未门控的旧式 uv 拉伸（`uv *= vec2(0.6, 1.6);`）', () => {
    expect(
      /uv\s*\*=\s*vec2\(\s*0\.6\s*,\s*1\.6\s*\)\s*;/.test(SRC),
      'Environment.ts 里出现了**未门控**的旧式 uv 拉伸（`uv *= vec2(0.6, 1.6);` 结尾带分号的裸语句）。这就是 V115 要根治的 2.7× 单向轴拉伸 —— 裸写会同时污染 PMREM 环境球（车漆反射回归）。必须写成 mix(vec2(0.6,1.6), vec2(1.0,1.0), uCloudV115)'
    ).toBe(false);
  });

  it('不得出现未门控的旧云缘上沿（smoothstep(0.36, 0.94, base)）', () => {
    expect(
      /smoothstep\(\s*0\.36\s*,\s*0\.94\s*,\s*base\s*\)/.test(SRC),
      'Environment.ts 里出现了裸的 `smoothstep(0.36, 0.94, base)`。0.94 上沿会让云核面积 −81.8%（equirect 复算，.qa/nr/v115/cloud_cover_sweep.mjs），真机读作「天空偏空」；而且它绕过了 uCloudV115 闸门 ⇒ PMREM 云覆盖率变。正确写法是 smoothstep(mix(0.42,0.36,uCloudV115), mix(0.84,0.88,uCloudV115), base)'
    ).toBe(false);
  });

  it('不得出现未门控的 domain-warp（w * 2.0 * uCloudWarp，不带 uCloudV115）', () => {
    expect(
      /uv\s*\+=\s*w\s*\*\s*\(?\s*2(?:\.0+)?\s*\*\s*uCloudWarp\s*\)?\s*;/.test(SRC),
      'Environment.ts 里出现了**未门控**的 domain-warp（warp 项里没有 uCloudV115）。这就是被主理人驳回首版的「只门控 warp 却漏掉另两处」的镜像 bug：warp 本身也必须被闸门乘住'
    ).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 ⑤ 性能契约：逐帧路径不跑 fbm（R29/O4）', () => {
  it('SKY_FRAG_SAMPLED 不含 SKY_COLOR_GLSL / fbm / skyColor', () => {
    const slice = sliceTemplate('SKY_FRAG_SAMPLED');
    expect(
      /SKY_COLOR_GLSL/.test(slice),
      'SKY_FRAG_SAMPLED（天空球逐帧）不得包含 SKY_COLOR_GLSL —— 逐帧跑三层 fbm（≈15 octave/px 全屏）会直接打掉 R29/O4 的性能契约；颜色计算只允许留在启动烘焙（SKY_BAKE_FRAG）'
    ).toBe(false);
    expect(
      /fbm\s*\(/.test(slice),
      'SKY_FRAG_SAMPLED（天空球逐帧）不得调用 fbm() —— 逐帧只允许 1 次 equirect 纹理采样 + tonemap'
    ).toBe(false);
    expect(
      /skyColor\s*\(/.test(slice),
      'SKY_FRAG_SAMPLED（天空球逐帧）不得调用 skyColor() —— 该函数内含 V115 domain-warp（额外 2 次 fbm），只允许在启动烘焙里跑一次'
    ).toBe(false);
    expect(
      /texture2D\(\s*uSkyMap/.test(slice),
      'SKY_FRAG_SAMPLED 必须仍然只做 `texture2D(uSkyMap, uv)` 采样（R29 的烘焙复用路径）'
    ).toBe(true);
  });
});
