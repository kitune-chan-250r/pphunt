import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCategoryFeatures,
  buildNpsNormalizer,
  fetchRawCategoryData,
  parseBeatLeaderRatings,
  parseBeatSaverNps,
  type CategoryFeatureTarget,
  type RawCategoryData,
} from "./categoryFeatures";

vi.mock("axios", () => ({
  default: { get: vi.fn() },
}));

const mockedGet = vi.mocked(axios.get);

const HASH = "B7085B936CF693370B59D728DE7BDBDD42A18D51";

const blBody = {
  difficulties: [
    {
      value: 9,
      modeName: "Standard",
      difficultyName: "ExpertPlus",
      techRating: 12.62,
      accRating: 16.52,
      passRating: 10.4,
    },
    {
      value: 7,
      modeName: "Standard",
      difficultyName: "Expert",
      techRating: 8.39,
      accRating: 12.64,
      passRating: 8.83,
    },
    {
      value: 9,
      modeName: "InvertedStandard",
      difficultyName: "ExpertPlus",
      techRating: 0,
      accRating: 14.66,
      passRating: 0,
    },
  ],
};

const bsBody = {
  versions: [
    {
      hash: HASH.toLowerCase(),
      diffs: [
        { difficulty: "ExpertPlus", characteristic: "Standard", nps: 9.744 },
        { difficulty: "Expert", characteristic: "Standard", nps: 7.451 },
      ],
    },
  ],
};

const target = (
  overrides: Partial<CategoryFeatureTarget> = {},
): CategoryFeatureTarget => ({
  leaderboardId: 1,
  hash: HASH,
  difficultyValue: 9,
  gameMode: "SoloStandard",
  stars: 14.58,
  ...overrides,
});

describe("parseBeatLeaderRatings", () => {
  it("数値難易度と gameMode（Solo 接頭辞を除く）で難易度を対応付ける", () => {
    expect(parseBeatLeaderRatings(blBody, 9, "SoloStandard")).toEqual({
      tech: 12.62,
      acc: 16.52,
      pass: 10.4,
    });
    expect(parseBeatLeaderRatings(blBody, 7, "Standard")).toEqual({
      tech: 8.39,
      acc: 12.64,
      pass: 8.83,
    });
  });

  it("該当難易度が無い・値が欠ける場合は null", () => {
    expect(parseBeatLeaderRatings(blBody, 5, "SoloStandard")).toBeNull();
    expect(parseBeatLeaderRatings(blBody, 9, "SoloNoArrows")).toBeNull();
    expect(parseBeatLeaderRatings(null, 9, "SoloStandard")).toBeNull();
    expect(parseBeatLeaderRatings({}, 9, "SoloStandard")).toBeNull();
    expect(
      parseBeatLeaderRatings(
        {
          difficulties: [
            {
              value: 9,
              modeName: "Standard",
              techRating: null,
              accRating: 10,
              passRating: 5,
            },
          ],
        },
        9,
        "SoloStandard",
      ),
    ).toBeNull();
  });
});

describe("parseBeatSaverNps", () => {
  it("バージョン hash と難易度名・characteristic で NPS を引く", () => {
    expect(parseBeatSaverNps(bsBody, HASH, 9, "SoloStandard")).toBeCloseTo(
      9.744,
    );
    expect(parseBeatSaverNps(bsBody, HASH, 7, "SoloStandard")).toBeCloseTo(
      7.451,
    );
  });

  it("該当が無い場合は null", () => {
    expect(parseBeatSaverNps(bsBody, HASH, 5, "SoloStandard")).toBeNull();
    expect(parseBeatSaverNps(bsBody, HASH, 9, "SoloNoArrows")).toBeNull();
    expect(parseBeatSaverNps(null, HASH, 9, "SoloStandard")).toBeNull();
    expect(parseBeatSaverNps({}, HASH, 9, "SoloStandard")).toBeNull();
  });
});

describe("buildNpsNormalizer", () => {
  it("★帯の中で min-max 正規化する", () => {
    const normalise = buildNpsNormalizer([
      { stars: 8.1, nps: 4 },
      { stars: 8.9, nps: 8 },
      { stars: 10.2, nps: 6 },
      { stars: 10.8, nps: 10 },
    ]);
    expect(normalise(8.5, 4)).toBe(0);
    expect(normalise(8.5, 6)).toBeCloseTo(0.5);
    expect(normalise(8.5, 8)).toBe(1);
    expect(normalise(10.5, 8)).toBeCloseTo(0.5);
  });

  it("帯のサンプルが1件だけなら全体の範囲で代用する", () => {
    const normalise = buildNpsNormalizer([
      { stars: 8.1, nps: 4 },
      { stars: 8.9, nps: 8 },
      { stars: 12.0, nps: 6 },
    ]);
    // ★12 帯は1件のみ → 全体 [4, 8] で正規化される。
    expect(normalise(12.0, 6)).toBeCloseTo(0.5);
  });

  it("幅が無い母集団では 0.5 を返す", () => {
    const normalise = buildNpsNormalizer([{ stars: 8, nps: 5 }]);
    expect(normalise(8, 5)).toBe(0.5);
    expect(buildNpsNormalizer([])(8, 5)).toBe(0.5);
  });
});

