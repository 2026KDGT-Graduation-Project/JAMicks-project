import { describe, expect, test } from "vitest";
import { distanceAdvice, distanceCmFromMatrix, DISTANCE_RANGE } from "./distance";

describe("カメラから顔までの距離", () => {
  test("変換行列の z（cm、カメラの前はマイナス）から距離を出す", () => {
    const m = new Array(16).fill(0);
    m[14] = -55.4;
    expect(distanceCmFromMatrix(m)).toBeCloseTo(55.4);
  });

  test("目安は 40〜65cm", () => {
    expect(DISTANCE_RANGE).toEqual({ min: 40, max: 65 });
  });

  test("遠すぎたら「近づいて」", () => {
    const a = distanceAdvice(78)!;
    expect(a.level).toBe("far");
    expect(a.message).toContain("近づいて");
  });

  test("近すぎたら「離れて」", () => {
    const a = distanceAdvice(30)!;
    expect(a.level).toBe("near");
    expect(a.message).toContain("離れて");
  });

  test("目安の範囲ならOK（境目も含む）", () => {
    expect(distanceAdvice(40)!.level).toBe("ok");
    expect(distanceAdvice(52)!.level).toBe("ok");
    expect(distanceAdvice(65)!.level).toBe("ok");
  });

  test("距離が取れないときは null", () => {
    expect(distanceAdvice(null)).toBeNull();
  });
});
