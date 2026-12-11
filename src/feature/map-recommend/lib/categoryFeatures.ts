import axios from "axios";
import { getPersistentCache, setPersistentCache } from "./cache";
import {
  categoryMixFromRatings,
  type CategoryRatings,
  type MapCategoryFeature,
} from "./mapCategories";

/**
 * 系統特徴量の取得レイヤー（TECH_CATEGORY_MATCH_2026-12-03.md §1.4 /
 * §1.3 / §4.2）。
 *
 * 主軸は BeatLeader の難易度別レーティング（tech / acc / pass）で、
 * 取れない譜面は BeatSaver の難易度統計 NPS を ★帯内で正規化して
 * スピード軸だけを補完する。特徴量は譜面（hash＋難易度＋gameMode）に
 * 対して不変なので IndexedDB に永続キャッシュし、2回目以降の分析では
 * 新規譜面分だけを取得する。
 *
 * 取得は分析本体のクリティカルパスには乗せない（呼び出し側が分析完了
 * 後に遅延フェーズとして呼ぶ）。失敗した譜面は「特徴量なし」として
 * 静かに扱い、本体分析には影響させない。
 */

export const BEATLEADER_BASE_URL = "/api/beatleader";
export const BEATSAVER_BASE_URL = "/api/beatsaver";

/** 特徴量キャッシュの TTL。譜面に対して不変の値なので実質無期限に置く。 */
export const CATEGORY_CACHE_TTL_MS = 365 * 24 * 60 * 60 * 1000;

const CATEGORY_CACHE_KEY_PREFIX = "map-category-v1:";
/** 同時に叩く hash 数の上限（両 API のレート制限に配慮し控えめにする）。 */
export const CATEGORY_FETCH_CONCURRENCY = 3;
const REQUEST_TIMEOUT_MS = 15_000;

/** 特徴量取得の対象（leaderboard 単位）。 */
export interface CategoryFeatureTarget {
  leaderboardId: number;
  hash: string;
  /** ScoreSaber の数値難易度（1/3/5/7/9）。 */
  difficultyValue: number;
  /** ScoreSaber の gameMode（例: "SoloStandard"）。 */
  gameMode: string;
  stars: number;
}

/** キャッシュに保存する生データ（構成比への変換は利用時に行う）。 */
export interface RawCategoryData {
  ratings: CategoryRatings | null;
  nps: number | null;
}

const EMPTY_RAW: RawCategoryData = { ratings: null, nps: null };

/** ScoreSaber の gameMode を BeatLeader / BeatSaver の表記に寄せる。 */
export const normaliseGameMode = (gameMode: string): string =>
  gameMode.startsWith("Solo") ? gameMode.slice("Solo".length) : gameMode;

const cacheKeyOf = (target: CategoryFeatureTarget): string =>
  `${CATEGORY_CACHE_KEY_PREFIX}${target.hash.toLowerCase()}:${
    target.difficultyValue
  }:${normaliseGameMode(target.gameMode)}`;

interface BeatLeaderDifficulty {
  value?: number;
  modeName?: string;
  techRating?: number | null;
  accRating?: number | null;
  passRating?: number | null;
}

interface BeatLeaderMapResponse {
  difficulties?: BeatLeaderDifficulty[];
}

/**
 * BeatLeader `/map/hash/{hash}` のレスポンスから、対象難易度
 * （数値難易度＋gameMode）のレーティングを取り出す。該当難易度が
 * 無い・値が欠ける・合計 0 の場合は null。
 */
export const parseBeatLeaderRatings = (
  body: unknown,
  difficultyValue: number,
  gameMode: string,
): CategoryRatings | null => {
  const difficulties = (body as BeatLeaderMapResponse | null)?.difficulties;
  if (!Array.isArray(difficulties)) return null;
  const mode = normaliseGameMode(gameMode);
  const entry = difficulties.find(
    (difficulty) =>
      difficulty.value === difficultyValue && difficulty.modeName === mode,
  );
  if (!entry) return null;
  const ratings: CategoryRatings = {
    tech: entry.techRating ?? Number.NaN,
    acc: entry.accRating ?? Number.NaN,
    pass: entry.passRating ?? Number.NaN,
  };
  return categoryMixFromRatings(ratings) !== null ? ratings : null;
};

const DIFFICULTY_NAME_BY_VALUE: Readonly<Record<number, string>> = {
  1: "Easy",
  3: "Normal",
  5: "Hard",
  7: "Expert",
  9: "ExpertPlus",
};

interface BeatSaverDiff {
  difficulty?: string;
  characteristic?: string;
  nps?: number;
}

