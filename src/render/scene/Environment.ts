/**
 * 环境：半径 5000 渐变天空球 shader + FogExp2 + PMREM 环境贴图。
 *
 * R26：所有数值不再硬编码，全部来自 `src/config/environment.ts` 的 ACTIVE_ENV
 * （白石城堡 · 逆光暴风天光）。本文件只负责「按 preset 铺开」：
 * - sunDirection 由 preset.sun 的仰角/方位算出（仰角是从地平线量的真仰角，不是 phi）；
 * - 天空球 uniforms、雾、PMREM 柔光板全部读 preset；
 * - 天空 shader 与 PMREM 迷你场景结构沿用原版（og/sg/cg/mg），只换参数与两处光路表现：
 *   ① 太阳辉光改成「沿地平线横向拉宽的暖晕」（逆光参考图里没有圆盘太阳，只有一片暖带）；
 *   ② 云改成两层 fbm 相乘，重云（cloudAmount 0.85）时仍读得出层理。
 */
import * as THREE from 'three';
import { Fog } from 'three';
import { PMREMGenerator } from 'three';
import { ACTIVE_ENV, type EnvPreset } from '../../config/environment';

/**
 * R29（外部审查 O4）：天空 shader 原本**每帧对全屏像素**跑三层 fbm（≈15 octave/px），
 * 而太阳方向是静态的 ⇒ 启动时烘焙一张 equirect 贴图，逐帧只做一次纹理采样。
 *
 * 为此把颜色计算抽成一个 GLSL 函数 `skyColor(vec3 dir)`，三处复用：
 *   ① `SKY_FRAG_PROCEDURAL` —— PMREM 环境球（一次性，保持车漆反射逐位不变）
 *   ② `SKY_BAKE_FRAG`       —— 启动时把 skyColor 烘到 equirect RT（线性 HDR，不做 tonemap）
 *   ③ `SKY_FRAG_SAMPLED`    —— 天空球逐帧采样 ② 的结果（再走同样的 tonemap + colorspace）
 * ② 与 ③ 的分工保证「烘前烘后像素一致」：RT 存 tonemap 之前的线性值，
 * tonemap/编码仍由天空球自己负责（与原来的 per-pixel 路径完全同一条管线）。
 *
 * V115（P0「云带读作斜向笔刷」）：云的 uv 参数化去掉 vec2(0.6,1.6) 的 2.7× 单向
 * 轴拉伸，加两次 fbm domain-warp（幅度 0.9），云缘羽化 0.42/0.84 → 0.36/0.88
 * （上沿取 0.88 而非 0.94：0.94 让云核面积 −81.8%、真机读作天空偏空；0.88 与 legacy
 *  覆盖率相差 ≤10%，见 SKY_COLOR_GLSL 里的复算表）。
 * ⚠ 同一份 `SKY_COLOR_GLSL` 也喂 PMREM 环境球（车漆反射），故新增 `uniform float
 * uCloudV115` 做**总闸门**：上述**三处**改动全部用 mix 门控，可见天空传 1.0、
 * PMREM 传 0.0 ⇒ 0 档逐式回落 legacy 字面量，车漆反射逐位不变。
 *   （只门控 warp 而不门控拉伸/云缘是**错的** —— 主理人已驳回首版，勿再拆开门控。）
 */

/** 天空球顶点：半径 5000、`gl_Position.z = w`（永远在最远）。R29 未改动 */
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
    vec4 pos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = pos.xyww; // 天空球永远在最远
  }
`;

/** 烘焙用全屏四边形顶点（离屏 RT，与天空球的 z=w 无关） */
const BAKE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** 三处共用的 uniform 声明 */
const SKY_UNIFORMS_GLSL = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  /** R43-P0B/P4：雾色（深俯角把地面色拉向雾，免疫未来几何缺口漏出平涂棕） */
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudDark;
  uniform float uCloudAmount;
  /** V115 · 云 domain-warp 幅度（**单一值 0.9**，实际生效还要乘 uCloudV115）。 */
  uniform float uCloudWarp;
  /** V115 · **总闸门**（1 = 新云形 / 可见天空；0 = legacy / PMREM 车漆反射）。
   *  云分支的三处 V115 改动（去 2.7× 拉伸、云缘羽化、domain-warp）**全部**由它门控，
   *  故 uCloudV115=0 时整条云分支逐式回落到本轮之前的字面量 ⇒ PMREM 输出逐位不变。 */
  uniform float uCloudV115;
`;

