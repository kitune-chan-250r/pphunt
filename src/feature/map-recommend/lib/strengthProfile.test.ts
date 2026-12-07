import { describe, expect, it } from "vitest";
import type { CategoryMix, MapCategoryFeature } from "./mapCategories";
import {
  buildStrengthProfile,
  evaluateStrengthProfile,
  type PlayedMapObservation,
} from "./strengthProfile";

/** 予測精度を固定値で返すスタブ（残差 = 実績 − 予測 で制御する）。 */
const predict = (accuracy: number) => () => accuracy;

const feature = (mix: CategoryMix): MapCategoryFeature => ({
  mix,
  source: "beatleader",
});

const SPEED_MIX: CategoryMix = { speed: 0.75, tech: 0.125, accuracy: 0.125 };
const TECH_MIX: CategoryMix = { speed: 0.125, tech: 0.75, accuracy: 0.125 };
const ACC_MIX: CategoryMix = { speed: 0.125, tech: 0.125, accuracy: 0.75 };

const observations = (
  mix: CategoryMix,
  accuracy: number,
  count: number,
  withFeature = true,
): PlayedMapObservation[] =>
  Array.from({ length: count }, () => ({
    stars: 8,
    gameMode: "SoloStandard",
    accuracy,
    feature: withFeature ? feature(mix) : null,
  }));

describe("buildStrengthProfile", () => {
  it("残差がプラスの軸だけを得意とし、重みは合計1になる", () => {
    // 予測 0.93 に対して speed は +0.04、他は −0.03。
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.97, 18),
        ...observations(TECH_MIX, 0.9, 9),
        ...observations(ACC_MIX, 0.9, 9),
      ],
      predict(0.93),
    );
    expect(profile).not.toBeNull();
    expect(profile!.strongAxes.map((entry) => entry.axis)).toEqual(["speed"]);
    expect(profile!.strongAxes[0].weight).toBeCloseTo(1);
    expect(profile!.strongAxes[0].meanResidual).toBeGreaterThan(0);
    expect(profile!.meanResiduals.tech).toBeLessThan(0);
    expect(profile!.coverage).toBe(1);
  });

  it("プラスの軸が2つあれば残差の降順に最大2つまで採り、重みを正規化する", () => {
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.96, 18),
        ...observations(TECH_MIX, 0.95, 18),
        ...observations(ACC_MIX, 0.9, 9),
      ],
      predict(0.93),
    );
    expect(profile).not.toBeNull();
    expect(profile!.strongAxes.map((entry) => entry.axis)).toEqual([
      "speed",
      "tech",
    ]);
    const totalWeight = profile!.strongAxes.reduce(
      (sum, entry) => sum + entry.weight,
      0,
    );
    expect(totalWeight).toBeCloseTo(1);
    expect(profile!.strongAxes[0].weight).toBeGreaterThan(
      profile!.strongAxes[1].weight,
    );
  });

  it("プラスの軸が3つあっても最大2つまでしか採らない", () => {
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.97, 20),
        ...observations(TECH_MIX, 0.96, 20),
        ...observations(ACC_MIX, 0.94, 20),
      ],
      predict(0.93),
    );
    expect(profile!.strongAxes).toHaveLength(2);
    expect(profile!.strongAxes.map((entry) => entry.axis)).toEqual([
      "speed",
      "tech",
    ]);
  });

  it("特徴量カバー率が 50% 未満なら全体を無効化する（null）", () => {
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.97, 10),
        ...observations(SPEED_MIX, 0.97, 30, false),
      ],
      predict(0.93),
    );
    expect(profile).toBeNull();
  });

  it("軸の実効サンプルが 10 未満ならその軸は得意にならない", () => {
    // speed 主軸の譜面が少なく、実効サンプルが下限に届かない。
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.99, 4),
        ...observations(TECH_MIX, 0.9, 20),
        ...observations(ACC_MIX, 0.9, 20),
      ],
      predict(0.93),
    );
    expect(profile).toBeNull();
  });

  it("全軸の残差に差が無ければ得意な軸は無い（null）", () => {
    // 全軸とも同じ残差（−0.03）では、中心化すると全軸 0 になり差が付かない。
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.9, 18),
        ...observations(TECH_MIX, 0.9, 18),
        ...observations(ACC_MIX, 0.9, 18),
      ],
      predict(0.93),
    );
    expect(profile).toBeNull();
  });

  it("全軸の残差がマイナスでも全体平均を上回る軸は得意になる", () => {
    // 実データ診断（2026-12-07）: 残差の全体平均はプレイヤーごとに
    // 0 からずれる（実測 −0.006〜−0.087）。全軸マイナスでも相対的に
    // 高い軸は存在しうるため、絶対水準ではなく全体平均との差で判定する。
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.96, 18),
        ...observations(TECH_MIX, 0.9, 18),
        ...observations(ACC_MIX, 0.9, 18),
      ],
      predict(0.97),
    );
    expect(profile).not.toBeNull();
    expect(profile!.strongAxes.map((entry) => entry.axis)).toEqual(["speed"]);
    // 中心化後の値（全体平均 −0.05 との差）が返る。
    expect(profile!.strongAxes[0].meanResidual).toBeCloseTo(0.025, 3);
    expect(profile!.meanResiduals.tech).toBeLessThan(0);
  });

  it("残差全体のシフトに対して選出される軸と重みは不変", () => {
    const fixture = [
      ...observations(SPEED_MIX, 0.96, 18),
      ...observations(TECH_MIX, 0.9, 18),
      ...observations(ACC_MIX, 0.9, 18),
    ];
    const lower = buildStrengthProfile(fixture, predict(0.93));
    const higher = buildStrengthProfile(fixture, predict(0.97));
    expect(lower).not.toBeNull();
    expect(higher).not.toBeNull();
    expect(higher!.strongAxes.map((entry) => entry.axis)).toEqual(
      lower!.strongAxes.map((entry) => entry.axis),
    );
    expect(higher!.strongAxes[0].weight).toBeCloseTo(
      lower!.strongAxes[0].weight,
      9,
    );
    expect(higher!.strongAxes[0].meanResidual).toBeCloseTo(
      lower!.strongAxes[0].meanResidual,
      9,
    );
  });

  it("観測が無い・stars が不正な観測だけなら null", () => {
    expect(buildStrengthProfile([], predict(0.93))).toBeNull();
    expect(
      buildStrengthProfile(
        [
          {
            stars: 0,
            gameMode: "SoloStandard",
            accuracy: 0.97,
            feature: feature(SPEED_MIX),
          },
        ],
        predict(0.93),
      ),
    ).toBeNull();
  });

  it("パーセント表記の精度も分数に直して残差を計算する", () => {
    const profile = buildStrengthProfile(
      [
        ...observations(SPEED_MIX, 97, 18),
        ...observations(TECH_MIX, 90, 18),
        ...observations(ACC_MIX, 90, 18),
      ],
      predict(0.93),
    );
    expect(profile).not.toBeNull();
    expect(profile!.strongAxes[0].axis).toBe("speed");
    // 中心化後の値: speed の平均残差 0.0225 − 全体平均 −0.0067 ≒ 0.029。
    expect(profile!.strongAxes[0].meanResidual).toBeCloseTo(0.029, 2);
  });

  it("フォールバック特徴量（スピード軸のみ）でもスピードの得意が測れる", () => {
    const fallback: MapCategoryFeature = {
      mix: { speed: 0.9, tech: 0, accuracy: 0 },
      source: "beatsaver-nps",
    };
    const played: PlayedMapObservation[] = [
      ...Array.from({ length: 12 }, () => ({
        stars: 8,
        gameMode: "SoloStandard",
        accuracy: 0.97,
        feature: fallback,
      })),
      ...observations(TECH_MIX, 0.9, 12),
      ...observations(ACC_MIX, 0.9, 12),
    ];
    const profile = buildStrengthProfile(played, predict(0.93));
    expect(profile).not.toBeNull();
    expect(profile!.strongAxes.map((entry) => entry.axis)).toEqual(["speed"]);
  });
});

