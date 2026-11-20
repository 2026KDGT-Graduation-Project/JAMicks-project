import { describe, expect, test } from "vitest";
import { fitRidge, predictLinear, trainGazeModel, predictGaze } from "./regression";
import { hitPanel, type Panel } from "./panels";
import { createDwellTracker } from "./dwell";
import { buildPageSummary } from "./summary";
import { calibrationPoints, qualityFromError, validationPoints } from "./calibration";
import { eyeFeatures, LM } from "./features";

describe("リッジ回帰", () => {
  test("y = 2a - 3b + 5 を復元できる", () => {
    const X: number[][] = [];
    const y: number[] = [];
    for (let a = 0; a < 5; a++) {
      for (let b = 0; b < 5; b++) {
        X.push([1, a, b]);
        y.push(2 * a - 3 * b + 5);
      }
    }
    const w = fitRidge(X, y, 1e-9);
    expect(predictLinear(w, [1, 10, -4])).toBeCloseTo(2 * 10 + 12 + 5, 4);
  });

  test("視線モデル：特徴量から画面座標を学習して予測できる", () => {
    const samples = [];
    for (let i = 0; i < 60; i++) {
      const h = Math.sin(i) * 0.2 + 0.5;
      const v = Math.cos(i * 1.3) * 0.1;
      const head = Math.sin(i * 0.7) * 0.05;
      samples.push({
        features: [h, v, head],
        target: { x: 1000 * h + 300 * head, y: 2000 * v + 400 },
      });
    }
    const model = trainGazeModel(samples, 1e-6);
    const p = predictGaze(model, [0.6, 0.05, 0.02]);
    expect(p.x).toBeCloseTo(600 + 6, 0);
    expect(p.y).toBeCloseTo(500, 0);
  });
});

describe("コマ判定", () => {
  const panels: Panel[] = [
    { id: "p1-1", x: 0, y: 0, w: 0.5, h: 0.5 },
    { id: "p1-2", x: 0.5, y: 0, w: 0.5, h: 0.5 },
    { id: "p1-3", x: 0, y: 0.5, w: 1, h: 0.5 },
  ];
  test("点を含むコマを返す", () => {
    expect(hitPanel(panels, { x: 0.25, y: 0.25 })).toBe("p1-1");
    expect(hitPanel(panels, { x: 0.75, y: 0.1 })).toBe("p1-2");
    expect(hitPanel(panels, { x: 0.5, y: 0.9 })).toBe("p1-3");
  });
  test("ページの外は null", () => {
    expect(hitPanel(panels, { x: -0.1, y: 0.5 })).toBeNull();
    expect(hitPanel(panels, { x: 0.5, y: 1.2 })).toBeNull();
  });
});

describe("注視時間の集計", () => {
  test("コマごとの注視時間と再訪回数を数える", () => {
    const t = createDwellTracker({ minSwitchMs: 100 }, 0);
    // A を 1000ms → B を 500ms → A に戻って 500ms
    for (let ms = 16; ms <= 1000; ms += 16) t.update("A", ms);
    for (let ms = 1016; ms <= 1500; ms += 16) t.update("B", ms);
    for (let ms = 1516; ms <= 2000; ms += 16) t.update("A", ms);
    const s = t.finish(2000);
    expect(s.pageDwellMs).toBe(2000);
    expect(s.panels.A.dwellMs).toBeGreaterThan(1450);
    expect(s.panels.A.dwellMs).toBeLessThan(1550);
    expect(s.panels.B.dwellMs).toBeGreaterThan(450);
    expect(s.panels.A.revisits).toBe(1);
    expect(s.panels.B.revisits).toBe(0);
  });

  test("一瞬だけ別のコマに飛んだノイズは切り替えとみなさない", () => {
    const t = createDwellTracker({ minSwitchMs: 100 }, 0);
    for (let ms = 16; ms <= 480; ms += 16) t.update("A", ms);
    t.update("B", 496);
    t.update("B", 512); // 32ms だけ B
    for (let ms = 528; ms <= 1008; ms += 16) t.update("A", ms);
    const s = t.finish(1008);
    expect(s.panels.B).toBeUndefined();
    expect(s.panels.A.revisits).toBe(0);
    expect(s.panels.A.dwellMs).toBe(1008);
  });

  test("ページの外（null）を見ていた時間はどのコマにも入れない", () => {
    const t = createDwellTracker({ minSwitchMs: 100 }, 0);
    for (let ms = 16; ms <= 496; ms += 16) t.update("A", ms);
    for (let ms = 512; ms <= 1008; ms += 16) t.update(null, ms);
    const s = t.finish(1008);
    expect(s.panels.A.dwellMs).toBeLessThan(520);
    expect(s.pageDwellMs).toBe(1008);
  });
});

describe("送信用の集計JSON", () => {
  test("仕様書の形で、全コマを含める（見ていないコマは0）", () => {
    const t = createDwellTracker({ minSwitchMs: 100 }, 0);
    for (let ms = 16; ms <= 800; ms += 16) t.update("p12-1", ms);
    const json = buildPageSummary({
      bookId: "demo",
      page: 12,
      sessionId: "anon",
      panelIds: ["p12-1", "p12-2"],
      dwell: t.finish(800),
      calibrationQuality: "good",
    });
    expect(json).toEqual({
      book_id: "demo",
      page: 12,
      session_id: "anon",
      panels: [
        { panel_id: "p12-1", dwell_ms: 800, revisits: 0 },
        { panel_id: "p12-2", dwell_ms: 0, revisits: 0 },
      ],
      page_dwell_ms: 800,
      calibration_quality: "good",
    });
  });
});

