/**
 * Replay Analysis 用の API アクセス層。
 *
 * JSON エンドポイントは既存の ScoreSaber 共有クライアント
 * （{@link sharedScoreSaberClient}。キャッシュ＋in-flight 共有＋
 * レート制限ペーシング付き）を他機能と共有して使う。
 * リプレイ本体（.dat）はバイナリなので fetch で直接取得し、
 * 同じ scoreId の再取得を避けるためメモリキャッシュする
 * （レート制限 long 360回/時間をプロキシ全体で共有しているため）。
 *
 * レスポンスは境界で型検証する（数値・必須フィールド）。不正な行は
 * 除外し、トップレベル形状が想定と違う場合は例外にする。
 * coverURL / avatar は https かつ許可ホストのものだけ通す。
 *
 * 実 API レスポンス形の確認記録（2026-12-22、hash
 * B7085B936CF693370B59D728DE7BDBDD42A18D51 で各 1 回取得）:
 * - `GET /api/v2/leaderboards/hash/{hash}` は素の配列
 *   `[{id, difficulty, gameMode, rawDifficulty}, ...]`（data 包みなし）。
 *   gameMode には "SoloStandard-PinkPlay_Controllable" のような
 *   カスタム characteristic も混ざる。
 * - `GET /api/v2/leaderboards/hash/{hash}/{mode}/{difficulty}/scores
 *   ?limit=100&page=1&scope=JP` は
 *   `{data: [...], metadata: {page, itemsPerPage, totalItems, totalPages},
 *     playerScore}` の envelope。data の各行はフラットな Score で
 *   `player: {id（文字列）, name, country, avatar, ...}` を含む。
 *   accuracy は 0–1 の割合（例 0.9465…）でパーセントではない。
 *   scope=JP でも rank はグローバル順位（JP 内 1 位が rank 8 だった）。
 *   mods は文字列配列、hasReplay は boolean。
 * - `GET /api/v2/scores/{scoreId}/replay` は
 *   Content-Type: application/octet-stream、Content-Length あり。
 * - BeatSaver `GET /maps/id/{key}` / `/maps/hash/{hash}` の versions[] は
 *   `{hash（小文字 40 桁 hex）, state: "Published", createdAt,
 *     coverURL: "https://cfcdn.beatsaver.com/<hash>.jpg", ...}`。
 */
import {
  SCORESABER_BASE_URL,
  isNotFound,
  sharedScoreSaberClient,
} from "../../scoresaber/hooks/scoreSaberClient";

/** この機能で扱うプレイヤーの最小形（検索結果・スコア内 player 共通）。 */
export interface ReplayPlayer {
  id: string;
  name: string;
  country: string;
  avatar?: string;
}

export interface DifficultyOption {
  /** リーダーボードID。 */
  id: number;
  /** 1/3/5/7/9。 */
  difficulty: number;
  /** characteristic（SoloStandard 等）。 */
  gameMode: string;
  rawDifficulty: string;
}

export interface MapInfo {
  name: string;
  songName: string;
  songAuthorName: string;
  levelAuthorName: string;
  bpm: number | null;
  coverURL: string | null;
}

/** 特定譜面・難易度における 1 プレイヤーのスコアとリプレイ有無。 */
export interface PlayerScoreInfo {
  scoreId: number;
  hasReplay: boolean;
  /** 精度。0–1 の割合（パーセント表示は UI 側で 100 倍すること）。 */
  accuracy: number;
  pp: number;
  rank: number;
  mods: string[];
  player: ReplayPlayer;
}

export interface LeaderboardEntry {
  scoreId: number;
  /** グローバル順位（scope 指定時も国別順位ではない）。 */
  rank: number;
  /** 精度。0–1 の割合（パーセント表示は UI 側で 100 倍すること）。 */
  accuracy: number;
  pp: number;
  hasReplay: boolean;
  mods: string[];
  player: ReplayPlayer;
}