/** 三处共用的颜色计算（原 SKY_FRAG 的 main 体，改为纯函数） */
const SKY_COLOR_GLSL = /* glsl */ `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  /** 方向 → 线性 HDR 天空色（tonemap 之前） */
  vec3 skyColor(vec3 dir) {
    float h = dir.y;
    float sd = max(dot(dir, normalize(uSunDir)), 0.0);
    // ── 地平线基色按太阳方位分裂 ────────────────────────────────────────
    // 参考图像素采样：地平线暖晕 #beb098(177) 只存在于**城堡正后（太阳方位）**一条，
    // 背向太阳的天空（侧向全景 / 高空斜视）是冷暗的 #61585d(90) 一档。旧代码让
    // uHorizon 360° 全向生效 ⇒ 侧机位与高空机位天光实测读到 L≈175 暖灰
    // （r27_final viaduct_side/aerial 像素探针），与参考图的阴沉冷天光相反。
    // 这里按 sd 把暖亮收回到太阳方位约 ±30° 内，其余方向转冷（uMid）。
    vec3 horizonCol = mix(uMid, uHorizon, smoothstep(0.30, 0.92, sd));
    vec3 col;
    if (h > 0.0) {
      float t1 = smoothstep(0.0, 0.18, h);
      float t2 = smoothstep(0.12, 0.65, h);
      col = mix(horizonCol, uMid, t1);
      col = mix(col, uZenith, t2);
      // V2 大气散射增强（只加层次，不动既有渐变/暖晕结构）：
      // ① 地平线雾霭 —— 低仰角（h<0.08）向雾色收一条柔和「空气透视」带，远山/地形
      //    在地平线处读作雾霭而不是硬切（GLSL smoothstep 需 edge0<edge1，用 1−smoothstep 反向）。
      col = mix(col, uFogColor, (1.0 - smoothstep(0.0, 0.08, h)) * 0.18);
      // ② 天顶渐变分层 —— 0.55→0.95 再向 uZenith 收一层，让「中段→天顶」从一段线性渐变
      //    变成两段式（近地平线转冷快、近天顶转深慢），读出天顶深度。
      col = mix(col, uZenith, smoothstep(0.55, 0.95, h) * 0.12);
    } else {
      col = mix(horizonCol, uGround, smoothstep(0.0, 0.08, -h));
      // R43-P0B/P4（保险丝）：深俯角（h < −0.35）把 uGround 拉向雾色 ——
      // 世界一旦再出现几何缺口，露出的是「空气透视的远谷」而不是巧克力色平涂。
      // R42 事故（无底环带漏出 0x4b4038 纯平涂，用户读作贴脸棕墙）的免疫层；
      // 不动 uGround 本体（它同时喂 PMREM 地面反弹板，见下方 uniform 注）。
      col = mix(col, uFogColor, smoothstep(0.35, 0.9, -h));
    }
    // ── 逆光暖晕 = 贴着地平线的**横向亮带**（不是一个圆盘）─────────────────
    // ①② 方位集中度：pow(sd,4) 宽底 + pow(sd,16) 收窄，两项等权（结构按要求保留）；
    // ③ 横向权重：只在 |y| < 0.12 内满强度，把亮带压在地平线上，带外只留 16%，
    //    于是「头顶冷、地平线暖」的关系被强行拉出来，而不是一片均匀蓝灰。
    // ⚠ 幅度不是 0.55 而是 0.13：ACES + exposure 0.85 在 L≈180 以上已经进入肩部，
    //    0.55 会把带心推到 L=215（近白、直接糊掉地平线层次）；0.13 下带心 L≈192、
    //    带外（背对太阳）L≈177，正好等于参考图地平线采样 #beb098(177)。
    //    数值全部由 .qa/r26_sky_predict.mjs（shader 复刻 + ACES 复算）验过。
    // 注意 GLSL 的 smoothstep(edge0, edge1, x) 要求 edge0 < edge1。
    float glow = pow(sd, 4.0) * 0.13 + pow(sd, 16.0) * 0.13;
    float bandWeight = 1.0 - smoothstep(0.0, 0.12, abs(h));
    glow *= mix(0.16, 1.0, bandWeight);
    // 只让地平线以上的半个球吃这层光（下半球是地面方向，不该被点亮）
    col += uSunColor * glow * smoothstep(-0.10, 0.02, h);
    // R28（G8「辉光位置」）：**辉光柱** —— 太阳方位后方一道竖向暖辉（高斯峰 h≈0.15）。
    // 参考图主构图（7cd7329c）辉光在城堡尖顶正后方/上方，纯地平线扁带读不出
    // 「塔尖逆光」：扁带在 12° 仰角，而 100m 外 98m 塔尖张 ~27°，辉光会被塔身
    // 压在下面。这一道把暖辉顺太阳方位抻到塔顶高度（σ≈0.28 ≈ 16°），
    // 幅度 0.14（ACES 肩部以上增量有限，勿再加大——会糊掉天空层次）。
    // 辉光中心抬到 h≈0.32（塔尖后上方），与参考图 7cd7329c「城堡剪影背后的
    // 暖晕」一致；下沿降到地平线（gate_hero/viaduct_side 实拍证实旧版辉光贴地平
    // 线、塔尖背后一片空，C12 裁决「辉光在城堡后上方 12 点位」未落实）。
    float glowCol = pow(sd, 3.0) * exp(-pow((h - 0.32) / 0.34, 2.0)) * 0.14;
    col += uSunColor * glowCol * smoothstep(-0.12, 0.10, h);
    // 日盘：逆光里太阳被城堡/云遮住，只留一个淡核（过亮会破坏「逆光」判读）
    // R26 主理人：原式是 smoothstep(0.9990,0.9996)·0.55 —— 一个**硬边白圆盘**，
    // 在暴云暗天上直接读成"贴了一张白色圆贴纸"（verify/r26c/bridge.png 实证）。
    // 改成两级幂次叠加：宽而软的辉光 + 很窄的亮核，全程无可见边缘。
    col += uSunColor * (pow(sd, 90.0) * 0.30 + pow(sd, 900.0) * 0.55);

    if (h > 0.0) {
      // ── V115（P0 · 「斜向笔刷」根治）──────────────────────────────────────
      // 旧式 uv = dir.xz/(h+0.12) 之后再 uv *= vec2(0.6, 1.6)，有两个叠加缺陷：
      //   ① 地平面投影：uv 只由 (x,z)/h 决定 ⇒ 整半球共用同一张「刷子」，
      //      云纹走向只随相机朝向转、与仰角无关（每处云区都同一把刷子）；
      //   ② vec2(0.6, 1.6) = **2.7× 单向轴拉伸** ⇒ 噪声等值线被压成一族平行长条。
      // 真机实测（.qa/nr/v114/v114e_orbit_2900.png）：右半云区条纹走向 154.8°、
      // 相干 0.35、各向异性 2.1；中上云区 154.2°、0.27、1.7 —— 两处同向。
      //
      // ⚠⚠ 三处 V115 改动**全部**用 uCloudV115 做 mix 门控，不新增分支：
      //   uCloudV115 = 1 → 新云形（可见天空 bake）；= 0 → legacy（PMREM 环境球）。
      //   为什么必须门控到「一处都不能漏」：本函数同时喂 PMREM（车漆反射的授权值），
      //   只门控 warp 而不门控拉伸/云缘，会让 env map 的云等值线方向与覆盖面积都变
      //   ⇒ 「车漆反射逐位不变」不成立。mix(x,y,0.0) = x*1.0 + y*0.0 = x（IEEE754 精确），
      //   warp 项 w*(2·0.9·0.0) = ±0.0，uv + ±0.0 = uv（精确）⇒ 0 档严格回落到字面原值。
      vec2 uv = dir.xz / (h + 0.12);
      // ① 参数化：legacy (0.6,1.6) ↔ 新 (1,1)（uv 参数化本身在世界 XZ 上各向同性：
      //    dir.xz/(h+0.12) = cos(e)/(sin e+0.12)·(cosφ, sinφ)，故 1:1 即各向同性）
      uv *= mix(vec2(0.6, 1.6), vec2(1.0, 1.0), uCloudV115);
      // ② domain warp：两次额外 fbm 偏移，把单向长条非线性扭曲成不规则积云团。
      //    幅度：fbm(5 octave) 标准差 ≈0.11 ⇒ (w−0.5) 典型 ±0.22、±2σ ≈±0.44，
      //    ×2·0.9 ⇒ 典型 ±0.39 uv、峰值 ±0.79 uv —— 与噪声特征尺度
      //    （fbm(uv*1.3) ⇒ 0.77 uv / 特征）同量级：够压掉残留走向，又不打碎成雪花点。
      vec2 w = vec2(
        fbm(uv * 0.75 + vec2(11.3, 4.7)),
        fbm(uv * 0.75 + vec2(-6.1, 19.2))
      ) - 0.5;
      uv += w * (2.0 * uCloudWarp * uCloudV115);
      float base = fbm(uv * 1.3 + vec2(3.1, 0.7));
      float detail = fbm(uv * 3.4 + vec2(-1.7, 2.3));
      // R28（G8「云弱」）：第三层**宏观云带**（大尺度晴空/密云分区）。前两层是
      // 「厚云顶 + 薄云尾」的纹理层理，这一层造**大片积云簇**的密度分区 ——
      // 参考图 7cd7329c/2497fab5 的暴风乌云是 3~4 个尺度叠出来的云团，
      // 两层会读成「一整块有纹理的灰板」。
      float macro = fbm(uv * 0.5 + vec2(8.2, -4.1));
      // 两层不同尺度相乘 = 「厚云顶 + 薄云尾」；macro 做密度分区（0.72~1.28 倍）
      // V3 边缘软化：smoothstep(0.44,0.80) → (0.42,0.84)，下沿降 0.02 / 上沿抬 0.04，
      //   薄云覆盖的过渡带更宽 ⇒ 云缘羽化而非硬边；重云 0.85 下仍读得出层理（不糊）。
      // ③ V115 云缘再羽化：0 档 = (0.42,0.84) legacy；1 档 = (0.36,0.88)。
      //   下沿 0.42→0.36：云体外围多一圈淡雾（羽化晕的主要来源，也是「不再读作硬切板」
      //     的关键 —— 边缘过渡带从 0.42 拉宽到 0.52）。
      //   上沿 0.84→**0.88（不是 0.94）**：上沿越抬，「cover→1 的云核」面积越小，
      //     首版取 0.94 被真机判「天空偏空」（暴风预设 cloudAmount 0.85 本应更厚重）。
      //     equirect 天顶半球 + cos(仰角) 加权复算（.qa/nr/v115/cloud_cover_sweep.mjs，
      //     口径：c = mix(sky, cloud, c) 的云混合系数）：
      //       legacy 0.42/0.84  mean c=0.0575 · c>0.1 面积 20.63% · c>0.5 面积 0.22%
      //       0.36 / 0.94       mean c=0.0514 · 18.18% · 0.04%  （云核面积 −81.8% ✗ 空）
      //       0.36 / 0.88       mean c=0.0603 · 21.13% · 0.20%  （−9.1% / +4.9% / +2.4% ✓）
      //     ⇒ 取 0.88：三项与 legacy 相差均 ≤10%（云核面积 −9.1%），观感回到厚重暴云。
      /* V138 · A（云缘收窄，零 tri / 零 DC / 零 PMREM 重算）：
       * 取证（.qa/nr/v137/report.md）：云缘梯度 p99 只有 1.14~3.23 级/px（积云参考 >8），
       *   根因是本 smoothstep 宽 0.52 = base 的 **4.7σ**（σ≈0.11）⇒ 过渡带摊满整条噪声分布。
       * 本项把 1 档从 (0.36, 0.88) 收窄到 **(0.48, 0.58)**（宽 0.10 ≈ 0.9σ），0 档 legacy 不变。
       * 实测（5 机位，.qa/nr/v138/report.md）：p99 1.14/1.54/2.06/3.23/1.77 → **3.40/3.93/5.45/8.89/4.44**；
       *   p99.9 6.57~35.99（sk16500 的 35.99 是太阳盘，改前同值）；云覆盖 +1.0~+4.3pp。
       * ⚠ 副作用登记：3×3 极差>6 的像素占比 ×4.7~×6（那是**新出现的云缘本身**被计成「噪点」，
       *   不是雪花点 —— p99.9 与改前同量级即为证）；云仍读作「有边缘的暗云块」而非立体积云
       *   （无亮顶，因为本 preset 的云本就是暗色，那是光照不是形状）。
       * ⚠ V138 · B（detail 层窄阈值造云核硬边）**实测无效**：p99 1.54→1.62、覆盖 −1.4pp ⇒ 未落地。 */
      float cover = smoothstep(mix(0.42, 0.48, uCloudV115), mix(0.84, 0.58, uCloudV115), base) * (0.72 + (detail - 0.5) * 0.55) * (0.72 + macro * 0.56);
      float vertical = smoothstep(0.015, 0.15, h) * (1.0 - smoothstep(0.28, 0.9, h));
      float c = clamp(cover * uCloudAmount * vertical, 0.0, 0.94);
      // 亮边 / 暗底两段映射（不是单一 mix）：
      //   近太阳一侧的云缘被逆光点亮（cloudNear → uSunColor），
      //   云体厚处（detail 高）走 uCloudDark，层理就靠这条明暗二段读出来。
      // ⚠ 逆光点亮同样只限地平线附近（cloudBand）：参考图是「地平线一条暖晕、
      //    往上迅速转冷蓝灰」—— 旧代码让亮云延伸到 h≈0.9，高空机位（aerial）
      //    整片天读到 L≈160 暖白（像素探针实测），与参考图的阴沉冷天光相反。
      //    3.4° 以下满亮、17° 以上全暗，与 glow 的 bandWeight 同一思想。
      // V3 云体厚度/明暗层次：cover 越高 = 云体越厚 → 云底越暗（thickness 压向
      //   uCloudDark，+0.38 封顶），薄云边缘（cover 低）保留逆光亮缘 ⇒ 读作
      //   「厚云顶暗、薄云缘亮」的立体云团，而非一整块灰板。
      float cloudBand = 1.0 - smoothstep(0.06, 0.30, abs(h));
      vec3 cloudNear = mix(uCloudLit, uSunColor * 1.12, (pow(sd, 2.0) * 0.85 + 0.15) * cloudBand);
      float thickness = smoothstep(0.5, 0.95, cover);
      vec3 cloud = mix(cloudNear, uCloudDark, clamp(smoothstep(0.34, 0.86, detail) + thickness * 0.38, 0.0, 1.0));
      /* V139 · 云体立体感（零 tri / 零 DC / 零 PMREM 重算）：把 detail 当**高度场**做一次竖向斜照。
       * 取证（.qa/nr/v139/report.md）：改前云块「顶−底」luma 差 −1.13 / −1.62 / −1.02 级
       *   （|Δ|<3 ⇒ 云体几乎没有上下不对称，反而底部略亮 = 地平线逆光项主导）；
       *   云块内部 std 1.51 / 1.21 级（读作平片）。
       * slope = ∂detail/∂h：>0 = 该处云体向上增厚（顶侧）⇒ 提亮；<0 = 底侧 ⇒ 压暗。
       * ⚠ 门控：PMREM 侧 uCloudV115=0 ⇒ 乘子恒 1.0（cloud *= 1.0 在 IEEE754 下精确）。 */
      // ⚠ detail 是**变量**不是函数 —— 必须显式再跑两次 fbm（同频同相位，仅竖向偏移 eps=0.015 uv）
      // 云块自身的**竖向斜率**（base 层）：云顶处 base 向上递减 ⇒ -dB>0 ⇒ 提亮；云底 ⇒ 压暗。
      float dB = fbm((uv + vec2(0.0, 0.02)) * 1.3 + vec2(3.1, 0.7)) - fbm((uv - vec2(0.0, 0.02)) * 1.3 + vec2(3.1, 0.7));
      float slopeB = clamp(-dB * 60.0, -1.0, 1.0);
      // 细节层的竖向斜照（云体内部起伏：只贡献内部 std，不贡献上下不对称）
      float dH = fbm((uv + vec2(0.0, 0.015)) * 3.4 + vec2(-1.7, 2.3)) - fbm((uv - vec2(0.0, 0.015)) * 3.4 + vec2(-1.7, 2.3));
      float slope = clamp(dH * 18.0, -1.0, 1.0);
      cloud *= 1.0 + (0.95 * slopeB + 0.15 * slope) * uCloudV115;
      col = mix(col, cloud, c);
    }
    return col;
  }
`;

