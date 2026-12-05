/**
 * 驾驶模型标定回归（D2 §B 口径）
 *
 * 全部用 core/Drive.ts 的**纯状态**在 Node 里逐步进（120Hz，与 Loop 同频），
 * 不碰渲染/音效 —— 这样「手感」是可复算的数值契约，而不是只能靠人眼判断。
 *
 * 断言来源（旧仓 FREE 表 + docs/NR_D2_SPEC.md §6）：
 *   · 0-100km/h 4.5~6.5s（390kW / 3300kg，恒扭矩→恒功率 + 驱动极限 0.82 裕度）
 *   · 100-0 制动 33~45m（ABS 1.1g；摩擦圆下纵向可用量随横摆载荷削减）
 *   · 低速满舵转弯半径 4~6m（34° 转角 / 3.43m 轴距 → 几何 5.0m，被 maxYawRate 0.9 兜住）
 *   · 高速 yawRate 必须被 gripLat/max(v, 5.5) 钳住（D2 把转角表放宽到 0.48rad 后，
 *     高速的限幅**只能**来自摩擦圆——这一条是「放宽转角不会变成瞬转」的证据）
 *   · 护栏 |lateral| ≤ 12.8（现代径流弯 railLimit 12.0 + 1 步容差；急弯 railLimit 10.1）
 *   · R 复位后 lateral ≈ 0
 */
import { describe, expect, it } from 'vitest';
import { Drive, DRIVE_MODEL, getDriveModel, gripEllipseFactor, IDLE_INPUT, type DriveInput } from '../src/core/Drive';
import { autopilotInput } from '../src/core/AutoPilot';
import { GRAVITY, MS_TO_KMH } from '../src/config/physics';

const HZ = 120;
const DT = 1 / HZ;
/**
 * 纵向标定放在 Döttinger Höhe 直道（s≈17.2km，600m 内 max|κ|=0.0003 ⇒ R>3000m）。
 * 用 AutoPilot 只做**车道保持**（cruise 200 ⇒ 恒满油门、弯道限速不介入），
 * 这样纵向加速/制动不被「不转向就上护栏」污染；断言的量仍全部来自 Drive。
 */
const STRAIGHT_S = 17200;

function makeInput(): DriveInput {
  return { ...IDLE_INPUT };
}

/** AutoPilot 只做车道保持 + 满油门（复用同一 input，零分配） */
const autoInput = makeInput();
function autopilotWrite(drive: Drive, cruiseKmh: number): DriveInput {
  autopilotInput(drive.state, autoInput, cruiseKmh);
  return autoInput;
}

/** 推进 seconds 秒，每步前调用 set(input) 写输入；返回耗时 */
function run(drive: Drive, seconds: number, set: (input: DriveInput) => void): void {
  const input = makeInput();
  const steps = Math.round(seconds * HZ);
  for (let i = 0; i < steps; i++) {
    set(input);
    drive.step(DT, input);
  }
}

