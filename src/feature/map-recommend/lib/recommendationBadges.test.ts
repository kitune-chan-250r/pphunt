import { describe, expect, it } from "vitest";
import type {
  MapRecommendation,
  RecommendationDisplay,
} from "../hooks/useMapRecommendations";
import { buildRecommendationBadges } from "./recommendationBadges";
import type { MapCategoryFeature } from "./mapCategories";
import type { StrengthProfile } from "./strengthProfile";

const makeDisplay = (
  overrides: Partial<RecommendationDisplay> = {},
): RecommendationDisplay => ({
  predictedDeltaPpBest: 10,
  predictedDeltaPpMedian: 5,
  predictedAccuracy: 0.96,
  competitorMedianAccuracy: 0.97,
  competitorBestAccuracy: 0.99,
  stretchAccuracy: 0.97,
  predictedDeltaPpStretch: 7,
  isAboveCurve: false,
  recentPlayerCount: 0,
  ...overrides,
});

const makeRecommendation = (
  id: number,
  overrides: Partial<MapRecommendation> = {},
): MapRecommendation =>
  ({
    leaderboard: { id },
    kind: "UNPLAYED",
    appearanceCount: 10,
    freshnessScore: 0,
    competitor: { id: "rival-1", name: "rival", rank: 50, score: {} },
    myScore: null,
    display: makeDisplay(),
    ...overrides,
  }) as unknown as MapRecommendation;

/** 相対しきい値が効くよう、平凡な推薦を 8 件そろえる。 */
const fillers = (count: number, startId: number) =>
  Array.from({ length: count }, (_, index) =>
    makeRecommendation(startId + index, {
      appearanceCount: 5,
      display: makeDisplay({
        recentPlayerCount: 1,
        predictedDeltaPpMedian: 1,
      }),
    }),
  );

describe("buildRecommendationBadges", () => {
  it("空リストでは空の Map を返す", () => {
    expect(buildRecommendationBadges([]).size).toBe(0);
  });

  it("直近90日人数が突出した譜面に trending を付ける", () => {
    const hot = makeRecommendation(1, {
      display: makeDisplay({ recentPlayerCount: 12 }),
    });
    const badges = buildRecommendationBadges([hot, ...fillers(8, 100)]);
    expect(badges.get(1)).toContain("trending");
  });

  it("trending には直近90日人数の絶対下限がある", () => {
    const list = fillers(8, 100).map((recommendation, index) =>
      index === 0
        ? makeRecommendation(recommendation.leaderboard.id, {
            appearanceCount: 5,
            display: makeDisplay({
              recentPlayerCount: 2,
              predictedDeltaPpMedian: 1,
            }),
          })
        : recommendation,
    );
    const badges = buildRecommendationBadges(list);
    for (const keys of badges.values()) {
      expect(keys).not.toContain("trending");
    }
  });

  it("中央値精度が予測精度以下なら inReach を付ける", () => {
    const reachable = makeRecommendation(1, {
      display: makeDisplay({ competitorMedianAccuracy: 0.955 }),
    });
    const badges = buildRecommendationBadges([reachable]);
    expect(badges.get(1)).toEqual(["inReach"]);
  });

  it("優先順位の高いものから最大2つまで付ける", () => {
    const stacked = makeRecommendation(1, {
      display: makeDisplay({
        isAboveCurve: true,
        recentPlayerCount: 12,
        competitorMedianAccuracy: 0.95,
        predictedDeltaPpMedian: 20,
      }),
    });
    const badges = buildRecommendationBadges([stacked, ...fillers(8, 100)]);
    expect(badges.get(1)).toEqual(["aboveCurve", "trending"]);
  });

  it("予測 +ΔPP（中央値）が突出した譜面に bigGain を付ける", () => {
    const gainer = makeRecommendation(1, {
      display: makeDisplay({ predictedDeltaPpMedian: 20 }),
    });
    const badges = buildRecommendationBadges([gainer, ...fillers(8, 100)]);
    expect(badges.get(1)).toContain("bigGain");
  });

  it("出現人数が多く鮮度が普通の譜面に staple を付ける", () => {
    const staple = makeRecommendation(1, { appearanceCount: 40 });
    const badges = buildRecommendationBadges([staple, ...fillers(8, 100)]);
    expect(badges.get(1)).toContain("staple");
  });

  it("trending が付く譜面には staple を付けない", () => {
    const hot = makeRecommendation(1, {
      appearanceCount: 40,
      display: makeDisplay({ recentPlayerCount: 12 }),
    });
    const badges = buildRecommendationBadges([hot, ...fillers(8, 100)]);
    expect(badges.get(1)).toContain("trending");
    expect(badges.get(1)).not.toContain("staple");
  });

  it("更新候補で精度差が1%以内なら almostThere を付ける", () => {
    const almost = makeRecommendation(1, {
      kind: "IMPROVEMENT",
      myScore: { accuracy: 0.955 } as MapRecommendation["myScore"],
      display: makeDisplay({ predictedAccuracy: 0.96 }),
    });
    const badges = buildRecommendationBadges([almost]);
    expect(badges.get(1)).toContain("almostThere");
  });

  it("almostThere は未プレイ候補と精度差が大きい場合には付けない", () => {
    const unplayed = makeRecommendation(1, {
      kind: "UNPLAYED",
      myScore: { accuracy: 0.955 } as MapRecommendation["myScore"],
    });
    expect(buildRecommendationBadges([unplayed]).get(1) ?? []).not.toContain(
      "almostThere",
    );
    const far = makeRecommendation(2, {
      kind: "IMPROVEMENT",
      myScore: { accuracy: 0.93 } as MapRecommendation["myScore"],
      display: makeDisplay({ predictedAccuracy: 0.96 }),
    });
    expect(buildRecommendationBadges([far]).get(2) ?? []).not.toContain(
      "almostThere",
    );
  });

  it("件数が少ないリストでは相対バッヂを付けない", () => {
    const hot = makeRecommendation(1, {
      appearanceCount: 40,
      display: makeDisplay({
        recentPlayerCount: 12,
        predictedDeltaPpMedian: 20,
      }),
    });
    const badges = buildRecommendationBadges([hot, ...fillers(3, 100)]);
    const keys = badges.get(1) ?? [];
    expect(keys).not.toContain("trending");
    expect(keys).not.toContain("bigGain");
    expect(keys).not.toContain("staple");
  });

  it("display が無い譜面にはバッヂを付けない", () => {
    const bare = makeRecommendation(1, { display: undefined });
    const badges = buildRecommendationBadges([bare, ...fillers(8, 100)]);
    expect(badges.has(1)).toBe(false);
  });
});

