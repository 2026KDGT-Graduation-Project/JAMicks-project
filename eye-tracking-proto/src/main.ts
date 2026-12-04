import "./style.css";
import { isNativeArkit, startCamera, startNativeCamera, type Camera, type EyeSetting } from "./camera";
import { calibrationPoints, qualityFromError, validationPoints } from "./core/calibration";
import { collectClickSamples, errorStats, regionError, rejectByResidual, rejectOutliers } from "./core/calibrate-more";
import { createPursuit } from "./core/pursuit";
import { appendStore, fromStored, parseStore, serializeStore, toStored } from "./core/store";
import { curveVerdict, learningCurve } from "./core/curve";
import { createOneEuro2D } from "./core/oneEuro";
import type { EyeMode } from "./core/features";
import { distanceAdvice, rangeFor } from "./core/distance";
import { positionAt, trailWindow, type TracePoint } from "./core/replay";
import { selectModel, type Selection } from "./core/select";
import { hitPanel } from "./core/panels";
import { predictGaze, trainRecipe, type GazeModel, type GazeSample, type Point } from "./core/regression";
import { buildPursuitSamples, estimateLag, type PursuitFrame } from "./core/lag";
import { crossValidatePhysics, fitPhysics, predictPhysics, type PhysicsModel } from "./core/physics";
import { parseModels, serializeModels } from "./core/saved-model";
import { restoreMissing } from "./core/backup-sync";
import { createDrift, miniPursuitAt } from "./core/drift";
import { createTiltGuide, relativeTilt, type Tilt, type TiltStep } from "./core/pose";
import { deviceSize, fromDevice, toDevice } from "./core/orientation";
import { buildPageSummary, type CalibrationQuality, type PageSummary } from "./core/summary";
import { PAGES } from "./manga";
import { createReader } from "./reader";
import type { readingOrder } from "./core/reader-nav";
import { createMonitor, type Monitor } from "./monitor";
import type { Blaze } from "./blaze";

const BOOK_ID = "demo-book";

// スマホ（手に持つ・画面が小さい）かどうか。距離の目安や画面の配置を変える
const IS_PHONE = matchMedia("(pointer: coarse)").matches || innerWidth < 700;
const DIST_RANGE = rangeFor(IS_PHONE ? "phone" : "desktop");
const TAP = IS_PHONE ? "画面をタップ" : "スペース";
const PURSUIT_MS = IS_PHONE ? 22000 : 26000; // 動く点が一周する時間

// 片目だけで検知するか（ブラウザに覚えておく）
const EYE_MODE_KEY = "eye-proto.eye-mode";
const EYE_LABEL: Record<EyeSetting, string> = { auto: "自動", both: "両目", right: "右目だけ", left: "左目だけ" };
const MODES: EyeMode[] = ["both", "right", "left"];
const loadEyeSetting = (): EyeSetting => {
  try {
    const v = localStorage.getItem(EYE_MODE_KEY);
    return v === "both" || v === "right" || v === "left" ? v : "auto";
  } catch {
    return "auto";
  }
};
/** 学習の中心にする目（自動なら両目） */
const primaryMode = (): EyeMode => (state.eyeSetting === "auto" ? "both" : state.eyeSetting);
type ModeSamples = Record<EyeMode, GazeSample[]>;
const emptyModeSamples = (): ModeSamples => ({ both: [], right: [], left: [] });

// 2. 学習データをこのブラウザに貯める（数値だけ）。目の選び方で特徴量の中身が変わるので別々に貯める
// ARKit のデータは普通のカメラのデータと手がかりの中身が違うので、別の場所に貯める
const storeKey = (mode: EyeMode) =>
  `${isNativeArkit() ? "eye-proto.arkit" : "eye-proto"}.samples${mode === "both" ? "" : `.${mode}`}`;
