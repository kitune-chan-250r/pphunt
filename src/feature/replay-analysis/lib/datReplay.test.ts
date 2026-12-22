import { describe, expect, it } from "vitest";
import lzmaWorker from "lzma/src/lzma_worker.js";
import {
  parseDatReplay,
  parseDecompressedReplay,
  ReplayParseError,
} from "./datReplay";
import { parseLzmaAloneHeader } from "./lzmaHeader";
import { REAL_REPLAY_FIXTURES } from "./fixtures/realReplayFixtures";

/** テスト用のバイナリ組み立てヘルパ（little-endian）。 */
class ByteWriter {
  private readonly bytes: number[] = [];

  int32(value: number): this {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setInt32(0, value, true);
    this.bytes.push(...new Uint8Array(buffer.buffer));
    return this;
  }

  float32(value: number): this {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setFloat32(0, value, true);
    this.bytes.push(...new Uint8Array(buffer.buffer));
    return this;
  }

  bool(value: boolean): this {
    this.bytes.push(value ? 1 : 0);
    return this;
  }

  string(value: string): this {
    const encoded = new TextEncoder().encode(value);
    this.int32(encoded.length);
    this.bytes.push(...encoded);
    return this;
  }

  vector3(x: number, y: number, z: number): this {
    return this.float32(x).float32(y).float32(z);
  }

  quaternion(x: number, y: number, z: number, w: number): this {
    return this.float32(x).float32(y).float32(z).float32(w);
  }

  zeros(count: number): this {
    for (let i = 0; i < count; i += 1) this.bytes.push(0);
    return this;
  }