describe("buildRecommendationBadges の系統バッヂ", () => {
  const speedProfile: StrengthProfile = {
    strongAxes: [
      { axis: "speed", meanResidual: 0.03, weight: 1, effectiveSamples: 20 },
    ],
    meanResiduals: { speed: 0.03, tech: 0, accuracy: 0 },
    effectiveSamples: { speed: 20, tech: 0, accuracy: 0 },
    coverage: 1,
    featuredCount: 30,
  };
  const speedFeature: MapCategoryFeature = {
    mix: { speed: 0.75, tech: 0.125, accuracy: 0.125 },
    source: "beatleader",
  };
  const techFeature: MapCategoryFeature = {
    mix: { speed: 0.125, tech: 0.75, accuracy: 0.125 },
    source: "beatleader",
  };

  it("主軸が得意な軸と一致する譜面に系統バッヂを付ける", () => {
    const speedMap = makeRecommendation(1);
    const techMap = makeRecommendation(2);
    const badges = buildRecommendationBadges([speedMap, techMap], {
      features: new Map([
        [1, speedFeature],
        [2, techFeature],
      ]),
      profile: speedProfile,
    });
    expect(badges.get(1)).toContain("strongSpeed");
    expect(badges.get(2) ?? []).not.toContain("strongTech");
  });

  it("得意プロファイルが無い場合は系統バッヂを付けない", () => {
    const speedMap = makeRecommendation(1);
    const badges = buildRecommendationBadges([speedMap], {
      features: new Map([[1, speedFeature]]),
      profile: null,
    });
    expect(badges.get(1) ?? []).not.toContain("strongSpeed");
  });

  it("カテゴリ材料が無い場合は系統バッヂを付けない", () => {
    const speedMap = makeRecommendation(1);
    const badges = buildRecommendationBadges([speedMap]);
    expect(badges.get(1) ?? []).not.toContain("strongSpeed");
  });

  it("系統バッヂは既存バッヂより優先度が低く、最大2つの枠に従う", () => {
    // 格上（最優先）と系統バッヂが両方立つ譜面では、系統バッヂは
    // 2つ目として付く。格上＋今伸びてるが立つ場合は押し出される。
    const both = makeRecommendation(1, {
      appearanceCount: 1,
      display: makeDisplay({
        isAboveCurve: true,
        recentPlayerCount: 1,
        predictedDeltaPpMedian: 0,
      }),
    });
    const badges = buildRecommendationBadges([both, ...fillers(8, 100)], {
      features: new Map([[1, speedFeature]]),
      profile: speedProfile,
    });
    expect(badges.get(1)).toEqual(["aboveCurve", "strongSpeed"]);

    const crowded = makeRecommendation(2, {
      appearanceCount: 50,
      display: makeDisplay({
        isAboveCurve: true,
        recentPlayerCount: 30,
        predictedDeltaPpMedian: 30,
      }),
    });
    const crowdedBadges = buildRecommendationBadges(
      [crowded, ...fillers(8, 200)],
      {
        features: new Map([[2, speedFeature]]),
        profile: speedProfile,
      },
    );
    expect(crowdedBadges.get(2)).toHaveLength(2);
    expect(crowdedBadges.get(2)).not.toContain("strongSpeed");
  });
});
