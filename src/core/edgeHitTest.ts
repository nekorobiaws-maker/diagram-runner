// エッジのクリック/ホバーヒット判定（round10 エッジ直接編集）。DOM非依存の純粋関数。
//
// キャンバス上のクリック座標（モデル座標に変換済み）から、その点に最も近いエッジ
// （折れ線）を1つ選ぶ。nodeHitTest.tsと対になる設計で、こちらは「面」ではなく
// 「線」への最短距離判定になる点が異なる。
// 戻り値の arcLength（最近傍点のエッジ始点からの弧長）は、選択アンカー・
// ポップオーバー追従位置・前後ナビの基準座標として下流（main.ts）で使われる
// 「弧長アンカー」設計の真実源になる。

import type { EdgePath, Pt } from './types.ts';

export interface EdgeHit {
  edge: EdgePath;
  /** 点→折れ線の最短距離（モデル単位） */
  distance: number;
  /** 最近傍点のエッジ始点からの弧長（モデル単位） */
  arcLength: number;
}

/** 線分ab上への点pの最近傍点を求めるための内部射影結果 */
interface SegmentProjection {
  /** 最近傍点までの距離の二乗（sqrtを遅延することで走査中の比較コストを下げる） */
  distanceSq: number;
  /** 線分上のパラメータ（[0, 1]にクランプ済み。0=a、1=b） */
  t: number;
}

/** 点pを線分ab（a===bの縮退も許容）へ射影し、最近傍点までの距離の二乗とtを返す */
function projectPointOnSegment(p: Pt, a: Pt, b: Pt): SegmentProjection {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq : 0;
  t = Math.min(Math.max(t, 0), 1);
  const projX = a.x + dx * t;
  const projY = a.y + dy * t;
  const ddx = p.x - projX;
  const ddy = p.y - projY;
  return { distanceSq: ddx * ddx + ddy * ddy, t };
}

/**
 * 点pから線分abへの最短距離と、その最近傍点の線分パラメータtを返す。
 * a===b（縮退線分）の場合はaへの距離、t=0を返す。
 */
export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): { distance: number; t: number } {
  const { distanceSq, t } = projectPointOnSegment(p, a, b);
  return { distance: Math.sqrt(distanceSq), t };
}

/**
 * ptに最も近いエッジを1つ選ぶ（最短距離がtolerance以下のもののみ対象）。
 * 無ければnull。距離が同じタイはedges配列で先に登場した方を採用する
 * （hitTestNodeと同じ、決定的な安定選択のため）。
 *
 * 全エッジ×全セグメントを走査するが、エッジごとにAABB（tolerance分膨張）で
 * 早期棄却する。走査中の距離比較は二乗のまま行い、最良候補が更新された時点でのみ
 * sqrtを計算する。
 */
export function hitTestEdge(
  edges: readonly EdgePath[],
  pt: Pt,
  tolerance: number,
): EdgeHit | null {
  let best: EdgeHit | null = null;
  let bestDistanceSq = Infinity;

  for (const edge of edges) {
    const points = edge.points;
    if (points.length === 0) continue;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (
      pt.x < minX - tolerance ||
      pt.x > maxX + tolerance ||
      pt.y < minY - tolerance ||
      pt.y > maxY + tolerance
    ) {
      continue;
    }

    if (points.length === 1) {
      // 1点に縮退したエッジ（頂点1個のみ）: その点への距離、弧長は常に0
      const dx = pt.x - points[0]!.x;
      const dy = pt.y - points[0]!.y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq;
        best = { edge, distance: Math.sqrt(distanceSq), arcLength: 0 };
      }
      continue;
    }

    // ホバー毎に呼ばれるため、累積長テーブル（points.length長の配列）は確保せず、
    // セグメント走査ループ内で弧長を逐次加算する（buildCumulativeLengthsと同じ計算式、挙動不変）。
    let arcSoFar = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const { distanceSq, t } = projectPointOnSegment(pt, a, b);
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq;
        best = { edge, distance: Math.sqrt(distanceSq), arcLength: arcSoFar + t * segLen };
      }
      arcSoFar += segLen;
    }
  }

  if (best === null || best.distance > tolerance) return null;
  return best;
}
