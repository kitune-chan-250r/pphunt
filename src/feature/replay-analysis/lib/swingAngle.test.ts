import { describe, expect, it } from "vitest";
import type { Pose, Quaternion } from "./datReplay";
import type { ResampledFrame } from "./replayAnalysis";
import {
  bladeAngleDeg,
  computeSwingAngleRange,
  formatSwingAngle,
} from "./swingAngle";

/**
 * 刃方向が横視点平面で角度 deg（前方0°、上向き正）を向く姿勢。
 * 刃は手ローカル +Z なので、x 軸まわりに -deg 回転させると
 * 刃方向は (0, sin(deg), cos(deg)) になる。
 */
const poseAtAngle = (deg: number): Pose => {
  const half = (-deg * Math.PI) / 360;
  return {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: Math.sin(half), y: 0, z: 0, w: Math.cos(half) },
  };
};

const poseWithRotation = (rotation: Quaternion): Pose => ({
  position: { x: 0, y: 0, z: 0 },
  rotation,
});

const frame = (
  time: number,
  leftDeg: number,
  rightDeg: number,
  segmentStart = false,
): ResampledFrame => ({
  time,
  head: poseAtAngle(0),
  leftHand: poseAtAngle(leftDeg),
  rightHand: poseAtAngle(rightDeg),
  segmentStart,
});

describe("bladeAngleDeg", () => {
  it("前方0°・真上+90°・真下-90°・後方±180°", () => {
    expect(bladeAngleDeg(poseAtAngle(0))).toBeCloseTo(0);
    expect(bladeAngleDeg(poseAtAngle(90))).toBeCloseTo(90);
    expect(bladeAngleDeg(poseAtAngle(-90))).toBeCloseTo(-90);
    expect(Math.abs(bladeAngleDeg(poseAtAngle(180)) ?? 0)).toBeCloseTo(180);
    expect(bladeAngleDeg(poseAtAngle(45))).toBeCloseTo(45);
    expect(bladeAngleDeg(poseAtAngle(-135))).toBeCloseTo(-135);
  });

  it("刃が真横を向く場合は投影が短く null", () => {
    // y 軸まわり 90° 回転で刃は +x（真横）を向く
    const sideways = poseWithRotation({
      x: 0,
      y: Math.SQRT1_2,
      z: 0,
      w: Math.SQRT1_2,
    });
    expect(bladeAngleDeg(sideways)).toBeNull();
  });

  it("非有限な回転は null", () => {
    expect(
      bladeAngleDeg(poseWithRotation({ x: NaN, y: 0, z: 0, w: 1 })),
    ).toBeNull();
  });
});