interface BeatSaverVersion {
  hash?: string;
  diffs?: BeatSaverDiff[];
}

interface BeatSaverMapResponse {
  versions?: BeatSaverVersion[];
}

/**
 * BeatSaver `/maps/hash/{hash}` のレスポンスから、対象バージョン・
 * 難易度の NPS を取り出す。該当が無い場合は null。
 */
export const parseBeatSaverNps = (
  body: unknown,
  hash: string,
  difficultyValue: number,
  gameMode: string,
): number | null => {
  const versions = (body as BeatSaverMapResponse | null)?.versions;
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const wantedHash = hash.toLowerCase();
  const version =
    versions.find((candidate) => candidate.hash?.toLowerCase() === wantedHash) ??
    (versions.length === 1 ? versions[0] : undefined);
  if (!version || !Array.isArray(version.diffs)) return null;
  const difficultyName = DIFFICULTY_NAME_BY_VALUE[difficultyValue];
  if (!difficultyName) return null;
  const mode = normaliseGameMode(gameMode);
  const diff = version.diffs.find(
    (candidate) =>
      candidate.difficulty === difficultyName &&
      (candidate.characteristic === undefined ||
        candidate.characteristic === mode),
  );
  return typeof diff?.nps === "number" && Number.isFinite(diff.nps)
    ? diff.nps
    : null;
};

const mapWithConcurrency = async <T>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<void>,
) => {
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        await task(items[index]);
      }
    },
  );
  await Promise.all(workers);
};

export interface FetchRawCategoryDataOptions {
  concurrency?: number;
  isCancelled?: () => boolean;
  /**
   * 解決済み件数の進捗通知（重複を除いた対象件数ベース）。
   * キャッシュ解決直後と、hash グループの処理が終わるたびに呼ばれる。
   */
  onProgress?: (resolved: number, total: number) => void;
}

/**
 * 対象譜面の生データ（BL レーティング／BS NPS）を、キャッシュ→
 * BeatLeader→BeatSaver の順で解決する。hash 単位でまとめて取得し、
 * 同時実行は控えめに制限する。ネットワーク失敗は「データなし」と
 * して返し、例外は投げない（失敗分はキャッシュしないので次回再試行
 * できる）。
 */
export const fetchRawCategoryData = async (
  targets: readonly CategoryFeatureTarget[],
  options: FetchRawCategoryDataOptions = {},
): Promise<Map<number, RawCategoryData>> => {
  const {
    concurrency = CATEGORY_FETCH_CONCURRENCY,
    isCancelled,
    onProgress,
  } = options;
  const result = new Map<number, RawCategoryData>();

  const uniqueTargets = new Map<number, CategoryFeatureTarget>();
  for (const target of targets) {
    if (!uniqueTargets.has(target.leaderboardId)) {
      uniqueTargets.set(target.leaderboardId, target);
    }
  }
  const totalTargets = uniqueTargets.size;
  let resolvedCount = 0;
  const reportProgress = () => {
    onProgress?.(resolvedCount, totalTargets);
  };

  // まず永続キャッシュから解決する。
  const missing: CategoryFeatureTarget[] = [];
  await Promise.all(
    [...uniqueTargets.values()].map(async (target) => {
      const cached = await getPersistentCache<RawCategoryData>(
        cacheKeyOf(target),
      );
      if (cached) {
        result.set(target.leaderboardId, cached);
      } else {
        missing.push(target);
      }
    }),
  );
  resolvedCount = result.size;
  reportProgress();
  if (missing.length === 0) return result;

  // hash 単位にまとめる（1回の取得で全難易度分が返る）。
  const targetsByHash = new Map<string, CategoryFeatureTarget[]>();
  for (const target of missing) {
    const key = target.hash.toLowerCase();
    const group = targetsByHash.get(key) ?? [];
    group.push(target);
    targetsByHash.set(key, group);
  }

  await mapWithConcurrency(
    [...targetsByHash.entries()],
    concurrency,
    async ([hash, group]) => {
      if (isCancelled?.()) return;
      let fetchedOk = false;
      const raws = new Map<number, RawCategoryData>(
        group.map((target) => [target.leaderboardId, { ...EMPTY_RAW }]),
      );

      try {
        const response = await axios.get<BeatLeaderMapResponse>(
          `${BEATLEADER_BASE_URL}/map/hash/${hash}`,
          {
            headers: { Accept: "application/json" },
            timeout: REQUEST_TIMEOUT_MS,
          },
        );
        fetchedOk = true;
        for (const target of group) {
          const ratings = parseBeatLeaderRatings(
            response.data,
            target.difficultyValue,
            target.gameMode,
          );
          if (ratings) {
            raws.get(target.leaderboardId)!.ratings = ratings;
          }
        }
      } catch {
        // BeatLeader に無い譜面は BeatSaver フォールバックへ進む。
      }

      const needsNps = group.filter(
        (target) => raws.get(target.leaderboardId)?.ratings === null,
      );
      if (needsNps.length > 0 && !isCancelled?.()) {
        try {
          const response = await axios.get<BeatSaverMapResponse>(
            `${BEATSAVER_BASE_URL}/maps/hash/${hash}`,
            {
              headers: { Accept: "application/json" },
              timeout: REQUEST_TIMEOUT_MS,
            },
          );
          fetchedOk = true;
          for (const target of needsNps) {
            const nps = parseBeatSaverNps(
              response.data,
              target.hash,
              target.difficultyValue,
              target.gameMode,
            );
            if (nps !== null) {
              raws.get(target.leaderboardId)!.nps = nps;
            }
          }
        } catch {
          // フォールバックも失敗した譜面は特徴量なしとして扱う。
        }
      }

      for (const target of group) {
        const raw = raws.get(target.leaderboardId) ?? EMPTY_RAW;
        result.set(target.leaderboardId, raw);
        if (fetchedOk) {
          await setPersistentCache(
            cacheKeyOf(target),
            raw,
            CATEGORY_CACHE_TTL_MS,
          );
        }
      }
      resolvedCount += group.length;
      reportProgress();
    },
  );

  return result;
};

