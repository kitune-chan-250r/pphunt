import { expect, test } from "@playwright/test";

// NOTE: 事例ページは public/examples/ 配下の静的ファイルで、本番
// （Cloudflare Pages）では /examples/ 等のディレクトリパスで配信される。
// Vite dev サーバーはディレクトリパスに SPA フォールバックを返すため、
// guide.spec.ts と同様に実ファイルのパス（/examples/index.html 等）で
// 内容を確認する（バイト列は本番と同一）。
test.describe("順位帯別の分析事例ページ", () => {
  test("一覧ページが事例本体を返し、各順位帯へリンクする", async ({ page }) => {
    const response = await page.goto("/examples/index.html");
    expect(response?.ok()).toBeTruthy();

    await expect(page.locator("h1")).toHaveText(
      "順位帯別の分析事例：あなたの順位帯ではどの譜面でPPが伸びる？",
    );
    await expect(page).toHaveTitle(/PPHunt/);

    for (const slug of ["rank-30", "rank-1000", "rank-3000", "rank-10000"]) {
      await expect(
        page.locator(`a[href="/examples/${slug}/"]`).first(),
      ).toBeVisible();
    }

    await expect(
      page.getByRole("link", { name: "PPHuntでおすすめ譜面を見る" }),
    ).toBeVisible();
  });

  const bands = [
    ["rank-30", "世界トップ30付近のプレイヤーはどの譜面でPPを伸ばせる？分析事例"],
    [
      "rank-1000",
      "世界順位1,000位前後のプレイヤーはどの譜面でPPを伸ばせる？分析事例",
    ],
    [
      "rank-3000",
      "世界順位3,000位前後のプレイヤーはどの譜面でPPを伸ばせる？分析事例",
    ],
    [
      "rank-10000",
      "世界順位10,000位前後のプレイヤーはどの譜面でPPを伸ばせる？分析事例",
    ],
  ] as const;

  for (const [slug, heading] of bands) {
    test(`${slug} ページが事例本体を返す`, async ({ page }) => {
      const response = await page.goto(`/examples/${slug}/index.html`);
      expect(response?.ok()).toBeTruthy();

      await expect(page.locator("h1")).toHaveText(heading);
      await expect(page).toHaveTitle(/PPHunt/);
      await expect(
        page.getByRole("link", { name: "PPHuntでおすすめ譜面を見る" }),
      ).toBeVisible();
      // 他の順位帯への導線があること
      await expect(
        page.getByRole("link", { name: /の分析事例/ }).first(),
      ).toBeVisible();
    });
  }

  test("トップページのフッターに事例ページへのリンクがある", async ({ page }) => {
    await page.goto("/");
    const examplesLink = page.getByRole("link", {
      name: "順位帯別の分析事例",
    });
    await expect(examplesLink).toBeVisible();
    await expect(examplesLink).toHaveAttribute("href", "/examples/");
  });
});
