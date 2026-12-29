import type { Vector3 } from "./datReplay";
import type { ResampledFrame, TimeRange } from "./replayAnalysis";
import { bladeAngleDeg, type SwingHand } from "./swingAngle";

/**
 * コントローラー回転の支点（手首の回転中心に相当する点）の推定。
 *
 * 方法: 横視点平面（z: 前方、y: 上）で、手位置と刃方向角度の
 * 直近の動きを剛体の平面運動とみなし、瞬間回転中心を最小二乗で求める。
 * 手位置の速度 v と刃の角速度 ω には
 *   vz = -ω (y - cy),  vy = ω (z - cz)
 * の関係があるため、中心 (cz, cy) は
 *   cz = Σ ω (ω z - vy) / Σ ω²,  cy = Σ ω (vz + ω y) / Σ ω²
 * で閉形式に解ける。x 座標は現在の手位置の x を使う
 * （平面運動モデルでは x 方向の中心は定まらないため）。
 *
 * 限界: 実際の腕の動きは平面運動でも剛体でもないため、これは
 * 「直近の振りがどの点を中心に回って見えるか」の近似である。
 * 腕全体が平行移動している間は中心が遠くへ逃げるため、
 * 角速度が小さい場合や中心が手から遠すぎる場合は推定せず null を返す
 * （もっともらしい誤値を表示しないため）。
 */

/** 推定に使う直近の時間幅（秒）。 */
export const PIVOT_WINDOW_SECONDS = 0.5;
/** これ未満のサンプル数では推定しない。 */
const MIN_SAMPLES = 10;
/** 角速度の RMS がこれ未満（rad/s）では回転が弱く推定しない。 */
const MIN_ANGULAR_SPEED_RMS = 1;
/** 中心が現在の手位置からこれより遠い場合は推定しない（m）。 */
const MAX_PIVOT_DISTANCE_M = 1;
/** フレーム間隔がこれを超える区間は欠測として使わない（秒）。 */
const MAX_SAMPLE_GAP_SECONDS = 0.05;

const handPose = (frame: ResampledFrame, hand: SwingHand) =>
  hand === "left" ? frame.leftHand : frame.rightHand;

/**
 * 再生時点における手位置（頭基準相対）。フレーム範囲外では null。
 * 前後フレームの線形補間で求める。
 */
export const handPositionAt = (
  frames: readonly ResampledFrame[],
  hand: SwingHand,
  time: number,
): Vector3 | null => {
  if (frames.length === 0) return null;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (time < first.time || time > last.time) return null;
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
  const a = handPose(frames[low], hand).position;
  const b = handPose(frames[high], hand).position;
  const span = frames[high].time - frames[low].time;
  if (span <= 0) return { ...a };
  const t = Math.min(1, Math.max(0, (time - frames[low].time) / span));
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
};

/**
 * 回転支点の推定（頭基準相対座標）。推定できない場合は null。
 *
 * range はガイド線の集計区間（区間内の最初のノート判定時刻以降）を
 * 想定し、再生時点がその開始より前では推定しない（1ノーツ目を斬る前は
 * ガイド線と合わせて表示しない）。推定窓は再生時点から遡る
 * PIVOT_WINDOW_SECONDS で、range の開始より前へは遡らない。
 * range が null（区間内にノートが無い）なら推定しない。
 */
export const estimateRotationPivot = (
  frames: readonly ResampledFrame[],
  hand: SwingHand,
  range: TimeRange | null,
  currentTime: number,
): Vector3 | null => {
  if (!range) return null;
  const end = Math.min(currentTime, range.end);
  if (!(end >= range.start)) return null;
  const windowStart = Math.max(range.start, end - PIVOT_WINDOW_SECONDS);

  let sampleCount = 0;
  let sumOmegaSq = 0;
  let sumOmegaCz = 0;
  let sumOmegaCy = 0;
  // 推定窓の開始位置は二分探索で求める（長尺譜面で先頭から走査しない）
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].time <= windowStart) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  for (let i = Math.max(1, low); i < frames.length; i += 1) {
    const prev = frames[i - 1];
    const frame = frames[i];
    // 再生時点より未来のサンプルは推定に含めない
    if (frame.time > end) break;
    if (frame.segmentStart) continue;
    const dt = frame.time - prev.time;
    if (!(dt > 0) || dt > MAX_SAMPLE_GAP_SECONDS) continue;
    const prevPose = handPose(prev, hand);
    const pose = handPose(frame, hand);
    const prevAngle = bladeAngleDeg(prevPose);
    const angle = bladeAngleDeg(pose);
    if (prevAngle === null || angle === null) continue;
    // 角度差は -180〜180 に丸めて ±180° の不連続をまたいでも正しくする
    let deltaDeg = angle - prevAngle;
    if (deltaDeg > 180) deltaDeg -= 360;
    if (deltaDeg < -180) deltaDeg += 360;
    const omega = ((deltaDeg * Math.PI) / 180) / dt;
    const vz = (pose.position.z - prevPose.position.z) / dt;
    const vy = (pose.position.y - prevPose.position.y) / dt;
    // 中点の手位置で評価する
    const z = (pose.position.z + prevPose.position.z) / 2;
    const y = (pose.position.y + prevPose.position.y) / 2;
    if (![omega, vz, vy, z, y].every(Number.isFinite)) continue;
    sampleCount += 1;
    sumOmegaSq += omega * omega;
    sumOmegaCz += omega * (omega * z - vy);
    sumOmegaCy += omega * (vz + omega * y);
  }
  if (sampleCount < MIN_SAMPLES) return null;
  const angularSpeedRms = Math.sqrt(sumOmegaSq / sampleCount);
  if (angularSpeedRms < MIN_ANGULAR_SPEED_RMS) return null;
  const cz = sumOmegaCz / sumOmegaSq;
  const cy = sumOmegaCy / sumOmegaSq;
  const handNow = handPositionAt(frames, hand, end);
  if (!handNow) return null;
  if (Math.hypot(cz - handNow.z, cy - handNow.y) > MAX_PIVOT_DISTANCE_M) {
    return null;
  }
  return { x: handNow.x, y: cy, z: cz };
};

/**
 * プラットフォーム原点基準座標の表示（符号付き、m）。-0.00 にはしない。
 * 例: "(x +0.30, y -0.40, z +0.20) m"
 */
export const formatPlatformCoords = (point: Vector3): string => {
  const format = (value: number): string => {
    const rounded = Math.round(value * 100) / 100;
    const normalized = rounded === 0 ? 0 : rounded;
    return `${normalized >= 0 ? "+" : ""}${normalized.toFixed(2)}`;
  };
  return `(x ${format(point.x)}, y ${format(point.y)}, z ${format(point.z)}) m`;
};
