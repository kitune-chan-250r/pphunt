import { useCallback, useEffect, useRef, useState } from "react";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import { useScoreSaber } from "../../scoresaber/hooks/useScoreSaber";
import {
  applyLatestStarredPlayers,
  readStarredPlayers,
  snapshotOf,
  toggleStarredPlayer,
  type StarredPlayer,
  type StarredStorage,
} from "../lib/starredPlayers";

/** 検索APIの最低文字数。これ未満の名前は最新値を取得できない。 */
const MIN_SEARCH_NAME_LENGTH = 3;
/** 同名プレイヤーが多い場合でも本人を含みやすくするための取得件数。 */
const SEARCH_LIMIT = 20;
/** 一覧を開くたびに再取得しないためのセッション内キャッシュ期間。 */
const LATEST_CACHE_TTL_MS = 5 * 60 * 1000;

export interface StarredPlayersInterface {
  /** 新しく登録したものが先頭の ☆ プレイヤー一覧。 */
  starredPlayers: StarredPlayer[];
  /** 取得済みの最新値（プレイヤーID → 最新の Player）。 */
  latestById: ReadonlyMap<string, Player>;
  isStarred: (playerId: string) => boolean;
  /** ☆ をトグルし、登録なら true / 解除なら false を返す。 */
  toggleStar: (player: Player) => boolean;
  /**
   * ☆ 一覧の最新値を検索APIで取得し、表示と基準スナップショットへ反映する。
   * 一覧を開いたタイミングで呼ぶ想定。取得失敗は個別に無視する。
   */
  refreshStarred: () => void;
}

/**
 * ☆（お気に入り）プレイヤーの状態。localStorage に永続化し、
 * ブラウザを閉じて再度開いても復元する。
 */
export const useStarredPlayers = (
  storage: StarredStorage | null = typeof window !== "undefined"
    ? window.localStorage
    : null,
): StarredPlayersInterface => {
  const { playerRepository } = useScoreSaber();
  const [starredPlayers, setStarredPlayers] = useState<StarredPlayer[]>(() =>
    storage ? readStarredPlayers(storage) : [],
  );
  const [latestById, setLatestById] = useState<ReadonlyMap<string, Player>>(
    new Map(),
  );
  const latestCache = useRef(new Map<string, { at: number; player: Player }>());
  const refreshInFlight = useRef(false);
  // refreshStarred から最新の登録一覧を読むための参照。
  const starredRef = useRef(starredPlayers);
  useEffect(() => {
    starredRef.current = starredPlayers;
  }, [starredPlayers]);

  const isStarred = useCallback(
    (playerId: string) =>
      starredPlayers.some((starred) => starred.id === playerId),
    [starredPlayers],
  );

  const toggleStar = useCallback(
    (player: Player): boolean => {
      if (!storage) {
        // ストレージが使えない環境ではメモリ上だけでトグルする。
        const exists = starredPlayers.some(
          (starred) => starred.id === player.id,
        );
        setStarredPlayers(
          exists
            ? starredPlayers.filter((starred) => starred.id !== player.id)
            : [
                { ...player, snapshot: snapshotOf(player, new Date()) },
                ...starredPlayers,
              ],
        );
        return !exists;
      }

      const { players, added } = toggleStarredPlayer(storage, player);
      setStarredPlayers(players);
      return added;
    },
    [starredPlayers, storage],
  );

  const refreshStarred = useCallback(() => {
    if (refreshInFlight.current) return;
    const now = Date.now();
    const targets = starredRef.current.filter((entry) => {
      if (entry.name.length < MIN_SEARCH_NAME_LENGTH) return false;
      const cached = latestCache.current.get(entry.id);
      return !cached || now - cached.at >= LATEST_CACHE_TTL_MS;
    });
    if (targets.length === 0) return;

    refreshInFlight.current = true;
    // 同名の登録が複数あっても検索は名前ごとに1回で済ませる。
    const names = [...new Set(targets.map((entry) => entry.name))];
    void Promise.allSettled(
      names.map((name) => playerRepository.searchPlayers(name, SEARCH_LIMIT)),
    )
      .then((results) => {
        const fetched = new Map<string, Player>();
        for (const result of results) {
          if (result.status !== "fulfilled") continue;
          for (const player of result.value) {
            if (targets.some((entry) => entry.id === player.id)) {
              fetched.set(player.id, player);
            }
          }
        }
        if (fetched.size === 0) return;

        const fetchedAt = Date.now();
        for (const [id, player] of fetched) {
          latestCache.current.set(id, { at: fetchedAt, player });
        }
        setLatestById((prev) => new Map([...prev, ...fetched]));

        if (storage) {
          // 取得中に登録解除された分は、保存側の最新状態を読み直すことで守る。
          setStarredPlayers(applyLatestStarredPlayers(storage, fetched));
        } else {
          setStarredPlayers((prev) =>
            prev.map((entry) => {
              const latest = fetched.get(entry.id);
              if (!latest) return entry;
              return {
                ...latest,
                snapshot: entry.snapshot ?? snapshotOf(latest, new Date()),
              };
            }),
          );
        }
      })
      .finally(() => {
        refreshInFlight.current = false;
      });
  }, [playerRepository, storage]);

  return { starredPlayers, latestById, isStarred, toggleStar, refreshStarred };
};
