import { expect, test } from "@playwright/test";

// /replay は SPA ルート（ルーター導入の第一ステップ）。
// 本番では public/_redirects がシェルを返し、dev サーバーでは SPA
// フォールバックで同じシェルが返るため、どちらでも直アクセスできる。
test.describe("PPHunt Replay Analysis ページ", () => {
  test("/replay 直アクセスでタイトルと見出しが表示される", async ({ page }) => {
    const response = await page.goto("/replay");
    expect(response?.ok()).toBeTruthy();

    await expect(page).toHaveTitle("PPHunt Replay Analysis");
    await expect(page.locator("h1")).toHaveText("PPHunt Replay Analysis");
  });

  test("トップのフッターリンクから遷移し、戻りリンクで / に戻る", async ({
    page,
  }) => {
    await page.goto("/");
    const replayLink = page.getByRole("link", {
      name: "PPHunt Replay Analysis",
    });
    await expect(replayLink).toBeVisible();
    await expect(replayLink).toHaveAttribute("href", "/replay");

    await replayLink.click();
    await expect(page).toHaveURL(/\/replay$/);
    await expect(page.locator("h1")).toHaveText("PPHunt Replay Analysis");

    await page.getByRole("link", { name: "トップページへ戻る" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByPlaceholder("検索するプレイヤー名を入力"),
    ).toBeVisible();
  });

  test("/ は従来どおりスコア解析ページを表示する", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByPlaceholder("検索するプレイヤー名を入力"),
    ).toBeVisible();
    await expect(page).toHaveTitle(/PPHunt/);
  });
});
