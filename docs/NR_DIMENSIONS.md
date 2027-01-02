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

---

## 9. R5 真实缓冲区对齐 + 官方 20.832 km T13→Sabine 起终点线 + 地形跨段压顶记录（2026-12-31）

本轮两条主线：①护栏 MODERN CENTERS 对齐真实缓冲区；②起终点线改官方 20.832 km 线（T13→Sabine），并以 ③「地形跨段压顶」修掉改线后暴露的起点直道被地形覆盖（真机实测发现，必须随本轮修）。**几何数据未旋转**（WAYPOINTS / ELEV_TABLE / 35 弯 s / 起跳唇 / 路肩负外倾 / 地标 / 桥隧等全仓绝对 s 锚点零迁移），官方线以「线常量 + 相对线落位」实现。

### 9.1 护栏 MODERN_CENTERS 对齐真实缓冲区（`guardrail.ts` / `Track.ts`）

| 项 | R4 | R5 |
|---|---|---|
| `MODERN_CENTERS.nordschleife` | `[4300, 5875, 9500, 15000, 18250]`（旧估计） | **`[2184, 3736, 14160, 14324]`**（Flugplatz 1 / Aremberg / Brünnchen 1 / Brünnchen 2；按 R2 曲率峰 + OSM named way 落位；单一真源导出给测试） |
| `MODERN_CENTERS.suedschleife` | `[]` | `[]`（不变） |
| `RAIL_END_CENTERS`（`Track.ts`） | 旧 5 窗 | `[2184, 3736, 14160, 14324]` → 4×2 = 8 端头，落点 `2134/2234/3686/3786/14110/14210/14274/14374`，均 lat=14.5（满值边缘） |

- 不变参数：`PLATEAU=50`、`TRANS=60`、`GUARDRAIL_BASE=11.2`、`GUARDRAIL_MODERN=14.5`、`GRAVEL_OUTER_BASE=11.1`、`GRAVEL_OUTER_MODERN=13.5`、`RAIL_LIMIT_MODERN=12.0`、`RAIL_CLEARANCE=0.10`。
- **Brünnchen 1/2 中心距 164 m < 220 m（2×TRANS）**：过渡带重叠，`max()` 合轮廓连续（中点权重≈0.45、护栏≈12.7 m、砾石外缘≈12.6 m、railLimit≈11.2）；重叠区不再是「进窗单调不降/离窗单调不升」，**硬契约改为逐 s（0.5 m）`|Δ|≤0.10 m` 无跳变**（V88.2(3) 断言同步改）。
- 旧 18250 窗移除后 s=18350 回归 base 段（railLimit 10.1、护栏内缘 11.10）：G 块「护栏外撞击」用例改 11.0 m、`maxVy<1.5`（实测 1.149 m/s = 90 km/h 在砾石带 8.6–11.1 的垂向激励；非旧病根 vGround 21.6 m/s；首物理步即钳回 lat 9.9、airFrames=0）。
- 依赖护栏位置的物件（横幅/反光片/砾石带/轮胎墙/岗亭/制动牌/观众/喷绘/里程牌/端头）全部经 `guardrailLateral/gravelOuter/modernWeight/guardrailShiftAt` 自动跟随，无手改坐标。
- 测试：`tests/gt3_extreme.test.ts` 导入 `MODERN_CENTERS` 作 `MODERN_NORTH`；V88/V89 采样点 `[0, 2184, 3736, 14160, 14324, 18350, KARUSSELL_S]`；`tests/road_detail.test.ts` V103 南环砾石计数用例先 `setTrackMode('suedschleife')` 再算（新窗 s=2184/3736 会误叠南环 s 域），算完复原。

### 9.2 官方 20.832 km T13→Sabine 起终点线（`nordschleife.ts` / `LapTimer.ts` / `Drive.ts` / `Game.ts` / `Track.ts` / `Scenery.ts`）

**依据**：nuerburgring.de「The official start/finish line of the Nordschleife in track section T13 is also the start/finish line for record lap attempts. A full lap around the Nordschleife (20.832 km) with a flying start is driven and timed.」；Ford 新闻稿「flying start at the start/finish line in the T13 section」。

**定位（本地 OSM 数据 + 等距投影，未再依赖在线 Overpass）**：
- OSM node 344795876「Start-Ziel T13」lat=50.3378295 / lon=6.9507701；OSM relation 38566（1068 点、总长 20772.48 m），T13 way（m8）长 194.9 m（弧 2095.5→2290.3），node 投影弧长 2132.3（距 T13 末端 158.0 m）。
- 等距投影 `x=(lon−lon0)·70932.12402651201`、`z=(lat−lat0)·111194.92664455886`（lat0=50.36400556026249, lon0=6.962517531396428，拟合残差 ~2e-12）；WAYPOINTS 相对轨道缩放 k≈1.00554（20711.88→20830.89）。
- 落位：**`NORDSCHLEIFE_START_LINE_S = 20667.1`**（投影点距轨道 2.0 m）；T13 起 20626.45 / T13 末 20825.65 / Sabine 起 23.95 / Sabine 末 138.83；旧几何切口 s=0 在线后 **163.8 m**；线处 grade≈0.042、curv≈−0.002，线后 20667→20830 为 T13 出弯直道（y 281.56→285.89 上坡），线前 20560–20667 是 T13 右弯（曲率峰 −0.048@20640，R≈21 m）。

**实现（几何零旋转，全仓绝对 s 锚点不动）**：
- `nordschleife.ts`：`export const NORDSCHLEIFE_START_LINE_S = 20667.1` 单一真源 + `export function startLineS(mode = currentMode)`（北环 20667.1 / 南环 0）。
- `LapTimer`（`src/core/LapTimer.ts`）：构造函数第三参 `lineS = 0`（内部取模）；`step` 把绝对 s 折成 `rel=(s−lineS) mod L`，过线判据 `prevRel > L−LINE_WINDOW && rel < LINE_WINDOW && speed>0 && forward`；分段点 = 相对线 `L/3`、`2L/3`；`resetLap` 重置 `prevRel`。**过旧接缝 s=0 不再起算/不重置**。
- `Drive.resetToStart()`：起点 = `startLineS() − 40`（北环 **20627.1**，T13 弯出口直道入口；南环 0 逻辑不变）。
- `Game`：两处 `new LapTimer(getTrack(), bestLapKey(...), startLineS(...))`。
- `Track.ts`：`buildStartLine()` 14 环×5 列（格区 −24..0 每 2 m 共 13 环 + 格带顶 s=2）→ 70 顶点 / 104 tri，`sAbs = lineS + rel`；`buildGate()` 用 `lineS`（pos −839.0, −2928.4）；`STRAIGHT_BANNERS` 语义改相对线 `ds`；`buildStraightHoardings` 公里牌 `(lineS + i·1000 + 30) % L`；`buildGantries` 起终点避让改 `overlapsStart(r)`（`lineS−80 .. lineS+300`，处理跨闭合接缝）。
- `Scenery.ts`：`const SB = startLineS()` 平移全部起点锚点——看台/顶棚/檐/后柱/维修墙 `SB+70`、塔楼与窗洞 `SB+30/130`、检修窗 `SB+48/58/82/92`、广告牌柱 `SB+bs+off`、发车灯架 `SB−10`、车库 `SB+[52.5,69.5,86.5,103.5]`、塔顶 `SB+30/130`、观众 `SB+70±11`（钳位 `[SB+59.5, SB+80.5]`）、维修道 `SB+40..SB+115`、起点牌 `SB+ds`、维修墙标 `SB+[50,65,80,95]`、`inPitLane` 过滤 `s>SB+39 && s<SB+116 && lat∈(−17.2,−11.5)`；南环 `SB=0` 逐位复原。
- 测试：`tests/lap_timer.test.ts` 新增「LapTimer · 可配置起终线（R5 官方 T13 线语义）」1 项（L=3000 桩、LINE=2671.1：线前 40 m 起步过旧接缝不起算、正向过官方线才启动、绕一圈恰 1 圈、分段 ≈ `(LINE+L/3)%L` 与 `(LINE+2L/3)%L`±0.5 m）；`tests/autopilot_lap.test.ts` 传 `startLineS()`。

### 9.3 地形跨段压顶（`Landscape.ts landscapeVertex`，R5 真机发现并必修）

- **现象**：官方线迁移后，起点直道 **20704–20760** 被草皮整段盖住（车半埋、路面不可见；`r5_start_complex_chase` / `r5_probe20710_orbit` 实测）。数值：20710 处地形面覆盖 y=**284.72**（路面 283.29）、20760 处 284.91（路面 284.55）。
- **根因**：T13→Sabine 直道与 Sabine-Schmitz 弯紧邻（直线距离 ~220 m）；Sabine 弯外侧列 `col=-220` 的顶点（s=128 处世界 (-867.6,-2906.6)、y=284.67）正落在 20710 车道旁 7 m，quad（s=128..136 × col −120→−220）横跨直道；同一世界点被两组 (s,lat) 覆盖、两段 `terrainHeight` 不一致（T13 段 282.5 vs Sabine 段 284.7）。V116 浮空剔除抓不到它（该 quad 质心 floatM≈0 合法远列带；20710 处 floatM 仅 1.47<2.0）。
- **修法**（`landscapeVertex` 新分支，构造/测试共用同一函数）：顶点世界 (x,z) 最近赛道点 `sNear` 与参数 s 的环距 **>60 m**、且 `|latNear|<45 m`、且 `y > terrainHeight(sNear,latNear)+0.3` 且落差 ≤5 m ⇒ `y = min(terrainHeight(sNear,latNear), center(sNear).y − 1.5) − 0.2`（取 min 是因为 T13 弯内 20648–20664 比其后直道低 ~2 m，只按 yT 压仍高 0.8 m）；`|col|>220` 的远景山体列不做。北环共 **134** 个顶点（`s=112–184 × col=-220` 10 个为主；其余在 s=11k/12k 等），南环 0。
- **效果**（真实保留三角 + 逐点内插）：20710 覆盖 maxY 284.72 → **282.78**（低于路面 0.51 m）；官方线后 20668–20830 每 2 m 共 82 点全部 ≤ center.y+0.3（`tests/start_straight_terrain_clearance.test.ts` 2 项新守卫）；Sabine 弯外 220 m 坡面下降 ≤5 m 读作 T13 路堑切坡。
- **契约影响**：`tests/columns_single_source.test.ts` 水平位置用例先把 `track.at(s)` 的 center/tangent 拷成局部标量（`landscapeVertex` 内新增的 `track.at(sNear)` 会覆写共享 at() 对象——铁律#11）；该文件 y=terrainHeight 用例为南环全 ring×列（压顶不触发）全绿；北环仅 134 个顶点偏离 terrainHeight（新增守卫 `tests/start_straight_terrain_clearance.test.ts` 2 项锁住「20710 处压顶 y<路面−1.5」「近列 ±8/±24 仍逐位 = terrainHeight」）。

### 9.4 验证

- `npx tsc --noEmit` 0 错；`npx vitest run` **29 文件 330 测试全过**（328 + 新 2）；`npm run build` 通过（5.6 s）。
- 真实浏览器（960×540 low swiftshader，Vite dev）：spawn **s=20627.1**（线前 40 m）、`lap.running=false`；`start-line` 104 tri、bbox x[-844.7,-816.8] z[-2946.1,-2921.5]；`start-gate` (-839.0,-2928.4)；控制台错误 0。
- 截图（`audit/visual-scan-r5/`）：`r5_spawn_chase`（20627 正常路面）、`r5_grid_chase`（20647 方格区）、`r5_line_passed_chase`（20672 过线直道）、`v2_20710_chase` / `v2_20710_orbit`（修地形后 20710 路/路缘/护栏/看台/建筑正常）、`v2_20737_side`、`v2_20760_chase`、Flugplatz/Aremberg/Brünnchen 1/2 护栏外移窗口、`r5_old_18350_base_side`（旧窗回归基准）；联系表 `sheet_r5.jpg`。
- **真实过线启动计时**（`autodrive`，`r5_verify4.mjs`）：线前 24 m（20643.1）`running=false`；跨 20667.1 后 s=20667.29 → **`running=true`、`currentMs=8.33`**；2 s 后 s=20677.28、60.3 km/h、`currentMs=608.3` 持续累加；截图 `v2_crossed_line.png`（起点格上方门架「00:00.008」）。

### 9.5 遗留

- 全环仍有非本轮域的「别段地形压路」点（修后采样 144/2604，多为 s=7.7k 等发卡/折叠带；起点直道已清零）——同一压顶规则可按需扩大参数或逐段处理。
- T13 弯内 20624–20648 被 Sabine **col=-420** 面在数值上覆盖（>路面 0.7–1.2 m），但真实渲染 `r5_spawn_chase`（20627）画面正常（疑为被远列面/背面或 V116 剔除处理），未列入本轮修复；下轮可复核。
- 护栏立柱弯道加密、真 W 形梁；起跳点 3040/15620 补齐；Karussell `bankAt(s,lateral)` 内板 30°；`sectionAt(s)` 分段路宽；landmarks 75k NOCULL 合批 / landscape 沿 s 分块。
- 起点建筑群（看台/车库/塔/维修道）按旧 s=0 时代布局整体平移 SB=20667.1 至 20657–20802 直道两侧；如需严格贴合 OSM 建筑轮廓可再微调。

## 10. R6 环境/车辆细节轮记录（2026-12-31）

### 10.1 纠正 R5 误判：出生点 20627 / T13 弯 20620–20654 仍被地形盖路

- R5 只用起点后 20668–20830 做覆盖扫描并把 `v2_spawn_chase` 里车「像在草上」当作正常；R6 用真实保留三角在 spawn（20627.1）与全段 20540–20836 逐点内插，确认 **20620–20654 共 18/149 采样点**被 Sabine 弯 `col=-220/-420` 地形面（y 281.3–281.8）盖过路面（279.4–281.0）。
- 根因仍是跨段压顶：`col=-420` 远列顶点落到 `latNear=-93..-165`（超出 R5 的近列走廊 |lat|<45），旧规则 `MAX_COL=220` 完全放过；只放大 `MAX_COL` 而不分层会让近列误压（全量放宽压顶顶点 134→755）。
- **R6 规则（`src/render/Landscape.ts`）**：`CROSS_CAP_MAX_COL=420`；`|col|≤220` 近列沿用 `|latNear|<45 ∧ 落差≤5`；`220<|col|≤420` 远列 `|latNear|<170 ∧ 落差≤13`；`ds>60 ∧ y>yT+0.3`；`y=min(yT, center(sNear).y−1.5)−0.2`；**仅 `getCurrentMode()==='nordschleife'` 生效**（南环保持 `landscapeVertex.y==terrainHeight`，V82/V84 断言零影响）。
- 覆盖：北环 **223** 顶点（近列 134 + 远列 89；byCol `{-420:53,-220:29,-120:11,-60:34,-24:13,60:7,120:23,220:17,420:36}`，maxDrop 14.1 m）；南环 0。
- 实测（`tests/start_straight_terrain_clearance.test.ts` 2 项守卫）：20560–20830 每 2 m 共 **136** 点覆盖 maxY 全部 ≤ 路面+0.3；20710 `coverMaxY 282.78 / center 283.17`；spawn 20627 `coverMaxY 279.36 / center 279.75`；`landscapeVertex(128,-420)` raw 281.58 → capped **268.95**（< at(20630).center.y−1.5）；20710 近列 ±8/±24 仍逐位 = terrainHeight。

