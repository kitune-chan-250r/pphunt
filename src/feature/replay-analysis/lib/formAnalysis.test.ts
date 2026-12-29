import { describe, expect, it } from "vitest";
import type { Frame, NoteEvent, ReplayData, Vector3 } from "./datReplay";
import {
  approachingNotes,
  circularMedianDeg,
  computeFormMetrics,
  estimateHumanoidPose,
  estimatePivotAt,
  estimatePlanePivot,
  headYawDeg,
  solveTwoBoneIk,
  symmetricEigen3,
  zeroPhaseLowPass,
} from "./formAnalysis";
import { resampleFrames } from "./replayAnalysis";

const identity = { x: 0, y: 0, z: 0, w: 1 };
const yawQuat = (deg: number) => {
  const half = (deg * Math.PI) / 360;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
};

const makeFrame = (
  time: number,
  overrides: Partial<Frame> = {},
): Frame => ({
  time,
  fps: 90,
  head: { position: { x: 0, y: 1.6, z: -0.1 }, rotation: identity },
  leftHand: { position: { x: -0.3, y: 1.43, z: 0.1 }, rotation: identity },
  rightHand: { position: { x: 0.31, y: 1.43, z: 0.1 }, rotation: identity },
  ...overrides,
});

const makeNote = (
  noteTime: number,
  colorType: number,
  overrides: Partial<NoteEvent> = {},
): NoteEvent => ({
  noteTime,
  lineLayer: 1,
  lineIndex: colorType === 0 ? 1 : 2,
  colorType,
  cutDirection: 1,
  gameplayType: 0,
  scoringType: 1,
  cutDirAngleOffset: 0,
  eventType: "good",
  cutPoint: { x: 0, y: 1.2, z: 1.2 },
  cutNormal: { x: 0, y: 1, z: 0 },
  saberDirection: { x: 0, y: -1, z: 0 },
  saberType: colorType,
  directionOk: true,
  saberSpeed: 30,
  cutAngle: -90,
  cutDistanceToCenter: 0.04,
  cutDirectionDeviation: 0,
  beforeCutRating: 1,
  afterCutRating: 1,
  eventTime: noteTime - 0.017,
  unityTimescale: 1,
  timeSyncTimescale: 1,
  timeDeviation: 0.017,
  ...overrides,
});

const makeReplay = (frames: Frame[], notes: NoteEvent[]): ReplayData => ({
  metadata: {
    version: "3.1.0",
    levelId: "custom_level_TEST",
    difficulty: 9,
    characteristic: "Standard",
    environment: "DefaultEnvironment",
    modifiers: [],
    noteSpawnOffset: 0,
    leftHanded: false,
    initialHeight: 1.7,
    roomRotation: 0,
    roomCenter: { x: 0, y: 0, z: 0 },
    failTime: 0,
  },
  frames,
  notes,
});

describe("circularMedianDeg", () => {
  it("±180° の不連続をまたいでも後方を指す", () => {
    expect(circularMedianDeg([170, 175, -175, -170])).toBeCloseTo(180, 0);
  });
  it("空配列は null", () => {
    expect(circularMedianDeg([])).toBeNull();
  });
});

describe("zeroPhaseLowPass", () => {
  it("定数列はそのまま、高周波ノイズは減衰する", () => {
    const constant = zeroPhaseLowPass(new Array(200).fill(3));
    expect(constant[100]).toBeCloseTo(3, 6);
    const noisy = Array.from({ length: 240 }, (_, i) =>
      i % 2 === 0 ? 1 : -1,
    );
    const smoothed = zeroPhaseLowPass(noisy);
    expect(Math.abs(smoothed[120])).toBeLessThan(0.2);
  });
});

describe("headYawDeg", () => {
  it("左肩が前になる向きは正", () => {
    expect(headYawDeg(yawQuat(7))).toBeCloseTo(7, 5);
    expect(headYawDeg(yawQuat(-10))).toBeCloseTo(-10, 5);
    expect(headYawDeg(identity)).toBeCloseTo(0, 5);
  });
});