/** ① 逐像素程序化天空（只给 PMREM 环境球用：一次性，车漆反射逐位不变） */
const SKY_FRAG_PROCEDURAL = /* glsl */ `
  ${SKY_UNIFORMS_GLSL}
  varying vec3 vDir;
  ${SKY_COLOR_GLSL}
  void main() {
    vec3 col = skyColor(normalize(vDir));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * ② 烘焙：把 skyColor 按 equirect 展开渲到离屏 RT。
 * 只写**线性 HDR**，不带 tonemapping / colorspace —— 这两步仍由 ③ 的天空球负责，
 * 于是「烘前烘后」走的是完全同一条输出管线（实测 ΔL 中位数 ≤1.3/255，见 .qa/r29_perf.md）。
 */
const SKY_BAKE_FRAG = /* glsl */ `
  ${SKY_UNIFORMS_GLSL}
  varying vec2 vUv;
  ${SKY_COLOR_GLSL}
  void main() {
    // equirect 逆映射：v=1 → 天顶（+Y），u 绕 Y 轴一周（atan2(z, x)）
    float phi = (vUv.y - 0.5) * 3.141592653589793;
    float theta = (vUv.x - 0.5) * 6.283185307179586;
    float cr = cos(phi);
    vec3 dir = vec3(cr * cos(theta), sin(phi), cr * sin(theta));
    gl_FragColor = vec4(skyColor(dir), 1.0);
  }
