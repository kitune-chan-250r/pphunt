import { describe, expect, it } from "vitest";
import {
  audioTargetForReplayTime,
  audioTimeForReplayTime,
  extractZipEntry,
  MAX_SONG_TIME_OFFSET_SECONDS,
  parseSongInfo,
  parseZipEntries,
  pickDownloadVersion,
  readResponseWithLimit,
  readStreamWithLimit,
  selectAudioEntry,
} from "./songAudio";

/** テスト用の最小 ZIP を組み立てる（無圧縮と deflate の両対応）。 */
const deflateRaw = async (data: Uint8Array): Promise<Uint8Array> => {
  const stream = new Blob([data.slice()])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

const buildZip = async (
  files: { name: string; data: Uint8Array; method: 0 | 8 }[],
): Promise<ArrayBuffer> => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const compressed =
      file.method === 8 ? await deflateRaw(file.data) : file.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, file.method, true);
    local.setUint32(18, compressed.byteLength, true);
    local.setUint32(22, file.data.byteLength, true);
    local.setUint16(26, name.byteLength, true);
    localParts.push(new Uint8Array(local.buffer), name, compressed);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(10, file.method, true);
    central.setUint32(20, compressed.byteLength, true);
    central.setUint32(24, file.data.byteLength, true);
    central.setUint16(28, name.byteLength, true);
    central.setUint32(42, offset, true);
    centralParts.push(new Uint8Array(central.buffer), name);

    offset += 30 + name.byteLength + compressed.byteLength;
  }
  const centralSize = centralParts.reduce(
    (total, part) => total + part.byteLength,
    0,
  );
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true);
  eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);

  const parts = [...localParts, ...centralParts, new Uint8Array(eocd.buffer)];
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const buffer = new Uint8Array(total);
  let position = 0;
  for (const part of parts) {
    buffer.set(part, position);
    position += part.byteLength;
  }
  return buffer.buffer;
};

