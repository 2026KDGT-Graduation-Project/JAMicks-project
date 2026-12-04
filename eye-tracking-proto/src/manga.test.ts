import { describe, expect, test } from "vitest";
import { PAGES } from "./manga";

describe("仮の漫画のデータ", () => {
  test("8ページあり、どのページにも吹き出しがある", () => {
    expect(PAGES.length).toBe(8);
    for (const p of PAGES) expect(p.panels.some((q) => q.bubbles.length > 0)).toBe(true);
  });
  test("コマはページの中に収まり、重ならない。IDは重複しない", () => {
    const ids = new Set<string>();
    for (const p of PAGES) {
      for (const q of p.panels) {
        expect(ids.has(q.id)).toBe(false);
        ids.add(q.id);
        expect(q.x).toBeGreaterThanOrEqual(0);
        expect(q.y).toBeGreaterThanOrEqual(0);
        expect(q.x + q.w).toBeLessThanOrEqual(1);
        expect(q.y + q.h).toBeLessThanOrEqual(1);
        for (const b of q.bubbles) {
          expect(b.x).toBeGreaterThan(0);
          expect(b.x).toBeLessThan(1);
          expect(b.y).toBeGreaterThan(0);
          expect(b.y).toBeLessThan(1);
        }
      }
      for (const [i, a] of p.panels.entries())
        for (const b of p.panels.slice(i + 1)) {
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          expect(overlap, `${a.id} と ${b.id}`).toBe(false);
        }
    }
  });
  test("読む順：最初のコマは右上（一番上の段で一番右）", () => {
    for (const p of PAGES) {
      const first = p.panels[0];
      const top = Math.min(...p.panels.map((q) => q.y));
      expect(first.y).toBeCloseTo(top);
      const topRow = p.panels.filter((q) => Math.abs(q.y - top) < 0.01);
      expect(first.x + first.w).toBeCloseTo(Math.max(...topRow.map((q) => q.x + q.w)));
    }
  });
});
