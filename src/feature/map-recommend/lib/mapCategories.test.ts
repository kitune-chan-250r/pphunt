import { describe, expect, it } from "vitest";
import type { MapRecommendation } from "../hooks/useMapRecommendations";
import {
  buildStrongSuitList,
  categoryFit,
  categoryLabel,
  categoryMixFromRatings,
  categoryReferenceMix,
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

describe("categoryReferenceMix", () => {
  it("BeatLeader 由来の構成比だけを平均する", () => {
    const reference = categoryReferenceMix([
      feature({ speed: 0.3, tech: 0.2, accuracy: 0.5 }),
      feature({ speed: 0.5, tech: 0.3, accuracy: 0.2 }),
      // NPS フォールバック（speed のみ）は参照に混ぜない。
      { mix: { speed: 1, tech: 0, accuracy: 0 }, source: "beatsaver-nps" },
    ]);
    expect(reference).not.toBeNull();
    expect(reference!.speed).toBeCloseTo(0.4);
    expect(reference!.tech).toBeCloseTo(0.25);
    expect(reference!.accuracy).toBeCloseTo(0.35);
  });

  it("BeatLeader 由来が無ければ全件の平均を使う", () => {
    const reference = categoryReferenceMix([
      { mix: { speed: 0.8, tech: 0, accuracy: 0 }, source: "beatsaver-nps" },
      { mix: { speed: 0.4, tech: 0, accuracy: 0 }, source: "beatsaver-nps" },
    ]);
    expect(reference!.speed).toBeCloseTo(0.6);
  });

  it("対象が無ければ null を返す", () => {
    expect(categoryReferenceMix([])).toBeNull();
  });
});

describe("categoryLabel", () => {
  // 実プールの平均に近い参照（accuracy 寄り）。
  const reference: CategoryMix = { speed: 0.3, tech: 0.24, accuracy: 0.46 };

  it("参照平均から最も際立つ軸をラベルとする", () => {
    // 構成比の最大軸は accuracy だが、際立ちは speed が上。
    expect(
      categoryLabel({ speed: 0.4, tech: 0.18, accuracy: 0.42 }, reference),
    ).toBe("speed");
    expect(
      categoryLabel({ speed: 0.25, tech: 0.35, accuracy: 0.4 }, reference),
    ).toBe("tech");
    expect(
      categoryLabel({ speed: 0.25, tech: 0.22, accuracy: 0.53 }, reference),
    ).toBe("accuracy");
  });

  it("どの軸も際立たなければ balanced とする", () => {
    expect(categoryLabel({ ...reference }, reference)).toBe("balanced");
    expect(
      categoryLabel({ speed: 0.32, tech: 0.25, accuracy: 0.43 }, reference),
    ).toBe("balanced");
  });

  it("超過分がちょうど下限（0.03）に届けばラベルが付く", () => {
    expect(
      categoryLabel({ speed: 0.33, tech: 0.24, accuracy: 0.43 }, reference),
    ).toBe("speed");
  });

  it("同点の場合は speed → tech → accuracy の順で先の軸を採る", () => {
    const evenReference: CategoryMix = { speed: 0.25, tech: 0.25, accuracy: 0.5 };
    expect(
      categoryLabel(
        { speed: 0.375, tech: 0.375, accuracy: 0.25 },
        evenReference,
      ),
    ).toBe("speed");
  });

  it("絶対閾値（0.45）では付かない speed / tech にもラベルが付く（実プールの再現）", () => {
    // fox100 の実プールでは支配軸 ≥0.45 の speed / tech は 0 件だった。
    const mix: CategoryMix = { speed: 0.38, tech: 0.3, accuracy: 0.32 };
    expect(dominantAxis(mix)).toBe("balanced");
    expect(categoryLabel(mix, reference)).toBe("speed");
  });

  it("NPS フォールバックの構成比（speed のみ）でも判定できる", () => {
    expect(
      categoryLabel({ speed: 0.6, tech: 0, accuracy: 0 }, reference),
    ).toBe("speed");
    // 帯内で遅い譜面は speed とも言えないため balanced。
    expect(
      categoryLabel({ speed: 0.1, tech: 0, accuracy: 0 }, reference),
    ).toBe("balanced");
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

  /** speed 構成比 s（残りは tech / accuracy に均等割り）で特徴量を作る。 */
  const speedMix = (s: number): MapCategoryFeature =>
    feature({ speed: s, tech: (1 - s) / 2, accuracy: (1 - s) / 2 });

  it("プール内の適合度上位1/4を選出し、適合度降順に並べる", () => {
    const improvements = [makeRecommendation(1), makeRecommendation(2)];
    const unplayed = [
      makeRecommendation(3),
      makeRecommendation(4),
      makeRecommendation(5),
      makeRecommendation(6),
      makeRecommendation(7),
      makeRecommendation(8),
    ];
    const features = new Map<number, MapCategoryFeature>([
      [1, speedMix(0.3)],
      [2, speedMix(0.9)],
      [3, speedMix(0.8)],
      [4, speedMix(0.2)],
      [5, speedMix(0.7)],
      [6, speedMix(0.4)],
      [7, speedMix(0.6)],
      [8, speedMix(0.5)],
    ]);
    const list = buildStrongSuitList(
      improvements,
      unplayed,
      features,
      speedProfile,
    );
    // 8件の上位1/4 = 2件。プール順ではなく適合度順に並ぶ。
    expect(list.map((item) => item.leaderboard.id)).toEqual([2, 3]);
  });

  it("2軸プロファイルで全候補の適合度が1/3未満でも上位1/4は選ばれる（fox100の再現）", () => {
    // 実データ診断（2026-12-07）: fox100 のプールは合成比が accuracy 寄りに
    // 偏り、適合度の最大値が 0.330 と 1/3 に届かず旧ルールでは 0 件だった。
    const profile = profileWith([
      { axis: "speed", meanResidual: 0.0116, weight: 0.665, effectiveSamples: 44 },
      { axis: "tech", meanResidual: 0.0086, weight: 0.335, effectiveSamples: 39 },
    ]);
    const mixes: CategoryMix[] = [
      { speed: 0.4, tech: 0.18, accuracy: 0.42 },
      { speed: 0.33, tech: 0.29, accuracy: 0.38 },
      { speed: 0.36, tech: 0.22, accuracy: 0.42 },
      { speed: 0.3, tech: 0.25, accuracy: 0.45 },
      { speed: 0.28, tech: 0.22, accuracy: 0.5 },
      { speed: 0.25, tech: 0.2, accuracy: 0.55 },
      { speed: 0.22, tech: 0.18, accuracy: 0.6 },
      { speed: 0.2, tech: 0.15, accuracy: 0.65 },
    ];
    const unplayed = mixes.map((_, index) => makeRecommendation(100 + index));
    const features = new Map<number, MapCategoryFeature>(
      mixes.map((mix, index) => [100 + index, feature(mix)]),
    );
    // 前提確認: 全候補の適合度が 1/3 未満であること。
    for (const mix of mixes) {
      expect(categoryFit(mix, profile)).toBeLessThan(1 / 3);
    }
    const list = buildStrongSuitList([], unplayed, features, profile);
    expect(list.map((item) => item.leaderboard.id)).toEqual([100, 101]);
  });

  it("境界の同点は含める（選出件数が1/4を超えることがある）", () => {
    const unplayed = Array.from({ length: 8 }, (_, index) =>
      makeRecommendation(200 + index),
    );
    const shares = [0.9, 0.8, 0.8, 0.8, 0.5, 0.4, 0.3, 0.2];
    const features = new Map<number, MapCategoryFeature>(
      shares.map((share, index) => [200 + index, speedMix(share)]),
    );
    const list = buildStrongSuitList([], unplayed, features, speedProfile);
    expect(list.map((item) => item.leaderboard.id)).toEqual([
      200, 201, 202, 203,
    ]);
  });

  it("同点の適合度では候補プールの元の順序（更新候補→未プレイ）を保つ", () => {
    const improvements = [makeRecommendation(10), makeRecommendation(11)];
    const unplayed = [
      makeRecommendation(12),
      makeRecommendation(13),
      makeRecommendation(14),
      makeRecommendation(15),
      makeRecommendation(16),
      makeRecommendation(17),
    ];
    const features = new Map<number, MapCategoryFeature>([
      [10, speedMix(0.6)],
      [11, speedMix(0.3)],
      [12, speedMix(0.6)],
      [13, speedMix(0.5)],
      [14, speedMix(0.45)],
      [15, speedMix(0.4)],
      [16, speedMix(0.35)],
      [17, speedMix(0.25)],
    ]);
    const list = buildStrongSuitList(
      improvements,
      unplayed,
      features,
      speedProfile,
    );
    // 上位1/4 = 2件は適合度 0.6 の同点2件。プール順（更新候補が先）。
    expect(list.map((item) => item.leaderboard.id)).toEqual([10, 12]);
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

  it("特徴量がある候補が4件未満なら選出しない（特徴量なしは数えない）", () => {
    const unplayed = Array.from({ length: 5 }, (_, index) =>
      makeRecommendation(300 + index),
    );
    const features = new Map<number, MapCategoryFeature>([
      [300, speedMix(0.9)],
      [301, speedMix(0.6)],
      [302, speedMix(0.3)],
      // 303, 304 は特徴量なし。
    ]);
    expect(buildStrongSuitList([], unplayed, features, speedProfile)).toEqual(
      [],
    );
  });

  it("適合度が全件同値なら選出しない", () => {
    const unplayed = Array.from({ length: 6 }, (_, index) =>
      makeRecommendation(400 + index),
    );
    const same = feature({ speed: 0.6, tech: 0.2, accuracy: 0.2 });
    const features = new Map<number, MapCategoryFeature>(
      unplayed.map((item) => [item.leaderboard.id, same]),
    );
    expect(buildStrongSuitList([], unplayed, features, speedProfile)).toEqual(
      [],
    );
  });

  it("複数の得意な軸は重み付きで適合度に効く", () => {
    const profile = profileWith([
      { axis: "speed", meanResidual: 0.03, weight: 0.75, effectiveSamples: 20 },
      { axis: "tech", meanResidual: 0.01, weight: 0.25, effectiveSamples: 12 },
    ]);
    // speed 0.4 + tech 0.4 の譜面: 0.75*0.4 + 0.25*0.4 = 0.4 でプール内最大。
    const mixed = makeRecommendation(1);
    const fillers = [makeRecommendation(2), makeRecommendation(3), makeRecommendation(4)];
    const features = new Map<number, MapCategoryFeature>([
      [1, feature({ speed: 0.4, tech: 0.4, accuracy: 0.2 })],
      [2, feature({ speed: 0.1, tech: 0.1, accuracy: 0.8 })],
      [3, feature({ speed: 0.2, tech: 0.2, accuracy: 0.6 })],
      [4, feature({ speed: 0.3, tech: 0.3, accuracy: 0.4 })],
    ]);
    expect(
      buildStrongSuitList([], [mixed, ...fillers], features, profile).map(
        (item) => item.leaderboard.id,
      ),
    ).toEqual([1]);
    expect(categoryFit(features.get(1)!.mix, profile)).toBeCloseTo(0.4);
  });
});
