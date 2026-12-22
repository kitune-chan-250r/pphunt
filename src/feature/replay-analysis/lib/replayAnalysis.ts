/**
 * リプレイ解析の純関数群。
 *
 * - {@link resampleFrames}: 2 人のリプレイを同じタイムラインで比べられるよう
 *   一定 Hz に補間し、手の位置を頭基準の相対座標に変換する。
 * - {@link computeMetrics}: 精度・タイミング・振り方の指標をまとめて計算する。
 *   区間（range）を渡すとその区間だけで再計算できる。
 *
 * セイバー先端位置は「手位置 + 回転で回した刃方向 × 刃長」で求める。
 * 刃方向は手ローカルの +Z、刃長は 1.0m と仮定する（実リプレイで検証済み:
 * この仮定で計算した先端速度はノートイベントの saberSpeed とほぼ一致し、
 * 中央値比 0.96、先端速度方向と saberDirection の内積中央値 0.999）。
 *
 * 欠測の扱い: フレーム間隔が {@link MAX_INTERPOLATION_GAP_SECONDS} 秒を
 * 超える区間（実ファイルの曲頭ロード等で数秒空くことがある）は補間せず、
 * リサンプル結果にサンプルを出さない。セグメント先頭フレームには
 * `segmentStart: true` が付くので、描画側はそこで軌跡の線を切ること。
 * 指標側もギャップをまたぐサンプル対は集計から除外する。
 */
import {
  MAX_REPLAY_TIME_SECONDS,
  MIN_REPLAY_TIME_SECONDS,
  type Frame,
  type NoteEvent,
  type Pose,
  type Quaternion,
  type ReplayData,
  type Vector3,
} from "./datReplay";

/** セイバーの刃長（メートル）。先端位置・速度の計算で使う仮定値。 */
export const SABER_BLADE_LENGTH_M = 1.0;

/** リサンプルの既定周波数（Hz）。 */
export const DEFAULT_RESAMPLE_HZ = 120;

/** これを超えるフレーム間隔は補間せず欠測としてセグメントを切る（秒）。 */
export const MAX_INTERPOLATION_GAP_SECONDS = 0.5;

/**
 * リサンプルで生成するサンプル数の上限。時刻異常値や極端な hz で
 * メモリ枯渇しないよう、超える場合は実効 hz を下げて収める。
 * 2 時間 × 120Hz = 864,000 サンプルが上限内に収まる値。
 */
export const MAX_RESAMPLE_SAMPLES = 1_000_000;

/**
 * 共通タイムラインに補間済みのフレーム。
 * head はワールド座標のまま、leftHand / rightHand の position は
 * 頭基準の相対座標（手位置 − 頭位置）。rotation は元のワールド回転を
 * そのまま保持する（描画側で頭基準に直すかどうか選べるように）。
 */
export interface ResampledFrame {
  time: number;
  head: Pose;
  leftHand: Pose;
  rightHand: Pose;
  /**
   * 欠測ギャップ（0.5 秒超）の直後、または先頭フレームで true。
   * 描画側はこのフレームの前で軌跡の線を切ること（ギャップ内には
   * サンプルが存在しないため、時刻差でも判定できる）。
   */
  segmentStart?: boolean;
}

export interface TimeRange {
  /** 開始時刻（秒、含む）。 */
  start: number;
  /** 終了時刻（秒、含む）。 */
  end: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const lerpVector = (a: Vector3, b: Vector3, t: number): Vector3 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  z: lerp(a.z, b.z, t),
});

const subtractVector = (a: Vector3, b: Vector3): Vector3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});

const vectorLength = (v: Vector3): number => Math.hypot(v.x, v.y, v.z);

const isFiniteVector = (v: Vector3): boolean =>
  Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

const isFinitePose = (pose: Pose): boolean =>
  isFiniteVector(pose.position) &&
  Number.isFinite(pose.rotation.x) &&
  Number.isFinite(pose.rotation.y) &&
  Number.isFinite(pose.rotation.z) &&
  Number.isFinite(pose.rotation.w);

const normalizeQuaternion = (q: Quaternion): Quaternion => {
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  if (!(length > 0) || !Number.isFinite(length)) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
};

