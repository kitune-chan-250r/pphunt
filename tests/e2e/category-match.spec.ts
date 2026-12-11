import { expect, test, type Page, type Route } from "@playwright/test";
import type {
  Leaderboard,
  PaginatedResponse,
  PlayerProfile,
  PlayerScoreEntry,
  RankedPlayer,
  Score,
} from "../../src/feature/scoresaber/types/ScoreSaber";

/**
 * カテゴリマッチ（TECH_CATEGORY_MATCH_2026-12-03）の E2E:
 * - BeatLeader のモック特徴量から得意プロファイル（スピード）が算出され、
 *   プロフィールカードに得意傾向バッヂ（スピード 100%）が出ること。
 * - 特徴量のある全カードにカテゴリチップが出て、得意な軸と一致する
 *   候補は「得意なスピード譜面」、それ以外は「テック譜面」などの
 *   カテゴリ名で表示されること。
 * - 系統フィルタ（スピード／テック／精度／バランス）で絞り込めること。
 * - 「得意な系統の譜面」タブが表示され、適合する候補だけが並ぶこと。
 * - プレイ済み譜面が少ない（サンプル不足）場合は、得意プロファイルが
 *   無効化され、タブも得意バッヂも出ず、無効化理由が表示されること
 *   （カテゴリチップ自体は特徴量があれば出る）。
 * - 遅延フェーズの途中（候補分の取得が保留されている間）は、得意タブ
 *   がローディング状態で表示され、タブ内に進捗が出ること。ただし
 *   得意バッヂや候補などの結果は先行表示されないこと（最終結果のみ
 *   公開）。ローディング中のタブを開いたままプロフィールなしで完了
 *   した場合は、パネル内に理由が表示され、選択中タブが宙に浮かない
 *   こと。
 * - NPS フォールバックの正規化母集団が候補追加で変わり、最終結果で
 *   得意プロファイルが立たないケースでは、タブが出現せず理由が表示
 *   され、選択中タブが宙に浮かないこと。
 */

const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 86_400_000).toISOString();

const targetPlayer = makePlayer("player-1", "Target Player", 500);
const competitor1 = makePlayer("player-2", "Fresh Player", 501);

interface Ratings {
  tech: number;
  acc: number;
  pass: number;
}

const SPEED_RATINGS: Ratings = { tech: 2, acc: 2, pass: 12 };
const TECH_RATINGS: Ratings = { tech: 12, acc: 2, pass: 2 };
const ACC_RATINGS: Ratings = { tech: 2, acc: 12, pass: 2 };
const BALANCED_RATINGS: Ratings = { tech: 6, acc: 6, pass: 6 };

const ratingsByHash = new Map<string, Ratings>();

function makePlayer(id: string, name: string, rank: number): RankedPlayer {
  return {
    id,
    name,
    playerNameInGame: name,
    country: "JP",
    role: null,
    avatar: "",
    avatarVersion: 1,
    permissions: 0,
    banned: false,
    silenced: false,
    inactive: false,
    stats: {
      realmId: 1,
      realmName: "Global",
      rank,
      countryRank: rank,
      rankChange: null,
      totalPP: 10_000,
      plusOnePP: 20,
      totalScore: "1000000",
      totalRankedScore: "1000000",
      totalPlayedLeaderboards: 3,
      totalPlayedRankedLeaderboards: 3,
      totalSubmittedPlays: 3,
      totalReplayViews: 0,
      averageAccuracy: 90,
      weightedAverageAccuracy: 90,
      completionAccuracy: 90,
      device: null,
    },
  };
}

