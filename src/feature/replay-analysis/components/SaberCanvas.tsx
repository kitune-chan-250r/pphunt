import { useEffect, useMemo, useRef, useState } from "react";
import { Box, useTheme } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { NoteEvent, Pose, Quaternion, Vector3 } from "../lib/datReplay";
import { SABER_COLORS } from "../lib/saberColors";
import type { ResampledFrame, TimeRange } from "../lib/replayAnalysis";
import {
  approachingNotes,
  estimateHumanoidPose,
  LANE_CENTERS_X,
  LAYER_CENTERS_Y,
  type FormHand,
  type HumanoidPose,
} from "../lib/formAnalysis";
import {
  computeSwingAngleRange,
  formatSwingAngle,
  type SwingAngleStats,
  type SwingGuideMode,
  type SwingHand,
} from "../lib/swingAngle";
import {
  projectPoint,
  VIEW_BOUNDS,
  type SaberView,
} from "../lib/viewProjection";

export interface SaberCanvasProps {
  framesA: ResampledFrame[];
  framesB: ResampledFrame[];
  /** 接近ノート描画用（A のノート。同一譜面のため A/B 共通の配置）。 */
  notes: NoteEvent[];
  /** 足の固定基準（頭 xz 中央値）。 */
  feetBaseA: { x: number; z: number };
  feetBaseB: { x: number; z: number };
  /** 表示時刻（秒）。 */
  time: number;
  /** 視点（後ろ姿/横姿）。既定は後ろ姿。 */
  view?: SaberView;
  /** 横姿ガイド線の表示モード（最大・最小 / 上下中央値）。既定は最大・最小。 */
  guideMode?: SwingGuideMode;
  /**
   * A のガイド線集計区間（選択区間のうち、区間内の最初のノート判定時刻
   * 以降）。null なら A のガイド線は描かない。
   */
  guideRangeA?: TimeRange | null;
  /** B のガイド線集計区間。意味は guideRangeA と同じ。 */
  guideRangeB?: TimeRange | null;
  /**
   * 回転支点の推定位置（プラットフォーム原点基準）。黄色い × で表示する。
   * null の手は表示しない。
   */
  pivots?: {
    A: { left: Vector3 | null; right: Vector3 | null };
    B: { left: Vector3 | null; right: Vector3 | null };
  };
  ariaLabel: string;
}

/** 刃先軌跡の長さ（秒）。 */
const TRAIL_SECONDS = 0.18;
const TRAIL_STEP_SECONDS = 0.004;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpVector = (a: Vector3, b: Vector3, t: number): Vector3 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  z: lerp(a.z, b.z, t),
});
const nlerpQuaternion = (a: Quaternion, b: Quaternion, t: number): Quaternion => {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  const q = {
    x: lerp(a.x, sign * b.x, t),
    y: lerp(a.y, sign * b.y, t),
    z: lerp(a.z, sign * b.z, t),
    w: lerp(a.w, sign * b.w, t),
  };
  const length = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
};
const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({
  position: lerpVector(a.position, b.position, t),
  rotation: nlerpQuaternion(a.rotation, b.rotation, t),
});

const frameAt = (
  frames: readonly ResampledFrame[],
  time: number,
): ResampledFrame | null => {
  if (frames.length === 0) return null;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (time < first.time || time > last.time) return null;
  if (frames.length === 1 || time === last.time) return last;
  let low = 0;
  let high = frames.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].time <= time) low = mid;
    else high = mid;
  }
  const a = frames[low];
  const b = frames[high];
  const span = b.time - a.time;
  if (span <= 0) return a;
  const t = (time - a.time) / span;
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    time,
    head: lerpPose(a.head, b.head, t),
    leftHand: lerpPose(a.leftHand, b.leftHand, t),
    rightHand: lerpPose(a.rightHand, b.rightHand, t),
  };
};

const hasDataAt = (frames: readonly ResampledFrame[], time: number): boolean =>
  frames.length > 0 &&
  time >= frames[0].time &&
  time <= frames[frames.length - 1].time;

/**
 * 人型再生 Canvas。プラットフォーム原点基準（立ち位置のずれ込み）で
 * A（実線）/ B（半透明・破線）を重ね描きする。視点は後ろ姿と横姿の
 * 切り替え式。頭・手・刃は実測、肩・肘・骨盤・脚は推定
 * （推定部位は薄く、肘は黄点、回転支点は黄×で区別する）。
 * フレーム範囲外のプレイヤーは描かず、「データなし」を表示する。
 */