/** 正規化 lerp（nlerp）。短い区間の補間では slerp とほぼ同じ結果になる。 */
const nlerpQuaternion = (a: Quaternion, b: Quaternion, t: number): Quaternion => {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  return normalizeQuaternion({
    x: lerp(a.x, sign * b.x, t),
    y: lerp(a.y, sign * b.y, t),
    z: lerp(a.z, sign * b.z, t),
    w: lerp(a.w, sign * b.w, t),
  });
};

const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({
  position: lerpVector(a.position, b.position, t),
  rotation: nlerpQuaternion(a.rotation, b.rotation, t),
});

/** 手ポーズを頭基準相対座標に変換する（位置のみ、回転はそのまま）。 */
const toHeadRelative = (hand: Pose, head: Pose): Pose => ({
  position: subtractVector(hand.position, head.position),
  rotation: hand.rotation,
});

const frameToResampled = (
  frame: Frame,
  segmentStart: boolean,
): ResampledFrame => ({
  time: frame.time,
  head: frame.head,
  leftHand: toHeadRelative(frame.leftHand, frame.head),
  rightHand: toHeadRelative(frame.rightHand, frame.head),
  segmentStart,
});

/**
 * 時刻順に並べ替え、同一時刻は最後のフレームを残す。
 * 時刻が妥当範囲外・非有限値を含むフレームは除外する
 * （パーサでも除外済みだが、指標側の防御として二重に行う）。
 */
const sortAndDedupe = (frames: readonly Frame[]): Frame[] => {
  const sorted = frames
    .filter(
      (frame) =>
        Number.isFinite(frame.time) &&
        frame.time >= MIN_REPLAY_TIME_SECONDS &&
        frame.time <= MAX_REPLAY_TIME_SECONDS &&
        isFinitePose(frame.head) &&
        isFinitePose(frame.leftHand) &&
        isFinitePose(frame.rightHand),
    )
    .slice()
    .sort((a, b) => a.time - b.time);
  const deduped: Frame[] = [];
  for (const frame of sorted) {
    if (deduped.length > 0 && deduped[deduped.length - 1].time === frame.time) {
      deduped[deduped.length - 1] = frame;
    } else {
      deduped.push(frame);
    }
  }
  return deduped;
};

/**
 * フレーム列を一定 Hz の共通タイムラインに線形補間し、
 * 手の位置を頭基準相対座標に変換する。
 *
 * 位置は線形補間、回転は正規化 lerp。先頭フレームの時刻から
 * 1/hz 刻みで生成し、末尾フレームの時刻ちょうどの点も含める。
 * フレーム間隔が {@link MAX_INTERPOLATION_GAP_SECONDS} 秒を超える
 * 区間は補間せず、ギャップ内にはサンプルを出さない（両端の実フレーム
 * 時刻のサンプルは出す）。生成サンプル数が
 * {@link MAX_RESAMPLE_SAMPLES} を超える場合は実効 hz を下げる。
 * フレームが 0 件なら空配列、1 件ならその 1 件（頭基準変換済み）。
 */
