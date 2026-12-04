// 漫画アプリ風のリーダー（右開き）。全画面でページを表示し、スワイプ・タップでめくる。
// 読みながら、見ているコマ・吹き出しの判定、滞在時間、読んだ順番を記録して検証できる。
// 視線の計算や補正は main.ts から渡してもらう（このファイルは画面と操作だけ）
import { BOOK_SUBTITLE, BOOK_TITLE, COVER_ART, PAGES, type MangaPage, type MangaPanel } from "./manga";
import { createDwellTracker } from "./core/dwell";
import { createFixationDetector } from "./core/fixation";
import { hitPanel } from "./core/panels";
import { readingOrder, swipeAction, tapAction } from "./core/reader-nav";
import { createTraceRecorder, type TracePoint } from "./core/replay";
import type { Point } from "./core/regression";

export type PageResult = {
  page: number;
  dwell: ReturnType<ReturnType<typeof createDwellTracker>["finish"]>;
  trace: TracePoint[];
  order: ReturnType<typeof readingOrder>;
  bubbleMs: Record<string, number>;
};

export type ReaderDeps = {
  root: HTMLElement;
  /** 平滑化した視線（画面px）。取れなければ null */
  readGaze: () => Point | null;
  moveDot: (p: Point | null) => void;
  showDot: () => boolean;
  setShowDot: (v: boolean) => void;
  quality: () => string;
  /** 長押しした場所を見ていたとして補正する。できたら true */
  correctAt: (p: Point, at: number) => boolean;
  /** ページを開いて最初の注視が、最初のコマの読み始めの位置の近くなら補正に使う */
  noteReadingStart: (fix: Point, target: Point) => void;
  correctionText: () => string;
  /** めくる前（動く点で補正するなど） */
  beforeTurn: () => Promise<void>;
  onPageDone: (r: PageResult) => void;
  onResults: () => void;
  onRecalibrate: () => void;
};

type Item = { kind: "cover" } | { kind: "page"; page: MangaPage } | { kind: "end" };
const ITEMS: Item[] = [{ kind: "cover" }, ...PAGES.map((page) => ({ kind: "page" as const, page })), { kind: "end" }];
const LOST_MS = 400;
const TURN_MS = 340;
const LONG_PRESS_MS = 550;

/** 縦書きの吹き出しの大きさ（列数×1列の文字数）。ブラウザ任せだと縦書きの幅がずれるので決めて渡す */
const bubbleSize = (text: string, kind = "speech") => {
  const len = [...text].length;
  const per = kind === "narration" ? 10 : 7;
  const cols = Math.ceil(len / per);
  const rows = Math.ceil(len / cols);
  return `--rows:${rows};--cols:${cols}`;
};

const panelHtml = (p: MangaPanel, n: number) => `
  <div class="mpanel" data-id="${p.id}" style="left:${p.x * 100}%;top:${p.y * 100}%;width:${p.w * 100}%;height:${p.h * 100}%">
    ${p.scene}
    ${(p.sfx ?? []).map((s) => `<div class="sfx" style="left:${s.x * 100}%;top:${s.y * 100}%;font-size:calc(var(--u) * ${(s.size ?? 0.15) * p.h * 100});rotate:${s.rot ?? 0}deg">${s.text}</div>`).join("")}
    ${p.bubbles.map((b, i) => `<div class="bubble ${b.kind ?? "speech"}" data-bid="${p.id}-b${i}" style="left:${b.x * 100}%;top:${b.y * 100}%;${bubbleSize(b.text, b.kind)}">${b.text}</div>`).join("")}
    <div class="order-no">${n + 1}</div>
  </div>`;

