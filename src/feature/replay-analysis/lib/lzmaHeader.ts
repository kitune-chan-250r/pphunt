/**
 * LZMA alone ヘッダの検証（zip bomb 対策）。
 *
 * vendored な展開本体（vendor/lzma-d.js）に依存しない小さなモジュールに
 * 分けてある。メインスレッド側（datReplay.ts）が Worker 起動前に
 * ヘッダだけ検証しても、展開本体がメインバンドルに入らないようにするため。
 *
 * 上限の根拠: 実 .dat は圧縮後 1.3MB / 展開後 1.9MB / 辞書 8MiB 程度。
 * 長尺譜面でも数倍に収まるため、桁違いの余裕を持たせた上限で
 * メモリ枯渇だけを防ぐ。
 */

/** LZMA ペイロード（圧縮後）の上限。 */
export const MAX_LZMA_INPUT_BYTES = 64 * 1024 * 1024;
/** 展開後サイズの上限。2 時間級リプレイでも数十 MB に収まる。 */
export const MAX_LZMA_OUTPUT_BYTES = 128 * 1024 * 1024;
/** 辞書サイズの上限。実 .dat は 8MiB（2^23）。展開時に確保される。 */
export const MAX_LZMA_DICTIONARY_BYTES = 64 * 1024 * 1024;
/** LZMA 仕様上の辞書サイズ下限。 */
const MIN_LZMA_DICTIONARY_BYTES = 4096;

/** LZMA alone ヘッダ（13 バイト）から読み取った情報。 */
export interface LzmaAloneHeader {
  /** lc（literal context bits）。 */
  lc: number;
  /** lp（literal position bits）。 */
  lp: number;
  /** pb（position bits）。 */
  pb: number;
  dictionarySize: number;
  /** ヘッダ明記の展開サイズ。不明（0xFFFF…）なら null。 */
  declaredOutputSize: number | null;
}

/**
 * LZMA alone ヘッダを検証して読む。不正・上限超過なら Error を投げる。
 *
 * 実 .dat（2026-12-22 に ScoreSaber API から取得した 2 本、v3.1.0 / v3.0.0）
 * のヘッダ特性: プロパティ 93（lc=3, lp=0, pb=2）、辞書 8MiB、
 * 展開サイズ明記あり（不明値 0xFFFF… ではない）。fixtures の
 * realReplayFixtures.ts にも記録している。
 */
export const parseLzmaAloneHeader = (
  payload: Uint8Array,
): LzmaAloneHeader => {
  if (payload.length > MAX_LZMA_INPUT_BYTES) {
    throw new Error(
      `LZMA payload too large (${payload.length} bytes, limit ${MAX_LZMA_INPUT_BYTES})`,
    );
  }
  if (payload.length < 13) {
    throw new Error("LZMA payload too short for alone header");
  }
  // プロパティバイトは (pb * 5 + lp) * 9 + lc（lc + lp <= 4、pb <= 4）。
  const properties = payload[0];
  if (properties >= 225) {
    throw new Error(`invalid LZMA properties byte ${properties}`);
  }
  const lc = properties % 9;
  const rest = Math.floor(properties / 9);
  const lp = rest % 5;
  const pb = Math.floor(rest / 5);
  if (lc + lp > 4 || pb > 4) {
    throw new Error(`invalid LZMA properties lc=${lc} lp=${lp} pb=${pb}`);
  }
  const dictionarySize =
    (payload[1] |
      (payload[2] << 8) |
      (payload[3] << 16) |
      (payload[4] << 24)) >>>
    0;
  if (
    dictionarySize < MIN_LZMA_DICTIONARY_BYTES ||
    dictionarySize > MAX_LZMA_DICTIONARY_BYTES
  ) {
    throw new Error(
      `LZMA dictionary size ${dictionarySize} out of allowed range`,
    );
  }
  // 展開サイズは uint64 LE。0xFFFF… は「不明」。上位 4 バイトが非ゼロなら
  // 確実に上限超えなので、JS の安全整数に収まらない値を相手にしない。
  let declaredOutputSize: number | null = null;
  const sizeBytes = payload.subarray(5, 13);
  const isUnknown = sizeBytes.every((byte) => byte === 0xff);
  if (!isUnknown) {
    if (
      sizeBytes[4] !== 0 ||
      sizeBytes[5] !== 0 ||
      sizeBytes[6] !== 0 ||
      sizeBytes[7] !== 0
    ) {
      throw new Error("declared LZMA output size exceeds limit");
    }
    declaredOutputSize =
      (sizeBytes[0] |
        (sizeBytes[1] << 8) |
        (sizeBytes[2] << 16) |
        (sizeBytes[3] << 24)) >>>
      0;
    if (declaredOutputSize > MAX_LZMA_OUTPUT_BYTES) {
      throw new Error(
        `declared LZMA output size ${declaredOutputSize} exceeds limit ${MAX_LZMA_OUTPUT_BYTES}`,
      );
    }
  }
  return { lc, lp, pb, dictionarySize, declaredOutputSize };
};