export const resampleFrames = (
  frames: readonly Frame[],
  hz: number = DEFAULT_RESAMPLE_HZ,
): ResampledFrame[] => {
  const sorted = sortAndDedupe(frames);
  if (sorted.length === 0) return [];
  if (sorted.length === 1 || !(hz > 0) || !Number.isFinite(hz)) {
    return sorted.map((frame, index) =>
      frameToResampled(
        frame,
        index === 0 ||
          frame.time - sorted[index - 1].time >
            MAX_INTERPOLATION_GAP_SECONDS,
      ),
    );
  }

  const start = sorted[0].time;
  const end = sorted[sorted.length - 1].time;
  const duration = end - start;
  // サンプル数上限に収まるよう実効 hz を下げる（メモリ枯渇防止）。
  const effectiveHz = Math.min(
    hz,
    duration > 0 ? MAX_RESAMPLE_SAMPLES / duration : hz,
  );
  const step = 1 / effectiveHz;

  const result: ResampledFrame[] = [];
  // セグメント（ギャップで区切られた連続区間）ごとに格子点を出す。
  let segmentBegin = 0;
  while (segmentBegin < sorted.length) {
    let segmentEnd = segmentBegin;
    while (
      segmentEnd + 1 < sorted.length &&
      sorted[segmentEnd + 1].time - sorted[segmentEnd].time <=
        MAX_INTERPOLATION_GAP_SECONDS
    ) {
      segmentEnd += 1;
    }
    const segStartTime = sorted[segmentBegin].time;
    const segEndTime = sorted[segmentEnd].time;
    // 格子は全体の開始時刻基準で揃え、セグメント両端は実時刻で出す。
    const firstGridIndex = Math.ceil((segStartTime - start) / step - 1e-9);
    const times: number[] = [segStartTime];
    for (
      let i = firstGridIndex;
      start + i * step < segEndTime - step * 1e-6;
      i += 1
    ) {
      const time = start + i * step;
      if (time > segStartTime + step * 1e-6) times.push(time);
    }
    if (segEndTime > segStartTime) times.push(segEndTime);

    let segment = segmentBegin;
    for (const [index, time] of times.entries()) {
      while (
        segment < segmentEnd - 1 &&
        sorted[segment + 1].time < time
      ) {
        segment += 1;
      }
      const a = sorted[segment];
      const b = sorted[Math.min(segment + 1, segmentEnd)];
      const span = b.time - a.time;
      const t =
        span > 0 ? Math.min(1, Math.max(0, (time - a.time) / span)) : 0;
      const head = lerpPose(a.head, b.head, t);
      result.push({
        time,
        head,
        leftHand: toHeadRelative(lerpPose(a.leftHand, b.leftHand, t), head),
        rightHand: toHeadRelative(
          lerpPose(a.rightHand, b.rightHand, t),
          head,
        ),
        segmentStart: index === 0,
      });
    }
    segmentBegin = segmentEnd + 1;
  }
  return result;
};

/** クォータニオンでベクトルを回転する。 */
export const rotateVector = (q: Quaternion, v: Vector3): Vector3 => {
  const { x, y, z, w } = normalizeQuaternion(q);
  // v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + w * v)
  const cx = y * v.z - z * v.y + w * v.x;
  const cy = z * v.x - x * v.z + w * v.y;
  const cz = x * v.y - y * v.x + w * v.z;
  return {
    x: v.x + 2 * (y * cz - z * cy),
    y: v.y + 2 * (z * cx - x * cz),
    z: v.z + 2 * (x * cy - y * cx),
  };
};

/** 刃方向ベクトル（手ローカル +Z をワールド回転した単位ベクトル）。 */
const bladeDirection = (rotation: Quaternion): Vector3 =>
  rotateVector(rotation, { x: 0, y: 0, z: 1 });

/**
 * セイバー先端位置。刃は手ローカルの +Z 方向に
 * {@link SABER_BLADE_LENGTH_M} だけ伸びると仮定する。
 * pose.position が頭基準なら結果も頭基準になる。
 */
export const saberTipPosition = (
  pose: Pose,
  bladeLength: number = SABER_BLADE_LENGTH_M,
): Vector3 => {
  const direction = bladeDirection(pose.rotation);
  return {
    x: pose.position.x + direction.x * bladeLength,
    y: pose.position.y + direction.y * bladeLength,
    z: pose.position.z + direction.z * bladeLength,
  };
};

/**
 * 115 点満点への換算（概算）。
 * Beat Saber の採点は before 70 点 + after 30 点 + 中心精度 15 点で、
 * 中心精度はズレ 0.3m で 0 点になる線形減衰とされるため、その式を使う。
 * rating は 0–1 に、結果は 0–115 にクランプする。非有限値は 0 として扱う。
 */
export const estimateNoteScore = (note: NoteEvent): number => {
  const clamp01 = (value: number): number =>
    Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const distance = Number.isFinite(note.cutDistanceToCenter)
    ? Math.abs(note.cutDistanceToCenter)
    : Number.POSITIVE_INFINITY;
  const centerScore = 15 * (1 - Math.min(distance / 0.3, 1));
  const total =
    70 * clamp01(note.beforeCutRating) +
    30 * clamp01(note.afterCutRating) +
    centerScore;
  return Math.min(115, Math.max(0, total));
};

