// iPhone アプリ（ARKit・TrueDepth カメラ）から届くデータを、今までと同じ18個の手がかりの枠に当てはめる。
// 枠を揃えておくと、キャリブレーション・モデル選択・保存・送信をそのまま使える。
import type { EyeMode } from "./features";
import { FEATURE_COUNT } from "./features";

type ArkitEye = {
  yaw: number; // 目の中での視線の向き（rad）
  pitch: number;
  hit: [number, number] | null; // 視線と画面の面の交点（m、カメラが原点）。取れなければ null
  blink: number; // ARKit の表情の値（0〜1）
  lookUp: number;
  lookDown: number;
};

export type ArkitMessage = {
  t: number;
  head: { yaw: number; pitch: number; roll: number; pos: [number, number, number] }; // 位置は m、カメラ座標
  eyes: { right: ArkitEye; left: ArkitEye };
};

const BLINK = 0.6;

export const arkitBlink = (m: ArkitMessage) => ({ right: m.eyes.right.blink >= BLINK, left: m.eyes.left.blink >= BLINK });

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
