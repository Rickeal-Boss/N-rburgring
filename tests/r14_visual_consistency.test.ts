/**
 * r14_visual_consistency.test.ts —— R14「极端工况视觉—物理贴合与表面尺度一致性」回归护栏。
 *
 * 覆盖：
 *  ① wheelSuspensionLocal 默认参数逐位回退 R158 水平基态；
 *  ② 纯路面跟随时轮心 pivot == basePos（轮子正落轮拱，不再脱拱/埋地）；
 *  ③ 混合工况 R_body·pivot == R_road·basePos（完整四元数 x/y/z 补偿，非只补 y）；
 *  ④ 源码级：护栏梁 4 条 strip UV 半幅映射 + 砾石 UV 物理横向尺度。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { wheelSuspensionLocal } from '../src/model/wheelSuspension';
import { Drive, IDLE_INPUT } from '../src/core/Drive';
import { getTrack } from '../src/track/nordschleife';
import { surfaceHeight } from '../src/track/surface';
import { MS_TO_KMH } from '../src/config/physics';

const TRACK_SRC = readFileSync(new URL('../src/render/Track.ts', import.meta.url), 'utf8');
/** V800 前左轮心（model 系） */
const FL = [0.855, 0.382, 1.333] as const;

describe('R14 · 轮心参考基态随路面走（簧下轮不脱拱/不埋地）', () => {
  it('R158 水平基态：默认 surfTilt/chordPitch=0 逐位回退', () => {
    const loc = wheelSuspensionLocal(0.12, -0.05, FL);
    expect(loc.x).toBeCloseTo(0.9024997906919094, 12);
    expect(loc.y).toBeCloseTo(0.3425681221987637, 12);
    expect(loc.z).toBeCloseTo(1.3122420544450915, 12);
  });

  it('纯路面跟随（roll=surfTilt, pitch=chordPitch）：四轮 pivot 精确等于 basePos', () => {
    const bases: ReadonlyArray<readonly [number, number, number]> = [
      [0.855, 0.382, 1.333],
      [-0.855, 0.382, 1.333],
      [0.855, 0.382, -1.333],
      [-0.855, 0.382, -1.333]
    ];
    for (const [surfTilt, chordPitch] of [
      [0.358, 0.04],
      [-0.358, -0.06],
      [0.0, 0.12],
      [0.16, 0.0]
    ] as ReadonlyArray<readonly [number, number]>) {
      for (const b of bases) {
        const loc = wheelSuspensionLocal(surfTilt, chordPitch, b, surfTilt, chordPitch);
        expect(loc.x).toBeCloseTo(b[0], 12);
        expect(loc.y).toBeCloseTo(b[1], 12);
        expect(loc.z).toBeCloseTo(b[2], 12);
      }
    }
  });

  it('混合工况：R_body·pivot == R_road·basePos（误差 <1e−12，四元数全补偿）', () => {
    const roll = 0.20;
    const pitch = -0.06;
    const surfTilt = 0.358;
    const chordPitch = 0.04;
    const qBody = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, Math.PI, roll, 'XYZ'));
    const qRoad = new THREE.Quaternion().setFromEuler(new THREE.Euler(chordPitch, Math.PI, surfTilt, 'XYZ'));
    const loc = wheelSuspensionLocal(roll, pitch, FL, surfTilt, chordPitch);
    const worldPivot = new THREE.Vector3(loc.x, loc.y, loc.z).applyQuaternion(qBody);
    const worldRoad = new THREE.Vector3(...FL).applyQuaternion(qRoad);
    expect(worldPivot.distanceTo(worldRoad)).toBeLessThan(1e-12);
    // 与 R158 水平基态相差显著 ⇒ 确认旧式会把轮心拉离路面基态（脱拱真因）
    const oldLoc = wheelSuspensionLocal(roll, pitch, FL);
    const oldWorld = new THREE.Vector3(oldLoc.x, oldLoc.y, oldLoc.z).applyQuaternion(qBody);
    expect(oldWorld.distanceTo(worldRoad)).toBeGreaterThan(0.3);
  });

  it('极端工况真实世界链（root·body·pivot）：四轮平均贴地误差 ≤0.06m 且优于 R158', () => {
    // 产品真实 model 系 basePos（wheelSuspension.ts:11 + V800Adapter.ts:2449）
    const bases: ReadonlyArray<readonly [number, number, number]> = [
      [0.855, 0.382, 1.333],
      [-0.855, 0.382, 1.333],
      [0.855, 0.382, -1.333],
      [-0.855, 0.382, -1.333]
    ];
    const R = 0.4123;
    const meanGap = (
      roll: number,
      pitch: number,
      st: { x: number; y: number; z: number; heading: number },
      sr: number,
      sp: number
    ): number => {
      const qWorld = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), st.heading + Math.PI)
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, Math.PI, roll, 'XYZ')));
      let sum = 0;
      for (const b of bases) {
        const loc = wheelSuspensionLocal(roll, pitch, b, sr, sp);
        const v = new THREE.Vector3(loc.x, loc.y, loc.z).applyQuaternion(qWorld);
        const wx = st.x + v.x;
        const wz = st.z + v.z;
        const cs = getTrack().closestS(wx, wz);
        const cf = getTrack().at(cs);
        const cx = cf.center.x, cz = cf.center.z, rx = cf.right.x, rz = cf.right.z;
        const wl = ((wx - cx) * rx + (wz - cz) * rz) / (rx * rx + rz * rz || 1);
        sum += Math.abs((st.y + v.y - R) - surfaceHeight(cs, wl));
      }
      return sum / 4;
    };
    const cases: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
      // [s, lat, kmh, steer, sec, throttle, brake]
      [18100, 9.3, 100, 0, 1.0, 0.3, 0],
      [18100, 10.1, 130, 0, 1.0, 0.3, 0],
      [2050, 0, 180, 0, 2.5, 1, 0],
      [6745, 0, 200, 0, 1.2, 0, 1]
    ];
    for (const [s, lat, kmh, steer, sec, th, br] of cases) {
      const d = new Drive();
      d.teleportTo(s);
      // 铁律：先拷贝 at() 标量再调用其它 track 查询
      const f = getTrack().at(s);
      const cx = f.center.x, cz = f.center.z, rx = f.right.x, rz = f.right.z, tx = f.tangent.x, tz = f.tangent.z;
      d.state.x = cx + rx * lat;
      d.state.z = cz + rz * lat;
      d.state.heading = Math.atan2(tx, tz);
      d.state.lateral = lat;
      d.state.speed = kmh / MS_TO_KMH;
      let pose: [number, number, number, number] = [0, 0, 0, 0];
      d.onBodyPose = (roll, pitch, surfTilt = 0, chordPitch = 0) => {
        pose = [roll, pitch, surfTilt, chordPitch];
      };
      for (let i = 0; i < Math.round(sec * 120); i++) {
        d.step(1 / 120, { ...IDLE_INPUT, steer, throttle: th, brake: br, handbrake: false });
      }
      const [roll, pitch, surfTilt, chordPitch] = pose;
      const g14 = meanGap(roll, pitch, d.state, surfTilt, chordPitch);
      const g158 = meanGap(roll, pitch, d.state, 0, 0);
      expect(g14).toBeLessThanOrEqual(0.06);
      expect(g14).toBeLessThan(g158);
    }
  });

  it('源码级：Drive.onBodyPose / Game 透传 / V800Adapter 四参接口一致', () => {
    const driveSrc = readFileSync(new URL('../src/core/Drive.ts', import.meta.url), 'utf8');
    const gameSrc = readFileSync(new URL('../src/core/Game.ts', import.meta.url), 'utf8');
    const adapterSrc = readFileSync(new URL('../src/model/V800Adapter.ts', import.meta.url), 'utf8');
    expect(driveSrc).toMatch(/this\.onBodyPose\?\.\(st\.roll, st\.pitch, surfTilt, roadChordPitch\)/);
    expect(gameSrc.match(/applyWheelSuspension\?\.\(roll, pitch, surfTilt, chordPitch\)/g)?.length).toBe(2);
    expect(adapterSrc).toMatch(/w\.pivot\.rotation\.z = -\(roll - surfTilt\)/);
    expect(adapterSrc).toMatch(/w\.pivot\.rotation\.x = -\(pitch - chordPitch\)/);
    expect(adapterSrc).toMatch(/wheelSuspensionLocal\(roll, pitch, w\.basePos, surfTilt, chordPitch\)/);
  });
});

