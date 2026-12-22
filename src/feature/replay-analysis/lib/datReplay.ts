/**
 * ScoreSaber リプレイ（.dat）のパーサ。
 *
 * フォーマット（実ファイルで検証済みの事実に基づく自前実装）:
 * - 先頭 28 バイトはマジック `"ScoreSaber Replay 👌🤠\r\n"`（UTF-8）。
 *   残り全体が LZMA alone 形式（プロパティ 5 バイト + 辞書サイズ +
 *   展開サイズ 8 バイト）で圧縮されている。
 * - 展開後の先頭に 9 個のセクションポインタ（int32 LE）:
 *   metadata / pose / height / note / score / combo / multiplier /
 *   energy / fps。本パーサが読むのは metadata・pose・note の 3 つ。
 *   実ファイルでは metadata=40（ヘッダ 36 バイト + 4 バイト空き）、
 *   height は pose セクション直後（4 バイト）、note はその次。
 *   fps ポインタは v3.0.0 実ファイルで 0 だったため、使わない
 *   セクションのポインタは検証しない。
 * - metadata: version 文字列、levelID 文字列、difficulty int32、
 *   characteristic 文字列、environment 文字列、modifiers 文字列配列、
 *   noteSpawnOffset float、leftHanded bool(1バイト)、initialHeight float、
 *   roomRotation + roomCenter 16 バイト、failTime float。
 *   v3.1.0 以降は末尾に文字列 3 つ（ゲームバージョン / Mod バージョン /
 *   プラットフォーム）が付く。文字列は int32 長さ前置 UTF-8。
 * - pose（frames）: int32 件数 + 各 92 バイト
 *   { head, leftHand, rightHand 各 position Vector3 + rotation Quaternion(xyzw),
 *     fps int32, time float }。先頭に time=0 のフレームが複数混ざる
 *   （実ファイルで 6 件 / 32 件）ため、連続する 0 は最後の 1 件だけ残す
 *   （曲頭の正規フレームを消さないため、単独の time=0 は残す）。
 * - note events: int32 件数 + 各アイテム。v3 形式は 177 バイト、
 *   v2 形式は gameplayType / scoringType / cutDirAngleOffset と末尾 64 バイト
 *   （timeDeviation 等）が無く 101 バイト。
 *
 * 堅牢性の方針:
 * - 対応バージョンは 2.0.x / 3.0.x / 3.1.x のみ。未知の将来バージョン
 *   （3.2 / 4.0 等）は静かに誤読せず kind "legacy"（未対応）で弾く。
 * - セクション境界を厳密に検証する（ポインタ順序、件数×サイズが
 *   セクション内に収まること、文字列がセクションをはみ出さないこと）。
 * - 時刻が妥当範囲（{@link MIN_REPLAY_TIME_SECONDS}〜
 *   {@link MAX_REPLAY_TIME_SECONDS} 秒）外、非有限値（NaN/Inf）を含む、
 *   列挙値が範囲外のフレーム／ノートは除外する（1 件の異常値で
 *   リサンプルがメモリ枯渇したり指標全体が NaN になったりしないため）。
 */
import {
  MAX_LZMA_INPUT_BYTES,
  MAX_LZMA_OUTPUT_BYTES,
  parseLzmaAloneHeader,
} from "./lzmaHeader";

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Pose {
  position: Vector3;
  rotation: Quaternion;
}

export interface ReplayMetadata {
  /** リプレイ形式のバージョン文字列（例: "3.1.0"）。 */
  version: string;
  levelId: string;
  /** ScoreSaber の difficulty 値（例: ExpertPlus = 9）。 */
  difficulty: number;
  characteristic: string;
  environment: string;
  modifiers: string[];
  noteSpawnOffset: number;
  leftHanded: boolean;
  initialHeight: number;
  roomRotation: number;
  roomCenter: Vector3;
  failTime: number;
  /** v3.1.0 以降のみ。 */
  gameVersion?: string;
  /** v3.1.0 以降のみ。 */
  modVersion?: string;
  /** v3.1.0 以降のみ。 */
  platform?: string;
}

/** 1 フレーム分の頭・両手ポーズ。座標はワールド座標（メートル）。 */
export interface Frame {
  /** 曲開始からの秒数。 */
  time: number;
  fps: number;
  head: Pose;
  leftHand: Pose;
  rightHand: Pose;
}

