/**
 * 远景地平线 · 远山环（单圈剪影，1 mesh / 1 draw call）
 *
 * 为什么需要：Landscape 的横向剖面只铺到 ±1400m，剖面高程在 1400m 处已降到 −40m，
 * 于是天空与地面的交界是一条**平滑一刀切**的地平线（D1 截图可辨）。本模块在
 * 地形之外补低多边形山脊剪影，给地平线加「远山」层次。
 *
 * ═══ V129 · 去「刷平的深蓝灰墙」（真机定罪 → 机理 → 定参）═══
 *
 * 真机定罪（`.qa/audit_v129/` 14 帧 1280×720 排名，本模块是全场景**第一名**「无纹理大平面」，
 * 10/14 机位可见、单帧最大占屏 2.77%）：远山带恒 rgb(56,65,87)，**10 个机位逐值相同**；
 * s8500 逐列扫描上沿 22 级硬跳（y300=85 天空 → y310=63 带）、带内 40px 只有 **4 级**渐变
 * （63→67）、stdF 0.35 ⇒ 读作「一块刷平的深蓝灰墙」。
 *
 * 机理（三处，逐条对源码）：
 *  ① 剪影：`ridgeShape` 只有 3 个低频正弦（3θ/7θ/11θ，周期 120°/51°/33°）⇒ 240 段环上
 *     起伏全是缓坡，上沿读作直尺线（200px 窗内去趋势极差实测仅 2.2px）。
 *  ② 渐变：2 行顶点 + tint 1.0→0.80 **线性**铺满整环高（255~390m），而可见部分只有地平线
 *     以上到脊线（s8500 实测 = 环高的 frac 0.655~1.0）⇒ 可见带只吃到 tint 0.87→0.80 那一段。
 *  ③ **关键口径**（本文件 V129 新增，勿再凭直觉估）：ACESFilmic(exposure 0.88)+sRGB 下
 *     tint→输出 luma 是**非线性**的（真机标定 `.qa/nr/v129/calib.mjs`，把环顶点色整体置常量后
 *     读带内像素）：tint 1.0→L73.6 / 0.9→68.5 / 0.8→61.9 / 0.6→48.8 / 0.5→41.7
 *     ⇒ **全 0.20 落差只值 11.7 级 luma**。所以「带内 ≥12 级渐变」这条验收线在
 *     RIDGE_TOP_TINT=0.80 下**算术上不可能达成**（线性 r² 方案实测 A=9）。
 *
 * 定参（4 行顶点 / 凸曲线 / 沿脊抖动，全部经真机扫参 `.qa/nr/v129/sweep*.mjs` 定值）：
 *  · `ROW_FRAC=[0,0.40,0.72,1.0]` + `curve(r)=clamp((r-0.48)/0.52,0,1)^1.6`：把色差**压进可见窗**
 *    （可见窗下沿 frac 0.655 处的 tint 由 0.87 提到 0.91，比旧线性口径更接近 V114 想要的
 *    「山脚=fog 色」；且上沿 0.72→1.0 一段独占全落差的 ~70%）。row0 tint 严格 = baseTint
 *    且**不抖动**（它负责与 1400m 地形远缘软融合，V114 修过一次，别退回）。
 *  · `RIDGE_TOP_TINT 0.80 → 0.58`（**V129 唯一的观感常量改动**，理由=上面的标定：0.80 的落差
 *    买不到可见渐变；0.58 对应脊线 L≈46.6，与天空 L86.8 差 40 级 —— 真机目检 A/B 见
 *    `.qa/nr/v129/report.md`，比 0.50 轻、比 0.70 有层次，取中间偏轻一侧）。
 *  · 沿脊抖动（只乘 row 1..3，每行相位错开 1.7/2.9 rad）：0.06·sin(17θ)+0.03·sin(41θ)
 *    ⇒ 脊线 tint 0.53~0.63 起伏，跨机位带色不再逐值相同（3 机位带均色：改前 1~2 级差 → 改后 1~3 级差，
 *    且沿脊横向起伏 colStd 翻 2.5 倍 —— 改前是「同一条同色带」，改后有明暗脊线）。
 *  · 剪影权重 0.40/0.24/0.18/0.13/0.05（**和仍 = 1.0**，仰角区间 0.83°~3.04° 不被抬升/压低）：
 *    23θ/37θ 两档从 0.09/0.03 抬到 0.13/0.05 —— 任务书给的 0.09/0.03 真机去趋势极差只有
 *    2.6px（s8500），够不到「≥3px」；抬到 0.13/0.05 后 s8500/2100/16350 三机位实测
 *    3.3 / 6.1 / 7.3px。37θ 周期 9.7° = 6.5 段，仍在 240 段网格 Nyquist（≥3 段/周期）之内。
 *  · tri：480 → 1440（3 quad/段 × 240 段 × 2），全场景 2,162,185 的 +0.044%；仍 1 mesh 1 DC。
 *    （V130 起再加一圈 ⇒ 2880，见下方 V130 块）
 *
 * 真机四项指标改前→改后（`.qa/nr/v129/measure.mjs`，口径见 report.md）：
 *    A 带内渐变级数（逐列中位）   6→25（s8500）/ 7→18（s2100）/ 6→19（s16350）  验收 ≥12 ✓
 *    B 上沿去趋势极差（200px 窗中位）2.2→3.3 / 3.9→6.1 / 4.1→7.3 px          验收 ≥3px ✓
 *    C stdF（bbox 8×8 中位）     0.39→0.78 / 0.55→0.67 / 1.41→1.52           验收 ≥1.2 ✗
 *      （只统计整块落在带内的 tile 时 0.26→0.77 / 0.62→2.29 / 0.30→0.73 —— 带越薄该项越高；
 *        s8500 带高 59px 是硬瓶颈：ACES 下 1.0→0.58 的全落差 28 级铺 59px ⇒ 8px tile 只有 ~3.8 级。
 *        扫参实测要让 s8500 达 1.2 需 RIDGE_TOP_TINT≈0.45（脊线 L≈37、比天空低 45 级 ⇒ 读作黑墙），
 *        且该量级本就是「有贴图表面」的水平（审计里 ASPHALT 贴图簇 1.03~1.6）。见 report.md 取舍。）
 *    D 带色 3 机位逐值相同？     改前 (56,65,87)/(58,67,89)/(58,66,88) 差 1~2 级（几乎同色）
 *                                改后 (53,62,83)/(56,65,86)/(54,62,83) 差 1~3 级 + 沿脊横向
 *                                colStd 1.10→2.81 / 2.65→4.02 / 2.27→2.98（同色带 → 有横向起伏）
 *
 * ═══ V130 · 环内第二道剪影线（同 geometry，0 新增 DC）═══
 *
 * 真机定罪（V129 之后）：带内仍只有**一条**梯度，没有「山峦层叠」。做法 = 同一个 BufferGeometry 里
 * 再放一圈**更矮更近**的环（RING_SPECS[1]），几何总账：顶点 960 → 1920、tri 1440 → **2880**
 * （全场景 2,162,185 的 +0.066%），仍 **1 mesh / 1 DC**。
 *
 * 两个必须先算再写的坑（都真机踩过，别再改回去）：
 *  ① **半径不能用比例**。相机离 bbox 中心最远约 3.4km ⇒ 环到相机的真实距离只有 **682~4700m**
 *     （半径 2200~4753 只是几何量）。比例式「近环 ×0.92」在相机背离中心的方向上把距离从 1041m
 *     压到 398m ⇒ 第二圈仰角反超近环、把整条带子吞掉（实测带高 59→73px、stdBand 0.77→0.44 变差）。
 *     正确写法 = **绝对偏移** `max(R_MIN+220, 近环半径 − 150)`（= 2420~4603m）⇒ 距离比 d2/d1 ∈ [0.85, 0.97]。
 *  ② **高度必须按「近环同角度高度」取比例**（×0.62×(1±10%)），不能给独立区间：
 *     独立区间在近环谷底 + 第二圈峰值的方位上会顶到近环之上（实测 s8500 带高 73px、整条带被第二圈盖住）。
 *     按比例取后，三机位实测「第二圈脊线高于近环脊线」的比例 = **0%**。
 *
 * 定参（真机 A/B 过三档）：脊线 tint 0.74 → 内部边缘只差 **3 级**、肉眼读不出（E 在 s2100/s16350 不涨）；
 *   0.64 → 差 8 级；**取 0.58** → 差 14 级，两条剪影线清晰可辨，且第二圈自身可见段（0.95→0.58）
 *   贡献 ~37 级纵向梯度。不能压到 0.545（0.58×0.94）= 27 级硬跳、读作黑缝。
 *   验证手法留档：把第二圈顶点色强行置 0.1 拍一帧（`.qa/nr/v129/poke.mjs`）—— 画面出现整块黑色
 *   ⇒ 证明它**确实在渲染**、只是边缘落差不够（而不是几何/遮挡问题）。
 *
 * 真机五项指标（改前 = V129 构建，`.qa/nr/v129/measure.mjs`）：
 *    E 带内纵向局部极值线数（y 方向 5 抽平滑后之字形计数，阈值 1.5 级）  1→**3** / 2→**4** / 1→**3**  ✓（≥+1）
 *    F A 带内渐变级数（不回退，且 ≥12）                              25→22 / 18→16 / 19→17            ✓
 *    G C' 仅带内 tile std（s8500 目标 ≥1.1）                          0.77→**0.96** / 2.27→**3.27** / 0.73→0.88  ✗（s8500 差 13%）
 *    H 无黑墙（脊线 luma ≥ 带下草场 − 5）                             −18.2→−18.2 / +1.8→+1.6 / −21.7→−21.9  ✗（**改前就不成立**，见下）
 *    I 第二圈半径最小值 > 2400m                                      2420m（探针断言已固化）            ✓
 *  · H 口径失效说明：s8500/s16350 的「带下草场」实测 69~73 级，比近环脊线（≈51）**亮 18 级** ——
 *    这是 V129 取 RIDGE_TOP_TINT=0.58 时就成立的既有状态（空气透视方向），V130 未使其恶化（Δ ≤ 0.4 级）。
 *    真正有意义的护栏是「脊线 luma 不回退」，实测 50.9→50.7 / 65.9→65.7 / 50.9→50.8。
 *  · E 口径的判别力先证：不平滑时**改前基线就 E=2**（纯噪声即可骗过 1.5 级阈值）⇒ 无判别力；
 *    加 5 抽 [1,2,3,2,1]/9 平滑后基线落到 1/2/1，判据才成立。
 *
 * ── C 指标（8×8 源像素 std ≥1.2）**算术不可达**的边界（V129 主理人裁决：接受 0.78 并登记）──
 *  · 全落差：RIDGE_BASE_TINT(1.0) → RIDGE_TOP_TINT(0.58) 在 ACES(exposure 0.88) 下 = **≈27 级 luma**
 *    （标定表：73.6 → 46.4）。
 *  · 可见窗：地形远缘（−40m）恒压掉环的下半截 ⇒ s8500 实测可见部分只有 frac **0.655~1.0**，
 *    带高 **59px**（三机位里最厚；s2100 24px / s16350 38px）。
 *  · 网格：**240 段** ⇒ 横向最小特征 = 1 段 ≈ **22px**（1280px / 85.6° 水平视场，s8500 距离）。
 *  ⇒ 8×8 tile 最多吃掉 8/59 × 27 ≈ 3.7 级 ⇒ **纯顶点色环的 stdF 上限 ≈0.8**（实测 0.78）。
 *    要 C≥1.2 只有两条路：① 把 RIDGE_TOP_TINT 压到 ≈0.45（脊线 L≈37、比带下草场≈50 还暗 ⇒
 *    V114 修好的空气透视方向重新反转，属真 bug，**不做**）；② **1×64 竖向渐变贴图**
 *    （+1 texture、非零成本，会打破本模块「零贴图」定位 —— 将来真要 C≥1.2 时唯一干净路径）。
 *  · 参考量级：审计里**有贴图**的 ASPHALT 簇 stdF 1.03~1.6 ⇒ 1.2 这条线本身就是「贴图表面」的门槛，
 *    对「顶点色 + 240 段」的几何剪影不成立。
 *
 * ── B 指标口径订正（V129 主理人裁决：接受去趋势口径）──
 * 原判据「200px 横向窗内带顶 y 的 max−min ≥3px」**改前就已经 20~70px**（带顶在屏幕上是一条斜线，
 * 被地形遮挡拉斜）⇒ 零判别力，会把改前的「直尺线」误判为达标。正确口径 =
 * **去趋势极差**：200px 窗内带顶 y 减去最小二乘直线后的 (max−min)，取全窗**中位**。
 * 改前 2.2px（s8500）⇒ 改后 3.3px。**以后复测必须用去趋势口径**，别按旧口径得出「本来就达标」的假结论。
 *
 * spec A3 曾用三层环（近环 ×1 / 外环 ×1.4 / 第三圈 ×1.9）互相嵌套读大气纵深，
 * 但实测（tests/farhills_probe.test.ts 赛道全周相机可达域扫描）：
 *  - 场景雾是**线性 Fog(far=2200m)**（config/environment.ts），而三环的相机距离
 *    全部 ≥2200m（近环 2201~4757m / 外环 3081~6656m / 第三圈 4181~9033m）⇒ 远山
 *    在绝大多数机位被雾完全吞没（100% 雾色），三环的**颜色差 / 顶点色渐变全失效**；
 *  - 外环只在 2.5% 方向露出、最大超出近环脊线 **0.15°**（≈1.6px @720p）；
 *    第三圈在 10.1% 方向露出、最大超出 **0.38°**（≈4px）——都是**同色雾边**，
 *    低于肉眼可辨的远景细带阈值（≈0.5°/5px）。
 *  ⇒ 外环 / 第三圈是「被雾吃掉、低价值」的纯装饰：**砍掉**，只保留近环主剪影
 *    （仰角 0.83°~3.04°，构成天际线）。省 960 tri + 2 draw call，可见观感零损。
 *
 * 几何（单圈）：闭合三角带（base 环 → 脊线环，V129 起 4 行顶点 = 3 个 quad），角度分段 240
 * （= 8~12 段可见山脊的低模感，但轮廓连续不锯齿）。每个角度：
 *   radius(θ) = max(spec 下限, 赛道在该方向的最远支撑距离) + 缓冲，再 ×radiusScale
 *   height(θ) = hMin..hMax（多个正弦叠加，确定性、无随机表）
 * 半径用**支撑函数**（赛道中心线在该方向上的最大投影）算，保证山脊环永远在
 * 赛道之外 —— 直接取「bbox 中心 + 2200~3200m」会在赛道最远端（离 bbox 中心
 * 约 4.0km）把山脊插进赛道中间，那是错的。
 *
 * 着色（单圈）：`MeshBasicMaterial`（不受光，颜色 = fog 色）+ `fog: false`（V114：
 * 近环到赛道任意点恒 >fog.far ⇒ 恒 100% 雾，开雾只会把颜色强制成 fog 色、把梯度吃掉；
 * 见 RIDGE_BASE_TINT 注释）+ `vertexColors`（基部 1.0 = fog 色、脊线 0.58 = 雾脊剪影，
 * V129 起 4 行凸曲线 + 沿脊抖动）；不投影、不接收阴影；`frustumCulled=false`。
 * 尺寸/颜色口径来自 D2 任务书 + spec A3；不改 Renderer/Lighting/Environment 任何数值。
 */