describe("solveTwoBoneIk", () => {
  it("既知の肩-手距離から肘角度を復元する", () => {
    // 肩-手 0.39m、上腕0.30・前腕+手0.42 → 余弦定理で約62°
    const solved = solveTwoBoneIk(
      { x: 0, y: 1.3, z: 0 },
      { x: 0, y: 1.3 - 0.39, z: 0 },
      0.3,
      0.42,
      { x: -0.35, y: -1, z: -0.45 },
    );
    expect(solved.distance).toBeCloseTo(0.39, 6);
    expect(solved.angleDeg).toBeGreaterThan(58);
    expect(solved.angleDeg).toBeLessThan(66);
    // 肘は肩から上腕長、手から前腕長
    const dist = (a: Vector3, b: Vector3) =>
      Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    expect(dist(solved.joint, { x: 0, y: 1.3, z: 0 })).toBeCloseTo(0.3, 5);
    expect(dist(solved.joint, { x: 0, y: 0.91, z: 0 })).toBeCloseTo(0.42, 5);
  });
});

describe("estimatePlanePivot", () => {
  it("矢状面: 既知中心まわりの回転を復元する", () => {
    const positions: Vector3[] = [];
    const velocities: Vector3[] = [];
    const omegas: Vector3[] = [];
    const cz = 0.1;
    const cy = 1.0;
    for (let i = 0; i < 50; i += 1) {
      const theta = i * 0.04;
      positions.push({
        x: 0.3,
        y: cy + 0.4 * Math.cos(theta),
        z: cz + 0.4 * Math.sin(theta),
      });
      velocities.push({
        x: 0,
        y: -5 * 0.4 * Math.sin(theta),
        z: 5 * 0.4 * Math.cos(theta),
      });
      omegas.push({ x: 5, y: 0, z: 0 });
    }
    const pivot = estimatePlanePivot(positions, velocities, omegas, "sagittal");
    expect(pivot).not.toBeNull();
    expect(pivot?.z).toBeCloseTo(cz, 6);
    expect(pivot?.y).toBeCloseTo(cy, 6);
  });

  it("正面: 既知中心まわりの回転を復元する", () => {
    const positions: Vector3[] = [];
    const velocities: Vector3[] = [];
    const omegas: Vector3[] = [];
    const cx = -0.05;
    const cy = 1.35;
    const omega = -6;
    for (let i = 0; i < 50; i += 1) {
      const theta = i * 0.05;
      const rx = 0.35 * Math.cos(theta);
      const ry = 0.35 * Math.sin(theta);
      positions.push({ x: cx + rx, y: cy + ry, z: 0.1 });
      // v = ω × r (ω = z軸)
      velocities.push({ x: -omega * ry, y: omega * rx, z: 0 });
      omegas.push({ x: 0, y: 0, z: omega });
    }
    const pivot = estimatePlanePivot(positions, velocities, omegas, "frontal");
    expect(pivot?.x).toBeCloseTo(cx, 6);
    expect(pivot?.y).toBeCloseTo(cy, 6);
  });

  it("角速度が小さい場合は推定しない", () => {
    const positions = Array.from({ length: 20 }, () => ({
      x: 0.3,
      y: 1.2,
      z: 0.1,
    }));
    const velocities = positions.map(() => ({ x: 0, y: 0, z: 0 }));
    const omegas = positions.map(() => ({ x: 0.1, y: 0, z: 0.1 }));
    expect(
      estimatePlanePivot(positions, velocities, omegas, "sagittal"),
    ).toBeNull();
    expect(
      estimatePlanePivot(positions, velocities, omegas, "frontal"),
    ).toBeNull();
  });
});

describe("symmetricEigen3", () => {
  it("対角行列の固有値を降順に返す", () => {
    const eigen = symmetricEigen3([
      [1, 0, 0],
      [0, 4, 0],
      [0, 0, 0.25],
    ]);
    expect(eigen.values[0]).toBeCloseTo(4, 8);
    expect(eigen.values[1]).toBeCloseTo(1, 8);
    expect(Math.abs(eigen.vectors[0].y)).toBeCloseTo(1, 8);
  });

  it("斜め方向に伸びた分布の主軸を復元する", () => {
    // 主軸方向 (0.37, 0.72, 0.52) 正規化、分散比 10:1:0.1
    const axis = { x: 0.37, y: 0.72, z: 0.52 };
    const len = Math.hypot(axis.x, axis.y, axis.z);
    const u = [axis.x / len, axis.y / len, axis.z / len];
    const matrix = [0, 1, 2].map((r) =>
      [0, 1, 2].map(
        (c) => 10 * u[r] * u[c] + (r === c ? 0.1 : 0),
      ),
    );
    const eigen = symmetricEigen3(matrix);
    expect(Math.abs(eigen.vectors[0].x)).toBeCloseTo(Math.abs(u[0]), 5);
    expect(Math.abs(eigen.vectors[0].y)).toBeCloseTo(Math.abs(u[1]), 5);
    expect(Math.abs(eigen.vectors[0].z)).toBeCloseTo(Math.abs(u[2]), 5);
  });
});

