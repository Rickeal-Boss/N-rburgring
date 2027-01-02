/**
 * 纽博格林北环 · 路面放样（沿中心线 s 的 ribbon 生成器）
 *
 * 断面（局部坐标：x 横向、y 离路面，见 src/track/nordschleife.ts）：
 *   |x| ≤ 7        石板铺装（三带贴图，u=0..1，v=s/12 ⇒ 与旧仓 2.4m 条石同密度）
 *   7 < |x| ≤ 8.4  白石路缘（抬高 0.03）
 *   8.4 < |x| ≤ 11.6 土路肩（soil 贴图，向外压低 0.35）
 *   |x| = 11.2     护栏（立柱 InstancedMesh 每 5m + 双梁 ribbon）
 *
 * 所有几何体沿**弧长**逐段生成（不能只放一个中心），三角绕序朝上：
 * 每段四边形 `[L0, L1, R0] + [R0, L1, R1]`，其中 L 为左列、R 为右列、0/1 为前/后环。
 * 推导：L0→L1 = 切向 ds、L0→R0 = 右向 dx ⇒ cross(切向, 右向) = 路面法向（朝上）。
 * （nordschleife 的 `right` 恰为 up×tangent，故切向×右向 = +up。）
 *
 * 性能：路面/路缘/路肩/横梁各 1 个 draw call；立柱 1 个 InstancedMesh。
 * 立柱不投影（castShadow=false），远景不参与阴影 pass；路面只 receiveShadow。
 */
import * as THREE from 'three';
import { TRACK } from '../config/physics';
import { getTrack, getCurrentMode, selectApexes, startLineS, KARUSSELL_S, KARUSSELL_SLAB_EDGE, ROAD } from '../track/nordschleife';
import { guardrailLateral, gravelOuter, guardrailShiftAt, REFLECTOR_LAT_OFFSET } from '../track/guardrail';
import { KERB_LIP, SHOULDER_OUTER, SHOULDER_Y_OUTER, crownHeightAt, shoulderSurfaceY, terrainHeight } from '../track/surface';
import { mergeSafe } from '../util/geo';
import { makeLcg } from '../util/math';
import { canvasTexture, makeCanvas, textTexture } from '../util/canvasTex';
import {
  ROAD_TEX_ANISOTROPY,
  SHARP_STROKE_PX,
  armcoTexture,
  getAggregateDetailTextures,
  getKarussellBrickDetailTextures,
  karussellConcreteTexture,
  roadTexture,
  shoulderTexture
} from './scene/roadTexture';
import { terrainPoint } from './Landscape';
import { chunkInstancedByArc } from './scene/chunkInstanced';

/** 路缘石板白（R27_PALETTE.stoneWhite：旧仓 castle 石材族同色）
 *  V113 · 去「糖果条」降纯度：0xe5dcd9 → **0xd5cfc2**（偏灰米白）。原值 (229,220,217) 接近
 *  纯白，与高饱和红漆并列读作「塑料贴纸」；实测真机红段渲出 (165,49,42)、白段近纯白，
 *  两段并列 = 糖果条。降纯度后白段 R−max(G,B)=6（近中性），红白对比度随之下降（主杠杆）。
 *  ⚠ 唯一消费点 = `kerbTexture()` 白段基色（本文件 `#${KERB_WHITE.toString(16)...}` 一行）。
 *    `buildStartLine()` 起终格浅色是**独立字面量** `'#e5dcd9'`，不受本常量影响（勿误改）。 */
const KERB_WHITE = 0xd5cfc2;
/** 护栏金属灰 */
/* V120 · 立柱灰阶对齐梁：梁的 albedo 乘子已压到 0xb0b5bb（V114），而立柱仍是 0x8a8f96
 * ⇒ 梁降 0.31m 后柱顶与梁顶齐平，若还亮 30 级会读成「白桩吊在灰梁下」。linear ×0.49 ⇒
 * 屏幕 lum 100 → ≈70（梁 61）。⚠ railMat 只给 guardrail-posts + guardrail-post-bases
 * （底座本就该暗，一起变暗可接受）⇒ 零 tri/零 DC。 */
const RAIL_GREY = 0x62666a;
/** 石材基色（龙门架） */
const STONE_GREY = 0xb9b1a6;

/* ── V167 · Karussell 混凝土坡面**细节层**参数（反照率乘子 + 法线）─────────────
 * 病根：`concMat` 的 map 是 256² 铺 14m×8m ⇒ texel 5.5cm/3.1cm，3m 处 12.6 px/texel
 * ⇒ 近场放大 4~13×，骨料只剩「大尺度淡斑」，真机混凝土掩膜上 `grad p50 = 0.21`（纯平）。
 * 细节层 = 独立周期 512²（`karussellConcreteDetailTexture`），世界 **6m 见方**：
 *   **512px / 6m = 11.7mm/texel** ⇒ `px/texel = 691.6 × 0.0117 / d`
 *   ⇒ 3m **2.70** / 5m 1.62 / 10m 0.81 / 20m 0.40 —— 3~10m 带首次进入 **≈1~3 px/texel**
 *   （= 纹理自己 1:1 呈现，不再被双线性放大）。为何不取 4m（草地近层值）：4m 时 20m 处
 *   0.60 px/texel、mip 已压到均值，中距增益归零；6m 是「近场 2.7 + 中距 0.8」的折中，
 *   且 14m 宽 ÷ 6m = **2.33 次重复**、8m 弧长 ÷ 6m = 1.33 次 —— 都不落在整数上，
 *   6m 格子不会与 14m 带边/8m 板缝节拍对齐（对齐才会读出网格）。 */
const CONC_DETAIL_TILE = 6.0;
/** 反照率乘子 `mix` 强度（0 = 无，1 = 满）。细节层存储域 ≈ 0.79~1.23（×2 后），
 *  `1 ± s×(1.231−1)` ⇒ s=0.9 时有效乘子域 **≈0.792~1.208**，均值中性（存储已归一化到 128）。
 *  ⚠ **0.55 是首版值，真机实测偏轻**：`#cam=20645,0,1.35,20690,0,0.2,55` 混凝土掩膜上
 *  `grad p50` 只从 0.21 抬到 1.00、`p90` 2.00→4.00，1:1 目检仍是「磨砂塑料」；
 *  拉到满强度（`CONC_DETAIL_ALBEDO` 1.0 / `CONC_NORMAL_SCALE` 2.0）后 p50 **2.00** /
 *  p90 **6.93**，且**响应严格线性**（强度翻倍 ⇒ p50 逐位翻倍）⇒ 说明管线正常、只是幅度不够，
 *  不是 mip 吃掉。⇒ 定稿 0.9 / 1.6（真机 p50 **1.79** / p90 **6.00**，整帧 mean 只 +0.63）。
 *  ⚠ 分离实验（把 `CONC_NORMAL_SCALE` 归零、只留反照率）实测 p50 **1.28** / p90 **5.00**
 *  ⇒ **法线通道贡献 +0.51 / +1.00（约总增益的 28%）**，且它是唯一给出「着色（受光/背光）」
 *  而非「色调噪声」的通道 ⇒ 两个通道都保留，不是可有可无。 */
const CONC_DETAIL_ALBEDO = 0.9;
/** `CONC_NORMAL_SCALE` = 法线**材质侧**强度（three 的 normalScale，与烘图侧的 S=2.4 是两个独立旋钮，改它不用重烘）。
 *  1.6 ⇒ 烘图侧 mean 偏角 8.69° × 1.6 ≈ **13.9°** 有效；与 `CONC_DETAIL_ALBEDO` 同批调（见上）。 */
const CONC_NORMAL_SCALE = 1.6;
/** uv 各向异性：混凝土带 uv 是 `u ∈ [0,1] 参考跨 14m`（R3 起内板带只跨 x∈[-7, KARUSSELL_SLAB_EDGE]，
 *  u ∈ [0, 内板宽/14]，见 KARR_SLAB_U1）、`v = s/8 跨 8m` ⇒ 要拿到世界 6m 见方方格，
 *  u/v 必须各自按**实际米数**折算：内板宽/6 与 8/6。 */
const KARR_SLAB_WIDTH = ROAD.halfWidth + KARUSSELL_SLAB_EDGE; // -7..-1.8 → 5.2 m（左内侧内板带）
const KARR_SLAB_U1 = KARR_SLAB_WIDTH / (2 * ROAD.halfWidth); // 5.2/14 ≈ 0.3714（按 14m 参考宽度映射）
const CONC_DETAIL_REPEAT_U = KARR_SLAB_WIDTH / CONC_DETAIL_TILE;
const CONC_DETAIL_REPEAT_V = 8 / CONC_DETAIL_TILE;

/* ── V168 · 沥青路面**细节法线**参数（解冻 V99 裁决：只挂法线，本轮不注入反照率乘子）──
 * 病根（真机 chase 546×1092，焦点 524px，近场沥青掩膜 `x300..760,y430..540`）：
 *   `s=12000` `mean 41.4 / std 18.18`、**`grad p50 = 0.00` / p90 = 1.72**；
 *   `s=18500` `mean 45.1 / std 19.69`、**`grad p50 = 0.00` / p90 = 1.28**
 *   ⇒ 4 个 chase 机位审计里沥青恒为最平 tile（p90 1.00~1.28），过半像素相邻差 0 级。
 * 为什么不是分辨率问题：`roadTexture()` 1024² 铺 14m×12m ⇒ texel **1.37cm**，
 *   `px/texel = 524 × 0.0137 / d` ⇒ 3m **2.39** / 5m **1.44** / 10m 0.72 / 20m 0.36
 *   （5m 处仍落在 mip0）⇒ 底图在 3~5m 带本来就是 1:1 呈现，问题只在**幅度**：
 *   `paintNoise(90000, alpha ≤ 0.2)` 在暗底 luma 45 上只值 ±2.7 级。
 * 细节法线 = V167 那份独立周期 512² 骨料高度场 Sobel 法线（世界 6m 见方 = 11.7mm/texel），
 *   对**法线通道**而言 texel 尺度与底图无关（法线只扰动着色斜率，不搬色调）：
 *   `px/texel = 524 × 0.0117 / d` ⇒ 3m **2.04** / 5m 1.23 / 10m 0.61 / 20m 0.31。
 * ⚠ 只挂法线、**不注入反照率乘子**：先测法线单独的量级（V167 混凝土上法线贡献
 *   p50 +0.51 / p90 +1.00 ≈ 总增益 28%）；要加乘子须先做分离实验再定强度。
 * ⚠ 与 V99 的边界：V99 移除的是「从 **albedo 画布**烘出的 baked 法线」（跟着底色被放大
 *   4~13×、软渲染 5 轮零贡献）；本层是**独立周期**、不跟底色同步放大，是另一类东西。 */
const ROAD_DETAIL_TILE = 6.0;
/** V168 · 沥青细节法线：路面 uv 是 `u∈[0,1] 跨 14m`、`v = s/12`（`buildRibbon(ROAD_COLUMNS, 4, 12, …)`）
 *  ⇒ 要拿世界 6m 见方 texel，u/v 各按实际米数折算：14/6 与 12/6。 */
const ROAD_DETAIL_REPEAT_U = 14 / ROAD_DETAIL_TILE; // 2.3333
const ROAD_DETAIL_REPEAT_V = 12 / ROAD_DETAIL_TILE; // 2.0
/** 与 V167 混凝土同值起步（同一张法线、同一 texel 尺度）；实测后由主理人调。
 *  1.6 ⇒ 烘图侧 mean 偏角 8.69° × 1.6 ≈ **13.9°** 有效（12° 太阳下 N·L 变动 ±22%）。 */
const ROAD_DETAIL_NORMAL_SCALE = 1.6;
/* ── V169 · 沥青**反照率细节乘子**强度（V168 只挂了法线，本轮补反照率）─────────────
 * 为什么不是照抄混凝土的 `CONC_DETAIL_ALBEDO = 0.9`：
 *   ① 混凝土面 luma ≈ 154（亮），沥青面 luma ≈ 41~45（暗）—— 同一个乘性 ±x% 在暗底上换算成
 *      **绝对级差只有亮面的 1/4**（41 × 0.05 = 2 级 vs 154 × 0.05 = 7.7 级）⇒ 同强度读不出。
 *   ② 沥青的 albedo 已经叠了两层：`roadTexture()` 的裂缝/补丁烘焙 + `bakeRoadMarkings()` 的
 *      标线/轮迹 + `roadMat.vertexColors` 的 patch（0.88~1.0）。再叠一层强乘子会把
 *      「亮补丁/暗补丁」的对比读成「脏」，也会把赛车线贴花（`RACE_ALBEDO_MATCH` 按路面
 *      均值匹配）重新读成「胶带」—— 故本轮从 **0.5** 起步，由 A/B 数值表定夺。
 * ⚠ 均值中性：`mix(1, tex, k)` 的均值恒 1.0（贴图存储已归一化到字节 128 ⇒ ×2 = 1.0），
 *   所以**强度只该动 std/grad、不该动 mean**；A/B 表必须同时报 mean 才看得出乘性回归。
 * ⚠ **实测结论（2.0 定档）**：0.5 档在真机固定机位上是**无感**的（Δg50 +0.04，被底色
 *   1024²/14m 的自身噪声吞掉）；判死实验 3.0 档给出 Δg50 **+1.06**（near）/ +0.45（mid），
 *   mean 仍中性（+0.09 / +0.31）⇒ 管线正确，0.5 是**幅度不足**（不是 mip 吃掉：p50 增量
 *   在近/中两带同量级）。2.0 = 3.0 观测值的 2/3，取「可见但不抢底色」的折中。 */
const ROAD_DETAIL_ALBEDO = 2.0;

/* ── V16 刹车痕迹（brake marks）参数 ────────────────────────────────────
 * 弯道入口入弯减速区（apex 前 45m）路面上的黑色双轮迹。全部并入 1 个
 * InstancedMesh（1 DC / 1 材质 / 0 纹理），零外部资源。 */
/** 刹车区弧长（m）：apex 前 45m = 入弯减速区 */
const BRAKE_MARK_LEN = 45;
/** 轮迹采样步长（m）：每 2.5m 一小段四边形，前后衔接成连续轮迹 */
const BRAKE_MARK_STEP = 2.5;
/** 胎宽（m）：每块轮迹横向宽 */
const BRAKE_MARK_WIDTH = 0.28;
/** 轮距半宽（m）：车宽 2.0m 的轮距近似，左右两条轮迹各偏移 ±0.8 */
const BRAKE_MARK_LATERAL = 0.8;
/** 贴路面抬升（m）：沿 up 抬 2cm 防 z-fighting（路面带 y=0 列在 center 上） */
const BRAKE_MARK_LIFT = 0.02;

/* ── V26 赛车线（racing line）参数 ────────────────────────────────────
 * 沿全赛道连续、随弯道「外-内-外」横向移动的轮胎磨痕带（赛车游戏最标志性的
 * 走线细节）。偏移纯由曲率驱动（确定性），全部并入 1 个 InstancedMesh
 * （1 DC / 1 材质 / 0 纹理），零外部资源。 */
/** 采样步长（m）：与 BRAKE_MARK_STEP 一致，段与段边缘衔接成连续带 */
const RACE_STEP = 2.5;
/** 左右两条带相对线中心的横向偏移（m）：与 BRAKE_MARK_LATERAL 一致 */
const RACE_BAND_OFF = 0.8;
/** 单条带宽（m）：与 BRAKE_MARK_WIDTH 一致 */
const RACE_BAND_W = 0.28;
/** 抬升（m）：防 z-fighting，与 BRAKE_MARK_LIFT 一致 */
const RACE_LIFT = 0.02;
/** 满曲率时线中心最大切入（m）：带外缘 max 2.6+0.8+0.14=3.54 < 7 路宽，安全 */
const RACE_CUTIN = 2.6;
/** 达到该曲率即满切入（与 V16/V17 apex 阈值一致） */
const RACE_CURV_FULL = 0.006;
/** 死区：|curv| 小于此 → 偏移=0（压制直道曲率噪声的符号抖动） */
const RACE_CURV_DEAD = 0.0012;
/** 环绕移动平均窗口（样本数，≈22.5m） */
const RACE_SMOOTH_WIN = 9;
/** 移动平均遍数 */
const RACE_SMOOTH_PASS = 3;
/** 透明度（V114 语义变更：不再是「压暗强度」，而是「用贴花 albedo 覆盖路面的比例」）。
 *  为什么 0.32 → **0.5**：instanceColor 改「路面 albedo 乘子」后，直道（s=1）颜色与路面
 *  **同色**，opacity 再大也读不出来（0.5 时直道 Δ = −1.6%，肉眼不可辨）；只有弯道
 *  （s<1）吃得到 —— 而 0.32 时弯心只压 −3.7%（读不出橡胶）。0.5 时弯心 −23%
 *  （patchy 0.715~1.0 × alpha ⇒ −17%~−23%，读作断续深橡胶压痕）。
 *  回退杠杆：本常量 1 行，改回 0.32 即恢复「极淡」观感。 */
const RACE_OPACITY = 0.5;

/* ── V85 · B1 弯心深磨（corner apex deep carbon）参数 ──────────────────────
 * 真实纽北走线在**弯心**橡胶堆积最深（积碳线），直道浅、弯道深。现有赛车线已
 * 「越弯越浓」（V48：0.32→0.18），本轮对 |curv|>RACE_CURV_FULL 的段**再压深一档**，
 * 读作「弯道深色积碳线」。
 *
 * 实现口径（+0 tri/+0 DC 硬约束）：并入 racing-line 既有 InstancedMesh（同材质、
 * 同几何、不新增实例），只压深 `instanceColor`。⚠ MeshBasicMaterial 的 alpha 是
 * 材质全局（无法逐实例设 opacity），故「不透明度 0.5」的效果用 instanceColor 压暗
 * 到近黑等效表达（感知 α 随颜色压暗而加深）；带宽沿用既有 RACE_BAND_W（0.28m 基，
 * 弯道被 V48 加宽到 1.5×）。 */
/** 弯心深磨的曲率爬升带（m⁻¹）：|curv| 从 RACE_CURV_FULL 到 +此值渐至最深 */
const RACE_WEAR_RANGE = 0.004;
/** 最深额外压暗（灰度 0.18 → 0.06，读作近黑积碳） */
const RACE_WEAR_DARKEN = 0.12;

/** V85 · B1 赛车线着色（灰度 0..1）：直道 0.32、满切入 0.18、弯心最深 0.06。
 * 纯函数（导出供测试数值断言，零 three/零 DOM）：|curv| 越大越深，
 * |curv|>RACE_CURV_FULL 再叠弯心深磨。 */
export function raceLineShade(ac: number): number {
  const k = Math.min(1, ac / RACE_CURV_FULL);
  const kWear = Math.min(1, Math.max(0, (ac - RACE_CURV_FULL) / RACE_WEAR_RANGE));
  return 0.32 - 0.14 * k - RACE_WEAR_DARKEN * kWear;
}

/* ── V114 · 赛车线「浅灰胶带 → 橡胶磨痕」重做（真机定罪：`.qa/nr/v114/v114_orbit_2900.png`）
 * 现象：车后路面两条完美平行、边缘 1px、亮度 86~88（周围沥青 33~35，**高 53 级**）的
 *   纵向带，一直延伸到地平线 ⇒ 读作贴在沥青上的两条胶带。
 * 真因（三条叠加，缺一不成胶带）：
 *   ① `MeshBasicMaterial` 不受光 ⇒ 路面明暗（顶点色 patch + 贴图）变化时它**恒定亮度**，
 *      读作「贴片」而不是「路面的一部分」；
 *   ② 材质纯白 + `instanceColor` 用**绝对灰度** 0.32~0.06 ⇒ 叠加 `opacity 0.32` 后
 *      仍比沥青亮 53 级（语义是「橡胶沉积」，方向反了）；
 *   ③ `PlaneGeometry` 硬边 + 逐块 2.5m 衔接 ⇒ 两条完美平行、零羽化、零断续的实心条。
 * 修法（+0 tri / +0 DC，只加 1 张 alphaMap）：
 *   · 材质换 `MeshStandardMaterial`（与路面同源受光）；
 *   · `alphaMap` 128×512 软边遮罩（横向羽化 + 纵向断续，wrap 无缝）；
 *   · `instanceColor` 从「绝对灰度」改为「路面 albedo 乘子」——直道乘子 s=1 ⇒ 与路面
 *     **同色同明度 ⇒ 视觉不可见**；弯心 s≈0.19 ⇒ 深橡胶压痕。
 * ⚠ `raceLineShade()` 的返回值（0.32/0.18/0.06）、`RACE_WEAR_DARKEN`、`marks.setColorAt`
 *   三个字面被 `tests/road_detail.test.ts:335-345` 源级锁住 ⇒ 只在本文件做映射，不改函数。 */
/** 直道灰度基准（= `raceLineShade(0)`）：instanceColor 乘子的归一化分母 */
const RACE_SHADE_STRAIGHT = 0.32;
/** R4 · 直道跳过阈值：归一化乘子 s≥0.99（Δalbedo ≤1%，叠 opacity 0.5 后 Δ ≤0.5% ⇒ 肉眼不可辨）
 *  的样本不生成实例（直道段约占 28% 采样 ⇒ 省 ~9.4k tri；弯道/过渡段逐实例照旧）。 */
const RACE_SKIP_S = 0.99;
/** 路面基色 albedo（与 `roadTexture()` 的沥青基色 `#413e3b` 同值）。`new THREE.Color(hex)`
 *  按 sRGB 解码到线性工作空间 ⇒ 与路面 `map` 的 albedo 同一空间，可直接相乘。 */
const RACE_ALBEDO_BASE = new THREE.Color(0x413e3b);
/** 路面顶点色明度均值补偿（`roadMat.vertexColors` ∈ [0.88, 1.0]，均值 ≈0.94）：
 *  ×0.95 让直道赛车线与路面明度差 <2 级（肉眼不可辨，实测口径）。 */
const RACE_ALBEDO_MATCH = 0.95;
/** 纵向 alpha 抖动下限（0.62~1.0；读作断续磨痕，破「完美平行线」） */
const RACE_ALPHA_V_MIN = 0.62;

/**
 * 赛车线软边遮罩（128×512，alphaMap 用；**独立新种子** 0x5d31b7，不扰任何既有 rng）。
 *
 * 轴向语义（`buildRibbon` 无关，这是 plane 自身 UV）：u = 带宽（0.28m）、v = 弧长（2.5m，
 * 与 RACE_STEP 同周期）。
 *  · u：中心 1.0 → 两缘 0（`d ≤ 0.64` 全强度，0.64→1 平滑落 0）⇒ 消掉 1px 硬边；
 *    羽化宽度随 v 逐行微抖（±0.05，读作不规则磨边而非激光切割边）。
 *  · v：低频断续 0.62~1.0（环绕平滑 LCG + 两个整数周期谐波叠加）⇒ 相邻 2.5m 块之间
 *    **v=0 与 v=1 同值（无缝）**，但沿线没有一处是「整条实心」。
 *  · 灰度写 RGB 三通道（`alphaMap` 取 .g）+ `NoColorSpace`（数据贴图，禁 sRGB 解码）。
 */
function raceLineAlphaMap(): THREE.CanvasTexture {
  const W = 128;
  const H = 512;
  const [canvas, ctx] = makeCanvas(W, H);
  const rnd = makeLcg(0x5d31b7); // 独立新种子（不扰 Track 内任何既有 LCG 序列）
  // ① 逐行随机 → 环绕平滑（两遍 9 点窗）：v 方向周期 ⇒ v=0/v=1 接缝天然无缝
  let jit = new Float32Array(H);
  for (let y = 0; y < H; y++) jit[y] = rnd();
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(H);
    for (let y = 0; y < H; y++) {
      let sum = 0;
      for (let k = -4; k <= 4; k++) sum += jit[(y + k + H) % H];
      next[y] = sum / 9;
    }
    jit = next;
  }
  // ② 归一到 0..1（平滑后方差很小，必须重标定，否则抖动量读不出）
  let lo = Infinity;
  let hi = -Infinity;
  for (let y = 0; y < H; y++) {
    if (jit[y] < lo) lo = jit[y];
    if (jit[y] > hi) hi = jit[y];
  }
  const span = hi - lo || 1;
  // ③ 先算纵向 alpha（0.62~1.0 区间按**实际最大值归一到 1.0**：直道/弯心都要吃到
  //    材质 opacity 的满量，否则断续抖动会把峰值削到 0.93 白扔 7% 不透明度）
  const aVArr = new Float32Array(H);
  const fwArr = new Float32Array(H);
  let aVMax = 0;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const n = (jit[y] - lo) / span; // 0..1（不规则，环绕无缝）
    // 整数周期谐波（v=0 与 v=1 同值）：给断续加一层 2.5m 尺度的疏密节奏
    const harm = 0.5 + 0.5 * (Math.sin(v * Math.PI * 2 + 0.7) * 0.6 + Math.sin(v * Math.PI * 4 + 2.1) * 0.4);
    const aV = RACE_ALPHA_V_MIN + (1 - RACE_ALPHA_V_MIN) * (0.6 * n + 0.4 * harm);
    aVArr[y] = aV;
    if (aV > aVMax) aVMax = aV;
    fwArr[y] = 0.64 + (n - 0.5) * 0.1; // 羽化起点逐行微抖（不规则磨边）
  }
  const img = ctx.createImageData(W, H);
  const px = img.data;
  for (let y = 0; y < H; y++) {
    const aV = aVArr[y] / aVMax; // 峰值 = 1.0
    const fw = fwArr[y];
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const d = Math.abs(u - 0.5) * 2; // 0 = 带中心，1 = 带缘
      const aU = d <= fw ? 1 : 1 - (d - fw) / (1 - fw);
      const a = Math.round(255 * aV * Math.max(0, aU) * Math.max(0, aU));
      const o = (y * W + x) * 4;
      px[o] = a;
      px[o + 1] = a;
      px[o + 2] = a;
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // 数据贴图（alphaMap 取 .g），禁 sRGB 解码
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping; // v 跨实例衔接
  tex.anisotropy = ROAD_TEX_ANISOTROPY;
  return tex;
}

/* ── V17 砾石缓冲带（gravel runoff）参数 ────────────────────────────────
 * 弯道**外侧**路肩上的砾石跑偏区（与 V16 刹车痕迹配套：刹车痕在入弯入口的
 * 路面、砾石带横跨出口外侧路肩）。全部并入 1 个合并 mesh（1 DC / 1 材质 /
 * 0 纹理 / 顶点色微抖读作砾石颗粒）。 */
/** 缓冲带起止（相对 apex，m）：apex−30（弯心附近）到 apex+50（出口跑偏区） */
const GRAVEL_START = -30;
/** 缓冲带终止（相对 apex，m） */
const GRAVEL_END = 50;
/** 弧长采样步长（m）：每 4m 一段横向 quad，前后衔接成连续砾石带 */
const GRAVEL_STEP = 4;
/** 砾石带内缘 |lateral|（m）：路缘 8.4 之外留 0.05m 土肩边
 *  R16 · 8.6→8.45：旧 0.2m 土条正好落在 shoulderTexture 路侧最亮段（roadTexture.ts:294），
 *  真机读作「贴了条白线」（r15fix_gravel_inner.png / r16_gravel_kerb_strip.png，Brünnchen
 *  s=14148 kerb 外 8.4–8.6 露浅色土线）。收窄到 0.05m 只剩暗缝（0.05<kerb 外缘亮段宽度），
 *  砾石抬升 0.03（GRAVEL_LIFT）保留防 z-fighting；等比 UV（(|lat|−INNER)/4）不受影响。 */
const GRAVEL_INNER = 8.45;
/* 砾石带外缘 = guardrail.ts gravelOuter(s)：基准 11.1（急弯 2.5m）/ 现代径流弯 13.5（4.9m） */
/** 贴土路肩抬升（m）：沿 up 抬 3cm 防与土路肩 ribbon z-fighting */
const GRAVEL_LIFT = 0.03;
/** 砾石基色（暖灰） */
const GRAVEL_COLOR = 0x8a8478;

/* ── V20 护栏广告横幅（guardrail banners）参数 ──────────────────────────────
 * 护栏上的赞助横幅，真实赛道最常见的氛围元素。起点直道 7 块（s=15/35/.../135
 * 交替两侧）+ 每个弯道 apex 外侧护栏 1 块（apex+10 出口侧，外侧符号与 V17
 * gravel 同源）。全部并入 1 个合并 mesh（1 DC / 1 材质 / 1 canvasTexture）。 */
/** 横幅长（沿 tangent，m） */
const BANNER_LEN = 4;
/** 横幅高（沿 up，m）：0.5 覆盖双梁 0.43-0.83（上下各留 0.05 包边） */
const BANNER_HEIGHT = 0.5;
/** 横幅厚（沿 right，m）：0.05，内缘 11.175 > 11.100 clip-free */
const BANNER_THICK = 0.05;
/** 横幅中心 y（相对路面 center 平面，m）：覆盖双梁 0.43-0.83 */
const BANNER_Y = 0.63;
/** 起点直道横幅：[相对官方起终线的 ds, 侧别]（+1 为 +right、-1 为 −right，交替两侧；R5 起线为 T13 官方线） */
const STRAIGHT_BANNERS: ReadonlyArray<readonly [number, number]> = [
  [15, 1],
  [35, -1],
  [55, 1],
  [75, -1],
  [95, 1],
  [115, -1],
  [135, -1]
];