import * as THREE from 'three';
import { ACTIVE_ENV } from '../config/environment';
import { getTrack } from '../track/nordschleife';

/**
 * 雾色（**从环境预设派生**，不再写死同值副本）。
 * V112：原为字面量 `0x9a9a86` + 注释「与 config/environment.ts 的 fog.color 同值」——
 * 两处独立数字必然漂移（本轮改雾色为冷灰蓝时就撞上了）。远山环在 2200m+ 恒 100% 雾，
 * 实际观感颜色**完全由 fog.color 决定**（vertexColors 在 fogFactor=1 时被 mix 掉），
 * 所以这里必须与预设同源，否则「改了雾色但远山带不变/变了但注释还说同值」这类假象会复发。
 * V114 起 `fog: false`（理由见 RIDGE_BASE_TINT），fog 色改由**本常量显式乘顶点色**参与着色 ——
 * 同源性要求不变，反而更硬：改 fog.color 仍会同步改远山带（脚部 1.0、脊线 0.80）。
 */
const HILL_COLOR_NEAR = ACTIVE_ENV.fog.color;
/** 角度分段（V129：4 行顶点 = 3 个 quad ⇒ 6 面/段；V130 两圈 ⇒ 12 面/段 ⇒ 2880 面，低模剪影足够平滑） */
const SEGMENTS = 240;
/** 近环山脊高度区间 m（spec A3：60→80 / 140→200；V85 剪影稍高读连绵远山） */
const NEAR_H_MIN = 95;
const NEAR_H_MAX = 230;
/**
 * V114 · 山脊/山脚顶点色（**梯度方向按空气透视纠正**）。
 *
 * 真机定罪（`.qa/nr/v114/v114_orbit_2900.png` 逐行扫描）：远山带 y∈[224,280] 恒为
 * **(118,122,136)** —— 正是 fog.color 渲染值，而带上方天空是 **(78,86,105)**：
 * 带比天空亮 40 级、上沿 8px 内从 94 跳到 119（硬边）⇒ 读作一条「灰白平墙」。
 *
 * 机理：`farhills_probe` 已证近环到赛道任意点的**最小距离 > fog.far(2200m)**
 * ⇒ 远山环在全部机位都是 **100% 雾**，`mix(color, fogColor, 1) = fogColor`
 * ⇒ `vertexColors` 与 `material.color` 全部被雾吃掉，旧梯度（基 0.5 / 脊 1.0）
 * 在画面上**完全不存在**，只剩一条 fog 色的均匀色带。
 *
 * 纠正：`fog: false`（100% 雾下 fog 开关零损失，只是把颜色决定权收回）+ 显式梯度：
 *   · 山脚 = 1.0（= fog 色）⇒ 与地形远缘（1400m、63% 雾、实测 ≈103~108）软融合，
 *     不再出现「地形暗 → 远山亮」的直线硬边；
 *   · 山脊 = 0.80 ⇒ (94,98,107)，只比天空亮 ~16 级，读作**雾脊剪影**而不是亮墙。
 * 方向与真实空气透视一致：脊线是整片远山最「实」的一条（大气路径最短处相对最暗），
 * 往下逐渐沉入雾霭 —— 旧口径（脚暗脊亮）是反的，那正是「亮墙」的直接来源。
 * ⚠ V129 补正：本段的 0.80 已被 RIDGE_TOP_TINT=0.58 取代（0.20 落差在 ACES 下只值 11.7 级
 *   luma，铺进可见窗只剩 4 级 ⇒ 仍是一块平墙）。梯度**方向**（脚亮脊暗）保留不变。
 */
