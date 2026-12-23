import { afterEach, describe, expect, it, vi } from "vitest";
import { REAL_REPLAY_FIXTURES } from "./fixtures/realReplayFixtures";

// Vite の ?worker import をモックし、Worker 失敗種別ごとの
// フォールバック方針（起動失敗のみメインスレッド再展開）を検証する。
vi.mock("./lzmaWorker.ts?worker", () => ({
  default: class FakeLzmaWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;
    onmessageerror: ((event: MessageEvent) => void) | null = null;

    constructor() {
      const mode = (globalThis as { __workerMode?: string }).__workerMode;
      if (mode === "startup-throw") {
        throw new Error("worker script failed to load");
      }
    }

    postMessage(): void {
      const mode = (globalThis as { __workerMode?: string }).__workerMode;
      if (mode === "decompress-error") {
        queueMicrotask(() =>
          this.onmessage?.({
            data: { ok: false, message: "corrupt payload" },
          } as MessageEvent),
        );
      } else if (mode === "startup-error-event") {
        queueMicrotask(() =>
          this.onerror?.({ message: "load failed" } as ErrorEvent),
        );
      }
      // "timeout" モードでは何も返さない
    }

    terminate(): void {}
  },
}));

import { parseDatReplay } from "./datReplay";

const fixtureDat = (): Uint8Array =>
  Uint8Array.from(atob(REAL_REPLAY_FIXTURES[0].excerptDatBase64), (char) =>
    char.charCodeAt(0),
  );

const setMode = (mode: string): void => {
  (globalThis as { __workerMode?: string }).__workerMode = mode;
  vi.stubGlobal("Worker", class {});
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("parseDatReplay Worker フォールバック方針", () => {
  it("Worker 起動失敗（constructor 例外）ではメインスレッド展開に落ちる", async () => {
    setMode("startup-throw");
    const replay = await parseDatReplay(fixtureDat());
    expect(replay.metadata.version).toBe("3.1.0");
  });

  it("Worker 起動失敗（onerror）でもメインスレッド展開に落ちる", async () => {
    setMode("startup-error-event");
    const replay = await parseDatReplay(fixtureDat());
    expect(replay.metadata.version).toBe("3.1.0");
  });

  it("展開エラーでは再展開せず invalid になる", async () => {
    setMode("decompress-error");
    // ペイロード自体は正常なので、再展開すれば成功してしまう。
    // 拒否されることが「再展開していない」証拠になる。
    await expect(parseDatReplay(fixtureDat())).rejects.toMatchObject({
      kind: "invalid",
    });
  });

  it("タイムアウトでも再展開せず invalid になる", async () => {
    setMode("timeout");
    vi.useFakeTimers();
    const promise = parseDatReplay(fixtureDat());
    const assertion = expect(promise).rejects.toMatchObject({
      kind: "invalid",
    });
    await vi.advanceTimersByTimeAsync(61_000);
    await assertion;
  });

  it("useWorker: false では Worker を使わない", async () => {
    setMode("decompress-error");
    const replay = await parseDatReplay(fixtureDat(), { useWorker: false });
    expect(replay.notes.length).toBeGreaterThan(0);
  });
});
