import type { MapRecommendation } from "../hooks/useMapRecommendations";
import { normaliseAccuracy } from "./accuracyCurve";
import {
  dominantAxis,
  type MapCategoryFeature,
} from "./mapCategories";
import type { StrengthProfile } from "./strengthProfile";

/**
 * 推薦カードに付ける「根拠バッヂ」の判定（表示専用）。
 *
 * 並び順には一切影響しない。v3 が順位付けと表示用に既に計算している
 * 信号（鮮度・出現人数・精度カーブ・予測 ΔPP）だけから機械的に付け、
 * カテゴリは固定の小さな語彙に閉じる。しきい値はランク帯で人数規模が
 * 変わるため絶対値ではなく、表示対象リスト内の相対位置（上位 1/4）で
 * 決める。1 カードに付けるのは優先順位の高いものから最大 2 つまで。
 */
export type RecommendationBadgeKey =
  | "aboveCurve"
  | "trending"
  | "inReach"
  | "bigGain"
  | "almostThere"
  | "staple"
  | "strongSpeed"
  | "strongTech"
  | "strongAccuracy";

/**
 * 優先順位（先にあるものから最大 MAX_BADGES 個まで付ける）。
 * 系統バッヂ（得意な◯◯譜面）はカテゴリマッチ機能の表示専用シグナルで、
 * 既存カテゴリより優先度を下に置く（TECH_CATEGORY_MATCH §5.2）。
 */
export const BADGE_PRIORITY: readonly RecommendationBadgeKey[] = [
  "aboveCurve",
  "trending",
  "inReach",
  "bigGain",
  "almostThere",
  "staple",
  "strongSpeed",
  "strongTech",
  "strongAccuracy",
];

/**
 * バッヂの先行グリフ。サイトが読み込む ascii.rest mono の収録範囲
 * （U+2500–259F / U+25CF）から選ぶ。「格上」は既存の warning チップ
 * 表記を踏襲するためグリフを持たない。
 */
export const BADGE_GLYPHS: Record<RecommendationBadgeKey, string> = {
  aboveCurve: "",
  trending: "▲",
  inReach: "◎",
  bigGain: "◆",
  almostThere: "▸",
  staple: "●",
  strongSpeed: "▶",
  strongTech: "▩",
  strongAccuracy: "◉",
};

/** 1 カードに付けるバッヂの上限。付けすぎると誰も見なくなる。 */
export const MAX_BADGES = 2;
/** 相対しきい値: リスト内でこの分位以上を「上位」とみなす。 */
const TOP_QUANTILE = 0.75;
/** 「今伸びてる」の絶対下限。1–2 人の更新で付けない。 */
const MIN_TRENDING_RECENT_PLAYERS = 3;
/** 「あと少し」とみなす、自分の精度と予測精度の差の上限。 */
const ALMOST_THERE_ACCURACY_GAP = 0.01;
/**
 * 相対しきい値を使うための最小件数。件数が少ないと「上位 1/4」が
 * ノイズになるため、その場合は相対バッヂ（今伸びてる／伸びしろ大／
 * 定番）を付けず、絶対条件のバッヂだけを対象にする。
 */
const MIN_LIST_SIZE_FOR_RELATIVE_BADGES = 8;

/**
 * 上位 1/4 の境界値。同点はすべて含むため、実際の該当率は 25% を
 * 超えることがある（人数系の信号は同点が固まりやすい）。
 */
const topQuantileThreshold = (values: readonly number[]): number => {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.floor(sorted.length * TOP_QUANTILE),
  );
  return sorted[index];
};

/** カテゴリマッチ用の追加材料（特徴量と得意プロファイル）。 */
export interface RecommendationBadgeCategoryContext {
  features: ReadonlyMap<number, MapCategoryFeature>;
  profile: StrengthProfile | null;
}

/**
 * タブの全推薦（表示前の全件）から、譜面ごとのバッヂを組み立てる。
 * キーは leaderboard.id。バッヂが付かない譜面は含まない。
 *
 * カテゴリ材料が渡された場合、系統バッヂ（得意な◯◯譜面）も判定する:
 * 譜面の主軸がプレイヤーの得意な軸と一致したときだけ付ける絶対条件で、
 * 相対バッヂの最小件数には縛られない。得意プロファイルが無い
 * （サンプル不足で無効化されている）場合は付けない。
 */
export const buildRecommendationBadges = (
  recommendations: readonly MapRecommendation[],
  category?: RecommendationBadgeCategoryContext,
): Map<number, RecommendationBadgeKey[]> => {
  const strongAxes = new Set(
    category?.profile?.strongAxes.map((strength) => strength.axis) ?? [],
  );
  const displays = recommendations.flatMap((recommendation) =>
    recommendation.display ? [recommendation.display] : [],
  );
  const recentThreshold = topQuantileThreshold(
    displays.map((display) => display.recentPlayerCount),
  );
  const gainThreshold = topQuantileThreshold(
    displays.map((display) => display.predictedDeltaPpMedian),
  );
  const appearanceThreshold = topQuantileThreshold(
    recommendations.map((recommendation) => recommendation.appearanceCount),
  );
  const useRelativeBadges =
    recommendations.length >= MIN_LIST_SIZE_FOR_RELATIVE_BADGES;

  const result = new Map<number, RecommendationBadgeKey[]>();
  for (const recommendation of recommendations) {
    const display = recommendation.display;
    // 内訳表示は display 前提なので、集計が付いていない譜面には付けない。
    if (display === undefined) continue;
    const isTrending =
      useRelativeBadges &&
      display !== undefined &&
      display.recentPlayerCount >= MIN_TRENDING_RECENT_PLAYERS &&
      display.recentPlayerCount >= recentThreshold;
    const myAccuracy =
      recommendation.myScore != null
        ? normaliseAccuracy(recommendation.myScore.accuracy)
        : null;
    const accuracyGap =
      display !== undefined && myAccuracy !== null
        ? display.predictedAccuracy - myAccuracy
        : null;
    const categoryFeature = category?.features.get(
      recommendation.leaderboard.id,
    );
    const categoryDominant = categoryFeature
      ? dominantAxis(categoryFeature.mix)
      : null;
    const matched: Record<RecommendationBadgeKey, boolean> = {
      aboveCurve: display?.isAboveCurve ?? false,
      trending: isTrending,
      inReach:
        display !== undefined &&
        display.competitorMedianAccuracy <= display.predictedAccuracy,
      bigGain:
        useRelativeBadges &&
        display !== undefined &&
        display.predictedDeltaPpMedian > 0 &&
        display.predictedDeltaPpMedian >= gainThreshold,
      almostThere:
        recommendation.kind === "IMPROVEMENT" &&
        accuracyGap !== null &&
        accuracyGap > 0 &&
        accuracyGap <= ALMOST_THERE_ACCURACY_GAP &&
        display !== undefined &&
        display.predictedDeltaPpMedian > 0,
      staple:
        useRelativeBadges &&
        recommendation.appearanceCount >= appearanceThreshold &&
        !isTrending,
      strongSpeed:
        categoryDominant === "speed" && strongAxes.has("speed"),
      strongTech: categoryDominant === "tech" && strongAxes.has("tech"),
      strongAccuracy:
        categoryDominant === "accuracy" && strongAxes.has("accuracy"),
    };
    const badges = BADGE_PRIORITY.filter((key) => matched[key]).slice(
      0,
      MAX_BADGES,
    );
    if (badges.length > 0) {
      result.set(recommendation.leaderboard.id, badges);
    }
  }
  return result;
};
