import type { Panel } from "./core/panels";

/** デモ用の漫画ページ。コマ割りはページ比率（0〜1） */
export type MangaPage = {
  page: number;
  panels: (Panel & { art: string; line?: string })[];
};

const G = 0.015; // コマ間の余白

const panel = (
  page: number,
  n: number,
  x: number,
  y: number,
  w: number,
  h: number,
  art: string,
  line?: string,
) => ({ id: `p${page}-${n}`, x: x + G, y: y + G, w: w - 2 * G, h: h - 2 * G, art, line });

export const PAGES: MangaPage[] = [
  {
    page: 1,
    panels: [
      panel(1, 1, 0, 0, 1, 0.3, "🏫", "放課後の図書室――"),
      panel(1, 2, 0, 0.3, 0.5, 0.35, "🧑‍🎓", "この本…光ってる？"),
      panel(1, 3, 0.5, 0.3, 0.5, 0.35, "📕✨"),
      panel(1, 4, 0, 0.65, 1, 0.35, "🌀", "うわああああ！！"),
    ],
  },
  {
    page: 2,
    panels: [
      panel(2, 1, 0, 0, 0.6, 0.4, "🐉", "よく来たな、選ばれし者よ"),
      panel(2, 2, 0.6, 0, 0.4, 0.4, "😱", "しゃべった!?"),
      panel(2, 3, 0, 0.4, 1, 0.25, "🏰🌄"),
      panel(2, 4, 0, 0.65, 0.4, 0.35, "🗡️", "これを使え"),
      panel(2, 5, 0.4, 0.65, 0.6, 0.35, "🧑‍🎓🔥", "…やってやる！"),
    ],
  },
  {
    page: 3,
    panels: [
      panel(3, 1, 0, 0, 0.33, 0.5, "👀", "（見られている…）"),
      panel(3, 2, 0.33, 0, 0.67, 0.5, "🌑🐉", "真の敵は――"),
      panel(3, 3, 0, 0.5, 1, 0.5, "❓", "次巻へ続く！"),
    ],
  },
];
