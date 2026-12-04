// 使いながらの補正。持ち方が変わると、キャリブレーションのモデルの予測が全体にずれる（平行移動・少しの伸び縮み）。
// 「この瞬間はここを見ていた」とわかるできごと（タップ・動く点・ページの読み始め）を集めて、
// 予測 → 本当の位置 の一次変換を、最近のものほど重く・古いものは消しながら当て直す。
// できごとが少ないうちは平行移動だけ（伸び縮みはデータが広く集まったときだけ動く）。
import type { Point } from "./regression";

export type DriftEvent = { pred: Point; target: Point; t: number; w: number };
type Axis = [number, number, number]; // 出力 = a·x + b·y + c

const solve3 = (M: number[][], v: number[]): number[] | null => {
  const A = M.map((r, i) => [...r, v[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    if (Math.abs(A[p][i]) < 1e-9) return null;
    [A[i], A[p]] = [A[p], A[i]];
    for (let k = 0; k < 3; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      for (let j = i; j < 4; j++) A[k][j] -= f * A[i][j];
    }
  }
  return A.map((r, i) => r[3] / r[i]);
};

export const createDrift = (opts: { halfLifeMs?: number; maxAgeMs?: number; lambda?: number } = {}) => {
  const halfLife = opts.halfLifeMs ?? 60000;
  const maxAge = opts.maxAgeMs ?? 180000;
  const lambda = opts.lambda ?? 5e4; // 伸び縮み・回転を動かしにくくする強さ
  let events: DriftEvent[] = [];
  let cache: { at: number; n: number; ax: Axis; ay: Axis } | null = null;

  const fitAxis = (evs: (DriftEvent & { ew: number })[], out: "x" | "y"): Axis => {
    // 予測の重心を原点にして解く（数値を安定させ、平行移動を伸び縮みと切り離す）
    const sw = evs.reduce((s, e) => s + e.ew, 0);
    const mx = evs.reduce((s, e) => s + e.ew * e.pred.x, 0) / sw;
    const my = evs.reduce((s, e) => s + e.ew * e.pred.y, 0) / sw;
    const prior = out === "x" ? [1, 0] : [0, 1];
    const M = [
      [lambda, 0, 0],
      [0, lambda, 0],
      [0, 0, 0],
    ];
    const v = [lambda * prior[0], lambda * prior[1], 0];
    for (const e of evs) {
      const r = [e.pred.x - mx, e.pred.y - my, 1];
      const t = out === "x" ? e.target.x : e.target.y;
      for (let i = 0; i < 3; i++) {
        v[i] += e.ew * t * r[i];
        for (let j = 0; j < 3; j++) M[i][j] += e.ew * r[i] * r[j];
      }
    }
    const s = solve3(M, v);
    if (!s) return out === "x" ? [1, 0, 0] : [0, 1, 0];
    return [s[0], s[1], s[2] - s[0] * mx - s[1] * my];
  };
  const fit = (evs: (DriftEvent & { ew: number })[]) => ({ ax: fitAxis(evs, "x"), ay: fitAxis(evs, "y") });
  const at = (f: { ax: Axis; ay: Axis }, p: Point): Point => ({
    x: f.ax[0] * p.x + f.ax[1] * p.y + f.ax[2],
    y: f.ay[0] * p.x + f.ay[1] * p.y + f.ay[2],
  });

  const current = (now: number) => {
    if (cache && cache.at === now && cache.n === events.length) return cache;
    events = events.filter((e) => now - e.t <= maxAge);
    const evs = events.map((e) => ({ ...e, ew: e.w * 0.5 ** (Math.max(0, now - e.t) / halfLife) }));
    let f = evs.length ? fit(evs) : null;
    if (f && evs.length >= 3) {
      // 見ないでタップした・よそ見していたものを外して当て直す
      const res = evs.map((e) => Math.hypot(at(f!, e.pred).x - e.target.x, at(f!, e.pred).y - e.target.y));
      const med = [...res].sort((a, b) => a - b)[Math.floor(res.length / 2)];
      const keep = evs.filter((_, i) => res[i] <= Math.max(120, 3 * med));
      if (keep.length && keep.length < evs.length) f = fit(keep);
    }
    cache = { at: now, n: events.length, ...(f ?? { ax: [1, 0, 0] as Axis, ay: [0, 1, 0] as Axis }) };
    return cache;
  };

  return {
    add: (e: DriftEvent) => {
      events.push(e);
      cache = null;
    },
    apply: (p: Point, now: number): Point => (events.length ? at(current(now), p) : p),
    count: (now: number) => events.filter((e) => now - e.t <= maxAge).length,
    clear: () => {
      events = [];
      cache = null;
    },
  };
};

/** ページの切り替わりに出す動く点。画面の端近くを1周する楕円（上の真ん中から時計回り） */
export const miniPursuitAt = (t: number, durationMs: number, w: number, h: number, margin = 0.06): Point => {
  const th = 2 * Math.PI * Math.min(1, Math.max(0, t / durationMs));
  return { x: w / 2 + (w / 2 - w * margin) * Math.sin(th), y: h / 2 - (h / 2 - h * margin) * Math.cos(th) };
};
