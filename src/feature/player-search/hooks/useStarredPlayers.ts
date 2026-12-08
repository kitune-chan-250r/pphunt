import { useCallback, useState } from "react";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import {
  readStarredPlayers,
  toggleStarredPlayer,
  type StarredStorage,
} from "../lib/starredPlayers";

export interface StarredPlayersInterface {
  /** 新しく登録したものが先頭の ☆ プレイヤー一覧。 */
  starredPlayers: Player[];
  isStarred: (playerId: string) => boolean;
  /** ☆ をトグルし、登録なら true / 解除なら false を返す。 */
  toggleStar: (player: Player) => boolean;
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
  const [starredPlayers, setStarredPlayers] = useState<Player[]>(() =>
    storage ? readStarredPlayers(storage) : [],
  );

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
            : [player, ...starredPlayers],
        );
        return !exists;
      }

      const { players, added } = toggleStarredPlayer(storage, player);
      setStarredPlayers(players);
      return added;
    },
    [starredPlayers, storage],
  );

  return { starredPlayers, isStarred, toggleStar };
};
