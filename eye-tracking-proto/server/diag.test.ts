import { describe, expect, test } from "vitest";
import { diagFileName, validatePayload, MAX_BYTES } from "./diag";

describe("iPhone から届くデータの受け口", () => {
  test("決まった種類（calibration / reading）のデータだけ受け付ける", () => {
    expect(validatePayload({ kind: "calibration", data: { a: 1 } }).ok).toBe(true);
    expect(validatePayload({ kind: "reading", data: [1, 2] }).ok).toBe(true);
    // キャリブレーションの途中（持ち方1つ分ずつ）。途中でアプリが落ちても残るように
    expect(validatePayload({ kind: "partial", data: { phase: "up" } }).ok).toBe(true);
    expect(validatePayload({ kind: "../../etc", data: {} }).ok).toBe(false);
    expect(validatePayload({ kind: "calibration" }).ok).toBe(false);
    expect(validatePayload("text").ok).toBe(false);
    expect(validatePayload(null).ok).toBe(false);
  });

  test("ファイル名はMac側で決める（日時＋種類、使える文字だけ）", () => {
    const name = diagFileName("calibration", new Date(2026, 10, 20, 9, 5, 7), "ab12");
    expect(name).toBe("20261120-090507-calibration-ab12.json");
    expect(diagFileName("reading", new Date(), "zz99")).toMatch(/^\d{8}-\d{6}-reading-zz99\.json$/);
  });

  test("大きすぎるデータは受け付けない（上限5MB）", () => {
    expect(MAX_BYTES).toBe(5 * 1024 * 1024);
  });
});
