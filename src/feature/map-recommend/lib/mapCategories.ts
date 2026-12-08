import type { MapRecommendation } from "../hooks/useMapRecommendations";
import type { StrengthProfile } from "./strengthProfile";

/**
 * 譜面の「系統」（カテゴリ）特徴量まわりの純粋関数群
 * （TECH_CATEGORY_MATCH_2026-12-03.md §1.4 / §2.2 / §2.4）。
 *
 * 系統は排他的なラベルではなく、スピード（pass）／テック（tech）／
 * 精度（acc）の3軸の構成比として連続値で扱う。主軸は BeatLeader の
 * 難易度別レーティングの構成比で、取れない譜面は BeatSaver の NPS を
 * ★帯内で正規化したスピード軸のみで補完する（フォールバック時は
 * tech / accuracy の構成比は 0）。
 *
 * ここにある関数はすべて決定的で、順位付け（v3 のランキング計算）には
 * 一切関与しない。表示・絞り込み・別タブの選出だけに使う。
 */

/** 系統の3軸。 */
export type CategoryAxis = "speed" | "tech" | "accuracy";

/** フィルタで選べる系統（3軸＋バランス）。 */
export type CategoryFilter = CategoryAxis | "balanced";

/** 軸の固定順序（同点時のタイブレークに使う）。 */
export const CATEGORY_AXES: readonly CategoryAxis[] = [
  "speed",
  "tech",
  "accuracy",
];

/** 3軸の構成比（合計 1）。 */
export interface CategoryMix {
  speed: number;
  tech: number;
  accuracy: number;
}

/** 特徴量の出所。 */
export type MapCategorySource = "beatleader" | "beatsaver-nps";

/** 難易度（leaderboard）単位の系統特徴量。 */
export interface MapCategoryFeature {
  mix: CategoryMix;
  source: MapCategorySource;
}

/** BeatLeader の難易度別レーティング（生値）。 */
export interface CategoryRatings {
  tech: number;
  acc: number;
  pass: number;
}

/**
 * 主軸とみなす構成比の下限。3軸均等なら各 1/3 なので、それを明確に
 * 上回る 0.45 以上を「突出している」とする。下回る譜面はバランス。
 * 現在は系統フィルタの判定（recommendationView）だけが使う。
 * カードに出すカテゴリラベルは分布の偏りに弱いこの絶対判定ではなく
 * {@link categoryLabel} の相対判定を使う（理由はそちらのコメント参照）。
 */
export const DOMINANT_AXIS_MIN_SHARE = 0.45;

/**
 * カテゴリラベル（{@link categoryLabel}）で「偏りがある」とみなす、
 * 参照平均からの構成比の超過分の下限（3ポイント）。
 *
 * 実データの構成比は accuracy 寄りに偏って分布し（候補プールの平均で
 * accuracy 0.42〜0.46）、軸ごとのばらつき幅も小さいため、構成比そのもの
 * への絶対閾値（0.45）や最大軸の単純採用では、ラベルが accuracy か
 * バランスに潰れて speed / tech がほぼ出ない（2026-12-07 実測:
 * fox100 のプール96件で絶対閾値だと accuracy 70% / バランス 30% /
 * speed・tech 0%、最大軸採用でも accuracy 98%）。そこで「プールの平均
 * 的な譜面と比べてどの軸が際立っているか」でラベルを決める。
 * 下限 0.03 は実プール2件（fox100 96件 / Taichidesu 91件）で測った
 * 分布から、どの軸も 0% にならずバランスが過半を占めない値として選んだ
 * （両プールとも speed 26〜35% / tech 26% / accuracy 13% /
 * バランス 25〜35%）。0.05 ではバランスが 49〜64% に膨らむ。
 */
export const CATEGORY_LABEL_MIN_EXCESS = 0.03;

/** カテゴリラベルの先行グリフ（バッヂと同じ収録範囲から選ぶ）。 */
export const CATEGORY_GLYPHS: Record<CategoryAxis | "balanced", string> = {
  speed: "▶",
  tech: "▩",
  accuracy: "◉",
  balanced: "◇",
};

