import { describe, expect, test } from "vitest";
import { restoreMissing } from "./backup-sync";

describe("iPhone 側の保存が消えていたら Mac の控えから戻す", () => {
  test("無いものだけ Mac から取ってきて入れる。あるものはそのまま", async () => {
    const local = new Map<string, string>([["a", "LOCAL"]]);
    const mac: Record<string, string> = { a: "MAC-A", b: "MAC-B" };
    const asked: string[] = [];
    const n = await restoreMissing(
      ["a", "b", "c"],
      { get: (k) => local.get(k) ?? null, set: (k, v) => void local.set(k, v) },
      async (k) => (asked.push(k), mac[k] ?? null),
    );
    expect(n).toBe(1);
    expect(asked).toEqual(["b", "c"]);
    expect(local.get("a")).toBe("LOCAL");
    expect(local.get("b")).toBe("MAC-B");
    expect(local.has("c")).toBe(false);
  });
  test("Mac につながらなくても止まらない", async () => {
    const n = await restoreMissing(["x"], { get: () => null, set: () => {} }, async () => {
      throw new Error("offline");
    });
    expect(n).toBe(0);
  });
});
