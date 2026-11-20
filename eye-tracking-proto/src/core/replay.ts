// 結果画面で「どう目が動いたか」を再生するための記録。
// 座標はページに対する比率（0〜1）。このブラウザのメモリにだけ置き、送信用JSONには入れない。
import type { Point } from "./regression";

export type TracePoint = { t: number; p: Point | null };

/** minIntervalMs ごとに1点だけ残す */
export const createTraceRecorder = (minIntervalMs = 33) => {
  const trace: TracePoint[] = [];
  return {
    push: (t: number, p: Point | null) => {
      const last = trace[trace.length - 1];
      if (last && t - last.t < minIntervalMs) return;
      trace.push({ t, p });
    },
    get: () => trace,
  };
};

/** 時刻 t の位置（前後の点から直線で補間）。顔が取れていなかった区間や範囲外は null */
export const positionAt = (trace: TracePoint[], t: number): Point | null => {
  if (!trace.length || t < trace[0].t || t > trace[trace.length - 1].t) return null;
  const i = trace.findIndex((q) => q.t >= t);
  const b = trace[i];
  if (b.t === t) return b.p;
  const a = trace[i - 1];
  if (!a.p || !b.p) return null;
  const k = (t - a.t) / (b.t - a.t);
  return { x: a.p.x + (b.p.x - a.p.x) * k, y: a.p.y + (b.p.y - a.p.y) * k };
};

/** 時刻 t までの直近 windowMs の点（軌跡の尾を描く用） */
export const trailWindow = (trace: TracePoint[], t: number, windowMs: number) =>
  trace.filter((q) => q.t <= t && q.t >= t - windowMs);
