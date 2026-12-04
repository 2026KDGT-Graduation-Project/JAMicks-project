// キャリブレーションの強化：外れ値の除去、誤差の内訳、クリックを使った追加学習
import { predictGaze, recipeOf, trainGazeModel, trainRecipe, type GazeSample, type Point, type Recipe } from "./regression";

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 同じ点を見ていたサンプルの中で、目の位置（特徴量の先頭2つ）が大きく外れたものを捨てる */
export const rejectOutliers = (samples: GazeSample[], k = 3): GazeSample[] => {
  const groups = new Map<string, GazeSample[]>();
  for (const s of samples) {
    const key = `${s.target.x},${s.target.y}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].flatMap((g) => {
    if (g.length < 5) return g;
    const limits = [0, 1].map((d) => {
      const vals = g.map((s) => s.features[d]);
      const med = median(vals);
      const mad = median(vals.map((v) => Math.abs(v - med))) * 1.4826;
      return { med, lim: k * Math.max(mad, 1e-3) };
    });
    return g.filter((s) => limits.every(({ med, lim }, d) => Math.abs(s.features[d] - med) <= lim));
  });
};

/**
 * いったん全部で学習し、予測から大きく外れたデータ（よそ見・誤検出）を捨てる。
 * ずれが「ずれの中央値の k 倍」を超えたものを外れ値とする（2回くり返す）。
 */
export const rejectByResidual = (samples: GazeSample[], lambda: number, idx?: number[], k = 4): GazeSample[] => {
  if (samples.length < 20) return samples;
  // 欠けが多い手がかり（学習済みモデルが追いつかなかったフレームなど）はこの計算に使わない
  const use =
    idx ??
    samples[0].features
      .map((_, i) => i)
      .filter((i) => samples.filter((s) => Number.isFinite(s.features[i])).length >= samples.length * 0.95);
  let kept = samples;
  for (let round = 0; round < 2; round++) {
    const m = trainGazeModel(kept, lambda, use);
    const res = kept.map((s) => {
      const p = predictGaze(m, s.features);
      return Math.hypot(p.x - s.target.x, p.y - s.target.y);
    });
    const finite = res.filter(Number.isFinite);
    if (finite.length < 20) return kept;
    const limit = k * Math.max(median(finite), 1);
    // 欠けで予測できなかったデータは外れ値扱いにせず残す
    kept = kept.filter((_, i) => !Number.isFinite(res[i]) || res[i] <= limit);
  }
  return kept;
};

/** 確認点での誤差：全体・横・縦（px） */
export const errorStats = (results: { target: Point; predicted: Point }[]) => {
  const n = Math.max(1, results.length);
  return {
    mean: results.reduce((s, r) => s + Math.hypot(r.predicted.x - r.target.x, r.predicted.y - r.target.y), 0) / n,
    meanX: results.reduce((s, r) => s + Math.abs(r.predicted.x - r.target.x), 0) / n,
    meanY: results.reduce((s, r) => s + Math.abs(r.predicted.y - r.target.y), 0) / n,
  };
};

/** 画面の上2割・下2割にある確認点の誤差と、それ以外の誤差（px） */
export const regionError = (results: { target: Point; predicted: Point }[], screenH: number) => {
  const err = (r: { target: Point; predicted: Point }) => Math.hypot(r.predicted.x - r.target.x, r.predicted.y - r.target.y);
  const top = results.filter((r) => r.target.y < screenH * 0.2);
  const bottom = results.filter((r) => r.target.y >= screenH * 0.8);
  const rest = results.filter((r) => r.target.y >= screenH * 0.2 && r.target.y < screenH * 0.8);
  const mean = (a: typeof results) => (a.length ? a.reduce((s, r) => s + err(r), 0) / a.length : NaN);
  return { top: mean(top), bottom: mean(bottom), rest: mean(rest) };
};

/**
 * クリックした瞬間、人はクリックする場所を見ているので、
 * クリックの少し前（450〜80ms前）のフレームを「その位置を見ていた」正解データにする。
 */
export const collectClickSamples = (
  frames: { features: number[]; at: number; raw?: GazeSample["raw"] }[],
  click: Point & { at: number },
  fromMs = 450,
  toMs = 80,
): GazeSample[] =>
  frames
    .filter((f) => f.at >= click.at - fromMs && f.at <= click.at - toMs)
    .map((f) => ({ features: f.features, target: { x: click.x, y: click.y }, raw: f.raw }));

/** キャリブレーションのデータに、クリックで集めたデータ（新しいほうを weight 倍で重視）を足して学習し直す */
export const trainWithExtras = (
  base: GazeSample[],
  extras: GazeSample[],
  lambdaOrRecipe: number | Recipe,
  weight = 3,
  maxExtras = 300,
) => {
  const recipe =
    typeof lambdaOrRecipe === "number" ? recipeOf(lambdaOrRecipe, base[0].features.map((_, i) => i)) : lambdaOrRecipe;
  const recent = extras.slice(-maxExtras);
  const weighted = recent.flatMap((s) => Array.from({ length: weight }, () => s));
  return trainRecipe([...base, ...weighted], recipe);
};