const loadStore = (mode: EyeMode = primaryMode()) => {
  try {
    return parseStore(localStorage.getItem(storeKey(mode)));
  } catch {
    return [];
  }
};
const saveStore = (samples: ReturnType<typeof loadStore>, mode: EyeMode = primaryMode()) => {
  try {
    const text = serializeStore(samples);
    localStorage.setItem(storeKey(mode), text);
    backupToMac(storeKey(mode), text);
  } catch {
    // 保存できなくても計測は続ける
  }
};
// 学習データ・学習結果は Mac にも控えを置く（アプリを消しても戻せるように）。届かなくても計測は続ける
const backupToMac = (key: string, text: string) =>
  void fetch(`/api/backup/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: text }).catch(() => {});
/** iPhone 側の保存が消えていたら Mac の控えから戻す（3 秒で諦める） */
const restoreFromMac = () =>
  restoreMissing(
    [modelKey(), ...MODES.map((m) => storeKey(m))],
    {
      get: (k) => {
        try {
          return localStorage.getItem(k);
        } catch {
          return "";
        }
      },
      set: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch {
          // 入らなければそのまま
        }
      },
    },
    async (k) => {
      const r = await fetch(`/api/backup/${k}`, { signal: AbortSignal.timeout(3000) });
      return r.ok ? await r.text() : null;
    },
  );
// 前回の学習結果（モデル）。撮り直している間や、次に開いたときの「仮の視線」に使う
const modelKey = () => `${isNativeArkit() ? "eye-proto.arkit" : "eye-proto"}.model`;
const loadPrevModels = () => {
  try {
    return parseModels(localStorage.getItem(modelKey()), screenSize())?.models ?? {};
  } catch {
    return {};
  }
};
const savePrevModels = () => {
  try {
    const text = serializeModels(state.models, screenSize(), Date.now());
    localStorage.setItem(modelKey(), text);
    backupToMac(modelKey(), text);
  } catch {
    // 保存できなくても計測は続ける
  }
};
// 画面の向き（縦・横）。視線の計算・学習は常にスマホ本体の縦向き座標で行い、表示するときだけ今の向きに回す
const screenAngle = (): number =>
  screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
const toDev = (p: Point) => toDevice(p, screenAngle(), innerWidth, innerHeight);
const toView = (p: Point) => fromDevice(p, screenAngle(), innerWidth, innerHeight);
/** 学習に使う座標の大きさ（スマホ本体の縦向き） */
const screenSize = () => deviceSize(screenAngle(), innerWidth, innerHeight);

const app = document.querySelector<HTMLDivElement>("#app")!;
const video = document.querySelector<HTMLVideoElement>("#cam")!;
const gazeDot = document.createElement("div");
gazeDot.className = "gaze-dot";
document.body.append(gazeDot);

const state = {
  camera: null as Camera | null,
  models: {} as Partial<Record<EyeMode, AnyModel>>, // 両目用・右目用・左目用（使う目が途中で変わってもすぐ使える）
  physics: null as null | { cv: number; regressionCv: number; chosen: boolean; theta: PhysicsModel["theta"] | null },
  quality: "poor" as CalibrationQuality,
  errorRatio: 0,
  sessionId: crypto.randomUUID(),
  sent: [] as PageSummary[],
  traces: [] as TracePoint[][], // sent と同じ順。結果画面の再生用（送信しない）
  orders: [] as ReturnType<typeof readingOrder>[], // sent と同じ順。コマを読んだ順番
  smooth: null as Point | null,
  filter: createOneEuro2D(), // B-2：ブレを抑えつつ速い動きには追いつく
  calibSamples: emptyModeSamples(), // キャリブレーションで集めた正解データ（外れ値除去後）
  extraSamples: emptyModeSamples(), // 読書中のクリックで集めた正解データ（B-3）
  clickFixes: 0,
  selection: null as Selection | null, // 自動で選んだモデル（B）
  diag: null as unknown, // 診断データ（C）
  showDot: true,
  eyeSetting: loadEyeSetting(),
  blaze: null as Blaze | null, // 学習済みモデル（試作の評価用）
  blazeStatus: "off" as "off" | "loading" | "ready" | "failed" | "phone-off",
  liveStarted: false, // Mac のモニターへの送信を始めたか
  prevModels: null as Partial<Record<EyeMode, AnyModel>> | null, // 前回の学習結果（仮の視線用）
  drift: createDrift(), // 使いながらの補正（タップ・動く点・読み始めで少しずつ当て直す）
  driftCounts: { tap: 0, pursuit: 0, start: 0 },
  lastPursuitAt: 0, // 最後に動く点で補正した時刻
  calibTarget: null as Point | null, // キャリブレーションで今出している点（画面px）。Mac のモニターに出す
  monitor: null as Monitor | null,
};

/** iPhone アプリ（ARKit）のカメラの小窓を出す／隠す */
const nativePreview = (show: boolean) =>
  (window as unknown as { webkit?: { messageHandlers?: { native?: { postMessage: (m: unknown) => void } } } }).webkit?.messageHandlers?.native?.postMessage({
    preview: show ? "show" : "hide",
  });

/** カメラ起動後は、どの画面でもモニターを右下に浮かせて表示する（ARKit のときはアプリ側のカメラの小窓を使う） */
const floatMonitor = (mode: "default" | "calib" = "default") => {
  if (isNativeArkit()) {
    state.monitor?.unmount();
    nativePreview(mode !== "calib");
    return;
  }
  state.monitor?.setFloatMode(mode);
  state.monitor?.mount(document.body, "float");
};

type AnyModel = GazeModel | PhysicsModel;
const isPhysics = (m: AnyModel): m is PhysicsModel => (m as PhysicsModel).kind === "physics";

const sleepFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

/** モデルだけの予測（本体の縦向き座標、使いながらの補正の前）。物理モデル（ARKit）は生の値から、回帰モデルは手がかりから */
const predictDev = (model: AnyModel, features: number[], raw: GazeSample["raw"]): Point | null => {
  const p = isPhysics(model) ? (raw ? predictPhysics(model, raw) : null) : predictGaze(model, features);
  // 使う手がかりが欠けていて予測できないフレームは「視線なし」
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
};

/** 今のフレームのモデルだけの予測（本体の縦向き座標）。取れなければ null */
const rawDevGaze = (provisional = false): Point | null => {
  const f = state.camera?.current();
  const model = f ? (state.models[f.mode] ?? (provisional ? state.prevModels?.[f.mode] : undefined)) : undefined;
  if (!f || !model || f.blink) return null;
  return predictDev(model, f.features, f.raw);
};

/** 生の予測（平滑化なし、使いながらの補正つき、今の画面の向き）。取れなければ null */
const rawGaze = (provisional = false): Point | null => {
  const pd = rawDevGaze(provisional);
  return pd ? toView(state.drift.apply(pd, performance.now())) : null;
};

/** 平滑化した視線（画面px） */
const readGaze = (): Point | null => {
  const p = rawGaze();
  if (!p) return null;
  state.smooth = state.filter(p, performance.now());
  return state.smooth;
};

/** このMac（配信元のサーバー）に診断データ・読んだ結果を自動で送る。数値だけで、映像は含めない */
const sendToMac = async (kind: "calibration" | "reading" | "partial", data: unknown): Promise<string | null> => {
  try {
    const res = await fetch("/api/diag", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, data }),
    });
    if (!res.ok) return null;
    return ((await res.json()) as { file?: string }).file ?? null;
  } catch {
    return null;
  }
};

/**
 * 今見ている位置などを Mac のモニター（/monitor）へ送る。
 * Mac でページを開いているあいだ（watching）は 0.05 秒ごと、開いていなければ 2 秒ごとに確認だけ
 */
let liveWatching = false;
let liveLastSent = 0;
const startLivePost = () =>
  setInterval(() => {
    const now = performance.now();
    if (!liveWatching && now - liveLastSent < 2000) return;
    liveLastSent = now;
    const f = state.camera?.current();
    const g = f ? rawGaze(true) : null;
    const calibrated = Object.keys(state.models).length > 0;
    const body = {
      t: Date.now(),
      x: g?.x ?? null,
      y: g?.y ?? null,
      w: innerWidth,
      h: innerHeight,
      calibrated,
      provisional: !calibrated && !!g, // 前回の学習結果で出している（撮り直し中など）
      corrections: state.drift.count(performance.now()) ? state.driftCounts : null,
      target: state.calibTarget,
      model: state.physics?.chosen ? "物理モデル" : state.selection?.label ?? "",
      dist: f?.distanceCm ?? null,
      eye: f ? EYE_LABEL[f.mode] : "",
      blink: f?.blink ?? false,
    };
    fetch("/api/live", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((r: { watching?: boolean }) => (liveWatching = !!r.watching))
      .catch(() => (liveWatching = false));
  }, 50);

const download = (name: string, data: unknown) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
};

const moveDot = (p: Point | null) => {
  gazeDot.style.display = p && state.showDot ? "block" : "none";
  if (p) gazeDot.style.translate = `${p.x}px ${p.y}px`;
};

// ------------------------------------------------------------ 起動（開いたらすぐカメラ）
const startApp = async () => {
  moveDot(null);
  app.innerHTML = `
  <main class="card">
    <h1>視線計測プロトタイプ</h1>
    <p id="status" class="status">カメラと顔認識モデルを準備中…</p>
    <div class="row"><button id="retry" hidden>もう一度試す</button></div>
  </main>`;
  const status = app.querySelector("#status")!;
  const retry = app.querySelector<HTMLButtonElement>("#retry")!;
  retry.onclick = () => void startApp();
  try {
    // iPhone アプリ（ARKit）の中ならアプリから届くデータを使う。それ以外はこのブラウザでカメラを開く
    state.camera ??= isNativeArkit()
      ? startNativeCamera(() => state.eyeSetting)
      : await startCamera(video, () => state.eyeSetting, () => state.blaze?.current() ?? null);
    if (!state.prevModels) {
      status.textContent = "前回の学習結果を確認中…";
      const restored = await restoreFromMac();
      if (restored) console.info(`Mac の控えから ${restored} 件戻しました`);
      // いま iPhone にあるものは Mac にも控えを置く（前回までのデータもこれで残る）
      for (const k of [modelKey(), ...MODES.map((m) => storeKey(m))]) {
        try {
          const v = localStorage.getItem(k);
          if (v) backupToMac(k, v);
        } catch {
          // 読めなければ飛ばす
        }
      }
      state.prevModels = loadPrevModels();
    }
    if (!state.liveStarted) {
      state.liveStarted = true;
      startLivePost();
    }
    state.monitor ??= createMonitor(video, state.camera, {
      distanceRange: DIST_RANGE,
      portrait: IS_PHONE,
      getEyeSetting: () => state.eyeSetting,
      getGaze: () => (state.models.both || state.models.right || state.models.left ? state.smooth : null),
    });
    showFaceCheck();
    // 2. 学習済みモデル（BlazeGaze）を並行して動かす。読み込めなくても計測は続ける。
    // スマホでは止める：iPhone の実測で推定が間に合わず値が1件も取れないうえ、顔認識が2重になって重くなったため
    if (IS_PHONE || isNativeArkit()) state.blazeStatus = "phone-off";
    if (state.blazeStatus === "off") {
      state.blazeStatus = "loading";
      void import("./blaze")
        .then(({ startBlaze }) => startBlaze(video))
        .then((b) => {
          state.blaze = b;
          state.blazeStatus = "ready";
        })
        .catch(() => (state.blazeStatus = "failed"));
    }
  } catch (e) {
    status.textContent = `カメラを起動できませんでした：${(e as Error).message}`;
    retry.hidden = false;
  }
};

// ------------------------------------------------------------ 顔の確認
const showFaceCheck = () => {
  app.innerHTML = `
  <main class="card">
    <h2>${isNativeArkit() ? "ARKit（TrueDepth カメラ）での認識を確認" : "カメラでの認識を確認"}</h2>
    <p class="hint">明るい青の線＝目の輪郭、濃い青の円＝虹彩、<b>赤い点＝虹彩の中心</b>（視線の計算に使う点）、白丸＝鼻先（顔の向き）。</p>
    <div class="eye-mode" role="group" aria-label="検知に使う目">
      <span>検知に使う目：</span>
      ${(["auto", "both", "right", "left"] as EyeSetting[])
        .map((m) => `<button data-eye="${m}" class="${state.eyeSetting === m ? "" : "ghost"}">${EYE_LABEL[m]}${m === "auto" ? "（おすすめ）" : ""}</button>`)
        .join("")}
    </div>
    <p class="hint">自動：普段は両目。片目が1.5秒以上閉じていたら（横になって枕でつぶれた、など）開いているほうの目に固定し、両目が3秒開いたら戻ります。<br />
    髪・メガネの反射で片方の目がずっと見えにくいときは、片目に固定すると安定します（右・左は自分から見て）。</p>
    <div class="preview"></div>
    <p id="face" class="status"></p>
    <p id="blaze" class="hint"></p>
    <div class="row"><button id="calib" disabled>キャリブレーションを始める</button></div>
  </main>`;
  state.monitor?.mount(app.querySelector<HTMLDivElement>(".preview")!, "big");
  app.querySelectorAll<HTMLButtonElement>("[data-eye]").forEach((b) => {
    b.onclick = () => {
      state.eyeSetting = b.dataset.eye as EyeSetting;
      try {
        localStorage.setItem(EYE_MODE_KEY, state.eyeSetting);
      } catch {
        // 覚えられなくても今回は使える
      }
      app.querySelectorAll<HTMLButtonElement>("[data-eye]").forEach((x) => x.classList.toggle("ghost", x !== b));
    };
  });
  const face = app.querySelector("#face")!;
  const blazeLine = app.querySelector("#blaze")!;
  const btn = app.querySelector<HTMLButtonElement>("#calib")!;
  const timer = setInterval(() => {
    const f = state.camera?.current();
    const adv = f ? distanceAdvice(f.distanceCm, DIST_RANGE) : null;
    face.textContent = !f
      ? "顔が見つかりません。カメラの正面に座ってください"
      : adv && adv.level !== "ok"
        ? `! ${adv.message}`
        : `✓ 顔を検出しました${adv ? `（${adv.message}）` : ""}`;
    btn.disabled = !f;
    const label = {
      off: "",
      loading: "準備中…",
      ready: state.blaze?.current() ? "動作中 ✓" : "動作中（顔を探しています）",
      failed: "読み込めませんでした（なしで続けます）",
      "phone-off": "スマホでは止めています（重くなるため。PCでは動きます）",
    };
    blazeLine.textContent = `学習済みモデル（BlazeGaze・評価用）：${label[state.blazeStatus]}`;
  }, 200);
  btn.onclick = () => {
    clearInterval(timer);
    void runCalibration();
  };
};

// ------------------------------------------------------------ キャリブレーション
const RECORD_MS = 800;

/** スペースキーかクリックを待つ */
const waitConfirm = () =>
  new Promise<void>((resolve) => {
    const done = () => {
      removeEventListener("keydown", onKey);
      removeEventListener("pointerdown", onClick, true);
      resolve();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        done();
      }
    };
    const onClick = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".monitor")) done();
    };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onClick, true);
  });

/**
 * B-3：点を表示し、本人が「見ている」とスペース（またはクリック）で合図してから記録する。
 * 合図のあと RECORD_MS のあいだ、onFrame を毎フレーム呼ぶ。
 */
const showDot = async (layer: HTMLElement, pt: Point, onFrame: (target: Point) => void) => {
  const target = { x: pt.x * innerWidth, y: pt.y * innerHeight };
  const dot = document.createElement("div");
  dot.className = "calib-dot";
  dot.style.left = `${target.x}px`;
  dot.style.top = `${target.y}px`;
  layer.append(dot);
  state.calibTarget = target;
  // 出てきた点に目が移るまで少し待ってから合図を受け付ける
  const appear = performance.now();
  while ((await sleepFrame()) - appear < 350) dot.style.scale = String(1.8 - ((performance.now() - appear) / 350) * 0.8);
  dot.style.scale = "1";
  dot.classList.add("waiting");
  await waitConfirm();
  dot.classList.remove("waiting");
  dot.classList.add("recording");
  const start = performance.now();
  for (;;) {
    const t = (await sleepFrame()) - start;
    if (t > RECORD_MS) break;
    dot.style.scale = String(1 - (t / RECORD_MS) * 0.5);
    onFrame(target);
  }
  dot.remove();
  state.calibTarget = null;
  state.monitor?.setStatus(null);
};

const shuffle = <T,>(a: T[]) => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map(([, v]) => v);

// ---- 2. 持ち方の案内（矢印）。真ん中・上・下・左・右の5つの持ち方でデータを取る
const ARROW_ROT: Record<TiltStep, number> = { center: 0, up: 0, down: 180, left: -90, right: 90 };
const TILT_TEXT: Record<TiltStep, string> = {
  center: "いつもの持ち方で、まっすぐ",
  up: "矢印の方向にスマホを少し傾けて",
  down: "矢印の方向にスマホを少し傾けて",
  left: "矢印の方向にスマホを少し傾けて",
  right: "矢印の方向にスマホを少し傾けて",
};
const arrowSvg = (step: TiltStep) =>
  step === "center"
    ? `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" fill="none" stroke="currentColor" stroke-width="10"/><circle cx="50" cy="50" r="8" fill="currentColor"/></svg>`
    : `<svg viewBox="0 0 100 100" style="rotate:${ARROW_ROT[step]}deg"><path d="M50 8 L88 52 H64 V92 H36 V52 H12 Z" fill="currentColor"/></svg>`;

/** 基準（真ん中）の持ち方からの今の傾き。ARKit は顔の回転、Web カメラは頭の向きの手がかりから */
let tiltBase: { R?: number[]; yaw: number; pitch: number } | null = null;
const captureTiltBase = () => {
  const f = state.camera?.current();
  if (!f) return false;
  tiltBase = { R: f.raw?.R, yaw: f.features[2], pitch: f.features[3] };
  return true;
};
const currentTilt = (): Tilt | null => {
  const f = state.camera?.current();
  if (!f || !tiltBase) return null;
  if (tiltBase.R && f.raw?.R) return relativeTilt(tiltBase.R, f.raw.R);
  const d = 180 / Math.PI;
  return { nod: (f.features[3] - tiltBase.pitch) * d, shake: (f.features[2] - tiltBase.yaw) * d };
};

/** 大きな矢印を出し、その持ち方を 0.6 秒保てるまで待つ（届くまで半透明、届いたら濃く） */
const waitForTilt = async (layer: HTMLElement, guide: ReturnType<typeof createTiltGuide>, step: TiltStep, title: string) => {
  guide.setStep(step);
  const box = document.createElement("div");
  box.className = "tilt-guide";
  box.innerHTML = `<div class="tilt-title">${title}</div><div class="tilt-arrow">${arrowSvg(step)}</div><div class="tilt-text">${TILT_TEXT[step]}</div><div class="tilt-now"></div><button class="ghost tilt-skip" hidden>このまま進む（角度はだいたいでOK）</button>`;
  layer.append(box);
  const arrow = box.querySelector<HTMLDivElement>(".tilt-arrow")!;
  const now = box.querySelector<HTMLDivElement>(".tilt-now")!;
  const skip = box.querySelector<HTMLButtonElement>(".tilt-skip")!;
  let skipped = false;
  skip.onclick = (e) => {
    e.stopPropagation();
    skipped = true;
  };
  const started = performance.now();
  const goal = step === "center" ? "上下・左右とも 6° 以内" : "5° 以上";
  for (;;) {
    const t = await sleepFrame();
    const tilt = currentTilt();
    const r = tilt ? guide.push(tilt, t) : { inPose: false, held: false, progress: 0 };
    arrow.style.opacity = String(r.held ? 1 : 0.25 + r.progress * 0.5);
    now.textContent = tilt ? `今の傾き：上下 ${Math.round(Math.abs(tilt.nod))}°・左右 ${Math.round(Math.abs(tilt.shake))}°（目安：${goal}）` : "顔を探しています…";
    // 8 秒たっても決まらなければ、角度が合わなくても進めるようにする（データは今の角度のまま取る）
    if (t - started > 8000) skip.hidden = false;
    if (r.held || skipped) break;
  }
  box.classList.add("ok");
  const t0 = performance.now();
  while ((await sleepFrame()) - t0 < 400); // 濃くなったのを見せてから始める
  box.remove();
};

/** データ取りの最中に左上に出す小さな矢印（持ち方が戻ったら半透明） */
const tiltIndicator = (layer: HTMLElement, guide: ReturnType<typeof createTiltGuide>, step: TiltStep) => {
  const el = document.createElement("div");
  el.className = "tilt-mini";
  el.innerHTML = arrowSvg(step);
  layer.append(el);
  return {
    tick: () => {
      const tilt = currentTilt();
      el.style.opacity = tilt && guide.push(tilt, performance.now()).inPose ? "1" : "0.25";
    },
    remove: () => el.remove(),
  };
};

/** 1. 動く点を目で追ってもらい、そのあいだの目の特徴量を集める */
const runPursuit = async (
  layer: HTMLElement,
  progress: HTMLElement,
  orientation: "rows" | "cols" = "rows",
  step = "",
  opts: { durationMs?: number; rows?: number; groupPrefix?: string; tick?: () => void } = {},
): Promise<{ samples: ModeSamples; lag: number }> => {
  const DURATION = opts.durationMs ?? PURSUIT_MS;
  const P = createPursuit(DURATION, 0.08, orientation, 0.04, opts.rows ?? 5); // 上端まで学習する
  const dot = document.createElement("div");
  dot.className = "calib-dot recording";
  layer.append(dot);
  const place = (q: Point) => {
    dot.style.left = `${q.x * innerWidth}px`;
    dot.style.top = `${q.y * innerHeight}px`;
    state.calibTarget = { x: q.x * innerWidth, y: q.y * innerHeight };
  };
  place(P.at(0));
  progress.textContent = `${step}この点を目で追ってください。もうすぐ${orientation === "cols" ? "縦に" : "横に"}動きます`;
  const wait = performance.now();
  while ((await sleepFrame()) - wait < 1200);

  // 生のフレームを全部残しておき、終わってから「目の遅れ」を推定して学習データにする
  const stream: PursuitFrame[] = [];
  const primary = primaryMode();
  let lastFrameAt = 0;
  const start = performance.now();
  for (;;) {
    const t = (await sleepFrame()) - start;
    if (t > DURATION) break;
    place(P.at(t));
    opts.tick?.();
    const f = state.camera?.current();
    if (f && f.at !== lastFrameAt) {
      lastFrameAt = f.at;
      stream.push({ t: f.at - start, all: f.all, usable: f.usable, raw: f.raw });
    }
    const n = stream.filter((x) => x.usable.includes(primary)).length;
    progress.textContent = `${step}目で点を追ってください　残り ${Math.ceil((DURATION - t) / 1000)} 秒　記録 ${n} 件`;
    state.monitor?.setStatus(`● 記録中 ${n}件`);
  }
  dot.remove();
  state.calibTarget = null;
  state.monitor?.setStatus(null);
  const view = { w: innerWidth, h: innerHeight }; // 点を出した画面の大きさ
  const lag = estimateLag(stream, P, view, primary);
  const samples = emptyModeSamples();
  for (const m of MODES) {
    // 点の位置は本体の縦向き座標に直して記録する。持ち方ごとに別の時間のまとまりとして扱う（交差検証で混ざらないように）
    samples[m] = buildPursuitSamples(stream, P, lag, view, m, toDev).map((x) => ({ ...x, group: `${opts.groupPrefix ?? ""}${x.group}` }));
  }
  return { samples, lag };
};

/** 13点を順に出し、本人の合図のあとに記録する */
const runPoints = async (layer: HTMLElement, progress: HTMLElement, step = "", tick?: () => void): Promise<ModeSamples> => {
  const samples = emptyModeSamples();
  const primary = primaryMode();
  const calib = shuffle(calibrationPoints(0.08, 0.05)); // 一番上の段は上端寄り
  for (const [i, pt] of calib.entries()) {
    progress.textContent = `${step}学習 ${i + 1} / ${calib.length}　点を見て ${TAP}`;
    await showDot(layer, pt, (target) => {
      tick?.();
      const f = state.camera?.current();
      if (f) for (const m of f.usable) samples[m].push({ features: f.all[m], target: toDev(target), raw: f.raw });
      state.monitor?.setStatus(`● 記録中 ${samples[primary].length}件`);
    });
  }
  // 点ごとに外れ値（よそ見・誤検出）を捨てる
  return { both: rejectOutliers(samples.both), right: rejectOutliers(samples.right), left: rejectOutliers(samples.left) };
};

type Method = "thorough" | "pursuit" | "points";
const METHOD_LABEL: Record<Method, string> = { thorough: "しっかり：5つの持ち方＋13点", pursuit: "動く点", points: "13点" };

export type CalibInfo = {
  method: Method;
  current: number;
  stored: number;
  dropped: number;
  curve: { half: number; full: number };
  lags: number[];
};

const runCalibration = async () => {
  moveDot(null);
  floatMonitor();
  // 今のモデルは「仮の視線」として残す（撮っている間も Mac のモニターに見ている位置を出すため）
  if (Object.keys(state.models).length) state.prevModels = { ...state.models };
  state.models = {};
  state.smooth = null;
  state.filter = createOneEuro2D();
  state.extraSamples = emptyModeSamples();
  state.clickFixes = 0;
  state.drift.clear();
  state.driftCounts = { tap: 0, pursuit: 0, start: 0 };
  const storedCount = loadStore().length;
  app.innerHTML = `
  <div class="calib">
    <div class="calib-msg" id="msg">
      <h2>キャリブレーション</h2>
      <p><b>おすすめ：しっかり</b>（約2分）<br />
        5つの持ち方（真ん中・上・下・左・右）で動く点を目で追い、最後に13点を見て${TAP}。<br />
        矢印の方向にスマホを少し（10°くらい）傾けてください。角度が合うと矢印が濃くなって始まります。</p>
      <p class="hint">そのあと確認用に6点、点を見て${TAP}してください。${IS_PHONE ? "スマホ" : "頭"}はなるべく動かさず、目だけで追ってください。</p>
      <div class="row center">
        <button id="m-thorough">しっかり</button>
        <button id="m-pursuit" class="ghost">動く点だけ（約${Math.round(PURSUIT_MS / 1000)}秒）</button>
        <button id="m-points" class="ghost">13点だけ</button>
      </div>
      ${storedCount ? `<p class="hint">これまでに貯めた学習データ ${storedCount} 件も一緒に使います。</p>` : ""}
    </div>
    <div class="calib-progress" id="progress"></div>
  </div>`;
  const layer = app.querySelector<HTMLDivElement>(".calib")!;
  const msg = app.querySelector<HTMLDivElement>("#msg")!;
  const progress = app.querySelector<HTMLDivElement>("#progress")!;
  const method = await new Promise<Method>((r) => {
    app.querySelector<HTMLButtonElement>("#m-thorough")!.onclick = () => r("thorough");
    app.querySelector<HTMLButtonElement>("#m-pursuit")!.onclick = () => r("pursuit");
    app.querySelector<HTMLButtonElement>("#m-points")!.onclick = () => r("points");
  });
  msg.remove();
  // スマホは画面が小さいので学習中はカメラ窓を隠す。PCは点と重ならない下端に出す
  nativePreview(false);
  if (IS_PHONE) state.monitor?.unmount();
  else floatMonitor("calib");

  let currentBy: ModeSamples;
  let lags: number[] = []; // 推定した目の遅れ（ms）
  if (method === "thorough") {
    // 横と縦の両方を走らせ、最後に止まった13点で位置の基準を固める
    // 5つの持ち方（真ん中・上・下・左・右）でデータを取り、持つ角度が変わっても当たるように学習する
    const guide = createTiltGuide();
    const partialId = new Date().toISOString();
    progress.textContent = "いつもの持ち方で、まっすぐ持ってください";
    while (!captureTiltBase()) await sleepFrame(); // 今の持ち方を基準（真ん中）にする
    const phases: { step: TiltStep; title: string; orientation: "rows" | "cols"; ms: number; rows: number }[] = [
      { step: "center", title: "① 真ん中", orientation: "rows", ms: PURSUIT_MS, rows: 5 },
      { step: "up", title: "② 上", orientation: "cols", ms: 12000, rows: 3 },
      { step: "down", title: "③ 下", orientation: "cols", ms: 12000, rows: 3 },
      { step: "left", title: "④ 左", orientation: "rows", ms: 12000, rows: 3 },
      { step: "right", title: "⑤ 右", orientation: "rows", ms: 12000, rows: 3 },
    ];
    currentBy = { both: [], right: [], left: [] };
    for (const ph of phases) {
      progress.textContent = `${ph.title}：矢印の方向にスマホを傾けてください`;
      await waitForTilt(layer, guide, ph.step, ph.title);
      const ind = tiltIndicator(layer, guide, ph.step);
      const r = await runPursuit(layer, progress, ph.orientation, `${ph.title}：`, {
        durationMs: ph.ms,
        rows: ph.rows,
        groupPrefix: `${ph.step}-`,
        tick: ind.tick,
      });
      ind.remove();
      lags.push(r.lag);
      for (const m of MODES) currentBy[m].push(...r.samples[m]);
      // 持ち方1つ分ずつ Mac に送っておく（途中でアプリが落ちてもデータが残る）
      void sendToMac("partial", { session: partialId, phase: ph.step, lag: r.lag, screen: screenSize(), mode: primaryMode(), samples: r.samples[primaryMode()] });
    }
    // 最後に真ん中に戻して、止まった13点で位置の基準を固める
    progress.textContent = "⑥ 真ん中に戻してください";
    await waitForTilt(layer, guide, "center", "⑥ 真ん中に戻して");
    const ind = tiltIndicator(layer, guide, "center");
    const pts = await runPoints(layer, progress, "⑥ ", ind.tick);
    ind.remove();
    void sendToMac("partial", { session: partialId, phase: "points", screen: screenSize(), mode: primaryMode(), samples: pts[primaryMode()] });
    for (const m of MODES) currentBy[m].push(...pts[m]);
  } else if (method === "pursuit") {
    const r = await runPursuit(layer, progress);
    lags = [r.lag];
    currentBy = r.samples;
  } else {
    currentBy = await runPoints(layer, progress);
  }
  const primary = primaryMode();
  const current = currentBy[primary];
  if (current.length < 80) {
    alert("顔がうまく取れませんでした。明るさと姿勢を確認して、もう一度やってください。");
    return showFaceCheck();
  }

  progress.textContent = "学習しています…";
  const learnStart = performance.now();
  try {
    await sleepFrame();
    await sleepFrame();
    // 今回のデータ＋貯めたデータで学習する。まず中心の目でモデルを選び、ほかの目も同じ設定で学習する
    const session = `${new Date().toISOString().slice(0, 16)}-${method}`;
    const prepare = (m: EyeMode) => {
      const stored = fromStored(loadStore(m), screenSize());
      const all = [...stored, ...currentBy[m]];
      return { stored, all, cleaned: all.length >= 80 ? rejectByResidual(all, 1) : [] };
    };
    const main = prepare(primary);
    const { stored, all, cleaned } = main;
    // データが多いときはモデル選びだけ間引いて速くする（最終の学習は全部で）
    const step = Math.ceil(cleaned.length / 1500);
    const forSelect = step > 1 ? cleaned.filter((_, i) => i % step === 0) : cleaned;
    const sel0 = selectModel(forSelect);
    const sel = { ...sel0, model: trainRecipe(cleaned, sel0.recipe) };
    const curve = learningCurve(forSelect, sel.recipe);
    state.selection = sel;
    for (const m of MODES) {
      const d = m === primary ? main : prepare(m);
      if (d.cleaned.length < 80) continue; // その目のデータが足りなければ作らない
      state.calibSamples[m] = d.cleaned;
      state.models[m] = m === primary ? sel.model : trainRecipe(d.cleaned, sel.recipe);
      // 今回のデータ（外れ値を除いたもの）を貯める。貯めたデータの group は「セッション:区画」
      const kept = d.cleaned.filter((x) => !x.group?.includes(":"));
      saveStore(appendStore(loadStore(m), toStored(kept, screenSize(), session)), m);
    }
    const currentKept = cleaned.filter((x) => !x.group?.includes(":"));
    // 物理モデル（ARKit で生の値があるとき）：持つ角度を計算で処理する。時間でまとめて抜いて当てる比べ方で、回帰より当たれば使う
    state.physics = null;
    if (currentKept.some((x) => x.raw)) {
      progress.textContent = "物理モデルを調べています…";
      await sleepFrame();
      const physCv = crossValidatePhysics(currentKept, primary);
      const chosen = Number.isFinite(physCv) && physCv < sel.cvError;
      let theta: PhysicsModel["theta"] | null = null;
      if (chosen) {
        for (const m of MODES) {
          const withRaw = state.calibSamples[m].filter((x) => x.raw) as (GazeSample & { raw: NonNullable<GazeSample["raw"]> })[];
          if (withRaw.length < 80) continue;
          const pm = fitPhysics(withRaw, m);
          state.models[m] = pm;
          if (m === primary) theta = pm.theta;
        }
      }
      state.physics = { cv: physCv, regressionCv: sel.cvError, chosen, theta };
    }
    const learnMs = performance.now() - learnStart;
    state.prevModels = { ...state.models };
    savePrevModels();

    // 確認用の4点で誤差を測る
    const results: { target: Point; predicted: Point }[] = [];
    const validationRaw: { target: Point; preds: Point[] }[] = [];
    const valid = validationPoints();
    for (const [i, pt] of valid.entries()) {
      progress.textContent = `確認 ${i + 1} / ${valid.length}　点を見て ${TAP}`;
      const preds: Point[] = [];
      let tgt: Point = { x: 0, y: 0 };
      await showDot(layer, pt, (target) => {
        tgt = target;
        const p = rawGaze();
        if (p) preds.push(p);
        state.monitor?.setStatus(`● 確認中 ${preds.length}`);
      });
      validationRaw.push({ target: tgt, preds });
      if (preds.length) {
        const avg = {
          x: preds.reduce((a, p) => a + p.x, 0) / preds.length,
          y: preds.reduce((a, p) => a + p.y, 0) / preds.length,
        };
        results.push({ target: tgt, predicted: avg });
      }
    }
    const diag = Math.hypot(innerWidth, innerHeight);
    const stats = results.length ? errorStats(results) : { mean: diag, meanX: diag, meanY: diag };
    state.errorRatio = stats.mean / diag;
    state.quality = qualityFromError(state.errorRatio);
    state.lastPursuitAt = performance.now(); // キャリブレーション直後は動く点の補正はいらない
    const info: CalibInfo = { method, current: currentKept.length, stored: stored.length, dropped: all.length - cleaned.length, curve, lags };
    // 数値だけの診断データ（映像・画像は含めない）
    state.diag = {
      created_at: new Date().toISOString(),
      device: IS_PHONE ? "phone" : "desktop",
    source: isNativeArkit() ? "arkit" : "web-camera",
      screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, angle: screenAngle() },
      video: { w: video.videoWidth, h: video.videoHeight },
      feature_names: [
        "eye_h", "eye_v", "yaw", "pitch", "tx", "ty", "tz", "eye_h_diff", "eye_v_diff", "lid_open", "lid_upper",
        "geo_px_cm", "geo_py_cm", "geo_dist_cm", "geo_theta_h", "geo_theta_v",
        "blaze_x", "blaze_y",
      ],
      blaze_status: state.blazeStatus,
      eye_setting: state.eyeSetting,
      models: MODES.filter((m) => state.models[m]),
      calibration: { ...info, samples: currentKept },
      selection: { label: sel.label, recipe: sel.recipe, cv_error_px: sel.cvError, table: sel.table },
      pursuit_lag_ms: lags,
      // 段階ごとの顔までの距離（cm）。学習中に距離が変わったかを確かめる
      distance_by_phase: (["r", "v", "p"] as const).map((ph) => {
        const xs = currentKept.filter((x) => (ph === "p" ? !x.group : x.group?.startsWith(ph)));
        const ds = xs.map((x) => x.features[13]).filter((v) => v > 0);
        return { phase: ph === "r" ? "横" : ph === "v" ? "縦" : "13点", n: xs.length, cm: ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : null };
      }),
      stored_used: stored.length,
      physics: state.physics,
      learn_ms: Math.round(learnMs),
      region_error: regionError(results, innerHeight),
      user_agent: navigator.userAgent,
      validation: validationRaw,
      error: stats,
    };
    showCalibResult(results, stats, info);
  } catch (err) {
    // 想定外のエラーで画面が止まらないよう、内容を出してやり直せるようにする（エラー内容はMacにも送る）
    const e = err as Error;
    void sendToMac("calibration", {
      created_at: new Date().toISOString(),
      error: e.message,
      stack: e.stack,
      counts: Object.fromEntries(MODES.map((m) => [m, currentBy[m].length])),
      blaze_status: state.blazeStatus,
      user_agent: navigator.userAgent,
    });
    layer.innerHTML = `
      <main class="card result-card">
        <h2>学習でエラーが起きました</h2>
        <p class="hint">${e.message.replace(/</g, "&lt;")}</p>
        <p>内容はこのMacに送りました。もう一度やり直してください。</p>
        <div class="row"><button id="retry-calib">やり直す</button><button id="back-face" class="ghost">カメラ確認に戻る</button></div>
      </main>`;
    layer.classList.add("result-screen");
    nativePreview(true);
    layer.querySelector<HTMLButtonElement>("#retry-calib")!.onclick = () => void runCalibration();
    layer.querySelector<HTMLButtonElement>("#back-face")!.onclick = () => showFaceCheck();
  }
};

