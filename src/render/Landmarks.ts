/**
 * 地标建筑（程序化白石城堡）—— 把旧仓 `castleKit` 的**大门 / 塔群 / 主殿**按
 * `(s, lateral)` 请回纽北 20.83km 环线，作为**低密度观景地标**。
 *
 * ── 为什么是「移植」不是「重写」──────────────────────────────────────────
 * 旧仓 `brake-v800/src/render/scene/castleKit.ts`（+ `castleDetail` / `r27Layout` /
 * `r28Layout`）是一整套按 FBX 精测 + 参考图双析做出来的哥特白石构件库，全部
 * BufferGeometry、零外部资产、确定性随机。新仓 D1/D2 为去玩法把它删了，只剩
 * 树/岩石/废墟。本文件只做**组装 + 摆放**：几何一律由 `castleKit` 现成函数产出
 * （`makeGate` / `makeTowerGroup` / `makeMainHall`），**不复制任何 FBX/PNG**。
 *
 * ── 几何坐标口径（移植时最容易踩的一条）──────────────────────────────────
 * castleKit 的三个 maker **产绝对世界坐标**：
 *   · 大门 / 塔群：锚在 `GATE.z = −358.5`（门楼中心 z），底面 y=0、x 关于 0 对称；
 *   · 主殿：锚在 `MAIN_HALL.z = −1300`（立面 z），底面 y=0、x 关于 0 对称。
 * 所以摆放前必须先把几何归一到「局部原点 = 路面/地面中心」：`translate(0, 0, −zAnchor)`。
 * **y 绝不做 bbox 归一** —— 大门自带一块 y −70..0 的崖体承托板，按 bbox min 归一会把
 * 整座门楼抬到 70m 高空（见 `outsideCrop` 注释，这块板本身也按越界件丢掉）。
 *
 * ── 朝向语义（与旧仓 applyFrame 一致）───────────────────────────────────
 * 旧仓世界系「车沿 −z 行驶、车头 = −Z」，城门/主殿前脸朝 +z = 来车方向。本仓 track
 * 帧的局部 +Z 是前进方向，所以要让新局部坐标系里「局部 −Z = 前进方向」（⇒ 建筑前脸
 * 朝来车），基向量取 `(−rightH, upH, −tangent)`（det 仍 +1，纯旋转不是镜像；
 * `rightH/upH` 是本文件自建的水平正交基，**不用 `frame.up`** —— 见 `frameMatrix` 注释）。
 * 三栋建筑的前脸都落在局部 +Z。`yaw` 是**帧之后再绕局部 Y 的偏转**（只有主殿用）。
 *
 * ── 材质与 DC ──────────────────────────────────────────────────────────
 * `StoneBuckets` 五族 → 四个材质 + 火焰（映射见 `FAMILY_OF`）：
 *   ashlar（白石，ashlar 石砌贴图）/ gold（鎏金 metal .85）/ dark（近黑洞口内壁）/
 *   flame（MeshBasic 自发光）。
 * castleKit 还会往桶上挂 wall/grey/pave/roof/marble/wood/glass/door/agedGold 等变体桶
 * （旧仓由 castle.ts 的 `absorb()` 逐个提交 = 每桶 +1 DC）。地标只需要「低密度观景」
 * 精度，故按语义折进上面四族（见 `FAMILY_OF` 的取舍理由）。
 *
 * 全场 5 个 mesh（为什么是 5 见构造函数里的 DC 推导）：
 *   ashlar 近景（castShadow=true）/ ashlar 远景 / gold / dark / flame
 *   ⇒ 整帧 **+9 DC**（本管线每个可见 mesh 在整帧口径记 2 个 call）。
 *
 * ── 预算纪律 ───────────────────────────────────────────────────────────
 * 实测（`#assembled` 口径，等价于浏览器里 `sceneStats` 的逐 mesh 读数）：
 *   landmark-ashlar 3,496 / ashlar-far 13,420 / gold 29,176 / dark 9,988 /
 *   flame 392 ⇒ 合计 **56,472 tri**（预算 +350k，用掉 16%）。
 * 远景一律 `setDetailLevel(true)` 降装饰密度（**只降密度、不改几何尺寸**，castleKit
 * 铁律 33），近景大门走高配；`tier === 'low'` 时近景也降（总数约 −40%）。
 * ⚠ 别用「三个 maker 各自 tri 相加」复核本文件：`castleKit` 的桶里带模块级状态
 * （`setDeepFar` / 低配档 / 变体桶），同一档位下单次调用与在 `new Landmarks()` 流程里
 * 调用的读数会差零点几 %（实测 ashlar 近景：单测 3,525 vs 装配后 3,496）。
 * **以 `landmark.meshes` 的读数为唯一口径。**
 */
import * as THREE from 'three';
import { ACTIVE_ENV } from '../config/environment';
import { getTrack, type TrackMode } from '../track/nordschleife';
import { mergeSafe } from '../util/geo';
import { surfaceHeight } from '../track/surface';
import { terrainPoint, terrainY } from './Landscape';
import { createAshlarTexture } from './scene/ashlarTexture';
import { archBand, box, makeGate, makeMainHall, makeTowerGroup, setDetailLevel } from './scene/castleKit';
import type { StoneBuckets } from './scene/castleKit';
import { GATE, MAIN_HALL, TOWER_GROUP } from './scene/r28Layout';

/* ═══════════════════ 材质族（4 族 + 火焰 = ≤5 DC/组） ═══════════════════ */

type Family = 'ashlar' | 'gold' | 'dark' | 'flame';

/**
 * castleKit 各桶 → 本文件材质族。
 * · wall / grey / pave / roof / marble：都是「石质、比主体暗一档」。本轮三栋建筑里
 *   这四类合计只有 **216 tri**（塔群的 grey 变体），为把整帧 DC 压进 +10 预算，
 *   全部并入 ashlar（同贴图同石质，只差明度；216 tri 上的明度差肉眼不可辨）。
 *   ⚠ 若以后要恢复 wall 独立材质，先算 DC：多一个族 = 整帧 +2 DC（见下方「为什么 5 个 mesh」）。
 * · agedGold：做旧金 ⇒ 并入 gold；
 * · glass / wood / door：窗洞背板 / 门洞木梁 / 折叠门扇都在**近黑洞口内**，
 *   远处读不出材质差别 ⇒ 并入 dark（省 2 个 DC，且不引入透射/木纹贴图）；
 * · 未登记键兜底 ashlar（宁可读成白石，也不静默丢几何）。
 */
const FAMILY_OF: Readonly<Record<string, Family>> = {
  ashlar: 'ashlar',
  wall: 'ashlar',
  grey: 'ashlar',
  pave: 'ashlar',
  /* V128 · `roof` 由 ashlar 改投 dark（屋顶/瓦面读作深色）。
   * 机理（真机 s=3850 主视角，远景塔楼 = `landmark-ashlar-far`，664~810m）：
   *   ashlar 256² 代表 4m ⇒ texel 15.6mm；750m 处 px/m = 783/(2·750·tan27.5°) = 1.003
   *   ⇒ **1 texel = 0.0157px（每屏幕像素平均 64 texel）** ⇒ 贴图在该距离只能是纯色；
   *   而 `roof→ashlar` 让**平顶与墙同色** ⇒ 轮廓内明度近乎常数 = "米色纸板盒"。
   *   改投 dark（1a1714）后顶部整块变深 ⇒ 读作"石墙 + 深色瓦顶"。
   * ⚠ castleKit 里 'roof' 共 15 处（hall/castle/gate）⇒ 近景大门（s=200/7500）顶也会变深，已目检。 */
  roof: 'dark',
  marble: 'ashlar',
  gold: 'gold',
  agedGold: 'gold',
  dark: 'dark',
  glass: 'dark',
  wood: 'dark',
  door: 'dark',
  flame: 'flame'
};

const FAMILIES: readonly Family[] = ['ashlar', 'gold', 'dark', 'flame'];

function emptyFamilies(): Record<Family, THREE.BufferGeometry[]> {
  return { ashlar: [], gold: [], dark: [], flame: [] };
}

/* ═══════════════════ 摆放表 ═══════════════════ */

/** 地标种类：gate = 单座门楼；castle = 门楼 + 塔群复合体；hall = 主殿 */
type LandmarkKind = 'gate' | 'castle' | 'hall';

