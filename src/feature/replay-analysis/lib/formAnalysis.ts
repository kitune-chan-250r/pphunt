/**
 * フォーム分析・人型再生の純関数群。
 *
 * 座標基準はプラットフォーム原点（中心）で、立ち位置のずれも含めた
 * ワールド座標をそのまま使う（原点補正はしない）。レーン中心は
 * x=(lineIndex-1.5)*0.6、判定面は z=0、床は y=0。
 *
 * 頭・手・刃は実測。肩・肘・骨盤・脚は頭位置と手位置からの推定
 * （肩幅 0.42m 仮定、2 ボーン IK）であり、表示側で推定と明示すること。
 *
 * 計算は 120Hz リサンプル後に 15Hz ゼロ位相ローパス（2 次 Butterworth
 * 相当の biquad を往復適用）で平滑化してから速度・角速度を求める。
 * 両者に同一処理を適用する前提。
 */
import type { NoteEvent, Pose, Quaternion, ReplayData, Vector3 } from "./datReplay";
import {
  resampleFrames,
  rotateVector,
  SABER_BLADE_LENGTH_M,
  type ResampledFrame,
  type TimeRange,
} from "./replayAnalysis";

export type FormHand = "left" | "right";
export const FORM_HANDS: readonly FormHand[] = ["left", "right"];

/** 肩幅の仮定（m）。肩関節は頭中心から左右 ±0.21m。 */
export const ASSUMED_SHOULDER_WIDTH_M = 0.42;
const SHOULDER_HALF_M = ASSUMED_SHOULDER_WIDTH_M / 2;
const UPPER_ARM_M = 0.3;
const FOREARM_HAND_M = 0.42;
const THIGH_M = 0.48;
const SHIN_M = 0.48;
const PELVIS_HEIGHT_M = 0.98;
/** レーン中心 x（lineIndex 0–3）。 */
export const LANE_CENTERS_X = [-0.9, -0.3, 0.3, 0.9] as const;
/** レイヤー中心 y（lineLayer 0–2）の目安。 */
export const LAYER_CENTERS_Y = [0.82, 1.37, 1.84] as const;

const add = (a: Vector3, b: Vector3): Vector3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});
const sub = (a: Vector3, b: Vector3): Vector3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});
const scale = (a: Vector3, s: number): Vector3 => ({
  x: a.x * s,
  y: a.y * s,
  z: a.z * s,
});
const dot = (a: Vector3, b: Vector3): number =>
  a.x * b.x + a.y * b.y + a.z * b.z;
const length = (a: Vector3): number => Math.hypot(a.x, a.y, a.z);
const normalize = (a: Vector3): Vector3 => {
  const len = length(a);
  return len > 1e-9 && Number.isFinite(len) ? scale(a, 1 / len) : { x: 0, y: 0, z: 0 };
};
const isFiniteVec = (a: Vector3): boolean =>
  Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);

export const median = (values: readonly number[]): number | null => {
  const usable = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (usable.length === 0) return null;
  const mid = Math.floor(usable.length / 2);
  return usable.length % 2 === 1
    ? usable[mid]
    : (usable[mid - 1] + usable[mid]) / 2;
};

const mean = (values: readonly number[]): number | null => {
  const usable = values.filter(Number.isFinite);
  return usable.length === 0
    ? null
    : usable.reduce((sum, value) => sum + value, 0) / usable.length;
};

/** 角度（度）の円周中央値。±180° の不連続をまたいでも正しく求める。 */
export const circularMedianDeg = (
  values: readonly number[],
): number | null => {
  const usable = values.filter(Number.isFinite);
  if (usable.length === 0) return null;
  const rad = usable.map((value) => (value * Math.PI) / 180);
  const meanAngle = Math.atan2(
    rad.reduce((sum, value) => sum + Math.sin(value), 0),
    rad.reduce((sum, value) => sum + Math.cos(value), 0),
  );
  const meanDeg = (meanAngle * 180) / Math.PI;
  const unwrapped = usable.map((value) => {
    let delta = value - meanDeg;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    return meanDeg + delta;
  });
  const result = median(unwrapped);
  if (result === null) return null;
  let normalized = result;
  while (normalized > 180) normalized -= 360;
  while (normalized <= -180) normalized += 360;
  return normalized;
};

/**
 * 15Hz ゼロ位相ローパス（2 次 Butterworth biquad の往復適用）。
 * scipy の filtfilt 相当の特性を狙う。短い列はそのまま返す。
 */
