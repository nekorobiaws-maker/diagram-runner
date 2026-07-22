// 範囲選択（マーキー選択、round12）の幾何判定。DOM非依存の純粋関数。
//
// main.tsのマーキードラッグは screenToModel でモデル座標へ変換した矩形をここへ渡す
// （handleStageClickがscreenToModelでクリック点をモデル座標化する流儀と同じ。r12-explore-pointer.md参照）。
//
// 交差判定式:「①いずれかの頂点が矩形内（点包含、境界含む）」or
// 「②いずれかのlegが矩形4辺のいずれかとsegmentIntersection（crossings.ts）で交差」。
// ①が完全包含ケース、②が貫通ケース（全頂点が矩形外でも折れ線が矩形を横切る場合）を拾う。
//
// 既知の縮退（仕様として明記・許容する。round12計画書リスク7）: legが矩形の辺の
// 延長線上に完全に共線で重なり、かつlegの両端点が矩形外（矩形をまたいで両側にはみ出す）
// というケースは、通常サイズの矩形では実は隣接辺との交点（矩形の頂点そのもの）を経由して
// 検出される（頂点は隣接2辺の境界包含的パラメータ0/1として拾われるため）。ただし矩形が
// 幅0または高さ0に縮退している場合（ドラッグ距離がゼロに近い等）は、その縮退した辺どうしが
// 互いに平行/縮退でsegmentIntersectionが常にnullを返すため、共線に重なるlegを検出できない
// （幅0かつ高さ0＝点に縮退した矩形をlegが素通りする場合も同じ原理で非検出になる。
// tests/core/rectSelect.test.ts で仕様として固定する）。
import { segmentIntersection } from './crossings.ts';
import type { EdgePath, Pt } from './types.ts';

export interface SelectRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** ドラッグ2隅から正規化矩形（width/height>=0）を作る */
export function normalizeRect(a: Pt, b: Pt): SelectRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** 点の矩形包含（境界含む） */
export function rectContainsPoint(rect: SelectRect, p: Pt): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
}

/** 矩形の4隅を左上→右上→右下→左下の順で返す（rectEdges内部用） */
function rectCorners(rect: SelectRect): [Pt, Pt, Pt, Pt] {
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  return [
    { x: rect.x, y: rect.y },
    { x: x2, y: rect.y },
    { x: x2, y: y2 },
    { x: rect.x, y: y2 },
  ];
}

/**
 * ①いずれかの頂点が矩形内 or ②いずれかのlegが矩形4辺のいずれかとsegmentIntersectionで交差。
 * 1点に縮退したポリライン（points.length===1）は点包含のみで判定する。空pointsは常にfalse。
 */
export function polylineIntersectsRect(points: readonly Pt[], rect: SelectRect): boolean {
  if (points.length === 0) return false;
  if (points.length === 1) return rectContainsPoint(rect, points[0]!);

  for (const p of points) {
    if (rectContainsPoint(rect, p)) return true;
  }

  const corners = rectCorners(rect);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    for (let j = 0; j < 4; j++) {
      const c1 = corners[j]!;
      const c2 = corners[(j + 1) % 4]!;
      if (segmentIntersection(a, b, c1, c2)) return true;
    }
  }

  return false;
}

/**
 * 交差するエッジidをedges引数順で返す。エッジAABB×矩形のAABBで早期棄却する
 * （edgeHitTest.ts:70-89と同じパターン）。
 */
export function edgesIntersectingRect(edges: readonly EdgePath[], rect: SelectRect): string[] {
  const result: string[] = [];
  const rectMinX = rect.x;
  const rectMinY = rect.y;
  const rectMaxX = rect.x + rect.width;
  const rectMaxY = rect.y + rect.height;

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
    if (maxX < rectMinX || minX > rectMaxX || maxY < rectMinY || minY > rectMaxY) continue;

    if (polylineIntersectsRect(points, rect)) result.push(edge.id);
  }

  return result;
}
