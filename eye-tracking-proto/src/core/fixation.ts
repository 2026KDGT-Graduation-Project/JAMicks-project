// 注視（フィクセーション）の検出。I-DT 法：
// 直近の視線点が小さな範囲（maxDispersionPx）に minDurationMs 以上まとまっていれば注視とみなす。
// 視線が跳んでいる最中（サッカード）は null を返す。
import type { Point } from "./regression";

export const createFixationDetector = ({ maxDispersionPx, minDurationMs }: { maxDispersionPx: number; minDurationMs: number }) => {
  let win: { p: Point; t: number }[] = [];

  const dispersion = (pts: { p: Point }[]) => {
    const xs = pts.map((q) => q.p.x);
    const ys = pts.map((q) => q.p.y);
    return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
  };

  const push = (p: Point, t: number): Point | null => {
    const next = [...win, { p, t }].filter((q) => q.t >= t - 1000);
    win = dispersion(next) > maxDispersionPx ? [{ p, t }] : next;
    if (t - win[0].t < minDurationMs) return null;
    return {
      x: win.reduce((s, q) => s + q.p.x, 0) / win.length,
      y: win.reduce((s, q) => s + q.p.y, 0) / win.length,
    };
  };

  return { push, reset: () => (win = []) };
};