export const SaberCanvas = ({
  framesA,
  framesB,
  notes,
  feetBaseA,
  feetBaseB,
  time,
  view = "back",
  guideMode = "range",
  guideRangeA,
  guideRangeB,
  pivots,
  ariaLabel,
}: SaberCanvasProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const noDataA = !hasDataAt(framesA, time);
  const noDataB = !hasDataAt(framesB, time);

  // 横姿の振り角度ガイド線（再生時点は 0.1 秒単位に丸める）
  const swingBucket = Math.floor(time * 10) / 10;
  const swingGuides = useMemo(() => {
    if (view !== "side") return null;
    if (guideRangeA === undefined && guideRangeB === undefined) return null;
    const statsFor = (
      frames: ResampledFrame[],
      hand: SwingHand,
      guideRange: TimeRange | null | undefined,
    ): SwingAngleStats | null => {
      if (!guideRange) return null;
      const endTime =
        swingBucket < guideRange.start
          ? Math.min(time, guideRange.end)
          : swingBucket;
      return computeSwingAngleRange(frames, hand, guideRange, endTime);
    };
    return [
      { player: "A" as const, hand: "left" as const, stats: statsFor(framesA, "left", guideRangeA) },
      { player: "A" as const, hand: "right" as const, stats: statsFor(framesA, "right", guideRangeA) },
      { player: "B" as const, hand: "left" as const, stats: statsFor(framesB, "left", guideRangeB) },
      { player: "B" as const, hand: "right" as const, stats: statsFor(framesB, "right", guideRangeB) },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, guideRangeA, guideRangeB, framesA, framesB, swingBucket]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setSize((current) =>
        current.width === entry.contentRect.width &&
        current.height === entry.contentRect.height
          ? current
          : {
              width: entry.contentRect.width,
              height: entry.contentRect.height,
            },
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = size;
    if (width === 0 || height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bounds = VIEW_BOUNDS[view];
    const scale = Math.min(
      width / (bounds.uMax - bounds.uMin),
      height / (bounds.vMax - bounds.vMin),
    );
    const originX = width / 2 - ((bounds.uMin + bounds.uMax) / 2) * scale;
    const originY = height / 2 + ((bounds.vMin + bounds.vMax) / 2) * scale;
    const toScreen = (point: Vector3): { x: number; y: number } => {
      const projected = projectPoint(view, point);
      return {
        x: originX + projected.u * scale,
        y: originY - projected.v * scale,
      };
    };
    const colors = isDark ? SABER_COLORS.dark : SABER_COLORS.light;
    const bodyColor = theme.palette.text.primary;
    const dimColor = theme.palette.text.secondary;
    const estimatedColor = isDark ? "#fbbf24" : "#d97706";

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = theme.palette.background.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const line = (
      points: readonly Vector3[],
      color: string,
      lineWidth: number,
      alpha: number,
      dashed = false,
    ) => {
      if (points.length < 2) return;
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash(dashed ? [7, 6] : []);
      ctx.beginPath();
      points.forEach((point, index) => {
        const screen = toScreen(point);
        if (index === 0) ctx.moveTo(screen.x, screen.y);
        else ctx.lineTo(screen.x, screen.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    };
    const dot = (
      point: Vector3,
      color: string,
      radius: number,
      alpha: number,
    ) => {
      const screen = toScreen(point);
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    // --- プラットフォームの固定グリッド ---
    if (view === "back") {
      // レーン中心の縦線とレイヤー中心の横線
      for (const laneX of LANE_CENTERS_X) {
        line(
          [
            { x: laneX, y: 0, z: 0 },
            { x: laneX, y: 2.35, z: 0 },
          ],
          dimColor,
          1,
          0.35,
        );
      }
      for (const layerY of LAYER_CENTERS_Y) {
        line(
          [
            { x: -1.25, y: layerY, z: 0 },
            { x: 1.25, y: layerY, z: 0 },
          ],
          dimColor,
          1,
          0.35,
        );
      }
      // 中心軸 x=0
      line(
        [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 2.35, z: 0 },
        ],
        dimColor,
        1,
        0.6,
      );
    } else {
      // 判定面 z=0 とレイヤー中心の横線
      line(
        [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 2.35, z: 0 },
        ],
        dimColor,
        1.5,
        0.65,
      );
      for (const layerY of LAYER_CENTERS_Y) {
        line(
          [
            { x: 0, y: layerY, z: bounds.uMin },
            { x: 0, y: layerY, z: bounds.uMax },
          ],
          dimColor,
          1,
          0.25,
        );
      }
    }
    // 床 y=0
    line(
      view === "back"
        ? [
            { x: bounds.uMin, y: 0, z: 0 },
            { x: bounds.uMax, y: 0, z: 0 },
          ]
        : [
            { x: 0, y: 0, z: bounds.uMin },
            { x: 0, y: 0, z: bounds.uMax },
          ],
      dimColor,
      2.5,
      0.8,
    );

    // --- 接近ノート（後ろ姿: レーン/レイヤー位置、横姿: 前方から接近） ---
    for (const note of approachingNotes(notes, time)) {
      const laneX = LANE_CENTERS_X[note.lineIndex] ?? 0;
      const layerY = LAYER_CENTERS_Y[note.lineLayer] ?? 1.37;
      const closeness = 1 - Math.max(0, note.secondsUntil) / 0.35;
      const color = note.colorType === 0 ? colors.left : colors.right;
      if (view === "back") {
        const center = toScreen({ x: laneX, y: layerY, z: 0 });
        const half = 5 + 13 * closeness;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.3 + 0.65 * closeness;
        ctx.beginPath();
        ctx.roundRect(center.x - half, center.y - half, half * 2, half * 2, 4);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        // 横姿では残り時間に比例した前方位置に置く（目安）
        const z = Math.max(0, note.secondsUntil) * 3.4;
        dot({ x: laneX, y: layerY, z }, color, 4 + 7 * closeness, 0.35 + 0.6 * closeness);
      }
    }

    const poseAt = (
      frames: readonly ResampledFrame[],
      feetBase: { x: number; z: number },
      atTime: number,
    ): HumanoidPose | null => {
      const frame = frameAt(frames, atTime);
      return frame ? estimateHumanoidPose(frame, feetBase) : null;
    };

    const drawHumanoid = (
      frames: readonly ResampledFrame[],
      feetBase: { x: number; z: number },
      alpha: number,
      dashed: boolean,
    ) => {
      const pose = poseAt(frames, feetBase, time);
      if (!pose) return;

      // 刃先軌跡（直近 0.18 秒）
      for (const hand of ["left", "right"] as const) {
        const trail: Vector3[] = [];
        for (let back = TRAIL_SECONDS; back >= 0; back -= TRAIL_STEP_SECONDS) {
          const past = poseAt(frames, feetBase, time - back);
          if (past) trail.push(past.tips[hand]);
        }
        line(trail, hand === "left" ? colors.left : colors.right, 2.5, alpha * 0.45, dashed);
      }

      // 脚・骨盤（推定: 薄く）
      for (const hand of ["left", "right"] as const) {
        line(
          [pose.hips[hand], pose.knees[hand], pose.feet[hand]],
          dimColor,
          6,
          alpha * 0.55,
          dashed,
        );
      }
      line([pose.hips.left, pose.hips.right], dimColor, 6, alpha * 0.55, dashed);
      // 胴・肩ライン（推定）
      const shoulderCenter = {
        x: (pose.shoulders.left.x + pose.shoulders.right.x) / 2,
        y: (pose.shoulders.left.y + pose.shoulders.right.y) / 2,
        z: (pose.shoulders.left.z + pose.shoulders.right.z) / 2,
      };
      line([pose.pelvis, shoulderCenter], bodyColor, 9, alpha * 0.85, dashed);
      line(
        [pose.shoulders.left, pose.shoulders.right],
        bodyColor,
        7,
        alpha * 0.85,
        dashed,
      );
      // 首
      line([shoulderCenter, pose.head], bodyColor, 6, alpha * 0.85, dashed);

      // 腕（推定）とセイバー（実測）
      for (const hand of ["left", "right"] as const) {
        const color = hand === "left" ? colors.left : colors.right;
        line(
          [pose.shoulders[hand], pose.elbows[hand], pose.hands[hand]],
          bodyColor,
          7,
          alpha * 0.9,
          dashed,
        );
        // 推定肘は黄点
        dot(pose.elbows[hand], estimatedColor, 5, alpha);
        // 刃（グロー＋芯）
        line([pose.hands[hand], pose.tips[hand]], color, 10, alpha * 0.3, dashed);
        line(
          [pose.hands[hand], pose.tips[hand]],
          isDark ? "#ffffff" : color,
          3.5,
          alpha,
          dashed,
        );
        dot(pose.hands[hand], color, 5.5, alpha);
      }

      // 頭（実測）と向きの目印
      const headScreen = toScreen(pose.head);
      const headRadius = Math.max(10, 0.11 * scale);
      ctx.fillStyle = theme.palette.background.paper;
      ctx.strokeStyle = bodyColor;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.5;
      ctx.setLineDash(dashed ? [5, 4] : []);
      ctx.beginPath();
      ctx.arc(headScreen.x, headScreen.y, headRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      const yawRad = (pose.headYawDeg * Math.PI) / 180;
      const facing =
        view === "back"
          ? {
              x: pose.head.x + Math.sin(yawRad) * 0.16,
              y: pose.head.y,
              z: pose.head.z + Math.cos(yawRad) * 0.16,
            }
          : {
              x: pose.head.x,
              y: pose.head.y,
              z: pose.head.z + 0.22,
            };
      line([pose.head, facing], bodyColor, 3, alpha, dashed);
    };

    // 横姿のみ: 振り角度ガイド線（手位置起点、終端に角度）
    const drawSwingGuides = (
      frames: readonly ResampledFrame[],
      feetBase: { x: number; z: number },
      hand: FormHand,
      stats: SwingAngleStats | null,
      guideRange: TimeRange | null | undefined,
      alpha: number,
      dashed: boolean,
    ) => {
      if (!stats || view !== "side") return;
      const originTime =
        guideRange && frames.length > 0
          ? Math.min(
              Math.max(Math.min(time, guideRange.end), frames[0].time),
              frames[frames.length - 1].time,
            )
          : time;
      const pose = poseAt(frames, feetBase, originTime);
      if (!pose) return;
      const handPos = pose.hands[hand];
      const color = hand === "left" ? colors.left : colors.right;
      const guideAngles: Array<number | null> =
        guideMode === "median"
          ? [stats.upMedianDeg, stats.downMedianDeg]
          : stats.maxDeg === stats.minDeg
            ? [stats.maxDeg]
            : [stats.maxDeg, stats.minDeg];
      for (const deg of guideAngles) {
        if (deg === null) continue;
        const rad = (deg * Math.PI) / 180;
        const end: Vector3 = {
          x: handPos.x,
          y: handPos.y + Math.sin(rad) * 1.35,
          z: handPos.z + Math.cos(rad) * 1.35,
        };
        line([handPos, end], color, 2, alpha * 0.75, dashed);
        const label = formatSwingAngle(deg);
        ctx.font = "600 11px sans-serif";
        const labelWidth = ctx.measureText(label).width;
        const endScreen = toScreen(end);
        const labelX = Math.min(
          Math.max(endScreen.x + Math.cos(rad) * 14, labelWidth / 2 + 4),
          width - labelWidth / 2 - 4,
        );
        const labelY = Math.min(
          Math.max(endScreen.y - Math.sin(rad) * 14, 12),
          height - 6,
        );
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = theme.palette.background.paper;
        ctx.fillRect(labelX - labelWidth / 2 - 3, labelY - 11, labelWidth + 6, 15);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.fillText(label, labelX, labelY);
        ctx.textAlign = "left";
        ctx.globalAlpha = 1;
      }
    };

    if (swingGuides) {
      const guideFor = (player: "A" | "B", hand: "left" | "right") =>
        swingGuides.find(
          (guide) => guide.player === player && guide.hand === hand,
        )?.stats ?? null;
      drawSwingGuides(framesB, feetBaseB, "left", guideFor("B", "left"), guideRangeB, 0.55, true);
      drawSwingGuides(framesB, feetBaseB, "right", guideFor("B", "right"), guideRangeB, 0.55, true);
      drawSwingGuides(framesA, feetBaseA, "left", guideFor("A", "left"), guideRangeA, 1, false);
      drawSwingGuides(framesA, feetBaseA, "right", guideFor("A", "right"), guideRangeA, 1, false);
    }

    // B（半透明・破線）を先に、A（実線）を上に描く
    drawHumanoid(framesB, feetBaseB, 0.55, true);
    drawHumanoid(framesA, feetBaseA, 1, false);

    // 回転支点（推定）は黄×
    if (pivots) {
      const drawPivot = (pivot: Vector3 | null, alpha: number) => {
        if (!pivot) return;
        const point = toScreen(pivot);
        const s = 8;
        ctx.strokeStyle = estimatedColor;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(point.x - s, point.y - s);
        ctx.lineTo(point.x + s, point.y + s);
        ctx.moveTo(point.x + s, point.y - s);
        ctx.lineTo(point.x - s, point.y + s);
        ctx.stroke();
        ctx.globalAlpha = 1;
      };
      drawPivot(pivots.B.left, 0.6);
      drawPivot(pivots.B.right, 0.6);
      drawPivot(pivots.A.left, 1);
      drawPivot(pivots.A.right, 1);
    }

    const noDataCandidates: Array<string | null> = [
      noDataA ? t("replay.compare.noDataA") : null,
      noDataB ? t("replay.compare.noDataB") : null,
    ];
    const noDataLabels = noDataCandidates.filter(
      (label): label is string => label !== null,
    );
    noDataLabels.forEach((label, index) => {
      ctx.font = "600 13px sans-serif";
      const y = 22 + index * 20;
      const textWidth = ctx.measureText(label).width;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = theme.palette.background.paper;
      ctx.fillRect(6, y - 14, textWidth + 12, 19);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = theme.palette.divider;
      ctx.lineWidth = 1;
      ctx.strokeRect(6, y - 14, textWidth + 12, 19);
      ctx.fillStyle = theme.palette.text.secondary;
      ctx.fillText(label, 12, y);
    });
  }, [
    framesA,
    framesB,
    notes,
    feetBaseA,
    feetBaseB,
    time,
    view,
    guideMode,
    guideRangeA,
    guideRangeB,
    pivots,
    swingGuides,
    isDark,
    theme,
    size,
    noDataA,
    noDataB,
    t,
  ]);

  return (
    <Box
      ref={containerRef}
      sx={{
        width: "100%",
        aspectRatio: { xs: "4 / 3", lg: "auto" },
        flex: { lg: 1 },
        minHeight: { lg: 240 },
        maxHeight: { xs: 520, lg: "none" },
        border: `1px solid ${theme.palette.divider}`,
        bgcolor: "background.paper",
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={ariaLabel}
        data-testid="saber-canvas"
        data-view={view}
        data-guide-mode={swingGuides ? guideMode : ""}
        data-swing-angles={
          swingGuides
            ? swingGuides
                .map((guide) => {
                  const key = `${guide.player}${guide.hand === "left" ? "L" : "R"}`;
                  if (!guide.stats) return `${key}:none`;
                  if (guideMode === "median") {
                    const up =
                      guide.stats.upMedianDeg === null
                        ? "none"
                        : formatSwingAngle(guide.stats.upMedianDeg);
                    const down =
                      guide.stats.downMedianDeg === null
                        ? "none"
                        : formatSwingAngle(guide.stats.downMedianDeg);
                    return up === "none" && down === "none"
                      ? `${key}:none`
                      : `${key}:${up}/${down}`;
                  }
                  return `${key}:${formatSwingAngle(guide.stats.maxDeg)}/${formatSwingAngle(guide.stats.minDeg)}`;
                })
                .join(" ")
            : ""
        }
        data-pivots={
          pivots
            ? (["A", "B"] as const)
                .flatMap((player) =>
                  (["left", "right"] as const).map((hand) => {
                    const pivot = pivots[player][hand];
                    const key = `${player}${hand === "left" ? "L" : "R"}`;
                    return pivot
                      ? `${key}:${pivot.x.toFixed(2)},${pivot.y.toFixed(2)},${pivot.z.toFixed(2)}`
                      : `${key}:none`;
                  }),
                )
                .join(" ")
            : ""
        }
        data-no-data={`${noDataA ? "A" : ""}${noDataB ? "B" : ""}`}
        style={{ display: "block", width: "100%", height: "100%" }}
      />
    </Box>
  );
};