/** ノートイベントの種別。元の eventType: 1=good / 2=bad / 3=miss / 4=bomb。 */
export type NoteEventKind = "good" | "bad" | "miss" | "bomb" | "unknown";

export interface NoteEvent {
  /** ノートが判定ラインに到達する時刻（秒）。 */
  noteTime: number;
  /** 配置: lineLayer 0–2（下・中・上）、lineIndex 0–3（左から右）。 */
  lineLayer: number;
  lineIndex: number;
  /** 0 = 左（赤）、1 = 右（青）。ボムは -1 の可能性がある。 */
  colorType: number;
  /** 切断方向 0–8（8 = 方向なし／ドット）。 */
  cutDirection: number;
  /** v3 形式のみ。v2 では null。 */
  gameplayType: number | null;
  /** v3 形式のみ。v2 では null。 */
  scoringType: number | null;
  /** v3 形式のみ。v2 では null。 */
  cutDirAngleOffset: number | null;
  eventType: NoteEventKind;
  cutPoint: Vector3;
  cutNormal: Vector3;
  /** 切断時のセイバー先端の移動方向（単位ベクトル）。 */
  saberDirection: Vector3;
  /** 0 = 左手、1 = 右手。 */
  saberType: number;
  directionOk: boolean;
  /** 切断時のセイバー先端速度（m/s）。 */
  saberSpeed: number;
  cutAngle: number;
  /** 中心からのズレ（メートル）。小さいほど正確。 */
  cutDistanceToCenter: number;
  /** 切断方向のズレ（度）。符号付き。 */
  cutDirectionDeviation: number;
  /** 切断前スイングの評価 0–1。 */
  beforeCutRating: number;
  /** 切断後スイングの評価 0–1。 */
  afterCutRating: number;
  /** 実際に切断（判定）された時刻（秒）。 */
  eventTime: number;
  unityTimescale: number;
  timeSyncTimescale: number;
  /**
   * タイミング偏差（秒）。v3 形式のみ、v2 では null。
   * 実データ確認（2026-12-22）: timeDeviation = noteTime − eventTime で、
   * 正 = 判定ラインより早い切断、負 = 遅い切断。miss では常に 0 のため、
   * 集計対象は good + bad に限ること（replayAnalysis 側で対応済み）。
   */
  timeDeviation: number | null;
}

export interface ReplayData {
  metadata: ReplayMetadata;
  /**
   * 異常値フレームを除外済み。連続する time=0 は最後の 1 件のみ残る。
   * 時刻順は元の並びのまま（実ファイルでは単調増加。曲頭に数秒の
   * ギャップが入ることがある）。
   */
  frames: Frame[];
  /** 異常値ノートを除外済み。 */
  notes: NoteEvent[];
}

/**
 * パース失敗の種別。
 * - `legacy`: マジックの無い旧形式、未対応バージョンなど、形式としては
 *   リプレイらしいが本パーサが対応していないもの。
 *   UI では「この形式／バージョンは未対応」と案内できる。
 * - `invalid`: 壊れている／リプレイではないデータ。
 */
export type ReplayParseErrorKind = "legacy" | "invalid";

export class ReplayParseError extends Error {
  readonly kind: ReplayParseErrorKind;

  constructor(kind: ReplayParseErrorKind, message: string) {
    super(message);
    this.name = "ReplayParseError";
    this.kind = kind;
  }
}

/** フレーム／ノート時刻の妥当範囲の下限（秒）。曲頭の負時刻を許す。 */
export const MIN_REPLAY_TIME_SECONDS = -60;
/** フレーム／ノート時刻の妥当範囲の上限（秒）。2 時間。 */
export const MAX_REPLAY_TIME_SECONDS = 7200;
/** 位置成分の妥当範囲（メートル）。実データは最大でも数 m。 */
const MAX_POSITION_COMPONENT_M = 100;

const MAGIC = new TextEncoder().encode("ScoreSaber Replay 👌🤠\r\n");
const MAGIC_PREFIX = new TextEncoder().encode("ScoreSaber Replay");

const SECTION_COUNT = 9;
const FRAME_SIZE = 92;
const NOTE_SIZE_V3 = 177;
const NOTE_SIZE_V2 = 101;
const MAX_STRING_BYTES = 1024 * 1024;

