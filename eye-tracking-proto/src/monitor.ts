import { FaceLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { Camera, EyeSetting } from "./camera";
import { LM } from "./core/features";
import { distanceAdvice, type DistanceRange } from "./core/distance";
import type { Point } from "./core/regression";
import { calibMonitorRect, clampRect, defaultFloatRect, monitorHeight, stepSize, type MonitorRect } from "./core/layout";

const STORAGE_KEY = "eye-proto.monitor";
type Layout = { custom: boolean; hidden: boolean; rect: MonitorRect | null };

const loadLayout = (): Layout => {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (v && typeof v === "object") return { custom: !!v.custom, hidden: !!v.hidden, rect: v.rect ?? null };
  } catch {
    // 保存できない環境でも既定の配置で動かす
  }
  return { custom: false, hidden: false, rect: null };
};
const saveLayout = (l: Layout) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(l));
  } catch {
    // 保存できなくても動作は続ける
  }
};

// 配色は白と青だけ（style.css と同じ値）
const BLUE = "#1d4ed8";
const BLUE_MID = "#3b82f6";
const BLUE_SOFT = "#bfdbfe";
const WHITE = "#ffffff";
const RED = "#ff2d2d"; // 例外：カメラ映像の目の点（虹彩の中心）だけ赤


type Connection = { start: number; end: number };

/**
 * カメラ映像に、認識した顔・目・虹彩を重ねて描くモニター。
 * 映像は鏡のように左右反転して表示する（自分が右を見ると、映像でも右に動く）。
 */
