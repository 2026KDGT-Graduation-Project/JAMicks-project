import { describe, expect, test } from "vitest";
import { headPoseFromMatrix } from "./headpose";
import { eyeFeatures, eyeOpenness, LM } from "./features";
import { createOneEuro2D } from "./oneEuro";
import { createFixationDetector } from "./fixation";
import { rejectOutliers, errorStats, collectClickSamples, trainWithExtras } from "./calibrate-more";
import { predictGaze, trainGazeModel, type GazeSample } from "./regression";

// 列優先（column-major）の 4x4 行列を作る
const toColumnMajor = (R: number[][], t: number[]) => {
  const m = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[j * 4 + i] = R[i][j];
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  m[15] = 1;
  return m;
};

describe("B-1 頭の姿勢（3D）", () => {
  test("左右の首振り（yaw）を取り出せる", () => {
    const a = 0.3;
    const R = [
      [Math.cos(a), 0, Math.sin(a)],
      [0, 1, 0],
      [-Math.sin(a), 0, Math.cos(a)],
    ];
    const p = headPoseFromMatrix(toColumnMajor(R, [1, 2, -50]));
    expect(p.yaw).toBeCloseTo(0.3, 5);
    expect(p.pitch).toBeCloseTo(0, 5);
    expect([p.tx, p.ty, p.tz]).toEqual([1, 2, -50]);
  });
  test("上下のうなずき（pitch）を取り出せる", () => {
    const a = -0.2;
    const R = [
      [1, 0, 0],
      [0, Math.cos(a), -Math.sin(a)],
      [0, Math.sin(a), Math.cos(a)],
    ];
    const p = headPoseFromMatrix(toColumnMajor(R, [0, 0, -40]));
    expect(p.pitch).toBeCloseTo(-0.2, 5);
    expect(p.yaw).toBeCloseTo(0, 5);
  });
});

describe("B-1 目の特徴量（左右別・傾きに強い）", () => {
  const face = (rShift: number, lShift: number, roll = 0) => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    const rot = (x: number, y: number) => ({
      x: 0.5 + (x - 0.5) * Math.cos(roll) - (y - 0.4) * Math.sin(roll),
      y: 0.4 + (x - 0.5) * Math.sin(roll) + (y - 0.4) * Math.cos(roll),
      z: 0,
    });
    lm[LM.rightOuter] = rot(0.35, 0.4);
    lm[LM.rightInner] = rot(0.45, 0.4);
    lm[LM.rightUpper] = rot(0.4, 0.39);
    lm[LM.rightLower] = rot(0.4, 0.41);
    lm[LM.rightIris] = rot(0.4 + rShift, 0.403);
    lm[LM.leftInner] = rot(0.55, 0.4);
    lm[LM.leftOuter] = rot(0.65, 0.4);
    lm[LM.leftUpper] = rot(0.6, 0.39);
    lm[LM.leftLower] = rot(0.6, 0.41);
    lm[LM.leftIris] = rot(0.6 + lShift, 0.403);
    lm[LM.faceLeft] = rot(0.3, 0.5);
    lm[LM.faceRight] = rot(0.7, 0.5);
    lm[LM.forehead] = rot(0.5, 0.2);
    lm[LM.chin] = rot(0.5, 0.8);
    lm[LM.nose] = rot(0.5, 0.5);
    return lm;
  };
  const identity = toColumnMajor([[1, 0, 0], [0, 1, 0], [0, 0, 1]], [0, 0, -50]);

  test("右目だけ動いたら、左右差の特徴量が変わる", () => {
    const a = eyeFeatures(face(0, 0), identity)!;
    const b = eyeFeatures(face(0.01, 0), identity)!;
    expect(b[7]).not.toBeCloseTo(a[7], 5);
  });
  test("顔ごと傾けても、目の縦位置は変わらない", () => {
    const a = eyeFeatures(face(0, 0), identity)!;
    const b = eyeFeatures(face(0, 0, 0.3), identity)!;
    expect(b[1]).toBeCloseTo(a[1], 5);
  });
  test("行列があれば頭の向き（yaw）は行列から取る", () => {
    const a = 0.25;
    const R = [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
    const f = eyeFeatures(face(0, 0), toColumnMajor(R, [0, 0, -50]))!;
    expect(f[2]).toBeCloseTo(0.25, 5);
    expect(f[6]).toBe(-50);
  });
});

describe("B-2 One Euro フィルター", () => {
  test("止まっているときのブレを強く抑える", () => {
    const f = createOneEuro2D();
    let out = { x: 0, y: 0 };
    for (let i = 0; i < 90; i++) out = f({ x: 500 + (i % 2 ? 10 : -10), y: 300 }, i * 33);
    expect(Math.abs(out.x - 500)).toBeLessThan(4);
  });
  test("大きく動いたときはすぐ追いつく", () => {
    const f = createOneEuro2D();
    for (let i = 0; i < 30; i++) f({ x: 0, y: 0 }, i * 33);
    let out = { x: 0, y: 0 };
    for (let i = 30; i < 40; i++) out = f({ x: 800, y: 0 }, i * 33);
    expect(out.x).toBeGreaterThan(720);
  });
});

describe("B-2 注視（フィクセーション）の検出", () => {
  test("一か所に一定時間とどまったら注視とみなし、その重心を返す", () => {
    const d = createFixationDetector({ maxDispersionPx: 80, minDurationMs: 100 });
    let r = null;
    for (let t = 0; t <= 200; t += 33) r = d.push({ x: 400 + (t % 2) * 10, y: 300 }, t);
    expect(r).not.toBeNull();
    expect(r!.x).toBeGreaterThan(395);
    expect(r!.x).toBeLessThan(415);
  });
  test("視線が跳んだ直後は注視なし（null）、しばらくすると新しい場所で注視", () => {
    const d = createFixationDetector({ maxDispersionPx: 80, minDurationMs: 100 });
    for (let t = 0; t <= 200; t += 33) d.push({ x: 400, y: 300 }, t);
    expect(d.push({ x: 900, y: 600 }, 233)).toBeNull();
    let r = null;
    for (let t = 266; t <= 400; t += 33) r = d.push({ x: 900, y: 600 }, t);
    expect(r).toEqual({ x: 900, y: 600 });
  });
});

