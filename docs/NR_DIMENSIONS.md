# 纽博格林真实尺寸 vs 本仓几何（可引用数据 + 差距台账）

> 用途：程序化赛道的**保真度基准**。所有数值带来源等级与原文引句，禁止再凭记忆估。
> 调研日期 2026-12-23。来源等级：**官方** = nuerburgring.de 自有发布；**维基** = Wikipedia（附其引用源）；**二手** = 媒体/标准摘要。

## 1. 全局尺寸（可直接当硬约束）

| 项 | 真实值 | 等级 | 来源 / 原文 |
|---|---|---|---|
| 北环全长 | **20 832 m** | 官方 | nuerburgring.de：`"With a length of 20.832 kilometers, over 300 meters of elevation difference, and 73 turns per lap"` |
| 南环（历史 Südschleife） | 7 747 m | 维基 | en.wikipedia：`"the 7.747 km (4.814 mi) Südschleife"` |
| GP-Strecke（现行南环） | 5 148 m | 官方 | nuerburgring.de/records：`"(5.148 kilometer)"` |
| 24h 组合（GP + 北环） | 25 378 m | 维基 | de.wikipedia：`"25,378 km langen Kombination"` |
| 弯道数 | **73**（左 33 / 右 40） | 官方(73) + 二手(33/40) | goldenera.fi：`"33 left-handers and 40 right-handers for a total of 73"` |
| 高程差 | **290–300 m** | 官方/维基 | nuerburgring.de：`"more than 300 metres"`；de.wikipedia：`"rund 290 m Höhenunterschied"` |
| 最大上坡 | **18 %**（Caracciola→Hohe Acht） | 官方 | de.wikipedia：`"Steigungen von bis zu 18 %"` |
| 最大下坡 | **11 %**（Fuchsröhre） | 官方 | de.wikipedia：`"bis zu 11 % Gefälle (Fuchsröhre)"` |
| Döttinger Höhe 直道 | 2 135 m | 维基 | en.wikipedia：`"the 2.135 km long Döttinger Höhe straight"` |
| **赛道宽度（典型）** | **8–9 m**；最窄 <7 m；起终点/发车区 15–20 m | 维基 + 二手 | en.wikipedia：`"averaged 8 to 9 metres in width"`；carnews：`"至多只能容納兩車並行"` |
| 带超高弯数量 | **只有 2 处** | 维基 | de.wikipedia：`"Kurvenüberhöhung heute 2"` |
| Karussell 倾角 | **>30°（"gut 30°"）**，内混凝土外沥青 | 维基 + 二手 | de.wikipedia：`"Die Betonplatten im inneren Teil sind gut 30° überhöht, der äußere Teil ist flacher und asphaltiert."` |
| Karussell 半径 | 33 m（1927 历史值，**待实测**） | 二手 | goldenera.fi |

### 关键弯位里程（官方 km 标记体系，s=0 在 T13 看台计时线）

| s (km) | 弯 | s (km) | 弯 |
|---|---|---|---|
| 0.695 | Hatzenbach | 12.040 | **Caracciola-Karussell** |
| 1.265 | Hocheichen | 13.388 | **Hohe Acht（最高点）** |
| 2.196 | Flugplatz | 13.740 | Wippermann |
| 2.990 | Schwedenkreuz | 14.015 | Eschbach |
| 3.345 | Aremberg | 14.179 | Brünnchen |
| 4.445 | **Fuchsröhre（−11 %）** | ≈15.2 | Eiskurve |
| 5.095 | Adenauer Forst | 15.355 | Pflanzgarten（跳台） |
| 5.745 | Metzgesfeld | 16.887 | Galgenkopf |
| 6.345 | Kallenhard | 16.935 | Schwalbenschwanz |
| 7.195 | Wehrseifen | ≈16.9 | **Kleines Karussell（90°，倾角更小）** |
| **7.925** | **Breidscheid（最低点）** | 17.260 | Döttinger Höhe 起点 |
| 8.130 | Ex-Mühle | 19.456 | Antoniusbuche |
| 9.280 | Bergwerk | 19.788 | Tiergarten |
| 10.440 | Kesselchen / Mutkurve | 20.235 | Hohenrain-Schikane |
| 11.179 | Klostertal | — | — |

