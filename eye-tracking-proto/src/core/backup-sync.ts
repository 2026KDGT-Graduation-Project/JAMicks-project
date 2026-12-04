// iPhone 側の保存（localStorage）が消えていたら、Mac の控えから戻す
type Storage = { get: (k: string) => string | null; set: (k: string, v: string) => void };

/** 戻せた数を返す。Mac につながらないときは 0 */
export const restoreMissing = async (keys: string[], local: Storage, fetchMac: (k: string) => Promise<string | null>) => {
  let n = 0;
  await Promise.all(
    keys
      .filter((k) => local.get(k) === null)
      .map(async (k) => {
        try {
          const v = await fetchMac(k);
          if (v !== null) {
            local.set(k, v);
            n++;
          }
        } catch {
          // つながらなければ諦めて、そのまま始める
        }
      }),
  );
  return n;
};