const sheetHtml = (item: Item) => {
  if (item.kind === "cover")
    return `<div class="mpage cover">
      <div class="cover-art">${COVER_ART}</div>
      <h1 class="cover-title">${BOOK_TITLE}</h1>
      <p class="cover-sub">${BOOK_SUBTITLE}</p>
      <p class="cover-hint">← 左をタップ、または右へスワイプでめくる</p>
    </div>`;
  if (item.kind === "end")
    return `<div class="mpage end">
      <h2>おわり</h2>
      <p>読んでくれてありがとう</p>
      <button class="to-results">視線の結果を見る</button>
      <button class="ghost to-start">最初から読む</button>
    </div>`;
  return `<div class="mpage">${item.page.panels.map(panelHtml).join("")}<div class="folio">${item.page.page}</div></div>`;
};

export const createReader = (deps: ReaderDeps) => {
  const { root } = deps;
  root.innerHTML = `
  <div class="mreader">
    <div class="stage" id="stage"></div>
    <header class="bar top">
      <button class="ghost icon" id="r-close" aria-label="結果へ">✕</button>
      <div class="bar-title"><b>${BOOK_TITLE}</b><span id="r-pos"></span></div>
      <span class="bar-q" id="r-q"></span>
    </header>
    <footer class="bar bottom">
      <input type="range" id="r-seek" min="0" max="${ITEMS.length - 1}" value="0" dir="rtl" aria-label="ページ" />
      <div class="toggles">
        <label><input type="checkbox" id="t-dot" /> 視線</label>
        <label><input type="checkbox" id="t-hl" checked /> 見ているコマ</label>
        <label><input type="checkbox" id="t-check" checked /> 検証表示</label>
      </div>
      <div class="bar-row">
        <span class="hint" id="r-fix"></span>
        <button class="ghost" id="r-recal">再キャリブレーション</button>
        <button id="r-results">結果を見る</button>
      </div>
    </footer>
    <div class="hud" id="hud"></div>
    <div class="toast" id="toast"></div>
  </div>`;
  const reader = root.querySelector<HTMLDivElement>(".mreader")!;
  const stage = root.querySelector<HTMLDivElement>("#stage")!;
  const hud = root.querySelector<HTMLDivElement>("#hud")!;
  const toastEl = root.querySelector<HTMLDivElement>("#toast")!;
  const seek = root.querySelector<HTMLInputElement>("#r-seek")!;
  const tDot = root.querySelector<HTMLInputElement>("#t-dot")!;
  const tHl = root.querySelector<HTMLInputElement>("#t-hl")!;
  const tCheck = root.querySelector<HTMLInputElement>("#t-check")!;
  tDot.checked = deps.showDot();
  tDot.onchange = () => deps.setShowDot(tDot.checked);
  tCheck.onchange = () => reader.classList.toggle("checking", tCheck.checked);
  reader.classList.add("checking");

  let alive = true;
  let index = 0;
  let animating = false;
  let menuOpen = false;
  let toastTimer = 0;

  const toast = (text: string) => {
    toastEl.textContent = text;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("on"), 1600);
  };
  const setMenu = (open: boolean) => {
    menuOpen = open;
    reader.classList.toggle("menu", open);
  };

  // ---- ページの大きさ（2:3 を画面に収める）
  const layout = () => {
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const ph = Math.min(H, W * 1.5);
    reader.style.setProperty("--pw", `${ph / 1.5}px`);
    reader.style.setProperty("--ph", `${ph}px`);
    reader.style.setProperty("--u", `${ph / 150}px`);
    bubbleRects = null;
  };

  const makeSheet = (i: number) => {
    const el = document.createElement("div");
    el.className = "sheet";
    el.innerHTML = sheetHtml(ITEMS[i]);
    el.querySelector<HTMLButtonElement>(".to-results")?.addEventListener("click", (e) => {
      e.stopPropagation();
      finish(deps.onResults);
    });
    el.querySelector<HTMLButtonElement>(".to-start")?.addEventListener("click", (e) => {
      e.stopPropagation();
      void jump(0);
    });
    return el;
  };
  let current: HTMLElement = makeSheet(0);
  stage.append(current);

  const updateBars = () => {
    const it = ITEMS[index];
    root.querySelector("#r-pos")!.textContent = it.kind === "page" ? `　${it.page.page} / ${PAGES.length}` : it.kind === "cover" ? "　表紙" : "　おわり";
    root.querySelector("#r-q")!.textContent = `精度：${deps.quality()}`;
    root.querySelector("#r-fix")!.textContent = deps.correctionText();
    seek.value = String(index);
  };

  // ---- 1ページぶんの記録
  type Session = {
    page: MangaPage;
    startedAt: number;
    tracker: ReturnType<typeof createDwellTracker>;
    fixation: ReturnType<typeof createFixationDetector>;
    recorder: ReturnType<typeof createTraceRecorder>;
    seq: (string | null)[];
    bubbleMs: Record<string, number>;
    lastSeen: number;
    startNoted: boolean;
    lastT: number;
  };
  let session: Session | null = null;
  let bubbleRects: { id: string; el: HTMLElement; r: DOMRect }[] | null = null;
  let panelEls = new Map<string, HTMLElement>();

  const startSession = () => {
    const it = ITEMS[index];
    panelEls = new Map([...current.querySelectorAll<HTMLElement>(".mpanel")].map((el) => [el.dataset.id!, el]));
    bubbleRects = null;
    if (it.kind !== "page") return void (session = null);
    const now = performance.now();
    session = {
      page: it.page,
      startedAt: now,
      tracker: createDwellTracker({ minSwitchMs: 120 }, now),
      fixation: createFixationDetector({ maxDispersionPx: Math.max(60, Math.min(innerWidth, innerHeight) * 0.09), minDurationMs: 100 }),
      recorder: createTraceRecorder(33),
      seq: [],
      bubbleMs: {},
      lastSeen: now,
      startNoted: false,
      lastT: now,
    };
  };
  const endSession = () => {
    if (!session) return;
    const s = session;
    session = null;
    deps.onPageDone({
      page: s.page.page,
      dwell: s.tracker.finish(performance.now()),
      trace: s.recorder.get(),
      order: readingOrder(s.seq, s.page.panels.map((p) => p.id)),
      bubbleMs: s.bubbleMs,
    });
  };

  // ---- めくる（右開き：次のページは今のページが右へ抜けて、下から出てくる）
  const turn = async (dir: 1 | -1, fromDx = 0) => {
    const to = index + dir;
    if (animating || to < 0 || to >= ITEMS.length) return cancelDrag(fromDx);
    animating = true;
    endSession();
    deps.moveDot(null);
    if (ITEMS[to].kind === "page") await deps.beforeTurn();
    if (!alive) return;
    const W = stage.clientWidth;
    const next = makeSheet(to);
    if (dir === 1) {
      // 次：新しいページを下に置き、今のページを右へ
      next.style.zIndex = "0";
      current.style.zIndex = "1";
      stage.prepend(next);
      await current.animate([{ transform: `translateX(${fromDx}px)` }, { transform: `translateX(${W * 1.05}px)` }], { duration: TURN_MS * (1 - fromDx / W / 1.05), easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }).finished;
    } else {
      // 前：前のページが右から戻ってきて上に重なる
      next.style.zIndex = "2";
      stage.append(next);
      await next.animate([{ transform: `translateX(${W * 1.05 + fromDx}px)` }, { transform: "translateX(0)" }], { duration: TURN_MS, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }).finished;
    }
    current.remove();
    next.getAnimations().forEach((a) => a.cancel());
    next.style.transform = "";
    next.style.zIndex = "";
    current = next;
    index = to;
    animating = false;
    current.classList.add("arrive");
    updateBars();
    startSession();
  };
  const jump = async (to: number) => {
    if (to === index || animating) return;
    endSession();
    if (ITEMS[to].kind === "page") await deps.beforeTurn();
    const next = makeSheet(to);
    next.classList.add("fade-in");
    current.replaceWith(next);
    current = next;
    index = to;
    updateBars();
    startSession();
  };
  seek.oninput = () => void jump(Number(seek.value));

  // ---- 指の操作：ドラッグでめくる、タップで左右・メニュー、長押しで補正
  let drag: { x0: number; y0: number; t0: number; dx: number; moving: boolean; pressed: boolean; timer: number; under: HTMLElement | null } | null = null;
  const cancelDrag = (dx: number) => {
    if (!dx) return;
    const under = drag?.under;
    current.animate([{ transform: `translateX(${Math.max(0, dx)}px)` }, { transform: "translateX(0)" }], { duration: 200, easing: "ease-out" });
    current.style.transform = "";
    if (under) {
      under.animate([{ transform: `translateX(${stage.clientWidth * 1.05 + Math.min(0, dx)}px)` }, { transform: `translateX(${stage.clientWidth * 1.05}px)` }], { duration: 200, easing: "ease-out" }).finished.then(() => under.remove());
    }
  };
  const ripple = (p: Point) => {
    const r = document.createElement("div");
    r.className = "ripple";
    r.style.left = `${p.x}px`;
    r.style.top = `${p.y}px`;
    reader.append(r);
    setTimeout(() => r.remove(), 700);
  };
  stage.addEventListener("pointerdown", (e) => {
    if (animating || (e.target as HTMLElement).closest("button")) return;
    const at = performance.now();
    drag = { x0: e.clientX, y0: e.clientY, t0: at, dx: 0, moving: false, pressed: false, timer: 0, under: null };
    const d = drag;
    d.timer = window.setTimeout(() => {
      if (!d.moving) {
        d.pressed = true;
        const p = { x: d.x0, y: d.y0 };
        ripple(p);
        toast(deps.correctAt(p, performance.now()) ? "ここを見ていた位置で補正しました" : "視線が取れていないので補正できません");
        updateBars();
      }
    }, LONG_PRESS_MS);
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || d.pressed) return;
    d.dx = e.clientX - d.x0;
    if (!d.moving && Math.hypot(d.dx, e.clientY - d.y0) > 10) {
      d.moving = true;
      clearTimeout(d.timer);
    }
    if (!d.moving) return;
    const W = stage.clientWidth;
    if (d.dx > 0 && index < ITEMS.length - 1) {
      current.style.transform = `translateX(${d.dx}px)`;
      current.style.zIndex = "1";
    } else if (d.dx < 0 && index > 0) {
      if (!d.under) {
        d.under = makeSheet(index - 1);
        d.under.style.zIndex = "2";
        stage.append(d.under);
      }
      d.under.style.transform = `translateX(${W * 1.05 + d.dx}px)`;
    }
  });
  const onUp = (e: PointerEvent) => {
    const d = drag;
    drag = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (d.pressed) return;
    if (d.moving) {
      const act = swipeAction(d.dx, performance.now() - d.t0, stage.clientWidth);
      if (act === "next" && index < ITEMS.length - 1) return void turn(1, d.dx);
      if (act === "prev" && index > 0 && d.under) {
        // 引き出していた前のページをそのまま戻しきる
        const under = d.under;
        const W = stage.clientWidth;
        animating = true;
        endSession();
        void deps.beforeTurn().then(async () => {
          await under.animate([{ transform: `translateX(${W * 1.05 + d.dx}px)` }, { transform: "translateX(0)" }], { duration: TURN_MS * 0.7, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }).finished;
          current.remove();
          under.getAnimations().forEach((a) => a.cancel());
          under.style.transform = "";
          under.style.zIndex = "";
          current = under;
          index -= 1;
          animating = false;
          current.classList.add("arrive");
          updateBars();
          startSession();
        });
        return;
      }
      drag = d;
      cancelDrag(d.dx);
      drag = null;
      return;
    }
    const r = stage.getBoundingClientRect();
    const act = tapAction(e.clientX - r.left, r.width);
    if (act === "menu") setMenu(!menuOpen);
    else if (menuOpen) setMenu(false);
    else void turn(act === "next" ? 1 : -1);
  };
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === " ") void turn(1);
    else if (e.key === "ArrowRight") void turn(-1);
    else if (e.key === "Escape") setMenu(!menuOpen);
  };
  addEventListener("keydown", onKey);
  addEventListener("resize", layout);

  const finish = (next: () => void) => {
    if (!alive) return;
    alive = false;
    endSession();
    removeEventListener("keydown", onKey);
    removeEventListener("resize", layout);
    deps.moveDot(null);
    next();
  };
  root.querySelector<HTMLButtonElement>("#r-close")!.onclick = () => finish(deps.onResults);
  root.querySelector<HTMLButtonElement>("#r-results")!.onclick = () => finish(deps.onResults);
  root.querySelector<HTMLButtonElement>("#r-recal")!.onclick = () => finish(deps.onRecalibrate);

  // ---- 毎フレーム：見ているコマ・吹き出しを判定して記録
  const loop = () => {
    if (!alive) return;
    requestAnimationFrame(loop);
    if (animating) return;
    const gaze = deps.readGaze();
    deps.moveDot(gaze);
    const s = session;
    if (!s) return;
    const now = performance.now();
    const dt = now - s.lastT;
    s.lastT = now;
    const pageEl = current.querySelector<HTMLElement>(".mpage")!;
    const rect = pageEl.getBoundingClientRect();
    s.recorder.push(now - s.startedAt, gaze ? { x: (gaze.x - rect.left) / rect.width, y: (gaze.y - rect.top) / rect.height } : null);
    let bubble: string | null = null;
    if (gaze) {
      s.lastSeen = now;
      const fix = s.fixation.push(gaze, now);
      if (fix) {
        const id = hitPanel(s.page.panels, { x: (fix.x - rect.left) / rect.width, y: (fix.y - rect.top) / rect.height });
        s.tracker.update(id, now);
        s.seq.push(id);
        // 読み始め：開いて3秒以内の最初の注視を、最初のコマの右上（読み始める場所）と比べる
        if (!s.startNoted && now - s.startedAt < 3000) {
          s.startNoted = true;
          const p0 = s.page.panels[0];
          deps.noteReadingStart(fix, { x: rect.left + (p0.x + p0.w * 0.85) * rect.width, y: rect.top + (p0.y + p0.h * 0.2) * rect.height });
          updateBars();
        }
      } else s.tracker.update(s.tracker.current(), now);
      bubbleRects ??= [...current.querySelectorAll<HTMLElement>(".bubble")].map((el) => ({ id: el.dataset.bid!, el, r: el.getBoundingClientRect() }));
      const pad = 12;
      bubble = bubbleRects.find((b) => gaze.x >= b.r.left - pad && gaze.x <= b.r.right + pad && gaze.y >= b.r.top - pad && gaze.y <= b.r.bottom + pad)?.id ?? null;
      if (bubble) s.bubbleMs[bubble] = (s.bubbleMs[bubble] ?? 0) + dt;
    } else {
      s.tracker.update(now - s.lastSeen < LOST_MS ? s.tracker.current() : null, now);
    }
    const cur = s.tracker.current();
    panelEls.forEach((el, id) => el.classList.toggle("looking", tHl.checked && id === cur));
    bubbleRects?.forEach((b) => b.el.classList.toggle("looking", tHl.checked && b.id === bubble));
    if (tCheck.checked) {
      const ord = readingOrder(s.seq, s.page.panels.map((p) => p.id));
      const n = cur ? s.page.panels.findIndex((p) => p.id === cur) + 1 : 0;
      hud.textContent = `見ているコマ：${n ? `${n}番` : "なし"}　読んだ順：${ord.firstVisits.map((id) => s.page.panels.findIndex((p) => p.id === id) + 1).join("→") || "―"}${ord.score === null ? "" : `（順番どおり ${Math.round(ord.score * 100)}%）`}`;
    }
  };

  layout();
  updateBars();
  startSession();
  requestAnimationFrame(loop);
  return { finish };
};
