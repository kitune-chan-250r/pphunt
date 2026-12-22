import { describe, expect, it } from "vitest";
import type { Frame, NoteEvent, Pose, ReplayData } from "./datReplay";
import {
  MAX_RESAMPLE_SAMPLES,
  computeMetrics,
  estimateNoteScore,
  resampleFrames,
  saberTipPosition,
} from "./replayAnalysis";

const identityPose = (x: number, y: number, z: number): Pose => ({
  position: { x, y, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
});

/** X 軸まわりに angle ラジアン回転した手ポーズ（刃は +Z 方向）。 */
const rotatedPose = (
  x: number,
  y: number,
  z: number,
  angle: number,
): Pose => ({
  position: { x, y, z },
  rotation: { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) },
});

interface FrameOptions {
  time: number;
  head?: Pose;
  leftHand?: Pose;
  rightHand?: Pose;
}

const makeFrame = (options: FrameOptions): Frame => ({
  time: options.time,
  fps: 90,
  head: options.head ?? identityPose(0, 1.6, 0),
  leftHand: options.leftHand ?? identityPose(-0.3, 1.2, 0.2),
  rightHand: options.rightHand ?? identityPose(0.3, 1.2, 0.2),
});

const makeNote = (overrides: Partial<NoteEvent> = {}): NoteEvent => ({
  noteTime: 5.0,
  lineLayer: 0,
  lineIndex: 1,
  colorType: 0,
  cutDirection: 8,
  gameplayType: 0,
  scoringType: 1,
  cutDirAngleOffset: 0,
  eventType: "good",
  cutPoint: { x: 0, y: 1, z: 0.5 },
  cutNormal: { x: 0, y: 1, z: 0 },
  saberDirection: { x: 0, y: -1, z: 0 },
  saberType: 0,
  directionOk: true,
  saberSpeed: 30,
  cutAngle: -90,
  cutDistanceToCenter: 0.05,
  cutDirectionDeviation: -3,
  beforeCutRating: 0.9,
  afterCutRating: 1.0,
  eventTime: 5.01,
  unityTimescale: 1,
  timeSyncTimescale: 1,
  timeDeviation: 0.02,
  ...overrides,
});

const makeReplay = (
  frames: Frame[],
  notes: NoteEvent[],
): ReplayData => ({
  metadata: {
    version: "3.1.0",
    levelId: "custom_level_ABC123",
    difficulty: 9,
    characteristic: "Standard",
    environment: "DefaultEnvironment",
    modifiers: [],
    noteSpawnOffset: 0,
    leftHanded: false,
    initialHeight: 1.69,
    roomRotation: 0,
    roomCenter: { x: 0, y: 0, z: 0 },
    failTime: 0,
  },
  frames,
  notes,
});