const invalid = (message: string): ReplayParseError =>
  new ReplayParseError("invalid", message);

const isPlausibleTime = (time: number): boolean =>
  Number.isFinite(time) &&
  time >= MIN_REPLAY_TIME_SECONDS &&
  time <= MAX_REPLAY_TIME_SECONDS;

const isFiniteVector = (v: Vector3): boolean =>
  Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

const isPlausiblePosition = (v: Vector3): boolean =>
  isFiniteVector(v) &&
  Math.abs(v.x) <= MAX_POSITION_COMPONENT_M &&
  Math.abs(v.y) <= MAX_POSITION_COMPONENT_M &&
  Math.abs(v.z) <= MAX_POSITION_COMPONENT_M;

const isPlausiblePose = (pose: Pose): boolean => {
  const q = pose.rotation;
  if (
    !Number.isFinite(q.x) ||
    !Number.isFinite(q.y) ||
    !Number.isFinite(q.z) ||
    !Number.isFinite(q.w)
  ) {
    return false;
  }
  const norm = Math.hypot(q.x, q.y, q.z, q.w);
  return isPlausiblePosition(pose.position) && norm > 1e-6;
};

/** セクション境界チェック付きの little-endian リーダー。範囲外は invalid。 */
class BinaryReader {
  private readonly data: Uint8Array;
  private readonly view: DataView;
  private readonly end: number;
  private offset: number;

  constructor(data: Uint8Array, offset: number, end: number) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.offset = offset;
    this.end = end;
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.end - this.offset;
  }

  private ensure(byteLength: number): void {
    if (
      byteLength < 0 ||
      this.offset < 0 ||
      this.offset + byteLength > this.end ||
      this.offset + byteLength > this.data.length
    ) {
      throw invalid(
        `unexpected end of replay section at offset ${this.offset} (need ${byteLength} bytes, section ends ${this.end})`,
      );
    }
  }

  int32(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  float32(): number {
    this.ensure(4);
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }

  bool(): boolean {
    this.ensure(1);
    const value = this.data[this.offset] !== 0;
    this.offset += 1;
    return value;
  }

  skip(byteLength: number): void {
    this.ensure(byteLength);
    this.offset += byteLength;
  }

  string(): string {
    const length = this.int32();
    if (length < 0 || length > MAX_STRING_BYTES) {
      throw invalid(
        `implausible string length ${length} at offset ${this.offset - 4}`,
      );
    }
    this.ensure(length);
    const bytes = this.data.subarray(this.offset, this.offset + length);
    this.offset += length;
    try {
      // fatal: 不正な UTF-8 を置換文字で静かに誤読しない。
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw invalid(`invalid UTF-8 string at offset ${this.offset - length}`);
    }
  }

  vector3(): Vector3 {
    return { x: this.float32(), y: this.float32(), z: this.float32() };
  }

  quaternion(): Quaternion {
    return {
      x: this.float32(),
      y: this.float32(),
      z: this.float32(),
      w: this.float32(),
    };
  }

  pose(): Pose {
    const position = this.vector3();
    const rotation = this.quaternion();
    return { position, rotation };
  }
}

interface ReplayVersion {
  major: number;
  minor: number;
  patch: number;
}

