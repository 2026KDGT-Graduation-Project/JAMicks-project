import { describe, expect, test } from "vitest";
import { predictGaze, recipeOf, trainRecipe, type GazeSample } from "./regression";
import { crossValidateRecipe, FEATURE_SETS } from "./select";
import { FEATURE_COUNT } from "./features";

// 30グループ。特徴量 0 で横、1 で縦が決まる。特徴量 16, 17（学習済みモデルの出力）はときどき欠ける
const data = (missingRate: number): GazeSample[] => {
  const out: GazeSample[] = [];
  let k = 0;
  for (let g = 0; g < 30; g++) {
    for (let i = 0; i < 20; i++) {
      const h = (g % 6) / 5 + i * 0.001;
      const v = Math.floor(g / 6) / 4;
      const f = new Array(FEATURE_COUNT).fill(0);
      f[0] = h;
      f[1] = v;
      const miss = (k++ % 100) < missingRate * 100;
      f[16] = miss ? NaN : h * 0.9;
      f[17] = miss ? NaN : v * 0.9;
      out.push({ features: f, target: { x: h * 1000, y: v * 1000 }, group: `g${g}` });
    }
  }
  return out;
};

describe("欠けている手がかり（学習済みモデルが値を出せなかったフレーム）", () => {
  test("手がかりは18個（最後の2つが学習済みモデルの推定位置）", () => {
    expect(FEATURE_COUNT).toBe(18);
    expect(FEATURE_SETS.some((f) => f.idx.includes(16 as never))).toBe(true);
  });

  test("欠けたフレームを除いて学習し、欠けていなければ予測できる", () => {
    const m = trainRecipe(data(0.3), recipeOf(0.1, [16, 17]));
    const f = new Array(FEATURE_COUNT).fill(0);
    f[16] = 0.5 * 0.9;
    f[17] = 0.25 * 0.9;
    const p = predictGaze(m, f);
    expect(p.x).toBeCloseTo(500, -1);
    expect(p.y).toBeCloseTo(250, -1);
  });

  test("使う手がかりが欠けていれば、予測は NaN（＝視線なし）", () => {
    const m = trainRecipe(data(0), recipeOf(0.1, [16, 17]));
    const f = new Array(FEATURE_COUNT).fill(0);
    f[16] = NaN;
    expect(Number.isNaN(predictGaze(m, f).x)).toBe(true);
  });

  test("欠けた手がかりを使わないモデルには影響しない", () => {
    const m = trainRecipe(data(0.5), recipeOf(0.1, [0, 1]));
    const f = new Array(FEATURE_COUNT).fill(NaN);
    f[0] = 0.4;
    f[1] = 0.5;
    expect(predictGaze(m, f).x).toBeCloseTo(400, -1);
  });

  test("比べるとき：値があるフレームが8割未満の手がかりは対象外（NaN）", () => {
    expect(Number.isFinite(crossValidateRecipe(data(0.1), recipeOf(0.1, [16, 17])).e)).toBe(true);
    expect(Number.isNaN(crossValidateRecipe(data(0.3), recipeOf(0.1, [16, 17])).e)).toBe(true);
  });
});

import { rejectByResidual } from "./calibrate-more";
import { selectModel } from "./select";

describe("学習済みモデルの値が多く欠けていても、学習が止まらない", () => {
  test("外れ値の除去は、欠けた手がかりを理由にデータを捨てない", () => {
    const d = data(0.7); // 7割欠け（iPhone で学習済みモデルが追いつかないとき）
    const kept = rejectByResidual(d, 1);
    expect(kept.length).toBeGreaterThan(d.length * 0.9);
  });

  test("欠けが多くてもモデル選びが最後まで終わる（欠けた手がかりの候補は自動で外れる）", () => {
    const r = selectModel(rejectByResidual(data(0.7), 1));
    expect(Number.isFinite(r.cvError)).toBe(true);
    expect(r.recipe.x.idx).not.toContain(16);
  });
});
