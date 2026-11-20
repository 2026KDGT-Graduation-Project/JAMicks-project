// 2. 学習済みの視線推定モデル（WebEyeTrack / BlazeGaze）を動かし、画面上の推定位置を手がかりとして出す。
// 注意：BlazeGaze の重みは MPIIFaceGaze（非商用ライセンス）で学習されたもの。試作の評価用で、製品にそのまま載せない。
// 読み込みや推論に失敗しても、ほかの計測はそのまま動く（null を返すだけ）。
import { WebEyeTrack } from "webeyetrack";

export type BlazeResult = { x: number; y: number; closed: boolean; at: number };

const INTERVAL_MS = 100; // 重いので 10 回/秒に間引く
const SCALE = 0.5; // 推論に渡す画像は半分の大きさに（スマホの負担を減らす）

export const startBlaze = async (video: HTMLVideoElement) => {
  const wet = new WebEyeTrack();
  await wet.initialize();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let latest: BlazeResult | null = null;
  let busy = false;
  let lastError = "";

  const timer = setInterval(async () => {
    if (busy || !video.videoWidth) return;
    busy = true;
    try {
      canvas.width = Math.round(video.videoWidth * SCALE);
      canvas.height = Math.round(video.videoHeight * SCALE);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const now = performance.now();
      const r = await wet.step(frame, now);
      if (r?.normPog?.length === 2 && Number.isFinite(r.normPog[0])) {
        latest = { x: r.normPog[0], y: r.normPog[1], closed: r.gazeState === "closed", at: now };
      }
    } catch (e) {
      lastError = (e as Error).message; // 顔が見つからないフレームなどは無視
    } finally {
      busy = false;
    }
  }, INTERVAL_MS);

  return {
    /** 直近 400ms 以内の推定（画面中央が 0、右と下が正、範囲はおよそ -0.5〜0.5） */
    current: (): BlazeResult | null => (latest && performance.now() - latest.at < 400 ? latest : null),
    lastError: () => lastError,
    stop: () => clearInterval(timer),
  };
};

export type Blaze = Awaited<ReturnType<typeof startBlaze>>;