describe("B-3 キャリブレーションの強化", () => {
  test("点ごとに外れ値を捨てる", () => {
    const target = { x: 100, y: 100 };
    const good: GazeSample[] = Array.from({ length: 20 }, (_, i) => ({ features: [0.5 + (i % 3) * 0.001, 0.1, 0], target }));
    const bad: GazeSample[] = [{ features: [0.9, 0.1, 0], target }, { features: [0.5, 0.6, 0], target }];
    const kept = rejectOutliers([...good, ...bad]);
    expect(kept).toHaveLength(20);
  });

  test("誤差を全体・横・縦に分けて出す", () => {
    const s = errorStats([
      { target: { x: 0, y: 0 }, predicted: { x: 30, y: 40 } },
      { target: { x: 0, y: 0 }, predicted: { x: -10, y: 0 } },
    ]);
    expect(s.mean).toBe(30);
    expect(s.meanX).toBe(20);
    expect(s.meanY).toBe(20);
  });

  test("クリックの少し前のフレームを、クリック位置を正解として集める", () => {
    const frames = [0, 100, 200, 300, 400, 500].map((at) => ({ features: [at], at }));
    const s = collectClickSamples(frames, { x: 10, y: 20, at: 500 });
    expect(s.map((x) => x.features[0])).toEqual([100, 200, 300, 400]);
    expect(s[0].target).toEqual({ x: 10, y: 20 });
  });

  test("ずれた後のクリックで追加学習すると誤差が減る", () => {
    const make = (shift: number) => (h: number, v: number) => ({ features: [h + shift, v, 0], target: { x: h * 1000, y: v * 1000 } });
    const grid: [number, number][] = [];
    for (const h of [0.2, 0.5, 0.8]) for (const v of [0.2, 0.5, 0.8]) grid.push([h, v]);
    const base = grid.flatMap(([h, v]) => Array.from({ length: 5 }, () => make(0)(h, v)));
    const drifted = grid.map(([h, v]) => make(0.05)(h, v)); // 頭が動いて特徴量が 0.05 ずれた
    const before = trainGazeModel(base, 0.01);
    const after = trainWithExtras(base, drifted.flatMap((s) => [s, s, s]), 0.01);
    const err = (m: typeof before) =>
      drifted.reduce((sum, s) => {
        const p = predictGaze(m, s.features);
        return sum + Math.hypot(p.x - s.target.x, p.y - s.target.y);
      }, 0);
    expect(err(after)).toBeLessThan(err(before) * 0.6);
  });
});

describe("片目だけで検知する", () => {
  const face = (rShift: number, lShift: number, rOpen = 0.01, lOpen = 0.01) => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    lm[LM.rightOuter] = { x: 0.35, y: 0.4, z: 0 };
    lm[LM.rightInner] = { x: 0.45, y: 0.4, z: 0 };
    lm[LM.rightUpper] = { x: 0.4, y: 0.4 - rOpen, z: 0 };
    lm[LM.rightLower] = { x: 0.4, y: 0.4 + rOpen, z: 0 };
    lm[LM.rightIris] = { x: 0.4 + rShift, y: 0.4, z: 0 };
    lm[LM.leftInner] = { x: 0.55, y: 0.4, z: 0 };
    lm[LM.leftOuter] = { x: 0.65, y: 0.4, z: 0 };
    lm[LM.leftUpper] = { x: 0.6, y: 0.4 - lOpen, z: 0 };
    lm[LM.leftLower] = { x: 0.6, y: 0.4 + lOpen, z: 0 };
    lm[LM.leftIris] = { x: 0.6 + lShift, y: 0.4, z: 0 };
    lm[LM.faceLeft] = { x: 0.3, y: 0.5, z: 0 };
    lm[LM.faceRight] = { x: 0.7, y: 0.5, z: 0 };
    lm[LM.forehead] = { x: 0.5, y: 0.2, z: 0 };
    lm[LM.chin] = { x: 0.5, y: 0.8, z: 0 };
    lm[LM.nose] = { x: 0.5, y: 0.5, z: 0 };
    return lm;
  };

  test("右目だけ：左目が動いても特徴量は変わらない", () => {
    const a = eyeFeatures(face(0, 0), undefined, "right")!;
    const b = eyeFeatures(face(0, 0.03), undefined, "right")!;
    expect(b).toEqual(a);
  });
  test("左目だけ：右目が動いても特徴量は変わらない", () => {
    const a = eyeFeatures(face(0, 0), undefined, "left")!;
    const b = eyeFeatures(face(0.03, 0), undefined, "left")!;
    expect(b).toEqual(a);
  });
  test("片目のときは左右差の特徴量は 0、特徴量の数は両目と同じ", () => {
    const f = eyeFeatures(face(0.01, 0), undefined, "right")!;
    expect(f).toHaveLength(16);
    expect(f[7]).toBe(0);
    expect(f[8]).toBe(0);
  });
  test("まばたき判定も選んだ目だけで行う（もう片方を閉じていてもよい）", () => {
    const lm = face(0, 0, 0.01, 0.0001); // 左目を閉じている
    expect(eyeOpenness(lm, "right")).toBeCloseTo(0.2);
    expect(eyeOpenness(lm, "left")).toBeLessThan(0.01);
  });
});
