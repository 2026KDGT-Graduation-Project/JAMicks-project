// 物理モデル（ARKit 用）。持つ角度・顔の位置は ARKit の正確な 3D をそのまま使って計算で処理し、
// ARKit が苦手な「目の回転の大きさ」だけを人ごとの4つの値で補正する：
//   横の角度 × gH + oH、縦の角度 × gV + oV
// そのうえで視線の線とカメラの面（≒画面の面）の交点を求め、画面の px へは一次変換（拡大・回転・平行移動）で写す。
// 丸暗記（回帰）と違い、学習していない持ち方の角度でも崩れにくい。
import type { GazeSample, Point } from "./regression";
import type { EyeMode } from "./features";
import { foldsOf } from "./select";

export type V3 = [number, number, number];
/** ARKit から届く生の値。R：顔の回転（カメラ座標、列優先 3x3）、p：目の位置（m、カメラ座標）、d：目の向き（顔の座標） */
export type ArkitRaw = { R: number[]; right: { p: V3; d: V3 }; left: { p: V3; d: V3 } };
export type PhysParams = { gH: number; gV: number; oH: number; oV: number };
export type PhysicsModel = { kind: "physics"; mode: EyeMode; theta: PhysParams; A: number[][] };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rot = (R: number[], v: V3): V3 => [
  R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
  R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
  R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
];

/** 片目の視線と、カメラの面 z = 0 の交点（cm）。視線が面に向かっていなければ null */
const eyeHit = (eye: { p: V3; d: V3 }, R: number[], t: PhysParams): [number, number] | null => {
  const [dx, dy, dz] = eye.d;
  const a = t.gH * Math.atan2(dx, dz) + t.oH;
  const b = t.gV * Math.asin(clamp(dy, -1, 1)) + t.oV;
  const dc = rot(R, [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)]);
  if (dc[2] < 0.05) return null;
  const p = [eye.p[0] * 100, eye.p[1] * 100, eye.p[2] * 100];
  const k = -p[2] / dc[2];
  return [p[0] + k * dc[0], p[1] + k * dc[1]];
};

export const physicsHit = (raw: ArkitRaw, t: PhysParams, mode: EyeMode): [number, number] | null => {
  if (mode === "right") return eyeHit(raw.right, raw.R, t);
  if (mode === "left") return eyeHit(raw.left, raw.R, t);
  const r = eyeHit(raw.right, raw.R, t);
  const l = eyeHit(raw.left, raw.R, t);
  if (r && l) return [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
  return r ?? l;
};

/** ネルダー・ミード法（微分を使わない最小化） */
export const nelderMead = (f: (x: number[]) => number, x0: number[], step: number[], iters = 300): number[] => {
  const n = x0.length;
  let simplex = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step[i] : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    simplex.sort((a, b) => a.f - b.f);
    const best = simplex[0];
    const worst = simplex[n];
    const c = x0.map((_, j) => simplex.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n);
    const at = (k: number) => c.map((v, j) => v + k * (worst.x[j] - v));
    const r = { x: at(-1), f: 0 };
    r.f = f(r.x);
    if (r.f < best.f) {
      const e = { x: at(-2), f: 0 };
      e.f = f(e.x);
      simplex[n] = e.f < r.f ? e : r;
    } else if (r.f < simplex[n - 1].f) {
      simplex[n] = r;
    } else {
      const k = { x: at(r.f < worst.f ? -0.5 : 0.5), f: 0 };
      k.f = f(k.x);
      if (k.f < Math.min(r.f, worst.f)) simplex[n] = k;
      else simplex = simplex.map((p, i) => (i === 0 ? p : { x: p.x.map((v, j) => best.x[j] + 0.5 * (v - best.x[j])), f: 0 })).map((p, i) => (i === 0 ? p : { x: p.x, f: f(p.x) }));
    }
  }
  simplex.sort((a, b) => a.f - b.f);
  return simplex[0].x;
};

type Sample = { raw: ArkitRaw; target: Point };
const toParams = (x: number[]): PhysParams => ({ gH: x[0], gV: x[1], oH: x[2], oV: x[3] });

/**
 * 交点（cm）→ 画面（px）の変換。px と cm の関係は縦も横も同じなので、
 * 「回転（＋反転）・共通の拡大・平行移動」だけに絞る（縦横で別々に伸ばせると、目の回転の倍率と区別がつかなくなる）。
 * 2次元のプロクラステス法（Umeyama）を、反転なし・ありの両方で解き、合うほうを使う。A は 2x3（[t, a, b] の形）。
 */
