/**
 * 纽北 · 横向剖面地形带（一个 Mesh / 一个材质）+ 地形采样纯函数
 *
 * 断面列（局部横向 x，单位 m）：
 *   [-1400, -800, -420, -220, -120, -60, -24, -8, 8, 24, 60, 120, 220, 420, 800, 1400]
 * 高程（相对路面中心平面）：
 *   |x|=8   −0.38  ← 低于土路肩外缘（−0.35），保证 3.2m 土带完整可见
 *   |x|=24  −0.45 ；60 −1.2 ；120 −2.2 ；220 −3.6 ；420 −7.0 ；800 −18 ；1400 −40
 *   |x| ∈ (60, 1400] 叠加低频起伏（振幅 0.8~18m，spec A2 中/远场滚动；沿弧长取周期函数
 *   ⇒ 闭合无接缝）；|x| ∈ (40, 300] 再叠 ~35m 波长 ±0.6m 高频小起伏（近中场呼吸感）。
 *   ⚠ 铁律：|x|≤24m 所有起伏恒 0（不顶穿路肩/路面），24→60m 渐入。
 *
 * ⚠ 为什么不照抄「|x|≤8 贴路面（y≈0）」：土路肩在 8.4→11.6 已按要求压低 0.35，
 *   若地面在 8→24 只从 0 降到 −0.4，土带外缘会在 x≈9.2 处没入草地 ⇒ 3.2m 土带只剩
 *   0.8m 可见。取 −0.38 起坡后土带全宽可见、且地面恒在土带之下（无翻边/无 z-fight 面）。
 *
 * ⚠ 横倾（bank）只在 |x| ≤ 24 内跟随（与土路肩外缘同高），24→60 渐隐到 0：
 *   赛道横倾最大 5.5°，若一路外推到 1400m 会抬升 130m+；而完全不跟随又会在
 *   土路肩外缘留下最大 1.1m 的台阶。24m 内同高 + 36m 渐隐是两难的折中。
 *
 * 列宽纪律（spec §8）：弯心内侧 R_min≈28.6m，内侧首列 8→24 的 16m 列宽 < 28.6m ⇒ 不自交。
 *
 * `terrainPoint()` 是**唯一地形高程真源**：树/岩石/看台等地物都用它落地，
 * 与地形网格顶点逐点同源（改剖面只改这一处）。
 *   V79 起列间分段线性 = 网格渲染口径；V80 南环折返带叠加地形下沉窗
 *   （track/surface.suedFoldSink，s∈[4940,5230]、lat∈[-800,-420]，峰值 -19m）。
 */
import * as THREE from 'three';
import { getCurrentMode, getTrack } from '../track/nordschleife';
import { terrainHeight } from '../track/surface';
import { COLUMNS } from '../track/columns';
export { COLUMNS }; // V83 单一真源 re-export（测试仍从本文件导入，指向同一常量）
import { canvasTexture, makeCanvas } from '../util/canvasTex';
import { makeLcg } from '../util/math';

/** 地形网格横向列（全列，含负半侧）—— V83 起为 `track/columns.COLUMNS` 唯一真源（单一常量）。
 *  V81 起导出（P1-C）：测试从本文件导入真实列，替代测试内硬编码副本，锁「渲染列 =
 *  函数列」同源（改渲染列忘改测试副本的坑）。⚠ surface.ts 的 GRID_COLS 现指向同一常量
 *  （track/columns.COLUMNS），本列与函数列**同一引用**（V83 单一真源，不再逐位相等）。 */

/** 平滑阶跃：x 在 [edge0,edge1] 内 0→1，边缘外钳制（列间曲率连续） */
function sstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/* ── spec A1：地形大尺度色块（vertex colors）────────────────────────────
 * 4 个基色（浅草/深草/橄榄/干土）按世界 (x,z) 低频噪声平滑混合，给高空俯瞰的
 * 「纯绿地毯」加草甸/林斑/土斑节奏。噪声用多组异频正弦叠加（确定性，无随机表），
 * 块尺度 ~150~300m（spec 120~260m 附近）；另加 `makeLcg` 每顶点 ±8% 亮度抖。
 *
 * ⚠ 关键：three 的 `map × vertexColor` 是相乘。若顶点色直接用基色（均值 ~0.4），
 *   与绿色贴图（均值 ~0.38）相乘会把整片地面压成深绿泥潭（0.4×0.38≈0.15 线性）。
 *   因此这里把混合色**归一化到 4 基色均值**（SPEC_MEAN）——顶点色成为「贴图均值
 *   1.0 附近的调制」，整场亮度保住现状基线，同时保留基色间的**相对**块间对比
 *   （浅草 ≈1.1×、深草 ≈0.7×、橄榄 ≈1.15×、干土 ≈0.9×）。渲染结果 = 绿贴图 ×
 *   调制 ⇒ 有明暗/色相节奏的田野，非纯色地毯。
 */
const C_LIGHT_GRASS = new THREE.Color(0x6f7d4f);
const C_DARK_GRASS = new THREE.Color(0x46523a);
const C_OLIVE = new THREE.Color(0x7a7a4e);
const C_DRY = new THREE.Color(0x6b5c40);
/** 4 基色 RGB 均值（sRGB 0..1），顶点色归一化除此 */
const SPEC_MEAN = new THREE.Color(
  (0x6f + 0x46 + 0x7a + 0x6b) / 4 / 255,
  (0x7d + 0x52 + 0x7a + 0x5c) / 4 / 255,
  (0x4f + 0x3a + 0x4e + 0x40) / 4 / 255
);

/**
 * V2 第 5 基色：苔藓/岩屑点缀色（更细色斑层次）。低权重混入，4 基色低频混结构不变，
 * 只给 150~300m 大色块之间加一层 ~50~90m 的细斑节奏。
 */
const C_MOSS = new THREE.Color(0x5a6b4a);
/** V2 岩壁/碎石色（陡坡露岩；归一化后是亮暖灰「碎石」调制） */
const C_ROCK = new THREE.Color(0x8f867c);
/** V2 近路鲜草（路肩外 8..24m 更鲜更密；归一化后偏亮饱和绿） */
const C_FRESH = new THREE.Color(0x5f7f3a);
/** 岩/鲜草色归一化到 4 基色均值（与基色同一调制空间，保证平均亮度仍在 ~1.0 附近）。
 *  ⚠ 逐通道手除（THREE.Color 无 divide，用 r/g/b 分量比）。 */
const ROCK_NORM = new THREE.Color(C_ROCK.r / SPEC_MEAN.r, C_ROCK.g / SPEC_MEAN.g, C_ROCK.b / SPEC_MEAN.b);
const FRESH_NORM = new THREE.Color(C_FRESH.r / SPEC_MEAN.r, C_FRESH.g / SPEC_MEAN.g, C_FRESH.b / SPEC_MEAN.b);

const _vcA = new THREE.Color();
const _vcB = new THREE.Color();
/** 世界 (x,z) → 顶点色（调制系数，均值 ~1.0）；`rnd` 提供确定性 ±8% 亮度抖 */
function sampleVertexColor(x: number, z: number, rnd: () => number, out: THREE.Color): THREE.Color {
  // 双轴低频噪声（块尺度 ~150~300m）：n0 绿度（深草↔浅草）、n1 干度（橄榄↔干土）
  const n0 = 0.5 + 0.5 * Math.sin(x * 0.031 + 1.3) * Math.sin(z * 0.029 + 2.7);
  const n1 = 0.5 + 0.5 * Math.sin(x * 0.024 + 0.4) * Math.sin(z * 0.022 + 4.1);
  const n2 = 0.5 + 0.5 * Math.sin(x * 0.047 + 5.9) * Math.sin(z * 0.045 + 1.1);
  const dryMix = n2 * 0.55; // 干土/橄榄混入比例（多数为绿，偶见干斑）
  // V2 第 5 基色层次：更高频双轴噪声（块尺度 ~50~90m）按低权重混入苔藓/岩屑色，
  // 给大色块之间加一层更细的节奏 —— 只加层次，4 基色低频混 + 亮度抖结构不变。
  const n3 = 0.5 + 0.5 * Math.sin(x * 0.061 + 3.4) * Math.sin(z * 0.057 + 0.9);
  _vcA.copy(C_DARK_GRASS).lerp(C_LIGHT_GRASS, n0);
  _vcB.copy(C_OLIVE).lerp(C_DRY, n1);
  out.copy(_vcA).lerp(_vcB, dryMix);
  out.lerp(C_MOSS, n3 * 0.2);
  out.r /= SPEC_MEAN.r;
  out.g /= SPEC_MEAN.g;
  out.b /= SPEC_MEAN.b;
  const j = 1 + (rnd() - 0.5) * 0.16; // ±8% 亮度抖
  return out.multiplyScalar(j);
}

/* ── V114 · 中尺度草甸起伏（20~40m 空档；用户指令「草地中距一片均匀橄榄绿」）──────
 * 真机证据（`.qa/nr/v114/v114c_orbit_2900.png`，草地 x∈[60,330] y∈[300,430]）：
 *   mean (72,79,45) / **std 1.4** —— 近场（V113 加密贴图颗粒）有颗粒，中距一片平。
 * 机理（为什么贴图路线不通）：`grassTexture` uv = 世界 xz/**40m** 一循环、1024² ⇒
 *   25.6 texel/m。20~40m 处屏幕尺度 ~10~15 px/m ⇒ 贴图被 minify 1.7~2.6×（mip1~mip2），
 *   V113 的 12.6% 细颗粒（1~2 texel = 4~8cm）在 mip 平均后对比归零；再往下压尺
 *   又会让 40m 循环读出格子。⇒ **中距唯一有效载体是顶点色**（栅格：环距 8m × 列距）。
 * ⚠ 本项真正的约束是**栅格各向异性**（必须先看 COLUMNS 再定波长，否则一定 aliasing）：
 *   COLUMNS = ±8/24/60/120/220/420/800/1400 ⇒ 列宽 16/36/60/100/160/200/220/600m。
 *   中距草带（|lat| 24~60）整段落在**36m 列宽**上 ⇒ 横向可分辨最短波长 ≈ 2~3×36 =
 *   72~108m。世界 xz 各向同性噪声（主理人规格里的 25m+55m）在 36m/60m 列宽下只有
 *   0.6~1.0 样本/波长 = 纯 aliasing（顶点交替取样 ⇒ 读作棋盘/折线栅栏，比「平」更糟）。
 *   ⇒ 本项改用 **(s, lat) 轨道系各向异性**：
 *     · s 向 λ≈34m（环距 8m ⇒ 4.2 样本/波长 ✓ 无 aliasing，Gouraud 插值不出马赫带）；
 *     · lat 向**只做慢变相位扰动**（λ=260m，60m 列距 4.3 样本/波长 ✓）把 s 向条带
 *       扭成不规则斑块 —— 不直接做横向明暗，故 36m 列宽也不会 aliasing。
 * 均值：两项 sin 的均值 = 0 ⇒ **整片草地平均亮度不变**，只加起伏（不抬/压整体明度）。
 * 确定性：零随机、不消费任何 `makeLcg` 序列（`vRnd` 调用次数不变 ⇒ 既有顶点色逐位保留）。
 */
/** 线性域调制幅度：×（1 ± 0.20）。
 *  ⚠ 定稿依据 = **主理人真机 A/B（suedschleife s=2900 orbit，纯草地区 24×24 tile 局部
 *  std：改前中位 4.64 → AMP=0.14 时 5.08/+9.5%，无 34m 复读、无马赫带）+ ACES 复算**：
 *  草色真机渲出 sRGB (72,79,45) ↔ ACES 前线性光量 (0.1532, 0.1748, 0.0795)（Node 逐通道
 *  反解，校验回 72/79/45）；该工作点上实测：线性 ±10% → 屏幕 ±7.8%（峰谷 11.2 级）、
 *  ±14% → ±10.9%（15.7 级）、±18% → ±14.1%（20.2 级）、±22% → ±17.2%（24.8 级）。
 *  ⇒ 取 **±0.20 线性 ≈ ±15% 屏幕明度（峰谷 ~22 级）**：0.14 实测仍差一档（+9.5% tile std），
 *  0.22 逼近「迷彩」上限，0.20 落在「看得出来但不像迷彩」的区间中段。
 *  回退杠杆：本常量 1 行；0.14（主理人已 A/B 过的一档）/0.09（更保守）都可直接回落。 */