const QUALITY_LABEL: Record<CalibrationQuality, string> = {
  good: "good（コマ単位で使える）",
  fair: "fair（大きいコマなら使える）",
  poor: "poor（分析から除外される精度）",
};

const showCalibResult = (
  results: { target: Point; predicted: Point }[],
  stats: { mean: number; meanX: number; meanY: number },
  info: CalibInfo,
) => {
  const verdict = curveVerdict(info.curve);
  const region = regionError(results, innerHeight);
  app.innerHTML = `
  <div class="calib result-screen">
    <svg class="calib-svg" width="${innerWidth}" height="${innerHeight}">
      ${results
        .map(
          (r) => `
        <line x1="${r.target.x}" y1="${r.target.y}" x2="${r.predicted.x}" y2="${r.predicted.y}" stroke="#3b82f6" stroke-width="2" stroke-dasharray="6 6"/>
        <circle cx="${r.target.x}" cy="${r.target.y}" r="10" fill="#1d4ed8"/>
        <circle cx="${r.predicted.x}" cy="${r.predicted.y}" r="12" fill="none" stroke="#3b82f6" stroke-width="3"/>`,
        )
        .join("")}
    </svg>
    <main class="card result-card">
      <h2>キャリブレーション結果</h2>
      <p class="big ${state.quality}">${QUALITY_LABEL[state.quality]}</p>
      <div class="row">
        <button id="read">仮の漫画で試す</button>
        <button id="again" class="ghost">やり直す</button>
      </div>
      <p>平均誤差 <b>${Math.round(stats.mean)}px</b>（画面の対角線の ${(state.errorRatio * 100).toFixed(1)}%）</p>
      <p>うち <b>横 ${Math.round(stats.meanX)}px</b>・<b>縦 ${Math.round(stats.meanY)}px</b>${
        Number.isFinite(region.top) || Number.isFinite(region.bottom)
          ? `　／<b>画面上 ${Math.round(region.top)}px・画面下 ${Math.round(region.bottom)}px</b>（それ以外 ${Math.round(region.rest)}px）`
          : ""
      }</p>
      <p>学習データ：今回 ${info.current} 件（${METHOD_LABEL[info.method]}）＋ 貯めたデータ ${info.stored} 件（外れ値 ${info.dropped} 件を除外）</p>
      ${
        state.selection
          ? state.physics?.chosen
            ? `<p>採用したモデル：<b>物理モデル（持つ角度を計算で処理）</b>　目の回転の補正 横×${state.physics.theta?.gH.toFixed(2)}・縦×${state.physics.theta?.gV.toFixed(2)}／学習に使っていない場所を当てた誤差 ${Math.round(state.physics.cv)}px（回帰なら ${Math.round(state.physics.regressionCv)}px）</p>`
            : `<p>採用したモデル：<b>${state.selection.label}</b>／学習に使っていない場所を当てた誤差 ${Math.round(state.selection.cvError)}px${
              info.lags.length ? `／目の遅れ ${info.lags.map((l) => `${l}ms`).join("・")}` : ""
            }</p>`
          : ""
      }
      ${
        state.physics && !state.physics.chosen && Number.isFinite(state.physics.cv)
          ? `<p class="hint">物理モデル：${Math.round(state.physics.cv)}px（回帰 ${Math.round(state.physics.regressionCv)}px のほうが当たったので不採用）</p>`
          : ""
      }
      <p>学習量の効果：データ半分 ${Math.round(info.curve.half)}px → 全部 ${Math.round(info.curve.full)}px
        <b>${verdict === "grow" ? "→ 学習を増やすとまだ伸びる" : "→ 頭打ち（カメラ・明るさ・距離が限界）"}</b></p>
      <p class="hint">${
        verdict === "grow"
          ? "もう1〜2回キャリブレーションすると、データが貯まって精度が上がる見込みです。"
          : "データを増やしても効果は小さめ。近づく・明るくする・カメラの正面に座るほうが効きます。"
      }</p>
      <p class="hint" id="sent-status">このMacに診断データを送っています…</p>
      <p class="hint">● 本当の位置　○ 推定した位置。赤い点（あなたの視線）が動くか試してみてください。</p>
      <div id="mon"></div>
      <div class="row">
        <button id="diag" class="ghost">診断データを保存</button>
        <button id="forget" class="ghost">貯めた学習データを消す</button>
      </div>
    </main>
  </div>`;
  state.monitor?.mount(app.querySelector<HTMLDivElement>("#mon")!, "big");
  nativePreview(true);
  const sentStatus = app.querySelector<HTMLParagraphElement>("#sent-status")!;
  void sendToMac("calibration", state.diag).then((file) => {
    sentStatus.textContent = file ? `✓ このMacに診断データを送りました（${file}）` : "このMacに送れませんでした（「診断データを保存」で手動でも保存できます）";
  });
  app.querySelector<HTMLButtonElement>("#read")!.onclick = () => showReader();
  app.querySelector<HTMLButtonElement>("#again")!.onclick = () => void runCalibration();
  app.querySelector<HTMLButtonElement>("#diag")!.onclick = () =>
    download(`gaze-diagnostics-${Date.now()}.json`, state.diag);
  app.querySelector<HTMLButtonElement>("#forget")!.onclick = () => {
    const total = MODES.reduce((n, m) => n + loadStore(m).length, 0);
    if (!confirm(`このブラウザに貯めた学習データ ${total} 件を消しますか？（今の学習結果はそのまま使えます）`)) return;
    for (const m of MODES) saveStore([], m);
    alert("消しました。次のキャリブレーションからは今回のデータだけで学習します。");
  };
  const live = async () => {
    while (app.querySelector(".result-card")) {
      moveDot(readGaze());
      await sleepFrame();
    }
  };
  void live();
};

