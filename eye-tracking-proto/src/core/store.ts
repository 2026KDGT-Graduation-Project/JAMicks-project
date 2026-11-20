// 2. 学習データをこのブラウザに貯める（数値だけ。映像は保存しない）。
// 画面サイズが変わっても使えるよう、点の位置は画面に対する比率で保存する。
import type { GazeSample } from "./regression";

/** 特徴量の並びが変わったら上げる。古い形式のデータは使わない */
export const STORE_VERSION = "v5-18feat";
export const STORE_MAX = 3000;

export type StoredSample = { features: number[]; target: { x: number; y: number }; group: string };
type Screen = { w: number; h: number };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export const toStored = (samples: GazeSample[], screen: Screen, session: string): StoredSample[] =>
  samples.map((s) => ({
    features: s.features,
    target: { x: r4(s.target.x / screen.w), y: r4(s.target.y / screen.h) },
    group: `${session}:${s.group ?? `${Math.round(s.target.x)},${Math.round(s.target.y)}`}`,
  }));

export const fromStored = (stored: StoredSample[], screen: Screen): GazeSample[] =>
  stored.map((s) => ({
    features: s.features,
    target: { x: s.target.x * screen.w, y: s.target.y * screen.h },
    group: s.group,
  }));

/** 古いものから消して max 件に収める */
export const appendStore = (old: StoredSample[], add: StoredSample[], max = STORE_MAX) =>
  [...old, ...add].slice(-max);

export const parseStore = (json: string | null): StoredSample[] => {
  try {
    const v = JSON.parse(json ?? "null");
    if (!v || v.version !== STORE_VERSION || !Array.isArray(v.samples)) return [];
    return v.samples.filter(
      (s: StoredSample) =>
        Array.isArray(s?.features) &&
        typeof s?.target?.x === "number" &&
        typeof s?.target?.y === "number" &&
        typeof s?.group === "string",
    );
  } catch {
    return [];
  }
};

export const serializeStore = (samples: StoredSample[]) => JSON.stringify({ version: STORE_VERSION, samples });