function makeLeaderboard(args: {
  id: number;
  hash: string;
  songName: string;
  stars: number;
}): Leaderboard {
  return {
    id: args.id,
    map: {
      id: args.id,
      hash: args.hash,
      bsid: null,
      songName: args.songName,
      songSubName: "",
      songAuthorName: "Test Artist",
      levelAuthorName: "Test Mapper",
      bpm: 120,
      coverUrl: "",
      verified: true,
    },
    difficulty: {
      id: args.id,
      difficulty: 9,
      rawDifficulty: "ExpertPlus",
      gameMode: "Standard",
    },
    maxScore: 1_000_000,
    totalScores: 10,
    dailyScores: 0,
    createdAt: "2025-01-01T00:00:00.000Z",
    realm: {
      realmId: 1,
      realmName: "Global",
      leaderboardStatus: "RANKED",
      positiveModifiers: false,
      stars: args.stars,
      rankedAt: null,
      qualifiedAt: null,
      lovedAt: null,
    },
  };
}

function makeScore(
  player: RankedPlayer,
  modifiedScore: number,
  pp: number,
  accuracy: number,
  createdAt: string,
): Score {
  return {
    id: modifiedScore,
    rank: 1,
    unmodifiedScore: modifiedScore,
    modifiedScore,
    accuracy,
    pp,
    weight: 1,
    mods: [],
    badCuts: 0,
    missedNotes: 0,
    maxCombo: 100,
    fullCombo: true,
    hasReplay: false,
    replayViewCount: 0,
    personalBest: true,
    legacyHmdId: null,
    version: null,
    playOutcome: "CLEAR",
    playOutcomeTime: null,
    createdAt,
    player: {
      id: player.id,
      name: player.name,
      playerNameInGame: player.playerNameInGame,
      country: player.country,
      role: player.role,
      avatar: player.avatar,
      avatarVersion: player.avatarVersion,
      permissions: player.permissions,
    },
    device: null,
  };
}

function makePaginatedResponse<T>(data: T[]): PaginatedResponse<T> {
  return {
    data,
    metadata: {
      page: 1,
      itemsPerPage: data.length,
      totalItems: data.length,
      totalPages: 1,
    },
  };
}

const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

/** プレイ済み譜面を系統別に生成し、特徴量モックにも登録する。 */
const playedMaps = (
  kind: "speed" | "tech" | "acc",
  count: number,
  idStart: number,
  accuracy: number,
): PlayerScoreEntry[] => {
  const ratings =
    kind === "speed"
      ? SPEED_RATINGS
      : kind === "tech"
        ? TECH_RATINGS
        : ACC_RATINGS;
  return Array.from({ length: count }, (_, index) => {
    const hash = `played-${kind}-${index}`;
    ratingsByHash.set(hash, ratings);
    const leaderboard = makeLeaderboard({
      id: idStart + index,
      hash,
      songName: `Played ${kind} ${index}`,
      stars: 8,
    });
    return {
      leaderboard,
      score: makeScore(
        targetPlayer,
        900_000 - index,
        100,
        accuracy,
        daysAgo(30),
      ),
    };
  });
};

const candidate = (
  id: number,
  hash: string,
  songName: string,
  pp: number,
  ratings: Ratings,
): PlayerScoreEntry => {
  ratingsByHash.set(hash, ratings);
  return {
    leaderboard: makeLeaderboard({ id, hash, songName, stars: 9 }),
    score: makeScore(competitor1, 960_000, pp, 96, daysAgo(5)),
  };
};

const competitorScores: PlayerScoreEntry[] = [
  candidate(2001, "cand-speed", "Speed Candidate", 300, SPEED_RATINGS),
  candidate(2002, "cand-tech", "Tech Candidate", 290, TECH_RATINGS),
  candidate(2003, "cand-acc", "Accuracy Candidate", 280, ACC_RATINGS),
  candidate(2004, "cand-balanced", "Balanced Candidate", 270, BALANCED_RATINGS),
];

const richTargetScores: PlayerScoreEntry[] = [
  ...playedMaps("speed", 18, 1000, 97),
  ...playedMaps("tech", 9, 1100, 90),
  ...playedMaps("acc", 9, 1200, 90),
];