// ------------------------------------------------------------ 読む

// ページの切り替わりに、動く点を数秒だけ目で追ってもらい、使いながらの補正に入れる。
// 毎回だと邪魔なので、前回から 45 秒以上たったときだけ
const MINI_MS = 4000;
const MINI_EVERY_MS = 45000;
const MINI_LAG_MS = 100; // 目が点を追う遅れ（キャリブレーションの実測はいつも 100ms）
const maybeMiniPursuit = async () => {
  if (!Object.keys(state.models).length || performance.now() - state.lastPursuitAt < MINI_EVERY_MS) return;
  const overlay = document.createElement("div");
  overlay.className = "mini-pursuit";
  overlay.innerHTML = `<p class="hint">ずれの補正：点を目で追ってください（${MINI_MS / 1000}秒）</p><button class="ghost" id="skip-mini">スキップ</button>`;
  const dot = document.createElement("div");
  dot.className = "calib-dot recording";
  overlay.append(dot);
  document.body.append(overlay);
  let skip = false;
  overlay.querySelector<HTMLButtonElement>("#skip-mini")!.onclick = () => (skip = true);
  const frames: { t: number; mode: EyeMode; features: number[]; raw: GazeSample["raw"]; blink: boolean }[] = [];
  let lastAt = 0;
  // 出てきた点に目が移るまで少し待つ
  const at0 = miniPursuitAt(0, MINI_MS, innerWidth, innerHeight);
  dot.style.left = `${at0.x}px`;
  dot.style.top = `${at0.y}px`;
  const wait = performance.now();
  while ((await sleepFrame()) - wait < 700 && !skip);
  const start = performance.now();
  for (;;) {
    const t = (await sleepFrame()) - start;
    if (t > MINI_MS || skip) break;
    const q = miniPursuitAt(t, MINI_MS, innerWidth, innerHeight);
    dot.style.left = `${q.x}px`;
    dot.style.top = `${q.y}px`;
    state.calibTarget = q;
    const f = state.camera?.current();
    if (f && f.at !== lastAt) {
      lastAt = f.at;
      frames.push({ t: f.at - start, mode: f.mode, features: f.features, raw: f.raw, blink: f.blink });
    }
  }
  state.calibTarget = null;
  overlay.remove();
  if (skip) return;
  const now = performance.now();
  let n = 0;
  for (const fr of frames) {
    if (fr.t < 500 || fr.blink) continue; // 最初は目が点に追いつく途中
    const model = state.models[fr.mode];
    const pred = model ? predictDev(model, fr.features, fr.raw) : null;
    if (!pred) continue;
    const target = toDev(miniPursuitAt(fr.t - MINI_LAG_MS, MINI_MS, innerWidth, innerHeight));
    state.drift.add({ pred, target, t: now, w: 0.1 });
    n++;
  }
  if (n >= 20) {
    state.lastPursuitAt = now;
    state.driftCounts.pursuit++;
  }
};

