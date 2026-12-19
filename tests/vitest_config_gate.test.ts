/**
 * V115 · `vitest` 的 `.qa` 排除护栏（源级，防「整体覆盖丢默认排除表」与「排除被删」静默回归）。
 *
 * ── 为什么需要这条护栏 ────────────────────────────────────────────────────
 * `.qa/` 是本仓的 **gitignore 暂存区**（`.gitignore:43`），但 **vitest 不看 .gitignore**：
 * 谁往 `.qa/` 放一个 `*.test.ts`，它就会被**静默收进测试集**、改变基线用例数（实测
 * `npx vitest list` 从 316 → 317）。A/B 实测：不加 pattern 时 `vitest list` = 317，
 * 加了 `exclude` 才是 316。
 *
 * 更危险的是**「整体覆盖」形态**：vitest 的 `test.exclude` 是**整体覆盖**而不是追加 ——
 * 只写一个 `.qa` pattern 会把默认排除表（node_modules 递归、dist 递归等）**整张丢掉**，
 * node_modules 里的测试会被重新收进来。正确写法必须**展开默认表再追加**：
 * `exclude: [...configDefaults.exclude, <那个 .qa 递归 pattern>]`。
 * （本注释刻意不写出 glob 字面量：它自身含「星号+斜杠」，写在块注释里会把注释提前闭合 ——
 *  本文件第一版就是这么炸的，`esbuild` 报 `Unexpected "."`。）
 *
 * **为什么需要测试而不是注释**：最初是靠 `.qa/` 里放一个「金丝雀」`*.test.ts` 来验证的，
 * 但 `.qa/` 是 **gitignored** ⇒ 金丝雀随时会被人当临时文件清掉（本轮就真的被清掉了）。
 * gitignored 的东西**不能当护栏**：它不进 `git status`、不进 review、删了也没人知道。
 * ⇒ 护栏必须落进 `tests/`（可见、被 review、删了会红）。
 *
 * ── 本文件锁的 6 条 ────────────────────────────────────────────────────────
 * 1. `test:` 配置块可定位（结构自检，防止护栏在源码重构后静默失效）。
 * 2. `exclude:` 数组里**必须**含 `...configDefaults.exclude` 展开（反向守卫：整体覆盖即红）。
 * 3. 数组**元素数 ≥ 2**（防「只写一个 pattern」把默认表挤掉）。
 * 4. 数组里**必须**含 `.qa` 的递归 pattern（引号归一化后比对，防格式化假红）。
 * 5. `configDefaults` 必须从 `vitest/config` 导入（否则展开在运行时是 ReferenceError）。
 * 6. 剥注释机制自检（合成样本）：整行 `//` 注释里的判据文案不得被当成配置读进来。
 *
 * ⚠ 已知局限（务必先读再改本文件）
 *   · 剥注释用**行式过滤**（见 `stripCommentLines`），**不要**换成「块注释正则」——
 *     块注释正则会从**行注释/字符串里**出现的「星号+斜杠」开始匹配，一路吃到下一个真正的
 *     注释结束符。本仓 `vite.config.ts` 就有一行 `// three@0.186.1 ... "three/addons/*" 映射`
 *     ⇒ 正则剥法会把从那里到**下一个闭符号**的整段源码吃掉，而 `exclude`
 *     那行恰在被吃掉的区间里 ⇒ **正向守卫假绿**（你以为在检查，其实那行代码被吃了）。
 *     （口径注明：该文件「开符号」出现 9 次、「闭符号」出现 7 次，**不配平** ⇒ 必然有
 *      开符号不是真注释开头；那个 `three/addons/` 通配就是元凶。）
 *     同一剥法在 `src/render/scene/Environment.ts` 上则会造成**反向守卫假绿**
 *     （见 `tests/sky_cloud_gate.test.ts` 的同款说明）。
 *   · 因此：**本文件与被测文件都不得出现裸的「星号+斜杠」在行注释里**。本仓可执行行里
 *     出现该组合的共 **8 处**、危险方向不同：
 *       ① `vite.config.ts` 的 `exclude: [...configDefaults.exclude, <那个 .qa 递归 pattern>]`
 *          （**1 处**）—— 该组合在**字符串字面量**里、合法；但那个 pattern **自身同时含
 *          开符号与闭符号**，一旦把这行包进块注释（注释掉旧配置），注释会**在中途闭合**、
 *          后半截变代码，症状是 `Unterminated template literal` / `vitest list` 掉数，
 *          看起来完全不像注释问题。
 *       ② `src/render/scene/Environment.ts` 有 **7 行**行内 `glsl` 注释标记与代码同行
 *          （`SKY_VERT` / `BAKE_VERT` / `SKY_UNIFORMS_GLSL` / `SKY_COLOR_GLSL` /
 *          `SKY_FRAG_PROCEDURAL` / `SKY_BAKE_FRAG` / `SKY_FRAG_SAMPLED`）—— 本身是合法块注释，
 *          但正是「块注释正则剥法」的匹配入口。**当前该文件开/闭符号 30/30 配平、旧正则只剥掉
 *          那 7 个行内标记与 JSDoc，未受损**；
 *          损伤是**潜伏**的：一旦有人在该文件的行注释或字符串里再写一个「星号+斜杠」，正则就
 *          从那里开始吃、一路吃到下一个闭符号。
 *          （口径声明：**本文件刻意不写字符数/百分比** —— 字符级占比随剥法实现浮动：被删行的
 *          换行符算不算、GLSL 模板串里以 `//` 开头的行算不算，都会给出不同的占比，写谁的数都会被
 *          下一任读者当成「另一个数」。故只写**实现无关**的结构事实：开符号/闭符号计数。）
 *   · `stripCommentLines` 会跳过**以 `*` 开头**的行；`vite.config.ts` 的行式过滤后共
 *     **36 行可执行**、无一以 `*` 开头（已核），故对本文件安全。它不是通用剥注释器。
 *
 * ⚠ 不写成断言的口径（人工验收）：`.qa/` 若出现 `*.test.ts`，`npx vitest list` 应仍为
 *   **316 + N**（本文件自身计入 N）。这条要跑 collect，故不进测试，留作人工核对。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CONFIG_REL = 'vite.config.ts';
const RAW = readFileSync(resolve(ROOT, CONFIG_REL), 'utf8');

/**
 * 只保留**可执行源码行**：空行、整行 `//` 注释、JSDoc 的 `*` 续行、注释起始行全部丢掉。
 * 与 `tests/sky_cloud_gate.test.ts` 的同名函数同源（那里有完整的「为什么不用正则剥」推导）。
 */
