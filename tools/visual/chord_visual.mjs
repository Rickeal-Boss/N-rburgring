/**
 * V103 Phase 5 · 像素守卫 —— P0 弦俯仰姿态真同帧 A/B（4 变体 × 7 机位）
 *
 * 由 V102 证据包 `qa/v102/v102_chord_visual.mjs` 改造（沙箱路径 → CI 参数化）。
 * 口径（报告 §七.1 / §3.3）：单次 evaluate 内直接改 `g.car.body.rotation.x` 成对渲染，
 * 量「V100→V101 生产弦俯仰改动」在真机上改变了多少画面。变体：
 *   toV100 = 改回 V100 弦角姿态（真·版本差异）
 *   toGrade = 改回 atan(grade)（与弦角差异）
 *   lift03 = 整车抬高 0.03m（V101 maxPen 0.0299 量级可感知性）
 *   sanity = +0.15 rad（姿态→渲染管线响应性自检）
 *
 * 守卫目的：V102 只删了 `chordPitchFor` 死形参（`wheelbaseM`）+ 改 docstring，
 * 函数体逐位不变 ⇒ 该姿态 A/B 与 V101 同量级（实测 toV100 1.2952 / toGrade 10.3532 /
 * lift03 6.0739）。若死形参删除把函数体搞坏，这里会塌到近零。
 *
 * 阈值（V102 实测留裕度，§七.1 未列、按 §3.3 定）：
 *   toV100 maxMean ≥ 0.5（实测 4.1583）
 *   toGrade maxMean ≥ 1.0（实测 21.0191）
 *   lift03 maxMean ≥ 1.0（实测 8.4777）
 *   sanity maxMean ≥ 1.0（实测 19.7113）
 * 全部走 within-run A/B（同一会话、同一相机、同一环境），非跨环境基线。
 */
import { loadEnv, launch, openGame, installInPage, savePng, writeJson, makeAssertor } from './lib/common.mjs';

const env = loadEnv();
const browser = await launch(env);
const { page, errors } = await openGame(browser, env, 'autostart&quality=low&gpufake=software&track=nordschleife&view=side&s=2900&noprewarm');
await installInPage(page);

// 北环压缘带 / 凹段 / 常用对照；hOff 取 0 / 0.45 / 0.6（生产 clamp 边界）
const shots = [
  ['karussell_s20625_lat95_h00', 'side', 20625, 9.5, 0],
  ['karussell_s20625_lat95_h045', 'side', 20625, 9.5, 0.45],
  ['karussell_s20685_lat95_h045', 'side', 20685, 9.5, 0.45],
  ['karussell_s20725_lat0_h06', 'side', 20725, 0, 0.6],
  ['dip_s2120_lat0_h00', 'side', 2120, 0, 0],
  ['chase_s2900', 'chase', 2900, 0, 0],
  ['orbit_s20625_lat95_h045', 'orbit', 20625, 9.5, 0.45]
];

const R = {
  errors,
  shots: [],
  note: 'P0 专项：单次 evaluate 内直接改 g.car.body.rotation.x 成对渲染，量「V100→V101 生产弦俯仰改动」在真机上改变了多少画面。deltaV100 = chordV100(wb/2 臂 + 轮迹平均 + 分母 wb) − chordV101(生产车长臂 + 轮迹平均 + 分母 2L)；toGrade = atan(f.grade) − chordV101；lift03 = 整车抬高 0.03m；sanity = +0.15rad。'
};