/* ── V21 弯道外侧设施（corner tire walls + marshal posts）参数 ───────────────
 * 每弯 apex 外侧两样标志性赛道设施，与 V16 刹车痕 / V17 砾石带 / V20 护栏横幅
 * 同弯配套（apex 选择与 buildGravelRunoff/buildGuardrailBanners 同源）：
 *  1) 轮胎墙：InstancedMesh 低模轮胎（3 高 × 6 列，列距 0.62m，跨 apex±≈1.9m），
 *     中心 |lateral|=12.4（护栏 11.2 之外，内缘 12.08 > 11.100 clip-free）。
 *  2) 旗语员岗亭：apex+30 出口侧、|lateral|=14.5（内缘 13.7 > 11.100 clip-free）
 *     的小盒 + 平屋顶 + 旗杆 + 旗，全部 mergeSafe 为 1 mesh。 */
/** 轮胎外半径（m）：圆柱 r=0.32，水平投影内缘 12.4−0.32=12.08 > 11.100 */
const TIRE_RADIUS = 0.32;
/** 轮胎高（m）：沿局部 up 0.22，逐行堆叠 */
const TIRE_HEIGHT = 0.22;
/** 轮胎墙列数（沿 tangent） */
const TIRE_COLS = 6;
/** 轮胎墙行数（沿 up 堆叠） */
const TIRE_ROWS = 3;
/** 列距（m）：沿 tangent，6 列跨 ±1.55（含胎半径 ±1.87≈±1.9m） */
const TIRE_COL_STEP = 0.62;
/** 轮胎墙中心 |lateral|（m）：护栏 11.2 之外 */
const TIRE_LATERAL = 12.4;
/** 轮胎白（列奇偶交替，与赛道白路缘同族） */
const TIRE_WHITE = 0xf0eee8;
/** 轮胎黑 */
const TIRE_BLACK = 0x1c1d20;
/** 岗亭弧长偏移（相对 apex，m）：出口侧 */
const MARSHAL_S_OFFSET = 30;
/** 岗亭中心 |lateral|（m）：内缘 14.5−0.8=13.7 > 11.100 */
const MARSHAL_LATERAL = 14.5;
/** 旗杆旁偏（m）：沿 right 向外（远离赛道），杆在 15.7 */
const MARSHAL_POLE_OFF = 1.2;
/** 岗亭石色（与 STONE_GREY 龙门架同族） */
const MARSHAL_HUT_COLOR = 0xb9b1a6;
/** 岗亭平屋顶深色 */
const MARSHAL_ROOF_COLOR = 0x3a3a3e;
/** 旗杆灰 */
const MARSHAL_POLE_COLOR = 0x9a9ea3;
/** 旗语旗亮黄 */
const MARSHAL_FLAG_COLOR = 0xd9b23a;

/* ── V22 制动距离牌（braking distance boards 100/50/25m）参数 ─────────────
 * 每弯 apex 入口外侧放 3 块制动距离牌（距 apex 100/50/25m），与 V16 刹车痕 /
 * V17 砾石带 / V20 护栏横幅 / V21 轮胎墙+岗亭同弯配套，读作「弯道接近 100-50-25
 * 提示牌」。纽北实况：白色方牌 + 黑字距离数字，立弯道入口外侧。 */
/** 距 apex 的制动距离标记（m）：入口侧递减（100→50→25 读作接近提示） */
const BRAKEBOARD_MARKERS: ReadonlyArray<number> = [100, 50, 25];
/** 板宽（沿 right，m） */
const BRAKEBOARD_W = 1.2;
/** 板高（沿 up，m） */
const BRAKEBOARD_H = 0.8;
/** 板厚（沿 tangent，m） */
const BRAKEBOARD_T = 0.06;
/** 板中心 |lateral|（m）：护栏 11.2 之外；板内缘 12.8−0.6=12.2 > 11.100 clip-free */
const BRAKEBOARD_LATERAL = 12.8;
/** 立柱高（m）：0.08×0.08×1.2 双立柱 */
const BRAKEBOARD_POST_H = 1.2;
/** 立柱截面（m）：0.08 见方 */
const BRAKEBOARD_POST_T = 0.08;
/** 立柱沿 right 相对板中心偏（m）：双立柱立于板左右端（板宽 1.2，内偏 0.2） */
const BRAKEBOARD_POST_OFF = 0.4;
/** 立柱灰（护栏立柱同族） */
const BRAKEBOARD_POST_COLOR = 0x8a8f96;

/* ── V24 直道赞助广告挡墙（straight sponsor hoardings）参数 ────────────────
 * 长直道护栏后草地上的赞助广告挡墙，读作赛道广告墙，填补最空且最常高速经过的
 * 直道。区别于 V20（护栏横幅@弯道+起点直道，lateral 11.2 贴护栏）：V24 是**护栏
 * 后草地上的广告挡墙@长直道**，|lateral|=12.5。全部并入 1 个合并 mesh
 * （1 DC / 1 材质 / 1 canvasTexture）。 */
/** 直道判定曲率阈值（1/m）：|curvature| < 0.0004 ⇔ 半径 > 2500m */
const HOARD_STRAIGHT_CURV = 0.0004;
/** 直道判定最小连续跨度（m） */
const HOARD_STRAIGHT_MIN_LEN = 600;
/** 直道扫描步长（m） */
const HOARD_SCAN_STEP = 10;
/** 取最长直道段数（2-3） */
const HOARD_STRAIGHT_MAX = 3;
/** 兜底直道曲率阈值（1/m）：无 ≥600m 严格直道时放宽，取最长近直段（南环最长直道） */
const HOARD_FALLBACK_CURV = 0.0006;
/** 兜底直道最小连续跨度（m） */
const HOARD_FALLBACK_MIN_LEN = 200;
/** 挡墙板长（沿 tangent，m） */
const HOARD_LEN = 6;
/** 挡墙板高（沿 up，m） */
const HOARD_HEIGHT = 2;
/** 挡墙板厚（沿 right，m）：内缘 12.5−0.075=12.425 > 11.100 clip-free */
const HOARD_THICK = 0.15;
/** 挡墙中心 |lateral|（m）：护栏 11.2 之外、草地；内缘 12.425 > 11.100 车走廊 */
const HOARD_LATERAL = 12.5;
/** 板沿 tangent 排列间距（m）：40m 步进两侧交错 ⇒ 每侧每 80m 一块 */
const HOARD_PITCH = 40;
/** 每直道段最多板数（两侧交错分派；每侧 ≈ 一半 ⇒ 6-10 块/侧） */
const HOARD_MAX_PER_SEG = 20;
/** 立柱截面（m）：0.1×0.1×2.0 */
const HOARD_POST_T = 0.1;
/** 立柱高（m）：与板同高 2.0 */
const HOARD_POST_H = 2;
/** 立柱沿 tangent 相对板中心偏（m）：板长 6m、内偏 0.2 ⇒ ±2.8 */
const HOARD_POST_OFF = 2.8;
/** 立柱灰（护栏立柱同族） */
const HOARD_POST_COLOR = 0x8a8f96;
/** 立柱 UV 采样点（贴图纯白预留区）：灰×白=干净灰柱 */
const HOARD_POST_UV: readonly [number, number] = [0.025, 0.5];
/** 与里程牌 s 的最小让位距离（m）：<5m 则跳过该板 */
const HOARD_KM_CLEAR = 5;

/* ── V28 赛道赞助龙门架（sponsor gantry）参数 ───────────────────────────────
 * 横跨赛道的广告龙门架（纽北/所有真实赛道的标志性元素：车手从架下穿过、远处
 * 极醒目）。北环满 2 座；南环无长直道净空需求，按扫描实际取 0-1 座。全部并入
 * 1 个合并 mesh（1 DC / 1 材质 / 1 canvasTexture）。 */
/** 龙门架数（北环满 2；南环由扫描决定，设计上限 1） */
const GANTRY_COUNT = 2;
/** 立柱宽（沿 right，m） */
const GANTRY_COL_W = 0.5;
/** 立柱高（沿 up，m） */
const GANTRY_COL_H = 6.5;
/** 立柱中心 |lateral|（m）：内缘 11.5−0.25=11.25 > 11.100 车走廊 clip-free */
const GANTRY_COL_LAT = 11.5;
/** 横梁长（沿 right，m）：跨 ±11.5，与 V14 发车灯架横梁同法 */
const GANTRY_BEAM_W = 23;
/** 横梁高（沿 up，m） */
const GANTRY_BEAM_H = 0.6;
/** 横梁厚（沿 tangent，m） */
const GANTRY_BEAM_T = 0.5;
/** 横梁基座 y（m）：梁 5.8-6.4，立柱顶 6.5 齐 */
const GANTRY_BEAM_Y = 5.8;
/** 赞助板宽（沿 right，m） */
const GANTRY_BOARD_W = 11;
/** 赞助板高（沿 up，m） */
const GANTRY_BOARD_H = 1.8;
/** 赞助板厚（沿 tangent，m） */
const GANTRY_BOARD_T = 0.18;
/** 赞助板基座 y（m）：板 4.6-6.4，悬梁下；车高 1.4m 净空 3.2m */
const GANTRY_BOARD_Y = 4.6;
/** 龙门架须 |curv|<0.003（近直段） */
const GANTRY_STRAIGHT_CURV = 0.003;
/** 近直段最小跨度（m） */
const GANTRY_MIN_SPAN = 150;
/** 与既有结构最小间距（m）：起点/观赛点/弯道 apex */
const GANTRY_CLEAR = 120;
/** 与 V24 挡墙段最小间距（m） */
const GANTRY_HOARD_CLEAR = 60;
/** 近直段扫描步长（m），与 V24 HOARD_SCAN_STEP 同法 */
const GANTRY_SCAN_STEP = 10;
/** 立柱/横梁顶点色（深灰金属） */
const GANTRY_COL_COLOR = 0x33343a;
/** 贴图纯白采样 v（柱/梁/板缘 UV→(0.5,WHITE_V) 白区 ⇒ 灰×白=干净深灰） */
const GANTRY_WHITE_V = 0.9;

/**
 * 土路肩剖面局部高（相对路面 center 平面，m）。
 * V76：**直接委托 `surface.shoulderSurfaceY()`**（渲染/物理唯一真源）——
 * 与 buildRibbon 的土路肩列 `strip(±SHOULDER_OUTER, SHOULDER_Y_OUTER, ±8.4, -0.02)`
 * 及物理 `surfaceHeight` 三者同源，深路肩不再有 0.22m 的渲染/物理错位。
 * 取可见表面（土路肩 ribbon）而非 Landscape.terrainPoint —— terrainPoint 在该带
 * 恒低 0.088~0.340m（已数值验证），砾石若贴地形会**埋入土路肩之下**不可见。
 */
function shoulderY(latAbs: number): number {
  return shoulderSurfaceY(latAbs);
}

/**
 * V120 · 护栏系（梁 / 立柱 / 反光片 / 横幅 / 端头三角）**唯一 y 基准**：路肩表面。
 *
 * 根因（V117 引入、审查线投影 + 像素剖面双证）：梁按**路中心** +0.43/0.63/0.83 放样，
 * 而立柱按**路肩表面**（`shoulderY(11.2) = −0.3087`，比路中心低 0.3087m）⇒ 两个基准混用：
 *   柱顶 = surfY + 0.86 = center − 0.3087 + 0.86 = center + 0.5513
 *   梁顶 = center + 0.83  ⇒  **柱顶比梁顶低 0.2787m**，梁底距路肩 0.7388m（真实 armco ≈0.45）。
 * 本函数与立柱段**同源**（肩部剖面 `shoulderY` / 现代径流弯 `terrainHeight`），
 * 改为同源后：柱顶 − 梁顶 = +0.03m、梁底距路肩 = 0.43m。
 *
 * @param lat 带符号横向（与 `right` 同向）；现代径流弯 |lat| > SHOULDER_OUTER 走 terrainHeight
 * @returns 该横向处的**世界 y**（路肩表面）
 */
function railSurfY(s: number, lat: number): number {
  const f = getTrack().at(s);
  // ⚠ 铁律#11：at() 返回复用对象 —— 先把要用的标量拷出，再调可能内部再 at() 的 terrainHeight
  const cy = f.center.y;
  const ry = f.right.y;
  const uy = f.up.y;
  const al = Math.abs(lat);
  if (al <= SHOULDER_OUTER) return cy + ry * lat + uy * shoulderY(al);
  // R4 · 11.6→13.0 与 surface.ts 同口径 sstep 过渡到地形：旧式在 11.6 硬切到 terrainHeight
  // （肩面 −0.35 vs 地形 ≈−0.396 ⇒ 4.6cm 阶跃）⇒ 现代径流弯护栏由 11.2 外移到 14.5 的
  // 过程中，梁/立柱/反光片高度会在 lateral 跨 11.6 处出现 4.6cm 折角。过渡后逐点连续。
  if (al >= SHOULDER_OUTER + 1.4) return terrainHeight(s, lat);
  const sh = cy + ry * lat + uy * shoulderY(al);
  const t = (al - SHOULDER_OUTER) / 1.4;
  const sm = t * t * (3 - 2 * t);
  return sh + (terrainHeight(s, lat) - sh) * sm;
}

/** 一个横向列：局部 x + 局部 y + 贴图 u */
interface Column {
  x: number;
  y: number;
  u: number;
}

/**
 * 沿中心线放样一条 ribbon。
 * @param columns 断面列（从左到右，按局部 x 递增）
 * @param spacing 采样步长（米）
 * @param vScale  v 方向一个贴图周期对应的弧长（米）
 * @param closed  是否首尾闭合（赛道恒 true）
 * @param dynY    可选动态叠加高度（m，沿 up 方向，如路面排水拱 crown）——不传则行为不变
 * @param dynX    可选动态横向偏移（m，沿 right 方向，如护栏分段外移）——不传则行为不变
 */