/** 見ていた場所がわかったとき（長押し）：直前のフレームの予測との差を、使いながらの補正に入れる */
const correctAtPoint = (viewPoint: Point, at: number) => {
  if (!state.camera) return false;
  const click = { ...toDev(viewPoint), at };
  for (const m of MODES) {
    if (!state.models[m]) continue;
    const added = collectClickSamples(state.camera.recent(m), click);
    if (added.length < 3) continue;
    // 次のキャリブレーションのために貯めておく
    state.extraSamples[m].push(...added);
    saveStore(appendStore(loadStore(m), toStored(added, screenSize(), `${new Date().toISOString().slice(0, 13)}-click`)), m);
  }
  // モデル自体は学習し直さない（1回ぶんは学習データ数千件の中では効かないため）。補正の層に入れる
  const f = state.camera.current();
  const model = f ? state.models[f.mode] : undefined;
  if (!f || !model) return false;
  const preds = collectClickSamples(state.camera.recent(f.mode), click)
    .map((x) => predictDev(model, x.features, x.raw))
    .filter((p): p is Point => !!p);
  if (preds.length < 3) return false;
  const pred = { x: preds.reduce((a, p) => a + p.x, 0) / preds.length, y: preds.reduce((a, p) => a + p.y, 0) / preds.length };
  state.drift.add({ pred, target: { x: click.x, y: click.y }, t: at, w: 1 });
  state.driftCounts.tap++;
  state.clickFixes++;
  return true;
};

