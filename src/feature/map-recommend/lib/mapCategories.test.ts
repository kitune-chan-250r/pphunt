import { describe, expect, it } from "vitest";
import type { MapRecommendation } from "../hooks/useMapRecommendations";
import {
  buildStrongSuitList,
  categoryFit,
  categoryMixFromRatings,
  dominantAxis,
  type CategoryMix,
  type MapCategoryFeature,
} from "./mapCategories";
import type { StrengthProfile } from "./strengthProfile";

const makeRecommendation = (id: number): MapRecommendation =>
  ({
    leaderboard: { id },
    kind: "UNPLAYED",
    appearanceCount: 1,
    freshnessScore: 0,
    competitor: { id: "p1", name: "P1", rank: 1, score: {} },
    myScore: null,
  }) as unknown as MapRecommendation;

const feature = (mix: CategoryMix): MapCategoryFeature => ({
  mix,
  source: "beatleader",
});

const profileWith = (
  strongAxes: StrengthProfile["strongAxes"],
): StrengthProfile => ({
  strongAxes,
  meanResiduals: { speed: 0, tech: 0, accuracy: 0 },
  effectiveSamples: { speed: 0, tech: 0, accuracy: 0 },
  coverage: 1,
  featuredCount: 0,
});

describe("categoryMixFromRatings", () => {
  it("tech/acc/pass を speed=pass として構成比に変換する", () => {
    const mix = categoryMixFromRatings({ tech: 2, acc: 3, pass: 5 });
    expect(mix).not.toBeNull();
    expect(mix!.speed).toBeCloseTo(0.5);
    expect(mix!.tech).toBeCloseTo(0.2);
    expect(mix!.accuracy).toBeCloseTo(0.3);
    expect(mix!.speed + mix!.tech + mix!.accuracy).toBeCloseTo(1);
  });

  it("欠けた値や合計0では null を返す", () => {
    expect(categoryMixFromRatings(null)).toBeNull();
    expect(categoryMixFromRatings(undefined)).toBeNull();
    expect(categoryMixFromRatings({ tech: 0, acc: 0, pass: 0 })).toBeNull();
    expect(
      categoryMixFromRatings({ tech: Number.NaN, acc: 1, pass: 1 }),
    ).toBeNull();
  });
});

describe("dominantAxis", () => {
  it("構成比が 0.45 以上の軸を主軸とする", () => {
    expect(dominantAxis({ speed: 0.45, tech: 0.3, accuracy: 0.25 })).toBe(
      "speed",
    );
    expect(dominantAxis({ speed: 0.2, tech: 0.6, accuracy: 0.2 })).toBe(
      "tech",
    );
    expect(dominantAxis({ speed: 0.2, tech: 0.2, accuracy: 0.6 })).toBe(
      "accuracy",
    );
  });

  it("どの軸も突出していない譜面は balanced とする", () => {
    expect(dominantAxis({ speed: 1 / 3, tech: 1 / 3, accuracy: 1 / 3 })).toBe(
      "balanced",
    );
    expect(dominantAxis({ speed: 0.44, tech: 0.44, accuracy: 0.12 })).toBe(
      "balanced",
    );
  });
});

describe("categoryFit / buildStrongSuitList", () => {
  const speedProfile = profileWith([
    { axis: "speed", meanResidual: 0.03, weight: 1, effectiveSamples: 20 },
  ]);

  it("適合度は得意な軸の構成比に重みを掛けた合計", () => {
    expect(
      categoryFit({ speed: 0.8, tech: 0.1, accuracy: 0.1 }, speedProfile),
    ).toBeCloseTo(0.8);
    expect(
      categoryFit({ speed: 0.1, tech: 0.8, accuracy: 0.1 }, speedProfile),
    ).toBeCloseTo(0.1);
  });

  it("均等な譜面（適合度 1/3）は含めず、適合度降順に並べる", () => {
    const improvements = [makeRecommendation(1)];
    const unplayed = [
      makeRecommendation(2),
      makeRecommendation(3),
      makeRecommendation(4),
    ];
    const features = new Map<number, MapCategoryFeature>([
      [1, feature({ speed: 0.5, tech: 0.25, accuracy: 0.25 })],
      [2, feature({ speed: 1 / 3, tech: 1 / 3, accuracy: 1 / 3 })],
      [3, feature({ speed: 0.9, tech: 0.05, accuracy: 0.05 })],
      [4, feature({ speed: 0.1, tech: 0.8, accuracy: 0.1 })],
    ]);
    const list = buildStrongSuitList(
      improvements,
      unplayed,
      features,
      speedProfile,
    );
    expect(list.map((item) => item.leaderboard.id)).toEqual([3, 1]);
  });

  it("同点の適合度では候補プールの元の順序（更新候補→未プレイ）を保つ", () => {
    const improvements = [makeRecommendation(10), makeRecommendation(11)];
    const unplayed = [makeRecommendation(12)];
    const same = feature({ speed: 0.6, tech: 0.2, accuracy: 0.2 });
    const features = new Map<number, MapCategoryFeature>([
      [10, same],
      [11, same],
      [12, same],
    ]);
    const list = buildStrongSuitList(
      improvements,
      unplayed,
      features,
      speedProfile,
    );
    expect(list.map((item) => item.leaderboard.id)).toEqual([10, 11, 12]);
  });

  it("特徴量が無い候補は含めない", () => {
    const list = buildStrongSuitList(
      [makeRecommendation(1)],
      [],
      new Map(),
      speedProfile,
    );
    expect(list).toEqual([]);
  });

  it("複数の得意な軸は重み付きで適合度に効く", () => {
    const profile = profileWith([
      { axis: "speed", meanResidual: 0.03, weight: 0.75, effectiveSamples: 20 },
      { axis: "tech", meanResidual: 0.01, weight: 0.25, effectiveSamples: 12 },
    ]);
    // speed 0.4 + tech 0.4 の譜面: 0.75*0.4 + 0.25*0.4 = 0.4 > 1/3 で入る。
    const mixed = makeRecommendation(1);
    const features = new Map<number, MapCategoryFeature>([
      [1, feature({ speed: 0.4, tech: 0.4, accuracy: 0.2 })],
    ]);
    expect(buildStrongSuitList([], [mixed], features, profile)).toHaveLength(1);
    expect(categoryFit(features.get(1)!.mix, profile)).toBeCloseTo(0.4);
  });
});