const MID_BAND_AMP = 0.2;
/** s 向主波长目标（m）：实际取 round(L/λ) 个整数周期 ⇒ 闭环 s=L 与 s=0 同值、接缝无缝 */
const MID_BAND_LAMBDA = 34;
/** 次谐波周期比（主:次 ≈ 1:2.3，两个不可通约的整数周期叠加 ⇒ 斑块不规则、无 34m 复读） */
const MID_BAND_RATIO = 2.3;
/** lat 向相位扰动波长（m）：只扭相位（不做横向明暗）⇒ 36m 列宽下无 aliasing。
 *  V114 定稿 200 → **260m**（主理人建议：36m 列宽下 260m 只有 1.2·2π/260·36 = 1.04 rad
 *  的相位滑移，把横向可辨性再降一档，比降幅度更有效 —— 保幅度、只降横向周期性）。 */
const MID_BAND_LAT_LAMBDA = 260;

/**
 * 中尺度草甸调制（值域 ≈ ±1，均值 0）。纯函数、零随机。
 * @param s    环弧长（m，= i·step）
 * @param ax   |lateral|（m）
 * @param kMain/kSub 主/次谐波的**整数周期数**（= round(L/λ)，按本赛道长度取 ⇒ 闭环无缝）
 * @param len  赛道总长 L（m）
 */
function midBandMod(s: number, ax: number, kMain: number, kSub: number, len: number): number {
  const w = Math.sin((ax / MID_BAND_LAT_LAMBDA) * Math.PI * 2 + 0.7); // 慢变相位扰动（-1..1）
  const main = Math.sin((s * kMain / len) * Math.PI * 2 + 1.2 * w);
  const sub = Math.sin((s * kSub / len) * Math.PI * 2 + 1.3 + 0.7 * w);
  return 0.62 * main + 0.38 * sub;
}

/**
 * 弧长 s + 横向 lateral → 地形世界坐标（与地形网格顶点**同源**）。
 * 横向位置用水平右向（不含 bank），高程 = `terrainHeight`（本文件唯一真源，见 track/surface）。
 * V84：本函数即 `landscapeVertex`（网格 Pass-1 生成式）的**委托别名** —— 语义上
 * 「地形采样点」与「网格顶点」同一公式，仅角色区分；构造与测试共用 `landscapeVertex`。
 */
export function terrainPoint(s: number, lateral: number, out: THREE.Vector3): THREE.Vector3 {
  return landscapeVertex(s, lateral, out);
}

/* ── R5/R6 · 跨段压顶（地形面不得压在**别的赛段**车道上方）─────────────────────
 * 现象（R5 真机实锤：20710 chase/orbit 全屏只剩草皮、车半埋；R6 复验又抓到出生点 20627
 *   同样被埋——R5 只修了官方线后 20668–20830，T13 弯 20620–20654 仍被盖 1.0–2.0m）：
 *   T13→Sabine 起点直道与 Sabine-Schmitz 弯（s≈24–139）紧邻（直线距离 ~220m）；Sabine
 *   弯外侧 col=-220/-420 的顶点正好落在 T13 车道上方（col=-220 距 20710 中心 7m；
 *   col=-420 距 20620–20654 中心 93–165m，但 -220→-420 是 **200m 宽 quad**，面横跨过来
 *   y≈281.3–281.8 > 路面 279.4–281.0）。V116「浮空剔除」抓不到（质心 floatM≈0–1.5<2.0）。
 * 根因：地形是 (s,lat) 参数化放样，**同一世界点被两组 (s,lat) 覆盖**、两段 terrainHeight
 *   不一致（T13 段 279.7 vs Sabine 段 281.6–284.7）。
 * 规则（分层，只北环——南环折返带已有 suedFoldSink 且 V82/V84 南环同源断言不触发）：
 *   顶点世界 (x,z) 最近赛道点 sNear 与自身参数 s 环距 > 60m（V116 同口径常量）时：
 *     · 近列 |col|≤220：|latNear|<45 且 y > terrainHeight(sNear,latNear)+0.3 且 drop ≤5；
 *     · 远列 220<|col|≤420：|latNear|<170（大 quad 的顶点在 93–165m 外）且 drop ≤13；
 *   满足则 y = min(terrainHeight(sNear,latNear), center(sNear).y − 1.5) − 0.2
 *   （取 min 因 T13 弯内 20620–20648 中心比其后直道低 ~2m；0.2 防 z-fight）。
 * 覆盖：北环 223 个顶点（近列 134 + 远列 89；maxDrop 14.1m）；南环 0。起点区
 *   s∈[20560,20836] 每 2m 覆扫 0 坏点（R5 前 20704–20760 坏、R6 前 20620–20654 坏）。
 * 代价：每顶点多 1 次 closestS（|col|≤420 共 9/16 列，仅北环）；>420 列（-1400/-800/+800/
 *   +1400）不做。影响：Sabine 外 220–420m 坡面局部降 ≤14m（读作 T13 路堑切坡）；贴地物件
 *   用 terrainY/terrainHeight 仍在原位（均在 45m 走廊外）。 */
const CROSS_CAP_DS = 60;
const CROSS_CAP_LAT = 45;
const CROSS_CAP_LAT_FAR = 170;
const CROSS_CAP_ABOVE = 0.3;
const CROSS_CAP_DROP_MAX = 5;
const CROSS_CAP_DROP_MAX_FAR = 13;
const CROSS_CAP_SINK = 0.2;
const CROSS_CAP_MAX_COL = 420;

/** 已渲染地形网格顶点（Landscape Pass-1 生成式，纯函数）—— V84 起**导出**供测试共用。
 *  只依赖 `terrainHeight` + `COLUMNS` + `track`（无 canvas / 无 DOM），Node 可复算；
 *  是 Landscape 构造 Pass-1 每顶点 (ring i · step, COLUMNS[c]) 的**同一函数**，
 *  故断言其输出 = terrainHeight 即锁「网格顶点 y = 函数列值」契约（P1-C）。
 *  ⚠ 与 terrainPoint 同一公式（中心 + 水平右向·lateral，y = terrainHeight）：
 *    · 地形高程（world y）由 `track/surface.terrainHeight` 单一真源给出；
 *    · 横向位置用水平右向（不含 bank，与网格/物件贴地口径一致）；
 *    · R5/R6 起多一条**跨段压顶**（见上，仅北环）：顶点落在别段赛道走廊上方时把 y
 *      压到该段当地地形下 0.2m —— 其余顶点仍逐位 = terrainHeight(s, col)。 */
export function landscapeVertex(s: number, col: number, out: THREE.Vector3): THREE.Vector3 {
  const track = getTrack();
  const f = track.at(s);
  const rl = Math.hypot(f.tangent.x, f.tangent.z) || 1;
  const rhx = f.tangent.z / rl;
  const rhz = -f.tangent.x / rl;
  const x = f.center.x + rhx * col;
  const z = f.center.z + rhz * col;
  let y = terrainHeight(s, col);
  if (getCurrentMode() === 'nordschleife' && Math.abs(col) <= CROSS_CAP_MAX_COL) {
    const sNear = track.closestS(x, z);
    let ds = Math.abs(sNear - s);
    const L = track.length;
    if (ds > L * 0.5) ds = L - ds;
    if (ds > CROSS_CAP_DS) {
      const f2 = track.at(sNear);
      const latNear = (x - f2.center.x) * f2.right.x + (z - f2.center.z) * f2.right.z;
      const farCol = Math.abs(col) > 220;
      if (Math.abs(latNear) < (farCol ? CROSS_CAP_LAT_FAR : CROSS_CAP_LAT)) {
        const yT = terrainHeight(sNear, latNear);
        if (y > yT + CROSS_CAP_ABOVE && y - yT <= (farCol ? CROSS_CAP_DROP_MAX_FAR : CROSS_CAP_DROP_MAX)) {
          // 压到「该段当地地形 与 中心线路面下 1.5m」二者更低者再 −0.2：T13 弯内（20648–20664）
          // 中心线比其后的起点直道低 ~2m，只按 yT 压仍会高出弯道路面 0.8m（实测），故取 min。
          y = Math.min(yT, f2.center.y - 1.5) - CROSS_CAP_SINK;
        }
      }
    }
  }
  out.set(x, y, z);
  return out;
}

/** 仅取高程（落地用；与 terrainPoint 同语义，直接委托 surface 真源） */
export function terrainY(s: number, lateral: number): number {
  return terrainHeight(s, lateral);
}

const _ringA = new THREE.Vector3();
const _ringB = new THREE.Vector3();

/**
 * V84 已渲染地形网格在 (s, col) 的表面高程（环间线性插值，用**真实网格顶点**）。
 *
 * Landscape 网格 ring i 位于 s = i·step（step = length/round(length/8)），相邻 ring 间
 * **线性**渲染 ⇒ 本函数 = 已渲染网格在任意 s（非 ring 中心）的表面高程，由真实顶点
 * `landscapeVertex(s0,col)` / `landscapeVertex(s1,col)` 环间插值得到。
 * ⚠ terrainHeight 用连续 s（hf 周期 ~35m、sink ramp 170m），网格按 ring 采样后环间线性，
 *   两者在 s 向有残差（V82 P2-B 实测全域 0.12938m，本仓测试锁 <0.15，对驾驶零影响）。
 * 纯函数（无 canvas），供 tests（south_mountain / columns_single_source）与网格同源断言共用，
 * 删除测试内「自造期望」ringLinearInterp（本函数即该期望的真实网格版本）。
 */
export function landscapeMeshY(s: number, col: number): number {
  const track = getTrack();
  const spacing = 8;
  const n = Math.max(8, Math.round(track.length / spacing));
  const step = track.length / n;
  const s0 = Math.floor(s / step) * step;
  const s1 = s0 + step;
  const t = (s - s0) / step;
  const y0 = landscapeVertex(s0, col, _ringA).y;
  const y1 = landscapeVertex(s1, col, _ringB).y;
  return y0 + (y1 - y0) * t;
}

const _rkA = new THREE.Vector3();
const _rkB = new THREE.Vector3();
const _rkC = new THREE.Vector3();

/**
 * V88 P1-2 · 陡坡露岩 rockMix 纯计算（内部共享，**构造 Pass-2 与导出 landscapeRockMix 同源**）。
 * 输入：当前顶点 (vx,vy,vz) + 横向邻点 (vnx,vny,vnz，c−1 列) + 纵向邻点 (vpx,vpy,vpz，i−1 环)
 * （邻点可为 null = 无该方向），+ 横向列绝对 ax。
 * 计算局部坡度（横向/纵向邻点的**最大**高差/水平距比，与 V87 逐位同口径）+ rockPatch 斑块噪声，
 * 再乘岩壁门控 `sstep(60,140,ax)`，返回 0..~0.8 的 rockMix。
 * ⚠ 纯标量输入 ⇒ 调用方可传**任意来源**的顶点坐标（真实网格顶点 or Pass-1 缓存），
 *   只要数值相同则返回逐位相同（零行为变化：构造 Pass-2 改读缓存后顶点色逐位一致）。
 */
function rockMixFromNeighbors(
  ax: number,
  vx: number,
  vy: number,
  vz: number,
  vnx: number | null,
  vny: number | null,
  vnz: number | null,
  vpx: number | null,
  vpy: number | null,
  vpz: number | null
): number {
  let slope = 0;
  if (vnx !== null && vny !== null && vnz !== null) {
    const dx = vx - vnx;
    const dz = vz - vnz;
    const dh = Math.hypot(dx, dz);
    slope = Math.max(slope, Math.abs(vy - vny) / Math.max(0.5, dh));
  }
  if (vpx !== null && vpy !== null && vpz !== null) {
    const dx = vx - vpx;
    const dz = vz - vpz;
    const dh = Math.hypot(dx, dz);
    slope = Math.max(slope, Math.abs(vy - vpy) / Math.max(0.5, dh));
  }
  const rockPatch = 0.55 + 0.45 * Math.sin(vx * 0.083 + 2.2) * Math.sin(vz * 0.077 + 5.5);
  return sstep(0.1, 0.22, slope) * sstep(60, 140, ax) * rockPatch * 0.8;
}

