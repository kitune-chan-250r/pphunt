import { expect, test, type Page, type Route } from "@playwright/test";
import type {
  PaginatedResponse,
  PlayerProfile,
  RankedPlayer,
} from "../../src/feature/scoresaber/types/ScoreSaber";

const aoiPlayer = makePlayer("player-1", "Aoi Player", 1);
const miraPlayer = makePlayer("player-2", "Mira Player", 2);

const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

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
      totalPP: 12_345,
      plusOnePP: 20,
      totalScore: "1000000",
      totalRankedScore: "1000000",
      totalPlayedLeaderboards: 1,
      totalPlayedRankedLeaderboards: 1,
      totalSubmittedPlays: 1,
      totalReplayViews: 0,
      averageAccuracy: 95.5,
      weightedAverageAccuracy: 95.5,
      completionAccuracy: 95.5,
      device: null,
    },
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

/**
 * ☆登録後のプレイヤー選択はプロフィール取得だけ成功すればよいので、
 * スコア取得は空一覧で即返す（分析完了まで待たずに遷移を確認できる）。
 */
async function installPlayerApiMocks(page: Page): Promise<void> {
  await page.route("**/api/scoresaber/api/v2/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname.replace(/^\/api\/scoresaber/, "");
    const { searchParams } = url;

    if (pathname === "/api/v2/players" && searchParams.has("search")) {
      return fulfillJson(route, makePaginatedResponse([aoiPlayer, miraPlayer]));
    }

    const playerPath = pathname.match(/^\/api\/v2\/players\/([^/]+)$/);
    if (playerPath) {
      const player = [aoiPlayer, miraPlayer].find(
        ({ id }) => id === playerPath[1],
      );
      return player
        ? fulfillJson(route, player satisfies PlayerProfile)
        : fulfillJson(route, { error: "Player not found" }, 404);
    }

    const scoresPath = pathname.match(/^\/api\/v2\/players\/([^/]+)\/scores$/);
    if (scoresPath) {
      return fulfillJson(route, makePaginatedResponse([]));
    }

    return fulfillJson(
      route,
      { error: `Unexpected API request: ${pathname}` },
      500,
    );
  });
}

const starButtonFor = (page: Page, playerName: string) =>
  page
    .getByRole("option", { name: new RegExp(playerName) })
    .getByRole("button", { name: /お気に入りに追加|お気に入りから解除/ });

test("候補行の☆ボタンで登録でき、再読み込み後も保持される", async ({
  page,
}) => {
  await installPlayerApiMocks(page);
  await page.goto("/");

  const searchInput = page.getByRole("combobox", {
    name: "検索するプレイヤー名",
  });
  await searchInput.fill("Player");

  const aoiStar = starButtonFor(page, "Aoi Player");
  await expect(aoiStar).toHaveAttribute("aria-pressed", "false");
  await expect(aoiStar).toContainText("☆");

  await aoiStar.click();
  await expect(aoiStar).toHaveAttribute("aria-pressed", "true");
  await expect(aoiStar).toContainText("★");

  // ☆を押してもプレイヤー選択（画面遷移）は起きないこと。
  await expect(
    page.getByRole("region", { name: "Aoi Player のプレイヤープロフィール" }),
  ).toHaveCount(0);

  // localStorage に永続化され、リロード後も ★ のまま。
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(
          window.localStorage.getItem("pphunt-starred-players") ?? "[]",
        ).map((entry: { id: string }) => entry.id),
      ),
    )
    .toEqual(["player-1"]);

  await page.reload();
  await searchInput.fill("Player");
  const reloadedStar = starButtonFor(page, "Aoi Player");
  await expect(reloadedStar).toHaveAttribute("aria-pressed", "true");

  // もう一度押すと解除され、リロード後も解除が保たれる。
  await reloadedStar.click();
  await expect(starButtonFor(page, "Aoi Player")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.localStorage.getItem("pphunt-starred-players"),
      ),
    )
    .toBe("[]");

  await page.reload();
  await searchInput.fill("Player");
  await expect(starButtonFor(page, "Aoi Player")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("空入力でフォーカスすると☆登録者が候補に表示される", async ({ page }) => {
  await installPlayerApiMocks(page);

  // 事前に ☆ を 2 人登録しておく（検索候補から登録 → 解除しない）。
  await page.goto("/");
  const searchInput = page.getByRole("combobox", {
    name: "検索するプレイヤー名",
  });
  await searchInput.fill("Player");
  await starButtonFor(page, "Aoi Player").click();
  await starButtonFor(page, "Mira Player").click();

  // 入力欄をクリアしてフォーカスを保ったままにすると ☆ 一覧が開く。
  await page.getByRole("button", { name: "検索欄をクリア" }).click();
  await expect(searchInput).toBeFocused();
  await expect(searchInput).toHaveValue("");

  // 新しく登録した Mira が先頭、続いて Aoi。
  const starredOptions = page.getByRole("option");
  await expect(starredOptions).toHaveCount(2);
  await expect(starredOptions.nth(0)).toContainText("Mira Player");
  await expect(starredOptions.nth(1)).toContainText("Aoi Player");

  // ☆一覧の中でも ★ が表示され、押すとその行が解除で消える。
  await expect(starredOptions.nth(0).getByRole("button")).toContainText("★");
  await starredOptions.nth(0).getByRole("button").click();
  await expect(starredOptions).toHaveCount(1);
  await expect(starredOptions.first()).toContainText("Aoi Player");
});

test("☆一覧のプレイヤーを押すと検索結果から選んだ時と同じ画面に遷移する", async ({
  page,
}) => {
  await installPlayerApiMocks(page);

  await page.goto("/");
  const searchInput = page.getByRole("combobox", {
    name: "検索するプレイヤー名",
  });
  await searchInput.fill("Aoi");
  await starButtonFor(page, "Aoi Player").click();

  await page.getByRole("button", { name: "検索欄をクリア" }).click();
  await expect(searchInput).toBeFocused();

  const starredOption = page.getByRole("option", { name: /Aoi Player/ });
  await expect(starredOption).toBeVisible();
  await starredOption.click();

  // プレイヤー名が入力欄に反映され、プロフィール＋分析が表示される。
  await expect(searchInput).toHaveValue("Aoi Player");
  const profile = page.getByRole("region", {
    name: "Aoi Player のプレイヤープロフィール",
  });
  await expect(profile).toBeVisible();
  await expect(profile).toContainText("#1");
});
