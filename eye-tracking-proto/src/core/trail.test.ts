import { describe, expect, test } from "vitest";
import { createTrail } from "./trail";

describe("視線の軌跡（追いかける線）", () => {
  test("指定した時間（1.5秒）より古い点は消える", () => {
    const tr = createTrail(1500);
    tr.push({ x: 0, y: 0 }, 0);
    tr.push({ x: 10, y: 0 }, 1000);
    tr.push({ x: 20, y: 0 }, 2000);
    expect(tr.segments(2000).flat().map((p) => p.x)).toEqual([10, 20]);
  });
  test("視線が取れない間（まばたきなど）で線を切る", () => {
    const tr = createTrail(1500);
    tr.push({ x: 0, y: 0 }, 0);
    tr.push({ x: 1, y: 0 }, 100);
    tr.push(null, 200);
    tr.push({ x: 5, y: 5 }, 300);
    tr.push({ x: 6, y: 5 }, 400);
    expect(tr.segments(400).map((s) => s.map((p) => p.x))).toEqual([[0, 1], [5, 6]]);
  });
  test("新しい点ほど濃い（濃さ 0〜1）", () => {
    const tr = createTrail(1000);
    tr.push({ x: 0, y: 0 }, 0);
    tr.push({ x: 1, y: 0 }, 500);
    tr.push({ x: 2, y: 0 }, 1000);
    const a = tr.segments(1000)[0].map((p) => p.a);
    expect(a[0]).toBeLessThan(a[1]);
    expect(a[2]).toBeCloseTo(1);
  });
  test("clear で全部消える", () => {
    const tr = createTrail(1000);
    tr.push({ x: 0, y: 0 }, 0);
    tr.clear();
    expect(tr.segments(0)).toEqual([]);
  });
});
