// 仮の漫画の絵（SVG）。線は濃い青、トーン（網点）は薄い青。コマの形に合わせて切り取る（slice）
// 座標はすべて 0〜100 の正方形の中で描く
const INK = "var(--ink)";
const TONE = "var(--tone)";

let uid = 0;
const id = (p: string) => `${p}${++uid}`;

export const svg = (body: string, focus: "center" | "top" | "bottom" = "center", fit: "slice" | "meet" = "slice") =>
  `<svg class="scene" viewBox="0 0 100 100" preserveAspectRatio="xMidY${focus === "top" ? "Min" : focus === "bottom" ? "Max" : "Mid"} ${fit}" aria-hidden="true">${body}</svg>`;

/** 網点トーン（背景を塗る） */
export const tone = (opacity = 1, x = 0, y = 0, w = 100, h = 100) => {
  const p = id("tone");
  return `<defs><pattern id="${p}" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="0.7" fill="${TONE}"/></pattern></defs><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${p})" opacity="${opacity}"/>`;
};

/** 集中線 */
export const speedLines = (cx = 50, cy = 50, n = 48, inner = 22) => {
  let s = "";
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * 0.02;
    const r0 = inner + (i % 4) * 4;
    s += `<line x1="${cx + Math.cos(a) * r0}" y1="${cy + Math.sin(a) * r0}" x2="${cx + Math.cos(a) * 90}" y2="${cy + Math.sin(a) * 90}" stroke="${INK}" stroke-width="${0.3 + (i % 3) * 0.25}"/>`;
  }
  return s;
};

/** 本棚 */
export const shelves = () => {
  let s = "";
  for (let row = 0; row < 4; row++) {
    const y = 8 + row * 22;
    s += `<line x1="0" y1="${y + 20}" x2="100" y2="${y + 20}" stroke="${INK}" stroke-width="1.2"/>`;
    let x = 2;
    let k = row * 7;
    while (x < 98) {
      const w = 3 + ((k * 37) % 5);
      const h = 12 + ((k * 53) % 7);
      s += `<rect x="${x}" y="${y + 20 - h}" width="${w}" height="${h}" fill="${k % 4 === 0 ? TONE : "none"}" stroke="${INK}" stroke-width="0.5"/>`;
      x += w + 0.6;
      k++;
    }
  }
  return s;
};

/** 窓と夕日の光 */
export const windowLight = () =>
  `<rect x="58" y="10" width="34" height="46" fill="none" stroke="${INK}" stroke-width="1.2"/><line x1="75" y1="10" x2="75" y2="56" stroke="${INK}"/><line x1="58" y1="33" x2="92" y2="33" stroke="${INK}"/>` +
  [0, 1, 2, 3, 4].map((i) => `<line x1="${60 + i * 7}" y1="58" x2="${30 + i * 9}" y2="100" stroke="${TONE}" stroke-width="3" opacity="0.6"/>`).join("");

type Expr = "normal" | "surprised" | "closed" | "angry" | "smile" | "determined";

