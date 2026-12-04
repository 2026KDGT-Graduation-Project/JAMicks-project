// 1. 目が点より遅れる時間（人によって違う）を、動く点のデータから自動で合わせる。
// 遅れを何通りか試し、「その遅れで点の位置をずらしたとき、目の動きと一番よく合う」ものを選ぶ。
import type { EyeMode } from "./features";
import type { createPursuit } from "./pursuit";
import { predictGaze, trainGazeModel, type GazeSample } from "./regression";

export type PursuitFrame = { t: number; all: Record<EyeMode, number[]>; usable: EyeMode[]; raw?: GazeSample["raw"] };
type Pursuit = ReturnType<typeof createPursuit>;
type Screen = { w: number; h: number };

// 0ms や 250ms のような極端な値に張り付かないよう、ふつうの範囲（50〜200ms）に絞る
export const LAGS = [50, 100, 150, 200];

/**
 * 遅れ lagMs のぶん、点の位置を前にずらして学習データにする。
 * map：画面の座標を、学習に使う座標（スマホ本体の縦向き座標）に直す関数（省略時はそのまま）
 */
export const buildPursuitSamples = (
  stream: PursuitFrame[],
  P: Pursuit,
  lagMs: number,
  screen: Screen,
  mode: EyeMode,
  map: (p: { x: number; y: number }) => { x: number; y: number } = (p) => p,
): GazeSample[] =>
  stream
    .filter((fr) => P.usable(fr.t - lagMs) && fr.usable.includes(mode))
    .map((fr) => {
      const q = P.at(fr.t - lagMs);
      return { features: fr.all[mode], target: map({ x: q.x * screen.w, y: q.y * screen.h }), group: P.groupAt(fr.t - lagMs), raw: fr.raw };
    });

export const estimateLag = (stream: PursuitFrame[], P: Pursuit, screen: Screen, mode: EyeMode, lags = LAGS) => {
  let best = { lag: 100, err: Infinity };
  for (const lag of lags) {
    const s = buildPursuitSamples(stream, P, lag, screen, mode);
    if (s.length < 50) continue;
    const m = trainGazeModel(s, 1);
    const err = s.reduce((a, x) => {
      const p = predictGaze(m, x.features);
      return a + Math.hypot(p.x - x.target.x, p.y - x.target.y);
    }, 0) / s.length;
    if (err < best.err) best = { lag, err };
  }
  return best.lag;
};