  get length(): number {
    return this.bytes.length;
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

interface MetadataOptions {
  version?: string;
  modifiers?: string[];
  leftHanded?: boolean;
  withExtraStrings?: boolean;
}

const buildMetadata = (options: MetadataOptions = {}): Uint8Array => {
  const writer = new ByteWriter();
  writer
    .string(options.version ?? "3.1.0")
    .string("custom_level_ABC123")
    .int32(9)
    .string("Standard")
    .string("DragonsEnvironment");
  const modifiers = options.modifiers ?? ["NF", "DA"];
  writer.int32(modifiers.length);
  for (const modifier of modifiers) writer.string(modifier);
  // 全フィールド異なるセンチネル値（読み違い・順序違いを検出するため）。
  writer
    .float32(0.41)
    .bool(options.leftHanded ?? false)
    .float32(1.71)
    .float32(12.5) // roomRotation
    .vector3(0.11, -0.22, 0.33) // roomCenter
    .float32(123.5); // failTime
  if (options.withExtraStrings ?? true) {
    writer.string("1.29.1").string("3.4.1.0").string("PC");
  }
  return writer.toUint8Array();
};

interface FrameOptions {
  time: number;
  fps?: number;
  headX?: number;
  leftHandX?: number;
}

const buildFrames = (frames: FrameOptions[]): Uint8Array => {
  const writer = new ByteWriter();
  writer.int32(frames.length);
  for (const frame of frames) {
    // 頭・左右手で位置も回転も異なるセンチネル値。
    writer
      .vector3(frame.headX ?? 0.01, 1.61, 0.02)
      .quaternion(0.1, 0.2, 0.3, 0.9273618495495703)
      .vector3(frame.leftHandX ?? -0.31, 1.21, 0.21)
      .quaternion(-0.11, 0.22, -0.33, 0.9147327012606592)
      .vector3(0.32, 1.22, 0.22)
      .quaternion(0.12, -0.23, 0.34, 0.9033290610454529)
      .int32(frame.fps ?? 91)
      .float32(frame.time);
  }
  return writer.toUint8Array();
};

interface NoteOptions {
  noteTime?: number;
  eventType?: number;
  saberType?: number;
  colorType?: number;
  beforeCutRating?: number;
  timeDeviation?: number;
  lineLayer?: number;
  lineIndex?: number;
  cutDirection?: number;
  eventTime?: number;
}

const buildNotes = (notes: NoteOptions[], isV3: boolean): Uint8Array => {
  const writer = new ByteWriter();
  writer.int32(notes.length);
  for (const note of notes) {
    // 全フィールド異なるセンチネル値。
    writer
      .float32(note.noteTime ?? 5.0)
      .int32(note.lineLayer ?? 2)
      .int32(note.lineIndex ?? 1)
      .int32(note.colorType ?? 0)
      .int32(note.cutDirection ?? 8);
    if (isV3) {
      writer.int32(3).int32(4).float32(7.5); // gameplayType/scoringType/cutDirAngleOffset
    }
    writer
      .int32(note.eventType ?? 1)
      .vector3(0.11, 1.02, 0.53) // cutPoint
      .vector3(0.21, 0.92, 0.31) // cutNormal
      .vector3(0.41, -0.82, 0.61) // saberDirection
      .int32(note.saberType ?? 0)
      .bool(true) // directionOk
      .float32(31.5) // saberSpeed
      .float32(-91.5) // cutAngle
      .float32(0.051) // cutDistanceToCenter
      .float32(-3.25) // cutDirectionDeviation
      .float32(note.beforeCutRating ?? 0.91)
      .float32(0.82) // afterCutRating
      .float32(note.eventTime ?? (note.noteTime ?? 5.0) + 0.01) // eventTime
      .float32(1.01) // unityTimescale
      .float32(0.98); // timeSyncTimescale
    if (isV3) {
      writer.float32(note.timeDeviation ?? 0.021).zeros(60);
    }
  }
  return writer.toUint8Array();
};

interface ReplayOptions {
  metadata?: MetadataOptions;
  frames?: FrameOptions[];
  notes?: NoteOptions[];
  isV3?: boolean;
}

/** 展開後バイナリ全体（9 ポインタ + セクション）を組み立てる。 */
const buildDecompressedReplay = (options: ReplayOptions = {}): Uint8Array =>
  buildDecompressedReplayWithPointers(options).data;

const buildDecompressedReplayWithPointers = (
  options: ReplayOptions = {},
): { data: Uint8Array; pointers: number[] } => {
  const metadata = buildMetadata(options.metadata);
  const frames = buildFrames(
    options.frames ?? [{ time: 0.5 }, { time: 1.0 }],
  );
  const notes = buildNotes(
    options.notes ?? [{}],
    options.isV3 ?? true,
  );
  // 実ファイル同様、ヘッダ（36 バイト）の後に 4 バイトの空きがある。
  const metadataOffset = 40;
  const poseOffset = metadataOffset + metadata.length;
  const heightOffset = poseOffset + frames.length;
  const noteOffset = heightOffset + 4;
  const scoreOffset = noteOffset + notes.length;
  // 残りのセクションは件数 0（4 バイト）として並べる。
  const pointers = [
    metadataOffset,
    poseOffset,
    heightOffset,
    noteOffset,
    scoreOffset,
    scoreOffset + 4,
    scoreOffset + 8,
    scoreOffset + 12,
    scoreOffset + 16,
  ];
  const header = new ByteWriter();
  for (const pointer of pointers) header.int32(pointer);
  header.zeros(4);

  const total =
    header.length + metadata.length + frames.length + 4 + notes.length + 20;
  const data = new Uint8Array(total);
  let offset = 0;
  for (const part of [
    header.toUint8Array(),
    metadata,
    frames,
    new Uint8Array(4),
    notes,
    new Uint8Array(20),
  ]) {
    data.set(part, offset);
    offset += part.length;
  }
  return { data, pointers };
};

const compressLzma = (data: Uint8Array): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    lzmaWorker.LZMA.compress(Array.from(data), 1, (result, error) => {
      if (error || result === null) {
        reject(error instanceof Error ? error : new Error("compress failed"));
        return;
      }
      resolve(Uint8Array.from(result));
    });
  });

const buildDatFile = async (
  options: ReplayOptions = {},
): Promise<Uint8Array> => {
  const magic = new TextEncoder().encode("ScoreSaber Replay 👌🤠\r\n");
  const payload = await compressLzma(buildDecompressedReplay(options));
  const data = new Uint8Array(magic.length + payload.length);
  data.set(magic, 0);
  data.set(payload, magic.length);
  return data;
};

