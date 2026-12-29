import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 共有 ScoreSaber クライアントをモックし、境界の型検証・エラー種別を検証する。
const { clientGet } = vi.hoisted(() => ({ clientGet: vi.fn() }));
vi.mock("../../scoresaber/hooks/scoreSaberClient", () => ({
  SCORESABER_BASE_URL: "/api/scoresaber",
  sharedScoreSaberClient: { get: clientGet, clearCache: vi.fn() },
  isNotFound: (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    (error as { status?: number }).status === 404,
}));

import {
  ReplayFetchError,
  difficultyLabel,
  extractMapHash,
  fetchDifficulties,
  fetchLeaderboardScores,
  fetchMapInfo,
  fetchPlayedDifficulties,
  fetchPlayerScore,
  fetchReplayBytes,
  pickSelectableDifficulty,
  resolveMapHashInput,
} from "./replayApi";

const HASH = "0123456789ABCDEF0123456789ABCDEF01234567";

const httpError = (status: number): Error & { status: number } =>
  Object.assign(new Error(`HTTP ${status}`), { status });

const validScoreRow = (overrides: Record<string, unknown> = {}) => ({
  id: 85639541,
  rank: 8,
  accuracy: 0.9465126294990225,
  pp: 601.671,
  mods: [],
  hasReplay: true,
  player: {
    id: "1477469542377599",
    name: "Marsh_era",
    country: "JP",
    avatar: "https://cdn.scoresaber.com/avatars/1477469542377599.jpg",
  },
  ...overrides,
});

beforeEach(() => {
  clientGet.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("extractMapHash", () => {
  it("hash そのものを大文字化して返す", () => {
    expect(extractMapHash(HASH.toLowerCase())).toBe(HASH);
    expect(extractMapHash(`  ${HASH}  `)).toBe(HASH);
  });

  it("URL 貼り付けから hash を抽出する", () => {
    expect(
      extractMapHash(`https://beatsaver.com/maps/${HASH.toLowerCase()}`),
    ).toBe(HASH);
    expect(
      extractMapHash(
        `https://scoresaber.com/leaderboard/hash/${HASH}?difficulty=9`,
      ),
    ).toBe(HASH);
  });

  it("custom_level_ 形式から抽出する", () => {
    expect(extractMapHash(`custom_level_${HASH}`)).toBe(HASH);
  });

  it("40 桁 hex が無ければ null", () => {
    expect(extractMapHash("")).toBeNull();
    expect(extractMapHash("https://beatsaver.com/maps/abc123")).toBeNull();
    expect(extractMapHash("zzzz")).toBeNull();
  });
});

describe("difficultyLabel", () => {
  it("既知の難易度値を表示名にする", () => {
    expect(difficultyLabel(1)).toBe("Easy");
    expect(difficultyLabel(3)).toBe("Normal");
    expect(difficultyLabel(5)).toBe("Hard");
    expect(difficultyLabel(7)).toBe("Expert");
    expect(difficultyLabel(9)).toBe("Expert+");
  });

  it("未知の値は数値のまま", () => {
    expect(difficultyLabel(4)).toBe("4");
  });
});

describe("fetchDifficulties", () => {
  it("素の配列レスポンス（実 API 形）を読める", async () => {
    clientGet.mockResolvedValue([
      { id: 629321, difficulty: 1, gameMode: "SoloStandard", rawDifficulty: "_Easy_SoloStandard" },
      { id: 629325, difficulty: 9, gameMode: "SoloStandard", rawDifficulty: "_ExpertPlus_SoloStandard" },
    ]);
    const result = await fetchDifficulties(HASH);
    expect(result).toHaveLength(2);
    expect(result?.[1]).toEqual({
      id: 629325,
      difficulty: 9,
      gameMode: "SoloStandard",
      rawDifficulty: "_ExpertPlus_SoloStandard",
    });
    expect(clientGet).toHaveBeenCalledWith(
      `/api/v2/leaderboards/hash/${HASH}`,
    );
  });

  it("{data} envelope でも読め、不正行は除外される", async () => {
    clientGet.mockResolvedValue({
      data: [
        { id: 1, difficulty: 9, gameMode: "SoloStandard", rawDifficulty: "_ExpertPlus_SoloStandard" },
        { id: "bad", difficulty: 9, gameMode: "SoloStandard", rawDifficulty: "x" },
        { id: 2, difficulty: Number.NaN, gameMode: "SoloStandard", rawDifficulty: "x" },
        { id: 3, difficulty: 7, gameMode: "", rawDifficulty: "x" },
        null,
        "garbage",
      ],
    });
    const result = await fetchDifficulties(HASH);
    expect(result?.map((row) => row.id)).toEqual([1]);
  });

  it("404 は null、その他の失敗は例外", async () => {
    clientGet.mockRejectedValueOnce(httpError(404));
    await expect(fetchDifficulties(HASH)).resolves.toBeNull();
    clientGet.mockRejectedValueOnce(httpError(500));
    await expect(fetchDifficulties(HASH)).rejects.toThrowError("HTTP 500");
    clientGet.mockRejectedValueOnce(httpError(429));
    await expect(fetchDifficulties(HASH)).rejects.toThrowError("HTTP 429");
  });

  it("トップレベル形状が不正なら例外", async () => {
    clientGet.mockResolvedValue({ unexpected: true });
    await expect(fetchDifficulties(HASH)).rejects.toThrowError(
      /unexpected API response shape/,
    );
  });
});

describe("fetchLeaderboardScores", () => {
  it("scope を付与し、envelope の data を型検証して返す", async () => {
    clientGet.mockResolvedValue({
      data: [validScoreRow()],
      metadata: { page: 1, itemsPerPage: 100, totalItems: 24, totalPages: 1 },
      playerScore: null,
    });
    const result = await fetchLeaderboardScores(HASH, "SoloStandard", 9, "JP");
    expect(clientGet).toHaveBeenCalledWith(
      `/api/v2/leaderboards/hash/${HASH}/SoloStandard/9/scores`,
      { limit: 100, page: 1, scope: "JP" },
    );
    expect(result).toHaveLength(1);
    expect(result[0].scoreId).toBe(85639541);
    expect(result[0].accuracy).toBeCloseTo(0.9465);
    expect(result[0].player.name).toBe("Marsh_era");
  });

  it("scope 省略時は scope パラメータを付けない", async () => {
    clientGet.mockResolvedValue({ data: [] });
    await fetchLeaderboardScores(HASH, "SoloStandard", 9);
    expect(clientGet).toHaveBeenCalledWith(expect.any(String), {
      limit: 100,
      page: 1,
    });
  });

  it("不正な scope は例外", async () => {
    await expect(
      fetchLeaderboardScores(HASH, "SoloStandard", 9, "JPN"),
    ).rejects.toThrowError(/invalid leaderboard scope/);
    expect(clientGet).not.toHaveBeenCalled();
  });

  it("不正行（型・範囲・player 欠落）は除外され、avatar は許可ホストのみ", async () => {
    clientGet.mockResolvedValue({
      data: [
        validScoreRow(),
        validScoreRow({ id: 2, accuracy: 94.65 }), // パーセント値は範囲外
        validScoreRow({ id: 3, pp: Number.NaN }),
        validScoreRow({ id: 4, hasReplay: "yes" }),
        validScoreRow({ id: 5, player: null }),
        validScoreRow({
          id: 6,
          mods: ["NF", 42, "DA"],
          player: {
            id: "999",
            name: "Evil",
            country: "JP",
            avatar: "https://evil.example.com/x.jpg",
          },
        }),
        validScoreRow({
          id: 7,
          player: {
            id: "998",
            name: "Http",
            country: "JP",
            avatar: "http://cdn.scoresaber.com/x.jpg",
          },
        }),
      ],
    });
    const result = await fetchLeaderboardScores(HASH, "SoloStandard", 9);
    expect(result.map((row) => row.scoreId)).toEqual([85639541, 6, 7]);
    expect(result[1].mods).toEqual(["NF", "DA"]);
    expect(result[1].player.avatar).toBeUndefined();
    expect(result[2].player.avatar).toBeUndefined();
  });
});

describe("fetchPlayerScore", () => {
  it("フラットな Score を返す", async () => {
    clientGet.mockResolvedValue(validScoreRow());
    const result = await fetchPlayerScore("123", HASH, "SoloStandard", 9);
    expect(result?.scoreId).toBe(85639541);
    expect(result?.hasReplay).toBe(true);
  });

  it("404 は null、形状不正は例外", async () => {
    clientGet.mockRejectedValueOnce(httpError(404));
    await expect(
      fetchPlayerScore("123", HASH, "SoloStandard", 9),
    ).resolves.toBeNull();
    clientGet.mockResolvedValueOnce({ id: "bad" });
    await expect(
      fetchPlayerScore("123", HASH, "SoloStandard", 9),
    ).rejects.toThrowError(/unexpected player score/);
  });
});

describe("fetchPlayedDifficulties", () => {
  it("スコアがある難易度だけを返す", async () => {
    clientGet.mockImplementation((path: string) =>
      path.endsWith("/7")
        ? Promise.resolve(validScoreRow())
        : Promise.reject(httpError(404)),
    );
    await expect(
      fetchPlayedDifficulties("123", HASH, "SoloStandard", [5, 7, 9]),
    ).resolves.toEqual([7]);
    expect(clientGet).toHaveBeenCalledTimes(3);
  });

  it("404以外の失敗は例外（可否を誤判定しない）", async () => {
    clientGet.mockImplementation((path: string) =>
      path.endsWith("/9")
        ? Promise.reject(httpError(500))
        : Promise.resolve(validScoreRow()),
    );
    await expect(
      fetchPlayedDifficulties("123", HASH, "SoloStandard", [7, 9]),
    ).rejects.toThrow();
  });
});

describe("pickSelectableDifficulty", () => {
  it("プレイ済みの中で一番高い難易度を既定にする", () => {
    expect(pickSelectableDifficulty([5, 7, 9], [5, 7], null)).toBe(7);
    expect(pickSelectableDifficulty([5, 7, 9], [9], null)).toBe(9);
  });

  it("希望（URL指定・現在の選択）がプレイ済みならそれを保つ", () => {
    expect(pickSelectableDifficulty([5, 7, 9], [5, 7, 9], 5)).toBe(5);
    // 未プレイの希望はプレイ済みの最高へ寄せる
    expect(pickSelectableDifficulty([5, 7, 9], [5, 7], 9)).toBe(7);
  });

  it("制限なし（A未選択）は全候補から選び、選択可能が無ければ null", () => {
    expect(pickSelectableDifficulty([5, 7, 9], null, null)).toBe(9);
    expect(pickSelectableDifficulty([5, 7, 9], [], null)).toBeNull();
    expect(pickSelectableDifficulty([], null, null)).toBeNull();
  });
});

describe("fetchMapInfo", () => {
  const stubFetchJson = (body: unknown, ok = true) => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok,
      json: () => Promise.resolve(body),
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("譜面情報を返し、coverURL は BeatSaver CDN のみ通す", async () => {
    stubFetchJson({
      name: "celtix - Simulated Reality",
      metadata: {
        songName: "Simulated Reality",
        songAuthorName: "celtix",
        levelAuthorName: "Bitz",
        bpm: 336,
      },
      versions: [
        {
          hash: HASH.toLowerCase(),
          state: "Published",
          createdAt: "2024-10-21T22:36:14.755878Z",
          coverURL: `https://cfcdn.beatsaver.com/${HASH.toLowerCase()}.jpg`,
        },
      ],
    });
    const info = await fetchMapInfo(HASH);
    expect(info?.songName).toBe("Simulated Reality");
    expect(info?.bpm).toBe(336);
    expect(info?.coverURL).toContain("cfcdn.beatsaver.com");
  });

  it("許可外ホスト・http の coverURL は null になる", async () => {
    const evilHash = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    stubFetchJson({
      name: "x",
      metadata: { songName: "x", bpm: "fast" },
      versions: [
        {
          hash: evilHash.toLowerCase(),
          state: "Published",
          createdAt: "2024-01-01T00:00:00Z",
          coverURL: "https://evil.example.com/cover.jpg",
        },
      ],
    });
    const info = await fetchMapInfo(evilHash);
    expect(info?.coverURL).toBeNull();
    expect(info?.bpm).toBeNull();
  });

  it("失敗時は null（キャッシュされず再試行できる）", async () => {
    const failHash = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    stubFetchJson({}, false);
    await expect(fetchMapInfo(failHash)).resolves.toBeNull();
    stubFetchJson({ name: "retry", metadata: {}, versions: [] });
    await expect(fetchMapInfo(failHash)).resolves.toMatchObject({
      name: "retry",
    });
  });
});

describe("resolveMapHashInput", () => {
  it("40 桁 hex はそのまま抽出する（fetch しない）", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(resolveMapHashInput(`custom_level_${HASH}`)).resolves.toBe(
      HASH,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("BeatSaver 短縮キー URL を最新公開バージョンの hash に解決する", async () => {
    const oldHash = "1111111111111111111111111111111111111111";
    const newHash = "2222222222222222222222222222222222222222";
    const draftHash = "3333333333333333333333333333333333333333";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          id: "3af69",
          versions: [
            { hash: newHash.toLowerCase(), state: "Published", createdAt: "2025-06-01T00:00:00Z" },
            { hash: oldHash.toLowerCase(), state: "Published", createdAt: "2024-01-01T00:00:00Z" },
            { hash: draftHash.toLowerCase(), state: "Unpublished", createdAt: "2026-01-01T00:00:00Z" },
          ],
        }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      resolveMapHashInput("https://beatsaver.com/maps/3af69"),
    ).resolves.toBe(newHash);
    expect(fetchMock).toHaveBeenCalledWith("/api/beatsaver/maps/id/3af69");
    // キャッシュされ 2 回目は fetch しない
    await expect(
      resolveMapHashInput("https://www.beatsaver.com/maps/3af69?x=1"),
    ).resolves.toBe(newHash);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("解決不可（404・不正入力）は null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, json: () => Promise.resolve({}) }),
    );
    await expect(
      resolveMapHashInput("https://beatsaver.com/maps/zzzz9"),
    ).resolves.toBeNull();
    await expect(resolveMapHashInput("hello")).resolves.toBeNull();
    await expect(resolveMapHashInput("")).resolves.toBeNull();
    await expect(
      resolveMapHashInput("https://example.com/maps/3af69"),
    ).resolves.toBeNull();
    await expect(
      resolveMapHashInput("https://evil.example.com/beatsaver.com/maps/3af69"),
    ).resolves.toBeNull();
  });
});

describe("fetchReplayBytes", () => {
  const okResponse = (bytes: Uint8Array) => ({
    ok: true,
    status: 200,
    headers: new Headers({
      "content-type": "application/octet-stream",
      "content-length": String(bytes.length),
    }),
    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(0)),
  });

  it("取得でき、同時・再取得はキャッシュで集約される", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse(Uint8Array.from([1, 2, 3])));
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([
      fetchReplayBytes(1001),
      fetchReplayBytes(1001),
    ]);
    expect(a).toEqual(Uint8Array.from([1, 2, 3]));
    expect(b).toBe(a);
    await fetchReplayBytes(1001);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/scoresaber/api/v2/scores/1001/replay",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("429 は rateLimited + Retry-After、404 は notFound", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "120" }),
      }),
    );
    const rateLimited = await fetchReplayBytes(2001).catch(
      (error: unknown) => error,
    );
    expect(rateLimited).toBeInstanceOf(ReplayFetchError);
    expect(rateLimited).toMatchObject({
      kind: "rateLimited",
      status: 429,
      retryAfterMs: 120_000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
      }),
    );
    await expect(fetchReplayBytes(2002)).rejects.toMatchObject({
      kind: "notFound",
      status: 404,
    });
  });

  it("失敗はキャッシュされず再試行できる", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers(),
      })
      .mockResolvedValueOnce(okResponse(Uint8Array.from([9])));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchReplayBytes(2003)).rejects.toMatchObject({
      kind: "failed",
    });
    await expect(fetchReplayBytes(2003)).resolves.toEqual(
      Uint8Array.from([9]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("Content-Type が octet-stream でない 200 は failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/html" }),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
      }),
    );
    await expect(fetchReplayBytes(2004)).rejects.toMatchObject({
      kind: "failed",
    });
  });

  it("Content-Length が上限超えなら failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({
          "content-type": "application/octet-stream",
          "content-length": String(1024 * 1024 * 1024),
        }),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
      }),
    );
    await expect(fetchReplayBytes(2005)).rejects.toMatchObject({
      kind: "failed",
    });
  });

  it("不正な scoreId は failed", async () => {
    await expect(fetchReplayBytes(0)).rejects.toMatchObject({
      kind: "failed",
    });
    await expect(fetchReplayBytes(1.5)).rejects.toMatchObject({
      kind: "failed",
    });
  });

  it("キャッシュ上限を超えると古いものから evict される", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(okResponse(Uint8Array.from([1]))),
      );
    vi.stubGlobal("fetch", fetchMock);
    // 上限 8 件。既存キャッシュ分も含め、十分な件数を入れて最古を押し出す
    for (let i = 0; i < 12; i += 1) {
      await fetchReplayBytes(3000 + i);
    }
    const callsAfterFill = fetchMock.mock.calls.length;
    // 直近のものはキャッシュに残っている
    await fetchReplayBytes(3011);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFill);
    // 最古のものは evict され再取得になる
    await fetchReplayBytes(3000);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFill + 1);
  });
});
