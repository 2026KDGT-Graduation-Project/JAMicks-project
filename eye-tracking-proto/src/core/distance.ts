// カメラから顔までの距離（cm）。
// MediaPipe の facialTransformationMatrixes の平行移動 z（単位cm、カメラの前方がマイナス）を使う。
// カメラの画角を仮定した推定なので ±2割ほどの誤差がある。

export type DistanceRange = { min: number; max: number };

/** PC（画面から少し離れて座る）とスマホ（手に持つ）で目安を変える */
export const rangeFor = (device: "phone" | "desktop"): DistanceRange =>
  device === "phone" ? { min: 25, max: 45 } : { min: 40, max: 65 };

export const DISTANCE_RANGE = rangeFor("desktop");

export const distanceCmFromMatrix = (m: ArrayLike<number>) => Math.abs(m[14]);

export type DistanceAdvice = { level: "ok" | "far" | "near"; cm: number; message: string };

export const distanceAdvice = (cm: number | null, range: DistanceRange = DISTANCE_RANGE): DistanceAdvice | null => {
  if (cm === null || !Number.isFinite(cm)) return null;
  const { min, max } = range;
  const d = Math.round(cm);
  if (cm > max) return { level: "far", cm, message: `約${d}cm：もう少し近づいてください（目安 ${min}〜${max}cm）` };
  if (cm < min) return { level: "near", cm, message: `約${d}cm：少し離れてください（目安 ${min}〜${max}cm）` };
  return { level: "ok", cm, message: `約${d}cm：ちょうどいい距離です` };
};
