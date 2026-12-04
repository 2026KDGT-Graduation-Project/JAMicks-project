// 前回の学習結果（モデル）をこのブラウザに保存する。次に開いたときや、撮り直している間も
// すぐ「今どこを見ているか」を出せるようにするため。数値だけで映像は含めない
import type { EyeMode } from "./features";
import type { GazeModel } from "./regression";
import type { PhysicsModel } from "./physics";
import { STORE_VERSION } from "./store";

type AnyModel = GazeModel | PhysicsModel;
type Models = Partial<Record<EyeMode, AnyModel>>;
type Screen = { w: number; h: number };
const VERSION = `model-${STORE_VERSION}`;

export const serializeModels = (models: Models, screen: Screen, savedAt: number) =>
  JSON.stringify({ version: VERSION, screen: { w: Math.round(screen.w), h: Math.round(screen.h) }, savedAt, models });

/** 形式が違う・別の大きさの画面・中身が空なら null */
export const parseModels = (json: string | null, screen: Screen): { models: Models; savedAt: number } | null => {
  try {
    const v = JSON.parse(json ?? "null");
    if (!v || v.version !== VERSION || !v.models || typeof v.models !== "object") return null;
    // 同じ端末でも、アプリの上下の余白の違いで高さが 30px ほど変わることがあるので、高さは 1 割までの差を許す
    if (v.screen?.w !== Math.round(screen.w) || !(Math.abs(v.screen?.h - screen.h) <= screen.h * 0.1)) return null;
    const models: Models = {};
    for (const m of ["both", "right", "left"] as const) {
      const x = v.models[m];
      if (x && (x.kind === "physics" ? Array.isArray(x.A) : x.ax && x.ay && x.recipe)) models[m] = x;
    }
    return Object.keys(models).length ? { models, savedAt: Number(v.savedAt) || 0 } : null;
  } catch {
    return null;
  }
};