function stripCommentLines(s: string): string {
  return s
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim();
      return t !== '' && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    })
    .join('\n');
}

const CODE = stripCommentLines(RAW);

/** 从 `openIdx` 处的开括号起，返回配平括号之间的内容（跳过字符串字面量里的括号）。 */
function sliceBalanced(src: string, openIdx: number, open: string, close: string): string | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++; // 跳过转义
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return src.slice(openIdx + 1, i);
    }
  }
  return null;
}

/** 按顶层逗号切数组元素（忽略字符串内的逗号）。 */
function splitTopLevel(inner: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === '\\') cur += inner[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      cur += c;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out.filter((e) => e !== '');
}

/** `test: { … }` 配置块的源码切片（配平大括号，不信 `\n  },` 这种格式假设）。 */
function testBlock(): string {
  const i = CODE.indexOf('test: {');
  expect(
    i,
    `未在 ${CONFIG_REL} 找到 \`test: {\` 配置块 —— 若配置结构被重构（例如改成 \`test: defineConfig(...)\`），请同步更新本护栏，否则它会静默失效`
  ).toBeGreaterThanOrEqual(0);
  const block = sliceBalanced(CODE, CODE.indexOf('{', i), '{', '}');
  expect(
    block,
    `${CONFIG_REL} 的 \`test: {\` 大括号未配平 —— 切片失败，护栏失效（多半是注释提前闭合，见文件头「已知局限」）`
  ).not.toBeNull();
  return block as string;
}

/** `test` 块内 `exclude:` 数组的元素列表（未找到时返回 null）。 */
function excludeElements(): string[] | null {
  const block = testBlock();
  const i = block.indexOf('exclude:');
  if (i < 0) return null;
  const open = block.indexOf('[', i);
  if (open < 0) return null;
  const inner = sliceBalanced(block, open, '[', ']');
  if (inner === null) return null;
  return splitTopLevel(inner);
}

