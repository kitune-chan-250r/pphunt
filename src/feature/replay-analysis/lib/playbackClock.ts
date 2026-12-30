import type { TimeRange } from "./replayAnalysis";

/**
 * 再生時刻を実時間の経過分だけ進める。
 *
 * フレーム落ち時に1フレームの進みをクランプすると、リプレイ時刻が
 * 実時間（＝音声の進行）より恒常的に遅れ、ずれが再同期閾値を超える
 * たびに音声位置が巻き戻されて聞こえる。そのため経過時間は
 * クランプせずそのまま使う。タブ復帰など長い停止の後は再生位置が
 * 実時間分だけ跳ぶが、音声もその間進んでいるため同期は保たれる。
 */
export const advancePlaybackTime = (
  current: number,
  elapsedMs: number,
  speed: number,
  range: TimeRange,
): number => {
  const delta = (Math.max(0, elapsedMs) / 1000) * speed;
  const rangeLength = Math.max(0.01, range.end - range.start);
  const next = current + delta;
  if (next > range.end) {
    // 区間ループ再生
    return range.start + ((next - range.end) % rangeLength);
  }
  return next;
};
