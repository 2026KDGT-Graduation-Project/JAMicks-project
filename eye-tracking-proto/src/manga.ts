import type { Panel } from "./core/panels";
import { book, burst, castle, dragon, floor, hero, night, shadowFigure, shelves, speedLines, svg, sword, tone, vortex, windowLight } from "./manga-art";

/** 吹き出し。位置はコマに対する比率（中心）。文字は縦書き */
export type Bubble = { x: number; y: number; text: string; kind?: "speech" | "shout" | "thought" | "narration" };
/** 描き文字（効果音） */
export type Sfx = { x: number; y: number; text: string; size?: number; rot?: number };
export type MangaPanel = Panel & { scene: string; bubbles: Bubble[]; sfx?: Sfx[] };
/** 仮の漫画のページ。コマ割りはページ比率（0〜1）。panels は読む順（右上から） */
export type MangaPage = { page: number; panels: MangaPanel[] };

export const BOOK_TITLE = "図書室の竜";
export const BOOK_SUBTITLE = "第1話　光る本";
export const COVER_ART = svg(`${speedLines(50, 46, 60, 34)}${dragon(60, 38, 36, true)}${hero(36, 64, 20, "determined")}${book(72, 78, 9)}`, "top", "meet");

const G = 0.012; // コマ間の余白
const panel = (page: number, n: number, x: number, y: number, w: number, h: number, scene: string, bubbles: Bubble[] = [], sfx?: Sfx[]): MangaPanel => ({
  id: `p${page}-${n}`,
  x: x + G,
  y: y + G,
  w: w - 2 * G,
  h: h - 2 * G,
  scene,
  bubbles,
  sfx,
});