describe('R14 · 护栏与砾石 UV 物理尺度一致性（0 tri / 0 DC）', () => {
  it('护栏 4 条 strip：下两带 u 0→0.5、上两带 0.5→1（单行螺栓孔/底缘泥带）', () => {
    const beam = TRACK_SRC.slice(
      TRACK_SRC.indexOf('const beamChunkR = ribbonChunkRings(4);'),
      TRACK_SRC.indexOf('addRibbonChunkMeshes(this.group, beamChunks, beamMat')
    );
    expect(beam).toMatch(/strip\(-11\.2, 0\.43, -11\.2, 0\.63, 0, 0\.5\)/);
    expect(beam).toMatch(/strip\(11\.2, 0\.43, 11\.2, 0\.63, 0, 0\.5\)/);
    expect(beam).toMatch(/strip\(-11\.2, 0\.63, -11\.2, 0\.83, 0\.5, 1\)/);
    expect(beam).toMatch(/strip\(11\.2, 0\.63, 11\.2, 0\.83, 0\.5, 1\)/);
    // 0.40m 梁整幅 0..1 ⇒ 每条 strip 0.20m 占 0.5 幅
    expect((beam.match(/, 0, 0\.5\)|, 0\.5, 1\)/g) || []).length).toBe(4);
  });

  it('砾石 UV：u=(|lat|−GRAVEL_INNER)/4 与 v=s/4 同为 256px/4m=64px/m 等比', () => {
    const start = TRACK_SRC.indexOf('private buildGravelRunoff(');
    const fn = TRACK_SRC.slice(start, TRACK_SRC.indexOf('this.group.add(mesh);', start));
    expect(fn).toMatch(/uvArr\.push\(\(al - GRAVEL_INNER\) \/ 4, si \/ 4\)/);
    expect(TRACK_SRC).toMatch(/const GRAVEL_INNER = 8\.45;/);
    // 横向等比核算：2 列段 8.45→11.1 与 3 列段 8.45→11.6→13.5 均 64px/m，无 1.6× 拉伸
    // （R16 · GRAVEL_INNER 8.6→8.45：消除 kerb 外 0.2m 亮土条，等比性质不变）
    const pxPerM = 256 / 4;
    for (const [a, b] of [
      [8.45, 11.1],
      [8.45, 11.6],
      [11.6, 13.5]
    ] as ReadonlyArray<readonly [number, number]>) {
      const duPx = ((b - 8.45) / 4 - (a - 8.45) / 4) * 256;
      expect(duPx / (b - a)).toBeCloseTo(pxPerM, 9);
    }
  });
});