describe("キャリブレーション", () => {
  test("3×3 の9点＋内側の4点＝13点を、画面の端から余白をとって並べる", () => {
    const pts = calibrationPoints(0.1);
    expect(pts).toHaveLength(13);
    expect(pts[0]).toEqual({ x: 0.1, y: 0.1 });
    expect(pts[8]).toEqual({ x: 0.9, y: 0.9 });
    expect(pts).toContainEqual({ x: 0.29, y: 0.71 });
  });
  test("確認用の点は学習用の点と重ならない", () => {
    const cal = calibrationPoints(0.08);
    for (const v of validationPoints()) {
      for (const c of cal) expect(Math.hypot(v.x - c.x, v.y - c.y)).toBeGreaterThan(0.1);
    }
  });
  test("誤差（画面の対角線比）で精度を判定する", () => {
    expect(qualityFromError(0.05)).toBe("good");
    expect(qualityFromError(0.1)).toBe("fair");
    expect(qualityFromError(0.2)).toBe("poor");
  });
});

describe("目の特徴量", () => {
  const face = (irisShift: number) => {
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    // 右目（画像の左側）: 外側 33, 内側 133
    lm[LM.rightOuter] = { x: 0.35, y: 0.4, z: 0 };
    lm[LM.rightInner] = { x: 0.45, y: 0.4, z: 0 };
    lm[LM.rightUpper] = { x: 0.4, y: 0.39, z: 0 };
    lm[LM.rightLower] = { x: 0.4, y: 0.41, z: 0 };
    lm[LM.rightIris] = { x: 0.4 + irisShift, y: 0.4, z: 0 };
    // 左目: 内側 362, 外側 263
    lm[LM.leftInner] = { x: 0.55, y: 0.4, z: 0 };
    lm[LM.leftOuter] = { x: 0.65, y: 0.4, z: 0 };
    lm[LM.leftUpper] = { x: 0.6, y: 0.39, z: 0 };
    lm[LM.leftLower] = { x: 0.6, y: 0.41, z: 0 };
    lm[LM.leftIris] = { x: 0.6 + irisShift, y: 0.4, z: 0 };
    lm[LM.faceLeft] = { x: 0.3, y: 0.5, z: 0 };
    lm[LM.faceRight] = { x: 0.7, y: 0.5, z: 0 };
    lm[LM.forehead] = { x: 0.5, y: 0.2, z: 0 };
    lm[LM.chin] = { x: 0.5, y: 0.8, z: 0 };
    lm[LM.nose] = { x: 0.5, y: 0.5, z: 0 };
    return lm;
  };
  test("虹彩が画像の右に動くと横方向の特徴量が増える", () => {
    const center = eyeFeatures(face(0))!;
    const right = eyeFeatures(face(0.02))!;
    expect(right[0]).toBeGreaterThan(center[0]);
  });
  test("ランドマークが足りなければ null", () => {
    expect(eyeFeatures([])).toBeNull();
  });
});

import { calibMonitorRect, clampRect, defaultFloatRect, monitorHeight, stepSize } from "./layout";

describe("キャリブレーション中のモニター位置", () => {
  const sizes = [
    [1280, 720],
    [1440, 900],
    [1512, 982],
    [1920, 1080],
    [2560, 1440],
  ];
  test.each(sizes)("%i×%i：どの学習点・確認点とも重ならない（点の半径＋余白 40px）", (w, h) => {
    const r = calibMonitorRect(w, h);
    const dots = [...calibrationPoints(0.08), ...validationPoints()].map((p) => ({ x: p.x * w, y: p.y * h }));
    for (const d of dots) {
      const inside = d.x > r.left - 40 && d.x < r.left + r.width + 40 && d.y > r.top - 40 && d.y < r.top + r.height + 40;
      expect(inside, `点 (${d.x}, ${d.y})`).toBe(false);
    }
  });
  test("画面の下端に収まり、以前（240px）より大きい", () => {
    const r = calibMonitorRect(1440, 900);
    expect(r.top + r.height).toBeLessThanOrEqual(900);
    expect(r.width).toBeGreaterThanOrEqual(340);
  });
});

describe("カメラ窓の大きさと位置", () => {
  test("大きさは 240 / 360 / 480 / 640 の段階で切り替え、端で止まる", () => {
    expect(stepSize(360, +1)).toBe(480);
    expect(stepSize(360, -1)).toBe(240);
    expect(stepSize(640, +1)).toBe(640);
    expect(stepSize(240, -1)).toBe(240);
    expect(stepSize(400, +1)).toBe(480); // 段階の間なら近い次の段階へ
  });
  test("高さは映像の16:9（操作ボタンは映像の上に重ねる）", () => {
    expect(monitorHeight(480)).toBe(270);
  });
  test("画面からはみ出したら内側に戻す", () => {
    const r = clampRect({ left: 1300, top: 850, width: 480 }, 1440, 900);
    expect(r.left + 480).toBeLessThanOrEqual(1440);
    expect(r.top + monitorHeight(480)).toBeLessThanOrEqual(900);
    expect(clampRect({ left: -50, top: -10, width: 480 }, 1440, 900)).toMatchObject({ left: 0, top: 0 });
  });
  test("画面より大きい幅は画面に収まるまで縮める", () => {
    expect(clampRect({ left: 0, top: 0, width: 640 }, 500, 900).width).toBeLessThanOrEqual(500);
  });
  test("既定は右下、幅480", () => {
    const r = defaultFloatRect(1440, 900);
    expect(r.width).toBe(480);
    expect(r.left + 480).toBe(1440 - 12);
    expect(r.top + monitorHeight(480)).toBe(900 - 12);
  });
});