export const PAGES: MangaPage[] = [
  {
    page: 1,
    panels: [
      panel(1, 1, 0, 0, 1, 0.32, svg(`${shelves()}${windowLight()}`), [{ x: 0.84, y: 0.36, text: "放課後の図書室――", kind: "narration" }]),
      panel(1, 2, 0.45, 0.32, 0.55, 0.36, svg(`${tone(0.35)}${hero(50, 48, 30)}`), [{ x: 0.82, y: 0.38, text: "今日も誰もいないな…" }]),
      panel(1, 3, 0, 0.32, 0.45, 0.36, svg(`${shelves()}${book(50, 58, 14)}`), [], [{ x: 0.28, y: 0.22, text: "ポウ…", size: 0.13, rot: -8 }]),
      panel(1, 4, 0, 0.68, 1, 0.32, svg(`${speedLines(30, 50, 40, 14)}${book(28, 50, 18)}${hero(70, 52, 36, "surprised", true)}`), [{ x: 0.12, y: 0.42, text: "この本…光ってる？" }]),
    ],
  },
  {
    page: 2,
    panels: [
      panel(2, 1, 0.4, 0, 0.6, 0.4, svg(`${tone(0.3)}${hero(62, 44, 30, "determined", true)}${book(24, 70, 14)}`), [{ x: 0.18, y: 0.3, text: "ちょっとだけ…" }]),
      panel(2, 2, 0, 0, 0.4, 0.4, svg(`${speedLines(50, 55, 50, 10)}${burst(50, 55, 26)}${book(50, 55, 12)}`), [], [{ x: 0.5, y: 0.2, text: "カッ!!", size: 0.18, rot: 6 }]),
      panel(2, 3, 0, 0.4, 1, 0.3, svg(`${vortex(50, 50)}${hero(50, 50, 16, "surprised")}`), [{ x: 0.86, y: 0.5, text: "うわああああ！！", kind: "shout" }], [{ x: 0.2, y: 0.5, text: "ゴオオオ", size: 0.22, rot: -12 }]),
      panel(2, 4, 0, 0.7, 1, 0.3, svg(`${burst(50, 50, 60, 22)}`), [{ x: 0.5, y: 0.5, text: "――気がつくと", kind: "narration" }]),
    ],
  },
  {
    page: 3,
    panels: [
      panel(3, 1, 0, 0, 1, 0.38, svg(castle(), "bottom"), [{ x: 0.88, y: 0.3, text: "見知らぬ世界にいた", kind: "narration" }]),
      panel(3, 2, 0.5, 0.38, 0.5, 0.3, svg(`${tone(0.3)}${hero(50, 50, 28, "surprised")}`), [{ x: 0.82, y: 0.4, text: "ここ…どこ！？" }]),
      panel(3, 3, 0, 0.38, 0.5, 0.3, svg(`${floor(60)}${speedLines(50, 60, 30, 30)}`), [], [{ x: 0.5, y: 0.4, text: "ズシン", size: 0.24, rot: -6 }]),
      panel(3, 4, 0, 0.68, 1, 0.32, svg(`${tone(0.4)}${dragon(64, 52, 62, true)}`), [{ x: 0.14, y: 0.45, text: "よく来たな、選ばれし者よ" }]),
    ],
  },
  {
    page: 4,
    panels: [
      panel(4, 1, 0.55, 0, 0.45, 0.35, svg(`${speedLines(50, 50, 44, 26)}${hero(50, 52, 30, "surprised")}`), [{ x: 0.8, y: 0.3, text: "しゃべった!?", kind: "shout" }]),
      panel(4, 2, 0, 0, 0.55, 0.35, svg(`${dragon(40, 56, 40)}`), [{ x: 0.82, y: 0.42, text: "我が名はヴァルド。この図書の国の番人だ" }]),
      panel(4, 3, 0, 0.35, 1, 0.3, svg(`${tone(0.5)}${burst(50, 50, 30, 16)}${sword(50, 56, 34, 0)}`), [{ x: 0.86, y: 0.45, text: "この剣を取れ" }]),
      panel(4, 4, 0.4, 0.65, 0.6, 0.35, svg(`${hero(50, 50, 30, "closed")}`), [{ x: 0.16, y: 0.4, text: "剣なんて…握ったこともないのに", kind: "thought" }]),
      panel(4, 5, 0, 0.65, 0.4, 0.35, svg(`${speedLines(50, 50, 40, 18)}${sword(50, 60, 32, -20)}`), [], [{ x: 0.3, y: 0.2, text: "キィン", size: 0.15, rot: 10 }]),
    ],
  },
  {
    page: 5,
    panels: [
      panel(5, 1, 0, 0, 1, 0.3, svg(`${night()}${castle()}`, "bottom"), [{ x: 0.88, y: 0.32, text: "その夜――", kind: "narration" }]),
      panel(5, 2, 0.5, 0.3, 0.5, 0.35, svg(`${tone(0.6)}${dragon(56, 52, 46, true, true)}`), [{ x: 0.2, y: 0.36, text: "来るぞ。影の王の手下だ" }]),
      panel(5, 3, 0, 0.3, 0.5, 0.35, svg(`${floor(80)}${shadowFigure(30, 50, 26)}${shadowFigure(62, 46, 30)}${shadowFigure(84, 56, 20)}`), [], [{ x: 0.5, y: 0.14, text: "ザザザ", size: 0.15, rot: -4 }]),
      panel(5, 4, 0, 0.65, 1, 0.35, svg(`${speedLines(56, 50, 56, 20)}${hero(56, 48, 34, "determined", true)}${sword(30, 60, 40, -35)}`), [{ x: 0.86, y: 0.42, text: "…やってやる！", kind: "shout" }]),
    ],
  },
  {
    page: 6,
    panels: [
      panel(6, 1, 0.5, 0, 0.5, 0.6, svg(`${speedLines(50, 40, 64, 12)}${sword(50, 40, 60, -55)}${hero(50, 74, 24, "angry")}`), [], [{ x: 0.3, y: 0.18, text: "ズバッ", size: 0.12, rot: -14 }]),
      panel(6, 2, 0, 0, 0.5, 0.3, svg(`${burst(50, 52, 34, 16)}${shadowFigure(50, 52, 18)}`), [{ x: 0.2, y: 0.36, text: "グアアッ", kind: "shout" }]),
      panel(6, 3, 0, 0.3, 0.5, 0.3, svg(`${tone(0.25)}${hero(50, 50, 28, "smile")}`), [{ x: 0.8, y: 0.38, text: "やった…！" }]),
      panel(6, 4, 0, 0.6, 1, 0.4, svg(`${night()}${shadowFigure(36, 50, 28)}`), [{ x: 0.82, y: 0.4, text: "フフ…なかなかやるな" }]),
    ],
  },
  {
    page: 7,
    panels: [
      panel(7, 1, 0, 0, 1, 0.25, svg(`${hero(40, 40, 60, "surprised")}`, "top"), [{ x: 0.86, y: 0.5, text: "誰だ！", kind: "shout" }]),
      panel(7, 2, 0.5, 0.25, 0.5, 0.4, svg(`${night()}${shadowFigure(50, 52, 44)}`), [{ x: 0.2, y: 0.32, text: "我こそは影の王" }]),
      panel(7, 3, 0, 0.25, 0.5, 0.4, svg(`${tone(0.4)}${dragon(50, 52, 46)}`), [{ x: 0.8, y: 0.66, text: "まさか…自ら来るとは" }]),
      panel(7, 4, 0, 0.65, 1, 0.35, svg(`${night()}${vortex(50, 50)}`), [{ x: 0.5, y: 0.46, text: "その本、返してもらおうか" }]),
    ],
  },
  {
    page: 8,
    panels: [
      panel(8, 1, 0.45, 0, 0.55, 0.4, svg(`${speedLines(50, 50, 56, 18)}${book(50, 50, 22)}`), [{ x: 0.84, y: 0.22, text: "本の力が目を覚ます", kind: "narration" }]),
      panel(8, 2, 0, 0, 0.45, 0.4, svg(`${hero(50, 52, 30, "determined")}`), [{ x: 0.8, y: 0.3, text: "渡すもんか！", kind: "shout" }]),
      panel(8, 3, 0, 0.4, 1, 0.35, svg(`${speedLines(50, 50, 72, 10)}${burst(50, 50, 30, 18)}${sword(50, 54, 40, 25)}`), [], [{ x: 0.2, y: 0.5, text: "ドンッ!!", size: 0.26, rot: -10 }]),
      panel(8, 4, 0, 0.75, 1, 0.25, svg(`${tone(0.2)}`), [{ x: 0.5, y: 0.5, text: "第2話へ続く", kind: "narration" }]),
    ],
  },
];
