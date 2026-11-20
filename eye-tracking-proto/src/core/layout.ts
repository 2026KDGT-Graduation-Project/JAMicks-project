// カメラ窓（モニター）の位置と大きさ。単位は px

export type MonitorRect = { left: number; top: number; width: number };

const MARGIN = 12;
export const SIZE_STEPS = [240, 360, 480, 640];

/** 高さ＝幅×縦横比（PCは16:9、スマホは縦長の3:4）。操作ボタンは映像の上に重ねるので高さに含めない */
export const monitorHeight = (width: number, ratio = 9 / 16) => Math.round(width * ratio);

/** 大きさを1段階変える（段階の間にいるときは近い次の段階へ） */
export const stepSize = (width: number, dir: 1 | -1) => {
  if (dir > 0) return SIZE_STEPS.find((s) => s > width) ?? SIZE_STEPS[SIZE_STEPS.length - 1];
  return [...SIZE_STEPS].reverse().find((s) => s < width) ?? SIZE_STEPS[0];
};

/** 画面の中に収める（幅が大きすぎれば縮める） */
export const clampRect = (r: MonitorRect, vw: number, vh: number, ratio = 9 / 16): MonitorRect => {
  const width = Math.min(r.width, vw, Math.floor(vh / ratio));
  const h = monitorHeight(width, ratio);
  return {
    width,
    left: Math.min(Math.max(r.left, 0), vw - width),
    top: Math.min(Math.max(r.top, 0), vh - h),
  };
};

/** 既定の置き場所：右下、幅480（狭い画面では画面幅の45%） */
export const defaultFloatRect = (vw: number, vh: number, ratio = 9 / 16): MonitorRect => {
  const width = Math.round(Math.min(480, Math.max(130, vw * 0.4))); // スマホでは画面幅の4割
  return clampRect({ width, left: vw - width - MARGIN, top: vh - monitorHeight(width, ratio) - MARGIN }, vw, vh, ratio);
};

/**
 * キャリブレーション中の既定位置。
 * 画面の下端、下段の学習点（x=50% と 92%）のあいだで、内側の学習点（y=71%）より下に置く。
 * どの点とも重ならない最大の大きさにする。
 */
export const calibMonitorRect = (w: number, h: number) => {
  const byWidth = 0.42 * w - 140; // 左右の学習点（＋余白）に当たらない幅
  const byHeight = ((0.29 * h - 48) * 16) / 9; // 上の学習点（y=71%＋余白）に当たらない幅
  const width = Math.floor(Math.min(400, byWidth, byHeight) * 0.95);
  const height = monitorHeight(width);
  return { left: w * 0.71 - width / 2, top: h - height - 8, width, height };
};