export const zeroPhaseLowPass = (
  values: readonly number[],
  sampleHz = 120,
  cutoffHz = 15,
): number[] => {
  const n = values.length;
  if (n < 30 || !(sampleHz > 0) || !(cutoffHz > 0)) return [...values];
  const omega = (2 * Math.PI * cutoffHz) / sampleHz;
  const alpha = Math.sin(omega) / Math.SQRT2; // Q = 1/√2
  const cos = Math.cos(omega);
  const b0 = (1 - cos) / 2;
  const b1 = 1 - cos;
  const b2 = (1 - cos) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const run = (input: readonly number[]): number[] => {
    const out = new Array<number>(input.length);
    let x1 = input[0];
    let x2 = input[0];
    let y1 = input[0];
    let y2 = input[0];
    for (let i = 0; i < input.length; i += 1) {
      const x0 = input[i];
      const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
      out[i] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    return out;
  };
  // 端の過渡を減らすため反射パディングして往復させる
  const pad = Math.min(60, n - 1);
  const padded: number[] = [];
  for (let i = pad; i >= 1; i -= 1) padded.push(2 * values[0] - values[i]);
  padded.push(...values);
  for (let i = 1; i <= pad; i += 1) {
    padded.push(2 * values[n - 1] - values[n - 1 - i]);
  }
  const forward = run(padded);
  const backward = run([...forward].reverse()).reverse();
  return backward.slice(pad, pad + n);
};

const smoothSeries = (
  points: readonly Vector3[],
  sampleHz: number,
): Vector3[] => {
  const xs = zeroPhaseLowPass(points.map((p) => p.x), sampleHz);
  const ys = zeroPhaseLowPass(points.map((p) => p.y), sampleHz);
  const zs = zeroPhaseLowPass(points.map((p) => p.z), sampleHz);
  return points.map((_, i) => ({ x: xs[i], y: ys[i], z: zs[i] }));
};

/** 頭の向き（yaw、度）。+ は左肩が前（頭が右を向く方向）。 */
export const headYawDeg = (rotation: Quaternion): number => {
  const forward = rotateVector(rotation, { x: 0, y: 0, z: 1 });
  return (Math.atan2(forward.x, forward.z) * 180) / Math.PI;
};

/** 刃方向（手ローカル +Z のワールド方向、単位ベクトル）。 */
export const bladeDirection = (rotation: Quaternion): Vector3 =>
  normalize(rotateVector(rotation, { x: 0, y: 0, z: 1 }));

const handWorldPose = (frame: ResampledFrame, hand: FormHand): Pose => {
  const relative = hand === "left" ? frame.leftHand : frame.rightHand;
  return {
    position: add(frame.head.position, relative.position),
    rotation: relative.rotation,
  };
};

/** 推定肩関節位置。頭 yaw の右方向へ ±0.21m、頭中心から 0.30m 下、0.02m 後ろ。 */
export const estimateShoulder = (
  headPosition: Vector3,
  yawDeg: number,
  hand: FormHand,
): Vector3 => {
  const yaw = (yawDeg * Math.PI) / 180;
  const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const forward = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
  const side = hand === "left" ? -1 : 1;
  return add(
    add(headPosition, scale(right, SHOULDER_HALF_M * side)),
    add({ x: 0, y: -0.3, z: 0 }, scale(forward, -0.02)),
  );
};

/** 2 ボーン IK で中間関節（肘・膝）を求める。 */
export const solveTwoBoneIk = (
  root: Vector3,
  target: Vector3,
  length1: number,
  length2: number,
  poleDirection: Vector3,
): { joint: Vector3; distance: number; angleDeg: number } => {
  const toTarget = sub(target, root);
  const distance = length(toTarget);
  const clamped = Math.min(
    Math.max(distance, 0.05),
    length1 + length2 - 0.01,
  );
  const direction =
    distance > 1e-9 ? scale(toTarget, 1 / distance) : { x: 0, y: -1, z: 0 };
  const along =
    (length1 * length1 - length2 * length2 + clamped * clamped) /
    (2 * clamped);
  const height = Math.sqrt(Math.max(length1 * length1 - along * along, 0));
  const polePerp = sub(
    poleDirection,
    scale(direction, dot(poleDirection, direction)),
  );
  const poleUnit =
    length(polePerp) > 1e-9
      ? normalize(polePerp)
      : normalize({ x: 0, y: -1, z: 0 });
  const joint = add(
    add(root, scale(direction, along)),
    scale(poleUnit, height),
  );
  const cosAngle = Math.min(
    1,
    Math.max(
      -1,
      (length1 * length1 + length2 * length2 - clamped * clamped) /
        (2 * length1 * length2),
    ),
  );
  return {
    joint,
    distance,
    angleDeg: (Math.acos(cosAngle) * 180) / Math.PI,
  };
};

export interface HumanoidPose {
  time: number;
  /** 実測。 */
  head: Vector3;
  headYawDeg: number;
  /** 実測の手位置（プラットフォーム原点基準）。 */
  hands: Record<FormHand, Vector3>;
  /** 実測の刃先位置。 */
  tips: Record<FormHand, Vector3>;
  bladeDirs: Record<FormHand, Vector3>;
  /** 以下は推定。 */
  shoulders: Record<FormHand, Vector3>;
  elbows: Record<FormHand, Vector3>;
  elbowAnglesDeg: Record<FormHand, number>;
  pelvis: Vector3;
  hips: Record<FormHand, Vector3>;
  knees: Record<FormHand, Vector3>;
  feet: Record<FormHand, Vector3>;
}

/**
 * リサンプル済みフレームから人型ポーズを作る。
 * feetBase は足の固定位置の基準（骨盤 xz の中央値など）。
 * 未指定なら現在の頭 xz を使う。
 */
export const estimateHumanoidPose = (
  frame: ResampledFrame,
  feetBase?: { x: number; z: number },
): HumanoidPose => {
  const yaw = headYawDeg(frame.head.rotation);
  const yawRad = (yaw * Math.PI) / 180;
  const right = { x: Math.cos(yawRad), y: 0, z: -Math.sin(yawRad) };
  const head = frame.head.position;
  const pelvis = { x: head.x, y: PELVIS_HEIGHT_M, z: head.z };
  const base = feetBase ?? { x: head.x, z: head.z };

  const hands = {} as Record<FormHand, Vector3>;
  const tips = {} as Record<FormHand, Vector3>;
  const bladeDirs = {} as Record<FormHand, Vector3>;
  const shoulders = {} as Record<FormHand, Vector3>;
  const elbows = {} as Record<FormHand, Vector3>;
  const elbowAnglesDeg = {} as Record<FormHand, number>;
  const hips = {} as Record<FormHand, Vector3>;
  const knees = {} as Record<FormHand, Vector3>;
  const feet = {} as Record<FormHand, Vector3>;

  for (const hand of FORM_HANDS) {
    const side = hand === "left" ? -1 : 1;
    const pose = handWorldPose(frame, hand);
    hands[hand] = pose.position;
    bladeDirs[hand] = bladeDirection(pose.rotation);
    tips[hand] = add(pose.position, scale(bladeDirs[hand], SABER_BLADE_LENGTH_M));
    shoulders[hand] = estimateShoulder(head, yaw, hand);
    const elbow = solveTwoBoneIk(
      shoulders[hand],
      pose.position,
      UPPER_ARM_M,
      FOREARM_HAND_M,
      { x: 0.35 * side, y: -1, z: -0.45 },
    );
    elbows[hand] = elbow.joint;
    elbowAnglesDeg[hand] = elbow.angleDeg;
    hips[hand] = add(pelvis, scale(right, 0.1 * side));
    feet[hand] = { x: base.x + 0.2 * side, y: 0, z: base.z + 0.05 };
    knees[hand] = solveTwoBoneIk(
      hips[hand],
      feet[hand],
      THIGH_M,
      SHIN_M,
      { x: 0, y: 0, z: 1 },
    ).joint;
  }

  return {
    time: frame.time,
    head,
    headYawDeg: yaw,
    hands,
    tips,
    bladeDirs,
    shoulders,
    elbows,
    elbowAnglesDeg,
    pelvis,
    hips,
    knees,
    feet,
  };
};

/** 足の固定基準（頭 xz の中央値）。立ち位置の目安。 */
export const feetBaseOf = (
  frames: readonly ResampledFrame[],
): { x: number; z: number } => ({
  x: median(frames.map((frame) => frame.head.position.x)) ?? 0,
  z: median(frames.map((frame) => frame.head.position.z)) ?? 0,
});

/** クォータニオン列から角速度ベクトル列（rad/s）を求める。 */
const angularVelocities = (
  rotations: readonly Quaternion[],
  times: readonly number[],
): Vector3[] => {
  const result: Vector3[] = rotations.map(() => ({ x: 0, y: 0, z: 0 }));
  for (let i = 1; i < rotations.length; i += 1) {
    const dt = times[i] - times[i - 1];
    if (!(dt > 0)) continue;
    const a = rotations[i - 1];
    const b = rotations[i];
    // dq = b * conj(a)
    const dq = {
      x: b.w * -a.x + b.x * a.w + b.y * -a.z - b.z * -a.y,
      y: b.w * -a.y - b.x * -a.z + b.y * a.w + b.z * -a.x,
      z: b.w * -a.z + b.x * -a.y - b.y * -a.x + b.z * a.w,
      w: b.w * a.w - b.x * -a.x - b.y * -a.y - b.z * -a.z,
    };
    const vecLength = Math.hypot(dq.x, dq.y, dq.z);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(dq.w)));
    if (vecLength < 1e-9 || angle === 0) continue;
    const sign = dq.w < 0 ? -1 : 1;
    const magnitude = (sign * angle) / dt / vecLength;
    result[i] = { x: dq.x * magnitude, y: dq.y * magnitude, z: dq.z * magnitude };
  }
  if (result.length > 1) result[0] = result[1];
  return result;
};

