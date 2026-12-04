import { describe, expect, test } from "vitest";
import { createBlinkDetector } from "./blink";
import { eyeFeatures, LM } from "./features";
import { validationPoints, calibrationPoints } from "./calibration";
import { regionError } from "./calibrate-more";
import { STORE_VERSION } from "./store";

describe("まばたき判定：その人の普段の開き具合に対する比率で判定", () => {
  test("下を見て目が細くなった程度ではまばたきにしない", () => {
    const d = createBlinkDetector();
    for (let t = 0; t < 2000; t += 33) d.push(0.3, t);
    expect(d.push(0.19, 2033)).toBe(false); // 普段の6割強
  });

  test("急に閉じたらまばたき", () => {
    const d = createBlinkDetector();
    for (let t = 0; t < 2000; t += 33) d.push(0.3, t);
    expect(d.push(0.07, 2033)).toBe(true);
  });

  test("下を見続けても（細い状態が続いても）まばたき扱いにはならない", () => {
    const d = createBlinkDetector();
    for (let t = 0; t < 2000; t += 33) d.push(0.3, t);
    let blink = true;
    for (let t = 2000; t < 8000; t += 33) blink = d.push(0.18, t);
    expect(blink).toBe(false);
  });

  test("普段の値がまだ分からない最初のうちは、かなり閉じたときだけまばたき", () => {
    const d = createBlinkDetector();
    expect(d.push(0.2, 0)).toBe(false);
    expect(d.push(0.04, 33)).toBe(true);
  });
});

describe("まぶたの位置を手がかりに加える", () => {
  const face = (lidDrop: number) => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    lm[LM.rightOuter] = { x: 0.35, y: 0.4, z: 0 };
    lm[LM.rightInner] = { x: 0.45, y: 0.4, z: 0 };
    lm[LM.rightUpper] = { x: 0.4, y: 0.385 + lidDrop, z: 0 };
    lm[LM.rightLower] = { x: 0.4, y: 0.41, z: 0 };
    lm[LM.rightIris] = { x: 0.4, y: 0.4, z: 0 };
    lm[LM.leftInner] = { x: 0.55, y: 0.4, z: 0 };
    lm[LM.leftOuter] = { x: 0.65, y: 0.4, z: 0 };
    lm[LM.leftUpper] = { x: 0.6, y: 0.385 + lidDrop, z: 0 };
    lm[LM.leftLower] = { x: 0.6, y: 0.41, z: 0 };
    lm[LM.leftIris] = { x: 0.6, y: 0.4, z: 0 };
    lm[LM.faceLeft] = { x: 0.3, y: 0.5, z: 0 };
    lm[LM.faceRight] = { x: 0.7, y: 0.5, z: 0 };
    lm[LM.forehead] = { x: 0.5, y: 0.2, z: 0 };
    lm[LM.chin] = { x: 0.5, y: 0.8, z: 0 };
    lm[LM.nose] = { x: 0.5, y: 0.5, z: 0 };
    return lm;
  };

  test("特徴量は16個（10・11番目が目の開きと上まぶたの位置、残り5つは幾何）", () => {
    expect(eyeFeatures(face(0))).toHaveLength(16);
  });

  test("下を見て上まぶたが下がると、目の開きは減り、上まぶたの位置は増える", () => {
    const up = eyeFeatures(face(0))!;
    const down = eyeFeatures(face(0.008))!;
    expect(down[9]).toBeLessThan(up[9]);
    expect(down[10]).toBeGreaterThan(up[10]);
  });

  test("特徴量が変わったので、保存データの形式も新しくする", () => {
    expect(STORE_VERSION).toBe("v5-18feat");
  });
});

describe("画面下の精度を確かめる", () => {
  test("確認点に画面下の点がある（学習点とは重ならない）", () => {
    const v = validationPoints();
    expect(v.some((p) => p.y >= 0.85)).toBe(true);
    for (const p of v) for (const c of calibrationPoints(0.08)) expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeGreaterThan(0.1);
  });

  test("下のほう（画面の下2割）の確認点だけの誤差を出す", () => {
    const e = regionError(
      [
        { target: { x: 100, y: 500 }, predicted: { x: 100, y: 510 } },
        { target: { x: 100, y: 900 }, predicted: { x: 100, y: 840 } },
      ],
      1000,
    );
    expect(e.bottom).toBe(60);
    expect(e.rest).toBe(10);
  });
});