/**
 * V87 P1-2 · 陡坡露岩 rockMix（导出纯函数，构造 Pass-2 与测试共用）。
 * 输入 (s, col)：**s 应为网格环 i·step、col 应为 COLUMNS 列值**（构造 Pass-2 即按此调用）；
 * 任意 s/col 会映射到最近环（Math.round(s/step)）与最近列（COLUMNS 最近值）—— 测试可探
 * 非列/非环值，但语义是「最近网格顶点」。内部委托 `rockMixFromNeighbors`（构造 Pass-2 同源
 * 纯函数）：用真实网格顶点 `landscapeVertex` 算局部坡度（同构造 Pass-2 口径：横向邻点 c−1
 * 与纵向邻点 i−1 的最大高差/水平距比），再乘岩壁门控与 rockPatch 斑块噪声。
 * ⚠ V87（P1-2 · E_grid 陡坡露岩修复）：岩壁门控 `sstep(24,60,|col|)` → `sstep(60,140,|col|)`
 *   —— E_grid 把 lat24→60 横向坡度推到 11.89~26.15%（sstep(0.1,0.22) 满值），原 sstep(24,60)
 *   在 ax=60 满值使 lat60-120 整带顶点色被拉向 ROCK_NORM 灰岩壁（低空靠树冠/雾掩盖，减树/
 *   改光照会翻「灰岩墙贴脸」）；V87 起岩壁只在 |x|>60 的真正远坡渐入，lat24-60 的 E_grid
 *   陡坡带保持绿坡。⚠ 只改颜色不动高程；|x|≤24 无岩（路肩/路面零影响）。
 */
export function landscapeRockMix(s: number, col: number): number {
  const track = getTrack();
  const spacing = 8;
  const n = Math.max(8, Math.round(track.length / spacing));
  const step = track.length / n;
  const i = Math.min(n, Math.max(0, Math.round(s / step)));
  // 最近网格列（col 为任意横向值；测试可探非列值，映射到最近列）
  let ci = 0;
  let best = Infinity;
  for (let k = 0; k < COLUMNS.length; k++) {
    const d = Math.abs(COLUMNS[k] - col);
    if (d < best) {
      best = d;
      ci = k;
    }
  }
  const ax = Math.abs(COLUMNS[ci]);
  const v = landscapeVertex(i * step, COLUMNS[ci], _rkA);
  // 邻点用独立临时向量（vn/vp 不得共用 _rkB，rockMixFromNeighbors 需同时读两者）
  let vn: THREE.Vector3 | null = null;
  if (ci > 0) vn = landscapeVertex(i * step, COLUMNS[ci - 1], _rkB);
  let vp: THREE.Vector3 | null = null;
  if (i > 0) vp = landscapeVertex((i - 1) * step, COLUMNS[ci], _rkC);
  return rockMixFromNeighbors(
    ax,
    v.x,
    v.y,
    v.z,
    vn ? vn.x : null,
    vn ? vn.y : null,
    vn ? vn.z : null,
    vp ? vp.x : null,
    vp ? vp.y : null,
    vp ? vp.z : null
  );
}

/**
 * V87 P0-1 · 地形网格几何数据（导出纯函数，构造器与测试共用）。
 * 只依赖 `terrainHeight` + `COLUMNS` + `track` + `landscapeVertex`（无 canvas / 无 DOM /
 * 无 THREE.Mesh），Node 可复算。返回：
 *   · pos/uv/col：Float32Array（rings·cols 顶点）
 *   · index：number[]（l0,l1,r0,r0,l1,r1 绕序 + 翻折翻转后绕序）
 *   · flipped：翻折翻转三角数（V86 实测南环 2574、北环 5625，阈值 <0 后更多）
 *   · culled：V116 P2b 剔除的「浮空翻折三角」数（悬空>2m ∧ Δs>60m；北环 2190 / 南环 1360）
 *   · rockMix：逐顶点陡坡露岩混合（V88 P1-2 · 构造 Pass-2 单源，供测试断言
 *     「构造 rockMix == landscapeRockMix(i*step, COLUMNS[c])」；构造器不消费，零行为变化）
 * ⚠ V87 从 Landscape 构造器抽出：构造器直接消费本函数建 BufferGeometry（零行为差异）；
 *   测试 import 本函数替代「自复刻网格 + 自应用翻折翻转」（V86 自证假阳性根因 —— 测试
 *   自己复刻 index/翻折，删掉 Landscape.ts 修复仍全绿 ⇒ 本测试锁真源）。
 * ⚠ 翻折翻转循环在 `computeVertexNormals` 之前（保持现有语义）；判据 `ny/nl < 0`
 *   （V87 P2-1：从 < −0.05 收紧到 < 0，近水平朝下残留 9 个清零）。
 */
