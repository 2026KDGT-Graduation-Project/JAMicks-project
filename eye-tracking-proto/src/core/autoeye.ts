// 自動で使う目を切り替える。
// 片目が closeMs 以上閉じ続けたら（横になって枕で片目がつぶれた、など）開いているほうの目に固定する。
// 固定したあと、両目が reopenMs 以上開き続けたら両目に戻る。ウインクや普通のまばたきでは切り替えない。
import type { EyeMode } from "./features";

export const createAutoEyeSelector = ({ closeMs = 1500, reopenMs = 3000 } = {}) => {
  let mode: EyeMode = "both";
  let rightSince: number | null = null;
  let leftSince: number | null = null;
  let openSince: number | null = null;
  return {
    current: () => mode,
    push: ({ rightClosed, leftClosed }: { rightClosed: boolean; leftClosed: boolean }, t: number): EyeMode => {
      rightSince = rightClosed ? (rightSince ?? t) : null;
      leftSince = leftClosed ? (leftSince ?? t) : null;
      openSince = !rightClosed && !leftClosed ? (openSince ?? t) : null;
      if (rightClosed && leftClosed) return mode; // 両目とも閉じている（まばたき）なら今のまま
      if (rightClosed && t - rightSince! >= closeMs) mode = "left";
      else if (leftClosed && t - leftSince! >= closeMs) mode = "right";
      else if (mode !== "both" && openSince !== null && t - openSince >= reopenMs) mode = "both";
      return mode;
    },
  };
};