const client = sharedScoreSaberClient;

/** BeatSaver プロキシのベース（既存機能と同じ）。 */
export const BEATSAVER_BASE_URL = "/api/beatsaver";

const HASH_PATTERN = /[0-9a-fA-F]{40}/;
const HASH_FULL_PATTERN = /^[0-9a-fA-F]{40}$/;

/**
 * 入力文字列から譜面 hash（40 桁 hex）を取り出す。
 * hash そのもの、BeatSaver / ScoreSaber の URL 貼り付け、
 * `custom_level_<hash>` 形式のいずれでも、含まれる 40 桁 hex を拾う。
 * 見つからなければ null。BeatSaver 短縮キー URL の解決は
 * {@link resolveMapHashInput} を使うこと。
 */
export const extractMapHash = (input: string): string | null => {
  const match = input.trim().match(HASH_PATTERN);
  return match ? match[0].toUpperCase() : null;
};

/** 難易度数値 → 表示名。未知の値は数値のまま返す。 */
export const difficultyLabel = (difficulty: number): string => {
  switch (difficulty) {
    case 1:
      return "Easy";
    case 3:
      return "Normal";
    case 5:
      return "Hard";
    case 7:
      return "Expert";
    case 9:
      return "Expert+";
    default:
      return String(difficulty);
  }
};

// ---- レスポンス型検証ヘルパ ----

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isPositiveInt = (value: unknown): value is number =>
  isFiniteNumber(value) && Number.isInteger(value) && value > 0;

const asString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** https かつ許可ホスト（指定ドメイン配下）の URL だけ通す。 */
const isAllowedHttpsUrl = (
  value: unknown,
  allowedDomainSuffix: string,
): value is string => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === allowedDomainSuffix ||
        url.hostname.endsWith(`.${allowedDomainSuffix}`))
    );
  } catch {
    return false;
  }
};

/** 配列、または {data: 配列} envelope から行配列を取り出す。 */
const asRowArray = (response: unknown): unknown[] => {
  if (Array.isArray(response)) return response;
  if (isRecord(response) && Array.isArray(response.data)) {
    return response.data;
  }
  throw new Error("unexpected API response shape (expected array or {data})");
};

const parseDifficultyRow = (row: unknown): DifficultyOption | null => {
  if (!isRecord(row)) return null;
  const { id, difficulty, gameMode, rawDifficulty } = row;
  if (
    !isPositiveInt(id) ||
    !isFiniteNumber(difficulty) ||
    typeof gameMode !== "string" ||
    gameMode.length === 0 ||
    typeof rawDifficulty !== "string"
  ) {
    return null;
  }
  return { id, difficulty, gameMode, rawDifficulty };
};

/**
 * `GET /api/v2/leaderboards/hash/{hash}` — その譜面の難易度一覧。
 * 譜面が ScoreSaber に無い（404）場合は null、その他の失敗は例外。
 * 不正な行は除外する。
 */