describe("parseDecompressedReplay", () => {
  it("v3.1.0 の metadata / frames / notes を読める", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        frames: [
          { time: 0, fps: 1 },
          { time: 0.5, headX: 0.1, leftHandX: -0.2 },
          { time: 1.0 },
        ],
        notes: [
          { noteTime: 5.0, eventType: 1, timeDeviation: 0.02 },
          { noteTime: 5.5, eventType: 3, colorType: 1, saberType: 1 },
        ],
      }),
    );

    expect(replay.metadata.version).toBe("3.1.0");
    expect(replay.metadata.levelId).toBe("custom_level_ABC123");
    expect(replay.metadata.difficulty).toBe(9);
    expect(replay.metadata.characteristic).toBe("Standard");
    expect(replay.metadata.environment).toBe("DragonsEnvironment");
    expect(replay.metadata.modifiers).toEqual(["NF", "DA"]);
    expect(replay.metadata.noteSpawnOffset).toBeCloseTo(0.41);
    expect(replay.metadata.leftHanded).toBe(false);
    expect(replay.metadata.initialHeight).toBeCloseTo(1.71);
    expect(replay.metadata.roomRotation).toBeCloseTo(12.5);
    expect(replay.metadata.roomCenter.x).toBeCloseTo(0.11);
    expect(replay.metadata.roomCenter.y).toBeCloseTo(-0.22);
    expect(replay.metadata.roomCenter.z).toBeCloseTo(0.33);
    expect(replay.metadata.failTime).toBeCloseTo(123.5);
    expect(replay.metadata.gameVersion).toBe("1.29.1");
    expect(replay.metadata.modVersion).toBe("3.4.1.0");
    expect(replay.metadata.platform).toBe("PC");

    // 単独の time=0 フレームは曲頭の正規フレームとして残す
    // （仕様変更: 以前は全て除外していた）
    expect(replay.frames).toHaveLength(3);
    expect(replay.frames[0].time).toBe(0);
    expect(replay.frames[0].fps).toBe(1);
    expect(replay.frames[1].time).toBeCloseTo(0.5);
    expect(replay.frames[1].head.position.x).toBeCloseTo(0.1);
    expect(replay.frames[1].head.position.y).toBeCloseTo(1.61);
    expect(replay.frames[1].head.position.z).toBeCloseTo(0.02);
    expect(replay.frames[1].head.rotation.x).toBeCloseTo(0.1);
    expect(replay.frames[1].head.rotation.y).toBeCloseTo(0.2);
    expect(replay.frames[1].head.rotation.z).toBeCloseTo(0.3);
    expect(replay.frames[1].head.rotation.w).toBeCloseTo(0.9273618);
    expect(replay.frames[1].leftHand.position.x).toBeCloseTo(-0.2);
    expect(replay.frames[1].leftHand.position.y).toBeCloseTo(1.21);
    expect(replay.frames[1].leftHand.rotation.x).toBeCloseTo(-0.11);
    expect(replay.frames[1].rightHand.position.x).toBeCloseTo(0.32);
    expect(replay.frames[1].rightHand.position.y).toBeCloseTo(1.22);
    expect(replay.frames[1].rightHand.rotation.z).toBeCloseTo(0.34);
    expect(replay.frames[1].fps).toBe(91);

    expect(replay.notes).toHaveLength(2);
    const [good, miss] = replay.notes;
    expect(good.noteTime).toBeCloseTo(5.0);
    expect(good.eventType).toBe("good");
    expect(good.lineLayer).toBe(2);
    expect(good.lineIndex).toBe(1);
    expect(good.colorType).toBe(0);
    expect(good.cutDirection).toBe(8);
    expect(good.gameplayType).toBe(3);
    expect(good.scoringType).toBe(4);
    expect(good.cutDirAngleOffset).toBeCloseTo(7.5);
    expect(good.cutPoint.x).toBeCloseTo(0.11);
    expect(good.cutPoint.y).toBeCloseTo(1.02);
    expect(good.cutPoint.z).toBeCloseTo(0.53);
    expect(good.cutNormal.x).toBeCloseTo(0.21);
    expect(good.cutNormal.y).toBeCloseTo(0.92);
    expect(good.cutNormal.z).toBeCloseTo(0.31);
    expect(good.saberDirection.x).toBeCloseTo(0.41);
    expect(good.saberDirection.y).toBeCloseTo(-0.82);
    expect(good.saberDirection.z).toBeCloseTo(0.61);
    expect(good.saberType).toBe(0);
    expect(good.directionOk).toBe(true);
    expect(good.saberSpeed).toBeCloseTo(31.5);
    expect(good.cutAngle).toBeCloseTo(-91.5);
    expect(good.cutDistanceToCenter).toBeCloseTo(0.051);
    expect(good.cutDirectionDeviation).toBeCloseTo(-3.25);
    expect(good.beforeCutRating).toBeCloseTo(0.91);
    expect(good.afterCutRating).toBeCloseTo(0.82);
    expect(good.eventTime).toBeCloseTo(5.01);
    expect(good.unityTimescale).toBeCloseTo(1.01);
    expect(good.timeSyncTimescale).toBeCloseTo(0.98);
    expect(good.timeDeviation).toBeCloseTo(0.021);
    expect(miss.eventType).toBe("miss");
    expect(miss.saberType).toBe(1);
    expect(miss.colorType).toBe(1);
  });

  it("v3.0.0 では末尾の文字列 3 つが無くても読める", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        metadata: { version: "3.0.0", withExtraStrings: false },
      }),
    );
    expect(replay.metadata.version).toBe("3.0.0");
    expect(replay.metadata.gameVersion).toBeUndefined();
    expect(replay.notes[0].timeDeviation).toBeCloseTo(0.021);
  });

  it("v2 形式（101 バイト/ノート）を読める", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        metadata: { version: "2.0.0", withExtraStrings: false },
        isV3: false,
        notes: [{ noteTime: 3.0 }, { noteTime: 3.5, eventType: 2 }],
      }),
    );
    expect(replay.notes).toHaveLength(2);
    expect(replay.notes[0].gameplayType).toBeNull();
    expect(replay.notes[0].scoringType).toBeNull();
    expect(replay.notes[0].cutDirAngleOffset).toBeNull();
    expect(replay.notes[0].timeDeviation).toBeNull();
    expect(replay.notes[0].beforeCutRating).toBeCloseTo(0.91);
    expect(replay.notes[1].eventType).toBe("bad");
  });

  it("短すぎるデータは invalid エラー", () => {
    expect(() => parseDecompressedReplay(new Uint8Array(10))).toThrowError(
      ReplayParseError,
    );
    try {
      parseDecompressedReplay(new Uint8Array(10));
    } catch (error) {
      expect((error as ReplayParseError).kind).toBe("invalid");
    }
  });

  it("ポインタが範囲外なら invalid エラー", () => {
    const data = buildDecompressedReplay();
    const view = new DataView(data.buffer);
    view.setInt32(0, 999_999, true); // metadata ポインタを壊す
    expect(() => parseDecompressedReplay(data)).toThrowError(
      ReplayParseError,
    );
  });

  it("途中で切れたデータは invalid エラー", () => {
    const data = buildDecompressedReplay();
    const truncated = data.subarray(0, data.length - 100);
    expect(() => parseDecompressedReplay(truncated)).toThrowError(
      ReplayParseError,
    );
  });
});