`;

/** ③ 天空球逐帧：只做一次 equirect 采样 + tonemap（原 per-pixel fbm 已移到启动烘焙） */
const SKY_FRAG_SAMPLED = /* glsl */ `
  uniform sampler2D uSkyMap;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    // 与 three 的 equirectUv 同式：u = atan2(z,x)/2π + 0.5，v = asin(y)/π + 0.5
    vec2 uv = vec2(
      atan(dir.z, dir.x) * 0.15915494309189535 + 0.5,
      asin(clamp(dir.y, -1.0, 1.0)) * 0.3183098861837907 + 0.5
    );
    vec3 col = texture2D(uSkyMap, uv).rgb;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 天空材质。云的两种色由 mid/ground/horizon 派生 —— 上一版只有单一 uCloudShade，
 * 重云（0.85）时整片云共用一个颜色，读不出层理；这里拆成「亮边 / 暗底」两色：
 *  - uCloudLit ：云顶/云缘（mid 往地平线暖色靠 45%）
 *  - uCloudDark：云体厚处（mid 往地面暗褐靠 55% 再 ×0.52）
 * 两者都不硬编码，跟着 preset 色板自动走，换天空基调时不会留下一块「脏紫」。
 *
 * V115 · `cloudV115` 是云分支的**总闸门**（显式传，禁止默认值）：
 *
 * 为什么必须门控：`SKY_COLOR_GLSL` 同时喂两条完全不同的消费方 ——
 *   ① `SKY_BAKE_FRAG`  → 启动烘一张 1024×512 equirect，供**天空球逐帧采样**（可见天空）；
 *   ② `SKY_FRAG_PROCEDURAL` → PMREM 环境球，供**车漆反射**（scene.environment）。
 * ② 的云亮度分布是 R10b/R26 起多轮视觉审查锁定的「授权值」（柔光板 + 云顶亮边一起
 * 决定漆面上的横向亮带位置/强度）。云形一变，env map 逐像素就变 ⇒ 车漆反射回归。
 *
 * ⚠ V115 的云分支有**三处**改动（去 2.7× 拉伸 / 云缘羽化 / domain-warp），
 *   三处**全部**由同一个 `uCloudV115` 用 mix 门控 —— 只门控 warp 而不门控另两处，
 *   env map 的云等值线方向与覆盖面积都会变，「逐位不变」就不成立（主理人已驳回首版）。
 *
 * 传参：可见天空 = `CLOUD_V115_SKY`(1)；PMREM = `CLOUD_V115_ENV`(0)。
 *   `mix(x,y,0.0) = x*1.0 + y*0.0 = x`、`w*(2·0.9·0.0) = ±0.0`、`uv + ±0.0 = uv`
 *   三者在 IEEE754 下均**精确**（无舍入）⇒ 0 档逐式回落到本轮之前的字面量。
 *   ⚠ 这是**门控保证 + shader 函数级 float32 复算**（tools 见本轮报告），
 *     **不是** PMREM RT 的实测像素对比（本机无无头 GL 上下文，未实测，如实声明）。
 *
 * 性能：warp 只存在于 `skyColor()`，而 `skyColor()` 只被 ①（启动一次）与 ②（启动一次）
 * 调用；逐帧路径 `SKY_FRAG_SAMPLED` 不含 `SKY_COLOR_GLSL`（只做 1 次 equirect 采样）
 * ⇒ **逐帧零新增**（不违反 R29/O4 的「每帧不跑 fbm」契约）。
 */