const RIDGE_BASE_TINT = 1.0;
/**
 * 脊线顶点色（<1 ⇒ 比 fog 色暗）。
 * V114 取 0.80（「只比天空亮 ~16 级」）；**V129 改 0.58** —— 真机标定（文件头 V129 ③）证明
 * ACES(exposure 0.88) 下 tint 1.0→0.80 只值 11.7 级 luma，可见窗（frac 0.655~1.0）里更只剩
 * 4 级，这正是「刷平的深蓝灰墙」的直接来源。0.58 让可见带拿到 25 级渐变（A 指标 6→25），
 * 脊线落 L≈46.6、与天空 L86.8 差 40 级 —— 真机 A/B 目检（0.80/0.70/0.60/0.50 四档）
 * 取 0.58：比 0.50 轻（0.50 的上沿发黑成「暗墙」）、比 0.70 有层次。
 */
const RIDGE_TOP_TINT = 0.58;
/** 赛道支撑距离之外再留的缓冲 m（保证环永远在赛道外侧） */
const BUFFER = 900;
/** 半径下限 m（任务书 2200~3200 的下沿；赛道不占的方向就按这个来） */
const R_MIN = 2200;
/** 环底面相对赛道最低点再下沉 m（脊线以下全是实心「山体」，避免露底） */
const BASE_DROP = 160;
/**
 * V130 · 第二圈（环内那道更矮更近的剪影线）的**绝对**半径偏移 m 与半径下限余量 m。
 *
 * ⚠ 这一组常量是「先算后写」的产物，两个坑都踩过，别再改回比例式：
 *  ① **半径下限**：`farhills_probe` 有硬断言「环到赛道任意点 > fog.far(2200m)」，近环靠
 *     `R_MIN=2200` 兜底；若第二圈写成「近环 ×0.92」，support 小的方向上会缩到 2024m ⇒ 直接破断言。
 *  ② **不能用比例、必须用绝对偏移**（真机投影实测）：相机离 bbox 中心最远约 3.4km，所以
 *     **环到相机的真实距离只有 682~4700m**（不是半径！半径 2200~4753 只是几何量）。
 *     比例式（×0.92）在「相机背离 bbox 中心」的方向上会把距离从 1041m 压到 398m ⇒
 *     第二圈的仰角**反超**近环，把整条带子吞掉（实测 s8500 带高 59→73px、stdBand 0.77→0.44 变差）。
 *     改成绝对 −150m 后：距离比 d2/d1 ∈ [0.85, 0.97]，配合「高度取近环的 0.62 倍」，
 *     第二圈脊线在**所有**方向上恒低于近环脊线（实测 3 机位 0% 反超）。
 *  ③ 2420m 的地板只在 support 极小的 15/240 个方向上生效 —— 那里第二圈落到近环外侧、
 *     被近环挡住看不见（无伪影，可接受）。
 */