const poorTargetScores: PlayerScoreEntry[] = [
  ...playedMaps("speed", 1, 3000, 97),
  ...playedMaps("tech", 1, 3100, 90),
  ...playedMaps("acc", 1, 3200, 90),
];

const allPlayers = [targetPlayer, competitor1];

interface ApiMockOptions {
  /** 競合者のスコア一式（既定は competitorScores）。 */
  competitorScores?: PlayerScoreEntry[];
  /**
   * この Map に登録した hash は BeatLeader で 404 にし、BeatSaver の
   * NPS（値）で解決させる（NPS フォールバック経路の再現用）。
   */
  npsByHash?: Map<string, number>;
  /**
   * 候補譜面の BeatLeader 応答を保留するゲート。遅延フェーズ第2段の
   * 完了を遅らせ、中間状態を観測するために使う。
   */
  candidateGate?: Promise<void>;
}

async function installApiMocks(
  page: Page,
  targetScores: PlayerScoreEntry[],
  options: ApiMockOptions = {},
): Promise<void> {
  const rivalScores = options.competitorScores ?? competitorScores;
  const candidateHashes = new Set(
    rivalScores.map((entry) => entry.leaderboard.map.hash),
  );
  const scoresByPlayerId = new Map<string, PlayerScoreEntry[]>([
    [targetPlayer.id, targetScores],
    [competitor1.id, rivalScores],
  ]);

  await page.route("**/api/scoresaber/api/v2/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname.replace(/^\/api\/scoresaber/, "");
    const { searchParams } = url;

    if (pathname === "/api/v2/players" && searchParams.has("search")) {
      return fulfillJson(route, makePaginatedResponse([targetPlayer]));
    }
    if (pathname === "/api/v2/players" && searchParams.has("page")) {
      return fulfillJson(route, makePaginatedResponse(allPlayers));
    }
    const playerPath = pathname.match(/^\/api\/v2\/players\/([^/]+)$/);
    if (playerPath) {
      const player = allPlayers.find(({ id }) => id === playerPath[1]);
      if (!player) {
        return fulfillJson(route, { error: "Player not found" }, 404);
      }
      return fulfillJson(route, player satisfies PlayerProfile);
    }
    const scoresPath = pathname.match(/^\/api\/v2\/players\/([^/]+)\/scores$/);
    if (scoresPath) {
      const scores = scoresByPlayerId.get(scoresPath[1]) ?? [];
      return fulfillJson(route, makePaginatedResponse(scores));
    }
    if (
      pathname.startsWith(`/api/v2/players/${targetPlayer.id}/scores/hash/`)
    ) {
      return fulfillJson(route, { error: "No score found" }, 404);
    }
    return fulfillJson(
      route,
      { error: `Unexpected API request: ${pathname}` },
      500,
    );
  });

  await page.route("**/api/beatleader/map/hash/**", async (route) => {
    const url = new URL(route.request().url());
    const hash = decodeURIComponent(
      url.pathname.split("/").filter(Boolean).pop() ?? "",
    );
    if (options.npsByHash?.has(hash)) {
      return fulfillJson(route, { error: "Not found" }, 404);
    }
    if (options.candidateGate && candidateHashes.has(hash)) {
      await options.candidateGate;
    }
    const ratings = ratingsByHash.get(hash);
    if (!ratings) {
      return fulfillJson(route, { error: "Not found" }, 404);
    }
    return fulfillJson(route, {
      difficulties: [
        {
          value: 9,
          modeName: "Standard",
          difficultyName: "ExpertPlus",
          techRating: ratings.tech,
          accRating: ratings.acc,
          passRating: ratings.pass,
        },
      ],
    });
  });

  // BeatSaver は BeatLeader で解決できた譜面では呼ばれない想定。
  // npsByHash に登録した譜面だけ NPS を返し、それ以外は実ネットワーク
  // へ出さないよう 404 で受ける。
  await page.route("**/api/beatsaver/**", async (route) => {
    const url = new URL(route.request().url());
    const hash = decodeURIComponent(
      url.pathname.split("/").filter(Boolean).pop() ?? "",
    );
    const nps = options.npsByHash?.get(hash);
    if (nps === undefined) {
      return fulfillJson(route, { error: "Not mocked" }, 404);
    }
    return fulfillJson(route, {
      versions: [
        {
          hash,
          diffs: [
            { difficulty: "ExpertPlus", characteristic: "Standard", nps },
          ],
        },
      ],
    });
  });
}

