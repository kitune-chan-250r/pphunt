import { describe, expect, it } from "vitest";
import type { Pose } from "./datReplay";
import type { ResampledFrame } from "./replayAnalysis";
import { computeSwingRange } from "./swingRange";

// 回転 identity なら刃は前方（+z）を向くため、先端高さ = 手位置 y そのまま
const pose = (y: number): Pose => ({
  position: { x: 0, y, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
});

const frame = (
  time: number,
  leftY: number,
  rightY: number,
  segmentStart = false,
): ResampledFrame => ({
  time,
  head: pose(0),
  leftHand: pose(leftY),
  rightHand: pose(rightY),
  segmentStart,
});

describe("computeSwingRange", () => {
  const frames = [
    frame(0, 0.1, -0.1),
    frame(1, 0.5, 0.2),
    frame(2, -0.3, 0.4),
    frame(3, 0.9, 0.0),
    frame(4, 0.2, -0.5),
  ];

  it("区間開始〜再生時点までの最大・中央値・最小を返す", () => {
    // t=0..2 の左手: 0.1, 0.5, -0.3
    expect(computeSwingRange(frames, "left", { start: 0, end: 4 }, 2)).toEqual(
      { max: 0.5, median: 0.1, min: -0.3, sampleCount: 3 },
    );
  });

  it("再生時点より後のサンプルは含まない（区間全体ではない）", () => {
    const early = computeSwingRange(frames, "left", { start: 0, end: 4 }, 1);
    const late = computeSwingRange(frames, "left", { start: 0, end: 4 }, 3);
    expect(early?.max).toBe(0.5);
    expect(late?.max).toBe(0.9);
  });

  it("区間開始より前のサンプルは含まない", () => {
    // t=2..4 の左手: -0.3, 0.9, 0.2
    expect(computeSwingRange(frames, "left", { start: 2, end: 4 }, 4)).toEqual(
      { max: 0.9, median: 0.2, min: -0.3, sampleCount: 3 },
    );
  });

  it("再生時点が区間終了を過ぎたら区間終了で止まる", () => {
    expect(
      computeSwingRange(frames, "right", { start: 0, end: 2 }, 10),
    ).toEqual({ max: 0.4, median: 0.2, min: -0.1, sampleCount: 3 });
  });

  it("偶数サンプルの中央値は中間2値の平均", () => {
    // t=0..3 の左手: 0.1, 0.5, -0.3, 0.9 → 中央値 (0.1+0.5)/2
    const stats = computeSwingRange(frames, "left", { start: 0, end: 4 }, 3);
    expect(stats?.median).toBeCloseTo(0.3);
    expect(stats?.sampleCount).toBe(4);
  });

  it("左右の手で別々に集計する", () => {
    const left = computeSwingRange(frames, "left", { start: 0, end: 4 }, 4);
    const right = computeSwingRange(frames, "right", { start: 0, end: 4 }, 4);
    expect(left?.max).toBe(0.9);
    expect(right?.max).toBe(0.4);
    expect(right?.min).toBe(-0.5);
  });

  it("対象サンプルが無ければ null", () => {
    expect(computeSwingRange([], "left", { start: 0, end: 4 }, 2)).toBeNull();
    // 再生時点が区間開始より前
    expect(
      computeSwingRange(frames, "left", { start: 2, end: 4 }, 1),
    ).toBeNull();
    // 区間内にフレームが無い
    expect(
      computeSwingRange(frames, "left", { start: 1.5, end: 1.9 }, 1.9),
    ).toBeNull();
  });

  it("欠測ギャップ期間はサンプルが無く、ギャップ前後の実サンプルのみ集計する", () => {
    const gapped = [
      frame(0, 0.2, 0),
      frame(1, 0.4, 0),
      // 1〜5 秒は欠測（フレームなし）
      frame(5, -0.6, 0, true),
      frame(6, 0.1, 0),
    ];
    // ギャップ中（t=3）まではギャップ前の2件のみ
    const duringGap = computeSwingRange(gapped, "left", { start: 0, end: 6 }, 3);
    expect(duringGap?.max).toBe(0.4);
    expect(duringGap?.median).toBeCloseTo(0.3);
    expect(duringGap?.min).toBe(0.2);
    expect(duringGap?.sampleCount).toBe(2);
    // ギャップ後は前後合わせて4件
    const afterGap = computeSwingRange(gapped, "left", { start: 0, end: 6 }, 6);
    expect(afterGap?.max).toBe(0.4);
    expect(afterGap?.median).toBeCloseTo(0.15);
    expect(afterGap?.min).toBe(-0.6);
    expect(afterGap?.sampleCount).toBe(4);
  });

  it("非有限値のサンプルは除外する", () => {
    const withNaN = [frame(0, Number.NaN, 0), frame(1, 0.3, 0)];
    expect(
      computeSwingRange(withNaN, "left", { start: 0, end: 1 }, 1),
    ).toEqual({ max: 0.3, median: 0.3, min: 0.3, sampleCount: 1 });
  });
});

import {
  formatSwingMeters,
  shouldShowMedianLabel,
  swingPanelLayout,
} from "./swingRange";

describe("formatSwingMeters", () => {
  it("符号付き小数2桁で表示する", () => {
    expect(formatSwingMeters(0.5)).toBe("+0.50");
    expect(formatSwingMeters(-0.3)).toBe("-0.30");
    expect(formatSwingMeters(0)).toBe("+0.00");
  });

  it("0に丸まる負値は -0.00 にしない", () => {
    expect(formatSwingMeters(-0.004)).toBe("+0.00");
    expect(formatSwingMeters(-0.0001)).toBe("+0.00");
    expect(formatSwingMeters(-0.006)).toBe("-0.01");
  });
});

describe("shouldShowMedianLabel", () => {
  it("上下に間隔があれば中央値数値を描く", () => {
    expect(shouldShowMedianLabel(100, 140, 180)).toBe(true);
  });

  it("振り幅が小さく重なる場合は省略する", () => {
    expect(shouldShowMedianLabel(100, 108, 116)).toBe(false);
    expect(shouldShowMedianLabel(100, 104, 180)).toBe(false);
    expect(shouldShowMedianLabel(100, 176, 180)).toBe(false);
  });
});

describe("swingPanelLayout", () => {
  it("通常幅では数値ありの124pxパネル", () => {
    const layout = swingPanelLayout(800);
    expect(layout.panelWidth).toBe(124);
    expect(layout.showValues).toBe(true);
    expect(layout.barCenterOffsets).toHaveLength(4);
  });

  it("狭い画面では細くして数値を省略する", () => {
    const layout = swingPanelLayout(360);
    expect(layout.panelWidth).toBeLessThan(124);
    expect(layout.showValues).toBe(false);
    expect(layout.barCenterOffsets).toHaveLength(4);
    for (const offset of layout.barCenterOffsets) {
      expect(offset).toBeGreaterThan(0);
      expect(offset).toBeLessThan(layout.panelWidth);
    }
  });
});
