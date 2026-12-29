import { describe, expect, it, vi } from "vitest";

// vendored 展開本体をモックし、文字列結果・異常バイト等の
// 実データでは再現しにくい戻り値を検証する。
vi.mock("./vendor/lzma-d", () => ({
  default: {
    decompress: (
      _payload: Uint8Array,
      onFinish: (result: number[] | string | null, error?: unknown) => void,
    ) => {
      const mode = (globalThis as { __lzmaMockMode?: string })
        .__lzmaMockMode;
      if (mode === "string") {
        onFinish("not bytes");
      } else if (mode === "bad-byte") {
        onFinish([0, 256, 1]);
      } else if (mode === "signed") {
        onFinish([-1, 0, 127, -128]);
      } else {
        onFinish(null, new Error("mock decompress error"));
      }
    },
  },
}));

import { decompressLzma } from "./lzmaDecompress";

const validPayload = (): Uint8Array => {
  const bytes = new Uint8Array(16);
  bytes[0] = 93;
  new DataView(bytes.buffer).setUint32(1, 8 * 1024 * 1024, true);
  bytes.fill(0xff, 5, 13); // 展開サイズ不明
  return bytes;
};

const setMode = (mode: string): void => {
  (globalThis as { __lzmaMockMode?: string }).__lzmaMockMode = mode;
};

describe("decompressLzma 異常な戻り値", () => {
  it("文字列結果は invalid としてエラー（静かに誤読しない）", async () => {
    setMode("string");
    await expect(decompressLzma(validPayload())).rejects.toThrowError(
      /returned a string/,
    );
  });

  it("範囲外バイト値はエラー", async () => {
    setMode("bad-byte");
    await expect(decompressLzma(validPayload())).rejects.toThrowError(
      /invalid byte/,
    );
  });

  it("符号付きバイトは 0–255 に正規化される", async () => {
    setMode("signed");
    expect(await decompressLzma(validPayload())).toEqual(
      Uint8Array.from([255, 0, 127, 128]),
    );
  });
});
