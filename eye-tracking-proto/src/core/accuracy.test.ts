import { describe, expect, test } from "vitest";
import { predictGaze, trainRecipe, trainGazeModel, type GazeSample } from "./regression";
import { selectModel } from "./select";
import { estimateLag, buildPursuitSamples, type PursuitFrame } from "./lag";
import { createPursuit } from "./pursuit";

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;

// 30グループ × 40サンプル。11個の特徴量のうち、使うのは指定したものだけ
const grid = (make: (h: number, v: number, lid: number) => { x: number; y: number }, confound = true) => {
  const out: GazeSample[] = [];
  for (let g = 0; g < 30; g++) {
    const gh = (g % 6) / 5;
    const gv = Math.floor(g / 6) / 4;
    const c = rnd() * 2; // グループごとの偶然の値（首振りの列）
    for (let i = 0; i < 40; i++) {
      const h = gh + rnd() * 0.1;
      const v = gv + rnd() * 0.1;
      const lid = v * 0.8 + rnd() * 0.01;
      out.push({
        features: [h + rnd() * 0.005, v * 0.3 + rnd() * 0.05, confound ? c : rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), 1 - lid, lid, 0, 0, 0, 0, 0],
        target: make(h, v, lid),
        group: `g${g}`,
      });
    }
  }
  return out;
};

const heldOutError = (train: GazeSample[], test: GazeSample[], fit: (s: GazeSample[]) => ReturnType<typeof trainGazeModel>) => {
  const m = fit(train);
  return test.reduce((s, t) => {
    const p = predictGaze(m, t.features);
    return s + Math.hypot(p.x - t.target.x, p.y - t.target.y);
  }, 0) / test.length;
};

describe("2. 曲線に強いモデル（カーネル回帰）", () => {
  test("関係が曲がっているデータでは、今のモデルより当たる", () => {
    const data = grid((h) => ({ x: 1000 * Math.sin(4 * h), y: 0 }), false);
    const train = data.filter((_, i) => i % 2 === 0);
    const test = data.filter((_, i) => i % 2 === 1);
    const plain = heldOutError(train, test, (s) => trainGazeModel(s, 1, [0, 1]));
    const kernel = heldOutError(train, test, (s) =>
      trainRecipe(s, { x: { idx: [0, 1], lambda: 1, kernel: true }, y: { idx: [0, 1], lambda: 1, kernel: true } }),
    );
    expect(kernel).toBeLessThan(plain * 0.7);
  });

  test("自動選択では曲線モデルを使わない（実データで、時間がたつと崩れたため）", () => {
    const r = selectModel(grid((h) => ({ x: 1000 * Math.sin(4 * h), y: 0 }), false));
    expect(r.recipe.x.kernel).toBe(false);
    expect(r.recipe.y.kernel).toBe(false);
  });
});

describe("3. 横と縦で別々に手がかりを選ぶ", () => {
  test("横は目の位置だけ、縦はまぶたも使う、と軸ごとに選び分ける", () => {
    const r = selectModel(grid((h, _v, lid) => ({ x: 1000 * h, y: 1000 * lid })));
    expect(r.recipe.x.idx).not.toContain(2); // 偶然の値（首振りの列）は使わない
    expect(r.recipe.y.idx).toContain(10); // 縦は上まぶたの位置を使う
  });

  test("選んだ作り方（レシピ）で学習し直しても同じ作り方になる", () => {
    const data = grid((h, _v, lid) => ({ x: 1000 * h, y: 1000 * lid }));
    const r = selectModel(data);
    expect(trainRecipe(data, r.recipe).recipe).toEqual(r.recipe);
  });
});

describe("1. 目が点より遅れる時間を人ごとに合わせる", () => {
  const P = createPursuit(10000, 0.08);
  const screen = { w: 1000, h: 1000 };
  // 目が点の 150ms 前の位置を見ている（＝150ms 遅れて追っている）人のデータ
  const stream: PursuitFrame[] = [];
  for (let t = 0; t <= 10000; t += 33) {
    const q = P.at(t - 150);
    const f = [q.x + rnd() * 0.002, q.y * 0.3 + rnd() * 0.002, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 0, 0];
    stream.push({ t, all: { both: f, right: f, left: f }, usable: ["both", "right", "left"] });
  }

  test("いちばん当たる遅れ（150ms）を、50〜200ms の中から見つける", () => {
    expect(estimateLag(stream, P, screen, "both")).toBe(150);
  });

  test("見つけた遅れで学習データを作る（点の位置を遅れぶん前にずらす）", () => {
    const s = buildPursuitSamples(stream, P, 150, screen, "both");
    const mid = s[Math.floor(s.length / 2)];
    expect(Math.abs(mid.features[0] * 1000 - mid.target.x)).toBeLessThan(5);
  });
});