interface FormSample {
  time: number;
  segmentStart: boolean;
  head: Vector3;
  headYawDeg: number;
  hands: Record<FormHand, Vector3>;
  bladeDirs: Record<FormHand, Vector3>;
  tips: Record<FormHand, Vector3>;
  handVelocities: Record<FormHand, Vector3>;
  tipSpeeds: Record<FormHand, number>;
  omegas: Record<FormHand, Vector3>;
  shoulders: Record<FormHand, Vector3>;
  elbowAnglesDeg: Record<FormHand, number>;
  shoulderHandDistances: Record<FormHand, number>;
}

/** 平滑化済みサンプル列を作る（セグメントごとに平滑化する）。 */
const buildSamples = (frames: readonly ResampledFrame[]): FormSample[] => {
  if (frames.length === 0) return [];
  const hz =
    frames.length > 1
      ? 1 / Math.max(frames[1].time - frames[0].time, 1e-6)
      : 120;
  const sampleHz = Math.min(Math.max(hz, 30), 240);

  // セグメント境界
  const segments: Array<[number, number]> = [];
  let start = 0;
  for (let i = 1; i <= frames.length; i += 1) {
    if (i === frames.length || frames[i].segmentStart) {
      segments.push([start, i]);
      start = i;
    }
  }

  const headRaw = frames.map((frame) => frame.head.position);
  const handRaw: Record<FormHand, Vector3[]> = {
    left: frames.map((frame) => handWorldPose(frame, "left").position),
    right: frames.map((frame) => handWorldPose(frame, "right").position),
  };
  const bladeRaw: Record<FormHand, Vector3[]> = {
    left: frames.map((frame) => bladeDirection(frame.leftHand.rotation)),
    right: frames.map((frame) => bladeDirection(frame.rightHand.rotation)),
  };

  const smoothBySegment = (points: readonly Vector3[]): Vector3[] => {
    const out = points.map((point) => ({ ...point }));
    for (const [from, to] of segments) {
      const smoothed = smoothSeries(points.slice(from, to), sampleHz);
      for (let i = from; i < to; i += 1) out[i] = smoothed[i - from];
    }
    return out;
  };

  const head = smoothBySegment(headRaw);
  const hands: Record<FormHand, Vector3[]> = {
    left: smoothBySegment(handRaw.left),
    right: smoothBySegment(handRaw.right),
  };
  const bladeDirs: Record<FormHand, Vector3[]> = {
    left: smoothBySegment(bladeRaw.left).map(normalize),
    right: smoothBySegment(bladeRaw.right).map(normalize),
  };
  const tips: Record<FormHand, Vector3[]> = {
    left: hands.left.map((pos, i) =>
      add(pos, scale(bladeDirs.left[i], SABER_BLADE_LENGTH_M)),
    ),
    right: hands.right.map((pos, i) =>
      add(pos, scale(bladeDirs.right[i], SABER_BLADE_LENGTH_M)),
    ),
  };

  const velocitiesOf = (points: readonly Vector3[]): Vector3[] =>
    points.map((_, i) => {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dt =
        frames[Math.min(frames.length - 1, i + 1)].time -
        frames[Math.max(0, i - 1)].time;
      if (!(dt > 0) || frames[i].segmentStart) return { x: 0, y: 0, z: 0 };
      return scale(sub(next, prev), 1 / dt);
    });

  const handVelocities: Record<FormHand, Vector3[]> = {
    left: velocitiesOf(hands.left),
    right: velocitiesOf(hands.right),
  };
  const tipVelocities: Record<FormHand, Vector3[]> = {
    left: velocitiesOf(tips.left),
    right: velocitiesOf(tips.right),
  };
  const times = frames.map((frame) => frame.time);
  const omegas: Record<FormHand, Vector3[]> = {
    left: smoothBySegment(
      angularVelocities(
        frames.map((frame) => frame.leftHand.rotation),
        times,
      ),
    ),
    right: smoothBySegment(
      angularVelocities(
        frames.map((frame) => frame.rightHand.rotation),
        times,
      ),
    ),
  };

  return frames.map((frame, i) => {
    const yaw = headYawDeg(frame.head.rotation);
    const shoulders: Record<FormHand, Vector3> = {
      left: estimateShoulder(head[i], yaw, "left"),
      right: estimateShoulder(head[i], yaw, "right"),
    };
    const elbowAnglesDeg = {} as Record<FormHand, number>;
    const shoulderHandDistances = {} as Record<FormHand, number>;
    for (const hand of FORM_HANDS) {
      const solved = solveTwoBoneIk(
        shoulders[hand],
        hands[hand][i],
        UPPER_ARM_M,
        FOREARM_HAND_M,
        { x: hand === "left" ? -0.35 : 0.35, y: -1, z: -0.45 },
      );
      elbowAnglesDeg[hand] = solved.angleDeg;
      shoulderHandDistances[hand] = solved.distance;
    }
    return {
      time: frame.time,
      segmentStart: frame.segmentStart ?? false,
      head: head[i],
      headYawDeg: yaw,
      hands: { left: hands.left[i], right: hands.right[i] },
      bladeDirs: { left: bladeDirs.left[i], right: bladeDirs.right[i] },
      tips: { left: tips.left[i], right: tips.right[i] },
      handVelocities: {
        left: handVelocities.left[i],
        right: handVelocities.right[i],
      },
      tipSpeeds: {
        left: length(tipVelocities.left[i]),
        right: length(tipVelocities.right[i]),
      },
      omegas: { left: omegas.left[i], right: omegas.right[i] },
      shoulders,
      elbowAnglesDeg,
      shoulderHandDistances,
    };
  });
};

