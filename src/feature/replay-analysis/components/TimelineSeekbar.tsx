import { useEffect, useMemo, useRef, useState } from "react";
import { Box, useTheme } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { NoteEvent } from "../lib/datReplay";
import type { TimeRange } from "../lib/replayAnalysis";
import { formatTime } from "../lib/formatTime";

export interface TimelineSeekbarProps {
  duration: number;
  time: number;
  range: TimeRange;
  notesA: NoteEvent[];
  notesB: NoteEvent[];
  onSeek: (time: number) => void;
  onRangeChange: (range: TimeRange) => void;
  ariaLabel: string;
  ariaDescription?: string;
}

const HEIGHT = 72;
const HANDLE_HIT_PX = 20;
const MIN_RANGE_SECONDS = 0.25;
const DENSITY_BINS = 240;

/**
 * 区間ハンドルと B 密度線の色。ライトモードでは黄色（#facc15）が
 * ほぼ見えないため濃いアンバーを使い、ダークでは黄色を維持する。
 */
const HANDLE_COLOR = { light: "#b45309", dark: "#facc15" } as const;

type DragMode = "seek" | "start" | "end" | null;

/** 時刻目盛りの間隔（秒）。曲の長さに応じて読みやすい刻みを選ぶ。 */
const tickStepSeconds = (duration: number): number => {
  if (duration <= 60) return 10;
  if (duration <= 180) return 30;
  if (duration <= 420) return 60;
  return 120;
};

/**
 * 曲全体タイムライン。背景にノート密度（A=棒、B=太線、ボム除外）と
 * ミス位置（上段=A、下段=B の赤い目印）、時刻目盛りを描き、
 * クリック/ドラッグで任意時刻へ移動、区間ハンドルのドラッグで
 * 選択区間を変更できる（掴んだ位置のオフセットは保持する）。
 * キーボードでは ←/→ で ±1 秒（Shift で ±5 秒）移動、
 * Alt+←/→ で区間開始、Ctrl+←/→ で区間終了を調整する。
 */
