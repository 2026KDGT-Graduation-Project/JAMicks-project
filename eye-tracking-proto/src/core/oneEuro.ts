// One Euro フィルター（Casiez et al. 2012）。
// 動きが小さいときは強くならしてブレを消し、大きく動いたときはすぐ追いつく。
import type { Point } from "./regression";

type Opts = { minCutoff?: number; beta?: number; dCutoff?: number };

const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff) / dt);

const createOneEuro = ({ minCutoff = 1, beta = 0.01, dCutoff = 1 }: Opts = {}) => {
  let x: number | null = null;
  let dx = 0;
  let last = 0;
  return (value: number, tMs: number) => {
    if (x === null) {
      x = value;
      last = tMs;
      return value;
    }
    const dt = Math.max(1e-3, (tMs - last) / 1000);
    last = tMs;
    const rawDx = (value - x) / dt;
    dx += alpha(dCutoff, dt) * (rawDx - dx);
    const cutoff = minCutoff + beta * Math.abs(dx);
    x += alpha(cutoff, dt) * (value - x);
    return x;
  };
};

export const createOneEuro2D = (opts: Opts = {}) => {
  const fx = createOneEuro(opts);
  const fy = createOneEuro(opts);
  return (p: Point, tMs: number): Point => ({ x: fx(p.x, tMs), y: fy(p.y, tMs) });
};
