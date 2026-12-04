import { describe, expect, test } from "vitest";
import { createDrift, miniPursuitAt } from "./drift";

const W = 428;
const H = 879;
const spread = (n: number) => Array.from({ length: n }, (_, i) => ({ x: 40 + ((i * 97) % (W - 80)), y: 40 + ((i * 211) % (H - 80)) }));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("使いながらの補正（視線の予測に、最近わかった「ここを見ていた」で小さな補正をかける）", () => {
  test("何も無ければそのまま", () => {
    const d = createDrift();
    expect(d.apply({ x: 100, y: 200 }, 0)).toEqual({ x: 100, y: 200 });
    expect(d.count(0)).toBe(0);
  });

  test("タップ1回だけなら、そのぶん平行にずらす", () => {
    const d = createDrift();
    d.add({ pred: { x: 200, y: 300 }, target: { x: 230, y: 250 }, t: 0, w: 1 });
    const p = d.apply({ x: 100, y: 600 }, 1000);
    expect(p.x).toBeCloseTo(130, 0);
    expect(p.y).toBeCloseTo(550, 0);
  });

  test("持ち方が変わって全体が下に 80px ずれた → 数回のタップで直る", () => {
    const d = createDrift();
    for (const [i, t] of spread(5).entries()) d.add({ pred: { x: t.x, y: t.y + 80 }, target: t, t: i * 1000, w: 1 });
    for (const t of spread(20)) expect(dist(d.apply({ x: t.x, y: t.y + 80 }, 6000), t)).toBeLessThan(5);
  });

  test("動く点を追ったデータ（たくさん・広い範囲）なら、縦が縮んでいる（0.7倍）のも直す", () => {
    const d = createDrift();
    const shrink = (t: { x: number; y: number }) => ({ x: t.x, y: H / 2 + 0.7 * (t.y - H / 2) });
    for (let i = 0; i < 120; i++) {
      const t = miniPursuitAt(i * 33, 4000, W, H);
      d.add({ pred: shrink(t), target: t, t: i * 33, w: 0.1 });
    }
    const errs = spread(30).map((t) => dist(d.apply(shrink(t), 5000), t));
    expect(Math.max(...errs)).toBeLessThan(25);
  });

  test("古いものほど効かない（5分たつと消える）。新しいずれのほうに合わせる", () => {
    const d = createDrift();
    for (const t of spread(5)) d.add({ pred: { x: t.x - 60, y: t.y }, target: t, t: 0, w: 1 });
    for (const t of spread(5)) d.add({ pred: { x: t.x + 40, y: t.y }, target: t, t: 200000, w: 1 });
    const p = d.apply({ x: 240, y: 400 }, 200000);
    expect(p.x).toBeGreaterThan(195);
    expect(p.x).toBeLessThan(207);
    expect(d.count(600000)).toBe(0);
  });

  test("見ないでタップした（予測と 300px 離れている）ものは捨てる", () => {
    const d = createDrift();
    for (const [i, t] of spread(6).entries()) d.add({ pred: { x: t.x, y: t.y + 30 }, target: t, t: i, w: 1 });
    d.add({ pred: { x: 214, y: 100 }, target: { x: 400, y: 850 }, t: 10, w: 1 }); // 次へボタンを見ずに押した
    const p = d.apply({ x: 200, y: 430 }, 20);
    expect(dist(p, { x: 200, y: 400 })).toBeLessThan(8);
  });

  test("clear で元に戻る", () => {
    const d = createDrift();
    d.add({ pred: { x: 0, y: 0 }, target: { x: 50, y: 50 }, t: 0, w: 1 });
    d.clear();
    expect(d.apply({ x: 10, y: 10 }, 0)).toEqual({ x: 10, y: 10 });
  });
});

describe("ページの切り替わりに出す、動く点の道すじ", () => {
  test("画面の端近くまで（縦横とも 8 割以上）回って、元の場所に戻る", () => {
    const ps = Array.from({ length: 101 }, (_, i) => miniPursuitAt((i / 100) * 4000, 4000, W, H));
    const xs = ps.map((p) => p.x);
    const ys = ps.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(W * 0.8);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(H * 0.8);
    expect(dist(ps[0], ps[100])).toBeLessThan(1);
    for (const p of ps) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(W);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(H);
    }
  });
});
