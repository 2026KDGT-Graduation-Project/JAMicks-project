import { describe, expect, test } from "vitest";
import { arkitFeatures, arkitBlink, type ArkitMessage } from "./arkit";
import { FEATURE_COUNT } from "./features";

const msg = (over: Partial<ArkitMessage> = {}): ArkitMessage => ({
  t: 1000,
  head: { yaw: 0.1, pitch: -0.05, roll: 0.02, pos: [0.01, -0.02, -0.32] },
  eyes: {
    right: { yaw: 0.2, pitch: -0.1, hit: [0.01, 0.05], blink: 0.1, lookUp: 0, lookDown: 0.3 },
    left: { yaw: 0.18, pitch: -0.12, hit: [0.012, 0.054], blink: 0.05, lookUp: 0, lookDown: 0.35 },
  },
  ...over,
});

describe("ARKit から届くデータを手がかりに変える", () => {
  test("両目用・右目用・左目用の手がかりを、今までと同じ18個の枠で作る", () => {
    const f = arkitFeatures(msg());
    expect(f.both).toHaveLength(FEATURE_COUNT);
    expect(f.right).toHaveLength(FEATURE_COUNT);
    expect(f.left).toHaveLength(FEATURE_COUNT);
  });

  test("視線と画面の交点（m）は cm にして 11, 12 番へ。両目はその平均", () => {
    const f = arkitFeatures(msg());
    expect(f.right[11]).toBeCloseTo(1.0);
    expect(f.right[12]).toBeCloseTo(5.0);
    expect(f.left[11]).toBeCloseTo(1.2);
    expect(f.both[11]).toBeCloseTo(1.1);
    expect(f.both[12]).toBeCloseTo(5.2);
  });

  test("顔までの距離（cm）は 13 番、頭の向き・位置は 2〜6 番", () => {
    const f = arkitFeatures(msg());
    expect(f.both[13]).toBeCloseTo(32);
    expect(f.both[2]).toBeCloseTo(0.1);
    expect(f.both[3]).toBeCloseTo(-0.05);
    expect(f.both[6]).toBeCloseTo(-32);
  });

  test("目の中の向きは 0, 1 番（と 14, 15 番）。片目のときはその目、左右差は両目のときだけ", () => {
    const f = arkitFeatures(msg());
    expect(f.right[0]).toBeCloseTo(0.2);
    expect(f.left[1]).toBeCloseTo(-0.12);
    expect(f.both[0]).toBeCloseTo(0.19);
    expect(f.both[7]).toBeCloseTo(0.02);
    expect(f.right[7]).toBe(0);
  });

  test("まぶた（ARKit の表情の値）は 9, 10 番。学習済みモデルの枠（16, 17）は欠け（NaN）", () => {
    const f = arkitFeatures(msg());
    expect(f.right[9]).toBeCloseTo(0.9); // 開き = 1 - まばたき
    expect(f.right[10]).toBeCloseTo(0.3); // 下を見ている度合い - 上を見ている度合い
    expect(Number.isNaN(f.both[16])).toBe(true);
  });

  test("交点が取れなかった目（null）は欠け（NaN）にする", () => {
    const m = msg();
    m.eyes.left.hit = null;
    const f = arkitFeatures(m);
    expect(Number.isNaN(f.left[11])).toBe(true);
    expect(f.both[11]).toBeCloseTo(1.0); // 両目は取れたほうの目
  });
});

describe("ARKit のまばたき判定", () => {
  test("まばたきの値が 0.6 以上なら閉じている", () => {
    expect(arkitBlink(msg())).toEqual({ right: false, left: false });
    const m = msg();
    m.eyes.right.blink = 0.8;
    expect(arkitBlink(m)).toEqual({ right: true, left: false });
  });
});