/** "3.1.0" 形式を厳密にパースする。形式が違えば invalid。 */
const parseVersionStrict = (version: string): ReplayVersion => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(version);
  if (!match) {
    throw invalid(`unrecognized replay version string "${version}"`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
};

/**
 * 対応バージョンか。未知の将来形式（3.2 / 4.0 等）や旧形式（1.x）は
 * レイアウトが変わっている可能性があり、静かに誤読せず未対応として弾く。
 */
const assertSupportedVersion = (version: ReplayVersion): void => {
  const supported =
    (version.major === 2 && version.minor === 0) ||
    (version.major === 3 && version.minor <= 1);
  if (!supported) {
    throw new ReplayParseError(
      "legacy",
      `unsupported ScoreSaber replay version ${version.major}.${version.minor}.${version.patch}`,
    );
  }
};

const parseMetadata = (
  data: Uint8Array,
  offset: number,
  sectionEnd: number,
): { metadata: ReplayMetadata; version: ReplayVersion } => {
  const reader = new BinaryReader(data, offset, sectionEnd);
  const version = reader.string();
  const parsedVersion = parseVersionStrict(version);
  assertSupportedVersion(parsedVersion);
  const levelId = reader.string();
  const difficulty = reader.int32();
  const characteristic = reader.string();
  const environment = reader.string();
  const modifierCount = reader.int32();
  if (modifierCount < 0 || modifierCount > 1024) {
    throw invalid(`implausible modifier count ${modifierCount}`);
  }
  const modifiers: string[] = [];
  for (let i = 0; i < modifierCount; i += 1) {
    modifiers.push(reader.string());
  }
  const noteSpawnOffset = reader.float32();
  const leftHanded = reader.bool();
  const initialHeight = reader.float32();
  const roomRotation = reader.float32();
  const roomCenter = reader.vector3();
  const failTime = reader.float32();
  for (const [name, value] of [
    ["noteSpawnOffset", noteSpawnOffset],
    ["initialHeight", initialHeight],
    ["roomRotation", roomRotation],
    ["failTime", failTime],
  ] as const) {
    if (!Number.isFinite(value)) {
      throw invalid(`metadata ${name} is not finite (${value})`);
    }
  }
  if (!isFiniteVector(roomCenter)) {
    throw invalid("metadata roomCenter is not finite");
  }

  const metadata: ReplayMetadata = {
    version,
    levelId,
    difficulty,
    characteristic,
    environment,
    modifiers,
    noteSpawnOffset,
    leftHanded,
    initialHeight,
    roomRotation,
    roomCenter,
    failTime,
  };
  if (parsedVersion.major === 3 && parsedVersion.minor >= 1) {
    metadata.gameVersion = reader.string();
    metadata.modVersion = reader.string();
    metadata.platform = reader.string();
  }
  return { metadata, version: parsedVersion };
};

const parseFrames = (
  data: Uint8Array,
  offset: number,
  sectionEnd: number,
): Frame[] => {
  const reader = new BinaryReader(data, offset, sectionEnd);
  const count = reader.int32();
  if (count < 0 || count * FRAME_SIZE > reader.remaining) {
    throw invalid(
      `implausible frame count ${count} for section of ${sectionEnd - offset} bytes`,
    );
  }
  const frames: Frame[] = [];
  for (let i = 0; i < count; i += 1) {
    const head = reader.pose();
    const leftHand = reader.pose();
    const rightHand = reader.pose();
    const fps = reader.int32();
    const time = reader.float32();
    // 時刻異常値・非有限値を含むフレームは除外する（リサンプルの
    // メモリ枯渇と NaN 伝播を防ぐ）。
    if (
      !isPlausibleTime(time) ||
      !isPlausiblePose(head) ||
      !isPlausiblePose(leftHand) ||
      !isPlausiblePose(rightHand)
    ) {
      continue;
    }
    frames.push({ time, fps, head, leftHand, rightHand });
  }
  // 先頭に time=0 のフレームが複数混ざる（初期化時のダミー）。
  // 連続する 0 は最後の 1 件だけ残し、単独の time=0（曲頭の正規
  // フレームの可能性）は消さない。
  return frames.filter(
    (frame, index) =>
      frame.time !== 0 || frames[index + 1]?.time !== 0,
  );
};

const noteEventKind = (eventType: number): NoteEventKind => {
  switch (eventType) {
    case 1:
      return "good";
    case 2:
      return "bad";
    case 3:
      return "miss";
    case 4:
      return "bomb";
    default:
      return "unknown";
  }
};

const isPlausibleNote = (note: NoteEvent): boolean => {
  if (!isPlausibleTime(note.noteTime) || !isPlausibleTime(note.eventTime)) {
    return false;
  }
  // 列挙値の範囲検証。colorType はボムの -1（None）を許す。
  if (
    note.lineLayer < 0 ||
    note.lineLayer > 2 ||
    note.lineIndex < 0 ||
    note.lineIndex > 3 ||
    note.colorType < -1 ||
    note.colorType > 1 ||
    note.cutDirection < 0 ||
    note.cutDirection > 8 ||
    note.saberType < 0 ||
    note.saberType > 1
  ) {
    return false;
  }
  const floats = [
    note.cutDirAngleOffset,
    note.saberSpeed,
    note.cutAngle,
    note.cutDistanceToCenter,
    note.cutDirectionDeviation,
    note.beforeCutRating,
    note.afterCutRating,
    note.unityTimescale,
    note.timeSyncTimescale,
    note.timeDeviation,
  ];
  if (floats.some((value) => value !== null && !Number.isFinite(value))) {
    return false;
  }
  return (
    isPlausiblePosition(note.cutPoint) &&
    isFiniteVector(note.cutNormal) &&
    isFiniteVector(note.saberDirection)
  );
};

const parseNotes = (
  data: Uint8Array,
  offset: number,
  sectionEnd: number,
  version: ReplayVersion,
): NoteEvent[] => {
  const reader = new BinaryReader(data, offset, sectionEnd);
  const count = reader.int32();
  if (count < 0) {
    throw invalid(`negative note count ${count}`);
  }
  // アイテムサイズはバージョンで決まる。セクション長がもう一方のサイズに
  // ちょうど一致する場合だけ判定し直す（バージョン表記のゆれに対する保険）。
  // どちらでもセクション内に収まらなければ invalid。
  const sectionBytes = reader.remaining;
  let isV3 = version.major >= 3;
  const expectedSize = isV3 ? NOTE_SIZE_V3 : NOTE_SIZE_V2;
  if (count > 0 && sectionBytes !== count * expectedSize) {
    const otherSize = isV3 ? NOTE_SIZE_V2 : NOTE_SIZE_V3;
    if (sectionBytes === count * otherSize) {
      isV3 = !isV3;
    }
  }
  const itemSize = isV3 ? NOTE_SIZE_V3 : NOTE_SIZE_V2;
  if (count * itemSize > sectionBytes) {
    throw invalid(
      `implausible note count ${count} for section of ${sectionEnd - offset} bytes`,
    );
  }

  const notes: NoteEvent[] = [];
  for (let i = 0; i < count; i += 1) {
    const noteTime = reader.float32();
    const lineLayer = reader.int32();
    const lineIndex = reader.int32();
    const colorType = reader.int32();
    const cutDirection = reader.int32();
    let gameplayType: number | null = null;
    let scoringType: number | null = null;
    let cutDirAngleOffset: number | null = null;
    if (isV3) {
      gameplayType = reader.int32();
      scoringType = reader.int32();
      cutDirAngleOffset = reader.float32();
    }
    const eventType = noteEventKind(reader.int32());
    const cutPoint = reader.vector3();
    const cutNormal = reader.vector3();
    const saberDirection = reader.vector3();
    const saberType = reader.int32();
    const directionOk = reader.bool();
    const saberSpeed = reader.float32();
    const cutAngle = reader.float32();
    const cutDistanceToCenter = reader.float32();
    const cutDirectionDeviation = reader.float32();
    const beforeCutRating = reader.float32();
    const afterCutRating = reader.float32();
    const eventTime = reader.float32();
    const unityTimescale = reader.float32();
    const timeSyncTimescale = reader.float32();
    let timeDeviation: number | null = null;
    if (isV3) {
      // 末尾 64 バイト: 先頭 float が timeDeviation、残りは
      // 切断時の回転・位置情報で本機能では使わないため読み捨てる。
      timeDeviation = reader.float32();
      reader.skip(60);
    }
    const note: NoteEvent = {
      noteTime,
      lineLayer,
      lineIndex,
      colorType,
      cutDirection,
      gameplayType,
      scoringType,
      cutDirAngleOffset,
      eventType,
      cutPoint,
      cutNormal,
      saberDirection,
      saberType,
      directionOk,
      saberSpeed,
      cutAngle,
      cutDistanceToCenter,
      cutDirectionDeviation,
      beforeCutRating,
      afterCutRating,
      eventTime,
      unityTimescale,
      timeSyncTimescale,
      timeDeviation,
    };
    // 時刻異常値・非有限値・列挙値範囲外のノートは除外する。
    if (isPlausibleNote(note)) {
      notes.push(note);
    }
  }
  return notes;
};

/**
 * LZMA 展開済みのバイナリをパースする同期純関数。
 * 壊れたデータには {@link ReplayParseError}（kind: "invalid"）、
 * 未対応バージョンには kind: "legacy" を投げる。
 */
export const parseDecompressedReplay = (data: Uint8Array): ReplayData => {
  const headerBytes = SECTION_COUNT * 4;
  if (data.length < headerBytes) {
    throw invalid(`replay data too short (${data.length} bytes)`);
  }
  if (data.length > MAX_LZMA_OUTPUT_BYTES) {
    throw invalid(`replay data too large (${data.length} bytes)`);
  }
  const header = new BinaryReader(data, 0, headerBytes);
  const pointers: number[] = [];
  for (let i = 0; i < SECTION_COUNT; i += 1) {
    pointers.push(header.int32());
  }
  const [metadataOffset, poseOffset, heightOffset, noteOffset, scoreOffset] =
    pointers;
  // 使うセクションのポインタは順序どおりに並び、重ならず、
  // ファイル内に収まること。使わないセクション（height 以降の一部）は
  // 0 のことがあるため検証しない（実ファイルで確認済み）。
  if (
    metadataOffset < headerBytes ||
    poseOffset <= metadataOffset ||
    noteOffset <= poseOffset ||
    scoreOffset <= noteOffset ||
    scoreOffset > data.length
  ) {
    throw invalid(
      `section pointers out of order or range: metadata=${metadataOffset} pose=${poseOffset} note=${noteOffset} score=${scoreOffset} total=${data.length}`,
    );
  }
  // pose セクションの終端は height ポインタ（妥当な場合）か note 開始位置。
  const poseSectionEnd =
    heightOffset > poseOffset && heightOffset <= noteOffset
      ? heightOffset
      : noteOffset;
  const { metadata, version } = parseMetadata(
    data,
    metadataOffset,
    poseOffset,
  );
  const frames = parseFrames(data, poseOffset, poseSectionEnd);
  const notes = parseNotes(data, noteOffset, scoreOffset, version);
  return { metadata, frames, notes };
};

const startsWith = (bytes: Uint8Array, prefix: Uint8Array): boolean =>
  bytes.length >= prefix.length &&
  prefix.every((byte, index) => bytes[index] === byte);

/** マジックの無い LZMA alone ストリームらしいか（旧形式の判定用）。 */
const looksLikeLzmaAlone = (bytes: Uint8Array): boolean => {
  try {
    parseLzmaAloneHeader(bytes);
    return true;
  } catch {
    return false;
  }
};

type WorkerFailureKind = "startup" | "timeout" | "decompress";

class WorkerFailure extends Error {
  readonly kind: WorkerFailureKind;

  constructor(kind: WorkerFailureKind, message: string) {
    super(message);
    this.name = "WorkerFailure";
    this.kind = kind;
  }
}

const WORKER_TIMEOUT_MS = 60_000;

/**
 * Worker 経由の展開。
 * 失敗種別を区別する: "startup"（import・生成・スクリプト読込失敗）の
 * ときだけ呼び出し側がメインスレッド展開にフォールバックしてよい。
 * "timeout" / "decompress" で再展開すると、巨大・破損ペイロードを
 * メインスレッドでもう一度処理して二重にメモリ／時間を消費するため
 * フォールバックしない。
 */
const decompressViaWorker = async (
  payload: Uint8Array,
  declaredOutputSize: number | null,
): Promise<Uint8Array> => {
  let worker: Worker;
  try {
    const { default: LzmaWorker } = await import("./lzmaWorker.ts?worker");
    worker = new LzmaWorker();
  } catch (error) {
    throw new WorkerFailure(
      "startup",
      error instanceof Error ? error.message : String(error),
    );
  }
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(
          new WorkerFailure(
            "timeout",
            `LZMA worker timed out after ${WORKER_TIMEOUT_MS}ms`,
          ),
        );
      }, WORKER_TIMEOUT_MS);
      worker.onmessage = (event: MessageEvent) => {
        clearTimeout(timeout);
        const response = event.data as
          | { ok: true; data: unknown }
          | { ok: false; message: unknown }
          | null;
        if (response?.ok === true) {
          const data = response.data;
          if (!(data instanceof Uint8Array)) {
            reject(
              new WorkerFailure(
                "decompress",
                "LZMA worker returned malformed data",
              ),
            );
            return;
          }
          if (data.length > MAX_LZMA_OUTPUT_BYTES) {
            reject(
              new WorkerFailure(
                "decompress",
                `LZMA output too large (${data.length} bytes)`,
              ),
            );
            return;
          }
          if (
            declaredOutputSize !== null &&
            data.length !== declaredOutputSize
          ) {
            reject(
              new WorkerFailure(
                "decompress",
                `LZMA output size ${data.length} does not match declared ${declaredOutputSize}`,
              ),
            );
            return;
          }
          resolve(data);
        } else if (response?.ok === false) {
          reject(
            new WorkerFailure(
              "decompress",
              typeof response.message === "string"
                ? response.message
                : "LZMA worker failed",
            ),
          );
        } else {
          reject(
            new WorkerFailure(
              "decompress",
              "LZMA worker returned malformed response",
            ),
          );
        }
      };
      worker.onerror = (event) => {
        clearTimeout(timeout);
        // 展開エラーは Worker 内で捕捉して ok:false で返るため、
        // onerror はスクリプト読込等の起動失敗とみなす。
        reject(
          new WorkerFailure(
            "startup",
            event.message || "LZMA worker failed to start",
          ),
        );
      };
      worker.onmessageerror = () => {
        clearTimeout(timeout);
        reject(
          new WorkerFailure(
            "decompress",
            "LZMA worker response could not be deserialized",
          ),
        );
      };
      try {
        // 呼び出し側のバッファを detach しないようコピーを転送する。
        // transfer 指定は配列形式（古い Safari 等の互換性のため）。
        const copy = payload.slice();
        worker.postMessage({ payload: copy }, [copy.buffer]);
      } catch (error) {
        clearTimeout(timeout);
        reject(
          new WorkerFailure(
            "startup",
            error instanceof Error ? error.message : String(error),
          ),
        );
      }
    });
  } finally {
    worker.terminate();
  }
};