export type PivotPlane = "frontal" | "sagittal";

/**
 * 平面ごとの瞬間回転中心の最小二乗推定。
 * frontal（x-y、ωz）/ sagittal（z-y、ωx）。条件が悪ければ null。
 */
export const estimatePlanePivot = (
  positions: readonly Vector3[],
  velocities: readonly Vector3[],
  omegas: readonly Vector3[],
  plane: PivotPlane,
): Vector3 | null => {
  let sampleCount = 0;
  let sumOmegaSq = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i];
    const vel = velocities[i];
    const omega = plane === "frontal" ? omegas[i].z : omegas[i].x;
    if (![omega, vel.x, vel.y, vel.z, pos.x, pos.y, pos.z].every(Number.isFinite)) {
      continue;
    }
    sampleCount += 1;
    sumOmegaSq += omega * omega;
    if (plane === "frontal") {
      // cx = Σω(ωx − vy)/Σω², cy = Σω(vx + ωy)/Σω²
      sumA += omega * (omega * pos.x - vel.y);
      sumB += omega * (vel.x + omega * pos.y);
    } else {
      // cz = Σω(vy + ωz)/Σω², cy = Σω(ωy − vz)/Σω²
      sumA += omega * (vel.y + omega * pos.z);
      sumB += omega * (omega * pos.y - vel.z);
    }
  }
  if (sampleCount < 5 || !(sumOmegaSq > 0)) return null;
  const angularRms = Math.sqrt(sumOmegaSq / sampleCount);
  if (angularRms < 1) return null;
  const a = sumA / sumOmegaSq;
  const b = sumB / sumOmegaSq;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return plane === "frontal"
    ? { x: a, y: b, z: 0 }
    : { x: 0, y: b, z: a };
};

