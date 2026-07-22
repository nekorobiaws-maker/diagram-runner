// ノード除外（round4 機能A）のVitestテスト。
// excludedNodeIdsはdisabledEdgeIdsとは独立した集合として保持され、
// 復帰時に手動チェック状態を破壊しないことを固定する。

import { describe, expect, it } from 'vitest';
import {
  buildLaneRuntimes,
  defaultRouteConfig,
  edgeTouchesExcludedNode,
  setBranchMode,
  setEdgeDisabled,
  setNodeExcluded,
} from '../../src/core/lanes.ts';
import type { EdgePath } from '../../src/core/types.ts';

function makeEdge(
  id: string,
  sourceId: string | null,
  targetId: string | null,
  points: { x: number; y: number }[],
): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
const eCD = makeEdge('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
const chain = [eAB, eBC, eCD];

describe('setNodeExcluded', () => {
  it('純粋操作: 除外の追加・解除ができ、元のconfigは変更されない', () => {
    const config = defaultRouteConfig(chain);
    const excluded = setNodeExcluded(config, 'B', true);
    expect(excluded.excludedNodeIds.has('B')).toBe(true);
    expect(config.excludedNodeIds.has('B')).toBe(false); // 元は不変

    const restored = setNodeExcluded(excluded, 'B', false);
    expect(restored.excludedNodeIds.has('B')).toBe(false);
  });

  it('レーン所属・disabledEdgeIds等の他フィールドは触らない', () => {
    const config = defaultRouteConfig(chain);
    const next = setNodeExcluded(config, 'B', true);
    expect(next.lanes).toEqual(config.lanes);
    expect(next.disabledEdgeIds).toEqual(config.disabledEdgeIds);
  });
});

describe('edgeTouchesExcludedNode', () => {
  it('source側が除外ノードならtrue', () => {
    expect(edgeTouchesExcludedNode(eAB, new Set(['A']))).toBe(true);
  });

  it('target側が除外ノードならtrue', () => {
    expect(edgeTouchesExcludedNode(eAB, new Set(['B']))).toBe(true);
  });

  it('どちらでもなければfalse', () => {
    expect(edgeTouchesExcludedNode(eAB, new Set(['C', 'D']))).toBe(false);
  });

  it('浮遊エッジ（source/target無し）は常にfalse', () => {
    const floating = makeEdge('eFloat', null, null, [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    expect(edgeTouchesExcludedNode(floating, new Set(['A', 'B']))).toBe(false);
  });

  it('自己ループエッジ（source===target）は、そのノードを除外するとtrue', () => {
    const selfLoop = makeEdge('eLoop', 'S', 'S', [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
    expect(edgeTouchesExcludedNode(selfLoop, new Set(['S']))).toBe(true);
    expect(edgeTouchesExcludedNode(selfLoop, new Set(['T']))).toBe(false);
  });
});

describe('buildLaneRuntimes: ノード除外の反映', () => {
  it('除外ノードに接続するエッジはcandidateEdges/numberingから消える', () => {
    const config = { ...defaultRouteConfig(chain), excludedNodeIds: new Set(['B']) };
    const rt = buildLaneRuntimes(chain, config);
    // eAB(target=B)・eBC(source=B)はどちらも除外され、eCDのみ残る
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eCD']);
    expect(rt[0]!.numbering.has('eAB')).toBe(false);
    expect(rt[0]!.numbering.has('eBC')).toBe(false);
    expect(rt[0]!.numbering.get('eCD')).toBe(1);
  });

  it('復帰時（除外解除）に、除外前から手動で外していたエッジのdisabled状態がそのまま保持される', () => {
    // eABを手動でdisabledにしてから、Bを除外→復帰
    const base = setEdgeDisabled(defaultRouteConfig(chain), 'eAB', true);
    const excluded = setNodeExcluded(base, 'B', true);
    const rtExcluded = buildLaneRuntimes(chain, excluded);
    // 除外中はeAB/eBCどちらも候補から消える
    expect(rtExcluded[0]!.candidateEdges.map((e) => e.id)).toEqual(['eCD']);

    const restored = setNodeExcluded(excluded, 'B', false);
    // disabledEdgeIdsは除外操作の影響を一切受けず、eABのdisabledがそのまま残る
    expect(restored.disabledEdgeIds.has('eAB')).toBe(true);
    const rtRestored = buildLaneRuntimes(chain, restored);
    // eABは手動disabledのままなので候補外、eBCは除外解除で復帰
    expect(rtRestored[0]!.candidateEdges.map((e) => e.id)).toEqual(['eBC', 'eCD']);
  });

  it('全エッジのノードを除外するとtimelineが空になる', () => {
    const config = { ...defaultRouteConfig(chain), excludedNodeIds: new Set(['A', 'B', 'C', 'D']) };
    const rt = buildLaneRuntimes(chain, config);
    expect(rt[0]!.candidateEdges).toEqual([]);
    expect(rt[0]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
  });

  it('自己ループエッジのノードを除外すると、そのループエッジが候補から消える', () => {
    const eAS = makeEdge('eAS', 'A', 'S', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eLoop = makeEdge('eLoop', 'S', 'S', [{ x: 100, y: 0 }, { x: 120, y: 20 }, { x: 100, y: 0 }]);
    const edges = [eAS, eLoop];
    const config = { ...defaultRouteConfig(edges), excludedNodeIds: new Set(['S']) };
    const rt = buildLaneRuntimes(edges, config);
    // Sに接続するeAS（target=S）とeLoop（source=target=S）が両方消え、候補は空
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual([]);
  });

  describe('除外ノードが交互分岐ノードの枝を巻き込む場合（バリアント縮退）', () => {
    // A→H、H→X1(eH1)、H→X2(eH2)。Hを交互分岐にするとV=2
    const eAH = makeEdge('eAH', 'A', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 50, y: 0 }, { x: 100, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 50, y: 0 }, { x: 100, y: 50 }]);
    const branchEdges = [eAH, eH1, eH2];

    it('分岐先ノードX2を除外するとHの出次数が1になり、バリアントがV=1へ縮退する', () => {
      const base = setBranchMode(defaultRouteConfig(branchEdges), 'H', 'alternate');
      expect(buildLaneRuntimes(branchEdges, base)[0]!.variantCount).toBe(2); // 縮退前はV=2

      const excluded = setNodeExcluded(base, 'X2', true);
      const rt = buildLaneRuntimes(branchEdges, excluded);
      // eH2（target=X2）が消え、Hの候補出次数は1本 → 交互グループ不成立 → V=1
      expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eAH', 'eH1']);
      expect(rt[0]!.variantCount).toBe(1);
    });

    it('交互分岐ノードH自身を除外すると全枝(eH1/eH2)と流入(eAH)が消え、V=1・候補空になる', () => {
      const base = setBranchMode(defaultRouteConfig(branchEdges), 'H', 'alternate');
      const rt = buildLaneRuntimes(branchEdges, setNodeExcluded(base, 'H', true));
      expect(rt[0]!.candidateEdges).toEqual([]);
      expect(rt[0]!.variantCount).toBe(1);
      expect(rt[0]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
    });

    it('復帰でX2除外を解除するとV=2へ戻る（交互設定branchModesは除外操作で破壊されない）', () => {
      const base = setBranchMode(defaultRouteConfig(branchEdges), 'H', 'alternate');
      const excluded = setNodeExcluded(base, 'X2', true);
      const restored = setNodeExcluded(excluded, 'X2', false);
      expect(restored.branchModes.get('H')).toBe('alternate');
      expect(buildLaneRuntimes(branchEdges, restored)[0]!.variantCount).toBe(2);
    });
  });
});
