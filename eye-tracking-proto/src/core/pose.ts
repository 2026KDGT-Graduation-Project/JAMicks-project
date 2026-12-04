// 持ち方の案内（矢印）。真ん中・上・下・左・右の5つの持ち方でキャリブレーションのデータを取り、
// 持つ角度が変わっても当たるようにする。
//
// 傾きは「基準（真ん中）の顔の回転」からの差を、顔の座標で測る（うなずき方向＝上下、首振り方向＝左右）。
// 「上に傾ける」を手前に倒すと取るか奥に倒すと取るかは人による（センサーの向きの取り違えも起きうる）ので、
// 最初に「上」で倒した向きを覚え、「下」はその逆とする。左右も同じ。

export const TILT_STEPS = ["center", "up", "down", "left", "right"] as const;
export type TiltStep = (typeof TILT_STEPS)[number];
export type Tilt = { nod: number; shake: number }; // 度

const R = (m: number[], i: number, j: number) => m[j * 3 + i]; // 列優先 3x3

/** 基準 R0 から見た今の顔の回転 R の傾き（度） */
export const relativeTilt = (R0: number[], R1: number[]): Tilt => {
  // M = R0ᵀ · R1（基準の顔の座標で見た回転）
  const M = (i: number, j: number) => R(R0, 0, i) * R(R1, 0, j) + R(R0, 1, i) * R(R1, 1, j) + R(R0, 2, i) * R(R1, 2, j);
  const toDeg = 180 / Math.PI;
  return {
    nod: Math.atan2(M(2, 1), M(2, 2)) * toDeg,
    shake: Math.asin(Math.max(-1, Math.min(1, -M(2, 0)))) * toDeg,
  };
};

// 手で持つと角度は揺れるので、許容範囲は広めにとる（5°以上傾いていれば OK、反対の軸は 10° まで、真ん中は 6° 以内）
export const createTiltGuide = ({ minDeg = 5, maxDeg = 25, holdMs = 400, crossMax = 10, centerTol = 6 } = {}) => {
  let step: TiltStep = "center";
  let sNod: 1 | -1 | undefined;
  let sShake: 1 | -1 | undefined;
  let since: number | null = null;

  const near = (v: number) => Math.abs(v) >= minDeg && Math.abs(v) <= maxDeg;
  const sign = (v: number): 1 | -1 => (v >= 0 ? 1 : -1);

  const inPoseFor = ({ nod, shake }: Tilt) => {
    switch (step) {
      case "center":
        return Math.abs(nod) < centerTol && Math.abs(shake) < centerTol;
      case "up":
        return Math.abs(shake) < crossMax && near(nod) && (sNod === undefined || sign(nod) === sNod);
      case "down":
        return Math.abs(shake) < crossMax && near(nod) && (sNod === undefined || sign(nod) === -sNod);
      case "left":
        return Math.abs(nod) < crossMax && near(shake) && (sShake === undefined || sign(shake) === sShake);
      case "right":
        return Math.abs(nod) < crossMax && near(shake) && (sShake === undefined || sign(shake) === -sShake);
    }
  };

  return {
    setStep: (s: TiltStep) => {
      step = s;
      since = null;
    },
    /** 今の傾きを入れると、その持ち方になっているか（inPose）、0.4 秒保てたか（held＝矢印を濃く） */
    push: (tilt: Tilt, t: number) => {
      const inPose = inPoseFor(tilt);
      since = inPose ? (since ?? t) : null;
      const held = since !== null && t - since >= holdMs;
      // 最初に OK になった向きを覚える（上→下、左→右 はその逆）
      if (held && step === "up" && sNod === undefined) sNod = sign(tilt.nod);
      if (held && step === "down" && sNod === undefined) sNod = (-sign(tilt.nod)) as 1 | -1;
      if (held && step === "left" && sShake === undefined) sShake = sign(tilt.shake);
      if (held && step === "right" && sShake === undefined) sShake = (-sign(tilt.shake)) as 1 | -1;
      return { inPose, held, progress: since === null ? 0 : Math.min(1, (t - since) / holdMs) };
    },
  };
};