/**
 * 「得意な系統の譜面」タブの選出に必要な、特徴量あり候補の最小件数。
 * これ未満では「上位 1/4」という相対選出の粒度が粗すぎるため選出しない。
 */
export const MIN_STRONG_SUITE_CANDIDATES = 4;

/** 「得意な系統の譜面」タブの最大件数（他タブの上限と揃える）。 */
export const MAX_STRONG_SUITE = 50;

/**
 * BeatLeader レーティングを3軸構成比に変換する。
 * スピード軸は passRating（クリア難度寄り＝密度・持続負荷）に対応させる
 * （レポート §1.4 / §5.2 の定義）。いずれかが欠ける・合計が 0 以下の
 * 場合は変換できないため null を返す。
 */
export const categoryMixFromRatings = (
  ratings: CategoryRatings | null | undefined,
): CategoryMix | null => {
  if (!ratings) return null;
  const { tech, acc, pass } = ratings;
  if (
    !Number.isFinite(tech) ||
    !Number.isFinite(acc) ||
    !Number.isFinite(pass)
  ) {
    return null;
  }
  const total = tech + acc + pass;
  if (total <= 0) return null;
  return {
    speed: pass / total,
    tech: tech / total,
    accuracy: acc / total,
  };
};

/**
 * 最も寄っている軸。構成比が DOMINANT_AXIS_MIN_SHARE 未満しかない譜面は
 * どの軸も突出していないため "balanced" とする。同点の場合は
 * CATEGORY_AXES の順（speed → tech → accuracy）で先の軸を採る。
 * 現在は系統フィルタの判定専用。カードのカテゴリラベルには
 * {@link categoryLabel} を使う。
 */
export const dominantAxis = (
  mix: CategoryMix,
): CategoryAxis | "balanced" => {
  let best: CategoryAxis = "speed";
  for (const axis of CATEGORY_AXES) {
    if (mix[axis] > mix[best]) best = axis;
  }
  return mix[best] >= DOMINANT_AXIS_MIN_SHARE ? best : "balanced";
};

/**
 * カテゴリラベルの参照平均（候補プールの平均構成比）。
 *
 * 3軸そろった BeatLeader 由来の構成比だけを平均する。NPS
 * フォールバックの構成比は speed 軸しか持たず（他軸 0）、混ぜると
 * 参照が歪むため、BeatLeader 由来が1件も無い場合に限って全件を使う。
 * 対象が無ければ null。
 */
export const categoryReferenceMix = (
  features: Iterable<MapCategoryFeature>,
): CategoryMix | null => {
  const beatLeaderMixes: CategoryMix[] = [];
  const allMixes: CategoryMix[] = [];
  for (const feature of features) {
    allMixes.push(feature.mix);
    if (feature.source === "beatleader") beatLeaderMixes.push(feature.mix);
  }
  const mixes = beatLeaderMixes.length > 0 ? beatLeaderMixes : allMixes;
  if (mixes.length === 0) return null;
  const mean: CategoryMix = { speed: 0, tech: 0, accuracy: 0 };
  for (const mix of mixes) {
    mean.speed += mix.speed / mixes.length;
    mean.tech += mix.tech / mixes.length;
    mean.accuracy += mix.accuracy / mixes.length;
  }
  return mean;
};

/**
 * 譜面のカテゴリラベル（カード表示用）。参照平均（プールの平均構成比）
 * と比べて最も際立っている軸をラベルとし、際立ちが
 * CATEGORY_LABEL_MIN_EXCESS 未満なら "balanced" とする。
 * 同点の場合は CATEGORY_AXES の順で先の軸を採る。
 *
 * 構成比の絶対値ではなくプール平均からの超過分で比べるのは、実データ
 * の構成比が accuracy 寄りに偏り、絶対判定では speed / tech のラベルが
 * ほぼ出ないため（{@link CATEGORY_LABEL_MIN_EXCESS} のコメント参照）。
 * ラベルは「このプールの平均的な譜面と比べた偏り」を表す相対的な
 * 性格付けであり、同じ譜面でもプールが変われば変わりうる。
 * NPS フォールバックの構成比（speed のみ）に対しても、speed の
 * 超過分が下限以上なら speed、下限未満なら balanced として扱う。
 */