/**
 * 再生時点の回転支点（直近 0.3 秒窓）。range 開始前は表示しない
 * （区間内の最初のノートを斬る前はガイド線と合わせて出さない）。
 * 平面外の座標は現在の手位置を使う。
 */
export const estimatePivotAt = (
  frames: readonly ResampledFrame[],
  hand: FormHand,
  plane: PivotPlane,
  range: TimeRange | null,
  currentTime: number,
): Vector3 | null => {
  if (!range || frames.length === 0) return null;
  const end = Math.min(currentTime, range.end);
  if (!(end >= range.start)) return null;
  const windowStart = Math.max(range.start, end - 0.3);
  const samples = buildSamples(
    frames.filter(
      (frame) => frame.time >= windowStart - 0.05 && frame.time <= end,
    ),
  ).filter((sample) => sample.time >= windowStart && sample.time <= end);
  if (samples.length < 5) return null;
  const pivot = estimatePlanePivot(
    samples.map((sample) => sample.hands[hand]),
    samples.map((sample) => sample.handVelocities[hand]),
    samples.map((sample) => sample.omegas[hand]),
    plane,
  );
  if (!pivot) return null;
  const handNow = samples[samples.length - 1].hands[hand];
  const filled =
    plane === "frontal"
      ? { x: pivot.x, y: pivot.y, z: handNow.z }
      : { x: handNow.x, y: pivot.y, z: pivot.z };
  if (length(sub(filled, handNow)) > 1.2) return null;
  return filled;
};

/** 対称行列 3x3 の固有分解（Jacobi 法）。固有値は降順、ベクトルは対応順。 */
export const symmetricEigen3 = (
  matrix: readonly (readonly number[])[],
): { values: number[]; vectors: Vector3[] } => {
  const a = matrix.map((row) => [...row]);
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep += 1) {
    const off =
      Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-12) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      for (let k = 0; k < 3; k += 1) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k += 1) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k += 1) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return {
    values: order.map((i) => a[i][i]),
    vectors: order.map((i) => ({ x: v[0][i], y: v[1][i], z: v[2][i] })),
  };
};

export interface FormHandMetrics {
  /** 待機時の手の高さ（頭中心比 cm、負 = 頭より下）。 */
  standbyHandHeightFromHeadCm: number | null;
  /** 待機時の手の高さ（肩ライン比 cm、正 = 肩より上）。 */
  standbyHandHeightFromShoulderCm: number | null;
  /** 待機時の手の前後（肩関節比 cm、正 = 肩より前）。 */
  standbyHandForwardFromShoulderCm: number | null;
  /** 待機時の刃の垂直からの倒れ（度）。 */
  bladeTiltFromVerticalDeg: number | null;
  /** 待機時の刃の前後方向成分（度、正 = 前へ倒れる、負 = 後ろへ倒れる）。 */
  bladeForwardTiltDeg: number | null;
  /** 待機時の刃の外側方向成分（度、正 = 体の外側へ倒れる）。 */
  bladeOutwardTiltDeg: number | null;
  /** 推定肘角度（度、小さいほど畳む）。 */
  elbowAngleDeg: number | null;
  /** 推定肩-手距離（cm）。 */
  shoulderHandDistanceCm: number | null;
  /** 正面支点の手に対する内側距離（cm、正 = 体中心側、負 = 手の外側）。 */
  frontalPivotInwardCm: number | null;
  /** 正面支点の高さ（肩ライン比 cm、正 = 肩より上）。 */
  frontalPivotHeightFromShoulderCm: number | null;
  /** 矢状支点の手に対する前後（cm、正 = 手より前、負 = 手より後ろ）。 */
  sagittalPivotForwardCm: number | null;
  /** 矢状支点の手に対する上下（cm、正 = 手より上）。 */
  sagittalPivotUpCm: number | null;
}

