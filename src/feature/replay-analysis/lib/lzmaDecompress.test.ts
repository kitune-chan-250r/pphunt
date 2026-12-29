import { describe, expect, it } from "vitest";
import lzmaWorker from "lzma/src/lzma_worker.js";
import { decompressLzma } from "./lzmaDecompress";
import {
  MAX_LZMA_DICTIONARY_BYTES,
  parseLzmaAloneHeader,
} from "./lzmaHeader";
import { REAL_REPLAY_FIXTURES } from "./fixtures/realReplayFixtures";

const header = (
  properties: number,
  dictionarySize: number,
  declaredSize: number | null,
): Uint8Array => {
  const bytes = new Uint8Array(13);
  bytes[0] = properties;
  new DataView(bytes.buffer).setUint32(1, dictionarySize, true);
  if (declaredSize === null) {
    bytes.fill(0xff, 5);
  } else {
    new DataView(bytes.buffer).setUint32(5, declaredSize, true);
  }
  return bytes;
};

describe("parseLzmaAloneHeader", () => {
  it("実 .dat と同じ特性（props=93, 辞書 8MiB, サイズ明記）を読める", () => {
    const parsed = parseLzmaAloneHeader(header(93, 8 * 1024 * 1024, 12345));
    expect(parsed).toEqual({
      lc: 3,
      lp: 0,
      pb: 2,
      dictionarySize: 8 * 1024 * 1024,
      declaredOutputSize: 12345,
    });
  });

  it("展開サイズ不明（0xFFFF…）は null", () => {
    expect(
      parseLzmaAloneHeader(header(93, 8 * 1024 * 1024, null))
        .declaredOutputSize,
    ).toBeNull();
  });

  it.each([
    ["短すぎる", new Uint8Array(12)],
    ["props >= 225", header(225, 8 * 1024 * 1024, 1)],
    // lc=8, lp=0, pb=0 → lc+lp > 4
    ["lc+lp > 4", header(8, 8 * 1024 * 1024, 1)],
    ["辞書が小さすぎる", header(93, 1024, 1)],
    ["辞書が上限超え", header(93, MAX_LZMA_DICTIONARY_BYTES + 1, 1)],
    ["宣言サイズが上限超え", header(93, 8 * 1024 * 1024, 1024 * 1024 * 1024)],
  ])("%s ヘッダはエラー", (_name, bytes) => {
    expect(() => parseLzmaAloneHeader(bytes)).toThrowError();
  });
});

describe("decompressLzma", () => {
  it("実フィクスチャのペイロードを展開できる（ヘッダ特性固定）", async () => {
    for (const fixture of REAL_REPLAY_FIXTURES) {
      const dat = Uint8Array.from(atob(fixture.excerptDatBase64), (char) =>
        char.charCodeAt(0),
      );
      const payload = dat.subarray(28);
      const parsedHeader = parseLzmaAloneHeader(payload);
      const decompressed = await decompressLzma(payload);
      expect(decompressed.length).toBe(parsedHeader.declaredOutputSize);
      // 先頭 9 ポインタの metadata オフセットは実ファイルと同じ 40
      expect(new DataView(decompressed.buffer).getInt32(0, true)).toBe(40);
    }
  });

  it("合成データを往復できる", async () => {
    // テキストらしいデータは LZMA-JS が文字列で返すため、バイナリ列を使う
    const original = Uint8Array.from({ length: 4096 }, (_, i) => (i * 37) % 256);
    const compressed = await new Promise<Uint8Array>((resolve, reject) => {
      lzmaWorker.LZMA.compress(Array.from(original), 1, (result, error) => {
        if (error || result === null) {
          reject(new Error("compress failed"));
          return;
        }
        resolve(Uint8Array.from(result));
      });
    });
    // npm lzma の圧縮結果は展開サイズ不明ヘッダになることがあるため、
    // 明記サイズに書き換えても展開できることも併せて確認する。
    const withDeclaredSize = compressed.slice();
    new DataView(withDeclaredSize.buffer).setUint32(5, original.length, true);
    withDeclaredSize.fill(0, 9, 13);
    expect(await decompressLzma(withDeclaredSize)).toEqual(original);
  });

  it("宣言サイズと実サイズが食い違うとエラー", async () => {
    const fixture = REAL_REPLAY_FIXTURES[0];
    const dat = Uint8Array.from(atob(fixture.excerptDatBase64), (char) =>
      char.charCodeAt(0),
    );
    const payload = dat.subarray(28).slice();
    new DataView(payload.buffer).setUint32(5, 10_000_000, true);
    await expect(decompressLzma(payload)).rejects.toThrowError(
      /does not match declared/,
    );
  });

  it("壊れたペイロードはエラー", async () => {
    const garbage = header(93, 8 * 1024 * 1024, 100);
    const payload = new Uint8Array(64).fill(0xff);
    payload.set(garbage, 0);
    await expect(decompressLzma(payload)).rejects.toThrowError();
  });
});