export interface Placement {
  kind: LandmarkKind;
  /** 弧长（m） */
  s: number;
  /**
   * 横向偏移（m）。**正值 = 行进方向的左侧**，0 = 门洞跨路。
   *
   * ⚠ 为什么不是「右」：本仓 `TrackFrame.right` 的公式是 `(t.z, 0, −t.x)` = `up × t`，
   * 而右手系的「右」应是 `t × up`（两者反号）⇒ 该字段名与几何语义相反，实际指向左手侧。
   * 实证：s=4930 / 17430 / 19300 的 lateral>0 件在 chase 机位截图上全部出现在**画面左岸**
   * （`.qa/nr/d3/castle1_far.png` / `castle2_far.png` / `hall_far.png`）。
   * 这里照抄同一套横向定义（与 `terrainPoint` 同源），只把符号含义写清楚；
   * 三条塔群用了 +70 / −70 / +70 左右交替，观感上两岸都有地标。
   */
  lateral: number;
  /** 等比缩放 */
  scale: number;
  /** 帧之后绕局部 Y 的额外偏转（rad）；0 = 建筑前脸朝来车（旧仓 applyFrame 语义） */
  yaw: number;
  /**
   * 底面再下沉量（m）。**只对门楼（kind 'gate'）生效**：门洞跨路、底面取路面
   * （frame.center），负值把塔墩埋进路肩外地形。
   * ⚠ 城堡/主殿（kind 'castle'/'hall'）**忽略本值**：底座由 `frameMatrix` 按
   * `terrainSpanUnder` 对齐地面接触足迹（城堡 = 门楼 + 翼墙**并集**，翼墙 y∈[0,29]
   * 触地）的地形高点（`FOUNDATION.embed`），下坡侧高差由 `foundationBuckets` 的
   * 基座/挡土墙桥接 —— 旧 sink 按塔群全足迹 6m 跨度反解，会把触地的门楼/翼墙
   * 过度下沉（"插在地里"），故不再使用。
   */
  sink: number;
  /** 是否投影（只有近景大门给 true；远景件投影只白烧 shadow pass） */
  castShadow: boolean;
}

/**
 * 摆放真源（要调位置只改这张表）。
 *
 * **大门 ×2（lateral 0）**：`makeGate()` 实高 55m、半宽 17.5m、门洞净宽 20m > 路面
 * 14.8m ⇒ 门洞跨路不侵路面。底面取**路面**（`frame.center`，即 Track.ts 路面带的
 * y=0 列），再下沉 0.9m ⇒ 两侧塔墩（|x| 10..17.5，已在路肩外缘 11.6 之外）埋进地形，
 * 门洞下沿被路面盖住。s=2400 / 13200 两处曲率实测 0.0000（直道）、横向 ±18m 地形
 * 高差 ≤0.04m（tools 探针实测）⇒ 35m 宽门楼既不会被弯道甩进路面，塔墩也不会半悬空。
 *
 * **塔群 ×3（castle）**：`makeGate()` + `makeTowerGroup()` 组成「门楼 + 钟楼 98m +
 * 铃塔 ×2 86m + 细尖塔 ×2 66m + 翼墙」的完整城堡剪影。塔群基座 y=40 是**咬合门楼
 * 体量顶 44m** 的，单独摆会悬空 40m ⇒ 必须与门楼一起摆。塔群原宽 ±97.4m（含外侧
 * 幕墙），按 `WING_CROP_X` 裁到 ±56.9m；摆到 lateral ±70 ⇒ 内缘距中线 13.1m >
 * 路肩外缘 11.6m，不侵路面/路肩。scale 0.9 ⇒ 高 93m、半宽 51m、内缘 19m 余量更大。
 *
 * **主殿 ×1**：`makeMainHall()` 立面宽 210 / 冠高 130 / 进深 76。lateral 150（探针
 * 实测地形比路面低 4.0m ⇒ 用 `terrainY` 落地）。**yaw = +π/2** 把前脸转向路心
 * （lateral>0 时路在局部 +X 方向：局部 +X = −rightH = t×up = 行进方向的右手侧），
 * 否则 210m 立面只能侧着看、正门大拱门读不出来；转 90° 后立面沿赛道铺开
 * （沿 s 跨 ±105m）、横向只占「前脸凸出 37m / 后身 77m」⇒ 实测内缘 112.9m，远离路面。
 */
const NORDSCHLEIFE_PLACEMENTS: readonly Placement[] = [
  // ── 大门 ×2（近景，跨路，高配 + castShadow；真实几何实测两处曲率 <1e-4 直道）
  { kind: 'gate', s: 2400, lateral: 0, scale: 1, yaw: 0, sink: -0.9, castShadow: true },
  { kind: 'gate', s: 13200, lateral: 0, scale: 1, yaw: 0, sink: -0.9, castShadow: true },
  // ── 城堡塔群 ×3（远景，低配，不投影；s 均按真实 OSM 20.83km 几何重标定）
  // R1 真实赛道重标定（旧合成 s=5200/9800/17800 随几何替换作废）：
  //  · Aremberg（官方 km 3.345，真实弯心）右弯外侧：s=3345 lat=+70，实测足迹净空 25m、地形跨度 2.3m；
  //  · Hohe Acht（官方 km 13.388，北环最高点）左弯外侧：s=13388 lat=-70，净空 26m、跨度 7.1m；
  //    ⚠ 旧 s=5200 在真实几何上是 Wehrseifen 发夹（R≈57m），lat=+70 的足迹距另一段路仅 43m
  //    < 塔群半宽 51m ⇒ 会与路面/护栏相撞，已移走。
  //  · Nürburg 城堡（真实 OSM way 31010481「Nürburg (Ruine)」）：投影到真实几何 s=19767、
  //    横向 +584m（赛道外侧山坡）；scale 1.6 使其在 580m 外仍能读出塔群剪影（实测足迹净空 484m）。
  { kind: 'castle', s: 3345, lateral: 70, scale: 0.9, yaw: 0, sink: -2.4, castShadow: false },
  { kind: 'castle', s: 13388, lateral: -70, scale: 0.9, yaw: 0, sink: -2.4, castShadow: false },
  { kind: 'castle', s: 19767, lateral: 584, scale: 1.6, yaw: 0, sink: -1.2, castShadow: false },
  // ── 主殿 ×1（远景，低配，不投影；前脸转向路心；Döttinger Höhe 末段 s=19500 直道外侧）
  // C3：s=19500 lat150 处地形向远离路一侧急降（前段 min −14.33 / 后段 min −15.56），
  // sink −1.2 时后段（低矮后排）悬空 ~1.9m。加深到 −2.8：前段（可见主立面）埋 0.5m+
  // 触地，后排远处残余悬空 ≤0.3m（后段是 30m 低排，藏在高 96m 前脸之后）。
  { kind: 'hall', s: 19500, lateral: 150, scale: 1, yaw: Math.PI / 2, sink: -2.8, castShadow: false }
];

/**
 * 南环（Südschleife 7.747 km）地标摆放 —— 与北环同构的 6 处（大门×2 / 塔群×3 / 主殿×1）。
 *
 * s 按 suedschleife.ts 的 SUED_WAYPOINTS 走向映射（0..7747；探针实测曲率/净空）：
 *  · 起点直道入口大门 s=200（曲率 0.0004，直道）——起跑即穿门楼；
 *  · Südkehre 发夹城堡 s=936（lateral −70）——发夹外弯一侧，塔群内缘 18.8m 不侵路面；
 *  · Müllenbach 发夹城堡 s=3495（lateral +70）——南环标志性发夹；
 *  · V36 满铺：第 3 座城堡 s=2145（lateral +70，右弯外侧）——左岸分布与北环同构；
 *  · 长爬坡主殿 s=4708（lateral +120，yaw π/2 立面沿坡铺开）——爬坡高点主殿剪影；
 *  · 回程直道大门 s=7500（曲率 0.0009，直道）——北端回程、收尾前穿门楼。
 *
 * 南环地形比北环窄 ⇒ 塔群保持 lateral ±70（同北环，护栏外净空 +7.8m，实测全环最近
 * 中心线 70m，发夹不把另一段路带进塔群足迹）；主殿收窄到 120（北环 150，南环爬坡
 * 走廊 x≤400 更挤，净空 +3.8m 保守 / 实际立面横向仅 37m ⇒ 净空 >70m）。
 * sink 沿用北环量级（gate −0.9 / castle −2.4 / hall −2.8）。
 */
const SUEDSCHLEIFE_PLACEMENTS: readonly Placement[] = [
  // ── 大门 ×2（近景，跨路，高配 + castShadow）
  { kind: 'gate', s: 200, lateral: 0, scale: 1, yaw: 0, sink: -0.9, castShadow: true },
  { kind: 'gate', s: 7500, lateral: 0, scale: 1, yaw: 0, sink: -0.9, castShadow: true },
  // ── 城堡塔群 ×3（远景，低配，不投影）
  // V36 满铺：第 3 座 s=2145（curv −0.0061 右弯，弯外侧=行进方向左侧 lat +70）。
  //   · 落点探针（南环 track）：足迹 span 6.17m，sink 反解 −2.37 ≈ 现有 −2.4 ⇒ 用 −2.4
  //     让基座底（−15.20）微埋足迹最低点（−15.17）0.03m 触地；近侧埋 6.2m 读作嵌进山坡；
  //   · 内缘 = 70 − 51.2（scale0.9 半宽）= 18.8m > 路肩外缘 11.6m，不侵路面/路肩；
  //   · 避让：距城堡 936=1209m / 城堡 3495=1350m / 主殿 4708=2563m / 大门 7500=5355m /
  //     起点门 200=1945m / Müllenbach 看台 3505=1360m，全部 > 避让窗口 300m；
  //   · 分布：左岸（s2145+s3495+主殿 4708）右岸（s936），与北环「左多右少」同构。
  //   · ⚠ 勿用 s5275（span 7.81m 太陡，sink 需 −4.44 近侧埋 7.8m，观感半埋过多）。
  { kind: 'castle', s: 936, lateral: -70, scale: 0.9, yaw: 0, sink: -2.4, castShadow: false },
  { kind: 'castle', s: 2145, lateral: 70, scale: 0.9, yaw: 0, sink: -2.4, castShadow: false },
  { kind: 'castle', s: 3495, lateral: 70, scale: 0.9, yaw: 0, sink: -2.4, castShadow: false },
  // ── 主殿 ×1（远景，低配，不投影；前脸转向路心）
  { kind: 'hall', s: 4708, lateral: 120, scale: 1, yaw: Math.PI / 2, sink: -2.8, castShadow: false }
];