export function buildLandscapeGeometryData(): {
  pos: Float32Array;
  uv: Float32Array;
  col: Float32Array;
  index: number[];
  flipped: number;
  /** V116 P2b · 被剔除的「浮空翻折三角」数（悬空>2m 且 Δs>60m；见剔除段注释） */
  culled: number;
  rockMix: Float64Array;
} {
  const track = getTrack();
  const spacing = 8;
  const n = Math.max(8, Math.round(track.length / spacing));
  const step = track.length / n;
  const rings = n + 1;
  const cols = COLUMNS.length;
  const pos = new Float32Array(rings * cols * 3);
  const uv = new Float32Array(rings * cols * 2);
  const col = new Float32Array(rings * cols * 3);
  // V88 P1-2 · 逐顶点 rockMix 记录（构造 Pass-2 单源，供「构造 == landscapeRockMix」断言；
  //   构造器不消费 —— 仅测试读，零行为变化）。⚠ float64：rockMix 是 float64 纯函数结果，
  //   用 Float32Array 会截断到 float32（~3e-8 残差）致断言非逐位一致 ⇒ 用 Float64Array。
  const rockMixArr = new Float64Array(rings * cols);
  const index: number[] = [];
  const tmp = new THREE.Vector3();
  const vc = new THREE.Color();
  const vRnd = makeLcg(0x5eecd1); // 顶点色确定性抖

  // 世界坐标缓存（第二遍算坡度用，避免重复 terrainPoint）
  const wx = new Float32Array(rings * cols);
  const wz = new Float32Array(rings * cols);
  // V88 P1-2 · float64 顶点缓存（rockMix 同源锁）：pos/wx/wz 是 Float32Array（float32 截断），
  //   rockMix 若用它们算坡度会与导出 landscapeRockMix（float64 重算 landscapeVertex）差 ~7e-5，
  //   非逐位一致；float64 缓存 fx/fy/fz 与 landscapeVertex 重算**逐位相同** ⇒ 零行为变化。
  const fx = new Float64Array(rings * cols);
  const fy = new Float64Array(rings * cols);
  const fz = new Float64Array(rings * cols);
  // Pass 1：位置 + UV（V116：UV 世界尺度 64m —— 原 40m 在贴地近景里 2~3 次重复可辨）
  for (let i = 0; i < rings; i++) {
    const s = i * step;
    for (let c = 0; c < cols; c++) {
      const x = COLUMNS[c];
      landscapeVertex(s, x, tmp);
      const idx = i * cols + c;
      const o = idx * 3;
      pos[o] = tmp.x;
      pos[o + 1] = tmp.y;
      pos[o + 2] = tmp.z;
      wx[idx] = tmp.x;
      wz[idx] = tmp.z;
      fx[idx] = tmp.x;
      fy[idx] = tmp.y;
      fz[idx] = tmp.z;
      const t = idx * 2;
      // V116 · 贴图 tile 周期 **40m → 64m**（贴地近景实测：40m 周期在画面里能数出 2~3 组
      //   **完全相同的**斑点阵列 —— 同一张贴图沿世界 xz 重复，一眼可辨；64m 下同机位
      //   一屏装不满一个周期）。本行是**唯一** uv 消费点（`grep "/ 40"` 已确认无其它）。
      uv[t] = tmp.x / 64;
      uv[t + 1] = tmp.z / 64;
    }
  }
  // Pass 2：顶点色 = 4 基色低频混 + 第 5 基色细斑 + 亮度抖（sampleVertexColor），
  // 再叠加两层颜色层次：陡坡露岩（landscapeRockMix 单源）+ 近路鲜草过渡带。
  // ⚠ 只改颜色，不动高程（|x|≤24 起伏恒 0 / 横倾跟随逻辑完全不受影响）。
  // V114 · 中尺度草甸谐波的**整数周期数**（按本赛道长度取 λ=L/k ⇒ s=L 与 s=0 同值，
  //   闭环接缝无缝；南环 L≈7.7km / 北环 L≈20.8km 各自取整，同一帧内不会读出复读周期）。
  const midKMain = Math.max(1, Math.round(track.length / MID_BAND_LAMBDA));
  const midKSub = Math.max(1, Math.round(track.length / (MID_BAND_LAMBDA * MID_BAND_RATIO)));
  for (let i = 0; i < rings; i++) {
    const s = i * step;
    for (let c = 0; c < cols; c++) {
      const idx = i * cols + c;
      const ax = Math.abs(COLUMNS[c]);
      sampleVertexColor(wx[idx], wz[idx], vRnd, vc);
      // V87 P1-2 · 岩壁/碎石（导出纯函数 landscapeRockMix 单源）：
      //   · 坡度（>10% 坡开始露岩，~22% 全露）；
      //   · × sstep(60,140,|x|) 门控：|x|≤60 完全无岩（E_grid 陡坡带保持绿坡），仅真远坡渐入；
      //   · × rockPatch（~75m 斑块噪声）把整面岩板打散成「露头」。
      // V88 P1-2 · O(3N) 加固：Pass-2 不再每顶点调 landscapeRockMix（其内部再算 3 次
      //   landscapeVertex → 南环 15,504 / 北环 39,060 顶点合计 46,512/117,180 次额外调用），
      //   改读 Pass-1 缓存邻点坐标（wx/wz + pos y），经 rockMixFromNeighbors 同口径计算；
      //   导出 landscapeRockMix 保留作测试单源、内部委托同一纯函数 ⇒ 顶点色**逐位一致**
      //   （零行为变化）。rockMixArr 逐顶点记录供「构造 == landscapeRockMix 单源」断言。
      let vnx: number | null = null;
      let vny: number | null = null;
      let vnz: number | null = null;
      if (c > 0) {
        const nIdx = idx - 1;
        vnx = fx[nIdx];
        vny = fy[nIdx];
        vnz = fz[nIdx];
      }
      let vpx: number | null = null;
      let vpy: number | null = null;
      let vpz: number | null = null;
      if (i > 0) {
        const pIdx = idx - cols;
        vpx = fx[pIdx];
        vpy = fy[pIdx];
        vpz = fz[pIdx];
      }
      const rockMix = rockMixFromNeighbors(
        ax,
        fx[idx],
        fy[idx],
        fz[idx],
        vnx,
        vny,
        vnz,
        vpx,
        vpy,
        vpz
      );
      rockMixArr[idx] = rockMix;
      if (rockMix > 0) vc.lerp(ROCK_NORM, rockMix);
      // 近路鲜草：路肩外 8..24m 草色更鲜更密（只调色），24→40m 渐隐回常态。
      // R17 · 修窗口方向反置：旧 sstep(9,13,·) 在 col8（±8m 列）处 freshMix=0、col24 处
      //  ≈1 —— 「近路更鲜」实际**峰值被推到 24m 外缘、8m 近路侧顶点色为零**，与设计意图
      //  相反。新窗 sstep(6,9,·)：col8 → smoothstep(0.667)≈0.74（近路侧鲜）、col24 →
      //  1−sstep(22,40,24)≈0.94（渐出端起点，24→40 渐隐）。确定性、无随机。
      const freshMix = sstep(6, 9, ax) * (1 - sstep(22, 40, ax));
      if (freshMix > 0) vc.lerp(FRESH_NORM, freshMix * 0.5);
      // V114 · 中尺度草甸起伏（20~40m 空档，参数/波长依据见 midBandMod 上方长注释）：
      //   乘性调制（均值 0 ⇒ 平均亮度不变）；岩石区（rockMix 高）幅度减半，防石头读成斑块。
      const midAmp = MID_BAND_AMP * (1 - 0.5 * rockMix);
      const midK = 1 + midBandMod(s, ax, midKMain, midKSub, track.length) * midAmp;
      const o = idx * 3;
      col[o] = vc.r * midK;
      col[o + 1] = vc.g * midK;
      col[o + 2] = vc.b * midK;
    }
  }

  for (let i = 0; i < n; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const l0 = i * cols + c;
      const l1 = (i + 1) * cols + c;
      const r0 = l0 + 1;
      const r1 = l1 + 1;
      index.push(l0, l1, r0, r0, l1, r1);
    }
  }

  // ══ V86 P0-A · 翻折三角形绕序翻转（黑天根因修复）══════════════════════════
  // 根因：s≈3750-3875 地形网格环放样在急弯内侧自交，产生法线朝下（normal.y<0）的三角形
  // 翻折到相机上方 ~1.1m —— 前向面（front-face）剔除后仍朝上可见 ⇒ 渲染纯黑。
  // heightfield 网格是单值高度场（无悬垂面），应**全部三角形一致朝上**：把 down-facing
  // （归一化法线 y<0）三角形绕序翻转（swap 后两顶点 B↔C，法线翻转 180°），
  // 使整张网格一致朝上；从相机下方看折叠三角被**背面剔除** ⇒ 不再纯黑。
  // ⚠ 必须在 computeVertexNormals 之前完成（normals 会按新绕序正确重算）。
  let flipped = 0;
  for (let i = 0; i < index.length; i += 3) {
    const ia = index[i] * 3;
    const ib = index[i + 1] * 3;
    const ic = index[i + 2] * 3;
    const abx = pos[ib] - pos[ia];
    const aby = pos[ib + 1] - pos[ia + 1];
    const abz = pos[ib + 2] - pos[ia + 2];
    const acx = pos[ic] - pos[ia];
    const acy = pos[ic + 1] - pos[ia + 1];
    const acz = pos[ic + 2] - pos[ia + 2];
    // 法线 = (B−A)×(C−A)，归一化后取 y 分量（nl 恒 >0，非退化三角形）
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz);
    // V87 P2-1 · 判据 ny/nl < 0（从 < −0.05 收紧，近水平朝下残留 9 个清零）
    if (nl > 0 && ny / nl < 0) {
      const t = index[i + 1];
      index[i + 1] = index[i + 2];
      index[i + 2] = t;
      flipped++;
    }
  }
  /* ══ V116 P2b · 浮空翻折三角剔除（「米黄横杆」根因修复）═══════════════════════
   * 现象（真机实锤，suedschleife s=3850 chase 稳态机位）：路面正前方悬着一条 ~10px 宽、
   *   米黄色的**水平薄片**；7/7 像素射线命中同一个三角（本例 = index 第 11284 个，
   *   顶点 A(-325.67,-7.56,-1919.74) / B(-329.90,-7.91,-1919.96) / C(-335.18,+19.79,-1719.97)，
   *   边长 4.26 / 201.97 / 201.86 m，面法线 y≈+0.99）。
   * 根因：地形是 **(s, lat) 参数化放样**，而**同一世界位置可能被两组 (s, lat) 覆盖** ——
   *   本赛道多处两条支线相距 < 420m（如 s=3009 与 s=3851，其间最短距离 ≈ 320m）。
   *   两条支线的高程不同 ⇒ 参数 (s=3009, lat=−320) 那片网被抬到 s=3851 支线地面
   *   **之上 4.15m**，悬空成"横杆"。V86 只做了绕序翻转（把「纯黑」变成「被背面剔除」），
   *   翻折几何一个没删；本机位下该三角与视线点积 −0.036（弱正面）⇒ 没被剔除。
   * 判据（probe8/probe9 实测分布定的，不是拍脑袋）：
   *   f  = quad 质心世界 y − terrainHeight(该质心最近的 (s, lat))   > 2.0 m
   *   Δs = |s_nearest − s_param|                                   > 60 m
   *   · **单用 f 不行**：合法远列三角（COLUMNS 420→800→1400 的列间线性插值 vs
   *     terrainHeight 的横向振幅不同源）f 可达 −78~+51 m，f>2m 有 2222(北)/1451(南) tri；
   *   · **Δs 的实际作用（实测，非推断）**：只排除「f 大但 Δs 小」的插值型远列三角
   *     （北 8 / 南 13 个）—— `f>2` 与 `f>2 ∧ Δs>60` 只差 **4(北) / 5(南)** 个 quad。
   *   · **破洞保护来自几何重叠，不来自 Δs**：覆盖层本身 Δs≈0、f≈0，任何阈值放宽都剔不到它。
   *     实测（测试线 4 档注入对照，还原后 md5 逐字节相同）：
   *       `CULL_FLOAT_M` 2.0→0.5（被剔 quad +36%/+15%）⇒ **holes=0**；
   *       `CULL_DS_M` 60→0（单用 f，被剔 1099/685）⇒ **holes=0**（只多剔 4/5 个 quad）；
   *       只有「剔到覆盖层」（−1e9 / −1）才 39060/14520 全缺。
   *     ⇒ 阈值被放宽时由 `tests/landscape_cull_coverage.test.ts` 的「剔除 quad ≤ 基线×1.1」
   *     拦，**而不是由 Δs 拦**。
   *   · 取交（按 quad 判、两三角同剔）：北环剔 **2190** tri（78,120→75,930，−2.80%）、
   *     南环剔 **1360** tri（29,040→27,680，−4.68%），tri 只降不升、DC 不变。
   * ⚠ flipped 计数语义不变（绕序翻转仍先做；本段只减索引、不改绕序）。
   * ⚠ 成本：每 quad 1 次 closestS（北环 39,060 / 南环 15,504 次）；本机实测 +200ms / +90ms
   *   （本机比正常机慢 10~20× ⇒ 折算正常机 ≈10~20ms），一次性构造成本。
   * ⚠ 提交说明口径：commit 21fc383 **之前**的说明（619620b..21fc383 区间）里
   *   「Δs>60m 保证『覆盖该点的是另一条 strip』⇒ 剔除不破洞」「实测 G∩H≈G」等表述
   *   已被上面的注入对照**证伪**，一律以本注释为准。 */
  const CULL_FLOAT_M = 2.0;
  const CULL_DS_M = 60;
  let culled = 0;
  const keptIndex: number[] = [];
  {
    const quadState = new Uint8Array(n * cols); // 0=未判 / 1=保留 / 2=剔除
    for (let t = 0; t < index.length; t += 3) {
      const v0 = index[t];
      const v1 = index[t + 1];
      const v2 = index[t + 2];
      // 反推 quad 基顶点：T1 序型 (v, v+cols, v+1) / (v, v+1, v+cols) ⇒ base=v；
      //   T2 序型 (v+1, v+cols, v+cols+1) / (v+1, v+cols+1, v+cols) ⇒ base=v0−1。
      const base = (v1 === v0 + cols && v2 === v0 + 1) || (v1 === v0 + 1 && v2 === v0 + cols) ? v0 : v0 - 1;
      let st = quadState[base];
      if (st === 0) {
        const b0 = base * 3;
        const b1 = (base + 1) * 3;
        const b2 = (base + cols) * 3;
        const b3 = (base + cols + 1) * 3;
        const cx = (pos[b0] + pos[b1] + pos[b2] + pos[b3]) * 0.25;
        const cy = (pos[b0 + 1] + pos[b1 + 1] + pos[b2 + 1] + pos[b3 + 1]) * 0.25;
        const cz = (pos[b0 + 2] + pos[b1 + 2] + pos[b2 + 2] + pos[b3 + 2]) * 0.25;
        const sNear = track.closestS(cx, cz);
        const fr = track.at(sNear);
        const latNear = (cx - fr.center.x) * fr.right.x + (cz - fr.center.z) * fr.right.z;
        const floatM = cy - terrainHeight(sNear, latNear);
        const sParam = (Math.floor(base / cols) + 0.5) * step;
        let ds = Math.abs(sNear - sParam);
        if (ds > track.length * 0.5) ds = track.length - ds; // 闭环取短弧
        st = floatM > CULL_FLOAT_M && ds > CULL_DS_M ? 2 : 1;
        quadState[base] = st;
      }
      if (st === 2) culled++;
      else keptIndex.push(v0, v1, v2);
    }
  }
  /* ══ R8 · 盖路四边形剔除（「地形盖住路面」根因修复，仅北环）══════════════════════
   * 现象（R6 遗留扫描，全部保留三角口径）：北环每 8m 路面中心采样 2604 点中 213 个坏点
   *   （bins s 7000:34 / 8000:48 / 11000:33 / 12000:12 / 13000:5 / 14000:22 / 15000:17 /
   *   16000:42）；加密到每 2m×lat{0,±4,±7,±9} 共 72,912 样本时 5,819 个坏点（车道内 |lat|≤7
   *   占 4,177）。起点区 20560–20830 已由 R5/R6 跨段压顶清零。
   * 根因：地形是 (s,lat) 参数化放样，|col|>420 的远列四边形（宽 380/600m）在赛道折返处
   *   横跨到**另一赛段**上空（例：s≈8872–8880 的 col 800..1400 四边形成片盖住 s≈7722–7880
   *   的整段路面，Δs≈1000m，顶点距最近路面 lat 44–319m）。跨段压顶（CROSS_CAP_*，仅
   *   |col|≤420 且 latNear<170）够不到这些远列大面；若强行把远列顶点拉低到地形会把整片
   *   山体拖出坑。
   * 判据（R8 实测影子验证后落地）：沿北环每 2m × lat{0,±4,±7,±9} 取路面点（高 = 路面
   *   横坡 center.y+right.y·lat）；对每个**仍保留**的 quad（两三角同剔，与 V116 同语义），
   *   若该 quad 任一三角在任一采样点 2D 重心内插高 y > 路面高 + COVER_M ⇒ 盖路，剔除。
   *   · 实测（影子→落地后测试复验）：责任 quad 仅 42 个（84 tri），全部采样坏点
   *     5,819 → 0（R6 每 8m 中心线口径 213 → 0）；其余地面仍覆盖被剔 quad（holes=0，
   *     见 tests/landscape_cull_coverage.test.ts）；北环被剔 quad 5043 → 5085
   *     （≤ 基线 5169×1.1=5686）。
   *   · R9 · 南环同样启用：实测南环 27,118 样本坏点 3,416（车道内 2,436）→ 0，仅剔 57 quad
   *     （114 tri），tri 27,680→27,566、culled 1,360→1,474、holes=0、hitFracMean=1.0000；
   *     只删索引 ⇒ suedFoldSink / V82 / V84 断言的顶点与高程逐位不变（原文「南环不启用」）。
   *   · 只删索引、不动顶点/高度/法线 ⇒ 压顶、V116、翻折计数逐位不变。
   * ⚠ 成本：采样（北 10,416×7 + 南 ~4,000×7）点 + 桶网格（CELL=32m）后逐 quad 查桶；北环
   *   一次性 +~120ms（本机 Node），南环 +~40–50ms。 */
  let outIndex = keptIndex;
  {
    const rc = cullRoadCoveringQuads(pos, keptIndex);
    outIndex = rc.index;
    culled += rc.removedQuads * 2;
  }
  return { pos, uv, col, index: outIndex, flipped, culled, rockMix: rockMixArr };
}

/**
 * R8 · 盖路四边形剔除（见 `buildLandscapeGeometryData` 调用处注释）。
 * 输入 `keptIndex`：每 quad 恰 6 项（T1 三顶点 + T2 三顶点，V116 段保序 push）。
 * 输出：新索引（被剔 quad 的 6 项整体移除）与被剔 quad 数。
 */
