// 視線の軌跡（追いかける線）。直近 ms ミリ秒だけ残し、古いほど薄くする。
// Mac のモニターのページにもそのまま埋め込むので、この関数の外のものは使わない
export type TrailPoint = { x: number; y: number; a: number };

export function createTrail(ms: number) {
  let pts: ({ x: number; y: number; t: number } | { gap: true; t: number })[] = [];
  return {
    /** 視線が取れないとき（まばたきなど）は null を渡すと、そこで線が切れる */
    push(p: { x: number; y: number } | null, t: number) {
      pts.push(p ? { x: p.x, y: p.y, t } : { gap: true, t });
    },
    segments(now: number): TrailPoint[][] {
      pts = pts.filter((p) => now - p.t <= ms);
      const out: TrailPoint[][] = [];
      let cur: TrailPoint[] = [];
      for (const p of pts) {
        if ("gap" in p) {
          if (cur.length) out.push(cur);
          cur = [];
        } else cur.push({ x: p.x, y: p.y, a: Math.max(0, Math.min(1, 1 - (now - p.t) / ms)) });
      }
      if (cur.length) out.push(cur);
      return out;
    },
    clear() {
      pts = [];
    },
  };
}
