import { describe, expect, test } from "vitest";
import { readingOrder, swipeAction, tapAction } from "./reader-nav";

// 日本の漫画は右から左へ読む：左側をタップ／右へスワイプで「次のページ」
describe("漫画リーダーの操作（右開き）", () => {
  test("タップ：左の3分の1で次、右の3分の1で前、真ん中でメニュー", () => {
    expect(tapAction(50, 400)).toBe("next");
    expect(tapAction(350, 400)).toBe("prev");
    expect(tapAction(200, 400)).toBe("menu");
  });
  test("スワイプ：右へ大きく動かすと次、左へなら前、少しだけなら戻す", () => {
    expect(swipeAction(120, 400, 400)).toBe("next");
    expect(swipeAction(-120, 400, 400)).toBe("prev");
    expect(swipeAction(20, 400, 400)).toBe("cancel");
  });
  test("スワイプ：短くても速くはじけば めくる", () => {
    expect(swipeAction(40, 60, 400)).toBe("next");
    expect(swipeAction(-40, 60, 400)).toBe("prev");
  });
});

describe("コマを読んだ順番が、正しい順番どおりか", () => {
  const order = ["a", "b", "c", "d"];
  test("順番どおりなら 1、初めて見た順を返す", () => {
    const r = readingOrder(["a", "a", null, "b", "c", "b", "d"], order);
    expect(r.firstVisits).toEqual(["a", "b", "c", "d"]);
    expect(r.score).toBe(1);
    expect(r.missed).toEqual([]);
  });
  test("逆順なら 0", () => {
    expect(readingOrder(["d", "c", "b", "a"], order).score).toBe(0);
  });
  test("1つ入れ替わっていれば その分だけ下がる。見ていないコマも返す", () => {
    const r = readingOrder(["b", "a", "c"], order);
    expect(r.score).toBeCloseTo(2 / 3);
    expect(r.missed).toEqual(["d"]);
  });
  test("見たコマが1つ以下なら 判定できない（null）", () => {
    expect(readingOrder(["a", "a"], order).score).toBeNull();
  });
});
