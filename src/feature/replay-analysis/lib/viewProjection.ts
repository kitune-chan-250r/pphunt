import type { Vector3 } from "./datReplay";

/**
 * 人型再生の視点。座標系はプラットフォーム原点基準
 * （x: プレイヤーから見て右、y: 上（床=0）、z: 前方＝ノートが来る方向、
 * 判定面 z=0）で、投影は表示側のみの変換。指標計算には影響しない。
 * - back（後ろ姿）: プレイヤーの背後から前方を見る。右手は画面右
 * - side（横姿）: 横から見る。前方が画面右
 */
export type SaberView = "back" | "side";

export const SABER_VIEWS: readonly SaberView[] = ["back", "side"];

/** 投影後の2D座標。u: 画面右方向、v: 画面上方向（メートル）。 */
export interface ProjectedPoint {
  u: number;
  v: number;
}

export const projectPoint = (
  view: SaberView,
  point: Vector3,
): ProjectedPoint => {
  switch (view) {
    case "back":
      return { u: point.x, v: point.y };
    case "side":
      return { u: point.z, v: point.y };
  }
};

/** 視点ごとの描画範囲（投影座標、メートル）。床 y=0 を下端に含める。 */
export interface ViewBounds {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export const VIEW_BOUNDS: Record<SaberView, ViewBounds> = {
  // 後ろ姿: 左右 ±1.6m（レーン ±0.9m＋刃の振れ）、床 0 〜 2.7m（刃先の上振り）
  back: { uMin: -1.6, uMax: 1.6, vMin: -0.08, vMax: 2.7 },
  // 横姿: 後方 -1.0m 〜 前方 2.3m（手の前方位置＋刃長1.0m＋接近ノート）、床 0 〜 2.7m
  side: { uMin: -1.0, uMax: 2.3, vMin: -0.08, vMax: 2.7 },
};