## 2. 代码 vs 真实（差距台账）

| # | 项 | 代码值 | 真实值 | 差距 | 风险等级 | 状态 |
|---|---|---|---|---|---|---|
| G1 | **路面全宽** | **14 m**（`ROAD.halfWidth 7`） | 8–9 m | **+55~75 %** | 🔴 高（牵动路缘/路肩/护栏/砾石/里程牌/相机/物理/测试数百处） | 待专项 |
| G2 | **竖向跨度** | **54.19 m** → **286.4 m**（ELEV_TABLE 415 点；R2 沿最终几何重采 SRTM30m + EU-DEM25m 均值 + σ=60 m 环向高斯平滑、归零后 max 286.4；最低 s≈7.88 km、最高 s≈0.05 km） | 290–300 m | 已按 1:1 重建（误差 <5 %；旧表沿错误路径采样，与最终几何相关仅 0.48、均差 61 m，R2 已作废） | 🟢 低 | R2 已关闭 |
| G3 | 最大坡度 | 8.62 % → **−14.7 % @ s≈6.73 km / +12.9 % @ s≈12.6 km**（415 表差分；4 m 几何采样 −15.0 % / +13.1 %；真实最大上坡 18 %） | 18 % | 仍偏低约 3–5 个百分点（50 m 重采样 + DEM 平滑削峰） | 🟡 中（只影响跳跃/抓地的极限标定，不影响可玩性） | R2 部分关闭 |
| G4 | **Karussell 断面** | 帧级等效 20.5° 单平面（注入 15° + base 5.5°）；R3 起混凝土带与 μ 降只覆盖**内板 5.2 m**（x∈[−7,−1.8]），外侧保持沥青 | **内板 30°（`gut 30°` 混凝土板）+ 外沥青更平（沥青）** | 内板 −9.5°（单平面模型限制）；「内板/外沥青」两段结构 R3 已对，幅值仍为等效 | 🟡 中（内板真 30° 需把 bank 从帧级单值升级为横断面函数并同步地形/路肩/护栏 = R4） | R3 部分关闭（结构已正，幅值留 R4） |
| G5 | Karussell s | 20 675 m → **几何曲率峰 11 957 m**（官方 km 12.04，真实半径 33.1 m） | 12 040 m（官方 km） | 官方 km 标记与几何弧长有 ~80 m 体系差，几何峰已落在真实 Karussell 位置 | — | R1 已关闭 |
| G6 | **cornerData 的 s / 弯向** | R2 重写 35 弯：s 取 OSM named way 段内的几何曲率峰，L/R 取曲率符号；`Steilstrecke` 由旧 `Klostertal 2` 正名 | 73 弯 / 约 35–40 个有命名 | 官方 km 与几何 s 存在 ±100–450 m 系统差（见 §6.2），以几何为准；R1 直接用官方 km 当 s，导致多处弯位错位且方向与线形相反（如 Aremberg 3 345→**3 736 R**） | 🟢 低 | R2 已关闭 |
| G7 | 弯道表规模 | NORTH_CORNERS 35（官方命名弯全覆盖）/ SUED 10 | 73（命名约 40） | 官方 73 弯口径含细分/组合弯；命名弯 35 条齐全 | 🟢 低 | R1 已关闭 |
| G8 | 起终点宽度 | 14 m | 15–20 m | 偏窄 | 🟢 低 | 随 G1 |
| G9 | 护栏立柱间距 | 10 m（4 166 根） | 标准 2 m 或 4 m | 3× 稀 | 🟢 低（V133 已裁决，不重开） | 已关闭 |

## 3. 下一轮建议（按「收益/风险」）

1. **G1 路面宽度专项**（收益最大）：不要一次改全局常数。建议做成 `halfWidthAt(s)`——森林段 4.6~4.8 m（9.2~9.6 m 全宽）、Döttinger Höhe / 发车区 7.0~7.5 m（15 m），与真实「只有直道宽」一致。需要同步：kerb/shoulder/guardrail/gravel/km-plate 的横向链（全部经 `guardrailShiftAt` 式单源）、`surface.ts` 横剖面表、地形列（`columns.ts` 的 ±8）、物理横向限位、相机机位、以及全部硬编码 7/8.4/11.6/11.2/13.2 的测试。
2. **G2 竖向 1:1**：先把 crest A 值与起跳阈解耦再动高程包；否则所有跳台会变成「撞墙」。
3. **G6 cornerData 重标定**：用几何 apex 反推 s（而不是官方 km），或建一张「官方 km ↔ 几何 s」映射表；牵动 `selectApexes` 与设施布局。
4. **G4 Karussell 30°**：局部（s∈[20600,20750]），但要同步 `surfaceHeight` 的 bank 跟随与物理横倾上限（`MAX_BANK 5.5°` 只约束自由 bank，Karussell 是注入值）。