describe("buildCategoryFeatures", () => {
  it("レーティングがある譜面は3軸構成比になる", () => {
    const raw = new Map<number, RawCategoryData>([
      [1, { ratings: { tech: 2, acc: 3, pass: 5 }, nps: null }],
    ]);
    const features = buildCategoryFeatures([target()], raw);
    expect(features.get(1)?.source).toBe("beatleader");
    expect(features.get(1)?.mix.speed).toBeCloseTo(0.5);
  });

  it("レーティングが無い譜面は NPS 正規化でスピード軸のみ補完する", () => {
    const targets = [
      target({ leaderboardId: 1, stars: 8.2 }),
      target({ leaderboardId: 2, stars: 8.6, hash: "other-hash" }),
      target({ leaderboardId: 3, stars: 8.4, hash: "third-hash" }),
    ];
    const raw = new Map<number, RawCategoryData>([
      [1, { ratings: null, nps: 4 }],
      [2, { ratings: null, nps: 8 }],
      [3, { ratings: null, nps: null }],
    ]);
    const features = buildCategoryFeatures(targets, raw);
    expect(features.get(1)?.source).toBe("beatsaver-nps");
    expect(features.get(1)?.mix).toEqual({ speed: 0, tech: 0, accuracy: 0 });
    expect(features.get(2)?.mix.speed).toBe(1);
    expect(features.has(3)).toBe(false);
  });
});

describe("fetchRawCategoryData", () => {
  beforeEach(() => {
    mockedGet.mockReset();
  });

  it("BeatLeader から取得できれば BeatSaver は叩かない", async () => {
    mockedGet.mockResolvedValue({ data: blBody });
    const raw = await fetchRawCategoryData([target()]);
    expect(raw.get(1)?.ratings).toEqual({
      tech: 12.62,
      acc: 16.52,
      pass: 10.4,
    });
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(String(mockedGet.mock.calls[0][0])).toContain("/api/beatleader/");
  });

  it("BeatLeader で取れない難易度は BeatSaver の NPS で補完する", async () => {
    mockedGet.mockImplementation((url: string) => {
      if (url.includes("/api/beatleader/")) {
        return Promise.resolve({ data: { difficulties: [] } });
      }
      return Promise.resolve({ data: bsBody });
    });
    const raw = await fetchRawCategoryData([target()]);
    expect(raw.get(1)?.ratings).toBeNull();
    expect(raw.get(1)?.nps).toBeCloseTo(9.744);
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it("両方失敗しても例外を投げず、データなしとして返す", async () => {
    mockedGet.mockRejectedValue(new Error("network down"));
    const raw = await fetchRawCategoryData([target()]);
    expect(raw.get(1)).toEqual({ ratings: null, nps: null });
  });

  it("同じ hash の複数難易度は1回の取得で解決する", async () => {
    mockedGet.mockResolvedValue({ data: blBody });
    const raw = await fetchRawCategoryData([
      target({ leaderboardId: 1, difficultyValue: 9 }),
      target({ leaderboardId: 2, difficultyValue: 7 }),
    ]);
    expect(raw.get(1)?.ratings?.tech).toBeCloseTo(12.62);
    expect(raw.get(2)?.ratings?.tech).toBeCloseTo(8.39);
    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it("onProgress に解決済み件数が単調増加で通知され、最後は総数に一致する", async () => {
    mockedGet.mockResolvedValue({ data: blBody });
    const progress: Array<[number, number]> = [];
    await fetchRawCategoryData(
      [
        target({ leaderboardId: 1, hash: "hash-a" }),
        target({ leaderboardId: 2, hash: "hash-b" }),
        target({ leaderboardId: 3, hash: "hash-c" }),
      ],
      {
        onProgress: (resolved, total) => {
          progress.push([resolved, total]);
        },
      },
    );
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]).toEqual([3, 3]);
    for (let index = 1; index < progress.length; index += 1) {
      expect(progress[index][0]).toBeGreaterThanOrEqual(progress[index - 1][0]);
      expect(progress[index][1]).toBe(3);
    }
  });
});