function cullRoadCoveringQuads(
  pos: Float32Array,
  keptIndex: number[]
): { index: number[]; removedQuads: number } {
  const track = getTrack();
  const L = track.length;
  const CELL = 32;
  const COVER_M = 0.3;
  const S_STEP = 2;
  const LAT_S = [0, 4, -4, 7, -7, 9, -9];
  const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);
  const buckets = new Map<number, number[]>();
  const bMin = new Map<number, number>();
  const sx: number[] = [];
  const sz: number[] = [];
  const sy: number[] = [];
  for (let s = 0; s < L; s += S_STEP) {
    const f = track.at(s);
    // 铁律：at() 返回共享对象；别的 at() 会覆写 ⇒ 立刻拷出标量
    const cx = f.center.x;
    const cy = f.center.y;
    const cz = f.center.z;
    const rx = f.right.x;
    const ry = f.right.y;
    const rz = f.right.z;
    for (let k = 0; k < LAT_S.length; k++) {
      const lat = LAT_S[k];
      const x = cx + rx * lat;
      const z = cz + rz * lat;
      const y = cy + ry * lat;
      const id = sx.length;
      sx.push(x);
      sz.push(z);
      sy.push(y);
      const bk = key(Math.floor(x / CELL), Math.floor(z / CELL));
      const arr = buckets.get(bk);
      if (arr) arr.push(id);
      else buckets.set(bk, [id]);
      const m = bMin.get(bk);
      if (m === undefined || y < m) bMin.set(bk, y);
    }
  }

  const quadCount = Math.floor(keptIndex.length / 6);
  const bad = new Uint8Array(quadCount);
  for (let q = 0; q < quadCount; q++) {
    const b = q * 6;
    const i0 = keptIndex[b];
    const i1 = keptIndex[b + 1];
    const i2 = keptIndex[b + 2];
    const i3 = keptIndex[b + 3];
    const i4 = keptIndex[b + 4];
    const i5 = keptIndex[b + 5];
    // quad 4 顶点 bbox 与最高顶点 y（内插 ≤ 顶点 max ⇒ 快速剪枝）
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    let yMax = -Infinity;
    for (let t = 0; t < 6; t++) {
      const o = keptIndex[b + t] * 3;
      const px = pos[o];
      const pz = pos[o + 2];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (pz < z0) z0 = pz;
      if (pz > z1) z1 = pz;
      if (pos[o + 1] > yMax) yMax = pos[o + 1];
    }
    const gx0 = Math.floor(x0 / CELL);
    const gx1 = Math.floor(x1 / CELL);
    const gz0 = Math.floor(z0 / CELL);
    const gz1 = Math.floor(z1 / CELL);
    let hit = false;
    for (let gx = gx0; gx <= gx1 && !hit; gx++) {
      for (let gz = gz0; gz <= gz1 && !hit; gz++) {
        const bk = key(gx, gz);
        const arr = buckets.get(bk);
        if (!arr) continue;
        // 快速剪枝：quad 最高顶点仍 ≤ 本桶**最低**路面+0.3 ⇒ 本桶任何点（sy≥桶 min）都不可能被盖
        if (yMax <= bMin.get(bk)! + COVER_M) continue;
        for (let n = 0; n < arr.length; n++) {
          const id = arr[n];
          const px = sx[id];
          const pz = sz[id];
          const lim = sy[id] + COVER_M;
          if (triYAt(pos, i0, i1, i2, px, pz) > lim || triYAt(pos, i3, i4, i5, px, pz) > lim) {
            hit = true;
            break;
          }
        }
      }
    }
    if (hit) bad[q] = 1;
  }
  const out: number[] = [];
  let removedQuads = 0;
  for (let q = 0; q < quadCount; q++) {
    const b = q * 6;
    if (bad[q]) {
      removedQuads++;
      continue;
    }
    out.push(
      keptIndex[b],
      keptIndex[b + 1],
      keptIndex[b + 2],
      keptIndex[b + 3],
      keptIndex[b + 4],
      keptIndex[b + 5]
    );
  }
  return { index: out, removedQuads };
}

/** 三角 (i0,i1,i2) 在 (px,pz) 的 2D 重心内插高；不在三角形内（或退化）返回 −Infinity */
function triYAt(pos: Float32Array, i0: number, i1: number, i2: number, px: number, pz: number): number {
  const a = i0 * 3;
  const b = i1 * 3;
  const c = i2 * 3;
  const ax = pos[a];
  const az = pos[a + 2];
  const v0x = pos[b] - ax;
  const v0z = pos[b + 2] - az;
  const v1x = pos[c] - ax;
  const v1z = pos[c + 2] - az;
  const v2x = px - ax;
  const v2z = pz - az;
  const den = v0x * v1z - v1x * v0z;
  if (Math.abs(den) < 1e-9) return -Infinity;
  const inv = 1 / den;
  const u = (v2x * v1z - v1x * v2z) * inv;
  const v = (v0x * v2z - v2x * v0z) * inv;
  if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) return -Infinity;
  return pos[a + 1] + u * (pos[b + 1] - pos[a + 1]) + v * (pos[c + 1] - pos[a + 1]);
}

/** 草地/泥土混合贴图（1024²，偏灰绿；V116：UV 世界尺度 **64m**，texel 6.25cm）
 *
 *  V116 · tile 周期 40m → 64m + **面积比 2.56× 密度补偿**（用户指令：贴地近景能数出
 *  2~3 组完全相同的斑点阵列）。周期拉长后 1024² 画布代表的世界面积从 40² 变 64² m²
 *  （texel 密度 25.6/m → 16/m），若各层数量不动，「每米颗粒数」直接掉到 39% ⇒ 近景会变糊。
 *  故**每个层的数量 ×(64/40)²=2.56**，半径 ×(40/64)=0.625（世界尺寸不变）：
 *    中尺度色斑 420→1075（半径**不缩**：这层是 1~3m 明暗起伏的主载体；实测面积和覆盖率
 *      124% → 317%（Node 复刻 rnd 序列算的），重度重叠但局部对比不降反升，见验收）
 *    大块低频 120→307（半径 40~120→25~75px，世界 1.56~4.7m 不变）
 *    泥土斑   54→138（6~30→3.75~18.75px，世界 0.23~1.17m 不变）
 *    小尺度苔藓/岩屑 220→563（3~14→1.9~8.75px，世界 0.12~0.55m 不变）
 *    细颗粒 72,000→184,320（**尺寸不变** ⇒ 世界 1.6×：3.9cm 单粒 → 6.25cm 单粒。这是换周期
 *      的**唯一真实代价**：近景单粒变大、被双线性放大后略糊；实测屏幕 8px std 0.408→0.522、
 *      |grad| 1.54→2.11（+37%）⇒ 局部对比没退化，变的是「粒」的尺寸不是「有没有细节」）
 *    草束短线 900→2,300（长宽 px 不变 ⇒ 世界 1.6×：0.12~0.35m → 0.19~0.56m）
 *  ⚠ 所有 rnd() 调用次数都变 ⇒ 图案整体重排（可接受：画布内容本就是一次性烘焙）；
 *   **种子仍 makeLcg(20260832) 不动** ⇒ 同代码同机逐位可复现。
 *
 *  V113 · 提高局部细节密度（用户指令「草地/地形单色无细节」）：
 *  真机实测（Edge 1280×720）草地纯色块局部 `std 1.17~2.01`，同帧沥青 `5~8` —— 草地比沥青
 *  还「平」4 倍。算术根因：救近场的那一层「细颗粒」原为 9000 枚、`fillRect(r,r)` 且
 *  r 均值 1.4（单枚 1.96px²）⇒ 9000×1.96 = 17,640 / 1,048,576 = **仅 1.68% 画布**，
 *  **98.3% 的像素一个颗粒都没有**；同时所有中尺度层 alpha ≤0.32 且同色系、重度重叠
 *  （420 枚 × ~2570px² = 103% 画布）⇒ 只剩极低频，局部 std 上不去。
 *  本版只加密/加对比（uv 除数、材质、顶点色、geometry 全部不动；仍走既有 makeLcg(20260832)，
 *  不换种子 ⇒ 既有斑块布局逐位保留）：
 *    ① 中尺度斑 alpha 上限 0.32 → **0.42**（下限 0.10 不动，LCG 调用次数不变）；
 *    ② 细颗粒 9,000 → **72,000**（覆盖率 1.7% → **12.6%**，Node 实测）、alpha 0.05~0.14 →
 *       **0.10~0.26**、亮度域 g 72~150 → **60~170**（单枚尺寸仍 0.5~2.3px）；
 *    ③ 新增「草束」短线层 900 条（见该层注释）。
 *  ⚠ 纹理空间 = 世界 (x,z)/64 的正投影 ⇒ **贴图里没有「上」方向**，草叶方向必须逐条全随机
 *    （统一竖直/统一方向会在俯视时读成条码或网纹）。 */