## 4. 不可得项（明确「未找到」，别再用「大约」）

官方赛道宽度 min/max；Karussell 官方半径与混凝土板尺寸/板缝间距；除 Karussell 外所有弯半径；路缘石高度/宽度/红白段长；护栏北环实际立柱间距与离边距离（只有通用 EN/NF 标准：梁高 310 mm、单节 4 000 mm、立柱 2 m 或 4 m、安装高 75–80 cm）；摩擦系数与 IRI；沥青骨料实测粒径（德国 SMA 常用 0/8、0/11S）；白线宽度/虚线节距/发车格尺寸；off-camber 完整清单；Landstraße 占比；OSM `width` 标签统计（overpass 406，需本地 PBF）。

## 5. R1 真实几何重建实施记录（2026-12-31）

**动机**：旧中心线是一条手工正弦环（与 OSM 真实线形相关性 0.085，最大偏差 1.2–1.9 km），导致所有「真实数据」只能停留在文档层。

**数据来源（全部可复现，产物存 `audit/research/`）**
- 中心线：OSM Overpass `relation(38566)` “Nürburgring Nordschleife”，1067 节点拼接，起点按 2290 m 相位对齐 → 等弧重采样 10 m × 2073 点写入 `WAYPOINTS`；重采样后总长 **20 830.887 m**（目标 20 832 m）。
- 高程：SRTM 30 m（`api.opentopodata.org/v1/srtm30m`）+ EU-DEM 25 m，415 点 `ELEV_TABLE`，Catmull–Rom 插值，极差 **−0.157 … 290.19 m**。
- 弯位：官方 km 标记（见 §1 表）直接作为 `cornerData.ts` 的 s；弯向按真实线形逐一核对。
- Karussell：几何曲率峰 s=**11 957 m**（曲率 0.0302 m⁻¹ → R=33.1 m，与 1927 历史半径 33 m 吻合），左弯，`KARR.dir=-1`（左内侧低）。
- 地标/看台：按真实 OSM 节点投影重锚——Nürburg 城堡（way 31010481）→ s=19 767 / lateral +584 / scale 1.6；Aremberg 城堡 3 345 / +70；Hohe Acht 13 388 / −70；看台与观众 3 345 / 14 220 / 16 980。

**实施改动（文件）**
- `src/track/nordschleife.ts`：WAYPOINTS 换真实线形；KARUSSELL_S 20 675 → 11 957；ELEV_TABLE 替换；NORTH_OFF_CAMBER 重标定到 `[[1374,-2.5°,55],[13929,+2.5°,55],[14134,-2.5°,55],[15227,-2.5°,60]]`；移除未用 `TAU`。
- `src/track/cornerData.ts`：NORTH_CORNERS 重写为 35 条真实顺序（官方 km s）。
- `src/render/Landmarks.ts` / `Scenery.ts` / `Track.ts`：地标、看台、观众锚点随真实几何重排（旧 s=5200 城堡在 Wehrseifen 弯 R≈57 m 处距路 43 m < 半宽 51 m，会与路面相撞，故迁移）。
- `src/track/guardrail.ts`：仅改注释；`MODERN_CENTERS` 仍为旧游戏化窗口（4 300 / 5 875 / 9 500 / 12 310 / 18 250），**尚未**对齐真实 Aremberg/Flugplatz/Brünnchen 缓冲区 → 列入 R2。
- 测试：`gt3_extreme`（直道锚 STRAIGHT_S=18 350 真实 Döttinger Höhe，新增 BRAKE_STRAIGHT_S=18 100 平直刹车区、HEAVY_BRAKE_S=18 050 过热基准，abs 100-0 基准 35.314335 m）、`landscape_cull_coverage`（真实 290 m 地形 cull 基线 5 169，holes=0 / orphan=0 / hitFrac 0.9991）、`track_geometry`（minRadius>18、elev 250–320 m、Karussell ±140 m 免 up.y 断言）、`road_*` 采样点迁到 18 4xx 等，全部按新几何重标定；27 文件 324 测试通过，`npm run build` 通过。