const fitAffine = (hits: [number, number][], targets: Point[]) => {
  const n = hits.length;
  const mh = [hits.reduce((s, h) => s + h[0], 0) / n, hits.reduce((s, h) => s + h[1], 0) / n];
  const mt = [targets.reduce((s, t) => s + t.x, 0) / n, targets.reduce((s, t) => s + t.y, 0) / n];
  const solve = (flip: number) => {
    let sxx = 0, sxy = 0, var_ = 0;
    hits.forEach((h, i) => {
      const hx = h[0] - mh[0];
      const hy = flip * (h[1] - mh[1]);
      const tx = targets[i].x - mt[0];
      const ty = targets[i].y - mt[1];
      sxx += hx * tx + hy * ty;
      sxy += hx * ty - hy * tx;
      var_ += hx * hx + hy * hy;
    });
    const ang = Math.atan2(sxy, sxx);
    const scale = Math.hypot(sxx, sxy) / (var_ || 1);
    const c = scale * Math.cos(ang);
    const sn = scale * Math.sin(ang);
    // 反転は h の y を -1 倍してから回す
    const a = [c, -sn * flip];
    const b = [sn, c * flip];
    const A = [
      [mt[0] - a[0] * mh[0] - a[1] * mh[1], a[0], a[1]],
      [mt[1] - b[0] * mh[0] - b[1] * mh[1], b[0], b[1]],
    ];
    const err = hits.reduce((e, h, i) => e + (A[0][0] + A[0][1] * h[0] + A[0][2] * h[1] - targets[i].x) ** 2 + (A[1][0] + A[1][1] * h[0] + A[1][2] * h[1] - targets[i].y) ** 2, 0);
    return { A, err };
  };
  const r1 = solve(1);
  const r2 = solve(-1);
  return (r1.err <= r2.err ? r1 : r2).A;
};

const affineError = (samples: Sample[], t: PhysParams, mode: EyeMode) => {
  const hits: [number, number][] = [];
  const targets: Point[] = [];
  for (const s of samples) {
    const h = physicsHit(s.raw, t, mode);
    if (h) {
      hits.push(h);
      targets.push(s.target);
    }
  }
  if (hits.length < Math.max(10, samples.length * 0.5)) return { A: null, err: Infinity };
  const A = fitAffine(hits, targets);
  let e = 0;
  hits.forEach((h, i) => {
    const x = A[0][0] + A[0][1] * h[0] + A[0][2] * h[1];
    const y = A[1][0] + A[1][1] * h[0] + A[1][2] * h[1];
    e += (x - targets[i].x) ** 2 + (y - targets[i].y) ** 2;
  });
  return { A, err: e / hits.length };
};

/** 補正の4つの値と、交点→画面の一次変換を、データに一番合うように求める */
export const fitPhysics = (samples: Sample[], mode: EyeMode, maxSamples = 800): PhysicsModel => {
  // 探索は間引いたデータで速く、最後の一次変換は全部のデータで求める
  const step = Math.max(1, Math.ceil(samples.length / maxSamples));
  const sub = samples.filter((_, i) => i % step === 0);
  const objective = (x: number[]) => {
    if (x[0] < 0.3 || x[0] > 5 || x[1] < 0.3 || x[1] > 5) return Infinity; // ありえない倍率は除く
    return affineError(sub, toParams(x), mode).err;
  };
  const best = toParams(nelderMead(objective, [1, 1, 0, 0], [0.4, 0.4, 0.05, 0.05], 300));
  const A = affineError(samples, best, mode).A ?? [
    [0, 0, 0],
    [0, 0, 0],
  ];
  return { kind: "physics", mode, theta: best, A };
};

/** 一次変換だけ学習し直す（クリック補正など、すぐ反映したいとき） */
export const refitAffine = (m: PhysicsModel, samples: Sample[]): PhysicsModel => {
  const r = affineError(samples, m.theta, m.mode);
  return r.A ? { ...m, A: r.A } : m;
};

/**
 * 時間でまとめて抜いて当てる比べ方での平均誤差（px）。回帰モデルの比べ方（crossValidateRecipe）と同じ組み分け。
 * 生の値が無いサンプルは使わない。
 */
export const crossValidatePhysics = (samples: GazeSample[], mode: EyeMode) => {
  const withRaw = samples.filter((s): s is GazeSample & { raw: ArkitRaw } => !!s.raw);
  if (withRaw.length < 80) return NaN;
  const groups = new Set(withRaw.map((s) => s.group ?? `${s.target.x},${s.target.y}`)).size;
  const folds = foldsOf(withRaw, groups <= 20 ? groups : 10) as (GazeSample & { raw: ArkitRaw })[][];
  let e = 0;
  let n = 0;
  folds.forEach((test, i) => {
    const train = folds.filter((_, j) => j !== i).flat();
    if (train.length < 40) return;
    const m = fitPhysics(train, mode, 400);
    for (const s of test) {
      const p = predictPhysics(m, s.raw);
      if (!p) continue;
      e += Math.hypot(p.x - s.target.x, p.y - s.target.y);
      n++;
    }
  });
  return n ? e / n : NaN;
};

export const predictPhysics = (m: PhysicsModel, raw: ArkitRaw): Point | null => {
  const h = physicsHit(raw, m.theta, m.mode);
  if (!h) return null;
  return { x: m.A[0][0] + m.A[0][1] * h[0] + m.A[0][2] * h[1], y: m.A[1][0] + m.A[1][1] * h[0] + m.A[1][2] * h[1] };
};