describe("resampleFrames", () => {
  it("一定 Hz に補間し、手位置を頭基準相対座標にする", () => {
    // 仕様変更: 0.5 秒超のギャップは補間しないため、密なフレームで検証する
    const frames = [0, 0.25, 0.5, 0.75, 1].map((time) =>
      makeFrame({
        time,
        head: identityPose(0.2 * time, 1.6, 0),
        leftHand: identityPose(-0.3 + 0.4 * time, 1.2, 0.2),
      }),
    );
    const resampled = resampleFrames(frames, 2);
    expect(resampled.map((frame) => frame.time)).toEqual([0, 0.5, 1]);
    // 中間時刻: 頭 x=0.1、手 x=-0.1 → 相対 x=-0.2
    expect(resampled[1].head.position.x).toBeCloseTo(0.1);
    expect(resampled[1].leftHand.position.x).toBeCloseTo(-0.2);
    expect(resampled[1].leftHand.position.y).toBeCloseTo(-0.4);
    // 末尾: 頭 x=0.2、手 x=0.1 → 相対 x=-0.1
    expect(resampled[2].leftHand.position.x).toBeCloseTo(-0.1);
  });

  it("回転は正規化 lerp で補間される", () => {
    const frames = [0, 0.25, 0.5, 0.75, 1].map((time) =>
      makeFrame({
        time,
        leftHand: rotatedPose(0, 0, 0, Math.PI * time),
      }),
    );
    const resampled = resampleFrames(frames, 2);
    const mid = resampled[1].leftHand.rotation;
    // 90 度回転のクォータニオン: x=sin(45°), w=cos(45°)
    expect(mid.x).toBeCloseTo(Math.SQRT1_2);
    expect(mid.w).toBeCloseTo(Math.SQRT1_2);
  });

  it("時刻順でない入力・同一時刻を整理する", () => {
    const frames = [
      makeFrame({ time: 1, leftHand: identityPose(1, 0, 0) }),
      makeFrame({ time: 0, leftHand: identityPose(0, 0, 0) }),
      makeFrame({ time: 1, leftHand: identityPose(2, 0, 0) }),
    ];
    const resampled = resampleFrames(frames, 1);
    expect(resampled.map((frame) => frame.time)).toEqual([0, 1]);
    // 同一時刻は最後のフレームが残る（頭 x=0 なので相対 = 絶対）
    expect(resampled[1].leftHand.position.x).toBeCloseTo(2);
  });

  it("空・1 件のフレーム列", () => {
    expect(resampleFrames([])).toEqual([]);
    const single = resampleFrames([makeFrame({ time: 3 })]);
    expect(single).toHaveLength(1);
    expect(single[0].leftHand.position.y).toBeCloseTo(-0.4);
  });
});

describe("saberTipPosition / estimateNoteScore", () => {
  it("先端は手位置 + 回転した +Z 方向 × 刃長", () => {
    const tip = saberTipPosition(identityPose(0.3, 1.2, 0.2));
    expect(tip).toEqual({ x: 0.3, y: 1.2, z: 1.2 });
    // X 軸 90 度回転で +Z は -Y 方向を向く
    const rotated = saberTipPosition(rotatedPose(0, 1, 0, Math.PI / 2));
    expect(rotated.y).toBeCloseTo(0);
    expect(rotated.z).toBeCloseTo(0);
  });

  it("115 点換算: before 70 + after 30 + 中心 15（0.3m で 0 点）", () => {
    const perfect = makeNote({
      beforeCutRating: 1,
      afterCutRating: 1,
      cutDistanceToCenter: 0,
    });
    expect(estimateNoteScore(perfect)).toBeCloseTo(115);
    const centered = makeNote({
      beforeCutRating: 0.5,
      afterCutRating: 0.5,
      cutDistanceToCenter: 0.15,
    });
    expect(estimateNoteScore(centered)).toBeCloseTo(35 + 15 + 7.5);
    const far = makeNote({ cutDistanceToCenter: 0.6 });
    expect(estimateNoteScore(far)).toBeCloseTo(70 * 0.9 + 30);
  });
});