describe("parseDatReplay", () => {
  it("マジック + LZMA の .dat を展開してパースできる", async () => {
    const dat = await buildDatFile({
      notes: [{ noteTime: 5.0 }, { noteTime: 6.0, eventType: 4 }],
    });
    const replay = await parseDatReplay(dat);
    expect(replay.metadata.version).toBe("3.1.0");
    expect(replay.notes).toHaveLength(2);
    expect(replay.notes[1].eventType).toBe("bomb");
    expect(replay.frames).toHaveLength(2);
  });

  it("マジックの無い LZMA ストリームは legacy エラー", async () => {
    const payload = await compressLzma(buildDecompressedReplay());
    await expect(parseDatReplay(payload)).rejects.toMatchObject({
      name: "ReplayParseError",
      kind: "legacy",
    });
  });

  it("マジックの接頭辞だけ合うデータは legacy エラー", async () => {
    const data = new TextEncoder().encode("ScoreSaber Replay (old format)");
    await expect(parseDatReplay(data)).rejects.toMatchObject({
      kind: "legacy",
    });
  });

  it("無関係なデータは invalid エラー", async () => {
    const pngHeader = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0,
    ]);
    await expect(parseDatReplay(pngHeader)).rejects.toMatchObject({
      kind: "invalid",
    });
    await expect(parseDatReplay(new Uint8Array(0))).rejects.toMatchObject({
      kind: "invalid",
    });
  });

  it("マジックは正しいがペイロードが壊れていると invalid エラー", async () => {
    const magic = new TextEncoder().encode("ScoreSaber Replay 👌🤠\r\n");
    const garbage = new Uint8Array(magic.length + 64).fill(0xff);
    garbage.set(magic, 0);
    await expect(parseDatReplay(garbage)).rejects.toMatchObject({
      kind: "invalid",
    });
  });
});

