// 画面の向き（縦・横・逆さ）と、スマホ本体の縦向き座標の変換。
// 視線の計算・学習は常に「本体の縦向き座標」（カメラが上端）で行い、表示するときだけ今の向きに回す。
// こうすると、縦でキャリブレーションして横で読んでも（逆も）ずれない。
// angle は screen.orientation.angle と同じ：0＝縦、90＝左に倒した横（本体の上端が左）、270（-90）＝右に倒した横、180＝逆さ。
import type { Point } from "./regression";

const norm = (a: number) => ((Math.round(a) % 360) + 360) % 360;

/** 今の画面（幅 vw・高さ vh）から、本体の縦向きの大きさ */
export const deviceSize = (angle: number, vw: number, vh: number) =>
  norm(angle) % 180 === 90 ? { w: vh, h: vw } : { w: vw, h: vh };

/** 今の画面の座標 → 本体の縦向き座標 */
export const toDevice = (p: Point, angle: number, vw: number, vh: number): Point => {
  const { w, h } = deviceSize(angle, vw, vh);
  switch (norm(angle)) {
    case 90:
      return { x: w - p.y, y: p.x };
    case 270:
      return { x: p.y, y: h - p.x };
    case 180:
      return { x: w - p.x, y: h - p.y };
    default:
      return { x: p.x, y: p.y };
  }
};

/** 本体の縦向き座標 → 今の画面の座標 */
export const fromDevice = (p: Point, angle: number, vw: number, vh: number): Point => {
  const { w, h } = deviceSize(angle, vw, vh);
  switch (norm(angle)) {
    case 90:
      return { x: p.y, y: w - p.x };
    case 270:
      return { x: h - p.y, y: p.x };
    case 180:
      return { x: w - p.x, y: h - p.y };
    default:
      return { x: p.x, y: p.y };
  }
};
