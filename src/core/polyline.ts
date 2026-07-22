// 折れ線上の位置計算（DESIGN.md §6.2 / §8.2）。
// 累積長テーブル＋二分探索。DOM非依存の純粋関数。外部依存ゼロ。

import type { Pt } from './types.ts';

/** 折れ線上でその点までの走行距離を返す累積長テーブル（cumulative[0] === 0） */
export function buildCumulativeLengths(points: readonly Pt[]): number[] {
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x;
    const dy = points[i]!.y - points[i - 1]!.y;
    cumulative.push(cumulative[i - 1]! + Math.hypot(dx, dy));
  }
  return cumulative;
}

/** 折れ線の総延長（頂点0または1個の場合は0） */
export function polylineLength(points: readonly Pt[]): number {
  if (points.length < 2) return 0;
  const cumulative = buildCumulativeLengths(points);
  return cumulative[cumulative.length - 1]!;
}

export interface PolylineSample {
  point: Pt;
  /** 現在区間の進行方向単位ベクトル */
  direction: Pt;
}

/**
 * 折れ線上で始点からの距離distanceにある点と進行方向を返す。
 * distanceは[0, 総延長]にクランプする。cumulativeを渡せば累積長テーブルの
 * 再計算を省略できる（呼び出し側でキャッシュする場合向け）。
 */
export function pointAtPolyline(
  points: readonly Pt[],
  distance: number,
  cumulative?: readonly number[],
): PolylineSample {
  if (points.length === 0) {
    return { point: { x: 0, y: 0 }, direction: { x: 1, y: 0 } };
  }
  if (points.length === 1) {
    return { point: { ...points[0]! }, direction: { x: 1, y: 0 } };
  }

  const cum = cumulative ?? buildCumulativeLengths(points);
  const total = cum[cum.length - 1]!;
  const d = Math.min(Math.max(distance, 0), total);

  // 二分探索: cum[i] <= d を満たす最大のi（0 <= i <= cum.length-2 に後でクランプ）
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid]! <= d) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const i = Math.min(lo, cum.length - 2);

  const p0 = points[i]!;
  const p1 = points[i + 1]!;
  const segLen = cum[i + 1]! - cum[i]!;
  const t = segLen > 0 ? (d - cum[i]!) / segLen : 0;

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dirLen = Math.hypot(dx, dy) || 1;

  return {
    point: { x: p0.x + dx * t, y: p0.y + dy * t },
    direction: { x: dx / dirLen, y: dy / dirLen },
  };
}

/**
 * 折れ線上で始点から distance までの区間を末尾から遡り、最後に見つかった
 * 水平移動（|dx|が有意な区間）の符号を返す（DESIGN.md §8.4: 「回転させず反転のみ。
 * 水平移動でfacingを更新、垂直移動中は直前のfacingを維持」）。
 * 該当区間が見つからなければnullを返す（呼び出し側がさらに過去のセグメントを遡る）。
 */
export function lastHorizontalDirectionInPolyline(
  points: readonly Pt[],
  distance: number,
  cumulative?: readonly number[],
): 1 | -1 | null {
  if (points.length < 2) return null;
  const cum = cumulative ?? buildCumulativeLengths(points);
  const total = cum[cum.length - 1]!;
  const d = Math.min(Math.max(distance, 0), total);

  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid]! <= d) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const currentLeg = Math.min(lo, cum.length - 2);

  for (let i = currentLeg; i >= 0; i--) {
    const dx = points[i + 1]!.x - points[i]!.x;
    if (Math.abs(dx) > 1e-6) return dx > 0 ? 1 : -1;
  }
  return null;
}
