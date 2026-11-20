import "./style.css";
import { isNativeArkit, startCamera, startNativeCamera, type Camera, type EyeSetting } from "./camera";
import { calibrationPoints, qualityFromError, validationPoints } from "./core/calibration";
import { collectClickSamples, errorStats, regionError, rejectByResidual, rejectOutliers, trainWithExtras } from "./core/calibrate-more";
import { createPursuit } from "./core/pursuit";
import { appendStore, fromStored, parseStore, serializeStore, toStored } from "./core/store";
import { curveVerdict, learningCurve } from "./core/curve";
import { createFixationDetector } from "./core/fixation";
import { createOneEuro2D } from "./core/oneEuro";
import type { EyeMode } from "./core/features";
import { distanceAdvice, rangeFor } from "./core/distance";
import { createTraceRecorder, positionAt, trailWindow, type TracePoint } from "./core/replay";
import { selectModel, type Selection } from "./core/select";
import { createDwellTracker } from "./core/dwell";
import { hitPanel } from "./core/panels";
import { predictGaze, trainRecipe, type GazeModel, type GazeSample, type Point } from "./core/regression";
import { buildPursuitSamples, estimateLag, type PursuitFrame } from "./core/lag";
import { buildPageSummary, type CalibrationQuality, type PageSummary } from "./core/summary";
import { PAGES } from "./manga";
import { createMonitor, type Monitor } from "./monitor";
import type { Blaze } from "./blaze";

const LOST_MS = 400; // 顔が取れない時間がこれを超えたら「よそ見」扱い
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
    localStorage.setItem(storeKey(mode), serializeStore(samples));
  } catch {
    // 保存できなくても計測は続ける
  }
};
const screenSize = () => ({ w: innerWidth, h: innerHeight });

const app = document.querySelector<HTMLDivElement>("#app")!;
const video = document.querySelector<HTMLVideoElement>("#cam")!;
const gazeDot = document.createElement("div");
gazeDot.className = "gaze-dot";
document.body.append(gazeDot);

const state = {
  camera: null as Camera | null,
  models: {} as Partial<Record<EyeMode, GazeModel>>, // 両目用・右目用・左目用（使う目が途中で変わってもすぐ使える）
  quality: "poor" as CalibrationQuality,
  errorRatio: 0,
  sessionId: crypto.randomUUID(),
  sent: [] as PageSummary[],
  traces: [] as TracePoint[][], // sent と同じ順。結果画面の再生用（送信しない）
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
  monitor: null as Monitor | null,
};

/** カメラ起動後は、どの画面でもモニターを右下に浮かせて表示する */
const floatMonitor = (mode: "default" | "calib" = "default") => {
  state.monitor?.setFloatMode(mode);
  state.monitor?.mount(document.body, "float");
};

const sleepFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

/** 生の予測（平滑化なし）。取れなければ null */
const rawGaze = (): Point | null => {
  const f = state.camera?.current();
  const model = f ? state.models[f.mode] : undefined;
  if (!f || !model || f.blink) return null;
  const p = predictGaze(model, f.features);
  // 使う手がかりが欠けていて予測できないフレームは「視線なし」
  return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
};

/** 平滑化した視線（画面px） */
const readGaze = (): Point | null => {
  const p = rawGaze();
  if (!p) return null;
  state.smooth = state.filter(p, performance.now());
  return state.smooth;
};

/** このMac（配信元のサーバー）に診断データ・読んだ結果を自動で送る。数値だけで、映像は含めない */
const sendToMac = async (kind: "calibration" | "reading", data: unknown): Promise<string | null> => {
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
  state.monitor?.setStatus(null);
};

const shuffle = <T,>(a: T[]) => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map(([, v]) => v);

