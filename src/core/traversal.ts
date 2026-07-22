// 巡回計画の構築（DESIGN.md §6.2 / §7④ / §11）。DOM非依存の純粋関数。
//
// アルゴリズム:
//   1. source/targetが揃っているエッジで有向グラフを構築（隣接リストは
//      入力edges配列の出現順=XML出現順を保持する）
//   2. Union-Findで弱連結成分に分割
//   3. 成分ごとに入次数0ノードを探す。複数あれば読み順（y→x）でソートし先頭を採用。
//      入次数0ノードが無い（純サイクル成分）場合は成分内の全ノードを読み順ソートし
//      先頭（＝左上に最も近いノード）を起点に採用する
//   4. 起点からエッジ訪問済み管理のDFSでpreorder列挙（ノードは何度でも再訪可）
//   5. 万一DFSで踏み残したエッジがあれば、そのsourceから追加DFSで拾う安全網を敷く
//      （成分内に複数の入次数0候補があるケースでの取りこぼし防止）
//   6. source/target欠落の浮遊エッジは独立成分として末尾に追加（XML出現順）

import type { BranchPoint, EdgePath, EdgeRouteStatus, Pt, RouteState, TourPlan } from './types.ts';

class UnionFind {
  private readonly parent = new Map<string, string>();

  private ensure(x: string): void {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }

  find(x: string): string {
    this.ensure(x);
    let root = x;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    // path compression
    let cur = x;
    while (this.parent.get(cur) !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** 読み順（y昇順→x昇順→id昇順）で先頭のノードを返す */
function pickReadingOrderFirst(candidates: readonly string[], position: Map<string, Pt>): string {
  const sorted = [...candidates].sort((a, b) => {
    const pa = position.get(a) ?? { x: 0, y: 0 };
    const pb = position.get(b) ?? { x: 0, y: 0 };
    if (pa.y !== pb.y) return pa.y - pb.y;
    if (pa.x !== pb.x) return pa.x - pb.x;
    // レビュー指摘: localeCompareは実行環境のロケール/ICU実装に依存し非決定になりうるため、
    // コードポイント順の固定比較にする（環境非依存の決定性を保証する）。
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return sorted[0]!;
}

export function computeTourPlan(edges: readonly EdgePath[]): TourPlan {
  const validEdges = edges.filter((e) => e.sourceId != null && e.targetId != null);
  const floatingEdges = edges.filter((e) => e.sourceId == null || e.targetId == null);

  // 隣接リスト（ノード -> 出ていくエッジ。入力の出現順を保持）
  const adjacency = new Map<string, EdgePath[]>();
  for (const e of validEdges) {
    const list = adjacency.get(e.sourceId!);
    if (list) {
      list.push(e);
    } else {
      adjacency.set(e.sourceId!, [e]);
    }
  }

  // ノードのおおよその位置（読み順ソートのタイブレーク用）。
  // 出ていくエッジの始点／入ってくるエッジの終点の折れ線端点で近似する。
  const nodePosition = new Map<string, Pt>();
  for (const e of validEdges) {
    if (e.points.length === 0) continue;
    if (!nodePosition.has(e.sourceId!)) nodePosition.set(e.sourceId!, e.points[0]!);
    if (!nodePosition.has(e.targetId!)) nodePosition.set(e.targetId!, e.points[e.points.length - 1]!);
  }

  // 弱連結成分の分割（Union-Find）。成分はXML出現順で最初に登場した順に処理する。
  const uf = new UnionFind();
  for (const e of validEdges) {
    uf.union(e.sourceId!, e.targetId!);
  }

  const componentOrder: string[] = [];
  const componentNodes = new Map<string, Set<string>>();
  for (const e of validEdges) {
    for (const nodeId of [e.sourceId!, e.targetId!]) {
      const root = uf.find(nodeId);
      let set = componentNodes.get(root);
      if (!set) {
        set = new Set();
        componentNodes.set(root, set);
        componentOrder.push(root);
      }
      set.add(nodeId);
    }
  }

  const edgeOrder: string[] = [];
  const visitedEdges = new Set<string>();

  function dfs(nodeId: string): void {
    const outs = adjacency.get(nodeId);
    if (!outs) return;
    for (const edge of outs) {
      if (visitedEdges.has(edge.id)) continue;
      visitedEdges.add(edge.id);
      edgeOrder.push(edge.id);
      dfs(edge.targetId!);
    }
  }

  for (const root of componentOrder) {
    const nodes = Array.from(componentNodes.get(root)!);
    const nodeSet = componentNodes.get(root)!;

    const indegree = new Map<string, number>();
    for (const n of nodes) indegree.set(n, 0);
    for (const e of validEdges) {
      if (nodeSet.has(e.sourceId!)) {
        indegree.set(e.targetId!, (indegree.get(e.targetId!) ?? 0) + 1);
      }
    }

    const zeroIndegree = nodes.filter((n) => (indegree.get(n) ?? 0) === 0);
    // 入次数0ノードが無ければ純サイクル成分 → 全ノードから読み順で選ぶ（左上最近傍ヒューリスティック、DESIGN.md §11）
    const candidates = zeroIndegree.length > 0 ? zeroIndegree : nodes;
    const start = pickReadingOrderFirst(candidates, nodePosition);
    dfs(start);

    // 安全網: 入次数0候補が複数あり単一始点DFSで踏み残したエッジがあれば、
    // そのsourceから追加DFSして必ず全エッジを網羅する。
    for (const n of nodes) {
      const outs = adjacency.get(n);
      if (outs?.some((edge) => !visitedEdges.has(edge.id))) {
        dfs(n);
      }
    }
  }

  // 浮遊エッジ（source/target欠落）は除外せず独立成分として末尾に追加（DESIGN.md §11）
  for (const e of floatingEdges) {
    edgeOrder.push(e.id);
  }

  return { version: 1, edgeOrder };
}

// --- 経路編集（round2 機能B+C → round3 lanes.tsの内部部品として存続）--------------
// resolveRouteState()は「有効エッジ集合の決定」を1つのパイプラインで行う:
//   1. 除外集合の決定（disabled > branch選択で選ばれなかった枝。ただし浮遊エッジはdisabledのみ対象）
//   2. エントリノードの決定（除外前の元グラフ基準。※除外後のグラフで入次数0を取ると
//      「除外で孤児になった下流枝」が新たな起点として復活してしまうため、必ず元グラフで
//      決めるのが本設計の肝）
//   3. 到達可能性の刈り込み（エントリノード集合から非除外エッジのみを辿るBFS）
//   4. 浮遊エッジは到達可能性の対象外（disabled指定のみ有効。それ以外は常にactive）
//   5. activeEdgesは入力edges配列の順序を保持して返す（決定性）
// round3: RouteConfig全体を受ける形は廃止し、disabledEdgeIds/branchChoicesを直接引数に
// 取る汎用関数に変更（RouteConfig自体はlanes.ts管轄のLaneDef群を持つv2へ全面改訂されたため）。
// EdgeRouteStatusは'active'|'disabled'に縮退（旧branch-blocked/unreachableは呼び出し側の
// 視点からは区別不要になったため統合。§round3計画 データモデル節を参照）。
// src/core/lanes.tsが、交互分岐のバリアントごとの走行エッジ集合を求める内部部品として
// 本関数を再利用する（branchChoicesはそのバリアントで選んだ枝を表す一時的なnodeId→edgeId）。
// computeTourPlan/buildTimelineは無変更。呼び出し側がresolveRouteStateで刈り込んだ
// activeEdgesを渡すだけでよい（UnionFind/pickReadingOrderFirstを再利用するためこのファイルに置く）。

/**
 * 分岐点（出次数2以上のノード）を、sourceの初出順（edges配列順）で列挙する（機能B）。
 * outgoingEdgeIdsもedges配列順。source/targetが揃っている「有効エッジ」のみを対象にする。
 */
export function findBranchPoints(edges: readonly EdgePath[]): BranchPoint[] {
  const validEdges = edges.filter((e) => e.sourceId != null && e.targetId != null);
  const order: string[] = [];
  const outgoing = new Map<string, string[]>();
  for (const e of validEdges) {
    const sourceId = e.sourceId!;
    let list = outgoing.get(sourceId);
    if (!list) {
      list = [];
      outgoing.set(sourceId, list);
      order.push(sourceId);
    }
    list.push(e.id);
  }
  const branchPoints: BranchPoint[] = [];
  for (const nodeId of order) {
    const outgoingEdgeIds = outgoing.get(nodeId)!;
    if (outgoingEdgeIds.length >= 2) {
      branchPoints.push({ nodeId, outgoingEdgeIds });
    }
  }
  return branchPoints;
}

/**
 * 通行禁止(disabledEdgeIds)＋分岐選択(branchChoices)を解決し、走行対象エッジ集合と
 * エッジごとの状態(active/disabled)を返す。純粋関数・決定的（同じ引数なら常に同じ結果）。
 * branchChoices: nodeId → 通すedgeId。キー無し = 'all'（そのノードの全枝を通す）。
 */
export function resolveRouteState(
  edges: readonly EdgePath[],
  disabledEdgeIds: ReadonlySet<string>,
  branchChoices: ReadonlyMap<string, string>,
): RouteState {
  const validEdges = edges.filter((e) => e.sourceId != null && e.targetId != null);
  const floatingEdges = edges.filter((e) => e.sourceId == null || e.targetId == null);

  const status = new Map<string, EdgeRouteStatus>();

  // 各ノードの有効な出エッジid集合（分岐選択の妥当性判定に使う）。
  const outgoingByNode = new Map<string, Set<string>>();
  for (const e of validEdges) {
    let set = outgoingByNode.get(e.sourceId!);
    if (!set) {
      set = new Set();
      outgoingByNode.set(e.sourceId!, set);
    }
    set.add(e.id);
  }

  // 1. 除外集合の決定（disabled > 分岐で選ばれなかった枝）。validEdgesのみ対象
  //    （浮遊エッジは手順4で別扱いにする）。
  //    分岐選択が「そのノードに存在しない出エッジid」を指す場合（旧ファイルの陳腐化した
  //    id参照など）は選択そのものを無効扱いにし、全枝activeへフォールバックする
  //    （＝'all'と同義。黙って全遮断してしまわない）。
  for (const e of validEdges) {
    if (disabledEdgeIds.has(e.id)) {
      status.set(e.id, 'disabled');
      continue;
    }
    const choice = branchChoices.get(e.sourceId!);
    const choiceIsValid = choice != null && (outgoingByNode.get(e.sourceId!)?.has(choice) ?? false);
    if (choiceIsValid && choice !== e.id) {
      status.set(e.id, 'disabled');
    }
  }

  // 2. エントリノードの決定（除外前の元グラフ基準。computeTourPlanと同じ弱連結成分分割・
  //    入次数0判定ロジックを再利用するが、成分ごとに「入次数0の全ノード」を採用する
  //    （computeTourPlanは読み順先頭の1ノードのみを起点にするのに対し、こちらは
  //    全ての入次数0ノードから到達可能性を判定する必要があるため）。
  const nodePosition = new Map<string, Pt>();
  for (const e of validEdges) {
    if (e.points.length === 0) continue;
    if (!nodePosition.has(e.sourceId!)) nodePosition.set(e.sourceId!, e.points[0]!);
    if (!nodePosition.has(e.targetId!)) nodePosition.set(e.targetId!, e.points[e.points.length - 1]!);
  }

  const uf = new UnionFind();
  for (const e of validEdges) uf.union(e.sourceId!, e.targetId!);

  const componentOrder: string[] = [];
  const componentNodes = new Map<string, Set<string>>();
  for (const e of validEdges) {
    for (const nodeId of [e.sourceId!, e.targetId!]) {
      const root = uf.find(nodeId);
      let set = componentNodes.get(root);
      if (!set) {
        set = new Set();
        componentNodes.set(root, set);
        componentOrder.push(root);
      }
      set.add(nodeId);
    }
  }

  const entryNodes = new Set<string>();
  for (const root of componentOrder) {
    const nodes = Array.from(componentNodes.get(root)!);
    const nodeSet = componentNodes.get(root)!;

    const indegree = new Map<string, number>();
    for (const n of nodes) indegree.set(n, 0);
    for (const e of validEdges) {
      if (nodeSet.has(e.sourceId!)) {
        indegree.set(e.targetId!, (indegree.get(e.targetId!) ?? 0) + 1);
      }
    }

    const zeroIndegree = nodes.filter((n) => (indegree.get(n) ?? 0) === 0);
    if (zeroIndegree.length > 0) {
      for (const n of zeroIndegree) entryNodes.add(n);
    } else {
      // 純サイクル成分: 全ノードから読み順で選ぶ（左上最近傍ヒューリスティック。computeTourPlanと同じ）
      entryNodes.add(pickReadingOrderFirst(nodes, nodePosition));
    }
  }

  // 3. 到達可能性の刈り込み: 非除外エッジのみの隣接リストでエントリノード集合からBFS
  const nonExcludedAdjacency = new Map<string, EdgePath[]>();
  for (const e of validEdges) {
    if (status.has(e.id)) continue; // disabled（分岐で選ばれなかった枝含む）は辿らない
    const list = nonExcludedAdjacency.get(e.sourceId!);
    if (list) list.push(e);
    else nonExcludedAdjacency.set(e.sourceId!, [e]);
  }

  const reachableEdgeIds = new Set<string>();
  const visitedNodes = new Set<string>(entryNodes);
  const queue: string[] = Array.from(entryNodes);
  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    const outs = nonExcludedAdjacency.get(nodeId);
    if (!outs) continue;
    for (const e of outs) {
      reachableEdgeIds.add(e.id);
      const targetId = e.targetId!;
      if (!visitedNodes.has(targetId)) {
        visitedNodes.add(targetId);
        queue.push(targetId);
      }
    }
  }

  for (const e of validEdges) {
    if (status.has(e.id)) continue;
    // round3: 旧'unreachable'は'disabled'に統合（呼び出し側からは区別不要。§round3計画参照）
    status.set(e.id, reachableEdgeIds.has(e.id) ? 'active' : 'disabled');
  }

  // 4. 浮遊エッジ（source/target欠落）は到達可能性の対象外。disabled指定のみ有効
  for (const e of floatingEdges) {
    status.set(e.id, disabledEdgeIds.has(e.id) ? 'disabled' : 'active');
  }

  // 5. 入力edges配列の順序を保持して返す（決定性）
  const activeEdges = edges.filter((e) => status.get(e.id) === 'active');

  return { activeEdges, status };
}
