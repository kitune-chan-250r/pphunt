/**
 * ☆（お気に入り）プレイヤーの永続化。
 *
 * Autocomplete の候補行にある ☆ ボタンで登録したプレイヤーを
 * localStorage に保存し、ブラウザを閉じて再度開いても復元する。
 * 保存順は「新しく登録したものが先頭」。上限を超えた分は末尾（最古）から破棄する。
 *
 * 各エントリは変動表示の基準（スナップショット）を持つ。新規登録時は
 * 登録時点の値を、スナップショット導入前の既存登録は初回に最新値を
 * 取得できた時点の値を基準として記録する（Issue #38 の決定事項）。
 *
 * localStorage が使えない環境（プライベートモード等）ではすべての操作が
 * 静かに失敗し、呼び出し側はメモリ上の状態だけを維持すればよい。
 */
import type { Player } from "../../scoresaber/types/PlayerSearchResult";

export const STARRED_STORAGE_KEY = "pphunt-starred-players";
export const MAX_STARRED_PLAYERS = 20;

/** 変動表示の基準値。baselineAt は基準を記録した日時（ISO 8601）。 */
export interface StarredSnapshot {
  baselineAt: string;
  rank: number;
  countryRank: number;
  totalPP: number;
}

/** 保存される ☆ プレイヤー。snapshot は導入前の既存登録では欠ける。 */
export type StarredPlayer = Player & { snapshot?: StarredSnapshot };

/** 基準値に対する変動。順位は改善（数値が小さくなる）を正とする。 */
export interface StarredDelta {
  baselineAt: string;
  /** 合計PPの差（整数丸め）。 */
  ppDelta: number;
  /** グローバル順位の変動（正 = 上昇）。 */
  rankDelta: number;
  /** 国別順位の変動（正 = 上昇）。 */
  countryRankDelta: number;
}

/** テストで差し替えられる最小限の Storage インターフェース。 */
export interface StarredStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isStarredSnapshot = (value: unknown): value is StarredSnapshot => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<StarredSnapshot>;
  return (
    isNonEmptyString(candidate.baselineAt) &&
    typeof candidate.rank === "number" &&
    typeof candidate.countryRank === "number" &&
    typeof candidate.totalPP === "number"
  );
};

/** 保存済み JSON が壊れていても落ちないよう、必要な形だけ検証する。 */
const isStarredPlayerEntry = (value: unknown): value is StarredPlayer => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<Player>;
  return (
    isNonEmptyString(candidate.id) &&
    isNonEmptyString(candidate.name) &&
    typeof candidate.avatar === "string" &&
    typeof candidate.country === "string" &&
    typeof candidate.stats === "object" &&
    candidate.stats !== null &&
    typeof candidate.stats.rank === "number"
  );
};

/** プレイヤーの現在値から基準スナップショットを作る。 */
export const snapshotOf = (player: Player, now: Date): StarredSnapshot => ({
  baselineAt: now.toISOString(),
  rank: player.stats.rank,
  countryRank: player.stats.countryRank,
  totalPP: player.stats.totalPP,
});

/** 保存されている ☆ プレイヤー一覧を先頭順で返す。壊れたデータは無視する。 */
export const readStarredPlayers = (storage: StarredStorage): StarredPlayer[] => {
  try {
    const raw = storage.getItem(STARRED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const players: StarredPlayer[] = [];
    for (const entry of parsed) {
      if (!isStarredPlayerEntry(entry)) continue;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      // 壊れたスナップショットだけを落とし、登録自体は残す。
      const { snapshot, ...player } = entry;
      players.push(
        isStarredSnapshot(snapshot) ? { ...player, snapshot } : player,
      );
      if (players.length >= MAX_STARRED_PLAYERS) break;
    }
    return players;
  } catch {
    return [];
  }
};

const writeStarredPlayers = (
  storage: StarredStorage,
  players: StarredPlayer[],
): void => {
  try {
    storage.setItem(
      STARRED_STORAGE_KEY,
      JSON.stringify(players.slice(0, MAX_STARRED_PLAYERS)),
    );
  } catch {
    // 保存容量超過やストレージ不可でも例外を投げない。
  }
};

/**
 * ☆ をトグルする。登録済みなら解除し、未登録なら先頭へ追加する。
 * 追加時は登録時点の値を基準スナップショットとして記録し、
 * 上限を超える最古の登録を破棄する。
 */
export const toggleStarredPlayer = (
  storage: StarredStorage,
  player: Player,
  now: Date = new Date(),
): { players: StarredPlayer[]; added: boolean } => {
  const current = readStarredPlayers(storage);
  const exists = current.some((starred) => starred.id === player.id);
  const next = exists
    ? current.filter((starred) => starred.id !== player.id)
    : [{ ...player, snapshot: snapshotOf(player, now) }, ...current].slice(
        0,
        MAX_STARRED_PLAYERS,
      );
  writeStarredPlayers(storage, next);
  return { players: next, added: !exists };
};

/**
 * 取得した最新値を保存済みエントリへ反映する。
 *
 * - 表示用のプレイヤー情報（名前・アバター・順位など）を最新値で更新する
 * - スナップショットが無い既存登録は、初回取得値を基準として記録する
 * - 既存のスナップショットは保持する（基準は動かさない）
 *
 * 最新値が取れなかったプレイヤーはそのまま残る。
 */
export const applyLatestStarredPlayers = (
  storage: StarredStorage,
  latestById: ReadonlyMap<string, Player>,
  now: Date = new Date(),
): StarredPlayer[] => {
  const current = readStarredPlayers(storage);
  const next = current.map((entry) => {
    const latest = latestById.get(entry.id);
    if (!latest) return entry;
    return {
      ...latest,
      snapshot: entry.snapshot ?? snapshotOf(latest, now),
    };
  });
  writeStarredPlayers(storage, next);
  return next;
};

/**
 * 基準スナップショットに対する最新値の変動。
 * スナップショットが無い（未移行）場合は null。
 */
export const starredDelta = (
  entry: StarredPlayer,
  latest: Player,
): StarredDelta | null => {
  const { snapshot } = entry;
  if (!snapshot) return null;
  return {
    baselineAt: snapshot.baselineAt,
    ppDelta: Math.round(latest.stats.totalPP - snapshot.totalPP),
    rankDelta: snapshot.rank - latest.stats.rank,
    countryRankDelta: snapshot.countryRank - latest.stats.countryRank,
  };
};