/** 按赛道模式选地标表（北环默认；南环走 SUEDSCHLEIFE_PLACEMENTS） */
function placementsFor(mode: TrackMode): readonly Placement[] {
  return mode === 'suedschleife' ? SUEDSCHLEIFE_PLACEMENTS : NORDSCHLEIFE_PLACEMENTS;
}

/**
 * 越界件裁剪阈值（|x|，m）。`TOWER_GROUP.wing.xEnd = 55` 是翼墙设计外缘，但
 * `makeTowerGroup` 之后还有一段「画幅 1/3 之外也得有东西」的外延幕墙/角塔一路铺到
 * 97.4m —— 作独立地标时那圈墙毫无用处（内缘会横穿路面）。判据取「部件 bbox 完全
 * 落在 ±WING_CROP_X 内」，**只整件丢、不按顶点裁**（切开外壳件会留单面薄壳）。
 * 同一条判据顺手丢掉大门那块 |x|≤72 的崖体承托板（y −70..0；本仓地形无峡谷）。
 * ⚠ 主殿**不得**套用（立面设计宽就是 210m）。
 */
const WING_CROP_X = 57;

/* ═══════════════════ V55 拱门接触阴影（AC 式低角投影贴花） ═══════════════════
 * 根因（子代理诊断闭环）：shadow 相机 ortho=±10m 跟随车，门楼 35×55m 两个方向都
 * 远超横截面视锥 → 拱门在 VSM 深度纹理无深度 → 完全不投影（车 2×1.85m 在视锥内，
 * 投影正常）。且 12° 低角影长 ≈207m，即使放大视锥也包不住（子代理已证伪放大 ortho
 * 方案：texel 密度不变需 mapSize² 同比放大，违背 P0）。唯一干净解 = **静态烘焙
 * 接触阴影贴花**（零 shadow pass 成本：不投影不接收），拱门 castShadow 同步改 false
 * （消除「想投影却进不了视锥」的 3496 tri 永久白烧）。
 * ⚠ 数值真源 = ACTIVE_ENV.sun（elevation 12°/azimuth 195°），影子方向 = 太阳反方向，
 * 勿硬编码（同 R26h 铁律）。 */
const GATE_SHADOW = {
  /** 贴花宽 m（= 门楼 2×halfW 17.5） */
  width: 35,
  /** 贴花长 m（#4b：缩短到建筑足迹根部；12° 物理影长 ~207-259m 远超贴花，取根部短影读作接地阴影） */
  length: 20,
  /** 中心不透明度（塔墩影带；阴天云量 0.85 影子应淡，R163 直射/环境 2.7:1，但贴花需可辨） */
  opacity: 0.75,
  /** 贴地高度（略高于路面防 z-fight） */
  y: 0.02,
  /** 门洞净宽一半 m（openW 24/2=12，透光亮缝） */
  openHalf: 12,
  /** #4b 贴花拖出方向的最大横向漂移（m，防拖出路肩到草地；s=13200 原沿路贴花与影向失配 80.3°） */
  maxLatDrift: 3
} as const;

/** 拱门投影烘焙贴图（canvas 程序化，零外部资产）：
 *  横向 u = 门楼轮廓（中央门洞透光亮缝 |x|<12 + 塔墩暗带 12..17.5）；
 *  纵向 v=0 拱门底部（接触阴影强）→ v=1 影子远端（衰减归零）。 */
