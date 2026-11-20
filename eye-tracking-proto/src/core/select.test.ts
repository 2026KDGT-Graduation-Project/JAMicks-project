import { describe, expect, test } from "vitest";
import { predictGaze, trainGazeModel, type GazeSample } from "./regression";
import { selectModel, FEATURE_SETS } from "./select";
import { trainWithExtras } from "./calibrate-more";

// 13点ぶんの学習データ。視線は f0,f1 だけで決まるが、
// f2 は「点ごとにたまたま違う値」（キャリブレーション中の頭の小さな動きのようなもの）
const makeData = () => {
  const pts: [number, number][] = [];
  for (const y of [0.1, 0.5, 0.9]) for (const x of [0.1, 0.5, 0.9]) pts.push([x, y]);
  for (const y of [0.3, 0.7]) for (const x of [0.3, 0.7]) pts.push([x, y]);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const samples: GazeSample[] = [];
  for (const [x, y] of pts) {
    const confound = rnd() * 2; // 点ごとに一定の偶然の値
    for (let i = 0; i < 30; i++) {
      samples.push({
        features: [x + rnd() * 0.02, y + rnd() * 0.02, confound, rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), 0, 0, 0, 0, 0],
        target: { x: x * 1440, y: y * 900 },
      });
    }
  }
  return samples;
};

describe("モデルの自動選択（交差検証＋倹約ルール）", () => {
  test("横・縦それぞれ、一番当たるものから3%以内で一番単純な作り方を選ぶ", () => {
    const r = selectModel(makeData());
    // 横・縦それぞれ、一番当たるものから3%以内の作り方を選んでいる
    const chosen = (axis: "ex" | "ey", ar: { lambda: number; kernel: boolean; idx: number[] }) =>
      r.table.find((t) => t.lambda === ar.lambda && t.kernel === ar.kernel && FEATURE_SETS.find((f) => f.name === t.featureSet)!.idx.length === ar.idx.length)![axis];
    // 比較対象外（手がかりが欠けていて NaN）の行は除いて比べる
    const best = (axis: "ex" | "ey") => Math.min(...r.table.map((t) => t[axis]).filter(Number.isFinite));
    expect(chosen("ex", r.recipe.x)).toBeLessThanOrEqual(best("ex") * 1.03);
    expect(chosen("ey", r.recipe.y)).toBeLessThanOrEqual(best("ey") * 1.03);
    expect(r.table.length).toBeGreaterThanOrEqual(FEATURE_SETS.length * 4);
  });

  test("点ごとの偶然の値（首振りの列）に引きずられない組み合わせを選ぶ", () => {
    const r = selectModel(makeData());
    expect(r.model.idx).not.toContain(2);
  });

  test("選んだモデルで予測でき、特徴量の選び方は追加学習にも引き継がれる", () => {
    const data = makeData();
    const r = selectModel(data);
    const p = predictGaze(r.model, [0.5, 0.5, 9, 9, 9, 9, 9, 9, 9, 0, 0, 0, 0, 0, 0, 0]); // 目以外が極端でも
    expect(Math.abs(p.x - 720)).toBeLessThan(40);
    const again = trainWithExtras(data, [], r.recipe);
    expect(again.recipe).toEqual(r.recipe);
  });

  test("idx を指定しないモデルは今まで通り全部の特徴量を使う", () => {
    const m = trainGazeModel(makeData(), 1);
    expect(m.idx).toHaveLength(16);
  });
});
