/**
 * LZMA 展開専用の Web Worker。
 *
 * ScoreSaber の .dat は 1MB 超あり、展開に数秒かかることがあるため
 * メインスレッドを塞がないよう Worker で実行する（Vite の `?worker` 方式で
 * datReplay.ts から起動される）。
 *
 * プロトコル:
 * - 受信: { payload: Uint8Array }（LZMA alone 形式のペイロード）
 * - 送信: { ok: true, data: Uint8Array } | { ok: false, message: string }
 *
 * postMessage の transfer 指定は配列形式を使う（options オブジェクト形式は
 * 古い Safari 等で未対応のため）。
 */
import { decompressLzma } from "./lzmaDecompress";

// tsconfig の lib が DOM のため self は Window 型になる。
// Worker グローバルとして必要な分だけ型付けする。
interface WorkerGlobalScopeLike {
  onmessage: ((event: MessageEvent<LzmaWorkerRequest>) => void) | null;
  postMessage: (message: LzmaWorkerResponse, transfer?: ArrayBuffer[]) => void;
}
const workerSelf = self as unknown as WorkerGlobalScopeLike;

export interface LzmaWorkerRequest {
  payload: Uint8Array;
}

export type LzmaWorkerResponse =
  | { ok: true; data: Uint8Array }
  | { ok: false; message: string };

workerSelf.onmessage = (event: MessageEvent<LzmaWorkerRequest>) => {
  const payload = event.data?.payload;
  if (!(payload instanceof Uint8Array)) {
    const response: LzmaWorkerResponse = {
      ok: false,
      message: "LZMA worker received a malformed request",
    };
    workerSelf.postMessage(response);
    return;
  }
  void decompressLzma(payload).then(
    (data) => {
      const response: LzmaWorkerResponse = { ok: true, data };
      workerSelf.postMessage(response, [data.buffer as ArrayBuffer]);
    },
    (error: unknown) => {
      const response: LzmaWorkerResponse = {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
      workerSelf.postMessage(response);
    },
  );
};
