import { describe, expect, test } from "vitest";
import { createPursuit } from "./pursuit";
import { foldsOf, selectModel } from "./select";
import { rejectByResidual } from "./calibrate-more";
import { appendStore, fromStored, parseStore, toStored, STORE_VERSION } from "./store";
import { learningCurve, curveVerdict } from "./curve";
import { distanceAdvice, rangeFor } from "./distance";
import type { GazeSample } from "./regression";

describe("1. 動く点を目で追う学習", () => {
  const P = createPursuit(20000, 0.08);

  test("左上から始まり、5段のジグザグで右下に着く", () => {
    expect(P.at(0)).toEqual({ x: 0.08, y: 0.08 });
    const end = P.at(20000);
    expect(end.x).toBeCloseTo(0.92);
    expect(end.y).toBeCloseTo(0.92);
  });

  test("点は余白の内側だけを、なめらかに動く", () => {
    let prev = P.at(0);
    for (let t = 0; t <= 20000; t += 50) {
      const q = P.at(t);
      expect(q.x).toBeGreaterThanOrEqual(0.08 - 1e-9);
      expect(q.x).toBeLessThanOrEqual(0.92 + 1e-9);
      expect(q.y).toBeGreaterThanOrEqual(0.08 - 1e-9);
      expect(q.y).toBeLessThanOrEqual(0.92 + 1e-9);
      expect(Math.hypot(q.x - prev.x, q.y - prev.y)).toBeLessThan(0.05);
      prev = q;
    }
  });

  test("動き始めと曲がり角の直後（目が追いつく前）は記録しない", () => {
    expect(P.usable(300)).toBe(false);
    expect(P.usable(2000)).toBe(true);
    const corner = P.corners[0];
    expect(P.usable(corner + 100)).toBe(false);
    expect(P.usable(corner + 700)).toBe(true);
  });

  test("区画ごとのグループ名（段と横位置）が付く", () => {
    expect(P.groupAt(2000)).toMatch(/^r0-c\d$/);
    expect(P.groupAt(19000)).toMatch(/^r4-c\d$/);
  });
});

// グループ付きの学習データ（30グループ、点の位置はすべて違う）
const groupedData = () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const out: GazeSample[] = [];
  for (let i = 0; i < 600; i++) {
    const x = (i % 100) / 100;
    const y = Math.floor(i / 100) / 6;
    out.push({
      features: [x + rnd() * 0.01, y + rnd() * 0.01, rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), rnd(), 0, 0, 0, 0, 0],
      target: { x: x * 1000, y: y * 1000 },
      group: `g${Math.floor(i / 20)}`,
    });
  }
  return out;
};

describe("グループ単位の交差検証", () => {
  test("同じグループは必ず同じ組に入り、組は最大10", () => {
    const folds = foldsOf(groupedData(), 10);
    expect(folds.length).toBeLessThanOrEqual(10);
    const where = new Map<string, number>();
    folds.forEach((f, i) => f.forEach((s) => {
      const g = s.group!;
      if (where.has(g)) expect(where.get(g)).toBe(i);
      where.set(g, i);
    }));
  });

  test("動く点のデータ（位置がすべて違う）でもモデルを選べる", () => {
    const r = selectModel(groupedData());
    expect(r.cvError).toBeLessThan(60);
  });
});

