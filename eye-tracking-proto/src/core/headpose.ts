// MediaPipe の facialTransformationMatrixes（4x4・列優先・単位cm）から頭の姿勢を取り出す

export type HeadPose = { yaw: number; pitch: number; roll: number; tx: number; ty: number; tz: number };

export const headPoseFromMatrix = (m: ArrayLike<number>): HeadPose => {
  const R = (i: number, j: number) => m[j * 4 + i];
  return {
    yaw: Math.asin(Math.max(-1, Math.min(1, -R(2, 0)))), // 左右の首振り
    pitch: Math.atan2(R(2, 1), R(2, 2)), // うなずき
    roll: Math.atan2(R(1, 0), R(0, 0)), // 首かしげ
    tx: m[12],
    ty: m[13],
    tz: m[14],
  };
};
