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
 * して集計する。
 *
 * 「得意」は絶対水準ではなくプレイヤー内での相対比較で判定する。
 * 残差の全体平均はカーブの当て方（対数誤差空間でのフィットと収縮）に
 * よってプレイヤーごとに 0 からずれるため（実測で −0.006〜−0.087）、
 * 軸別平均残差をそのまま 0 と比べると、データが十分でも全軸マイナスに
 * なって得意な軸が存在しないことになってしまう。そこで軸別平均残差を
 * 全体平均で中心化し、全体平均を上回る軸を「相対的に得意」とする。
 * 残差全体が一様にシフトしても選出される軸と重みは変わらない。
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
  /**
   * 軸別の平均残差をプレイヤー全体の平均残差で中心化した値
   * （精度ポイント）。プラスが「自分の平均より得意」。
   */
  meanResidual: number;
  /** 得意な軸の中での相対重み（合計 1）。適合度の計算に使う。 */
  weight: number;
  /** 構成比で重み付けした実効サンプル数。 */
  effectiveSamples: number;
}

/** 得意プロファイル。算出できない場合は null（呼び出し側で機能を無効化）。 */
export interface StrengthProfile {
  /** 中心化した平均残差の降順、最大 MAX_STRONG_AXES 件。重みの合計は 1。 */
  strongAxes: AxisStrength[];
  /**
   * 軸別の中心化した平均残差（ガード不通過の軸も含む全軸）。
   * 値そのものは「プレイヤー全体の平均残差との差」であり、
   * 絶対的な残差ではない。
   */
  meanResiduals: Record<CategoryAxis, number>;
  /** 軸別の実効サンプル数（全軸）。 */
  effectiveSamples: Record<CategoryAxis, number>;
  /** 特徴量カバー率（特徴量ありの観測 / 有効な観測）。 */
  coverage: number;
  /** 特徴量が付いた観測の件数。 */
  featuredCount: number;
}

/** 得意プロファイルを算出できなかった理由（UI での理由表示に使う）。 */
export type StrengthProfileUnavailableReason =
  /** 有効な観測（stars > 0）が無い。 */
  | "no-observations"
  /** 特徴量カバー率が下限未満。 */
  | "low-coverage"
  /** プラスの軸はあるが、実効サンプルが下限に届く軸が無い。 */
  | "insufficient-samples"
  /** 全体平均を上回る軸が無い（軸の間に差が付かない）。 */
  | "no-strong-axis";

/** 得意プロファイルの評価結果。profile が null のときは reason が入る。 */
export interface StrengthProfileEvaluation {
  profile: StrengthProfile | null;
  reason: StrengthProfileUnavailableReason | null;
  /** 特徴量カバー率（特徴量ありの観測 / 有効な観測）。 */
  coverage: number;
  /** 特徴量が付いた観測の件数。 */
  featuredCount: number;
  /** 有効な観測の件数。 */
  validCount: number;
}

/**
 * 観測列と精度カーブの予測関数から得意プロファイルを評価する。
 * ガード（§2.3）に触れた場合は profile が null になり、理由が返る:
 * - 有効な観測（stars > 0）が無い（no-observations）
 * - 特徴量カバー率が MIN_FEATURE_COVERAGE 未満（low-coverage、機能全体を無効化）
 * - 全体平均を上回る軸はあるが実効サンプルが下限未満（insufficient-samples）
 * - 全体平均を上回る軸が無い（no-strong-axis、軸の間に差が付かない）
 */
export const evaluateStrengthProfile = (
  observations: readonly PlayedMapObservation[],
  predictAccuracy: (stars: number, gameMode: string) => number,
): StrengthProfileEvaluation => {
  const valid = observations.filter(
    (observation) =>
      Number.isFinite(observation.stars) && observation.stars > 0,
  );
  if (valid.length === 0) {
    return {
      profile: null,
      reason: "no-observations",
      coverage: 0,
      featuredCount: 0,
      validCount: 0,
    };
  }

  const featured = valid.filter(
    (observation) => observation.feature !== null,
  );
  const coverage = featured.length / valid.length;
  if (coverage < MIN_FEATURE_COVERAGE) {
    return {
      profile: null,
      reason: "low-coverage",
      coverage,
      featuredCount: featured.length,
      validCount: valid.length,
    };
  }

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
  let residualSum = 0;
  for (const observation of featured) {
    const feature = observation.feature as MapCategoryFeature;
    const residual =
      normaliseAccuracy(observation.accuracy) -
      predictAccuracy(observation.stars, observation.gameMode);
    residualSum += residual;
    for (const axis of CATEGORY_AXES) {
      const share = feature.mix[axis];
      if (share <= 0) continue;
      weightedResiduals[axis] += share * residual;
      effectiveSamples[axis] += share;
    }
  }

  // 中心化: 残差の全体平均（特徴量あり観測の単純平均）を引く。
  // 全体平均はカーブの当て方でプレイヤーごとにずれるため、軸の判定は
  // 絶対水準ではなく全体平均との差で行う（ファイル冒頭の説明参照）。
  const overallMeanResidual = residualSum / featured.length;
  const meanResiduals: Record<CategoryAxis, number> = {
    speed: 0,
    tech: 0,
    accuracy: 0,
  };
  for (const axis of CATEGORY_AXES) {
    const rawMean =
      effectiveSamples[axis] > 0
        ? weightedResiduals[axis] / effectiveSamples[axis]
        : 0;
    meanResiduals[axis] = rawMean - overallMeanResidual;
  }

  const candidates = CATEGORY_AXES.filter(
    (axis) =>
      effectiveSamples[axis] >= MIN_AXIS_EFFECTIVE_SAMPLES &&
      meanResiduals[axis] > 0,
  ).sort((a, b) => meanResiduals[b] - meanResiduals[a]);
  const chosen = candidates.slice(0, MAX_STRONG_AXES);
  if (chosen.length === 0) {
    // 全体平均を上回る軸自体が無いのか、上回る軸はあるがサンプル不足
    // なのかを区別する（UI で無効化理由を出すため）。
    const hasPositiveAxis = CATEGORY_AXES.some(
      (axis) => meanResiduals[axis] > 0,
    );
    return {
      profile: null,
      reason: hasPositiveAxis ? "insufficient-samples" : "no-strong-axis",
      coverage,
      featuredCount: featured.length,
      validCount: valid.length,
    };
  }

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
    profile: {
      strongAxes,
      meanResiduals,
      effectiveSamples,
      coverage,
      featuredCount: featured.length,
    },
    reason: null,
    coverage,
    featuredCount: featured.length,
    validCount: valid.length,
  };
};

/**
 * 観測列と精度カーブの予測関数から得意プロファイルを算出する。
 * ガード（§2.3）に触れた場合は null を返す。理由が必要な場合は
 * evaluateStrengthProfile を使うこと。
 */
export const buildStrengthProfile = (
  observations: readonly PlayedMapObservation[],
  predictAccuracy: (stars: number, gameMode: string) => number,
): StrengthProfile | null =>
  evaluateStrengthProfile(observations, predictAccuracy).profile;