describe("evaluateStrengthProfile", () => {
  it("算出できる場合は profile が入り reason は null", () => {
    const evaluation = evaluateStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.97, 18),
        ...observations(TECH_MIX, 0.9, 9),
        ...observations(ACC_MIX, 0.9, 9),
      ],
      predict(0.93),
    );
    expect(evaluation.profile).not.toBeNull();
    expect(evaluation.reason).toBeNull();
    expect(evaluation.coverage).toBe(1);
    expect(evaluation.validCount).toBe(36);
  });

  it("有効な観測が無い場合は no-observations", () => {
    const evaluation = evaluateStrengthProfile([], predict(0.93));
    expect(evaluation.profile).toBeNull();
    expect(evaluation.reason).toBe("no-observations");
  });

  it("カバー率が 50% 未満なら low-coverage", () => {
    const evaluation = evaluateStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.97, 10),
        ...observations(SPEED_MIX, 0.97, 30, false),
      ],
      predict(0.93),
    );
    expect(evaluation.profile).toBeNull();
    expect(evaluation.reason).toBe("low-coverage");
    expect(evaluation.coverage).toBeCloseTo(0.25);
    expect(evaluation.featuredCount).toBe(10);
  });

  it("プラスの軸はあるが実効サンプル不足なら insufficient-samples", () => {
    const evaluation = evaluateStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.99, 4),
        ...observations(TECH_MIX, 0.9, 20),
        ...observations(ACC_MIX, 0.9, 20),
      ],
      predict(0.93),
    );
    expect(evaluation.profile).toBeNull();
    expect(evaluation.reason).toBe("insufficient-samples");
  });

  it("全軸の残差に差が無ければ no-strong-axis", () => {
    const evaluation = evaluateStrengthProfile(
      [
        ...observations(SPEED_MIX, 0.9, 18),
        ...observations(TECH_MIX, 0.9, 18),
        ...observations(ACC_MIX, 0.9, 18),
      ],
      predict(0.93),
    );
    expect(evaluation.profile).toBeNull();
    expect(evaluation.reason).toBe("no-strong-axis");
  });
});