describe("songAudio zip 解析", () => {
  it("無圧縮と deflate のエントリを読み出せる", async () => {
    const encoder = new TextEncoder();
    const info = encoder.encode(
      JSON.stringify({ _songFilename: "song.egg", _songTimeOffset: 0.5 }),
    );
    const audio = new Uint8Array(4096).map((_, index) => index % 251);
    const buffer = await buildZip([
      { name: "Info.dat", data: info, method: 8 },
      { name: "song.egg", data: audio, method: 8 },
      { name: "cover.jpg", data: new Uint8Array([1, 2, 3]), method: 0 },
    ]);

    const entries = parseZipEntries(buffer);
    expect(entries.map((entry) => entry.name)).toEqual([
      "Info.dat",
      "song.egg",
      "cover.jpg",
    ]);

    const extractedInfo = await extractZipEntry(buffer, entries[0]);
    expect(extractedInfo).toEqual(info);
    const extractedAudio = await extractZipEntry(buffer, entries[1]);
    expect(extractedAudio).toEqual(audio);
    const extractedCover = await extractZipEntry(buffer, entries[2]);
    expect(extractedCover).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("壊れた zip では空配列を返す", () => {
    expect(parseZipEntries(new ArrayBuffer(10))).toEqual([]);
    expect(
      parseZipEntries(new TextEncoder().encode("not a zip at all......").buffer),
    ).toEqual([]);
  });

  it("未対応の圧縮方式では null を返す", async () => {
    const buffer = await buildZip([
      { name: "song.egg", data: new Uint8Array([1, 2, 3]), method: 0 },
    ]);
    const [entry] = parseZipEntries(buffer);
    await expect(
      extractZipEntry(buffer, { ...entry, method: 99 }),
    ).resolves.toBeNull();
  });
});

describe("parseSongInfo / selectAudioEntry", () => {
  it("Info.dat から音声ファイル名とオフセットを読む", () => {
    expect(
      parseSongInfo('{"_songFilename":"song.egg","_songTimeOffset":1.25}'),
    ).toEqual({ songFilename: "song.egg", offsetSeconds: 1.25 });
    expect(parseSongInfo("{}")).toEqual({
      songFilename: null,
      offsetSeconds: 0,
    });
    expect(parseSongInfo("壊れたJSON")).toEqual({
      songFilename: null,
      offsetSeconds: 0,
    });
  });

  it("_songFilename を優先し、無ければ音声拡張子で拾う", async () => {
    const entries = parseZipEntries(
      await buildZip([
        { name: "preview.ogg", data: new Uint8Array([1]), method: 0 },
        { name: "song.egg", data: new Uint8Array([2]), method: 0 },
      ]),
    );
    expect(selectAudioEntry(entries, "song.egg")?.name).toBe("song.egg");
    expect(selectAudioEntry(entries, null)?.name).toBe("preview.ogg");
    expect(selectAudioEntry([], "song.egg")).toBeNull();
  });
});

describe("audioTimeForReplayTime", () => {
  it("オフセット分だけ音声位置を進め、負にはしない", () => {
    expect(audioTimeForReplayTime(10, 0)).toBe(10);
    expect(audioTimeForReplayTime(10, 0.5)).toBe(10.5);
    expect(audioTimeForReplayTime(0.2, -1)).toBe(0);
  });
});

describe("負のオフセットとクランプ", () => {
  it("曲開始前は null、|offset| 到達時点で 0 から開始する", () => {
    expect(audioTargetForReplayTime(0, -2)).toBeNull();
    expect(audioTargetForReplayTime(1.9, -2)).toBeNull();
    expect(audioTargetForReplayTime(2, -2)).toBe(0);
    expect(audioTargetForReplayTime(2.5, -2)).toBe(0.5);
    expect(audioTargetForReplayTime(0, 0)).toBe(0);
    expect(audioTargetForReplayTime(10, 0.5)).toBe(10.5);
  });

  it("巨大なオフセットは上限でクランプされる", () => {
    expect(
      parseSongInfo('{"_songFilename":"song.egg","_songTimeOffset":9999}')
        .offsetSeconds,
    ).toBe(MAX_SONG_TIME_OFFSET_SECONDS);
    expect(
      parseSongInfo('{"_songFilename":"song.egg","_songTimeOffset":-9999}')
        .offsetSeconds,
    ).toBe(-MAX_SONG_TIME_OFFSET_SECONDS);
    expect(audioTargetForReplayTime(0, 9999)).toBe(
      MAX_SONG_TIME_OFFSET_SECONDS,
    );
  });

  it("v4形式（audio.songFilename）を読める", () => {
    expect(
      parseSongInfo(
        '{"version":"4.0.0","song":{"title":"Magic"},"audio":{"songFilename":"song.ogg","songDuration":202}}',
      ),
    ).toEqual({ songFilename: "song.ogg", offsetSeconds: 0 });
  });
});

describe("サイズガード（事前確認とストリーム打ち切り）", () => {
  it("Content-Length が上限を超えたら本体を読まずに null", async () => {
    const response = new Response(new Uint8Array(10), {
      headers: { "content-length": "1000000" },
    });
    await expect(readResponseWithLimit(response, 100)).resolves.toBeNull();
  });

  it("ストリーム読み取りで上限を超えたら打ち切って null", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    await expect(readStreamWithLimit(stream, 100)).resolves.toBeNull();
  });

  it("上限以内なら全量読める", async () => {
    const response = new Response(new Uint8Array([1, 2, 3]));
    const buffer = await readResponseWithLimit(response, 100);
    expect(buffer && new Uint8Array(buffer)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("申告サイズより大きい展開結果は打ち切って null", async () => {
    const data = new Uint8Array(4096).map((_, index) => index % 251);
    const buffer = await buildZip([
      { name: "song.egg", data, method: 8 },
    ]);
    const [entry] = parseZipEntries(buffer);
    await expect(
      extractZipEntry(buffer, { ...entry, uncompressedSize: 16 }),
    ).resolves.toBeNull();
  });
});

describe("pickDownloadVersion", () => {
  it("hash一致のみ選び、無ければ null（フォールバックしない）", () => {
    const versions = [
      { hash: "AAAA", downloadURL: "https://r2cdn.beatsaver.com/a.zip" },
      { hash: "BBBB", downloadURL: "https://r2cdn.beatsaver.com/b.zip" },
    ];
    expect(pickDownloadVersion(versions, "bbbb")?.hash).toBe("BBBB");
    expect(pickDownloadVersion(versions, "CCCC")).toBeNull();
    expect(pickDownloadVersion([], "AAAA")).toBeNull();
  });
});
