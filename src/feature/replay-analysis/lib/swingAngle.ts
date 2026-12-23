import type { Pose } from "./datReplay";
import {
  rotateVector,
  type ResampledFrame,
  type TimeRange,
} from "./replayAnalysis";

/**
 * 横視点の振り角度ガイド線用の集計。
 * 選択区間のうち現在の再生時点までに経過した部分
 * （区間開始〜min(現在時刻, 区間終了)）について、セイバー刃方向が
 * 横視点平面（z: 前方、y: 上）で達した角度の最大・中央値・最小を求める。
 * 再生が進むにつれて対象が広がる「再生時点でどこまで振っていたか」の値。
 *
 * 角度の定義: 水平前方（+z）を 0°、上向きを正とする。
 * +90°=真上、-90°=真下、±180°=後方。
 */
export interface SwingAngleStats {
  /** 最も振り上げた刃方向の角度（度、-180〜180）。 */
  maxDeg: number;
  /** 刃方向角度の中央値（度、-180〜180）。 */
  medianDeg: number;
  /** 最も振り下げた刃方向の角度（度、-180〜180）。 */
  minDeg: number;
  /** 集計に使ったサンプル数。 */
  sampleCount: number;
}

export type SwingHand = "left" | "right";

/**
 * 刃方向の横視点平面への投影が短すぎるサンプルは角度が不安定なため
 * 除外する（刃がほぼ真横を向いている状態）。投影長は単位ベクトルの
 * z・y 成分の大きさで、1 が平面内、0 が真横。
 */
const MIN_PROJECTED_LENGTH = 0.2;

/**
 * 姿勢から刃方向の角度（度）を求める。刃は手ローカルの +Z 方向。
 * 投影が短すぎる場合や非有限値の場合は null。
 */
export const bladeAngleDeg = (pose: Pose): number | null => {
  const { x, y, z, w } = pose.rotation;
  if (![x, y, z, w].every(Number.isFinite)) return null;
  const direction = rotateVector(pose.rotation, { x: 0, y: 0, z: 1 });
  if (!Number.isFinite(direction.y) || !Number.isFinite(direction.z)) {
    return null;
  }
  if (Math.hypot(direction.y, direction.z) < MIN_PROJECTED_LENGTH) {
    return null;
  }
  return (Math.atan2(direction.y, direction.z) * 180) / Math.PI;
};

/**
 * 区間開始〜再生時点までの刃方向角度の最大・中央値・最小を集計する。
 * 対象サンプルが無ければ null。欠測ギャップ内にはリサンプル済み
 * フレームが存在しないため、ギャップ期間は自然に除外される
 * （ギャップ前後の実サンプルは含む）。
 *
 * ±180°（後方）付近では角度が不連続になるが、最大・最小は実際に
 * 達した方向そのものなので、ガイド線の向きとしては正しい
 * （後方上向き +170° と後方下向き -170° はどちらも後方を指す）。
 * 中央値は円周上の値として求める（下記 circularMedianDeg）。
 */
export const computeSwingAngleRange = (
  frames: readonly ResampledFrame[],
  hand: SwingHand,
  range: TimeRange,
  currentTime: number,
): SwingAngleStats | null => {
  const end = Math.min(currentTime, range.end);
  if (!(end >= range.start)) return null;
  // 区間開始位置は二分探索で求める（長尺譜面で先頭から走査しない）
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].time < range.start) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const angles: number[] = [];
  for (let i = low; i < frames.length; i += 1) {
    const frame = frames[i];
    if (frame.time > end) break;
    const pose = hand === "left" ? frame.leftHand : frame.rightHand;
    const angle = bladeAngleDeg(pose);
    if (angle === null) continue;
    angles.push(angle);
  }
  if (angles.length === 0) return null;
  angles.sort((a, b) => a - b);
  return {
    maxDeg: angles[angles.length - 1],
    medianDeg: circularMedianDeg(angles),
    minDeg: angles[0],
    sampleCount: angles.length,
  };
};

/**
 * 円周上の角度の中央値。角度は -180〜180 の値で、±180° の不連続を
 * またぐ分布（例: 後方に集中した {170, 175, -175, -170}）では
 * 素直な中央値が真逆の 0° になってしまう。
 * 最大の空白区間（隣り合うサンプル間の円周上の間隔が最も大きい所）を
 * 切れ目としてアンラップし、その並びで中央値を取って
 * -180〜180 に正規化する。分布が不連続をまたがない場合は
 * 通常の中央値と一致する。
 * 入力は昇順ソート済み・1件以上を前提とする。
 */
const circularMedianDeg = (sortedAngles: readonly number[]): number => {
  const count = sortedAngles.length;
  // 最大の空白区間を探す（末尾→先頭は +360° して円周上で測る）
  let gapStart = count - 1;
  let largestGap = -1;
  for (let i = 0; i < count; i += 1) {
    const current = sortedAngles[i];
    const next =
      i + 1 < count ? sortedAngles[i + 1] : sortedAngles[0] + 360;
    const gap = next - current;
    if (gap > largestGap) {
      largestGap = gap;
      gapStart = i;
    }
  }
  // 空白区間の直後を先頭に並べ替え、切れ目より前の値には +360° する
  const unwrapped: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const index = (gapStart + 1 + i) % count;
    const angle = sortedAngles[index];
    unwrapped.push(index <= gapStart ? angle + 360 : angle);
  }
  const mid = Math.floor(count / 2);
  const median =
    count % 2 === 1
      ? unwrapped[mid]
      : (unwrapped[mid - 1] + unwrapped[mid]) / 2;
  // -180〜180 に正規化する（-180 は 180 に寄せる）
  const normalized = ((((median + 180) % 360) + 360) % 360) - 180;
  return normalized === -180 ? 180 : normalized;
};

/**
 * ガイド線終端の角度表示（符号付き整数、度）。
 * 0 に丸まる値（-0.4 など）は "-0°" とせず "+0°" にする。
 */
export const formatSwingAngle = (deg: number): string => {
  const rounded = Math.round(deg);
  const normalized = rounded === 0 ? 0 : rounded;
  return `${normalized >= 0 ? "+" : ""}${normalized}°`;
};

/**
 * ガイド線の表示モード。
 * - range: 最大角度・最小角度の2本（既定）
 * - median: 中央値の線を主役にし、最大・最小は薄く併記する
 */
export type SwingGuideMode = "range" | "median";

export const SWING_GUIDE_MODES: readonly SwingGuideMode[] = [
  "range",
  "median",
];
