import { describe, expect, test } from "vitest";
import { serializeModels, parseModels } from "./saved-model";
import { trainGazeModel } from "./regression";

const screen = { w: 390, h: 844 };
const reg = trainGazeModel(
  Array.from({ length: 40 }, (_, i) => ({ features: [i % 7, Math.floor(i / 7)], target: { x: (i % 7) * 50, y: Math.floor(i / 7) * 100 } })),
  0.01,
);
const phys = { kind: "physics" as const, mode: "right" as const, theta: { gH: 1.5, gV: 1.8, oH: 0, oV: 0.1 }, A: [[1, 2, 3], [4, 5, 6]] };

describe("前回の学習結果を保存して、次に開いたとき（撮っている間も）すぐ使う", () => {
  test("保存 → 読み込みで同じものが戻る（回帰も物理モデルも）", () => {
    const back = parseModels(serializeModels({ both: reg, right: phys }, screen, 1000), screen);
    expect(back?.models.both).toEqual(reg);
    expect(back?.models.right).toEqual(phys);
    expect(back?.savedAt).toBe(1000);
  });
  test("画面の大きさが違う（別の端末）なら使わない", () => {
    expect(parseModels(serializeModels({ both: reg }, screen, 0), { w: 430, h: 932 })).toBeNull();
  });
  test("同じ端末で高さだけ少し違う（上下の余白の差）なら使う", () => {
    expect(parseModels(serializeModels({ both: reg }, screen, 0), { w: 390, h: 810 })).not.toBeNull();
  });
  test("壊れたデータ・空・形式が古いものは null", () => {
    expect(parseModels(null, screen)).toBeNull();
    expect(parseModels("{oops", screen)).toBeNull();
    expect(parseModels(JSON.stringify({ version: "old", screen, models: { both: reg } }), screen)).toBeNull();
    expect(parseModels(serializeModels({}, screen, 0), screen)).toBeNull();
  });
});
