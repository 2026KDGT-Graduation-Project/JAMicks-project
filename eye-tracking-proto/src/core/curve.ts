// 3. 学習を増やして効くかの確認。
// 学習データを半分にした場合と全部使った場合で、学習に使っていない区画を当てる誤差を比べる。
import { predictGaze, recipeOf, trainRecipe, type GazeSample, type Recipe } from "./regression";
import { foldsOf } from "./select";

export const learningCurve = (samples: GazeSample[], lambdaOrRecipe: number | Recipe, idx: number[] = [0, 1]) => {
  const recipe = typeof lambdaOrRecipe === "number" ? recipeOf(lambdaOrRecipe, idx) : lambdaOrRecipe;
  const folds = foldsOf(samples, 10);
  const err = { half: 0, full: 0 };
  let n = 0;
  folds.forEach((test, i) => {
    const others = folds.filter((_, j) => j !== i);
    if (!others.length) return;
    const full = trainRecipe(others.flat(), recipe);
    const half = trainRecipe(others.filter((_, j) => j % 2 === 0).flat(), recipe);
    for (const s of test) {
      const pf = predictGaze(full, s.features);
      const ph = predictGaze(half, s.features);
      err.full += Math.hypot(pf.x - s.target.x, pf.y - s.target.y);
      err.half += Math.hypot(ph.x - s.target.x, ph.y - s.target.y);
      n++;
    }
  });
  return { half: err.half / Math.max(1, n), full: err.full / Math.max(1, n) };
};

/** 全部使って1割以上良くなるなら、まだ学習を増やすと伸びる */
export const curveVerdict = (c: { half: number; full: number }): "grow" | "plateau" =>
  c.full < c.half * 0.9 ? "grow" : "plateau";