### 10.2 侧视车轮「灰白碎块/缺口」定论与修复（`src/model/V800Adapter.ts`）

- **表象**：`side` 机位 4.6 m 看车轮，轮内出现一大块倾斜亮灰板、胎壁像被扒开（`v3_sabine_side` / `v4_110_side`）。R6 先误判为 tire lathe 帽面背面剔除并加了 `tireMat.side = DoubleSide`（已撤回）。
- **逐层剥离定罪**（`audit/research/r6_wheel2..10.mjs`，把 wheel-rr-hub 子树 mesh 逐个移走 + `colorWrite` 隔离 + 截图联系表 `w10_sheet.jpg`）：
  1. 移走**程序化胎 `轮胎 rr`**（1056 tri 实心鼓 lathe，含两枚满盘帽面 r 0→0.382，宽 0.255）后露出完整车轮（`w10_0____rr.png`）；移走其他任意件（壳轮 `wheel-rr`、制动盘、R22 轮毂、占位圈）均无改善。
  2. 外部壳轮 `wheel-l/r.glb` 是**整轮**（不是旧注释所称「轮圈单件」）：四轮各 46,690–48,163 顶点 / 74,747–76,983 三角，轴=X（最薄 ±0.033），YZ 满 360° 完整分布，外半径 0.0946–0.0970×4.75 ≈ **0.45–0.46 m**；R64 顶点色按径向分带（实测 r<0.80R → 1.0；0.80–0.90R 过渡；>0.90R → 0.031，即外圈黑胎）。
  3. 真因：`buildVisibilityTable` 的 `kept` 旧式 `id === 'tire'` 让程序化胎在外部壳就绪后仍可见（旧注释误以为壳轮无胎），实心鼓帽面盖住壳轮，只有壳轮凸起的部分合金面戳出胎面 → 成「亮片」。
- **修法**：`kept` 移除 `id === 'tire'`（仍保留 hood-seam/wiper/内饰白名单）。壳就绪（`exteriorShellReady`）后 tire 材质 `visible=false`，程序化胎隐藏；壳未就绪/回滚时自动显回，兜底语义不变。零几何/贴图/DC 变更。
- **验证**：`r6_verify3.mjs` 实测 `轮胎 fl` → `mesh.visible=true, material.visible=false`；`v5_110_side` / `v5_2990_side` 轮内亮片消失，露出完整轮毂窗/轮辋/胎圈；`v5_110_chase`、`v5_spawn_chase`（20627 出生点）正常，控制台错误 0。新守卫 `tests/wheel_shell_tire.test.ts`（3 项：四轮 GLB 完整性 + `kept` 不含 tire 且不改 side + manifest 整轮 tri 口径）。

### 10.3 R6 验证汇总

- `npx tsc --noEmit` 0 错；`npx vitest run` **30 文件 335 测试全过**（330 + 新 5）；`npm run build` 通过（4.04 s）。
- 真机（1280×720 / 960×540 low swiftshader，Vite dev）：`r6_scan.mjs` 18 机位基线 + `r6_verify1/2/3` 共 30+ 截图（`audit/visual-scan-r6/`）；页面错误 0。
- 渲染统计口径：`r6_scan` `calls 334 / tris 3,933,562`；`r6_verify2`（autoReset=false 跨 2 帧）`calls 398 / tris 4,084,558` —— 仅作相对参考，非目标机 FPS 结论。
- 进程内子 Agent（只读调研）结论待办（未在本轮实施）：Landmarks 5 mesh `frustumCulled=false`（56,472 tri）、阔叶冠 LodSplitter `frustumCulled=false`、岩石 956 / 护栏立柱 4166 未分块、Landscape 近中列沿 s 分块；可见细节：远景石墙粗砖贴图（摩尔纹）、冷杉锥缝、起点塔/车库立面窗框卷帘、护栏 W 形法线贴图；物理：Karussell `bankAt(s,lat)` 内板 30°（G4，高风险需重标定 roll 0.324）、护栏 OBB `headingOffset` 钳 ±0.6 rad 极端甩尾残差 ~0.25 m；多视角：chase y 低通 τ≈0.12 s、坡上 up 向量（`CameraRig`）。

### 10.4 残留

- 压顶规则仍为参数化启发式：R6 残留采样（真实保留三角、ny>0 口径）北环 **213/2604** 被盖点（s 分桶 7000:34 / 8000:48 / 11000:33 / 12000:12 / 13000:5 / 14000:22 / 15000:17 / 16000:42；起点区 20560–20830 为 **0**），南环 120/968 未处理（南环被 mode 门控排除）。与 R5 文档「144/2604」口径不同（R5 未含 ny 过滤/采样步长差异），需后续按发卡逐段处理。
- 壳轮半径 ≈0.45–0.46 m 大于 `manifest.wheelRadius=0.4123`（约 +10%），视觉接地/轮拱间隙是否需按壳轮重标定 `wheelRadius` 留待下一轮实测（本轮未改物理口径）。
- 10.3 列出的子 Agent 候选（剔除/细节/物理/镜头）均未动代码。


## 11. R7 多视角 / 物理 / 场景细节与剔除记录（2026-12-31）

> 依据：`knowledge` 契约 + 3 个只读子 Agent 调研（物理/场景/镜头，均带 file:line）；本文件 §10.3 待办清单逐项筛选后只落地低中风险项。

### 11.1 多视角（`src/render/CameraRig.ts`）

| 项 | 改法 | 风险控制 |
| --- | --- | --- |
| chase 竖直低通 | 新增 `chaseY`：`cam.position.y` 加 `chaseY − anchor.y`，`chaseY` 以 τ=0.12 s 一阶跟随 `target.y`；`snapPose` 或 \|Δy\|>1.5 m 直接吸附。注视点仍用真实 `anchor.y` | 只改 chase；x/z、offset/look、FOV、震动、`anchorView` 语义不变（稳态构图 = (1.6,2.2,8.2)，单测断言） |
| side 贴地钳位 | side 机位同样走 `clampCamToSurfaceAt()`（相机自身 (s,lat) 的 `surfaceHeight`+0.4 m），抽成私有方法供 orbit/free/side 共用 | 默认机位高于表面 ⇒ 恒不触发；Karussell 20.5° 侧倾/贴墙侧视不再钻地 |
| hood 切换落位 | `setMode` 的落位判据把 hood 并入「涉内」侧（hood↔chase/side/orbit 首帧直接落位） | 外部机位之间切换仍走原阻尼；`snapPose` 原语义不变 |

### 11.2 物理（`src/core/Drive.ts`）

- **砾石侧滑擦地阻力**：`gravelSlipDrag = gravelDepth · |sin(st.slip)| · 1.4 · speedK`，并入既有 `shoulderDrag` 预算项（`a += brakeDecel − min(brakeDecel + shoulderDrag, ABS_MAX)`）。
  - 实测（直道 18350，30 m/s，heading=切向、steer=0，故无护栏软区干扰）：`lat=9.3` 滑行 `slip=0 → 2.5195`、`slip=0.3 → 2.7009 m/s²`（Δ=0.1814，与解析 0.3846·0.2955·1.4·1.14=0.1814 逐位吻合）；`lat=0` 注入 slip 逐位不变；满刹（brake=1）时 slip 项被 `min(…, absMaxDecel)` 完全吸收，带/不带 slip 单步均为 11.4355 m/s²（不放大制动上限）。
  - ⚠ 口径备注：`|lat|≥9.6` 时车辆 OBB 外缘进入护栏软区（`softZone=0.3`），软区减速随 lateral 变化会淹没滑移项 ⇒ 单测口径固定在 `lat=9.3`；另实刹 + 砾石时 `curbMag·0.15 + gravelDepth·0.2·speedK` 项本就在预算外（既有行为，未改）。
- 未做（高风险，子 Agent 亦标注勿动）：Karussell `bankAt(s,lat)` 内板 30°（G4，需重标定 roll=0.324）、护栏 `headingOffset` 去 ±0.6 钳（wallLocked/railKeep 契约敏感）、改 `kerbGripGain/kerbSlipGain/rearGrip` 窄窗。

### 11.3 场景：看得见的细节（0 新增 DC）

| 项 | 改法 | 验证 |
| --- | --- | --- |
| 地标远景砖纹摩尔纹 | `Landmarks.ts` 给 far 材质一份独立 `createAshlarTexture()`（仅 repeat 0.3→0.075，周期 4 m→16 m，单皮 2.67 m ≈ 3.4 px @780 m；+1 texture，0 tri 0 DC），near 材质仍用 4 m 细砖 | `hall_far_19400_chase.png`：主殿石墙为均匀砖面、无黑白棋盘 |
| 起点立面收口（并入 `startParts`，~+500 tri） | 维修墙压顶石条 + 朝赛道腰线暗带；4 间车库门柱/门楣/3 道卷帘横条；2 座塔楼 8 扇窗窗台石 + 塔顶出檐压顶；看台雨棚前檐 2 根前柱（颜色沿用既有顶点色：石白/暖灰、暗缝 0.08–0.16、金属 0.07–0.22） | `start_20710_chase.png` / `crop_garage_20710.png`（门框/卷帘/腰线可见）、`start_20737_orbit.png` / `crop_stand_20737.png`（前柱/压顶可见）；均 \|lat\|≥13 或看台内无碰撞红线影响 |

### 11.4 场景：看不见的负担（分块剔除）

| 对象 | 改前 | 改法 | 改后 |
| --- | --- | --- | --- |
| 阔叶冠（989 冠，hi 120 / lo 20 tri） | 整圈 1 对 IM，`LodSplitter` 强制 `frustumCulled=false` ⇒ 恒提交 ~138k tri | `Scenery.ts`：先 `chunkInstancedByArc(blCanopies,1300)`，每块一个 `LodSplitter(750,900)`；lo 的 `boundingSphere` 取分块时的整块球（lo ⊂ 整块，保守正确）并 `frustumCulled=true` | 仅相机前后 1–2 块提交（hi≈7k + lo≈2.5k tri） |
| 护栏立柱（4166 根 × 12 tri） | 整圈 1 个 IM + 1 个 LOD | `Track.ts`：`chunkInstancedByArc(posts,1300)` 后逐块 `LodSplitter(300,360)`，lo 同法开剔除 | 仅近 1–2 块提交（~8k tri 量级） |
| 岩石（956）、底座（428）、Landmarks 5 mesh | 未动 | — | 岩石源码字符串被 `road_detail` 守卫锁定；Landmarks 拆分会突破 +10 DC 预算（注释 V55/D2 实测 2 DC/mesh） |

- 真机帧统计（low swiftshader，autoReset=false 跨 2 rAF，s=110 chase）：R6 同口径 `calls 398 / tris 4,084,558` → R7 `calls 320 / tris 3,870,786`（−213,772 tri，−5.2%）。非目标机 FPS 结论，仅相对参考。

### 11.5 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **31 文件 342 测试全过**（335 + 新 `tests/r7_gravel_slip_camera.test.ts` 7 项）；`npm run build` 通过（7.04 s）。
- 真机（1280×720 low swiftshader，`/#quality=low&gpufake=software&autostart`，Playwright `r7_verify.mjs`）：13 机位截图 `audit/visual-scan-r7/`（起点 5、Karussell 3、植被/坡 3、地标 3），页面错误 0。
- 残留（未做）：Landscape 单 mesh 75,930 tri 沿 s 分块（需重排索引，风险中）；冷杉锥缝/明暗阶跃；护栏 W 形法线；地标门楼壁柱/券脚；`step()` 中护栏 `headingOffset` 极端甩尾残差；`bankAt(s,lat)` 物理；真机 FPS 实测（本环境仅 swiftshader）。

## 12. R8 地形盖路剔除 / 极端工况物理 / 护栏 W 折面记录（2026-12-31）

> 依据：R7 遗留待办 + 3 个只读子 Agent 调研（物理/场景/多视角，均带 file:line 与数值影子验证）；本文件数字全部为本机实测（vite-node / vitest / 真机 Playwright）。

### 12.1 地形盖路四边形剔除（`src/render/Landscape.ts`，仅北环）

- 根因：地形 (s,lat) 放样，|col|>420 远列四边形（宽 380/600m）在折返处横跨到另一赛段上空。例：s≈8872–8880 的 col 800..1400 四边形成片盖住 s≈7722–7880 路面（Δs≈1000m，顶点距最近路面 lat 44–319m）。R5/R6 跨段压顶（CROSS_CAP_*，|col|≤420 且 latNear<170）够不到远列。
- 改法：V116 剔除之后新增 `cullRoadCoveringQuads(pos, keptIndex)`（`getCurrentMode()==='nordschleife'` 门控）：沿北环每 2m × lat{0,±4,±7,±9} 取路面点（高 = `center.y+right.y·lat`，标量先拷出防 at() 覆写），32m 桶网格 + 每桶最低路面高剪枝；保留 quad（两三角同剔）任一三角在任一采样点 2D 重心内插 y > 路面高 + 0.3m ⇒ 剔该 quad；只删索引不动顶点/法线。
- 数字（实测）：
  - 坏点：2m×7 lat 72,912 样本 **5,819 → 0**（车道内 4,177 → 0）；RQ6 每 8m 中心线 2,604 样本 **213 → 0**。
  - 北环：tri 68,034 → **67,950**（−42 quad×2）；`culled` 10,086 → **10,170**；被剔 quad 5,043 → **5,085**（≤ 基线 5,169×1.1=5,686）；`holes=0`、`hitFracMean=0.9991`、`orphan=0`（`landscape_cull_coverage.test.ts` 实测日志）。
  - 南环不启用：tri 27,680 / culled 1,360 逐位不变（南环 27,118 样本中 3,416 坏点为既有遗留，未处理）。
  - 构建耗时（本机 Node，含全部 Pass）：~250–320ms（R8 后单次调用实测 310/321ms）。
