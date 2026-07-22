// ノードのクリックヒット判定（round4 機能A）。DOM非依存の純粋関数。
//
// キャンバス上のクリック座標（モデル座標に変換済み）から、その点を含むノード矩形を
// 面積最小優先で1つ選ぶ。コンテナ/グループの入れ子で最も内側の子図形を優先的に拾うための方針。

import type { NodeGeometry, Pt } from './types.ts';

/** ptが矩形g（辺上含む）に含まれるか */
function containsPoint(g: NodeGeometry, pt: Pt): boolean {
  return pt.x >= g.x && pt.x <= g.x + g.width && pt.y >= g.y && pt.y <= g.y + g.height;
}

/**
 * ptを含む矩形のうち面積最小のものを返す（コンテナ/グループの入れ子で最も内側を拾う）。
 * 無ければnull。境界（辺上）はヒットに含む。同面積のタイはnodes配列で先に登場した方を採用する
 * （決定的な安定選択のため、後続の同面積候補では上書きしない）。
 */
export function hitTestNode(nodes: readonly NodeGeometry[], pt: Pt): NodeGeometry | null {
  let best: NodeGeometry | null = null;
  let bestArea = Infinity;
  for (const g of nodes) {
    if (!containsPoint(g, pt)) continue;
    const area = g.width * g.height;
    if (area < bestArea) {
      best = g;
      bestArea = area;
    }
  }
  return best;
}