for (const [name, mode, s, lat, hOff] of shots) {
  await page.evaluate(({ mode, s, lat }) => {
    const g = window.__game;
    g.rig.setMode(mode);
    if (g.drive?.teleportTo) g.drive.teleportTo(s, lat);
    else { g.drive.state.s = s; g.drive.state.lateral = lat; }
    if ('snapPose' in g.rig) g.rig.snapPose = true;
  }, { mode, s, lat });
  await page.waitForTimeout(650);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const q = await page.evaluate(async ({ s, lat, hOff }) => {
    const g = window.__game;
    const drv = await import('/src/core/Drive.ts');
    const trk = await import('/src/track/nordschleife.ts');
    const srf = await import('/src/track/surface.ts');
    const grd = await import('/src/track/guardrail.ts');
    const wb = drv.DRIVE_MODEL.wheelbaseM, L = grd.CAR_HALF_LENGTH, HT = 0.87;
    const avg = (ss, ll) => 0.5 * (srf.surfaceHeight(ss, ll - HT) + srf.surfaceHeight(ss, ll + HT));
    const c = Math.cos(hOff), qq = Math.sin(hOff);
    const half = wb / 2;
    const hF = avg(s + half * c, lat + half * qq), hR = avg(s - half * c, lat - half * qq);
    const chordV100 = Math.atan2(hF - hR, wb);
    const chordV101 = drv.chordPitchFor(s, lat, hOff);
    const gradePitch = Math.atan(trk.getTrack().at(s).grade);
    const dV100 = chordV100 - chordV101, dGrade = gradePitch - chordV101;
    const sn = s + L * c, latn = lat + L * qq, st = s - L * c, latt = lat - L * qq;
    const hN = avg(sn, latn), hT = avg(st, latt), stY = avg(s, lat);
    const pen = (pitch) => Math.max(0, hN - (stY + Math.sin(pitch) * L), hT - (stY - Math.sin(pitch) * L));
    const flt = (pitch) => Math.max(0, (stY + Math.sin(pitch) * L) - hN, (stY - Math.sin(pitch) * L) - hT);
    const opt = Math.asin(Math.max(-1, Math.min(1, (hN - hT) / (2 * L))));
    const lower = Math.max(0, (hN + hT) / 2 - stY);
    const orig = g.car.body.rotation.x;
    const render = () => window.__render(g);
    const a = render(); // V102 原版
    g.car.body.rotation.x = orig + dV100; const b = render(); // V100 弦角
    g.car.body.rotation.x = orig + dGrade; const d = render(); // atan(grade)
    g.car.body.rotation.x = orig;
    g.car.body.position.y += 0.03; const e = render(); // 抬高 0.03m
    g.car.body.position.y -= 0.03;
    g.car.body.rotation.x = orig + 0.15; const f = render(); // sanity
    g.car.body.rotation.x = orig;
    return {
      a, b, d, e, f,
      mToV100: await window.__metric(a, b),
      mToGrade: await window.__metric(a, d),
      mLift03: await window.__metric(a, e),
      mSanity: await window.__metric(a, f),
      orig: +orig.toFixed(6),
      chordV100: +chordV100.toFixed(6), chordV101: +chordV101.toFixed(6),
      gradePitch: +gradePitch.toFixed(6), dV100: +dV100.toFixed(6), dGrade: +dGrade.toFixed(6),
      dV100deg: +(dV100 * 180 / Math.PI).toFixed(4), dGradDeg: +(dGrade * 180 / Math.PI).toFixed(4),
      penV101: +pen(chordV101).toFixed(6), penV100: +pen(chordV100).toFixed(6),
      penOpt: +pen(opt).toFixed(6), lower: +lower.toFixed(6),
      floatV101: +flt(chordV101).toFixed(6), floatV100: +flt(chordV100).toFixed(6),
      hOff, wb: +wb.toFixed(4), L: +L.toFixed(4)
    };
  }, { s, lat, hOff });
  const m = {
    toV100: q.mToV100,
    toGrade: q.mToGrade,
    lift03: q.mLift03,
    sanity: q.mSanity
  };
  for (const [suf, key] of [['orig', 'a'], ['toV100', 'b'], ['toGrade', 'd'], ['lift03', 'e'], ['sanity', 'f']]) {
    savePng(env.out, `chord_vis_${suf}_${name}.png`, q[key]);
  }
  R.shots.push({ name, mode, s, lat, hOff, ...m, ...Object.fromEntries(Object.entries(q).filter(([k]) => !['a', 'b', 'd', 'e', 'f'].includes(k))) });
  console.log(`[chord_visual] shot ${name} ΔV100=${q.dV100deg}° ΔGrade=${q.dGradDeg}° pen=${q.penV101}→V100 ${q.penV100} lower=${q.lower}`);
}

const assertor = makeAssertor('chord_visual');
const maxMean = (key) => Math.max(...R.shots.map((x) => x[key].mean));
assertor.check(maxMean('toV100') >= 0.5, 'toV100 maxMean ≥ 0.5（V100 弦角姿态真机可辨）', `maxMean=${maxMean('toV100').toFixed(4)}`);
assertor.check(maxMean('toGrade') >= 1.0, 'toGrade maxMean ≥ 1.0（弦角 vs atan(grade) 真实差异）', `maxMean=${maxMean('toGrade').toFixed(4)}`);
assertor.check(maxMean('lift03') >= 1.0, 'lift03 maxMean ≥ 1.0（0.03m 抬高可感知）', `maxMean=${maxMean('lift03').toFixed(4)}`);
assertor.check(maxMean('sanity') >= 1.0, 'sanity maxMean ≥ 1.0（姿态→渲染管线响应）', `maxMean=${maxMean('sanity').toFixed(4)}`);
assertor.check(errors.length === 0, '无 pageerror / requestfailed', `errors=${errors.length}`);

writeJson(env.out, 'chord_visual_metrics.json', {
  ok: assertor.results.every((r) => r.ok),
  variants: { toV100: maxMean('toV100'), toGrade: maxMean('toGrade'), lift03: maxMean('lift03'), sanity: maxMean('sanity') },
  shots: R.shots.map(({ a, b, d, e, f, ...rest }) => rest)
});
const ok = assertor.results.every((r) => r.ok);
console.log(`\n[chord_visual] ${ok ? 'PASS' : 'FAIL'} · ${assertor.results.filter((r) => r.ok).length}/${assertor.results.length}`);
await browser.close();
process.exit(ok ? 0 : 1);
