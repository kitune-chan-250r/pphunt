import { beforeEach, describe, expect, it, vi } from "vitest";

// axios をモックして共有クライアントの in-flight 共有・キャッシュ・
// リトライ方針を検証する（C3: useScoreSaber と replayApi が共有する実体）。
const { httpGet } = vi.hoisted(() => ({ httpGet: vi.fn() }));
vi.mock("axios", () => ({
  default: {
    create: () => ({ get: httpGet }),
    isAxiosError: (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "response" in (error as Record<string, unknown>),
  },
}));

import {
  createScoreSaberClient,
  sharedScoreSaberClient,
} from "../../scoresaber/hooks/scoreSaberClient";

const axiosError = (status: number) => ({
  response: { status, headers: {}, data: null },
});

beforeEach(() => {
  httpGet.mockReset();
});

describe("sharedScoreSaberClient", () => {
  it("シングルトンとして get / clearCache を持つ", () => {
    expect(typeof sharedScoreSaberClient.get).toBe("function");
    expect(typeof sharedScoreSaberClient.clearCache).toBe("function");
  });
});

describe("createScoreSaberClient キャッシュ", () => {
  it("同時リクエストは in-flight 共有され、成功後はキャッシュされる", async () => {
    httpGet.mockResolvedValue({ data: { ok: true } });
    const client = createScoreSaberClient();
    const [a, b] = await Promise.all([
      client.get("/api/v2/leaderboards/hash/ABC"),
      client.get("/api/v2/leaderboards/hash/ABC"),
    ]);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    expect(httpGet).toHaveBeenCalledTimes(1);
    await client.get("/api/v2/leaderboards/hash/ABC");
    expect(httpGet).toHaveBeenCalledTimes(1);
    client.clearCache();
    await client.get("/api/v2/leaderboards/hash/ABC");
    expect(httpGet).toHaveBeenCalledTimes(2);
  });

  it("失敗はキャッシュされず、404 はリトライしない", async () => {
    httpGet.mockRejectedValue(axiosError(404));
    const client = createScoreSaberClient();
    await expect(client.get("/missing")).rejects.toEqual(axiosError(404));
    expect(httpGet).toHaveBeenCalledTimes(1);
    await expect(client.get("/missing")).rejects.toEqual(axiosError(404));
    expect(httpGet).toHaveBeenCalledTimes(2);
  });

  it("パラメータ違いは別キャッシュになる", async () => {
    httpGet.mockResolvedValue({ data: [] });
    const client = createScoreSaberClient();
    await client.get("/scores", { scope: "JP" });
    await client.get("/scores", { scope: "US" });
    await client.get("/scores", { scope: "JP" });
    expect(httpGet).toHaveBeenCalledTimes(2);
    expect(httpGet).toHaveBeenCalledWith("/scores?scope=JP");
  });
});