describe("computeMetrics", () => {
  it("精度内訳・タイミング・方向ズレ・ミス数を集計する", () => {
    const replay = makeReplay(
      [makeFrame({ time: 0 }), makeFrame({ time: 10 })],
      [
        makeNote({
          noteTime: 1,
          cutDirection: 1,
          beforeCutRating: 1,
          afterCutRating: 1,
          cutDistanceToCenter: 0,
          cutDirectionDeviation: 2,
          timeDeviation: 0.01,
        }),
        makeNote({
          noteTime: 2,
          cutDirection: 0,
          beforeCutRating: 0.8,
          afterCutRating: 0.6,
          cutDistanceToCenter: 0.3,
          cutDirectionDeviation: -4,
          timeDeviation: 0.03,
        }),
        // ドットノート（方向なし）の偏差は集計から除外される
        makeNote({
          noteTime: 2.5,
          cutDirection: 8,
          eventType: "miss",
          cutDirectionDeviation: 120,
          timeDeviation: null,
        }),
        makeNote({ noteTime: 3, eventType: "miss", timeDeviation: null }),
        makeNote({ noteTime: 4, eventType: "bad", timeDeviation: null }),
      ],
    );
    const metrics = computeMetrics(replay);
    expect(metrics.range).toBeNull();
    expect(metrics.noteCount).toBe(5);
    expect(metrics.goodCount).toBe(2);
    expect(metrics.missCount).toBe(2);
    expect(metrics.badCount).toBe(1);
    expect(metrics.accuracy?.count).toBe(2);
    expect(metrics.accuracy?.beforeRating).toBeCloseTo(0.9);
    expect(metrics.accuracy?.afterRating).toBeCloseTo(0.8);
    expect(metrics.accuracy?.centerDistance).toBeCloseTo(0.15);
    // (115 + (56+18+0)) / 2
    expect(metrics.accuracy?.estimatedScore).toBeCloseTo((115 + 74) / 2);
    expect(metrics.timing?.count).toBe(2);
    expect(metrics.timing?.meanDeviation).toBeCloseTo(0.02);
    expect(metrics.timing?.stdDeviation).toBeCloseTo(0.01);
    expect(metrics.cutDirectionDeviation?.count).toBe(2);
    expect(metrics.cutDirectionDeviation?.meanAbsolute).toBeCloseTo(3);
  });

  it("方向別・色別・配置別の精度を分ける", () => {
    const replay = makeReplay(
      [makeFrame({ time: 0 }), makeFrame({ time: 10 })],
      [
        makeNote({ cutDirection: 1, colorType: 0, lineIndex: 0, lineLayer: 0 }),
        makeNote({ cutDirection: 1, colorType: 1, lineIndex: 3, lineLayer: 2, saberType: 1 }),
        makeNote({ cutDirection: 8, colorType: 0, lineIndex: 0, lineLayer: 0 }),
        // miss は精度集計に入らない
        makeNote({ cutDirection: 8, eventType: "miss" }),
      ],
    );
    const metrics = computeMetrics(replay);
    expect(metrics.byCutDirection.map((group) => [group.cutDirection, group.count])).toEqual([
      [1, 2],
      [8, 1],
    ]);
    expect(metrics.byColor.map((group) => [group.colorType, group.count])).toEqual([
      [0, 2],
      [1, 1],
    ]);
    expect(
      metrics.byPosition.map((group) => [group.lineIndex, group.lineLayer, group.count]),
    ).toEqual([
      [0, 0, 2],
      [3, 2, 1],
    ]);
  });

  it("区間で絞って再計算できる", () => {
    const replay = makeReplay(
      [makeFrame({ time: 0 }), makeFrame({ time: 10 })],
      [
        makeNote({ noteTime: 1, beforeCutRating: 1 }),
        makeNote({ noteTime: 5, beforeCutRating: 0.5 }),
        makeNote({ noteTime: 9, eventType: "miss" }),
      ],
    );
    const metrics = computeMetrics(replay, { start: 4, end: 6 });
    expect(metrics.range).toEqual({ start: 4, end: 6 });
    expect(metrics.noteCount).toBe(1);
    expect(metrics.accuracy?.beforeRating).toBeCloseTo(0.5);
    expect(metrics.missCount).toBe(0);
  });

  it("回転だけの振りでは先端速度 = 角速度 × 刃長、腕振り比率は 0", () => {
    // 左手を固定位置で X 軸まわりに一定角速度 ω=2π rad/s で回す
    const omega = 2 * Math.PI;
    const frames: Frame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({
          time,
          leftHand: rotatedPose(-0.3, 1.2, 0.2, omega * time),
        }),
      );
    }
    const metrics = computeMetrics(makeReplay(frames, []));
    expect(metrics.saberTipSpeed.left?.mean).toBeCloseTo(omega, 1);
    expect(metrics.saberTipSpeed.left?.peak).toBeCloseTo(omega, 1);
    // 右手は静止
    expect(metrics.saberTipSpeed.right?.mean).toBeCloseTo(0);
    expect(metrics.swingRatio.left?.armRatio).toBeCloseTo(0);
    expect(metrics.swingRatio.left?.wristRatio).toBeCloseTo(1);
    expect(metrics.swingRatio.left?.rotationAngleTotal).toBeCloseTo(omega, 1);
  });

  it("平行移動だけの振りでは腕振り比率が 1", () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({
          time,
          leftHand: identityPose(-0.3 + time, 1.2, 0.2),
        }),
      );
    }
    const metrics = computeMetrics(makeReplay(frames, []));
    expect(metrics.swingRatio.left?.armRatio).toBeCloseTo(1);
    expect(metrics.swingRatio.left?.handPathLength).toBeCloseTo(1, 1);
    // 先端速度は移動速度 1 m/s
    expect(metrics.saberTipSpeed.left?.mean).toBeCloseTo(1, 1);
  });

  it("待機位置はノート間の中間時刻の手位置の平均と広がり", () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 480; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({
          time,
          // 左手 x が時刻に比例して動く（頭 x=0 なので相対 = 絶対）
          leftHand: identityPose(time * 0.1, 1.2, 0.2),
        }),
      );
    }
    const notes = [
      makeNote({ noteTime: 1, eventTime: 1, saberType: 0 }),
      makeNote({ noteTime: 2, eventTime: 2, saberType: 0 }),
      makeNote({ noteTime: 3, eventTime: 3, saberType: 0 }),
      // 間隔が空きすぎたノートは待機サンプルにしない
      makeNote({ noteTime: 10, eventTime: 10, saberType: 0 }),
    ];
    const metrics = computeMetrics(makeReplay(frames, notes));
    const standby = metrics.standbyPosition.left;
    expect(standby?.count).toBe(2);
    // 中間時刻 1.5 と 2.5 の手 x = 0.15, 0.25 → 平均 0.2、広がり 0.05
    expect(standby?.mean.x).toBeCloseTo(0.2);
    expect(standby?.mean.y).toBeCloseTo(-0.4);
    expect(standby?.spread).toBeCloseTo(0.05);
    // 右手ノートが無いので null
    expect(metrics.standbyPosition.right).toBeNull();
  });

  it("リセット速度は切断後の窓の先端速度平均", () => {
    const omega = 2 * Math.PI;
    const frames: Frame[] = [];
    for (let i = 0; i <= 240; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({
          time,
          leftHand: rotatedPose(-0.3, 1.2, 0.2, omega * time),
        }),
      );
    }
    const notes = [
      makeNote({ noteTime: 1, eventTime: 1, saberType: 0 }),
      makeNote({ noteTime: 1.5, eventTime: 1.5, saberType: 0 }),
    ];
    const metrics = computeMetrics(makeReplay(frames, notes));
    expect(metrics.resetSpeed.left?.count).toBe(2);
    expect(metrics.resetSpeed.left?.mean).toBeCloseTo(omega, 1);
    expect(metrics.resetSpeed.right).toBeNull();
  });

  it("ノートもフレームも無い場合は null と 0 件", () => {
    const metrics = computeMetrics(makeReplay([], []));
    expect(metrics.noteCount).toBe(0);
    expect(metrics.accuracy).toBeNull();
    expect(metrics.timing).toBeNull();
    expect(metrics.byCutDirection).toEqual([]);
    expect(metrics.saberTipSpeed.left).toBeNull();
    expect(metrics.swingRatio.left).toBeNull();
    expect(metrics.standbyPosition.left).toBeNull();
    expect(metrics.resetSpeed.left).toBeNull();
  });
});