/** 精度の集計。対象は good ノートのみ。 */
export interface AccuracyStats {
  /** 集計対象（good）の件数。 */
  count: number;
  /** before rating 平均（0–1）。 */
  beforeRating: number;
  /** after rating 平均（0–1）。 */
  afterRating: number;
  /** 中心ズレ平均（メートル）。 */
  centerDistance: number;
  /** 115 点換算の概算スコア平均。 */
  estimatedScore: number;
}

export interface CutDirectionAccuracy extends AccuracyStats {
  /** 切断方向 0–8。 */
  cutDirection: number;
}

export interface ColorAccuracy extends AccuracyStats {
  /** 0 = 左（赤）、1 = 右（青）。 */
  colorType: number;
}

export interface PositionAccuracy extends AccuracyStats {
  lineIndex: number;
  lineLayer: number;
}

export interface SpeedStats {
  /** 速度サンプルの件数。 */
  count: number;
  /** 平均速度（m/s）。 */
  mean: number;
  /** ピーク速度（m/s）。外れ値に敏感なので p95 と併せて見る。 */
  peak: number;
  /** 95 パーセンタイル速度（m/s）。 */
  p95: number;
}

export interface SwingRatioStats {
  /** 手（グリップ）の移動距離合計（メートル、頭基準）。 */
  handPathLength: number;
  /**
   * 刃方向ベクトルの角度変化合計（ラジアン）。刃軸まわりのロールは
   * 刃方向を変えないため含まれない（先端の弧を描かない回転を
   * 手首振りに数えない）。
   */
  bladeAngleTotal: number;
  /**
   * @deprecated {@link bladeAngleTotal} と同じ値。旧名は「手の回転量
   * 合計」と誤解されるため改名した。互換のため残している。
   */
  rotationAngleTotal: number;
  /**
   * ロール成分の目安（ラジアン）: 全回転角合計 − 刃方向角度変化合計。
   * 刃軸ロールが大きい振り方ほど大きくなる。
   */
  rollAngleTotal: number;
  /**
   * 腕振り比率 0–1。
   * 定義: handPathLength / (handPathLength + bladeAngleTotal × 刃長)。
   * 分母第 2 項は「刃方向の回転だけで先端が描く弧の長さ」の近似で、
   * 1 に近いほど腕（平行移動）主体、0 に近いほど手首（回転）主体。
   * 注意: 120Hz サンプルではトラッキングの微小ジッタが両項を水増しする
   * （ノイズフロア）。絶対値より 2 人／区間同士の相対比較に向く。
   */
  armRatio: number;
  /** 手首比率 0–1（= 1 − armRatio）。 */
  wristRatio: number;
}

export interface StandbyPositionStats {
  /** サンプル件数（ノート間の中間時刻の数）。 */
  count: number;
  /** 待機位置の平均（頭基準相対座標、メートル）。 */
  mean: Vector3;
  /** 平均位置からの距離の平均（メートル）。小さいほど待機位置が安定。 */
  spread: number;
}

export interface ResetSpeedStats {
  /** 集計対象（good ノート）の件数。 */
  count: number;
  /**
   * リセット速度の平均（m/s）。
   * 定義: good ノートの切断後 0.08–0.25 秒（次の切断が早ければそこまで）の
   * セイバー先端速度平均を、ノートごとに求めて平均したもの。
   * 切断直後のフォロー／振り戻しの速さの近似。
   */
  mean: number;
}

export interface HandMetrics<T> {
  left: T | null;
  right: T | null;
}

