import { useEffect, useMemo, useRef, useState } from "react";
import { Box, useTheme } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Pose, Quaternion, Vector3 } from "../lib/datReplay";
import { SABER_COLORS } from "./saberColors";
import {
  rotateVector,
  saberTipPosition,
  type ResampledFrame,
  type TimeRange,
} from "../lib/replayAnalysis";
import {
  computeSwingRange,
  formatSwingMeters,
  shouldShowMedianLabel,
  swingPanelLayout,
  type SwingHand,
  type SwingRangeStats,
} from "../lib/swingRange";
import {
  projectPoint,
  VIEW_BOUNDS,
  type SaberView,
} from "../lib/viewProjection";

export interface SaberCanvasProps {
  framesA: ResampledFrame[];
  framesB: ResampledFrame[];
  /** 表示時刻（秒）。 */
  time: number;
  /** 視点（正面/横）。既定は正面。 */
  view?: SaberView;
  /**
   * 選択区間。横視点の上下振り幅バーは、この区間のうち再生時点までに
   * 経過した部分を集計する。未指定ならバーは描かない。
   */
  range?: TimeRange;
  ariaLabel: string;
}

/** 軌跡残像の長さ（秒）。 */
const TRAIL_SECONDS = 0.4;
const TRAIL_STEP_SECONDS = 0.02;
/**
 * ノートレーン中心の目安（間隔 0.6m、中心 ±0.3m / ±0.9m）。
 * 頭 x=0 前提の固定線で、実際の頭の左右移動は反映されない。
 */
const LANE_CENTERS_X = [-0.9, -0.3, 0.3, 0.9] as const;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const lerpVector = (a: Vector3, b: Vector3, t: number): Vector3 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  z: lerp(a.z, b.z, t),
});

/** 回転の正規化 lerp（nlerp）。スロー再生でも滑らかに補間する。 */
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

/**
 * 時刻のフレームを前後フレームの補間（位置 lerp＋回転 nlerp）で作る。
 * フレーム範囲外では最終姿勢で凍結表示せず null を返す
 * （呼び出し側で「データなし」を表示する）。
 */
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
    if (frames[mid].time <= time) {
      low = mid;
    } else {
      high = mid;
    }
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
 * 振り方プレビュー: 頭基準相対座標で両者のセイバー（柄＋刃）と先端軌跡の
 * 残像を重ね描きする。視点は正面（x→右、y→上。左右はプレイヤー視点）と
 * 横（z→右＝前方、y→上）の2つで、投影は表示側のみの変換。
 * 左手=赤・右手=青、A=実線・B=半透明＋破線。
 * フレーム範囲外のプレイヤーは描かず、「データなし」を表示する。
 */
