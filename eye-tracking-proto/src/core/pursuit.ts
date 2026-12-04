// 1. 動く点を目で追う学習（追従キャリブレーション）。
// 点が5段のジグザグで画面全体をゆっくり一周する。座標は画面に対する比率（0〜1）。
// orientation="cols" は縦のジグザグ（横の経路の x と y を入れ替えたもの）。
// 目は点より少し遅れて追うので、横と縦の両方を走らせると遅れのクセが片寄らない。
import type { Point } from "./regression";

const COLS = 6; // グループ分け用の横の区画数
const SETTLE_START_MS = 1200; // 動き始めは目が追いつくまで使わない
const SETTLE_CORNER_MS = 500; // 曲がり角の直後も使わない

export const createPursuit = (
  durationMs: number,
  margin = 0.08,
  orientation: "rows" | "cols" = "rows",
  top = margin,
  ROWS = 5, // 段の数（持ち方ごとの短いデータ取りでは 3）
) => {
  const flip = (p: Point): Point => (orientation === "cols" ? { x: p.y, y: p.x } : p);
  // 画面の上だけは余白を小さくして、上端まで学習する（top）。
  // 経路は「横のジグザグ」で作り、縦のときは x と y を入れ替えるので、上端にあたる軸が向きで変わる
  const hi = 1 - margin;
  const yLo = orientation === "rows" ? top : margin; // 段の並ぶ方向
  const lo = orientation === "cols" ? top : margin; // 段の中で動く方向
  const rowY = Array.from({ length: ROWS }, (_, r) => yLo + ((hi - yLo) * r) / (ROWS - 1));
  // 区間：横（段）と縦（次の段へ降りる）を交互に
  type Seg = { a: Point; b: Point; row: number };
  const segs: Seg[] = [];
  for (let r = 0; r < ROWS; r++) {
    const ltr = r % 2 === 0;
    const y = rowY[r];
    segs.push({ a: { x: ltr ? lo : hi, y }, b: { x: ltr ? hi : lo, y }, row: r });
    if (r < ROWS - 1) {
      const x = ltr ? hi : lo;
      segs.push({ a: { x, y }, b: { x, y: rowY[r + 1] }, row: r + 1 });
    }
  }
  const lens = segs.map((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y));
  const total = lens.reduce((a, b) => a + b, 0);
  const ends: number[] = []; // 各区間の終わりの時刻（ms）
  lens.reduce((acc, l) => {
    ends.push(((acc + l) / total) * durationMs);
    return acc + l;
  }, 0);
  const corners = ends.slice(0, -1);

  const locate = (tMs: number) => {
    const t = Math.min(Math.max(tMs, 0), durationMs);
    const i = Math.max(0, ends.findIndex((e) => t <= e));
    const start = i === 0 ? 0 : ends[i - 1];
    const k = (t - start) / (ends[i] - start || 1);
    const s = segs[i];
    return { seg: s, p: { x: s.a.x + (s.b.x - s.a.x) * k, y: s.a.y + (s.b.y - s.a.y) * k } };
  };

  return {
    durationMs,
    corners,
    /** 時刻 tMs の点の位置 */
    at: (tMs: number): Point => flip(locate(tMs).p),
    /** 目が点にちゃんと追いついていると見なせる時刻か */
    usable: (tMs: number) =>
      tMs >= SETTLE_START_MS && tMs <= durationMs && !corners.some((c) => tMs - c >= 0 && tMs - c < SETTLE_CORNER_MS),
    /** 交差検証用のグループ名（段と横の区画） */
    groupAt: (tMs: number) => {
      const { seg, p } = locate(tMs);
      const c = Math.min(COLS - 1, Math.max(0, Math.floor(((p.x - lo) / (hi - lo)) * COLS)));
      return orientation === "cols" ? `v${seg.row}-r${c}` : `r${seg.row}-c${c}`;
    },
  };
};
