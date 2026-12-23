import {
  saberTipPosition,
  type ResampledFrame,
  type TimeRange,
} from "./replayAnalysis";

/**
 * 横視点の上下振り幅バー用の集計。
 * 選択区間のうち現在の再生時点までに経過した部分
 * （区間開始〜min(現在時刻, 区間終了)）について、セイバー先端の
 * 高さ y（頭基準相対、メートル）の最大・中央値・最小を求める。
 * 再生が進むにつれて対象が広がる「再生時点でどこまで振っていたか」の値。
 */
export interface SwingRangeStats {
  /** 最も高く振り上げた先端位置（メートル、頭基準）。 */
  max: number;
  /** 先端高さの中央値（メートル、頭基準）。 */
  median: number;
  /** 最も低く振り下ろした先端位置（メートル、頭基準）。 */
  min: number;
  /** 集計に使ったサンプル数。 */
  sampleCount: number;
}

export type SwingHand = "left" | "right";

/**
 * 区間開始〜再生時点までの先端高さを集計する。対象サンプルが
 * 無ければ null。欠測ギャップ内にはリサンプル済みフレームが
 * 存在しないため、ギャップ期間は自然に除外される
 * （ギャップ前後の実サンプルは含む）。非有限値は除外する。
 */
export const computeSwingRange = (
  frames: readonly ResampledFrame[],
  hand: SwingHand,
  range: TimeRange,
  currentTime: number,
): SwingRangeStats | null => {
  const end = Math.min(currentTime, range.end);
  if (!(end >= range.start)) return null;
  // 区間開始位置は二分探索で求める（長尺譜面で先頭から走査しない）
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].time < range.start) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const heights: number[] = [];
  for (let i = low; i < frames.length; i += 1) {
    const frame = frames[i];
    if (frame.time > end) break;
    const pose = hand === "left" ? frame.leftHand : frame.rightHand;
    const y = saberTipPosition(pose).y;
    if (Number.isFinite(y)) heights.push(y);
  }
  if (heights.length === 0) return null;
  heights.sort((a, b) => a - b);
  const mid = Math.floor(heights.length / 2);
  const median =
    heights.length % 2 === 1
      ? heights[mid]
      : (heights[mid - 1] + heights[mid]) / 2;
  return {
    max: heights[heights.length - 1],
    median,
    min: heights[0],
    sampleCount: heights.length,
  };
};

/**
 * 振り幅バーの数値表示（メートル、小数2桁、符号付き）。
 * 0 に丸まる値（-0.004 など）は "-0.00" とせず "+0.00" にする。
 */
export const formatSwingMeters = (value: number): string => {
  const rounded = Math.round(value * 100) / 100;
  const normalized = rounded === 0 ? 0 : rounded;
  return `${normalized >= 0 ? "+" : ""}${normalized.toFixed(2)}`;
};

/**
 * 中央値の数値を描くかどうか。振り幅が小さい区間では最大・最小の
 * 数値と重なるため、上下に十分な間隔がある場合のみ描く
 * （中央値の目印線自体は常に描く）。
 * 引数は画面座標（px）で、topY <= medianY <= bottomY を想定。
 */
export const shouldShowMedianLabel = (
  topY: number,
  medianY: number,
  bottomY: number,
  minGapPx = 16,
): boolean => medianY - topY >= minGapPx && bottomY - medianY >= minGapPx;

export interface SwingPanelLayout {
  /** パネル幅（px）。 */
  panelWidth: number;
  /** 数値（最大/中央値/最小）を描くかどうか。狭い画面では省略する。 */
  showValues: boolean;
  /** バー中心の x 座標（パネル左端からのオフセット、4本分）。 */
  barCenterOffsets: number[];
}

/**
 * 振り幅バーパネルのレイアウト。狭い画面（モバイル）ではパネルを
 * 細くし数値を省略して、Canvas の占有率を抑える。
 */
export const swingPanelLayout = (canvasWidth: number): SwingPanelLayout => {
  if (canvasWidth < 480) {
    return {
      panelWidth: 88,
      showValues: false,
      barCenterOffsets: [16, 34, 56, 74],
    };
  }
  return {
    panelWidth: 124,
    showValues: true,
    barCenterOffsets: [24, 48, 80, 104],
  };
};