/**
 * ★帯（floor(stars)）内での NPS の相対位置 [0, 1] を返す正規化関数を、
 * 母集団（対象譜面全体の stars と NPS）から作る。帯内のサンプルが
 * 2件未満または幅が無い帯は母集団全体の範囲で代用する。
 */
export const buildNpsNormalizer = (
  population: readonly { stars: number; nps: number }[],
): ((stars: number, nps: number) => number) => {
  const rangeOf = (
    entries: readonly { nps: number }[],
  ): { min: number; max: number } | null => {
    if (entries.length === 0) return null;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
      if (entry.nps < min) min = entry.nps;
      if (entry.nps > max) max = entry.nps;
    }
    return { min, max };
  };
  const globalRange = rangeOf(population);
  const bandRanges = new Map<number, { min: number; max: number } | null>();
  const bands = new Map<number, { stars: number; nps: number }[]>();
  for (const entry of population) {
    const band = Math.floor(entry.stars);
    const list = bands.get(band) ?? [];
    list.push(entry);
    bands.set(band, list);
  }
  for (const [band, entries] of bands) {
    bandRanges.set(band, entries.length >= 2 ? rangeOf(entries) : null);
  }
  return (stars: number, nps: number): number => {
    const range = bandRanges.get(Math.floor(stars)) ?? globalRange;
    if (!range) return 0.5;
    if (range.max <= range.min) return 0.5;
    return Math.min(1, Math.max(0, (nps - range.min) / (range.max - range.min)));
  };
};

/**
 * 生データを系統特徴量に変換する。BeatLeader レーティングがある譜面は
 * 3軸構成比、無い譜面は NPS の ★帯内正規化でスピード軸のみを補完する
 * （レポート §1.3 / §5.2）。どちらも無い譜面は結果に含めない。
 */
export const buildCategoryFeatures = (
  targets: readonly CategoryFeatureTarget[],
  rawById: ReadonlyMap<number, RawCategoryData>,
): Map<number, MapCategoryFeature> => {
  const population: { stars: number; nps: number }[] = [];
  for (const target of targets) {
    const raw = rawById.get(target.leaderboardId);
    if (raw?.nps !== null && raw?.nps !== undefined) {
      population.push({ stars: target.stars, nps: raw.nps });
    }
  }
  const normaliseNps = buildNpsNormalizer(population);

  const features = new Map<number, MapCategoryFeature>();
  for (const target of targets) {
    const raw = rawById.get(target.leaderboardId);
    if (!raw) continue;
    const mix = categoryMixFromRatings(raw.ratings);
    if (mix) {
      features.set(target.leaderboardId, { mix, source: "beatleader" });
    } else if (raw.nps !== null) {
      features.set(target.leaderboardId, {
        mix: {
          speed: normaliseNps(target.stars, raw.nps),
          tech: 0,
          accuracy: 0,
        },
        source: "beatsaver-nps",
      });
    }
  }
  return features;
};
