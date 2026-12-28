import { useMemo } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  CircularProgress,
  IconButton,
  Slider,
  Stack,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import VolumeOffIcon from "@mui/icons-material/VolumeOff";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import { useTranslation } from "react-i18next";
import type { ReplayData, Vector3 } from "../lib/datReplay";
import { computeMetrics, resampleFrames } from "../lib/replayAnalysis";
import {
  computeFormMetrics,
  estimatePivotAt,
  feetBaseOf,
} from "../lib/formAnalysis";
import type { PlayerScoreInfo, ReplayPlayer } from "../lib/replayApi";
import { SaberCanvas } from "./SaberCanvas";
import { SABER_VIEWS, type SaberView } from "../lib/viewProjection";
import { swingGuideRange } from "../lib/swingAngle";
import { formatPlatformCoords } from "../lib/swingPivot";
import { SABER_COLORS } from "../lib/saberColors";
import { formatTime } from "../lib/formatTime";
import { TimelineSeekbar } from "./TimelineSeekbar";
import { MetricsPanel } from "./MetricsPanel";
import { FormPanel } from "./FormPanel";
import { useReplayPlayback } from "../hooks/useReplayPlayback";
import { useSongAudio } from "../hooks/useSongAudio";

export interface ComparisonViewProps {
  /** 譜面 hash（曲音声の取得に使う）。 */
  hash: string;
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

/** 後ろ姿の人型ピクトグラム（記号UI）。 */
const BackViewIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="4.5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path
      d="M12 7.5v6M5 10l7-1 7 1M12 13.5L8.5 21M12 13.5L15.5 21"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** 横姿の人型ピクトグラム（記号UI、前方が右）。 */
const SideViewIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="9" cy="4.5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path
      d="M9.5 7.5l1 6M10 10l6.5-2M10.5 13.5L7 21M10.5 13.5l4 7.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M19 3v18" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.5 2.5" />
  </svg>
);

/** 区間開始マーカー（[| 記号、シークバーの区間ハンドルに対応）。 */
const RangeStartIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M6 4v16M6 4h5M6 20h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M15 5v14" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

/** 区間終了マーカー（|] 記号、シークバーの区間ハンドルに対応）。 */
const RangeEndIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M9 5v14" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M18 4v16M13 4h5M13 20h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/**
 * 比較ビュー本体: 人型再生Canvas（後ろ姿/横姿切り替え、区間ループ再生）＋
 * フォーム比較表＋数値パネル。操作系は言葉ではなく標準的な記号で表現し、
 * 言葉は aria-label（読み上げ）と指標表の項目名に限定する。
 * 再生制御の状態は useReplayPlayback が持つ。
 */
