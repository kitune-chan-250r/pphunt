import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReplayData } from "../lib/datReplay";
import {
  computeMetrics,
  resampleFrames,
  type TimeRange,
} from "../lib/replayAnalysis";
import type { PlayerScoreInfo, ReplayPlayer } from "../lib/replayApi";
import { SaberCanvas } from "./SaberCanvas";
import { SABER_VIEWS, type SaberView } from "../lib/viewProjection";
import {
  SWING_GUIDE_MODES,
  swingGuideRange,
  type SwingGuideMode,
} from "../lib/swingAngle";
import {
  estimateRotationPivot,
  formatHeadRelativeCoords,
  handPositionAt,
} from "../lib/swingPivot";
import { SABER_COLORS } from "./saberColors";
import { formatTime } from "./formatTime";
import { TimelineSeekbar } from "./TimelineSeekbar";
import { MetricsPanel } from "./MetricsPanel";

export interface ComparisonViewProps {
  replayA: ReplayData;
  replayB: ReplayData;
  playerA: ReplayPlayer;
  playerB: ReplayPlayer;
  scoreA: PlayerScoreInfo;
  scoreB: PlayerScoreInfo;
}

const SPEEDS = [0.25, 0.5, 1] as const;

const replayDuration = (replay: ReplayData): number =>
  Math.max(
    replay.frames.length > 0
      ? replay.frames[replay.frames.length - 1].time
      : 0,
    ...replay.notes.map((note) => note.noteTime),
    0,
  );

/**
 * 比較ビュー本体: シークバー（区間選択）＋振り方Canvas（正面/横切替、区間ループ再生）＋
 * 数値パネル。区間を変更すると数値指標もその区間で再計算される。
 */