describe("parseDecompressedReplay 異常値・厳密化", () => {
  it("leftHanded: true を読める", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({ metadata: { leftHanded: true } }),
    );
    expect(replay.metadata.leftHanded).toBe(true);
  });

  it("連続する time=0 フレームは最後の 1 件だけ残る", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        frames: [
          { time: 0, fps: 1 },
          { time: 0, fps: 2 },
          { time: 0, fps: 3 },
          { time: 0.5, fps: 4 },
        ],
      }),
    );
    expect(replay.frames.map((frame) => frame.fps)).toEqual([3, 4]);
  });

  it("時刻異常値・非有限値のフレームは除外される", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        frames: [
          { time: 0.5 },
          { time: 1e9 },
          { time: -100 },
          { time: Number.NaN },
          { time: Number.POSITIVE_INFINITY },
          { time: 1.0, headX: Number.NaN },
          { time: 1.5, headX: Number.POSITIVE_INFINITY },
          { time: 2.0, headX: 1e6 },
          { time: 2.5 },
        ],
      }),
    );
    expect(replay.frames.map((frame) => frame.time)).toEqual([0.5, 2.5]);
  });

  it("異常値ノートは除外され、未知 eventType とボム(colorType=-1)は残る", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({
        notes: [
          { noteTime: 5 },
          { noteTime: 1e9 },
          { noteTime: 6, beforeCutRating: Number.NaN },
          { noteTime: 7, lineIndex: 9 },
          { noteTime: 8, lineLayer: 3 },
          { noteTime: 9, colorType: 5 },
          { noteTime: 10, cutDirection: 9 },
          { noteTime: 11, saberType: 2 },
          { noteTime: 12, eventTime: Number.NaN },
          { noteTime: 13, eventType: 99 },
          { noteTime: 14, eventType: 4, colorType: -1 },
        ],
      }),
    );
    expect(replay.notes.map((note) => note.noteTime)).toEqual([5, 13, 14]);
    expect(replay.notes[1].eventType).toBe("unknown");
    expect(replay.notes[2].eventType).toBe("bomb");
    expect(replay.notes[2].colorType).toBe(-1);
  });

  it.each([
    ["3.2.0", "legacy"],
    ["4.0.0", "legacy"],
    ["1.0.0", "legacy"],
    ["2.1.0", "legacy"],
    ["3.1", "invalid"],
    ["v3.1.0", "invalid"],
    ["", "invalid"],
  ] as const)("バージョン %s は %s エラー", (version, kind) => {
    expect(() =>
      parseDecompressedReplay(
        buildDecompressedReplay({ metadata: { version } }),
      ),
    ).toThrowError(expect.objectContaining({ kind }));
  });

  it("ポインタ順序が逆転していると invalid エラー", () => {
    const { data, pointers } = buildDecompressedReplayWithPointers();
    const view = new DataView(data.buffer);
    // pose と note のポインタを入れ替える
    view.setInt32(4, pointers[3], true);
    view.setInt32(12, pointers[1], true);
    expect(() => parseDecompressedReplay(data)).toThrowError(
      expect.objectContaining({ kind: "invalid" }),
    );
  });

  it("件数がセクション内に収まらないと invalid エラー", () => {
    const frameCase = buildDecompressedReplayWithPointers();
    new DataView(frameCase.data.buffer).setInt32(
      frameCase.pointers[1],
      1_000_000,
      true,
    );
    expect(() => parseDecompressedReplay(frameCase.data)).toThrowError(
      expect.objectContaining({ kind: "invalid" }),
    );

    const noteCase = buildDecompressedReplayWithPointers();
    new DataView(noteCase.data.buffer).setInt32(
      noteCase.pointers[3],
      -1,
      true,
    );
    expect(() => parseDecompressedReplay(noteCase.data)).toThrowError(
      expect.objectContaining({ kind: "invalid" }),
    );

    const noteHuge = buildDecompressedReplayWithPointers();
    new DataView(noteHuge.data.buffer).setInt32(
      noteHuge.pointers[3],
      1_000_000,
      true,
    );
    expect(() => parseDecompressedReplay(noteHuge.data)).toThrowError(
      expect.objectContaining({ kind: "invalid" }),
    );
  });

  it("件数 0 のフレーム／ノートを読める", () => {
    const replay = parseDecompressedReplay(
      buildDecompressedReplay({ frames: [], notes: [] }),
    );
    expect(replay.frames).toEqual([]);
    expect(replay.notes).toEqual([]);
  });

  it("不正な UTF-8 文字列は invalid エラー", () => {
    const data = buildDecompressedReplay();
    const marker = new TextEncoder().encode("custom_level_ABC123");
    const index = data.findIndex(
      (_, i) => marker.every((byte, j) => data[i + j] === byte),
    );
    expect(index).toBeGreaterThan(0);
    data[index] = 0xff;
    expect(() => parseDecompressedReplay(data)).toThrowError(
      expect.objectContaining({ kind: "invalid" }),
    );
  });
});