export interface ReplayMetrics {
  /** 適用した区間。全体集計なら null。 */
  range: TimeRange | null;
  /** 区間内の全ノートイベント件数。 */
  noteCount: number;
  goodCount: number;
  badCount: number;
  missCount: number;
  bombCount: number;
  /** 精度内訳。good が 0 件なら null。 */
  accuracy: AccuracyStats | null;
  /**
   * タイミング偏差（秒）。対象は good + bad のみ
   * （miss の timeDeviation は実データで常に 0 のため除外する。
   * bomb も切断タイミングとして意味が薄いため除外）。
   * 符号: 正 = 判定ラインより早い切断、負 = 遅い切断
   * （timeDeviation = noteTime − eventTime）。
   * 対象ノートが無ければ null。
   */
  timing: {
    count: number;
    meanDeviation: number;
    stdDeviation: number;
  } | null;
  /**
   * 切断方向ズレ（度）の絶対値平均。
   * 方向なしノート（cutDirection = 8）は偏差が意味を持たないため除外する
   * （実データでは平均絶対値が約 95 度と無意味な値になる）。
   * 対象が 0 件なら null。
   */
  cutDirectionDeviation: { count: number; meanAbsolute: number } | null;
  /** 切断方向別の精度（存在する方向のみ、方向順）。 */
  byCutDirection: CutDirectionAccuracy[];
  /** 色（左右）別の精度。 */
  byColor: ColorAccuracy[];
  /** 配置（lineIndex × lineLayer）別の精度。 */
  byPosition: PositionAccuracy[];
  /** セイバー先端速度（頭基準、刃長 1.0m 仮定）。 */
  saberTipSpeed: HandMetrics<SpeedStats>;
  /** 腕振り／手首比率。 */
  swingRatio: HandMetrics<SwingRatioStats>;
  /** 待機位置（ノート間の中間時刻付近の手位置）。 */
  standbyPosition: HandMetrics<StandbyPositionStats>;
  /** リセット速度。 */
  resetSpeed: HandMetrics<ResetSpeedStats>;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const isFiniteNoteForAccuracy = (note: NoteEvent): boolean =>
  Number.isFinite(note.beforeCutRating) &&
  Number.isFinite(note.afterCutRating) &&
  Number.isFinite(note.cutDistanceToCenter);

const accuracyStats = (notes: readonly NoteEvent[]): AccuracyStats | null => {
  const usable = notes.filter(isFiniteNoteForAccuracy);
  if (usable.length === 0) return null;
  return {
    count: usable.length,
    beforeRating: mean(usable.map((note) => note.beforeCutRating)),
    afterRating: mean(usable.map((note) => note.afterCutRating)),
    centerDistance: mean(usable.map((note) => note.cutDistanceToCenter)),
    estimatedScore: mean(usable.map(estimateNoteScore)),
  };
};

const groupAccuracy = <K extends string>(
  notes: readonly NoteEvent[],
  keyOf: (note: NoteEvent) => K,
): Map<K, AccuracyStats> => {
  const groups = new Map<K, NoteEvent[]>();
  for (const note of notes) {
    const key = keyOf(note);
    const group = groups.get(key);
    if (group) {
      group.push(note);
    } else {
      groups.set(key, [note]);
    }
  }
  const result = new Map<K, AccuracyStats>();
  for (const [key, group] of groups) {
    const stats = accuracyStats(group);
    if (stats) result.set(key, stats);
  }
  return result;
};

type Hand = "left" | "right";
const HANDS: readonly Hand[] = ["left", "right"];
const handPose = (frame: ResampledFrame, hand: Hand): Pose =>
  hand === "left" ? frame.leftHand : frame.rightHand;
/** saberType: 0 = 左手、1 = 右手。それ以外は null（集計対象外）。 */
const handOfSaberType = (saberType: number): Hand | null =>
  saberType === 0 ? "left" : saberType === 1 ? "right" : null;

/** 実際に切断したイベント（待機／リセットの時刻基準に使えるもの）。 */
const isCutEvent = (note: NoteEvent): boolean =>
  note.eventType === "good" || note.eventType === "bad";

interface TipSpeedSample {
  /** 区間の中間時刻。 */
  time: number;
  speed: number;
}

/**
 * リサンプル済みフレームから手ごとの先端速度サンプル列を作る。
 * 欠測ギャップをまたぐ対と非有限の速度は除外する。
 */
const tipSpeedSamples = (
  frames: readonly ResampledFrame[],
  hand: Hand,
): TipSpeedSample[] => {
  const samples: TipSpeedSample[] = [];
  for (let i = 1; i < frames.length; i += 1) {
    const dt = frames[i].time - frames[i - 1].time;
    if (!(dt > 0) || dt > MAX_INTERPOLATION_GAP_SECONDS) continue;
    if (frames[i].segmentStart) continue;
    const tipA = saberTipPosition(handPose(frames[i - 1], hand));
    const tipB = saberTipPosition(handPose(frames[i], hand));
    const speed = vectorLength(subtractVector(tipB, tipA)) / dt;
    if (!Number.isFinite(speed)) continue;
    samples.push({
      time: (frames[i].time + frames[i - 1].time) / 2,
      speed,
    });
  }
  return samples;
};

const speedStats = (samples: readonly TipSpeedSample[]): SpeedStats | null => {
  const speeds = samples
    .map((sample) => sample.speed)
    .filter((speed) => Number.isFinite(speed))
    .sort((a, b) => a - b);
  if (speeds.length === 0) return null;
  const p95Index = Math.min(
    speeds.length - 1,
    Math.floor(speeds.length * 0.95),
  );
  return {
    count: speeds.length,
    mean: mean(speeds),
    peak: speeds[speeds.length - 1],
    p95: speeds[p95Index],
  };
};

const swingRatioStats = (
  frames: readonly ResampledFrame[],
  hand: Hand,
): SwingRatioStats | null => {
  if (frames.length < 2) return null;
  let handPathLength = 0;
  let bladeAngleTotal = 0;
  let totalRotationAngle = 0;
  let pairs = 0;
  for (let i = 1; i < frames.length; i += 1) {
    const dt = frames[i].time - frames[i - 1].time;
    if (!(dt > 0) || dt > MAX_INTERPOLATION_GAP_SECONDS) continue;
    if (frames[i].segmentStart) continue;
    const a = handPose(frames[i - 1], hand);
    const b = handPose(frames[i], hand);
    const pathStep = vectorLength(subtractVector(b.position, a.position));
    // 刃方向ベクトルの角度変化（刃軸ロールは刃方向を変えないため除外）。
    const dirA = bladeDirection(a.rotation);
    const dirB = bladeDirection(b.rotation);
    const bladeDot = Math.min(
      1,
      Math.max(
        -1,
        dirA.x * dirB.x + dirA.y * dirB.y + dirA.z * dirB.z,
      ),
    );
    const bladeStep = Math.acos(bladeDot);
    const qa = normalizeQuaternion(a.rotation);
    const qb = normalizeQuaternion(b.rotation);
    const rotationDot = Math.min(
      1,
      Math.abs(qa.x * qb.x + qa.y * qb.y + qa.z * qb.z + qa.w * qb.w),
    );
    const rotationStep = 2 * Math.acos(rotationDot);
    if (
      !Number.isFinite(pathStep) ||
      !Number.isFinite(bladeStep) ||
      !Number.isFinite(rotationStep)
    ) {
      continue;
    }
    handPathLength += pathStep;
    bladeAngleTotal += bladeStep;
    totalRotationAngle += rotationStep;
    pairs += 1;
  }
  if (pairs === 0) return null;
  const wristArcLength = bladeAngleTotal * SABER_BLADE_LENGTH_M;
  const total = handPathLength + wristArcLength;
  const armRatio = total > 0 ? handPathLength / total : 0;
  return {
    handPathLength,
    bladeAngleTotal,
    rotationAngleTotal: bladeAngleTotal,
    rollAngleTotal: Math.max(0, totalRotationAngle - bladeAngleTotal),
    armRatio,
    wristRatio: 1 - armRatio,
  };
};

/**
 * リサンプル済みフレーム列から任意時刻の手位置を線形補間で取る。
 * フレーム範囲外・欠測ギャップ内は null（端点へのクランプや
 * ギャップ越しの補間はしない）。
 */
const handPositionAt = (
  frames: readonly ResampledFrame[],
  hand: Hand,
  time: number,
): Vector3 | null => {
  if (frames.length === 0 || !Number.isFinite(time)) return null;
  if (time < frames[0].time || time > frames[frames.length - 1].time) {
    return null;
  }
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
  const a = frames[low];
  const b = frames[high];
  if (b.time - a.time > MAX_INTERPOLATION_GAP_SECONDS || b.segmentStart) {
    // ちょうど端点時刻ならそのフレームの位置を返す。
    if (time === a.time) return handPose(a, hand).position;
    if (time === b.time) return handPose(b, hand).position;
    return null;
  }
  const span = b.time - a.time;
  const t = span > 0 ? (time - a.time) / span : 0;
  return lerpVector(handPose(a, hand).position, handPose(b, hand).position, t);
};

/** 待機位置のサンプルとして採用するノート間隔の上限（秒）。 */
const STANDBY_MAX_GAP_SECONDS = 2.0;

const standbyStats = (
  frames: readonly ResampledFrame[],
  notes: readonly NoteEvent[],
  hand: Hand,
): StandbyPositionStats | null => {
  // miss / bomb は eventTime が判定時刻で切断時刻ではないため、
  // 待機区間の両端は実際に切断した good + bad のみで取る。
  const ownNotes = notes
    .filter(
      (note) =>
        handOfSaberType(note.saberType) === hand &&
        isCutEvent(note) &&
        Number.isFinite(note.eventTime),
    )
    .slice()
    .sort((a, b) => a.eventTime - b.eventTime);
  const positions: Vector3[] = [];
  for (let i = 1; i < ownNotes.length; i += 1) {
    const gap = ownNotes[i].eventTime - ownNotes[i - 1].eventTime;
    if (!(gap > 0) || gap > STANDBY_MAX_GAP_SECONDS) continue;
    const midpoint = (ownNotes[i].eventTime + ownNotes[i - 1].eventTime) / 2;
    const position = handPositionAt(frames, hand, midpoint);
    if (position && isFiniteVector(position)) positions.push(position);
  }
  if (positions.length === 0) return null;
  const meanPosition: Vector3 = {
    x: mean(positions.map((position) => position.x)),
    y: mean(positions.map((position) => position.y)),
    z: mean(positions.map((position) => position.z)),
  };
  return {
    count: positions.length,
    mean: meanPosition,
    spread: mean(
      positions.map((position) =>
        vectorLength(subtractVector(position, meanPosition)),
      ),
    ),
  };
};

/** リセット速度を測る切断後の窓（秒）。 */
const RESET_WINDOW_START_SECONDS = 0.08;
const RESET_WINDOW_END_SECONDS = 0.25;

/** 時刻順サンプル列で time 以上の最初の index（二分探索）。 */
const lowerBoundTime = (
  samples: readonly TipSpeedSample[],
  time: number,
): number => {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (samples[mid].time < time) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
};

/** 時刻順サンプル列で time より大きい最初の index（二分探索）。 */
const upperBoundTime = (
  samples: readonly TipSpeedSample[],
  time: number,
): number => {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (samples[mid].time <= time) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
};

const resetSpeedStats = (
  samples: readonly TipSpeedSample[],
  notes: readonly NoteEvent[],
  hand: Hand,
): ResetSpeedStats | null => {
  // 窓の終端は「次の切断（good + bad）」で切る。miss の eventTime は
  // 判定時刻であり、振り戻しを終わらせる切断ではないため使わない。
  const ownCuts = notes
    .filter(
      (note) =>
        handOfSaberType(note.saberType) === hand &&
        isCutEvent(note) &&
        Number.isFinite(note.eventTime),
    )
    .slice()
    .sort((a, b) => a.eventTime - b.eventTime);
  // 窓内平均を O(1) で取るための累積和。samples は時刻順。
  const prefixSums = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i += 1) {
    prefixSums[i + 1] = prefixSums[i] + samples[i].speed;
  }
  const perNoteMeans: number[] = [];
  for (let i = 0; i < ownCuts.length; i += 1) {
    const note = ownCuts[i];
    if (note.eventType !== "good") continue;
    const windowStart = note.eventTime + RESET_WINDOW_START_SECONDS;
    let windowEnd = note.eventTime + RESET_WINDOW_END_SECONDS;
    const next = ownCuts[i + 1];
    if (next) windowEnd = Math.min(windowEnd, next.eventTime);
    if (windowEnd - windowStart < 0.03) continue;
    const from = lowerBoundTime(samples, windowStart);
    const to = upperBoundTime(samples, windowEnd);
    if (to <= from) continue;
    perNoteMeans.push((prefixSums[to] - prefixSums[from]) / (to - from));
  }
  if (perNoteMeans.length === 0) return null;
  return { count: perNoteMeans.length, mean: mean(perNoteMeans) };
};