export const ComparisonView = ({
  replayA,
  replayB,
  playerA,
  playerB,
  scoreA,
  scoreB,
}: ComparisonViewProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";

  const duration = useMemo(
    () => Math.max(replayDuration(replayA), replayDuration(replayB)),
    [replayA, replayB],
  );
  const framesA = useMemo(() => resampleFrames(replayA.frames), [replayA]);
  const framesB = useMemo(() => resampleFrames(replayB.frames), [replayB]);

  const [view, setView] = useState<SaberView>("front");
  const [guideMode, setGuideMode] = useState<SwingGuideMode>("range");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [range, setRange] = useState<TimeRange>({ start: 0, end: duration });
  // ガイド線の集計区間は A/B それぞれ、選択区間内の最初のノート判定時刻
  // 以降に限る（1ノーツ目を斬るまでは表示せず、イントロ中の振りも
  // 集計に入れない）。区間内にノートが無ければ null で表示しない
  const guideRangeA = useMemo(
    () => swingGuideRange(replayA.notes, range),
    [replayA, range],
  );
  const guideRangeB = useMemo(
    () => swingGuideRange(replayB.notes, range),
    [replayB, range],
  );
  // 回転支点の推定と手位置（頭基準相対）。ガイド線と同じく、区間内の
  // 最初のノートを斬る前は支点を表示しない。再生に追随して更新するが、
  // 毎フレーム再推定しないよう再生時点は 0.1 秒単位に丸める
  // （SaberCanvas のガイド線集計と同じバケット）
  const pivotBucket = Math.floor(time * 10) / 10;
  const pivots = useMemo(
    () => ({
      A: {
        left: estimateRotationPivot(framesA, "left", guideRangeA, pivotBucket),
        right: estimateRotationPivot(
          framesA,
          "right",
          guideRangeA,
          pivotBucket,
        ),
      },
      B: {
        left: estimateRotationPivot(framesB, "left", guideRangeB, pivotBucket),
        right: estimateRotationPivot(
          framesB,
          "right",
          guideRangeB,
          pivotBucket,
        ),
      },
    }),
    [framesA, framesB, guideRangeA, guideRangeB, pivotBucket],
  );
  const handPositions = useMemo(
    () => ({
      A: {
        left: handPositionAt(framesA, "left", time),
        right: handPositionAt(framesA, "right", time),
      },
      B: {
        left: handPositionAt(framesB, "left", time),
        right: handPositionAt(framesB, "right", time),
      },
    }),
    [framesA, framesB, time],
  );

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
        // タブ復帰などで rAF が止まっていた場合に再生位置が跳ばないよう
        // 1 フレームの進みを 0.1 秒でクランプする
        const delta =
          Math.min((timestamp - lastTimestamp) / 1000, 0.1) * currentSpeed;
        const rangeLength = Math.max(0.01, currentRange.end - currentRange.start);
        let next = current + delta;
        if (next > currentRange.end) {
          // 区間ループ再生
          next =
            currentRange.start + ((next - currentRange.end) % rangeLength);
        }
        setTime(next);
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

  const metrics = useMemo(() => {
    const isFullRange =
      metricsRange.start <= 0 && metricsRange.end >= duration;
    const applied = isFullRange ? undefined : metricsRange;
    return {
      a: computeMetrics(replayA, applied),
      b: computeMetrics(replayB, applied),
    };
  }, [replayA, replayB, metricsRange, duration]);

  const warnings: string[] = [];
  const modifiersA = [...replayA.metadata.modifiers].sort().join(",");
  const modifiersB = [...replayB.metadata.modifiers].sort().join(",");
  if (modifiersA !== modifiersB) {
    warnings.push(
      t("replay.compare.modifiersDiffer", {
        a: replayA.metadata.modifiers.join(" ") || t("replay.compare.none"),
        b: replayB.metadata.modifiers.join(" ") || t("replay.compare.none"),
      }),
    );
  }
  if (replayA.metadata.leftHanded !== replayB.metadata.leftHanded) {
    warnings.push(t("replay.compare.leftHandedDiffer"));
  }
  if (replayA.metadata.failTime > 0 || replayB.metadata.failTime > 0) {
    warnings.push(t("replay.compare.failedReplay"));
  }
  const isRotationMap = (characteristic: string): boolean =>
    /90|360/.test(characteristic);
  if (
    isRotationMap(replayA.metadata.characteristic) ||
    isRotationMap(replayB.metadata.characteristic)
  ) {
    warnings.push(t("replay.compare.rotationMapWarning"));
  }

  const colors = isDark ? SABER_COLORS.dark : SABER_COLORS.light;
  const swatch = (color: string, opacity: number, dashed = false) => (
    <Box
      component="span"
      aria-hidden="true"
      sx={{
        display: "inline-block",
        width: 22,
        height: 0,
        borderTop: `4px ${dashed ? "dashed" : "solid"} ${color}`,
        opacity,
        verticalAlign: "middle",
        mr: 0.75,
      }}
    />
  );

  return (
    <Box data-testid="comparison-view">
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        sx={{ justifyContent: "space-between", mb: 1.5, flexWrap: "wrap" }}
      >
        <Typography variant="body1">
          <strong>A: {playerA.name}</strong>{" "}
          <Typography component="span" variant="body2" color="text.secondary">
            {(scoreA.accuracy * 100).toFixed(2)}% / #{scoreA.rank}
            {scoreA.mods.length > 0 ? ` / ${scoreA.mods.join(" ")}` : ""}
          </Typography>
        </Typography>
        <Typography variant="body1">
          <strong>B: {playerB.name}</strong>{" "}
          <Typography component="span" variant="body2" color="text.secondary">
            {(scoreB.accuracy * 100).toFixed(2)}% / #{scoreB.rank}
            {scoreB.mods.length > 0 ? ` / ${scoreB.mods.join(" ")}` : ""}
          </Typography>
        </Typography>
      </Stack>

      {warnings.map((warning) => (
        <Alert key={warning} severity="warning" sx={{ mb: 1.5 }}>
          {warning}
        </Alert>
      ))}

      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5, gap: 1 }}
      >
        <Typography variant="subtitle1" component="h2">
          {view === "front"
            ? t("replay.compare.frontView")
            : t("replay.compare.sideView")}
        </Typography>
        <ButtonGroup
          size="small"
          variant="outlined"
          aria-label={t("replay.compare.viewLabel")}
        >
          {SABER_VIEWS.map((candidate) => (
            <Button
              key={candidate}
              aria-pressed={view === candidate}
              variant={view === candidate ? "contained" : "outlined"}
              onClick={() => setView(candidate)}
            >
              {candidate === "front"
                ? t("replay.compare.viewFront")
                : t("replay.compare.viewSide")}
            </Button>
          ))}
        </ButtonGroup>
        {view === "side" && (
          <ButtonGroup
            size="small"
            variant="outlined"
            aria-label={t("replay.compare.guideModeLabel")}
          >
            {SWING_GUIDE_MODES.map((candidate) => (
              <Button
                key={candidate}
                aria-pressed={guideMode === candidate}
                variant={guideMode === candidate ? "contained" : "outlined"}
                onClick={() => setGuideMode(candidate)}
              >
                {candidate === "range"
                  ? t("replay.compare.guideRange")
                  : t("replay.compare.guideMedian")}
              </Button>
            ))}
          </ButtonGroup>
        )}
      </Stack>
      <Stack
        direction="row"
        spacing={2}
        sx={{ flexWrap: "wrap", mb: 1 }}
        aria-label={t("replay.compare.legend")}
      >
        <Typography variant="body2">
          {swatch(theme.palette.text.primary, 1)}
          {t("replay.compare.legendA")}
        </Typography>
        <Typography variant="body2">
          {swatch(theme.palette.text.primary, 0.5, true)}
          {t("replay.compare.legendB")}
        </Typography>
        <Typography variant="body2">
          {swatch(colors.left, 1)}
          {t("replay.compare.legendLeft")}
        </Typography>
        <Typography variant="body2">
          {swatch(colors.right, 1)}
          {t("replay.compare.legendRight")}
        </Typography>
      </Stack>

      <SaberCanvas
        framesA={framesA}
        framesB={framesB}
        time={time}
        view={view}
        guideMode={guideMode}
        guideRangeA={guideRangeA}
        guideRangeB={guideRangeB}
        pivots={pivots}
        ariaLabel={
          view === "front"
            ? t("replay.compare.canvasLabel")
            : t("replay.compare.canvasLabelSide")
        }
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
        {view === "front"
          ? t("replay.compare.laneNote")
          : t("replay.compare.sideNote")}
      </Typography>
      <Box data-testid="pivot-coords" sx={{ mt: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t("replay.compare.pivotTitle")}
        </Typography>
        <Stack
          direction="row"
          spacing={2}
          sx={{ flexWrap: "wrap", gap: 0.5, mt: 0.5 }}
        >
          {(["A", "B"] as const).flatMap((player) =>
            (["left", "right"] as const).map((hand) => {
              const pivot = pivots[player][hand];
              const handPosition = handPositions[player][hand];
              return (
                <Typography
                  key={`${player}-${hand}`}
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {player}
                  {hand === "left"
                    ? t("replay.compare.legendLeft")
                    : t("replay.compare.legendRight")}{" "}
                  {t("replay.compare.pivotLabel")}{" "}
                  {pivot
                    ? formatHeadRelativeCoords(pivot)
                    : t("replay.compare.pivotNone")}{" "}
                  / {t("replay.compare.handLabel")}{" "}
                  {handPosition
                    ? formatHeadRelativeCoords(handPosition)
                    : t("replay.compare.pivotNone")}
                </Typography>
              );
            }),
          )}
        </Stack>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", mt: 0.5 }}
        >
          {t("replay.compare.pivotNote")}
        </Typography>
      </Box>

      <Box sx={{ mt: 2 }}>
        <TimelineSeekbar
          duration={duration}
          time={time}
          range={range}
          notesA={replayA.notes}
          notesB={replayB.notes}
          onSeek={setTime}
          onRangeChange={setRange}
          ariaLabel={t("replay.compare.seekbarLabel")}
        />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t("replay.compare.timelineNote")}
        </Typography>
      </Box>

      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", flexWrap: "wrap", mt: 1.5, gap: 1 }}
      >
        <Button
          variant="contained"
          onClick={() => {
            if (!playing && (time < range.start || time > range.end)) {
              setTime(range.start);
            }
            setPlaying((current) => !current);
          }}
        >
          {playing ? t("replay.compare.pause") : t("replay.compare.play")}
        </Button>
        <ButtonGroup
          variant="outlined"
          aria-label={t("replay.compare.speed")}
        >
          {SPEEDS.map((candidate) => (
            <Button
              key={candidate}
              aria-pressed={speed === candidate}
              variant={speed === candidate ? "contained" : "outlined"}
              onClick={() => setSpeed(candidate)}
            >
              {candidate}x
            </Button>
          ))}
        </ButtonGroup>
        <Typography variant="body2" data-testid="playback-time">
          {formatTime(time)} / {formatTime(duration)}
        </Typography>
      </Stack>

      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", flexWrap: "wrap", mt: 1, gap: 1 }}
      >
        <Typography variant="body2" data-testid="selected-range">
          {t("replay.compare.range", {
            start: formatTime(range.start),
            end: formatTime(range.end),
          })}
        </Typography>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            setRange((current) => ({
              start: Math.min(time, current.end - 0.25),
              end: current.end,
            }))
          }
        >
          {t("replay.compare.setRangeStart")}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() =>
            setRange((current) => ({
              start: current.start,
              end: Math.max(time, current.start + 0.25),
            }))
          }
        >
          {t("replay.compare.setRangeEnd")}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() => setRange({ start: 0, end: duration })}
        >
          {t("replay.compare.resetRange")}
        </Button>
      </Stack>

      <Box sx={{ mt: 4 }}>
        <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
          {t("replay.metrics.heading")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t("replay.metrics.note")}
        </Typography>
        <MetricsPanel
          metricsA={metrics.a}
          metricsB={metrics.b}
          nameA={playerA.name}
          nameB={playerB.name}
        />
      </Box>
    </Box>
  );
};
