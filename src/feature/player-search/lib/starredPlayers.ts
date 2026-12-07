/**
 * ☆（お気に入り）プレイヤーの永続化。
 *
 * Autocomplete の候補行にある ☆ ボタンで登録したプレイヤーを
 * localStorage に保存し、ブラウザを閉じて再度開いても復元する。
 * 保存順は「新しく登録したものが先頭」。上限を超えた分は末尾（最古）から破棄する。
 *
 * localStorage が使えない環境（プライベートモード等）ではすべての操作が
 * 静かに失敗し、呼び出し側はメモリ上の状態だけを維持すればよい。
 */
import type { Player } from "../../scoresaber/types/PlayerSearchResult";

export const STARRED_STORAGE_KEY = "pphunt-starred-players";
export const MAX_STARRED_PLAYERS = 20;

/** テストで差し替えられる最小限の Storage インターフェース。 */
export interface StarredStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** 保存済み JSON が壊れていても落ちないよう、必要な形だけ検証する。 */
const isStarredPlayerEntry = (value: unknown): value is Player => {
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

/** 保存されている ☆ プレイヤー一覧を先頭順で返す。壊れたデータは無視する。 */
export const readStarredPlayers = (storage: StarredStorage): Player[] => {
  try {
    const raw = storage.getItem(STARRED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const players: Player[] = [];
    for (const entry of parsed) {
      if (!isStarredPlayerEntry(entry)) continue;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      players.push(entry);
      if (players.length >= MAX_STARRED_PLAYERS) break;
    }
    return players;
  } catch {
    return [];
  }
};

const writeStarredPlayers = (
  storage: StarredStorage,
  players: Player[],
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
 * 追加時は上限を超える最古の登録を破棄する。
 */
export const toggleStarredPlayer = (
  storage: StarredStorage,
  player: Player,
): { players: Player[]; added: boolean } => {
  const current = readStarredPlayers(storage);
  const exists = current.some((starred) => starred.id === player.id);
  const next = exists
    ? current.filter((starred) => starred.id !== player.id)
    : [player, ...current].slice(0, MAX_STARRED_PLAYERS);
  writeStarredPlayers(storage, next);
  return { players: next, added: !exists };
};