function grassTexture(): THREE.CanvasTexture {
  const size = 1024;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#5b6844';
  ctx.fillRect(0, 0, size, size);
  const rnd = makeLcg(20260832);
  // 中尺度色斑：草地明暗（保留原颗粒性格，仅随画布升到 1024）
  // V113 · alpha 上限 0.32 → 0.42（下限 0.10 不动）：这层是「1~3m 明暗起伏」的主载体，
  //   原上限在重度重叠（总量 ~103% 画布）后被平均掉，抬上限才留下局部对比。
  // V116 · 420 → 1075（= 420×2.56，密度补偿；半径 8~54px 不缩 ⇒ 世界 0.5~3.4m）。
  for (let i = 0; i < 1075; i++) {
    const g = Math.floor(84 + rnd() * 44);
    const r = g - Math.floor(6 + rnd() * 16);
    const b = g - Math.floor(20 + rnd() * 18);
    ctx.fillStyle = `rgba(${r},${g},${b},${(0.10 + rnd() * 0.45).toFixed(3)})`;
    const rad = 8 + rnd() * 46;
    ctx.beginPath();
    ctx.ellipse(rnd() * size, rnd() * size, rad, rad * (0.5 + rnd() * 0.7), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 大块低频色斑（spec A1：80~240px 椭圆，与 vertex color 同色系，alpha 0.15~0.3，~120 枚）
  // 在 40m 世界尺度下 = 3~9m 的草甸/林斑/土斑块，给高空俯瞰的中尺度节奏。
  // V116 · 120 → 307、半径 40~120 → **25~75px**（×0.625）⇒ 世界尺寸仍是 1.56~4.7m
  //   （画布现在代表 64m，不缩半径会把整片草甸放大 1.6× 成「大块马赛克」）。
  const PATCH: readonly (readonly [number, number, number])[] = [
    [0x6f, 0x7d, 0x4f], // 浅草
    [0x46, 0x52, 0x3a], // 深草
    [0x7a, 0x7a, 0x4e], // 橄榄
    [0x6b, 0x5c, 0x40] // 干土
  ];
  for (let i = 0; i < 307; i++) {
    const p = PATCH[Math.floor(rnd() * PATCH.length)];
    const a = 0.15 + rnd() * 0.15;
    ctx.fillStyle = `rgba(${p[0]},${p[1]},${p[2]},${a.toFixed(3)})`;
    const rad = 25 + rnd() * 50; // 半径 25~75 ⇒ 直径 50~150px（= 世界 1.56~4.7m）
    ctx.beginPath();
    ctx.ellipse(rnd() * size, rnd() * size, rad, rad * (0.5 + rnd() * 0.7), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 泥土斑（暖褐）
  // V116 · 54 → 138、半径 6~30 → 3.75~18.75px（世界 0.23~1.17m 不变）
  for (let i = 0; i < 138; i++) {
    ctx.fillStyle = `rgba(${Math.floor(104 + rnd() * 28)},${Math.floor(88 + rnd() * 22)},${Math.floor(62 + rnd() * 18)},${(
      0.06 + rnd() * 0.13
    ).toFixed(3)})`;
    const rad = 3.75 + rnd() * 15;
    ctx.beginPath();
    ctx.ellipse(rnd() * size, rnd() * size, rad, rad * (0.5 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // V2 更细色斑层次：小尺度苔藓/岩屑点缀（第 5 基色系），给近地草面再加一层细碎节奏
  // （40m 世界尺度下 6~28px = 0.23~1.1m，8m 内可读的「绿地狱」细斑）。一次性烘焙，零逐帧成本。
  // V116 · 220 → 563、半径 3~14 → 1.9~8.75px（世界 0.12~0.55m 不变）
  for (let i = 0; i < 563; i++) {
    const g = Math.floor(78 + rnd() * 30);
    const r = g - Math.floor(4 + rnd() * 10);
    const b = g - Math.floor(24 + rnd() * 20);
    ctx.fillStyle = `rgba(${r},${g},${b},${(0.05 + rnd() * 0.1).toFixed(3)})`;
    const rad = 1.9 + rnd() * 6.85;
    ctx.beginPath();
    ctx.ellipse(rnd() * size, rnd() * size, rad, rad * (0.5 + rnd() * 0.7), rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 细颗粒（近场 0~3m 的土粒/草籽颗粒感）
  // V113 · 9,000 → **72,000**、alpha 0.05~0.14 → **0.10~0.26**、亮度域 g 72~150 → **60~170**，
  //   单枚尺寸仍 0.5~2.3px（1024px = 40m ⇒ 1 texel = 3.9cm）。覆盖率 Node 实测 **12.6%**
  //   （原 9000 枚 ≈ 1.7%），近场放大到 4px/texel 时终于读得出颗粒。
  // V116 · 72,000 → **184,320**（×2.56，密度补偿）。⚠ **单条 LCG 流不够**：`makeLcg` 的模数
  //   是 233,280 且满周期 ⇒ 每 233,280 次调用序列就回到种子；本层每枚 5 次调用 ⇒ **每 46,656
  //   枚位置完全重复**（Node 实测：72,000 枚里唯一位置只有 46,656，184,320 枚仍是 46,656 ——
  //   多出来的 137,664 枚是同一批位置逐位重画，只把 alpha 叠深）。所以颗粒层按 46,656 一枚
  //   「流」，共 4 流、每流一条 `makeLcg(20260832 + 104729·k)` 派生种子（整数种子、无
  //   `Math.random` ⇒ 仍逐位可复现；主 `rnd` 序列留给后续草束层不动）。
  //   覆盖率 46,656 枚 ≈ 19% → 4 流 ≈ 50%（每米 45 粒，与 V113 同口径）。
  // ⚠ 实现：**一次 getImageData 直写像素**，而不是 184,320 次 fillRect。
  //   为什么（成本纪律）：72000 次 `fillRect` 的 **JS 侧下限**（LCG + 模板字符串 + `fillStyle`
  //   赋值 + 空调用，**不含任何光栅化**）本机 Node 实测 85ms；本路径（≈20 万次字节写）在
  //   **同一环境**实测 90ms —— 本机 Node 比正常机慢 ~10~20×（校准：1e7 次浮点累加 260ms），
  //   折算正常机 ≈ 5~9ms。真正的差别是**省掉 canvas 调用 + 逐次 AA 光栅化**，
  //   那部分在浏览器里才是大头（1~2µs/次 ⇒ 70~140ms），会顶破「烘焙 ≤80ms」预算。
  //   颗粒是 1~2px 的土粒/草籽 ⇒ 用**硬边整数矩形**（等价 fillRect 无 AA 的写法）：
  //   不要抗锯齿晕边，晕边会把它糊回「平滑噪声」，硬边才是颗粒感。
  //   ⚠ 每枚仍是 5 次 rnd（g / r / α / x / y）—— 与 V113 的 fillRect 版同口径。
  const GRAIN_TOTAL = 184320;
  const GRAIN_STREAM = 46656; // = 233280 / 5：一条 LCG 流能给出的唯一位置数
  const gimg = ctx.getImageData(0, 0, size, size);
  const gp = gimg.data;
  /** 单枚土粒直写（n×n 整数块，n = 1 或 2）：逐像素整数乘，跨浏览器逐位确定 */
  const putGrain = (x: number, y: number, n: number, cr: number, cg: number, cb: number, a: number): void => {
    const x0 = x | 0;
    const y0 = y | 0;
    for (let py = y0; py < y0 + n; py++) {
      if (py < 0 || py >= size) continue;
      const row = py * size;
      for (let px = x0; px < x0 + n; px++) {
        if (px < 0 || px >= size) continue;
        const o = (row + px) * 4;
        gp[o] += (cr - gp[o]) * a;
        gp[o + 1] += (cg - gp[o + 1]) * a;
        gp[o + 2] += (cb - gp[o + 2]) * a;
      }
    }
  };
  let grainRnd = rnd; // 第 0 流 = 主序列当前位置（与 V113 前 46,656 枚同源）
  for (let i = 0; i < GRAIN_TOTAL; i++) {
    if (i > 0 && i % GRAIN_STREAM === 0) {
      grainRnd = makeLcg((20260832 + 104729 * (i / GRAIN_STREAM)) >>> 0);
    }
    const g = Math.floor(60 + grainRnd() * 110);
    const r = 0.5 + grainRnd() * 1.8;
    const a = 0.10 + grainRnd() * 0.28;
    // r 0.5~1.2 ⇒ 1px（6.25cm 单粒）；1.2~2.3 ⇒ 2px（12.5cm 双粒/小土块）
    putGrain(grainRnd() * size, grainRnd() * size, r < 1.2 ? 1 : 2, g - 4, g + 4, g - 10, a);
  }
  ctx.putImageData(gimg, 0, 0);
  // V113 · 草束短线层（900 条）：长 3~9px（= 0.12~0.35m）、宽 1~1.6px（= 4~6cm），
  //   暗叶 rgba(96,124,58,α) / 亮叶 rgba(150,170,96,α)，α 0.10~0.22。
  //   ⚠ 方向**逐条全随机**（`rnd()*π`），再让两端方向差 ±25°（0.873 rad）成微弯的叶形 ——
  //     纹理空间是世界 XZ 正投影，没有「上」方向；若统一竖直/统一方向，俯视会读成条码。
  // V116 · 900 → 2,300（×2.56）。px 尺寸不变 ⇒ 世界尺寸 1.6×（长 0.19~0.56m、宽 6~10cm）：
  //   64m 尺度下若把线宽也缩到 0.6px 会掉进亚像素、AA 糊成灰雾，不如让草束略粗。
  for (let i = 0; i < 2300; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 3 + rnd() * 6; // 3~9px
    const a0 = rnd() * Math.PI; // 逐条全随机（防条码）
    const a1 = a0 + (rnd() - 0.5) * 0.873; // 端点 ±25°
    const bright = rnd() < 0.5;
    ctx.strokeStyle = bright
      ? `rgba(150,170,96,${(0.10 + rnd() * 0.12).toFixed(3)})`
      : `rgba(96,124,58,${(0.10 + rnd() * 0.12).toFixed(3)})`;
    ctx.lineWidth = 1 + rnd() * 0.6; // 1~1.6px
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(a0) * len * 0.5, y - Math.sin(a0) * len * 0.5);
    ctx.quadraticCurveTo(
      x,
      y,
      x + Math.cos(a1) * len * 0.5,
      y + Math.sin(a1) * len * 0.5
    );
    ctx.stroke();
  }
  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * V164 · 细节层平铺周期（`vMapUv` = 世界 xz / **64**）。
 * `vMapUv * DETAIL_TILE_SCALE` 即该层的世界周期：
 *   · ×16 ⇒ **4m** 一循环（512²/4m = 7.8mm/texel；2m 俯视 1 texel ≈ 4 屏幕像素）；
 *   · ×32 ⇒ 2m 一循环（3.9mm/texel，更细，但 8~20m 处更容易读出重复）；
 *   · ×24 ⇒ 2.67m 一循环（折中）。
 * ⚠ 改这个数**不需要重烘贴图**（贴图是无量纲乘子，周期只由着色器 uv 决定）。
 */
const DETAIL_TILE_SCALE = 16.0;

/**
 * V165 · 第二档（**中距**）细节周期 —— 4m 层在实际游戏机位（chase）里是无效层，本常量是修法。
 *
 * 病根（主理人真机 A/B，s350 chase 帧底部三分之一 y560..918）：
 *   `p50 0.00 / p90 2.00 / p99 13.00`，**V164 前后逐位相同** —— 4m 层在 chase 视野里一个像素都没改。
 * 算术（`vMapUv` = 世界 xz / 64；屏幕比例 = 691.6 px/rad 口径）：
 *   · 近层 texel = 4m/512 = **7.81mm** ⇒ 屏幕 px/texel = 691.6 × 0.0078 / d
 *     ⇒ **5m 1.08 / 10m 0.54 / 15m 0.36 / 25m 0.22**（<1 即 minify ⇒ 进 mip1~mip3，
 *       颗粒被 mip 平均掉；chase 可见区 8~25m 全段都在 <1 一侧）。
 *   · 中距层 texel = 12m/512 = **23.44mm**（比近层粗 3×）⇒ px/texel =
 *     **5m 3.24 / 10m 1.62 / 15m 1.08 / 25m 0.65** —— 10~15m 落在「≈1 px/texel」
 *     （mip0/mip1 交界，颗粒不再被平均）；15m 处要 ~1 px/texel 需 texel ≈ 21.7mm
 *     ⇒ 周期 ≈ 691.6×0.0217×15 ≈ **11m**，取 12m（512² 整数友好：12m/512 = 23.44mm）。
 *   · 换算：**64 / 5.3333 = 12.000m** 一循环。
 * ⚠ 两层用**同一张贴图**（不新增纹理、不重烘）；`DETAIL_TILE_SCALE` 不动、近层强度取 1.0
 *   ⇒ **近层因子与 V164 逐位相同**（V164 = `mix(1, d*2.0, 1.0)` = `d*2.0`），近场 0~6m
 *   的颗粒量级一位不变，只是在其上再叠一层中距（见下方着色器注释）。
 */
const DETAIL_TILE_SCALE_MID = 5.3333;

/** V165 · 近层（4m）合成强度：`mix(1, dNear, s)` 的 s = **1.0（满强度，= V164 口径）**。
 *  ⚠ V165 首版取 0.6 是**错的**，主理人真机 A/B（固定机位 `#cam=4881,25,2.2,4881,45,0.2,55`）
 *    按 64px 行带量出：6m 内全线下滑（3~4m 5.14→3.64 / 2~3m 4.21→2.64 / 1.5~2m 3.64→2.00，
 *    各 −1.5 级 ≈ −30~40%）；而 10~25m 大涨（15~25m 3.86→7.43、10~15m 4.93→7.93）是**中层**
 *    的贡献，与近层无关。根因就是「V164 近层是 1.0、V165 却给了 0.6 ⇒ 近场被削 40%」。
 *    ⇒ 近层回到 1.0、中层留 0.6（两层强度按各自负责的距离带定，不是按叠加幅度定）。
 *  ⚠ 语义：`mix` 是**线性插值到 1.0**，不是乘系数 ⇒ 均值严格 1.0（见着色器注释推导）；
 *    两层**相乘**后整体均值仍是 1.0（与 s 取多少无关），**不改整体亮度**
 *    —— 真机整帧 mean 48.847→48.982（+0.3%）已验证。
 *    这也是不用 `dNear*dMid` 的原因：直接乘两个 0.800~1.208 会得到 0.640~1.459 的
 *    合成域（−36%/+46%，无归一），读作噪点。
 *  ⚠ 改它不需要重烘贴图（纯 uniform）。 */
const DETAIL_STRENGTH_NEAR = 1.0;

/** V165 · 中层（12m）反照率合成强度：0.6。
 *  ⚠ 订正（V165-d 真机 A/B 实测）：15~25m 的 3.86→7.43 **不是**这个中层带来的，而是 12m
 *    **法线**层（见 `DETAIL_NORMAL_SCALE_MID`）；本中层实测只贡献 **+0.07~+0.21（噪声级）**。
 *    原因：0.6 强度的 ±12.5% 线性乘子在 1.08~1.62 px/texel 处被 mip/双线性平均掉，而法线走
 *    每像素着色斜率、不经纹理平均。⇒ 保留本中层只为「不把观感押在单一通道上」（无害），
 *    中距主载体是法线中层。
 *  为什么近层 1.0、中层 0.6（**不对称**）：两层在 chase 视野里**几乎不重叠** —— 4m 层在 8m
 *  外已被 mip 平均到 1.0 附近（8m 残幅 0.675 / 15m 0.360 / 25m 0.216），12m 层在 6m 内被
 *  放大到 3.24 px/texel、只贡献缓变低频 ⇒ 各自在自己负责的距离带上是**唯一可见层**，
 *  强度按「该带的可见幅度」定；近层是 V164 已定稿的满强度，中层按可读但不迷彩取 0.6。
 *  合成域（近 × 中）= **0.704~1.359**（极端两端只出现在 8~15m 两层都半可辨处）；
 *  若该带读作过重，唯一杠杆是本常量 0.6→0.5（域 0.700~1.316）。 */
const DETAIL_STRENGTH_MID = 0.6;

/** V164-b/c · 法线强度（Sobel 斜率 → 法线的放大系数，烘贴图时用）。
 *  V164-b（0.9）实测 mean 偏角只有 **1.34°**、max 11.47° ⇒ 太阳仰角 12° 时
 *  N·L = cos(78°±1.34°) = 0.208 → 0.216，**仅 ±4%**，再被 mip/双线性一滤就归零
 *  （真机 A/B：grad p90 与无该通道时**完全相同**）。
 *  V164-c 提到 **2.4** 并配合「由粗到细 + 覆盖率 15.5%→85.6%」，实测
 *  mean 偏角 **8.57°** / max **31.43°** ⇒ N·L 变化 ±13%，才是可测的量级。
 *  ⚠ 改它要重烘贴图（在 `grassDetailNormalTexture` 内使用）。 */
const DETAIL_NORMAL_STRENGTH = 2.4;

/** V164-b · 法线通道的**材质侧**强度（= `material.normalScale`，two-vector 同值）。
 *  与 `DETAIL_NORMAL_STRENGTH`（烘图侧）是两个独立旋钮：这个只缩放已烘好的法线扰动。
 *  ⚠ 改它**不需要重烘贴图**，只需重编 program（本文件里 `normalScale` 是 uniform）。 */
const DETAIL_NORMAL_SCALE = 0.9;

/** V165 · **第二档（中距 12m）法线**的材质侧强度（uniform `uNormalMid`，与 `normalScale` 同语义）。
 *  为什么必须有这一档（真机 A/B 实测，法线层只有一张时两难）：
 *   · 法线挂 12m ⇒ 15~25m 3.86→**7.43**、10~15m 4.93→**8.14**，但 1.5~4m 反降 −1.0~−1.14；
 *   · 法线挂 4m  ⇒ 近场回到 base（5.14/4.28/3.64），但 15~25m 只剩 **3.93**、10~15m **5.14**
 *     ⇒ **10~35m 的增益几乎全部来自 12m 法线**；同一轮实测反照率中层只贡献 +0.07~+0.21（噪声级）。
 *  ⇒ 结论：**双尺度法线**（近 4m = `mapN`，中 12m = `midN`，同一张贴图 +1 次采样、零新纹理）。
 *  ⚠ 反照率中层的 ±12.5% 线性乘子在 1.08~1.62 px/texel 处会被 mip/双线性抹平（这正是上一版
 *    「反照率功率 ≥ 法线功率」推导被推翻的原因）；法线走的是**每像素着色斜率**，不经纹理平均，
 *    所以中距只有法线层能承载。 */
const DETAIL_NORMAL_SCALE_MID = 0.9;

/**
 * V164 · 地形「细节贴图层」—— 512² **灰度乘子**贴图（**不是颜色贴图**）。
 *
 * 为什么需要（病根，真机实测 `#cam=4881,25,2.2,4881,27.5,0.2,55`）：`grassTexture` 是
 * 1024² 覆盖 **64m** 世界（uv = xz/64 ⇒ 6.25cm/texel）。2m 俯视时 1 texel = **21px**，
 * 1~2px 的颗粒层被双线性放大成 20~40px 的软斑 ⇒ 中心区 32×32 tile 只有 7~10 个不同色值、
 * `std 3.38`、`grad p90 = 0.93`（同帧沥青 5~8），目检是一块深橄榄绿涂漆地板。
 * 这不是对比度问题，是**纹理空间频率不够**：1024²/64m 在 2m 视野里只覆盖 ~1500 texel。
 *
 * 解法：一张**独立周期**的高频乘子层叠在 `map` 之上（V164 周期 = `DETAIL_TILE_SCALE`
 * 16 ⇒ 4m 一循环、512²/4m = 7.8mm/texel，比底色贴图密 8×；零 tri、零 DC、零几何/uv 改动。
 * **V165**：同一张贴图再按 `DETAIL_TILE_SCALE_MID`（5.3333 ⇒ 12m 一循环、23.4mm/texel）
 * 采第二次 —— 4m 层在 chase 可见区（8~25m）全段 minify 无效，12m 层才是中距载体；
 * 两层各自 `mix` 到 1.0 后相乘，均值仍为 1.0，不改整体亮度）。
 *  · **存储是「半刻度」**：均值归一化到 **128**，而 `NoColorSpace` 下采样值 = 字节/255
 *    ⇒ 灰 128 读出来是 **0.502**，不是 1.0。所以着色器里必须 `dNear/dMid * 2.0` 还原成
 *    乘子中值 **1.0**（存储域 102~154 ⇒ ×2 后 **0.800~1.208**）—— **不改整体亮度**。
 *    ⚠ V164 首版漏了这个 ×2：整片地形被乘 0.5，真机 mean luma 37.9 → 28.3（−25%）。
 *  · 9 宫格绘制 ⇒ 4m 循环在 20m 处不会读出格子；
 *  · `colorSpace = NoColorSpace` ⇒ 它是**线性乘子**，不能被 sRGB 解码（否则被 gamma 拉伸）。
 *
 * @returns `map` = 反照率乘子层；`normal` = 由**同一份**高度场烘出的切线空间法线层
 *          （V164-b：反照率在暗地上量级不够，法线直接改光照，见 grassDetailNormalTexture）。
 */
function grassDetailTexture(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#808080'; // **半刻度**中值 128 ⇒ 采样 0.502，着色器 ×2 后乘子 1.0
  ctx.fillRect(0, 0, size, size);
  const rnd = makeLcg(0x5a3d71); // 独立种子：不消费 grassTexture 的 20260832 主序列
  /* 一枚硬边矩形按 **9 宫格**落笔（dx/dy ∈ {-512, 0, +512}）：贴图 4m 一循环，
   * 任何跨边界的颗粒必须在对面镜像出现，否则接缝在 20m 处读成格子。
   * ⚠ 与「无脑 9 次 fillRect」**像素逐位等价**（canvas 本来会把界外矩形裁掉），但 JS 侧
   *   先剔除必不落笔的偏移：40,000 枚 × 9 = 360,000 次 → ≈41,300 次。本文件既有纪律是
   *   浏览器侧 fillRect 1~2µs/次（见上方细颗粒层注释）⇒ 不剔除会 360~720ms，顶破
   *   「烘焙 ≤80ms」预算；剔除后 ≈41~83ms（V164-c 枚数 ×2.6 后的**已知代价**，一次性）。
   * ⚠ 硬边整数矩形、**不用椭圆/AA**：晕边会把它糊回平滑噪声，硬边才是颗粒感。 */
  const put = (x: number, y: number, w: number, h: number, v: number): void => {
    // ⚠ 坐标取整：`fillRect` 传小数会做**部分覆盖/抗锯齿**（边缘出半透明灰），
    //   必须落整数像素才是硬边颗粒（与细颗粒层「硬边整数矩形」同口径）。
    const x0 = x | 0;
    const y0 = y | 0;
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    for (const ox of [-size, 0, size]) {
      const px = x0 + ox;
      if (px >= size || px + w <= 0) continue;
      for (const oy of [-size, 0, size]) {
        const py = y0 + oy;
        if (py >= size || py + h <= 0) continue;
        ctx.fillRect(px, py, w, h);
      }
    }
  };
  /* 三层颗粒（V164-c 加强）。⚠ **必须由粗到细绘制**，这是算术结论不是口味：
   * 若按「细→中→草垫」反序，8,000 枚 4~9px 的大块（自身覆盖 138% 画布）会盖在最上层，
   * 实测**顶层只剩 6.1% 的像素还能看到 1~2px 细节**（其余 76.8% 被 4~9px 大块占满）
   * ⇒ 法线/反照率的空间频率退回 31~70mm，等于把「纸板」换成「粗麻布」，正是要修的病。
   * 由粗到细后实测顶层占比：细 1~2px **29.3%** / 中 2~4px 16.5% / 草垫 4~9px 42.3%。
   * 枚数/尺寸/灰度域：
   *   ① 草垫   8,000 枚 4~9px（128×(0.88~1.12) = 113~143）—— 给高度场**低频载体**
   *   ② 中颗粒 6,000 枚 2~4px（128×(0.86~1.14) = 110~146）
   *   ③ 细颗粒 26,000 枚 1~2px（128×(0.80~1.20) = 102~154）—— 2m 视野里的主载体
   * ⚠ RNG 总量 = (8,000+6,000+26,000) × 4 = **160,000 < 233,280**（`makeLcg` 满周期）
   *   ⇒ 单流不重复位置，**仍只用一个 `makeLcg(0x5a3d71)`**，不派生第二流。 */
  for (let i = 0; i < 8000; i++) {
    const v = Math.round(128 * (0.88 + rnd() * 0.24));
    const n = 4 + Math.floor(rnd() * 6); // 4~9px
    put(rnd() * size, rnd() * size, n, n, v);
  }
  for (let i = 0; i < 6000; i++) {
    const v = Math.round(128 * (0.86 + rnd() * 0.28));
    const n = 2 + Math.floor(rnd() * 3); // 2~4px
    put(rnd() * size, rnd() * size, n, n, v);
  }
  for (let i = 0; i < 26000; i++) {
    const v = Math.round(128 * (0.80 + rnd() * 0.40));
    const n = rnd() < 0.35 ? 1 : 2; // 35% 单 px、65% 双 px
    put(rnd() * size, rnd() * size, n, n, v);
  }
  /* ③ 均值归一化（防远场整体亮度漂移）：目标 R 通道均值 = **128（半刻度中值）**。
   * ⚠ 128 不是乘子 1.0 —— `NoColorSpace` 下采样值 = 字节/255 ⇒ 128/255 = 0.502，
   *   由着色器里的 `dNear/dMid * 2.0` 还原成乘子中值 1.0（见文件上方 grassDetailTexture 注释）。
   * 抖动域本身已以 128 为中心（0.80~1.20 / 0.86~1.14），归一化因子实测 ≈1.000；
   * 但**保留这一步**是纪律：任何后续调层数/灰度域都不会把整片草地整体提亮/压暗。 */
  const img = ctx.getImageData(0, 0, size, size);
  const px = img.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i];
  const k = 128 / (sum / (size * size));
  /** 归一化后的**高度场**（= R 通道，灰度域 102~154）：法线通道由这**同一份**数据烘出
   *  ⇒ 两层频率/相位/周期完全同源（反照率与法线不会各说各话）。 */
  const height = new Uint8Array(size * size);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = Math.min(255, Math.max(0, Math.round(px[i] * k)));
    px[i] = v;
    px[i + 1] = v;
    px[i + 2] = v;
    height[j] = v;
  }
  ctx.putImageData(img, 0, 0);
  const tex = canvasTexture(canvas);
  // ⚠ `canvasTexture()` 会把 colorSpace 设成 SRGBColorSpace —— 本贴图是**线性乘子**，
  //   必须回 NoColorSpace，否则采样时被 sRGB 解码二次拉伸（乘子域被 gamma 化）。
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return { map: tex, normal: grassDetailNormalTexture(height, size) };
}

/**
 * V164-b · 细节层**切线空间法线贴图**（three 原生 `normalMap` 通道，零 shader 改动）。
 *
 * 为什么必须再加这一层（真机实测，`#cam=4881,25,2.2,4881,27.5,0.2,55` 中心区）：
 *   修好半刻度后 mean luma 已回正（37.9 → 38.0）、std 3.38 → 3.44，但 **grad p90 只有
 *   0.93 → 1.00（+7.5%）**，放大 2× 目检看不出差别。算术：基色线性反照率 ≈ **0.015**
 *   （暗橄榄），反照率乘子 ±17% 线性 ⇒ 只有 **±2.7 luma 级**，再被 sRGB 编码在暗端的
 *   斜率压一半。**反照率乘子在暗地上物理量级不够，不是参数没调对。**
 *   法线直接改光照：半球光 + 12° 低角太阳对法线极敏感 ⇒ 同样的高度场，感知量级完全不同。
 *
 * @param h    归一化后的高度场（长度 size×size，取值 0~255，与反照率层同一份数据）
 * @param size 边长（512）
 *
 * ⚠ **Sobel 必须环绕采样**（`(x±1+size)%size` / `(y±1)%size`）：高度场是 4m 周期的无缝
 *   平铺图，非环绕采样会在贴图四条边界算出一圈假法线 ⇒ 4m 格子。
 * ⚠ 编码约定 = OpenGL（+Y 朝上）：`g = -hy·S`。`CanvasTexture.flipY` 默认 true（上传时
 *   上下翻转），所以这里「图像行 y+1 对应 −v 方向」，`g = -hy·S` 翻转后恰好等于 `+dH/dv·S`，
 *   即**凸起朝上**的正确符号（若改成 `+hy` 会让整个高度场反相成凹坑）。
 */
function grassDetailNormalTexture(h: Uint8Array, size: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const px = img.data;
  const wrap = (i: number): number => ((i % size) + size) % size;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    const rowUp = wrap(y + 1) * size;
    const rowDn = wrap(y - 1) * size;
    for (let x = 0; x < size; x++) {
      const hx = h[row + wrap(x + 1)] - h[row + wrap(x - 1)]; // dH/du（±60 量级）
      const hy = h[rowUp + x] - h[rowDn + x]; // dH/dv（±60 量级，符号见上方 flipY 说明）
      const nx = -hx * DETAIL_NORMAL_STRENGTH;
      const ny = -hy * DETAIL_NORMAL_STRENGTH;
      const nz = 255;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const o = (row + x) * 4;
      px[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      px[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      px[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = canvasTexture(canvas);
  // ⚠ 法线贴图存的是**向量**，绝不能被 sRGB 解码（`canvasTexture()` 默认设 SRGB）。
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/* ── V166 · 细节贴图**模块级共享单例** ────────────────────────────────────────
 * 为什么必须提成单例：地形（`Landscape`，repeat 16 / 5.3333 两层）与**岩石**
 * （`Scenery.rockMat`，V166-b 起 planar 投影 uv + repeat 1.0）现在共用同一份 512² 源 —— 若各自调一次
 * `grassDetailTexture()`，就要烘两遍（3 层共 4 万枚颗粒 + 512² Sobel，V164 记账
 * ≈41~83ms/次）并多占一份 512² GPU 纹理。单例 + `Texture.clone()`（各材质只带自己的
 * transform matrix，`source` 共享）⇒ **烘焙 1 次、GPU 纹理 1 份**。
 * ⚠ 生命周期：**进程内共享** ⇒ 任何 `Landscape` 实例的 `dispose()` 都**不得**销毁这两张
 *   纹理（销毁会让另一条渲染线的采样变白/丢 mip）；随页面卸载整体回收。
 * ⚠ 赛道切换重建安全：`Landscape` 重建只重设 `detailNormal.repeat`，贴图像素逐位不变
 *   ⇒ 不重烘、不换纹理、无接缝差异。
 */
let sharedGroundDetail: { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } | null = null;

/** V166 · 模块级共享（地形 + 岩石共用同一份 512² 源；各材质用 `clone()` 各自 repeat）。 */
export function getGroundDetailTextures(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  if (sharedGroundDetail === null) sharedGroundDetail = grassDetailTexture();
  return sharedGroundDetail;
}

export class Landscape {
  private readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly texture: THREE.CanvasTexture;
  /** V164 · 高频灰度乘子层（V165 起**一贴两采**：4m 近层 + 12m 中层，见 grassDetailTexture） */
  private readonly detail: THREE.CanvasTexture;
  /** V164-b · 与乘子层**同源**的切线空间法线（three 原生 normalMap 通道）；
   *  V165 起**一贴两采**：`normalMap` 走 4m（`vNormalMapUv`）+ 手写 12m（`vMapUv*5.3333`）
   *  在 `normal_fragment_maps` 之后叠加 —— 中距增益只能由 12m 法线承载（反照率中层被 mip
   *  抹平，实测只 +0.07~+0.21），近场必须留 4m（否则 −1.0~−1.14 级），见构造器注释 */
  private readonly detailNormal: THREE.CanvasTexture;

  constructor(scene: THREE.Scene) {
    // V87 P0-1 · 网格几何数据由导出纯函数 `buildLandscapeGeometryData` 生成
    // （构造器与测试共用同一真源；含 Pass-1 顶点 + uv、Pass-2 顶点色 + index + 翻折翻转）。
    const data = buildLandscapeGeometryData();
    const { pos, uv, col, index } = data;

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.geometry.setIndex(index);
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();

    this.texture = grassTexture();
    // V166 · 改读模块级共享单例（岩石也用它；见 getGroundDetailTextures 上方注释）。
    const detailTex = getGroundDetailTextures();
    this.detail = detailTex.map;
    this.detailNormal = detailTex.normal;
    this.material = new THREE.MeshStandardMaterial({
      map: this.texture,
      vertexColors: true, // spec A1：大尺度色块
      roughness: 0.95,
      metalness: 0.02
    });
    /* V164 · 细节乘子层注入（零 tri 零 DC，零几何/uv 改动）。
     * 着色链 = material.color × map × **detail(近 4m × 中 12m)** × vertexColor：
     *   · `vMapUv * DETAIL_TILE_SCALE`（= 16.0）：vMapUv 是 `map` 的 uv（= 世界 xz / 64）
     *     ⇒ ×16 = **4m 一循环**（改 `DETAIL_TILE_SCALE` 即可换周期，不必重烘贴图）；
     *   · **`dNear/dMid * 2.0` 不可省**：贴图存的是「半刻度」（均值 128 ⇒ 采样 0.502），
     *     ×2 才是乘子 1.0；漏掉它就是整片地形被乘 0.5 —— V164 首版真机
     *     mean luma 37.9 → 28.3（−25%）、grad p90 零提升的根因；
     *   · 注入点在 `#include <map_fragment>` **之后**、`<color_fragment>`（顶点色）之前 ⇒
     *     与既有乘序一致（detail 只乘 albedo，不碰顶点色的低频色块逻辑）。
     *
     * V165 · 为什么改成**两层 mix 相乘**（病根见 DETAIL_TILE_SCALE_MID 注释：4m 层在 chase
     * 机位 8~25m 全段 <1 px/texel，进 mip1~mip3 后被平均成 1.0 附近 ⇒ 真机 A/B 逐位相同）：
     *   · 近层 `uDetailNear`（4m，0~6m 主载体）+ 中层 `uDetailMid`（12m，8~25m）——
     *     ⚠ 实测订正：中层反照率只贡献 +0.07~+0.21（被 mip 抹平），中距真正的载体是
     *     `uNormalMid`（12m 法线，见下方 `normal_fragment_maps` 注入）；本层保留无害；
     *     **同一张 512² 贴图采两次**，不新增纹理、不重烘、tri/DC 零变化；
     *   · 每层 `mix( vec3(1.0), d, s )` 而不是 `dNear*dMid`：`mix` 是插值到 1.0，
     *     `mean(mix) = 1 + s·(mean(d) − 1)`，`mean(d) = 1.0` ⇒ **每层均值严格 1.0，
     *     且与 s 取多少无关** ⇒ 两层相乘后整体均值仍是 1.0 ⇒ **整体亮度不变**
     *     （真机整帧 mean 48.847→48.982，+0.3%）；
     *     若直接 `dNear*dMid` 得 0.640~1.459（−36%/+46%，无归一）—— 暗端压死、亮端过曝，
     *     读作噪点，这正是必须走 `mix` 的原因；
     *   · 强度**不对称**：`uDetailNear = DETAIL_STRENGTH_NEAR = 1.0`（满强度 = V164 口径，
     *     0.6 会把 6m 内细节削 40%，真机 −1.5 级）、`uDetailMid = 0.6`。
     *     合成乘子域：近 **0.800~1.208**（s=1 ⇒ 就是 d 本身）× 中 **0.880~1.125**
     *     = **0.704~1.359**（均值 1.000）。两端极端只出现在 8~15m 两层都半可辨处；
     *     单看近场 ≈ 满强度、单看中距 ≈ ±12.5%（线性；屏幕明度 ≈ ±10%）。 */
    const detail = this.detail;
    const detailUvScale = DETAIL_TILE_SCALE.toFixed(1); // GLSL 字面量（浮点，避免 vec2 * int）
    // ⚠ toFixed(4)：`5.3333` 四位小数 ⇒ 64/5.3333 = 12.0001m（toFixed(1) 会成 5.3 ⇒ 12.08m）
    const detailUvScaleMid = DETAIL_TILE_SCALE_MID.toFixed(4);
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.detailMap = { value: detail };
      shader.uniforms.uDetailNear = { value: DETAIL_STRENGTH_NEAR };
      shader.uniforms.uDetailMid = { value: DETAIL_STRENGTH_MID };
      shader.uniforms.uNormalMid = { value: DETAIL_NORMAL_SCALE_MID };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D detailMap;\nuniform float uDetailNear;\nuniform float uDetailMid;\nuniform float uNormalMid;'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>\n\tvec3 dNear = texture2D( detailMap, vMapUv * ${detailUvScale} ).rgb * 2.0;\n\tvec3 dMid = texture2D( detailMap, vMapUv * ${detailUvScaleMid} ).rgb * 2.0;\n\tdiffuseColor.rgb *= mix( vec3( 1.0 ), dNear, uDetailNear ) * mix( vec3( 1.0 ), dMid, uDetailMid );`
        )
        /* V165 · 第二档（中距 12m）**法线**叠加 —— 注入点在 three 原生 `#include <normal_fragment_maps>` 之后。
         * 作用域核对（three 0.186.1，`node_modules/three/src/renderers/shaders/ShaderChunk/` 原文）：
         *  · `normal_fragment_begin.glsl.js`：`#if defined( USE_NORMALMAP_TANGENTSPACE ) || ...` 里
         *    `mat3 tbn = getTangentFrame( - vViewPosition, normal, vNormalMapUv );`
         *  · `normal_fragment_maps.glsl.js`：`#elif defined( USE_NORMALMAP_TANGENTSPACE )` 里
         *    `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;` /
         *    `mapN.xy *= normalScale;` / `normal = normalize( tbn * mapN );`
         *  ⇒ 预处理分支**不构成 GLSL 作用域**，两者都是 `main()` 内变量，注入点在其后可见；
         *  · define 来源 `WebGLPrograms.js:229`
         *    `normalMapTangentSpace: HAS_NORMALMAP && material.normalMapType === TangentSpaceNormalMap`
         *    （本材质设了 `normalMap`、类型为默认 TangentSpace ⇒ 该分支必然编译进来）。
         * 合成方式：`mapN.xy` 已乘过 `normalScale`；把中档切向分量按 `uNormalMid` 缩放后**相加**、
         * z 固定 1.0 再归一化 = 两个八度在切线空间叠加（比 `normal + tbn*vec3(mid.xy,0)` 稳，
         * 后者在大偏角时丢单位长度）。**零新纹理**：`normalMap` 同一张，仅多一次采样。 */
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n\tvec3 midN = texture2D( normalMap, vMapUv * ${detailUvScaleMid} ).xyz * 2.0 - 1.0;\n\tmidN.xy *= uNormalMid;\n\tnormal = normalize( tbn * normalize( vec3( mapN.xy + midN.xy, 1.0 ) ) );`
        );
    };
    // 缓存键带上**两档周期 + 两档强度**：改任一个一定换 program（不吃到旧编译产物）。
    this.material.customProgramCacheKey = () =>
      `grass-detail-v4-${DETAIL_TILE_SCALE}-${DETAIL_TILE_SCALE_MID}-${DETAIL_STRENGTH_NEAR}-${DETAIL_STRENGTH_MID}-${DETAIL_NORMAL_SCALE_MID}`;
    /* V164-b · 法线通道（three 原生 `normalMap` + V165 追加的 12m 二次采样，见上方 onBeforeCompile）
     * —— 为什么必须走法线：修好半刻度后 mean luma 已回正（37.9→38.0），但 grad p90 只
     * 0.93→1.00（+7.5%）、目检无差别。算术：基色线性反照率 ≈0.015，反照率 ±17% 只有 ±2.7
     * luma 级；法线**直接改光照**（半球光 + 12° 低角太阳对法线极敏感）⇒ 同一高度场，
     * 感知量级完全不同。
     * · `repeat = DETAIL_TILE_SCALE`（= 16.0 ⇒ **4m 一循环** = V164 口径）⇒ `vNormalMapUv`
     *   驱动**近档** `mapN`；中档 `midN` 用手写 `vMapUv * 5.3333`（12m），两者在
     *   `normal_fragment_maps` 之后按切向分量相加 —— 一张贴图两个八度，近场/中距各管一段。
     *   真机 A/B 已证明**两档必须同时存在**：单挂 12m ⇒ 中距 3.86→7.43 但近场 −1.0~−1.14；
     *   单挂 4m ⇒ 近场回 base 但中距只剩 3.93/5.14（10~35m 的增益几乎全部来自 12m 法线）；
     * · repeat 走 three 自己的 uv 变换（`normalMapTransform` → `vNormalMapUv`），
     *   **不要**再手写 `vMapUv * N`（会和 `map` 的 repeat 打架）；
     * · `map` 的 repeat 保持 (1,1)：底色贴图 uv 已是世界/64，周期 64m；
     * · 挂 `normalMap` 会让材质走 `USE_NORMALMAP` 分支并重编 program ⇒
     *   `needsUpdate = true` 必须在**首次渲染前**置位（本处即构造器内，安全）。 */
    this.detailNormal.repeat.set(DETAIL_TILE_SCALE, DETAIL_TILE_SCALE);
    this.material.normalMap = this.detailNormal;
    this.material.normalScale = new THREE.Vector2(DETAIL_NORMAL_SCALE, DETAIL_NORMAL_SCALE);
    this.material.needsUpdate = true;

    const mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh = mesh;
    mesh.name = 'landscape';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    // V166 · `detail` / `detailNormal` 是**模块级共享单例**（地形 + 岩石共用同一份 512² 源），
    //   **任何实例都不得销毁它**：three 0.186.1 的 `WebGLTextures.deallocateTexture`
    //   （`WebGLTextures.js:357-386`）按 source 的 textureCacheKey 做引用计数
    //   （`usedTimes--`，归零才 `deleteTexture`），所以实例 dispose
    //   在「岩石那份 clone 还活着」时只会 `2 → 1`、不会删纹理 —— 但反过来，一旦某条路径的
    //   计数先被打到底（例如 Scenery 先 dispose、clone 已释放），本次 dispose 就会删掉共享
    //   GL 纹理、迫使下一次重建整份 512²×2 重传。**共享单例不设所有者 = 最安全且零浪费**，
    //   512² × 2 随页面卸载整体回收（顺带省掉每次赛道切换 ≈41~83ms 的重烘，见上）。
  }
}