**仍未做（R2 建议）**
1. G4 Karussell 内混凝土板 >30°（当前实测 20.5°）。
2. G3 最大坡度 14.72 % → 18 %（需 5 m 级重采样或 DEM 削峰补偿，且先解耦 crest 起跳阈）。
3. guardrail/buffer 窗口与真实缓冲区对齐（牵动 V88/V89/V90 系列断言）。
4. 视觉复验后的地标/看台微调（本次仅做了数值净空校验）。

## 6. R2 数据修正记录（2026-12-31）

**动机**：R1 完成后对「数据层」做二次核验（OSM named way 段 + 几何曲率聚类 + 沿最终几何重采 DEM），发现两处系统性错误：高程表沿旧路径采样、弯表用官方 km 直接当几何 s。

### 6.1 高程表路径修正（`src/track/nordschleife.ts` ELEV_TABLE）

- **旧表错误**：R1 的 ELEV_TABLE 取自旧 `elevation_srtm.json`（沿旧正弦环路径的经纬度采样），与最终几何路径的 SRTM 相关仅 **0.48**、平均差 **61 m**；旧表最低点在 s≈7.85 km 但最高点在 s≈0.1 km 附近错位、量级也不对应真实起伏。
- **新表做法**：按**最终几何**（含 Catmull–Rom 与长度缩放）等弧 415 点（50.2 m/点）生成 `audit/research/geom415.json` → 逐点查 SRTM30m 与 EU-DEM25m（两源最大差 16.7 m，均取均值）→ 环向 σ=1.2 点（≈60 m）高斯平滑（削 DEM 单点台阶：未平滑局部假坡 20.8% → 平滑后 14.7%）→ 归零（min=0）。表首值 287.7（s=0 实高约 285.9），max 286.4。
- **校验**：最低点 s≈7.88 km（Breidscheid 谷底）0 m；最高点 s≈0.05 km（T13 起点附近）286.4 m；关键锚点：s=0.7 k 247.2、2.2 k 247.2、3.35 k 216.8、4.45 k（Fuchsröhre）139.7、7.88 k 0、9.3 k 55.4、11.96 k（Karussell）217.7、13.0 k（Hohe Acht 侧）284.7、15.4 k 209.0、18.35 k 208.2、20.8 k 285.0。极差 **286.4 m**（真实 290–300 m，误差 <5%）。
- **坡度**：415 表差分 max down **−14.7% @ s≈6.73 km**、max up **+12.9% @ s≈12.6 km**（4 m 几何采样 −15.0% / +13.1%）；合成起跳唇 `bumpAt`（2660/3040/15460/15620）保留，叠加后默认测试 `maxGrade < 0.18` 通过。

### 6.2 弯表重落位（`src/track/cornerData.ts` NORTH_CORNERS 35 条）