export const categoryLabel = (
  mix: CategoryMix,
  reference: CategoryMix,
): CategoryAxis | "balanced" => {
  let best: CategoryAxis = "speed";
  let bestExcess = Number.NEGATIVE_INFINITY;
  for (const axis of CATEGORY_AXES) {
    const excess = mix[axis] - reference[axis];
    if (excess > bestExcess) {
      bestExcess = excess;
      best = axis;
    }
  }
  return bestExcess >= CATEGORY_LABEL_MIN_EXCESS ? best : "balanced";
};

/**
 * 得意プロファイルへの適合度。得意な軸（プロファイルの重みを持つ軸）
 * について「重み × 構成比」の合計を取る。得意でない軸の重みは 0。
 * 3軸均等な譜面では重みの合計が 1 のため適合度はちょうど 1/3 になるが、
 * 実データの構成比は accuracy 寄りに偏って分布するため、適合度の絶対値
 * 自体に意味は持たせず、選出は候補プール内での相対比較で行う
 * （{@link buildStrongSuitList} 参照）。
 */
export const categoryFit = (
  mix: CategoryMix,
  profile: StrengthProfile,
): number => {
  let fit = 0;
  for (const strength of profile.strongAxes) {
    fit += strength.weight * mix[strength.axis];
  }
  return fit;
};

/**
 * 「得意な系統の譜面」タブの選出（Phase 2 (b) のタブ形式）。
 *
 * 候補プールは両タブ（スコア更新候補→未プレイ候補の順に連結したもの）
 * とし、特徴量がある候補について適合度を計算する。選出は絶対閾値では
 * なくプール内の相対順位で行い、適合度の上位 1/4（境界の同点を含む）を
 * 残す。絶対閾値（旧: 均等な譜面の適合度 1/3）では、構成比の分布が
 * accuracy 寄りに偏っているため speed / tech が得意なプレイヤーでは
 * プール全体の最大値自体が閾値に届かず、常時 0 件になっていた
 * （2026-12-07 の実データ診断: fox100 のプール 96 件で最大 0.330）。
 * 相対選出は根拠バッヂの「タブ内上位 1/4」方式と揃えたもので、
 * プレイヤー・プールによらず「候補の中で得意な系統に最も寄った譜面」
 * が選ばれる。
 *
 * ただし、特徴量がある候補が MIN_STRONG_SUITE_CANDIDATES 未満の場合と、
 * 適合度が全件同値（ばらつきが無く優劣を付けられない）場合は選出しない。
 * 並びは適合度降順、同点は候補プール内の元の順序（＝既存タブの v3 順序）
 * でタイブレークする。既存タブの内容・順序には一切影響しない。
 */
export const buildStrongSuitList = (
  improvements: readonly MapRecommendation[],
  unplayed: readonly MapRecommendation[],
  features: ReadonlyMap<number, MapCategoryFeature>,
  profile: StrengthProfile,
): MapRecommendation[] => {
  const pool = [...improvements, ...unplayed];
  const scored: { recommendation: MapRecommendation; fit: number; index: number }[] =
    [];
  pool.forEach((recommendation, index) => {
    const feature = features.get(recommendation.leaderboard.id);
    if (!feature) return;
    scored.push({
      recommendation,
      fit: categoryFit(feature.mix, profile),
      index,
    });
  });
  if (scored.length < MIN_STRONG_SUITE_CANDIDATES) return [];

  const fitsDescending = scored
    .map((entry) => entry.fit)
    .sort((a, b) => b - a);
  // 適合度にばらつきが無ければ「より合っている」候補は存在しない。
  if (fitsDescending[0] - fitsDescending[fitsDescending.length - 1] <= 1e-9) {
    return [];
  }
  const quartileCount = Math.ceil(scored.length / 4);
  const threshold = fitsDescending[quartileCount - 1];
  const selected = scored.filter((entry) => entry.fit >= threshold - 1e-9);
  selected.sort((a, b) => b.fit - a.fit || a.index - b.index);
  return selected
    .slice(0, MAX_STRONG_SUITE)
    .map(({ recommendation }) => recommendation);
};
