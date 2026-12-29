import { BEATSAVER_BASE_URL } from "./replayApi";

/**
 * 譜面の曲音声をブラウザから直接取得する。
 *
 * BeatSaver の previewURL は約10秒の切り抜きで曲全体ではないため、
 * 譜面 zip（downloadURL、CDN は CORS 許可）をブラウザで取得し、
 * 中の音声ファイル（song.egg 等）を取り出して再生する。
 * zip の展開はブラウザ標準の DecompressionStream で行い、
 * 外部ライブラリは追加しない。
 *
 * 譜面メタデータ（downloadURL の解決）だけは既存機能と同じ
 * BeatSaver プロキシ経由で引く。音声本体（zip）はサーバーを
 * 経由せず CDN から直接取得する。
 *
 * 同期: リプレイのフレーム時刻・ノート時刻は曲時刻（秒）そのもの
 * （実譜面 FIRST:DREAMS で、譜面の BPM イベント込みノート時刻と
 * リプレイ noteTime の一致、音声長 121.26 秒とフレーム終端
 * 121.06 秒の近接を確認済み）。Info.dat の _songTimeOffset は
 * 「曲を早く開始する量（秒）」なので、音声位置は
 * リプレイ時刻 + _songTimeOffset になる。多くの譜面では 0。
 */

export interface SongAudio {
  /** 音声ファイル本体（.egg は Ogg Vorbis として扱う）。 */
  blob: Blob;
  /** Info.dat の _songTimeOffset（秒）。音声位置 = リプレイ時刻 + これ。 */
  offsetSeconds: number;
  filename: string;
}

/**
 * _songTimeOffset の許容範囲（秒）。通常は 0〜数秒程度で、
 * 壊れた Info.dat の巨大な値で同期が破綻しないようクランプする。
 */
export const MAX_SONG_TIME_OFFSET_SECONDS = 30;

export const clampSongTimeOffset = (offsetSeconds: number): number =>
  Number.isFinite(offsetSeconds)
    ? Math.min(
        MAX_SONG_TIME_OFFSET_SECONDS,
        Math.max(-MAX_SONG_TIME_OFFSET_SECONDS, offsetSeconds),
      )
    : 0;

/** リプレイ時刻から音声ファイル内の位置（秒）へ変換する。 */
export const audioTimeForReplayTime = (
  replayTime: number,
  offsetSeconds: number,
): number => Math.max(0, replayTime + clampSongTimeOffset(offsetSeconds));

/**
 * 再生すべき音声位置（秒）。負の _songTimeOffset では曲の開始が
 * リプレイ開始より遅れるため、リプレイ時刻が |offset| に達するまでは
 * null（＝まだ再生しない）を返す。達した時点で 0 から開始する。
 */
export const audioTargetForReplayTime = (
  replayTime: number,
  offsetSeconds: number,
): number | null => {
  const target = replayTime + clampSongTimeOffset(offsetSeconds);
  return target < 0 ? null : target;
};

// ---- ZIP（中央ディレクトリ解析＋必要なエントリだけ展開） ----

export interface ZipEntry {
  name: string;
  /** 0 = 無圧縮、8 = deflate。 */
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const MAX_ZIP_BYTES = 96 * 1024 * 1024;
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

/**
 * ストリームを上限付きで読み切る。上限を超えたら読み取りを打ち切って
 * null を返す（全量をメモリに載せてからの事後チェックにしない）。
 */
export const readStreamWithLimit = async (
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> => {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    merged.set(chunk, position);
    position += chunk.byteLength;
  }
  return merged;
};

/**
 * レスポンス本体を上限付きで読む。Content-Length が上限を超えていれば
 * 本体を読まずに打ち切り、無ければストリーム読み取りで上限を守る。
 */
export const readResponseWithLimit = async (
  response: Response,
  maxBytes: number,
): Promise<ArrayBuffer | null> => {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength > maxBytes ? null : buffer;
  }
  const bytes = await readStreamWithLimit(response.body, maxBytes);
  return bytes ? bytes.buffer.slice(0) as ArrayBuffer : null;
};

/**
 * ZIP の中央ディレクトリを読んでエントリ一覧を返す。
 * 壊れた zip・ZIP64 等の未対応形式では空配列を返す（呼び出し側で無音継続）。
 */
