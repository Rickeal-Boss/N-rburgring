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
| G2 | **竖向跨度** | **54.19 m**（−18.55…35.64） | 290–300 m | **1:5.4 压缩** | 🔴 高（crest 起跳阈、airborne、地形表、山体） | 待专项 |
| G3 | 最大坡度 | 8.62 % | 18 % | 低 2× | 🟡 中（随 G2 一起解决） | 随 G2 |
| G4 | **Karussell 倾角** | **18°**（几何注入 15°，实测峰 17.99°） | **>30°** | −12° | 🟡 中（ribbon 几何 + surfaceHeight + 物理） | 待专项 |
| G5 | Karussell s | 20 675 m | 12 040 m | **坐标体系不同**（见 G6） | — | — |
| G6 | **cornerData 的 s** | 与几何 s 错位最多 **5 375 m**（Karussell 15 300 vs 20 675） | — | 34 条里仅 3 条落在真实弯道 | 🟡 中（`nextCornerAt()` 刹车提示落在错误里程） | 待专项 |
| G7 | 弯道表规模 | NORTH_CORNERS 34 / SUED 10 | 73（命名约 40） | 文档自称 42，实现 34 | 🟢 低 | 文档漂移 |
| G8 | 起终点宽度 | 14 m | 15–20 m | 偏窄 | 🟢 低 | 随 G1 |
| G9 | 护栏立柱间距 | 10 m（4 166 根） | 标准 2 m 或 4 m | 3× 稀 | 🟢 低（V133 已裁决，不重开） | 已关闭 |

## 3. 下一轮建议（按「收益/风险」）

1. **G1 路面宽度专项**（收益最大）：不要一次改全局常数。建议做成 `halfWidthAt(s)`——森林段 4.6~4.8 m（9.2~9.6 m 全宽）、Döttinger Höhe / 发车区 7.0~7.5 m（15 m），与真实「只有直道宽」一致。需要同步：kerb/shoulder/guardrail/gravel/km-plate 的横向链（全部经 `guardrailShiftAt` 式单源）、`surface.ts` 横剖面表、地形列（`columns.ts` 的 ±8）、物理横向限位、相机机位、以及全部硬编码 7/8.4/11.6/11.2/13.2 的测试。
2. **G2 竖向 1:1**：先把 crest A 值与起跳阈解耦再动高程包；否则所有跳台会变成「撞墙」。
3. **G6 cornerData 重标定**：用几何 apex 反推 s（而不是官方 km），或建一张「官方 km ↔ 几何 s」映射表；牵动 `selectApexes` 与设施布局。
4. **G4 Karussell 30°**：局部（s∈[20600,20750]），但要同步 `surfaceHeight` 的 bank 跟随与物理横倾上限（`MAX_BANK 5.5°` 只约束自由 bank，Karussell 是注入值）。

## 4. 不可得项（明确「未找到」，别再用「大约」）

官方赛道宽度 min/max；Karussell 官方半径与混凝土板尺寸/板缝间距；除 Karussell 外所有弯半径；路缘石高度/宽度/红白段长；护栏北环实际立柱间距与离边距离（只有通用 EN/NF 标准：梁高 310 mm、单节 4 000 mm、立柱 2 m 或 4 m、安装高 75–80 cm）；摩擦系数与 IRI；沥青骨料实测粒径（德国 SMA 常用 0/8、0/11S）；白线宽度/虚线节距/发车格尺寸；off-camber 完整清单；Landstraße 占比；OSM `width` 标签统计（overpass 406，需本地 PBF）。
