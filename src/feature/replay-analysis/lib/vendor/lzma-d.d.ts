/**
 * Type declarations for the vendored LZMA-JS decompress-only build
 * (see lzma-d.js in this directory for provenance).
 */
export interface LzmaDecompressor {
  /**
   * Decompress an LZMA-alone byte stream.
   * The result is a number array for binary data, a string for text.
   */
  decompress: (
    byteArray: Uint8Array,
    onFinish: (result: number[] | string | null, error?: unknown) => void,
    onProgress?: (percent: number) => void,
  ) => void;
}

declare const LZMA: LzmaDecompressor;
export default LZMA;