const ELEMENTS = excludeElements();

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 · vitest `test.exclude` 必须「追加 .qa」而不是「整体覆盖」', () => {
  it('1 · `test: {` 配置块与 `exclude:` 数组可定位（结构自检）', () => {
    expect(
      ELEMENTS,
      `${CONFIG_REL} 里找不到 \`test: { … exclude: [ … ] }\`。本护栏靠「切片 + 取数组元素」工作：结构一变它必须先红，` +
        `而不是静默跳过 —— 请同步更新 tests/vitest_config_gate.test.ts`
    ).not.toBeNull();
    expect((ELEMENTS as string[]).length, 'exclude 数组解析出 0 个元素，解析器失效').toBeGreaterThan(0);
  });

  it('2 · 反向守卫：exclude 数组内必须含 `...configDefaults.exclude` 展开（整体覆盖即红）', () => {
    const els = ELEMENTS as string[];
    expect(
      els.filter((e) => /configDefaults\s*\.\s*exclude/.test(e)).length,
      `vitest 的 \`test.exclude\` 是**整体覆盖**而不是追加：写成 \`exclude: ['**/.qa/**']\` 会把默认排除表` +
        `（\`**/node_modules/**\`、\`**/dist/**\` 等）整张丢掉 ⇒ node_modules 里的测试被重新收进来。` +
        `必须写成 \`exclude: [...configDefaults.exclude, '**/.qa/**']\`。实际数组元素：${JSON.stringify(els)}`
    ).toBeGreaterThanOrEqual(1);
  });

  it('3 · 数组元素数 ≥ 2（防「只写一个 pattern」把默认表挤掉）', () => {
    const els = ELEMENTS as string[];
    expect(
      els.length,
      `exclude 数组只有 ${els.length} 个元素 —— 一个 pattern 配不出「默认表 + .qa」两件事：` +
        `要么丢了默认表（整体覆盖），要么丢了 .qa 排除。实际：${JSON.stringify(els)}`
    ).toBeGreaterThanOrEqual(2);
  });

  it('4 · 数组内必须含 `.qa` 的递归 pattern（引号归一化后比对，防格式化假红）', () => {
    const els = (ELEMENTS as string[]).map((e) => e.replace(/^['"`]|['"`]$/g, '').trim());
    expect(
      els.includes('**/.qa/**'),
      `exclude 数组里缺少 \`.qa\` 的递归 pattern（期望元素 \`**/.qa/**\`）。` +
        `.qa/ 是 gitignored 暂存区但 vitest 不看 .gitignore ⇒ 谁往里放一个 \`*.test.ts\`，它就会被静默收进测试集` +
        `（实测基线 316 → 317）。实际元素（已去引号）：${JSON.stringify(els)}`
    ).toBe(true);
  });

  it('5 · `configDefaults` 必须从 `vitest/config` 导入（否则展开在运行时是 ReferenceError）', () => {
    expect(
      /import\s*\{[^}]*\bconfigDefaults\b[^}]*\}\s*from\s*['"]vitest\/config['"]/.test(CODE),
      `\`vite.config.ts\` 里用了 \`...configDefaults.exclude\`，但没从 \`vitest/config\` 导入 \`configDefaults\` —— ` +
        `tsc 会先报错，但本护栏提前把它锁死，免得有人「为了跑通」把展开改回整体覆盖`
    ).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('V115 · 剥注释机制自检（防「注释里写着判据文案」假绿）', () => {
  it('6 · 整行 `//` 注释里的判据文案不得被当成配置读进来（含行注释里出现星号+斜杠的情形）', () => {
    // 合成样本：第一行是**整行注释**，且故意含「星号+斜杠」（本仓 vite.config.ts 就有一行这样）。
    // 若有人把剥注释改成「块注释正则」，这一行会从星号+斜杠处开始吃掉后面所有内容 ⇒ 本断言假绿。
    const synthetic = ['// 旧写法 exclude: [x] 见 tools/a/*.mjs', "exclude: [...configDefaults.exclude, '**/.qa/**']"].join(
      '\n'
    );
    const stripped = stripCommentLines(synthetic);
    expect(
      stripped.includes("// 旧写法"),
      '整行 `//` 注释没有被剥掉 —— 剥注释机制失效，后面所有正向断言都可能被注释里的文案骗过（假绿）'
    ).toBe(false);
    expect(
      /exclude\s*:\s*\[\.\.\.configDefaults\.exclude/.test(stripped),
      '剥注释时把**可执行代码**一起吃了（行注释里的「星号+斜杠」触发了块注释匹配？）—— 这正是本仓踩过的坑，' +
        '必须用行式过滤，不能用块注释正则'
    ).toBe(true);
  });
});
