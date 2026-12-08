import type { MapRecommendation } from "../hooks/useMapRecommendations";
import {
  categoryLabel,
  UNIFORM_CATEGORY_MIX,
  type CategoryFilter,
  type CategoryMix,
  type MapCategoryFeature,
} from "./mapCategories";

/**
 * 推薦リストの表示変換（提案5: ソート／フィルタ＋同一曲まとめ）。
 *
 * 既定の「推薦順」は分析側が返した配列順そのもので、v3 の検証済み
 * ランキング（鮮度重み＋ΔPPブレンド）を一切変更しない。ソートは
 * 安定ソートとし、同点の場合は元の順序（＝推薦順）を保つ。
 * フィルタとグループ化は表示だけの変換で、元の配列は変更しない。
 */

export type RecommendationSortKey =
  | "recommended"
  | "deltaPp"
  | "stars"
  | "accuracy";

export interface RecommendationViewOptions {
  sortKey: RecommendationSortKey;
  /** stars の下限（null = 無制限）。境界値は含む。 */
  minStars: number | null;
  /** stars の上限（null = 無制限）。境界値は含む。 */
  maxStars: number | null;
  /** 同じ曲（`leaderboard.map.id`）の複数難易度を1グループにまとめる。 */
  groupBySong: boolean;
  /**
   * 系統フィルタ（null = 無制限）。指定時は特徴量がある譜面だけを
   * 対象に、カテゴリラベルが選択した系統に一致する譜面へ絞り込む。
   * 判定はカードのカテゴリチップと同じ {@link categoryLabel} を使い、
   * チップの表示とフィルタの該当可否を一致させる。並び順は変えない
   * （カテゴリマッチ (c)、TECH_CATEGORY_MATCH §3）。
   */
  category?: CategoryFilter | null;
  /** 系統フィルタの判定に使う特徴量（leaderboard.id がキー）。 */
  categoryFeatures?: ReadonlyMap<number, MapCategoryFeature>;
  /**
   * 系統フィルタの判定に使う参照平均（候補プールの平均構成比）。
   * カードのカテゴリチップに渡すものと同じ値を共有する。省略時は
   * 3軸均等（UNIFORM_CATEGORY_MIX）を参照にする。
   */
  categoryReference?: CategoryMix | null;
}

export interface RecommendationGroup {
  /** グループキー（`leaderboard.map.id`）。 */
  mapId: number;
  /** 代表エントリ（現在の並び順で先頭の難易度）。 */
  head: MapRecommendation;
  /** 代表以外の同じ曲の難易度（現在の並び順）。 */
  others: MapRecommendation[];
}

export interface RecommendationView {
  /** フィルタ通過・ソート後の全件（グループ化前）。プレイリスト書き出しはこちらを使う。 */
  items: MapRecommendation[];
  /** 表示用グループ列。`groupBySong` が false のとき `others` は常に空。 */
  groups: RecommendationGroup[];
}

export const DEFAULT_VIEW_OPTIONS: RecommendationViewOptions = {
  sortKey: "recommended",
  minStars: null,
  maxStars: null,
  groupBySong: true,
};

const sortValue = (
  recommendation: MapRecommendation,
  sortKey: Exclude<RecommendationSortKey, "recommended">,
): number => {
  switch (sortKey) {
    case "deltaPp":
      // 集計途中で display が未付与の間は予測なしとして末尾に置く。
      return (
        recommendation.display?.predictedDeltaPpBest ??
        Number.NEGATIVE_INFINITY
      );
    case "stars":
      return recommendation.leaderboard.realm.stars;
    case "accuracy":
      return recommendation.display?.predictedAccuracy ?? -1;
  }
};

const passesFilter = (
  recommendation: MapRecommendation,
  options: RecommendationViewOptions,
): boolean => {
  const stars = recommendation.leaderboard.realm.stars;
  if (options.minStars !== null && stars < options.minStars) {
    return false;
  }
  if (options.maxStars !== null && stars > options.maxStars) {
    return false;
  }
  if (options.category) {
    const feature = options.categoryFeatures?.get(
      recommendation.leaderboard.id,
    );
    // 系統フィルタは特徴量のある譜面だけが対象。カテゴリチップと
    // 同じラベル判定（参照平均からの偏り）で一致を判定する。
    if (
      !feature ||
      categoryLabel(
        feature.mix,
        options.categoryReference ?? UNIFORM_CATEGORY_MIX,
      ) !== options.category
    ) {
      return false;
    }
  }
  return true;
};

export const buildRecommendationView = (
  recommendations: readonly MapRecommendation[],
  options: RecommendationViewOptions,
): RecommendationView => {
  const filtered = recommendations.filter((recommendation) =>
    passesFilter(recommendation, options),
  );

  const { sortKey } = options;
  const items =
    sortKey === "recommended"
      ? filtered
      : filtered
          .map((recommendation, index) => ({ recommendation, index }))
          .sort((a, b) => {
            const diff =
              sortValue(b.recommendation, sortKey) -
              sortValue(a.recommendation, sortKey);
            return diff !== 0 ? diff : a.index - b.index;
          })
          .map(({ recommendation }) => recommendation);

  if (!options.groupBySong) {
    return {
      items,
      groups: items.map((head) => ({
        mapId: head.leaderboard.map.id,
        head,
        others: [],
      })),
    };
  }

  const groups: RecommendationGroup[] = [];
  const groupByMapId = new Map<number, RecommendationGroup>();
  for (const item of items) {
    const mapId = item.leaderboard.map.id;
    const existing = groupByMapId.get(mapId);
    if (existing) {
      existing.others.push(item);
    } else {
      const group: RecommendationGroup = { mapId, head: item, others: [] };
      groupByMapId.set(mapId, group);
      groups.push(group);
    }
  }
  return { items, groups };
};

/** リスト内の最大 stars（フィルタ UI の上限決定用）。空なら 0。 */
export const maxStarsOf = (
  recommendations: readonly MapRecommendation[],
): number =>
  recommendations.reduce(
    (max, recommendation) =>
      Math.max(max, recommendation.leaderboard.realm.stars),
    0,
  );
