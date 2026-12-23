import { describe, expect, it } from "vitest";
import type { NoteEvent, Pose, Quaternion } from "./datReplay";
import type { ResampledFrame } from "./replayAnalysis";
import {
  bladeAngleDeg,
  computeSwingAngleRange,
  firstNoteEventTimeInRange,
  formatSwingAngle,
  swingGuideRange,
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
    // 振り上げ側 {10, 80} の中央値は 45、振り下げ側 {-60} の中央値は -60
    expect(stats?.upMedianDeg).toBeCloseTo(45);
    expect(stats?.downMedianDeg).toBeCloseTo(-60);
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

  it("振り上げ/振り下げ中央値は偶数サンプルで中間2値の平均", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 3 },
      3,
    );
    // 振り上げ側 {10, 80, 120} の中央値は 80、振り下げ側 {-60} は -60
    expect(stats?.upMedianDeg).toBeCloseTo(80);
    expect(stats?.downMedianDeg).toBeCloseTo(-60);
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

  it("±180°の不連続をまたぐ後方集中分布でも上下中央値は後方付近になる", () => {
    // {170, 175, -175, -170} を全体で1つの中央値にすると真逆の 0° になる。
    // 振り上げ側 {170, 175} と振り下げ側 {-175, -170} に分ければ
    // どちらも後方付近を指す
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
    expect(stats?.upMedianDeg).toBeCloseTo(172.5);
    expect(stats?.downMedianDeg).toBeCloseTo(-172.5);
  });

  it("±180°またぎの奇数サンプルでも上下中央値は後方付近になる", () => {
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
    // 振り上げ側 {160, 175, 180} の中央値は 175、
    // 振り下げ側 {-175, -160} の中央値は -167.5
    expect(stats?.upMedianDeg).toBeCloseTo(175);
    expect(stats?.downMedianDeg).toBeCloseTo(-167.5);
  });

  it("振り上げ/振り下げ中央値は外れ値に引っ張られない", () => {
    // 振り上げ側のほとんどのサンプルは +60° 前後だが、1回だけ +170° まで振っている
    const outlier = [
      frame(0, 55, 0),
      frame(1, 60, 0),
      frame(2, 65, 0),
      frame(3, 170, 0),
      frame(4, -50, 0),
      frame(5, -55, 0),
      frame(6, -60, 0),
      frame(7, -170, 0),
    ];
    const stats = computeSwingAngleRange(
      outlier,
      "left",
      { start: 0, end: 7 },
      7,
    );
    expect(stats?.maxDeg).toBeCloseTo(170);
    expect(stats?.minDeg).toBeCloseTo(-170);
    // 中央値は短時間の +170° には引っ張られず、長時間いた +60° 付近になる
    expect(stats?.upMedianDeg).toBeCloseTo(62.5);
    expect(stats?.downMedianDeg).toBeCloseTo(-57.5);
  });

  it("片側サンプルが無ければその側の中央値は null", () => {
    const upOnly = [frame(0, 30, 0), frame(1, 60, 0), frame(2, 90, 0)];
    const upStats = computeSwingAngleRange(
      upOnly,
      "left",
      { start: 0, end: 2 },
      2,
    );
    expect(upStats?.upMedianDeg).toBeCloseTo(60);
    expect(upStats?.downMedianDeg).toBeNull();

    const downOnly = [frame(0, -30, 0), frame(1, -60, 0)];
    const downStats = computeSwingAngleRange(
      downOnly,
      "left",
      { start: 0, end: 1 },
      1,
    );
    expect(downStats?.upMedianDeg).toBeNull();
    expect(downStats?.downMedianDeg).toBeCloseTo(-45);
  });

  it("角度ちょうど0°のサンプルはどちらの側にも含めない", () => {
    const stats = computeSwingAngleRange(
      [frame(0, 0, 0), frame(1, 60, 0), frame(2, -60, 0)],
      "left",
      { start: 0, end: 2 },
      2,
    );
    expect(stats?.upMedianDeg).toBeCloseTo(60);
    expect(stats?.downMedianDeg).toBeCloseTo(-60);
    expect(stats?.sampleCount).toBe(3);
  });

  it("不連続をまたがない分布では側ごとの中央値になる", () => {
    const stats = computeSwingAngleRange(
      frames,
      "left",
      { start: 0, end: 4 },
      4,
    );
    // 振り上げ側 {10, 30, 80, 120} の中央値は 55、振り下げ側 {-60} は -60
    expect(stats?.upMedianDeg).toBeCloseTo(55);
    expect(stats?.downMedianDeg).toBeCloseTo(-60);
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

describe("firstNoteEventTimeInRange / swingGuideRange", () => {
  const note = (
    eventTime: number,
    noteTime = eventTime,
    eventType: NoteEvent["eventType"] = "good",
  ): NoteEvent => ({ eventTime, noteTime, eventType }) as NoteEvent;
  const notes = [note(1.01, 1), note(1.51, 1.5), note(2.01, 2), note(5.01, 5)];

  it("区間内の最初のノート判定時刻を返す", () => {
    expect(firstNoteEventTimeInRange(notes, { start: 0, end: 12 })).toBeCloseTo(1.01);
    // 区間を選択し直したら、その区間内の最初のノートが基準になる
    expect(firstNoteEventTimeInRange(notes, { start: 1.2, end: 12 })).toBeCloseTo(1.51);
    expect(firstNoteEventTimeInRange(notes, { start: 3, end: 12 })).toBeCloseTo(5.01);
  });

  it("区間内にノートが無ければ null", () => {
    expect(firstNoteEventTimeInRange(notes, { start: 2.5, end: 4 })).toBeNull();
    expect(firstNoteEventTimeInRange([], { start: 0, end: 12 })).toBeNull();
    expect(swingGuideRange(notes, { start: 2.5, end: 4 })).toBeNull();
  });

  it("集計区間は最初のノート判定時刻から始まる", () => {
    expect(swingGuideRange(notes, { start: 0, end: 12 })).toEqual({
      start: 1.01,
      end: 12,
    });
    expect(swingGuideRange(notes, { start: 1.2, end: 12 })).toEqual({
      start: 1.51,
      end: 12,
    });
  });

  it("ボムと種別不明は最初のノートとして扱わない", () => {
    // ボム・unknown が先行しても、最初の good/bad/miss が基準になる
    const bombFirst = [
      note(0.51, 0.5, "bomb"),
      note(0.81, 0.8, "unknown"),
      note(1.51, 1.5, "miss"),
      note(2.01, 2, "bad"),
    ];
    expect(
      firstNoteEventTimeInRange(bombFirst, { start: 0, end: 12 }),
    ).toBeCloseTo(1.51);
    expect(swingGuideRange(bombFirst, { start: 0, end: 12 })).toEqual({
      start: 1.51,
      end: 12,
    });
    // ボム・unknown しか無ければガイド線は表示しない
    expect(
      firstNoteEventTimeInRange(
        [note(0.51, 0.5, "bomb"), note(0.81, 0.8, "unknown")],
        { start: 0, end: 12 },
      ),
    ).toBeNull();
  });

  it("eventTime が非有限なら noteTime で代用する", () => {
    const broken = [note(NaN, 3), note(4.01, 4)];
    expect(firstNoteEventTimeInRange(broken, { start: 0, end: 12 })).toBeCloseTo(3);
  });

  it("1ノーツ目より前の再生時点では集計されず、イントロの振りも入らない", () => {
    // イントロ（0〜1秒）で大きく振り、1ノーツ目（1.01秒）以降は小さく振る
    const introFrames = [
      frame(0, 170, 0),
      frame(0.5, -170, 0),
      frame(1.5, 60, 0),
      frame(2, -60, 0),
    ];
    const guideRange = swingGuideRange(notes, { start: 0, end: 12 });
    if (!guideRange) throw new Error("guideRange is null");
    // 1ノーツ目を斬る前は表示されない
    expect(
      computeSwingAngleRange(introFrames, "left", guideRange, 1.0),
    ).toBeNull();
    // 斬った後は、イントロの ±170° を含まない限界になる
    const stats = computeSwingAngleRange(introFrames, "left", guideRange, 2);
    expect(stats?.maxDeg).toBeCloseTo(60);
    expect(stats?.minDeg).toBeCloseTo(-60);
    expect(stats?.upMedianDeg).toBeCloseTo(60);
    expect(stats?.downMedianDeg).toBeCloseTo(-60);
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
