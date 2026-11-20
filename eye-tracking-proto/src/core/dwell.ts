// 見ているコマの切り替えを追い、コマごとの注視時間と再訪回数を積み上げる。
// minSwitchMs 未満しか続かなかった切り替えはノイズとみなし、元のコマの時間に戻す。

export type PanelDwell = { dwellMs: number; revisits: number };
export type DwellResult = { pageDwellMs: number; panels: Record<string, PanelDwell> };

export const createDwellTracker = ({ minSwitchMs }: { minSwitchMs: number }, startMs: number) => {
  const panels: Record<string, { dwellMs: number; entries: number }> = {};
  let committed: string | null = null;
  let candidate: string | null = null;
  let pendingMs = 0;
  let lastMs = startMs;

  const add = (id: string | null, ms: number) => {
    if (id === null || ms <= 0) return;
    panels[id] ??= { dwellMs: 0, entries: 0 };
    panels[id].dwellMs += ms;
  };

  const update = (id: string | null, nowMs: number) => {
    const dt = Math.max(0, nowMs - lastMs);
    lastMs = nowMs;
    if (id === committed) {
      add(committed, pendingMs + dt);
      candidate = null;
      pendingMs = 0;
      return;
    }
    if (candidate !== id) {
      // 別の候補に移った：それまでの保留分は元のコマに戻す
      add(committed, pendingMs);
      candidate = id;
      pendingMs = 0;
    }
    pendingMs += dt;
    if (pendingMs >= minSwitchMs) {
      committed = id;
      if (id !== null) {
        panels[id] ??= { dwellMs: 0, entries: 0 };
        panels[id].entries += 1;
      }
      add(id, pendingMs);
      candidate = null;
      pendingMs = 0;
    }
  };

  /** 現在見ているコマ（確定済み） */
  const current = () => committed;

  const finish = (nowMs: number): DwellResult => {
    if (nowMs > lastMs) update(committed, nowMs);
    add(committed, pendingMs);
    pendingMs = 0;
    candidate = null;
    const out: Record<string, PanelDwell> = {};
    for (const [id, p] of Object.entries(panels)) {
      out[id] = { dwellMs: Math.round(p.dwellMs), revisits: Math.max(0, p.entries - 1) };
    }
    return { pageDwellMs: Math.round(nowMs - startMs), panels: out };
  };

  /** 途中経過（finish と違って状態を変えない） */
  const snapshot = (): Record<string, number> =>
    Object.fromEntries(Object.entries(panels).map(([id, p]) => [id, p.dwellMs]));

  return { update, finish, current, snapshot };
};