export const parseZipEntries = (buffer: ArrayBuffer): ZipEntry[] => {
  if (buffer.byteLength > MAX_ZIP_BYTES) return [];
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // End of Central Directory（署名 0x06054b50）を末尾から探す。
  // コメントは最大 65535 バイト。
  const searchStart = Math.max(0, buffer.byteLength - 22 - 0xffff);
  let eocdOffset = -1;
  for (let offset = buffer.byteLength - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) return [];
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount > MAX_ENTRIES || centralOffset >= buffer.byteLength) {
    return [];
  }

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.byteLength) return [];
    if (view.getUint32(offset, true) !== 0x02014b50) return [];
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    if (nameStart + nameLength > buffer.byteLength) return [];
    const name = decoder.decode(
      bytes.subarray(nameStart, nameStart + nameLength),
    );
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
};

/**
 * エントリ1件を展開する。無圧縮と deflate のみ対応し、
 * それ以外・展開失敗では null を返す。
 */
export const extractZipEntry = async (
  buffer: ArrayBuffer,
  entry: ZipEntry,
): Promise<Uint8Array | null> => {
  if (
    entry.uncompressedSize > MAX_AUDIO_BYTES ||
    entry.compressedSize > MAX_ZIP_BYTES
  ) {
    return null;
  }
  const view = new DataView(buffer);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buffer.byteLength) return null;
  if (view.getUint32(offset, true) !== 0x04034b50) return null;
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.byteLength) return null;
  const compressed = new Uint8Array(buffer, dataStart, entry.compressedSize);

  if (entry.method === 0) {
    return compressed.slice();
  }
  if (entry.method !== 8) return null;
  const DecompressionStreamCtor = (
    globalThis as { DecompressionStream?: typeof DecompressionStream }
  ).DecompressionStream;
  if (!DecompressionStreamCtor) return null;
  try {
    const stream = new Blob([compressed.slice()])
      .stream()
      .pipeThrough(new DecompressionStreamCtor("deflate-raw"));
    // 申告サイズが嘘でも、展開しながら上限で打ち切る
    const extracted = await readStreamWithLimit(
      stream as ReadableStream<Uint8Array>,
      Math.min(MAX_AUDIO_BYTES, entry.uncompressedSize),
    );
    return extracted && extracted.byteLength === entry.uncompressedSize
      ? extracted
      : null;
  } catch {
    return null;
  }
};

// ---- Info.dat / 音声エントリ選択 ----

export interface SongInfo {
  songFilename: string | null;
  offsetSeconds: number;
}

/**
 * Info.dat から音声ファイル名とオフセットを読む。
 * v2/v3 形式（_songFilename / _songTimeOffset）と、
 * v4 形式（audio.songFilename、オフセット欄なし＝0）の両方に対応する。
 */
export const parseSongInfo = (text: string): SongInfo => {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const audio =
      typeof data.audio === "object" && data.audio !== null
        ? (data.audio as Record<string, unknown>)
        : null;
    const filename = data._songFilename ?? audio?.songFilename;
    const offset = data._songTimeOffset;
    return {
      songFilename:
        typeof filename === "string" && filename.length > 0 ? filename : null,
      offsetSeconds:
        typeof offset === "number" ? clampSongTimeOffset(offset) : 0,
    };
  } catch {
    return { songFilename: null, offsetSeconds: 0 };
  }
};

const AUDIO_EXTENSIONS = [".egg", ".ogg", ".wav", ".mp3"] as const;

const baseName = (name: string): string =>
  name.split("/").pop()?.toLowerCase() ?? "";

export const selectAudioEntry = (
  entries: readonly ZipEntry[],
  songFilename: string | null,
): ZipEntry | null => {
  if (songFilename) {
    const wanted = baseName(songFilename);
    const exact = entries.find((entry) => baseName(entry.name) === wanted);
    if (exact) return exact;
  }
  return (
    entries.find((entry) =>
      AUDIO_EXTENSIONS.some((extension) =>
        baseName(entry.name).endsWith(extension),
      ),
    ) ?? null
  );
};

const audioMimeType = (filename: string): string => {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  // .egg / .ogg は Ogg Vorbis
  return "audio/ogg";
};

// ---- BeatSaver から取得 ----

interface BeatSaverDownloadVersion {
  hash: string;
  downloadURL: string | null;
}