const showReader = () => {
  floatMonitor();
  createReader({
    root: app,
    readGaze,
    moveDot,
    showDot: () => state.showDot,
    setShowDot: (v) => (state.showDot = v),
    quality: () => `${state.quality}（${EYE_LABEL[state.eyeSetting]}）`,
    correctAt: correctAtPoint,
    noteReadingStart: (fix, target) => {
      // 最初のコマの右上の近くなら「そこを見ていた」とする（弱めに）
      const pred = rawDevGaze();
      if (!pred || Math.hypot(fix.x - target.x, fix.y - target.y) > Math.min(innerWidth, innerHeight) * 0.3) return;
      state.drift.add({ pred, target: toDev(target), t: performance.now(), w: 0.3 });
      state.driftCounts.start++;
    },
    correctionText: () => {
      const c = state.driftCounts;
      return `自動補正：長押し ${c.tap}・動く点 ${c.pursuit}・読み始め ${c.start}`;
    },
    beforeTurn: maybeMiniPursuit,
    onPageDone: (r) => {
      const page = PAGES.find((p) => p.page === r.page)!;
      const summary = buildPageSummary({
        bookId: BOOK_ID,
        page: r.page,
        sessionId: state.sessionId,
        panelIds: page.panels.map((p) => p.id),
        dwell: r.dwell,
        calibrationQuality: state.quality,
      });
      state.sent.push(summary);
      state.traces.push(r.trace);
      state.orders.push(r.order);
    },
    onResults: showResults,
    onRecalibrate: () => void runCalibration(),
  });
};

