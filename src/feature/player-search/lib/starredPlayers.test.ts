import { describe, expect, it } from "vitest";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import {
  MAX_STARRED_PLAYERS,
  STARRED_STORAGE_KEY,
  readStarredPlayers,
  toggleStarredPlayer,
  type StarredStorage,
} from "./starredPlayers";

class FakeStorage implements StarredStorage {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

class ThrowingStorage implements StarredStorage {
  getItem(): string | null {
    throw new Error("storage disabled");
  }

  setItem(): void {
    throw new Error("storage full");
  }
}

const makePlayer = (id: string, name: string): Player => ({
  id,
  name,
  playerNameInGame: name,
  country: "JP",
  role: null,
  avatar: `https://example.com/${id}.png`,
  avatarVersion: 1,
  permissions: 0,
  banned: false,
  silenced: false,
  inactive: false,
  stats: {
    realmId: 1,
    realmName: "Global",
    rank: 1,
    countryRank: 1,
    rankChange: null,
    totalPP: 100,
    plusOnePP: 1,
    totalScore: "1",
    totalRankedScore: "1",
    totalPlayedLeaderboards: 1,
    totalPlayedRankedLeaderboards: 1,
    totalSubmittedPlays: 1,
    totalReplayViews: 0,
    averageAccuracy: 95,
    weightedAverageAccuracy: 95,
    completionAccuracy: 95,
    device: null,
  },
});

describe("starredPlayers", () => {
  it("登録・再読込・解除を localStorage 経由で行える", () => {
    const storage = new FakeStorage();
    const player = makePlayer("p1", "Aoi Player");

    const { players, added } = toggleStarredPlayer(storage, player);
    expect(added).toBe(true);
    expect(players.map(({ id }) => id)).toEqual(["p1"]);
    expect(readStarredPlayers(storage).map(({ id }) => id)).toEqual(["p1"]);

    const { players: afterUnstar, added: addedAgain } = toggleStarredPlayer(
      storage,
      player,
    );
    expect(addedAgain).toBe(false);
    expect(afterUnstar).toEqual([]);
    expect(readStarredPlayers(storage)).toEqual([]);
  });

  it("新しく登録したものが先頭になり、上限を超えると最古が破棄される", () => {
    const storage = new FakeStorage();
    const players: Player[] = [];
    for (let i = 0; i < MAX_STARRED_PLAYERS + 3; i += 1) {
      const { players: next } = toggleStarredPlayer(
        storage,
        makePlayer(`p${i}`, `Player ${i}`),
      );
      players.push(...next.filter((player) => !players.includes(player)));
    }

    const stored = readStarredPlayers(storage);
    expect(stored).toHaveLength(MAX_STARRED_PLAYERS);
    // 直近に登録した p23, p22 が先頭で、最古の p0〜p2 は破棄されている。
    expect(stored[0].id).toBe("p22");
    expect(stored.map(({ id }) => id)).not.toContain("p0");
  });

  it("壊れた JSON や不正なエントリは無視して落ちない", () => {
    const storage = new FakeStorage();
    storage.setItem(STARRED_STORAGE_KEY, "{not json");
    expect(readStarredPlayers(storage)).toEqual([]);

    const valid = makePlayer("p1", "Aoi Player");
    storage.setItem(
      STARRED_STORAGE_KEY,
      JSON.stringify([{ id: 42 }, null, valid, { ...valid }]),
    );
    expect(readStarredPlayers(storage).map(({ id }) => id)).toEqual(["p1"]);
  });

  it("ストレージが使えない環境でも読み書きが失敗しない", () => {
    const throwing = new ThrowingStorage();
    expect(readStarredPlayers(throwing)).toEqual([]);

    const { players, added } = toggleStarredPlayer(
      throwing,
      makePlayer("p1", "Aoi Player"),
    );
    expect(added).toBe(true);
    expect(players).toHaveLength(1);
  });
});
