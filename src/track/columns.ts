/**
 * 地形/表面网格横向列（全列，含负半侧）—— V83 起**唯一真源**。
 *
 * 被两处共同 import（消除 V82 前「两份逐位相等的硬编码副本」漂移的坑）：
 *   · `track/surface`（函数真源，GRID_COLS 别名指向本常量）；
 *   · `render/Landscape`（渲染列）。
 * columns 无反向依赖（surface/Landscape → columns，columns 不 import 它们）⇒ 无循环。
 *
 * 列值 = 原始公式在列上的值（V79「函数-网格同源」：terrainHeight 每个随 lat 变化分量
 * 都在这些列间分段线性，使纯函数值 = 已渲染网格、物件贴地误差 → 0）。列宽纪律（spec §8）：
 * 弯心内侧 R_min≈28.6m，内侧首列 8→24 的 16m 列宽 < 28.6m ⇒ 不自交。
 */
export const COLUMNS: readonly number[] = [
  -1400, -800, -420, -220, -120, -60, -24, -8, 8, 24, 60, 120, 220, 420, 800, 1400
];