export interface FormMetrics {
  /** 集計に使ったサンプル数（区間内）。 */
  sampleCount: number;
  /** 待機サンプル数（両手速度 1m/s 未満）。 */
  standbyCount: number;
  /** 同手ノート区間数（支点・軌道・切り返しの母数）。 */
  segmentCount: number;
  /** 支点推定で除外した区間の割合 0–1（正面・矢状の平均）。 */
  pivotExcludedRatio: number | null;
  /** 体の向き: 頭 yaw 中央値（度、正 = 左肩が前）。 */
  headYawDeg: number | null;
  /** 頭位置 z 中央値（cm、プラットフォーム原点比、正 = 前）。 */
  headZCm: number | null;
  /** 待機時の両手 x 間隔（cm）。 */
  handSeparationCm: number | null;
  /** 手間隔 / 肩幅 0.42m 仮定の倍率。 */
  handSeparationShoulderRatio: number | null;
  /** 待機時の手が肩関節より外側にある距離の平均（cm、両手平均）。 */
  handOutsideShoulderCm: number | null;
  hands: Record<FormHand, FormHandMetrics>;
  /** 軌道面が矢状面（縦振り面）から傾く角度（度）。 */
  trajectoryPlaneTiltDeg: number | null;
  /** 手軌跡 PCA 主軸の絶対成分中央値。 */
  trajectoryMajorAxis: Vector3 | null;
  /** 切り返し最低刃先速度 / 最高速度比の中央値。 */
  reversalMinSpeedRatio: number | null;
  /** 補助: 中心誤差中央値（cm、good ノート）。 */
  centerErrorCm: number | null;
  /** 補助: 早切り中央値（ms、正 = 判定ラインより早い）。 */
  earlyCutMs: number | null;
  /** 補助: 刃先速度ピーク / 平均比の中央値（区間ごと）。 */
  tipSpeedPeakMeanRatio: number | null;
  /** 補助: 頭の移動量（m/分）。 */
  headPathPerMinute: number | null;
  /** 補助: 頭の高さのばらつき（標準偏差 mm）。 */
  headHeightStdMm: number | null;
}

const inRange = (time: number, range: TimeRange | null): boolean =>
  Number.isFinite(time) &&
  (range === null || (time >= range.start && time <= range.end));

/**
 * フォーム指標を選択区間の中央値で計算する（層別なし）。
 * range 未指定なら全体。ノートは noteTime、フレームは time で区間判定。
 */