describe("computeSwingAngleRange", () => {
  const frames = [
    frame(0, 10, -10),
    frame(1, 80, 20),
    frame(2, -60, 40),
    frame(3, 120, 0),
    frame(4, 30, -70),
  ];

  it("区間開始〜再生時点までの最大・最小角度を返す", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 4 },
      2,
    );
    expect(stats?.maxDeg).toBeCloseTo(80);
    // 10, 80, -60 の中央値は 10
    expect(stats?.medianDeg).toBeCloseTo(10);
    expect(stats?.minDeg).toBeCloseTo(-60);
    expect(stats?.sampleCount).toBe(3);
  });

  it("再生時点より後のサンプルは含まない（区間全体ではない）", () => {
    const early = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 4 },
      1,
    );
    const late = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 4 },
      3,
    );
    expect(early?.maxDeg).toBeCloseTo(80);
    expect(late?.maxDeg).toBeCloseTo(120);
  });

  it("区間開始より前のサンプルは含まない", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 2, end: 4 },
      4,
    );
    expect(stats?.maxDeg).toBeCloseTo(120);
    expect(stats?.minDeg).toBeCloseTo(-60);
    expect(stats?.sampleCount).toBe(3);
  });

  it("再生時点が区間終了を過ぎたら区間終了で止まる", () => {
    const stats = computeSwingAngleRange(
      frames,
      "right",
      { start: 0, end: 2 },
      10,
    );
    expect(stats?.maxDeg).toBeCloseTo(40);
    expect(stats?.minDeg).toBeCloseTo(-10);
    expect(stats?.sampleCount).toBe(3);
  });

  it("偶数サンプルの中央値は中間2値の平均", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 3 },
      3,
    );
    // 10, 80, -60, 120 → 中央値は (10+80)/2=45
    expect(stats?.medianDeg).toBeCloseTo(45);
  });

  it("左右の手は別々に集計する", () => {
    const left = computeSwingAngleRange(frames, "left", { start: 0, end: 4 }, 4);
    const right = computeSwingAngleRange(
      frames,
      "right",
      { start: 0, end: 4 },
      4,
    );
    expect(left?.maxDeg).toBeCloseTo(120);
    expect(right?.maxDeg).toBeCloseTo(40);
    expect(right?.minDeg).toBeCloseTo(-70);
  });

  it("対象サンプルが無ければ null", () => {
    expect(
      computeSwingAngleRange(frames, "left", { start: 0, end: 4 }, -1),
    ).toBeNull();
    expect(
      computeSwingAngleRange([], "left", { start: 0, end: 4 }, 4),
    ).toBeNull();
    expect(
      computeSwingAngleRange(frames, "left", { start: 10, end: 12 }, 12),
    ).toBeNull();
  });

  it("欠測ギャップ期間はサンプルが無いため自然に除外される", () => {
    const gapped = [
      frame(0, 30, 0),
      // 1〜3 秒はギャップ（フレーム自体が無い）
      frame(3, -45, 0, true),
      frame(4, 60, 0),
    ];
    const stats = computeSwingAngleRange(
      gapped,
      "left",
      { start: 0, end: 4 },
      4,
    );
    expect(stats?.maxDeg).toBeCloseTo(60);
    expect(stats?.minDeg).toBeCloseTo(-45);
    expect(stats?.sampleCount).toBe(3);
  });

  it("±180°付近でも実際に達した方向をそのまま返す", () => {
    const backward = [frame(0, 170, 0), frame(1, -170, 0), frame(2, 90, 0)];
    const stats = computeSwingAngleRange(
      backward,
      "left",
      { start: 0, end: 2 },
      2,
    );
    expect(stats?.maxDeg).toBeCloseTo(170);
    expect(stats?.minDeg).toBeCloseTo(-170);
  });

  it("±180°の不連続をまたぐ後方集中分布では中央値が±180°付近になる", () => {
    // {170, 175, -175, -170} の素直な中央値は真逆の 0° になってしまう
    const backward = [
      frame(0, 170, 0),
      frame(1, 175, 0),
      frame(2, -175, 0),
      frame(3, -170, 0),
    ];
    const stats = computeSwingAngleRange(
      backward,
      "left",
      { start: 0, end: 3 },
      3,
    );
    expect(stats?.maxDeg).toBeCloseTo(175);
    expect(stats?.minDeg).toBeCloseTo(-175);
    expect(Math.abs(stats?.medianDeg ?? 0)).toBeCloseTo(180);
  });

  it("±180°またぎでも奇数サンプルの中央値は後方付近になる", () => {
    const backward = [
      frame(0, 160, 0),
      frame(1, 175, 0),
      frame(2, -175, 0),
      frame(3, -160, 0),
      frame(4, 180, 0),
    ];
    const stats = computeSwingAngleRange(
      backward,
      "left",
      { start: 0, end: 4 },
      4,
    );
    expect(Math.abs(stats?.medianDeg ?? 0)).toBeCloseTo(180);
  });

  it("不連続をまたがない分布では通常の中央値と一致する", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 4 },
      4,
    );
    // -60, 10, 30, 80, 120 の中央値は 30
    expect(stats?.medianDeg).toBeCloseTo(30);
  });

  it("真横を向いたサンプルは除外する", () => {
    const sidewaysFrame: ResampledFrame = {
      time: 1,
      head: poseAtAngle(0),
      leftHand: poseWithRotation({
        x: 0,
        y: Math.SQRT1_2,
        z: 0,
        w: Math.SQRT1_2,
      }),
      rightHand: poseAtAngle(0),
    };
    const stats = computeSwingAngleRange(
      [frame(0, 30, 0), sidewaysFrame, frame(2, -30, 0)],
      "left",
      { start: 0, end: 2 },
      2,
    );
    expect(stats?.maxDeg).toBeCloseTo(30);
    expect(stats?.minDeg).toBeCloseTo(-30);
    expect(stats?.sampleCount).toBe(2);
  });
});

describe("formatSwingAngle", () => {
  it("符号付き整数で表示する", () => {
    expect(formatSwingAngle(120.4)).toBe("+120°");
    expect(formatSwingAngle(-80.6)).toBe("-81°");
    expect(formatSwingAngle(0)).toBe("+0°");
  });

  it("-0° にはならない", () => {
    expect(formatSwingAngle(-0.4)).toBe("+0°");
  });
});