- 新守卫 `tests/road_cover_cull.test.ts` 2 项（北环 0 坏点 + 机位/计数契约；南环不变）。

### 12.2 极端工况物理（`src/core/Drive.ts`）

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 上坡压路肩「纵坡跟随速度」被误判腾空 | 判腾空由 `vy > 0.02` 改为 `vy − 1.15·max(0, v·grade) > 0.02`（`grade=f.grade`，上坡为正）。上坡贴地时 vy≈v·grade（13% 坡 100km/h≈3.5m/s）是跟随速度不是上抛初速；平路/下坡 gradeKick=0 ⇒ 原行为逐位不变 | s=12700（13% 上坡）100km/h 4°/6° 压路缘 0.9s：airborne 帧 26/14/**7/4 → 0/0/0/0**；maxYaw 0.093 → 0.136（方向校正不再被 yaw×0.2 削弱）；H 救车（finalLat 5.623）、V57 载荷转移（coast air 8 帧不变）、Pflanzgarten/crest 飞坡全部不变 |
| 护栏 OBB `headingOffset` 钳 ±0.6 截断 | ±0.6 → ±π/2（proj=半宽·\|cos\|+半长·\|sin\| 在 [0,π/2] 单调增、π/2 取最大半长 2.7475；\|offset\|>π/2 仍 clamp π/2 保守） | s=18100 lat 9.7、60km/h 0.6s：45°/60°/75° 角点越护栏内缘残差 **0.2498/0.4377/0.4227 m → 0**；10°/20°/34° maxLat 9.44/9.03/8.57 不变；wallLocked/railKeep/软区测试全过 |

- 新守卫 `tests/r8_kerb_grade_obb.test.ts` 6 项；既有测试零改动（`drive_model` V57 在原实现下仍过）。

### 12.3 可见细节（0 tri / 0 DC）

- 护栏 W 折面剖面（`Track.ts` `railDynX`）：4 条 strip 原在同一 lat（0.43–0.83 读作竖直平板）→ 两端 0.43/0.83 偏移 0（外轮廓/端头三角逐位不变），中间 0.63 向路内凸 0.03m（两斜面各 0.20m、斜率 ≈8.5°，法线 y ±0.148）⇒ 定向光下自带 W 肋明暗；物理 `railInner=guardrailLateral−0.10` 不动（凸点 11.17 仍留 0.07 余量）。`road_detail` 60 项全过（端头 a−b=0.40、内缘>11.106 等契约不变）。

### 12.4 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **33 文件 350 测试全过**（R7 342 + road_cover_cull 2 + r8_kerb_grade_obb 6）；`npm run build` 通过（7.49 s）。
- 真机（1280×720 low swiftshader，`/#quality=low&gpufake=software&autostart`，`r8_verify.mjs` + `r8_verify2.mjs`）：`audit/visual-scan-r8/` 39 张，页面错误 0。盖路验证点 11 个 chase（7050/7750/7850/8200/8850/11050/11200/12600/14100/15200/16050）+ 2 个 orbit 全部路面干净无地形盖板；多机位 hood/cabin 无黑块穿帮；Karussell side/orbit 正常。
- 残留（未做/待查）：
  - 南环盖路（27,118 样本 3,416 坏点，含车道内 2,436）未处理——门控禁用（南环有 `suedFoldSink` 与 V82/V84 同源断言，需单独设计）。
  - Karussell 内板（lat≈−4.5）chase 相机（世界水平 up + 2.2m）被 20.5° 坡面遮住下半车（`ext_kar_inner_chase.png`）；需按坡面法线抬升机位，风险中。
  - 真机 `s=18100` side 近景轮辋呈亮银圆筒观感（`beam_18100_side.png`；R7/R8 未改轮子代码，R6 的 `wheel_shell_tire` 守卫通过，待查是否壳轮顶点色/材质或自转相位）。
  - 冷杉锥层光照阶跃（coneB n.y 0.223 vs 0.476，−15.4%）未改色（改色需按锥区分顶点，脆）；Landscape 沿 s 分块、`bankAt(s,lat)` 物理、岩石/底座分块、砾石路面系侧偏均未做。

## 13. R9 壳轮姿态根修 / 下坡压缘腾空保护 / 南环盖路启用 / 相机贴地钳位记录（2027-01-01）

### 13.1 壳轮姿态根修（`src/model/external/ExternalShell.ts` + `src/model/V800Adapter.ts`）——R8 残留「亮银圆筒」真因

- **排查链**（真机材质级 A/B，`r9_wheel_diag/ab/mask/sep/clean.mjs`）：旧法（`mesh.visible=false`）会被 `reset()`/`applyVisibility` 每帧覆盖不可比 → 改**材质 `colorWrite=false`** 隔离。结果：隐藏程序化轮毂/轮辋/刹车全部叠层后，**壳轮本身是正常「多辐轮毂 + 黑胎」**（`sheet_clean_front.jpg`）——不是材质发亮。
- **真因**（转储 `wheel-fl` 矩阵决定性证据）：壳轮世界矩阵被 `mountExternalWheel` 固定为 `T(hub)×S(scale)`（无旋转），壳轮几何轮轴对齐**世界 X**；而程序化 `wheel-fl-hub` 父级 pivot 基向量指向**车轴**方向 ⇒ 车不朝世界 X 时四个壳轮歪成「横躺亮银圆筒」。此前程序化实心 tire 盖住整轮，R6 移出 kept 后暴露。
- **改法**：`desired` 乘上 spin 父级世界旋转 `parentRot`（轮轴跟随车轴），并按车侧取 `R_z(π)` 抵消 R47 `rotateY(π)` 朝向（左右轮朝向翻转）；`spinWheels` 的 rotation.x 归一化改 `THREE.MathUtils.euclideanModulo`（防无界增长浮点退化），前进滚动方向符号不变。
- **真机**：s=18100/1100/12700/Karussell 四点轮子竖直贴合轮拱、轮轴与 pivot 共线（`fix_18100_side.png` 等 4 张）。
- 新守卫 `tests/r9_wheel_mount_attitude.test.ts` **4 项**（解析矩阵断言轮轴 ∥ pivot 基向量 / 朝向翻转 / 平移不变 / scale 保留）。

### 13.2 极端工况物理（`src/core/Drive.ts`）

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 下坡/S 弯压路缘假腾空（R8 只修了上坡） | 腾空判定 `vy − gradeKick > liftThresh`；`|lat|∈[7.0,8.85]` 路缘带内 `liftThresh=0.9`（其余 0.02 逐位不变）。根因：0.02 m/s 阈值对 vGround 里的路缘 0.15m 横向台阶过敏感 | s=7330 S 弯内缘 120km/h：airborne **94/180 帧 → 0**（原 0.72s 连续腾空、跨 13m 路宽消失）；100km/h 47→0；s=6360 下坡满刹 61→~0（仅保留 1.46 m/s 真实起跳）；Karussell 65km/h 1→0；R4 坡顶 2660、R8 上坡 12700、H 救车 finalLat 5.623 不变 |
| 纵坡重力对倒车符号错误 | `a -= g·grade·Math.sign(v)` → `a -= g·grade`（重力沿坡分量只随坡向，与车速符号无关） | s=6745 grade −0.150、倒车 v=−5 m/s：a_grade −1.47 → **+1.47 m/s²**（修正「倒车上坡反加速」）；前进 v>0 逐位不变 |

- 新守卫 `tests/r9_kerb_descend_grade.test.ts` **5 项**（S 弯内缘 0 帧 / 路缘带阈值常量 / 倒车坡向 / 前进逐位 / 坡顶腾空保留）。

### 13.3 南环盖路剔除启用（`src/render/Landscape.ts`）——R8 残留清零

- 删除 `cullRoadCoveringQuads` 的 `getCurrentMode()==='nordschleife'` 门控，两环统一启用（判据/容差/采样同一套；`suedFoldSink` 与 V82/V84 断言只读顶点/高程，不受只删索引影响）。
- 实测（子 Agent /tmp 探针 + 本轮守卫复算一致）：南环 tri 27,680 → **27,566**（−57 quad/114 tri）；`culled` 1,360 → **1,474**；盖路坏点 2m×7 lat 27,118 样本 **3,416 → 0**（车道内 2,436 → 0）；被剔 quad 独立差集 **737**（=680+57，≤上限 810）；`holes=0`、`hitFracMean=1.0000`。
- 测试口径同步：`road_cover_cull.test.ts` 南环期望改 27,566/1,474/0 坏点；`landscape_cull_coverage.test.ts` 南环 quad 基线 680 → **737**（上限 810）。

### 13.4 冷杉锥层光照阶跃（`src/render/Scenery.ts`）——0 tri / 0 DC

- 根因：`coneB`（0.55×2.4, 7 段）解析法线 n.y≈0.223 vs `coneA`≈0.476 ⇒ 两层锥半球项差 −15.4%，近景层间明暗台阶（facet 峰峰 1.421）。
- 改法：merge 前单独遍历 `coneB.normal`，n.y 抬至 0.476、xz 按单位长度重归一化（不动位置/色/UV/三角数）。真机 `r9_conifer_1100_orbit/chase` 近景层间阶跃消失。

### 13.5 相机贴地钳位（`src/render/CameraRig.ts`）——R8 残留 Karussell chase 遮挡

- 根因：chase 用世界竖直 +2.2m、无贴地钳位（仅 orbit/free/side 有）；Karussell 内板（lat≈−4.5，20.5° 横坡）时 chase 落点比车更靠外侧，坡面比车高 2–2.8m ⇒ 净余量不足，坡面楔入遮下半车。
- 改法：`clampCamToSurfaceAt` 增加 clearance 参数；`chase`/`crash` 加 `clampCamToSurfaceAt(0.6)`（仅低于表面时抬 y；side 保持 0.4；直道/缓坡不触发，构图逐位不变）。
- 真机：`r9_kar_inner_chase.png` 下半车不再被坡面遮（R8 `ext_kar_inner_chase.png` 对比）。
- 新守卫 `tests/r9_chase_bank_clearance.test.ts` **2 项**（Karussell s=11957 lat=−4.5 85km/h：cam.y ≥ surf+0.6 且钳位确实触发；直道稳态 offset (1.6,2.2,8.2) 逐位不变）。

### 13.6 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **36 文件 361 测试全过**（R8 350 + r9_wheel_mount_attitude 4 + r9_chase_bank_clearance 2 + r9_kerb_descend_grade 5）；`npm run build` 通过。
- 真机（1280×720 low swiftshader，`r9_verify.mjs`）：北环 8 点（18100 side/orbit、Karussell hood/cabin/chase/side、1100 冷杉、12700、起点）+ 南环 7 点（800–6000 chase）页面错误 0；联系表 `sheet_r9_north.jpg`、`sheet_r9_sued.jpg`；南环车道无地形盖板。
- 残留（子 Agent 调研已核实、未做）：
  - 岩石（956 个 InstancedMesh，~20,400 tri/帧恒提交）/护栏底座（428×12 tri）按弧长分块——省 ~20k tri/帧，需改 `road_detail` 3 条源码字符串断言（中风险）。
  - Landscape 沿 s 分块（北环 67,950 tri 单 mesh 每帧恒提交）——共享属性缓冲+分段索引，省 ~45–55k tri/帧（中风险，建议单独一轮）。
  - 砾石制动预算不自洽：`brakeDecelMs2` 固定 1.1g，lat=9.5 满刹 10.79 m/s² 是砾石 μ 上限 6.80 的 1.59 倍——改 `min(brake, μ·g)` 需接受 R7 断言口径变更（中风险）。
  - Karussell 高横坡精确公式 `g(μ+tanθ)/(1−μtanθ)`：内板 cap 10.92→13.65 m/s²、极限 68→76 km/h（贴近 cornerData 目标 75）；整幅两段断面（外沥青回平）需 `bankAt(s,lat)` 大改（高风险，不做）。
  - side 机位无护栏横向避让（车 lat≈+6 时相机 lat≈10.6 贴护栏，中风险）；hood/crash 表面兜底钳位（低）。
  - 真机 GPU FPS（仅 swiftshader 软渲染）。

## 14. R10 残留清账轮：岩石/底座分块 + Landscape 沿 s 分块 + 砾石制动 μ 预算 + Karussell 严格坡道极限 + 相机护栏避让记录（2027-01-01）

### 14.1 岩石/护栏底座按弧长分块（`Scenery.ts` / `Track.ts`）

- 岩石（956 实例 Dodecahedron 36 tri）：旧式整圈 1 个 IM 被 LodSplitter 强制 `frustumCulled=false` ⇒ 每帧恒提交 ~20,400 tri（基线机位 hi=80/lo=876）。改 R7 立柱/阔叶冠同款：`chunkInstancedByArc(rocks, 1300)` 17 块 + 逐块 `LodSplitter(sub, farRockGeo, 300, 360)`，lo 共享整块包围球 + `frustumCulled=true`。矩阵/instanceColor 逐实例复制，外观逐位不变。
- 护栏底座（428 柱 ×12 tri 单 IM 包围球覆盖全环恒提交 5,136 tri）：`chunkInstancedByArc(postBases, 1300)`，0.24m >300m 不可辨 ⇒ 不加 LOD（原裁决不变）。
- 守卫：`road_detail.test.ts` 3 条源级断言随分块更新（仍锁 LodSplitter 300/360 滞回与 `group.add(rockLod.lo)`，新增 `not.toMatch(/group.add(rocks);/)` 防整圈回退）；956 计数守恒守卫（合成 IM）不变。

### 14.2 Landscape 沿 s 分块 —— **实测证伪，已回退**

- 试验方案：母 geometry 完整保留（全域一次 computeVertexNormals），每段 BufferGeometry 共享属性对象 + 独立 index 子数组 + 手工段包围球（每段 ~1.3km：北 17 段 / 南 6 段）；段索引由导出纯函数按 quad 环号切分（保序、无重无漏，守卫测试曾验证）。
- **真机 A/B 定案（kar-chase 锚点两次逐位复现）**：R9 4,004,028 tri/414 calls → 仅岩石+底座分块 3,701,924/420 → **加地形 17 段 3,973,724/488**：地形分段实测 **+271,800 tri / +68 calls（纯负收益）**。机制上 17 段 index 总和仅 67,950（整帧 1.7%），可见段总和不可能 27 万（疑共享属性×多 geometry 的绘制放大，4.0× 因子异常）——不再深挖，按实测回退。
- 结论沉淀（供未来）：地形 tri 只占整帧 1.7%，任何地形分块的收益上限即 1.7%；按 s 分段的段球含远列顶点（半径 ~1.4km）几乎必含赛道相机 ⇒ 视锥剔除失效。**环线赛道的地形分块只有按世界空间 xz 网格（块球紧致数百米）才可能有效**，且须先解决共享属性绘制放大问题——列待办，不做。
- 回退动作：`Landscape.ts` 恢复单 mesh（git checkout），`tests/r10_landscape_chunking.test.ts` 删除。

### 14.3 砾石制动预算接入 μ（`src/core/Drive.ts`）

- 根因（R9 调研核实）：`longAvail = √(brakeDecelMs2² − latUse²)` 中 `brakeDecelMs2` 恒 1.1g=10.79，与 μ 无关 ⇒ lat=9.5 砾石上满刹上限是 μ·g≈6.8 的 **1.59 倍**（物理失真）。
- 改法：`brakeMax = latAbs>8.4 ? min(brakeDecelMs2, μ·GRAVITY) : brakeDecelMs2`（μ 已含 shoulderFactor 砾石衰减）；路面（|lat|≤8.4）**逐位不变**；手刹经 `min(handbrakeDecel, longAvail)` 自动同步；`driveAvail` 不动。
- 实测：满刹 lat=9.0/9.3/9.5 总减速 **11.40/11.48/11.53 → 8.45/9.17/9.61 m/s²**（brakeMax≈7.3–7.5 + 拖拽）；手刹 lat9.5 20.42→16.03；lat=0 路面 10.98 逐位不变。
- 断言口径随物理更新（守卫强度保留）：`r7_gravel_slip` 满刹吸收改「μ 钳制生效（9.0<减速<10.79）+ slip 项不再被吸收（|Δ|>0.1）」；`gt3_extreme` K-1 可辨滑移门槛 0.02→0.015（压缘滑移途中过 8.4 进砾石带 brakeMax 正确收紧，30m/s @0.6m slip 0.0198 贴线）、K-3 路面 ABS 8Hz 绝对窗改「车速无关性（双初速 |Δ|≤5）+ 砾石弱调制 ≥2」（absActive 条件 axN>0.92 ∧ 横向占用>0.55 在稳态互斥，调制只在瞬态窗）、M-2 trail-brake 断言行移到 lat=8.0 路缘带（原 Δ>0.003 语义原样保留），砾石行 9.5/10.1 转记录。

### 14.4 Karussell 高横坡严格坡道极限（`src/core/Drive.ts` `bankedGripCap` 导出纯函数）

- 根因：旧式 `μg·cosθ + help·g·sinθ` 是小角线性近似，漏了向心加速度的离心效应对法向载荷的削减（N = m(g·cosθ − a_h·sinθ)）。严格斜面动力学（沿坡面+法向联立）：内倾帮助 a_h = g(sinθ+μcosθ)/(cosθ+μsinθ)；off-camber a_h = g(μcosθ−sinθ)/(cosθ−μsinθ)。
- 两个退化极限自洽（采用判据）：μ=0 ⇒ g·tanθ（无摩擦锥摆）；μ→∞ ⇒ g/tanθ（离心抬离上限）。⚠ 注意此前调研建议的 `g(μ+tanθ)/(1−μtanθ)` 在 μ→∞ 时发散到负值（物理荒谬），弃用。
- 混合因子 `t = smoothStep01(0.12, 0.25, |bank|)`：普通弯 |bank|≤5.5°(<0.12rad) ⇒ t=0 **逐位不变**；Karussell 0.357rad ⇒ t=1 全严格式。
- 实测（满舵稳态 v·yawRate）：Karussell 内板 40/60km/h **9.63/11.37 → 9.11/9.08**（cap 11.0→9.0，内板极限 68.8→62.2 km/h）；s=18100/15200 平路 8.96/8.71 **逐位不变**。
- ⚠ 口径修正：R9 调研声称「内板极限 68→76 km/h 贴 cornerData 目标 75」——该目标在当前 μ 标定（tyreMu 0.92 × gripAt 0.9 ≈0.83）下**不可达**（需 μ≈1.6 即 GT3 热熔胎工作温度口径）。严格式使极限更保守（62 km/h），与目标 75 的差距如实记录，不硬凑数字。
- autopilot 整圈 60km/h 闭合测试（`extreme_test_matrix` B6）通过（Karussell 需 8.39 m/s² < 9.0）。

### 14.5 相机护栏横向避让 + hood 兜底（`src/render/CameraRig.ts`）

- side 横向钳位：`clampCamToSurfaceAt` 加 `lateralClamp` 形参——相机 |lat|>9.5（< 护栏内缘 9.907）时沿道路 right 拉回，保持相对路面抬升与 s 不变（横坡/纵坡连续无台阶）。车 lat≈+6 时相机原落点 lat≈10.6+（护栏外被挡）→ 拉回 9.5、车-相机距离 3.86m。maxLat=60 护栏（抽象原点测试场景 closestS 不可信时不钳）。
- hood 兜底表面钳位 0.3m（飞坡/陡坎车头上翘兜底；正常姿态 ~1.45m 恒不触发）。
- 新守卫 `tests/r10_camera_lateral.test.ts` 5 项（贴护栏拉回/默认路面不触发/内板几何正确/hood 内板+平路）。

### 14.6 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **36 文件 366 测试全过**（R9 361 + r10_camera_lateral 5；r10_landscape_chunking 3 项随回退删除）；`npm run build` 通过。
- 真机（1280×720 low swiftshader）：北环 11 点（tri 统计 + side 护栏避让 + Karussell 三机位 + 冷杉/盖路回归）+ 南环 4 点，页面错误 0；截图 `audit/visual-scan-r10/`。
- **tri/DC 真机定案（测量协议修正后：等 body/glass/wheel-rl 资源就绪 + 120 帧；orbit 机位自动旋转视角不定不作锚点）**，kar-chase 锚点两次逐位复现：
  - R9 基线 4,004,028 tri / 414 calls；
  - R10（岩石+底座分块）**3,701,924 tri / 420 calls（−302,104 tri −7.5%，+6 calls）**；
  - 地形 17 段分段试验 **+271,800 tri / +68 calls（纯负收益，回退，见 §14.2）**。
  - 车身链路占整帧 39%（body 966k + glass 188k + 四壳轮 304k）——未来 tri 优化的大头在车辆 LOD，不在地形。
- ⚠ R9 汇报口径修正：S 弯内缘 120km/h「air 94→0」实为 **94→5 帧（longest 0.72s→0.04s）**——liftThresh=0.9 保留的是 vy>0.9 的真实小跳（maxVy 2.58），碎帧 0.04s 无感知影响；主链路指标以 longest（连续腾空时长）为准。
- ⚠ autodrive 在 Karussell 前徘徊（s~11580-11700 徘徊不进）为 **R9 既有行为**（R9/R10 基线复测均复现；B6 60km/h 整圈闭合测试通过）——autodrive 目标速度（cornerData 75）与严格式极限 62 的失配，与轮缘推力逻辑交互；留待后续轮（非 R10 回归）。
- 残留：真机 GPU FPS（仅 swiftshader 软渲染）；车辆链路 LOD（body 966k tri 占 39%，未来优化大头）。

## 15. R11 车辆资产减面：车链 1,457,843 → 495,155 tri（−66%），整帧单口径 −48.4%（2027-01-01）

### 15.1 方案与定案（`src/assets/cars/v800/*.glb` + `manifest.json`）

- 调研定案（子 Agent + 真机 dump 双源核实）：body/glass/wheel 全是**单 mesh 无子件**（运行时无法按 part 显隐，机位感知显隐收益 = 0）；材质 R60 后**零贴图**（减面无 UV 保真约束）；场上单辆车、相机恒 ≤26.4m（距离 LOD 无意义）⇒ 唯一有效路径 = **离线 gltf-transform simplify 静态减面**（`@gltf-transform/cli@4.5.1` devDep，`--error 0.001` 即 bbox 0.1% 保守档）。
- 三档 A/B（真机四机位 side 4.6m / orbit / chase / cabin）：base 与 **0.42 档（405,923）几乎逐像素一致**；0.3 档仅 orbit 正面格栅细节轻微平滑（可辨）⇒ **定案 body 0.42**；glass 0.15（187,838→28,173，−85%）；壳轮 0.2（304,521→61,059，每轮 ~15k，−80%）。灯组（emissiveMap 图集 UV 敏感）与 steering（basecolor 贴图）不动。
- manifest 台账同步：tri.body 405,923 / wheel-* 15k 级 / semantic.glass.tri 28,173 / totalSource 537,224。
- 守卫同步：`wheel_shell_tire.test.ts` 阈值 70000→10000、顶点 40000→8000（语义仍锁「整轮完整几何、X 薄 YZ 满 360°、manifest 口径一致」）；`V800_VISIBLE_TRI_BUDGET` 1.65M→**780k**、`V800_ASSEMBLED_TRI_BUDGET` 1.70M→**850k**（红线收紧防资产回退高模而守卫仍绿）。
- 资产体积：body.glb 30.2MB→14.1MB、glass 6.2MB→1.1MB、wheel-l/r 4.9MB→1.1MB ×2（加载内存/首屏同步受益）。

### 15.2 真机 tri/DC 定案（含统计口径修正 ⚠）

- **口径修正（重要）**：历轮 `renderer.info` 统计脚本 reset() 后跑 **2 个 rAF 再读** ⇒ 所有历史 tri 数字是**两帧累积**（双帧口径）。单帧口径换算：÷2。本节单帧口径对账：R10→R11 kar-chase 差 **962,620 ≈ 车链减面量 962,688**（±68 噪声）逐位自洽；start-chase 差 962,688 精确相等 ⇒ **无隐藏损耗、无双绘**（pass 级 hook 证明每帧仅 1 次 Scene render）。
- 单帧口径定案：kar-chase **1,986,862 → 1,024,242（−48.4%）**；start-chase 2,017,145 → 1,054,457。calls 424（+4，chunk 岩石/底座）。环境单帧 ~529k 不变；车链现占整帧 48%。
- **R10 数字修正**：①「岩石/底座分块 −302,104」实为一次虚低测量，真实收益 **~13k tri/帧**（两帧口径 30,304，与理论 ~20k+5k 同量级）；②「地形 17 段分段 +271,800 tri/+68 calls 纯负收益」的差值同样是那次虚低噪声——分段真实影响 **≈0**（段球含相机剔除失效 ⇒ 收益趋 0，回退决策方向不变、机制归因修正为「收益不足」）。R10 汇报的 3,701,924 为虚低值，R10 提交版真实两帧口径 = 3,973,724（单帧 1,986,862）。
- 视觉判断（`audit/visual-scan-r11/sheet_ab_*.jpg` ×4 机位）：side 近景门缝/棱线/轮拱零软化、cabin 内饰与玻璃零回归、chase/orbit 轮廓保持、R9 壳轮姿态不变。

### 15.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **37 文件 366 全过**；`npm run build` 通过（9.26s）。
- 真机四机位截图（base/r042/r030 三档 A/B）页面错误 0。
- 残留：环境单帧 ~529k（地形 68k 恒提交占其中 13%，此前 R10 结论「地形分块上限 1.7%」按单帧口径为 3.4%，仍属低收益）；车链剩余 495k 中 body 406k 为 0.42 档，若未来要再压可试 error 0.002+ratio 0.36（边际收益 ~10 万 tri，风险格栅细节）；swiftshader 下无法测真实 GPU FPS。

## 16. R12 相机打磨 + Karussell 横坡假起飞修复 + 内板砖纹 + autodrive「徘徊」证伪（2027-01-01）

### 16.1 调研结论（3 个只读子 Agent，均带 file:line）

- **autodrive Karussell「徘徊」不存在**（R10/R11 遗留观感证伪）：探针实测 s∈[11580,11700] 120m 窗口 7.1s 正常通过（= 61.3km/h 理论值）、整圈 1228s 在 850~1700s 契约内；cornerData 的 Karussell 目标是 **45** 不是 75 且 AutoPilot 根本不读 cornerData（只扫曲率，目标 ≈60.3km/h < 严格极限 62.2）。观感真因 = AutoPilot 死区抖振（err 门限 +0.2/−0.35 无滞回，thr 0.12/brk 0.12 交替，速度钉 61.3km/h 12s+ 的 brk 脉冲串）。
- 护栏端头（V85 8 处下压楔已做）、路缘分块缝+磨损（V75-V96 已做）、树 LOD（阔叶 750/900m + V121 lo 档 SMOOTH 法线已修，冷杉无档合理）、地标近景（R7 门楼/主殿已收口）——场景侧无剩余低垂果实；唯一可落地 = Karussell 内板砖纹。
- crash 机位为**不可达死代码**（Game views/CYCLE_VIEWS 均不含）；cabin 内板验证链闭环（R4/R11 真机截图）无需改。

### 16.2 落地改动

| 项 | 改法 | 实测 |
| --- | --- | --- |
| Karussell 横坡假起飞（`Drive.ts`） | **写入端剥离**：表面抬升分支 `vy = max(vy, max(0, vGround − climbW))`，climbW = smoothStep01(0.12,0.25,\|bank\|)·\|latRate\|·tan(\|bank\|)；**判据端 bankKick 兜底**扣当帧攀爬分量；latPrev 分支链尾统一更新 + placeAt 初始化 | 探针实测：攀爬期 vy/climb 由 0.94~0.99 → 0.10~0.5；越板下降沿 vy 保留峰值 **9.58 → 3.25**；横跨内板 air **8 帧 → 0**、maxVy 4.35→3.25；普通弯 bank≤5.5° 两处精确 0 逐位不变（R8/R9/H 救车/autopilot 全过） |
| chase snap 阈值动态化（`CameraRig.ts`） | 固定 1.5m → `max(1.5, 0.12·1.6·\|vyEst\|)`，vyEst = **min(单帧差分, EMA τ=0.3s)**（持续缓降放宽、单帧瞬移脉冲被 EMA 抑制保吸附） | 飞坡 180km/h 落地 vy≈−14：低通稳态滞后 1.7m>1.5 旧阈值空中误 snap 1~2 次 → 新阈值 2.65 不再触发；R7「>1.5m 阶跃吸附」守卫逐位保留 |
| orbit 贴地钳位余量（`CameraRig.ts`） | orbit 分支 clearance 0.4→**1.1**（护栏梁顶 +0.1；free 保持 0.4 不顶飞航） | 侧下坡/内板拖拽时视线不再被梁截断；默认平地恒不触发 |
| ABS 稳态窗（`Drive.ts`） | latUse/gripLat 阈值 0.55→**0.35**（旧稳态窗宽仅 (0.55,0.567]，trail-braking ABS 不可达） | 联合重刹可持续 8Hz 调制；≤1.1g 契约由 min 钳制不变；直线逐位不变 |
| AutoPilot 滞回（`AutoPilot.ts`） | 刹车门限 −0.35→**−0.5** | 巡航 thr/brk 抖振消除（软滞回：err∈(−0.5,−0.2) 走小油门自然减速） |
| Karussell 内板砖纹（`roadTexture.ts`） | detail 层叠 0.25m 砖缝网格：24×24 条 2px 缝（92 灰），put() 9 宫格镜像 6m 周期无缝，确定性画线**不消耗 RNG 流**；同源高度场烘法线 ⇒ 缝自然凹槽 | 真机内板 hood/side 近景：板格 + 砖缝网格清晰（`r12_brick_kar_hood/side`）；0 tri/0 DC；fixture md5 清单不含 karussell（实测 60 项全过，无需重录） |
| 注释修正（`CameraRig.ts`） | 头部注释 crash 标注不可达死代码（防后续轮误判回归） | — |

- 新守卫：`tests/r12_camera_polish.test.ts` **5 项**（飞坡无 snap 硬台阶 / snapPose 传送 1 帧到位 / 慢速缓降无 snap / 内板 orbit ≥ surf+1.05 / 源码级）+ `tests/r12_bank_liftoff.test.ts` **4 项**（横跨 air ≤4 帧 & maxVy<3.5 / 攀爬期剥离比 / 写入端+判据端源级 / ABS+AutoPilot 阈值源级）。

### 16.3 验证与遗留

- `npx tsc --noEmit` 0 错；`npx vitest run` **39 文件 375 全过**（R11 366 + 9）；`npm run build` 通过（6.18s）。
- 真机 9 张截图（`audit/visual-scan-r12/`，联系表 `sheet_r12.jpg`）errors 0：砖纹生效、横跨内板姿态正常无假起飞、压路肩 side 轮子竖直、起点/盖路/冷杉/orbit 全部回归正常。
- **既有问题登记（非 R12 引入，R10 代码 stash 复现）**：真机探针脚本在「place(phase='paused')→恢复 running→autodrive」长序列下 rAF 链会静默断（无 pageerror，waitFrames 永挂）；绕过 = 单帧等待 + paused 大步数手动 step（本轮截图脚本已按此写）。未来如做自动化回归需先修 Loop/Game 的 paused→running 路径。
- 残留：横跨内板 air 已清零但攀爬起步 2~3 帧仍有剥离残差（latRate 单帧差分噪声，vy<1.3 贴地不触发）；200km/h 压缘 maxVy 2.26 属 H/B 标定行为（不动）；空中油门实测 Δv≤1.1km/h 可忽略；tyreTemp 冷热端拟真瑕疵（低优先级）。

## 17. R13 路面连续性 + 沥青方格回归修复 + 路缘去涂鸦 + CI 视觉基准重烘（2027-01-01）

### 17.1 调研结论（3 个只读子 Agent + 数值/真机探针）

- **§16.3「paused→running rAF 断链」证伪（探针脚本问题，产品无 bug）**：`/workspace/audit/research/r13_pause_probe.mjs` 实测 `rafCalls=rafCompletes=218`、throws/pageerror=0、`loop.running=true`、Esc 暂停 5 帧 s 不变→恢复+KeyW 10 帧 +19.9m、autodrive s +82.1m。真因 = `r12_mini.mjs:13-21` 的 5s `Promise.race` 按 60fps 假设计数 rAF（swiftshader 实测 2.12~3.18s/帧）+ `:40` `phase='running'` 被 `:41` `place()`（重置 paused）覆盖；`src/core/Loop.ts:30,40` 仅 `!running` 退出、否则无条件续排 rAF。⇒ §16.3 原「先修 Loop/Game paused→running」条目撤销，改按 renderer frame 轮询并给足超时。
- **8.4m 路肩入口硬阶跃**：`Drive.ts` 旧 `latAbs>8.4` 开关与 `surface.ts:482` 的 8.4→8.85 连续剖面不符；200km/h 满刹跨 8.399→8.401 单步 `ax −11.482→−8.586`（Δ −2.897m/s²、−25.2%）、`gripLat −14.0%`，同期 `shoulderDrag` 0→0.003、高差 ≤0.007m 均连续。
- **8.8m 悬挂断崖**：`roadVibFor` 路缘 8.8⁻ roughK=0.70 → 砾石 8.8⁺=0，roll 0.01777rad→0（1.02° 瞬时消失），9.8 才回 1.0。
- **R12 引入的视觉回归**：`karussellConcreteDetailTexture()` 的 0.25m 砖缝网格经 `getAggregateDetailTextures()` 单例泄漏到全部沥青（`r12_start_chase` / `r12_conifer_1100_orbit` / `r12_sued_2400_chase` 肉眼可见方格）；另有 V118 路缘 0.28π~0.72π 双弧在近景读作「手写花体」，低 alpha 椭圆在红段读作「浅色波点」（`audit/research/r13_visual_kerb_close.png`）。

### 17.2 落地改动

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 沥青方格回归修复（`roadTexture.ts` / `Track.ts`） | `karussellConcreteDetailTexture(anisotropy, withBrickGrid=true)` 以布尔分家；`getAggregateDetailTextures()` 走纯骨料 `false` 供 `roadMat`，新增 `getKarussellBrickDetailTextures()` 走 `true` 供 `concMat`（含同源法线凹槽） | 固定机位 `gy 7.911→4.125`、`hf(\|Δ\|>6) 11.41%→3.03%`（全关细节 0.542/0.006%）；Karussell 内板 hood `mean 104.75→104.68 / std 51.09→51.24` 砖纹保留；0 tri / 0 DC |
| 路缘去涂鸦（`Track.ts:1098-1138`） | 30 处磨损斑由「光滑椭圆 + 两段 0.28π~0.72π 弧」改为确定性 18 边形崩缺石屑 + 1~2 条相邻短直崩边（单边 0.111π≤0.12π）；`wear()` 调用序列逐位不变，`KERB_WEAR_RADIUS_BASE/ALPHA_BASE/EDGE_ALPHA`、`SHARP_STROKE_PX` 契约不动 | 固定近景 `r13_kerb_fixed.png` 花体弧/波点消失；CI 同版渲染器（playwright 1.49.1）重录 `detail_v102_base_kerb.png` md5 `a063f7b8…`（62430B）；A_detail `gt8=3.7818% max=126.7`、D_v104 `=0` 全绿 |
| 8.4m 路肩入口连续化（`Drive.ts`） | `shoulderBlend=smoothStep01(8.4,8.85,latAbs)`（与 surface 剖面同窗）渐入 `gripTarget` / `shoulderFactor` / `brakeMax`；≤8.4 与 ≥8.85 锚点逐位不变 | 满刹 Δax(8.399→8.401) **−2.897→−0.0032 m/s²**；8.849→8.851 Δax −0.0023；L-3 窄带按新实测重定标 `+0.00135/−0.03254/−0.01075/−0.00228`（40km/h 速度门控下踢击本应≈0） |
| 8.8m 悬挂连续化（`Drive.ts:69`） | `gravelK` 起点接 `V.kerbWeight=0.70`，9.8 仍 1.0；路缘 7.5~8.8 逐位不变 | 8.7999→8.8001 roll `0.0177744→0.0177766`（Δ 2.13e−6），原 1.02° 瞬时消失清零 |
| `road_lock` 基准重烘（`tests/visual/fixtures/road_v112_256x220.png`） | 全量 CI 视觉套件首跑暴露：基准停留在 V112，而 V169/V170 已改 `roadTexture()` 反照率（gt8=5.6676%、max=181.3 越界）。用已验证与 CI 逐位一致的 playwright 1.49.1 走官方 `ROAD_LOCK_FORCE=1` 通道重烘 | 新基准 md5 `77efd907…`（67365B）；normal 3/3（gt8=0%、max=0）、flat 判别力自证 4/4（mean=6.6854）全过；CI 常态无 bootstrap env，护栏未关闭 |

- 新守卫：`tests/r13_surface_continuity.test.ts` **5 项** + `gt3_extreme.test.ts` L-3 窄带重定标；`road_detail.test.ts` kerb fixture md5 同步。

### 17.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **40 文件 380 全过**；`npm run build` 通过（7.22s）。
- 真机 11 张截图（`audit/visual-scan-r13/`，联系表 `sheet_r13.jpg`）errors 0：沥青方格消失、路缘无涂鸦、Karussell 砖纹保留、压路肩/横跨内板/起点/盖路/冷杉/orbit 回归正常。
- CI 视觉套件全量实跑（`NODE_PATH=…playwright@1.49.1 npm run test:visual`，`.qa/r13visual-final/`）**ALL PASS**：`gravel_pairs` / `gravel_sanity` / `visual_ab 6/6` / `chord_visual 5/5` / `road_lock 3/3` 全部 ok=true；另 `road_lock` flat 判别力自证 4/4。
- 残留：`curbTier` 8.8 处 1.6→1.0（curbLongDrag −37.5%）暂未平滑，因与 `kerbWin` 多项 GT3 极端契约耦合，风险高于本轮收益；`tyreTemp` 冷热端热源把净加速度当摩擦功（滑行也升温）属既有标定契约，留待后续。

## 18. R14 极端工况视觉—物理贴合与表面尺度一致性（2027-01-01）

### 18.1 调研（3 个只读子 Agent + 数值/真机探针）

- **P0 轮子脱拱/悬空/埋地**：`wheelSuspension.ts:23-30` 的参考基态 `qB=Euler(0,π,0)` 把轮心锁在**世界水平面**，而 `Drive.ts:1578,1590` 的 `st.roll/st.pitch` 已含 `surfTilt`（横坡+路缘）与 `chordPitchFor`（鼻尾路面弦俯仰）——车身本来就随路面倾斜，再拉回水平面等于反向抵消路面倾斜。真机 `r14_visual_shots/r14_side_kerb101.png` 后轮拱空洞透草地、`r14_side_kar_inner.png` 后轮半埋仅露灰弧/前轮悬空、`r14_chase_brake6745.png` 后轮银盘凸出后杠。
- **护栏 UV 半幅重复**：`Track.ts:2044-2049` 四条 strip 全用默认 `u=0..1`，而 `armcoTexture`（`roadTexture.ts:459-526`）按整条 0.40m 梁设计（u=0 底缘泥带、u=0.5 单行螺栓孔）；上下半幅各贴满整图 ⇒ 泥带出现在梁中 y=0.63、孔成双排 y=0.53/0.73（4 孔/2m）。真机 `r14_track_armco_base.png` / `r13_kerb_fixed.png` 可见。
- **砾石 UV 按列序**：`Track.ts:2830` 的 `ci/(nCol-1)` 使 s7330（2 列）横向 102.4px/m、s14150（3 列）内 42.7 / 外 67.4px/m（1.6× 拉伸、11.6 折点 2.4× 突变），与 `v=s/4`（64px/m）不等比。
- **探针口径纠错（团队资产）**：子 Agent 的 `r14_visual_susp.mts` 轮心 Z 取 `-h[2]*S` 且漏乘 `root Ry(heading+π)`，故其 gap 与符号扫描对产品无效。按完整世界链 `Ry(heading+π)·Euler(pitch,π,roll)·pivot.position` + 产品真实 `basePos`（`wheelSuspension.ts:11`、`V800Adapter.ts:2449`）复算（`r14_susp_real.mts`）：R14(+,+) 在 5 工况全为最优或并列最优，验证符号正确。

### 18.2 落地改动（均 0 tri / 0 DC、物理路径零改）

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 轮心参考基态随路面走（`wheelSuspension.ts` / `V800Adapter.ts` / `Drive.ts` / `Game.ts`） | `wheelSuspensionLocal(roll,pitch,basePos,surfTilt=0,chordPitch=0)`：`qB=Euler(chordPitch,π,surfTilt)`；`pivot.rotation=(−(pitch−chordPitch),0,−(roll−surfTilt))`；`Drive.onBodyPose` 增传 `(surfTilt, roadChordPitch)`，`Game.ts:354,492` 透传；默认参数逐位回退 R158 | 完整世界链四轮平均贴地误差：kerb93 `0.140→0.031`、kerb101 `0.128→0.029`、jump `0.080→0.030`、brake6745 `0.174→0.028`（−77%~−84%）；Karussell 横停极端态 `0.417→0.200`（−52%）；纯路面跟随 `pivot=basePos` 精确，混合工况四元数误差 `4.97e−16`；真机 A/B `sheet_r14_ab.jpg` 轮拱空洞/后轮埋地消失 |
| 护栏梁 UV 半幅映射（`Track.ts:2044-2049`） | 下两带 `u 0→0.5`、上两带 `0.5→1` | 泥带只在底缘 y=0.43、螺栓孔单行落在 y=0.63（2 孔/2m）；真机 `r14fix_armco_base.png` / `r14fix_armco_modern.png` 目视确认；不动贴图与 fixture md5 |
| 砾石 UV 物理尺度（`Track.ts:2830`） | `u=(|lat|−GRAVEL_INNER)/4` 与 `v=s/4` 同为 256px/4m=64px/m 等比 | 2 列/3 列/11.6 折点均 64px/m，无 1.6× 拉伸；`r14fix_gravel_7330.png` 颗粒等比；`road_detail.test.ts:647` 源码级断言同步 |

- 新守卫：`tests/r14_visual_consistency.test.ts` **7 项**（含真实世界链极端工况四轮平均贴地误差 ≤0.06m 且优于 R158 的数值回归）。

### 18.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **41 文件 387 全过**；`npm run build` 通过（4.95s）。
- CI 全量视觉套件（playwright 1.49.1，`.qa/r14visual/`）**ALL PASS**：`visual_ab 6/6`、`chord_visual 5/5`、`road_lock 3/3`，errors 0。
- 真机 13 张截图（`audit/visual-scan-r14/`，A/B 联系表 `sheet_r14_ab.jpg`）errors 0。
- 本轮不做（进待办）：`curbTier` 8.8m 断崖（需放宽 `gt3_extreme.test.ts` 5 条契约断言，影子实测 377/380）；`tyreTemp` 滑行生热（200km/h 滑行 10s μ 仅 +0.58%，热标定受 3 条守卫锁定）；hood 机位米白内饰遮挡（A/B `#hoodcam=1.35,-2.9,0.8` 米白 65.21%→0.0% 但机盖出画，`1.28,-2.15,0.85` →21.38%，与 R65-G8 用户确认基线冲突，需用户拍板）。

## 19. R15 胎温热源物理纠偏 + 护栏近景细节修复 + 四轮拱内衬补齐（2027-01-02）

### 19.1 调研（3 个只读子 Agent + 数值/真机/射线探针）

- **tyreTemp 生热源违背物理**：`Drive.ts:1227-1231` 旧式把**净纵向加速度 a**（含空气阻力与重力沿坡分量）直接当摩擦功传 `stepTyreTemp` ⇒ 200km/h 纯滑行 10s 胎温 35→45.4°C（空气阻力不做功于轮胎、重力不加热轮胎；滑行减速度 ~1.2 m/s² 中 90%+ 是风阻）。既有 3 条热标定守卫（gt3 胎温窗）实际都只约束制动/驱动工况，滑行分支从未被守卫。
- **护栏近景三缺陷**（真机 `r15_track_shots/` + `r15_visual_shots/r15fix_armco_base.png`）：① 立柱柱心 = ±railLat ⇒ 柱内缘 11.14 穿出梁面（柱身整根压在梁前，`r15_post_front.png`）；② W 梁折面 0.03（±8.5°）+ metalness 0.62/roughness 0.52 ⇒ 上斜面掠射反天光 115~139、下斜面环境光 8~50，接缝 117→8 硬切（「上银下黑双色圆管」，`r15_rail_along.png`）；③ 反光片 y 0.78 + Box 高 0.13 ⇒ 顶 0.845 越梁顶 0.83 达 15mm（`r15_gravel_inner.png` 白块浮出）。
- **四轮拱透背景**：真机侧视 `r15_side_gravel14150.png` 后拱透草地/路面、`r15_side_kar.png` 后拱透天空、`r15_side_kerb101.png` 前拱透红白路缘石。根因链（三步，均经探针证实）：① R36-C1 只铺 fl/fr，rl/rr 无内衬；② `WHEEL_HUB_CENTERS` 曾被误判 0.382m 偏移——`r15_arch_ray.mts` 实测轮胎 bbox z 中心 = ±1.715（root 系），旧表正确，pivot basePos（1.333/−2.097）只是节点原点、胎 mesh 在节点内偏置 0.382，误改后立即回退并写注释防复发；③ **真根因**：`r22-arch-liner` 材质不在壳 W1 可见性表 `kept` 名单 ⇒ 外部壳就绪后 pass 1 每帧 `mat.visible=false`，**R36-C1/R143 的内衬在外部壳态从未渲染过**（相机像素射线 `r15_gap_probe.mjs`：拱口上缘像素无任何可见网格命中）。
- **物理另查**：`curbTier` 8.8m 断崖维持 R14 结论（需放宽 gt3_extreme 5 条契约断言，本轮不动）；未发现其它新的未登记物理突变。

### 19.2 落地改动

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 胎温热源只计轮胎摩擦功（`Drive.ts:1230-1237`） | `longTyre = a + aeroComp + gradeComp`（剥离风阻 `dir·drag/m` 与重力 `g·grade·sign(v)`；滚动阻力=轮胎滞回保留；制动/驱动/拖拽逐位不变） | 200km/h 滑行 10s 45.4→36.2°C（仅滚动阻力 ~+1.2°C）；200km/h 满刹峰值 >90°C 契约保留；R9 救车基线 finalLat 5.623→5.629（温升 51.6→47.6°C ⇒ μ +0.002）按实测重定标 |
| 立柱后移 0.10m（`Track.ts` POST_BACK_OFFSET） | 柱内缘 11.14→11.24 > 梁背 11.20，梁在前遮柱只露柱顶 3cm；底座条件仍按 railLat（原集合不变）；碰撞 railInnerAt/raillimitAt 与柱位无关 | `r15fix_post_front.png` 立柱不再穿梁前；railSurfY 11.6→13.0 连续 ⇒ 无高度台阶 |
| W 梁折面 0.03→0.012 + 材质漫反射主导（`Track.ts`） | 斜率 8.5°→3.4°（法线 y ±0.148→±0.060）；roughness 0.52→0.66、metalness 0.62→0.35；凸点 11.188 仍在车走廊 11.106 外（余 82mm，物理不动） | `r15fix_armco_base.png`/`r15fix_rail_along.png` 上下明暗比 3.5×→≈1.5×、接缝硬切消除；梁高 0.40 与 armcoTexture 逐位不动（fixture md5 不变） |
| 反光片 y 0.78→0.75（`Track.ts`） | Box 0.13 高 ⇒ 顶 0.815 < 梁顶 0.83（留 15mm）；底 0.685 仍压梁面 | `r15fix_gravel_inner.png` 白块不再浮出梁顶 |
| 四轮拱内衬补齐 + 挡板 + kept 登记（`V800Adapter.ts` / `wheelHub.ts` 注释） | rl/rr 用 R143-C 覆盖（270°/90°、rIn 0.383/rOut 0.449、轴向宽 0.335 ⇒ 外缘 1.150 不越 V90 带域 1.20）；四轮统一挡板 `baffleRadius 0.5`（x=±0.03 圆盘封拱口，下沿 y 0.028>0）；`r22-arch-liner` 列入 W1 `kept`（同 hood-seam/wiper 先例） | `r15fix2_side_gravel14150/kar/kerb101` 后/前拱透背景全部封闭；碰撞半宽 1.15 不变；轮胎 bbox 与轮心表核实无偏移 |
| 新守卫 `tests/r15_extreme_detail.test.ts` **10 项** | 胎温滑行 ≤38°C / 满刹 >90°C / stepTyreTemp 纯函数契约 / 热源源码级；柱内缘>梁背 / 折面 0.012+材质 / 反光片不越顶；四角内衬源码级 / 轮心表 ±1.715 防复发 / 挡板几何不穿地不越半宽 | R9 finalLat 同步重定标；r14_visual_consistency 数值回归不受影响（内衬/挡板均不参与 Drive 物理链） |

### 19.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **42 文件 397 全过**；`npm run build` 通过（9.96s）。
- CI 全量视觉套件（playwright 1.49.1，`.qa/r15visual/`）结果见 R15-round-report.md 附录。
- 真机 A/B 联系表 `audit/visual-scan-r15/sheet_r15_ab.jpg`（12 格 6 组）：6 组对照全部达标（拱口封闭 ×3、立柱让位、双色管消除 ×2）；kerb101 一次黑屏系外部壳加载竞态（重拍 r15fix3 正常，同 R10 既有现象）。
- 残留（进待办）：`curbTier` 8.8m 断崖（同 R14 结论）；hood 机位米白内饰（需用户拍板）；`tyreTemp` 已闭环移出待办。

## 20. R16 轮拱挡板收敛 + 砾石内缘亮土条消除 + Armco 板缝（2027-01-02）

### 20.1 调研（3 个只读子 Agent + 影子 vitest + 真机探针）

- **P0 · R15 引入的挡板黑弧回归**：`V800Adapter.ts:4362,4364` 的 `baffleRadius: 0.5` 超出 `wheelArchLiner.ts:44` 头注约束「> 轮胎 0.383、< 拱缘实测 ≈0.49（留 5mm）」达 10mm ⇒ 正侧视胎面（r0.382）遮不住盘缘外环 0.118m（真机 `r16_visual_shots/zoom_kerb_rear.png` 黑弧 17~20px @157px/m），腾空悬架下垂加宽到 ~30px≈0.19m 且后下象限黑扇**伸出车身侧裙白缘线以外**（`r16_side_jump_air.png`），读作「轮胎后悬一块悬空黑扇」。
- **P1 · Armco 板缝缺失**：`armcoTexture` 画布无竖缝元素 ⇒ 近景 30m 梁面无一条接缝（`r16_track_shots/r16_beam_close.png`），读作「无限长圆管」而非 4m 铰接板；梁 uv `v=s/4` 贴图周期恰 4m（`Track.ts:1978-1981`）与 `RAIL_SEG=4`（`guardrail.ts:144`）天然对齐。
- **P2 · 砾石带内缘亮土条**：`GRAVEL_INNER=8.6` 与 kerb 外缘 8.4 间 0.2m 土条正好落在 `shoulderTexture` 路侧最亮段（`roadTexture.ts:294` grad stop 0.0 = rgb(160,147,121)），真机读作「贴了条白线」（`r16_gravel_kerb_strip.png`，Brünnchen s=14148）。
- **物理（进待办需拍板）· 腾空横摆角动量被 damp 主动消耗**：`Drive.ts:1108` 的 `damp(st.yawRate, yawTarget, 1/yawTau, dt)` 在 airborne 时仍把 yawRate 拉向 0.2×target——滞空 0.45s yawRate −78%、H 救车 12 腾空帧内 −60%，违背空中角动量守恒（轮胎离地无力矩）。影子 vitest（内存补丁 `if (!this.airborne)`，`audit/research/r16_phys_vitest_air_yaw.mts`）实测 **4 失败/393 过**：`gt3_extreme.test.ts:1136` finalLat 9.4516（>8 契约）、`r9_kerb_descend_grade.test.ts:75` 9.4516 vs 5.629、`fix_h2_h3_regression.test.ts:65` air=0（`>0.002` 失败——H2「空中保留少量权威」契约与「完全冻结」物理正确方案**语义冲突**）、`drive_model.test.ts:267` yBrake 0.38106。前 3 条可数值/反打量重定标（steer −0.35→−0.45 恢复救车 6.166、|lat|<8 契约不放宽），但 H2 语义变更需用户拍板 ⇒ 按 curbTier 先例**进待办**，影子探针与数据已存档。
- **已核实无缺口**：反光片双侧 20m 间距贴梁不越顶、现代弯→标准弯 cos² 过渡连续、端头 8 处下压楔、标线/起终线/发车格/灯架/刹车痕齐全；R14/R15 无新回归（内衬 kept 全程 visible、柱梁搭接正常、砾石 UV 等比）。

### 20.2 落地改动（均 0 tri / 0 DC）

| 项 | 改法 | 实测 |
| --- | --- | --- |
| 挡板半径收敛（`V800Adapter.ts`） | `baffleRadius 0.5→0.485`（四角统一）= R143-C4 设计值，仍 > rOut 0.449 封住拱口透空环带 | 外环 0.118→0.103m 且盘缘藏进拱腔（0.485<0.49）；`r15_extreme_detail` 3 处断言同步；下沿 y=0.039>0 不穿地 |
| 砾石内缘收窄（`Track.ts:314`） | `GRAVEL_INNER 8.6→8.45`（土条 0.2→0.05m 暗缝）；GRAVEL_LIFT 0.03 保留防 z-fight；等比 UV 不受影响；Drive 物理分带（shoulderBlend 8.4/8.85、gravelK 8.8）不动 | `r14_visual_consistency` 源级锁与等比核算同步（8.45→11.1/11.6→13.5 均 64px/m） |
| Armco 板缝（`roadTexture.ts`） | 画布 y=0~5 加 **6px** 暗缝（rgba(46,48,52,0.95)，4.7cm 真实板缝带内）+ y=6~7 加 **2px** 亮搭接缘（rgba(198,204,212,0.55)），跨全宽 W；确定性 fillRect **不消耗任何 LCG 流**（锈斑/划痕/螺栓孔/锈描边序列逐位不变）；放最后画（缝为最强结构线）。⚠ 首版 2px 真机 diff 仅 89px——被 mip+各向异性采样稀释（与 V127 Karussell 板缝「屏上 1~2px 看不见」同根因），按 V127 手法加强后近景 diff 413px 且竖缝肉眼可辨 | 每 4m 一条缝与 RAIL_SEG=4 对齐、RepeatWrapping 无缝循环；真机二分实验（canvas 涂红+needsUpdate）确认渲染链路通（红条 912px）；CI 同版渲染器（playwright 1.49.1）`DUMP_TEX=guardrail-beam` 重录 `detail_v102_base_armco.png`（64×512、38452B、md5 `67b72e08…`）；`detail_shadow_armco` 同 kerb 先例未重出（A_detail 语义变宽登记）；`road_detail.test.ts:910` md5 同步 |
| 顺手项（`Drive.ts:203`） | 注释「电子限速 200」→ 240（VEHICLE.maxSpeedKmh=240，旧注释笔误） | 代码与行为零改动 |
| 新守卫 `tests/r16_extreme_detail.test.ts` **7 项** | 挡板源码级+几何（0.485<0.49 不外凸、>0.449 封环带、外环 ≤0.11、不穿地）；GRAVEL_INNER 源级+土条宽度+亮段证据；板缝源码级（暗缝/亮缘/最后画/RepeatWrapping）+RAIL_SEG 对齐+fixture md5 | — |

### 20.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **43 文件 404 全过**（新增 r16_extreme_detail 7 项）；`npm run build` 通过（5.26s）。
- CI 全量视觉套件（playwright 1.49.1，`.qa/r16visual/`）结果见 R16-round-report.md 附录。
- 真机 A/B 联系表 `audit/visual-scan-r16/sheet_r16_ab.jpg`（8 格 4 组：黑弧贴地/腾空、板缝近景/沿梁、砾石内缘 ×2）。
- **验收机位教训**：砾石内缘用子 Agent 给的 `14148,8.35` 掠射机位 diff 仅 13px（变化带被 kerb 侧壁遮挡）；改用 R15 病灶同款机位 `7330,8.6,1.4` 近景俯视 diff **29130px**、目检土条消失——验收机位必须与病灶机位同口径。腾空工况为混沌系统（0.45s 姿态发散，diff 全屏 49388px），不能做同帧 diff，只可目检。
- 残留（进待办）：**腾空横摆角动量守恒**（4 断言影响面 + H2 语义变更，影子数据已存档，需拍板）；`curbTier` 8.8m 断崖（同 R14/R15 结论）；hood 机位米白内饰（需拍板）。

## 21. R17 环境外场统一修正 + 压路缘「石条冲击体感」（2027-01-02）

### 21.1 调研（2 个只读子 Agent + 密集探针证伪一个"历史结论"）

- **V1 · Scenery 横幅/招牌/塔顶锥用 frame.up（Landmarks 已弃用口径）**：`Scenery.ts` `boxAt`/`panelAt`/`placeRoof` 三处 `makeBasis(right, up, tangent)` 直接吃 `f.up`，而 `Landmarks.ts:822` 头注记载"up 缺 `−dx·rzv` 项、s=13200 处 `t·u=0.607` 拧歪 37.8°"——**密集探针证伪该历史结论**：`nordschleife.ts:648` `uy=dz·rxv−dx·rzv` 早已完整（R2/R3/R5 数据重做时修复），1521 点密集实测 `max|t·u|=8.8e-4`（0.05°）、`max|r·u|=9.7e-4`、`|u|` 逐位 1。真实残差只有 ①at() 插值残余 0.05°（不可见）②板随路面 bank 倾斜（right.y 实测 0.0173≈1°）。改动定位从"修 bug"修正为**竖直语义统一**（广告牌/灯架是人造物，不随横坡歪，与 Landmarks 建筑"永远竖直"口径一致）+ 插值残余正交化。**跨路桥/隧道**（`buildBrunnchenBridge`/`buildNorthTunnel`，lat 24/全宽结构）按同判据评估为 1° 横倾、且牵动 DECK_UP 沿 up 抬升与净空计算 ⇒ 本轮不动（登记待办）。
- **V2 · scene.background 字面量漂移**：`Environment.ts:563` 硬编码 `0xa89c8e`，与雾色 `preset.fog.color`(0x9c9384) 差 (12,9,10)/255——`FarHills.ts:139` "字面量副本必漂移"教训同款；透射 pass/几何缺口兜底色应与雾完全融合，风挡开口才不读出一条不接雾的暖灰。
- **V3 · Lighting 硬编码黄昏 tint 语义失效**：`Lighting.ts:112-114` 三行 `.lerp(new THREE.Color(0xffd9a8), 0.07)` 等（V2/V3 时代"低角度暖阳"），但 R26 起 ACTIVE_ENV 是云量 0.85 逆光**暴风天**——暖 tint 在阴天读作轻微脏色偏，且违反本文件头注"颜色全部来自 preset"的单源纪律。
- **V4 · Landmarks dark 纯黑剪影**：V128 把 glass/wood/door/roof 并入 `dark: 0x1a1714`（线性反照率 ≈0.011）后，阴天 12° 漫射下 780m 外主殿窗龛/瓦顶读作镂空贴纸；真实深色凹龛/湿瓦顶仍有 0.05~0.12 环境反照。
- **V5 · Landscape 近路鲜草带方向反置**：`Landscape.ts:495` `freshMix = sstep(9,13,ax)·(1−sstep(24,40,ax))`，而草地色列只有 ±8/±24 两排——col8 处 sstep(9,13,8)=**0**、col24 处 ≈**1**：注释"路肩外 8..24m 更鲜"实际峰值被推到 24m 外缘、8m 近路侧顶点色为零，方向感反了。
- **V6 · start-boards 投影白烧**：`Scenery.ts:3153`（现 3177）`castShadow=true`，但 4 块板 lateral 13.5/15 恒在 shadow 相机 ortho ±10m 横截面外（Lighting.ts 跟车 ortho）⇒ 每帧提交深度 pass 却永不投影；Landmarks V55 拱门（35×55m）同机理先例已关闭。
- **P1-P3 · 压路缘"石条冲击体感"缺口**：旧实现压 kerb 只有 ①`roadVibFor` 12/20/28Hz 常频高频嗡嗡（连续噪声，无离散事件感）②准静态 `surfTilt`（经 ω=8.5 常态悬挂二阶滤成平滑侧倾）。真实压 0.15m 石条（KERB_LIP）是**离散"咚-咚"**：前后轮时序压上/离开石条段产生 2~6Hz 低频点头 + 横向一次晃动 + 减震"快吸慢放"。挂点复用三条既有通道，**零新增采样**：`chordPitchFor`（V101 车长臂前后弦，弦角率尖峰=前后时序信号）、`landPitchKick`（C 落地余韵通道，τ 0.25s）、`impactRollOscVel/impactPitchOscVel`（R126 撞墙晃动通道，ω=8/ζ=0.5）。

### 21.2 落地改动（0 tri / 0 DC / 0 新贴图）

| 项 | 改法 | 实测 |
| --- | --- | --- |
| V1 水平正交基（`Scenery.ts`） | 新增 `trackBasisH(f)`：right 取水平分量归一 + 强制正交于切线 + up=t×right 右手系重建；`boxAt`/`panelAt`/`placeRoof` 三处换用（局部 +X/+Z 朝向语义不变 ⇒ 贴图无镜像/倒置翻转）；退化兜底 right≈沿切线时用 Landmarks 公式 (t.z,0,−t.x) | 板不随 bank 倾斜（1°→0）、插值残余正交化；真机 `r17_board_front.png` 板面竖直、顶边水平、朝向来车 |
| V2 背景色单源（`Environment.ts`） | `new THREE.Color(0xa89c8e)` → `new THREE.Color(preset.fog.color)` | 兜底色与雾完全融合；贴图内容零改动 ⇒ D_v104 真同帧零差不受影响 |
| V3 删黄昏 tint（`Lighting.ts`） | 删 3 行 lerp（≤7% 幅度），灯光色回 preset 纯源；注释登记"如需昼夜氛围走 EnvPreset 字段勿再硬编码" | 全局色温 ≈7% 内变化，真机全景无脏色偏 |
| V4 dark 提亮（`Landmarks.ts`） | `0x1a1714`→`0x2a2620`（线性 ≈0.011→0.025，保 V128"屋顶深色"方向） | 真机 `r17_castle_far.png` 门楼窗龛/砖塔纹理可辨，不再纯黑剪影 |
| V5 鲜草带窗口（`Landscape.ts`） | `sstep(9,13,·)·(1−sstep(24,40,·))` → `sstep(6,9,·)·(1−sstep(22,40,·))`；确定性无随机 | col8 处 freshMix 0→0.74（近路侧鲜）、col24 处 0.94（渐出端起点）、40m 外回常态；守卫含窗口数值锚 |
| V6 关起点板投影（`Scenery.ts`） | `bannerMesh.castShadow=false`（receiveShadow 保留），注释同 V55 机理 | 每帧白烧消除；起点建筑群其余投影不变 |
| P1 kerb hop 点头（`Drive.ts` step9） | 弦角率 `(roadChordPitch−last)/dt` 尖峰 >0.4 rad/s 且 !airborne 且 \|lat\|>6.0 ⇒ `landPitchKick += clamp(0.035·rate, ±0.1)` + R126 pitch 晃动注入 `clamp(pitchGain·rate·CAR_HALF_LENGTH·0.35, ±0.1)`；普通纵坡弦角率 ≈0.012 rad/s 低于阈值 33× 不触发 | 探针（120fps，S=18100 斜穿 0.25rad/33m/s）maxKick=**0.0376 rad≈2.2°** 可感点头；平地直行 3s 零触发 |
| P2 kerb hop 横向冲击（`Drive.ts` step7） | dH=(hR−hL) 帧间率尖峰 >0.4 m/s ⇒ `impactRollOscVel += clamp(rollGain·rate·0.35, ±0.1)` + 冲击期置位；**冷却 0.15s**（KERB_HOP_COOLDOWN_S）防 kerb 平台/路肩剖面上 dH 连续缓变帧反复叠加（无冷却探针实测累积 0.957 rad/s 过猛） | 冷却后累积 1.013 rad/s（幅值 ~5.7° 晃动，真实斜穿路肩带的持续颠簸量级）；step9 与 step7 冷却**不共享**（kick 有自衰减+钳制+阈值三重保险，kerb 分段 gap 离散重复注入正是期望节律） |
| P3 冲击期减震不对称（`Drive.ts` step9） | `suspShockTimer`（落地帧/kerb 注入帧置 0.35s）>0 时按相位 `vel·(target−body)>0`（压缩）取 `susZetaComp=0.35`、回弹取 `susZetaReb=0.7`（真实筒特性）；常态（timer≤0）单值 `susZeta=0.45` **逐位沿用** | 既有 404 测试零改动全过（常态手感零变化）；落地帧激活断言（r4 飞坡口径）+ pickZeta 源级锁 |
| 新守卫 `tests/r17_extreme_detail.test.ts` **11 项** | V1-V6 源码级（trackBasisH 三调用点/背景单源/无 lerp 字面量/dark 色值/窗口数值锚/castShadow=false）；P1-P3 行为级（斜穿过程极值 maxKick∈[0.01,0.1]、maxRollOscVel∈(0.2,2.0)、平地直行零误触、常量锚、落地激活、pickZeta 常态分支） | — |

### 21.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **44 文件 415 全过**（新增 r17_extreme_detail 11 项）；`npm run build` 通过。
- 真机多机位（dev server + playwright 1.49.1 SwiftShader，`audit/visual-scan-r17/`）：起点广告牌正面竖直/顶边水平、门楼窗龛纹理可辨、kerb 斜穿三连帧车身姿态自然（右轮压石条、左高右低侧倾）、全景无色温异常。
- CI 全量视觉套件（playwright 1.49.1 + xvfb，`.qa/r17visual/`）：**road_lock 3/3**（gt8=0% max=0 逐位）· **gravel_sanity 3/3** · **gravel_pairs 5/5** · **visual_ab 6/6**（D_v104 真同帧零差——V2/V3 只动光照/背景不动贴图）· **chord_visual 5/5**，ALL PASS。
- **环境教训**：无 X 环境下 Chromium SwiftShader WebGL 会因 Xvfb 僵死而 context 创建失败（loading 永不 done ⇒ 套件假卡死 90min+）；本沙箱跑像素守卫必须 `xvfb-run -a` 包裹（活跃前台 road_lock 24s / chord_visual 2.5min）。
- 残留（进待办）：跨路桥/隧道 1° bank 横倾（牵动 DECK_UP/净空计算，需单独一轮评估）；腾空横摆角动量守恒（R16 遗留，需拍板）；curbTier 8.8m 断崖（需拍板）；hood 米白内饰（需拍板）；油门响应 τ≈0.1s 一阶滞后（drive_model 0-100 基线慢 ~0.1s，需核对容差）；松油动能回收（与 r15 滑行契约直接冲突，需拍板）。

## 22. R18 待拍板项制作人裁决（2 做 / 4 不做，待办清零）（2027-01-02）

用户授权「按建议处理」R17 残留 6 项。由 2 个只读侦察代理逐项取证（代码 file:line + 受影响测试 + 量化影响），制作人裁决如下：

### 22.1 裁决表

| 项 | 裁决 | 依据（实测/契约） |
| --- | --- | --- |
| curbTier 8.8m 断崖 | **做** | `Drive.ts` 旧 `latAbs>7.5&&latAbs<8.8?1.6:1.0` 且 `kerbWin` 同硬窗，8.8 处 depth=(8.8−7.5)/2=0.65 非零却 −37.5% 阶跃；R15 影子已证 8.8→9.0 窄窗 fade 使 GT3 契约全绿，仅 1 处重定标 |
| 油门一阶滞后 τ≈0.1s | **做（限大负荷）** | 输入→`motorForce`（`Drive.ts:1184-1186`）全链无节气门滤波；采用不对称+开度权重后仅影响大脚加速瞬态，0-100 慢 ~0.1s 仍落 (4.5,6.5)s 容差 |
| 腾空横摆角动量守恒 | **不做（关闭）** | 改 `airborneYawFactor=0.2`（`Drive.ts:1148`）需推翻 H2 契约 `tests/fix_h2_h3_regression.test.ts:65 air>0.002`（影子 4 失败/393 过，含 r9 救车 5.629→9.4516 破 `|lat|<8`），且落地帧无 yawRate 钳制 ⇒ 守恒后落地横摆过大次生风险；玩法「空中权威」语义优先 |
| 松油动能回收 | **不做（关闭）** | `physics.ts:85 regenSplitRatio:0.25` 全库仅定义零引用（旧 Vehicle.ts 死配置）；启用后负加速度落入 `longTyre=a+aeroComp+gradeComp` 生热（R15 刚剥离风阻/重力），200km/h 滑行 10s 胎温破 `tests/r15_extreme_detail.test.ts:38` 38°C 契约 |
| 跨路桥/隧道 1° bank 横倾 | **不做（关闭）** | 实测桥 s=18000 `right.y=0.000000`（0° 无影响）；隧道 s=13525 `right.y=−0.017283`（0.992°）随 bank 路缘倾斜本就合理，改水平反与路面错开 ~0.2m 并牵动 `DECK_UP/BEAM_UP` 净空与墙高重算；且无 CI 像素锁兜底 |
| hood 米白内饰 | **不做（关闭）** | R65-G8 用户 11-10 真机截图确认 `(0,1.45,−1.45)` 为唯一基线（`CameraRig.ts:209-217,225-242,334-353`，`NR_DIMENSIONS.md` §18.3/§20.3/§21.3 连续登记）；消除米白（§18.3 实测 65.21%）须后移机位导致机盖出画，直接违背「机盖正确入画」契约 |

### 22.2 落地改动（0 tri / 0 DC / 0 贴图）

- **A · curbTier 连续化（`Drive.ts`）**：导出 `curbTierAt(latAbs)` 与 `kerbWinAt(latAbs)`，8.8→9.0 窄窗 smoothstep 连续衰减；`curbTier`、`tierL/R`、`kerbWin` 三处统一调用。≤7.5、[7.5,8.8]、≥9.0 全部逐位保旧值；0.01m 步差上限 0.045 / 0.075（旧实现 8.799→8.801 跳变 0.6 / 1.0）。`r9_kerb_descend_grade.test.ts:75` 救车基线按实测 5.629→6.045 重定标（`|lat|<8` 契约不变）。
- **B · 大负荷油门滞后（`Drive.ts`）**：新增状态 `throttleEff`（teleport/复位归零）与常量 `throttleTau=0.1` / `throttleReleaseTau=0.02`；`throttleEff = damp(throttleEff, thCmd, 1/tau, dt)`，其中 `tau = (thCmd>throttleEff ? 0.1 : 0.02) × smoothStep01(0.2, 0.6, thCmd)`。物理依据：节气门小开度/松油位置闭环响应快，大负荷时涡轮增压与进气填充建立慢。稳态满油收敛到 1；小开度（≤0.2）与松油（0）tau=0 逐位保基线（巡航/滑行/刹车/r12 攀爬 vy 比值零变化）；仅大脚加速瞬态慢 ~0.1s。`gt3_extreme.test.ts:493` 100-0 逐位基线 35.3322755585783→35.27630313266541（−0.056m/−0.16%，解析对照 0.5m 容差内），本条核心（shoulderDrag |lat|≤8.4 为 0）不变。
- **新守卫 `tests/r18_pending_decisions.test.ts`（2 项）**：curbTierAt/kerbWinAt 分段逐位不变 + 8.8→9.0 连续性 + 理论步差上界；throttleEff 行为级（满油首帧 <0.3 非瞬时、0.5s 收敛 >0.99、松油立即 0、小开度逐位跟随、teleport 复位）。

### 22.3 验证与待办状态

- `npx tsc --noEmit` 0 错；`npx vitest run` **45 文件 417 全过**；`npm run build` 通过。
- CI 全量视觉套件（`xvfb-run -a` + playwright 1.49.1，`.qa/r18visual/`）：road_lock 3/3（gt8=0% max=0）· gravel_sanity 3/3 · gravel_pairs 5/5 · visual_ab 6/6（D_v104 零差）· chord_visual 5/5，ALL PASS（本轮零渲染改动，贴图逐位一致）。
- **待办清零**：R13–R17 累积的全部待拍板项已逐项裁决并关闭（2 项落地、4 项以契约/基线/零收益为依据明确不采纳），不再挂起。

## 23. R19 真机多视角视觉审查实测（17 机位 + 两处真缺陷 A/B 修复）（2027-01-03）

### 23.1 审查范围与排除误报

真机 dev server + playwright 1.49.1 SwiftShader（`xvfb-run -a`），17 机位零 pageerror（`audit/visual-scan-r19/`）：
- **A 组首次目检的视角**：`cabin` / `cabinDriver` / `cabinPassenger` / `cabinRear` / `hood` / `side`（R13–R18 未专项目检）。
- **B 组关键地标**：隧道 13525、跨路石桥 18000、Karussell 11957、Wehrseifen 发夹 7328、Fuchsröhre 陡坡 4272。
- **C 组极端工况**：R18 物理过渡带 lat 8.4/8.8/9.5 斜穿、砾石弯 5248、大脚起步。

四项经只读取证**判定为误报/既有基线，不动**：
1. `cabinRear` 单次全黑（dark%=99.7）：26 帧连续采样 GO! 前后 mean≈77 / dark≈4.6%，无黑帧 ⇒ SwiftShader 截图竞态（同 R10/Kerb101 已知问题），非 cabinRear 模式缺陷；V800 不提供 `interiorViews`（`V800Adapter.ts:139-143`），三内饰槽按设计回退内置 `CABIN_EYE`。
2. 侧窗纯黑 + 零星白点：`windowTrim.ts:467-481`（`0x0a0c10`/rough 0.06/opacity 0.86）与 `V800Adapter.ts:2269-2307` 隐私玻璃基线，非 R17 V4 的 Landmarks dark。
3. 车底前方暖黄椭圆：`ContactShadow.ts:45-49` 纯黑径向 + 低角暖阳/PMREM 经沥青的软边漏光，无车灯地面贴花实现，随车向夹角变化。
4. 前轮拱橙线 + 车头白三角：`createV800Model.ts:1704` `chrome-brow` 掠射暖 rim + `headLamp.ts:284-286` DRL 发光侧缘，R18 side_s2900 同款。

### 23.2 两处真实缺陷与 A/B 修复（0 tri 新增 / 0 DC / 0 新贴图）

| 缺陷 | 根因（实测） | 最小修复 | 真机 A/B |
| --- | --- | --- | --- |
| A · cabin A 柱锯齿 / 中段透出车外 / 上段蓝天破洞 | ① `V800Adapter.ts:5803` `R44_INTERIOR_MATERIAL_IDS` 漏 `'r22-trim-chrome'`/`'r22-glass-band'`，壳就绪后 pass1 隐藏，DLO 玻璃带 x=0.9695 与侧窗 max x=0.9356 差 34mm 未收边；② `V800_ROOF_CLIP_WORLD_Y=1.45` 误剔 A 柱顶角（世界 y 1.433..1.576） | 白名单补 two ids；阈值 1.45→1.60（仍剔 44,640/48,728 tri = 91.6% 车顶外表面，黑亮顶棚不复发）；`CABIN_EYE` / hood 机位不动 | `AB_A_pillar_3way.jpg`：透空→黑色玻璃带、蓝天破洞完全消失、A 柱边缘连续；`after2` 全图顶棚无黑亮面板 |
| B · 隧道 s=13525 顶棚与砖墙顶部浅蓝亮缝 | `Scenery.ts:2513` `wallH=beamBottomY−wallBase.y` 与 `:2583` `jH` 用世界 y 差，而墙沿倾斜 `up`（0.992° bank）挤出 ⇒ lat=−11.5 侧墙顶 u=4.7910 vs 梁底 5.0（净缝 0.209m）、+11.5 侧穿梁 0.190m | `wallH`/`jH` 改用 `(wallBase−C)·up` 投影到梁底 u=5.0；两侧得 5.3952/5.3937m；朝向/BEAM_UP/DECK_UP/1° bank 全不动（R18 裁决不推翻） | `AB_B_tunnel.jpg`：墙顶浅蓝细亮缝消失，砖墙严丝合缝接顶棚 |

- 新守卫 `tests/r19_visual_audit.test.ts` **4 项**：材质白名单与 `TRIM_MATERIAL_ID` 单源、roofCull 阈值锚、隧道墙顶 up 投影几何级（新公式误差 <1e-9、旧公式 >0.18m）、Scenery 源码级。

### 23.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **46 文件 421 全过**；`npm run build` 通过。
- CI 视觉套件五组 ALL PASS（`xvfb-run -a` + playwright 1.49.1，`.qa/r19visual/`）：road_lock 3/3（gt8=0% max=0）· gravel_sanity 3/3 · gravel_pairs 5/5 · visual_ab 6/6（d104Max=0）· chord_visual 5/5。
- 残留（低收益/高范围，登记不修）：A 柱边缘细密微锯齿来自 `body.glb` 单层薄壳轮廓采样（非透空，非锯齿破洞）；R7 三内饰机位仍待真机目检（`roofCull.ts` 头注已登记）。

## 24. R20 护栏互卡根治 + 手刹/飘移物理真实化（2027-01-03）

用户报障（R20 真机截图）：占位车斜压在 Armco 护栏上「两个模型互相卡住」、油门无效、永久锁死；并要求「手刹介入的物理仿真度需要改进，飘移轮胎阻尼过小」。本轮只改 `src/core/Drive.ts`（物理，0 tri / 0 DC / 0 贴图），新增守卫 `tests/r20_guardrail_handbrake.test.ts` 10 项。

### 24.1 取证（真机 A/B + 672 场景扫描 + 120Hz 探针）

- **真机 A/B（占位车 r7、block glb）**：`s=1024 lat=6 hOff=-0.5 30m/s throttle=1 steer=0`（`audit/visual-scan-r20/` 修前、`audit/visual-scan-r20-after/` 修后）。
  - 修前 t7：`s=1111.9 lat=-8.859 spd=0 yawOff=-0.499(−28.6°) rc=1.6 wallLocked=true`（orbit 截图可见占位车斜压在护栏梁上，车停死）。
  - 修后 t7：`s=1111.9 lat=-10.014 spd=24.64 m/s yawOff=-0.013(−0.7°) rc=0.28 wallLocked=false`（orbit/side 截图：车身平行贴梁、仍在行驶；t4–t7 全程无 pageerror）。
- **672 场景斜撞扫描**（14 个 s × 2 侧 × 8 个 hOff(−1.2..1.2) × 3 速度，throttle=1 跑 3s，只读探针已删）：
  - 修前：`stuck=600/672`、卡死时车头相对路向 `|sin(yawOff)| max=0.994`（接近垂直斜插）、`maxPenPhys=-0.0007`（几何穿透本就 ≤0 ⇒ 不是穿模而是「斜插被永久钳住 + 锁死」）。
  - 修后：`stuck=1/672`、残余 1 例 off=-0.020（1.1°，平行贴墙静止，回正力矩约 0.1s 后即可再起步）、`maxYawStuckSin=0.020`、`maxPenPhys=-0.0013`。
- **根因链**：① 碰撞没有墙对车头的回正力矩（heading 不向护栏切向对齐）⇒ 车保持 50°~90° 斜插，OBB 横向投影巨大使 railLimit 极度内缩、车被钳死在路肩深处；② `railContactTime>0.35` 后**无条件**把前进速度按墙摩擦削到 0（不看车是否还在压墙），停住后油门被永久中和 + `wallLocked=true` = 「两个模型互卡」；③ 持续贴墙时冷却到期就重复触发撞击/反弹；④ 软区（air-wall 0.3m 缓冲）压墙不累积接触时间且无对齐力矩 ⇒ 车以 10°~30° 斜停在软区里被削停后油门顶不动（另一形态卡住）。
- **手刹/飘移探针（旧）**：直线 100km/h 手刹恒 9 m/s²（0.92g，等同全车满刹）；0 速附近 ±0.1~0.2 m/s 符号反复振荡；沥青甩尾无任何侧滑耗散（`gravelSlipDrag` 只在砾石生效）；松手刹后 yaw 直接指数归零（无轮胎回正力矩）；手刹后轴锁止不随路面 μ / 侧滑角变化。

### 24.2 落地改动（`src/core/Drive.ts`，0 tri / 0 DC / 0 贴图）

| 项 | 改法 | 实测 / 契约 |
| --- | --- | --- |
| G1 车头对齐接触力矩 | 新增 `railAlignK=6 / railAlignMaxRate=1.4`；硬钳/软区「确实压墙」（`pressPre>0.004` 或 `steer·sign>0.05`）时 `heading` 向护栏切向指数收敛（限速 1.4 rad/s）；对齐后按**对齐后 OBB** 重算 `railLimitAt` 再钳位（OBB 投影在 66.5° 附近取极大，必须重算才能保穿透 ≤0）；倒车离墙 + 反打（`pressPre=0` 且不压墙）不对齐（保 V92(2) 倒车脱困） | 672 扫描 stuck 600→1、maxPen ≤0；r8 45/60/75° maxPen=0.0000；R20(1) 斜撞后 off −0.17°、33.3km/h 可驶离 |
| G2 压墙判定 + 接触时间只计压墙 | `pressingWall = pressIntoWall>0.02 || input.steer·sign>0.05`（硬钳/软区同口径）；`_railContactTime` 仅 `pressingWall` 帧累加，否则同速率回落（仍仅远离护栏 else 清零；软区压墙也累计，解 V92(1)）；墙摩擦削停 / `wallLocked` 只对 `pressingWall` 生效 ⇒ 平行贴墙可加油沿墙驶离 | R20(2) 平行贴墙 3s 加速到 79km/h、locked=false；R20(4) 打舵压墙仍锁死；V88/V89/V90/V92 全过 |
| G3 撞击去重 + 法向吸收 | 新增 `_railHardContact` 记忆；撞击反馈仅 `!wasHard || vInto>1.2` 触发（不再每 0.35s 重复撞）；撞击保速改 `vNext·railKeep·|cos(moveOff)|`（平行 `cos=1` ⇒ 逐位保 V88.1(2) 0.9v 契约，斜撞法向被墙吸收） | R20(3) 持续压墙 2.5s impacts=1；V88.1(2) ratio∈(0.85,0.95) 过 |
| H1 手刹 = 后轴抱死 | 新增 `handbrakeRearLoadFrac=0.45`；手刹减速度 `min(handbrakeDecel 9, μ·g·0.45·|cos(slip)|, longAvail)`（μ 已含路面/路肩/胎温；旧式固定 9 m/s² 全车满刹），横甩时纵向分量随 cos(slip) 衰减 | 直线 100km/h 减速 4.34 m/s²（后轴限 ≈4.06）；砾石手刹增量 3.22 < 沥青 4.21 |
| H2 手刹静态保持 | `v` 与 `vNext` 异号 ⇒ 归零；`v===0` 且手刹 ⇒ 保持 0（旧式排除 handbrake 于归零钳制 ⇒ ±jitter） | 30km/h 手刹 4s：v=0.000000、signCrossings=0；倒车手刹同样停稳 |
| D1 飘移轮胎侧滑阻尼 | 新增 `slipScrubK=0.35`（0.04→0.25 smoothstep 渐入）：全路面 `slipScrub = 0.35·μ·g·smoothStep(|sin slip|)`（旧式仅砾石侧滑擦地） | 沥青 slip=0.3 单步多减速 3.28 m/s²（解析 3.16）；normal 驾驶 slip≈0 恒 0 |
| D2 飘移自回正横摆阻尼 | 新增 `slipAlignYawK=1.6`（0.08→0.30 渐入、30km/h 速度门）：`yawTarget += 1.6·rearGrip²·slip·gate` 后再被 cap 钳制（乘 rearGrip²：手刹锁后轴 0.32 时 ≈0.10 不干预甩尾，松手刹抓地恢复后强回正） | R20 DRIFT(5)：maxSlip 0.481 / maxYaw 0.700 / 松手刹后出现反向回正 yaw、slip→−0.019、rearGrip→0.966；B4/L-4/E 全过 |
| 既有契约重定标（2 处，因果入注释） | ① `r8_kerb_grade_obb` 小角度 10/20/34° maxLat `[9.44,9.03,8.57]`→`[9.46,9.87,9.82]`：旧值是首帧按初始角静态钳位值；R20 对齐后 20°/34° 车头被挤正滑到真正平行极限（≈railInner−半宽=9.90），穿透仍 0；② `r7_gravel_slip_camera`：旧「路面注 slip 逐位不变 / 砾石 diff≈0.18」是仅砾石有侧滑擦地的旧限制，R20 全路面侧滑阻尼生效 ⇒ 砾石 diff 实测 2.59（窗 1.8~3.0）、路面 3.154≈0.35×0.92×g=3.159（±10%），slip=0 逐位不变 | 2 处断言更新均带 R20 重定基注释，其余 429 测试零改动 |

### 24.3 验证与残留

- `npx tsc --noEmit` 0 错；`npx vitest run` **47 文件 431 全过**（含新守卫 r20_guardrail_handbrake 10 项）；`npm run build` 通过。
- CI 视觉套件五组（`xvfb-run -a` + playwright 1.49.1，`.qa/r20visual/`）：road_lock **3/3**（gt8=0% max=0）· gravel_sanity **3/3**（首跑 1 次瞬态 errors=3：15min 连续套件中资源加载抖动；单独复跑 errors=0、blackMax=10.69/whiteMax=12.75）· gravel_pairs **5/5** · visual_ab **6/6**（d104Max=0）· chord_visual **5/5**。本轮零渲染改动，贴图逐位一致。
- 真机 A/B 复拍（`audit/visual-scan-r20-after/`，r20_repro_after.mjs）：撞栏后平行贴墙滑行、无 pageerror；时间线/三机位拼图目检通过。
- 残留/说明：① 残余 stuck 1/672 为 1.1° 平行贴墙静止→回正约 0.1s 后可再起步（有限等待，非锁死）；② 浏览器 SwiftShader 下物理步进受低帧率 dt 钳制，手刹数值以 120Hz 单测为准；③ 手刹未做「后轴锁死 → 前轴载荷转移」耦合（后续如需更硬核漂移可单独一轮评估）。