const isAllowedDownloadUrl = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "beatsaver.com" ||
        url.hostname.endsWith(".beatsaver.com"))
    );
  } catch {
    return false;
  }
};

const parseDownloadVersions = (data: unknown): BeatSaverDownloadVersion[] => {
  if (
    typeof data !== "object" ||
    data === null ||
    !Array.isArray((data as { versions?: unknown }).versions)
  ) {
    return [];
  }
  const versions: BeatSaverDownloadVersion[] = [];
  for (const row of (data as { versions: unknown[] }).versions) {
    if (typeof row !== "object" || row === null) continue;
    const record = row as Record<string, unknown>;
    if (typeof record.hash !== "string") continue;
    versions.push({
      hash: record.hash.toUpperCase(),
      downloadURL: isAllowedDownloadUrl(record.downloadURL)
        ? record.downloadURL
        : null,
    });
  }
  return versions;
};

/**
 * hash に一致するバージョンだけを選ぶ。一致が無ければ null
 * （別バージョンの曲を鳴らすくらいなら無音にする）。
 */
export const pickDownloadVersion = (
  versions: readonly BeatSaverDownloadVersion[],
  hash: string,
): BeatSaverDownloadVersion | null =>
  versions.find((candidate) => candidate.hash === hash.toUpperCase()) ?? null;

const fetchSongAudioUncached = async (
  hash: string,
): Promise<SongAudio | null> => {
  // メタデータ（downloadURL 解決）は既存の BeatSaver プロキシ経由。
  const metadataResponse = await fetch(
    `${BEATSAVER_BASE_URL}/maps/hash/${encodeURIComponent(hash)}`,
  );
  if (!metadataResponse.ok) return null;
  const versions = parseDownloadVersions(await metadataResponse.json());
  const version = pickDownloadVersion(versions, hash);
  if (!version?.downloadURL) return null;

  // zip 本体は CDN からブラウザ直接取得（CORS 許可済み）。
  // サイズガードは事後チェックではなく、Content-Length の事前確認と
  // ストリーム読み取りの上限打ち切りで行う。
  const zipResponse = await fetch(version.downloadURL);
  if (!zipResponse.ok) return null;
  const buffer = await readResponseWithLimit(zipResponse, MAX_ZIP_BYTES);
  if (!buffer) return null;
  const entries = parseZipEntries(buffer);
  if (entries.length === 0) return null;

  let info: SongInfo = { songFilename: null, offsetSeconds: 0 };
  const infoEntry = entries.find(
    (entry) => baseName(entry.name) === "info.dat",
  );
  if (infoEntry) {
    const infoBytes = await extractZipEntry(buffer, infoEntry);
    if (infoBytes) {
      info = parseSongInfo(new TextDecoder().decode(infoBytes));
    }
  }

  const audioEntry = selectAudioEntry(entries, info.songFilename);
  if (!audioEntry) return null;
  const audioBytes = await extractZipEntry(buffer, audioEntry);
  if (!audioBytes || audioBytes.byteLength === 0) return null;

  return {
    blob: new Blob([audioBytes.slice()], {
      type: audioMimeType(audioEntry.name),
    }),
    offsetSeconds: info.offsetSeconds,
    filename: audioEntry.name,
  };
};

/**
 * hash 単位のセッション内キャッシュ（同一譜面の再取得回避）。
 * 音声 Blob は数MBあるため保持数は絞り、失敗はキャッシュしない。
 */
const songAudioCache = new Map<string, Promise<SongAudio | null>>();
const SONG_AUDIO_CACHE_LIMIT = 3;

export const fetchSongAudio = (hash: string): Promise<SongAudio | null> => {
  const key = hash.toUpperCase();
  const cached = songAudioCache.get(key);
  if (cached) return cached;
  const request = fetchSongAudioUncached(key).catch(() => null);
  songAudioCache.set(key, request);
  while (songAudioCache.size > SONG_AUDIO_CACHE_LIMIT) {
    const oldest = songAudioCache.keys().next().value;
    if (oldest === undefined) break;
    songAudioCache.delete(oldest);
  }
  void request.then((audio) => {
    if (audio === null && songAudioCache.get(key) === request) {
      songAudioCache.delete(key);
    }
  });
  return request;
};