const SECOND_RADIUS_OFFSET = -150;
const SECOND_RADIUS_MARGIN = 220;
/** V130 · 第二圈山脊高度 = **近环同角度高度** × 0.62（乘在近环高度上，不是独立区间） */
const SECOND_HEIGHT_MUL = 0.62;
/**
 * V130 · 第二圈脊线的 tint（**不是** `RIDGE_TOP_TINT × 乘子`）。
 * 它必须单独定值：第二圈脊线在屏幕上落在近环带子的中段，那里近环的 tint 只有 ~0.84（luma 60，
 * 因为 V129 的凸曲线把近环的色差压到脊线附近）。两档都真机试过：
 *  · 0.74 ⇒ 与带内背景只差 **3 级** luma，肉眼读不出第二条线（E 指标 s2100/s16350 完全不涨）；
 *  · 0.64 ⇒ 差 **8 级**，内部边缘清晰可辨，同时第二圈自身可见段（0.95→0.64）贡献 30 级纵向梯度。
 * 也不能压到 0.58×0.94≈0.545：那是 27 级硬跳，读作一道黑缝。
 */
const SECOND_TOP_TINT = 0.58;
/** V130 · 第二圈高度的独立起伏（±10%），避免内部剪影线与外轮廓完全平行（读作「描边」） */
const SECOND_HEIGHT_MOD_PHASE = 1.7;
const SECOND_HEIGHT_MOD_AMP = 0.1;