describe("resampleFrames 欠測・上限・異常値", () => {
  it("0.5 秒超のギャップ内にはサンプルを出さず segmentStart を付ける", () => {
    const frames = [0, 0.1, 2.0, 2.1].map((time) => makeFrame({ time }));
    const resampled = resampleFrames(frames, 10);
    const times = resampled.map((frame) => frame.time);
    expect(times).toContain(0);
    expect(times).toContain(0.1);
    expect(times).toContain(2.0);
    expect(times).toContain(2.1);
    expect(times.some((time) => time > 0.1 && time < 2.0)).toBe(false);
    const afterGap = resampled.find((frame) => frame.time === 2.0);
    expect(afterGap?.segmentStart).toBe(true);
    expect(resampled[0].segmentStart).toBe(true);
  });

  it("時刻異常値・NaN フレームでメモリ枯渇せず除外される", () => {
    const frames = [
      makeFrame({ time: 0 }),
      makeFrame({ time: 0.1 }),
      makeFrame({ time: 1e12 }),
      makeFrame({ time: Number.NaN }),
      makeFrame({
        time: 0.2,
        leftHand: identityPose(Number.NaN, 0, 0),
      }),
    ];
    const resampled = resampleFrames(frames, 120);
    expect(resampled.length).toBeLessThan(100);
    expect(
      resampled.every((frame) => Number.isFinite(frame.leftHand.position.x)),
    ).toBe(true);
  });

  it("サンプル数が上限を超える場合は実効 Hz を下げる", () => {
    // 全長 7200 秒・hz 10 億でも、上限から実効 Hz が
    // MAX_RESAMPLE_SAMPLES / 7200 ≈ 139Hz に下がるため爆発しない。
    // （ギャップで区切られた短いセグメントだけなので生成数も少ない）
    const frames = [0, 0.1, 7199.9, 7200].map((time) => makeFrame({ time }));
    const resampled = resampleFrames(frames, 1_000_000_000);
    expect(resampled.length).toBeLessThan(1000);
    expect(resampled.length).toBeLessThanOrEqual(MAX_RESAMPLE_SAMPLES);
    const spacing = resampled[1].time - resampled[0].time;
    expect(spacing).toBeGreaterThan(7200 / MAX_RESAMPLE_SAMPLES / 2);
  });
});