// ------------------------------------------------------------ 結果
// 長く見たコマほど濃い青
const heat = (h: number) => `rgba(29, 78, 216, ${(0.06 + h * 0.84).toFixed(2)})`;

const fmtSec = (ms: number) => (ms / 1000).toFixed(1);

const showResults = () => {
  moveDot(null);
  floatMonitor();
  app.innerHTML = `
  <main class="results">
    <h2>計測結果</h2>
    <p class="hint">${IS_PHONE ? "上" : "左"}：視線の動きの再生（青い線＝直近1秒の軌跡、枠＝その瞬間に見ていたコマ、濃い青ほど長く見たコマ）。<br />
    再生用の視線の動きはこの画面だけで使い、保存も送信もしません。送るのは${IS_PHONE ? "下" : "右"}の JSON（集計値）だけです。</p>
    <p class="hint" id="sent-status">このMacに読んだ結果を送っています…</p>
    <div class="row">
      <button id="dl">JSON をダウンロード</button>
      <button id="again" class="ghost">もう一度読む</button>
      <button id="recal" class="ghost">再キャリブレーション</button>
    </div>
    ${state.sent
      .map((s, i) => {
        const page = PAGES.find((p) => p.page === s.page)!;
        const max = Math.max(1, ...s.panels.map((p) => p.dwell_ms));
        const ord = state.orders[i];
        const num = (id: string) => page.panels.findIndex((p) => p.id === id) + 1;
        const orderText = ord
          ? `${s.page}ページ　読んだ順：${ord.firstVisits.map(num).join("→") || "―"}${ord.score === null ? "" : `（順番どおり ${Math.round(ord.score * 100)}%）`}${ord.missed.length ? `　見ていないコマ：${ord.missed.map(num).join("・")}` : ""}`
          : "";
        return `
      <section class="result" data-i="${i}">
        <p class="order-line">${orderText}</p>
        <div class="replay">
          <div class="page mini">
            ${page.panels
              .map((p) => {
                const d = s.panels.find((x) => x.panel_id === p.id)!;
                return `<div class="panel" data-id="${p.id}" style="left:${p.x * 100}%;top:${p.y * 100}%;width:${p.w * 100}%;height:${p.h * 100}%;background:${heat(d.dwell_ms / max)};color:${d.dwell_ms / max > 0.5 ? "#fff" : "#1d4ed8"}">
                  <div class="sec">${fmtSec(d.dwell_ms)}秒</div>
                  ${d.revisits ? `<div class="rev">再訪 ${d.revisits}</div>` : ""}
                </div>`;
              })
              .join("")}
            <canvas class="replay-canvas"></canvas>
          </div>
          <div class="replay-ctl">
            <button class="play ghost">一時停止</button>
            <select class="speed"><option value="1">×1</option><option value="2" selected>×2</option><option value="4">×4</option></select>
            <input class="seek" type="range" min="0" max="1000" value="0" />
            <span class="time"></span>
          </div>
        </div>
        <pre>${JSON.stringify(s, null, 2)}</pre>
      </section>`;
      })
      .join("")}
  </main>`;

  const sentStatus = app.querySelector<HTMLParagraphElement>("#sent-status")!;
  void sendToMac("reading", {
    created_at: new Date().toISOString(),
    quality: state.quality,
    error_ratio: state.errorRatio,
    eye_setting: state.eyeSetting,
    click_fixes: state.clickFixes,
    corrections: state.driftCounts,
    reading_order: state.orders,
    summaries: state.sent,
  }).then((file) => {
    sentStatus.textContent = file ? `✓ このMacに読んだ結果を送りました（${file}）` : "このMacに送れませんでした";
  });

  // ---- 再生（全ページ同時、ループ）
  const players = [...app.querySelectorAll<HTMLElement>(".result")].map((sec) => {
    const i = Number(sec.dataset.i);
    const trace = state.traces[i] ?? [];
    const page = PAGES.find((p) => p.page === state.sent[i].page)!;
    const duration = Math.max(1, trace[trace.length - 1]?.t ?? 1);
    const canvas = sec.querySelector<HTMLCanvasElement>(".replay-canvas")!;
    const panelEls = new Map([...sec.querySelectorAll<HTMLElement>(".panel")].map((el) => [el.dataset.id!, el]));
    const play = sec.querySelector<HTMLButtonElement>(".play")!;
    const speed = sec.querySelector<HTMLSelectElement>(".speed")!;
    const seek = sec.querySelector<HTMLInputElement>(".seek")!;
    const time = sec.querySelector<HTMLSpanElement>(".time")!;
    const p = { t: 0, playing: trace.length > 1 };
    play.textContent = p.playing ? "一時停止" : "再生";
    play.onclick = () => {
      p.playing = !p.playing;
      play.textContent = p.playing ? "一時停止" : "再生";
    };
    seek.oninput = () => (p.t = (Number(seek.value) / 1000) * duration);

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * devicePixelRatio) {
        canvas.width = w * devicePixelRatio;
        canvas.height = h * devicePixelRatio;
      }
      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // 直近1秒の軌跡（古いほど薄く）
      const trail = trailWindow(trace, p.t, 1000);
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      for (let k = 1; k < trail.length; k++) {
        const a = trail[k - 1].p;
        const b = trail[k].p;
        if (!a || !b) continue;
        ctx.strokeStyle = `rgba(59,130,246,${(0.15 + (k / trail.length) * 0.85).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.stroke();
      }
      const now = positionAt(trace, p.t);
      if (now) {
        ctx.fillStyle = "rgba(59,130,246,0.25)";
        ctx.strokeStyle = "#1d4ed8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(now.x * w, now.y * h, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      const looking = now ? hitPanel(page.panels, now) : null;
      panelEls.forEach((el, id) => el.classList.toggle("replay-on", id === looking));
      seek.value = String(Math.round((p.t / duration) * 1000));
      time.textContent = trace.length > 1 ? `${fmtSec(p.t)} / ${fmtSec(duration)}秒` : "記録なし";
    };
    return { p, speed, duration, draw };
  });

  let last = performance.now();
  const tick = async () => {
    while (app.querySelector(".results")) {
      const now = await sleepFrame();
      const dt = now - last;
      last = now;
      for (const pl of players) {
        if (pl.p.playing) pl.p.t = (pl.p.t + dt * Number(pl.speed.value)) % pl.duration;
        pl.draw();
      }
    }
  };
  void tick();

  app.querySelector<HTMLButtonElement>("#dl")!.onclick = () =>
    download(`gaze-summary-${state.sessionId.slice(0, 8)}.json`, state.sent);
  app.querySelector<HTMLButtonElement>("#again")!.onclick = () => {
    state.sent = [];
    state.traces = [];
    state.orders = [];
    showReader();
  };
  app.querySelector<HTMLButtonElement>("#recal")!.onclick = () => {
    state.sent = [];
    state.traces = [];
    state.orders = [];
    void runCalibration();
  };
};

void startApp();