describe("parseDatReplay LZMA ヘッダ検証", () => {
  const magic = new TextEncoder().encode("ScoreSaber Replay 👌🤠\r\n");
  const withHeader = (header: number[]): Uint8Array => {
    const data = new Uint8Array(magic.length + header.length + 16);
    data.set(magic, 0);
    data.set(header, magic.length);
    return data;
  };

  it("辞書サイズが上限超えなら展開前に invalid エラー", async () => {
    // props=93, 辞書 256MiB, 展開サイズ 100
    const header = [93, 0, 0, 0, 0x10, 100, 0, 0, 0, 0, 0, 0, 0];
    await expect(parseDatReplay(withHeader(header))).rejects.toMatchObject({
      kind: "invalid",
    });
  });

  it("宣言展開サイズが上限超えなら invalid エラー", async () => {
    // props=93, 辞書 8MiB, 展開サイズ 1GiB
    const header = [93, 0, 0, 0x80, 0, 0, 0, 0, 0x40, 0, 0, 0, 0];
    await expect(parseDatReplay(withHeader(header))).rejects.toMatchObject({
      kind: "invalid",
    });
  });

  it("プロパティバイトが不正なら invalid エラー", async () => {
    const header = [225, 0, 0, 0x80, 0, 100, 0, 0, 0, 0, 0, 0, 0];
    await expect(parseDatReplay(withHeader(header))).rejects.toMatchObject({
      kind: "invalid",
    });
  });
});

