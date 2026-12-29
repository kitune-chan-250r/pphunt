import { describe, expect, it } from "vitest";
import { projectPoint, VIEW_BOUNDS } from "./viewProjection";

describe("projectPoint", () => {
  const point = { x: 0.4, y: -0.2, z: 0.7 };

  it("後ろ姿は x→右（右手が画面右）、y→上", () => {
    expect(projectPoint("back", point)).toEqual({ u: 0.4, v: -0.2 });
  });

  it("横は z（前方）→右、y→上", () => {
    expect(projectPoint("side", point)).toEqual({ u: 0.7, v: -0.2 });
  });

  it("プラットフォーム原点は全視点で原点", () => {
    for (const view of ["back", "side"] as const) {
      expect(projectPoint(view, { x: 0, y: 0, z: 0 })).toEqual({ u: 0, v: 0 });
    }
  });

  it("前方に伸ばした刃先は横では右に来る", () => {
    const tip = { x: 0, y: 0, z: 1 };
    expect(projectPoint("side", tip).u).toBeGreaterThan(0);
    // 後ろ姿では奥行きは潰れて原点に重なる
    expect(projectPoint("back", tip)).toEqual({ u: 0, v: 0 });
  });

  it("描画範囲は床 y=0 を含み、前方（+z）に刃長分だけ広い", () => {
    expect(VIEW_BOUNDS.back.vMin).toBeLessThan(0);
    expect(VIEW_BOUNDS.side.vMin).toBeLessThan(0);
    expect(VIEW_BOUNDS.side.uMax).toBeGreaterThan(
      Math.abs(VIEW_BOUNDS.side.uMin),
    );
  });
});
