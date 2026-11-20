// 1. 幾何で視線を解く。
// 目の位置（カメラ座標・cm）と視線の向きを計算し、視線の線が画面の面（カメラのある面 z=0）と交わる点を求める。
// 距離や頭の向きの影響は計算で処理されるので、丸暗記（回帰）は人ごとのクセと cm→px の変換を受け持つだけになる。
//
// 座標：カメラ座標（cm）。X 右、Y 上、カメラの前方が -Z（MediaPipe の変換行列と同じ）。画像は y が下向き。

export const EYEBALL_R = 1.2; // 眼球の半径（cm）。虹彩は眼球の中心から視線の方向へこれだけ離れている
export const EYE_W = 2.8; // 目尻〜目頭の幅（cm、平均的な値）。人ごとの違いは回帰が吸収する

export type CamInfo = { w: number; h: number; fovDeg: number };
type Px = { x: number; y: number };
/** 画像上（px）の目尻・目頭（画像の左・右）と虹彩の中心 */
export type EyeGeomInput = { imgLeft: Px; imgRight: Px; iris: Px };

/** MediaPipe が頭の姿勢を求めるときと同じ「縦の画角」から焦点距離（px）を出す */
export const focalFor = (c: CamInfo) => c.h / 2 / Math.tan((c.fovDeg * Math.PI) / 360);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * m：facialTransformationMatrixes（4x4・列優先）。回転（頭の向き）と、平行移動の z（顔までの距離）を使う。
 * 返り値：px, py＝画面の面との交点（cm）、d＝顔までの距離（cm）、th, tv＝目の中での視線の角度（横・縦、rad）
 */
export const gazeOnScreenPlane = (eye: EyeGeomInput, m: ArrayLike<number>, cam: CamInfo) => {
  const f = focalFor(cam);
  const cx = cam.w / 2;
  const cy = cam.h / 2;
  const D = Math.abs(m[14]);
  // 目の位置：目尻・目頭の中点の方向に、顔までの距離だけ進んだ点
  const M = { x: (eye.imgLeft.x + eye.imgRight.x) / 2, y: (eye.imgLeft.y + eye.imgRight.y) / 2 };
  const E = { x: ((M.x - cx) / f) * D, y: (-(M.y - cy) / f) * D, z: -D };
  // 虹彩のずれ。横は「目の幅に対する比率」で測る（顔が斜めで目が細く写っても打ち消し合う）
  const ax = { x: eye.imgRight.x - eye.imgLeft.x, y: eye.imgRight.y - eye.imgLeft.y };
  const len = Math.hypot(ax.x, ax.y) || 1;
  const rel = { x: eye.iris.x - M.x, y: eye.iris.y - M.y };
  const along = (rel.x * ax.x + rel.y * ax.y) / len; // px、画像の右向きが正
  const perp = (rel.y * ax.x - rel.x * ax.y) / len; // px、画像の下向きが正
  const dh = (along / len) * EYE_W; // cm
  const dv = (perp / f) * D; // cm
  // 目の中での視線の向き（頭の座標）。頭の正面（カメラの方）が +Z
  const sx = clamp(dh / EYEBALL_R, -0.95, 0.95);
  const sy = clamp(-dv / EYEBALL_R, -0.95, 0.95);
  const sz = Math.sqrt(Math.max(0.05, 1 - sx * sx - sy * sy));
  // 頭の回転でカメラの座標に直す（R の各列が頭の x, y, z 軸）
  const R = (i: number, j: number) => m[j * 4 + i];
  const g = {
    x: R(0, 0) * sx + R(0, 1) * sy + R(0, 2) * sz,
    y: R(1, 0) * sx + R(1, 1) * sy + R(1, 2) * sz,
    z: R(2, 0) * sx + R(2, 1) * sy + R(2, 2) * sz,
  };
  // 視線の線 E + t·g と、画面の面 z = 0 の交点
  const t = -E.z / Math.max(g.z, 0.05);
  return { px: E.x + t * g.x, py: E.y + t * g.y, d: D, th: Math.asin(sx), tv: Math.asin(clamp(dv / EYEBALL_R, -0.95, 0.95)) };
};