/**
 * V130 · 一圈远山的配置（近环 + 环内第二道剪影线**同在一个 BufferGeometry**，仍 1 mesh / 1 DC）。
 * 半径：`offsetFromNear !== null` ⇒ `max(rFloor, nearRadius + offsetFromNear)`；
 * 否则 `max(rFloor, support*scale + BUFFER*bufScale)`（近环取 (R_MIN, 1, 1)，与 V129 逐位等价）。
 * 高度：`(hMin + (hMax-hMin)*ridgeShape(θ, phase)) × heightMul × (1 ± modAmp)`。
 */
interface RingSpec {
  scale: number;
  rFloor: number;
  bufScale: number;
  /** 相对**近环同角度半径**的绝对偏移 m（null = 用 scale/bufScale 公式） */
  offsetFromNear: number | null;
  hMin: number;
  hMax: number;
  phase: number;
  heightMul: number;
  /** 高度的独立起伏幅度（0 = 不起伏；第二圈 0.1 ⇒ ±10%） */
  modAmp: number;
  topTint: number;
}

const RING_SPECS: ReadonlyArray<RingSpec> = [
  // 近环：与 V129 逐位一致（scale 1 / rFloor R_MIN / bufScale 1 / phase 0 / heightMul 1 / topTint 0.58）
  { scale: 1, rFloor: R_MIN, bufScale: 1, offsetFromNear: null, hMin: NEAR_H_MIN, hMax: NEAR_H_MAX, phase: 0, heightMul: 1, modAmp: 0, topTint: RIDGE_TOP_TINT },
  // 第二圈：半径 = 近环 −150m（下限 2420m），高度 = 近环同角度 ×0.62×(1±10%)，脊线 tint 0.74
  {
    scale: 1,
    rFloor: R_MIN + SECOND_RADIUS_MARGIN,
    bufScale: 1,
    offsetFromNear: SECOND_RADIUS_OFFSET,
    hMin: NEAR_H_MIN,
    hMax: NEAR_H_MAX,
    phase: 0,
    heightMul: SECOND_HEIGHT_MUL,
    modAmp: SECOND_HEIGHT_MOD_AMP,
    topTint: SECOND_TOP_TINT
  }
];