describe("estimateHumanoidPose", () => {
  it("頭・手は実測ワールド座標、肩・肘・脚は推定で床に足が付く", () => {
    const frames = resampleFrames([makeFrame(0), makeFrame(0.1)]);
    const pose = estimateHumanoidPose(frames[0], { x: 0, z: -0.1 });
    expect(pose.head).toEqual({ x: 0, y: 1.6, z: -0.1 });
    expect(pose.hands.left.x).toBeCloseTo(-0.3, 6);
    expect(pose.hands.right.x).toBeCloseTo(0.31, 6);
    // 肩は頭から ±0.21m・0.30m 下
    expect(pose.shoulders.left.x).toBeCloseTo(-0.21, 6);
    expect(pose.shoulders.left.y).toBeCloseTo(1.3, 6);
    expect(pose.feet.left.y).toBe(0);
    expect(pose.feet.right.y).toBe(0);
    expect(pose.pelvis.y).toBeCloseTo(0.98, 6);
    // 刃は identity 回転で前方 +Z
    expect(pose.tips.left.z).toBeCloseTo(1.1, 6);
  });
});

describe("computeFormMetrics", () => {
  it("静止した構えから手間隔・肩幅比・手の高さ・刃の倒れを復元する", () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 240; i += 1) {
      frames.push(
        makeFrame(i / 60, {
          head: {
            position: { x: 0, y: 1.64, z: -0.02 },
            rotation: yawQuat(7),
          },
          leftHand: {
            position: { x: -0.305, y: 1.47, z: 0.1 },
            rotation: identity,
          },
          rightHand: {
            position: { x: 0.305, y: 1.47, z: 0.1 },
            rotation: identity,
          },
        }),
      );
    }
    const notes: NoteEvent[] = [];
    for (let i = 0; i < 20; i += 1) {
      notes.push(makeNote(0.5 + i * 0.18, i % 2));
    }
    const metrics = computeFormMetrics(makeReplay(frames, notes));
    expect(metrics.headYawDeg).toBeCloseTo(7, 0);
    expect(metrics.handSeparationCm).toBeCloseTo(61, 0);
    expect(metrics.handSeparationShoulderRatio).toBeCloseTo(1.45, 1);
    // 手は頭中心より 17cm 下、肩ライン（頭-30cm）より 13cm 上
    expect(metrics.hands.left.standbyHandHeightFromHeadCm).toBeCloseTo(-17, 0);
    expect(
      metrics.hands.left.standbyHandHeightFromShoulderCm,
    ).toBeCloseTo(13, 0);
    // identity 回転の刃は前方水平: 垂直から 90°、前へ +90°
    expect(metrics.hands.left.bladeTiltFromVerticalDeg).toBeCloseTo(90, 0);
    expect(metrics.hands.left.bladeForwardTiltDeg).toBeCloseTo(90, 0);
    expect(metrics.centerErrorCm).toBeCloseTo(4, 5);
    expect(metrics.earlyCutMs).toBeCloseTo(17, 5);
    expect(metrics.headZCm).toBeCloseTo(-2, 0);
  });

  it("区間指定でその区間だけ集計する", () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 600; i += 1) {
      const time = i / 60;
      frames.push(
        makeFrame(time, {
          head: {
            position: { x: 0, y: 1.6, z: 0 },
            rotation: yawQuat(time < 5 ? 0 : 20),
          },
        }),
      );
    }
    const metrics = computeFormMetrics(makeReplay(frames, []), {
      start: 6,
      end: 9,
    });
    expect(metrics.headYawDeg).toBeCloseTo(20, 0);
  });

  it("待機サンプルが10未満なら待機時指標は代用せず null になる", () => {
    // 両手が常に 2m/s で移動し続けるため待機サンプルはほぼ無い
    const frames: Frame[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const time = i / 60;
      frames.push(
        makeFrame(time, {
          leftHand: {
            position: { x: -0.3 + 2 * time, y: 1.43, z: 0.1 },
            rotation: identity,
          },
          rightHand: {
            position: { x: 0.3 + 2 * time, y: 1.43, z: 0.1 },
            rotation: identity,
          },
        }),
      );
    }
    const notes = [makeNote(0.2, 0), makeNote(1.8, 1)];
    const metrics = computeFormMetrics(makeReplay(frames, notes));
    expect(metrics.standbyCount).toBeLessThan(10);
    expect(metrics.handSeparationCm).toBeNull();
    expect(metrics.handSeparationShoulderRatio).toBeNull();
    expect(metrics.hands.left.standbyHandHeightFromHeadCm).toBeNull();
    expect(metrics.hands.right.bladeTiltFromVerticalDeg).toBeNull();
  });

  it("同手区間から軌道面・切り返し・ピーク平均比を集計する", () => {
    // 手が矢状面（y-z）で等速円運動し、刃方向は固定。
    // 軌道面は矢状面そのもの（傾き約0°）、刃先速度はほぼ一定
    const frames: Frame[] = [];
    for (let i = 0; i <= 240; i += 1) {
      const time = i / 60;
      const theta = 5 * time;
      const y = 1.43 + 0.2 * Math.cos(theta);
      const z = 0.1 + 0.2 * Math.sin(theta);
      frames.push(
        makeFrame(time, {
          leftHand: { position: { x: -0.3, y, z }, rotation: identity },
          rightHand: { position: { x: 0.3, y, z }, rotation: identity },
        }),
      );
    }
    const notes: NoteEvent[] = [];
    for (let i = 0; i < 20; i += 1) {
      notes.push(makeNote(0.5 + i * 0.18, i % 2));
    }
    const metrics = computeFormMetrics(makeReplay(frames, notes));
    expect(metrics.segmentCount).toBeGreaterThan(0);
    expect(metrics.trajectoryPlaneTiltDeg).not.toBeNull();
    expect(metrics.trajectoryPlaneTiltDeg as number).toBeLessThan(10);
    expect(metrics.reversalMinSpeedRatio).not.toBeNull();
    expect(metrics.reversalMinSpeedRatio as number).toBeGreaterThan(0.8);
    expect(metrics.tipSpeedPeakMeanRatio).not.toBeNull();
    expect(metrics.tipSpeedPeakMeanRatio as number).toBeLessThan(1.3);
    // 手首回転が無いので支点は推定できず、除外率は高い
    expect(metrics.pivotExcludedRatio).toBe(1);
  });

  it("空リプレイでも NaN を出さない", () => {
    const metrics = computeFormMetrics(makeReplay([], []));
    expect(metrics.headYawDeg).toBeNull();
    expect(metrics.handSeparationCm).toBeNull();
    expect(metrics.sampleCount).toBe(0);
  });
});

