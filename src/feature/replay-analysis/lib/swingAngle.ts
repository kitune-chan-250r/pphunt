import type { NoteEvent, Pose } from "./datReplay";
import {
  rotateVector,
  type ResampledFrame,
  type TimeRange,
} from "./replayAnalysis";

/**
 * 横視点の振り角度ガイド線用の集計。
 * 選択区間のうち現在の再生時点までに経過した部分
 * （区間開始〜min(現在時刻, 区間終了)）について、セイバー刃方向が
 * 横視点平面（z: 前方、y: 上）で達した角度の最大・最小と、
 * 振り上げ側／振り下げ側それぞれの中央値を求める。
 * 再生が進むにつれて対象が広がる「再生時点でどこまで振っていたか」の値。
 *
 * 角度の定義: 水平前方（+z）を 0°、上向きを正とする。
 * +90°=真上、-90°=真下、±180°=後方。
 */
export interface SwingAngleStats {
  /** 最も振り上げた刃方向の角度（度、-180〜180）。 */
  maxDeg: number;
  /**
   * 振り上げ側（角度 > 0 のサンプル）の中央値（度、0〜180）。
   * 等間隔（120Hz）にリサンプルしたサンプルの中央値なので、
   * 振り上げ側の角度に費やした時間で重み付けした値になる。
   * 振り上げ側サンプルが無ければ null。
   */
  upMedianDeg: number | null;
  /**
   * 振り下げ側（角度 < 0 のサンプル）の中央値（度、-180〜0）。
   * 等間隔（120Hz）にリサンプルしたサンプルの中央値なので、
   * 振り下げ側の角度に費やした時間で重み付けした値になる。
   * 振り下げ側サンプルが無ければ null。
   */
  downMedianDeg: number | null;
  /** 最も振り下げた刃方向の角度（度、-180〜180）。 */
  minDeg: number;
  /** 集計に使ったサンプル数。 */
  sampleCount: number;
}

export type SwingHand = "left" | "right";

/**
 * 選択区間内の最初のノート判定時刻（秒）。区間内にノートが無ければ null。
 *
 * ガイド線は区間内の1ノーツ目を斬った後から表示し、集計もその時点以降の
 * サンプルに限る。区間開始直後（イントロやノート間の待ち時間）の
 * 無意味な振りが限界方向を決めてしまわないようにするためで、
 * 区間を選択し直した場合も、その区間内の最初のノートが基準になる。
 * 判定時刻は eventTime（実際に切断・判定された時刻。miss/bad 含む）を
 * 使い、区間内かどうかも eventTime で判定する。eventTime が非有限な
 * ノートは noteTime で代用する。
 * 対象は good/bad/miss のみで、ボム（bomb）と種別不明（unknown）は
 * 「1ノーツ目を斬った」ことにはならないため除外する。
 */
export const firstNoteEventTimeInRange = (
  notes: readonly NoteEvent[],
  range: TimeRange,
): number | null => {
  let first: number | null = null;
  for (const note of notes) {
    if (
      note.eventType !== "good" &&
      note.eventType !== "bad" &&
      note.eventType !== "miss"
    ) {
      continue;
    }
    const eventTime = Number.isFinite(note.eventTime)
      ? note.eventTime
      : note.noteTime;
    if (!Number.isFinite(eventTime)) continue;
    if (eventTime < range.start || eventTime > range.end) continue;
    if (first === null || eventTime < first) first = eventTime;
  }
  return first;
};

/**
 * ガイド線の集計区間。選択区間の開始を、区間内の最初のノート判定時刻
 * まで繰り下げる。区間内にノートが無ければ null（ガイド線は表示しない）。
 * 再生時点がこの開始より前では集計結果も null になり、表示されない。
 */
export const swingGuideRange = (
  notes: readonly NoteEvent[],
  range: TimeRange,
): TimeRange | null => {
  const firstNoteTime = firstNoteEventTimeInRange(notes, range);
  if (firstNoteTime === null) return null;
  return { start: Math.max(range.start, firstNoteTime), end: range.end };
};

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
 * 区間開始〜再生時点までの刃方向角度の最大・最小と、振り上げ側／
 * 振り下げ側それぞれの中央値を集計する。
 * 対象サンプルが無ければ null。欠測ギャップ内にはリサンプル済み
 * フレームが存在しないため、ギャップ期間は自然に除外される
 * （ギャップ前後の実サンプルは含む）。
 *
 * ±180°（後方）付近では角度が不連続になるが、最大・最小は実際に
 * 達した方向そのものなので、ガイド線の向きとしては正しい
 * （後方上向き +170° と後方下向き -170° はどちらも後方を指す）。
 *
 * 中央値は全体で1つ取らず、水平前方 0° を境界に振り上げ側（> 0）と
 * 振り下げ側（< 0）に分けてそれぞれ取る。サンプルは等間隔
 * （120Hz）にリサンプルされているため、これは各角度に費やした
 * 時間で重み付けした中央値であり、短時間だけ達した大きな角度
 * （最大・最小）とは異なる値を示す。
 * 分割により各側の値域は (0, 180] と [-180, 0) に収まり、
 * ±180° の不連続をまたがないため、側ごとの通常の中央値で正しい。
 * 後方に集中した分布 {170, 175, -175, -170} では、振り上げ側中央値
 * +172.5°・振り下げ側中央値 -172.5° となり、どちらも後方を指す
 * （全体で1つの中央値を取ると真逆の 0° になり得た）。
 * 角度ちょうど 0° のサンプルはどちらの側にも含めない。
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
  // 振り上げ側（> 0）と振り下げ側（< 0）に分けて中央値を取る。
  // ソート済みなので各側も昇順のまま切り出せる
  const downAngles = angles.filter((angle) => angle < 0);
  const upAngles = angles.filter((angle) => angle > 0);
  return {
    maxDeg: angles[angles.length - 1],
    upMedianDeg: medianOfSorted(upAngles),
    downMedianDeg: medianOfSorted(downAngles),
    minDeg: angles[0],
    sampleCount: angles.length,
  };
};

/** 昇順ソート済み配列の中央値。空なら null。 */
const medianOfSorted = (sorted: readonly number[]): number | null => {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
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
 * - median: 振り上げ側中央値・振り下げ側中央値の2本
 *   （等間隔サンプルの中央値＝各角度に費やした時間で重み付けした値）
 */
export type SwingGuideMode = "range" | "median";

export const SWING_GUIDE_MODES: readonly SwingGuideMode[] = [
  "range",
  "median",
];