describe("外れ値の除去（予測とのずれで判定）", () => {
  test("学習結果から大きく外れたデータだけ捨てる", () => {
    const good = groupedData();
    const bad: GazeSample[] = [0, 1, 2, 3, 4].map((i) => ({
      features: [0.1 * i, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      target: { x: 900 - i * 100, y: 50 },
      group: "bad",
    }));
    const kept = rejectByResidual([...good, ...bad], 1);
    expect(kept.filter((s) => s.group === "bad")).toHaveLength(0);
    expect(kept.length).toBeGreaterThan(good.length * 0.95);
  });
});

describe("2. 学習データを貯める", () => {
  const screen = { w: 1000, h: 500 };
  const samples: GazeSample[] = [{ features: [1, 2], target: { x: 250, y: 100 }, group: "r0-c1" }];

  test("保存するときは画面に対する比率にし、読むときは今の画面のpxに戻す", () => {
    const stored = toStored(samples, screen, "s1");
    expect(stored[0].target).toEqual({ x: 0.25, y: 0.2 });
    expect(stored[0].group).toBe("s1:r0-c1");
    const back = fromStored(stored, { w: 2000, h: 1000 });
    expect(back[0].target).toEqual({ x: 500, y: 200 });
  });

  test("上限を超えたら古いものから消す", () => {
    const a = toStored(samples, screen, "old");
    const b = toStored(samples, screen, "new");
    const merged = appendStore([...a, ...a], b, 2);
    expect(merged).toHaveLength(2);
    expect(merged[1].group).toBe("new:r0-c1");
  });

  test("形式の違う保存データや壊れたデータは使わない", () => {
    expect(parseStore("{bad json")).toEqual([]);
    expect(parseStore(JSON.stringify({ version: "old", samples: [{}] }))).toEqual([]);
    const ok = JSON.stringify({ version: STORE_VERSION, samples: toStored(samples, screen, "s") });
    expect(parseStore(ok)).toHaveLength(1);
  });
});

describe("3. 学習を増やして効くか", () => {
  test("半分のデータと全部のデータで誤差を比べる（全部のほうが小さいか同じ）", () => {
    const c = learningCurve(groupedData(), 1, [0, 1]);
    expect(c.full).toBeLessThanOrEqual(c.half * 1.05);
  });

  test("判定：全部で1割以上良くなれば「増やすと伸びる」、そうでなければ「頭打ち」", () => {
    expect(curveVerdict({ half: 200, full: 150 })).toBe("grow");
    expect(curveVerdict({ half: 200, full: 190 })).toBe("plateau");
  });
});

describe("スマホとPCで距離の目安を変える", () => {
  test("スマホは 25〜45cm、PCは 40〜65cm", () => {
    expect(rangeFor("phone")).toEqual({ min: 25, max: 45 });
    expect(rangeFor("desktop")).toEqual({ min: 40, max: 65 });
  });
  test("スマホで 50cm なら近づいて、PCなら OK", () => {
    expect(distanceAdvice(50, rangeFor("phone"))!.level).toBe("far");
    expect(distanceAdvice(50, rangeFor("desktop"))!.level).toBe("ok");
  });
});

describe("しっかりモード：縦のジグザグ", () => {
  const V = createPursuit(20000, 0.08, "cols");

  test("左上から始まり、縦に5列ジグザグで右下に着く", () => {
    expect(V.at(0)).toEqual({ x: 0.08, y: 0.08 });
    expect(V.at(2000).x).toBeCloseTo(0.08); // 最初は縦に下りていく
    expect(V.at(2000).y).toBeGreaterThan(0.08);
    const end = V.at(20000);
    expect(end.x).toBeCloseTo(0.92);
    expect(end.y).toBeCloseTo(0.92);
  });

  test("グループ名は横のジグザグと重ならない（列と縦位置）", () => {
    expect(V.groupAt(2000)).toMatch(/^v0-r\d$/);
    expect(V.groupAt(19000)).toMatch(/^v4-r\d$/);
  });

  test("向きを指定しなければ今まで通り横のジグザグ", () => {
    const H = createPursuit(20000, 0.08);
    expect(H.at(2000).y).toBeCloseTo(0.08);
  });
});

import { blockOf } from "./select";

describe("時間でまとめて抜いて比べる", () => {
  test("動く点は「段」ごと（同じ段の区画は同じまとまり）", () => {
    const s = (group: string): GazeSample => ({ features: [0], target: { x: 0, y: 0 }, group });
    expect(blockOf(s("r0-c1"))).toBe(blockOf(s("r0-c5")));
    expect(blockOf(s("r0-c1"))).not.toBe(blockOf(s("r1-c1")));
    expect(blockOf(s("v2-r3"))).toBe("v2");
    expect(blockOf(s("2026-11-20T10:00-thorough:r3-c2"))).toBe("2026-11-20T10:00-thorough:r3");
  });

  test("止まった点は点ごと", () => {
    const a: GazeSample = { features: [0], target: { x: 10, y: 20 } };
    const b: GazeSample = { features: [0], target: { x: 30, y: 20 } };
    expect(blockOf(a)).not.toBe(blockOf(b));
  });

  test("同じ段のデータは必ず同じ組に入る", () => {
    const data: GazeSample[] = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) data.push({ features: [r, c], target: { x: c, y: r }, group: `r${r}-c${c}` });
    const folds = foldsOf(data, 10);
    for (const f of folds) expect(new Set(f.map((x) => x.group!.split("-")[0])).size).toBe(1);
  });
});
