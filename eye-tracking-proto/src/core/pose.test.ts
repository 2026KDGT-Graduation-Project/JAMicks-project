import { describe, expect, test } from "vitest";
import { relativeTilt, createTiltGuide, TILT_STEPS } from "./pose";

const deg = (d: number) => (d * Math.PI) / 180;
// 列優先の 3x3。x 軸まわり（うなずき）→ y 軸まわり（首振り）
const rot = (nodDeg: number, shakeDeg: number) => {
  const cp = Math.cos(deg(nodDeg)), sp = Math.sin(deg(nodDeg)), cy = Math.cos(deg(shakeDeg)), sy = Math.sin(deg(shakeDeg));
  const r = [
    [cy, 0, sy],
    [sp * sy, cp, -sp * cy],
    [-cp * sy, sp, cp * cy],
  ];
  return [r[0][0], r[1][0], r[2][0], r[0][1], r[1][1], r[2][1], r[0][2], r[1][2], r[2][2]];
};

describe("基準の持ち方からの傾き（顔の座標で、うなずき方向・首振り方向）", () => {
  test("同じなら 0", () => {
    const t = relativeTilt(rot(5, -3), rot(5, -3));
    expect(Math.abs(t.nod)).toBeLessThan(0.01);
    expect(Math.abs(t.shake)).toBeLessThan(0.01);
  });
  test("うなずき方向に 10° 傾けると nod が ±10°、shake はほぼ 0", () => {
    const t = relativeTilt(rot(0, 0), rot(10, 0));
    expect(Math.abs(t.nod)).toBeCloseTo(10, 0);
    expect(Math.abs(t.shake)).toBeLessThan(0.5);
  });
  test("首振り方向に 10° 傾けると shake が ±10°", () => {
    const t = relativeTilt(rot(0, 0), rot(0, 10));
    expect(Math.abs(t.shake)).toBeCloseTo(10, 0);
    expect(Math.abs(t.nod)).toBeLessThan(0.5);
  });
});

describe("矢印の案内：真ん中・上・下・左・右", () => {
  const hold = (g: ReturnType<typeof createTiltGuide>, nod: number, shake: number, from: number, ms: number) => {
    let r = g.push({ nod, shake }, from);
    for (let t = from + 33; t <= from + ms; t += 33) r = g.push({ nod, shake }, t);
    return r;
  };

  test("順番は 真ん中 → 上 → 下 → 左 → 右", () => {
    expect(TILT_STEPS).toEqual(["center", "up", "down", "left", "right"]);
  });

  test("真ん中：上下・左右とも 6° 以内のまま 0.4 秒保てば OK（矢印が濃くなる）", () => {
    const g = createTiltGuide();
    g.setStep("center");
    expect(hold(g, 5, -4, 0, 200).held).toBe(false); // まだ短い
    expect(hold(g, 5, -4, 233, 300).held).toBe(true);
    g.setStep("center");
    expect(hold(g, 8, 0, 1000, 600).inPose).toBe(false); // 6° を超えている
  });

  test("上：うなずき方向に 5° 以上傾けば OK。最初に倒した向きを「上」として覚える", () => {
    const g = createTiltGuide();
    g.setStep("up");
    expect(hold(g, 3, 0, 0, 700).inPose).toBe(false); // 足りない
    expect(hold(g, -6, 7, 800, 700).held).toBe(true); // マイナス側に倒した → それが「上」（首振りが 7° あっても許す）
  });

  test("下：上と逆向きでないと OK にならない", () => {
    const g = createTiltGuide();
    g.setStep("up");
    hold(g, -10, 0, 0, 700);
    g.setStep("down");
    expect(hold(g, -10, 0, 800, 700).inPose).toBe(false); // 上と同じ向き
    expect(hold(g, 18, 0, 1600, 700).held).toBe(true); // 大きめに傾けても OK
  });

  test("左右も同じ（首振り方向。左で覚えた向きの逆が右）", () => {
    const g = createTiltGuide();
    g.setStep("left");
    expect(hold(g, 0, 11, 0, 700).held).toBe(true);
    g.setStep("right");
    expect(hold(g, 0, 11, 800, 700).inPose).toBe(false);
    expect(hold(g, 1, -10, 1600, 700).held).toBe(true);
  });

  test("別の方向にもっと大きく傾いていたら OK にしない（上なのに首振りが 12°）", () => {
    const g = createTiltGuide();
    g.setStep("up");
    expect(hold(g, 10, 12, 0, 700).inPose).toBe(false);
  });

  test("傾けすぎ（30°）は OK にしない", () => {
    const g = createTiltGuide();
    g.setStep("up");
    expect(hold(g, 30, 0, 0, 700).inPose).toBe(false);
  });
});
