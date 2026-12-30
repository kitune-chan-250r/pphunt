import { describe, expect, it } from "vitest";
import { advancePlaybackTime } from "./playbackClock";

const range = { start: 0, end: 120 };

describe("advancePlaybackTime", () => {
  it("通常フレームでは経過時間分だけ進む", () => {
    expect(advancePlaybackTime(10, 16.7, 1, range)).toBeCloseTo(10.0167);
  });

  it("低フレームレートでも実時間に遅れない（音声とのずれが蓄積しない）", () => {
    // 5fps（200ms/フレーム）で10秒再生してもリプレイ時刻は10秒進む。
    // 旧実装は1フレーム0.1秒クランプで5秒しか進まず、音声が
    // 0.35秒の再同期閾値を超えるたびに巻き戻されていた。
    let time = 0;
    for (let i = 0; i < 50; i += 1) {
      time = advancePlaybackTime(time, 200, 1, range);
    }
    expect(time).toBeCloseTo(10);
  });

  it("一時的な長いフレーム落ちでも遅れが残らない", () => {
    let time = advancePlaybackTime(0, 16.7, 1, range);
    time = advancePlaybackTime(time, 500, 1, range);
    time = advancePlaybackTime(time, 16.7, 1, range);
    expect(time).toBeCloseTo(0.5334);
  });

  it("速度倍率が掛かる", () => {
    expect(advancePlaybackTime(10, 1000, 0.25, range)).toBeCloseTo(10.25);
  });

  it("区間終端を超えたら区間開始へループする", () => {
    expect(
      advancePlaybackTime(29.9, 200, 1, { start: 10, end: 30 }),
    ).toBeCloseTo(10.1);
  });

  it("負の経過時間では戻らない", () => {
    expect(advancePlaybackTime(10, -100, 1, range)).toBe(10);
  });
});