export const TimelineSeekbar = ({
  duration,
  time,
  range,
  notesA,
  notesB,
  onSeek,
  onRangeChange,
  ariaLabel,
  ariaDescription,
}: TimelineSeekbarProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const dragRef = useRef<{ mode: DragMode; grabOffsetSeconds: number }>({
    mode: null,
    grabOffsetSeconds: 0,
  });
  // ポインタハンドラから最新値を読むための参照
  const stateRef = useRef({ duration, range, onSeek, onRangeChange });
  useEffect(() => {
    stateRef.current = { duration, range, onSeek, onRangeChange };
  });

  const density = useMemo(() => {
    const binsA = new Array<number>(DENSITY_BINS).fill(0);
    const binsB = new Array<number>(DENSITY_BINS).fill(0);
    const fill = (notes: NoteEvent[], bins: number[]) => {
      for (const note of notes) {
        if (duration <= 0) break;
        // ボムはノート密度に数えない
        if (note.eventType === "bomb") continue;
        const index = Math.min(
          DENSITY_BINS - 1,
          Math.max(0, Math.floor((note.noteTime / duration) * DENSITY_BINS)),
        );
        bins[index] += 1;
      }
    };
    fill(notesA, binsA);
    fill(notesB, binsB);
    const max = Math.max(1, ...binsA, ...binsB);
    return { binsA, binsB, max };
  }, [notesA, notesB, duration]);

  // ミス位置は再生中の再描画で毎回走査しないよう事前計算する
  const missTimes = useMemo(() => {
    const collect = (notes: NoteEvent[]): number[] =>
      notes
        .filter(
          (note) => note.eventType === "miss" || note.eventType === "bad",
        )
        .map((note) => note.noteTime);
    return { a: collect(notesA), b: collect(notesB) };
  }, [notesA, notesB]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setWidth((current) =>
          current === entry.contentRect.width
            ? current
            : entry.contentRect.width,
        );
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      if (width === 0 || duration <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      // canvas サイズ設定は変化時のみ（ビットマップクリア回避）
      const targetWidth = Math.round(width * dpr);
      const targetHeight = Math.round(HEIGHT * dpr);
      if (canvas.width !== targetWidth) canvas.width = targetWidth;
      if (canvas.height !== targetHeight) canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const xOf = (value: number) => (value / duration) * width;
      const handleColor = isDark ? HANDLE_COLOR.dark : HANDLE_COLOR.light;

      ctx.clearRect(0, 0, width, HEIGHT);
      ctx.fillStyle = theme.palette.background.paper;
      ctx.fillRect(0, 0, width, HEIGHT);

      // ノート密度: A は棒、B は太い折れ線（ライトでも見える濃さ）
      const plotTop = 12;
      const plotBottom = HEIGHT - 18;
      const plotHeight = plotBottom - plotTop;
      const binWidth = width / DENSITY_BINS;
      ctx.fillStyle = theme.palette.text.secondary;
      ctx.globalAlpha = 0.45;
      density.binsA.forEach((count, index) => {
        const barHeight = (count / density.max) * plotHeight;
        ctx.fillRect(
          index * binWidth,
          plotBottom - barHeight,
          Math.max(1, binWidth - 0.5),
          barHeight,
        );
      });
      ctx.globalAlpha = 1;
      ctx.strokeStyle = handleColor;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      density.binsB.forEach((count, index) => {
        const x = (index + 0.5) * binWidth;
        const y = plotBottom - (count / density.max) * plotHeight;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // ミス / バッドカット位置: 上段 A、下段 B
      const missColor = isDark ? "#fb7185" : "#dc2626";
      ctx.fillStyle = missColor;
      for (const missTime of missTimes.a) {
        ctx.fillRect(xOf(missTime) - 1, 1, 2, 8);
      }
      for (const missTime of missTimes.b) {
        ctx.fillRect(xOf(missTime) - 1, plotBottom + 1, 2, 8);
      }

      // 選択区間の外側を暗くする
      ctx.fillStyle = isDark ? "rgba(0,0,0,0.55)" : "rgba(0,0,0,0.18)";
      ctx.fillRect(0, 0, xOf(range.start), HEIGHT);
      ctx.fillRect(xOf(range.end), 0, width - xOf(range.end), HEIGHT);

      // 時刻目盛り
      ctx.fillStyle = theme.palette.text.secondary;
      ctx.strokeStyle = theme.palette.divider;
      ctx.lineWidth = 1;
      ctx.font = "10px sans-serif";
      const step = tickStepSeconds(duration);
      for (let tick = 0; tick <= duration; tick += step) {
        const x = xOf(tick);
        ctx.beginPath();
        ctx.moveTo(x, plotBottom);
        ctx.lineTo(x, plotBottom + 4);
        ctx.stroke();
        const label = formatTime(tick);
        const labelWidth = ctx.measureText(label).width;
        const labelX = Math.min(
          Math.max(x - labelWidth / 2, 0),
          Math.max(width - labelWidth, 0),
        );
        ctx.fillText(label, labelX, HEIGHT - 3);
      }

      // 区間ハンドル（濃い色＋縁取りでライト/ダーク両対応）
      for (const handleTime of [range.start, range.end]) {
        const x = xOf(handleTime);
        ctx.fillStyle = handleColor;
        ctx.fillRect(x - 2, 0, 4, HEIGHT);
        ctx.fillRect(x - 5, HEIGHT / 2 - 12, 10, 24);
        ctx.strokeStyle = theme.palette.background.paper;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - 5, HEIGHT / 2 - 12, 10, 24);
      }

      // 再生位置
      const playheadX = xOf(time);
      ctx.fillStyle = theme.palette.text.primary;
      ctx.fillRect(playheadX - 1, 0, 2, HEIGHT);
    };

    draw();
  }, [density, duration, isDark, missTimes, range, theme, time, width]);

  const timeAtPointer = (clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.min(
      stateRef.current.duration,
      Math.max(0, ratio * stateRef.current.duration),
    );
  };

  const applyDrag = (mode: DragMode, clientX: number) => {
    const { range: current, duration: total } = stateRef.current;
    const pointerTime = timeAtPointer(clientX);
    // ハンドルは掴んだ位置とのオフセットを保ったまま動かす
    const t = pointerTime - dragRef.current.grabOffsetSeconds;
    if (mode === "seek") {
      stateRef.current.onSeek(pointerTime);
    } else if (mode === "start") {
      const start = Math.min(t, current.end - MIN_RANGE_SECONDS);
      stateRef.current.onRangeChange({
        start: Math.max(0, start),
        end: current.end,
      });
    } else if (mode === "end") {
      const end = Math.max(t, current.start + MIN_RANGE_SECONDS);
      stateRef.current.onRangeChange({
        start: current.start,
        end: Math.min(total, end),
      });
    }
  };

  return (
    <Box
      ref={containerRef}
      sx={{
        width: "100%",
        height: HEIGHT,
        border: `1px solid ${theme.palette.divider}`,
        bgcolor: "background.paper",
        touchAction: "none",
        cursor: "pointer",
      }}
      onPointerDown={(event) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect || stateRef.current.duration <= 0) return;
        const xOf = (value: number) =>
          rect.left + (value / stateRef.current.duration) * rect.width;
        const { range: current } = stateRef.current;
        let mode: DragMode = "seek";
        // 両ハンドルが近い場合は近い方を掴む
        const startDistance = Math.abs(event.clientX - xOf(current.start));
        const endDistance = Math.abs(event.clientX - xOf(current.end));
        if (startDistance <= HANDLE_HIT_PX && startDistance <= endDistance) {
          mode = "start";
        } else if (endDistance <= HANDLE_HIT_PX) {
          mode = "end";
        }
        const pointerTime = timeAtPointer(event.clientX);
        dragRef.current = {
          mode,
          grabOffsetSeconds:
            mode === "start"
              ? pointerTime - current.start
              : mode === "end"
                ? pointerTime - current.end
                : 0,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        applyDrag(mode, event.clientX);
      }}
      onPointerMove={(event) => {
        if (dragRef.current.mode) {
          applyDrag(dragRef.current.mode, event.clientX);
        }
      }}
      onPointerUp={() => {
        dragRef.current = { mode: null, grabOffsetSeconds: 0 };
      }}
      onPointerCancel={() => {
        dragRef.current = { mode: null, grabOffsetSeconds: 0 };
      }}
    >
      <canvas
        ref={canvasRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-description={ariaDescription}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={t("replay.compare.seekbarValueText", {
          time: formatTime(time),
          duration: formatTime(duration),
          start: formatTime(range.start),
          end: formatTime(range.end),
        })}
        data-testid="timeline-seekbar"
        style={{ display: "block", width: "100%", height: "100%" }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
            if (event.key === "Home") {
              event.preventDefault();
              onSeek(0);
            } else if (event.key === "End") {
              event.preventDefault();
              onSeek(duration);
            }
            return;
          }
          event.preventDefault();
          const direction = event.key === "ArrowLeft" ? -1 : 1;
          const step = (event.shiftKey ? 5 : 1) * direction;
          if (event.altKey) {
            // 区間開始を調整
            onRangeChange({
              start: Math.min(
                Math.max(0, range.start + step),
                range.end - MIN_RANGE_SECONDS,
              ),
              end: range.end,
            });
          } else if (event.ctrlKey || event.metaKey) {
            // 区間終了を調整
            onRangeChange({
              start: range.start,
              end: Math.max(
                Math.min(duration, range.end + step),
                range.start + MIN_RANGE_SECONDS,
              ),
            });
          } else {
            onSeek(Math.min(duration, Math.max(0, time + step)));
          }
        }}
      />
    </Box>
  );
};