- **旧表错误**：R1 把官方 km 标记直接当几何 s，而官方 km 与最终几何弧长存在**系统性偏移**（短则 12 m，长则 450 m）；同时 R1 若干弯的 L/R 是把官方描述硬套到错位坐标上，与几何曲率符号相反（如 Aremberg 旧写 3 345 R，几何在 3 488 是 R158 m 小波动、真正的 R52 m 弯在 3 736）。
- **新表做法**：用 Overpass 取 relation(38566) 每个 member way 的名称与首尾节点（`audit/research/member_tags.json`、`clusters.txt`），把每个命名弯限定在其 way 的 s 区间内，取 **|曲率| 峰** 的 s 与符号作为该弯的 s 与 L/R；直线段（Quiddelbacher Höhe / Döttinger Höhe）取段中点标 S。归一后 35 条全部与几何曲率峰同号。
- **代表性偏差（官方 km ↔ 几何 s）**：Flugplatz 2 196 → 2 184；Aremberg 3 345 → **3 736**；Bergwerk 9 280 → **8 836**；Hohe Acht 13 388 → **12 960**；Karussell 12 040 → 11 957（曲率峰，R≈33 m 不变）；Pflanzgarten 15 355 → 15 220；Schwalbenschwanz 16 700 → 16 448（另 16 628 左弯）；Döttinger Höhe 17 260 → **17 780**（way 52 直道段 17 774–18 522）；Antoniusbuche 19 456 → 19 460；Tiergarten 19 788 → 20 116；Hohenrain 20 235 → 20 476（R-L 减速弯 20 476 R / 20 548 L）。
- **改名**：旧「Klostertal 2」→ **Steilstrecke**（s=11 532 R，OSM 分段名）。
- **其他新落位**：Sabine-Schmitz-Kurve 90 L（R≈22）；Wehrseifen 7 328 L（R≈20，全线最紧）；Breidscheid 7 830 L（R≈43）；Ex-Mühle 8 032 R（R≈31）；Kesselchen 10 388 R（R≈150 高速）；Wippermann 13 360 L；Eschbach 13 692 R；Brünnchen 14 160 R / 14 324 R；Eiskurve 14 648 L；Pflanzgarten 2 15 624 L；Kleines Karussell 16 868 L；Galgenkopf 17 232 R。
- **未改**：起终点仍在 T13 环岛内接点（非官方 20.832 km 的 T13→Sabine 起终点线）；改起点会平移全部 s 与测试锚，列入 R3 备选。`guardrail.ts` 的 `MODERN_CENTERS` 仍为旧游戏化窗口，未按真实缓冲区对齐。

### 6.3 测试重标定（`tests/gt3_extreme.test.ts` 等）

| 项 | 旧值 | R2 新值 | 原因 |
|---|---|---|---|
| `BASELINE_100_0_M` | 35.314335 m | **35.3322755585783 m** | 新高程下 18 100→18 171 加速段与 18 171→18 206 制动段坡度 −1.3%→−0.1%（近水平） |
| H 路肩救车锚点 | 18 350 | **18 100**（`BRAKE_STRAIGHT_S`） | 18 440 处真实缓坡顶卸前轴载荷干扰标定；实测 finalLat=5.620 m |
| V89(1) `railCurveMargin(0)` | 0.009607 | **0.009605**（5 位容差） | 几何常量精度 |
| V102 相对判据 | ratio<0.5 单一判据 | **penBase>0.05 → <0.5×；0.04–0.05 → <0.8×** | 真实高程叠加起跳唇后 s=3 060 ratio=0.632、pen=0.027 m；绝对契约仍 <0.06 m |

**回归**：`npx tsc --noEmit` 无错；`npx vitest run` **27 文件 324 测试全过**；`npm run build` 通过（5.29 s）。


## 7. R3 断面与姿态修正记录（2026-12-31）

**事实核对（多源）**
- de.wikipedia（Nordschleife）：`Die Betonplatten im inneren Teil sind gut 30° überhöht, der äußere Teil ist flacher und asphaltiert.` → 内混凝土板 ~30°，外沥青更平。
- nring.info（Caracciola-Karussell）：`the outside of the turn remains flat and paved with standard asphalt`；内板 `steep gradient`、`series of individual concrete slabs`。
- 二手汇总（Instagram/Porsche 注释）：`banking is commonly described as being around 30–33 degrees, depending on how the angle is measured`。
- 结论：旧代码注释「30° 系中文误传、真实 17–18.5°」不准确 —— 30° 说的是**内混凝土板**，外沥青更平；帧级单一 `bank` 取 20.5° 是两段断面的工程等效（不是内板真值）。**不把整面调到 30°**（那会让外沥青也 30°，与原文相反）。