export const ComparisonView = ({
  hash,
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
  const feetBaseA = useMemo(() => feetBaseOf(framesA), [framesA]);
  const feetBaseB = useMemo(() => feetBaseOf(framesB), [framesB]);

  const {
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
  } = useReplayPlayback(duration);

  const songAudio = useSongAudio({ hash, playing, time, speed });

  const guideRangeA = useMemo(
    () => swingGuideRange(replayA.notes, range),
    [replayA, range],
  );
  const guideRangeB = useMemo(
    () => swingGuideRange(replayB.notes, range),
    [replayB, range],
  );

  // 回転支点（推定、プラットフォーム原点基準）。後ろ姿は正面平面、
  // 横姿は矢状平面で推定する。区間内の最初のノートを斬る前は出さない。
  const pivotBucket = Math.floor(time * 10) / 10;
  const pivotPlane = view === "back" ? "frontal" : "sagittal";
  const pivots = useMemo(
    () => ({
      A: {
        left: estimatePivotAt(framesA, "left", pivotPlane, guideRangeA, pivotBucket),
        right: estimatePivotAt(framesA, "right", pivotPlane, guideRangeA, pivotBucket),
      },
      B: {
        left: estimatePivotAt(framesB, "left", pivotPlane, guideRangeB, pivotBucket),
        right: estimatePivotAt(framesB, "right", pivotPlane, guideRangeB, pivotBucket),
      },
    }),
    [framesA, framesB, guideRangeA, guideRangeB, pivotBucket, pivotPlane],
  );

  // 手位置（プラットフォーム原点基準、再生に追随）
  const handPositions = useMemo(() => {
    const at = (
      frames: typeof framesA,
      hand: "left" | "right",
    ): Vector3 | null => {
      if (frames.length === 0) return null;
      let nearest = frames[0];
      for (const frame of frames) {
        if (Math.abs(frame.time - time) < Math.abs(nearest.time - time)) {
          nearest = frame;
        }
        if (frame.time > time + 0.05) break;
      }
      if (Math.abs(nearest.time - time) > 0.1) return null;
      const relative = hand === "left" ? nearest.leftHand : nearest.rightHand;
      return {
        x: nearest.head.position.x + relative.position.x,
        y: nearest.head.position.y + relative.position.y,
        z: nearest.head.position.z + relative.position.z,
      };
    };
    return {
      A: { left: at(framesA, "left"), right: at(framesA, "right") },
      B: { left: at(framesB, "left"), right: at(framesB, "right") },
    };
  }, [framesA, framesB, time]);

  const metrics = useMemo(() => {
    const isFullRange =
      metricsRange.start <= 0 && metricsRange.end >= duration;
    const applied = isFullRange ? undefined : metricsRange;
    return {
      a: computeMetrics(replayA, applied),
      b: computeMetrics(replayB, applied),
    };
  }, [replayA, replayB, metricsRange, duration]);

  const formMetrics = useMemo(() => {
    const isFullRange =
      metricsRange.start <= 0 && metricsRange.end >= duration;
    const applied = isFullRange ? undefined : metricsRange;
    return {
      a: computeFormMetrics(replayA, applied),
      b: computeFormMetrics(replayB, applied),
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
        mr: 0.5,
      }}
    />
  );
  const dotSwatch = (color: string) => (
    <Box
      component="span"
      aria-hidden="true"
      sx={{
        display: "inline-block",
        width: 10,
        height: 10,
        borderRadius: "50%",
        bgcolor: color,
        verticalAlign: "middle",
        mr: 0.5,
      }}
    />
  );

  const scoreboardSide = (
    label: string,
    player: ReplayPlayer,
    score: PlayerScoreInfo,
    align: "left" | "right",
  ) => (
    <Box sx={{ textAlign: align, minWidth: 0 }}>
      <Typography
        variant="h6"
        component="p"
        sx={{ fontWeight: 700, lineHeight: 1.3, overflowWrap: "anywhere" }}
      >
        {label}: {player.name}
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        {(score.accuracy * 100).toFixed(2)}% / #{score.rank}
        {score.mods.length > 0 ? ` / ${score.mods.join(" ")}` : ""}
      </Typography>
    </Box>
  );

  const viewButton = (candidate: SaberView) => (
    <Tooltip
      key={candidate}
      title={
        candidate === "back"
          ? t("replay.compare.viewBack")
          : t("replay.compare.viewSide")
      }
    >
      <Button
        aria-label={
          candidate === "back"
            ? t("replay.compare.viewBack")
            : t("replay.compare.viewSide")
        }
        aria-pressed={view === candidate}
        variant={view === candidate ? "contained" : "outlined"}
        onClick={() => setView(candidate)}
        sx={{ px: 1.25, minWidth: 44 }}
      >
        {candidate === "back" ? <BackViewIcon /> : <SideViewIcon />}
      </Button>
    </Tooltip>
  );

  return (
    <Box data-testid="comparison-view">
      {/*
        ステージ（スコアボード〜再生操作）はビューポート高に収め、
        Canvas 全体＋シークバー＋再生操作がスクロールなしで見えるようにする。
        指標パネルは画面サイズによらず常時この下に置き、スクロールで見る。
      */}
      <Box
        data-testid="comparison-stage"
        sx={{
          display: { lg: "flex" },
          flexDirection: { lg: "column" },
          height: { lg: "calc(100svh - 42px)" },
          minHeight: { lg: 600 },
          overflowY: { lg: "auto" },
        }}
      >
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
          alignItems: "center",
          gap: { xs: 1.5, sm: 3 },
          pb: 1.25,
          mb: 1.5,
          borderBottom: (muiTheme) =>
            `1px solid ${muiTheme.palette.divider}`,
        }}
      >
        {scoreboardSide("A", playerA, scoreA, "left")}
        <Typography
          aria-hidden="true"
          variant="body2"
          color="text.disabled"
          sx={{ fontWeight: 700, letterSpacing: "0.2em" }}
        >
          VS
        </Typography>
        {scoreboardSide("B", playerB, scoreB, "right")}
      </Box>

      {warnings.length > 0 ? (
        <Box
          sx={{
            maxHeight: { lg: 132 },
            overflowY: { lg: "auto" },
            flexShrink: { lg: 0 },
            mb: 1.5,
          }}
        >
          {warnings.map((warning, index) => (
            <Alert
              key={warning}
              severity="warning"
              sx={{ mb: index < warnings.length - 1 ? 1.5 : 0 }}
            >
              {warning}
            </Alert>
          ))}
        </Box>
      ) : null}

        <Box
          sx={{
            minWidth: 0,
            display: { lg: "flex" },
            flexDirection: { lg: "column" },
            flex: { lg: 1 },
            minHeight: { lg: 0 },
          }}
        >
          <Stack
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5, gap: 1 }}
          >
            <ButtonGroup
              size="small"
              variant="outlined"
              aria-label={t("replay.compare.viewLabel")}
            >
              {SABER_VIEWS.map(viewButton)}
            </ButtonGroup>
            <Stack
              direction="row"
              spacing={2}
              sx={{ flexWrap: "wrap", ml: { lg: "auto" } }}
              aria-label={t("replay.compare.legend")}
            >
              <Typography variant="body2" aria-label={t("replay.compare.legendA")}>
                {swatch(theme.palette.text.primary, 1)}A
              </Typography>
              <Typography variant="body2" aria-label={t("replay.compare.legendB")}>
                {swatch(theme.palette.text.primary, 0.5, true)}B
              </Typography>
              <Typography variant="body2" aria-label={t("replay.compare.legendLeft")}>
                {dotSwatch(colors.left)}L
              </Typography>
              <Typography variant="body2" aria-label={t("replay.compare.legendRight")}>
                {dotSwatch(colors.right)}R
              </Typography>
              <Typography variant="body2" aria-label={t("replay.compare.legendElbow")}>
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    bgcolor: "#eab308",
                    verticalAlign: "middle",
                    mr: 0.5,
                  }}
                />
                {t("replay.compare.legendElbow")}
              </Typography>
              <Typography variant="body2" aria-label={t("replay.compare.legendPivot")}>
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{ color: "#eab308", fontWeight: 700, mr: 0.5 }}
                >
                  ×
                </Box>
                {t("replay.compare.legendPivot")}
              </Typography>
            </Stack>
          </Stack>

          <SaberCanvas
            framesA={framesA}
            framesB={framesB}
            notes={replayA.notes}
            feetBaseA={feetBaseA}
            feetBaseB={feetBaseB}
            time={time}
            view={view}
            guideRangeA={guideRangeA}
            guideRangeB={guideRangeB}
            pivots={pivots}
            ariaLabel={`${
              view === "back"
                ? t("replay.compare.canvasLabel")
                : `${t("replay.compare.canvasLabelSide")} ${t("replay.compare.sideNote")}`
            } ${t("replay.compare.laneNote")}`}
          />

          <Box sx={{ mt: 1.25 }}>
            <TimelineSeekbar
              duration={duration}
              time={time}
              range={range}
              notesA={replayA.notes}
              notesB={replayB.notes}
              onSeek={seek}
              onRangeChange={changeRange}
              ariaLabel={t("replay.compare.seekbarLabel")}
              ariaDescription={t("replay.compare.timelineNote")}
            />
          </Box>

          <Stack
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", flexWrap: "wrap", mt: 1.5, gap: 1 }}
          >
            <Tooltip title={playing ? t("replay.compare.pause") : t("replay.compare.play")}>
              <IconButton
                color="primary"
                aria-label={playing ? t("replay.compare.pause") : t("replay.compare.play")}
                onClick={togglePlaying}
                sx={{
                  bgcolor: "primary.main",
                  color: "primary.contrastText",
                  "&:hover": { bgcolor: "primary.dark" },
                  width: 44,
                  height: 44,
                }}
              >
                {playing ? <PauseIcon /> : <PlayArrowIcon />}
              </IconButton>
            </Tooltip>
            <ButtonGroup variant="outlined" aria-label={t("replay.compare.speed")}>
              {SPEEDS.map((candidate) => (
                <Button
                  key={candidate}
                  aria-pressed={speed === candidate}
                  aria-label={`${candidate}x`}
                  variant={speed === candidate ? "contained" : "outlined"}
                  onClick={() => setSpeed(candidate)}
                >
                  {candidate}×
                </Button>
              ))}
            </ButtonGroup>
            <Stack
              direction="row"
              spacing={0.5}
              sx={{ alignItems: "center" }}
              data-testid="song-audio-controls"
            >
              <Tooltip
                title={
                  songAudio.muted || songAudio.volume === 0
                    ? t("replay.compare.unmute")
                    : t("replay.compare.mute")
                }
              >
                <span>
                  <IconButton
                    aria-label={
                      songAudio.muted || songAudio.volume === 0
                        ? t("replay.compare.unmute")
                        : t("replay.compare.mute")
                    }
                    aria-pressed={songAudio.muted}
                    disabled={songAudio.status !== "ready"}
                    onClick={songAudio.toggleMuted}
                  >
                    {songAudio.muted || songAudio.volume === 0 ? (
                      <VolumeOffIcon />
                    ) : (
                      <VolumeUpIcon />
                    )}
                  </IconButton>
                </span>
              </Tooltip>
              <Slider
                size="small"
                value={songAudio.muted ? 0 : songAudio.volume}
                min={0}
                max={1}
                step={0.01}
                disabled={songAudio.status !== "ready"}
                onChange={(_, value) =>
                  songAudio.setVolume(
                    Array.isArray(value) ? value[0] : value,
                  )
                }
                aria-label={t("replay.compare.volume")}
                sx={{ width: 96 }}
              />
              {songAudio.status === "loading" ? (
                <CircularProgress
                  size={16}
                  aria-label={t("replay.compare.songLoading")}
                />
              ) : null}
            </Stack>
            <Typography
              variant="body2"
              data-testid="playback-time"
              sx={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatTime(time)} / {formatTime(duration)}
            </Typography>
            <Box sx={{ flexBasis: { xs: "100%", xl: "auto" }, width: { xl: 12 } }} />
            <Typography
              variant="body2"
              data-testid="selected-range"
              aria-label={t("replay.compare.range", {
                start: formatTime(range.start),
                end: formatTime(range.end),
              })}
              sx={{ fontVariantNumeric: "tabular-nums" }}
            >
              [{formatTime(range.start)} – {formatTime(range.end)}]
            </Typography>
            <Tooltip title={t("replay.compare.setRangeStart")}>
              <IconButton
                aria-label={t("replay.compare.setRangeStart")}
                onClick={markRangeStart}
              >
                <RangeStartIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title={t("replay.compare.setRangeEnd")}>
              <IconButton
                aria-label={t("replay.compare.setRangeEnd")}
                onClick={markRangeEnd}
              >
                <RangeEndIcon />
              </IconButton>
            </Tooltip>
            <Tooltip title={t("replay.compare.resetRange")}>
              <IconButton
                aria-label={t("replay.compare.resetRange")}
                onClick={resetRange}
              >
                <RestartAltIcon />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>

      </Box>

      <Box
        component="aside"
        data-testid="comparison-metrics"
        sx={{
          minWidth: 0,
          border: (muiTheme) => `1px solid ${muiTheme.palette.divider}`,
          px: { xs: 1.5, sm: 2.5 },
          py: 2.5,
          mt: 3.5,
        }}
      >
          <FormPanel
            formA={formMetrics.a}
            formB={formMetrics.b}
            nameA={playerA.name}
            nameB={playerB.name}
          />

          <Box data-testid="pivot-coords" sx={{ mt: 3 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {t("replay.compare.pivotTitle")}
            </Typography>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "minmax(0, 1fr)",
                  sm: "minmax(0, 1fr) minmax(0, 1fr)",
                },
                gap: 0.75,
                mt: 0.75,
              }}
            >
              {(["A", "B"] as const).flatMap((player) =>
                (["left", "right"] as const).map((hand) => {
                  const pivot = pivots[player][hand];
                  const handPosition = handPositions[player][hand];
                  return (
                    <Box
                      key={`${player}-${hand}`}
                      sx={{
                        border: (muiTheme) =>
                          `1px solid ${muiTheme.palette.divider}`,
                        borderLeft: `3px solid ${
                          hand === "left" ? colors.left : colors.right
                        }`,
                        px: 1.25,
                        py: 0.75,
                        opacity: player === "A" ? 1 : 0.75,
                      }}
                    >
                      <Typography
                        variant="caption"
                        sx={{ fontWeight: 700, display: "block" }}
                      >
                        {player}
                        {hand === "left" ? " L" : " R"}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{
                          fontVariantNumeric: "tabular-nums",
                          display: "block",
                        }}
                      >
                        ×{" "}
                        {pivot
                          ? formatPlatformCoords(pivot)
                          : t("replay.compare.pivotNone")}{" "}
                        / ✋{" "}
                        {handPosition
                          ? formatPlatformCoords(handPosition)
                          : t("replay.compare.pivotNone")}
                      </Typography>
                    </Box>
                  );
                }),
              )}
            </Box>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 0.5 }}
            >
              {t("replay.compare.pivotNote")}
            </Typography>
          </Box>

          <Box sx={{ mt: 3 }}>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", mb: 1 }}>
              <Typography variant="h6" component="h2">
                {t("replay.metrics.heading")}
              </Typography>
              <Tooltip title={t("replay.metrics.note")}>
                <IconButton
                  size="small"
                  aria-label={t("replay.metrics.note")}
                >
                  <InfoOutlinedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
            <MetricsPanel
              metricsA={metrics.a}
              metricsB={metrics.b}
              nameA={playerA.name}
              nameB={playerB.name}
            />
          </Box>
      </Box>
    </Box>
  );
};