/** 主人公（ユウ）の顔。x, y が顔の中心、s が大きさ */
export const hero = (x: number, y: number, s: number, expr: Expr = "normal", flip = false) => {
  const k = s / 20;
  const t = (dx: number, dy: number) => `${x + (flip ? -dx : dx) * k},${y + dy * k}`;
  const eye = (dx: number) => {
    const cx = x + (flip ? -dx : dx) * k;
    const cy = y + 1 * k;
    if (expr === "closed" || expr === "smile") return `<path d="M${cx - 3 * k},${cy} Q${cx},${cy - 2.5 * k} ${cx + 3 * k},${cy}" fill="none" stroke="${INK}" stroke-width="${0.9 * k}"/>`;
    const r = expr === "surprised" ? 2.6 : 2.2;
    const pupil = expr === "surprised" ? 0.8 : 1.5;
    const brow =
      expr === "angry" || expr === "determined"
        ? `<line x1="${cx - 3.5 * k}" y1="${cy - 5 * k + (dx < 0 ? -1.2 : 1.2) * k * (flip ? -1 : 1)}" x2="${cx + 3.5 * k}" y2="${cy - 5 * k + (dx < 0 ? 1.2 : -1.2) * k * (flip ? -1 : 1)}" stroke="${INK}" stroke-width="${1 * k}"/>`
        : `<path d="M${cx - 3 * k},${cy - 5 * k} Q${cx},${cy - 6.5 * k} ${cx + 3 * k},${cy - 5 * k}" fill="none" stroke="${INK}" stroke-width="${0.7 * k}"/>`;
    return `${brow}<ellipse cx="${cx}" cy="${cy}" rx="${r * k}" ry="${(r + 0.8) * k}" fill="#fff" stroke="${INK}" stroke-width="${0.6 * k}"/><circle cx="${cx}" cy="${cy + 0.3 * k}" r="${pupil * k}" fill="${INK}"/><circle cx="${cx - 0.5 * k}" cy="${cy - 0.6 * k}" r="${0.45 * k}" fill="#fff"/>`;
  };
  const mouth =
    expr === "surprised"
      ? `<ellipse cx="${x}" cy="${y + 9 * k}" rx="${2 * k}" ry="${2.6 * k}" fill="${INK}"/>`
      : expr === "smile"
        ? `<path d="M${x - 3 * k},${y + 8 * k} Q${x},${y + 11 * k} ${x + 3 * k},${y + 8 * k}" fill="none" stroke="${INK}" stroke-width="${0.8 * k}"/>`
        : expr === "angry" || expr === "determined"
          ? `<path d="M${x - 3 * k},${y + 9.5 * k} L${x + 3 * k},${y + 9 * k}" stroke="${INK}" stroke-width="${0.9 * k}"/>`
          : `<path d="M${x - 2 * k},${y + 9 * k} Q${x},${y + 10 * k} ${x + 2 * k},${y + 9 * k}" fill="none" stroke="${INK}" stroke-width="${0.7 * k}"/>`;
  // とがった髪
  const hair = `<path d="M${t(-11, -2)} L${t(-13, -12)} L${t(-7, -9)} L${t(-6, -17)} L${t(-1, -11)} L${t(3, -18)} L${t(5, -11)} L${t(11, -15)} L${t(10, -7)} L${t(14, -6)} L${t(11, -1)} Q${t(4, -9)} ${t(-11, -2)} Z" fill="${INK}"/>`;
  const sweat = expr === "surprised" ? `<path d="M${t(13, -4)} q${1.5 * k},${3 * k} 0,${4 * k} q${-1.5 * k},${-1 * k} 0,${-4 * k}" fill="none" stroke="${INK}" stroke-width="${0.5 * k}"/>` : "";
  return `<g><path d="M${t(-6, 12)} L${t(-7, 22)} M${t(6, 12)} L${t(7, 22)}" stroke="${INK}" stroke-width="${0.8 * k}"/><path d="M${t(-20, 30)} Q${t(-18, 20)} ${t(-7, 19)} L${t(7, 19)} Q${t(18, 20)} ${t(20, 30)}" fill="#fff" stroke="${INK}" stroke-width="${0.9 * k}"/><ellipse cx="${x}" cy="${y}" rx="${11 * k}" ry="${13 * k}" fill="#fff" stroke="${INK}" stroke-width="${0.9 * k}"/>${hair}${eye(-5)}${eye(5)}${mouth}${sweat}</g>`;
};