export const SaberCanvas = ({
  framesA,
  framesB,
  time,
  view = "front",
  range,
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

  // 横視点の上下振り幅バー（A左/A右/B左/B右）。
  // 再生中の毎フレーム再集計を避けるため、再生時点は 0.1 秒単位に丸める
  const swingBucket = Math.floor(time * 10) / 10;
  const swingBars = useMemo(() => {
    if (view !== "side" || !range) return null;
    // 丸めた時点が区間開始より前になる場合は実際の再生時点を使う
    // （区間開始直後にサンプルなし表示にならないように）
    const endTime =
      swingBucket < range.start ? Math.min(time, range.end) : swingBucket;
    const statsFor = (
      frames: ResampledFrame[],
      hand: SwingHand,
    ): SwingRangeStats | null =>
      computeSwingRange(frames, hand, range, endTime);
    return [
      { player: "A" as const, hand: "left" as const, stats: statsFor(framesA, "left") },
      { player: "A" as const, hand: "right" as const, stats: statsFor(framesA, "right") },
      { player: "B" as const, hand: "left" as const, stats: statsFor(framesB, "left") },
      { player: "B" as const, hand: "right" as const, stats: statsFor(framesB, "right") },
    ];
    // time は swingBucket（0.1秒単位）経由でのみ追随させる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, range, framesA, framesB, swingBucket]);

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

    const draw = () => {
      const { width, height } = size;
      if (width === 0 || height === 0) return;
      const dpr = window.devicePixelRatio || 1;
      // canvas サイズ設定はビットマップのクリアを伴うため変化時のみ行う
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
      const toScreenUV = (u: number, v: number): { x: number; y: number } => ({
        x: originX + u * scale,
        y: originY - v * scale,
      });

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = theme.palette.background.paper;
      ctx.fillRect(0, 0, width, height);

      // 0.5m グリッドと中心軸
      ctx.lineWidth = 1;
      for (
        let gu = Math.ceil(bounds.uMin * 2) / 2;
        gu <= bounds.uMax;
        gu += 0.5
      ) {
        const { x } = toScreenUV(gu, 0);
        ctx.strokeStyle =
          gu === 0 ? theme.palette.text.secondary : theme.palette.divider;
        ctx.globalAlpha = gu === 0 ? 0.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (
        let gv = Math.ceil(bounds.vMin * 2) / 2;
        gv <= bounds.vMax;
        gv += 0.5
      ) {
        const { y } = toScreenUV(0, gv);
        ctx.strokeStyle =
          gv === 0 ? theme.palette.text.secondary : theme.palette.divider;
        ctx.globalAlpha = gv === 0 ? 0.5 : 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // ノートレーン中心の目安（間隔 0.6m、頭 x=0 前提の固定線）。
      // 左右方向が画面横軸になる正面図でのみ意味を持つため横視点では描かない
      if (view === "front") {
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = theme.palette.text.secondary;
        ctx.globalAlpha = 0.4;
        for (const laneX of LANE_CENTERS_X) {
          const { x } = toScreen({ x: laneX, y: 0, z: 0 });
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      // 頭（原点に固定）
      const headCenter = toScreen({ x: 0, y: 0, z: 0 });
      ctx.strokeStyle = theme.palette.text.secondary;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(headCenter.x, headCenter.y, 0.11 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = theme.palette.text.secondary;
      ctx.beginPath();
      ctx.arc(headCenter.x, headCenter.y, 2, 0, Math.PI * 2);
      ctx.fill();

      const colors = isDark ? SABER_COLORS.dark : SABER_COLORS.light;

      const drawSaber = (
        frames: readonly ResampledFrame[],
        hand: "left" | "right",
        alpha: number,
        dashed: boolean,
      ) => {
        const color = hand === "left" ? colors.left : colors.right;
        const poseOf = (frame: ResampledFrame): Pose =>
          hand === "left" ? frame.leftHand : frame.rightHand;

        // 先端軌跡の残像（古いほど薄く、alpha は二乗カーブ）。
        // フレーム範囲外の時刻は描かない
        const trail: Array<{ x: number; y: number }> = [];
        for (
          let back = TRAIL_SECONDS;
          back >= 0;
          back -= TRAIL_STEP_SECONDS
        ) {
          const frame = frameAt(frames, time - back);
          if (!frame) continue;
          trail.push(toScreen(saberTipPosition(poseOf(frame))));
        }
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash(dashed ? [6, 5] : []);
        for (let i = 1; i < trail.length; i += 1) {
          const ratio = i / trail.length;
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * ratio * ratio * 0.6;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
          ctx.lineTo(trail[i].x, trail[i].y);
          ctx.stroke();
        }

        const frame = frameAt(frames, time);
        if (!frame) {
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          return;
        }
        const pose = poseOf(frame);
        const direction = rotateVector(pose.rotation, { x: 0, y: 0, z: 1 });
        const handPoint = toScreen(pose.position);
        const tipPoint = toScreen(saberTipPosition(pose));
        const gripEnd = toScreen({
          x: pose.position.x - direction.x * 0.14,
          y: pose.position.y - direction.y * 0.14,
          z: pose.position.z - direction.z * 0.14,
        });

        // 柄
        ctx.strokeStyle = theme.palette.text.primary;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(gripEnd.x, gripEnd.y);
        ctx.lineTo(handPoint.x, handPoint.y);
        ctx.stroke();

        // 刃
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(handPoint.x, handPoint.y);
        ctx.lineTo(tipPoint.x, tipPoint.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 手位置
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(handPoint.x, handPoint.y, 3.5, 0, Math.PI * 2);
        ctx.fill();

        // 先端が描画範囲外なら、端にインジケータを出して見失わないようにする
        if (
          tipPoint.x < 0 ||
          tipPoint.x > width ||
          tipPoint.y < 0 ||
          tipPoint.y > height
        ) {
          const edgeX = Math.min(Math.max(tipPoint.x, 8), width - 8);
          const edgeY = Math.min(Math.max(tipPoint.y, 8), height - 8);
          ctx.beginPath();
          ctx.arc(edgeX, edgeY, 5, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      };

      // B（半透明＋破線）を先に、A（実線）を上に描く
      drawSaber(framesB, "left", 0.5, true);
      drawSaber(framesB, "right", 0.5, true);
      drawSaber(framesA, "left", 1, false);
      drawSaber(framesA, "right", 1, false);

      // 横視点のみ: 上下振り幅バー（選択区間の再生時点まで、先端高さの
      // 最大〜最小をバー、中央値を横線で示す。A左/A右/B左/B右の4本）。
      // 後方（画面左）はセイバー描画が薄いため左端に半透明パネルで置く
      // パネル幅は画面幅に応じて縮小する（モバイルでは数値も省略）
      const panelLayout = swingBars ? swingPanelLayout(width) : null;
      if (swingBars && panelLayout) {
        const panelX = 6;
        const panelWidth = panelLayout.panelWidth;
        ctx.globalAlpha = 0.78;
        ctx.fillStyle = theme.palette.background.paper;
        ctx.fillRect(panelX, 6, panelWidth, height - 12);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = theme.palette.divider;
        ctx.lineWidth = 1;
        ctx.strokeRect(panelX, 6, panelWidth, height - 12);
        ctx.fillStyle = theme.palette.text.secondary;
        ctx.font = "600 11px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          t("replay.compare.swingRangeTitle"),
          panelX + panelWidth / 2,
          22,
        );
        const barCenters = panelLayout.barCenterOffsets.map(
          (offset) => panelX + offset,
        );
        const barWidth = 10;
        swingBars.forEach((bar, index) => {
          const centerX = barCenters[index];
          const color = bar.hand === "left" ? colors.left : colors.right;
          const alpha = bar.player === "A" ? 1 : 0.55;
          // 下部のラベル（A左 など）
          ctx.fillStyle = theme.palette.text.secondary;
          ctx.font = "600 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(
            `${bar.player}${bar.hand === "left" ? t("replay.compare.swingRangeLeft") : t("replay.compare.swingRangeRight")}`,
            centerX,
            height - 12,
          );
          if (!bar.stats) return;
          const { max, median, min } = bar.stats;
          const topY = toScreenUV(0, max).y;
          const bottomY = toScreenUV(0, min).y;
          const medianY = toScreenUV(0, median).y;
          // 最大〜最小のバー本体（Bは半透明＋破線の輪郭）
          ctx.globalAlpha = alpha * 0.35;
          ctx.fillStyle = color;
          ctx.fillRect(
            centerX - barWidth / 2,
            topY,
            barWidth,
            Math.max(2, bottomY - topY),
          );
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash(bar.player === "B" ? [4, 3] : []);
          ctx.strokeRect(
            centerX - barWidth / 2,
            topY,
            barWidth,
            Math.max(2, bottomY - topY),
          );
          ctx.setLineDash([]);
          // 中央値の目印線
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(centerX - barWidth / 2 - 4, medianY);
          ctx.lineTo(centerX + barWidth / 2 + 4, medianY);
          ctx.stroke();
          ctx.globalAlpha = 1;
          // 数値（m、頭基準）: 最大はバー上、最小はバー下、中央値は目印線の脇。
          // 狭い画面では省略し、振り幅が小さく重なる場合は中央値のみ省略する
          if (!panelLayout.showValues) return;
          ctx.fillStyle = theme.palette.text.primary;
          ctx.font = "9px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(formatSwingMeters(max), centerX, topY - 4);
          ctx.fillText(formatSwingMeters(min), centerX, bottomY + 11);
          if (!shouldShowMedianLabel(topY, medianY, bottomY)) return;
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = theme.palette.background.paper;
          const medianText = formatSwingMeters(median);
          const medianWidth = ctx.measureText(medianText).width;
          ctx.fillRect(
            centerX - medianWidth / 2 - 1,
            medianY - 10,
            medianWidth + 2,
            11,
          );
          ctx.globalAlpha = 1;
          ctx.fillStyle = theme.palette.text.primary;
          ctx.fillText(medianText, centerX, medianY - 1);
        });
        ctx.textAlign = "left";
      }

      // フレーム範囲外は凍結表示せず「データなし」を明示する
      const noDataCandidates: Array<string | null> = [
        noDataA ? t("replay.compare.noDataA") : null,
        noDataB ? t("replay.compare.noDataB") : null,
      ];
      const noDataLabels = noDataCandidates.filter(
        (label): label is string => label !== null,
      );
      if (noDataLabels.length > 0) {
        ctx.font = "600 13px sans-serif";
        // 上下振り幅バー（横視点）のパネルと重ならないよう右にずらす
        const labelX = panelLayout ? panelLayout.panelWidth + 14 : 6;
        noDataLabels.forEach((label, index) => {
          const y = 22 + index * 20;
          const textWidth = ctx.measureText(label).width;
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = theme.palette.background.paper;
          ctx.fillRect(labelX, y - 14, textWidth + 12, 19);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = theme.palette.divider;
          ctx.lineWidth = 1;
          ctx.strokeRect(labelX, y - 14, textWidth + 12, 19);
          ctx.fillStyle = theme.palette.text.secondary;
          ctx.fillText(label, labelX + 6, y);
        });
      }
    };

    draw();
  }, [
    framesA,
    framesB,
    time,
    view,
    swingBars,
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
        aspectRatio: "4 / 3",
        maxHeight: 520,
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
        data-swing-bars={
          swingBars
            ? swingBars
                .map((bar) =>
                  bar.stats
                    ? `${bar.player}${bar.hand === "left" ? "L" : "R"}:${bar.stats.max.toFixed(2)}/${bar.stats.median.toFixed(2)}/${bar.stats.min.toFixed(2)}`
                    : `${bar.player}${bar.hand === "left" ? "L" : "R"}:none`,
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