/** 1. 動く点を目で追ってもらい、そのあいだの目の特徴量を集める */
const runPursuit = async (
  layer: HTMLElement,
  progress: HTMLElement,
  orientation: "rows" | "cols" = "rows",
  step = "",
): Promise<{ samples: ModeSamples; lag: number }> => {
  const P = createPursuit(PURSUIT_MS, 0.08, orientation);
  const dot = document.createElement("div");
  dot.className = "calib-dot recording";
  layer.append(dot);
  const place = (q: Point) => {
    dot.style.left = `${q.x * innerWidth}px`;
    dot.style.top = `${q.y * innerHeight}px`;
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
    if (t > PURSUIT_MS) break;
    place(P.at(t));
    const f = state.camera?.current();
    if (f && f.at !== lastFrameAt) {
      lastFrameAt = f.at;
      stream.push({ t: f.at - start, all: f.all, usable: f.usable });
    }
    const n = stream.filter((x) => x.usable.includes(primary)).length;
    progress.textContent = `${step}目で点を追ってください　残り ${Math.ceil((PURSUIT_MS - t) / 1000)} 秒　記録 ${n} 件`;
    state.monitor?.setStatus(`● 記録中 ${n}件`);
  }
  dot.remove();
  state.monitor?.setStatus(null);
  const screen = screenSize();
  const lag = estimateLag(stream, P, screen, primary);
  const samples = emptyModeSamples();
  for (const m of MODES) samples[m] = buildPursuitSamples(stream, P, lag, screen, m);
  return { samples, lag };
};

/** 13点を順に出し、本人の合図のあとに記録する */
const runPoints = async (layer: HTMLElement, progress: HTMLElement, step = ""): Promise<ModeSamples> => {
  const samples = emptyModeSamples();
  const primary = primaryMode();
  const calib = shuffle(calibrationPoints(0.08));
  for (const [i, pt] of calib.entries()) {
    progress.textContent = `${step}学習 ${i + 1} / ${calib.length}　点を見て ${TAP}`;
    await showDot(layer, pt, (target) => {
      const f = state.camera?.current();
      if (f) for (const m of f.usable) samples[m].push({ features: f.all[m], target });
      state.monitor?.setStatus(`● 記録中 ${samples[primary].length}件`);
    });
  }
  // 点ごとに外れ値（よそ見・誤検出）を捨てる
  return { both: rejectOutliers(samples.both), right: rejectOutliers(samples.right), left: rejectOutliers(samples.left) };
};