/** 光る本 */
export const book = (x: number, y: number, s: number, glow = true) => {
  const k = s / 20;
  const rays = glow
    ? Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        return `<line x1="${x + Math.cos(a) * 14 * k}" y1="${y + Math.sin(a) * 14 * k}" x2="${x + Math.cos(a) * (24 + (i % 2) * 8) * k}" y2="${y + Math.sin(a) * (24 + (i % 2) * 8) * k}" stroke="${INK}" stroke-width="${0.6 * k}"/>`;
      }).join("")
    : "";
  return `<g>${rays}<path d="M${x - 12 * k},${y - 8 * k} L${x},${y - 5 * k} L${x + 12 * k},${y - 8 * k} L${x + 12 * k},${y + 8 * k} L${x},${y + 11 * k} L${x - 12 * k},${y + 8 * k} Z" fill="#fff" stroke="${INK}" stroke-width="${1 * k}"/><line x1="${x}" y1="${y - 5 * k}" x2="${x}" y2="${y + 11 * k}" stroke="${INK}" stroke-width="${0.8 * k}"/>${[0, 1, 2].map((i) => `<line x1="${x - 10 * k}" y1="${y - 3 * k + i * 3.5 * k}" x2="${x - 2 * k}" y2="${y - 1.5 * k + i * 3.5 * k}" stroke="${TONE}" stroke-width="${0.8 * k}"/><line x1="${x + 2 * k}" y1="${y - 1.5 * k + i * 3.5 * k}" x2="${x + 10 * k}" y2="${y - 3 * k + i * 3.5 * k}" stroke="${TONE}" stroke-width="${0.8 * k}"/>`).join("")}</g>`;
};

/** 竜の頭（ヴァルド）。flip で左向き */
export const dragon = (x: number, y: number, s: number, flip = false, eyeGlow = false) => {
  const k = s / 40;
  const p = (dx: number, dy: number) => `${x + (flip ? -dx : dx) * k},${y + dy * k}`;
  return `<g>
    <path d="M${p(-30, 30)} Q${p(-34, 0)} ${p(-18, -14)} L${p(-24, -34)} L${p(-10, -18)} L${p(-4, -36)} L${p(2, -18)} Q${p(20, -16)} ${p(34, -4)} L${p(40, 4)} Q${p(30, 10)} ${p(20, 12)} L${p(26, 18)} Q${p(10, 22)} ${p(0, 18)} Q${p(-8, 34)} ${p(-6, 44)} L${p(-30, 44)} Z" fill="#fff" stroke="${INK}" stroke-width="${1.4 * k}"/>
    ${tone(0.9).replace(/<rect[^>]*>/, `<path d="M${p(-30, 30)} Q${p(-34, 0)} ${p(-18, -14)} L${p(-14, -10)} Q${p(-26, 10)} ${p(-20, 44)} L${p(-30, 44)} Z" fill="url(#tone${uid})"/>`)}
    ${[0, 1, 2, 3].map((i) => `<path d="M${p(6 + i * 7, 12 - i * 0.5)} l${(flip ? -1 : 1) * 2 * k},${4 * k} l${(flip ? -1 : 1) * 2 * k},${-4 * k}" fill="#fff" stroke="${INK}" stroke-width="${0.7 * k}"/>`).join("")}
    <ellipse cx="${x + (flip ? -10 : 10) * k}" cy="${y - 6 * k}" rx="${4 * k}" ry="${2.6 * k}" fill="${eyeGlow ? "#fff" : INK}" stroke="${INK}" stroke-width="${0.8 * k}"/>
    <line x1="${x + (flip ? -10 : 10) * k}" y1="${y - 8.4 * k}" x2="${x + (flip ? -10 : 10) * k}" y2="${y - 3.6 * k}" stroke="${eyeGlow ? INK : "#fff"}" stroke-width="${1 * k}"/>
    <path d="M${p(30, -2)} q${(flip ? -1 : 1) * 2 * k},${-2 * k} ${(flip ? -1 : 1) * 4 * k},0" fill="none" stroke="${INK}" stroke-width="${0.8 * k}"/>
    ${[0, 1, 2].map((i) => `<path d="M${p(-20 + i * 6, 24 + i * 6)} q${(flip ? -1 : 1) * 4 * k},${-2 * k} ${(flip ? -1 : 1) * 8 * k},0" fill="none" stroke="${INK}" stroke-width="${0.6 * k}"/>`).join("")}
  </g>`;
};