describe("approachingNotes", () => {
  it("0.35秒以内に到達するノートだけを返す", () => {
    const notes = [makeNote(1.0, 0), makeNote(1.2, 1), makeNote(2.0, 0)];
    const result = approachingNotes(notes, 0.9);
    expect(result).toHaveLength(2);
    expect(result[0].secondsUntil).toBeCloseTo(0.1, 6);
  });
});

describe("estimatePivotAt", () => {
  // 手が中心 (y=1.43, z=0.1)・半径0.2m で回り、手首も同じ角速度で回る
  const rotatingFrames = (): Frame[] => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 180; i += 1) {
      const time = i / 60;
      const theta = 5 * time;
      const y = 1.43 + 0.2 * Math.cos(theta);
      const z = 0.1 + 0.2 * Math.sin(theta);
      const rotation = {
        x: Math.sin(theta / 2),
        y: 0,
        z: 0,
        w: Math.cos(theta / 2),
      };
      frames.push(
        makeFrame(time, {
          leftHand: { position: { x: -0.3, y, z }, rotation },
          rightHand: { position: { x: 0.3, y, z }, rotation },
        }),
      );
    }
    return frames;
  };

  it("直近0.3秒窓から矢状面の回転中心を復元する", () => {
    const frames = resampleFrames(rotatingFrames());
    const pivot = estimatePivotAt(
      frames,
      "left",
      "sagittal",
      { start: 0, end: 3 },
      1.5,
    );
    expect(pivot).not.toBeNull();
    expect(pivot?.y).toBeCloseTo(1.43, 1);
    expect(pivot?.z).toBeCloseTo(0.1, 1);
    // 平面外の x は現在の手位置を使う
    expect(pivot?.x).toBeCloseTo(-0.3, 5);
  });

  it("区間開始前と range なしでは表示しない", () => {
    const frames = resampleFrames(rotatingFrames());
    expect(
      estimatePivotAt(frames, "left", "sagittal", { start: 2, end: 3 }, 1.5),
    ).toBeNull();
    expect(estimatePivotAt(frames, "left", "sagittal", null, 1.5)).toBeNull();
  });
});
