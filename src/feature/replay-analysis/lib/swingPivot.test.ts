import { describe, expect, it } from "vitest";
import type { Pose } from "./datReplay";
import type { ResampledFrame } from "./replayAnalysis";
import {
  estimateRotationPivot,
  formatHeadRelativeCoords,
  handPositionAt,
} from "./swingPivot";

/** 刃方向が角度 deg（前方0°、上向き正）を向く姿勢（位置指定付き）。 */
const poseAt = (
  deg: number,
  position: { x: number; y: number; z: number },
): Pose => {
  const half = (-deg * Math.PI) / 360;
  return {
    position,
    rotation: { x: Math.sin(half), y: 0, z: 0, w: Math.cos(half) },
  };
};

const frame = (
  time: number,
  left: Pose,
  right: Pose = poseAt(0, { x: 0.3, y: 0, z: 0.2 }),
): ResampledFrame => ({
  time,
  head: poseAt(0, { x: 0, y: 0, z: 0 }),
  leftHand: left,
  rightHand: right,
});

/**
 * 支点 center のまわりを半径 radius で回る手。
 * 刃角度 theta に対して手位置は
 * z = cz + radius * sin(theta), y = cy - radius * cos(theta)
 * （theta=0 で支点の真下、振り上げると前方・上方へ回る）。
 */
const rotatingFrames = (
  center: { y: number; z: number },
  radius: number,
  duration = 1,
): ResampledFrame[] => {
  const frames: ResampledFrame[] = [];
  const hz = 120;
  for (let i = 0; i <= duration * hz; i += 1) {
    const time = i / hz;
    // 角度は -60° から +60° へ等速で振る
    const thetaDeg = -60 + (120 * time) / duration;
    const theta = (thetaDeg * Math.PI) / 180;
    frames.push(
      frame(
        time,
        poseAt(thetaDeg, {
          x: -0.3,
          y: center.y - radius * Math.cos(theta),
          z: center.z + radius * Math.sin(theta),
        }),
      ),
    );
  }
  return frames;
};

describe("estimateRotationPivot", () => {
  it("支点のまわりを回る動きから支点を復元する", () => {
    const frames = rotatingFrames({ y: -0.2, z: 0.1 }, 0.25);
    const pivot = estimateRotationPivot(
      frames,
      "left",
      { start: 0, end: 1 },
      1,
    );
    expect(pivot?.z).toBeCloseTo(0.1, 2);
    expect(pivot?.y).toBeCloseTo(-0.2, 2);
    // x は現在の手位置の x
    expect(pivot?.x).toBeCloseTo(-0.3);
  });

  it("手位置を中心に回る場合は支点が手位置になる", () => {
    const frames: ResampledFrame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        frame(
          time,
          poseAt(-60 + 120 * time, { x: -0.3, y: -0.4, z: 0.3 }),
        ),
      );
    }
    const pivot = estimateRotationPivot(
      frames,
      "left",
      { start: 0, end: 1 },
      1,
    );
    expect(pivot?.z).toBeCloseTo(0.3, 2);
    expect(pivot?.y).toBeCloseTo(-0.4, 2);
  });

  it("回転が無く平行移動だけなら推定しない", () => {
    const frames: ResampledFrame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        frame(time, poseAt(30, { x: -0.3, y: -0.4 + time * 0.5, z: 0.3 })),
      );
    }
    expect(
      estimateRotationPivot(frames, "left", { start: 0, end: 1 }, 1),
    ).toBeNull();
  });

  it("区間開始（1ノーツ目）より前の再生時点では推定しない", () => {
    const frames = rotatingFrames({ y: -0.2, z: 0.1 }, 0.25);
    expect(
      estimateRotationPivot(frames, "left", { start: 0.8, end: 1 }, 0.5),
    ).toBeNull();
    expect(estimateRotationPivot(frames, "left", null, 1)).toBeNull();
  });

  it("推定窓は区間開始より前へ遡らない", () => {
    // 区間開始 0.9 秒では窓内のサンプルが足りず推定しない
    const frames = rotatingFrames({ y: -0.2, z: 0.1 }, 0.25);
    expect(
      estimateRotationPivot(frames, "left", { start: 0.99, end: 1 }, 1),
    ).toBeNull();
  });

  it("再生時点より未来のサンプルは推定に含めない", () => {
    const frames = rotatingFrames({ y: -0.2, z: 0.1 }, 0.25, 2);
    // 未来（1秒以降）は全く違う中心のまわりを回る動きに差し替える
    const future = rotatingFrames({ y: 0.5, z: -0.4 }, 0.25, 2).filter(
      (f) => f.time > 1,
    );
    const mixed = [...frames.filter((f) => f.time <= 1), ...future];
    const pivot = estimateRotationPivot(
      mixed,
      "left",
      { start: 0, end: 2 },
      1,
    );
    const pivotTruncated = estimateRotationPivot(
      frames.filter((f) => f.time <= 1),
      "left",
      { start: 0, end: 2 },
      1,
    );
    expect(pivot).toEqual(pivotTruncated);
    expect(pivot?.z).toBeCloseTo(0.1, 2);
    expect(pivot?.y).toBeCloseTo(-0.2, 2);
  });

  it("サンプルが無ければ null", () => {
    expect(estimateRotationPivot([], "left", { start: 0, end: 1 }, 1)).toBeNull();
  });
});

describe("handPositionAt", () => {
  it("前後フレームを補間する", () => {
    const frames = [
      frame(0, poseAt(0, { x: 0, y: 0, z: 0 })),
      frame(1, poseAt(0, { x: 1, y: 2, z: 3 })),
    ];
    expect(handPositionAt(frames, "left", 0.5)).toEqual({
      x: 0.5,
      y: 1,
      z: 1.5,
    });
  });

  it("フレーム範囲外では null", () => {
    const frames = [frame(1, poseAt(0, { x: 0, y: 0, z: 0 }))];
    expect(handPositionAt(frames, "left", 0)).toBeNull();
    expect(handPositionAt(frames, "left", 2)).toBeNull();
    expect(handPositionAt([], "left", 1)).toBeNull();
  });
});

describe("formatHeadRelativeCoords", () => {
  it("符号付きで x/y/z を表示する", () => {
    expect(formatHeadRelativeCoords({ x: 0.3, y: -0.4, z: 0.2 })).toBe(
      "(x +0.30, y -0.40, z +0.20) m",
    );
  });

  it("-0.00 にはならない", () => {
    expect(formatHeadRelativeCoords({ x: -0.001, y: 0, z: -0.004 })).toBe(
      "(x +0.00, y +0.00, z +0.00) m",
    );
  });
});