export const fetchDifficulties = async (
  hash: string,
): Promise<DifficultyOption[] | null> => {
  let response: unknown;
  try {
    response = await client.get<unknown>(
      `/api/v2/leaderboards/hash/${encodeURIComponent(hash)}`,
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  return asRowArray(response)
    .map(parseDifficultyRow)
    .filter((row): row is DifficultyOption => row !== null);
};

// ---- BeatSaver（譜面情報・短縮キー解決） ----

interface BeatSaverVersion {
  hash: string;
  state: string | null;
  createdAt: number | null;
  coverURL: string | null;
}

const parseBeatSaverVersions = (data: unknown): BeatSaverVersion[] => {
  if (!isRecord(data) || !Array.isArray(data.versions)) return [];
  const versions: BeatSaverVersion[] = [];
  for (const row of data.versions) {
    if (!isRecord(row)) continue;
    const hash = asString(row.hash);
    if (!hash || !HASH_FULL_PATTERN.test(hash)) continue;
    const createdAtRaw = asString(row.createdAt);
    const createdAt = createdAtRaw ? Date.parse(createdAtRaw) : Number.NaN;
    versions.push({
      hash: hash.toUpperCase(),
      state: asString(row.state),
      createdAt: Number.isFinite(createdAt) ? createdAt : null,
      coverURL: isAllowedHttpsUrl(row.coverURL, "beatsaver.com")
        ? row.coverURL
        : null,
    });
  }
  return versions;
};

/**
 * BeatSaver 短縮キー URL からキーを取り出す。
 * ホスト境界を厳密にし、evil.com/beatsaver.com/maps/... のような
 * パス偽装では拾わない。
 */
const BEATSAVER_KEY_PATTERN =
  /(?:^|\s)(?:https?:\/\/)?(?:www\.)?beatsaver\.com\/maps\/([0-9a-zA-Z]{1,16})(?=$|[/?#\s])/;

const extractBeatSaverKey = (input: string): string | null => {
  const match = input.trim().match(BEATSAVER_KEY_PATTERN);
  return match ? match[1] : null;
};

/** キー → hash の解決キャッシュ（失敗は保持しない）。 */
const mapHashCache = new Map<string, Promise<string | null>>();
const MAP_HASH_CACHE_LIMIT = 64;

const resolveBeatSaverKey = (key: string): Promise<string | null> => {
  const cached = mapHashCache.get(key);
  if (cached) return cached;
  const request = (async (): Promise<string | null> => {
    try {
      const response = await fetch(
        `${BEATSAVER_BASE_URL}/maps/id/${encodeURIComponent(key)}`,
      );
      if (!response.ok) return null;
      const versions = parseBeatSaverVersions(await response.json());
      if (versions.length === 0) return null;
      // 公開済みバージョンのうち最新（createdAt 最大）の hash を返す。
      // createdAt が読めない場合は配列の後方を新しいものとして扱う。
      const published = versions.filter(
        (version) => version.state === "Published",
      );
      const candidates = published.length > 0 ? published : versions;
      let latest = candidates[0];
      for (const version of candidates) {
        if ((version.createdAt ?? 0) >= (latest.createdAt ?? 0)) {
          latest = version;
        }
      }
      return latest.hash;
    } catch {
      return null;
    }
  })();
  mapHashCache.set(key, request);
  while (mapHashCache.size > MAP_HASH_CACHE_LIMIT) {
    const oldest = mapHashCache.keys().next().value;
    if (oldest === undefined) break;
    mapHashCache.delete(oldest);
  }
  void request.then((hash) => {
    if (hash === null && mapHashCache.get(key) === request) {
      mapHashCache.delete(key);
    }
  });
  return request;
};

/**
 * 入力文字列から譜面 hash を解決する。
 * 40 桁 hex を含む入力（hash そのもの・URL・custom_level_ 形式）は
 * その場で抽出し、BeatSaver 短縮キー URL（beatsaver.com/maps/<key>）は
 * BeatSaver API（既存プロキシ経由）で最新公開バージョンの hash に解決する。
 * 解決不可は null。
 */
export const resolveMapHashInput = async (
  input: string,
): Promise<string | null> => {
  const hash = extractMapHash(input);
  if (hash) return hash;
  const key = extractBeatSaverKey(input);
  if (!key) return null;
  return resolveBeatSaverKey(key);
};

/**
 * BeatSaver から譜面情報（曲名等）を取る。失敗しても解析自体は
 * 続行できるため、エラー時は null を返す（曲名なし表示）。
 * coverURL は https かつ BeatSaver 系 CDN ホストのものだけ通す。
 */
const mapInfoCache = new Map<string, Promise<MapInfo | null>>();
const MAP_INFO_CACHE_LIMIT = 64;

export const fetchMapInfo = (hash: string): Promise<MapInfo | null> => {
  const cached = mapInfoCache.get(hash);
  if (cached) return cached;
  const request = fetchMapInfoUncached(hash);
  mapInfoCache.set(hash, request);
  while (mapInfoCache.size > MAP_INFO_CACHE_LIMIT) {
    const oldest = mapInfoCache.keys().next().value;
    if (oldest === undefined) break;
    mapInfoCache.delete(oldest);
  }
  // 失敗（null）はキャッシュせず、次回再試行できるようにする
  void request.then((info) => {
    if (info === null && mapInfoCache.get(hash) === request) {
      mapInfoCache.delete(hash);
    }
  });
  return request;
};

const fetchMapInfoUncached = async (
  hash: string,
): Promise<MapInfo | null> => {
  try {
    const response = await fetch(
      `${BEATSAVER_BASE_URL}/maps/hash/${encodeURIComponent(hash)}`,
    );
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!isRecord(data)) return null;
    const metadata = isRecord(data.metadata) ? data.metadata : {};
    const name = asString(data.name) ?? "";
    const bpm = metadata.bpm;
    // 要求した hash に対応するバージョンのカバーを使う。
    const versions = parseBeatSaverVersions(data);
    const version =
      versions.find(
        (candidate) => candidate.hash === hash.toUpperCase(),
      ) ?? versions[0];
    return {
      name,
      songName: asString(metadata.songName) ?? name,
      songAuthorName: asString(metadata.songAuthorName) ?? "",
      levelAuthorName: asString(metadata.levelAuthorName) ?? "",
      bpm: isFiniteNumber(bpm) && bpm > 0 ? bpm : null,
      coverURL: version?.coverURL ?? null,
    };
  } catch {
    return null;
  }
};

// ---- スコア ----

const parsePlayer = (raw: unknown): ReplayPlayer | null => {
  if (!isRecord(raw)) return null;
  const id =
    typeof raw.id === "string" && raw.id.length > 0
      ? raw.id
      : isPositiveInt(raw.id)
        ? String(raw.id)
        : null;
  const name = asString(raw.name);
  if (id === null || name === null) return null;
  return {
    id,
    name,
    country: asString(raw.country) ?? "",
    avatar: isAllowedHttpsUrl(raw.avatar, "scoresaber.com")
      ? raw.avatar
      : undefined,
  };
};

interface ParsedScore {
  scoreId: number;
  rank: number;
  accuracy: number;
  pp: number;
  hasReplay: boolean;
  mods: string[];
  player: ReplayPlayer;
}

const parseScoreRow = (row: unknown): ParsedScore | null => {
  if (!isRecord(row)) return null;
  const { id, rank, accuracy, pp, hasReplay, mods } = row;
  if (
    !isPositiveInt(id) ||
    !isPositiveInt(rank) ||
    // accuracy は 0–1 の割合（実 API で確認済み）。
    !isFiniteNumber(accuracy) ||
    accuracy < 0 ||
    accuracy > 1 ||
    !isFiniteNumber(pp) ||
    pp < 0 ||
    typeof hasReplay !== "boolean"
  ) {
    return null;
  }
  const player = parsePlayer(row.player);
  if (!player) return null;
  return {
    scoreId: id,
    rank,
    accuracy,
    pp,
    hasReplay,
    mods: Array.isArray(mods)
      ? mods.filter((mod): mod is string => typeof mod === "string")
      : [],
    player,
  };
};

/**
 * `GET /api/v2/players/{id}/scores/hash/{hash}/{mode}/{difficulty}`。
 * スコアが無ければ（404）null、それ以外の失敗は例外。
 * レスポンス形状が不正な場合も例外（静かに誤読しない）。
 */
export const fetchPlayerScore = async (
  playerId: string,
  hash: string,
  mode: string,
  difficulty: number,
): Promise<PlayerScoreInfo | null> => {
  let raw: unknown;
  try {
    raw = await client.get<unknown>(
      `/api/v2/players/${encodeURIComponent(playerId)}/scores/hash/` +
        `${encodeURIComponent(hash)}/${encodeURIComponent(mode)}/${difficulty}`,
    );
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const parsed = parseScoreRow(raw);
  if (!parsed) {
    throw new Error("unexpected player score response shape");
  }
  return parsed;
};

/**
 * プレイヤーがその譜面でプレイ済みの難易度（スコアがある難易度）を返す。
 * 難易度ごとのスコア特定エンドポイント（{@link fetchPlayerScore}）を
 * 候補分だけ並行に引く。候補は最大5件で、共有クライアントの
 * キャッシュ＋ペーシングを通るため、選択中難易度のスコア確認とも共有される。
 * 1件でも通信失敗したら例外（可否を誤判定しない）。
 */
export const fetchPlayedDifficulties = async (
  playerId: string,
  hash: string,
  mode: string,
  difficulties: number[],
): Promise<number[]> => {
  const scores = await Promise.all(
    difficulties.map((difficulty) =>
      fetchPlayerScore(playerId, hash, mode, difficulty),
    ),
  );
  return difficulties.filter((_, index) => scores[index] !== null);
};

/**
 * 選択する難易度を決める。played が null（制限なし）の場合は全候補、
 * 配列の場合はその中だけが選択可能。preferred（URL指定や現在の選択）が
 * 選択可能ならそれを、そうでなければ選択可能な中で一番高い難易度を返す。
 * 選択可能な難易度が無ければ null。
 */
export const pickSelectableDifficulty = (
  candidates: number[],
  played: number[] | null,
  preferred: number | null,
): number | null => {
  const selectable =
    played === null
      ? candidates
      : candidates.filter((difficulty) => played.includes(difficulty));
  if (selectable.length === 0) return null;
  if (preferred !== null && selectable.includes(preferred)) {
    return preferred;
  }
  return Math.max(...selectable);
};

/**
 * `GET /api/v2/leaderboards/hash/{hash}/{mode}/{difficulty}/scores`。
 * scope に国コード（"JP" 等）を渡すと国別リーダーボードになる
 * （ただし rank はグローバル順位のまま）。
 * 不正な行は除外する。
 */
export const fetchLeaderboardScores = async (
  hash: string,
  mode: string,
  difficulty: number,
  scope?: string,
): Promise<LeaderboardEntry[]> => {
  let normalizedScope: string | undefined;
  if (scope !== undefined) {
    normalizedScope = scope.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalizedScope)) {
      throw new Error(`invalid leaderboard scope "${scope}"`);
    }
  }
  const response = await client.get<unknown>(
    `/api/v2/leaderboards/hash/${encodeURIComponent(hash)}/` +
      `${encodeURIComponent(mode)}/${difficulty}/scores`,
    {
      limit: 100,
      page: 1,
      ...(normalizedScope ? { scope: normalizedScope } : {}),
    },
  );
  return asRowArray(response)
    .map(parseScoreRow)
    .filter((row): row is ParsedScore => row !== null);
};

// ---- リプレイ本体 ----

export type ReplayFetchErrorKind = "rateLimited" | "notFound" | "failed";

export class ReplayFetchError extends Error {
  readonly kind: ReplayFetchErrorKind;
  readonly status: number | null;
  /** 429 の Retry-After（ミリ秒）。読めなければ null。 */
  readonly retryAfterMs: number | null;

  constructor(
    kind: ReplayFetchErrorKind,
    status: number | null,
    retryAfterMs: number | null = null,
  ) {
    super(`replay fetch failed: ${kind} (status ${status ?? "network"})`);
    this.name = "ReplayFetchError";
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** .dat 本体のサイズ上限（実ファイルは 1.3MB 程度）。 */
const MAX_REPLAY_BYTES = 64 * 1024 * 1024;
/** .dat 取得のタイムアウト。 */
const REPLAY_FETCH_TIMEOUT_MS = 60_000;
/** リプレイ bytes キャッシュの上限（件数と合計バイト数）。 */
const REPLAY_CACHE_MAX_ENTRIES = 8;
const REPLAY_CACHE_MAX_BYTES = 64 * 1024 * 1024;

interface ReplayCacheEntry {
  request: Promise<Uint8Array>;
  /** 解決済みサイズ。未解決は null（evict 対象にしない）。 */
  size: number | null;
}

/**
 * scoreId → .dat バイト列のメモリキャッシュ（Promise ごと保持し、
 * 同時取得も 1 回にまとめる）。失敗した取得はキャッシュから外し、
 * 再試行できるようにする。件数・合計サイズの LRU 上限付き。
 */
const replayBytesCache = new Map<number, ReplayCacheEntry>();

const evictReplayCache = (): void => {
  let totalBytes = 0;
  for (const entry of replayBytesCache.values()) {
    totalBytes += entry.size ?? 0;
  }
  // Map の先頭が最も古い。未解決（in-flight）は evict しない。
  for (const [scoreId, entry] of replayBytesCache) {
    if (
      replayBytesCache.size <= REPLAY_CACHE_MAX_ENTRIES &&
      totalBytes <= REPLAY_CACHE_MAX_BYTES
    ) {
      break;
    }
    if (entry.size === null) continue;
    replayBytesCache.delete(scoreId);
    totalBytes -= entry.size;
  }
};

const parseRetryAfterMs = (response: Response): number | null => {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const retryAt = Date.parse(header);
  return Number.isNaN(retryAt) ? null : Math.max(0, retryAt - Date.now());
};

/** `GET /api/v2/scores/{scoreId}/replay` — .dat 本体（octet-stream）。 */
export const fetchReplayBytes = (scoreId: number): Promise<Uint8Array> => {
  if (!Number.isInteger(scoreId) || scoreId <= 0) {
    return Promise.reject(new ReplayFetchError("failed", null));
  }
  const cached = replayBytesCache.get(scoreId);
  if (cached) {
    // LRU 位置を更新する。
    replayBytesCache.delete(scoreId);
    replayBytesCache.set(scoreId, cached);
    return cached.request;
  }

  const request = (async (): Promise<Uint8Array> => {
    let response: Response;
    try {
      response = await fetch(
        `${SCORESABER_BASE_URL}/api/v2/scores/${scoreId}/replay`,
        // AbortSignal.timeout 未対応の古いブラウザではタイムアウトなし
        typeof AbortSignal.timeout === "function"
          ? { signal: AbortSignal.timeout(REPLAY_FETCH_TIMEOUT_MS) }
          : undefined,
      );
    } catch {
      throw new ReplayFetchError("failed", null);
    }
    if (!response.ok) {
      throw new ReplayFetchError(
        response.status === 429
          ? "rateLimited"
          : response.status === 404
            ? "notFound"
            : "failed",
        response.status,
        response.status === 429 ? parseRetryAfterMs(response) : null,
      );
    }
    const contentType = response.headers.get("content-type");
    if (
      contentType !== null &&
      !contentType.toLowerCase().includes("application/octet-stream")
    ) {
      // 200 で HTML エラーページ等が返るケースを弾く。
      throw new ReplayFetchError("failed", response.status);
    }
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_REPLAY_BYTES) {
      throw new ReplayFetchError("failed", response.status);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new ReplayFetchError("failed", null);
    }
    if (bytes.length > MAX_REPLAY_BYTES) {
      throw new ReplayFetchError("failed", response.status);
    }
    return bytes;
  })();

  const entry: ReplayCacheEntry = { request, size: null };
  replayBytesCache.set(scoreId, entry);
  request.then(
    (bytes) => {
      entry.size = bytes.length;
      evictReplayCache();
    },
    () => {
      if (replayBytesCache.get(scoreId) === entry) {
        replayBytesCache.delete(scoreId);
      }
    },
  );
  return request;
};
