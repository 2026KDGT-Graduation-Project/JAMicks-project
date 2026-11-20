import type { Point } from "./regression";
import type { CalibrationQuality } from "./summary";

/** 学習用の13点（画面比率）：3×3 の9点（左上から行ごと）＋内側の4点 */
export const calibrationPoints = (margin = 0.08): Point[] => {
  const s = [margin, 0.5, 1 - margin];
  const grid = s.flatMap((y) => s.map((x) => ({ x, y })));
  const inner = [0.29, 0.71].flatMap((y) => [0.29, 0.71].map((x) => ({ x, y })));
  return [...grid, ...inner];
};

/** 確認用の5点（学習用の点のあいだ）。最後の1点は画面下の精度を見るため */
export const validationPoints = (): Point[] => [
  { x: 0.5, y: 0.29 },
  { x: 0.29, y: 0.5 },
  { x: 0.71, y: 0.5 },
  { x: 0.5, y: 0.71 },
  { x: 0.29, y: 0.88 },
];

/** 平均誤差（画面の対角線に対する比率）から精度を判定 */
export const qualityFromError = (errorRatio: number): CalibrationQuality =>
  errorRatio <= 0.07 ? "good" : errorRatio <= 0.12 ? "fair" : "poor";
