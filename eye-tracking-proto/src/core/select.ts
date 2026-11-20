// モデルの自動選択。
// 特徴量の組み合わせ × リッジの強さを、1点抜き交差検証（ある点を抜いて学習→その点を当てる）で比べ、
// 「学習に使っていない場所」を一番よく当てるものを選ぶ。人・カメラ・部屋ごとに最適な設定が変わるため。
import { predictGaze, recipeOf, trainRecipe, type GazeModel, type GazeSample, type Recipe } from "./regression";

// 特徴量の並び：[目の横, 目の縦, 首振り, うなずき, 頭x, 頭y, 頭z, 左右差(横), 左右差(縦), 目の開き, 上まぶた,
//                幾何：交点x, 交点y, 距離, 目の中の角度(横), (縦)]
export const FEATURE_SETS = [
  { name: "eyes", label: "目だけ", idx: [0, 1] },
  { name: "eyes+lids", label: "目＋まぶた", idx: [0, 1, 9, 10] },
  { name: "eyes+lids+rot", label: "目＋まぶた＋頭の向き", idx: [0, 1, 9, 10, 2, 3] },
  { name: "eyes+lids+head", label: "目＋まぶた＋頭の向きと位置", idx: [0, 1, 9, 10, 2, 3, 4, 5, 6] },
  { name: "all", label: "全部", idx: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  // 幾何：視線と画面の面の交点（距離・頭の向きを計算で処理）。先頭2つが交点なので2次項も交点にかかる
  { name: "geom", label: "幾何", idx: [11, 12, 13] },
  { name: "geom+eyes", label: "幾何＋目＋まぶた", idx: [11, 12, 13, 14, 15, 0, 1, 9, 10] },
  { name: "geom+all", label: "幾何＋全部", idx: [11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  // 学習済みモデル（BlazeGaze）の推定位置。欠けが多いときは自動で比較対象から外れる
  { name: "blaze", label: "学習済みモデル", idx: [16, 17] },
  { name: "blaze+geom", label: "学習済みモデル＋幾何", idx: [16, 17, 11, 12, 13] },
  { name: "blaze+all", label: "学習済みモデル＋全部", idx: [16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
] as const;
export const LAMBDAS = [0.1, 1, 10, 100];

export type FeatureSetName = (typeof FEATURE_SETS)[number]["name"];

/**
 * 交差検証で一緒に抜く「時間のまとまり」。
 * 動く点は段ごと（数秒の連続した区間）、止まった点は点ごと。ばらばらに抜くと「あとで姿勢が少し変わったとき」の
 * 弱さが見えず、壊れやすい複雑なモデルが勝ってしまうため、時間でまとめて抜く。
 */
export const blockOf = (s: GazeSample) => (s.group ? s.group.replace(/-[cr]\d+$/, "") : `${s.target.x},${s.target.y}`);
const keyOf = blockOf;

/** グループ（同じ点・同じ区画）を崩さずに最大 k 組に分ける */
export const foldsOf = (samples: GazeSample[], k: number): GazeSample[][] => {
  const keys = [...new Set(samples.map(keyOf))];
  const nf = Math.min(k, keys.length);
  const foldOf = new Map(keys.map((key, i) => [key, i % nf]));
  const folds: GazeSample[][] = Array.from({ length: nf }, () => []);
  for (const s of samples) folds[foldOf.get(keyOf(s))!].push(s);
  return folds;
};

/**
 * グループ単位の交差検証（ある組を抜いて学習→その組を当てる）。横・縦・全体の平均誤差（px）を返す。
 * グループが20以下（点を押す学習）なら1グループずつ抜く。多い（動く点の学習）なら10組に分ける。
 */
export const crossValidateRecipe = (samples: GazeSample[], recipe: Recipe) => {
  const groups = new Set(samples.map(keyOf)).size;
  const folds = foldsOf(samples, groups <= 20 ? groups : 10);
  let ex = 0;
  let ey = 0;
  let e = 0;
  let n = 0;
  let total = 0;
  for (const [i, test] of folds.entries()) {
    const train = folds.filter((_, j) => j !== i).flat();
    if (!train.length) continue;
    const m = trainRecipe(train, recipe);
    for (const s of test) {
      total++;
      const p = predictGaze(m, s.features);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue; // 手がかりが欠けていて予測できない
      ex += Math.abs(p.x - s.target.x);
      ey += Math.abs(p.y - s.target.y);
      e += Math.hypot(p.x - s.target.x, p.y - s.target.y);
      n++;
    }
  }
  // 予測できたのが8割未満なら、比べる対象から外す（欠けが多い手がかりは使えない）
  if (n < total * 0.8 || n === 0) return { ex: NaN, ey: NaN, e: NaN };
  return { ex: ex / n, ey: ey / n, e: e / n };
};

/** 全体の平均誤差だけ欲しいとき */
export const crossValidate = (samples: GazeSample[], lambda: number, idx: number[]) =>
  crossValidateRecipe(samples, recipeOf(lambda, idx)).e;

type Row = { featureSet: FeatureSetName; lambda: number; kernel: boolean; ex: number; ey: number };

export type Selection = {
  model: GazeModel;
  recipe: Recipe;
  label: string;
  cvError: number;
  table: Row[];
};

// 曲線モデル（カーネル）は自動選択の候補にしない。
// iPhone の実データで、学習中はよく当たるのに、時間がたって姿勢が少し変わると横に 100px 以上外すことが分かったため
const KERNEL_LAMBDAS: number[] = [];

/**
 * 特徴量の組み合わせ × リッジの強さを比べ、横と縦それぞれで一番当たる作り方を選ぶ。
 * そのあと、選ばれた組み合わせで「曲線に強いモデル」も試し、当たるならそちらを使う。
 */
export const selectModel = (samples: GazeSample[]): Selection => {
  const table: Row[] = [];
  const evaluate = (fs: (typeof FEATURE_SETS)[number], lambda: number, kernel: boolean) => {
    const r = crossValidateRecipe(samples, recipeOf(lambda, [...fs.idx], kernel));
    table.push({ featureSet: fs.name, lambda, kernel, ex: r.ex, ey: r.ey });
  };
  for (const fs of FEATURE_SETS) for (const lambda of LAMBDAS) evaluate(fs, lambda, false);
  // 倹約ルール：一番良いものとの差が3%以内なら、手がかりが少なく・リッジが強く・曲線なしの単純なほうを選ぶ。
  // 横と縦で別々に選ぶぶん、たまたま良く見えた複雑な組み合わせを拾いやすいので、その対策
  const size = (r: Row) => FEATURE_SETS.find((f) => f.name === r.featureSet)!.idx.length;
  const simpler = (a: Row, b: Row) =>
    size(a) !== size(b) ? size(a) < size(b) : a.kernel !== b.kernel ? !a.kernel : a.lambda > b.lambda;
  const best = (axis: "ex" | "ey") => {
    const ok = table.filter((r) => Number.isFinite(r[axis])); // 計算できなかった組み合わせは除く
    const min = Math.min(...ok.map((r) => r[axis]));
    return ok.filter((r) => r[axis] <= min * 1.03).reduce((b, r) => (simpler(r, b) ? r : b));
  };
  const kernelSets = new Set([best("ex").featureSet, best("ey").featureSet]);
  for (const name of kernelSets) {
    const fs = FEATURE_SETS.find((f) => f.name === name)!;
    for (const lambda of KERNEL_LAMBDAS) evaluate(fs, lambda, true);
  }
  const bx = best("ex");
  const by = best("ey");
  const fsOf = (r: Row) => FEATURE_SETS.find((f) => f.name === r.featureSet)!;
  const recipe: Recipe = {
    x: { idx: [...fsOf(bx).idx], lambda: bx.lambda, kernel: bx.kernel },
    y: { idx: [...fsOf(by).idx], lambda: by.lambda, kernel: by.kernel },
  };
  const curve = (r: Row) => (r.kernel ? "・曲線" : "");
  return {
    model: trainRecipe(samples, recipe),
    recipe,
    label: `横：${fsOf(bx).label}${curve(bx)}／縦：${fsOf(by).label}${curve(by)}`,
    cvError: crossValidateRecipe(samples, recipe).e,
    table,
  };
};