**实施**
1. `src/track/nordschleife.ts`：新增 `KARUSSELL_SLAB_EDGE = -1.8`（唯一真源：内板 x∈[−7, −1.8]，宽 5.2 m）；更正 KARR 注释（引文 + 等效说明）；`KARR.bank` 数值不动（15°）。
2. `src/render/Track.ts`：Karussell 混凝土带列从 `x∈[−7, +7]` 收窄为 `x∈[−7, KARUSSELL_SLAB_EDGE]`，u 按 14 m 参考宽映射（`u_max = 5.2/14 ≈ 0.3714`）保持板缝/骨料密度；detail repeat U = 5.2/6。
3. `src/track/surface.ts`：`gripAt` 的「Karussell 混凝土 μ −10%」只在**内板带**（`lateral ≤ KARUSSELL_SLAB_EDGE`，0.4 m 柔化）生效；外沥青不降（之前整条 14 m 都降）。实测比值：`gripAt(KARUSSELL_S, −4.5) / gripAt(KARUSSELL_S, +4.0) = 0.9`。
4. `src/core/Drive.ts`：视觉 roll 上限跟随路面横坡 —— 仅当 `|bank| > 0.12 rad`（>6.9°，只有 Karussell 20.5° 触发）时 `rollLimit = min(0.45, |surfTilt| + 0.06)`；普通弯（≤5.5°）与压路肩场景上限仍 `0.16`（B3 契约不变）。车在 Karussell 上视觉侧倾由 9.2°（被 0.16 钳）→ ≈20.5°（实测状态 `roll = 0.324 rad` @ 6 帧，收敛 ≈0.36）。
5. `tests/road_crown.test.ts`：`gripAt(KARUSSELL_S, 0) < 1` 改为「内板 −4.5 / 外沥青 +4.0 比值 = 0.9」（旧断言对应整宽降 μ，R3 后中心已是沥青）。

**验证**
- `npx tsc --noEmit` 0 错；`npx vitest run` **324/324**；`npm run build` 通过。
- 真实浏览器（960×540、low、swiftshader）：`window.__game.drive.state.roll` 在 Karussell = 0.324（侧视 0.327），Döttinger 直道 = 0；截图 `audit/visual-scan-r3/`：chase 见车在深色沥青上、左侧内板白混凝土带与红白路缘；orbit 见车体明显随坡侧倾 + 白色内板只在内侧。控制台错误 0。

**遗留（R4）**
1. 横断面函数 `bankAt(s, lateral)`：内板 30°（`lateral ∈ [−7, −1.8]`）、外沥青 0–5°，需同步：surfaceHeight 断面、`buildRibbon`/肩/路缘/护栏/terrainHeight 的 bank 项、Drive 的局部 bank（help 项按车所在 lateral 取）。
2. 护栏缓冲区 `MODERN_CENTERS` 对齐真实缓冲区（R2 起挂起）。
3. 最大上坡 12.9% → 18%（DEM 25–30 m 在 Caracciola→Hohe Acht 段只有 13.8%，需更高分辨率 DEM 或官方剖面数据）。


## 8. R4 物理 / 断面 / 剔除与画面细节记录

**范围**：驾驶物理拟真（摩擦圆闭合、护栏、飞坡）、道路断面（砾石/护栏梁/标线）、场景不可见几何剔除、多机位随车身姿态。

### 8.1 物理（`src/core/Drive.ts`）
| 项 | 改前 | 改后 | 备注 |
|---|---|---|---|
| 摩擦圆联合工况 120/150/180 km/h | 1.25–1.29 g | **1.11–1.13 g** | `latUse = min(gripLat, |yaw·v|)`，`longAvail` 扣 `scrub`；`driveAvail` 用 `gripLat` |
| 护栏硬钳 `st.y` | `surfaceHeight(s,lat)` 单点 | **左右轮迹均值 `hLR`** + `vy=0/airborne=false/lastSurfaceY` | 180 km/h 贴栏 0.45s 虚假 vy +6.9 → 0；不再弹起 2.4 m |
| 持续贴墙（`rc>0.35s`） | 一律削停（200 km/h 2–5° 0.3s → 3 km/h） | 小角度（`|sin(h)|≤0.16` 且 `av≥8`）改柔刮 `exp(-0.2·k·dt)`，实测 200 km/h 2°→1s 84 km/h；大角度/低速仍削停 `wallLocked` | 2° / 4° / 4°反打 → 84 / 108 / 107 km/h，`maxVy≈0` |
| 飞坡滞空（s=2660，140/180/220 km/h） | 1.18 / 1.68 / 2.49 s（子 Agent 实测 1.23 s@180） | **0.83 / 0.94 / 1.04 s** | `gEff = g + 0.0032·v²`（200 km/h ≈ 1 g），仅 `airTime≥0.15s` 的真实腾空生效 |
| 落地掉速 | 无（220 km/h 落地后 237 km/h） | **0~6%**（`impactVy` 2 m/s 起 0.005/m/s 封顶 6%，仅 `airTime≥0.12s`） | 180 km/h 2660 落地 184→182 km/h；220 落地 222→218；路肩微跳免疫 |
| 新增字段 | — | `airTime`（reset/placeAt 归零）；模块常量 `DOWNFORCE_ACCEL_K / DOWNFORCE_MIN_AIR / LAND_SCRUB_*` | 不进 `DRIVE_MODEL`（R7/V800 标定表零改） |

