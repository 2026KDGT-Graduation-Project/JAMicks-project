import { describe, expect, test } from "vitest";
import { createAutoEyeSelector } from "./autoeye";
import { eyeFeatures, eyeFeaturesAll, LM } from "./features";

const run = (sel: ReturnType<typeof createAutoEyeSelector>, from: number, to: number, rightClosed: boolean, leftClosed: boolean) => {
  let mode = sel.current();
  for (let t = from; t <= to; t += 33) mode = sel.push({ rightClosed, leftClosed }, t);
  return mode;
};

describe("自動：片目が閉じ続けたら開いているほうに固定", () => {
  test("最初は両目", () => {
    expect(createAutoEyeSelector().current()).toBe("both");
  });

  test("右目が1.5秒以上閉じていたら左目に固定", () => {
    const s = createAutoEyeSelector();
    run(s, 0, 1000, false, false);
    expect(run(s, 1033, 2700, true, false)).toBe("left");
  });

  test("左目が閉じ続けたら右目に固定", () => {
    const s = createAutoEyeSelector();
    expect(run(s, 0, 1800, false, true)).toBe("right");
  });

  test("ウインク程度（0.5秒）では切り替えない", () => {
    const s = createAutoEyeSelector();
    run(s, 0, 500, true, false);
    expect(run(s, 533, 1500, false, false)).toBe("both");
  });

  test("両目とも閉じているときは今のまま", () => {
    const s = createAutoEyeSelector();
    run(s, 0, 1800, true, false); // 左目に固定
    expect(run(s, 1833, 4000, true, true)).toBe("left");
  });

  test("固定したあと、両目が3秒開き続けたら両目に戻る（1秒では戻らない）", () => {
    const s = createAutoEyeSelector();
    run(s, 0, 1800, true, false);
    expect(run(s, 1833, 2833, false, false)).toBe("left");
    expect(run(s, 2866, 5000, false, false)).toBe("both");
  });
});

describe("両目用・右目用・左目用の特徴量を同時に作る", () => {
  const lm = Array.from({ length: 478 }, (_, i) => ({ x: 0.3 + ((i * 37) % 100) / 250, y: 0.3 + ((i * 53) % 100) / 250, z: 0 }));
  lm[LM.rightOuter] = { x: 0.35, y: 0.4, z: 0 };
  lm[LM.rightInner] = { x: 0.45, y: 0.4, z: 0 };
  lm[LM.leftInner] = { x: 0.55, y: 0.4, z: 0 };
  lm[LM.leftOuter] = { x: 0.65, y: 0.4, z: 0 };

  test("1つずつ作った場合と同じ値になる", () => {
    const all = eyeFeaturesAll(lm)!;
    expect(all.both).toEqual(eyeFeatures(lm, undefined, "both"));
    expect(all.right).toEqual(eyeFeatures(lm, undefined, "right"));
    expect(all.left).toEqual(eyeFeatures(lm, undefined, "left"));
  });
});
