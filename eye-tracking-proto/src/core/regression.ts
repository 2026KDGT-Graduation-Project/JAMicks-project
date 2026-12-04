// キャリブレーションで集めた (特徴量 → 画面座標) をリッジ回帰で学習する
import type { ArkitRaw } from "./physics";

/** (XᵀX + λI) w = Xᵀy を解く。先頭列（バイアス）には罰則をかけない */
export const fitRidge = (X: number[][], y: number[], lambda: number): number[] => fitRidgeMulti(X, [y], lambda)[0];

/** 同じ X で複数の y（横と縦）を解く。XᵀX は1回だけ計算する */
export const fitRidgeMulti = (X: number[][], ys: number[][], lambda: number): number[][] => {
  const n = X[0].length;
  const k = ys.length;
  const A = Array.from({ length: n }, () => new Array<number>(n + k).fill(0));
  for (let r = 0; r < X.length; r++) {
    const row = X[r];
    for (let i = 0; i < n; i++) {
      const ri = row[i];
      const Ai = A[i];
      for (let j = i; j < n; j++) Ai[j] += ri * row[j];
      for (let c = 0; c < k; c++) Ai[n + c] += ri * ys[c][r];
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) A[i][j] = A[j][i];
  for (let i = 1; i < n; i++) A[i][i] += lambda;
  // ガウスの消去法（部分ピボット）
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (f === 0) continue;
      for (let q = c; q < n + k; q++) A[r][q] -= f * A[c][q];
    }
  }
  return ys.map((_, c) => A.map((row, i) => row[n + c] / (row[i] || 1e-12)));
};

export const predictLinear = (w: number[], x: number[]) =>
  w.reduce((sum, wi, i) => sum + wi * x[i], 0);

export type Point = { x: number; y: number };
/** group：交差検証で一緒に扱うまとまり（同じ点・同じ区画）。無ければ点の位置でまとめる */
export type GazeSample = { features: number[]; target: Point; group?: string; raw?: ArkitRaw };

/**
 * 軸ごとの作り方（レシピ）。横と縦で効く手がかりが違うので、別々に選べるようにする。
 * idx：使う特徴量の番号（先頭2つは目の横・縦）、lambda：リッジの強さ、kernel：曲線に強いモデルを足すか
 */
export type AxisRecipe = { idx: number[]; lambda: number; kernel: boolean };
export type Recipe = { x: AxisRecipe; y: AxisRecipe };

type Rff = { W: number[][]; b: number[] };
type AxisModel = { idx: number[]; mean: number[]; std: number[]; w: number[]; rff?: Rff };
/** idx：横・縦のどちらかで使う特徴量（表示用） */
export type GazeModel = { recipe: Recipe; idx: number[]; ax: AxisModel; ay: AxisModel };

export const recipeOf = (lambda: number, idx: number[], kernel = false): Recipe => ({
  x: { idx, lambda, kernel },
  y: { idx, lambda, kernel },
});

/** 標準化した特徴量に、バイアスと先頭2つ（目の横・縦）の2次項を足す */
const expand = (f: number[]) => [1, ...f, f[0] * f[0], f[1] * f[1], f[0] * f[1]];

const standardize = (f: number[], mean: number[], std: number[]) =>
  f.map((v, i) => (v - mean[i]) / std[i]);

const pick = (f: number[], idx: number[]) => idx.map((i) => f[i]);

// ---- 曲線に強いモデル：RBFカーネルを乱数の特徴（Random Fourier Features）で近似し、同じリッジ回帰で解く
const RFF_D = 60;
const RFF_LENGTH = 1.5; // 標準化した特徴量でのなめらかさ
const rffFor = (dim: number): Rff => {
  // 毎回同じ乱数になるよう種を固定（学習し直しても同じモデルの形になる）
  let a = 1234 + dim;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-12)) * Math.cos(2 * Math.PI * rand());
  return {
    W: Array.from({ length: RFF_D }, () => Array.from({ length: dim }, () => gauss() / RFF_LENGTH)),
    b: Array.from({ length: RFF_D }, () => rand() * 2 * Math.PI),
  };
};

const designRow = (fstd: number[], rff?: Rff) => {
  const base = expand(fstd);
  if (!rff) return base;
  const z = rff.W.map((w, k) => Math.SQRT2 * Math.cos(w.reduce((s, wi, i) => s + wi * fstd[i], rff.b[k])));
  return [...base, ...z];
};

/** 使う手がかりがすべてそろっている（欠けていない）サンプルだけ */
const complete = (samples: GazeSample[], idx: number[]) =>
  samples.filter((s) => idx.every((i) => Number.isFinite(s.features[i])));

const prepare = (samples: GazeSample[], idx: number[], kernel: boolean) => {
  const feats = samples.map((s) => pick(s.features, idx));
  const dim = idx.length;
  const mean = new Array<number>(dim).fill(0);
  const std = new Array<number>(dim).fill(0);
  for (const f of feats) f.forEach((v, i) => (mean[i] += v / feats.length));
  for (const f of feats) f.forEach((v, i) => (std[i] += (v - mean[i]) ** 2 / feats.length));
  for (let i = 0; i < dim; i++) std[i] = Math.sqrt(std[i]) || 1;
  const rff = kernel ? rffFor(dim) : undefined;
  const X = feats.map((f) => designRow(standardize(f, mean, std), rff));
  return { mean, std, rff, X };
};

const sameSetup = (a: AxisRecipe, b: AxisRecipe) =>
  a.lambda === b.lambda && a.kernel === b.kernel && a.idx.length === b.idx.length && a.idx.every((v, i) => v === b.idx[i]);

export const trainRecipe = (samples: GazeSample[], recipe: Recipe): GazeModel => {
  // 欠けた手がかりのあるサンプルは除く。残りが少なすぎるときは何も予測しない（NaN）モデルにする
  const axis = (r: AxisRecipe, which: ("x" | "y")[]): AxisModel[] => {
    const rows = complete(samples, r.idx);
    if (rows.length < 20) return which.map(() => ({ idx: r.idx, mean: [], std: [], w: [NaN] }));
    const { mean, std, rff, X } = prepare(rows, r.idx, r.kernel);
    const targets = which.map((k) => rows.map((s) => s.target[k]));
    return fitRidgeMulti(X, targets, r.lambda).map((w) => ({ idx: r.idx, mean, std, w, rff }));
  };
  // 横と縦が同じ作り方なら1回で両方解く
  const [ax, ay] = sameSetup(recipe.x, recipe.y) ? axis(recipe.x, ["x", "y"]) : [axis(recipe.x, ["x"])[0], axis(recipe.y, ["y"])[0]];
  return { recipe, idx: [...new Set([...recipe.x.idx, ...recipe.y.idx])].sort((a, b) => a - b), ax, ay };
};

export const trainGazeModel = (samples: GazeSample[], lambda = 0.01, idx?: number[]): GazeModel =>
  trainRecipe(samples, recipeOf(lambda, idx ?? samples[0].features.map((_, i) => i)));

const predictAxis = (m: AxisModel, features: number[]) =>
  m.mean.length ? predictLinear(m.w, designRow(standardize(pick(features, m.idx), m.mean, m.std), m.rff)) : NaN;

export const predictGaze = (m: GazeModel, features: number[]): Point => ({
  x: predictAxis(m.ax, features),
  y: predictAxis(m.ay, features),
});