const inRange = (time: number, range: TimeRange | null): boolean =>
  Number.isFinite(time) &&
  (range === null ||
    (Number.isFinite(range.start) &&
      Number.isFinite(range.end) &&
      time >= range.start &&
      time <= range.end));

/**
 * 解析指標をまとめて計算する。
 *
 * 区間 `range` を渡すと、ノートは noteTime、フレームは time が区間内の
 * ものだけで再計算する（区間選択 UI での再計算用）。
 * フレーム系指標は 120Hz にリサンプルした頭基準座標で計算する。
 * 非有限値を含むノート／フレームは指標ごとに除外され、
 * 結果が NaN になることはない。
 */
export const computeMetrics = (
  replay: ReplayData,
  range?: TimeRange,
): ReplayMetrics => {
  const appliedRange = range ?? null;
  const notes = replay.notes.filter((note) =>
    inRange(note.noteTime, appliedRange),
  );
  const goodNotes = notes.filter((note) => note.eventType === "good");
  const frames = resampleFrames(
    replay.frames.filter((frame) => inRange(frame.time, appliedRange)),
  );

  const deviations = notes
    .filter(isCutEvent)
    .map((note) => note.timeDeviation)
    .filter(
      (value): value is number => value !== null && Number.isFinite(value),
    );
  let timing: ReplayMetrics["timing"] = null;
  if (deviations.length > 0) {
    const meanDeviation = mean(deviations);
    timing = {
      count: deviations.length,
      meanDeviation,
      stdDeviation: Math.sqrt(
        mean(deviations.map((value) => (value - meanDeviation) ** 2)),
      ),
    };
  }

  const directedGoodNotes = goodNotes.filter(
    (note) =>
      note.cutDirection !== 8 && Number.isFinite(note.cutDirectionDeviation),
  );
  const cutDirectionDeviation =
    directedGoodNotes.length === 0
      ? null
      : {
          count: directedGoodNotes.length,
          meanAbsolute: mean(
            directedGoodNotes.map((note) =>
              Math.abs(note.cutDirectionDeviation),
            ),
          ),
        };

  const byCutDirection = [
    ...groupAccuracy(goodNotes, (note) => String(note.cutDirection)),
  ]
    .map(([key, stats]) => ({ cutDirection: Number(key), ...stats }))
    .sort((a, b) => a.cutDirection - b.cutDirection);
  const byColor = [...groupAccuracy(goodNotes, (note) => String(note.colorType))]
    .map(([key, stats]) => ({ colorType: Number(key), ...stats }))
    .sort((a, b) => a.colorType - b.colorType);
  const byPosition = [
    ...groupAccuracy(
      goodNotes,
      (note) => `${note.lineIndex},${note.lineLayer}`,
    ),
  ]
    .map(([key, stats]) => {
      const [lineIndex, lineLayer] = key.split(",").map(Number);
      return { lineIndex, lineLayer, ...stats };
    })
    .sort(
      (a, b) => a.lineLayer - b.lineLayer || a.lineIndex - b.lineIndex,
    );

  const perHand = <T>(compute: (hand: Hand) => T | null): HandMetrics<T> => ({
    left: compute("left"),
    right: compute("right"),
  });
  const samplesByHand = new Map<Hand, TipSpeedSample[]>(
    HANDS.map((hand) => [hand, tipSpeedSamples(frames, hand)]),
  );

  return {
    range: appliedRange,
    noteCount: notes.length,
    goodCount: goodNotes.length,
    badCount: notes.filter((note) => note.eventType === "bad").length,
    missCount: notes.filter((note) => note.eventType === "miss").length,
    bombCount: notes.filter((note) => note.eventType === "bomb").length,
    accuracy: accuracyStats(goodNotes),
    timing,
    cutDirectionDeviation,
    byCutDirection,
    byColor,
    byPosition,
    saberTipSpeed: perHand((hand) =>
      speedStats(samplesByHand.get(hand) ?? []),
    ),
    swingRatio: perHand((hand) => swingRatioStats(frames, hand)),
    standbyPosition: perHand((hand) => standbyStats(frames, notes, hand)),
    resetSpeed: perHand((hand) =>
      resetSpeedStats(samplesByHand.get(hand) ?? [], notes, hand),
    ),
  };
};
