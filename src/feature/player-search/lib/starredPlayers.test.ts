import { describe, expect, it } from "vitest";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import {
  MAX_STARRED_PLAYERS,
  STARRED_STORAGE_KEY,
  applyLatestStarredPlayers,
  readStarredPlayers,
  starredDelta,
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

describe("starredPlayers 変動表示（Issue #38）", () => {
  const withStats = (
    player: Player,
    stats: Partial<Player["stats"]>,
  ): Player => ({ ...player, stats: { ...player.stats, ...stats } });

  it("登録時に基準スナップショットを記録する", () => {
    const storage = new FakeStorage();
    const player = withStats(makePlayer("p1", "Aoi Player"), {
      rank: 100,
      countryRank: 10,
      totalPP: 12_000.5,
    });
    const now = new Date("2026-12-16T00:00:00.000Z");

    const { players } = toggleStarredPlayer(storage, player, now);
    expect(players[0].snapshot).toEqual({
      baselineAt: "2026-12-16T00:00:00.000Z",
      rank: 100,
      countryRank: 10,
      totalPP: 12_000.5,
    });
    expect(readStarredPlayers(storage)[0].snapshot).toEqual(
      players[0].snapshot,
    );
  });

  it("既存登録（スナップショットなし）は初回取得値を基準として記録する", () => {
    const storage = new FakeStorage();
    const legacy = withStats(makePlayer("p1", "Aoi Player"), {
      rank: 100,
      countryRank: 10,
      totalPP: 12_000,
    });
    storage.setItem(STARRED_STORAGE_KEY, JSON.stringify([legacy]));

    const latest = withStats(legacy, {
      rank: 90,
      countryRank: 9,
      totalPP: 12_123,
    });
    const now = new Date("2026-12-16T00:00:00.000Z");
    const next = applyLatestStarredPlayers(
      storage,
      new Map([[latest.id, latest]]),
      now,
    );

    // 表示用情報は最新値になり、基準は初回取得値（変動は±0から始まる）。
    expect(next[0].stats.rank).toBe(90);
    expect(next[0].snapshot).toEqual({
      baselineAt: "2026-12-16T00:00:00.000Z",
      rank: 90,
      countryRank: 9,
      totalPP: 12_123,
    });
    expect(starredDelta(next[0], latest)).toEqual({
      baselineAt: "2026-12-16T00:00:00.000Z",
      ppDelta: 0,
      rankDelta: 0,
      countryRankDelta: 0,
    });
  });

  it("最新値反映で既存の基準は動かさず、変動を計算できる", () => {
    const storage = new FakeStorage();
    const registered = withStats(makePlayer("p1", "Aoi Player"), {
      rank: 100,
      countryRank: 10,
      totalPP: 12_000.4,
    });
    toggleStarredPlayer(
      storage,
      registered,
      new Date("2026-12-01T00:00:00.000Z"),
    );

    const latest = withStats(registered, {
      rank: 86,
      countryRank: 12,
      totalPP: 12_123.6,
    });
    const next = applyLatestStarredPlayers(
      storage,
      new Map([[latest.id, latest]]),
      new Date("2026-12-16T00:00:00.000Z"),
    );

    expect(next[0].snapshot?.baselineAt).toBe("2026-12-01T00:00:00.000Z");
    expect(starredDelta(next[0], latest)).toEqual({
      baselineAt: "2026-12-01T00:00:00.000Z",
      ppDelta: 123,
      rankDelta: 14,
      countryRankDelta: -2,
    });
  });

  it("最新値が取れなかった登録はそのまま残り、変動は null", () => {
    const storage = new FakeStorage();
    const legacy = makePlayer("p1", "Aoi Player");
    storage.setItem(STARRED_STORAGE_KEY, JSON.stringify([legacy]));

    const next = applyLatestStarredPlayers(storage, new Map());
    expect(next).toHaveLength(1);
    expect(next[0].snapshot).toBeUndefined();
    expect(starredDelta(next[0], legacy)).toBeNull();
  });

  it("壊れたスナップショットだけを落として登録は残す", () => {
    const storage = new FakeStorage();
    const entry = {
      ...makePlayer("p1", "Aoi Player"),
      snapshot: { baselineAt: 42, rank: "100" },
    };
    storage.setItem(STARRED_STORAGE_KEY, JSON.stringify([entry]));

    const stored = readStarredPlayers(storage);
    expect(stored).toHaveLength(1);
    expect(stored[0].snapshot).toBeUndefined();
  });
});
