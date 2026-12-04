import { FaceLandmarker, FilesetResolver, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import { eyeFeaturesAll, eyeOpenness, withBlaze, type EyeMode } from "./core/features";
import { distanceCmFromMatrix } from "./core/distance";
import { createBlinkDetector } from "./core/blink";
import { createAutoEyeSelector } from "./core/autoeye";
import { arkitBlink, arkitFeatures, arkitRaw, type ArkitMessage } from "./core/arkit";
import type { ArkitRaw } from "./core/physics";

/** 使う目の設定。auto は片目が閉じ続けたら開いているほうに自動で固定する */
export type EyeSetting = "auto" | EyeMode;

/** 各モードでこのフレームを使えるか（その目がまばたき中でないか） */
export const usableModes = (blinkR: boolean, blinkL: boolean): EyeMode[] =>
  [!blinkR && !blinkL ? "both" : null, !blinkR ? "right" : null, !blinkL ? "left" : null].filter(
    (m): m is EyeMode => m !== null,
  );

export type FaceFrame = {
  /** いま使っている目 */
  mode: EyeMode;
  /** いま使っている目の特徴量 */
  features: number[];
  /** 両目用・右目用・左目用の特徴量 */
  all: Record<EyeMode, number[]>;
  /** 各モードで使えるフレームか */
  usable: EyeMode[];
  openness: number;
  /** いま使っている目がまばたき中（このフレームは視線の計算に使わない） */
  blink: boolean;
  landmarks: NormalizedLandmark[];
  /** カメラから顔までの距離（cm、推定） */
  distanceCm: number | null;
  /** ARKit の生の値（物理モデル用）。Web カメラのときは無し */
  raw?: ArkitRaw;
  at: number;
};

/**
 * カメラ映像から毎フレーム特徴量を取り出す。
 * 映像・ランドマークはこのブラウザの中だけで使い、どこにも送らない。
 */
export const startCamera = async (
  video: HTMLVideoElement,
  getEyeSetting: () => EyeSetting,
  // 学習済みモデルの直近の推定位置（無ければ null）。手がかりの最後の2つになる
  getBlaze: () => { x: number; y: number; closed: boolean } | null = () => null,
) => {
  // 左右の目それぞれのまばたき判定と、自動で使う目を切り替える仕組み
  const blinkRight = createBlinkDetector();
  const blinkLeft = createBlinkDetector();
  const autoEye = createAutoEyeSelector();
  const stream = await navigator.mediaDevices.getUserMedia({
    // 虹彩を少しでも大きく写すため、出せる範囲で高解像度を要求する（A）
    video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: "user" },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();

  const fileset = await FilesetResolver.forVisionTasks("/wasm");
  const create = (delegate: "GPU" | "CPU") =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFacialTransformationMatrixes: true, // 3Dの頭の姿勢（B-1）
    });
  // GPU が使えない端末（iPhone の一部など）は CPU で動かす
  const landmarker = await create("GPU").catch(() => create("CPU"));

  let latest: FaceFrame | null = null;
  // クリックで追加学習するため、直近1秒ぶんのフレームを残す（このブラウザの中だけ）
  let history: { all: Record<EyeMode, number[]>; usable: EyeMode[]; at: number }[] = [];
  let lastVideoTime = -1;
  let running = true;

  const loop = () => {
    if (!running) return;
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const now = performance.now();
      const res = landmarker.detectForVideo(video, now);
      const lm = res.faceLandmarks[0];
      const matrix = res.facialTransformationMatrixes?.[0]?.data;
      // 幾何の計算用：映像の大きさと、MediaPipe が頭の姿勢を求めるときに仮定している縦の画角（63°）
      const cam = { w: video.videoWidth, h: video.videoHeight, fovDeg: 63 };
      const base = lm ? eyeFeaturesAll(lm, matrix, cam) : null;
      if (base) {
        const b = getBlaze();
        const pog = b && !b.closed ? b : null;
        const all: Record<EyeMode, number[]> = {
          both: withBlaze(base.both, pog),
          right: withBlaze(base.right, pog),
          left: withBlaze(base.left, pog),
        };
        const bR = blinkRight.push(eyeOpenness(lm, "right"), now);
        const bL = blinkLeft.push(eyeOpenness(lm, "left"), now);
        const auto = autoEye.push({ rightClosed: bR, leftClosed: bL }, now);
        const setting = getEyeSetting();
        const mode: EyeMode = setting === "auto" ? auto : setting;
        const usable = usableModes(bR, bL);
        latest = {
          mode,
          features: all[mode],
          all,
          usable,
          openness: eyeOpenness(lm, mode),
          blink: !usable.includes(mode),
          landmarks: lm,
          distanceCm: matrix ? distanceCmFromMatrix(matrix) : null,
          at: now,
        };
        history = [...history.filter((h) => h.at > now - 1000), { all, usable, at: now }];
      } else {
        latest = null;
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  return {
    /** 直近200ms以内に顔が取れていればそのフレーム */
    current: (): FaceFrame | null =>
      latest && performance.now() - latest.at < 200 ? latest : null,
    /** 直近1秒のうち、そのモードで使えるフレーム（クリック補正用） */
    recent: (mode: EyeMode) => history.filter((h) => h.usable.includes(mode)).map((h) => ({ features: h.all[mode], at: h.at })),
    stop: () => {
      running = false;
      stream.getTracks().forEach((t) => t.stop());
      landmarker.close();
    },
  };
};

export type Camera = Awaited<ReturnType<typeof startCamera>>;

// ---------------------------------------------------------------------------
// iPhone アプリ（ARKit）の中で開かれたときは、カメラを自分で開かず、アプリから届くデータを使う。
// アプリは毎フレーム window.__arkit(message) を呼ぶ。

declare global {
  interface Window {
    __NATIVE_ARKIT__?: boolean;
    __arkit?: (m: ArkitMessage) => void;
  }
}

export const isNativeArkit = () => window.__NATIVE_ARKIT__ === true;

export const startNativeCamera = (getEyeSetting: () => EyeSetting) => {
  const autoEye = createAutoEyeSelector();
  let latest: FaceFrame | null = null;
  let history: { all: Record<EyeMode, number[]>; usable: EyeMode[]; at: number; raw?: ArkitRaw }[] = [];
  window.__arkit = (m: ArkitMessage) => {
    const now = performance.now();
    const all = arkitFeatures(m);
    const b = arkitBlink(m);
    const auto = autoEye.push({ rightClosed: b.right, leftClosed: b.left }, now);
    const setting = getEyeSetting();
    const mode: EyeMode = setting === "auto" ? auto : setting;
    const usable = usableModes(b.right, b.left);
    latest = {
      mode,
      features: all[mode],
      all,
      usable,
      openness: all[mode][9],
      blink: !usable.includes(mode),
      landmarks: [], // ARKit では顔の点の画像座標は渡さない（カメラ窓は計測状態だけ表示）
      distanceCm: all[mode][13],
      raw: arkitRaw(m) ?? undefined,
      at: now,
    };
    history = [...history.filter((h) => h.at > now - 1000), { all, usable, at: now, raw: latest.raw }];
  };
  return {
    current: (): FaceFrame | null => (latest && performance.now() - latest.at < 200 ? latest : null),
    recent: (mode: EyeMode) =>
      history.filter((h) => h.usable.includes(mode)).map((h) => ({ features: h.all[mode], at: h.at, raw: h.raw })),
    stop: () => {
      window.__arkit = undefined;
    },
  };
};
