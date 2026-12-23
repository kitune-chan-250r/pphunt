/**
 * 実 .dat のゴールデンフィクスチャ（2 本）。
 *
 * 取得元: ScoreSaber API `GET /api/v2/scores/{scoreId}/replay`
 * （2026-12-22 取得、譜面 hash B7085B936CF693370B59D728DE7BDBDD42A18D51
 * ExpertPlus）。全量（各 1.3MB）はリポジトリに入れず、
 * - 全量の要約値（サイズ・SHA-256・LZMA ヘッダ特性・件数・分布）を固定し、
 * - パーサ検証用に実バイト列の抜粋（metadata 全量 + 先頭 160 フレーム +
 *   末尾フレーム + 先頭 120 ノート、セクションポインタを付け直して
 *   実ファイルと同じ LZMA 特性 props=93 / 辞書 8MiB / 展開サイズ明記で再圧縮）を
 *   base64 で保持する。
 * 抜粋内のフレーム／ノート／metadata は実ファイルのバイト列そのもの。
 * 再取得して全量検証する場合は summary.datSha256 で同一性を確認できる。
 *
 * 実測の要点:
 * - LZMA ヘッダ: プロパティ 93（lc=3, lp=0, pb=2）、辞書 8MiB、
 *   展開サイズ明記あり。
 * - レーン中心（good ノート cutPoint.x の lineIndex 別中央値）は
 *   約 -0.89 / -0.30 / +0.30 / +0.88〜0.90 で、間隔 0.6m
 *   （中心 ±0.3 / ±0.9）を確認。
 * - timeDeviation は miss で常に 0。good + bad の平均は正
 *   （= 判定ラインより早い切断が平均的に多い）。
 * - v3.1.0 の方は曲頭に 0.54s → 4.61s のフレームギャップがある。
 */

export interface RealReplayFixture {
  summary: {
    scoreId: number;
    scoreCreatedAt: string;
    datBytes: number;
    datSha256: string;
    lzmaProperties: number;
    lzmaDictionarySize: number;
    lzmaDeclaredOutputSize: number;
    decompressedBytes: number;
    metadata: {
      version: string;
      levelId: string;
      difficulty: number;
      characteristic: string;
      environment: string;
      modifiers: string[];
      noteSpawnOffset: number;
      leftHanded: boolean;
      initialHeight: number;
      roomRotation: number;
      roomCenter: number[];
      failTime: number;
      extraStrings: string[];
    };
    frameCountRaw: number;
    zeroFrameCount: number;
    firstNonzeroFrameTime: number;
    lastFrameTime: number;
    maxFrameGap: { seconds: number; from: number; to: number };
    noteCount: number;
    noteCountsByEventType: Record<string, number>;
    laneMedianCutX: number[];
    layerMedianCutY: number[];
    timingGoodBad: { count: number; mean: number; std: number };
    missTimeDeviationAllZero: boolean;
    excerpt: {
      frameCountRaw: number;
      noteCount: number;
      parsedFrameCount: number;
      firstFrameTime: number;
      lastFrameTime: number;
      firstNote: {
        noteTime: number;
        lineLayer: number;
        lineIndex: number;
        colorType: number;
        cutDirection: number;
        eventType: number;
        saberType: number;
        saberSpeed: number;
        beforeCutRating: number;
        afterCutRating: number;
        eventTime: number;
        timeDeviation: number;
      };
      timingGoodBadMean: number;
    };
  };
  /** 抜粋 .dat（マジック + LZMA）の base64。 */
  excerptDatBase64: string;
}