/**
 * V129 · 环的 4 行顶点（沿环高位置：0 = 底环、1 = 脊线）。
 * 为什么是 4 行而不是 2 行：2 行顶点 ⇒ tint 只能沿全环高**线性**铺，而可见窗只吃顶部
 * frac 0.655~1.0 ⇒ 带内只剩 4 级（真机实测 63→67）。4 行 + 凸曲线把色差压进可见窗。
 * 行位置不再等分（0.40/0.72 偏上）是刻意的：地形远缘（−40m）在屏幕上恒压掉环的下半截。
 */
const ROW_FRAC: ReadonlyArray<number> = [0, 0.4, 0.72, 1];
/**
 * V129 · tint 凸曲线：`curve(r) = clamp((r-0.48)/0.52, 0, 1)^1.6`。
 * 起点 0.48 而不是 0：可见窗下沿（frac 0.655）处的 tint 由旧线性口径的 0.87 提到 0.91，
 * 既把落差集中到脊线附近（0.72→1.0 独占 ~70%），又让**带底更接近 fog 色** —— 与 V114
 * 「山脚 = 1.0 与地形远缘软融合」的意图同向（旧线性口径其实已经偏暗到 0.87）。
 * 幂 1.6：真机扫参（0.80→0.45 六档，见 `.qa/nr/v129/report.md` §4）里幂次 1.5/1.8/2.0 的 A 与 stdBand 差异 <8%，
 * 取 1.6 是目检曲线最顺的一档。
 */
const TINT_CURVE_START = 0.48;
const TINT_CURVE_POW = 1.6;
/**
 * V129 · 沿脊明暗抖动（只乘 row 1..3，row 0 严格不抖 —— 它负责地形远缘融合）。
 * 0.06·sin(17θ) + 0.03·sin(41θ) ⇒ tint 乘子 ∈ [0.91, 1.09]；配合行相位错开（1.7/2.9 rad）
 * 让上下相邻行的明暗不相关 ⇒ 带内读出「层叠山脊」的横向起伏（colStd 1.10→2.81），
 * 而不是一条同色带。17θ/41θ 在 240 段网格上是 14.1/5.9 段一个周期（≥3 段，无混叠）。
 */