describe("computeMetrics 異常値・タイミング対象・ロール", () => {
  it("タイミング偏差は good + bad のみ（miss の 0・bomb を混ぜない）", () => {
    const replay = makeReplay(
      [makeFrame({ time: 0 }), makeFrame({ time: 0.1 })],
      [
        makeNote({ noteTime: 1, eventType: "good", timeDeviation: 0.02 }),
        makeNote({ noteTime: 2, eventType: "bad", timeDeviation: -0.01 }),
        makeNote({ noteTime: 3, eventType: "miss", timeDeviation: 0 }),
        makeNote({ noteTime: 4, eventType: "bomb", timeDeviation: 0 }),
        makeNote({
          noteTime: 5,
          eventType: "good",
          timeDeviation: Number.NaN,
        }),
      ],
    );
    const metrics = computeMetrics(replay);
    expect(metrics.timing?.count).toBe(2);
    expect(metrics.timing?.meanDeviation).toBeCloseTo(0.005);
  });

  it("NaN を含むノートがあっても指標が NaN にならない", () => {
    const replay = makeReplay(
      [makeFrame({ time: 0 }), makeFrame({ time: 0.1 })],
      [
        makeNote({ noteTime: 1 }),
        makeNote({
          noteTime: 2,
          beforeCutRating: Number.NaN,
          cutDirection: 1,
          cutDirectionDeviation: Number.POSITIVE_INFINITY,
        }),
      ],
    );
    const metrics = computeMetrics(replay);
    expect(metrics.accuracy?.count).toBe(1);
    expect(Number.isFinite(metrics.accuracy?.estimatedScore)).toBe(true);
    expect(metrics.cutDirectionDeviation).toBeNull();
  });

  it("estimateNoteScore は 0–115 にクランプし非有限値を 0 扱いする", () => {
    expect(
      estimateNoteScore(
        makeNote({
          beforeCutRating: 2,
          afterCutRating: 2,
          cutDistanceToCenter: 0,
        }),
      ),
    ).toBe(115);
    expect(
      estimateNoteScore(
        makeNote({
          beforeCutRating: Number.NaN,
          afterCutRating: Number.POSITIVE_INFINITY,
          cutDistanceToCenter: Number.NaN,
        }),
      ),
    ).toBe(0);
  });

  /** Z 軸（刃軸）まわりのロール回転ポーズ。刃方向 +Z は変わらない。 */
  const rollPose = (x: number, angle: number): Pose => ({
    position: { x, y: 1.2, z: 0.2 },
    rotation: {
      x: 0,
      y: 0,
      z: Math.sin(angle / 2),
      w: Math.cos(angle / 2),
    },
  });

  it("刃軸ロールは手首弧に数えず rollAngleTotal に分離される", () => {
    const omega = 2 * Math.PI;
    const frames: Frame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({ time, leftHand: rollPose(-0.3, omega * time) }),
      );
    }
    const metrics = computeMetrics(makeReplay(frames, []));
    // 刃方向は不変なので bladeAngleTotal ≈ 0、先端速度も ≈ 0
    expect(metrics.swingRatio.left?.bladeAngleTotal).toBeCloseTo(0, 5);
    expect(metrics.swingRatio.left?.rotationAngleTotal).toBeCloseTo(0, 5);
    expect(metrics.swingRatio.left?.rollAngleTotal).toBeCloseTo(omega, 1);
    expect(metrics.saberTipSpeed.left?.mean).toBeCloseTo(0, 5);
  });

  it("平行移動＋ロールでは腕振り比率が 1 になる", () => {
    const omega = 2 * Math.PI;
    const frames: Frame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 120;
      frames.push(
        makeFrame({
          time,
          leftHand: rollPose(-0.3 + time, omega * time),
        }),
      );
    }
    const metrics = computeMetrics(makeReplay(frames, []));
    expect(metrics.swingRatio.left?.armRatio).toBeCloseTo(1, 5);
    expect(metrics.swingRatio.left?.handPathLength).toBeCloseTo(1, 1);
  });

  it("待機位置は miss を区間端点に使わない", () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 480; i += 1) {
      frames.push(makeFrame({ time: i / 120 }));
    }
    const notes = [
      makeNote({ noteTime: 1, eventTime: 1, saberType: 0 }),
      makeNote({
        noteTime: 1.5,
        eventTime: 1.657,
        saberType: 0,
        eventType: "miss",
      }),
      makeNote({ noteTime: 2, eventTime: 2, saberType: 0 }),
    ];
    const metrics = computeMetrics(makeReplay(frames, notes));
    // good 同士の区間 1 件のみ（miss を挟んだ 2 区間にはならない）
    expect(metrics.standbyPosition.left?.count).toBe(1);
  });

  it("大規模ケース（5 分・90Hz・ノート 1500 件）が妥当な時間で終わる", () => {
    const frames: Frame[] = [];
    const frameCount = 5 * 60 * 90;
    for (let i = 0; i <= frameCount; i += 1) {
      const time = i / 90;
      frames.push(
        makeFrame({
          time,
          leftHand: rotatedPose(-0.3, 1.2, 0.2, Math.sin(time * 4)),
          rightHand: rotatedPose(0.3, 1.2, 0.2, Math.cos(time * 4)),
        }),
      );
    }
    const notes: NoteEvent[] = [];
    for (let i = 0; i < 1500; i += 1) {
      const time = 1 + i * 0.19;
      notes.push(
        makeNote({
          noteTime: time,
          eventTime: time,
          saberType: i % 2,
          colorType: i % 2,
        }),
      );
    }
    const started = performance.now();
    const metrics = computeMetrics(makeReplay(frames, notes));
    const elapsedMs = performance.now() - started;
    expect(metrics.noteCount).toBe(1500);
    expect(metrics.resetSpeed.left?.count).toBeGreaterThan(0);
    expect(metrics.resetSpeed.right?.count).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(8000);
  }, 20_000);
});
