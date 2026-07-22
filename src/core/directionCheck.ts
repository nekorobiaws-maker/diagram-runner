// エッジの方向検証（DESIGN.md §7③ / §11 / §12）。DOM非依存の純粋関数。
//
// GraphViewerAdapterが抽出したabsolutePoints点列が、実際にはtarget→sourceの
// 逆順になっているケース（draw.io上で矢印を手動反転した等）を検出し、
// source→target方向になるよう点列を反転する。
//
// 元々はGraphViewerAdapter.ts内にインライン実装されていたが、DOM/mxGraphに
// 依存しない純粋な幾何計算のためcore層に切り出した（Vitestで直接テストできるようにする。
// DESIGN.md §12「方向検証: 点列を人工的に反転したフィクスチャでreversed=trueが立つこと」）。

import type { Pt } from './types.ts';

export interface DirectionCheckResult {
  points: Pt[];
  reversed: boolean;
}

function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * points[0]がsource中心よりtarget中心に近ければ、点列がtarget→source方向に
 * 逆転しているとみなし、反転してreversed=trueを返す。
 * points/sourceCenter/targetCenterは同一座標系（view座標のまま渡してよい）であること。
 */
export function normalizeEdgeDirection(
  points: readonly Pt[],
  sourceCenter: Pt,
  targetCenter: Pt,
): DirectionCheckResult {
  if (points.length === 0) return { points: [], reversed: false };
  const first = points[0]!;
  if (distance(first, targetCenter) < distance(first, sourceCenter)) {
    return { points: [...points].reverse(), reversed: true };
  }
  return { points: [...points], reversed: false };
}
