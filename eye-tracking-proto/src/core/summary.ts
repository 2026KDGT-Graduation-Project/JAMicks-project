import type { DwellResult } from "./dwell";

export type CalibrationQuality = "good" | "fair" | "poor";

/** サーバーに送る集計値（docs: 機能/視線計測.md の形式）。生の視線座標や顔データは含めない */
export type PageSummary = {
  book_id: string;
  page: number;
  session_id: string;
  panels: { panel_id: string; dwell_ms: number; revisits: number }[];
  page_dwell_ms: number;
  calibration_quality: CalibrationQuality;
};

export const buildPageSummary = (a: {
  bookId: string;
  page: number;
  sessionId: string;
  panelIds: string[];
  dwell: DwellResult;
  calibrationQuality: CalibrationQuality;
}): PageSummary => ({
  book_id: a.bookId,
  page: a.page,
  session_id: a.sessionId,
  panels: a.panelIds.map((id) => ({
    panel_id: id,
    dwell_ms: a.dwell.panels[id]?.dwellMs ?? 0,
    revisits: a.dwell.panels[id]?.revisits ?? 0,
  })),
  page_dwell_ms: a.dwell.pageDwellMs,
  calibration_quality: a.calibrationQuality,
});
