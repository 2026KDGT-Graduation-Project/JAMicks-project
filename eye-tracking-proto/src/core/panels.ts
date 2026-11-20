import type { Point } from "./regression";

/** コマ割りデータ。座標はページに対する比率（0〜1） */
export type Panel = { id: string; x: number; y: number; w: number; h: number };

export const hitPanel = (panels: Panel[], p: Point): string | null => {
  const hit = panels.find(
    (q) => p.x >= q.x && p.x < q.x + q.w && p.y >= q.y && p.y < q.y + q.h,
  );
  return hit ? hit.id : null;
};
