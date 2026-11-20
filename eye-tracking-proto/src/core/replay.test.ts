import { describe, expect, test } from "vitest";
import { createTraceRecorder, positionAt, trailWindow } from "./replay";

describe("視線の動きの記録と再生", () => {
  test("記録は間隔を空けて間引く（33msごと）", () => {
    const r = createTraceRecorder(33);
    for (let t = 0; t <= 100; t += 10) r.push(t, { x: t / 100, y: 0.5 });
    expect(r.get().map((p) => p.t)).toEqual([0, 40, 80]);
  });

  test("途中の時刻は前後の点から補間する", () => {
    const trace = [
      { t: 0, p: { x: 0, y: 0 } },
      { t: 100, p: { x: 1, y: 0.5 } },
    ];
    expect(positionAt(trace, 50)).toEqual({ x: 0.5, y: 0.25 });
    expect(positionAt(trace, 100)).toEqual({ x: 1, y: 0.5 });
  });

  test("顔が取れていなかった時間（null）は位置なし", () => {
    const trace = [
      { t: 0, p: { x: 0, y: 0 } },
      { t: 100, p: null },
      { t: 200, p: { x: 1, y: 1 } },
    ];
    expect(positionAt(trace, 150)).toBeNull();
    expect(positionAt(trace, 200)).toEqual({ x: 1, y: 1 });
  });

  test("記録の範囲外は null", () => {
    const trace = [{ t: 100, p: { x: 0, y: 0 } }];
    expect(positionAt(trace, 50)).toBeNull();
    expect(positionAt([], 0)).toBeNull();
  });

  test("軌跡は指定した時刻から windowMs 前までの点", () => {
    const trace = [0, 100, 200, 300, 400].map((t) => ({ t, p: { x: t, y: 0 } }));
    expect(trailWindow(trace, 350, 200).map((q) => q.t)).toEqual([200, 300]);
  });
});
