// iPhone アプリ（ARKit・TrueDepth カメラ）から届くデータを、今までと同じ18個の手がかりの枠に当てはめる。
// 枠を揃えておくと、キャリブレーション・モデル選択・保存・送信をそのまま使える。
import type { EyeMode } from "./features";
import { FEATURE_COUNT } from "./features";
import type { ArkitRaw, V3 } from "./physics";

type ArkitEye = {
  yaw: number; // 目の中での視線の向き（rad）
  pitch: number;
  hit: [number, number] | null; // 視線と画面の面の交点（m、カメラが原点）。取れなければ null
  blink: number; // ARKit の表情の値（0〜1）
  lookUp: number;
  lookDown: number;
  pos?: V3; // 目の位置（m、カメラ座標）。物理モデル用
  dir?: V3; // 目の向き（顔の座標）。物理モデル用
};

export type ArkitMessage = {
  t: number;
  head: { yaw: number; pitch: number; roll: number; pos: [number, number, number]; R?: number[] }; // 位置は m、カメラ座標。R は顔の回転（列優先 3x3）
  eyes: { right: ArkitEye; left: ArkitEye };
};

/**
 * まばたき判定。下を見るとまぶたが下がって ARKit の「まばたき」の値も上がるので、
 * 「下を見ている度合い」を差し引いてから判定する（そうしないと画面の下を見ているデータが捨てられる）
 */
/** 物理モデル用の生の値。古いアプリ（送っていない）なら null */
export const arkitRaw = (m: ArkitMessage): ArkitRaw | null => {
  const { R } = m.head;
  const { right: r, left: l } = m.eyes;
  if (!R || !r.pos || !r.dir || !l.pos || !l.dir) return null;
  return { R, right: { p: r.pos, d: r.dir }, left: { p: l.pos, d: l.dir } };
};

const BLINK = 0.55;
const closure = (e: ArkitEye) => e.blink - 0.6 * e.lookDown;
export const arkitBlink = (m: ArkitMessage) => ({ right: closure(m.eyes.right) >= BLINK, left: closure(m.eyes.left) >= BLINK });

const avg = (a: number, b: number) => (Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : Number.isFinite(a) ? a : b);

/**
 * 枠：[目の横, 目の縦, 首振り, うなずき, 頭x, 頭y, 頭z, 左右差(横), 左右差(縦), 目の開き, 上下の見方,
 *      交点x(cm), 交点y(cm), 距離(cm), 目の向き(横), (縦), 学習済みモデル(なし), (なし)]
 */
export const arkitFeatures = (m: ArkitMessage): Record<EyeMode, number[]> => {
  const [hx, hy, hz] = m.head.pos.map((v) => v * 100);
  const head = [m.head.yaw, m.head.pitch, hx, hy, hz];
  const dist = Math.abs(hz);
  const eye = (e: ArkitEye) => ({
    yaw: e.yaw,
    pitch: e.pitch,
    hx: e.hit ? e.hit[0] * 100 : NaN,
    hy: e.hit ? e.hit[1] * 100 : NaN,
    open: 1 - e.blink,
    look: e.lookDown - e.lookUp,
  });
  const r = eye(m.eyes.right);
  const l = eye(m.eyes.left);
  const row = (e: ReturnType<typeof eye>, dYaw: number, dPitch: number) => {
    const f = [e.yaw, e.pitch, ...head, dYaw, dPitch, e.open, e.look, e.hx, e.hy, dist, e.yaw, e.pitch, NaN, NaN];
    return f.length === FEATURE_COUNT ? f : [...f, ...new Array(FEATURE_COUNT - f.length).fill(NaN)].slice(0, FEATURE_COUNT);
  };
  const b = {
    yaw: (r.yaw + l.yaw) / 2,
    pitch: (r.pitch + l.pitch) / 2,
    hx: avg(r.hx, l.hx),
    hy: avg(r.hy, l.hy),
    open: (r.open + l.open) / 2,
    look: (r.look + l.look) / 2,
  };
  return {
    right: row(r, 0, 0),
    left: row(l, 0, 0),
    both: row(b, r.yaw - l.yaw, r.pitch - l.pitch),
  };
};
