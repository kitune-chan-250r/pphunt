import { normaliseAccuracy } from "./accuracyCurve";
import {
  CATEGORY_AXES,
  type CategoryAxis,
  type MapCategoryFeature,
} from "./mapCategories";

/**
 * プレイヤーの「得意な系統」プロファイルの算出
 * （TECH_CATEGORY_MATCH_2026-12-03.md §2.2 / §2.3）。
 *
 * 軸ごとの素の精度平均を比べると難度バイアス（難しい系統ほど精度が
 * 低く出る）を拾ってしまうため、個人の精度–stars カーブとの残差
 * （実績精度 − 同 stars での予測精度）を系統軸ごとに構成比で重み付け
 * して集計する。残差がプラスの軸が「その難しさにしては上手く
 * 叩けている」＝得意な軸になる。
 *
 * サンプル不足のときに誤った得意表示を出すくらいなら出さない方が
 * 誠実という既存方針に沿い、ガードに触れた場合は null（機能全体を
 * 無効化）を返す。
 */

/** 軸ごとの有効サンプルの下限（構成比で重み付けした実効件数）。 */
export const MIN_AXIS_EFFECTIVE_SAMPLES = 10;
/** 特徴量が付いたプレイ済み譜面の割合の下限。これ未満なら全体を無効化。 */
export const MIN_FEATURE_COVERAGE = 0.5;
/** 「得意な軸」として提示する上限。 */
export const MAX_STRONG_AXES = 2;

/** プレイ済み譜面1件分の観測（leaderboard 単位に1件化したもの）。 */
export interface PlayedMapObservation {
  stars: number;
  /** ScoreSaber の characteristic（精度カーブの予測に使う）。 */
  gameMode: string;
  /** 生の精度（分数 0–1 またはパーセント）。 */
  accuracy: number;
  /** 系統特徴量。取れていない譜面は null。 */
  feature: MapCategoryFeature | null;
}

/** 得意な軸1件分。 */
export interface AxisStrength {
  axis: CategoryAxis;
  /** 軸別の平均残差（精度ポイント）。プラスが得意。 */
  meanResidual: number;
  /** 得意な軸の中での相対重み（合計 1）。適合度の計算に使う。 */
  weight: number;
  /** 構成比で重み付けした実効サンプル数。 */
  effectiveSamples: number;
}

/** 得意プロファイル。算出できない場合は null（呼び出し側で機能を無効化）。 */
export interface StrengthProfile {
  /** 平均残差の降順、最大 MAX_STRONG_AXES 件。重みの合計は 1。 */
  strongAxes: AxisStrength[];
  /** 軸別の平均残差（ガード不通過の軸も含む全軸）。 */
  meanResiduals: Record<CategoryAxis, number>;
  /** 軸別の実効サンプル数（全軸）。 */
  effectiveSamples: Record<CategoryAxis, number>;
  /** 特徴量カバー率（特徴量ありの観測 / 有効な観測）。 */
  coverage: number;
  /** 特徴量が付いた観測の件数。 */
  featuredCount: number;
}

/**
 * 観測列と精度カーブの予測関数から得意プロファイルを算出する。
 * ガード（§2.3）に触れた場合は null を返す:
 * - 有効な観測（stars > 0）が無い
 * - 特徴量カバー率が MIN_FEATURE_COVERAGE 未満（機能全体を無効化）
 * - 実効サンプルが MIN_AXIS_EFFECTIVE_SAMPLES 以上の軸が無い、
 *   または平均残差がプラスの軸が無い（得意な軸が存在しない）
 */
export const buildStrengthProfile = (
  observations: readonly PlayedMapObservation[],
  predictAccuracy: (stars: number, gameMode: string) => number,
): StrengthProfile | null => {
  const valid = observations.filter(
    (observation) =>
      Number.isFinite(observation.stars) && observation.stars > 0,
  );
  if (valid.length === 0) return null;

  const featured = valid.filter(
    (observation) => observation.feature !== null,
  );
  const coverage = featured.length / valid.length;
  if (coverage < MIN_FEATURE_COVERAGE) return null;

  const weightedResiduals: Record<CategoryAxis, number> = {
    speed: 0,
    tech: 0,
    accuracy: 0,
  };
  const effectiveSamples: Record<CategoryAxis, number> = {
    speed: 0,
    tech: 0,
    accuracy: 0,
  };
  for (const observation of featured) {
    const feature = observation.feature as MapCategoryFeature;
    const residual =
      normaliseAccuracy(observation.accuracy) -
      predictAccuracy(observation.stars, observation.gameMode);
    for (const axis of CATEGORY_AXES) {
      const share = feature.mix[axis];
      if (share <= 0) continue;
      weightedResiduals[axis] += share * residual;
      effectiveSamples[axis] += share;
    }
  }

  const meanResiduals: Record<CategoryAxis, number> = {
    speed: 0,
    tech: 0,
    accuracy: 0,
  };
  for (const axis of CATEGORY_AXES) {
    meanResiduals[axis] =
      effectiveSamples[axis] > 0
        ? weightedResiduals[axis] / effectiveSamples[axis]
        : 0;
  }

  const candidates = CATEGORY_AXES.filter(
    (axis) =>
      effectiveSamples[axis] >= MIN_AXIS_EFFECTIVE_SAMPLES &&
      meanResiduals[axis] > 0,
  ).sort((a, b) => meanResiduals[b] - meanResiduals[a]);
  const chosen = candidates.slice(0, MAX_STRONG_AXES);
  if (chosen.length === 0) return null;

  const totalResidual = chosen.reduce(
    (sum, axis) => sum + meanResiduals[axis],
    0,
  );
  const strongAxes: AxisStrength[] = chosen.map((axis) => ({
    axis,
    meanResidual: meanResiduals[axis],
    weight: meanResiduals[axis] / totalResidual,
    effectiveSamples: effectiveSamples[axis],
  }));

  return {
    strongAxes,
    meanResiduals,
    effectiveSamples,
    coverage,
    featuredCount: featured.length,
  };
};