describe("実 .dat ゴールデンフィクスチャ", () => {
  const decodeBase64 = (base64: string): Uint8Array =>
    Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

  it.each(REAL_REPLAY_FIXTURES.map((fixture) => [fixture.summary.metadata.version, fixture] as const))(
    "v%s の実バイト列抜粋をパースでき、要約値と一致する",
    async (_version, fixture) => {
      const { summary } = fixture;
      const dat = decodeBase64(fixture.excerptDatBase64);
      // LZMA ヘッダ特性が実ファイルと同等（props=93, 辞書 8MiB, サイズ明記）
      const header = parseLzmaAloneHeader(dat.subarray(28));
      expect(header.lc).toBe(3);
      expect(header.lp).toBe(0);
      expect(header.pb).toBe(2);
      expect(header.dictionarySize).toBe(summary.lzmaDictionarySize);
      expect(header.declaredOutputSize).not.toBeNull();
      expect(summary.lzmaProperties).toBe(93);
      expect(summary.lzmaDictionarySize).toBe(8 * 1024 * 1024);

      const replay = await parseDatReplay(dat, { useWorker: false });
      expect(replay.metadata.version).toBe(summary.metadata.version);
      expect(replay.metadata.levelId).toBe(summary.metadata.levelId);
      expect(replay.metadata.difficulty).toBe(summary.metadata.difficulty);
      expect(replay.metadata.environment).toBe(summary.metadata.environment);
      expect(replay.metadata.modifiers).toEqual(summary.metadata.modifiers);
      expect(replay.metadata.leftHanded).toBe(summary.metadata.leftHanded);
      expect(replay.metadata.initialHeight).toBeCloseTo(
        summary.metadata.initialHeight,
        5,
      );
      if (summary.metadata.extraStrings.length === 3) {
        expect(replay.metadata.gameVersion).toBe(
          summary.metadata.extraStrings[0],
        );
        expect(replay.metadata.modVersion).toBe(
          summary.metadata.extraStrings[1],
        );
        expect(replay.metadata.platform).toBe(
          summary.metadata.extraStrings[2],
        );
      } else {
        expect(replay.metadata.gameVersion).toBeUndefined();
      }

      expect(replay.frames).toHaveLength(summary.excerpt.parsedFrameCount);
      expect(replay.frames[0].time).toBe(summary.excerpt.firstFrameTime);
      expect(replay.frames[replay.frames.length - 1].time).toBeCloseTo(
        summary.excerpt.lastFrameTime,
        5,
      );
      expect(replay.notes).toHaveLength(summary.excerpt.noteCount);
      const first = replay.notes[0];
      expect(first.noteTime).toBeCloseTo(summary.excerpt.firstNote.noteTime, 5);
      expect(first.lineIndex).toBe(summary.excerpt.firstNote.lineIndex);
      expect(first.lineLayer).toBe(summary.excerpt.firstNote.lineLayer);
      expect(first.saberSpeed).toBeCloseTo(
        summary.excerpt.firstNote.saberSpeed,
        4,
      );
      expect(first.timeDeviation).toBeCloseTo(
        summary.excerpt.firstNote.timeDeviation,
        6,
      );
      const deviations = replay.notes
        .filter((note) => note.eventType === "good" || note.eventType === "bad")
        .map((note) => note.timeDeviation ?? 0);
      const meanDeviation =
        deviations.reduce((sum, value) => sum + value, 0) / deviations.length;
      expect(meanDeviation).toBeCloseTo(
        summary.excerpt.timingGoodBadMean,
        6,
      );
    },
  );

  it("全量要約: レーン中心は ±0.3/±0.9（間隔 0.6m）、miss の偏差は全て 0", () => {
    for (const { summary } of REAL_REPLAY_FIXTURES) {
      const expectedCenters = [-0.9, -0.3, 0.3, 0.9];
      summary.laneMedianCutX.forEach((center, index) => {
        expect(Math.abs(center - expectedCenters[index])).toBeLessThan(0.05);
      });
      expect(summary.missTimeDeviationAllZero).toBe(true);
      expect(summary.noteCount).toBe(2090);
      const total = Object.values(summary.noteCountsByEventType).reduce(
        (sum, count) => sum + count,
        0,
      );
      expect(total).toBe(summary.noteCount);
    }
    // v3.1.0 / v3.0.0 の 2 バージョンを保持している
    expect(
      REAL_REPLAY_FIXTURES.map((fixture) => fixture.summary.metadata.version),
    ).toEqual(["3.1.0", "3.0.0"]);
  });
});
