import { describe, expect, test } from "vitest";
import { gazeOnScreenPlane, EYEBALL_R, focalFor, type EyeGeomInput } from "./geometry";

// 仮想カメラ：縦長 1080x1920、MediaPipe と同じ縦の画角 63°
const cam = { w: 1080, h: 1920, fovDeg: 63 };
const f = focalFor(cam);
const cx = cam.w / 2;
const cy = cam.h / 2;
type V3 = { x: number; y: number; z: number };
// カメラ座標（cm）：X 右、Y 上、カメラの前方は -Z。画像は y が下向き
const project = (p: V3) => ({ x: cx + (p.x / -p.z) * f, y: cy - (p.y / -p.z) * f });

/**
 * 目（目尻・目頭の中点）が E にあり、画面の面（z=0）上の点 T を見ているときの、
 * 画像上の目尻・目頭・虹彩の位置を作る（頭はまっすぐ、目の幅 2.8cm）
 */
const makeEye = (E: V3, T: V3): EyeGeomInput => {
  const g = { x: T.x - E.x, y: T.y - E.y, z: T.z - E.z };
  const n = Math.hypot(g.x, g.y, g.z);
  const gx = g.x / n;
  const gy = g.y / n;
  // 頭まっすぐなので目の中の向き＝視線の向き。虹彩は眼球の半径ぶん、その方向へずれる
  const iris = { x: E.x + EYEBALL_R * gx, y: E.y + EYEBALL_R * gy, z: E.z };
  return {
    imgLeft: project({ x: E.x - 1.4, y: E.y, z: E.z }),
    imgRight: project({ x: E.x + 1.4, y: E.y, z: E.z }),
    iris: project(iris),
  };
};
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const pose = (depth: number) => {
  const m = [...identity, 0, 0, -depth, 1];
  return m;
};

describe("幾何：視線の線と画面の面（z=0）の交点を求める", () => {
  for (const depth of [25, 32, 45]) {
    test(`顔まで ${depth}cm でも、見ている点を 0.5cm 以内で求められる`, () => {
      const E = { x: 1.5, y: 2, z: -depth };
      for (const T of [
        { x: 0, y: -3, z: 0 },
        { x: -3, y: -8, z: 0 },
        { x: 3, y: -13, z: 0 },
      ]) {
        const r = gazeOnScreenPlane(makeEye(E, T), pose(depth), cam);
        expect(Math.hypot(r.px - T.x, r.py - T.y)).toBeLessThan(0.5);
      }
    });
  }

  test("同じ点を見ていれば、距離が変わっても交点はほぼ同じ（丸暗記と違い距離に強い）", () => {
    const T = { x: -2, y: -10, z: 0 };
    const near = gazeOnScreenPlane(makeEye({ x: 0, y: 2, z: -25 }, T), pose(25), cam);
    const far = gazeOnScreenPlane(makeEye({ x: 0, y: 2, z: -45 }, T), pose(45), cam);
    expect(Math.hypot(near.px - far.px, near.py - far.py)).toBeLessThan(0.6);
  });

  test("距離（cm）と、目の中での視線の角度も返す", () => {
    const r = gazeOnScreenPlane(makeEye({ x: 0, y: 0, z: -30 }, { x: 0, y: 0, z: 0 }), pose(30), cam);
    expect(r.d).toBeCloseTo(30);
    expect(Math.abs(r.th)).toBeLessThan(0.02);
    expect(Math.abs(r.tv)).toBeLessThan(0.02);
  });

  test("首を左右に振っていても、頭の回転を使って交点を求められる", () => {
    // 頭を y 軸まわりに 15° 回転。目の中の向き＝頭の向きで回したもの
    const a = (15 * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const m = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, -30, 1]; // 列優先
    const E = { x: 0, y: 2, z: -30 };
    const T = { x: 2, y: -8, z: 0 };
    // 視線（カメラ座標）を頭の座標に戻して、目の中の虹彩のずれを作る
    const g = { x: T.x - E.x, y: T.y - E.y, z: T.z - E.z };
    const n = Math.hypot(g.x, g.y, g.z);
    const gh = { x: (c * g.x - s * g.z) / n, y: g.y / n };
    // 目尻・目頭は頭の x 軸方向に並ぶ（回転で奥行きがつく）
    const ax = { x: c, z: -s }; // 頭の x 軸（行列の1列目）
    const eye: EyeGeomInput = {
      imgLeft: project({ x: E.x - 1.4 * ax.x, y: E.y, z: E.z - 1.4 * ax.z }),
      imgRight: project({ x: E.x + 1.4 * ax.x, y: E.y, z: E.z + 1.4 * ax.z }),
      iris: project({ x: E.x + EYEBALL_R * gh.x * ax.x, y: E.y + EYEBALL_R * gh.y, z: E.z + EYEBALL_R * gh.x * ax.z }),
    };
    const r = gazeOnScreenPlane(eye, m, cam);
    expect(Math.hypot(r.px - T.x, r.py - T.y)).toBeLessThan(1.0);
  });
});