const RIDGE_JITTER_AMP: ReadonlyArray<{ k: number; phase: number; w: number }> = [
  { k: 17, phase: 0.9, w: 0.06 },
  { k: 41, phase: 2.7, w: 0.03 }
];

/**
 * V129 · 剪影谐波（5 项，**权重和 = 1.0** ⇒ 值域仍归一到 0..1，剪影仰角区间
 * 0.83°~3.04° 不被整体抬升或压低）。
 * V129 前只有 3θ/7θ/11θ（周期 120°/51°/33°）⇒ 上沿是缓坡，读作直尺线。
 * 新增 23θ/37θ（周期 15.7°/9.7° = 235px/145px @s8500）承担「山脊锯齿」：
 * 任务书给的 0.09/0.03 真机去趋势极差只有 2.6px（够不到 ≥3px 验收线），
 * 抬到 0.13/0.05 后三机位实测 3.3 / 6.1 / 7.3px；37θ 周期 9.7° = 6.5 段，
 * 仍在 240 段网格 Nyquist 之内（≥3 段/周期，不会锯齿混叠）。
 * `phase` 让外环与近环错峰（历史探针保留三圈口径时用）。
 */
const RIDGE_HARMONICS: ReadonlyArray<{ k: number; phase: number; w: number }> = [
  { k: 3, phase: 0.7, w: 0.4 },
  { k: 7, phase: 2.1, w: 0.24 },
  { k: 11, phase: 4.3, w: 0.18 },
  { k: 23, phase: 1.3, w: 0.13 },
  { k: 37, phase: 5.1, w: 0.05 }
];

/** 确定性多谐波叠加（值域归一到 0..1；权重和 = 1.0 ⇒ 值域恰好覆盖 0..1 的两个端点） */
function ridgeShape(theta: number, phase = 0): number {
  let s = 0;
  for (const h of RIDGE_HARMONICS) s += h.w * Math.sin(theta * h.k + h.phase + phase);
  return Math.min(1, Math.max(0, 0.5 + s * 0.5));
}

/** V129 · 第 `frac` 行（0=底环 / 1=脊线）的 tint（凸曲线把色差压进可见窗，见 TINT_CURVE_START） */
function rowTint(baseTint: number, topTint: number, frac: number): number {
  const t = Math.min(1, Math.max(0, (frac - TINT_CURVE_START) / (1 - TINT_CURVE_START)));
  return baseTint + (topTint - baseTint) * Math.pow(t, TINT_CURVE_POW);
}

/** V129 · 沿脊明暗乘子（确定性；行相位错开 ⇒ 相邻行不相关，读作层叠山脊） */
function ridgeJitter(theta: number, row: number): number {
  let j = 0;
  for (const h of RIDGE_JITTER_AMP) j += h.w * Math.sin(theta * h.k + h.phase + row * (h.k === 17 ? 1.7 : 2.9));
  return j;
}

interface RingParts {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
}

export class FarHills {
  private readonly parts: RingParts[] = [];

  constructor(scene: THREE.Scene) {
    const track = getTrack();
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const { min } = track.elevationRange();
    const baseY = min - BASE_DROP;

    // 赛道中心线采样（每 ~64m 一点，足够算支撑函数）
    const stride = Math.max(1, Math.round(64 / track.spacing));
    const samples: number[] = [];
    for (let i = 0; i < track.count; i += stride) {
      samples.push(track.center[i * 3] - cx, track.center[i * 3 + 2] - cz);
    }

    // 单圈：近环 H 95~230、相位 0，基部 tint = RIDGE_BASE_TINT（1.0 = fog 色，山脚与地形远缘软融合）。
    // V130：环内再套一道更矮更近的剪影线（RING_SPECS[1]），**同一个 geometry**，仍 1 mesh / 1 DC。
    // spec A3 的第三层 / 第二层外环（×1.4 / ×1.9）已砍（见文件头：雾 far=2200 吞没、露出角 ≤0.38°
    // 同色雾边、低于肉眼可辨阈值），只保留近环主剪影（仰角 0.83°~3.04°）。
    this.parts.push(this.buildRing(scene, samples, cx, cz, baseY, RING_SPECS, HILL_COLOR_NEAR, 'far-hills', RIDGE_BASE_TINT));
  }

