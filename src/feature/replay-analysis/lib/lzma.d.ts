/**
 * npm `lzma`（LZMA-JS、MIT）には型定義が無いため、使う分だけ自前で宣言する。
 *
 * 本番コードの展開は vendored コピー（vendor/lzma-d.js）を使う。
 * パッケージ本体は、テストで合成 .dat を作るための圧縮
 * （src/lzma_worker.js）にだけ使う。
 */
declare module "lzma/src/lzma_worker.js" {
  export interface LzmaCodec {
    compress: (
      data: number[],
      mode: number,
      onFinish: (result: number[] | null, error?: unknown) => void,
    ) => void;
    decompress: (
      byteArray: Uint8Array,
      onFinish: (result: number[] | string | null, error?: unknown) => void,
    ) => void;
  }

  const lzma: {
    LZMA: LzmaCodec;
    LZMA_WORKER: LzmaCodec;
  };
  export default lzma;
}
