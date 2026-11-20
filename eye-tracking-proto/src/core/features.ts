// MediaPipe Face Landmarker（478点）から視線推定用の特徴量を作る。座標は画像の正規化座標

import { headPoseFromMatrix } from "./headpose";
import { gazeOnScreenPlane, type CamInfo } from "./geometry";

type Lm = { x: number; y: number; z?: number };

/** 使うランドマーク番号。左右は「画像上の左右」ではなく本人の左右 */
export const LM = {
  rightOuter: 33,
  rightInner: 133,
  rightUpper: 159,
  rightLower: 145,
  rightIris: 468,
  leftInner: 362,
  leftOuter: 263,
  leftUpper: 386,
  leftLower: 374,
  leftIris: 473,
  faceLeft: 234, // 画像の左端側の頬
  faceRight: 454,
  forehead: 10,
  chin: 152,
  nose: 1,
} as const;

const dist = (a: Lm, b: Lm) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Lm, b: Lm) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * 目尻・目頭を結ぶ線を基準にした虹彩の位置。
 * h：線に沿った位置（画像の左→右に増える）、v：線に垂直な位置（下向きに増える）。
 * 線を基準にするので、顔が傾いても v は変わらない。
 */
const eye = (iris: Lm, imgLeft: Lm, imgRight: Lm) => {
  const ax = imgRight.x - imgLeft.x;
  const ay = imgRight.y - imgLeft.y;
  const len2 = ax * ax + ay * ay;
  const c = mid(imgLeft, imgRight);
  const h = ((iris.x - imgLeft.x) * ax + (iris.y - imgLeft.y) * ay) / len2;
  const v = ((iris.y - c.y) * ax - (iris.x - c.x) * ay) / len2;
  return { h, v };
};

/**
 * まぶた。下を見るとまぶたが下がって目が細くなるので、縦方向（特に下）の強い手がかりになる。
 * open：上下のまぶたの間隔、up：上まぶたの位置（目尻と目頭を結ぶ線からの距離、下向きに増える）。どちらも目の幅で割る。
 */
const lid = (upper: Lm, lower: Lm, imgLeft: Lm, imgRight: Lm) => {
  const ax = imgRight.x - imgLeft.x;
  const ay = imgRight.y - imgLeft.y;
  const len2 = ax * ax + ay * ay;
  const c = mid(imgLeft, imgRight);
  return {
    open: dist(upper, lower) / Math.sqrt(len2),
    up: ((upper.y - c.y) * ax - (upper.x - c.x) * ay) / len2,
  };
};

/** どの目で検知するか（本人から見た右目・左目） */
export type EyeMode = "both" | "right" | "left";

/**
 * 視線推定の特徴量：
 * [目の横, 目の縦, 首振り, うなずき, 頭の位置x, 頭の位置y, 頭の距離z, 左右の目の横の差, 左右の目の縦の差, 目の開き, 上まぶたの位置,
 *  幾何：視線と画面の面の交点x(cm), 交点y(cm), 顔までの距離(cm), 目の中の視線の角度(横), (縦)]
 * matrix（facialTransformationMatrixes）があれば頭の姿勢は3Dで取る。無ければ顔の2D形状からの近似。
 */
export const eyeFeatures = (lm: Lm[], matrix?: ArrayLike<number>, mode: EyeMode = "both", cam?: CamInfo): number[] | null =>
  eyeFeaturesAll(lm, matrix, cam)?.[mode] ?? null;

/** 目・頭・まぶた・幾何の手がかり（0〜15）＋ 学習済みモデルの推定位置（16, 17） */
export const BASE_FEATURE_COUNT = 16;
export const FEATURE_COUNT = 18;

/** 学習済みモデルの推定位置を足す。値が無いときは NaN（欠け）にして、学習・予測で除外できるようにする */
export const withBlaze = (f: number[], pog: { x: number; y: number } | null) => [...f, pog ? pog.x : NaN, pog ? pog.y : NaN];

/** 両目用・右目用・左目用の特徴量を一度に作る（途中で使う目を切り替えても、すぐその目用のモデルが使えるように） */
export const eyeFeaturesAll = (lm: Lm[], matrix?: ArrayLike<number>, cam?: CamInfo): Record<EyeMode, number[]> | null => {
  if (lm.length < 478) return null;
  const r = eye(lm[LM.rightIris], lm[LM.rightOuter], lm[LM.rightInner]);
  const l = eye(lm[LM.leftIris], lm[LM.leftInner], lm[LM.leftOuter]);
  let head: number[];
  if (matrix) {
    const p = headPoseFromMatrix(matrix);
    head = [p.yaw, p.pitch, p.tx, p.ty, p.tz];
  } else {
    const faceW = dist(lm[LM.faceLeft], lm[LM.faceRight]);
    const faceH = dist(lm[LM.forehead], lm[LM.chin]);
    const center = mid(lm[LM.faceLeft], lm[LM.faceRight]);
    const yaw = (lm[LM.nose].x - center.x) / faceW;
    const pitch = (lm[LM.nose].y - mid(lm[LM.forehead], lm[LM.chin]).y) / faceH;
    head = [yaw, pitch, center.x, center.y, faceW];
  }
  const rl = lid(lm[LM.rightUpper], lm[LM.rightLower], lm[LM.rightOuter], lm[LM.rightInner]);
  const ll = lid(lm[LM.leftUpper], lm[LM.leftLower], lm[LM.leftInner], lm[LM.leftOuter]);
  // 幾何の手がかり（変換行列とカメラの大きさがあるときだけ。無ければ 0）
  let gr = [0, 0, 0, 0, 0];
  let gl = [0, 0, 0, 0, 0];
  if (matrix && cam) {
    const px = (p: Lm) => ({ x: p.x * cam.w, y: p.y * cam.h });
    const geo = (iris: Lm, imgLeft: Lm, imgRight: Lm) => {
      const g = gazeOnScreenPlane({ imgLeft: px(imgLeft), imgRight: px(imgRight), iris: px(iris) }, matrix, cam);
      return [g.px, g.py, g.d, g.th, g.tv];
    };
    gr = geo(lm[LM.rightIris], lm[LM.rightOuter], lm[LM.rightInner]);
    gl = geo(lm[LM.leftIris], lm[LM.leftInner], lm[LM.leftOuter]);
  }
  const gb = gr.map((v, i) => (v + gl[i]) / 2);
  // 片目のときはその目だけを使い、左右差は 0（特徴量の数は両目と同じにして扱いを揃える）
  return {
    right: [r.h, r.v, ...head, 0, 0, rl.open, rl.up, ...gr],
    left: [l.h, l.v, ...head, 0, 0, ll.open, ll.up, ...gl],
    both: [(r.h + l.h) / 2, (r.v + l.v) / 2, ...head, r.h - l.h, r.v - l.v, (rl.open + ll.open) / 2, (rl.up + ll.up) / 2, ...gb],
  };
};

/** 目の開き具合（まばたき判定用）。目の幅に対するまぶたの間隔 */
export const eyeOpenness = (lm: Lm[], mode: EyeMode = "both"): number => {
  if (lm.length < 478) return 0;
  const r = dist(lm[LM.rightUpper], lm[LM.rightLower]) / dist(lm[LM.rightOuter], lm[LM.rightInner]);
  const l = dist(lm[LM.leftUpper], lm[LM.leftLower]) / dist(lm[LM.leftOuter], lm[LM.leftInner]);
  if (mode === "right") return r;
  if (mode === "left") return l;
  return (r + l) / 2;
};
