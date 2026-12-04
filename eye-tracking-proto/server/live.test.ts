import { describe, expect, test } from "vitest";
import { createLiveStore, isLocalRequest, MAX_FRAME_BYTES } from "./live";

describe("iPhone のワイプと視線を Mac に映す", () => {
  test("最新の1枚だけを持つ（保存しない、上書き）", () => {
    const s = createLiveStore(() => 1000);
    expect(s.getFrame()).toBeNull();
    s.putFrame(Buffer.from([1, 2, 3]));
    s.putFrame(Buffer.from([4, 5]));
    expect([...s.getFrame()!]).toEqual([4, 5]);
  });

  test("Mac のページが見ている（3秒以内に取りに来た）ときだけ「送って」と返す", () => {
    let now = 0;
    const s = createLiveStore(() => now);
    expect(s.watching()).toBe(false);
    s.markViewed();
    now = 2500;
    expect(s.watching()).toBe(true);
    now = 3500;
    expect(s.watching()).toBe(false);
  });

  test("見るページは、この Mac から直接開いたときだけ（公開URL経由は不可）", () => {
    expect(isLocalRequest({}, "127.0.0.1")).toBe(true);
    expect(isLocalRequest({}, "::1")).toBe(true);
    expect(isLocalRequest({}, "::ffff:127.0.0.1")).toBe(true);
    // Cloudflare のトンネル経由（cloudflared も 127.0.0.1 から来るが、cf- の印が付く）
    expect(isLocalRequest({ "cf-ray": "abc" }, "127.0.0.1")).toBe(false);
    expect(isLocalRequest({ "cf-connecting-ip": "1.2.3.4" }, "127.0.0.1")).toBe(false);
    expect(isLocalRequest({}, "192.168.0.5")).toBe(false);
  });

  test("大きすぎる画像は受け付けない（上限 300KB）", () => {
    expect(MAX_FRAME_BYTES).toBe(300 * 1024);
  });
});

describe("届いた瞬間に Mac のページへ押し出す（取りに行くのを待たない）", () => {
  test("新しい画像・位置が届いたら、つながっている相手にすぐ知らせる", () => {
    const s = createLiveStore(() => 0);
    const got: string[] = [];
    const off = s.subscribe((kind) => got.push(kind));
    s.putFrame(Buffer.from([1]));
    s.putLive({ x: 1 });
    off();
    s.putFrame(Buffer.from([2]));
    expect(got).toEqual(["frame", "live"]);
  });

  test("ページがつながっているあいだは「見ている」", () => {
    let now = 0;
    const s = createLiveStore(() => now);
    const off = s.subscribe(() => {});
    now = 100000;
    expect(s.watching()).toBe(true);
    off();
    expect(s.watching()).toBe(false);
  });
});

import { MONITOR_HTML } from "./live";
describe("Mac のモニターのページ", () => {
  test("軌跡の線（canvas）と、キャリブレーションの点・仮の視線の表示がある", () => {
    expect(MONITOR_HTML).toContain('<canvas id="trail"');
    expect(MONITOR_HTML).toContain("createTrail");
    expect(MONITOR_HTML).toContain("v.target");
    expect(MONITOR_HTML).toContain("v.provisional");
  });
  test("埋め込んだスクリプトが JavaScript として正しい", () => {
    const js = MONITOR_HTML.split("<script>")[1].split("</script>")[0];
    expect(() => new Function(js)).not.toThrow();
  });
});