export interface ParseDatReplayOptions {
  /**
   * Web Worker での展開を優先するか（既定 true）。
   * Worker 起動に失敗した場合のみメインスレッド展開に落ちる。
   * タイムアウト・展開エラーでは再展開しない。
   */
  useWorker?: boolean;
}

/**
 * .dat ファイル全体（マジック + LZMA ペイロード）をパースする。
 *
 * マジック不一致は {@link ReplayParseError} を投げる:
 * マジックの無い旧形式らしいデータは kind "legacy"、それ以外は "invalid"。
 * 未対応バージョンも kind "legacy"。
 */
export const parseDatReplay = async (
  bytes: Uint8Array,
  options: ParseDatReplayOptions = {},
): Promise<ReplayData> => {
  if (bytes.length > MAGIC.length + MAX_LZMA_INPUT_BYTES) {
    throw invalid(`replay file too large (${bytes.length} bytes)`);
  }
  if (!startsWith(bytes, MAGIC)) {
    if (startsWith(bytes, MAGIC_PREFIX) || looksLikeLzmaAlone(bytes)) {
      throw new ReplayParseError(
        "legacy",
        "legacy ScoreSaber replay format is not supported",
      );
    }
    throw invalid("not a ScoreSaber replay file (magic mismatch)");
  }
  const payload = bytes.subarray(MAGIC.length);

  // Worker 起動前にヘッダ検証（辞書サイズ・展開サイズ上限等）を行う。
  let declaredOutputSize: number | null;
  try {
    declaredOutputSize = parseLzmaAloneHeader(payload).declaredOutputSize;
  } catch (error) {
    throw invalid(
      `invalid LZMA header: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  let decompressed: Uint8Array | null = null;
  if ((options.useWorker ?? true) && typeof Worker !== "undefined") {
    try {
      decompressed = await decompressViaWorker(payload, declaredOutputSize);
    } catch (error) {
      if (error instanceof WorkerFailure && error.kind === "startup") {
        // Worker 起動失敗時のみメインスレッド展開にフォールバックする。
        decompressed = null;
      } else {
        throw invalid(
          `failed to decompress replay: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
  if (decompressed === null) {
    try {
      const { decompressLzma } = await import("./lzmaDecompress");
      decompressed = await decompressLzma(payload);
    } catch (error) {
      throw invalid(
        `failed to decompress replay: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return parseDecompressedReplay(decompressed);
};