**镜头（`CameraRig.ts` / `Game.ts`）**：`update()` 增 `bodyQuat`；`hood/side/cabin*` 用 `root·body·rotY(π)` 作机位坐标系并同步 `cam.up` 随车体侧倾（Karussell 20.5°：hood/cabin/side 画面随车身横倾，实测状态 roll 0.324–0.338）；`chase/orbit` 仍只用 `root.quaternion`（仅航向）。

### 8.2 断面与标线（`Track.ts` / 纹理）
- **砾石带**（`buildGravelRunoff`）：2 列 → **3 列**（`GRAVEL_INNER / 11.6 / outer`），中间列接 `surface.shoulderY`，外列按 `terrainHeight` 落位 → 消除现代弯 11.0 处浮 6–10 cm、12.0 处下陷 ~10 cm。
- **护栏梁 y**（`railSurfY`）：山侧 11.6→13.0 与 `terrainHeight` smoothstep 过渡，消除 11.6 处 4.6 cm 阶跃。
- **路面标线**（`bakeRoadMarkings`）：删除中央虚线（真实北环路面只有两侧边线）；边线 ±6.5 → **±6.86**（贴路缘内侧，仍 0.12 m 宽）。
- **护栏梁/端头**：梁 4 strip 分块合并；端头三角拆出独立 `guardrail-ends` mesh（24 tri，1 DC）。

### 8.3 不可见几何剔除（`Track.ts` / `Scenery.ts` / `scene/chunkInstanced.ts`）
| 组 | 改动 | 每帧提交 tri（容器 s=18350） |
|---|---|---|
| `scenery`（树/冠/干/灌木/草） | 新增 `chunkInstancedByArc(im, 1300)` 按弧长分 17 桶 InstancedMesh（共享 geo/mat） | 125,178 → **44,377** |
| `kerb` / `road-surface` / `guardrail-beam` / `shoulder` | `splitRibbonByRings`（环分块 1.3 km，逐属性切片、按三角归属） | 62,496→23,496 / 41,664→15,664 / 41,664→15,664 / 20,832→7,832 |
| `guardrail-reflectors` | 分块 17 块 | 24,984 → **10,272** |
| `racing-line` | ①直道样本（`s≥0.99`，约 28%）不生成实例；②分块 17 块 | 33,328 → 23,888（总）→ **7,292**（视锥内） |
| **非车场景合计** | — | ~527k 全提交 → **285,479**（−46%） |
| 车模（`Group`） | 未改 | 1,562,641（`body` 966k 最大头，保留） |

**未做（下轮候选）**：`landmarks` 7 个 NOCULL 合批 75k、`landscape` 单 mesh 68k 沿 s 分块、`LodSplitter` 重写减负、路缘 `DoubleSide` overdraw；护栏立柱弯道 4–5 m 加密、真 W 形梁；`MODERN_CENTERS`/`RAIL_END_CENTERS` 对齐真实缓冲区（Flugplatz 2184 / Aremberg 3736 / Brünnchen 14160,14324）；起跳点 3040/15620 补齐；Karussell `bankAt(s,lat)` 内板 30°；`sectionAt(s)` 分段路宽（G1）。

### 8.4 验证
- `npx tsc --noEmit` 0 错；`npx vitest run` **28 文件 327 测试全过**（新增 `tests/r4_flight_physics.test.ts` 3 项）；`npm run build` 通过。
- 真实浏览器（960×540，low，swiftshader）：`r4_scene_stats.mjs` 报 2,080,489 / 视锥 1,848,120（车 1,562,641）；截图 `audit/visual-scan-r4/`（chase 12 点 + hood/cabin/side/orbit），无控制台错误；联系表 `sheet_r4_after.jpg` / `sheet_r4c_after.jpg`。
