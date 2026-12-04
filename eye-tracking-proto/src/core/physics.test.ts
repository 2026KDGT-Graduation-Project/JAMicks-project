import { describe, expect, test } from "vitest";
import { fitPhysics, predictPhysics, physicsHit, nelderMead, type ArkitRaw } from "./physics";
import { predictGaze, trainGazeModel } from "./regression";

// ---- 仮想の iPhone と顔（単位 cm、カメラ座標：X 右、Y 上、カメラの前方 -Z）
const PX = 0.0166; // 1px が何 cm か
const W = 428;
const H = 900;
const screenToCam = (u: number, v: number): [number, number, number] => [(u - W / 2) * PX, -(v * PX + 0.6), 0];

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: V3): V3 => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
// 頭の回転（うなずき＝x軸まわり pitch、首振り＝y軸まわり yaw）。列優先の 3x3
const rotation = (pitch: number, yaw: number) => {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  // R = Rx(pitch) · Ry(yaw)
  const r = [
    [cy, 0, sy],
    [sp * sy, cp, -sp * cy],
    [-cp * sy, sp, cp * cy],
  ];
  return [r[0][0], r[1][0], r[2][0], r[0][1], r[1][1], r[2][1], r[0][2], r[1][2], r[2][2]];
};
const mul = (R: number[], v: V3): V3 => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
const mulT = (R: number[], v: V3): V3 => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];

/** 画面の点 (u, v) を見ているときに ARKit が返すデータ。目の回転は横 0.6 倍・縦 0.5 倍に小さく見積もられる（ARKit のクセ） */
const observe = (u: number, v: number, pitchDeg: number): ArkitRaw => {
  const R = rotation((pitchDeg * Math.PI) / 180, 0.03);
  const head: V3 = [0.5, -7, -28];
  const T = screenToCam(u, v);
  const eye = (side: number) => {
    const p = sub(head, mul(R, [-side * 3.1, -3, 0])) as V3; // 目の位置（カメラ座標）
    const dc = norm(sub(T, p)); // 本当の視線（カメラ座標）
    const dh = mulT(R, dc); // 顔の座標での視線
    const a = Math.atan2(dh[0], dh[2]) * 0.6 + 0.02;
    const b = Math.asin(dh[1]) * 0.5 - 0.03;
    const d: V3 = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
    return { p: [p[0] / 100, p[1] / 100, p[2] / 100] as V3, d };
  };
  return { R, right: eye(1), left: eye(-1) };
};

const grid = (pitchDeg: number, n = 6) => {
  const out: { raw: ArkitRaw; target: { x: number; y: number } }[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const u = 30 + (i * (W - 60)) / (n - 1);
    const v = 40 + (j * (H - 80)) / (n - 1);
    out.push({ raw: observe(u, v, pitchDeg), target: { x: u, y: v } });
  }
  return out;
};

describe("物理モデル：持つ角度は計算で処理し、目の回転の大きさだけ人ごとに補正する", () => {
  const train = [...grid(-6), ...grid(0), ...grid(6)];
  const heldOut = grid(14); // 学習していない角度

  test("最適化（ネルダー・ミード法）で簡単な関数の最小を見つけられる", () => {
    const r = nelderMead((x) => (x[0] - 3) ** 2 + (x[1] + 1) ** 2, [0, 0], [1, 1], 400);
    expect(r[0]).toBeCloseTo(3, 2);
    expect(r[1]).toBeCloseTo(-1, 2);
  });

  test("ARKit の小さく見積もるクセ（横 0.6 倍・縦 0.5 倍）を補正する倍率を見つける", () => {
    const m = fitPhysics(train, "both");
    console.log(`[数値] 見つけた補正：横 ×${m.theta.gH.toFixed(2)}（正解 ×1.67）、縦 ×${m.theta.gV.toFixed(2)}（正解 ×2.00）`);
    expect(m.theta.gH).toBeGreaterThan(1.4);
    expect(m.theta.gH).toBeLessThan(1.95);
    expect(m.theta.gV).toBeGreaterThan(1.6);
    expect(m.theta.gV).toBeLessThan(2.4);
  });

  test("学習していない角度（14°）でも当たる。丸暗記（交点の回帰）より大幅に良い", () => {
    const m = fitPhysics(train, "both");
    const errOf = (pred: (r: ArkitRaw) => { x: number; y: number } | null) =>
      heldOut.reduce((s, t) => {
        const p = pred(t.raw)!;
        return s + Math.hypot(p.x - t.target.x, p.y - t.target.y);
      }, 0) / heldOut.length;
    const physics = errOf((r) => predictPhysics(m, r));
    // 比較：補正なしの交点を丸暗記する今までのやり方
    const plain = { gH: 1, gV: 1, oH: 0, oV: 0 };
    const feat = (r: ArkitRaw) => {
      const h = physicsHit(r, plain, "both")!;
      return [h[0], h[1]];
    };
    const reg = trainGazeModel(train.map((t) => ({ features: feat(t.raw), target: t.target })), 0.01);
    const regression = errOf((r) => predictGaze(reg, feat(r)));
    console.log(`[数値] 学習していない角度での誤差：物理モデル ${physics.toFixed(1)}px ／ 丸暗記 ${regression.toFixed(1)}px`);
    expect(physics).toBeLessThan(15);
    expect(physics).toBeLessThan(regression * 0.5);
  });

  test("片目のモデルはその目だけで計算する", () => {
    const m = fitPhysics(train, "right");
    const r = heldOut[10].raw;
    const broken: ArkitRaw = { ...r, left: { p: [9, 9, 9], d: [0, 0, 1] } };
    expect(predictPhysics(m, broken)).toEqual(predictPhysics(m, r));
  });
});

import { arkitRaw, type ArkitMessage } from "./arkit";
import { crossValidatePhysics } from "./physics";
import { collectClickSamples } from "./calibrate-more";

describe("物理モデルのつなぎ込み", () => {
  test("ARKit のメッセージから生の値（顔の回転・目の位置・目の向き）を取り出す。無ければ null", () => {
    const e = { yaw: 0, pitch: 0, hit: null, blink: 0, lookUp: 0, lookDown: 0 };
    const base: ArkitMessage = { t: 0, head: { yaw: 0, pitch: 0, roll: 0, pos: [0, 0, -0.3] }, eyes: { right: { ...e }, left: { ...e } } };
    expect(arkitRaw(base)).toBeNull();
    const full: ArkitMessage = {
      ...base,
      head: { ...base.head, R: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
      eyes: { right: { ...e, pos: [0.03, 0, -0.3], dir: [0, 0, 1] }, left: { ...e, pos: [-0.03, 0, -0.3], dir: [0, 0, 1] } },
    };
    expect(arkitRaw(full)).toEqual({ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], right: { p: [0.03, 0, -0.3], d: [0, 0, 1] }, left: { p: [-0.03, 0, -0.3], d: [0, 0, 1] } });
  });

  test("時間でまとめて抜いて当てる比べ方で、物理モデルの誤差を出せる", () => {
    const train = [...grid(-6), ...grid(0), ...grid(6)].map((s, i) => ({ ...s, features: [] as number[], group: `r${Math.floor(i / 6)}-c${i % 6}` }));
    const e = crossValidatePhysics(train, "both");
    expect(Number.isFinite(e)).toBe(true);
    expect(e).toBeLessThan(20);
  });

  test("クリック補正のデータにも生の値を引き継ぐ", () => {
    const raw = grid(0)[0].raw;
    const s = collectClickSamples([{ features: [1], at: 200, raw }], { x: 5, y: 6, at: 500 });
    expect(s[0].raw).toBe(raw);
  });
});