export const computeFormMetrics = (
  replay: ReplayData,
  range?: TimeRange,
): FormMetrics => {
  const appliedRange = range ?? null;
  const frames = resampleFrames(replay.frames);
  const allSamples = buildSamples(frames);
  const samples = allSamples.filter((sample) =>
    inRange(sample.time, appliedRange),
  );
  const notes = replay.notes.filter((note) =>
    inRange(note.noteTime, appliedRange),
  );

  // 待機姿勢はノート期間内（最初〜最後のノート）で両手が遅い局面。
  // イントロ/アウトロで手を下ろしている局面を構えとして数えない
  const noteTimes = notes.map((note) => note.noteTime).filter(Number.isFinite);
  const notePeriod =
    noteTimes.length > 0
      ? { start: Math.min(...noteTimes), end: Math.max(...noteTimes) }
      : null;
  const notePeriodSamples = notePeriod
    ? samples.filter(
        (sample) =>
          sample.time >= notePeriod.start && sample.time <= notePeriod.end,
      )
    : samples;
  const standby = notePeriodSamples.filter(
    (sample) =>
      length(sample.handVelocities.left) < 1 &&
      length(sample.handVelocities.right) < 1,
  );
  // 待機サンプルが10未満なら代用せず、待機時指標は null（表示は「—」）にする。
  // ノート期間全体の値で代用すると「待機時」の構えとして誤読されるため
  const postureSamples = standby.length >= 10 ? standby : [];

  const handSeparationCm = median(
    postureSamples.map(
      (sample) =>
        (sample.hands.right.x - sample.hands.left.x) * 100,
    ),
  );
  const outsideCm = median(
    postureSamples.flatMap((sample) =>
      FORM_HANDS.map((hand) => {
        const side = hand === "left" ? -1 : 1;
        return (
          (sample.hands[hand].x - sample.shoulders[hand].x) * side * 100
        );
      }),
    ),
  );

  // 同手ノート区間（支点・軌道面・切り返し・ピーク/平均比）
  interface SegmentStats {
    frontalPivot: Vector3 | null;
    sagittalPivot: Vector3 | null;
    handMid: Vector3;
    shoulderY: number;
    planeTiltDeg: number | null;
    majorAxis: Vector3 | null;
    reversalRatio: number | null;
    peakMeanRatio: number | null;
    hand: FormHand;
  }
  const segments: SegmentStats[] = [];
  const sampleIndexAt = (time: number): number => {
    let low = 0;
    let high = allSamples.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (allSamples[mid].time < time) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  for (const hand of FORM_HANDS) {
    const colorType = hand === "left" ? 0 : 1;
    const ownNotes = notes
      .filter(
        (note) =>
          note.colorType === colorType &&
          (note.eventType === "good" ||
            note.eventType === "bad" ||
            note.eventType === "miss"),
      )
      .slice()
      .sort((a, b) => a.noteTime - b.noteTime);
    for (let i = 1; i < ownNotes.length; i += 1) {
      const dt = ownNotes[i].noteTime - ownNotes[i - 1].noteTime;
      if (!(dt >= 0.05 && dt <= 0.6)) continue;
      const from = sampleIndexAt(ownNotes[i - 1].noteTime);
      const to = sampleIndexAt(ownNotes[i].noteTime);
      const slice = allSamples.slice(from, Math.min(to + 1, allSamples.length));
      if (slice.length < 5) continue;
      if (slice.some((sample, index) => index > 0 && sample.segmentStart)) {
        continue;
      }
      const positions = slice.map((sample) => sample.hands[hand]);
      const velocities = slice.map((sample) => sample.handVelocities[hand]);
      const omegas = slice.map((sample) => sample.omegas[hand]);
      const frontalPivot = estimatePlanePivot(
        positions,
        velocities,
        omegas,
        "frontal",
      );
      const sagittalPivot = estimatePlanePivot(
        positions,
        velocities,
        omegas,
        "sagittal",
      );
      const handMid: Vector3 = {
        x: median(positions.map((p) => p.x)) ?? 0,
        y: median(positions.map((p) => p.y)) ?? 0,
        z: median(positions.map((p) => p.z)) ?? 0,
      };
      const validPivot = (
        pivot: Vector3 | null,
        plane: PivotPlane,
      ): Vector3 | null => {
        if (!pivot) return null;
        const filled =
          plane === "frontal"
            ? { x: pivot.x, y: pivot.y, z: handMid.z }
            : { x: handMid.x, y: pivot.y, z: pivot.z };
        return length(sub(filled, handMid)) <= 1.2 ? filled : null;
      };

      // 軌道 PCA
      const centroid = scale(
        positions.reduce((sum, p) => add(sum, p), { x: 0, y: 0, z: 0 }),
        1 / positions.length,
      );
      const covariance = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ];
      for (const pos of positions) {
        const d = sub(pos, centroid);
        const components = [d.x, d.y, d.z];
        for (let r = 0; r < 3; r += 1) {
          for (let c = 0; c < 3; c += 1) {
            covariance[r][c] += components[r] * components[c];
          }
        }
      }
      const eigen = symmetricEigen3(covariance);
      const normal = normalize(eigen.vectors[2]);
      const major = normalize(eigen.vectors[0]);
      const planeTiltDeg =
        eigen.values[0] > 1e-9
          ? (Math.acos(Math.min(1, Math.abs(normal.x))) * 180) / Math.PI
          : null;

      const tipSpeeds = slice.map((sample) => sample.tipSpeeds[hand]);
      const peak = Math.max(...tipSpeeds);
      const midStart = Math.floor(tipSpeeds.length * 0.2);
      const midEnd = Math.max(
        midStart + 1,
        Math.floor(tipSpeeds.length * 0.8),
      );
      const midMin = Math.min(...tipSpeeds.slice(midStart, midEnd));
      const meanSpeed = mean(tipSpeeds);

      segments.push({
        frontalPivot: validPivot(frontalPivot, "frontal"),
        sagittalPivot: validPivot(sagittalPivot, "sagittal"),
        handMid,
        shoulderY:
          median(slice.map((sample) => sample.shoulders[hand].y)) ?? 0,
        planeTiltDeg,
        majorAxis: {
          x: Math.abs(major.x),
          y: Math.abs(major.y),
          z: Math.abs(major.z),
        },
        reversalRatio: peak > 0 ? midMin / peak : null,
        peakMeanRatio:
          meanSpeed !== null && meanSpeed > 0 ? peak / meanSpeed : null,
        hand,
      });
    }
  }

  const pivotExcludedRatio =
    segments.length === 0
      ? null
      : (segments.filter((segment) => segment.frontalPivot === null).length +
          segments.filter((segment) => segment.sagittalPivot === null)
            .length) /
        (segments.length * 2);

  const hands = {} as Record<FormHand, FormHandMetrics>;
  for (const hand of FORM_HANDS) {
    const side = hand === "left" ? -1 : 1;
    const bladeDirMedian: Vector3 = {
      x: median(postureSamples.map((s) => s.bladeDirs[hand].x)) ?? 0,
      y: median(postureSamples.map((s) => s.bladeDirs[hand].y)) ?? 0,
      z: median(postureSamples.map((s) => s.bladeDirs[hand].z)) ?? 0,
    };
    const bladeUnit = normalize(bladeDirMedian);
    const ownSegments = segments.filter((segment) => segment.hand === hand);
    hands[hand] = {
      standbyHandHeightFromHeadCm: median(
        postureSamples.map(
          (s) => (s.hands[hand].y - s.head.y) * 100,
        ),
      ),
      standbyHandHeightFromShoulderCm: median(
        postureSamples.map(
          (s) => (s.hands[hand].y - s.shoulders[hand].y) * 100,
        ),
      ),
      standbyHandForwardFromShoulderCm: median(
        postureSamples.map(
          (s) => (s.hands[hand].z - s.shoulders[hand].z) * 100,
        ),
      ),
      bladeTiltFromVerticalDeg:
        length(bladeDirMedian) > 1e-9
          ? (Math.acos(Math.min(1, Math.max(-1, bladeUnit.y))) * 180) /
            Math.PI
          : null,
      bladeForwardTiltDeg:
        length(bladeDirMedian) > 1e-9
          ? (Math.atan2(bladeUnit.z, bladeUnit.y) * 180) / Math.PI
          : null,
      bladeOutwardTiltDeg:
        length(bladeDirMedian) > 1e-9
          ? (Math.atan2(bladeUnit.x * side, bladeUnit.y) * 180) / Math.PI
          : null,
      elbowAngleDeg: median(
        notePeriodSamples.map((s) => s.elbowAnglesDeg[hand]),
      ),
      shoulderHandDistanceCm: median(
        notePeriodSamples.map((s) => s.shoulderHandDistances[hand] * 100),
      ),
      frontalPivotInwardCm: median(
        ownSegments
          .filter((segment) => segment.frontalPivot !== null)
          .map(
            (segment) =>
              ((segment.frontalPivot as Vector3).x - segment.handMid.x) *
              -side *
              100,
          ),
      ),
      frontalPivotHeightFromShoulderCm: median(
        ownSegments
          .filter((segment) => segment.frontalPivot !== null)
          .map(
            (segment) =>
              ((segment.frontalPivot as Vector3).y - segment.shoulderY) *
              100,
          ),
      ),
      sagittalPivotForwardCm: median(
        ownSegments
          .filter((segment) => segment.sagittalPivot !== null)
          .map(
            (segment) =>
              ((segment.sagittalPivot as Vector3).z - segment.handMid.z) *
              100,
          ),
      ),
      sagittalPivotUpCm: median(
        ownSegments
          .filter((segment) => segment.sagittalPivot !== null)
          .map(
            (segment) =>
              ((segment.sagittalPivot as Vector3).y - segment.handMid.y) *
              100,
          ),
      ),
    };
  }

  const goodNotes = notes.filter((note) => note.eventType === "good");
  const cutNotes = notes.filter(
    (note) => note.eventType === "good" || note.eventType === "bad",
  );
  let headPath = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i].segmentStart) continue;
    headPath += length(sub(samples[i].head, samples[i - 1].head));
  }
  const duration =
    samples.length > 1
      ? samples[samples.length - 1].time - samples[0].time
      : 0;
  const headYMean = mean(samples.map((sample) => sample.head.y));
  const headHeightStdMm =
    headYMean === null || samples.length === 0
      ? null
      : Math.sqrt(
          mean(
            samples.map((sample) => (sample.head.y - headYMean) ** 2),
          ) ?? 0,
        ) * 1000;

  return {
    sampleCount: samples.length,
    standbyCount: standby.length,
    segmentCount: segments.length,
    pivotExcludedRatio,
    headYawDeg: circularMedianDeg(samples.map((sample) => sample.headYawDeg)),
    headZCm: median(samples.map((sample) => sample.head.z * 100)),
    handSeparationCm,
    handSeparationShoulderRatio:
      handSeparationCm === null
        ? null
        : handSeparationCm / (ASSUMED_SHOULDER_WIDTH_M * 100),
    handOutsideShoulderCm: outsideCm,
    hands,
    trajectoryPlaneTiltDeg: median(
      segments
        .map((segment) => segment.planeTiltDeg)
        .filter((value): value is number => value !== null),
    ),
    trajectoryMajorAxis:
      segments.length === 0
        ? null
        : {
            x: median(segments.map((segment) => segment.majorAxis?.x ?? NaN)) ?? 0,
            y: median(segments.map((segment) => segment.majorAxis?.y ?? NaN)) ?? 0,
            z: median(segments.map((segment) => segment.majorAxis?.z ?? NaN)) ?? 0,
          },
    reversalMinSpeedRatio: median(
      segments
        .map((segment) => segment.reversalRatio)
        .filter((value): value is number => value !== null),
    ),
    centerErrorCm: median(
      goodNotes
        .map((note) => Math.abs(note.cutDistanceToCenter) * 100)
        .filter(Number.isFinite),
    ),
    earlyCutMs: median(
      cutNotes
        .map((note) =>
          note.timeDeviation === null ? NaN : note.timeDeviation * 1000,
        )
        .filter(Number.isFinite),
    ),
    tipSpeedPeakMeanRatio: median(
      segments
        .map((segment) => segment.peakMeanRatio)
        .filter((value): value is number => value !== null),
    ),
    headPathPerMinute:
      duration > 0 ? (headPath / duration) * 60 : null,
    headHeightStdMm,
  };
};

/** 接近ノート描画用: noteTime までの残り秒と配置。 */
export interface ApproachingNote {
  lineIndex: number;
  lineLayer: number;
  colorType: number;
  /** noteTime − 現在時刻（秒）。 */
  secondsUntil: number;
}

export const approachingNotes = (
  notes: readonly NoteEvent[],
  time: number,
  windowSeconds = 0.35,
): ApproachingNote[] =>
  notes
    .filter(
      (note) =>
        (note.colorType === 0 || note.colorType === 1) &&
        note.noteTime - time > -0.05 &&
        note.noteTime - time < windowSeconds,
    )
    .map((note) => ({
      lineIndex: note.lineIndex,
      lineLayer: note.lineLayer,
      colorType: note.colorType,
      secondsUntil: note.noteTime - time,
    }));

export { isFiniteVec as isFiniteVector3 };
