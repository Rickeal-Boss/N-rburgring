import { it, expect } from 'vitest';
import { getTrack } from '../src/track/nordschleife';
import { autopilotInput } from '../src/core/AutoPilot';
import { Drive, IDLE_INPUT, type DriveInput } from '../src/core/Drive';

// 永久回归：closestS 连续（无 4m 量化台阶）—— 沿中心线 0.1m 步进，返回 s 须连续
it('closestS continuous (no 4m quantization)', () => {
  const track = getTrack();
  let maxJ = 0, maxJAt = 0;
  for (const start of [300, 4700, 9800, 16000]) {
    let prev = track.at(start);
    for (let d = start; d <= start + 120; d += 0.1) {
      const f = track.at(d);
      const s = track.closestS(f.center.x, f.center.z);
      const jump = Math.abs(s - prev);
      if (jump > maxJ) { maxJ = jump; maxJAt = d; }
      prev = s;
    }
  }
  // 0.1m 步进下，连续 s 的最大单步差应远小于 4m（弦上 ≈ 0.1m）
  expect(maxJ).toBeLessThan(0.5);
  console.log(`R: closestS maxJump=${maxJ.toFixed(4)}m@${maxJAt.toFixed(1)} (<0.5m 即连续)`);
});

// 永久回归：crest 穿透时真实 vy 不再被 Δy/dt 伪速钉住（峰值应≈坡度×车速量级，非 40+）
it('crest drive: no spurious vy spike, smooth y', { timeout: 240_000 }, () => {
  const L = getTrack().length;
  const drive = new Drive();
  drive.resetToStart();
  const d = drive as unknown as { vy: number; airborne: boolean };
  const input: DriveInput = { ...IDLE_INPUT };
  let prevS = drive.state.s, prog = 0;
  let maxVy = 0, maxDyStep = 0, airFrames = 0, prevY = 0, first = true;
  for (let i = 0; i < 120 * 60 * 40; i++) {
    autopilotInput(drive.state, input, 60);
    drive.step(1 / 120, input);
    let ds = drive.state.s - prevS;
    if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
    prog += ds; prevS = drive.state.s;
    if (prog >= 4700 && prog <= 5200) {
      if (!first) maxDyStep = Math.max(maxDyStep, Math.abs(drive.state.y - prevY));
      prevY = drive.state.y; first = false;
      maxVy = Math.max(maxVy, Math.abs(d.vy));
      if (d.airborne) airFrames++;
    }
    if (prog > 5200) break;
  }
  // 连续 s 后：60km/h(16.7m/s)@8.6% 坡 → vy ≈ 1.4m/s 量级；单步 Δy ≈ 0.012m
  expect(maxVy).toBeLessThan(5);
  expect(maxDyStep).toBeLessThan(0.05);
  console.log(`R: crest vyMax=${maxVy.toFixed(2)}m/s (须<5)  yStepMax=${maxDyStep.toFixed(4)}m (须<0.05)  airborne=${airFrames}`);
});