export const createMonitor = (
  video: HTMLVideoElement,
  camera: Camera,
  opts: {
    distanceRange: DistanceRange;
    portrait: boolean;
    getEyeSetting: () => EyeSetting;
    getGaze: () => Point | null;
  },
) => {
  // PC は横長 16:9、スマホは縦長 3:4（縦持ちのカメラ映像に合わせる）
  const W = opts.portrait ? 480 : 640;
  const H = opts.portrait ? 640 : 360;
  const RATIO = H / W;
  const root = document.createElement("div");
  root.className = "monitor";
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctl = document.createElement("div");
  ctl.className = "mon-ctl";
  ctl.innerHTML = `<button data-act="smaller" title="小さく">－</button><button data-act="bigger" title="大きく">＋</button><button data-act="hide" title="隠す">隠す</button><button data-act="reset" title="元の位置へ">↺</button>`;
  const pill = document.createElement("button");
  pill.className = "mon-pill";
  pill.textContent = "カメラを表示";
  root.append(canvas, ctl, pill);
  const ctx = canvas.getContext("2d")!;
  let status: string | null = null;

  // 映像を canvas に描くための変換。横長の映像はいっぱいに（はみ出す分は切る）、
  // 縦長の映像（スマホ）は顔の上下が切れないよう全体を収める
  const cover = () => {
    const vw = video.videoWidth || W;
    const vh = video.videoHeight || H;
    const s = vh > vw && !opts.portrait ? Math.min(W / vw, H / vh) : Math.max(W / vw, H / vh);
    return { s, ox: (W - vw * s) / 2, oy: (H - vh * s) / 2, vw, vh };
  };

  const drawLines = (lm: NormalizedLandmark[], conns: Connection[], toPx: (p: NormalizedLandmark) => Point) => {
    ctx.beginPath();
    for (const c of conns) {
      const a = toPx(lm[c.start]);
      const b = toPx(lm[c.end]);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  };

  // 小さく表示しているときは文字を大きくし、行数を減らす
  const compact = () => root.clientWidth > 0 && root.clientWidth < 400;
  const fontPx = () => (compact() ? 40 : 18);

  const label = (text: string, x: number, y: number, color = BLUE) => {
    const fs = fontPx();
    ctx.font = `bold ${fs}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.fillRect(x - 6, y - fs, w + 12, fs * 1.45);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };

  const draw = () => {
    const { s, ox, oy, vw, vh } = cover();
    // 鏡像：x を反転
    const toPx = (p: NormalizedLandmark): Point => ({ x: W - (ox + p.x * vw * s), y: oy + p.y * vh * s });

    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, ox, oy, vw * s, vh * s);
    ctx.restore();

    const f = camera.current();
    if (!f) {
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.fillRect(0, 0, W, H);
      label("顔が見つかりません", 16, fontPx() + 16);
      if (status) label(compact() ? "記録できていません" : `${status}（顔なし：記録できていません）`, 16, fontPx() * 2.6 + 16);
      return;
    }
    const lm = f.landmarks;
    if (lm.length < 478) {
      // ARKit：顔の点の画像座標は無いので、計測状態だけ出す
      ctx.fillStyle = WHITE;
      ctx.fillRect(0, 0, W, H);
      label("✓ ARKit（TrueDepth）で計測中", 16, fontPx() + 16);
      if (f.distanceCm) label(`顔まで 約${Math.round(f.distanceCm)}cm`, 16, fontPx() * 2.8 + 16);
      label(f.blink ? "まばたき" : `使っている目：${f.mode === "both" ? "両目" : f.mode === "right" ? "右目" : "左目"}`, 16, fontPx() * 4.6 + 16);
      if (status) label(status, 16, H - 24);
      return;
    }
    // 自動で片目に切り替わっているときは、それが分かるように出す
    const eyeNote = () =>
      opts.getEyeSetting() === "auto" && f.mode !== "both" ? `自動：${f.mode === "right" ? "右目" : "左目"}に固定中` : null;
    const blinking = f.blink;

    ctx.lineWidth = 1.5;
    ctx.strokeStyle = BLUE_SOFT;
    drawLines(lm, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, toPx);

    // 検知に使う目だけ濃く描き、赤い点を付ける。使わない目は薄く
    const mode = f.mode;
    const eyes = [
      { use: mode !== "right", eye: FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, iris: FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, center: LM.leftIris },
      { use: mode !== "left", eye: FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, iris: FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, center: LM.rightIris },
    ];
    for (const e of eyes) {
      ctx.lineWidth = e.use ? 2 : 1;
      ctx.strokeStyle = e.use ? (blinking ? BLUE_SOFT : BLUE_MID) : BLUE_SOFT;
      drawLines(lm, e.eye, toPx);
      ctx.strokeStyle = e.use ? BLUE : BLUE_SOFT;
      drawLines(lm, e.iris, toPx);
      if (!e.use) continue;
      // 虹彩の中心（視線推定に使う点）
      const p = toPx(lm[e.center]);
      ctx.fillStyle = RED;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    // 鼻先（顔の向きに使う点）
    const nose = toPx(lm[LM.nose]);
    ctx.fillStyle = WHITE;
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const [h, v, yaw, pitch] = f.features;
    if (compact()) {
      // 小さい表示：状態だけ。上は操作ボタンがあるので下に出す
      label(blinking ? "まばたき" : "✓ 認識中", 16, H - 24, blinking ? BLUE_MID : BLUE);
      const sub = status ?? eyeNote();
      if (sub) label(sub, 16, H - 24 - fontPx() * 1.6);
    } else {
      label(blinking ? "まばたき中（このフレームは使わない）" : "✓ 目を認識中", 16, 34, blinking ? BLUE_MID : BLUE);
      const sub = status ?? eyeNote();
      if (sub) label(sub, 16, 68);
      // 虹彩の直径（映像のpx）。小さいほど1pxのブレが大きな視線のずれになる
      const i1 = lm[469];
      const i2 = lm[471];
      const irisPx = i1 && i2 ? Math.hypot((i1.x - i2.x) * vw, (i1.y - i2.y) * vh) : 0;
      label(`映像 ${vw}×${vh}  虹彩の直径 ${irisPx.toFixed(0)}px${irisPx < 12 ? "（小さい：近づくと精度が上がる）" : ""}`, 16, H - 78);
      label(`虹彩 横 ${h.toFixed(2)}  縦 ${v.toFixed(2)}`, 16, H - 46);
      const deg = (r: number) => Math.round((r * 180) / Math.PI);
      label(`顔の向き 横 ${deg(yaw)}°  縦 ${deg(pitch)}°  目の開き ${f.openness.toFixed(2)}`, 16, H - 14);
    }

    // 距離の案内：目安から外れていたら大きく出す
    const adv = distanceAdvice(f.distanceCm, opts.distanceRange);
    if (adv && adv.level !== "ok") {
      const text = compact() ? `${adv.level === "far" ? "近づいて" : "離れて"} ${Math.round(adv.cm)}cm` : adv.message;
      // 窓の幅に収まるまで文字を小さくする
      let fs = compact() ? 52 : 30;
      ctx.font = `bold ${fs}px system-ui, sans-serif`;
      while (ctx.measureText(text).width > W - 48 && fs > 12) {
        fs -= 2;
        ctx.font = `bold ${fs}px system-ui, sans-serif`;
      }
      const w = ctx.measureText(text).width;
      const y = H / 2 - fs;
      ctx.fillStyle = BLUE;
      ctx.fillRect((W - w) / 2 - 16, y, w + 32, fs * 1.6);
      ctx.fillStyle = WHITE;
      ctx.fillText(text, (W - w) / 2, y + fs * 1.15);
    } else if (adv && !compact()) {
      label(adv.message, 16, H - 110); // 顔に重ならないよう下の数値の上に置く
    }

    // 右下：推定した視線を画面の縮図で表示
    const gaze = opts.getGaze();
    if (gaze) {
      const mw = 150;
      const mh = (mw * innerHeight) / innerWidth;
      const mx = W - mw - 12;
      const my = H - mh - 30;
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeStyle = BLUE;
      ctx.lineWidth = 2;
      ctx.strokeRect(mx, my, mw, mh);
      const gx = mx + Math.min(Math.max(gaze.x / innerWidth, 0), 1) * mw;
      const gy = my + Math.min(Math.max(gaze.y / innerHeight, 0), 1) * mh;
      ctx.fillStyle = BLUE;
      ctx.beginPath();
      ctx.arc(gx, gy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "bold 13px system-ui, sans-serif";
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.fillRect(mx, my - 20, 100, 18);
      ctx.fillStyle = BLUE;
      ctx.fillText("視線の推定位置", mx + 4, my - 6);
    }
  };

  let running = true;
  const loop = () => {
    if (!running) return;
    if (root.isConnected) draw();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // ---- 浮かせて表示するときの配置（ドラッグで移動、ボタンで大きさ変更。ブラウザに保存）
  const layout = loadLayout();
  let floatMode: "default" | "calib" = "default";
  const isFloat = () => root.classList.contains("float");

  const currentRect = (): MonitorRect => {
    if (layout.custom && layout.rect) return clampRect(layout.rect, innerWidth, innerHeight, RATIO);
    return floatMode === "calib" ? calibMonitorRect(innerWidth, innerHeight) : defaultFloatRect(innerWidth, innerHeight, RATIO);
  };

  const applyFloat = () => {
    if (!isFloat()) return;
    const r = currentRect();
    root.style.left = `${r.left}px`;
    root.style.top = `${r.top}px`;
    root.style.width = `${r.width}px`;
    root.classList.toggle("hidden", layout.hidden);
  };

  const commit = (rect: MonitorRect) => {
    layout.rect = clampRect(rect, innerWidth, innerHeight, RATIO);
    layout.custom = true;
    saveLayout(layout);
    applyFloat();
  };

  ctl.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).dataset.act;
    const r = currentRect();
    if (act === "smaller" || act === "bigger") {
      // 右下の角を基準に大きさを変える（画面の端に置いたまま広げられるように）
      const width = stepSize(r.width, act === "bigger" ? 1 : -1);
      commit({ width, left: r.left + r.width - width, top: r.top + monitorHeight(r.width, RATIO) - monitorHeight(width, RATIO) });
    } else if (act === "hide") {
      layout.hidden = true;
      saveLayout(layout);
      applyFloat();
    } else if (act === "reset") {
      layout.custom = false;
      layout.rect = null;
      saveLayout(layout);
      applyFloat();
    }
  });
  pill.addEventListener("click", () => {
    layout.hidden = false;
    saveLayout(layout);
    applyFloat();
  });

  // ドラッグで移動（ボタンの上では始めない）
  root.addEventListener("pointerdown", (e) => {
    if (!isFloat() || (e.target as HTMLElement).closest("button")) return;
    const r = currentRect();
    const sx = e.clientX;
    const sy = e.clientY;
    root.setPointerCapture(e.pointerId);
    root.classList.add("dragging");
    const move = (ev: PointerEvent) => {
      const next = clampRect({ ...r, left: r.left + ev.clientX - sx, top: r.top + ev.clientY - sy }, innerWidth, innerHeight, RATIO);
      root.style.left = `${next.left}px`;
      root.style.top = `${next.top}px`;
    };
    const up = (ev: PointerEvent) => {
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerup", up);
      root.classList.remove("dragging");
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3) {
        commit({ ...r, left: r.left + ev.clientX - sx, top: r.top + ev.clientY - sy });
      }
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerup", up);
  });
  addEventListener("resize", applyFloat);

  return {
    el: root,
    /** big：画面の中に大きく埋め込む／float：自由に動かせる窓 */
    mount: (parent: HTMLElement, size: "big" | "float") => {
      root.classList.toggle("big", size === "big");
      root.classList.toggle("float", size === "float");
      if (size === "big") {
        root.style.cssText = "";
        root.classList.remove("hidden");
      }
      if (root.parentElement !== parent) parent.append(root);
      applyFloat();
    },
    /** 窓の既定位置の種類。自分で動かした後は、その位置を優先する */
    setFloatMode: (mode: "default" | "calib") => {
      floatMode = mode;
      applyFloat();
    },
    /** 映像の上に出す一言（例：記録中） */
    setStatus: (text: string | null) => (status = text),
    unmount: () => root.remove(),
    stop: () => {
      running = false;
      root.remove();
    },
  };
};

export type Monitor = ReturnType<typeof createMonitor>;
