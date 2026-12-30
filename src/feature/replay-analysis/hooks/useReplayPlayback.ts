import { useEffect, useRef, useState } from "react";
import { advancePlaybackTime } from "../lib/playbackClock";
import type { TimeRange } from "../lib/replayAnalysis";
import type { SaberView } from "../lib/viewProjection";

export interface ReplayPlaybackInterface {
  /** 視点（正面/横）。 */
  view: SaberView;
  setView: (view: SaberView) => void;
  /** 現在の再生時刻（秒）。 */
  time: number;
  seek: (time: number) => void;
  playing: boolean;
  /** 再生/一時停止の切替。区間外で再生を始める場合は区間開始へ戻す。 */
  togglePlaying: () => void;
  speed: number;
  setSpeed: (speed: number) => void;
  /** 選択区間（区間ループ再生と指標計算の対象）。 */
  range: TimeRange;
  changeRange: (range: TimeRange) => void;
  /** 現在時刻を区間開始にする（最小区間長 0.25 秒を保つ）。 */
  markRangeStart: () => void;
  /** 現在時刻を区間終了にする（最小区間長 0.25 秒を保つ）。 */
  markRangeEnd: () => void;
  resetRange: () => void;
  /**
   * 指標計算用の区間。区間ドラッグ中の再計算で固まらないよう
   * range へ少し遅れて追随する。
   */
  metricsRange: TimeRange;
}

/**
 * 比較ビューの再生制御（現在時刻・再生/一時停止・速度・区間ループ・
 * 視点）。初期化は親が key で再マウントして行う前提で、
 * duration はマウント時点の値で初期区間を決める。
 */
export const useReplayPlayback = (
  duration: number,
): ReplayPlaybackInterface => {
  const [view, setView] = useState<SaberView>("back");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [range, setRange] = useState<TimeRange>({ start: 0, end: duration });
  // 再生状態の初期化は親が key で再マウントして行う
  const playbackRef = useRef({ time, range, speed });
  useEffect(() => {
    playbackRef.current = { time, range, speed };
  });

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let lastTimestamp: number | null = null;
    const tick = (timestamp: number) => {
      if (lastTimestamp !== null) {
        const { time: current, range: currentRange, speed: currentSpeed } =
          playbackRef.current;
        // 経過時間はクランプしない。クランプするとフレーム落ちのたびに
        // リプレイ時刻が音声より遅れ、再同期で音声が巻き戻されて聞こえる
        setTime(
          advancePlaybackTime(
            current,
            timestamp - lastTimestamp,
            currentSpeed,
            currentRange,
          ),
        );
      }
      lastTimestamp = timestamp;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // 区間ドラッグ中の再計算で固まらないよう、指標は少し遅れて追随させる
  const [metricsRange, setMetricsRange] = useState<TimeRange>({
    start: 0,
    end: duration,
  });
  useEffect(() => {
    const timer = setTimeout(() => setMetricsRange(range), 250);
    return () => clearTimeout(timer);
  }, [range]);

  const seek = (nextTime: number) => {
    setTime(nextTime);
  };

  const changeRange = (nextRange: TimeRange) => {
    setRange(nextRange);
  };

  const togglePlaying = () => {
    if (!playing && (time < range.start || time > range.end)) {
      setTime(range.start);
    }
    setPlaying((current) => !current);
  };

  const markRangeStart = () => {
    setRange((current) => ({
      start: Math.min(time, current.end - 0.25),
      end: current.end,
    }));
  };

  const markRangeEnd = () => {
    setRange((current) => ({
      start: current.start,
      end: Math.max(time, current.start + 0.25),
    }));
  };

  const resetRange = () => {
    setRange({ start: 0, end: duration });
  };

  return {
    view,
    setView,
    time,
    seek,
    playing,
    togglePlaying,
    speed,
    setSpeed,
    range,
    changeRange,
    markRangeStart,
    markRangeEnd,
    resetRange,
    metricsRange,
  };
};