/** 遠くの城と山 */
export const castle = () =>
  `<path d="M0,78 L18,56 L30,68 L46,48 L62,66 L78,52 L100,74 L100,100 L0,100 Z" fill="${TONE}" opacity="0.5"/>` +
  `<g fill="#fff" stroke="${INK}" stroke-width="0.8"><rect x="40" y="44" width="20" height="30"/><rect x="34" y="36" width="8" height="38"/><rect x="58" y="36" width="8" height="38"/><path d="M34,36 L38,26 L42,36 M58,36 L62,26 L66,36 M44,44 L50,32 L56,44"/></g>` +
  `<path d="M47,74 L47,64 Q50,60 53,64 L53,74" fill="${INK}"/><line x1="0" y1="86" x2="100" y2="86" stroke="${INK}" stroke-width="0.6"/>` +
  `<circle cx="16" cy="18" r="7" fill="none" stroke="${INK}" stroke-width="0.8"/>`;

/** 剣 */
export const sword = (x: number, y: number, s: number, angle = -30) => {
  const k = s / 40;
  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${k})"><path d="M-3,-40 L0,-46 L3,-40 L3,8 L-3,8 Z" fill="#fff" stroke="${INK}" stroke-width="1.2"/><line x1="0" y1="-40" x2="0" y2="6" stroke="${TONE}" stroke-width="1.5"/><rect x="-12" y="8" width="24" height="4" fill="${INK}"/><rect x="-2.5" y="12" width="5" height="14" fill="#fff" stroke="${INK}" stroke-width="1.2"/><circle cx="0" cy="28" r="3" fill="${INK}"/></g>`;
};

/** 吸い込まれる渦 */
export const vortex = (cx = 50, cy = 50) => {
  let d = `M${cx},${cy}`;
  for (let i = 0; i < 220; i++) {
    const a = i * 0.16;
    const r = i * 0.32;
    d += ` L${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
  }
  return `<path d="${d}" fill="none" stroke="${INK}" stroke-width="0.9"/>`;
};

/** 爆発・光のトゲ */
export const burst = (cx = 50, cy = 50, r = 30, n = 14, fill = "#fff") => {
  let d = "";
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 ? r * 0.55 : r * (0.9 + ((i * 7) % 3) * 0.08);
    d += `${i ? "L" : "M"}${cx + Math.cos(a) * rr},${cy + Math.sin(a) * rr} `;
  }
  return `<path d="${d}Z" fill="${fill}" stroke="${INK}" stroke-width="1"/>`;
};

/** 夜空（ベタ塗り＋星） */
export const night = () =>
  `<rect width="100" height="100" fill="${INK}"/>` +
  Array.from({ length: 26 }, (_, i) => `<circle cx="${(i * 41) % 100}" cy="${(i * 67) % 60}" r="${0.3 + (i % 3) * 0.3}" fill="#fff"/>`).join("");

/** 床の線（遠近） */
export const floor = (y = 78) =>
  `<line x1="0" y1="${y}" x2="100" y2="${y}" stroke="${INK}" stroke-width="0.8"/>` +
  [0, 1, 2, 3, 4, 5].map((i) => `<line x1="${50 + (i - 2.5) * 8}" y1="${y}" x2="${50 + (i - 2.5) * 40}" y2="100" stroke="${INK}" stroke-width="0.4"/>`).join("");

/** 影の人物（黒いシルエット） */
export const shadowFigure = (x: number, y: number, s: number) => {
  const k = s / 40;
  return `<path d="M${x},${y - 30 * k} q${8 * k},0 ${8 * k},${9 * k} q0,${8 * k} ${-6 * k},${10 * k} q${14 * k},${4 * k} ${18 * k},${20 * k} L${x + 22 * k},${y + 40 * k} L${x - 22 * k},${y + 40 * k} L${x - 20 * k},${y + 9 * k} q${4 * k},${-16 * k} ${18 * k},${-20 * k} q${-6 * k},${-2 * k} ${-6 * k},${-10 * k} q0,${-9 * k} ${8 * k},${-9 * k} Z" fill="${INK}"/><ellipse cx="${x - 3 * k}" cy="${y - 22 * k}" rx="${2 * k}" ry="${1 * k}" fill="#fff"/><ellipse cx="${x + 4 * k}" cy="${y - 22 * k}" rx="${2 * k}" ry="${1 * k}" fill="#fff"/>`;
};
