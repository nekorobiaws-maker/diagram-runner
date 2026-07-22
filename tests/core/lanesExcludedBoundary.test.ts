// ノード除外（round4 機能A）の境界ケース網羅（yui追補・復元）。
// - 除外とdisabledの独立性（除外中にdisabledを触っても復帰後に正しく反映される）
// - 除外ノードが交互分岐ノードのとき、degree縮退で交互スイッチが消滅する（variantCount=1）
// - レーン内全エッジが除外ノードに接する場合の空Timeline
// - 自己ループ（source===target）のノード除外
// - 存在しないノードid（陳腐化id）の無視
//
// lanesExcluded.test.ts（基本挙動）と重複しない境界だけをここに置く。

import { describe, expect, it } from 'vitest';
import {
  buildLaneRuntimes,
  defaultRouteConfig,
  edgeTouchesExcludedNode,
  setEdgeDisabled,
  setNodeExcluded,
} from '../../src/core/lanes.ts';
import type { BranchMode, EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)),
    0,
  );
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
const eCD = mk('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
const chain = [eAB, eBC, eCD];

describe('ノード除外×手動disabledの独立性', () => {
  it('除外中に接続エッジのdisabledをONにすると、復帰後もそのエッジは手動disabledとして残る', () => {
    const base = defaultRouteConfig(chain);
    // Bを除外（eAB=target B, eBC=source B が実効通行禁止）
    const excluded = setNodeExcluded(base, 'B', true);
    // 除外中に、除外とは無関係なeCDを手動disabledにする
    const withDisabled = setEdgeDisabled(excluded, 'eCD', true);
    // Bを復帰
    const restored = setNodeExcluded(withDisabled, 'B', false);

    expect(restored.disabledEdgeIds.has('eCD')).toBe(true);
    const rt = buildLaneRuntimes(chain, restored);
    // eAB/eBCは除外解除で復帰、eCDは手動disabledのまま候補外
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eAB', 'eBC']);
  });

  it('除外→復帰を2往復しても、無関係エッジのdisabledは保持される（冪等・独立）', () => {
    // 最初からeABを手動disabledにしておく
    const base = setEdgeDisabled(defaultRouteConfig(chain), 'eAB', true);
    let cfg: RouteConfig = base;
    for (let i = 0; i < 2; i++) {
      cfg = setNodeExcluded(cfg, 'B', true);
      cfg = setNodeExcluded(cfg, 'B', false);
    }
    expect(cfg.disabledEdgeIds.has('eAB')).toBe(true);
    expect(cfg.excludedNodeIds.has('B')).toBe(false);
    const rt = buildLaneRuntimes(chain, cfg);
    // eABは手動disabledのまま、eBC/eCDは通常どおり候補
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eBC', 'eCD']);
  });
});

describe('除外ノードが交互分岐ノードのとき（degree縮退でスイッチ消滅）', () => {
  it('交互分岐ノード自身を除外すると出枝が全消滅し、交互スイッチが消える（variantCount=1）', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 100, y: 80 }]);
    const eXY = mk('eXY', 'X', 'Y', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eH1, eH2, eXY];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([['H', 'alternate']]),
      excludedNodeIds: new Set(['H']),
    };
    const rt = buildLaneRuntimes(edges, config);
    // Hに接する出枝eH1/eH2は消え、Hに接しないeXYだけが残る
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eXY']);
    // 交互ノードHの枝がレーンから消えたので交互は実質無効化＝variantCount=1
    expect(rt[0]!.variantCount).toBe(1);
  });

  it('交互の片枝先ノードを除外してdegreeが1に縮退すると、交互が実質無効化されV=1', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 100, y: 80 }]);
    const edges = [eH1, eH2];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([['H', 'alternate']]),
      excludedNodeIds: new Set(['Z']), // eH2(target Z)が実効通行禁止
    };
    const rt = buildLaneRuntimes(edges, config);
    // Hの出次数が2→1に縮退し、交互グループ条件(>=2)を満たさなくなる
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eH1']);
    expect(rt[0]!.variantCount).toBe(1);
  });
});

describe('レーン内全エッジ除外→空Timeline', () => {
  it('ハブノードBを除外すると、Bに接する全エッジが消えcandidateEdges空・空Timelineになる', () => {
    // A→B, B→C, B→D はいずれもBに接する。Bを除外すれば全滅する。
    const eAB2 = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC2 = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eBD2 = mk('eBD', 'B', 'D', [{ x: 100, y: 0 }, { x: 200, y: 80 }]);
    const edges = [eAB2, eBC2, eBD2];
    const config: RouteConfig = { ...defaultRouteConfig(edges), excludedNodeIds: new Set(['B']) };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.candidateEdges).toEqual([]);
    expect(rt[0]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
  });
});

describe('自己ループ・陳腐化idの境界', () => {
  it('自己ループ（source===target）のノードを除外すると、その自己ループエッジが候補から消える', () => {
    const eSS = mk('eSS', 'S', 'S', [{ x: 0, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 0 }]);
    const eAB2 = mk('eAB', 'A', 'B', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const edges = [eAB2, eSS];
    // 自己ループはsource/targetともSなので、S除外で必ず対象になる
    expect(edgeTouchesExcludedNode(eSS, new Set(['S']))).toBe(true);
    const config: RouteConfig = { ...defaultRouteConfig(edges), excludedNodeIds: new Set(['S']) };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eAB']);
  });

  it('存在しないノードidをexcludedNodeIdsに入れても無視される（陳腐化id・他エッジは不変）', () => {
    const base = defaultRouteConfig(chain);
    const withGhost: RouteConfig = { ...base, excludedNodeIds: new Set(['GHOST_NODE']) };
    const rt = buildLaneRuntimes(chain, withGhost);
    // どのエッジもGHOST_NODEに接しないため、除外なしと完全一致
    const rtBase = buildLaneRuntimes(chain, base);
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eAB', 'eBC', 'eCD']);
    expect(rt[0]!.timelines[0]).toEqual(rtBase[0]!.timelines[0]);
  });
});
