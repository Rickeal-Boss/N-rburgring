import * as THREE from 'three';

/**
 * R158 · 簧下轮跳位置补偿；R14 · 参考基态由「世界水平」升级为「路面贴地基态」。
 * 纯 THREE 计算，无 window/DOM 依赖，可 node 单测。
 *
 * 背景（R14 实测）：`st.roll/st.pitch` 已含 `surfTilt`（横坡+路缘侧倾）与 `chordPitchFor`
 * （前后鼻尾路面弦俯仰），即车身**本来就随路面倾斜**；旧式 R_yaw=Euler(0,π,0) 把轮心拉回
 * 水平面，等于反向抵消路面倾斜 ⇒ 横坡/压缘/重刹时轮子相对轮拱脱出、悬空或埋地：
 *   side s18100/lat10.1 前 +0.134/+0.261、后 −0.238/−0.141m；
 *   side s11957 Karussell 内板前 +0.616/+0.686、后 −0.376/−0.414m；
 *   chase s6745 200km/h 满刹前 +0.174/+0.245、后 −0.149/−0.236m（轮半径 0.4123m）。
 *
 * 新目标：只补偿**车身相对路面的动态悬挂分量**（侧倾加速/制动俯仰/振动/落地余韵），
 * 让轮心随路面基态走。解 pivot.position = R_body⁻¹ · R_road · basePos：
 *   · R_body = Euler(pitch, π, roll)（车身当前姿态，含侧倾/俯仰/基准偏航）；
 *   · R_road = Euler(chordPitch, π, surfTilt)（路面贴地基态：车长弦俯仰 + 轮迹横坡）；
 *   · basePos = 轮心初始局部位置（构造记录，model 系，如 wheel-fl=(0.855,0.382,1.333)）。
 * 验证：st.roll=surfTilt 且 st.pitch=chordPitch（纯路面跟随）⇒ qA·qB=I ⇒ pivot=basePos
 * （轮子正落轮拱）；动态分量非零时按完整四元数补偿（不能只补 y，会漏 x/z 耦合）。
 * 默认 surfTilt=chordPitch=0 时逐位回退 R158 水平基态，兼容旧调用。
 */
export function wheelSuspensionLocal(
  roll: number,
  pitch: number,
  basePos: readonly [number, number, number],
  surfTilt = 0,
  chordPitch = 0
): { x: number; y: number; z: number } {
  const qA = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(pitch, Math.PI, roll, 'XYZ'))
    .invert();
  const qB = new THREE.Quaternion().setFromEuler(new THREE.Euler(chordPitch, Math.PI, surfTilt, 'XYZ'));
  const v = new THREE.Vector3(basePos[0], basePos[1], basePos[2])
    .applyQuaternion(qB)
    .applyQuaternion(qA);
  return { x: v.x, y: v.y, z: v.z };
}
