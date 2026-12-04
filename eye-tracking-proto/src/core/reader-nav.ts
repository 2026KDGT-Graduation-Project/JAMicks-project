// 漫画リーダーの操作の判定（右開き：左へ進む）と、コマを読んだ順番の評価

export type NavAction = "next" | "prev" | "menu";

/** タップした横位置：左の3分の1＝次のページ、右の3分の1＝前のページ、真ん中＝メニューの表示・非表示 */
export const tapAction = (x: number, width: number): NavAction => (x < width / 3 ? "next" : x > (width * 2) / 3 ? "prev" : "menu");

/** 指を離したときにめくるか。右へ動かす＝次（右開きの紙をめくる向き）。距離が足りなくても速くはじけばめくる */
export const swipeAction = (dx: number, dtMs: number, width: number): "next" | "prev" | "cancel" => {
  const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, dtMs) > 0.4;
  if (Math.abs(dx) < width * 0.18 && !fast) return "cancel";
  return dx > 0 ? "next" : "prev";
};

/**
 * 注視したコマの並び（null はどこも見ていない）から、初めて見た順を出し、正しい順番と比べる。
 * score：初めて見た順のすべての組のうち、正しい前後になっている割合（1＝順番どおり、0＝逆順）
 */
export const readingOrder = (seq: (string | null)[], order: string[]) => {
  const firstVisits: string[] = [];
  for (const id of seq) if (id && order.includes(id) && !firstVisits.includes(id)) firstVisits.push(id);
  let good = 0;
  let all = 0;
  for (let i = 0; i < firstVisits.length; i++)
    for (let j = i + 1; j < firstVisits.length; j++) {
      all++;
      if (order.indexOf(firstVisits[i]) < order.indexOf(firstVisits[j])) good++;
    }
  return { firstVisits, score: all ? good / all : null, missed: order.filter((id) => !firstVisits.includes(id)) };
};