function createGateShadowTexture(): THREE.CanvasTexture {
  const W = 64;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const halfW = GATE_SHADOW.width / 2; // 17.5
  const openH = GATE_SHADOW.openHalf; // 12
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1); // 0 底部 → 1 远端
    // 纵向：底部接触阴影强，前 20% 保持，之后线性衰减到 v=0.85 归零
    const lenA = v < 0.2 ? 1 : Math.max(0, 1 - (v - 0.2) / 0.65);
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const xm = (u - 0.5) * 2 * halfW; // 横向世界 m（−17.5..17.5）
      const ax = Math.abs(xm);
      // 横向轮廓：塔墩带 [12,17.5] 满强（落草地/路缘，基部边缘可见）/ 门洞透光 <12
      // 为路面+路缘主阴影（人眼主要看这里）——alpha 0.45 保证深色沥青上可读（×opacity 0.6 ≈ 0.27）
      // ⚠ 塔墩带阴影恰被塔身自身遮挡（塔宽=贴花半宽），可见阴影由门洞透光区主导
      const latA = ax >= openH && ax <= halfW ? 1 : ax < openH ? 0.7 : 0;
      const a = latA * lenA;
      const p = (y * W + x) * 4;
      img.data[p] = 0;
      img.data[p + 1] = 0;
      img.data[p + 2] = 0;
      img.data[p + 3] = Math.round(255 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 影子方向（世界 XZ 水平投影，= −sunDirection 的水平分量归一化）。
 *  数值真源 = ACTIVE_ENV.sun（elevation 12°/azimuth 195°），勿硬编码（同 R26h 铁律）。
 *  实测：sunDirection=(−0.253,0.208,−0.945) ⇒ 影向水平投影 = (0.259,0,0.966)。 */
function shadowDirXZ(): { x: number; z: number } {
  const sun = ACTIVE_ENV.sun;
  const phi = THREE.MathUtils.degToRad(90 - sun.elevationDeg);
  const theta = THREE.MathUtils.degToRad(sun.azimuthDeg);
  // sunDirection = setFromSphericalCoords(1, phi, theta)（Environment.ts directionFromSun 同式）
  const sx = Math.sin(phi) * Math.sin(theta);
  const sz = Math.sin(phi) * Math.cos(theta);
  const dx = -sx;
  const dz = -sz;
  const len = Math.hypot(dx, dz) || 1;
  return { x: dx / len, z: dz / len };
}

/* ═══════════════════ #4a+#2 城堡/主殿接地接触阴影 ═══════════════════
 * 根因（review-visual 实锤）：castle×3 + hall×1 全部 castShadow=false（ashlar-far，
 * L475）且 buildGateShadows 只服务 kind==='gate' ⇒ 4 栋大建筑零投影/零接地阴影，
 * 远观读作「悬浮」（与「悬浮建筑」报障同观感根因）。
 * 修法（零 shadow pass）：与拱门同思路的静态烘焙**足迹接地阴影贴花**——贴合地形、
 * 中心（建筑底部）峰值暗、向边缘淡出，读作「墙根接地暗带」，消除悬浮观感。
 * 只作用于 castle/hall（山坡上，用 terrainY 贴合）；门楼跨路走 buildGateShadows。
 * 成本：当前赛道 4 处合批 1 mesh（+2 DC），共享 1 张 64² 烘焙贴图，零额外 shader 采样。 */
const CASTLE_SHADOW = {
  /** 中心峰值不透明度（0.35~0.45 取中；草地/山坡上 0.4 可辨且不压黑） */
  peak: 0.4,
  /** 贴地高度（防 z-fight + 覆盖地形波浪面心弓高；0.02 时贴花深向角部面心穿地 0.035m，
   *  提至 0.049 ⇒ 面心 ≥ −0.01 且顶点 ≤ 0.05（浮点精度留余量）。城堡/主殿 70~150m 远景，
   *  ~5cm 抬升在草地起伏中不可见） */
  y: 0.049
} as const;

/** 建筑足迹接地阴影烘焙贴图（canvas 程序化，零外部资产）：
 *  方形（切比雪夫）距离 d=0 中心 / d=1 边缘，alpha = peak×(1−d) ⇒ 中心峰值、边缘 0。 */
function createCastleShadowTexture(): THREE.CanvasTexture {
  const W = 64;
  const H = 64;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      const d = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2;
      const a = CASTLE_SHADOW.peak * Math.max(0, 1 - d);
      const p = (y * W + x) * 4;
      img.data[p] = 0;
      img.data[p + 1] = 0;
      img.data[p + 2] = 0;
      img.data[p + 3] = Math.round(255 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ═══════════════════ 基座/挡土墙（C4：贴地修复） ═══════════════════ */

/**
 * 城堡/主殿的石砌基座（= 挡土墙 + 台基）参数。
 *
 * 根因（像素级 QA 南环 s=2145/4560/7360 等）：flat 底座的建筑落在横坡/爬坡上，
 * 底座只按「足迹最低点触地」反解 sink ⇒ 上坡侧整栋埋进山体（"插在地里"）、
 * 下坡侧靠 hf 微起伏出现缝隙（"轻微悬空"），且墙底直接切草地、无基座过渡。
 * 南环主殿（s=4708）最重：210m 立面沿爬坡铺开，足迹地形跨度 9.0m ⇒
 * 低端悬空 2.96m、高端埋 6.07m（probe 实测）。
 *
 * 修法（只在本文件，零 DC / 12 tri/座）：
 *   ① 底座整体 Y 对齐**地面接触足迹**的地形**高点**（`terrainSpanUnder` 探针）——
 *      消除"插在地里"（不再整栋埋进山体，只微嵌入 `embed`）；
 *   ② 底座下加一圈**石砌基座/挡土墙**（`foundationBuckets`），顶面随底座、向下
 *      深到地形**低点**之下 `margin` —— 消除"轻微悬空"，并给出墙底→草地的
 *      "地基/挡土墙过渡"。
 * 基座深随地形自反解（`terrainSpanUnder` 是唯一真源，与地形网格同源），
 * 不写死 —— 换赛道/改摆位都自动贴合地面。
 *
 * ⚠ 基座是**纯盒体**（12 tri），只作用于非门（城堡/主殿）；门楼跨路（lateral 0）
 * 底面本就在路面（frame.center），不需要也**不能**加（会封死车道）。
 */
const FOUNDATION = {
  /** 底座顶嵌入地形高点的量（m，世界系）：建筑轻微"坐"进土里，不留缝 */
  embed: 0.5,
  /** 基座底再低于地形最低点的余量（m）：保证基座底埋进土里、任何角度不悬空 */
  margin: 1.0,
  /** 基座外扩（m，局部系，随 scale 缩放）：比足迹略宽，读作一圈可见石砌台基 */
  outset: 0.6
} as const;

/**
 * 建筑**地面接触足迹**的半幅（沿 s / 沿 lateral，m，世界系）——基座和地形探针都用它。
 *
 * 城堡取「门楼 + 翼墙」并集：
 *   · 门楼（makeGate）±halfW 17.5 × depth 14 触地；
 *   · 翼墙（castleKit `box('ashlar', w, h=29, d=8, …)`）**实际 y∈[0,29] 触地**（旧注释
 *     「翼墙基座 y=40 不触地」是**误判**——那是钟楼 `clock.baseY=40`，不是翼墙），并
 *     横向延伸至 ±WING_CROP_X(57)×scale（含端墙帽 56.5）⇒ 足迹 dl 必须扩到 ±57，
 *     否则落在下坡侧的翼墙外端悬空（旧按门楼足迹反解，6/6 处悬空 0.43~1.98m）。
 *   · ds 取门楼进深（14 > 翼墙 8，覆盖两者 + 基座 z 范围，避免基座前后沿漏采样）。
 * 主殿是整体落地（frontW 88 前段 + 两翼 ±105 都是 y 起 0 的墙），足迹取全立面 × 全进深；
 * yaw=π/2 ⇒ 立面(210)沿 s、进深(76)沿 lateral。
 */
function groundFootprintHalf(p: Placement): { ds: number; dl: number } {
  if (p.kind === 'hall') {
    return { ds: (MAIN_HALL.facadeW / 2) * p.scale, dl: (MAIN_HALL.depth / 2) * p.scale };
  }
  if (p.kind === 'castle') {
    // 城堡：地面接触 = 门楼（±17.5 × 14）+ 翼墙（y∈[0,29] 触地，横向 ±WING_CROP_X、进深 8）。
    // dl 扩到 ±WING_CROP_X（覆盖翼墙外缘 55 + 端墙帽 56.5）；ds 取门楼进深（14 > 翼墙 8）。
    return { ds: (GATE.depth / 2) * p.scale, dl: WING_CROP_X * p.scale };
  }
  // gate：地面接触 = 门楼
  return { ds: (GATE.depth / 2) * p.scale, dl: GATE.halfW * p.scale };
}

/** 足迹下方地形高程 min/max（与地形网格同源的 17×17 探针，构建期一次，代价可忽略） */
function terrainSpanUnder(
  p: Placement,
  half: { ds: number; dl: number }
): { min: number; max: number } {
  const N = 8;
  let min = Infinity;
  let max = -Infinity;
  for (let i = -N; i <= N; i += 1) {
    for (let j = -N; j <= N; j += 1) {
      const y = terrainY(p.s + (i / N) * half.ds, p.lateral + (j / N) * half.dl);
      if (y < min) min = y;
      if (y > max) max = y;
    }
  }
  return { min, max };
}

/* ═══════════════════ C 阶段 · 主殿立面细节（C1） ═══════════════════ */

/**
 * C1 主殿立面细节尺寸（makeMainHall 内部 `wingH = 62` / `frontH = 96` 的可见读法）。
 * ⚠ 这两个数在 castleKit 是**局部 const**（未导出），本文件按规格 C1 的
 * 「0.8×0.8×立面高 / 每 ~12m 一根 / 每 ~24m 一组」重新表达。改 castleKit 的翼墙高
 * 必须同步本常量（同 R12 铁律：改 extrude/尺寸真源必须同步依赖方）。
 */
const HALL_WING_H = 62; // 主殿翼墙高（= 0.65 × frontH 96）
/** 翼墙窗龛带中心高：窗列顶（y40 + rise8 + cusp0.7 = 48.7）之上、叠涩（y62）之下 */
const HALL_NICHE_Y = 53;
/** 窗龛内衬（box 凹槽）尺寸：宽 ~2m × 高 ~7m */
const HALL_NICHE_W = 2;
const HALL_NICHE_H = 7;
/** 中央段门楼两侧（x ±10..±44）窗龛带中心高（避开下方门拱饰、上方 y52 加密带） */
const HALL_CENTRAL_NICHE_Y = 23.5;

/* ═══════════════════ 组装 ═══════════════════ */

export class Landmarks {
  private readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  /** 当前赛道的地标表（构造时按 mode 选定，之后不变） */
  private readonly placements: readonly Placement[];

  /**
   * @param lowDetail 低质量档：近景大门也降装饰密度（几何尺寸逐位不变）
   * @param mode 赛道模式（北环默认 / 南环走 SUEDSCHLEIFE_PLACEMENTS）
   */
  constructor(scene: THREE.Scene, lowDetail = false, mode: TrackMode = 'nordschleife') {
    this.group.name = 'landmarks';
    this.placements = placementsFor(mode);

    // 近景组（castShadow=true）/ 远景组分开合批：castShadow 只能逐 mesh 给
    const near = emptyFamilies();
    const far = emptyFamilies();

    for (const p of this.placements) {
      // 远景走低配。setDetailLevel 是 castleKit 的模块级开关 ⇒ 必须在 **build 之前**置位
      setDetailLevel(lowDetail || !p.castShadow);
      this.buildPlacement(p, p.castShadow ? near : far);
    }
    setDetailLevel(false); // 归还默认档，别的模块再调 castleKit 不会拿到低配

    /* ── 材质 ────────────────────────────────────────────────────────────
     * ashlar 石砌贴图：新仓 D2 的 `scene/ashlarTexture`（256²，4 砖宽 × 6 皮 ⇒
     * **4m × 4m 一个周期**）。castleKit 的 `planarUV` 把 u,v 写成
     * 「米 / STONE_TILE_METERS[kind]」（ashlar 1.2 / wall 2.4 …），所以纹理 repeat
     * 要取 `tile / 4` 才能让砌块回到 4m 世界周期：ashlar 1.2/4 = **0.3**。
     * wall 已并入 ashlar（见 FAMILY_OF），那部分 UV 按 2.4 算 ⇒ 砌块会小一半，
     * 但那只占 216 tri，肉眼不可辨。 */
    const ashlarTex = createAshlarTexture();
    ashlarTex.repeat.set(1.2 / 4, 1.2 / 4);
    /* V116 P2b · 亚像素摩尔纹（主殿楼板「黑白棋盘」）—— **实测 anisotropy 不是解，已回退**。
     * 目标现象：`landmark-ashlar-far`（hall，s=4708/lat=120）距 s=3850 机位 ~780m，楼板/
     *   屋面（castleKit `planarUV` 对水平面取 u=x/tile，tile=1.2m；ashlar 256² 代表 4m×4m
     *   ⇒ 单皮砖 0.67m）读出黑白棋盘。@780m、55°vfov/918px ⇒ 955 px/rad ⇒ 0.67m = **0.85px**。
     * 实测（真机 s=3850 同机位 A/B，主殿区 250×190 crop）：
     *   anisotropy 4（本行现状）→ 4px tile std 中位 **1.20**；
     *   anisotropy **16**（`Math.min(aniso, maxAnisotropy)`，three 上传时自动钳）→ **1.38（+15%，更花）**。
     * 机理：0.85px 的砖距已越过 Nyquist，各向异性把长轴方向的 mip 选得更细 ⇒ 砖缝被
     *   **锐化**回来，拍频反而更强（各向异性治的是"方向性模糊"，不治"低于像素周期的图案"）。
     * ⇒ 正确解不是抬 anisotropy，而是**让远档地标用更粗的砖距**（单皮 ≥2px，即 repeat ÷3~4，
     *   需要给 far family 单独一份纹理实例 = +1 texture，属下一轮改动），或 far family
     *   anisotropy=1（纯 mip 平均，但会连带糊掉与它共用本纹理的**近景**大门石砌，故也不可取）。
     * ⚠ 本行保持 createAshlarTexture() 里的原值 4（`scene/ashlarTexture.ts:80`），未改。 */
    this.textures.push(ashlarTex);

    const mats: Record<Family, THREE.Material> = {
      ashlar: new THREE.MeshStandardMaterial({
        map: ashlarTex,
        color: 0xe5dcd9,
        roughness: 0.82,
        metalness: 0.05,
        envMapIntensity: 0.55
      }),
      gold: new THREE.MeshStandardMaterial({
        color: 0xa2771d,
        roughness: 0.22,
        metalness: 0.95,
        envMapIntensity: 1.0
      }),
      // R17 · dark 0x1a1714 → 0x2a2620：线性反照率 ≈0.011 → ≈0.025（+~2.3 档）。V128 把
      //  glass/wood/door/roof 全并入 dark 后，阴天 12° 漫射下窗龛/瓦顶读作**纯黑剪影**——
      //  真实深色凹龛/湿瓦顶在阴天仍有 0.05~0.12 环境反照（0x2a2620 线性 ≈0.025 偏保守，
      //  保住 V128"屋顶深色"方向，只除"黑洞"感）。780m 外主殿窗龛不再读作镂空贴纸。
      dark: new THREE.MeshStandardMaterial({ color: 0x2a2620, roughness: 1, metalness: 0 }),
      // 火焰：UnrealBloom threshold .72 只吃线性亮度 > .72 的像素，0xffb020 单独用线性
      // 亮度 ≈ .52 不出辉光 ⇒ 按旧仓口径（brake-v800 castle.ts 的 ×2.4）乘 2.2
      flame: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb020).multiplyScalar(2.2) })
    };
    for (const f of FAMILIES) this.materials.push(mats[f]);

    /* V128 · far 组专用 ashlar 材质（**零 DC**：`landmark-ashlar` 与 `landmark-ashlar-far` 本就是
     * 两个独立 mesh ⇒ 换材质不增 mesh/DC，只多一个 program）。
     * 依据：远景地标在 664~810m，px/m ≈ 1.0 ⇒ 只能读**色调**，读不出砖缝（texel 0.0157px）。
     * 原 `e5dcd9`（米白）在漫射光下读作"米色纸板"；压到 `b9b2a8`（灰石）+ roughness 0.90。
     * **近景组保持 e5dcd9 不动**（s=200/7500 的路边大门）。
     * ⚠ clone 共享 map 引用 ⇒ 不动贴图、不动 fixture。 */
    const ashlarFarMat = mats.ashlar.clone() as THREE.MeshStandardMaterial;
    ashlarFarMat.color.setHex(0xb9b2a8);
    ashlarFarMat.roughness = 0.9;
    /* R7 · 远景粗砖贴图（修 V116 登记的地标远景「黑白棋盘」摩尔纹，**零 tri 零 DC**）：
     *   病根见上段注释：ashlar 单皮 0.67m 在 780m 处只有 0.85px，越过 Nyquist 形成拍频。
     *   解法 = 只给 far 材质一份独立贴图实例，repeat 从 0.3（4m 周期）降到 0.075（16m 周期，
     *   单皮 2.67m ⇒ 同机位 ≈3.4px > 2px），近景大门仍用原 4m 细砖不动。
     *   贴图内容同一套 createAshlarTexture()（256² 4×6 皮，仅 repeat 不同；+1 texture 上传）。
     *   ⚠ 不改 createAshlarTexture 内部（anisotropy=4 / 内容逐位不变），不动 near 材质。 */
    const ashlarFarTex = createAshlarTexture();
    ashlarFarTex.repeat.set(1.2 / 16, 1.2 / 16);
    ashlarFarMat.map = ashlarFarTex;
    this.textures.push(ashlarFarTex);
    this.materials.push(ashlarFarMat);

    const submit = (
      name: string,
      fam: Family,
      parts: THREE.BufferGeometry[],
      castShadow: boolean,
      matOverride?: THREE.Material
    ): void => {
      if (parts.length === 0) return;
      const geo = mergeSafe(parts);
      this.geometries.push(geo);
      const mesh = new THREE.Mesh(geo, matOverride ?? mats[fam]);
      mesh.name = `landmark-${name}`;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = fam !== 'flame';
      // 地标单 mesh bbox 跨 200m+（塔群与主殿分散在 20km 环线上），视锥剔除必然失效 ⇒
      // 直接关掉，省下每帧的 bbox 变换。
      mesh.frustumCulled = false;
      this.group.add(mesh);
    };

    /* ── 为什么是 5 个 mesh（DC 口径）──────────────────────────────────────
     * 实测（同机位开/关地标的整帧差，`.qa/nr/d3/ab.json`）：本管线**每个可见 mesh
     * 在整帧口径里记 2 个 draw call**（D2 的 91 DC 也是这个口径，含阴影/postfx 全屏
     * pass），8 mesh 的旧配实测 **+15 DC**，超了 +10 预算。
     * ⇒ 收敛到 5 个 mesh：
     *   ① ashlar（近景大门，castShadow=true —— 门楼横跨路面的投影是这个地标唯一的
     *      "落地感"来源，保留）；② ashlar-far（塔群 + 主殿）；③ gold（近+远合批）；
     *   ④ dark（近+远合批）；⑤ flame（近+远合批，自发光不投影 —— 投影会把火光投成黑块）。
     * 只有 ① 投影：gold/dark 的券线与洞口在门楼体量的影子里本来就重叠，
     * 去掉它们的投影在观感上无差（实测截图对比见 .qa/nr/d3/）。
     * 整帧代价 = 4×2 + 1 = **+9 DC**。 */
    // V55：拱门 castShadow 改 false（子代理诊断闭环：近景大门 3496 tri 每帧白烧进
    // shadow pass，但门楼 35×55m 远超 shadow 相机 ±10m 横截面视锥，永远被 clip、
    // 永不投影 —— 永久无效成本）。拱门投影由 buildGateShadows() 静态烘焙贴花补偿。
    submit('ashlar', 'ashlar', near.ashlar, false);
    submit('ashlar-far', 'ashlar', far.ashlar, false, ashlarFarMat); // V128 · far 专用压暗材质
    submit('gold', 'gold', [...near.gold, ...far.gold], false);
    submit('dark', 'dark', [...near.dark, ...far.dark], false);
    submit('flame', 'flame', [...near.flame, ...far.flame], false);

    // V55：拱门接触阴影贴花（4 座合批 1 mesh，+2 DC，零 shadow pass 成本）
    this.buildGateShadows();
    // #4a+#2：城堡/主殿接地接触阴影（castle×3+hall×1 合批 1 mesh，+2 DC，零 shadow pass 成本）
    this.buildCastleShadows();

    scene.add(this.group);
  }

  /** `castleKit` 桶 → 归一化 → 换到赛道帧 → 折进材质族 */
  private buildPlacement(p: Placement, out: Record<Family, THREE.BufferGeometry[]>): void {
    const builders: StoneBuckets[] = [];
    if (p.kind === 'hall') {
      builders.push(makeMainHall());
      // C1：主殿立面细节（扶壁柱/窗龛/檐口压顶）——在 makeMainHall 产出坐标系生成，
      // 走同一套归一化+帧矩阵 ⇒ 并入 ashlar-far / dark mesh（**+0 DC**）。
      builders.push(this.hallFacadeBuckets());
    } else {
      builders.push(makeGate());
      // P1：门楼券线 + 立面浮雕（券线/拱脚柱头/壁柱/窗龛线脚）——在 makeGate 产出坐标系
      // 生成，走同一套归一化 + 帧矩阵 ⇒ 并入 ashlar/dark 桶（**+0 DC**）。所有门楼（含南环）共用。
      builders.push(this.gateFacadeBuckets());
      // 塔群坐在门楼体量上（基座 y=40 咬合 massTop=44）⇒ 必须与门楼一起摆
      if (p.kind === 'castle') {
        builders.push(makeTowerGroup());
        // C2：塔群翼墙端头收口（±57m 裁剪面补 3m 厚端墙帽）——并入 ashlar-far（**+0 DC**）。
        builders.push(this.wingCapBuckets());
      }
    }

    // C4：城堡/主殿贴地基座（石砌台基/挡土墙）——门楼跨路不加（会封死车道）。
    // 在 maker 产出坐标系（地面 y=0）生成，走同一套归一化 + 帧矩阵 ⇒ 并入 ashlar-far
    // （**+0 DC**，每座 12 tri）。
    if (p.kind !== 'gate') {
      builders.push(this.foundationBuckets(p));
    }

    // 局部原点 = 建筑中心（x 已对称）。y 不归一：三个 maker 的「地面」都正好 y=0
    const zAnchor = p.kind === 'hall' ? MAIN_HALL.z : GATE.z;
    const m = this.frameMatrix(p).multiply(new THREE.Matrix4().makeTranslation(0, 0, -zAnchor));
    // 主殿立面设计宽 210m ⇒ 不套越界裁剪
    const crop = p.kind !== 'hall';

    for (const b of builders) {
      const rec = b as unknown as Record<string, THREE.BufferGeometry[]>;
      for (const key of Object.keys(rec)) {
        const arr = rec[key];
        if (!arr) continue;
        const fam = FAMILY_OF[key] ?? 'ashlar';
        for (const g of arr) {
          if (crop && this.outsideCrop(g)) continue;
          g.applyMatrix4(m);
          out[fam].push(g);
        }
      }
    }
  }

  /**
   * C1 主殿立面细节 —— 在 `makeMainHall` 的**产出坐标系**（前脸 z=MAIN_HALL.z=−1300、
   * 地面 y=0、x 关于 0 对称、前脸朝 +z）里生成，走 `buildPlacement` 的归一化 + 帧矩阵。
   *
   * 目标（spec C1）：打破 210m 光秃石墙（两翼 ±44..±105 是裸墙主区）。
   *   · 扶壁柱：每 ~12m 一根，0.8×0.8×立面高，前凸 0.5m（z 前脸 zFront+0.5，后缘嵌墙 0.3m）；
   *   · 尖拱窗龛：box 凹槽（暗腔内衬），宽 ~2m 高 ~7m，每 ~24m 一组；
   *   · 檐口压顶：顶沿 0.6m 收边（叠涩下沿补一道前凸压顶线）。
   * 代价：全盒体 12 tri/件，共 **~360 tri**，**+0 DC**（并入既有 ashlar-far / dark mesh）。
   * 低档守卫：装饰密度只降不涨 —— 两翼窗列（makeMainHall 内已有）低档自动降，
   * 但本组是**纯盒体**，低档不裁（box 廉价，铁律 33 只约束花格窗/卷叶类）。
   */
  private hallFacadeBuckets(): StoneBuckets {
    const b: StoneBuckets = { ashlar: [], wall: [], gold: [], dark: [], flame: [] };
    const zFront = MAIN_HALL.z; // −1300（前脸）
    // 扶壁柱/压顶中心：前凸 0.5m ⇒ 前脸 zFront+0.5、后缘嵌墙 0.3m（盒深 0.8）
    const zB = zFront + 0.1;
    const { wingInner, wingOuter } = MAIN_HALL;
    const wingCx = (wingInner + wingOuter) / 2; // 74.5
    const wingW = wingOuter - wingInner; // 61
    const h = HALL_WING_H; // 62

    /* ── 扶壁柱（每 ~12m 一根，0.8×0.8×立面高，前凸 0.5m）── */
    for (const side of [-1, 1] as const) {
      // 两翼裸墙：柱位取窗列**之间**（底窗 51.7/63.3/74.9/86.5/98.1，柱 48/60/72/84/96 避让 ≥1.2m）
      for (const bx of [48, 60, 72, 84, 96]) {
        b.ashlar.push(box('ashlar', 0.8, h, 0.8, side * bx, h / 2, zB));
      }
      // 中央段门楼两侧（x ±10..±44）扶壁柱：只到 y=52（其上 y52..96 是 R39 加密带，不再加）
      for (const bx of [18, 30, 42]) {
        b.ashlar.push(box('ashlar', 0.8, 52, 0.8, side * bx, 26, zB));
      }
    }

    /* ── 尖拱窗龛（box 凹槽内衬，宽 ~2m 高 ~7m）── */
    for (const side of [-1, 1] as const) {
      // 两翼裸墙带（y49.5..56.5）：柱间 12m 节拍，读作"竖向节奏"的连续开窗
      for (const nx of [54, 66, 78, 90]) {
        b.dark.push(box('dark', HALL_NICHE_W, HALL_NICHE_H, 0.2, side * nx, HALL_NICHE_Y, zFront - 0.05));
      }
      // 中央段门楼两侧壁龛（y20..27）：柱间开窗，与门拱饰错开
      for (const nx of [24, 36]) {
        b.dark.push(box('dark', HALL_NICHE_W, HALL_NICHE_H, 0.2, side * nx, HALL_CENTRAL_NICHE_Y, zFront - 0.05));
      }
    }

    /* ── 檐口压顶（顶沿 0.6m 收边：叠涩 y62 之下补一道前凸压顶线）── */
    for (const side of [-1, 1] as const) {
      b.ashlar.push(box('ashlar', wingW, 0.6, 0.8, side * wingCx, 61.4, zB));
    }
    return b;
  }

  /**
   * P1 门楼券线 + 立面浮雕 —— 在 `makeGate` 的**产出坐标系**（z=GATE.z=−358.5、
   * 前脸朝 +z、地面 y=0、x 关于 0 对称）里生成，走 `buildPlacement` 的归一化 + 帧矩阵。
   *
   * 目标（P1：近景大门「看得见细节提升」）——玩家高速正面相遇时让门楼读作**清晰拱门**：
   *   ① 门洞**白石券线**（archivolt 外圈）：沿门洞拱形轮廓的等厚白石线脚，凸出前脸，
   *      把既有「三层金券 + 卷叶」包进一道白石拱线 —— 门洞轮廓在 200m 外即读作清晰拱门；
   *   ② **拱脚柱头**（impost）×2：起拱线两侧塔墩内缘的白石凸线脚（强化"拱脚线"）；
   *   ③ 中央石体量**壁柱** ×2：门楣上方（y 30..44）两侧，打破这段白石带的空白；
   *   ④ 中央石体量**窗龛线脚** ×2（dark 内衬 + 白石窗楣）：金日轮两侧、翼卷之上。
   *
   * 穿模红线（勿破）：可碰撞地面物体内缘 > 11.100（走廊 9.907 + 车半宽 1.1932）。
   *   · 券线沿门洞拱形**外扩**（x ≥ openHalf=12），全在门洞开口之外 ⇒ 不侵走廊；
   *   · 拱脚柱头 x∈[11.75, 13.25]，内缘 11.75 > 11.100（余量 0.65m）⇒ clip-free；
   *   · 壁柱/窗龛在中央石体量（archWall）前脸上，贴体量、无独立悬空。
   * 代价：全盒体/单券带，共 **~166 tri/门楼**（券线 ~70 + 柱头 24 + 壁柱 24 + 窗龛 48），
   * **+0 DC**（并入既有 ashlar / dark mesh）。低档守卫：纯盒体/券线廉价，低档不裁
   * （铁律 33 只约束花格窗/卷叶类；券线是 ExtrudeGeometry，密度固定不随档位）。
   */
  private gateFacadeBuckets(): StoneBuckets {
    const b: StoneBuckets = { ashlar: [], wall: [], gold: [], dark: [], flame: [] };
    const { z, openW, openH, depth } = GATE;
    const openHalf = openW / 2; // 12（R95 起门洞净宽 24，勿回退 20）
    const zFront = z + depth / 2; // −351.5（前脸）
    const cusp = 1.5;
    const rise = openH - cusp; // 28.5（门洞尖拱矢高）

    /* ① 门洞券线（archivolt 外圈，band 0.9，**金**）：沿门洞拱形轮廓向外扩、凸出前脸
     *    0.8~1.5m，在既有「三层金券 + 卷叶」**内侧**包一道金色拱线。⚠ 阴天 12° 低光下
     *    白石券线与白石墙面同色读不出（vision 判定"浅浮雕"，拱线清晰度仅由金券提供），
     *    为达成"看得见"，券线与③壁柱一致用既有 **gold** 材质（门楼金饰带/金章/金日轮
     *    语汇，读作金券线，120m 外金色 vs 白石清晰可辨）。x≥12 全在门洞开口外（clip-free）。 */
    const archivolt = archBand(openHalf, 0, rise, 0.9, 0.7, 14, cusp, 0.35);
    archivolt.translate(0, 0, zFront + 1.5);
    b.gold.push(archivolt);

    /* ② 拱脚柱头（impost）×2：起拱线两侧塔墩内缘、凸出台基（zFront+0.6）0.8m 的白石
     *    线脚，强化"拱脚线"。x∈[11.85,13.55] > 11.100 ⇒ clip-free。 */
    for (const side of [-1, 1] as const) {
      b.ashlar.push(box('ashlar', 1.7, 1.5, 1.4, side * 12.7, 0.75, zFront + 0.7));
    }

    /* ③ 门楣壁柱 ×2（**金**壁柱）：金日轮/山花屏（x±8）两侧、券线（x12）之内的白石带，
     *    前凸 1.3m。⚠ 阴天 12° 低光下白石浮雕与白石墙面同色读不出（vision 判定"浅浮雕"），
     *    为达成"看得见"，壁柱用既有 **gold** 材质（门楼金饰带/金章/金日轮语汇，读作金壁柱，
     *    120m 外金色 vs 白石清晰可辨）。x∈[10.55,11.85] < 12（券线内缘）不重叠券线；
     *    底 31 在石体量拱形边界之上，不悬空。 */
    for (const side of [-1, 1] as const) {
      b.gold.push(box('gold', 1.3, 14, 1.3, side * 11.2, 38, zFront + 0.65));
    }
    return b;
  }

  /**
   * C2 塔群翼墙端头收口 —— 在 ±57m 裁剪面（翼墙设计外缘 x=±55 的平口断面）补
   * **3m 厚端墙帽**：与翼墙同高（TOWER_GROUP.wing.h=29）同深（8m）同材质（ashlar）。
   * bbox 56.5 < WING_CROP_X 57 ⇒ 不被 `outsideCrop` 裁掉（±57 裁剪面在端墙帽外 0.5m）。
   * 生成于 `makeTowerGroup` 产出坐标系（z=GATE.z、x 对称），走 `buildPlacement` 归一化。
   * 代价：2 × 12 tri = **24 tri**，**+0 DC**（并入 ashlar-far mesh）。
   */
  private wingCapBuckets(): StoneBuckets {
    const b: StoneBuckets = { ashlar: [], wall: [], gold: [], dark: [], flame: [] };
    const wingX = TOWER_GROUP.wing.xEnd; // 55（翼墙外缘 = 平口断面）
    const wingH = TOWER_GROUP.wing.h; // 29
    for (const side of [-1, 1] as const) {
      b.ashlar.push(box('ashlar', 3, wingH, 8, side * wingX, wingH / 2, GATE.z));
    }
    return b;
  }

  /**
   * C4 城堡/主殿贴地基座（石砌台基 + 挡土墙）——在 maker 产出坐标系（地面 y=0）生成，
   * 走 `buildPlacement` 的归一化 + 帧矩阵，并入 ashlar-far mesh（**+0 DC**，12 tri）。
   *
   * 尺寸按 `groundFootprintHalf`（地面接触足迹）取，深随地形自反解：
   *   · 顶面 = 底座（y=0，`frameMatrix` 已把底座对齐足迹地形高点 − embed）；
   *   · 底面 = 地形最低点之下 `margin` ⇒ 基座底埋进土里，任何角度不悬空；
   *   · 外扩 `outset`（比足迹略宽）⇒ 读作一圈可见石砌台基，兼防与墙底共面 z-fight。
   * 门楼（lateral 0）**不生成**：门洞跨路，基座会封死车道。
   * 城堡足迹 = 门楼 + 翼墙并集（翼墙 y∈[0,29] **触地**，横向 ±WING_CROP_X；旧注释
   * 「翼墙 y=40 起不触地」是**误判**，那是钟楼 `clock.baseY=40`）。基座盒宽覆盖
   * ±WING_CROP_X ⇒ 下坡侧翼墙外端也有一圈石砌台基/挡土墙承托，不再悬空。
   */
  private foundationBuckets(p: Placement): StoneBuckets {
    const b: StoneBuckets = { ashlar: [], wall: [], gold: [], dark: [], flame: [] };
    const half = groundFootprintHalf(p);
    const { min, max } = terrainSpanUnder(p, half);
    // 基座深（世界系）= 地形高点→低点 + 顶面嵌入 + 底面埋入余量；随 scale 换算到局部系
    const depthWorld = max - min + FOUNDATION.embed + FOUNDATION.margin;
    const depth = depthWorld / p.scale;
    const o = FOUNDATION.outset;

    if (p.kind === 'hall') {
      // 主殿：前脸 z=MAIN_HALL.z（归一后 0），进深向 −z。覆盖全立面 × 全进深 + 外扩。
      const w = MAIN_HALL.facadeW + o * 2;
      const d = MAIN_HALL.depth + o * 2;
      const cz = MAIN_HALL.z - MAIN_HALL.depth / 2;
      b.ashlar.push(box('ashlar', w, depth, d, 0, -depth / 2, cz));
    } else {
      // 城堡：地面接触 = 门楼 + 翼墙（横向 ±WING_CROP_X）。基座盒宽 = 2×WING_CROP_X
      // （恰在裁剪面 ±57 内，覆盖翼墙端帽 56.5 余 0.5m；**不用 outset 外扩**——否则
      // bbox 越 ±57 会被 `outsideCrop` 整件裁掉）⇒ 下坡侧翼墙外端由石砌台基/挡土墙承托
      // （顶面随底座、底面埋入翼墙地形最低点之下）。
      const w = WING_CROP_X * 2;
      const d = GATE.depth + o * 2;
      b.ashlar.push(box('ashlar', w, depth, d, 0, -depth / 2, GATE.z));
    }
    return b;
  }

  /** 越界件判定（见 `WING_CROP_X`）：整件丢弃，不按顶点裁 */
  private outsideCrop(g: THREE.BufferGeometry): boolean {
    g.computeBoundingBox();
    const bb = g.boundingBox;
    if (!bb) return false;
    return bb.max.x > WING_CROP_X || bb.min.x < -WING_CROP_X;
  }

  /**
   * 赛道帧 → 世界矩阵（局部 −Z = 前进方向，局部 +Y = 竖直，局部 +X 指向路心一侧）。
   *
   * ⚠ **不用 `frame.up`**：`nordschleife.ts` 的帧 up 少了一项
   * （`uy = dz*rxv` 缺 `− dx*rzv`，正确写法是 t×r），实测 s=13200 处
   * `up = (0.610, 0.790, −0.057)`、`t·u = 0.607` ⇒ 与切线不垂直、与竖直夹角 37.8°；
   * 其余取样点 0.1°~5.6°（偏差量 ∝ |dy·rzv| / |dz·rxv|，坡度噪声越大越歪）。
   * 路面带不吃 up（列 y=0）所以看不出来，但拿它做建筑基向量会把 55m 门楼拧歪 37°。
   * 本文件改用**自建正交基**（只用切线）：`rightH = ( tz, 0, −tx )` 归一（水平且与 t
   * 严格垂直），`upH = t × rightH`。t / rightH / upH 三者两两正交且单位 ⇒ 纯旋转。
   * 这条也顺手屏蔽了横倾（bank）：建筑永远竖直，比跟着路面倾斜更符合地标语义。
   *
   * 基向量取 `(−rightH, upH, −t)`（det = +1）：track 帧本身右手系，整体取反仍右手 ⇒
   * 纯旋转、不镜像。局部 −Z = 前进方向 ⇒ 建筑前脸（局部 +Z）朝来车。
   * 落地：跨路大门用**路面**高度（`frame.center`），其余用 `terrainPoint` 贴地形。
   */
  /**
   * V55 拱门接触阴影贴花（子代理诊断闭环的修复）。
   *
   * 为什么：shadow 相机 ortho=±10m 跟随车，门楼 35×55m 完全落在横截面视锥外 ⇒
   * 拱门在 VSM 深度纹理无深度 ⇒ 完全不投影（车 2×1.85m 在视锥内投影正常）。且 12°
   * 低角影长 ≈207m，放大视锥也包不住（且 texel 密度不变需 mapSize² 同比放大，违背 P0）。
   * 唯一干净解 = 静态烘焙投影贴花贴路面（零 shadow pass：castShadow/receiveShadow 均
   * false，彻底退出 WebGLShadowMap 提交）。
   *
   * 只作用于 gate（跨路、底面在路面平面）；城堡/主殿在山坡（V39 基座已接地），
   * 其接地阴影由 buildCastleShadows() 负责（#4a+#2）。
   * 成本：4 座合批 1 mesh（+2 DC），共享 1 张 64² 烘焙贴图，零额外 shader 采样
   * （MeshBasicMaterial 最简）。
   */
  private buildGateShadows(): void {
    const gates = this.placements.filter((p) => p.kind === 'gate');
    if (gates.length === 0) return;
    const track = getTrack();
    const geos: THREE.BufferGeometry[] = [];
    // 分段平面（顶点级贴合地形，路缘/路肩/草地起伏）
    const SEG = 10;
    const base = new THREE.PlaneGeometry(GATE_SHADOW.width, GATE_SHADOW.length, SEG, SEG);
    // #4b 影子方向（太阳影向水平投影）：由 ACTIVE_ENV.sun 推导（勿硬编码，R26h 铁律）。
    // 钳制横向漂移 <maxLatDrift（防拖出路肩到草地；s=13200 原沿路贴花与影向失配 80.3°）。
    const sd = shadowDirXZ();
    for (const p of gates) {
      const f = track.at(p.s);
      // 水平轨道基：切线（去 y 分量）+ 右向（rightH 公式 (t.z,0,−t.x)）
      const tl = Math.hypot(f.tangent.x, f.tangent.z) || 1;
      const tx = f.tangent.x / tl;
      const tz = f.tangent.z / tl;
      const rx = tz;
      const rz = -tx;
      // 影向分解到轨道帧，钳制横向分量（拖出末端横向偏移 ≤ maxLatDrift）
      const along = sd.x * tx + sd.z * tz;
      const maxLat = GATE_SHADOW.maxLatDrift / GATE_SHADOW.length;
      const lat = THREE.MathUtils.clamp(sd.x * rx + sd.z * rz, -maxLat, maxLat);
      // 重建钳制后拖出方向（沿路分量 + 钳制横向分量），归一化
      let ddx = along * tx + lat * rx;
      let ddz = along * tz + lat * rz;
      const dl = Math.hypot(ddx, ddz) || 1;
      ddx /= dl;
      ddz /= dl;
      const g = base.clone();
      // 放平（法线 +y）。rotateX(-π/2) 后：v=0（贴图底部，接触阴影强）端在 z=+L/2，
      // v=1（贴图远端，弱）端在 z=−L/2 —— ⚠ UV 轴向与直觉相反，踩坑勿回退。
      g.rotateX(-Math.PI / 2);
      // v=0（强）端移到原点（拱门中心），贴花向影子方向拖出
      g.translate(0, 0, -GATE_SHADOW.length / 2);
      // v=1（弱）端（z=−L）指向影子方向：rotateY 把 −Z 转到钳制后拖出方向
      g.rotateY(Math.atan2(ddx, ddz));
      // 平移到拱门中心（x/z 世界；y 由下面顶点贴合地形）
      g.translate(f.center.x, 0, f.center.z);
      // 顶点级贴合地形（surfaceHeight 唯一真源）：每顶点 world→(s,lateral)→高度。
      // ⚠ 水平平面只贴合路面（|lateral|<7），塔墩底部在路缘(+0.15)/草地(−0.385)会被
      // 盖/悬空 ⇒ 塔墩接合处仍无阴影（v55_fix2 实锤）。贴合后塔墩底部阴影连续。
      const pos = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const s = track.closestS(x, z);
        const fr = track.at(s);
        const lat = (x - fr.center.x) * fr.right.x + (z - fr.center.z) * fr.right.z;
        pos.setY(i, surfaceHeight(s, lat) + GATE_SHADOW.y);
      }
      g.computeVertexNormals();
      geos.push(g);
    }
    // 拱门接触阴影贴花（V55 修复，管线已验证：merge 几何 + 透明纹理 + alpha 渐变全通）。
    // 阴影色 = 纯黑（真投影色）；不透明度由贴图 alpha（塔墩带 1.0 / 门洞路面 0.7）× opacity 0.75，
    // 门洞路面有效 ~0.53（低日照 12° 下门洞本身被拱体遮挡，路面应显著变暗，非"透光亮缝"）。
    // ⚠ color 不能当"上色"用：纹理 RGB 是黑，color 与之相乘仍黑 —— color 仅作调试通道。
    const tex = createGateShadowTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0x000000,
      transparent: true,
      opacity: GATE_SHADOW.opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    this.materials.push(mat);
    const mesh = new THREE.Mesh(mergeSafe(geos), mat);
    mesh.name = 'landmark-gate-shadow';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2; // 透明贴花层（同车 ContactShadow）
    this.group.add(mesh);
  }

  /**
   * #4a+#2 城堡/主殿接地接触阴影（review-visual 实锤修复）。
   *
   * 为什么：castle×3 + hall×1 全 castShadow=false（远景 ashlar-far，L475）且无接触阴影
   * 贴花 ⇒ 4 栋大建筑零投影/零接地阴影，远观读作「悬浮」（与「悬浮建筑」报障同观感根因）。
   * 与拱门（V55 buildGateShadows）不同：拱门跨路用**路面** surfaceHeight 贴合；城堡/主殿
   * 在山坡上（lateral ±70 / 150），必须用 **terrainY**（= 地形网格真源，与基座
   * terrainSpanUnder 同源）贴合，否则贴花会被山坡埋/悬空。
   *
   * 贴花以**建筑足迹**为锚（castle 门楼+翼墙并集 / hall 全立面×进深，含基座外扩 outset），
   * 中心（建筑底部）峰值 alpha → 边缘 0，读作「墙根接地暗带」。方向跟随建筑朝向
   * （frameMatrix 的 q，含 hall 的 yaw=π/2）⇒ 贴花与足迹严格对齐。
   * 零 shadow pass（castShadow/receiveShadow 均 false）；当前赛道 4 处合批 1 mesh（+2 DC）。
   */
  private buildCastleShadows(): void {
    const builds = this.placements.filter((p) => p.kind === 'castle' || p.kind === 'hall');
    if (builds.length === 0) return;
    const track = getTrack();
    const geos: THREE.BufferGeometry[] = [];
    for (const p of builds) {
      const half = this.footprintHalf(p);
      // 自适应分段：每段 ≤ ~1.5m（castle/hall 山坡地形波浪 ~50m 波长/±1m 振幅，
      // 面心弓高 ∝ 段长²：8m 段 −0.21m、3m 段 −0.041m ⇒ 1.5m 段收敛到 ≥ −0.01）。
      const segW = Math.max(10, Math.ceil(half.w / 1.5));
      const segD = Math.max(10, Math.ceil(half.d / 1.5));
      const m = this.frameMatrix(p);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      m.decompose(pos, quat, scl);
      const g = new THREE.PlaneGeometry(half.w, half.d, segW, segD);
      // 放平（法线 +y）→ 建筑朝向（含 hall yaw）→ 平移到建筑中心 x/z（y 由下面顶点贴合）
      g.rotateX(-Math.PI / 2);
      g.applyQuaternion(quat);
      g.translate(pos.x, 0, pos.z);
      // 顶点级贴合地形（terrainY 唯一真源，与基座同源）：每顶点 world→(s,lateral)→高度
      const posAttr = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        const s = track.closestS(x, z);
        const fr = track.at(s);
        const lat = (x - fr.center.x) * fr.right.x + (z - fr.center.z) * fr.right.z;
        posAttr.setY(i, terrainY(s, lat) + CASTLE_SHADOW.y);
      }
      g.computeVertexNormals();
      geos.push(g);
    }
    // 建筑接地阴影贴花（与拱门同管线：merge 几何 + 透明纹理 + alpha 渐变全通）。
    // 阴影色 = 纯黑；不透明度由贴图 alpha（中心 peak → 边缘 0），材质不再乘 opacity。
    const tex = createCastleShadowTexture();
    this.textures.push(tex);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0x000000,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    this.materials.push(mat);
    const mesh = new THREE.Mesh(mergeSafe(geos), mat);
    mesh.name = 'landmark-castle-shadow';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2; // 透明贴花层（同车 ContactShadow）
    this.group.add(mesh);
  }

  /** 建筑足迹贴花尺寸（全宽×全深，含基座外扩 outset；与 groundFootprintHalf 同源但含外扩）。
   *  castle：门楼+翼墙并集（横向 ±WING_CROP_X × 进深 GATE.depth+2·outset）；
   *  hall：全立面 facadeW+2·outset × 进深 depth+2·outset（yaw=π/2 时宽沿 s、深沿 lateral）。 */
  private footprintHalf(p: Placement): { w: number; d: number } {
    if (p.kind === 'hall') {
      return {
        w: (MAIN_HALL.facadeW + FOUNDATION.outset * 2) * p.scale,
        d: (MAIN_HALL.depth + FOUNDATION.outset * 2) * p.scale
      };
    }
    return {
      w: WING_CROP_X * 2 * p.scale,
      d: (GATE.depth + FOUNDATION.outset * 2) * p.scale
    };
  }

  private frameMatrix(p: Placement): THREE.Matrix4 {
    const f = getTrack().at(p.s);
    const t = new THREE.Vector3(f.tangent.x, f.tangent.y, f.tangent.z).normalize();
    // 水平右向 = 旧仓 right 公式去掉 y 分量（(tz, 0, −tx)），与 t 严格垂直
    const rightH = new THREE.Vector3(t.z, 0, -t.x);
    if (rightH.lengthSq() < 1e-9) rightH.set(0, 0, -1); // 纯垂直路段不存在，兜底
    rightH.normalize();
    const upH = new THREE.Vector3().crossVectors(t, rightH).normalize();

    const q = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(rightH.clone().negate(), upH, t.clone().negate())
    );
    if (p.yaw !== 0) {
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw));
    }

    const pos = new THREE.Vector3();
    if (p.kind === 'gate') {
      // 门洞跨路 ⇒ 底面必须是路面（road surface = frame.center；Track.ts buildRibbon 的 y=0 列）
      pos.set(
        f.center.x + rightH.x * p.lateral,
        f.center.y,
        f.center.z + rightH.z * p.lateral
      );
      pos.y += p.sink; // 门楼贴路面再微沉（塔墩埋进路肩外地形）
    } else {
      // 城堡/主殿：底座整体对齐**地面接触足迹**的地形高点（微嵌入 embed），
      // 消除"插在地里"（旧 sink 按塔群全足迹 6m 跨度反解，把触地的门楼/翼墙过度下沉）。
      // 下坡侧的高差由 `foundationBuckets` 的基座/挡土墙桥接（"轻微悬空" + 墙底过渡）。
      const half = groundFootprintHalf(p);
      const { max } = terrainSpanUnder(p, half);
      terrainPoint(p.s, p.lateral, pos); // 只取 x/z
      pos.y = max - FOUNDATION.embed;
    }

    return new THREE.Matrix4().compose(pos, q, new THREE.Vector3(p.scale, p.scale, p.scale));
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const mt of this.materials) mt.dispose();
    for (const t of this.textures) t.dispose();
  }

  /** QA 探针：地标 mesh 清单 */
  get meshes(): readonly THREE.Mesh[] {
    return this.group.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
  }
}

/** 北环摆放表快照（单测/探针按它断言「不侵路面」等硬约束） */
export const LANDMARK_PLACEMENTS: readonly Placement[] = NORDSCHLEIFE_PLACEMENTS;
/** 南环摆放表快照（单测/探针按它断言「不侵路面」等硬约束） */
export const SUED_LANDMARK_PLACEMENTS: readonly Placement[] = SUEDSCHLEIFE_PLACEMENTS;
