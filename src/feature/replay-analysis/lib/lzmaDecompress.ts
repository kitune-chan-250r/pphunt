/*!
 * LZMA decompression uses LZMA-JS (lzma@2.3.2) by Nathan Rugg,
 * licensed under the MIT License. See vendor/LICENSE for the full text.
 * The `/*!` legal-comment form keeps this notice in the built bundle.
 */
/**
 * LZMA alone 形式の展開を Promise 化した薄いラッパ。
 *
 * Web Worker（lzmaWorker.ts）と、Worker が使えない環境向けの直接実行
 * フォールバックの両方から使う。メインスレッド側では動的 import される
 * 想定なので、通常の Worker 経路ではこのモジュール（と lzma-d.js 本体）は
 * メインバンドルに含まれない。
 *
 * 展開前のヘッダ検証・サイズ上限は lzmaHeader.ts 参照。展開結果が
 * 文字列で返った場合や、ヘッダ明記サイズと食い違う場合は invalid として
 * Error を投げる（静かに誤読しない）。
 */
// パッケージの lzma-d.js はグローバル形式でバンドラから import できないため、
// ESM 化した vendored コピーを使う（vendor/lzma-d.js の冒頭コメント参照）。
import LZMA from "./vendor/lzma-d";
import {
  MAX_LZMA_OUTPUT_BYTES,
  parseLzmaAloneHeader,
  type LzmaAloneHeader,
} from "./lzmaHeader";

export {
  MAX_LZMA_DICTIONARY_BYTES,
  MAX_LZMA_INPUT_BYTES,
  MAX_LZMA_OUTPUT_BYTES,
  parseLzmaAloneHeader,
  type LzmaAloneHeader,
} from "./lzmaHeader";

/** LZMA-JS の数値配列結果を Uint8Array に正規化する。 */
const toUint8Array = (result: number[] | string): Uint8Array => {
  if (typeof result === "string") {
    // バイナリの .dat が文字列で返るのは想定外の経路。文字コードの下位
    // バイトで復元できるとは限らないため、静かに誤読せず invalid にする。
    throw new Error("LZMA decompression returned a string, expected bytes");
  }
  if (result.length > MAX_LZMA_OUTPUT_BYTES) {
    throw new Error(
      `LZMA output too large (${result.length} bytes, limit ${MAX_LZMA_OUTPUT_BYTES})`,
    );
  }
  const bytes = new Uint8Array(result.length);
  for (let i = 0; i < result.length; i += 1) {
    const value = result[i];
    // 符号付きバイト（-128..-1）が混ざることがあるためその範囲は許す。
    if (!Number.isInteger(value) || value < -128 || value > 255) {
      throw new Error(`LZMA output contains invalid byte value ${value}`);
    }
    bytes[i] = value & 0xff;
  }
  return bytes;
};

/** LZMA alone 形式のペイロードを展開する。失敗時は Error を投げる。 */
export const decompressLzma = (payload: Uint8Array): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    let header: LzmaAloneHeader;
    try {
      header = parseLzmaAloneHeader(payload);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    try {
      LZMA.decompress(payload, (result, error) => {
        if (error || result === null) {
          reject(
            error instanceof Error
              ? error
              : new Error("LZMA decompression failed"),
          );
          return;
        }
        try {
          const bytes = toUint8Array(result);
          if (
            header.declaredOutputSize !== null &&
            bytes.length !== header.declaredOutputSize
          ) {
            throw new Error(
              `LZMA output size ${bytes.length} does not match declared ${header.declaredOutputSize}`,
            );
          }
          resolve(bytes);
        } catch (conversionError) {
          reject(
            conversionError instanceof Error
              ? conversionError
              : new Error(String(conversionError)),
          );
        }
      });
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
