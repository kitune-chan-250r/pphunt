import { sharedScoreSaberClient } from "./scoreSaberClient";
import { usePlayerRepository } from "./usePlayerRepository";
import { usePlayerScoreRepository } from "./usePlayerScoreRepository";
import { useLeaderboardRepository } from "./useLeaderboardRepository";
import type { Player } from "../types/PlayerSearchResult";

export interface ScoreSaberInterface {
  /** Kept for existing callers: thin wrapper over the player repository. */
  searchPlayers: (searchString: string) => Promise<Player[]>;
  playerRepository: ReturnType<typeof usePlayerRepository>;
  playerScoreRepository: ReturnType<typeof usePlayerScoreRepository>;
  leaderboardRepository: ReturnType<typeof useLeaderboardRepository>;
}

/**
 * Data-access layer for ScoreSaber API v2.
 * Uses the app-wide shared client so its cache, in-flight sharing, and
 * request pacing are shared with other features (e.g. replay analysis).
 */
export const useScoreSaber = (): ScoreSaberInterface => {
  const playerRepository = usePlayerRepository(sharedScoreSaberClient);
  const playerScoreRepository = usePlayerScoreRepository(sharedScoreSaberClient);
  const leaderboardRepository = useLeaderboardRepository(sharedScoreSaberClient);

  return {
    searchPlayers: (searchString: string) =>
      playerRepository.searchPlayers(searchString),
    playerRepository,
    playerScoreRepository,
    leaderboardRepository,
  };
};