describe('drive model calibration', () => {
  it('0-100 km/h 在 4.5~6.5s', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    let t = 0;
    let hit = -1;
    for (let i = 0; i < HZ * 15 && hit < 0; i++) {
      drive.step(DT, autopilotWrite(drive, 200));
      t += DT;
      if (drive.state.speed * MS_TO_KMH >= 100) hit = t;
    }
    expect(hit).toBeGreaterThan(4.5);
    expect(hit).toBeLessThan(6.5);
  });

  it('100-0 km/h 制动距离 33~45m', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    // 先加速到 100km/h（车道保持由 AutoPilot 提供）
    let guard = 0;
    while (drive.state.speed * MS_TO_KMH < 100 && guard++ < HZ * 15) {
      drive.step(DT, autopilotWrite(drive, 200));
    }
    expect(drive.state.speed * MS_TO_KMH).toBeGreaterThan(98);

    let distance = 0;
    const input = makeInput();
    for (let i = 0; i < HZ * 20; i++) {
      const before = drive.state.speed;
      input.throttle = 0;
      input.brake = 1;
      drive.step(DT, input);
      const after = drive.state.speed;
      if (before <= 0) break;
      // 梯形积分（制动跨零点那一步会被 stopSpeed 截住）
      distance += Math.max(0, (before + Math.max(0, after)) * 0.5) * DT;
      if (after <= 0.08) break;
    }
    expect(distance).toBeGreaterThan(33);
    expect(distance).toBeLessThan(45);
  });

  it('低速满舵转弯半径 4~6m', () => {
    const drive = new Drive();
    // V88 P0-1/P0-2：护栏碰撞用真实车外缘（railLimit 10.1→9.90 @halfWidth 1.20）+贴墙钳停。
    // 车满舵绕圈横向漂移 ~10m（绕圈直径），从中心线漂到护栏并持续顶墙是正确碰撞物理（车头
    // 朝墙横摆）⇒ 原「起点绕圈 6s 后测 2s」会 ~3.5s 撞护栏被钳停。改直道（STRAIGHT_S，无弯道
    // 干扰）+ 达标后立即测 1.2s（车 lat 漂到 ~5.9 < 9.90 判定，不触护栏）；标定契约 4-6m 不变
    // （radius≈5.57，maxYawRate 0.9 钳制 = v/ω = 5/0.9）。
    drive.teleportTo(STRAIGHT_S);
    const target = 18 / MS_TO_KMH; // 18km/h ⇒ 收窄表下沿，满舵 34°
    // 先达到目标速度（车 t≈1.0s 达标）
    run(drive, 1.0, (input) => {
      input.steer = 1;
      input.throttle = drive.state.speed < target ? 1 : 0;
      input.brake = drive.state.speed > target + 0.4 ? 0.4 : 0;
    });
    // 稳态窗口：保持速度 + 满舵，量 (路程 / 航向变化)
    const s0 = drive.state.heading;
    let path = 0;
    const input = makeInput();
    const steps = HZ * 1.2;
    for (let i = 0; i < steps; i++) {
      input.steer = 1;
      input.throttle = drive.state.speed < target ? 0.5 : 0;
      input.brake = drive.state.speed > target + 0.3 ? 0.3 : 0;
      const before = drive.state.speed;
      drive.step(DT, input);
      path += Math.abs(0.5 * (before + drive.state.speed)) * DT;
    }
    let dh = drive.state.heading - s0;
    // 正确的 2π 取模（JS 的 % 保留符号，直接写 ((x+π)%2π)−π 在 |x|>π 时会错）
    dh = (((dh + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    const radius = path / Math.abs(dh);
    expect(radius).toBeGreaterThan(4);
    expect(radius).toBeLessThan(6);
  });

  it('高速满舵 yawRate 被 gripLat/max(v,5.5) 钳住（放转角不会瞬转）', () => {
    const drive = new Drive();
    drive.teleportTo(STRAIGHT_S);
    // 用车道保持加速到 120km/h 以上（直道，不会被护栏耗散）
    let guard = 0;
    while (drive.state.speed * MS_TO_KMH < 120 && guard++ < HZ * 20) {
      drive.step(DT, autopilotWrite(drive, 200));
    }
    expect(drive.state.speed * MS_TO_KMH).toBeGreaterThan(115);

    const gripLat = DRIVE_MODEL.tyreMu * GRAVITY;
    const input = makeInput();
    let maxYaw = 0;
    let worstOver = 0;
    for (let i = 0; i < HZ * 2; i++) {
      input.steer = 1;
      input.throttle = 0;
      drive.step(DT, input);
      const v = Math.abs(drive.state.speed);
      const cap = Math.min(DRIVE_MODEL.maxYawRate, gripLat / Math.max(v, DRIVE_MODEL.refSpeedMs));
      maxYaw = Math.max(maxYaw, Math.abs(drive.state.yawRate));
      worstOver = Math.max(worstOver, Math.abs(drive.state.yawRate) - cap);
    }
    expect(maxYaw).toBeGreaterThan(0.05); // 确实在转，不是没响应
    // 容许单步 2% 的阻尼过冲（yawRate 是 damp 逼近 target，target 本身已被钳）
    expect(worstOver).toBeLessThan(Math.max(0.01, maxYaw * 0.02));
  });

  it('全油门满舵乱开也不会穿护栏（|lateral| ≤ 12.8，现代弯 railLimit 12.0）', () => {
    const drive = new Drive();
    drive.resetToStart();
    let maxLat = 0;
    run(drive, 25, (input) => {
      input.throttle = 1;
      input.steer = Math.sin(drive.state.s * 0.02) > 0 ? 1 : -1;
      maxLat = Math.max(maxLat, Math.abs(drive.state.lateral));
    });
    expect(maxLat).toBeLessThanOrEqual(12.8);
  });

  it('R 复位后 lateral ≈ 0 且速度归零', () => {
    const drive = new Drive();
    drive.resetToStart();
    run(drive, 8, (input) => {
      input.throttle = 1;
      input.steer = 0.6;
    });
    expect(Math.abs(drive.state.lateral)).toBeGreaterThan(0.5);
    drive.resetToTrack();
    expect(Math.abs(drive.state.lateral)).toBeLessThan(1e-6);
    expect(drive.state.speed).toBe(0);
  });

  it('R7 每车物理（V56）：模型分化 + 0-100 快于 V800', () => {
    // 模型分化：R7 更轻 / 更高功率 / 更短轴距 / 更高附着；轨道属性继承 V800
    const r7 = getDriveModel('r7');
    expect(r7).not.toBe(DRIVE_MODEL);
    expect(r7.massKg).toBeLessThan(DRIVE_MODEL.massKg);
    expect(r7.powerW).toBeGreaterThan(DRIVE_MODEL.powerW);
    expect(r7.wheelbaseM).toBeLessThan(DRIVE_MODEL.wheelbaseM);
    expect(r7.tyreMu).toBeGreaterThan(DRIVE_MODEL.tyreMu);
    expect(r7.railLimit).toBe(DRIVE_MODEL.railLimit);
    expect(r7.shoulderGrip).toBe(DRIVE_MODEL.shoulderGrip);
    expect(r7.startOffsetM).toBe(DRIVE_MODEL.startOffsetM);
    expect(getDriveModel('v800')).toBe(DRIVE_MODEL);
    expect(getDriveModel('')).toBe(DRIVE_MODEL);

    // 性能：R7 0-100 明显快于 V800（轻 + 功率），两车同赛道同直道对比
    const driveV = new Drive();
    const driveR = new Drive(getDriveModel('r7'));
    driveV.teleportTo(STRAIGHT_S);
    driveR.teleportTo(STRAIGHT_S);
    const zeroTo = (drive: Drive): number => {
      let t = 0;
      for (let i = 0; i < HZ * 12; i++) {
        drive.step(DT, autopilotWrite(drive, 200));
        t += DT;
        if (drive.state.speed * MS_TO_KMH >= 100) return t;
      }
      return Infinity;
    };
    const tV = zeroTo(driveV);
    const tR = zeroTo(driveR);
    expect(tV).toBeGreaterThan(4.5);
    expect(tV).toBeLessThan(6.5);
    expect(tR).toBeLessThan(tV - 0.5); // 轻 45% + 功率 + 低风阻 ⇒ 至少快 0.5s
  });

  it('R7 满舵乱开也不穿护栏且无 NaN（V56，轻/高功/高附着稳定性）', () => {
    const drive = new Drive(getDriveModel('r7'));
    drive.resetToStart();
    let maxLat = 0;
    run(drive, 25, (input) => {
      input.throttle = 1;
      input.steer = Math.sin(drive.state.s * 0.02) > 0 ? 1 : -1;
      maxLat = Math.max(maxLat, Math.abs(drive.state.lateral));
    });
    expect(maxLat).toBeLessThanOrEqual(12.8);
    expect(Number.isFinite(drive.state.x)).toBe(true);
    expect(Number.isFinite(drive.state.y)).toBe(true);
    expect(Number.isFinite(drive.state.speed)).toBe(true);
  });

  it('AC 载荷转移耦合（V57）：刹车入弯甩尾(oversteer)——yaw 升', () => {
    // 在直道加速到 90km/h 后进入持续全舵（>40km/h 渐入区上沿，耦合生效），
    // 在 [80,88]km/h 速度窗内量稳态 |yawRate|（同速度区间排除暂态）。
    // AC 拟真核心：制动入弯前轴加载/后轴卸载 ⇒ 后轴先饱和 ⇒ 甩尾（更多 yaw）。
    // understeer（油门推头）方向由同一 loadBal 对称性保证（axN 反号 ⇒ cap 反方向），
    // 但全锁时 driveAvail≈0（摩擦圆无纵向余量）油门难以改变 axN —— 故只 pin 甩尾侧。
    const yawUnder = (mode: 'brake' | 'coast'): number => {
      const drive = new Drive();
      drive.teleportTo(STRAIGHT_S);
      let guard = 0;
      while (drive.state.speed * MS_TO_KMH < 90 && guard++ < HZ * 20) {
        drive.step(DT, autopilotWrite(drive, 200));
      }
      const input = makeInput();
      input.steer = 1;
      if (mode === 'brake') {
        input.throttle = 0;
        input.brake = 0.4;
      } else {
        input.throttle = 0;
        input.brake = 0;
      }
      let sum = 0;
      let n = 0;
      for (let i = 0; i < HZ * 6; i++) {
        drive.step(DT, input);
        const v = drive.state.speed * MS_TO_KMH;
        if (v >= 80 && v <= 88) {
          sum += Math.abs(drive.state.yawRate);
          n++;
        }
      }
      return n > 0 ? sum / n : NaN;
    };
    const yBrake = yawUnder('brake');
    const yCoast = yawUnder('coast');
    expect(Number.isFinite(yBrake) && Number.isFinite(yCoast)).toBe(true);
    // 调试实测 brake≈0.3825 / coast≈0.3683（+3.9%）；容差 1% 防采样噪声误报。
    // 耦合幅值 loadBalanceGain 0.10·|axN|（此处 |axN|≈0.33）⇒ 理论 +3.3%，实测吻合。
    expect(yBrake).toBeGreaterThan(yCoast * 1.01);
  });

  it('V59 AC 轮胎力椭圆（grip circle）：横向抓地因子沿纵向使用单调下滑且单轴回归', () => {
    // 椭圆因子 = 1 - gain·(1 - sqrt(max(0.16, 1-axNorm²)))
    const g = DRIVE_MODEL.gripEllipseGain;
    // ① 单轴基线：axNorm=0（纯横向/直线稳态）→ 因子恒 1（转弯半径/直线制动不受影响）
    expect(gripEllipseFactor(0, g)).toBeCloseTo(1, 6);
    // ② 全纵：axNorm=1 → 1 - gain·0.6（gain=0.3 ⇒ 0.82，横向降 ~18%，不锁死）
    expect(gripEllipseFactor(1, g)).toBeCloseTo(1 - g * 0.6, 6);
    expect(gripEllipseFactor(1, g)).toBeGreaterThan(0.5);
    // ③ 单调递减：axNorm 越大横向抓地越低（联合工况沿椭圆下滑）
    expect(gripEllipseFactor(0.2, g)).toBeGreaterThan(gripEllipseFactor(0.5, g));
    expect(gripEllipseFactor(0.5, g)).toBeGreaterThan(gripEllipseFactor(0.9, g));
    // ④ 部分制动 axN≈0.33（V57 测试点）：椭圆削 ~1.7%，**弱于 V57 +3.3% 过转信号** ⇒
    //    V57「制动入弯甩尾」回归仍过转（yBrake>yCoast 断言由上一用例独立覆盖）
    const f033 = gripEllipseFactor(0.33, g);
    expect(f033).toBeGreaterThan(0.97); // 削 < 3%（V57 过转 +3.3% 仍主导）
    expect(f033).toBeLessThan(1); // 椭圆确实在联合工况生效（非恒 1）
    // ⑤ gain 敏感：gain=0 时恒 1（无椭圆），gain 越大降得越深
    expect(gripEllipseFactor(0.8, 0)).toBeCloseTo(1, 6);
    expect(gripEllipseFactor(0.8, 0.5)).toBeLessThan(gripEllipseFactor(0.8, 0.2));
  });
});