function skyUniforms(
  sunDir: THREE.Vector3,
  preset: EnvPreset,
  cloudV115: number
): Record<string, THREE.IUniform> {
  const mid = new THREE.Color(preset.sky.mid);
  // 云的两色也是「授权值」而不是「成品像素值」：×0.34 / ×0.30 是对着
  // .qa/r26_sky_predict.mjs 的 ACES 复算定的 —— 不做这个衰减，云在 0.85 云量下会整片读到 L≈150，
  // 比参考图的云（90~119）亮一档，观感就从「暴云」变成「亮阴天」。
  const cloudLit = mid
    .clone()
    .lerp(new THREE.Color(preset.sky.horizon), 0.3)
    .multiplyScalar(0.26);
  // V3：cloudDark ×0.20 → ×0.18（云底再深 10%）—— 配合 shader 的 `thickness` 压暗，
  // 增强「厚云顶暗、薄云缘亮」的明暗层次；仍由 mid/ground 派生，不硬编码色相。
  const cloudDark = mid
    .clone()
    .lerp(new THREE.Color(preset.sky.ground), 0.55)
    .multiplyScalar(0.18);
  return {
    uSunDir: { value: sunDir.clone() },
    uZenith: { value: new THREE.Color(preset.sky.zenith) },
    uMid: { value: new THREE.Color(preset.sky.mid) },
    uHorizon: { value: new THREE.Color(preset.sky.horizon) },
    uGround: { value: new THREE.Color(preset.sky.ground) },
    // R43-P0B/P4：与场景雾同源（scene.fog 同色），深俯角把 uGround 拉向它
    uFogColor: { value: new THREE.Color(preset.fog.color) },
    uSunColor: { value: new THREE.Color(preset.sky.sunColor) },
    uCloudLit: { value: cloudLit },
    uCloudDark: { value: cloudDark },
    uCloudAmount: { value: preset.sky.cloudAmount },
    // V115：warp 幅度是**单一值**（生效与否由 uCloudV115 决定，见上方注）
    uCloudWarp: { value: CLOUD_WARP_AMPLITUDE },
    // V115：1 = 新云形（可见天空）/ 0 = legacy（PMREM 车漆反射逐位不变）
    uCloudV115: { value: cloudV115 }
  };
}