export const REAL_REPLAY_FIXTURES: RealReplayFixture[] = [
  {
    summary: {
      "scoreId": 95320852,
      "scoreCreatedAt": "2026-11-10",
      "datBytes": 1292276,
      "datSha256": "6524576192765f3915ae5fbfa23d57c2a6e45cd681a4412076ff47db6d6c107e",
      "lzmaProperties": 93,
      "lzmaDictionarySize": 8388608,
      "lzmaDeclaredOutputSize": 1885390,
      "decompressedBytes": 1885390,
      "metadata": {
        "version": "3.1.0",
        "levelId": "custom_level_B7085B936CF693370B59D728DE7BDBDD42A18D51",
        "difficulty": 9,
        "characteristic": "Standard",
        "environment": "DragonsEnvironment",
        "modifiers": [
          "NF"
        ],
        "noteSpawnOffset": 0.42199787,
        "leftHanded": false,
        "initialHeight": 2.06456733,
        "roomRotation": 0.0,
        "roomCenter": [
          0.0,
          -0.9000001,
          0.10000002
        ],
        "failTime": 0.0,
        "extraStrings": [
          "1.29.1",
          "3.3.25.0",
          "PC"
        ]
      },
      "frameCountRaw": 15902,
      "zeroFrameCount": 6,
      "firstNonzeroFrameTime": 0.06787109,
      "lastFrameTime": 224.92724609,
      "maxFrameGap": {
        "seconds": 4.06661558,
        "from": 0.54052734,
        "to": 4.60714293
      },
      "noteCount": 2090,
      "noteCountsByEventType": {
        "1": 2031,
        "2": 22,
        "3": 37
      },
      "laneMedianCutX": [
        -0.8936,
        -0.3007,
        0.3048,
        0.8778
      ],
      "layerMedianCutY": [
        1.0104,
        1.5266,
        1.9956
      ],
      "timingGoodBad": {
        "count": 2053,
        "mean": 0.01816754,
        "std": 0.01863389
      },
      "missTimeDeviationAllZero": true,
      "excerpt": {
        "frameCountRaw": 161,
        "noteCount": 120,
        "parsedFrameCount": 156,
        "firstFrameTime": 0,
        "lastFrameTime": 224.92724609,
        "firstNote": {
          "noteTime": 6.60714293,
          "lineLayer": 2,
          "lineIndex": 2,
          "colorType": 1,
          "cutDirection": 1,
          "eventType": 1,
          "saberType": 1,
          "saberSpeed": 50.11167526,
          "beforeCutRating": 1.0,
          "afterCutRating": 1.0,
          "eventTime": 6.58154297,
          "timeDeviation": 0.02559996
        },
        "timingGoodBadMean": 0.01800739
      }
    },
    excerptDatBase64:
    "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",
  },
  {
    summary: {
      "scoreId": 85641744,
      "scoreCreatedAt": "2024-12-20",
      "datBytes": 1312934,
      "datSha256": "45d197f3c9ce2c2206a267b287b107e51ffc75e875c7c163a6fa0e0e368acf38",
      "lzmaProperties": 93,
      "lzmaDictionarySize": 8388608,
      "lzmaDeclaredOutputSize": 1906021,
      "decompressedBytes": 1906021,
      "metadata": {
        "version": "3.0.0",
        "levelId": "custom_level_B7085B936CF693370B59D728DE7BDBDD42A18D51",
        "difficulty": 9,
        "characteristic": "Standard",
        "environment": "DefaultEnvironment",
        "modifiers": [
          "NF"
        ],
        "noteSpawnOffset": -1.5,
        "leftHanded": false,
        "initialHeight": 1.66759157,
        "roomRotation": 0.0,
        "roomCenter": [
          0.00000001,
          -0.00000004,
          0.00000001
        ],
        "failTime": 0.0,
        "extraStrings": []
      },
      "frameCountRaw": 16227,
      "zeroFrameCount": 32,
      "firstNonzeroFrameTime": 0.02130062,
      "lastFrameTime": 224.86965942,
      "maxFrameGap": {
        "seconds": 0.02130062,
        "from": 0.0,
        "to": 0.02130062
      },
      "noteCount": 2090,
      "noteCountsByEventType": {
        "1": 2074,
        "2": 7,
        "3": 9
      },
      "laneMedianCutX": [
        -0.881,
        -0.2925,
        0.2969,
        0.8984
      ],
      "layerMedianCutY": [
        0.7865,
        1.3331,
        1.8156
      ],
      "timingGoodBad": {
        "count": 2081,
        "mean": 0.02630885,
        "std": 0.01705563
      },
      "missTimeDeviationAllZero": true,
      "excerpt": {
        "frameCountRaw": 161,
        "noteCount": 120,
        "parsedFrameCount": 130,
        "firstFrameTime": 0,
        "lastFrameTime": 224.86965942,
        "firstNote": {
          "noteTime": 6.60714293,
          "lineLayer": 1,
          "lineIndex": 0,
          "colorType": 0,
          "cutDirection": 7,
          "eventType": 1,
          "saberType": 0,
          "saberSpeed": 43.86533356,
          "beforeCutRating": 1.0,
          "afterCutRating": 1.0,
          "eventTime": 6.56717587,
          "timeDeviation": 0.03996706
        },
        "timingGoodBadMean": 0.02175419
      }
    },
    excerptDatBase64:
    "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",
  },
];