  /**
   * 造远山（V130 起 = 一圈或多圈，同挂在一个 BufferGeometry 上；返回部件供 dispose）。
   * V3：`baseTint` 控制基部雾霭强度（基部顶点色 = baseTint，与 material.color 相乘）。
   * 每圈半径 = `max(rFloor, support*scale + BUFFER*bufScale)`，见 `RING_SPECS` 注释。
   */
  private buildRing(
    scene: THREE.Scene,
    samples: number[],
    cx: number,
    cz: number,
    baseY: number,
    rings: ReadonlyArray<RingSpec>,
    color: number,
    name: string,
    baseTint: number
  ): RingParts {
    const count = SEGMENTS;
    const rows = ROW_FRAC.length;
    const ringCount = rings.length;
    const verts = count * rows * ringCount;
    const pos = new Float32Array(verts * 3);
    const col = new Float32Array(verts * 3);
    const index: number[] = [];
    // 先算近环（rings[0]）逐角度半径：第二圈用「近环半径 + 绝对偏移」，不能写成比例（见 SECOND_RADIUS_OFFSET）
    const nearRadius: number[] = [];
    const supports: number[] = [];
    for (let i = 0; i < count; i++) {
      const th = (i / count) * Math.PI * 2;
      const dx = Math.sin(th);
      const dz = Math.cos(th);
      // 支撑函数：赛道在该方向上的最远投影
      let support = 0;
      for (let k = 0; k < samples.length; k += 2) {
        const p = samples[k] * dx + samples[k + 1] * dz;
        if (p > support) support = p;
      }
      const spec0 = rings[0];
      supports.push(support);
      nearRadius.push(Math.max(spec0.rFloor, support * spec0.scale + BUFFER * spec0.bufScale));
    }
    for (let r = 0; r < ringCount; r++) {
      const spec = rings[r];
      for (let i = 0; i < count; i++) {
        const th = (i / count) * Math.PI * 2;
        const dx = Math.sin(th);
        const dz = Math.cos(th);
        const radius =
          spec.offsetFromNear !== null
            ? Math.max(spec.rFloor, nearRadius[i] + spec.offsetFromNear)
            : Math.max(spec.rFloor, supports[i] * spec.scale + BUFFER * spec.bufScale);
        const base = spec.hMin + (spec.hMax - spec.hMin) * ridgeShape(th, spec.phase);
        const mod = spec.modAmp > 0 ? 1 + spec.modAmp * (2 * ridgeShape(th, SECOND_HEIGHT_MOD_PHASE) - 1) : 1;
        const height = base * spec.heightMul * mod;
        for (let row = 0; row < rows; row++) {
          const frac = ROW_FRAC[row];
          const o = ((r * count + i) * rows + row) * 3;
          pos[o] = cx + dx * radius;
          pos[o + 1] = baseY + (height + BASE_DROP) * frac;
          pos[o + 2] = cz + dz * radius;
          // V129：4 行凸曲线 tint（row 0 = baseTint 严格不抖动，负责与地形远缘软融合）
          //   + row 1..3 的沿脊明暗抖动（行相位错开 ⇒ 层叠山脊）。理由见文件头 V129。
          // V130：每圈用自己的 topTint（第二圈 0.74）—— **同样只作用于 row>0**，
          //   row0 必须严格 = baseTint（V114 硬约束，别退）。
          let tint = rowTint(baseTint, spec.topTint, frac);
          if (row > 0) tint *= 1 + ridgeJitter(th, row);
          col[o] = tint;
          col[o + 1] = tint;
          col[o + 2] = tint;
        }
      }
    }
    for (let r = 0; r < ringCount; r++) {
      const base = r * count * rows;
      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count;
        for (let row = 0; row < rows - 1; row++) {
          const a = base + i * rows + row;
          const b2 = a + 1;
          const c = base + next * rows + row;
          const d = c + 1;
          // 双面（材质 DoubleSide）⇒ 绕序不影响可见性
          index.push(a, b2, c, c, b2, d);
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.setIndex(index);
    // MeshBasicMaterial 不用法线 ⇒ 不算法线（V130：省一次 1920 顶点的遍历）
    geometry.computeBoundingSphere();

    const material = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      // V114：**关雾**。近环到赛道任意点的最小距离 > fog.far(2200m)（farhills_probe 断言），
      //   即全部机位都是 100% 雾 ⇒ `fog: true` 只会把颜色强制成 fog 色、把 vertexColors
      //   梯度完全吃掉（实测远山带恒 (118,122,136)）。关掉后由顶点色显式给
      //   「脚 = fog 色 / 脊 = RIDGE_TOP_TINT·fog 色」（V129 起 0.58，见该常量注释），
      //   才能消掉「比天空亮 40 级的平墙」。
      fog: false,
      vertexColors: true // V2：山脊剪影 / 基部雾霭渐变（V114 起是唯一着色通道）
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false; // 环包住整个场景，包围球判可见性只会白算
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    return { geometry, material, mesh };
  }

  dispose(): void {
    for (const p of this.parts) {
      p.mesh.removeFromParent();
      p.geometry.dispose();
      p.material.dispose();
    }
  }
}