/** V115 · 两条消费方的总闸门值（唯一真源：改这一对常量即可整体回退/开启） */
const CLOUD_V115_SKY = 1.0;
const CLOUD_V115_ENV = 0.0;
/** V115 · domain-warp 幅度（uv 单位；详见 SKY_COLOR_GLSL 里的幅度推导） */
const CLOUD_WARP_AMPLITUDE = 0.9;

/** ① 程序化天空材质（只给 PMREM 环境球用） */
function makeProceduralSkyMaterial(sunDir: THREE.Vector3, preset: EnvPreset): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    // V115 · 传参 1/2：PMREM 环境球（车漆反射）→ CLOUD_V115_ENV = 0.0
    //   语义：云分支三处 V115 改动（去拉伸 / 云缘羽化 / warp）全部回落 legacy 字面量
    //   ⇒ env map 与 HEAD 逐式一致（门控保证，非 RT 实测）。**不要**把它改成 1。
    uniforms: skyUniforms(sunDir, preset, CLOUD_V115_ENV),
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG_PROCEDURAL,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });
}

/** ③ 采样烘焙贴图的天空球材质 */
function makeSampledSkyMaterial(skyMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uSkyMap: { value: skyMap } },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG_SAMPLED,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });
}

/**
 * ② 启动时把 skyColor 烘成一张 equirect 贴图（外部审查 O4）。
 *
 * 分辨率标定（tools/r29_sky_bake_diff.ts，960×540 光线 / 4 个代表机位 / 逐像素比）：
 *   512×256   → 区域中位 ΔL 最大 5.51（地平线带可见），全图 |ΔL| 均值 0.41
 *   1024×512  → 区域中位 ΔL 最大 1.31（≈0.5%，不可见），全图 |ΔL| 均值 0.18
 *   2048×1024 → 区域中位 ΔL 最大 0.27，但显存 16MB
 * 取 **1024×512**（4MB HalfFloat，GPU 烘焙 ~10ms 一次性）：审查给的 512×256 在
 * 地平线带会掉 5.5 级亮度，故上调一档。改这一个常量即可回退。
 */
