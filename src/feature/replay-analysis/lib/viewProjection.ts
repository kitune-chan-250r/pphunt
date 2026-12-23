import type { Vector3 } from "./datReplay";

/**
 * 振り方プレビューの視点。
 * 座標系は頭基準相対（x: プレイヤーから見て右、y: 上、z: 前方＝ノートが
 * 来る方向）で、投影は表示側のみの変換。指標計算には影響しない。
 */
export type SaberView = "front" | "side";

export const SABER_VIEWS: readonly SaberView[] = ["front", "side"];

/** 投影後の2D座標。u: 画面右方向、v: 画面上方向（メートル）。 */
export interface ProjectedPoint {
  u: number;
  v: number;
}

/**
 * 頭基準相対座標を視点ごとの2D投影に変換する。
 * - front（正面）: u=x（右）、v=y（上）。左右はプレイヤー視点
 * - side（横）: u=z（前方を画面右）、v=y（上）。奥行き方向の振りが見える
 */
export const projectPoint = (
  view: SaberView,
  point: Vector3,
): ProjectedPoint => {
  switch (view) {
    case "front":
      return { u: point.x, v: point.y };
    case "side":
      return { u: point.z, v: point.y };
  }
};

/** 視点ごとの描画範囲（投影座標、メートル）。 */
export interface ViewBounds {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export const VIEW_BOUNDS: Record<SaberView, ViewBounds> = {
  // 正面: 左右 ±1.85m、上下 ±1.5m（従来の正面図と同じ）
  front: { uMin: -1.85, uMax: 1.85, vMin: -1.5, vMax: 1.5 },
  // 横: 後方 -1.4m 〜 前方 2.0m（手の前方位置＋刃長1.0mを収める）、上下 ±1.5m
  side: { uMin: -1.4, uMax: 2.0, vMin: -1.5, vMax: 1.5 },
};
