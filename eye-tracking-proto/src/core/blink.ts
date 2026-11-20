// まばたき判定。決まった値で切ると、下を見て目が細くなっただけで「まばたき」になってしまう。
// そこで直近数秒の「その人の普段の開き具合」（上位25%の値）に対して、急に半分以下になったときだけまばたきとする。

export const createBlinkDetector = ({ ratio = 0.5, windowMs = 4000, fallback = 0.1, minSamples = 15 } = {}) => {
  let hist: { v: number; t: number }[] = [];
  return {
    push: (openness: number, t: number): boolean => {
      hist = [...hist.filter((h) => h.t > t - windowMs), { v: openness, t }];
      if (hist.length < minSamples) return openness < fallback; // まだ普段の値が分からない
      const sorted = hist.map((h) => h.v).sort((a, b) => a - b);
      const baseline = sorted[Math.floor(sorted.length * 0.75)];
      return openness < baseline * ratio;
    },
  };
};