const SKY_BAKE_WIDTH = 1024;
const SKY_BAKE_HEIGHT = 512;

function bakeSkyEquirect(
  renderer: THREE.WebGLRenderer,
  sunDir: THREE.Vector3,
  preset: EnvPreset
): THREE.Texture {
  // HalfFloat 是 color-renderable 需要扩展（PMREM 已经依赖它，但这里显式兜底：
  // 拿不到就退回 8bit —— 日盘核会被削平一点，总好过天空全黑）
  const hdr =
    renderer.extensions.has('EXT_color_buffer_half_float') ||
    renderer.extensions.has('EXT_color_buffer_float');
  const rt = new THREE.WebGLRenderTarget(SKY_BAKE_WIDTH, SKY_BAKE_HEIGHT, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, // 线性 HDR：日盘核 col 可达 ~1.34
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, // 方位角接缝：u 跨 0/1 时双线性要能绕回
    wrapT: THREE.ClampToEdgeWrapping, // 两极：v 不绕
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
    colorSpace: THREE.LinearSRGBColorSpace
  });
  const scene = new THREE.Scene();
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    // V115 · 传参 2/2：可见天空 bake → CLOUD_V115_SKY = 1.0（新云形：去 2.7× 拉伸
    //   + 云缘羽化 0.36/0.88 + domain-warp 0.9）。天空球逐帧只采样这张贴图，零新增开销。
    uniforms: skyUniforms(sunDir, preset, CLOUD_V115_SKY),
    vertexShader: BAKE_VERT,
    fragmentShader: SKY_BAKE_FRAG,
    depthTest: false,
    depthWrite: false
  });
  const quad = new THREE.Mesh(geo, mat);
  quad.frustumCulled = false; // 顶点直接写 NDC，不走投影矩阵，别让剔除逻辑碰它
  scene.add(quad);
  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(prevTarget);
  mat.dispose();
  geo.dispose();
  return rt.texture;
}

