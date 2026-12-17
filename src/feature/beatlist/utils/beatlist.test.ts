import { describe, expect, it } from "vitest";
import {
  buildPlaylistFile,
  normalisePlaylistCharacteristic,
  normalisePlaylistDifficultyName,
} from "./beatlist";

const HASH = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

describe("normalisePlaylistCharacteristic", () => {
  it("ScoreSaber の gameMode（Solo 接頭辞）を仕様表記に寄せる", () => {
    expect(normalisePlaylistCharacteristic("SoloStandard")).toBe("Standard");
    expect(normalisePlaylistCharacteristic("SoloOneSaber")).toBe("OneSaber");
    expect(normalisePlaylistCharacteristic("SoloNoArrows")).toBe("NoArrows");
    expect(normalisePlaylistCharacteristic("Solo90Degree")).toBe("90Degree");
    expect(normalisePlaylistCharacteristic("Solo360Degree")).toBe("360Degree");
    expect(normalisePlaylistCharacteristic("SoloLawless")).toBe("Lawless");
  });

  it("仕様表記の値はそのまま通す", () => {
    expect(normalisePlaylistCharacteristic("Standard")).toBe("Standard");
    expect(normalisePlaylistCharacteristic("Lawless")).toBe("Lawless");
  });
});

describe("normalisePlaylistDifficultyName", () => {
  it("通常の難易度名を正規形にする", () => {
    expect(normalisePlaylistDifficultyName("Easy")).toBe("Easy");
    expect(normalisePlaylistDifficultyName("Normal")).toBe("Normal");
    expect(normalisePlaylistDifficultyName("Hard")).toBe("Hard");
    expect(normalisePlaylistDifficultyName("Expert")).toBe("Expert");
    expect(normalisePlaylistDifficultyName("ExpertPlus")).toBe("ExpertPlus");
    expect(normalisePlaylistDifficultyName("expertplus")).toBe("ExpertPlus");
  });

  it("ScoreSaber の内部識別子形式から難易度トークンを取り出す", () => {
    expect(normalisePlaylistDifficultyName("_ExpertPlus_SoloStandard")).toBe(
      "ExpertPlus",
    );
    expect(normalisePlaylistDifficultyName("_Expert_SoloStandard")).toBe(
      "Expert",
    );
  });

  it("未知のトークンは整えたうえでそのまま通す", () => {
    expect(normalisePlaylistDifficultyName("_Custom_SoloStandard")).toBe(
      "Custom",
    );
  });
});

describe("buildPlaylistFile の難易度ハイライト", () => {
  it("推薦難易度を PlaylistManager が認識する表記で difficulties に出す", () => {
    const playlist = buildPlaylistFile({
      title: "PPHunt",
      songs: [
        {
          hash: HASH,
          characteristic: "SoloStandard",
          difficulty: "_ExpertPlus_SoloStandard",
        },
      ],
    });

    expect(playlist.songs).toEqual([
      {
        hash: HASH,
        levelid: `custom_level_${HASH}`,
        difficulties: [{ characteristic: "Standard", name: "ExpertPlus" }],
      },
    ]);
  });

  it("表記ゆれがあっても同一難易度として集約する", () => {
    const playlist = buildPlaylistFile({
      title: "PPHunt",
      songs: [
        { hash: HASH, characteristic: "SoloStandard", difficulty: "Expert" },
        {
          hash: HASH,
          characteristic: "Standard",
          difficulty: "_Expert_SoloStandard",
        },
        {
          hash: HASH,
          characteristic: "SoloStandard",
          difficulty: "ExpertPlus",
        },
      ],
    });

    expect(playlist.songs).toHaveLength(1);
    expect(playlist.songs[0]?.difficulties).toEqual([
      { characteristic: "Standard", name: "Expert" },
      { characteristic: "Standard", name: "ExpertPlus" },
    ]);
  });
});
