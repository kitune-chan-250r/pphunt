import { expect, test } from "@playwright/test";

// NOTE: 404 ページは public/404.html として置かれた静的ファイルで、本番
// （Cloudflare Pages）では存在しないパスに対して 404 ステータスで返される。
// 一方、通常の e2e が使う Vite dev サーバーは未知のパスに SPA フォール
// バック（200 でアプリのシェル）を返すため、ステータスコードの検証は
// dev サーバーでは成立しない。そのため本ファイルは2層に分ける。
//
// 1. 404 ページ自体の内容（このファイルの前半）:
//    dev サーバーでも実ファイルのパス /404.html で確認する
//    （ガイドページの guide.spec.ts と同じ方式）。
// 2. 存在しないパスで 404 が返ること（後半、環境変数 E2E_PAGES_404=1 の
//    ときだけ実行）: ビルド成果物を Cloudflare Pages 相当の配信で起動して
//    確認する。手順:
//      npm run build
//      npx wrangler pages dev dist --port 5173   # 別ターミナルで起動
//      E2E_PAGES_404=1 npx playwright test tests/e2e/not-found.spec.ts
//    playwright.config.ts の webServer はポート 5173 が使用中なら既存
//    サーバーを再利用する設定（CI 以外）なので、wrangler が起動していれば
//    dev サーバーは起動しない。
test.describe("404ページ", () => {
  test("404.html が期待される内容を返す", async ({ page }) => {
    const response = await page.goto("/404.html");
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle("ページが見つかりません | PPHunt");
    await expect(page.locator("h1")).toHaveText(
      "ページが見つかりません（404）",
    );

    // 検索エンジンに載せない指定があること
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex",
    );

    // 戻り導線（トップとガイド）があること
    await expect(
      page.getByRole("link", { name: "PPHunt トップページへ" }),
    ).toHaveAttribute("href", "/");
    await expect(
      page.getByRole("link", {
        name: "ScoreSaberでPPを稼ぐには？仕組みと効率的な上げ方ガイド",
      }),
    ).toHaveAttribute("href", "/guide/");
  });
});

const pages404Enabled = process.env.E2E_PAGES_404 === "1";

test.describe("存在しないパスへのアクセス（Cloudflare Pages 相当の配信）", () => {
  test.skip(
    !pages404Enabled,
    "Vite dev サーバーは未知のパスに SPA フォールバック（200）を返すため、" +
      "404 ステータスの検証は E2E_PAGES_404=1 を付けて wrangler pages dev " +
      "（ビルド成果物の配信）に対して実行すること",
  );

  test("存在しないページで 404 ステータスと 404 ページの内容が返る", async ({
    page,
  }) => {
    const response = await page.goto("/this-page-does-not-exist/");
    expect(response?.status()).toBe(404);

    await expect(page).toHaveTitle("ページが見つかりません | PPHunt");
    await expect(page.locator("h1")).toHaveText(
      "ページが見つかりません（404）",
    );
  });

  test("存在しないファイルでも 404 が返る（HTML の SPA フォールバックにならない）", async ({
    request,
  }) => {
    const response = await request.get("/definitely-missing.png");
    expect(response.status()).toBe(404);
  });

  test("通常のパスは従来どおり 200 で返る", async ({ request }) => {
    for (const path of ["/", "/guide/", "/replay"]) {
      const response = await request.get(path);
      expect(response.status(), `${path} は 200 で返ること`).toBe(200);
    }
  });
});