function buildRibbon(
  columns: readonly Column[],
  spacing: number,
  vScale: number,
  closed = true,
  dynY?: (s: number, col: Column) => number,
  dynX?: (s: number, col: Column) => number
): THREE.BufferGeometry {
  const track = getTrack();
  const n = Math.max(3, Math.round(track.length / spacing));
  const step = track.length / n;
  const rings = closed ? n + 1 : n;
  const cols = columns.length;
  const pos = new Float32Array(rings * cols * 3);
  const uv = new Float32Array(rings * cols * 2);
  const index: number[] = [];

  for (let i = 0; i < rings; i++) {
    const s = i * step;
    const f = track.at(s);
    // at() 返回复用对象 —— 只在本环内消费，绝不跨环保留引用
    for (let c = 0; c < cols; c++) {
      const col = columns[c];
      const o = (i * cols + c) * 3;
      // dynY 叠加（如 crown）：cy = col.y + dynY(s,col)，沿 up 抬升（不传则原值）
      const cy = dynY ? col.y + dynY(s, col) : col.y;
      // dynX 叠加（如护栏分段外移）：cx = col.x + dynX(s,col)，沿 right 偏移（不传则原值）
      const cx = dynX ? col.x + dynX(s, col) : col.x;
      pos[o] = f.center.x + f.right.x * cx + f.up.x * cy;
      pos[o + 1] = f.center.y + f.right.y * cx + f.up.y * cy;
      pos[o + 2] = f.center.z + f.right.z * cx + f.up.z * cy;
      const t = (i * cols + c) * 2;
      uv[t] = col.u;
      uv[t + 1] = (i * step) / vScale;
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

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/* ── R4 · 全环 ribbon 分块剔除 ─────────────────────────────────────────────
 * 背景：路面/路缘/路肩/护栏梁原先各自是**一整圈**几何（5208 环共用一个包围球）⇒ 视锥
 * 剔除永远命中整球，每帧把 20.8km 全提交（实测 road 41.7k + kerb 62.5k + shoulder 20.8k +
 * beam 41.7k ≈ 167k tri 恒在绘制，其中 >85% 在相机身后/雾外）。分块后每块自带小包围球，
 * three 自动按视锥剔除 ⇒ 每帧只提交摄像机前后 1–2 块（外观零变化：顶点/法线/uv 逐位复制，
 * 相邻块共享边界环且法线取自同一整环计算结果 ⇒ 无接缝明暗）。 */
const RIBBON_CHUNK_M = 1300;

/** spacing 下每块环数（≈RIBBON_CHUNK_M 米） */
function ribbonChunkRings(spacing: number): number {
  const L = getTrack().length;
  const n = Math.max(3, Math.round(L / spacing));
  return Math.max(1, Math.round(RIBBON_CHUNK_M / (L / n)));
}

/**
 * 把一条闭合 ribbon 几何按环拆成若干块（顶点/法线/uv/color 逐位切片，索引按三角归属分配）。
 * 前置：输入为单条 ribbon（顶点按环优先排布，每环 vertsPerRing 个），且为 indexed。
 */
export function splitRibbonByRings(
  geo: THREE.BufferGeometry,
  vertsPerRing: number,
  ringsPerChunk: number
): THREE.BufferGeometry[] {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rings = pos.count / vertsPerRing;
  const n = rings - 1; // 闭合：最后一环 = 第 0 环的复制环
  const idx = geo.getIndex();
  if (!idx) return [geo];
  const ia = idx.array as ArrayLike<number>;
  const out: THREE.BufferGeometry[] = [];
  for (let r0 = 0; r0 < n; r0 += ringsPerChunk) {
    const r1 = Math.min(n, r0 + ringsPerChunk);
    const vStart = r0 * vertsPerRing;
    const vEnd = (r1 + 1) * vertsPerRing;
    const sub = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) {
      const src = geo.getAttribute(name) as THREE.BufferAttribute;
      const arr = src.array as ArrayLike<number>;
      const itemSize = src.itemSize;
      const sliced = new Float32Array((vEnd - vStart) * itemSize);
      for (let k = 0; k < sliced.length; k++) sliced[k] = arr[vStart * itemSize + k] as number;
      sub.setAttribute(name, new THREE.BufferAttribute(sliced, itemSize, src.normalized));
    }
    const subIdx: number[] = [];
    for (let t = 0; t < ia.length; t += 3) {
      const a = ia[t], b = ia[t + 1], c = ia[t + 2];
      const mn = Math.min(a, b, c);
      const mx = Math.max(a, b, c);
      if (mn >= vStart && mx < vEnd) subIdx.push(a - vStart, b - vStart, c - vStart);
    }
    sub.setIndex(subIdx);
    sub.computeBoundingSphere();
    out.push(sub);
  }
  // 保险：任何异常（非预期拓扑）回退整条几何，保证不丢面
  if (out.length === 0) return [geo];
  return out;
}

/** 分块 ribbon → 多个 Mesh 加入 group（同材质同 name，接收阴影），几何登记待 dispose */
function addRibbonChunkMeshes(
  group: THREE.Group,
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  name: string,
  receiveShadow: boolean,
  bucket: THREE.BufferGeometry[]
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (const g of geos) {
    bucket.push(g);
    const m = new THREE.Mesh(g, mat);
    m.name = name;
    m.receiveShadow = receiveShadow;
    group.add(m);
    meshes.push(m);
  }
  return meshes;
}

/** 单条带（两列）—— 左右成对构件用 */
function strip(x0: number, y0: number, x1: number, y1: number, u0 = 0, u1 = 1): Column[] {
  return [
    { x: x0, y: y0, u: u0 },
    { x: x1, y: y1, u: u1 }
  ];
}

/* ── V94 · 路面 ribbon 列（§七.2 道路穿模探针① 改真实网格顶点独立插值）─────────
 * 5 列分段线性逼近排水拱抛物线（crown，最大误差 <1cm），与 surface.ts 的 crownHeightAt 同源。
 * 单一真源：既供渲染 buildRoad ribbon（V25 顶点色同列）又供 buildRoadSurfaceGeometry（测试
 * 从真实网格顶点独立插值轮迹高）⇒ 渲染/物理脱钩（改渲染 dynY/列 y 即红，非自证）。 */
export const ROAD_COLUMNS: readonly Column[] = [
  { x: -7, y: 0, u: 0 },
  { x: -3.5, y: 0, u: 0.25 },
  { x: 0, y: 0, u: 0.5 },
  { x: 3.5, y: 0, u: 0.75 },
  { x: 7, y: 0, u: 1 }
];

/* ── V95 · 道路渲染网格 dynY 单源（§七.2 S7 修复）──────────────────────────
 * 渲染路面网格（buildRoadSurfaceGeometry）与 buildRoadSurfaceGeometry 本身共用同一
 * ROAD_DYN_Y —— 不再存在「可独立修改的渲染 dynY」。S7 影子改渲染那行 +0.5、工厂不动
 * ⇒ 渲染/测试几何脱钩 ⇒ 测试构建第二个独立几何抓不到 ⇒ 红（本常量即唯一真源）。 */
const ROAD_DYN_Y = (s: number, col: Column): number => crownHeightAt(s, col.x);

/**
 * V94 · 道路表面渲染网格（沿中心线放样 5 列 ribbon，与 Track 渲染路面**同一列/同一 dynY**）。
 * 供测试/外部从**真实网格顶点**独立插值渲染高度（审查 §七.2）：给定 (s, lat)（|lat|≤7）找
 * 环（s/step）+ 列间双线性插值出 meshY —— 与物理 surfaceHeight 独立（非同一函数复算），
 * 能抓「渲染网格与 surfaceHeight 脱钩」（改渲染 dynY/列 y 即红），覆盖 S2b「surfaceHeight
 * 整体 +0.5m 全绿」的影子。纯 three BufferGeometry，Node 可构建。
 * ⚠ 只在调用时读 getTrack()（与 Track 渲染构造时同源），测试须先 setTrackMode。
 * ⚠ V95 · 渲染路面网格与测试同源（同一工厂 buildRoadSurfaceGeometry + ROAD_DYN_Y），
 *   不存在可独立修改的渲染 dynY —— 改 ROAD_DYN_Y / ROAD_COLUMNS 即同步红（S7 单源）。
 */
export function buildRoadSurfaceGeometry(): THREE.BufferGeometry {
  return buildRibbon(ROAD_COLUMNS, 4, 12, true, ROAD_DYN_Y);
}

/* ── V85 · B2 护栏端头（Armco 端头弯折）参数 ──────────────────────────────
 * 真实纽北在径流弯护栏末端把 Armco 端头**下压弯折**（≤30°），读作防穿刺的
 * 「turned-down end」。R5 起对齐真实径流区（guardrail.ts MODERN_CENTERS 北环 4 窗
 * ＝Flugplatz 2184 / Aremberg 3736 / Brünnchen 1 14160 / Brünnchen 2 14324）× 2 端头
 * = 8 处，各加一个小三角楔（并入 beam 合并 mesh，+24 tri / +0 DC）。端头三角下压角
 * ≤30°、内缘保持 >11.100 穿模红线（端头放在满值窗口边缘 lat=14.5，内缘 14.5 ≫ 红线，
 * 勿内移）。⚠ Brünnchen 1/2 窗口过渡带重叠从 s=14270 开始（14160+50+60），端头落点
 * 14110/14210/14274/14374 处 guardrailLateral 均 =14.5（满值边缘），互不重叠。 */
/** 现代径流弯窗口中心（m，与 guardrail.ts MODERN_CENTERS 北环 4 窗一致） */
const RAIL_END_CENTERS: ReadonlyArray<number> = [2184, 3736, 14160, 14324];
/** 端头所在 = 窗口满值边缘（m）：与 guardrail.ts PLATEAU 一致（|s−center|≤50 满值） */
const RAIL_END_PLATEAU = 50;
/** 端头外移（m）：梁高 0.40m（0.43→0.83），端头 C/D 下压到 ly=0.05（V86 P1-C 真下压）。
 * ⚠ 下压角口径（V85 外审 C 澄清 vs V86 P1-C 纠正）：原「29.90° 竖直平面 / 60.10° 水平面」
 *   是概念混淆（原几何 C/D ly=0.43 是**水平外折楔**非下压，无真实向下弯折）。V86 起 C/D
 *   ly=0.05 是**真向下弯折**（梁底 0.43→0.05，下压 0.38m）—— 读作 Armco turned-down end；
 *   RAIL_END_FOLD 0.23 为端头外移（内缘 lat−0 = 14.5 ≫ 11.100 穿模红线保持，勿内移）。 */
const RAIL_END_FOLD = 0.23;
/** 端头沿 tangent 收尾（m）：下压楔的弧长展开 */
const RAIL_END_RUNOUT = 0.23;

/** 一个护栏端头位姿（s = 端头弧长、side = +1/−right、lat = 护栏横向、foldDir = 下压收尾方向） */
export interface RailEndSpec {
  s: number;
  side: number;
  lat: number;
  foldDir: number;
}

/** V85 · B2 现代径流弯护栏端头表（4 窗 × 2 端头 = 8 处）。
 * 纯函数（零 three/零 DOM，供测试数值断言）：端头在满值窗口边缘（center±PLATEAU）、
 * 弯道外侧（curv>0 左弯 ⇒ +right 外侧、curv<0 右弯 ⇒ −right 外侧）、
 * lat = guardrailLateral(s)（满值 14.5）。内缘 = lat − 0（端头只下压外折、不内移）
 * ≫ 11.100 穿模红线。 */
export function computeRailEndSpecs(): RailEndSpec[] {
  // V86 P1-C · 北环专用：RAIL_END_CENTERS 是北环现代径流弯特征，南环无现代弯、不生成端头
  // （否则南环模式下 9500/12310 被 %L 折回 1703/4513 错位）。
  if (getCurrentMode() !== 'nordschleife') return [];
  const track = getTrack();
  const L = track.length;
  const specs: RailEndSpec[] = [];
  for (const c of RAIL_END_CENTERS) {
    const curv = track.at(c).curvature;
    const side = curv > 0 ? 1 : -1; // 弯道外侧（左弯 curv>0 ⇒ +right 外侧）
    for (const sEnd of [c - RAIL_END_PLATEAU, c + RAIL_END_PLATEAU]) {
      const s = ((sEnd % L) + L) % L;
      specs.push({ s, side, lat: guardrailLateral(s), foldDir: sEnd > c ? 1 : -1 });
    }
  }
  return specs;
}

/** V85 · B2 护栏端头下压三角楔（并入 beam 合并 mesh）。
 * 每个端头 3 个三角：端帽（A-B-C）+ 外侧斜压面（A-C-D）+ 内侧斜压面（A-B-D），
 * 读作 Armco「turned-down end」。A=梁顶（y0.83）、B=梁底（y0.43）、C=端头下压外折点
 * （lat+FOLD、底）、D=沿 tangent 收尾点（s+foldDir·RUNOUT、底）。
 * ⚠ at() 返回复用对象：先拷出 f 的 center/right/up、推完 A/B/C 数值，再取 f2 求 D
 * （防覆写）。uv = (梁高分数, s/4) 与 beam 的 vScale 4 同口径。 */
export function buildRailEndTriangles(): THREE.BufferGeometry {
  const track = getTrack();
  const L = track.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let vi = 0;
  for (const sp of computeRailEndSpecs()) {
    const f = track.at(sp.s);
    const fc = f.center;
    const fr = f.right;
    const fu = f.up;
    const lat = sp.side * sp.lat;
    const latOut = sp.side * (sp.lat + RAIL_END_FOLD);
    const P = (
      c: { x: number; y: number; z: number },
      r: { x: number; y: number; z: number },
      u: { x: number; y: number; z: number },
      lx: number,
      ly: number
    ): void => {
      pos.push(c.x + r.x * lx + u.x * ly, c.y + r.y * lx + u.y * ly, c.z + r.z * lx + u.z * ly);
    };
    // A 梁顶、B 梁底、C 端头下压外折点（先推完再取 f2，防 at() 覆写）
    // V86 P1-C · C/D ly 0.43→0.05：真下压（端头从梁底 0.43 下压到 0.05，relY 变
    // [0.83,0.43,0.05,0.05]，出现第三高度层 —— 读作 Armco turned-down end 的向下弯折）。
    // V120 · A/B/C/D 的 ly 由**路肩表面**反解（与梁同源）：ly = (railSurfY + 目标高度 − center.y − right.y·lat)/up.y
    //   目标高度仍是梁顶 0.83 / 梁底 0.43 / 端头下压 0.05（相对路肩表面）。
    //   ⚠ `|c−b| = 0.38·up.y ≈ 0.38 > 0.30`、`a−b = 0.40·up.y ≈ 0.40` 均与改动前逐位同量级
    //     ⇒ `road_detail.test.ts:316-331` 两条端头断言不受影响。
    const lyOf = (ss: number, ll: number, h: number): number =>
      (railSurfY(ss, ll) + h - fc.y - fr.y * ll) / fu.y;
    P(fc, fr, fu, lat, lyOf(sp.s, lat, 0.83));
    P(fc, fr, fu, lat, lyOf(sp.s, lat, 0.43));
    P(fc, fr, fu, latOut, lyOf(sp.s, latOut, 0.05));
    // D 沿 tangent 收尾点
    const sD = ((sp.s + sp.foldDir * RAIL_END_RUNOUT) % L + L) % L;
    const f2 = track.at(sD);
    P(f2.center, f2.right, f2.up, latOut,
      (railSurfY(sD, latOut) + 0.05 - f2.center.y - f2.right.y * latOut) / f2.up.y);
    // uv：u = 梁高分数（0 底 / 1 顶）、v = s/4（与 beam vScale 4 同口径）
    uv.push(1, sp.s / 4); // A 顶
    uv.push(0, sp.s / 4); // B 底
    uv.push(0, sp.s / 4); // C 底
    uv.push(0, sD / 4);   // D 底
    // 3 三角：端帽 A-B-C、外侧斜压 A-C-D、内侧斜压 A-B-D
    idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3, vi, vi + 1, vi + 3);
    vi += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}


/**
 * 弧长区间 ribbon（V43，Karussell 混凝土带用）：只沿 s∈[s0,s1] 放样，非闭合。
 * 与 buildRibbon 同口径（`f.center + f.right·x + f.up·y` 沿 bank 面），v 从 s0 起算
 * （v = Δs/vScale），供独立混凝土带等**局部**贴条使用（buildRibbon 恒闭合全环）。
 */
function buildRangeRibbon(
  s0: number,
  s1: number,
  columns: readonly Column[],
  step: number,
  vScale: number
): THREE.BufferGeometry {
  const track = getTrack();
  const n = Math.max(2, Math.round((s1 - s0) / step));
  const stepA = (s1 - s0) / n;
  const rings = n + 1;
  const cols = columns.length;
  const pos = new Float32Array(rings * cols * 3);
  const uv = new Float32Array(rings * cols * 2);
  const index: number[] = [];
  for (let i = 0; i < rings; i++) {
    const s = s0 + i * stepA;
    const f = track.at(s);
    for (let c = 0; c < cols; c++) {
      const col = columns[c];
      const o = (i * cols + c) * 3;
      pos[o] = f.center.x + f.right.x * col.x + f.up.x * col.y;
      pos[o + 1] = f.center.y + f.right.y * col.x + f.up.y * col.y;
      pos[o + 2] = f.center.z + f.right.z * col.x + f.up.z * col.y;
      const t = (i * cols + c) * 2;
      uv[t] = col.u;
      uv[t + 1] = (i * stepA) / vScale;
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 路面标线 + 中央行车带磨损 —— 直接烘焙进 roadTex 的底层 canvas。
 * V2 增强（零新增 mesh/材质/DC，只重画既有 roadTexture 画布）：
 *  - 中央白色虚线（x=0，4m 实 / 8m 空，12m 周期与 v=s/12 对齐，跨缝无缝平铺）；
 *  - 两侧白色边线（路缘内侧 x=±6.5，加暗描边增强对浅色边带的对比）；
 *  - 中央行车带两道轮迹磨损暗纹（x=±1.2，低 alpha 渐变，代表橡胶沉积）。
 * roadTexture 是 1024×880 画布：横向 1024px = 14m（73.1px/m）、纵向 880px = 12m（73.3px/m）。
 */
function bakeRoadMarkings(tex: THREE.CanvasTexture): void {
  const canvas = tex.image as HTMLCanvasElement;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  /* V169 · 路宽字面量 `14` → `TRACK.roadWidth`（与 `scene/roadTexture.ts:42` 的 `pxPerM` 单源）。
   *  `TRACK.roadWidth = 14` ⇒ 两式逐位相等，烘焙产物字节不变（本轮已用 build 产物 hash 复核）。
   *  `xToPx` 的 `+7` 是**半路宽**（u=0.5 落在中线），一并走同一常量，防将来改路宽时只改一半。 */
  const xToPx = (x: number): number => ((x + TRACK.roadWidth / 2) / TRACK.roadWidth) * W; // 局部 x（米）→ 画布 px（u 方向）
  const pxM = W / TRACK.roadWidth;

  /* R4 · 删除中央虚线：真实纽北北环（Touristenfahrten 公共赛道段）路面上**没有**中心虚线，
   *   只有两侧白色边线（旧 V2 的「4m 实 / 8m 空」中线是通用公路臆测，与实拍不符）；
   *   同时让出弯心视野里最抢眼的周期性白条，中央只剩轮迹磨损与赛车线磨痕。 */

  // 两侧边线：白色实线 + 暗描边（对浅色边带保持可读性）；R4 · 边线外移 ±6.5→±6.86（贴路缘内侧）
  for (const side of [-1, 1]) {
    const ex = xToPx(side * 6.86);
    const lw = 0.12 * pxM;
    ctx.fillStyle = 'rgba(52,50,46,0.16)';
    ctx.fillRect(ex - lw / 2 - 1, 0, lw + 2, H);
    ctx.fillStyle = '#ece9e2';
    ctx.fillRect(ex - lw / 2, 0, lw, H);
  }

  // V111 · 标线漆面磨损：沿两条边线各撒 10 处沥青色缺口（读作被轮胎啃过的漆面，
  //   消掉「纯色板条 + 深色包边」的轮廓感）。独立 LCG 0xb17e4a，不扰既有绘制序列。
  const wearRng = makeLcg(0xb17e4a);
  for (const side of [-1, 1]) {
    const ex = xToPx(side * 6.86);
    const lw = 0.12 * pxM;
    for (let i = 0; i < 10; i++) {
      const wy = wearRng() * H;
      const wh = 1 + wearRng() * 2;
      const ww = lw * (0.35 + wearRng() * 0.5);
      const ox = (wearRng() - 0.5) * lw * 0.6;
      ctx.fillStyle = `rgba(65,62,59,${(0.35 + wearRng() * 0.25).toFixed(3)})`;
      ctx.fillRect(ex - ww / 2 + ox, wy, ww, wh);
    }
  }

  /* ── V169 · 轮迹带 alpha 沿 v **慢变**（把「涂装条」读成「车辙」）────────────────────
   * 病根：轮迹带是**恒定 alpha** 的纵向渐变条（0.13 / 内侧 0.15），整幅 12m 不变 ⇒ 目检读作
   *   「贴在沥青上的两条喷漆带」（与 V114 赛车线胶带的同一个病，只是这一处更淡）。
   * 修法：低频正弦调制，周期 = **整幅 12m**（一个周期跨满 v ⇒ v=0 与 v=1 调制值相等，无缝），
   *   主带 0.13 ± 0.07 ⇒ **0.06~0.20**（均值仍 0.13）、内侧带 0.15 ± 0.05 ⇒ 0.10~0.20
   *   （均值仍 0.15，上限守住 0.20）⇒ 沿行车方向「有淡有浓」，读作轮胎压过/没压过的交替。
   * ⚠ 分带绘制（步长 8px）：相邻带 alpha 差 ≈ 0.14×2π×8/880 ≈ 0.008 ⇒ 肉眼无缝（<0.2 级）。
   * ⚠ 不做「每 12m 一道横向接缝」：tile 完全同形重现，200km/h 下是硬节拍，比现状更假。 */
  const RUT_MOD_PX = 8; // 调制步长 px（880/8 = 110 带）
  const rutMod = (y: number): number => Math.sin((2 * Math.PI * (y + RUT_MOD_PX / 2)) / H);

  // 中央行车带轮迹磨损：两道低 alpha 暗纹（中心到边缘渐变，不形成硬黑条）
  // V47 加浓：0.09→0.13（研究"赛车线黑胶带"；读得出橡胶沉积，仍渐变不硬黑条）
  for (const side of [-1, 1]) {
    const wx = xToPx(side * 1.2);
    const ww = 0.34 * pxM;
    for (let y = 0; y < H; y += RUT_MOD_PX) {
      const a = 0.13 + 0.07 * rutMod(y); // V169 · 0.06~0.20（均值 0.13 不变）
      const grad = ctx.createLinearGradient(wx - ww / 2, 0, wx + ww / 2, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, `rgba(22,20,17,${a.toFixed(3)})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(wx - ww / 2, y, ww, Math.min(RUT_MOD_PX, H - y));
    }
  }

  // V3 弯道内侧胎痕加深：轮迹带朝**中心线**一侧额外压暗（不对称渐变，代表纽北重磨损
  // 的橡胶沉积/刹车痕）。贴图沿 s 平铺 12m 周期，故用恒定内偏做方向性磨损近似。
  for (const side of [-1, 1]) {
    const wx = xToPx(side * 1.2);
    const ww = 0.34 * pxM;
    const innerX = wx - (side * ww) / 2; // 朝中心线一侧的边缘（side=-1 为 +x、side=+1 为 −x）
    const g0 = innerX + side * ww * 0.42; // 渐变起点（外侧）
    const g1 = innerX - side * ww * 0.12; // 渐变终点（内侧，略越过边缘）
    const gx0 = Math.min(g0, g1);
    const gx1 = Math.max(g0, g1);
    for (let y = 0; y < H; y += RUT_MOD_PX) {
      const a = 0.15 + 0.05 * rutMod(y); // V169 · 0.10~0.20（均值 0.15 不变）
      const innerGrad = ctx.createLinearGradient(gx0, 0, gx1, 0);
      innerGrad.addColorStop(0, 'rgba(0,0,0,0)');
      innerGrad.addColorStop(0.82, `rgba(16,14,12,${a.toFixed(3)})`);
      innerGrad.addColorStop(1, 'rgba(16,14,12,0)');
      ctx.fillStyle = innerGrad;
      ctx.fillRect(gx0, y, gx1 - gx0, Math.min(RUT_MOD_PX, H - y));
    }
  }

  tex.needsUpdate = true;
}

/**
 * 路缘红白交替贴图（零新增材质，赋给既有 kerbMat.map）。
 * kerb 几何 v = s/2（每 **2m** 一个周期，V75 由 4m 改 2m —— 真实纽北路缘 2m 一块）
 * ⇒ 画布上 1m 红 + 1m 白交替；横向 u=0..1 不变色（色带沿弧长方向，横跨路缘宽）。
 *
 * V75（用户指令「路缘石尺度与接缝」）：128² → **256²**（256px/2m = 128px/m，与护栏/路肩
 * 同 px/m 口径）；红白交界处与块边界（v=0/1 卷绕缝）画 1.5~2px 深灰缝（读作石缝）；
 * 另加**边角崩缺**（每块 2~4 处小缺口露灰石底），密度低于掉漆斑，不过花。
 * V78（用户指令「路缘石 2m 分段缝」）：块边界（2m 一节）深灰缝 alpha 0.4→0.58、
 * 半宽 1.5→2.4px ⇒ 2m 分段缝更清晰，法线同源 Sobel 读作更深的石缝。零几何改动。
 */
/** V94 · 路缘漆面磨损斑半径下限 px（数值即契约，road_detail 数值守卫断言 ≥6；绘制引用此
 *  常量 ⇒ 调小/置 0 直接改契约，防「radius=0 仍绿」（S1 修复）。256px=2m，6~20px≈4.7~15.6cm。 */
export const KERB_WEAR_RADIUS_BASE = 6;
/** V94 · 路缘漆面磨损斑 alpha 下限（数值即契约，road_detail 数值守卫断言 ≥0.20；防「alpha=0 仍绿」）。 */
export const KERB_WEAR_ALPHA_BASE = 0.2;
/** V95 · 磨损斑锐利描边 alpha（数值即契约，road_detail 数值守卫断言 ≥0.35；绘制引用此常量 ⇒
 *  削弱/置 0 直接改契约，防「局部高对比被抹平仍绿」。读作露底石屑锐边，单像素差>40 目标）。
 *  ⚠ 描边复用既有椭圆路径（stroke() 不消耗 wear()），完全不扰既有 wear LCG 序列。 */
export const KERB_WEAR_EDGE_ALPHA = 0.45;

/** V94 · 路缘贴图（红白交替 + 磨损斑）—— 原 Track.ts 局部函数，本轮**导出**（§七.4 可测性）：
 * 供 road_detail 数值守卫 / 外部像素级 A/B 直接调用（像 shoulder/armco 一样）。零渲染行为变化。 */
export function kerbTexture(anisotropy = ROAD_TEX_ANISOTROPY): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  // V113 · 红漆去饱和（用户指令「路缘石读作平面红白条」· 真机实测红段渲出 mean (165,49,42)、
  //   饱和度 R−max(G,B)=117 ⇒ 纯高饱和「糖果条」）。#c0392b(192,57,43) → #9d4a3d(157,74,61)：
  //   饱和度 135→83；×本函数尾部 u/逐段调制（均值 ≈0.95）× 实测光照 ≈0.86 后渲出 ≈(128,60,50)、
  //   R−max(G,B)≈68，落在目标带 60~75。零几何改动 / +0 tri / +0 DC。
  ctx.fillStyle = '#9d4a3d'; // 路缘红（V113 去饱和）
  ctx.fillRect(0, 0, size, size / 2);
  ctx.fillStyle = `#${KERB_WHITE.toString(16).padStart(6, '0')}`; // 路缘白（KERB_WHITE 同族）
  ctx.fillRect(0, size / 2, size, size / 2);
  const random = makeLcg(0x7c0c7c); // 表面颗粒（确定性）
  for (let i = 0; i < 1400; i++) {
    const g = Math.floor(200 + random() * 55);
    ctx.fillStyle = `rgba(${g},${g - 8},${g - 14},${(0.05 + random() * 0.1).toFixed(3)})`;
    ctx.fillRect(random() * size, random() * size, 1.5, 1.5);
  }

  // 石缝：红白交界（v=0.5）+ 块边界（v=0/1 卷绕缝，画在上下两缘各半宽）
  // V78 · 增强 2m 分段缝（用户指令「路缘石 2m 分段缝」）：块边界（v=0/1，即每 2m 一节）
  // 加深加宽（alpha 0.4→0.58、半宽 1.5→2.4px ⇒ 缝总宽 3→4.8px）⇒ 法线（同源 Sobel）
  // 读作更深的石缝；红白交界同步略加深（1m 漆色分界，同源一致）。
  ctx.fillStyle = 'rgba(38,30,26,0.58)';
  ctx.fillRect(0, size / 2 - 1.5, size, 3);
  ctx.fillRect(0, 0, size, 2.4);
  ctx.fillRect(0, size - 2.4, size, 2.4);
  // V85 · B4 红白交界边缘磨边（用户指令「路缘石分段磨边」）：在红漆与白漆交界的
  // 红侧边缘叠 1px 深灰（读作石条磨边/污渍——红漆边缘被车轮/轮胎磨损露出灰石）。
  // 与既有 3px 石缝叠压 ⇒ 红 → 1px 深灰 → 深色石缝 → 白，读得出漆面边缘磨损。
  // 零几何改动 / 零 DC（贴图烘焙）。
  ctx.fillStyle = 'rgba(48,44,40,0.72)';
  ctx.fillRect(0, size / 2 - 2.5, size, 1);
  // 缝旁浅色磨损高光（读作石缘磕碰露白）
  ctx.fillStyle = 'rgba(226,220,210,0.24)';
  ctx.fillRect(0, size / 2 + 2, size, 1.2);

  // V3 红白交界掉漆斑：交界带（v≈0.5）颜料剥落露出灰石 —— 集中在交界，另少量随机散布。
  const chip = makeLcg(0x3a1d5e);
  const paintChip = (cx: number, cy: number, r: number, alpha: number): void => {
    const g = Math.floor(150 + chip() * 62);
    ctx.fillStyle = `rgba(${g},${g - 6},${g - 13},${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * (0.5 + chip() * 0.9), 0, 0, Math.PI * 2);
    ctx.fill();
  };
  for (let i = 0; i < 34; i++) {
    // 交界掉漆：集中在 size/2 ± 7px，多为小点、少数大块
    paintChip(
      chip() * size,
      size / 2 + (chip() - 0.5) * 14,
      1.2 + chip() * (chip() < 0.3 ? 4.4 : 2.0),
      0.22 + chip() * 0.34
    );
  }
  for (let i = 0; i < 14; i++) {
    // 随机散布少量掉漆（避开交界带以免重叠过密）
    const cy = chip() * size;
    if (Math.abs(cy - size / 2) < 10) continue;
    paintChip(chip() * size, cy, 1.0 + chip() * 2.2, 0.12 + chip() * 0.22);
  }
  // V75 边角崩缺：每块（红/白各一块）2~4 处小缺口，集中在块两端（接缝处磕碰最凶）
  for (const blockY of [0, size / 2]) {
    const n = 2 + Math.floor(chip() * 3);
    for (let i = 0; i < n; i++) {
      const cy = blockY + (chip() < 0.5 ? chip() * 10 : size / 2 - chip() * 10);
      paintChip(chip() * size, cy, 1.6 + chip() * 3.2, 0.30 + chip() * 0.30);
    }
  }
  // V93 · 红白漆面磨损斑驳（用户指令「环境可见细节提升」）：低 alpha 露底灰斑，读作漆面
  // 长期磨损露出的石底（遍布红/白两半，与既有交界掉漆/边角崩缺互补）。独立新种子
  // makeLcg(0x9e2c5b)，不扰既有 random/chip 序列。+0 tri/+0 DC（贴图烘焙）。
  // ── V94 · 加尺度/加对比（审查 §七.1 · 贴图域 mean 仅 0.0568、gt8 0.154%，几乎不可见）：
  // 斑 46→30、半径 0.8~3.4px→KERB_WEAR_RADIUS_BASE(6)~20px≈4.7~15.6cm、α 0.05~0.10→
  // KERB_WEAR_ALPHA_BASE(0.20)~0.34 ⇒ 目标是默认 chase gt8≥0.3%/单像素max≥40（外审验收）。
  // rgba(${g},${g-6},${g-12}) 形式保留（g 158~210）。⚠ V99 · 法线通道已移除，本 albedo 即
  // 可见细节唯一载体。⚠ 契约常量 KERB_WEAR_RADIUS_BASE / KERB_WEAR_ALPHA_BASE
  // 即数值契约，road_detail 数值守卫断言（S1 修复）。
  // ── V95 · 局部高对比：磨损斑加 1px 锐利描边（KERB_WEAR_EDGE_ALPHA 契约），读作露底石屑锐边，
  // 局部单点差>40 目标。描边复用既有椭圆路径（stroke() 不消耗 wear()）⇒ 不扰既有 wear 序列。
  const wear = makeLcg(0x9e2c5b);
  for (let i = 0; i < 30; i++) {
    const wx = wear() * size;
    const wy = wear() * size;
    const wr = KERB_WEAR_RADIUS_BASE + wear() * 14;
    const g = Math.floor(158 + wear() * 52);
    ctx.fillStyle = `rgba(${g},${g - 6},${g - 12},${(KERB_WEAR_ALPHA_BASE + wear() * 0.14).toFixed(3)})`;
    const ry = wr * (0.5 + wear() * 0.8);
    // V118 → R13 · 闭合环 → 两段长弧 → **不规则崩缺石屑 + 短直崩边**：
    //   真机固定机位 `#cam=18100,6.8,0.75,18103,8.0,0.15,45` 下，V118 的 0.28π~0.72π
    //   双弧在白块上读作「手写花体涂鸦」，低 alpha 椭圆在红块上读作「浅色波点」。
    //   改用确定性 18 边形抖动轮廓（半径由 wx/wy/k/i 的三角函数派生，**不新增 wear()
    //   调用** ⇒ wear LCG 序列逐位不变）模拟漆面剥落露底石屑；描边只取轮廓上 1~2 条
    //   相邻短边（单边 2π/18=0.111π ≤0.12π），保留 KERB_WEAR_EDGE_ALPHA 与
    //   SHARP_STROKE_PX 契约（「局部单点差 >40」仍由描边承载），不再出现长弧/圆环。
    const N = 18;
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < N; k++) {
      const th = (k / N) * Math.PI * 2;
      const jag = 0.74 + 0.36 * (0.5 + 0.5 * Math.sin(k * 2.7 + i * 1.9 + wx * 0.05));
      pts.push([wx + Math.cos(th) * wr * jag, wy + Math.sin(th) * ry * jag]);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < N; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(120,112,104,${KERB_WEAR_EDGE_ALPHA.toFixed(3)})`;
    ctx.lineWidth = SHARP_STROKE_PX; // V99 · 磨损斑锐边描边拆常量（V98 起 2px；SHARP_STROKE_PX 独立于车辙暗线）
    const e0 = (i * 5) % N;
    ctx.beginPath();
    ctx.moveTo(pts[e0][0], pts[e0][1]);
    ctx.lineTo(pts[(e0 + 1) % N][0], pts[(e0 + 1) % N][1]);
    if (i % 3 === 0) ctx.lineTo(pts[(e0 + 2) % N][0], pts[(e0 + 2) % N][1]);
    ctx.stroke();
  }

  /* ── V113 · 去「糖果条」（用户指令「路缘石读作平面红白条」）────────────────────────
   * 真机判决（Edge 1280×720，`.qa/nr/v113/v113_orbit_2900.png`）：红白两段是**整宽纯色块**
   * —— 横向无明暗、无污渍、2m 分段缝不可辨 ⇒ 读作贴纸而不是「有厚度、会脏的石条」。
   * 下面两项都只改 albedo（+0 tri / +0 DC），与上面既有细节**叠加**、不替换：
   *   ① 低频污渍斑：灰褐斑跨红白两段（破「整宽纯色」）；
   *   ② 像素域调制：横向（u）明暗 × 逐段老化（一次 getImageData 整数乘，见下）。
   *
   * ⚠ u 朝向依据（勿猜反）：`kerbColsL/R`（本文件 :1354-1366）首列 = x:±7（**内缘**，贴路面）
   *   u:0、末列 = x:±8.4（**外缘**，贴土路肩）u:1；`buildRibbon` 的 `uv[t] = col.u`（:352，
   *   无 1−u 翻转）⇒ **canvas x=0 = 内缘、x=size−1 = 外缘**。
   * ⚠ 全部走独立种子 makeLcg(0x2f6b91)：不扰既有 0x7c0c7c(颗粒) / 0x3a1d5e(掉漆/崩缺) /
   *   0x9e2c5b(磨损) 三条序列；既有石缝、掉漆斑、磨边、`KERB_WEAR_*` 描边的半径与 alpha
   *   **一个不动**（road_detail 数值守卫契约），新细节只叠加。
   */
  const age = makeLcg(0x2f6b91);
  // ① 低频污渍斑：18~26 枚、半径 12~40px（256px = 2m ⇒ 9~31cm）、α 0.10~0.22，跨红白两段。
  //    与既有交界掉漆（集中在 v≈0.5）/边角崩缺（集中在块两端）互补：本层是**整幅散布**的脏。
  const stainCount = 18 + Math.floor(age() * 9); // 18~26
  for (let i = 0; i < stainCount; i++) {
    const cx = age() * size;
    const cy = age() * size;
    const r = 12 + age() * 28; // 12~40px（9~31cm）
    const a = 0.10 + age() * 0.12;
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, `rgba(96,86,74,${a.toFixed(3)})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  // ② 像素域调制（**一次** getImageData 整数乘，逐位确定）：
  //    · 横向 u（读作石条厚度 + 根部阴影 + 轮胎橡胶污）：
  //        u=0 内缘 ×0.82（最脏：贴路面一侧的立面 + 石根阴影）→ u=0.5 中段 ×1.0（最亮）
  //        → u=1 外缘 ×0.92（贴土路肩侧轻微落暗）。整幅纯色块被这一层拆成有厚度的剖面。
  //    · 逐段老化：每个 1m 色段（canvas 上下半幅，v 半幅 = 1m）一个 0.94~1.06 亮度系数
  //      ⇒ 相邻红段/白段不再「同一张图重复」，读作不同批次重刷 / 老化程度不同。
  //    ⚠ 不用 'multiply'/'lighter' blend：那两条走 GPU/光栅化实现，跨浏览器可能差 1 LSB，
  //      会污染 fixture md5（D_v104 要求逐位一致）。整数乘 + round 是确定的。
  const fRed = 0.94 + age() * 0.12; // 红段（上半幅）老化系数
  const fWhite = 0.94 + age() * 0.12; // 白段（下半幅）老化系数
  const half = size / 2;
  const img = ctx.getImageData(0, 0, size, size);
  const px = img.data;
  for (let y = 0; y < size; y++) {
    const bandF = y < half ? fRed : fWhite;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const uF = u <= 0.5 ? 0.82 + (u / 0.5) * 0.18 : 1 - ((u - 0.5) / 0.5) * 0.08;
      const f = bandF * uF;
      const o = (y * size + x) * 4;
      px[o] = Math.min(255, Math.round(px[o] * f));
      px[o + 1] = Math.min(255, Math.round(px[o + 1] * f));
      px[o + 2] = Math.min(255, Math.round(px[o + 2] * f));
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  // V96 · 路缘贴图各向异性过滤提高（原默认 1；与 road/shoulder/armco 同源契约下限 4）——
  // 真机 GPU 掠射角锐度提升，助单像素 max≥40 达标。调用方传 anisotropy（=getMaxAnisotropy）。
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/**
 * V20 护栏横幅贴图 —— 512×64 程序化双色横幅（4m×0.5m ⇒ 128px/m 等比）：
 * 上部品牌色带 + 米白底 + 中间深色字条（白色抽象「赞助商」字块）+ 底缘白线收边。
 * 与 V14 广告牌横幅同风格（深蓝 racing 品牌色），1 张共享，明度靠顶点色微调区分。
 */
function bannerTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 64);
  // 上部品牌色带（深蓝，racing 品牌观感，与 V14 同族）
  ctx.fillStyle = '#1f4e8c';
  ctx.fillRect(0, 0, 512, 15);
  // 品牌带下缘白色分隔线
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 14, 512, 3);
  // 下部米白底
  ctx.fillStyle = '#efe9dc';
  ctx.fillRect(0, 17, 512, 47);
  // 中间深色字条（赞助商名条）
  ctx.fillStyle = '#20242a';
  ctx.fillRect(0, 30, 512, 22);
  // 字条上白色抽象文字块（多段，读作品牌名）
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(26, 35, 78, 12);
  ctx.fillRect(120, 35, 112, 12);
  ctx.fillRect(248, 35, 88, 12);
  ctx.fillRect(352, 35, 96, 12);
  ctx.fillRect(464, 35, 24, 12);
  // 底缘细白线收边
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 60, 512, 4);
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * V22 制动距离牌贴图 —— 384×128 三格（每格 128×128）：
 * 左「100」、中「50」、右「25」，白底 + 黑数字 + 黑细边框，读作官方制动牌。
 * 数字格横向分带：100→[0,1/3]、50→[1/3,2/3]、25→[2/3,1]（UV 重映射用）。
 * 每格顶部（边框内、数字上方）留纯白边，供立柱 UV 采样（灰×白=干净灰柱）。
 */
function brakeBoardTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(384, 128);
  const CELL = 128;
  const digits = ['100', '50', '25'];
  for (let i = 0; i < 3; i++) {
    const x0 = i * CELL;
    // 白底
    ctx.fillStyle = '#f4f2ec';
    ctx.fillRect(x0, 0, CELL, CELL);
    // 黑细边框（内缩 6px，宽 3px）
    ctx.strokeStyle = '#15151a';
    ctx.lineWidth = 3;
    ctx.strokeRect(x0 + 6, 6, CELL - 12, CELL - 12);
    // 黑数字（居中）。⚠ 数字横向预压缩：板面 1.2m×0.8m = 1.5:1 横向，而贴图每格
    // 128×128（1:1）全幅映射到板面（±Z 面 u 沿板宽、v 沿板高）⇒ 不预压缩数字会被
    // 横向拉伸 1.5 倍读作「扁宽」。预压缩 1/(W/H) 使数字在板上恢复正方形、读正。
    ctx.fillStyle = '#15151a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 60px Arial, "Helvetica Neue", sans-serif';
    ctx.save();
    ctx.translate(x0 + CELL / 2, CELL / 2 + 2);
    ctx.scale(1 / (BRAKEBOARD_W / BRAKEBOARD_H), 1); // 横向预压缩 1.5 倍
    // P3 数字描边（清晰度）：同色黑 strokeText 加粗边缘 ⇒ 远距/掠射角数字更锐利。
    // 在既有画布内重画，勿新增大纹理；保持横向预压缩 scale 不动。
    ctx.strokeStyle = '#15151a';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.strokeText(digits[i], 0, 0);
    ctx.fillText(digits[i], 0, 0);
    ctx.restore();
  }
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * P3 轮胎墙胎面贴图 —— 64×64 灰阶胎面纹（低对比横向沟槽 + 细颗粒）：
 * 只 r=g=b 灰度（不引入 hue），乘 instanceColor（白/黑列交替）⇒ 白胎读作深沟槽、
 * 黑胎读作近黑（×黑≈黑）。复用既有轮胎墙材质（加 map），禁新增独立系统；
 * 小纹理（64²，非大纹理）满足 P0 契约。
 * CylinderGeometry 侧壁 u 绕圆周、v 沿高 ⇒ 恒定 v 横线 = 环绕胎侧的沟槽。
 */
function tireTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 64);
  // 浅灰基（近白，instanceColor 提供本色；白胎×浅灰≈浅灰、黑胎×浅灰≈黑）
  ctx.fillStyle = '#e8e8e6';
  ctx.fillRect(0, 0, 64, 64);
  // 横向沟槽（环绕胎侧）：3 条深灰细线
  ctx.strokeStyle = 'rgba(70,70,68,0.55)';
  ctx.lineWidth = 2;
  for (const y of [14, 32, 50]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(64, y);
    ctx.stroke();
  }
  // 胎面细颗粒（低 alpha，确定性 LCG）
  const rng = makeLcg(0x7cafe);
  for (let i = 0; i < 60; i++) {
    const g = Math.floor(120 + rng() * 70);
    ctx.fillStyle = `rgba(${g},${g},${g},${(0.1 + rng() * 0.1).toFixed(3)})`;
    ctx.fillRect(rng() * 64, rng() * 64, 2, 2);
  }
  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * V24 赞助广告挡墙贴图 —— 1024×256 程序化赞助墙（6m×2m ⇒ 171px/m 等比）：
 * 上部红色品牌带 + 中部米白底上三块多彩赞助块（各带抽象白字条）+ 底部深炭条，
 * 与 V20（深蓝带+米白+深字条）**不同设计**（红色系 racing 品牌带 + 大字条）。
 * 左缘 u∈[0,0.055] 主字段留纯白，供立柱 UV 采样（灰×白=干净灰柱）。
 */
function hoardingTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  // 底部深炭条（y 190..256）
  ctx.fillStyle = '#23262b';
  ctx.fillRect(0, 190, 1024, 66);
  // 中部米白底（y 60..190）
  ctx.fillStyle = '#f2eee4';
  ctx.fillRect(0, 60, 1024, 130);
  // 上部红色品牌带（y 0..56）
  ctx.fillStyle = '#b3202a';
  ctx.fillRect(0, 0, 1024, 56);
  // 品牌带白色分隔线（y 54..60）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 54, 1024, 6);
  // 左缘纯白预留区（x 0..56、y 60..190）：立柱 UV 采样 ⇒ 灰×白=干净灰柱
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 60, 56, 130);
  // 中部三块多彩赞助块（各 288px 宽、40px 间隙），各带白色抽象字条。
  // ⚠ V88 P2 · 近距/低机位读作「彩色方块」收口：V24 亮饱和三色（#1f3f66/#1e6b3c/#d97a1f）
  //   在米白底上高对比 ⇒ 降饱和/压暗为雾化深彩（保留色相族，读作低对比色带，远处仍多彩）。
  //   仅改贴图色值，不改几何/材质。
  const blocks: ReadonlyArray<readonly [number, string]> = [
    [64, '#3a4a60'], // 雾化深蓝
    [392, '#3d5c44'], // 雾化深绿
    [720, '#9a6a38'] // 雾化深橙
  ];
  for (const [x0, color] of blocks) {
    ctx.fillStyle = color;
    ctx.fillRect(x0, 60, 288, 130);
    // 块内白色抽象文字条（读作赞助商标识）
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(x0 + 18, 76, 252, 18);
    ctx.fillRect(x0 + 18, 116, 252, 26);
    ctx.fillRect(x0 + 18, 158, 168, 18);
  }
  // 底部深炭条上白色文字条
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(24, 210, 200, 26);
  ctx.fillRect(268, 210, 320, 26);
  ctx.fillRect(632, 210, 176, 26);
  ctx.fillRect(852, 210, 148, 26);
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * V28 赞助龙门架贴图 —— 1024×256 程序化（深炭底 + 上缘品牌红带 + 居中大号白字
 * 「GELLHORN」+ 两侧多彩赞助块 + 底部细白条），与 V20（深蓝带+米白）、V24
 * （红带+米白+深炭条）**不同设计**（深炭 racing 观感 + 大号品牌字 + 多彩块）。
 * 上缘 y∈[0,30] 留整幅纯白采样带（v≈0.9 白区），供柱/梁/板缘 UV 采样
 * （灰×白=干净深灰）；红带 y∈[34,88] 位于横梁遮挡区（板顶 0.6m 嵌梁内），读作
 * 梁下红边。文字在 4:1 画布映射 11×1.8m 板（6.1:1）略横向拉伸，既定设计可接受。
 */
function gantryTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  // 深炭底（整幅）
  ctx.fillStyle = '#1e2026';
  ctx.fillRect(0, 0, 1024, 256);
  // 上缘纯白采样带（y 0..30）：柱/梁/板缘 UV→(0.5,0.9) 采样 ⇒ 灰×白=干净深灰
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 1024, 30);
  // 上缘品牌红带（y 34..84，被横梁遮挡区覆盖，读作梁下红边）
  ctx.fillStyle = '#b3202a';
  ctx.fillRect(0, 34, 1024, 50);
  // 红带下白色分隔线（y 84..88）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 84, 1024, 4);
  // 居中大号白字 GELLHORN（粗体，读正非镜像；v=1=画布顶）
  ctx.fillStyle = '#f4f1ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 78px Arial, "Helvetica Neue", sans-serif';
  ctx.fillText('GELLHORN', 512, 126);
  // 两侧多彩赞助块（蓝/绿/橙/紫，V24 不同配色），各带白色抽象字条。
  // ⚠ V88 P2 · 近距/低机位读作「彩色方块」收口：V24 亮饱和四色（#1f3f66/#1e6b3c/#d97a1f/
  //   #5a3f8f）在深炭底上高对比，近距读作发光彩色块 ⇒ 降饱和/压暗为雾化深彩（保留色相族，
  //   读作赞助块上的低对比色带，远处观感仍多彩但不刺眼）。仅改贴图色值，不改几何/材质。
  const blocks: ReadonlyArray<readonly [number, string]> = [
    [40, '#2a3a50'], // 雾化深蓝
    [200, '#2f4a35'], // 雾化深绿
    [688, '#8a5a24'], // 雾化深橙
    [848, '#463a63'] // 雾化深紫
  ];
  for (const [x0, color] of blocks) {
    ctx.fillStyle = color;
    ctx.fillRect(x0, 170, 136, 70);
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(x0 + 12, 184, 112, 12);
    ctx.fillRect(x0 + 12, 206, 112, 12);
  }
  // 底部细白条（y 244..256）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 244, 1024, 12);
  const tex = canvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

/**
 * V102 · P0 砾石跑偏带贴图对比度提升（真机肉眼可见性修复）。
 * V101 · P1 砾石跑偏带贴图（gravel runoff · 用户指令「道路及路肩-栏杆细节继续细节化」）。
 *
 * 背景（落地审查 Q2-1）：buildGravelRunoff 的砾石带是**全赛道近地面唯一无贴图**的可见表面
 * （flat 0x8a8478 + 顶点色微抖，读作平灰薄片）。本贴图把砾石带从「纯色」升到「骨料砾石 +
 * 赛车线车辙刮砾」，全部贴图烘焙 ⇒ +0 tri/+0 DC（同拓扑加 uv、同 mesh/材质加 map）。
 *
 * 尺度契约（与 buildGravelRunoff 的 uv 同源）：
 *   u ∈ [0,1] = 砾石带横向（内缘→外缘，quad 宽 2.5m 基准 / 4.9m 现代径流弯，归一化）；
 *   v = s / 4 ⇒ 256px / 4m = 64 px/m（沿弧长 4m 一循环，RepeatWrapping 无缝）。
 * 基色 bake 进贴图（≈0x8a8478），材质色改纯白（与 shoulder/armco 同法：color=白 + map 载色），
 * 顶点色微抖（0.85..1.0，既有 makeLcg(0x9a9a9a) 序列不动）继续乘 ⇒ 原基色观感逐位保持。
 *
 * ⚠ V102 · 对比度目标（P0 真机肉眼不可见修复）：V101 贴图域「原图 vs 纯色 0x8a8478」mean 仅
 *   2.53 / max 23.3（锐缘 6.9~8.5 / 72~87 的 1/3），读作近纯色。V102 把单层 alpha 上限从 0.24
 *   提到 ~0.85（0.30+rnd·aMax，aMax 0.55/0.65/0.75，V103 起 Math.min(1,…) 显式钳 ≤1 —— 粗石档
 *   1.05 越界不再被 CSS 静默饱和）、g 区间拉开（light 170~240 / dark 68~110，
 *   明显亮/暗于基色 138）、车辙加深（rgba(40,34,26,0.16~0.30)），目标贴图域 **mean ≥6 / max ≥60**
 *   （对齐锐缘）。⚠ 口径限定：SwiftShader+low 档真机仍可能受 mip/顶点色压缩（0.85..1.0 相乘），
 *   真 GPU 观感交外部审查。
 *
 * 内容：① 深灰砾石基（0x8a8478 同族）+ 三档粒径砾（半径 1/2/4px 圆点，明暗各半，读作
 *       砂砾/中砾/粗石）；② 跑偏区赛车线车辙暗带（两条沿 v 的低 alpha 暗带 @u≈0.28/0.72，
 *       读作轮胎刮砾凹槽，soft 渐变无硬边）。
 * 独立确定性 LCG makeLcg(0x51a7b3)，不扰既有 rnd/RND2/RND4/vertex-dither 序列。
 * 各 ribbon 专属 UV，不共享既有图集 ⇒ 无需 remapUVToRegion（共享贴图才走该铁律）。
 * ⚠ V102 · anisotropy 改回标准一行 `tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY)`
 *   （road_detail.test.ts 断言 Track.ts 恰 2 处该模式：kerb + gravel，计数已同步）。
 */
function gravelTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  // ① 基色：深灰砾石（GRAVEL_COLOR 单一真源；材质色改纯白后本基色即载色真源）
  ctx.fillStyle = `#${GRAVEL_COLOR.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, size, size);
  const rnd = makeLcg(0x51a7b3);
  // 三档粒径砾（半径 1/2/4px ⇒ 直径 2/4/8px ≈ 3/6/12cm 石）：明暗各半，读作砂砾/中砾/粗石。
  // ⚠ V102 · 对比度提升：单层 alpha 上限 0.24→~0.85（aMax 0.55/0.65/0.75，V103 起 Math.min(1,…)
  //   显式钳 ≤1，粗石档 1.05 不再越界饱和），g 区间拉开
  //   （light 170~240 / dark 68~110，明显亮/暗于基色 138）—— 贴图域 mean 2.53→目标 ≥6。
  const tiers: ReadonlyArray<readonly [number, number, number]> = [
    [1500, 1, 0.55], // 细砂砾
    [700, 2, 0.65], // 中砾石
    [250, 4, 0.75] // 粗石
  ];
  for (const [count, r, aMax] of tiers) {
    for (let i = 0; i < count; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const light = rnd() < 0.5;
      // 砾石色：亮（浅灰，读受光面）/暗（深灰，读背光/阴影）；V102 拉开明暗区间
      const g = light ? Math.floor(170 + rnd() * 70) : Math.floor(68 + rnd() * 42);
      // V103 · alpha 显式钳位：粗石档 0.30+0.75=1.05 越界，Math.min 钳 ≤1（约 6.67% 样本不再被 CSS 静默饱和）
      const alpha = Math.min(1, 0.30 + rnd() * aMax);
      const style = `rgba(${g},${g - 5},${g - 14},${alpha.toFixed(3)})`;
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.ellipse(x, y, r * (0.7 + rnd() * 0.6), r * (0.55 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // ② 赛车线车辙暗带：两条沿 v（跑偏方向）的低 alpha 暗带 @u≈0.28/0.72，读作轮胎刮砾凹槽。
  //    soft 渐变（无硬边，砾石上轮胎痕是散开的）。独立随机（rnd 已用，续用不扰外部序列）。
  for (const u of [0.28, 0.72]) {
    const cx = u * size;
    const halfW = 10 + rnd() * 8;
    const g = ctx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    // V102 · 车辙加深（暗色 + alpha 0.16~0.30）：读作轮胎刮砾凹槽（原 0.08~0.14 太浅）
    g.addColorStop(0.5, `rgba(40,34,26,${(0.16 + rnd() * 0.14).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - halfW, 0, halfW * 2, size);
  }
  const tex = canvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  // 各向异性过滤（掠射角锐度）；标准一行（与 kerb 同法）。
  // V102 · road_detail.test.ts 断言 Track.ts 恰 2 处该模式（kerb + gravel），计数已同步。
  tex.anisotropy = Math.max(anisotropy, ROAD_TEX_ANISOTROPY);
  return tex;
}

/* ── P1-3 · 远距 LOD 分割器（树冠 / 护栏立柱共用）──────────────────────
 * 把一个 InstancedMesh 的静态实例按相机距离分成「近（高模）/远（低模）」
 * 两个 InstancedMesh：近距实例留在原 `hi`（高模几何），远距实例迁入新建 `lo`
 * （低模几何）。逐帧由 `onBeforeRender` 驱动（frustumCulled=false 保证必然渲染），
 * 节流（时间 + 相机位移）＋滞回（enter/exit 双阈值带），交换发生在「屏幕 <4px」
 * 距离（树冠 ~700m / 立柱 ~300m），无可见 pop、无实例丢失。
 *
 * 纯逻辑 `_partition`（距离分级 + 计数守恒 hi.count+lo.count===n）不依赖 renderer，
 * 可 Node 单测（构造只需 THREE.InstancedMesh，无需 WebGL）。 */
export class LodSplitter {
  readonly hi: THREE.InstancedMesh;
  readonly lo: THREE.InstancedMesh;
  private readonly n: number;
  private readonly positions: Float32Array; // 3 × n（世界 xyz）
  private readonly master: Float32Array; // 16 × n（矩阵元素，源真）
  private readonly colors: Float32Array | null; // 3 × n（instanceColor，可空）
  private readonly enter2: number; // 远→近进入阈值²
  private readonly exit2: number; // 近→远退出阈值²（滞回带，exit > enter）
  private readonly isNear: Uint8Array;
  private readonly lastCam = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastUpdateMs = -Infinity;
  private readonly tmp = new THREE.Vector3();
  private readonly mat4 = new THREE.Matrix4();
  private readonly col3 = new THREE.Color();
  /** 节流：两次重分最小间隔（ms） */
  private static readonly THROTTLE_MS = 100;
  /** 节流：相机移动超过此距离（m）也强制重分 */
  private static readonly MOVE_DIST = 4;

  constructor(hi: THREE.InstancedMesh, loGeo: THREE.BufferGeometry, enterDist: number, exitDist: number) {
    this.hi = hi;
    this.n = hi.count;
    this.enter2 = enterDist * enterDist;
    this.exit2 = exitDist * exitDist;
    const arr = hi.instanceMatrix.array as Float32Array;
    this.master = new Float32Array(this.n * 16);
    this.positions = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      for (let k = 0; k < 16; k++) this.master[i * 16 + k] = arr[i * 16 + k];
      this.positions[i * 3] = arr[i * 16 + 12];
      this.positions[i * 3 + 1] = arr[i * 16 + 13];
      this.positions[i * 3 + 2] = arr[i * 16 + 14];
    }
    const icol = hi.instanceColor;
    this.colors = icol ? (new Float32Array(icol.array) as Float32Array) : null;
    // 初始全「近」：与网格初始状态（hi.count=n、lo.count=0，全部实例在 hi）一致 ⇒
    // 首次重分把远距实例翻到 lo（changed=true → _apply），无「初始远却仍画在 hi」错位。
    this.isNear = new Uint8Array(this.n).fill(1);
    this.lo = new THREE.InstancedMesh(loGeo, hi.material, this.n);
    this.lo.name = hi.name + '-far';
    this.lo.castShadow = hi.castShadow;
    this.lo.receiveShadow = hi.receiveShadow;
    this.lo.frustumCulled = false;
    this.lo.count = 0;
    hi.frustumCulled = false;
    /* V121 · **防御性**（假设驱动、未经消去法验证）：构造期就把 lo 的 instanceColor 填好。
     * 原实现里 lo.instanceColor = null，第一次 setColorAt 发生在 `_apply()`（由
     * onBeforeRender 触发、**渲染过程中**）⇒ 首帧 lo 的材质 program 是按「无 instanceColor」
     * 编译的；若 `needsProgramChange` 不覆盖「渲染中途新建 instanceColor」这条路径，
     * `USE_INSTANCING_COLOR` 会一直缺 ⇒ lo 的着色链路与源码推导不一致（**这可能就是
     * 「黑冠」的成因之一，但反照率对不上的根因仍未定名**）。
     * 预填后 program 首帧就带 USE_INSTANCING_COLOR；有 hi 色则用同色，否则白。 */
    if (this.colors) {
      const lc = new THREE.Color();
      for (let i = 0; i < this.n; i++) {
        lc.setRGB(this.colors[i * 3], this.colors[i * 3 + 1], this.colors[i * 3 + 2], THREE.LinearSRGBColorSpace);
        this.lo.setColorAt(i, lc);
      }
      if (this.lo.instanceColor) this.lo.instanceColor.needsUpdate = true;
    }
    // ⚠ 只在 hi 有色时预填：hi 无 instanceColor（如 guardrail-posts 的 LOD）时保持 lo 也不建，
    //   否则 hi/lo 会编译成两份 program（一份带 USE_INSTANCING_COLOR、一份不带），多一份无收益的变体。
    // 双保险：hi / lo 任一渲染即驱动重分；同帧第二次调用被节流挡下（idempotent）。
    const onFrame = (
      _r: THREE.WebGLRenderer,
      _s: THREE.Scene,
      camera: THREE.Camera
    ): void => {
      this.update(camera);
    };
    hi.onBeforeRender = onFrame;
    this.lo.onBeforeRender = onFrame;
  }

  /** 重分（相机距离分级 + 滞回）。返回本次是否有实例换档。可单测。 */
  _partition(camX: number, camY: number, camZ: number): boolean {
    let changed = false;
    for (let i = 0; i < this.n; i++) {
      const dx = this.positions[i * 3] - camX;
      const dy = this.positions[i * 3 + 1] - camY;
      const dz = this.positions[i * 3 + 2] - camZ;
      const d2 = dx * dx + dy * dy + dz * dz;
      const near = this.isNear[i] === 1 ? d2 < this.exit2 : d2 < this.enter2;
      if ((near ? 1 : 0) !== this.isNear[i]) {
        this.isNear[i] = near ? 1 : 0;
        changed = true;
      }
    }
    if (!changed) return false;
    this._apply();
    return true;
  }

  /** 计数守恒校验（供测试/防御）：hi.count + lo.count 恒等于 n。 */
  _total(): number {
    return this.hi.count + this.lo.count;
  }

  /** 把 isNear 结果写回 hi/lo 实例矩阵（计数守恒）。 */
  private _apply(): void {
    let hiN = 0;
    let loN = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.isNear[i] === 1) {
        this.mat4.fromArray(this.master, i * 16);
        this.hi.setMatrixAt(hiN, this.mat4);
        if (this.colors) {
          this.col3.fromArray(this.colors, i * 3);
          this.hi.setColorAt(hiN, this.col3);
        }
        hiN++;
      } else {
        this.mat4.fromArray(this.master, i * 16);
        this.lo.setMatrixAt(loN, this.mat4);
        if (this.colors) {
          this.col3.fromArray(this.colors, i * 3);
          this.lo.setColorAt(loN, this.col3);
        }
        loN++;
      }
    }
    this.hi.count = hiN;
    this.lo.count = loN;
    this.hi.instanceMatrix.needsUpdate = true;
    this.lo.instanceMatrix.needsUpdate = true;
    if (this.colors) {
      if (this.hi.instanceColor) this.hi.instanceColor.needsUpdate = true;
      if (this.lo.instanceColor) this.lo.instanceColor.needsUpdate = true;
    }
  }

  /** 由 onBeforeRender 驱动：节流（时间 + 相机位移）后重分。 */
  private update(camera: THREE.Camera): void {
    camera.getWorldPosition(this.tmp);
    const now = performance.now();
    const moved2 = this.lastCam.distanceToSquared(this.tmp);
    if (
      now - this.lastUpdateMs < LodSplitter.THROTTLE_MS &&
      moved2 < LodSplitter.MOVE_DIST * LodSplitter.MOVE_DIST
    ) {
      return;
    }
    this.lastUpdateMs = now;
    this.lastCam.copy(this.tmp);
    this._partition(this.tmp.x, this.tmp.y, this.tmp.z);
  }
}

export class Track {
  /** 场景根（Game 只 add 这一个组，dispose 时统一释放） */
  readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor(scene: THREE.Scene, anisotropy: number) {
    this.group.name = 'track';
    const track = getTrack();

    /* ── 石板路面（半宽 7m，三带贴图 v=s/12）──────────────────────────── */
    const roadTex = roadTexture(anisotropy);
    // V99 · 法线通道取舍（报告 §七.5，连续 5 轮零贡献）：**baked 法线**（从 albedo 画布烘出、
    //   跟底色一起被放大 4~13×）已移除，只保留 albedo（锐缘/锈斑/车辙亮脊单像素 max≥40 的主载体）。
    //   ⚠ V168 解冻（用户已点头）：挂回的是**另一类**法线 —— 独立周期 512² 骨料高度场 Sobel
    //   法线（见下方 `roadMat.normalMap` 与 `roadTexture.ts` 的 V168 注释），不是 V99 移除的那张。
    bakeRoadMarkings(roadTex); // V2：中线/边线/行车带磨损烘焙进既有 roadTexture 画布
    this.textures.push(roadTex);
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.15,
      vertexColors: true // V25：顶点色（明度 patch）× 贴图 ⇒ 路面色调变化
    });
    this.materials.push(roadMat);
    /* ── V168 · 沥青细节法线（解冻 V99：见 `roadTexture.ts` 的 V168 注释与顶部 `ROAD_DETAIL_*`）──
     * 零 tri / 零 DC / **零新纹理**（`clone()` 共享 `TextureSource` ⇒ 同一份 GL 纹理、不重传）、
     * 零新烘焙（复用 V167 已烘好的 512² 骨料法线），只 +1 次纹理采样 + **2 个 program**
     *   （不是 1 个：路面同时存在于主渲染线与 transmission 透射 pass，两者的 outputColorSpace
     *   不同 ⇒ `srgb` 与 `srgb-linear` 各编译一次。落地审查 `#perfhud` 实测 programs 96→98，
     *   DC / tri / textures / geometries 四项逐位不变）。
     * ⚠ **必须 `clone()`**：`repeat`/`offset` 是 Texture **实例**属性，直接共用会被混凝土那份
     *   `repeat.set(14/6, 8/6)` 覆盖（同一张纹理只留最后一次写入的 transform）⇒ 沥青的 14m/12m
     *   折算全丢，且反过来把混凝土的尺度改坏。
     * ⚠ 入 `this.textures` 台账：clone 是共享单例的**视图**，不入账则每次 `Track` 重建留一个
     *   Texture JS 对象 + 一条 WebGLProperties，并把共享 source 的 `usedTimes` 永久 +1。
     *   入账后 `dispose()` 显式释放它（three 0.186.1 的 `WebGLTextures.deallocateTexture` 按
     *   source 的 `textureCacheKey` 引用计数）。混凝土那份现在也是 clone（同一 `Track`、同一
     *   source）⇒ 本实例 dispose 会把计数从 **2 打到 0** 并 `deleteTexture` —— 那只是「本实例
     *   的两份视图都走了」，**单例的纹理对象本身不被销毁**（无所有者，与 `Landscape` 同口径），
     *   下次重建从 canvas 重传 512²×2（≈1MB，一次性；比重烘 70,200 枚颗粒便宜两个数量级）。
     * ⚠ 材质本行**尚未被渲染过**（road mesh 还没创建）⇒ `roadMat.normalMap` 在首帧前就位，
     *   program 首次编译即带 `USE_NORMALMAP_TANGENTSPACE`，无需 `needsUpdate` 重编。
     * ⚠ `roadMat` **有 map** ⇒ `USE_MAP` 已定义 ⇒ 片元里有 `vMapUv`；而 `roadMat.normalMap` 走
     *   自己的 uv 变换（`vNormalMapUv` = `roadMat.normalMap` 的 matrix × `MAP_UV`，`texture.channel`
     *   默认 0 = `uv`）⇒ 法线 repeat 与底图 `v = s/12` 互不覆盖，两套 uv 独立。 */
    const roadDetail = getAggregateDetailTextures(anisotropy);
    const roadNormal = roadDetail.normal.clone();
    roadNormal.repeat.set(ROAD_DETAIL_REPEAT_U, ROAD_DETAIL_REPEAT_V);
    roadNormal.needsUpdate = true;
    this.textures.push(roadNormal); // 台账：dispose 释放本视图（单例本体无所有者、不被销毁）
    roadMat.normalMap = roadNormal;
    roadMat.normalScale = new THREE.Vector2(ROAD_DETAIL_NORMAL_SCALE, ROAD_DETAIL_NORMAL_SCALE);
    /* ── V169 · 沥青**反照率细节乘子**（同一份 512² 骨料图，零新烘焙 / 零 tri / 零 DC）────
     * 与混凝土（`concMat`）同一个注入范式：`map_fragment` 之后乘一层细节，`vMapUv` 上再叠
     * `vec2(14/6, 12/6)` 把「u∈[0,1] 跨 14m、v=s/12」折算成世界 6m 见方的方格。
     * ⚠ **必须 `clone()`**：`repeat` 是 Texture **实例**属性，直接拿单例的 map 设 repeat 会覆盖
     *   混凝土那份（同一张纹理只留最后一次写入的 transform）；clone 共享 `TextureSource`
     *   ⇒ 同一份 GL 纹理、不重传（`this.textures` 入账口径同 `roadNormal`）。
     * ⚠ `* 2.0` = **半刻度还原**：`NoColorSpace` 下字节 128 采样 = 0.502 而非 1.0
     *   （V164 草地层漏了这个 ×2，真机 mean 掉 25%）。贴图均值已归一化到 128 ⇒ 乘子均值 1.0。
     * ⚠ 采样用 `vMapUv`（`roadMat` **有 map** ⇒ `USE_MAP` 已定义）；法线走自己的
     *   `vNormalMapUv`，两套 uv 独立、互不覆盖（见上方 V168 注释）。 */
    const roadAlbedo = roadDetail.map.clone();
    roadAlbedo.repeat.set(ROAD_DETAIL_REPEAT_U, ROAD_DETAIL_REPEAT_V);
    roadAlbedo.needsUpdate = true;
    this.textures.push(roadAlbedo); // 台账：dispose 释放本视图（单例本体无所有者、不被销毁）
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.roadDetailMap = { value: roadAlbedo };
      shader.uniforms.roadDetailStrength = { value: ROAD_DETAIL_ALBEDO };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D roadDetailMap;\nuniform float roadDetailStrength;'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
  vec3 rDet = texture2D( roadDetailMap, vMapUv * vec2( ${ROAD_DETAIL_REPEAT_U.toFixed(4)}, ${ROAD_DETAIL_REPEAT_V.toFixed(4)} ) ).rgb * 2.0;
  /* 钳位 [0.60, 1.55]：贴图里的暗孔隙（字节→0）在 strength>1 时会被乘成负值 ⇒ 黑点。
   * 同时把「单像素极值」封顶，避免近景出现纯黑斑点（视觉上比细节更刺眼）。 */
  diffuseColor.rgb *= clamp( mix( vec3( 1.0 ), rDet, roadDetailStrength ), vec3( 0.60 ), vec3( 1.55 ) );`
        );
    };
    // 显式 program 变体键（three 默认用 `onBeforeCompile.toString()`；这里把数值也编进去，
    // 改任一常量即换 program，避免旧变体被复用而参数不生效）。
    // V169 · 键里必须含 `ROAD_DETAIL_ALBEDO`：漏了它 ⇒ 调强度不换 program，实测「怎么调都没变化」。
    roadMat.customProgramCacheKey = () =>
      `road-detail-v2-${ROAD_DETAIL_TILE}-${ROAD_DETAIL_NORMAL_SCALE}-${ROAD_DETAIL_ALBEDO}`;
    // 路面 ribbon：5 列分段线性逼近排水拱抛物线（crown，最大误差 <1cm），
    // dynY 与 surface.ts 的 crownHeightAt 同源 ⇒ 车贴路面与渲染路面严格一致。
    // V94 · 列用共享 ROAD_COLUMNS（与 buildRoadSurfaceGeometry 单一真源，防渲染/物理脱钩）。
    // V95 · dynY 单源 ROAD_DYN_Y + 渲染直接调用 buildRoadSurfaceGeometry（一份几何两处用，
    //   改渲染 dynY/列 y 即红）—— 不存在可独立修改的渲染 dynY（S7 单源）。
    const roadGeo = buildRoadSurfaceGeometry();
    // V25 路面色调变化（road surface variation）：真实纽北路面色调/粗糙度不尽相同
    // （有的光滑有的粗糙），用**顶点色**大尺度明暗 patch + 环间小噪点，读作路面新旧/
    // 粗糙度差异。色 × map ⇒ 明暗 patch 乘既有路面纹理（不动 V2 烘焙的中线/边线，只乘
    // 明度）。零新增 mesh/材质/DC/纹理（只加 color attribute 到既有路面网格 + roadMat.
    // vertexColors）。
    // 铁律：
    //  - 独立种子 0x5a5a5a（makeLcg 确定性），不扰既有 rnd/RND 序列；
    //  - 每环 5 顶点同明度（同一横向断面），color count 必须 = position.count；
    //  - 明度 clamp 到 [0.88, 1.0]（patch 0.90..1.00 + 噪声 ±0.02 ⇒ 无黑斑/过曝）。
    const roadPos = roadGeo.getAttribute('position');
    const roadVCount = roadPos.count;
    const roadRingCount = roadVCount / 5; // 5 列（crown 逼近，x=±7/±3.5/0）⇒ 环数 = 顶点数 / 5
    const roadRandom = makeLcg(0x5a5a5a);
    const roadStep = track.length / (roadRingCount - 1); // 环间实际弧长（≈4m）
    const roadCol = new Float32Array(roadVCount * 3);
    let roadBrightness = 0.9 + roadRandom() * 0.1; // patch 基明度（0.90..1.00）
    let roadPatchLeft = 150 + roadRandom() * 250; // 当前 patch 剩余长度（m，150..400）
    for (let r = 0; r < roadRingCount; r++) {
      // 环间小噪点 ±0.02（读作沥青颗粒/打磨差异），与 patch 基明度叠加
      const noise = (roadRandom() * 2 - 1) * 0.02;
      const b = Math.min(1, Math.max(0.88, roadBrightness + noise));
      for (let c = 0; c < 5; c++) {
        const vi = r * 5 + c;
        roadCol[vi * 3] = b;
        roadCol[vi * 3 + 1] = b;
        roadCol[vi * 3 + 2] = b;
      }
      roadPatchLeft -= roadStep;
      if (roadPatchLeft <= 0) {
        // 换新 patch：新基明度 + 新 patch 长度（150..400m）
        roadBrightness = 0.9 + roadRandom() * 0.1;
        roadPatchLeft = 150 + roadRandom() * 250;
      }
    }
    roadGeo.setAttribute('color', new THREE.BufferAttribute(roadCol, 3));
    // R4 · 分块（约 1.3km/块）⇒ 视锥剔除生效：只画相机前后 1–2 块，其余 20.8km 整圈不再恒提交
    const roadChunks = splitRibbonByRings(roadGeo, 5, ribbonChunkRings(4));
    addRibbonChunkMeshes(this.group, roadChunks, this.materials[0], 'road-surface', true, this.geometries);

    /* ── Karussell 混凝土内板带（V43，AC 式拟真；R3 收窄为内板）────────────────
     * 真实纽北 Karussell 是**左内侧混凝土板**（gut 30°，浅灰、板缝横向每 3-4m）+ **外侧沥青**
     * （flacher und asphaltiert，nring.info: remains flat）—— 两段断面，不是整条混凝土。
     * 在 Karussell 满坡段（s∈[KARUSSELL_S-75, +75]）只给内板带 x∈[-7, KARUSSELL_SLAB_EDGE]
     * （5.2 m）叠一条独立混凝土带（buildRangeRibbon，+0.015m 抬升 + polygonOffset 防 z-fight），
     * 读作「内板混凝土、外沥青」；u 按 14 m 参考宽映射（u∈[0, KARR_SLAB_U1]）保板缝密度。
     * 与 surface.gripAt 的「仅内板降 μ」同源（KARUSSELL_SLAB_EDGE 唯一真源）。
     * +1 DC / +1 小纹理 / ~150 tri，P0 可忽略。
     * ⚠ 用 KARUSSELL_S 权威值（真实几何曲率峰 11957；旧合成 20675 作废）。 */
    {
      const concTex = karussellConcreteTexture(anisotropy);
      this.textures.push(concTex);
      const concMat = new THREE.MeshStandardMaterial({
        map: concTex,
        roughness: 0.82,
        metalness: 0.0,
        envMapIntensity: 0.2,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });
      this.materials.push(concMat);
      /* V167 · 细节层挂载（零 tri / 零 DC / 不新增 mesh，只 +2 张 512² 纹理 ≈ +2.67MB 含 mip）。
       * ⚠ `concMat` **有 map** ⇒ `USE_MAP` 已定义 ⇒ 片元里有 `vMapUv` 可用（与 V166 岩石
       *   「无 map 只能用 vNormalMapUv」的情形不同，这里直接用 `vMapUv`）。
       * ⚠ 反照率走 shader 注入（`vMapUv * vec2(14/6, 8/6)`），法线走 `concMat.normalMap` 自带
       *   `repeat`（两者 uv 独立，互不覆盖）。
       * ── V168 · 改读**进程内单例**（不再各烘一份：70,200 枚颗粒直写 ≈5ms × 2 + 2 份 512² GPU 纹理）。
       * ── R13 · 混凝土用 `getKarussellBrickDetailTextures()`（含 0.25m 砖缝），沥青用
       *   `getAggregateDetailTextures()`（纯骨料、无砖缝）—— R12 共享单例导致方格铺满全沥青。
       * ⚠ 但**必须 clone 成自己的一对视图**再入台账，不能直接持有/ push 单例本身：
       *   单例是「**无所有者**」的进程内共享资源（与 `Landscape.getGroundDetailTextures()`
       *   同口径），任何实例的 `dispose()` 都不得销毁它。若把单例本体 push 进 `this.textures`，
       *   `Track.dispose()` 就会把它连同 GL 纹理一起释放（`roadNormal` clone 先释放 ⇒ 2→1，
       *   单例再释放 ⇒ 1→0 ⇒ `deleteTexture`）⇒ 下次重建要整份重传，且模块变量指向已销毁对象。
       *   `clone()` 共享 `TextureSource`（`Texture.copy`：`this.source = source.source`）
       *   ⇒ **同一份 GL 纹理、不重复上传**，各自只持自己的 `repeat`/`offset`（clone 的 repeat
       *   初值 = 单例的 (1,1)，故混凝土与沥青互不覆盖）。 */
      const concDetailShared = getKarussellBrickDetailTextures(anisotropy);
      const concDetail = {
        map: concDetailShared.map.clone(),
        normal: concDetailShared.normal.clone()
      };
      this.textures.push(concDetail.map, concDetail.normal); // 台账：dispose 统一释放（clone，非单例）
      concDetail.normal.repeat.set(CONC_DETAIL_REPEAT_U, CONC_DETAIL_REPEAT_V);
      concDetail.normal.needsUpdate = true;
      concMat.normalMap = concDetail.normal;
      concMat.normalScale = new THREE.Vector2(CONC_NORMAL_SCALE, CONC_NORMAL_SCALE);
      concMat.onBeforeCompile = (shader) => {
        shader.uniforms.concDetailMap = { value: concDetail.map };
        shader.uniforms.concDetailStrength = { value: CONC_DETAIL_ALBEDO };
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform sampler2D concDetailMap;\nuniform float concDetailStrength;'
          )
          // ⚠ `* 2.0` = 半刻度还原：NoColorSpace 下字节 128 采样 = 0.502，不是乘子 1.0。
          //   漏了它整片混凝土被乘 0.5（V164 草地层的原教训）。
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
  vec3 cDet = texture2D( concDetailMap, vMapUv * vec2( ${CONC_DETAIL_REPEAT_U.toFixed(4)}, ${CONC_DETAIL_REPEAT_V.toFixed(4)} ) ).rgb * 2.0;
  diffuseColor.rgb *= mix( vec3( 1.0 ), cDet, concDetailStrength );`
          );
      };
      // 显式 program 变体键（three 默认用 `onBeforeCompile.toString()`，这里把数值也编进去，
      // 改任一常量即换 program，避免旧变体被复用而参数不生效）。
      concMat.customProgramCacheKey = () =>
        `karussell-conc-detail-v1-${CONC_DETAIL_TILE}-${CONC_DETAIL_ALBEDO}-${CONC_NORMAL_SCALE}`;
      const KARR_S0 = KARUSSELL_S - 75;
      const KARR_S1 = KARUSSELL_S + 75;
      // R3：只铺**内板**（左内侧 x ∈ [-7, KARUSSELL_SLAB_EDGE] = 5.2 m），不再是整条 14 m。
      // 真实：内混凝土板（gut 30°）+ 外沥青（flacher）。u 按 14 m 参考宽度映射 ⇒ 板缝/骨料密度不变。
      const concGeo = buildRangeRibbon(
        KARR_S0,
        KARR_S1,
        [
          { x: -ROAD.halfWidth, y: 0.015, u: 0 },
          { x: KARUSSELL_SLAB_EDGE, y: 0.015, u: KARR_SLAB_U1 }
        ],
        4,
        8
      );
      this.geometries.push(concGeo);
      const conc = new THREE.Mesh(concGeo, concMat);
      conc.name = 'karussell-concrete';
      conc.receiveShadow = true;
      this.group.add(conc);
    }

    /* ── 白石路缘（|x| ∈ [7, 8.4]，真实凸起石条 KERB_LIP=**0.15**）────────────
     * ⚠ V136 订正：此处长期写作 `KERB_LIP=0.10`，与 `src/track/surface.ts:369` 的
     *   常量真值 **0.15**（`tests/road_detail.test.ts:67` 断言 0.15）不符（过期文本）。
     *   几何一直消费导入的常量 ⇒ 渲染值一直是 0.15，**只有注释是错的**，本行只改注释、不动数值。
     * V2 红白交替贴图（色已烘焙进 kerbTexture，材质色纯白）。
     * 剖面（与 track/surface.surfaceHeight 的 KERB_LIP 同源）：内缘起坡 0→KERB_LIP、
     * 平台、外缘落坡 KERB_LIP→−0.02（接土路肩内缘）—— 压上「顶一下」读作真石条。
     * DoubleSide：侧面（内外立面）从任何角度可见。 */
    const kerbTex = kerbTexture(anisotropy);
    this.textures.push(kerbTex);
    // V99 · 法线通道已移除（见 road 材质注释）；保留 albedo。
    const kerbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.8,
      map: kerbTex,
      side: THREE.DoubleSide
    });
    this.materials.push(kerbMat);
    // 左右路缘：4 列剖面（内缘底→内缘顶→外缘顶→外缘底），u 沿宽向 0→1。
    // V117 · 内缘竖直墙改**斜面**：原列 x=±7 → ±7.5（顶），物理 `surface.ts:474-476` 的
    //   kerb 过渡是 7→7.5 smoothstep，而几何原本是「±7 处 0→0.15 的零宽竖直墙」⇒ 几何/物理
    //   差 150mm（压内侧时车会悬在墙外、轮下无面）。改后斜面 0.5m 与物理区对齐，偏差 14.43mm。
    //   ⚠ 只改 x，不改 y/u/列数/vScale ⇒ `kerbTexture()` 画布与 7 张 md5 字节锁**逐字节不变**
    //     （uv = (col.u, s/2)，u 仍是 0/0.34/0.67/1）；外缘 8.4 不动（shoulderSurfaceY 起点 8.4）。
    //   顶面由 1.4m 收窄到 0.84m + 外缘 0.06m 倒角 —— 真实 kerb 就是「斜面 + 窄顶面」。
    const kerbColsL: Column[] = [
      { x: -7, y: 0, u: 0 },
      { x: -7.5, y: KERB_LIP, u: 0.34 },
      { x: -8.34, y: KERB_LIP, u: 0.67 },
      { x: -8.4, y: -0.02, u: 1 }
    ];
    const kerbColsR: Column[] = [
      { x: 7, y: 0, u: 0 },
      { x: 7.5, y: KERB_LIP, u: 0.34 },
      { x: 8.34, y: KERB_LIP, u: 0.67 },
      { x: 8.4, y: -0.02, u: 1 }
    ];
    // R4 · 左右路缘各自分块后按块合并（同块左右成对渲染），视锥剔除生效
    const kerbChunkR = ribbonChunkRings(4);
    const kerbL = splitRibbonByRings(buildRibbon(kerbColsL, 4, 2), 4, kerbChunkR);
    const kerbR = splitRibbonByRings(buildRibbon(kerbColsR, 4, 2), 4, kerbChunkR);
    const kerbChunks = kerbL.map((g, i) => (kerbR[i] ? mergeSafe([g, kerbR[i]]) : g));
    addRibbonChunkMeshes(this.group, kerbChunks, kerbMat, 'kerb', true, this.geometries);

    /* ── 土路肩（|x| ∈ [8.4, 11.6]，向外压低 0.35）──────────────────────
     * V75 细节化（用户指令「路肩细节化」）：`shoulderTexture` 取代近白噪点
     * 旧版近白噪点贴图（已删），色已 bake 进贴图 ⇒ 材质色改纯白（避免二次压色）。
     * UV 世界尺度：u 0..1 = 实宽 3.2m（160px/m）、v = s/4（128px/m）⇒ 颗粒尺度真实
     * （旧版 vScale=6 + 横向 1 循环 ⇒ 噪点被拉成 6m 长条，是「没细节」的直接原因）。
     * 左路肩 u 反向（1→0）使「路面侧 / 护栏侧」色带与右路肩一致（仅 UV，零拓扑变化）。
     * 同 2 列拓扑 ⇒ tri/DC Δ=0。 */
    const soil = shoulderTexture(anisotropy);
    soil.repeat.set(1, 1);
    this.textures.push(soil);
    // V99 · 法线通道已移除（见 road 材质注释）；保留 albedo。
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: soil,
      roughness: 0.92,
      metalness: 0.02
    });
    this.materials.push(shoulderMat);
    // R4 · 左右土路肩分块后按块合并
    const shChunkR = ribbonChunkRings(4);
    const shoulderL = splitRibbonByRings(
      buildRibbon(strip(-SHOULDER_OUTER, SHOULDER_Y_OUTER, -8.4, -0.02, 1, 0), 4, 4),
      2,
      shChunkR
    );
    const shoulderR = splitRibbonByRings(
      buildRibbon(strip(8.4, -0.02, SHOULDER_OUTER, SHOULDER_Y_OUTER), 4, 4),
      2,
      shChunkR
    );
    const shoulderChunks = shoulderL.map((g, i) => (shoulderR[i] ? mergeSafe([g, shoulderR[i]]) : g));
    addRibbonChunkMeshes(this.group, shoulderChunks, shoulderMat, 'shoulder', true, this.geometries);

    /* ── 护栏（横梁 ribbon + 立柱 InstancedMesh）────────────────────────
     * 横梁：x=±11.2 的**双梁**竖直薄带 —— 下梁 y 0.43~0.53、上梁 y 0.73~0.83
     *   （各 0.10 厚，中心 0.48 / 0.78），DoubleSide 单面片，合并成 1 个 mesh（1 DC）。
     * 立柱：每 **5m** 一根，坐落在土路肩（11.2 处 ≈ −0.31）上、顶端探到上梁上沿 ——
     *   箱体 0.16×1.32×0.16，底沿可见路肩表面（shoulderY 剖面）固定埋入 0.15m、
     *   顶探出上梁（上下梁 0.43~0.83 均被立柱贯穿搭接）。立柱竖直（绕 Y），中心取
     *   路肩表面 +（半高 0.66 − 埋深 0.15），斜坡上不再随 f.up 漂移 ⇒ 不悬空/不深插。 */
    const railMat = new THREE.MeshStandardMaterial({
      color: RAIL_GREY,
      roughness: 0.55,
      metalness: 0.65,
      side: THREE.DoubleSide
    });
    this.materials.push(railMat);
    /* V75 护栏梁细节化（用户指令「栏杆细节化」）：`armcoTexture` 提供波纹板压筋 +
     * 氧化/划痕/螺栓孔 + 下缘泥土污染带。⚠ 朝向：`buildRibbon` 的 uv = (col.u, s/vScale)
     * ⇒ **u = 梁高（0..1）、v = 弧长（s/4）**，贴图按此 bake（横向 u = 梁高）。
     * 立柱**不**用此材质（InstancedMesh 共享材质会一起变、且 Box UV 不合理）——
     * 保持原 `railMat` 给立柱，新建 `beamMat` 只给梁 ⇒ 梁 1 DC / 立柱 1 DC 不变。 */
    const beamMat = new THREE.MeshStandardMaterial({
      // V114 · 护栏梁「读作纯白细线」修复（真机 `.qa/nr/v114/z_beam_zoom2.png`）。
      //   真因：albedo 不是白（`armcoTexture` 横向 7 个 stop 积分均值 = #8a8f96，与立柱
      //   `RAIL_GREY` 同色），亮是**掠射角镜面**：梁是 0.10m 高的竖直薄带，相机 2.5m 高
      //   看 20~30m 外入射角 ~87° ⇒ Schlick F→1、反射方向采样地平线亮天空；metalness 0.62
      //   让 F0 直接取 albedo（金属没有 0.04 介电底）⇒ 整条梁 = 天空色亮线。同一根梁在
      //   两种背景下两种读法：背景深草 +70（白线）/ 背景砾石肩 +30（灰带）。
      //   修复杠杆对比（真机同机位「每列峰值中位」口径，改前 135）：
      //     · 走镜面：metalness 0.62→0.30 + roughness 0.52→0.68 + envMapIntensity 0.35 ⇒ 104；
      //     · 走 albedo 乘子（**本处采用**）：`color` 0xffffff→0xb0b5bb（0.69×）⇒ 104。
      //   两条路等效（都是 −23%），选 albedo 是因为**一个数**、且不改 PBR 响应形状
      //   （镜面高光仍在，只是整体压到与立柱同灰 ⇒ 读作镀锌钢带而不是白线）。
      //   ⚠ 回退/微调杠杆 = 这一个 `color`（0xb0b5bb → 0xc2c7cd 更亮 / 0x9aa0a7 更暗）。
      //   ⚠ `armcoTexture` 与几何一个字节不动 ⇒ armco fixture md5 / D_v104 /
      //     `road_detail.test.ts:324` 的梁高 0.40 断言均不受影响。
      // R15 · 近景「上银下黑双色圆管」修复：R8 的两折面（±8.5°）+ 高 metalness 0.62 /
      //   低 roughness 0.52 使上斜面掠射反天光（亮度 115~139）、下斜面只吃环境光
      //   （8~50），接缝 117→8 硬切（真机 r15fix_armco_base.png / r15_rail_along.png）。
      //   折面深度 0.03→0.012（斜率 8.5°→3.4°）+ 材质改漫反射主导（roughness 0.66 /
      //   metalness 0.35）⇒ 上/下亮度比 3.5×→≈1.5×、接缝 <35，同时保留镀锌钢带灰色。
      color: 0xb0b5bb,
      map: armcoTexture(anisotropy),
      roughness: 0.66,
      metalness: 0.35,
      side: THREE.DoubleSide
    });
    // V99 · 法线通道已移除（见 road 材质注释）；保留 albedo。
    this.materials.push(beamMat);
    this.textures.push(beamMat.map as THREE.CanvasTexture);
    // 分段外移：梁横向 = ±guardrailLateral(s)（现代径流弯 14.5、急弯 11.2，cos² 过渡）。
    // 同拓扑（4 条 strip × 环 × 2 tri），只变横向位置 ⇒ tri 增量 ≈0。
    /* R8 · 梁 W 形折面剖面（0 tri / 0 DC）：原 4 条 strip 全在同一 lat ⇒ 0.43–0.83 读作一块
     *   竖直平板（法线一致，明暗均匀，近景仍像「一块灰板」）。现按 y 加横向偏移：两端
     *   0.43/0.83 贴柱（偏移 0，外轮廓/端头三角逐位不变），中间 0.63 向路内凸 0.03m
     *   （两侧斜面各 0.20m 高、斜率 ≈8.5°）⇒ 上/下斜面法线 y 分量 ±0.148，定向光下自带
     *   W 肋明暗；0.63 处上下两带同式 ⇒ 共享同一条折线无缝。物理 railInner=guardrailLateral
     *   −0.10 不动（凸点在 11.17，仍留 0.07 余量，车外缘 ≤11.10 不穿）。 */
    // R15 · 折面深度 0.03→0.012（近景双色管修复，见 beamMat 注释）：两折面斜率 8.5°→3.4°，
    //   上/下法线 y 分量 ±0.148→±0.060，明暗硬切减弱；凸点仍在 11.188（≤ 梁内缘 11.2，
    //   物理 railInner 仍按 guardrailLateral−0.10，车外缘 ≤11.10 余量不变）。
    const RAIL_W_BULGE = 0.012;
    const railWBulge = (y: number): number => {
      const t = 1 - Math.abs((y - 0.63) / 0.20);
      return -RAIL_W_BULGE * Math.min(1, Math.max(0, t)); // 负 = 向路内（|lat| 减小）
    };
    const railDynX = (s: number, col: Column): number =>
      Math.sign(col.x) * (guardrailLateral(s) + railWBulge(col.y)) - col.x;
    /* V120 · 梁的 y 与立柱同源（见 railSurfY）：dynY 返回**局部 cy 增量**，使 buildRibbon 的
     * `center + right·cx + up·cy` 落到 `railSurfY(s, cx) + col.y`。互逆式：
     *   cy = (目标世界 y − center.y − right.y·cx) / up.y − col.y
     * ⚠ cx 必须与 railDynX 同一表达式（= sign·guardrailLateral(s)），否则两处横向脱钩。
     * ⚠ 铁律#11：railSurfY 内部可能经 terrainHeight 再调 at() ⇒ 之后重新取回本环 s。 */
    const railDynY = (s: number, col: Column): number => {
      const cx = col.x + railDynX(s, col);
      const surf = railSurfY(s, cx);
      const f = track.at(s);
      return (surf + col.y - f.center.y - f.right.y * cx) / f.up.y - col.y;
    };
    // V117 · 梁由「两条 0.10m 细带 + 中间 0.20m 空档」改为**连续 0.40m 面**：
    //   真机近景（自由相机 `#cam=`，5~10m 侧视）梁读作「一根暗细线」，而真实 armco 是
    //   0.31m 高的连续 W 形钢板 ⇒ 细线 + 空档在近景完全不成立。
    //   y 只把内边界 0.53→0.63、0.73→0.63（两条 0.20m 带拼成 0.43~0.83 连续面），
    //   **外轮廓 0.43/0.83 逐位不变** ⇒ `road_detail.test.ts:316-331` 的 `a−b≈0.40`
    //   端头三角断言不受影响；tri/DC 不变（仍是 4 条 strip × 环 × 2 tri）。
    // ⚠ V120 订正：V117 当时把立柱下沉 0.31m 用的算式是「柱顶 surfY+0.86 vs 梁顶 0.83」
    //   —— 那是**跨基准减法**（柱以路肩表面为基准、梁以路中心为基准，两者差 0.3087m），
    //   实际柱顶比梁顶低 **0.2787m**，V117 的「只高 3cm」不成立。本版把梁也接到
    //   `railSurfY`（见 railDynY）⇒ 同源后柱顶 − 梁顶 = +0.03m、梁底距路肩 = 0.43m。
    // R4 · 护栏梁 4 条 strip 各自分块后按块合并（端头三角单独 1 个小 mesh，8 端共 24 tri）
    // R14 · 护栏贴图 UV 半幅映射：armcoTexture 按**整条 0.40m 梁**设计（u=0 底缘泥带、
    //   u=0.5 单行螺栓孔与压筋谷、u=0.32/0.68 压筋脊）。V117 把梁拼成上下两条 0.20m strip
    //   后四条仍用默认 u=0..1 ⇒ 每条各贴满整图，泥带出现在梁中 y=0.63、螺栓孔成双排
    //   y=0.53/0.73（4 孔/2m），真机 r14_track_armco_base.png / r13_kerb_fixed.png 可见。
    //   下两条取 u=0..0.5、上两条取 u=0.5..1 ⇒ 泥带只在底缘 y=0.43、孔单行落在 y=0.63
    //   接缝处（2 孔/2m 与贴图契约一致）；0 tri/0 DC，不动贴图与 fixture md5。
    const beamChunkR = ribbonChunkRings(4);
    const beamStrips = [
      splitRibbonByRings(buildRibbon(strip(-11.2, 0.43, -11.2, 0.63, 0, 0.5), 4, 4, true, railDynY, railDynX), 2, beamChunkR),
      splitRibbonByRings(buildRibbon(strip(11.2, 0.43, 11.2, 0.63, 0, 0.5), 4, 4, true, railDynY, railDynX), 2, beamChunkR),
      splitRibbonByRings(buildRibbon(strip(-11.2, 0.63, -11.2, 0.83, 0.5, 1), 4, 4, true, railDynY, railDynX), 2, beamChunkR),
      splitRibbonByRings(buildRibbon(strip(11.2, 0.63, 11.2, 0.83, 0.5, 1), 4, 4, true, railDynY, railDynX), 2, beamChunkR)
    ];
    const beamChunks: THREE.BufferGeometry[] = [];
    for (let i = 0; i < beamStrips[0].length; i++) {
      const parts = beamStrips.map((c) => c[i]).filter(Boolean);
      if (parts.length > 0) beamChunks.push(mergeSafe(parts));
    }
    addRibbonChunkMeshes(this.group, beamChunks, beamMat, 'guardrail-beam', true, this.geometries);
    // V85 · B2 现代径流弯护栏端头下压三角（8 端 × 3 tri = 24 tri，独立小 mesh，1 DC）
    const beamEndGeo = buildRailEndTriangles();
    this.geometries.push(beamEndGeo);
    const beamEnd = new THREE.Mesh(beamEndGeo, beamMat);
    beamEnd.name = 'guardrail-ends';
    beamEnd.receiveShadow = true;
    this.group.add(beamEnd);

    /* V133 · 立柱「栅栏感」修复（MEMORY 自 V116 登记的未决项）：真机 chase 机位 12× 目检，
     *   立柱在近段读作**一道接一道的栅栏立杆**（屏幕间距 ~22px ⇒ 4~5 根/100px），盖过横梁主体感。
     * 修法（**零 tri、零 DC，且 tri 反而大幅下降**）：
     *   ① 间距 5m → **10m**：`postCount = floor(L/10)*2`。⚠ 间距是**纯 s 向**量
     *      （`step = L/(postCount/2)`），与 railInnerAt / railLimitAt / wallHysteresis / railKeep
     *      等横向碰撞契约**完全无关** ⇒ 零物理影响（本条由 V117 注释先行确认，V133 沿用）。
     *      为什么取 10 而不是 8/7：反光片在 `s = 20k + 12`，10 | 20 ⇒ `(20k+12) mod 10 = 2` **恒为 2m**，
     *      永不与立柱（10 的整数倍）重合 ⇒ 不需要动反光片（8m 会让一半反光片压在立柱上 z-fighting）。
     *   ② 立柱截面 0.16 → **0.12m**（×0.75）：近段立杆更细。内缘 11.2−0.06 = 11.14 > 车走廊红线 11.100
     *      （余 4cm，比原 0.16 的 2cm 余量更安全）；远档交叉片同步 0.12 保持 LOD 一致。
     *   成本：立柱 8332 → 4166 根 ⇒ hi 档 12 tri/根 **99,984 → 49,992 tri（−49,992）**，1 DC 不变。
     *   未做：横梁加厚（W 形 +41,664 tri 且要改 railDynX 保深度，MEMORY 已否）。
     */
    const postGeo = new THREE.BoxGeometry(0.12, 1.32, 0.12);
    this.geometries.push(postGeo);
    const postCount = Math.floor(track.length / 10) * 2;
    const posts = new THREE.InstancedMesh(postGeo, railMat, postCount);
    posts.name = 'guardrail-posts';
    posts.castShadow = false;
    posts.receiveShadow = true;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const step = track.length / (postCount / 2);
    let idx = 0;
    /* P1-4 护栏立柱底座（audit1 P1-B：立柱无底座细节）：仅现代径流弯立柱收集底座矩阵。
     * 底座 0.24×0.06×0.24 箱体，绕 Y 同立柱 heading，中心 = 立柱地面点 + up*0.02（底微埋
     * 1cm、顶露 5cm，读作混凝土基座）。仅现代弯（al−0.12>11.115）收集 —— 急弯（11.2）
     * 0.24 底座内缘 11.08 < 11.100 穿模红线，0.16 宽底座与立柱同宽又不可辨；现代弯（14.5）
     * 内缘 14.38 > 13.006 车走廊 clip-free。独立 InstancedMesh（1 DC，共享 railMat）而非
     * 并入 postGeo —— 并入会令全部 8332 立柱 hi 档 +12 tri（+10 万 tri）爆预算。 */
    const baseMats: THREE.Matrix4[] = [];
    for (let i = 0; i < postCount / 2; i++) {
      const s = i * step;
      const f = track.at(s);
      const heading = Math.atan2(f.tangent.x, f.tangent.z);
      q.setFromAxisAngle(up, heading);
      // 分段外移：立柱横向 = ±guardrailLateral(s)（现代径流弯 14.5、急弯 11.2）。
      const railLat = guardrailLateral(s);
      for (const side of [-1, 1]) {
        // 立柱竖直（q 只绕 Y 旋转 ⇒ 局部 Y = 世界 Y），原中心沿 f.up 偏移 0.19 在斜坡处
        // 使立柱底随 f.up.y 波动 + f.up 横向分量漂移 ⇒ 插入路肩下草地或悬空。
        // 改为底贴可见路肩表面（shoulderY 剖面，与 buildRibbon 路肩 ribbon 同源），固定埋入：
        //   路肩表面 Y = center.y + right.y·(side·railLat) + up.y·shoulderY(|railLat|)
        //   立柱中心 Y = 表面Y + (半高 1.32/2 − 埋深 0.15)，横向不再叠加 f.up 漂移。
        //   现代径流弯立柱（|railLat|>11.6，砾石带外）改贴 terrainHeight（shoulderY 只到 11.6）。
        // R15 · 立柱后移 0.10m（POST_BACK_OFFSET）：旧柱心 = ±railLat ⇒ 柱内缘 11.14
        //   穿出梁面 11.188~11.20（近景立柱整根压在梁前，真机 r15_post_front.png /
        //   r15fix_armco_base.png）。后移后柱内缘 11.24 > 梁背 11.20，梁在前遮住柱身、
        //   只露柱顶 3cm。立柱纯视觉（碰撞用 railInnerAt/railLimitAt，与柱位无关）；
        //   railSurfY 在 11.6→13.0 连续过渡 ⇒ 后移不产生高度台阶；底座跟柱走。
        const POST_BACK_OFFSET = 0.10;
        const lat = side * (railLat + POST_BACK_OFFSET);
        // V120 · 与梁/反光片/横幅**同源**（railSurfY 即原式的抽函数，逐位等价）
        const surfY = railSurfY(s, lat);
        // V117 · 立柱下沉 0.31m（埋深 0.15→0.46）：真机近景里立柱**明显高出梁顶 0.34m**
        //   （柱顶 surfY+1.17 vs 梁顶 0.83），读作「栅栏桩」而非 armco 立柱。真实 armco 立柱
        //   顶与梁顶基本齐平（略高 3~5cm）。下沉后柱顶 = surfY+0.86，只比梁顶高 3cm。
        //   ⚠ 立柱间距是纯 s 向（step = L/(postCount/2)），与 railInnerAt / railLimitAt /
        //     REFLECTOR_LAT_OFFSET 等横向契约无关 ⇒ 零碰撞影响；远档交叉片沿用同一
        //     instanceMatrix（片高 1.32 与柱同），中心一起下移 ⇒ 近远档仍逐位对齐。
        p.set(
          f.center.x + f.right.x * lat,
          surfY + (0.66 - 0.46),
          f.center.z + f.right.z * lat
        );
        m.compose(p, q, one);
        posts.setMatrixAt(idx++, m);
        // P1-4 底座：clip-safe（内缘=al−0.12>11.115，同反光片 9mm 余量）才加，
        // 地面点 = 立柱表面 Y（surfY 已含 terrainHeight 现代弯分支），底座底微埋防浮。
        // R15 · 条件仍按 railLat 判定（= 原 al）：立柱外移后 al=railLat+0.10，若改用 al
        //   会把急弯（11.2）也纳入底座，底座实例集合/视觉变化；按 railLat 保持原契约
        //   （仅现代径流弯，且外移后底座内缘 11.18 > 11.10 红线更安全）。
        if (railLat - 0.12 > 11.115) {
          const bp = new THREE.Vector3(
            f.center.x + f.right.x * lat,
            surfY + 0.02,
            f.center.z + f.right.z * lat
          );
          baseMats.push(new THREE.Matrix4().compose(bp, q, one));
        }
      }
    }
    posts.instanceMatrix.needsUpdate = true;
    posts.computeBoundingSphere();
    // R7 · 护栏立柱按弧长分块（R4 只切了反光片/树/草，立柱整圈 4166 根 × 12 tri = 49,992 tri
    //   恒提交）。分块后每块（约 260 根）独立 bbox 剔除 + 独立 LOD（见下）⇒ 每帧仅相机
    //   前后 1–2 块提交。矩阵/位置逐位不变（纯分桶复制），零碰撞/几何影响。
    const postChunks = chunkInstancedByArc(posts, 1300);
    for (const sub of postChunks) this.group.add(sub);

    /* P1-3 护栏立柱远距 LOD：近距用 12-tri 箱体（hi），>300m 换 4-tri 交叉双面片（lo）。
     * 交叉双面片（2 垂直 quad × 2 tri）任意视角读作细立线，4 tri ≪ 12 tri；
     * railMat 为 DoubleSide，背面可见。交换在「屏幕 <4px」距离（300m）⇒ 无可见 pop。
     * 近距立柱细节（底座/螺栓）受 0.16m 立柱细度 + 11.100 车走廊红线限制 —— 任何可辨
     * 的加宽都侵入红线，故近距保持标准箱体（12 tri），详见报告。 */
    const farPostGeo = mergeSafe([
      // V133：宽度随近档 0.16 → 0.12（LOD 在 300m 换档时立柱屏幕宽度不跳变）
      new THREE.PlaneGeometry(0.12, 1.32),
      new THREE.PlaneGeometry(0.12, 1.32).rotateY(Math.PI / 2)
    ]);
    this.geometries.push(farPostGeo);
    for (const sub of postChunks) {
      const lod = new LodSplitter(sub, farPostGeo, 300, 360);
      // R7 · lo 包围球 = 分块时已算好的整块球（lo 实例 ⊂ 整块 ⇒ 保守正确），打开剔除
      //   ⇒ 背后/雾外块的 lo 也不再提交（LodSplitter 默认把它强制为 false）。
      if (sub.boundingSphere) lod.lo.boundingSphere = sub.boundingSphere.clone();
      lod.lo.frustumCulled = true;
      this.group.add(lod.lo);
    }

    /* P1-4 护栏立柱底座实例化（现代弯 clip-safe 立柱；见上方 baseMats 收集注释）。
     * 独立 InstancedMesh（1 DC / 共享 railMat，+1 DC），远距不换 LOD（底座 0.24m 在
     * >300m 屏占比 <1px 不可辨，frustumCulled 按包围球剔除）。成本：428 柱 × 12 tri
     * = 5136 tri（audit1 Track 331,730 + 5,136 = 336,866 < 34 万红线）。 */
    if (baseMats.length > 0) {
      const postBaseGeo = new THREE.BoxGeometry(0.24, 0.06, 0.24);
      this.geometries.push(postBaseGeo);
      const postBases = new THREE.InstancedMesh(postBaseGeo, railMat, baseMats.length);
      postBases.name = 'guardrail-post-bases';
      postBases.castShadow = false;
      postBases.receiveShadow = true;
      for (let i = 0; i < baseMats.length; i++) postBases.setMatrixAt(i, baseMats[i]);
      postBases.instanceMatrix.needsUpdate = true;
      postBases.computeBoundingSphere();
      /* R10 · 底座按弧长分块（立柱 R7 同款）：单 IM 包围球覆盖全环 ⇒ 视锥恒命中，
       *   428 柱 × 12 tri = 5,136 tri 每帧恒提交。分块后每块独立 bbox 剔除 ⇒ 每帧仅
       *   相机前后 1–2 块（~300–700 tri）。矩阵逐位不变（纯分桶复制）；底座 0.24m 在
       *   >300m 屏占比 <1px 不可辨 ⇒ 不加 LOD（与原裁决一致）。 */
      for (const sub of chunkInstancedByArc(postBases, 1300)) this.group.add(sub);
    }

    // V12 护栏反光片（纽北标志性白色反光条）：贴上梁内侧（y=0.78、x=±11.10、法线朝路心），
    // 每 20m 一侧、s 偏移 +12（避开立柱 s=0,5,10.. 的 z-fighting）。白色微反光（emissive 暗暖），
    // 玩家贴墙/黄昏可见。BoxGeometry 厚 0.05 沿 right（±X 法线）、长 0.16 沿 tangent。+1 DC/+1 材质。
    // P1-3 反光片几何增显（audit1 贴图不可辨，须几何）：高 0.1→0.13、长 0.16→0.22（Y/Z 只增，
    //   厚 0.05 沿 right 不变 ⇒ 内缘 11.115 车走廊红线不变，+0 tri 只增可见度）。
    // P1-4 反光片厚度增显（audit1 P1-B 贴图 A/B 不可辨，须几何厚度）：厚 0.05→0.07 沿 right，
    //   但**只能向外加厚**（内缘 ≤11.115 穿 11.100 红线）⇒ reflLat 偏移 −0.06→−0.05，内缘
    //   保持 11.15−0.035=11.115（9mm 余量不变）、外缘 11.185<11.2 不穿梁；+0 tri（已是 box
    //   只改尺寸，V78 A/B 贴图调参已证不可辨，几何厚度才是唯一可辨途径）。
    const reflGeo = new THREE.BoxGeometry(0.07, 0.13, 0.22);
    this.geometries.push(reflGeo);
    // V85 · B3 反光片微反光增强（用户指令「黄昏/夜视更亮」）：emissive 0x1c1a16 → 0x2c2a24，
    // 反光片在低光/黄昏自发光更明显（读作高反光陶瓷片）。+0 tri/+0 DC（只改材质参数）。
    const reflMat = new THREE.MeshStandardMaterial({
      color: 0xf6f4ec,
      roughness: 0.32,
      metalness: 0.25,
      emissive: 0x2c2a24
    });
    this.materials.push(reflMat);
    const reflPerSide = Math.floor(track.length / 20);
    const refl = new THREE.InstancedMesh(reflGeo, reflMat, reflPerSide * 2);
    refl.name = 'guardrail-reflectors';
    refl.castShadow = false;
    refl.receiveShadow = false;
    const rq = new THREE.Quaternion();
    let ridx = 0;
    for (let i = 0; i < reflPerSide; i++) {
      const s = i * 20 + 12;
      const f = track.at(s);
      const heading = Math.atan2(f.tangent.x, f.tangent.z);
      rq.setFromAxisAngle(up, heading);
      // 反光片贴上梁内侧（guardrailLateral − REFLECTOR_LAT_OFFSET），随护栏分段外移（现代弯 14.5）。
      // R-BUG（可选）内缘侵入修复：原偏移 −0.1 ⇒ reflLat=11.1、Box 厚 0.05 ⇒ 内缘
      // 11.075 < 车走廊红线 11.100（railLimit 9.907 + 车半宽 1.1932）→ 侵入 3.1cm。
      // P1-3 改 −0.06（厚 0.05）⇒ 内缘 11.14−0.025=11.115 > 11.100（余 9mm）。
      // P1-4 反光片加厚 0.05→0.07 但**只能向外加厚**（内缘 ≤11.115 穿红线）⇒ 偏移再收
      // 至 −0.05 ⇒ reflLat=11.15、内缘 11.15−0.035=11.115（9mm 余量不变）、外缘
      // 11.185<11.2 不穿梁；现代弯 reflLat=14.45、内缘 14.415 > 走廊 13.006（余 1.41m）。
      // V90 · −0.05 用 REFLECTOR_LAT_OFFSET 单一真源（guardrail.ts 导出，测试共用）。
      const reflLat = guardrailLateral(s) - REFLECTOR_LAT_OFFSET;
      for (const side of [-1, 1]) {
        // V120 · 反光片贴**上梁**（y=0.75 相对路肩表面，与梁同源）——
        //   梁降 0.31m 后若不同步，反光片会浮在梁顶上方 0.31m。
        // R15 · y 0.78→0.75：Box 高 0.13 ⇒ 顶 0.815 < 梁顶 0.83（旧 0.845 越梁顶 15mm，
        //   真机 r15_gravel_inner.png 反光片顶白块浮出梁上缘）；底 0.685 仍压在梁面内。
        const latR = side * reflLat;
        const lyR = (railSurfY(s, latR) + 0.75 - f.center.y - f.right.y * latR) / f.up.y;
        p.set(
          f.center.x + f.right.x * latR + f.up.x * lyR,
          f.center.y + f.right.y * latR + f.up.y * lyR,
          f.center.z + f.right.z * latR + f.up.z * lyR
        );
        m.compose(p, rq, one);
        refl.setMatrixAt(ridx++, m);
      }
    }
    // R4 · 反光片按弧长分块（17 块共享 geo/mat；每块 ~122 实例 ⇒ 视锥剔除省 ~60% tri）
    refl.instanceMatrix.needsUpdate = true;
    for (const sub of chunkInstancedByArc(refl, 1300)) this.group.add(sub);

    /* ── 起终线：2m 宽黑白条带 + 龙门架 ─────────────────────────────── */
    this.group.add(this.buildStartLine());
    this.group.add(this.buildGate());

    // V16 刹车痕迹（并入既有 group，1 InstancedMesh / 1 DC）
    this.buildBrakeMarks();

    // V26 赛车线（沿全赛道连续、随弯道横向移动的轮胎磨痕带，1 InstancedMesh / 1 DC）
    this.buildRacingLine();

    // V17 砾石缓冲带（弯道外侧路肩跑偏区，并入既有 group，1 合并 mesh / 1 DC）
    this.buildGravelRunoff(anisotropy);

    // V20 护栏广告横幅（护栏双梁上的赞助横幅，并入既有 group，1 合并 mesh / 1 DC）
    this.buildGuardrailBanners();

    // V21 弯道外侧设施（轮胎墙 + 旗语员岗亭，与 V16/V17/V20 同弯配套）
    this.buildCornerTireWalls();
    this.buildMarshalPosts();

    // V22 制动距离牌（弯道入口外侧 100/50/25m 提示牌，与 V16/V17/V20/V21 同弯配套）
    this.buildBrakeBoards();

    // V24 直道赞助广告挡墙（护栏后草地上的广告墙@长直道，1 合并 mesh / 1 DC）
    this.buildStraightHoardings();

    // V28 赛道赞助龙门架（横跨赛道的广告龙门架@近直段，北环满 2、南环 0-1）
    this.buildGantries();

    this.group.matrixAutoUpdate = false;
    this.group.updateMatrix();
    scene.add(this.group);
  }

  /**
   * 起终线条带（横跨 14m 路面，2m 宽，交替白石/深色格）+ 后方起跑格。
   * V2：把网格向后扩到相对起终线 s=-24..2（**并入既有 start-line mesh**，零新增 mesh/材质/DC）：
   *  - s=0..2：不透明黑白格起终带（贴图顶部区域）；
   *  - s=-24..0：**透明背景**上叠白色起跑格框（贴图底部区域）——透明底让石板路面
   *    从框间透出，避免一整块不透明色片贴在路上；只有格框与格带不透明。
   * R5：起终线落位官方 20.832 km T13 线（startLineS()，北环 20667.1；南环 0）。北环该线
   * 在 T13 右弯出口，线前 24m 起跑格跨弯（局部曲率 up to ~0.05 1/m ⇒ 24m 弦高 ~0.3m），
   * 格区从 3 环细分到每 2m 一环（13 环）逐环采样中心线帧贴弯，格带 s=0..2 仍单环。
   * 几何仍用 ribbon 逐环按中心线帧构造（赛道带横倾/坡度，基向量手推易错），
   * 绕序与路面同源必朝上。
   */
  private buildStartLine(): THREE.Object3D {
    const track = getTrack();
    const lineS = startLineS();
    // 画布：顶 0..40px = 起终格带（不透明），底 40..128px = 起跑格区（透明底 + 白框）
    const W = 512;
    const H = 128;
    const BAND_H = 40; // 格带高度（px）
    const GRID_LEN = 24; // 起跑格沿弧长长度（s=-24..0）
    const gridV = (H - BAND_H) / H; // 格带与格区分界处的 v（flipY）
    const [canvas, ctx] = makeCanvas(W, H);

    // 起终格带：24 格 × 2 行 交替白石/深色
    const cells = 24;
    const cw = W / cells;
    const rowH = BAND_H / 2;
    for (let i = 0; i < cells; i++) {
      for (let row = 0; row < 2; row++) {
        const dark = (i + row) % 2 === 0;
        ctx.fillStyle = dark ? '#2b2a28' : '#e5dcd9';
        ctx.fillRect(i * cw, row * rowH, cw, rowH);
      }
    }

    // 起跑格：10 个白色格框，左右交错（格带后方，透明底）
    const HALF = 7;
    for (let i = 0; i < 10; i++) {
      const sC = -22 + i * 2.2; // s 从 -22 到 -2.2
      const side = i % 2 === 0 ? 1 : -1;
      const xC = side * 3.2;
      const px = ((xC + HALF) / 14) * W;
      const py = BAND_H + ((-sC) / GRID_LEN) * (H - BAND_H); // s=-24→py=H(底)，s=0→py=BAND_H
      const halfPx = (2.2 / 14) * W * 0.5; // 框半宽（横向 2.2m）
      const halfPy = (2.6 / GRID_LEN) * (H - BAND_H) * 0.5; // 框半长（纵向 2.6m）
      ctx.strokeStyle = 'rgba(240,238,232,0.92)';
      ctx.lineWidth = 2;
      ctx.strokeRect(px - halfPx, py - halfPy, halfPx * 2, halfPy * 2);
      ctx.fillStyle = 'rgba(240,238,232,0.10)';
      ctx.fillRect(px - halfPx, py - halfPy, halfPx * 2, halfPy * 2);
    }

    const tex = canvasTexture(canvas);
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.85,
      metalness: 0.03,
      transparent: true // 格区透明底让路面透出；格带/格框不透明
    });
    this.materials.push(mat);

    const LIFT = 0.012;
    // R-BUG3：起终线原为跨 ±7m 平面（2 列 x=±7），只抬 up*0.012，未加路面拱度
    // （center 处 road crown=0.12）⇒ 线中心在 up*0.012 低于路面 0.108m ⇒ 中线被路面
    // 盖住，只两端（|x|→7，crown→0）可见。现改 5 列（x=±7/±3.5/0）逐列按
    // `crownHeightAt(s,x)+LIFT` 抬升（与 buildRoad ribbon 5 列同源逼近），中线抬
    // 0.132m 恒在路面之上。UV u 随列 0..1 线性（纹理横向仍满幅，不拉伸）。Karussell
    // 区 crownFade=0 ⇒ crownHeightAt=0，恢复原 0.012 抬升，无异常。
    // 环（相对起终线）：格区每 2m 一环（s=-24,-22,…,0 共 13 环）+ 格带顶 s=2 → 14 环
    // × 五列（x=±7/±3.5/0）→ 70 顶点；每段 4 个四边形（13 段 = 104 tri，原 8 quad / 16 tri）
    const colsX = [-HALF, -HALF / 2, 0, HALF / 2, HALF];
    const rings: { s: number; v: number }[] = [];
    for (let ds = -GRID_LEN; ds <= 0; ds += 2) {
      rings.push({ s: ds, v: ((ds + GRID_LEN) / GRID_LEN) * gridV }); // 格区底 v=0 → 格带底 v=gridV
    }
    rings.push({ s: 2, v: 1 }); // 格带顶
    const nCols = colsX.length;
    const pos = new Float32Array(rings.length * nCols * 3);
    const uv = new Float32Array(rings.length * nCols * 2);
    for (let r = 0; r < rings.length; r++) {
      const sAbs = lineS + rings[r].s;
      const f = track.at(sAbs);
      for (let c = 0; c < nCols; c++) {
        const x = colsX[c];
        const lift = crownHeightAt(sAbs, x) + LIFT;
        const o = (r * nCols + c) * 3;
        pos[o] = f.center.x + f.right.x * x + f.up.x * lift;
        pos[o + 1] = f.center.y + f.right.y * x + f.up.y * lift;
        pos[o + 2] = f.center.z + f.right.z * x + f.up.z * lift;
        const t = (r * nCols + c) * 2;
        uv[t] = c / (nCols - 1);
        uv[t + 1] = rings[r].v;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // 环 r→r+1 的 4 个 quad（5 列，绕序与 buildRibbon 同源朝上）
    const index: number[] = [];
    for (let r = 0; r < rings.length - 1; r++) {
      for (let c = 0; c < nCols - 1; c++) {
        const l0 = r * nCols + c;
        const l1 = (r + 1) * nCols + c;
        const r0 = l0 + 1;
        const r1 = l1 + 1;
        index.push(l0, l1, r0, r0, l1, r1);
      }
    }
    geo.setIndex(index);
    geo.computeVertexNormals();
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'start-line';
    mesh.receiveShadow = true;
    return mesh;
  }

  /** 龙门架（跨 14m 路面：石柱 0.9m 见方 + 横梁 1.2m + 「GELLHORN」字牌）
   *  V15 穿模修复：立柱 ±7.45 → **±11.7**（0.9m 立柱内缘 11.25 > 护栏 11.2 > 走廊 11.100，
   *  立柱落在护栏外、车体够不到 ⇒ clip-free；横梁随之 16.6 → **23.4m**）。
   *  ⚠ 原 ±7.45 立柱落在路肩（7.4..10.1 可驶区）内，车贴护栏极限时会穿过立柱 —— V6 登记
   *  穿模遗留项，本轮闭合（与 V14 发车灯架 ±11.5 同置于护栏外）。 */
  private buildGate(): THREE.Object3D {
    const track = getTrack();
    const lineS = startLineS(); // R5：起终龙门架落位官方 T13 线（北环 20667.1；南环 0）
    const group = new THREE.Group();
    group.name = 'start-gate';

    const stoneMat = new THREE.MeshStandardMaterial({ color: STONE_GREY, roughness: 0.85 });
    this.materials.push(stoneMat);
    const pillarGeo = new THREE.BoxGeometry(0.9, 6.2, 0.9);
    const beamGeo = new THREE.BoxGeometry(23.4, 1.2, 0.9);
    this.geometries.push(pillarGeo, beamGeo);
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, stoneMat);
      pillar.position.set(side * 11.7, 3.1, 0);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      group.add(pillar);
    }
    const beam = new THREE.Mesh(beamGeo, stoneMat);
    beam.position.set(0, 5.9, 0);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);

    // 字牌：程序化 Canvas（不引外部资源），挂在横梁朝向来车的一面（局部 −Z）
    const signTex = textTexture(['GELLHORN'], '#1b1d20', '#f1dcae', 1024, 160);
    this.textures.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.7,
      metalness: 0.05,
      emissive: 0x1a1712,
      emissiveIntensity: 0.35
    });
    this.materials.push(signMat);
    const signGeo = new THREE.PlaneGeometry(7.6, 1.0);
    this.geometries.push(signGeo);
    const sign = new THREE.Mesh(signGeo, signMat);
    sign.position.set(0, 5.9, -0.47);
    sign.rotation.y = Math.PI; // 法线朝 −Z（来车方向）
    group.add(sign);

    const f = track.at(lineS);
    const center = track.toWorld(0, 0, lineS);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(f.right.x, f.right.y, f.right.z),
      new THREE.Vector3(f.up.x, f.up.y, f.up.z),
      new THREE.Vector3(f.tangent.x, f.tangent.y, f.tangent.z)
    );
    group.quaternion.setFromRotationMatrix(basis);
    group.position.set(center.x, center.y, center.z);
    // V62 龙门架立柱接地（audit-north 实锤：原立柱底对齐路面**中心平面** ⇒ 悬浮 0.389m）。
    // 立柱底贴 terrainHeight(0, ±11.7)（±11.7 在路肩外缘 11.6m 的土带，terrain 比 center 低）。
    // ⚠ at() 返回共享对象 —— 先拷贝 f 标量，再调 terrainHeight（其内部 getTrack().at(0)
    // 会覆盖 f 的 scratch），否则读到被覆盖的 right/up 得假 Δy。立柱 y 再 -0.05 埋入防浮。
    const gcy = f.center.y;
    const gry = f.right.y;
    const guy = f.up.y || 1;
    for (let pi = 0; pi < 2; pi++) {
      const side = pi === 0 ? -1 : 1;
      const terr = terrainHeight(lineS, side * 11.7);
      const dy = (terr - gcy - gry * side * 11.7) / guy;
      const pillar = group.children[pi] as THREE.Mesh;
      pillar.position.set(side * 11.7, 3.1 + dy - 0.05, 0);
    }
    return group;
  }

  /**
   * V16 刹车痕迹（brake marks）：弯道入口路面上的黑色双轮迹。
   *
   * 定位：复刻 Scenery.buildMarkers 的弯道 apex 选择（|curv|>0.006 候选、按 |curv|
   * 降序取前 8、间距 >700；北环 ≈6 / 南环 ≈4）。每个 apex 的刹车区 = [apex−45, apex]
   * （入弯减速区），沿区每 2.5m 放一小段四边形，左右两条轮迹 |lateral| = 0.8（车宽
   * 2.0m 轮距近似，居中）。
   *
   * 朝向/贴合：每块沿赛道局部系摆（makeBasis(right, up, tangent)），底面贴路面
   * （center + right*lateral + up*0.02），法线朝上（up）。尺寸：宽 0.28m（沿 right）
   * × 长 2.5m（沿 tangent，前后采样点衔接成连续轮迹）。已用 three 数值验证：
   *   normal·up = 1、宽 0.28 沿 right、长 2.5 沿 tangent、up 向厚度 0、det(makeBasis)=+1
   *   （非反射，PlaneGeometry.rotateX(−π/2) 把 XY 面翻到 XZ 面、法线 +Z→+Y）。
   *
   * 渐隐：instanceColor 灰度从入口 0.15（浓）到 apex 0.75（淡），线性衰减；材质
   * MeshBasicMaterial({color:0xffffff, transparent:true, opacity:0.55}) —— 深灰 ×
   * 透明度读作渐隐轮迹（instanceColor 独立生效：three 在 instancingColor 时自动
   * 定义 USE_COLOR，色乘 diffuseColor，无需 material.vertexColors）。
   *
   * 性能/合规：全部并入 1 个 InstancedMesh（1 DC / 1 材质 / 0 纹理）；PlaneGeometry
   * 每实例 2 tri（北环 6 弯 = 216 实例 / 432 tri，南环 4 弯 = 144 实例 / 288 tri）；
   * 不投影不接收阴影（castShadow/receiveShadow=false）；depthWrite=false 防贴路面闪烁；
   * |lateral|=0.8 ≤ 7（路面半宽）⇒ 无穿模。
   */
  private buildBrakeMarks(): void {
    const track = getTrack();
    // 弯道 apex 选择（与 Scenery.buildMarkers 同源）：收集 |curv|>0.006 候选，
    // 按 |curv| 降序取前 8、间距 >700（北环 ≈6 / 南环 ≈4）。
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);
    if (apexes.length === 0) return;

    // 每 apex 采样段数 = BRAKE_MARK_LEN / BRAKE_MARK_STEP（45/2.5 = 18 段，恰好铺满
    // [apex−45, apex]）。每段中心放一块四边形、段两侧各一条轮迹 ⇒ 每 apex 2×18 实例。
    const perApex = Math.floor(BRAKE_MARK_LEN / BRAKE_MARK_STEP);
    const total = apexes.length * perApex * 2;
    if (total === 0) return;

    // 基础四边形：PlaneGeometry 默认在 XY 面（法线 +Z），rotateX(−π/2) 翻到 XZ 面
    // （法线 +Y = up）。配合 makeBasis(right, up, tangent)：局部 X→right（宽 0.28）、
    // 局部 Z→tangent（长 2.5）、局部 Y→up（法线朝上）。
    const geo = new THREE.PlaneGeometry(BRAKE_MARK_WIDTH, BRAKE_MARK_STEP);
    geo.rotateX(-Math.PI / 2);
    this.geometries.push(geo);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false
    });
    this.materials.push(mat);

    const marks = new THREE.InstancedMesh(geo, mat, total);
    marks.name = 'brake-marks';
    marks.castShadow = false;
    marks.receiveShadow = false;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const rv = new THREE.Vector3();
    const uv = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    const col = new THREE.Color();
    let idx = 0;
    for (const apex of apexes) {
      for (let k = 0; k < perApex; k++) {
        // 段中心：apex−45 起、每 2.5m 一段（段 k 中心 = apex−45 + (k+0.5)*2.5）
        const sC = apex - BRAKE_MARK_LEN + (k + 0.5) * BRAKE_MARK_STEP;
        const f = track.at(sC);
        rv.set(f.right.x, f.right.y, f.right.z);
        uv.set(f.up.x, f.up.y, f.up.z);
        tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
        basis.makeBasis(rv, uv, tv);
        q.setFromRotationMatrix(basis);
        // 渐隐：t=0（入口最浓）→ t=1（apex 最淡），instanceColor 灰度 0.15 → 0.75
        const t = perApex > 1 ? k / (perApex - 1) : 0;
        const g = 0.15 + t * 0.6;
        col.setRGB(g, g, g);
        for (const side of [-1, 1]) {
          // R-BUG1：刹车痕原只抬 up*0.02，未加路面拱度（center 处 crown=0.12）⇒ 在
          // |lat|=0.8 处贴花世界 Y 比路面低 ~0.09m ⇒ 深度测试失败被路面吞没。
          // 现叠加 crownHeightAt(sC, lat)（与 buildRoad ribbon 同源），贴花沿 up 抬
          // crown+0.02，恒在路面之上。Karussell 区 crownFade=0 ⇒ crownHeightAt=0，
          // 恢复原 0.02 抬升，无异常。
          const lat = side * BRAKE_MARK_LATERAL;
          const lift = crownHeightAt(sC, lat) + BRAKE_MARK_LIFT;
          p.set(
            f.center.x + f.right.x * lat + f.up.x * lift,
            f.center.y + f.right.y * lat + f.up.y * lift,
            f.center.z + f.right.z * lat + f.up.z * lift
          );
          m.compose(p, q, one);
          marks.setMatrixAt(idx, m);
          marks.setColorAt(idx, col);
          idx++;
        }
      }
    }
    marks.instanceMatrix.needsUpdate = true;
    if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
    marks.computeBoundingSphere();
    this.group.add(marks);
  }

  /**
   * V26 赛车线（racing line）：沿全赛道连续、随弯道「外-内-外」横向移动的
   * 轮胎磨痕带。
   *
   * 偏移（核心，纯曲率驱动、确定性）：沿全弧长每 RACE_STEP=2.5m 采样，原始偏移
   *   off = -sign(curvature) * RACE_CUTIN * min(1, |curv|/RACE_CURV_FULL)
   * （curv>0 左弯曲率中心在 −right ⇒ 切入弯内取负；curv<0 右弯取正），死区
   * |curv|<RACE_CURV_DEAD 内 off=0 压制直道曲率噪声的符号抖动；再环绕移动平均
   * （窗口 RACE_SMOOTH_WIN=9 样本 ≈22.5m、RACE_SMOOTH_PASS=3 遍，i=0 与 i=N-1
   * 相邻——闭环赛道）平滑成连续赛车线。
   *
   * 实例：每样本线中心 lateral=off[i]，两条带 at off[i]±RACE_BAND_OFF（±0.8m，
   * 与 V16 轮距一致），各放一块宽 RACE_BAND_W=0.28 × 长 RACE_STEP=2.5 的四边形
   * （PlaneGeometry.rotateX(−π/2) 法线 +Y，makeBasis(right, up, tangent) 局部 X→right
   * 宽、局部 Z→tangent 长、局部 Y→up 法线朝上），前后采样点衔接成连续磨痕带；
   * 抬升 RACE_LIFT=0.02 防 z-fighting。
   *
   * 走向：线中心 max|off|=2.6（满曲率）+ 带外缘 0.8+0.21=3.61 < 7（路面半宽）
   * （V48 加宽后满曲率带半宽 0.28×1.5/2=0.21）⇒ 赛车线始终在路面内，零穿模。
   *
   * 性能/合规：全部并入 1 个 InstancedMesh（1 DC / 1 材质 / **1 张 128×512 alphaMap**
   * —— V114 起材质改受光 + 软边遮罩，纹理从 0 变 1，DC/tri 不变）；
   * PlaneGeometry 每实例 2 tri（北环 8332 采样 = 16664 实例 / 33328 tri，
   * 南环 3098 采样 = 6196 实例 / 12392 tri）；**receiveShadow = true**（V114：受光材质
   * 必须与路面同口径，否则在投影区里亮成两条带）、castShadow=false；
   * depthWrite=false 防贴路面闪烁；
   * instanceColor 语义（V114 改）：路面 albedo 乘子 —— 直道 1.0（与路面同色 ⇒ 不可见）、
   * 满切入 0.5625、弯心 0.1875（深橡胶压痕）；由 `raceLineShade()` 归一化而来。
   */
  private buildRacingLine(): void {
    const track = getTrack();
    const L = track.length;
    const N = Math.floor(L / RACE_STEP);
    if (N < 2) return;

    // 1) 原始偏移：弯道切入弯内（curv>0 左弯曲率中心在 −right ⇒ offset 取负；
    //    curv<0 右弯取正），死区 |curv|<RACE_CURV_DEAD 内 off=0。⚠ at() 返回复用
    //    对象，这里只读 .curvature（number 拷贝），读完即用不跨循环保存 at() 结果。
    const raw = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const c = track.at(i * RACE_STEP).curvature;
      const ac = Math.abs(c);
      let off = 0;
      if (ac >= RACE_CURV_DEAD) {
        const k = Math.min(1, ac / RACE_CURV_FULL);
        off = (c > 0 ? -1 : 1) * RACE_CUTIN * k; // = -sign(c)*CUTIN*k
      }
      raw[i] = off;
    }

    // 1b) R4 · 预筛：直道（s≥RACE_SKIP_S，视觉不可见）不生成实例，只留弯道/过渡段
    let kept = 0;
    for (let i = 0; i < N; i++) {
      const ac = Math.abs(track.at(i * RACE_STEP).curvature);
      if (Math.min(1, raceLineShade(ac) / RACE_SHADE_STRAIGHT) < RACE_SKIP_S) kept++;
    }
    if (kept < 2) return;

    // 2) 环绕移动平均（i=0 与 i=N-1 相邻——闭环赛道），RACE_SMOOTH_PASS 遍
    let off: Float64Array = raw;
    const hw = Math.floor(RACE_SMOOTH_WIN / 2);
    for (let pass = 0; pass < RACE_SMOOTH_PASS; pass++) {
      const next = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let j = -hw; j <= hw; j++) {
          sum += off[(i + j + N) % N];
        }
        next[i] = sum / (2 * hw + 1);
      }
      off = next;
    }

    // 3) 每样本放两条带：线中心 lateral=off[i]，两条带 at off[i]±RACE_BAND_OFF
    const total = kept * 2;
    const geo = new THREE.PlaneGeometry(RACE_BAND_W, RACE_STEP);
    geo.rotateX(-Math.PI / 2);
    this.geometries.push(geo);

    const alphaTex = raceLineAlphaMap();
    this.textures.push(alphaTex);
    // V114 · 受光材质 + 软边 alphaMap（真因 ①③）：与路面同源受光 ⇒ 路面明暗变化时
    // 磨痕跟着变；alphaMap 消掉 1px 硬边与「完美平行」实心条。+0 tri / +0 DC。
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      envMapIntensity: 0.15, // 与 roadMat 同值（否则环境反射差会让贴花「浮」起来）
      transparent: true,
      opacity: RACE_OPACITY,
      alphaMap: alphaTex,
      depthWrite: false
    });
    this.materials.push(mat);

    const marks = new THREE.InstancedMesh(geo, mat, total);
    marks.name = 'racing-line';
    marks.castShadow = false;
    // V114 · receiveShadow **true**（原 false）：材质改受光后，树/建筑/车投影在路面上时
    // 若贴花不接阴影，它会在阴影区里亮成两条带（= 「胶带」在阴影下复发）。路面 receiveShadow
    // = true，贴花必须同口径。零 tri/DC 变化。
    marks.receiveShadow = true;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    // V48 变宽：弯道走线带加宽（沉积更多橡胶）。X 轴（局部 → right 宽向）缩放，
    // 与 instanceColor 加深（0.32→0.18）叠加 ⇒ 弯道读作更宽更浓的橡胶沉积带。
    const wide = new THREE.Vector3();
    const rv = new THREE.Vector3();
    const uv = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    const col = new THREE.Color();
    let idx = 0;
    for (let i = 0; i < N; i++) {
      const sC = i * RACE_STEP;
      const f = track.at(sC);
      // ⚠ at() 返回复用对象：center/right/up/tangent 必须在**下一次 at() 调用前**
      // 全部拷出到局部 Vector3，防被覆写（铁律#11）。
      const curv = f.curvature; // number 拷贝，读即用
      rv.set(f.right.x, f.right.y, f.right.z);
      uv.set(f.up.x, f.up.y, f.up.z);
      tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
      basis.makeBasis(rv, uv, tv);
      q.setFromRotationMatrix(basis);
      // 走线越弯越浓（直道 0.32、急弯 0.18），读作「走线橡胶」；V85 弯心再压深
      // （|curv|>0.006 段 → 最深 0.06），读作「弯道深色积碳线」。
      const ac = Math.abs(curv);
      const k = Math.min(1, ac / RACE_CURV_FULL);
      // V114 · instanceColor 语义从「绝对灰度」改为「路面 albedo 乘子」：
      //   s = raceLineShade/0.32 ⇒ 直道 s=1（×路面基色 = 与路面同色 ⇒ 视觉不可见）、
      //   满切入 s=0.5625、弯心 s=0.1875（深橡胶压痕）。原绝对灰度 0.32 让贴片比沥青
      //   亮 53 级（真机 86.8 vs 35），是「浅灰胶带」的第二条真因。
      const s = Math.min(1, raceLineShade(ac) / RACE_SHADE_STRAIGHT);
      if (s >= RACE_SKIP_S) continue; // R4 · 直道不可见样本跳过（kept 已在 1b 预筛同口径）
      col.copy(RACE_ALBEDO_BASE).multiplyScalar(s * RACE_ALBEDO_MATCH);
      // V48：弯道带宽 ×(1+0.5k)（满曲率 1.5×：0.28→0.42m，沉积更宽），直道 1×
      wide.set(1 + 0.5 * k, 1, 1);
      for (const side of [-1, 1]) {
        // R-BUG1：赛车线原只抬 up*0.02，未加路面拱度 ⇒ 在 |lat|∈[0.8,3.61] 处贴花
        // 世界 Y 比路面低 0.068~0.098m ⇒ 被路面吞没。现叠加 crownHeightAt(sC, lat)
        // （与 buildRoad ribbon 同源），贴花沿 up 抬 crown+0.02，恒在路面之上。
        // Karussell 区 crownFade=0 ⇒ crownHeightAt=0，恢复原 0.02 抬升，无异常。
        const lat = off[i] + side * RACE_BAND_OFF;
        const lift = crownHeightAt(sC, lat) + RACE_LIFT;
        p.set(
          f.center.x + f.right.x * lat + f.up.x * lift,
          f.center.y + f.right.y * lat + f.up.y * lift,
          f.center.z + f.right.z * lat + f.up.z * lift
        );
        m.compose(p, q, wide);
        marks.setMatrixAt(idx, m);
        marks.setColorAt(idx, col);
        idx++;
      }
    }
    marks.instanceMatrix.needsUpdate = true;
    if (marks.instanceColor) marks.instanceColor.needsUpdate = true;
    // R4 · 赛车线按弧长分块（直道样本已在 1b 跳过；分块后只提交相机前后几块，其余按包围球剔除）
    for (const sub of chunkInstancedByArc(marks, 1300)) this.group.add(sub);
  }

  /**
   * V17 砾石缓冲带（gravel runoff）：弯道**外侧**路肩上的砾石跑偏区。
   *
   * 定位：复用 V16 buildBrakeMarks 的 apex 选择（|curv|>0.006 候选、按 |curv| 降序
   * 取前 8、间距 >700；北环 ≈6 / 南环 ≈4），保证每个砾石带与同弯刹车痕配套。每弯
   * 外侧沿弧长 [apex−30, apex+50]（出口跑偏区）、每 4m 一条横向 quad（沿 right 从
   * |lateral| 8.6 到 11.1，宽 2.5m），相邻块弧长衔接成连续砾石带。
   *
   * 弯道外侧判定（铁律）：`curvature>0`（左弯）曲率中心在 −right（车朝 +Z、右=+right、
   * 左弯曲率中心在左=−right）⇒ 外侧在 **+right**；`curvature<0`（右弯）⇒ 外侧在 −right。
   * 即 `outside = curvature > 0 ? +1 : -1`（× right 方向）。
   *
   * 贴地：每个 quad 的 4 顶点**顶点级**取土路肩表面高（shoulderY(|lateral|) + 抬 3cm，
   * 同 buildRibbon 路肩列同源），避免跨路肩坡度时 quad 悬空/埋地。⚠ 不用
   * Landscape.terrainPoint 的高程：已数值验证 terrainPoint 在该带恒低 0.088~0.340m
   * （在土路肩 ribbon 之下），贴它会把砾石埋入土路肩不可见；横向用 f.right（含 bank）
   * 与土路肩 ribbon 完全同框，边缘无缝对齐。抬升沿 up（路肩表面法向）⇒ 薄片贴面。
   *
   * 绕序：横向列按**增大 signed lateral** 排序（col0<col1），索引与 buildRibbon 同源
   * `[l0,l1,r0,r0,l1,r1]` ⇒ 法线 = cross(切向, 右向) = up 朝上（左右弯一致）。
   *
   * 性能/合规：全部并入 1 个 BufferGeometry（1 DC / 1 材质 / 1 贴图），每 quad 2 tri
   * （北环 6 弯 = 120 quad / 240 tri，南环 4 弯 = 80 quad / 160 tri）；顶点色微抖
   * （0.85..1.0 灰度，makeLcg 确定性）读作砾石颗粒，V101 起基色 bake 进 gravelTexture
   * （≈0x8a8478）+ 三档粒径砾 + 赛车线车辙刮砾（材质色纯白，map 载色）；
   * castShadow=false / receiveShadow=true（贴地薄片，不投影）；|lateral| ∈ [8.6, 11.1]
   * 在路肩（8.4~11.6）内、护栏 11.2 内、无立柱/凸起 ⇒ 不构成新穿模（车可驶过，路肩跑偏区）。
   */
  private buildGravelRunoff(anisotropy: number): void {
    const track = getTrack();
    // 弯道 apex 选择（与 V16 buildBrakeMarks 同源，保证砾石带与刹车痕同弯配套）
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);
    if (apexes.length === 0) return;

    // 每弯外侧采样段数（80m / 4m = 20 段，恰好铺满 [apex−30, apex+50]）
    const segsPerApex = Math.floor((GRAVEL_END - GRAVEL_START) / GRAVEL_STEP);
    const totalSegs = apexes.length * segsPerApex;
    if (totalSegs === 0) return;

    // R4 · 横向 3 列（内缘 8.6 / 肩部折点 11.6 / 外缘）：旧式 2 列（8.6→13.5）直线跨过 11.6
    // 肩部折点 ⇒ 11.0 处砾石浮于肩面 6–10cm、12.0 处远高于物理 surfaceHeight（车在砾石里
    // 下陷约 10cm）。按物理剖面补 11.6 折点列后与 surfaceHeight 贴合（误差 ≤3cm，仅抬升量）。
    const posArr: number[] = [];
    const colArr: number[] = [];
    const uvArr: number[] = [];
    const index: number[] = [];
    const random = makeLcg(0x9a9a9a); // 顶点色微抖（确定性）
    let base = 0;
    const latColsFor = (outer: number): number[] =>
      outer > 11.6 ? [GRAVEL_INNER, 11.6, outer] : [GRAVEL_INNER, outer];

    for (const apex of apexes) {
      const fA = track.at(apex);
      // 弯道外侧符号：curvature>0（左弯）⇒ 外侧 +right；<0（右弯）⇒ −right
      const outside = fA.curvature > 0 ? 1 : -1;

      for (let k = 0; k < segsPerApex; k++) {
        const s0 = apex + GRAVEL_START + k * GRAVEL_STEP;
        const s1 = s0 + GRAVEL_STEP;
        const c0raw = latColsFor(gravelOuter(s0));
        const c1raw = latColsFor(gravelOuter(s1));
        // 过渡段两端列数可能不同（外缘跨 11.6）⇒ 统一成 3 列（2 列侧在 11.6 补折点列）
        const nCol = Math.max(c0raw.length, c1raw.length);
        const c0 = c0raw.length === nCol ? c0raw : [c0raw[0], 11.6, c0raw[1]];
        const c1 = c1raw.length === nCol ? c1raw : [c1raw[0], 11.6, c1raw[1]];
        base = posArr.length / 3;
        const ends: [number, number[]][] = [[s0, c0], [s1, c1]];
        for (const [si, lats] of ends) {
          const f = track.at(si);
          for (let ci = 0; ci < nCol; ci++) {
            const lat = outside * lats[ci];
            const al = Math.abs(lat);
            // 顶点 Y：|lat|≤11.6 贴土路肩（shoulderY，与路肩 ribbon 同源）；>11.6 贴 terrainHeight
            const hy =
              al <= 11.6
                ? shoulderY(al) + GRAVEL_LIFT
                : (terrainHeight(si, lat) + GRAVEL_LIFT - f.center.y - f.right.y * lat) / f.up.y;
            posArr.push(
              f.center.x + f.right.x * lat + f.up.x * hy,
              f.center.y + f.right.y * lat + f.up.y * hy,
              f.center.z + f.right.z * lat + f.up.z * hy
            );
            // 顶点色微抖：0.85..1.0 灰度（读作砾石颗粒）
            const g = 0.85 + random() * 0.15;
            colArr.push(g, g, g);
            // R14 · uv 按物理横向尺度：旧 u=ci/(nCol−1) 按列序归一化，导致 2 列段 102.4px/m、
            //   3 列段内 42.7px/m / 外 67.4px/m（1.6× 拉伸、11.6 折点处 2.4× 突变）。
            //   现 u=(|lat|−GRAVEL_INNER)/4，与 v=s/4 同为 256px/4m=64px/m 等比（贴图 4m 无缝）。
            uvArr.push((al - GRAVEL_INNER) / 4, si / 4);
          }
        }
        // 索引（横向列按**增大 signed lateral** 排序，绕序与 buildRibbon 同源朝上）：
        // s0 段顶点 = [base .. base+nCol-1]，s1 段 = [base+nCol .. base+2nCol-1]
        const s1Base = base + nCol;
        const asc = outside > 0; // outside>0：lats 本身递增；<0 时镜像取反序
        for (let ci = 0; ci < nCol - 1; ci++) {
          const ia = asc ? ci : nCol - 1 - ci;
          const ib = asc ? ci + 1 : nCol - 2 - ci;
          const a = base + ia;
          const b = base + ib;
          const a2 = s1Base + ia;
          const b2 = s1Base + ib;
          index.push(a, a2, b, b, a2, b2);
        }
      }
    }
    const pos = Float32Array.from(posArr);
    const col = Float32Array.from(colArr);
    const uv = Float32Array.from(uvArr);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // V101 · P1 砾石带贴图（Q2-1）：uv attribute（同拓扑，+0 tri）
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.geometries.push(geo);

    const mat = new THREE.MeshStandardMaterial({
      // V101 · P1 砾石带贴图（Q2-1）：基色已 bake 进 gravelTexture（≈0x8a8478），材质色改纯白
      // （与 shoulder/armco 同法：color=白 + map 载色），顶点色微抖继续乘 ⇒ 原基色观感保持。
      color: 0xffffff,
      map: gravelTexture(anisotropy),
      roughness: 0.95,
      metalness: 0.02,
      vertexColors: true
    });
    this.materials.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'gravel-runoff';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /**
   * V20 护栏广告横幅（guardrail banners）：贴在护栏双梁上的赞助横幅。
   *
   * 定位：
   *  - 起点直道 7 块（s=15/35/.../135 交替两侧，见 STRAIGHT_BANNERS）；
   *  - 每个弯道 apex 外侧护栏 1 块（s=apex+10 出口侧，外侧符号 = curvature>0 ? +1 : -1，
   *    与 V17 gravel 同源，保证横幅与同弯刹车痕/砾石配套）。
   * 弯道 apex 选择复用 buildBrakeMarks/buildGravelRunoff 逻辑（|curv|>0.006 候选、
   * 按 |curv| 降序取前 8、间距 >700；北环 6 / 南环 4）。
   *
   * 摆放：每块沿赛道局部系 makeBasis(right, up, tangent) 摆（长 4m 沿 tangent、
   * 高 0.5m 沿 up、厚 0.05m 沿 right），中心 = center + right*lateral + up*0.63
   * （覆盖双梁 0.43-0.83，读作"贴在护栏上的横幅"）。det(makeBasis)=+1 纯旋转，
   * 无反射（与 V16 brake marks 同源已数值验证）。
   *
   * 穿模（铁律）：|lateral| = 11.2、厚 0.05 ⇒ 内缘 11.175 > 11.100（护栏 11.2 +
   * 车半宽 1.006 走廊）clip-free；与 V12 反光片（lateral 11.10）横向错开 0.05m 净空
   * （反光片外缘 11.125 < 横幅内缘 11.175），起点直道反光片 s=12+20k 与横幅中心距
   * 3m（横幅半长 2 + 反光片半长 0.08 ⇒ 0.92m s 净空无重叠）；弯道最小中心距 2m ⇒
   * 仅 0.08m s 重叠但横向错开 0.05m，无 3D 相交。
   *
   * 朝向：横幅面朝赛道（法线朝 −right 侧即朝路心）；BoxGeometry 默认 UV 整幅映射
   * 到 ±X 面（长沿 u、高沿 v、flipY ⇒ 画布顶=横幅顶），两侧横幅文字左右可读性
   * 已用绕序核验（+right 侧 nx 面 u 沿 +tangent、−right 侧 px 面 u 沿 −tangent，
   * 均与驾驶员视向一致）。
   *
   * 性能/合规：全部并入 1 个 BufferGeometry（1 DC / 1 材质 / 1 纹理），每块 12 tri
   * （北环 13 块 = 156 tri / 南环 11 块 = 132 tri）；顶点色 0.88..1.0 明度微调区分块
   * （makeLcg 确定性）；castShadow=false / receiveShadow=false（与反光片同，
   * 贴护栏薄片不投影）。零外部资源。
   *
   * 已知微瑕疵：最紧弯（北环 apex 760 / 南环 apex 5280）横幅端部曲率半径小、
   * 弦矢高 > 横幅半厚 0.025 ⇒ 护栏梁在横幅最端 0.26m 内微凸出横幅面 ≈8mm
   * （读作护栏继续延伸过横幅，真实横幅均嵌于护栏、护栏边可见）；其余弯道 <0.8cm。
   */
  private buildGuardrailBanners(): void {
    const track = getTrack();
    // 弯道 apex 选择（与 buildBrakeMarks/buildGravelRunoff 同源，保证同弯配套）
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);

    // 摆放表：[s, lateral]（横幅贴护栏，横向 = guardrailLateral(s)，现代径流弯随护栏外移）
    // R5：起点直道横幅相对官方起终线（startLineS()）落位 —— 北环 T13 直道（20682..20802）
    const placements: [number, number][] = [];
    const lineS = startLineS();
    for (const [ds, side] of STRAIGHT_BANNERS) {
      const s = (lineS + ds) % track.length;
      placements.push([s, side * guardrailLateral(s)]);
    }
    for (const apex of apexes) {
      const f = track.at(apex);
      const outside = f.curvature > 0 ? 1 : -1;
      placements.push([apex + 10, outside * guardrailLateral(apex + 10)]);
    }
    if (placements.length === 0) return;

    const tex = bannerTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.72,
      metalness: 0.05,
      vertexColors: true // 顶点色乘贴图，微调各块明度
    });
    this.materials.push(mat);

    const random = makeLcg(0xb0b0b0); // 顶点色微抖（确定性）
    const panels: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    for (const [s, lateral] of placements) {
      const f = track.at(s);
      rv.set(f.right.x, f.right.y, f.right.z);
      uv3.set(f.up.x, f.up.y, f.up.z);
      tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
      basis.makeBasis(rv, uv3, tv);
      q.setFromRotationMatrix(basis);
      // V120 · 横幅贴双梁（BANNER_Y=0.63，覆盖 0.43~0.83）⇒ 与梁同源，否则浮起 0.31m
      const lyB = (railSurfY(s, lateral) + BANNER_Y - f.center.y - f.right.y * lateral) / f.up.y;
      p.set(
        f.center.x + f.right.x * lateral + f.up.x * lyB,
        f.center.y + f.right.y * lateral + f.up.y * lyB,
        f.center.z + f.right.z * lateral + f.up.z * lyB
      );
      const geo = new THREE.BoxGeometry(BANNER_THICK, BANNER_HEIGHT, BANNER_LEN);
      geo.applyMatrix4(m.compose(p, q, one));
      // 顶点色明度（0.88..1.0，区分各块避免全部雷同）
      const bright = 0.88 + random() * 0.12;
      const n = geo.getAttribute('position').count;
      const colArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colArr[i * 3] = bright;
        colArr[i * 3 + 1] = bright;
        colArr[i * 3 + 2] = bright;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      panels.push(geo);
    }
    const geo = mergeSafe(panels);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'guardrail-banners';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  /**
   * V21 弯道外侧轮胎墙（corner tire walls）：每弯 apex 外侧的堆叠轮胎缓冲墙。
   *
   * 定位：apex 选择与 buildGravelRunoff/buildGuardrailBanners 同源（|curv|>0.006 候选、
   * 按 |curv| 降序取前 8、间距 >700；北环 6 / 南环 4），外侧符号 = curvature>0 ? +1 : -1
   * （与 V17 gravel 同源），保证轮胎墙与同弯刹车痕/砾石/横幅配套。
   *
   * 摆放：每墙 6 列（沿 tangent，列距 0.62m，跨 apex±1.55m，含胎半径跨 ±1.87≈±1.9m）
   * × 3 行（沿 up 堆叠），中心 |lateral|=12.4（护栏 11.2 之外；轮胎内缘 12.4−0.32=12.08
   * > 11.100 车走廊 clip-free）。圆柱轴 = 局部 Y = up（轮胎平放堆叠）。
   *
   * 接地：逐列 terrainPoint(s_col, outside*12.4) 取地面点（|lateral|≤24 走廊起伏恒 0、
   * 平滑地面），第 k 行轮胎中心 = ground + up*(k*0.22+0.11)，即每列底胎正好坐地、
   * 墙随横倾（bank）微倾斜；跨墙 3 点采样差 = bank 坡度（北环最大 0.092m / 南环最大
   * 0.238m，见验证），逐列接地故不浮不陷。
   *
   * 性能/合规：1 个 InstancedMesh（1 DC / 1 材质 / 0 纹理），每胎 CylinderGeometry
   * (0.32,0.32,0.22,8) ≈ 32 tri（含上下盖）；北环 6×18=108 / 南环 4×18=72 实例；
   * instanceColor 列奇偶交替白 0xf0eee8/黑 0x1c1d20、每行轻微明度差（makeLcg 确定性）；
   * castShadow=false / receiveShadow=true。零外部资源。
   */
  private buildCornerTireWalls(): void {
    const track = getTrack();
    // 弯道 apex 选择（与 buildGravelRunoff 同源，保证同弯配套）
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);
    if (apexes.length === 0) return;

    const tireGeo = new THREE.CylinderGeometry(TIRE_RADIUS, TIRE_RADIUS, TIRE_HEIGHT, 8);
    this.geometries.push(tireGeo);
    // P3 胎面纹理：复用既有轮胎墙材质（加 map，禁新增独立系统）；灰度贴图乘 instanceColor
    const tireTex = tireTexture();
    this.textures.push(tireTex);
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, // instanceColor 提供本色
      map: tireTex, // P3 胎面沟槽（灰阶，乘 instanceColor）
      roughness: 0.85,
      metalness: 0.0
    });
    this.materials.push(tireMat);

    const total = apexes.length * TIRE_COLS * TIRE_ROWS;
    const tires = new THREE.InstancedMesh(tireGeo, tireMat, total);
    tires.name = 'corner-tire-walls';
    tires.castShadow = false;
    tires.receiveShadow = true;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const basis = new THREE.Matrix4();
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const ground = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const col = new THREE.Color();
    const random = makeLcg(0x5e5e5e); // 每行明度微差（确定性）
    let idx = 0;

    for (const apex of apexes) {
      const fA = track.at(apex);
      const outside = fA.curvature > 0 ? 1 : -1;
      // 现代径流弯设施同步外移（+guardrailShiftAt；轮胎墙护栏外 0.88m 间距保留）
      const tireLat = TIRE_LATERAL + guardrailShiftAt(apex);
      for (let c = 0; c < TIRE_COLS; c++) {
        const s = apex + (c - (TIRE_COLS - 1) / 2) * TIRE_COL_STEP;
        const f = track.at(s);
        terrainPoint(s, outside * tireLat, ground);
        rv.set(f.right.x, f.right.y, f.right.z);
        uv3.set(f.up.x, f.up.y, f.up.z);
        tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
        basis.makeBasis(rv, uv3, tv);
        q.setFromRotationMatrix(basis);
        // 列奇偶交替白/黑基色
        const base = c % 2 === 0 ? TIRE_WHITE : TIRE_BLACK;
        for (let row = 0; row < TIRE_ROWS; row++) {
          const lift = row * TIRE_HEIGHT + TIRE_HEIGHT / 2;
          pos.set(
            ground.x + f.up.x * lift,
            ground.y + f.up.y * lift,
            ground.z + f.up.z * lift
          );
          m.compose(pos, q, one);
          tires.setMatrixAt(idx, m);
          // 每行轻微明度差（确定性），基色乘 0.9..1.02
          const bright = 0.9 + random() * 0.12;
          col.setHex(base);
          col.r = Math.min(1, col.r * bright);
          col.g = Math.min(1, col.g * bright);
          col.b = Math.min(1, col.b * bright);
          tires.setColorAt(idx, col);
          idx++;
        }
      }
    }

    tires.instanceMatrix.needsUpdate = true;
    if (tires.instanceColor) tires.instanceColor.needsUpdate = true;
    tires.computeBoundingSphere();
    this.group.add(tires);
  }

  /**
   * V21 弯道外侧旗语员岗亭（marshal posts）：每弯 apex 外侧出口侧的旗语员岗亭。
   *
   * 定位：apex 选择与 buildCornerTireWalls/buildGravelRunoff 同源；s=apex+30（出口侧）、
   * |lateral|=14.5（岗亭内缘 14.5−0.8=13.7 > 11.100 车走廊 clip-free），外侧符号同源。
   *
   * 摆放：岗亭小盒 1.6(沿 right)×1.8(高)×1.6(沿 tangent)，底 = terrainPoint(s,
   * outside*14.5).y；顶加平屋顶盒 1.8×0.15×1.8（深色，四边各挑 0.1m）；旗杆圆柱
   * r=0.04 h=3m 6 段立岗亭旁（沿 right 向外偏 1.2m ⇒ 杆在 15.7，底贴地）；旗小盒
   * 0.02×0.5×0.9 挂杆顶（沿 tangent 伸出 0.9m，亮黄 0xd9b23a）。全部沿赛道局部系
   * makeBasis(right, up, tangent) 摆（det=+1 纯旋转无反射）。
   *
   * 接地：逐部件 terrainPoint 取地面点（岗亭 14.5 / 杆 15.7），|lateral|≤24 走廊起伏
   * 恒 0、平滑地面，沿 up 抬升 ⇒ 底贴地不浮不陷。
   *
   * 性能/合规：全部 mergeSafe 为 1 BufferGeometry（1 DC / 1 材质 / 0 纹理），各部件
   * 手动写顶点色（岗亭石色、屋顶深色、杆灰、旗亮黄）；每岗 60 tri（盒 12×2 + 杆 24
   * + 旗 12）；castShadow=false / receiveShadow=true。零外部资源。⚠ 不 import 私有
   * paintGeo，顶点色按 V20 L990-999 同法手写。
   */
  private buildMarshalPosts(): void {
    const track = getTrack();
    // 弯道 apex 选择（与 buildCornerTireWalls 同源）
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);
    if (apexes.length === 0) return;

    const parts: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const basis = new THREE.Matrix4();
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const ground = new THREE.Vector3();
    const pos = new THREE.Vector3();

    // 部件并入合并 mesh：applyMatrix4 后按部件色手写顶点色（V20 同法）
    const addPart = (geo: THREE.BufferGeometry, color: number): void => {
      geo.applyMatrix4(m);
      const n = geo.getAttribute('position').count;
      const c = new THREE.Color(color);
      const colArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colArr[i * 3] = c.r;
        colArr[i * 3 + 1] = c.g;
        colArr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      parts.push(geo);
    };

    for (const apex of apexes) {
      const fA = track.at(apex);
      const outside = fA.curvature > 0 ? 1 : -1;
      // 现代径流弯岗亭/旗杆同步外移（+guardrailShiftAt，护栏后间距保留）
      const marshalLat = MARSHAL_LATERAL + guardrailShiftAt(apex);
      const s = apex + MARSHAL_S_OFFSET;
      const f = track.at(s);
      terrainPoint(s, outside * marshalLat, ground);
      rv.set(f.right.x, f.right.y, f.right.z);
      uv3.set(f.up.x, f.up.y, f.up.z);
      tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
      basis.makeBasis(rv, uv3, tv);
      q.setFromRotationMatrix(basis);

      // 岗亭盒（1.6×1.8×1.6，底贴地，中心抬 0.9）
      pos.set(ground.x + f.up.x * 0.9, ground.y + f.up.y * 0.9, ground.z + f.up.z * 0.9);
      m.compose(pos, q, one);
      addPart(new THREE.BoxGeometry(1.6, 1.8, 1.6), MARSHAL_HUT_COLOR);

      // 平屋顶盒（1.8×0.15×1.8，座于 1.8 高，中心抬 1.875）
      pos.set(
        ground.x + f.up.x * 1.875,
        ground.y + f.up.y * 1.875,
        ground.z + f.up.z * 1.875
      );
      m.compose(pos, q, one);
      addPart(new THREE.BoxGeometry(1.8, 0.15, 1.8), MARSHAL_ROOF_COLOR);

      // 旗杆（沿 right 向外偏 1.2m ⇒ 杆在 marshalLat+1.2，底贴地，中心抬 1.5）
      const poleGnd = new THREE.Vector3();
      terrainPoint(s, outside * (marshalLat + MARSHAL_POLE_OFF), poleGnd);
      pos.set(
        poleGnd.x + f.up.x * 1.5,
        poleGnd.y + f.up.y * 1.5,
        poleGnd.z + f.up.z * 1.5
      );
      m.compose(pos, q, one);
      addPart(new THREE.CylinderGeometry(0.04, 0.04, 3, 6), MARSHAL_POLE_COLOR);

      // 旗（挂杆顶，沿 tangent 伸出 0.9m；中心抬 2.75、tangent 偏 0.45）
      pos.set(
        poleGnd.x + f.up.x * 2.75 + f.tangent.x * 0.45,
        poleGnd.y + f.up.y * 2.75 + f.tangent.y * 0.45,
        poleGnd.z + f.up.z * 2.75 + f.tangent.z * 0.45
      );
      m.compose(pos, q, one);
      addPart(new THREE.BoxGeometry(0.02, 0.5, 0.9), MARSHAL_FLAG_COLOR);
    }

    const geo = mergeSafe(parts);
    this.geometries.push(geo);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, // 顶点色提供本色
      roughness: 0.8,
      metalness: 0.05,
      vertexColors: true
    });
    this.materials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'corner-marshal-posts';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /**
   * V22 制动距离牌（braking distance boards）：每弯 apex 入口外侧的 100/50/25m
   * 接近提示牌。
   *
   * 定位：apex 选择与 buildGravelRunoff 同源（|curv|>0.006 候选、按 |curv| 降序
   * 取前 8、间距 >700；北环 6 / 南环 4），外侧符号 = curvature>0 ? +1 : -1
   * （与 V17 gravel 同源），保证制动牌与同弯刹车痕/砾石/横幅/轮胎墙配套。
   *
   * 摆放：每 apex 在入口侧 s=apex−100/−50/−25 各 1 块，板中心 |lateral|=12.8
   * （护栏 11.2 之外；板内缘 12.8−0.6=12.2 > 11.100 车走廊 clip-free）。板
   * BoxGeometry(1.2 沿 right, 0.8 沿 up, 0.06 沿 tangent)，沿 makeBasis(right, up,
   * tangent) 摆（det=+1 纯旋转无反射），中心 = terrainPoint(s, outside*12.8) +
   * up*(POST_H + H/2)（底坐立柱顶、立柱底贴地）。板下方 2 立柱（0.08×0.08×1.2 灰，
   * 沿 right ±0.4，立柱底贴地、顶接板底）。
   *
   * 贴图：1 张 384×128 三格 canvasTexture（左「100」、中「50」、右「25」，白底 +
   * 黑数字 + 黑细边框）。UV 重映射把 ±Z 面（pz=idx16-19、nz=idx20-23，前后两大面）
   * 的 u 从 [0,1] 映射到对应数字格（100→[0,1/3]、50→[1/3,2/3]、25→[2/3,1]）；
   * 已数值验证朝来车面（nz，−tangent）数字读正非镜像（nz 面 u=0 在局部 +X=+right、
   * 驾驶员 screen_right=−right ⇒ u=0 落屏幕左、u=1 落屏幕右，与贴图左→右一致）。
   * 板侧/顶/底缘（px/nx/py/ny，idx0-15）与立柱 UV 全部映射到数字格顶部白边
   * （v=0.85，纯白）⇒ 边缘白、灰柱×白贴图=干净灰柱。
   *
   * 性能/合规：全部 mergeSafe 为 1 BufferGeometry（1 DC / 1 材质 / 1 贴图）；每牌
   * 12 tri + 2 立柱×12 tri = 36 tri，3 牌/apex × 10 apex = 30 牌 ≈ 1080 tri；板顶点
   * 色白、立柱顶点色灰（手动写，V20 同法）；castShadow=false / receiveShadow=true；
   * 零外部资源。
   */
  private buildBrakeBoards(): void {
    const track = getTrack();
    // 弯道 apex 选择（与 buildGravelRunoff 同源，保证同弯配套）
    const apexes = selectApexes(getCurrentMode()).map((p) => p.s);
    if (apexes.length === 0) return;

    const tex = brakeBoardTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.6,
      metalness: 0.03,
      vertexColors: true // 板白 / 立柱灰，贴图提供数字
    });
    this.materials.push(mat);

    const parts: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const basis = new THREE.Matrix4();
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const ground = new THREE.Vector3();
    const pos = new THREE.Vector3();

    // 顶点色写（V20 同法）：色数组长度 = 顶点数
    const paintColor = (geo: THREE.BufferGeometry, color: number): void => {
      const n = geo.getAttribute('position').count;
      const c = new THREE.Color(color);
      const colArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colArr[i * 3] = c.r;
        colArr[i * 3 + 1] = c.g;
        colArr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    };

    // 数字格横向分带：100→[0,1/3]、50→[1/3,2/3]、25→[2/3,1]
    const cellSpan = 1 / 3;
    // 白边采样点（数字格顶部边框内、数字上方，纯白）：灰×白=灰柱 / 板缘纯白
    const WHITE_V = 0.85;

    for (const apex of apexes) {
      const fA = track.at(apex);
      const outside = fA.curvature > 0 ? 1 : -1;
      for (let k = 0; k < BRAKEBOARD_MARKERS.length; k++) {
        const marker = BRAKEBOARD_MARKERS[k];
        const s = apex - marker;
        const f = track.at(s);
        // 制动牌随局部护栏同步外移（guardrailShiftAt(s)，现代弯入口过渡渐变）
        const brakeLat = BRAKEBOARD_LATERAL + guardrailShiftAt(s);
        terrainPoint(s, outside * brakeLat, ground);
        rv.set(f.right.x, f.right.y, f.right.z);
        uv3.set(f.up.x, f.up.y, f.up.z);
        tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
        basis.makeBasis(rv, uv3, tv);
        q.setFromRotationMatrix(basis);

        const cellStart = k * cellSpan;
        const cellEnd = cellStart + cellSpan;

        // 板：中心 = ground + up*(POST_H + H/2)，底坐立柱顶
        pos.set(
          ground.x + f.up.x * (BRAKEBOARD_POST_H + BRAKEBOARD_H / 2),
          ground.y + f.up.y * (BRAKEBOARD_POST_H + BRAKEBOARD_H / 2),
          ground.z + f.up.z * (BRAKEBOARD_POST_H + BRAKEBOARD_H / 2)
        );
        const boardGeo = new THREE.BoxGeometry(BRAKEBOARD_W, BRAKEBOARD_H, BRAKEBOARD_T);
        // UV：±Z 面（pz=idx16-19、nz=idx20-23）u → 数字格；板缘（idx0-15）→ 白边
        const bUv = boardGeo.getAttribute('uv');
        for (let vi = 0; vi < 24; vi++) {
          if (vi >= 16) {
            const u = bUv.getX(vi);
            bUv.setX(vi, cellStart + u * (cellEnd - cellStart));
          } else {
            bUv.setXY(vi, cellStart + 0.5, WHITE_V);
          }
        }
        bUv.needsUpdate = true;
        m.compose(pos, q, one);
        boardGeo.applyMatrix4(m);
        paintColor(boardGeo, 0xffffff);
        parts.push(boardGeo);

        // 2 立柱（0.08×0.08×1.2 灰，沿 right ±0.4，底贴地、顶接板底）
        for (const off of [-BRAKEBOARD_POST_OFF, BRAKEBOARD_POST_OFF]) {
          const postGeo = new THREE.BoxGeometry(
            BRAKEBOARD_POST_T,
            BRAKEBOARD_POST_H,
            BRAKEBOARD_POST_T
          );
          const pUv = postGeo.getAttribute('uv');
          for (let vi = 0; vi < pUv.count; vi++) {
            pUv.setXY(vi, cellStart + 0.5, WHITE_V); // 白边采样 ⇒ 干净灰柱
          }
          pUv.needsUpdate = true;
          pos.set(
            ground.x + f.right.x * off + f.up.x * (BRAKEBOARD_POST_H / 2),
            ground.y + f.right.y * off + f.up.y * (BRAKEBOARD_POST_H / 2),
            ground.z + f.right.z * off + f.up.z * (BRAKEBOARD_POST_H / 2)
          );
          m.compose(pos, q, one);
          postGeo.applyMatrix4(m);
          paintColor(postGeo, BRAKEBOARD_POST_COLOR);
          parts.push(postGeo);
        }
      }
    }

    const geo = mergeSafe(parts);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'brake-boards';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /**
   * V24 直道检测：扫描 s（步 10m），找 |curvature| < HOARD_STRAIGHT_CURV 的连续
   * 跨度 ≥ HOARD_STRAIGHT_MIN_LEN 的段（直道），按跨度降序取最长 HOARD_STRAIGHT_MAX
   * 段。若无严格直道命中（如南环：|κ|<0.0004 最长连续仅 390m < 600m），兜底放宽
   * 阈值至 HOARD_FALLBACK_CURV 取最长近直段（≥ HOARD_FALLBACK_MIN_LEN）—— 替代规范
   * 字面 s=17000 兜底（其南环取模落 1506，位于弯道过渡区，若照字面会放弯上；北环
   * Döttinger Höhe 已由严格直道命中，兜底不触发，与规范意图一致）。
   */
  private findStraightSpans(L: number): [number, number][] {
    const track = getTrack();
    const collect = (thresh: number, minLen: number): { s0: number; s1: number }[] => {
      const runs: { s0: number; s1: number }[] = [];
      let runStart: number | null = null;
      for (let s = 0; s <= L; s += HOARD_SCAN_STEP) {
        const straight = Math.abs(track.at(s).curvature) < thresh;
        if (straight) {
          if (runStart === null) runStart = s;
        } else if (runStart !== null) {
          if (s - runStart >= minLen) runs.push({ s0: runStart, s1: s });
          runStart = null;
        }
      }
      // 闭合赛道：末段直道延伸至 s=L（=起点）也计入
      if (runStart !== null && L - runStart >= minLen) runs.push({ s0: runStart, s1: L });
      return runs;
    };

    let runs = collect(HOARD_STRAIGHT_CURV, HOARD_STRAIGHT_MIN_LEN);
    if (runs.length === 0) {
      const relaxed = collect(HOARD_FALLBACK_CURV, HOARD_FALLBACK_MIN_LEN);
      if (relaxed.length === 0) return [];
      runs = [relaxed.reduce((a, b) => (b.s1 - b.s0 > a.s1 - a.s0 ? b : a))];
    }
    runs.sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0));
    return runs.slice(0, HOARD_STRAIGHT_MAX).map((r) => [r.s0, r.s1]);
  }

  /**
   * V24 直道赞助广告挡墙（straight sponsor hoardings）：护栏后草地上的广告挡墙。
   *
   * 定位：findStraightSpans 取最长 2-3 段长直道（北环 Döttinger Höhe [16260,19310]
   * ≈3.05km + [13070,13710] ≈640m；南环无严格直道，兜底取 [5680,6330] 最长近直段）。
   * 每段沿两侧（±HOARD_LATERAL 交错：40m 步进交替两侧 ⇒ 每侧每 80m 一块）摆放。
   *
   * 摆放：每块沿赛道局部系 makeBasis(right, up, tangent) 摆（det=+1 纯旋转无反射），
   * 板 BoxGeometry(0.15 沿 right × 2.0 沿 up × 6.0 沿 tangent)，中心 = terrainPoint(s,
   * ±12.5) + up*1.0（板底贴地、中心抬 1.0）；板下两侧 2 立柱（0.1×0.1×2.0 灰，沿
   * tangent ±2.8、底贴地、与板同高）。terrainPoint 在 |lateral|=12.5 ≤ 24 ⇒ 起伏门控
   * 恒 0、平滑地面（仅 bank 近场跟随 + PROFILE 缓降 −0.39m），板底贴地不浮不陷。
   *
   * 穿模（铁律）：|lateral|=12.5、板厚 0.15 ⇒ 板内缘 12.5−0.075=12.425 > 11.100 车走廊
   * clip-free；立柱沿 tangent 不增 lateral ⇒ 内缘 12.5−0.05=12.45 > 11.100。与 V20 横幅
   * （11.2 贴护栏）、V21 轮胎墙（12.4 @弯道外侧）、里程牌（13.2，s=i*1000+30）均不同
   * lateral/s：挡墙在直道（V21 在弯道），与里程牌横向错开 0.7m 净空；直道内里程牌 s 与
   * 板 s 距离 <5m 时跳过该板（HOARD_KM_CLEAR），避免视觉叠读。
   *
   * 朝向：板面法线朝路心（±X 面，与 V20 同源）。BoxGeometry 默认 UV 整幅映射到 ±X 面
   * （长沿 u、高沿 v、flipY ⇒ 画布顶=板顶）。已数值验证（BoxGeometry UV 逐顶点 + 驾驶员
   * screen-right = view_dir × up）：+right 侧 nx 面 u 沿 +tangent、−right 侧 px 面 u 沿
   * −tangent，两例 screen-right 均 = +u 方向 ⇒ 文字在朝赛道面读正非镜像。
   *
   * 性能/合规：全部 mergeSafe 为 1 BufferGeometry（1 DC / 1 材质 / 1 贴图），每块
   * 12 tri（板）+ 2×12 tri（立柱）= 36 tri（北环 2 段 ≈35 块 ≈1260 tri）；板顶点色白、
   * 立柱顶点色灰（手动写，V20 同法）；castShadow=false / receiveShadow=true；零外部资源。
   */
  private buildStraightHoardings(): void {
    const track = getTrack();
    const L = track.length;

    // 直道检测（最长 2-3 段）
    const spans = this.findStraightSpans(L);
    if (spans.length === 0) return;

    // 里程牌 s 表（每 1000m 一根，相对官方起终线 s=lineS+i*1000+30，与 Scenery.buildMarkers 同源；R5 起）
    const kmSigns: number[] = [];
    const lineS = startLineS();
    for (let i = 0; i < Math.floor(L / 1000); i++) kmSigns.push((lineS + i * 1000 + 30) % L);

    // 摆放表：[s, signed lateral]，40m 步进两侧交错（每侧每 80m 一块）
    const placements: [number, number][] = [];
    for (const [s0, s1] of spans) {
      const len = s1 - s0;
      const usable = Math.max(0, len - 80); // 端部 40m 让位（不入弯）
      const count = Math.min(HOARD_MAX_PER_SEG, Math.floor(usable / HOARD_PITCH) + 1);
      const span = (count - 1) * HOARD_PITCH;
      const start = s0 + (len - span) / 2; // 居中摆放
      for (let k = 0; k < count; k++) {
        const s = start + k * HOARD_PITCH;
        // 里程牌让位：板 s 与里程牌 s 距离 <5m 则跳过（避免视觉叠读）
        if (kmSigns.some((ks) => Math.abs(s - ks) < HOARD_KM_CLEAR)) continue;
        placements.push([s, (k % 2 === 0 ? 1 : -1) * HOARD_LATERAL]);
      }
    }
    if (placements.length === 0) return;

    const tex = hoardingTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.72,
      metalness: 0.05,
      vertexColors: true // 板白 / 立柱灰，贴图提供赞助内容
    });
    this.materials.push(mat);

    const parts: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const basis = new THREE.Matrix4();
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const ground = new THREE.Vector3();
    const pos = new THREE.Vector3();

    // 顶点色写（V20 同法）：色数组长度 = 顶点数
    const paintColor = (geo: THREE.BufferGeometry, color: number): void => {
      const n = geo.getAttribute('position').count;
      const c = new THREE.Color(color);
      const colArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colArr[i * 3] = c.r;
        colArr[i * 3 + 1] = c.g;
        colArr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    };

    for (const [s, lateral] of placements) {
      const f = track.at(s);
      terrainPoint(s, lateral, ground);
      rv.set(f.right.x, f.right.y, f.right.z);
      uv3.set(f.up.x, f.up.y, f.up.z);
      tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
      basis.makeBasis(rv, uv3, tv);
      q.setFromRotationMatrix(basis);

      // 板：0.15(沿 right)×2.0(沿 up)×6.0(沿 tangent)，中心 = ground + up*1.0（板底贴地）
      pos.set(
        ground.x + f.up.x * (HOARD_HEIGHT / 2),
        ground.y + f.up.y * (HOARD_HEIGHT / 2),
        ground.z + f.up.z * (HOARD_HEIGHT / 2)
      );
      m.compose(pos, q, one);
      const boardGeo = new THREE.BoxGeometry(HOARD_THICK, HOARD_HEIGHT, HOARD_LEN);
      boardGeo.applyMatrix4(m);
      paintColor(boardGeo, 0xffffff);
      parts.push(boardGeo);

      // 2 立柱（0.1×0.1×2.0 灰，沿 tangent ±2.8，底贴地、与板同高）
      for (const off of [-HOARD_POST_OFF, HOARD_POST_OFF]) {
        const postGeo = new THREE.BoxGeometry(HOARD_POST_T, HOARD_POST_H, HOARD_POST_T);
        // 立柱 UV 采样贴图纯白预留区 ⇒ 灰×白=干净灰柱
        const pUv = postGeo.getAttribute('uv');
        for (let vi = 0; vi < pUv.count; vi++) {
          pUv.setXY(vi, HOARD_POST_UV[0], HOARD_POST_UV[1]);
        }
        pUv.needsUpdate = true;
        pos.set(
          ground.x + f.tangent.x * off + f.up.x * (HOARD_POST_H / 2),
          ground.y + f.tangent.y * off + f.up.y * (HOARD_POST_H / 2),
          ground.z + f.tangent.z * off + f.up.z * (HOARD_POST_H / 2)
        );
        m.compose(pos, q, one);
        postGeo.applyMatrix4(m);
        paintColor(postGeo, HOARD_POST_COLOR);
        parts.push(postGeo);
      }
    }

    const geo = mergeSafe(parts);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'straight-hoardings';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /**
   * V28 赛道赞助龙门架（sponsor gantry）：横跨赛道的广告龙门架（北环满 2 座，
   * 南环按扫描取 0-1 座）——真实赛道的标志性元素，车手从架下穿过、远处极醒目。
   *
   * 定位（仿 V24 findStraightSpans）：扫描 s 步 10m，收集 |curv|<0.003 的连续近直段
   * （跨度 ≥150m），按跨度降序取前 GANTRY_COUNT，排除与既有结构重叠的候选（起点
   * s<500、观赛点/弯道 apex 距 <120m、V24 挡墙段距 <60m），落点 = 段中心。北环命中
   * 2 座（长直道）；南环（更短、直道更少）按设计上限 1 座。
   *
   * 摆放：每座 = 左右立柱（0.5×6.5×0.5，底贴地，|lateral|=11.5）+ 横梁（23×0.6×0.5，
   * 跨 ±11.5，梁 5.8-6.4）+ 赞助板（11×1.8×0.18，板 4.6-6.4 悬梁下、朝来车双面 UV）。
   * 全部沿 makeBasis(right, up, tangent) 摆（det=+1 纯旋转无反射），中心 =
   * terrainPoint + up*（半高/基座+半高）。
   *
   * 穿模（铁律）：立柱内缘 11.5−0.25=11.25 > 11.100 车走廊 clip-free；横梁/赞助板
   * 悬空 y≥4.6 > 车高 1.4m（净空 3.2m）⇒ 零穿模。已数值验证三落点 right.y=0
   * （bank 恒 0），柱顶与梁端共面无错位。
   *
   * 贴图：1 张 1024×256 gantryTexture（深炭 + GELLHORN + 多彩块）。±Z 面（板
   * pz=idx16-19、nz=idx20-23）UV 默认 [0,1]×[0,1] 贴图全幅；板缘（idx0-15）与柱/梁
   * UV→(0.5,0.9) 白区采样（灰×白=干净深灰）。已数值验证 ±tangent 两朝来车面 u 沿
   * ∓tangent、screen-right=+u ⇒ 文字读正非镜像；v=1=画布顶（flipY）。
   *
   * 性能/合规：全部 mergeSafe 为 1 BufferGeometry（1 DC / 1 材质 / 1 贴图）；每座
   * 柱 2×12 + 梁 12 + 板 12 = 48 tri（北环 2 座 ≈96 tri）；castShadow=false /
   * receiveShadow=false；零外部资源。
   */
  private buildGantries(): void {
    const track = getTrack();
    const L = track.length;
    const isNorth = L > 15000;

    // 观赛点（北环 Aremberg 3.345km / Brünnchen 14.179km / Schwalbenschwanz 16.935km，R1 真实几何
    // 重标定与 Scenery.buildGrandstand 同源；南环 Müllenbach 3505）
    const spectators = isNorth ? [3345, 14220, 16980] : [3505];
    // V24 挡墙段（北环 Döttinger Höhe + [13070,13710]、南环 [5680,6330]）
    const hoardSegs: [number, number][] = isNorth
      ? [
          [16260, 19310],
          [13070, 13710]
        ]
      : [[5680, 6330]];

    // 弯道 apex（与 buildBrakeBoards 同源：|curv|>0.006、按 |curv| 降序取前 8、间距 >700）
    const apexes: number[] = [];
    const cand: { s: number; c: number }[] = [];
    for (let s = 300; s < L - 300; s += GANTRY_SCAN_STEP) {
      const c = Math.abs(track.at(s).curvature);
      if (c > 0.006) cand.push({ s, c });
    }
    cand.sort((a, b) => b.c - a.c);
    for (const { s } of cand) {
      if (apexes.length >= 8) break;
      if (apexes.every((v) => Math.abs(v - s) > 700)) apexes.push(s);
    }

    // 近直段扫描（仿 findStraightSpans）：收集 |curv|<0.003 连续段（≥150m）
    const runs: { s0: number; s1: number }[] = [];
    let runStart: number | null = null;
    for (let s = 0; s <= L; s += GANTRY_SCAN_STEP) {
      const straight = Math.abs(track.at(s).curvature) < GANTRY_STRAIGHT_CURV;
      if (straight) {
        if (runStart === null) runStart = s;
      } else if (runStart !== null) {
        if (s - runStart >= GANTRY_MIN_SPAN) runs.push({ s0: runStart, s1: s });
        runStart = null;
      }
    }
    if (runStart !== null && L - runStart >= GANTRY_MIN_SPAN) runs.push({ s0: runStart, s1: L });
    runs.sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0));

    // 排除与既有结构重叠的候选，按跨度降序取前 N（北环满 GANTRY_COUNT；南环按设计 0-1）
    const maxCount = isNorth ? GANTRY_COUNT : 1;
    const placements: number[] = [];
    // 起点区（已有 buildGate）：官方起终线 −80m .. +300m（R5 起按 startLineS 判定，北环在 T13 直道）
    const lineS = startLineS();
    const startA = lineS - 80;
    const startB = lineS + 300;
    const overlapsStart = (r: { s0: number; s1: number }): boolean =>
      startB <= L
        ? r.s1 > startA && r.s0 < startB
        : r.s1 > ((startA + L) % L) || r.s0 < startB - L;
    for (const r of runs) {
      if (placements.length >= maxCount) break;
      if (overlapsStart(r)) continue;
      if (spectators.some((sp) => r.s1 > sp - GANTRY_CLEAR && r.s0 < sp + GANTRY_CLEAR)) continue;
      if (apexes.some((ap) => r.s1 > ap - GANTRY_CLEAR && r.s0 < ap + GANTRY_CLEAR)) continue;
      if (hoardSegs.some(([a, b]) => r.s1 > a - GANTRY_HOARD_CLEAR && r.s0 < b + GANTRY_HOARD_CLEAR)) continue;
      placements.push(r.s0 + (r.s1 - r.s0) / 2);
    }
    if (placements.length === 0) return;

    const tex = gantryTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.6,
      metalness: 0.05,
      vertexColors: true // 柱/梁深灰 / 板白，贴图提供赞助内容
    });
    this.materials.push(mat);

    const parts: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const basis = new THREE.Matrix4();
    const rv = new THREE.Vector3();
    const uv3 = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const ground = new THREE.Vector3();
    const pos = new THREE.Vector3();

    // 顶点色写（V20 同法）：色数组长度 = 顶点数
    const paintColor = (geo: THREE.BufferGeometry, color: number): void => {
      const n = geo.getAttribute('position').count;
      const c = new THREE.Color(color);
      const colArr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colArr[i * 3] = c.r;
        colArr[i * 3 + 1] = c.g;
        colArr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    };

    for (const s of placements) {
      // 铁律：at() 返回复用对象，先拷出 right/up/tangent 再调 terrainPoint（内部也调 at()）
      const f = track.at(s);
      rv.set(f.right.x, f.right.y, f.right.z);
      uv3.set(f.up.x, f.up.y, f.up.z);
      tv.set(f.tangent.x, f.tangent.y, f.tangent.z);
      basis.makeBasis(rv, uv3, tv);
      q.setFromRotationMatrix(basis);

      // 立柱 ×2（0.5×6.5×0.5，中心 = terrainPoint(s,±11.5) + up*3.25，底贴地）
      for (const side of [-1, 1]) {
        terrainPoint(s, side * GANTRY_COL_LAT, ground);
        pos.set(
          ground.x + uv3.x * (GANTRY_COL_H / 2),
          ground.y + uv3.y * (GANTRY_COL_H / 2),
          ground.z + uv3.z * (GANTRY_COL_H / 2)
        );
        const colGeo = new THREE.BoxGeometry(GANTRY_COL_W, GANTRY_COL_H, GANTRY_COL_W);
        const colUv = colGeo.getAttribute('uv');
        for (let vi = 0; vi < colUv.count; vi++) colUv.setXY(vi, 0.5, GANTRY_WHITE_V);
        colUv.needsUpdate = true;
        m.compose(pos, q, one);
        colGeo.applyMatrix4(m);
        paintColor(colGeo, GANTRY_COL_COLOR);
        parts.push(colGeo);
      }

      // 横梁（23×0.6×0.5，中心 = terrainPoint(s,0) + up*6.1，梁 5.8-6.4）
      terrainPoint(s, 0, ground);
      pos.set(
        ground.x + uv3.x * (GANTRY_BEAM_Y + GANTRY_BEAM_H / 2),
        ground.y + uv3.y * (GANTRY_BEAM_Y + GANTRY_BEAM_H / 2),
        ground.z + uv3.z * (GANTRY_BEAM_Y + GANTRY_BEAM_H / 2)
      );
      const beamGeo = new THREE.BoxGeometry(GANTRY_BEAM_W, GANTRY_BEAM_H, GANTRY_BEAM_T);
      const beamUv = beamGeo.getAttribute('uv');
      for (let vi = 0; vi < beamUv.count; vi++) beamUv.setXY(vi, 0.5, GANTRY_WHITE_V);
      beamUv.needsUpdate = true;
      m.compose(pos, q, one);
      beamGeo.applyMatrix4(m);
      paintColor(beamGeo, GANTRY_COL_COLOR);
      parts.push(beamGeo);

      // 赞助板（11×1.8×0.18，中心 = terrainPoint(s,0) + up*5.5，板 4.6-6.4 悬梁下）
      terrainPoint(s, 0, ground);
      pos.set(
        ground.x + uv3.x * (GANTRY_BOARD_Y + GANTRY_BOARD_H / 2),
        ground.y + uv3.y * (GANTRY_BOARD_Y + GANTRY_BOARD_H / 2),
        ground.z + uv3.z * (GANTRY_BOARD_Y + GANTRY_BOARD_H / 2)
      );
      const boardGeo = new THREE.BoxGeometry(GANTRY_BOARD_W, GANTRY_BOARD_H, GANTRY_BOARD_T);
      const bUv = boardGeo.getAttribute('uv');
      for (let vi = 0; vi < 24; vi++) {
        // ±Z 面（idx16-23）默认 UV [0,1]×[0,1] 贴图全幅保留；板缘（idx0-15）→白区
        if (vi < 16) bUv.setXY(vi, 0.5, GANTRY_WHITE_V);
      }
      bUv.needsUpdate = true;
      m.compose(pos, q, one);
      boardGeo.applyMatrix4(m);
      paintColor(boardGeo, 0xffffff);
      parts.push(boardGeo);
    }

    const geo = mergeSafe(parts);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'gantries';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const mt of this.materials) mt.dispose();
    for (const t of this.textures) t.dispose();
    this.group.removeFromParent();
  }
}
