import { describe, expect, test } from "vitest";
import { toDevice, fromDevice, deviceSize } from "./orientation";

// スマホ本体の縦向きの大きさ：幅 400・高さ 800。カメラは本体の上端
const W = 400;
const H = 800;

describe("画面の向きと、スマホ本体の縦向き座標の変換", () => {
  test("縦（0°）ならそのまま", () => {
    expect(toDevice({ x: 10, y: 20 }, 0, W, H)).toEqual({ x: 10, y: 20 });
    expect(deviceSize(0, W, H)).toEqual({ w: 400, h: 800 });
  });

  test("左に倒した横（90°）：本体の上端（カメラ側）が画面の左になる", () => {
    // 横画面の大きさは 幅 800・高さ 400
    expect(deviceSize(90, H, W)).toEqual({ w: 400, h: 800 });
    // 横画面の左上（0,0）は、本体の右上（400,0）
    expect(toDevice({ x: 0, y: 0 }, 90, H, W)).toEqual({ x: 400, y: 0 });
    // 横画面の左下（0,400）は、本体の左上（0,0）＝カメラの近く
    expect(toDevice({ x: 0, y: 400 }, 90, H, W)).toEqual({ x: 0, y: 0 });
  });

  test("右に倒した横（-90° / 270°）：本体の上端が画面の右になる", () => {
    expect(toDevice({ x: 800, y: 0 }, -90, H, W)).toEqual({ x: 0, y: 0 });
    expect(toDevice({ x: 800, y: 0 }, 270, H, W)).toEqual({ x: 0, y: 0 });
  });

  test("逆さ（180°）", () => {
    expect(toDevice({ x: 0, y: 0 }, 180, W, H)).toEqual({ x: 400, y: 800 });
  });

  test("戻す変換はちょうど逆", () => {
    for (const a of [0, 90, -90, 180, 270]) {
      const [vw, vh] = a % 180 === 0 ? [W, H] : [H, W];
      const p = { x: 123, y: 45 };
      const back = fromDevice(toDevice(p, a, vw, vh), a, vw, vh);
      expect(back.x).toBeCloseTo(p.x);
      expect(back.y).toBeCloseTo(p.y);
    }
  });
});
