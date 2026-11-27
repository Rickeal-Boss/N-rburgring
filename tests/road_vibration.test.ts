/**
 * V54 路面激励振动回归（AC 式「砾石/路缘颠簸」手感）。
 *
 * 双证（V52 铁律：拟真符号/幅值必须数值测试，vision/像素对 <1° 细动作不可靠）：
 *  1) 纯函数 roadVibFor(dist, latAbs, speedKmh) —— 模型本身：路面=0 / 无速=0 /
 *     砾石满深振荡 / 路缘<砾石 / 确定性。
 *  2) 积分探针 —— 车放砾石带/路缘带直道加速，st.roll/st.pitch 出现高频颠簸；
 *     路面基线零。防未来把注入点挪回 rollTarget（常态悬挂二阶会把高频滤掉，
 *     颠簸消失）时误判为「已实现」。
 */
import { describe, expect, it } from 'vitest';
import { Drive, roadVibFor, IDLE_INPUT, type DriveInput } from '../src/core/Drive';
import { getTrack } from '../src/track/nordschleife';
import { clamp } from '../src/util/math';

const HZ = 120;
const DT = 1 / HZ;
const STRAIGHT_S = 17200;

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}
function std(arr: number[]): number {
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - m) * (b - m), 0) / arr.length);
}
/** 频率无关颠簸度量：箱式均值(0.33s)去慢趋势后残差 std = 高频分量幅值 */
function shakeStd(x: number[]): number {
  const K = 40;
  const out: number[] = [];
  for (let i = 0; i < x.length; i++) {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - K / 2); j < Math.min(x.length, i + K / 2); j++) {
      s += x[j];
      n++;
    }
    out.push(x[i] - s / n);
  }
  return std(out);
}

describe('V54 road vibration', () => {
  it('纯函数：路面(5m)=0、无速=0、砾石满深振荡、路缘<砾石、确定性', () => {
    // 路面：零
    expect(roadVibFor(100, 5, 60)).toEqual({ roll: 0, pitch: 0 });
    // 无速：零
    expect(roadVibFor(100, 9.8, 0)).toEqual({ roll: 0, pitch: 0 });
    // 砾石满深（lat=9.8, 60km/h ⇒ env=1）：采样 5m 峰-峰应达清晰颠簸
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 60; i++) {
      const r = roadVibFor(100 + i * 0.09, 9.8, 60).roll;
      lo = Math.min(lo, r);
      hi = Math.max(hi, r);
    }
    expect(hi - lo).toBeGreaterThan(0.03); // 峰-峰 > 1.7°
    // 路缘带（lat=8.2, kerbK≈0.38）：非零但显著小于砾石满深
    const kerbPk = roadVibFor(100, 8.2, 60).roll;
    const gravelPk = roadVibFor(100, 9.8, 60).roll;
    expect(Math.abs(kerbPk)).toBeGreaterThan(0.004);
    expect(Math.abs(kerbPk)).toBeLessThan(Math.abs(gravelPk) + 1e-9);
    // 确定性：同输入恒同输出
    expect(roadVibFor(123.456, 9.8, 60)).toEqual(roadVibFor(123.456, 9.8, 60));
  });

  it('积分探针：砾石 pitch 颠簸 + 路缘 roll 颠簸均显著 > 路面基线', () => {
    // 比例油门平滑保速 ~48km/h（≤60 无 curbYaw 漂移，车留带；shakeStd 去控制器低频）
    // 砾石带 lat=9.4：pitch 通道（直道 pitchBody≈0，不被 roll 的草地跌落 clamp 饱和）
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    const track = getTrack();
    const f = track.at(STRAIGHT_S);
    drive.state.x = f.center.x + f.right.x * 9.4;
    drive.state.z = f.center.z + f.right.z * 9.4;
    drive.state.heading = Math.atan2(f.tangent.x, f.tangent.z);
    const gravelPitch: number[] = [];
    const input = makeInput();
    for (let i = 0; i < HZ * 3.2; i++) {
      input.throttle = clamp((13.3 - drive.state.speed) * 1.5, 0, 1);
      drive.step(DT, input);
      gravelPitch.push(drive.state.pitch);
    }
    expect(Math.abs(drive.state.lateral)).toBeGreaterThan(8.8); // 确在砾石带

    // 路缘带 lat=8.3：roll 通道（右轮在路缘唇+路肩跌落边缘，surfTilt 小，roll 不饱和）
    const drive2 = new Drive();
    drive2.teleportTo(STRAIGHT_S);
    const f2 = track.at(STRAIGHT_S);
    drive2.state.x = f2.center.x + f2.right.x * 8.3;
    drive2.state.z = f2.center.z + f2.right.z * 8.3;
    drive2.state.heading = Math.atan2(f2.tangent.x, f2.tangent.z);
    const kerbRoll: number[] = [];
    const input2 = makeInput();
    for (let i = 0; i < HZ * 3.2; i++) {
      input2.throttle = clamp((13.3 - drive2.state.speed) * 1.5, 0, 1);
      drive2.step(DT, input2);
      kerbRoll.push(drive2.state.roll);
    }

    // 路面基线（lat=0，同驱，同通道）
    const drive3 = new Drive();
    drive3.teleportTo(STRAIGHT_S);
    const roadPitch: number[] = [];
    const roadRoll: number[] = [];
    const input3 = makeInput();
    for (let i = 0; i < HZ * 3.2; i++) {
      input3.throttle = clamp((13.3 - drive3.state.speed) * 1.5, 0, 1);
      drive3.step(DT, input3);
      roadPitch.push(drive3.state.pitch);
      roadRoll.push(drive3.state.roll);
    }

    // 稳态窗口（后 2s，已过加速段）
    const gp = shakeStd(gravelPitch.slice(HZ));
    const kr = shakeStd(kerbRoll.slice(HZ));
    const rp = shakeStd(roadPitch.slice(HZ));
    const rr = shakeStd(roadRoll.slice(HZ));
    expect(gp).toBeGreaterThan(0.005); // 砾石 pitch 高频颠簸
    expect(kr).toBeGreaterThan(0.004); // 路缘 roll 高频颠簸
    expect(rp).toBeLessThan(0.0025); // 路面平滑
    expect(rr).toBeLessThan(0.0025);
    expect(gp).toBeGreaterThan(rp * 2.5);
    expect(kr).toBeGreaterThan(rr * 2.5);
  });
});