async function runAnalysis(page: Page): Promise<void> {
  await page.goto("/");
  const searchInput = page.getByRole("combobox", {
    name: "検索するプレイヤー名",
  });
  await searchInput.fill("Target");
  const playerOption = page.getByRole("option", { name: /Target Player/ });
  await expect(playerOption).toBeVisible();
  await playerOption.click();
  await expect(page.getByText("分析完了", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await page
    .getByRole("tab", { name: "未プレイ・PP候補 (4)" })
    .click();
}

test("得意バッヂ・系統フィルタ・得意な系統タブが働く", async ({ page }) => {
  await installApiMocks(page, richTargetScores);
  await runAnalysis(page);

  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(4);

  // 遅延フェーズで特徴量が届くと、スピード候補に得意チップが付く。
  const speedCard = cards.filter({ hasText: "Speed Candidate" });
  await expect(speedCard.getByText("得意なスピード譜面")).toBeVisible({
    timeout: 30_000,
  });
  const techCard = cards.filter({ hasText: "Tech Candidate" });
  await expect(techCard.getByText("得意なテック譜面")).toHaveCount(0);

  // プロフィールカードに得意傾向バッヂが出る（スピードのみ・重み100%）。
  await expect(page.getByText("得意傾向")).toBeVisible();
  await expect(page.getByText(/スピード 100%/)).toBeVisible();

  // 特徴量のある全カードにカテゴリチップが出る。得意な軸と一致しない
  // 候補はカテゴリ名のみのチップになる（チップのテキストはグリフ＋
  // ラベルで構成されるため、ボタン名で照合する）。
  await expect(
    techCard.getByRole("button", { name: "▩テック譜面" }),
  ).toBeVisible();
  const accCard = cards.filter({ hasText: "Accuracy Candidate" });
  await expect(
    accCard.getByRole("button", { name: "◉精度譜面" }),
  ).toBeVisible();
  const balancedCard = cards.filter({ hasText: "Balanced Candidate" });
  await expect(
    balancedCard.getByRole("button", { name: "◇バランス譜面" }),
  ).toBeVisible();

  // チップをタップすると内訳に系統の構成比が出る。
  await speedCard.getByText("得意なスピード譜面").click();
  await expect(speedCard.getByText(/系統の内訳/)).toBeVisible();

  // 「得意な系統の譜面」タブにはスピード候補だけが並ぶ。
  const strongTab = page.getByRole("tab", {
    name: "得意な系統の譜面 (1)",
  });
  await expect(strongTab).toBeVisible();
  await strongTab.click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Speed Candidate");

  // 未プレイタブに戻り、系統フィルタで絞り込む。
  await page.getByRole("tab", { name: "未プレイ・PP候補 (4)" }).click();
  const controls = page.getByRole("group", {
    name: "表示の絞り込みと並び替え",
  });
  const categorySelect = controls.getByRole("combobox", { name: "系統" });
  await expect(categorySelect).toBeVisible();

  await categorySelect.click();
  await page.getByRole("option", { name: "スピード", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Speed Candidate");

  await categorySelect.click();
  await page.getByRole("option", { name: "バランス", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Balanced Candidate");

  // リセットで全件に戻る。
  await controls.getByRole("button", { name: "リセット" }).click();
  await expect(cards).toHaveCount(4);
});

test("サンプル不足では得意タブもバッヂも出ない", async ({ page }) => {
  await installApiMocks(page, poorTargetScores);
  await runAnalysis(page);

  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(4);

  // 特徴量の遅延取得が終わる目印として、系統フィルタが出るまで待つ
  // （フィルタは特徴量さえあれば出るが、得意プロファイルは出ない）。
  const controls = page.getByRole("group", {
    name: "表示の絞り込みと並び替え",
  });
  await expect(
    controls.getByRole("combobox", { name: "系統" }),
  ).toBeVisible({ timeout: 30_000 });

  await expect(
    page.getByRole("tab", { name: /得意な系統の譜面/ }),
  ).toHaveCount(0);
  await expect(page.getByText("得意なスピード譜面")).toHaveCount(0);
  await expect(page.getByText("得意なテック譜面")).toHaveCount(0);
  await expect(page.getByText("得意傾向")).toHaveCount(0);

  // カテゴリチップ自体は特徴量があれば出る（得意な軸が無いので
  // 「得意な」ではない素のカテゴリ名になる）。
  const speedCard = cards.filter({ hasText: "Speed Candidate" });
  await expect(
    speedCard.getByRole("button", { name: "▶スピード譜面" }),
  ).toBeVisible();

  // 無言で無効化されず、判定できなかった理由が表示される。
  await expect(
    page.getByText(
      /プレイ済み譜面のサンプルが不足しているため、得意な系統を判定できませんでした。|突出して得意な系統は見つかりませんでした。/,
    ),
  ).toBeVisible();
});

test("遅延フェーズの途中は得意タブがローディング状態で出て、結果は先行表示されない", async ({
  page,
}) => {
  let releaseGate = () => {};
  const candidateGate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  await installApiMocks(page, richTargetScores, { candidateGate });
  await runAnalysis(page);

  // 候補分の取得が保留されている間、得意タブはローディング状態
  // （件数なし）で表示されるが、得意バッヂや候補などの結果はまだ
  // 出ない（最終結果のみ公開する仕様）。
  const strongTab = page.getByRole("tab", {
    name: "得意な系統の譜面",
    exact: true,
  });
  await expect(strongTab).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("tab", { name: /得意な系統の譜面 \(\d+\)/ }),
  ).toHaveCount(0);
  await expect(page.getByText("得意なスピード譜面")).toHaveCount(0);
  await expect(page.getByText("テック譜面")).toHaveCount(0);
  await expect(page.getByText("得意傾向")).toHaveCount(0);

  // ローディング状態のタブを開くと、進捗（プレイ済み分まで解決済み）
  // がパネル内に表示される。
  await strongTab.click();
  await expect(page.getByText(/系統を解析中…（36 \/ 40）/)).toBeVisible();

  // ゲートを解放すると最終結果が公開され、タブは件数付きになり、
  // 進捗表示は消えて候補が並ぶ。
  releaseGate();
  await expect(
    page.getByRole("tab", { name: "得意な系統の譜面 (1)" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/系統を解析中/)).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article").first()).toContainText(
    "Speed Candidate",
  );
});

test("得意タブを開いたままプロフィールなしで完了すると、パネル内に理由が表示される", async ({
  page,
}) => {
  let releaseGate = () => {};
  const candidateGate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  await installApiMocks(page, poorTargetScores, { candidateGate });
  await runAnalysis(page);

  // ローディング状態の得意タブを開き、進捗が見える状態にする。
  const strongTab = page.getByRole("tab", {
    name: "得意な系統の譜面",
    exact: true,
  });
  await expect(strongTab).toBeVisible({ timeout: 30_000 });
  await strongTab.click();
  await expect(page.getByText(/系統を解析中/)).toBeVisible();

  releaseGate();

  // 開いているタブが空白にならず、理由がパネル内に表示される。
  // 選択中タブは得意タブのまま、1つだけ存在する。
  await expect(
    page.getByText(
      /プレイ済み譜面のサンプルが不足しているため、得意な系統を判定できませんでした。|突出して得意な系統は見つかりませんでした。/,
    ),
  ).toBeVisible({ timeout: 30_000 });
  const selectedTabs = page.getByRole("tab", { selected: true });
  await expect(selectedTabs).toHaveCount(1);
  await expect(selectedTabs).toHaveText(/得意な系統の譜面/);

  // 他のタブへ移ると得意タブは消える（開いていないユーザー向けの
  // 従来動作）。理由は結果エリアの下部に残る。
  await page.getByRole("tab", { name: /スコア更新候補/ }).click();
  await expect(
    page.getByRole("tab", { name: /得意な系統の譜面/ }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      /プレイ済み譜面のサンプルが不足しているため、得意な系統を判定できませんでした。|突出して得意な系統は見つかりませんでした。/,
    ),
  ).toBeVisible();
});

/**
 * NPS フォールバックの母集団反転シナリオ:
 * プレイ済みは全て NPS フォールバック（BeatLeader 404）で、スピード軸の
 * 実効サンプルはプレイ済みだけの母集団では下限を超えるが、候補側の
 * 極端な NPS（20）が同じ★帯に入ると正規化が縮み、下限を割って
 * 最終結果では得意プロファイルが立たない。
 */
const buildNpsFlipScenario = (): {
  npsByHash: Map<string, number>;
  played: PlayerScoreEntry[];
  candidates: PlayerScoreEntry[];
} => {
  const npsByHash = new Map<string, number>();
  const played: PlayerScoreEntry[] = [];
  const npsCycle = [5, 6, 7, 8, 9];
  for (let index = 0; index < 24; index += 1) {
    const hash = `nps-a-${index}`;
    npsByHash.set(hash, npsCycle[index % npsCycle.length]);
    played.push({
      leaderboard: makeLeaderboard({
        id: 5000 + index,
        hash,
        songName: `NPS Speed ${index}`,
        stars: 8,
      }),
      score: makeScore(targetPlayer, 900_000 - index, 100, 97, daysAgo(30)),
    });
  }
  for (let index = 0; index < 12; index += 1) {
    const hash = `nps-b-${index}`;
    npsByHash.set(hash, 5);
    played.push({
      leaderboard: makeLeaderboard({
        id: 5100 + index,
        hash,
        songName: `NPS Slow ${index}`,
        stars: 8,
      }),
      score: makeScore(targetPlayer, 890_000 - index, 90, 90, daysAgo(30)),
    });
  }
  const candidates: PlayerScoreEntry[] = [];
  for (let index = 0; index < 4; index += 1) {
    const hash = `nps-cand-${index}`;
    npsByHash.set(hash, 20);
    candidates.push({
      leaderboard: makeLeaderboard({
        id: 5200 + index,
        hash,
        songName: `NPS Candidate ${index}`,
        stars: 8,
      }),
      score: makeScore(competitor1, 960_000 - index, 300, 96, daysAgo(5)),
    });
  }
  return { npsByHash, played, candidates };
};

test("母集団の変化で最終的にプロファイルが立たない場合はタブが出ず理由が表示される", async ({
  page,
}) => {
  const scenario = buildNpsFlipScenario();
  await installApiMocks(page, scenario.played, {
    competitorScores: scenario.candidates,
    npsByHash: scenario.npsByHash,
  });
  await runAnalysis(page);

  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(4);

  // 最終結果でサンプル不足として無効化され、理由が表示される。
  // 得意タブは一度も出現せず、選択中タブが宙に浮くこともない。
  await expect(
    page.getByText(
      "プレイ済み譜面のサンプルが不足しているため、得意な系統を判定できませんでした。",
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("tab", { name: /得意な系統の譜面/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { selected: true })).toHaveCount(1);
});