type Method = "thorough" | "pursuit" | "points";
const METHOD_LABEL: Record<Method, string> = { thorough: "しっかり：動く点（横・縦）＋13点", pursuit: "動く点", points: "13点" };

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
  state.models = {};
  state.smooth = null;
  state.filter = createOneEuro2D();
  state.extraSamples = emptyModeSamples();
  state.clickFixes = 0;
  const storedCount = loadStore().length;
  app.innerHTML = `
  <div class="calib">
    <div class="calib-msg" id="msg">
      <h2>キャリブレーション</h2>
      <p><b>おすすめ：しっかり</b>（約${Math.round((PURSUIT_MS * 2) / 1000) + 30}秒）<br />
        ① 動く点を目で追う（横のジグザグ）→ ② 動く点を目で追う（縦のジグザグ）→ ③ 13点を見て${TAP}</p>
      <p class="hint">そのあと確認用に5点、点を見て${TAP}してください。${IS_PHONE ? "スマホ" : "頭"}はなるべく動かさず、目だけで追ってください。</p>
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
  if (IS_PHONE) state.monitor?.unmount();
  else floatMonitor("calib");

  let currentBy: ModeSamples;
  let lags: number[] = []; // 推定した目の遅れ（ms）
  if (method === "thorough") {
    // 横と縦の両方を走らせ、最後に止まった13点で位置の基準を固める
    const rows = await runPursuit(layer, progress, "rows", "① ");
    const cols = await runPursuit(layer, progress, "cols", "② ");
    const pts = await runPoints(layer, progress, "③ ");
    lags = [rows.lag, cols.lag];
    currentBy = { both: [], right: [], left: [] };
    for (const m of MODES) currentBy[m] = [...rows.samples[m], ...cols.samples[m], ...pts[m]];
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
    const learnMs = performance.now() - learnStart;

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
    const info: CalibInfo = { method, current: currentKept.length, stored: stored.length, dropped: all.length - cleaned.length, curve, lags };
    // 数値だけの診断データ（映像・画像は含めない）
    state.diag = {
      created_at: new Date().toISOString(),
      device: IS_PHONE ? "phone" : "desktop",
    source: isNativeArkit() ? "arkit" : "web-camera",
      screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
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
        Number.isFinite(region.bottom) ? `　／<b>画面下 ${Math.round(region.bottom)}px</b>（それ以外 ${Math.round(region.rest)}px）` : ""
      }</p>
      <p>学習データ：今回 ${info.current} 件（${METHOD_LABEL[info.method]}）＋ 貯めたデータ ${info.stored} 件（外れ値 ${info.dropped} 件を除外）</p>
      ${
        state.selection
          ? `<p>採用したモデル：<b>${state.selection.label}</b>／学習に使っていない場所を当てた誤差 ${Math.round(state.selection.cvError)}px${
              info.lags.length ? `／目の遅れ ${info.lags.map((l) => `${l}ms`).join("・")}` : ""
            }</p>`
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
  const sentStatus = app.querySelector<HTMLParagraphElement>("#sent-status")!;
  void sendToMac("calibration", state.diag).then((file) => {
    sentStatus.textContent = file ? `✓ このMacに診断データを送りました（${file}）` : "このMacに送れませんでした（「診断データを保存」で手動でも保存できます）";
  });
  app.querySelector<HTMLButtonElement>("#read")!.onclick = () => showReader(0);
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
let readerToken = 0;

const showReader = (index: number) => {
  const token = ++readerToken;
  const page = PAGES[index];
  app.innerHTML = `
  <div class="reader">
    <div class="page" id="page">
      ${page.panels
        .map(
          (p) => `
        <div class="panel" data-id="${p.id}" style="left:${p.x * 100}%;top:${p.y * 100}%;width:${p.w * 100}%;height:${p.h * 100}%">
          <div class="art">${p.art}</div>
          ${p.line ? `<div class="bubble">${p.line}</div>` : ""}
          <div class="pid">${p.id}</div>
        </div>`,
        )
        .join("")}
      <div class="page-no">${page.page} / ${PAGES.length}</div>
    </div>
    <aside class="side">
      <h3>精度：${state.quality}（${EYE_LABEL[state.eyeSetting]}）　<span class="page-count">${page.page} / ${PAGES.length}ページ</span></h3>
      <div id="bars"></div>
      <label><input type="checkbox" id="show-dot" ${state.showDot ? "checked" : ""}/> 視線を表示</label>
      <label><input type="checkbox" id="show-hl" checked /> 見ているコマを強調</label>
      <div class="row">
        <button id="prev" class="ghost" ${index === 0 ? "disabled" : ""}>← 前へ</button>
        <button id="next" ${index === PAGES.length - 1 ? "disabled" : ""}>次へ →</button>
      </div>
      <button id="done">結果を見る</button>
      <button id="recal" class="ghost">再キャリブレーション</button>
      <p class="hint" id="fix-info"></p>
      <p class="hint">ずれてきたら、<b>見ている場所をクリック</b>すると補正されます。</p>
      <p class="hint">←→キーでもページ送り。ページを離れたときに集計値を「送信」します（デモなので画面に表示するだけ）。</p>
    </aside>
  </div>`;

  const pageEl = app.querySelector<HTMLDivElement>("#page")!;
  const bars = app.querySelector<HTMLDivElement>("#bars")!;
  const panelEls = new Map([...pageEl.querySelectorAll<HTMLDivElement>(".panel")].map((el) => [el.dataset.id!, el]));
  const showHl = app.querySelector<HTMLInputElement>("#show-hl")!;
  floatMonitor();
  app.querySelector<HTMLInputElement>("#show-dot")!.onchange = (e) =>
    (state.showDot = (e.target as HTMLInputElement).checked);

  const startedAt = performance.now();
  const tracker = createDwellTracker({ minSwitchMs: 120 }, startedAt);
  // B-2：視線が止まっている（注視）ときだけコマを判定する。跳んでいる最中は直前のコマのまま
  const fixation = createFixationDetector({ maxDispersionPx: Math.max(80, Math.min(innerWidth, innerHeight) * 0.1), minDurationMs: 100 });
  const fixInfo = app.querySelector<HTMLDivElement>("#fix-info");
  const showFixInfo = () => {
    if (fixInfo) fixInfo.textContent = `クリック補正 ${state.clickFixes} 回（追加データ ${state.extraSamples[primaryMode()].length} 件）`;
  };
  showFixInfo();
  // B-3：クリックした瞬間はその場所を見ているので、直前のフレームを正解データにして学習し直す
  const onPointer = (e: PointerEvent) => {
    if (!state.camera || !state.selection) return;
    if ((e.target as HTMLElement).closest(".monitor")) return;
    const click = { x: e.clientX, y: e.clientY, at: performance.now() };
    let any = false;
    for (const m of MODES) {
      const base = state.models[m];
      if (!base) continue;
      const added = collectClickSamples(state.camera.recent(m), click);
      if (added.length < 3) continue;
      any = true;
      state.extraSamples[m].push(...added);
      saveStore(appendStore(loadStore(m), toStored(added, screenSize(), `${new Date().toISOString().slice(0, 13)}-click`)), m);
      state.models[m] = trainWithExtras(state.calibSamples[m], state.extraSamples[m], state.selection.recipe);
    }
    if (!any) return;
    state.clickFixes++;
    showFixInfo();
  };
  addEventListener("pointerdown", onPointer, true);
  let lastSeen = startedAt;
  let frame = 0;
  // 結果画面で再生するための視線の軌跡（ページ比率の座標）
  const recorder = createTraceRecorder(33);

  const leave = (next: () => void) => {
    if (token !== readerToken) return;
    readerToken++;
    removeEventListener("keydown", onKey);
    removeEventListener("pointerdown", onPointer, true);
    const summary = buildPageSummary({
      bookId: BOOK_ID,
      page: page.page,
      sessionId: state.sessionId,
      panelIds: page.panels.map((p) => p.id),
      dwell: tracker.finish(performance.now()),
      calibrationQuality: state.quality,
    });
    state.sent.push(summary);
    state.traces.push(recorder.get());
    console.log("送信（デモ）", summary);
    next();
  };
  const go = (i: number) => leave(() => showReader(i));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" && index < PAGES.length - 1) go(index + 1);
    if (e.key === "ArrowLeft" && index > 0) go(index - 1);
  };
  addEventListener("keydown", onKey);
  app.querySelector<HTMLButtonElement>("#prev")!.onclick = () => go(index - 1);
  app.querySelector<HTMLButtonElement>("#next")!.onclick = () => go(index + 1);
  app.querySelector<HTMLButtonElement>("#done")!.onclick = () => leave(showResults);
  app.querySelector<HTMLButtonElement>("#recal")?.addEventListener("click", () => leave(() => void runCalibration()));

  const loop = async () => {
    while (token === readerToken) {
      const now = await sleepFrame();
      if (token !== readerToken) break;
      const gaze = readGaze();
      moveDot(gaze);
      const rect = pageEl.getBoundingClientRect();
      recorder.push(now - startedAt, gaze ? { x: (gaze.x - rect.left) / rect.width, y: (gaze.y - rect.top) / rect.height } : null);
      if (gaze) {
        lastSeen = now;
        const fix = fixation.push(gaze, now);
        if (fix) {
          const r = pageEl.getBoundingClientRect();
          tracker.update(hitPanel(page.panels, { x: (fix.x - r.left) / r.width, y: (fix.y - r.top) / r.height }), now);
        } else {
          tracker.update(tracker.current(), now);
        }
      } else {
        // まばたき程度なら見ていたコマのまま、長く取れなければよそ見
        tracker.update(now - lastSeen < LOST_MS ? tracker.current() : null, now);
      }
      const cur = tracker.current();
      panelEls.forEach((el, id) => el.classList.toggle("looking", showHl.checked && id === cur));
      if (frame++ % 6 === 0) {
        const snap = tracker.snapshot();
        const total = Math.max(1, ...Object.values(snap));
        bars.innerHTML = page.panels
          .map((p) => {
            const ms = snap[p.id] ?? 0;
            return `<div class="bar ${p.id === cur ? "on" : ""}"><span>${p.id}</span><i style="width:${(ms / total) * 100}%"></i><b>${(ms / 1000).toFixed(1)}s</b></div>`;
          })
          .join("");
      }
    }
  };
  void loop();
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
        return `
      <section class="result" data-i="${i}">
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
    showReader(0);
  };
  app.querySelector<HTMLButtonElement>("#recal")!.onclick = () => {
    state.sent = [];
    state.traces = [];
    void runCalibration();
  };
};

void startApp();