/**
 * PMREM 环境烘焙。PMREM 内容决定车漆反射观感，柔光板布局是 R10b 起实证过的
 * 「影棚布光」，R26 只把数值搬进 preset：
 *  - 顶置长条大板：沿车身纵向（z）拉长、抬高，在车漆侧面照出连续横向亮带；
 *  - 前侧补光板：暖白弱一档，呼应太阳方位的漫射；
 *  - 后侧弱补板：冷灰，防暗侧死黑并保留反射层次；
 *  - R26 新增低位暖色地面反弹板：白石地面把光打回车底/侧裙（见 preset 注释）。
 * PMREM 走 HalfFloat 保留 HDR：板色 >1 才能成「过曝柔光箱」，在漆面拉出亮带。
 */
function bakeEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDir: THREE.Vector3,
  size: number,
  preset: EnvPreset
): THREE.Texture {
  const pmremScene = new THREE.Scene();
  // 环境球仍走程序化材质（①）：PMREM 决定车漆反射观感，保持逐位不变最稳；
  // 它只在启动时渲一次（6 面 × 256²），不是 O4 的每帧开销来源。
  pmremScene.add(
    new THREE.Mesh(new THREE.SphereGeometry(size, 48, 24), makeProceduralSkyMaterial(sunDir, preset))
  );
  for (const box of preset.softbox) {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(box.color).multiplyScalar(box.gain),
      side: THREE.DoubleSide
    });
    const geo = new THREE.PlaneGeometry(box.w, box.h);
    if (box.alongZ) {
      // 顶置/地面板：w 沿 x、h 沿 y；rotateX(-π/2) 后 h 边落到 z（长边沿车身纵向）、法线 +y
      geo.rotateX(-Math.PI / 2);
    }
    const plane = new THREE.Mesh(geo, mat);
    plane.position.set(...box.pos);
    if (!box.alongZ) plane.lookAt(0, 0, 0);
    pmremScene.add(plane);
  }
  // 地面反射板：旧值 0x1a1417 的深色地面在亮石环境里会把车底压死，
  // 这里由 preset.sky.ground 派生（×0.3 保留「暗但暖」的地面反照关系）。
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2000, 2000),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(preset.sky.ground).multiplyScalar(0.3) })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2;
  pmremScene.add(ground);

  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(pmremScene, 0.02);
  pmrem.dispose();
  return env.texture;
}

/**
 * 仰角/方位 → 单位方向向量。
 * 注意 setFromSphericalCoords 的 phi 是**从 +Y 量**，旧代码直接传 87.5° 的
 * 「看似的仰角」其实只离地平线 2.5°，这是上一轮「太阳贴地」的根因。
 * 这里改用 theta=90°−仰角 的换算，preset 里写的仰角就真的是仰角。
 */
function directionFromSun(sun: EnvPreset['sun']): THREE.Vector3 {
  return new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - sun.elevationDeg),
    THREE.MathUtils.degToRad(sun.azimuthDeg)
  );
}

export class Environment {
  readonly sunDirection: THREE.Vector3;
  /** 启动烘焙的 equirect 天空贴图（QA 探针可取用：scene 里读 Environment 实例） */
  readonly skyMap: THREE.Texture;
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(
    private scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    envMapSize: number
  ) {
    const preset = ACTIVE_ENV;
    const sunDir = directionFromSun(preset.sun);
    this.sunDirection = sunDir;

    // 天空球改成采样启动烘焙的 equirect（③）：逐帧只剩 1 次纹理采样，
    // 三层 fbm（≈15 octave/px）不再每帧全屏重算。半径 5000 与 gl_Position.z=w
    // 的顶点语义完全未动 ⇒ QA 自由机位的 camera.far > 5000 约束不变。
    this.skyMap = bakeSkyEquirect(renderer, sunDir, preset);
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(5000, 48, 24),
      makeSampledSkyMaterial(this.skyMap)
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
    this.scene.environment = bakeEnvironment(renderer, sunDir, envMapSize, preset);
    this.scene.fog = new Fog(preset.fog.color, preset.fog.near, preset.fog.far);
    // R87：游戏场景设背景色，根治 cabin 风挡/车顶玻璃区域露出纯黑清屏（渲染器默认清屏为黑）。
    // R17：背景色改 **preset.fog.color 单源**（此前字面量 0xa89c8e 与雾色 0x9c9384 差
    // (12,9,10)/255 —— FarHills.ts:139 同类"字面量副本必漂移"教训；透射 pass/几何缺口
    // 兜底色应与雾完全融合，风挡开口才不会读出一条不接雾的暖灰）。天空球仍覆盖直接视野。
    this.scene.background = new THREE.Color(preset.fog.color);
  }

  /** 天空球跟着相机平移（避免走到球边缘） */
  update(cameraPosition: THREE.Vector3): void {
    this.sky.position.copy(cameraPosition);
  }
}
