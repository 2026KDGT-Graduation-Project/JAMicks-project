import { describe, expect, test } from "vitest";
import { createPursuit } from "./pursuit";
import { calibrationPoints, validationPoints } from "./calibration";
import { regionError } from "./calibrate-more";
import { arkitBlink, type ArkitMessage } from "./arkit";

describe("画面の上端まで学習する", () => {
  test("動く点（横のジグザグ）は画面の上から 4% の高さから始まる", () => {
    const P = createPursuit(20000, 0.08, "rows", 0.04);
    expect(P.at(0)).toEqual({ x: 0.08, y: 0.04 });
    expect(P.at(20000).y).toBeCloseTo(0.92);
  });

  test("動く点（縦のジグザグ）も上から 4% まで上がる", () => {
    const V = createPursuit(20000, 0.08, "cols", 0.04);
    expect(V.at(0)).toEqual({ x: 0.08, y: 0.04 });
    // 1列目を下りきったら 2列目は下から上へ。上端は 4% まで
    let minY = 1;
    for (let t = 0; t <= 20000; t += 50) minY = Math.min(minY, V.at(t).y);
    expect(minY).toBeCloseTo(0.04);
  });

  test("13点の一番上の段は画面の上から 5%", () => {
    const pts = calibrationPoints(0.08, 0.05);
    expect(pts.filter((p) => p.y === 0.05)).toHaveLength(3);
  });

  test("確認点に画面上の点がある（学習点と重ならない）", () => {
    const v = validationPoints();
    expect(v.some((p) => p.y <= 0.15)).toBe(true);
    for (const p of v) for (const c of calibrationPoints(0.08, 0.05)) expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeGreaterThan(0.1);
  });

  test("画面の上2割・下2割・それ以外の誤差を出す", () => {
    const e = regionError(
      [
        { target: { x: 0, y: 50 }, predicted: { x: 0, y: 90 } },
        { target: { x: 0, y: 500 }, predicted: { x: 0, y: 510 } },
        { target: { x: 0, y: 950 }, predicted: { x: 0, y: 930 } },
      ],
      1000,
    );
    expect(e.top).toBe(40);
    expect(e.rest).toBe(10);
    expect(e.bottom).toBe(20);
  });
});

describe("ARKit のまばたき判定：下を見ているだけならまばたきにしない", () => {
  const m = (blink: number, lookDown: number): ArkitMessage => {
    const e = { yaw: 0, pitch: 0, hit: [0, 0] as [number, number], blink, lookUp: 0, lookDown };
    return { t: 0, head: { yaw: 0, pitch: 0, roll: 0, pos: [0, 0, -0.3] }, eyes: { right: { ...e }, left: { ...e } } };
  };
  test("下を見てまぶたが下がった（blink 0.65・lookDown 0.6）はまばたきではない", () => {
    expect(arkitBlink(m(0.65, 0.6))).toEqual({ right: false, left: false });
  });
  test("本当に閉じた（blink 0.9）はまばたき", () => {
    expect(arkitBlink(m(0.9, 0.1))).toEqual({ right: true, left: true });
  });
  test("正面で半分閉じた程度（blink 0.4）はまばたきではない", () => {
    expect(arkitBlink(m(0.4, 0))).toEqual({ right: false, left: false });
  });
});

describe("短い動く点（持ち方ごとのデータ取り用）", () => {
  test("段の数を指定できる（3段なら r0〜r2）", () => {
    const P = createPursuit(12000, 0.08, "rows", 0.04, 3);
    expect(P.at(0)).toEqual({ x: 0.08, y: 0.04 });
    expect(P.at(12000).y).toBeCloseTo(0.92);
    expect(P.groupAt(11500)).toMatch(/^r2-c\d$/);
  });
});
