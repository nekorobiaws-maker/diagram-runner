import { describe, expect, it } from 'vitest';
import { computeTourPlan } from '../../src/core/traversal.ts';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { findBranchPoints, resolveRouteState } from '../../src/core/traversal.ts';
import type { EdgePath, Pt } from '../../src/core/types.ts';

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: Pt[], label = ''): EdgePath {
  const length =
    points.length >= 2
      ? points.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)), 0)
      : 0;
  return { id, label, points, length, sourceId, targetId, reversed: false };
}

const NO_DISABLED = new Set<string>();
const NO_BRANCH = new Map<string, string>();

describe('resolveRouteState（round3: disabledEdgeIds/branchChoicesを直接引数に取る）', () => {
  it('1. 除外エッジがactiveEdgesから消え、status=disabledになる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const { activeEdges, status } = resolveRouteState([eAB], new Set(['eAB']), NO_BRANCH);
    expect(activeEdges).toEqual([]);
    expect(status.get('eAB')).toBe('disabled');
  });

  it('2. A→B→CでA→Bを除外するとB→Cが下流自動スキップでdisabledになる（旧unreachableは統合済み）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const { activeEdges, status } = resolveRouteState([eAB, eBC], new Set(['eAB']), NO_BRANCH);
    expect(activeEdges).toEqual([]);
    expect(status.get('eAB')).toBe('disabled');
    expect(status.get('eBC')).toBe('disabled');
  });

  it('3. 分岐 IGW→{A枝,C枝} でA枝を選択するとC枝がdisabled、C配下もdisabledになる（旧branch-blocked/unreachableは統合済み）', () => {
    const eToA = makeEdge('eToA', 'IGW', 'ALB-A', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eToC = makeEdge('eToC', 'IGW', 'ALB-C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const eAppA = makeEdge('eAppA', 'ALB-A', 'App-A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eAppC = makeEdge('eAppC', 'ALB-C', 'App-C', [{ x: 0, y: 100 }, { x: 0, y: 200 }]);
    const { activeEdges, status } = resolveRouteState(
      [eToA, eToC, eAppA, eAppC],
      NO_DISABLED,
      new Map([['IGW', 'eToA']]),
    );
    expect(status.get('eToA')).toBe('active');
    expect(status.get('eToC')).toBe('disabled');
    expect(status.get('eAppA')).toBe('active');
    expect(status.get('eAppC')).toBe('disabled');
    expect(activeEdges.map((e) => e.id)).toEqual(['eToA', 'eAppA']);
  });

  it('4. 除外・分岐選択なし（空集合/空マップ）は全枝activeで従来TourPlanと完全一致する（回帰）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eAC = makeEdge('eAC', 'A', 'C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const eBD = makeEdge('eBD', 'B', 'D', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eCD = makeEdge('eCD', 'C', 'D', [{ x: 0, y: 100 }, { x: 200, y: 100 }]);
    const edges = [eAB, eAC, eBD, eCD];
    const { activeEdges, status } = resolveRouteState(edges, NO_DISABLED, NO_BRANCH);
    expect(activeEdges).toEqual(edges);
    for (const e of edges) expect(status.get(e.id)).toBe('active');
    expect(computeTourPlan(activeEdges)).toEqual(computeTourPlan(edges));
  });

  it('5. 選択した枝がdisabledなら両枝とも流れない（disabled優先）', () => {
    const eToA = makeEdge('eToA', 'IGW', 'A', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eToC = makeEdge('eToC', 'IGW', 'C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const { status } = resolveRouteState(
      [eToA, eToC],
      new Set(['eToA']),
      new Map([['IGW', 'eToA']]),
    );
    expect(status.get('eToA')).toBe('disabled');
    expect(status.get('eToC')).toBe('disabled');
  });

  it('6. 純サイクル成分の1エッジ除外は起点から辿れる範囲のみactiveになる', () => {
    // A(0,0) -> B(100,0) -> C(50,100) -> A の3ノードサイクル。indegree0ノードなし。
    // 読み順(y,x)最小のAが起点（traversal.test.tsの純サイクルテストと同じ座標）。
    const eA = makeEdge('eA', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eB = makeEdge('eB', 'B', 'C', [{ x: 100, y: 0 }, { x: 50, y: 100 }]);
    const eC = makeEdge('eC', 'C', 'A', [{ x: 50, y: 100 }, { x: 0, y: 0 }]);
    const { activeEdges, status } = resolveRouteState([eA, eB, eC], new Set(['eB']), NO_BRANCH);
    expect(status.get('eA')).toBe('active');
    expect(status.get('eB')).toBe('disabled');
    expect(status.get('eC')).toBe('disabled');
    expect(activeEdges.map((e) => e.id)).toEqual(['eA']);
  });

  it('7. 浮遊エッジ（source/target欠落）はdisabled指定のみ有効で、それ以外は常にactive', () => {
    const floating = makeEdge('floating1', null, null, [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const activeResult = resolveRouteState([floating], NO_DISABLED, NO_BRANCH);
    expect(activeResult.status.get('floating1')).toBe('active');
    expect(activeResult.activeEdges).toEqual([floating]);

    const disabledResult = resolveRouteState([floating], new Set(['floating1']), NO_BRANCH);
    expect(disabledResult.status.get('floating1')).toBe('disabled');
    expect(disabledResult.activeEdges).toEqual([]);
  });

  it('8. 全除外時はactiveEdges=[]となり、computeTourPlan/buildTimelineが空を返す', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const { activeEdges } = resolveRouteState([eAB, eBC], new Set(['eAB', 'eBC']), NO_BRANCH);
    expect(activeEdges).toEqual([]);
    const tourPlan = computeTourPlan(activeEdges);
    expect(tourPlan.edgeOrder).toEqual([]);
    const timeline = buildTimeline(activeEdges, tourPlan);
    expect(timeline.segments).toEqual([]);
    expect(timeline.totalDuration).toBe(0);
  });

  it('境界: 空グラフ（edges=[]）はactiveEdges=[]・status空を返す', () => {
    const { activeEdges, status } = resolveRouteState([], NO_DISABLED, NO_BRANCH);
    expect(activeEdges).toEqual([]);
    expect(status.size).toBe(0);
  });

  it('境界: エッジ1本のみのグラフは起点A→Bが1本activeになる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const { activeEdges, status } = resolveRouteState([eAB], NO_DISABLED, NO_BRANCH);
    expect(activeEdges.map((e) => e.id)).toEqual(['eAB']);
    expect(status.get('eAB')).toBe('active');
  });

  it('境界: 自己ループエッジ（source===target）はactiveになり、除外できる', () => {
    // A→A の自己ループ。入次数0ノードが無い純サイクル成分として起点Aが選ばれ到達可能。
    const eSelf = makeEdge('eSelf', 'A', 'A', [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
    const active = resolveRouteState([eSelf], NO_DISABLED, NO_BRANCH);
    expect(active.status.get('eSelf')).toBe('active');
    expect(active.activeEdges.map((e) => e.id)).toEqual(['eSelf']);

    const disabled = resolveRouteState([eSelf], new Set(['eSelf']), NO_BRANCH);
    expect(disabled.status.get('eSelf')).toBe('disabled');
    expect(disabled.activeEdges).toEqual([]);
  });

  it('境界: 自己ループ＋外部入力（B→A, A→A）でも両エッジがactiveになる', () => {
    const eBA = makeEdge('eBA', 'B', 'A', [{ x: -100, y: 0 }, { x: 0, y: 0 }]);
    const eSelf = makeEdge('eSelf', 'A', 'A', [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
    const { activeEdges, status } = resolveRouteState([eBA, eSelf], NO_DISABLED, NO_BRANCH);
    expect(status.get('eBA')).toBe('active');
    expect(status.get('eSelf')).toBe('active');
    expect(activeEdges.map((e) => e.id)).toEqual(['eBA', 'eSelf']);
  });

  it('境界: 多重エッジ（同一ノード対A→Bを2本）は両方activeで、入力順を保持する', () => {
    const e1 = makeEdge('e1', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const e2 = makeEdge('e2', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 20 }]);
    const { activeEdges, status } = resolveRouteState([e1, e2], NO_DISABLED, NO_BRANCH);
    expect(status.get('e1')).toBe('active');
    expect(status.get('e2')).toBe('active');
    expect(activeEdges.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('境界: 多重エッジで一方を分岐選択すると、選ばれなかった並行エッジがdisabledになる', () => {
    const e1 = makeEdge('e1', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const e2 = makeEdge('e2', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 20 }]);
    const { status } = resolveRouteState([e1, e2], NO_DISABLED, new Map([['A', 'e1']]));
    expect(status.get('e1')).toBe('active');
    expect(status.get('e2')).toBe('disabled');
  });

  it('境界: 分岐選択が存在しないedgeIdを指す場合は無効扱いで全枝activeにフォールバック（陳腐化id対策）', () => {
    // ノードAは存在するが、選択edgeId 'ghost' はAのどの出エッジでもない。
    // 黙って全枝disabled（下流全滅）にせず、'all'相当（全active）に倒す。
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eAC = makeEdge('eAC', 'A', 'C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const { activeEdges, status } = resolveRouteState(
      [eAB, eAC],
      NO_DISABLED,
      new Map([['A', 'ghost']]),
    );
    expect(status.get('eAB')).toBe('active');
    expect(status.get('eAC')).toBe('active');
    expect(activeEdges.map((e) => e.id)).toEqual(['eAB', 'eAC']);
  });

  it('境界: 存在しないノードidへの分岐選択は完全に無視される（他エッジに影響しない）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eAC = makeEdge('eAC', 'A', 'C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const { status } = resolveRouteState([eAB, eAC], NO_DISABLED, new Map([['ZZZ', 'eAB']]));
    expect(status.get('eAB')).toBe('active');
    expect(status.get('eAC')).toBe('active');
  });

  it('境界: 除外＋分岐選択の複合（3枝でC枝選択・A枝除外）→ A=disabled/B=disabled/C=active', () => {
    const eA = makeEdge('eA', 'H', 'A', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eB = makeEdge('eB', 'H', 'B', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const eC = makeEdge('eC', 'H', 'C', [{ x: 0, y: 0 }, { x: -100, y: 0 }]);
    const eCd = makeEdge('eCd', 'C', 'D', [{ x: -100, y: 0 }, { x: -200, y: 0 }]);
    const { activeEdges, status } = resolveRouteState(
      [eA, eB, eC, eCd],
      new Set(['eA']),
      new Map([['H', 'eC']]),
    );
    expect(status.get('eA')).toBe('disabled');
    expect(status.get('eB')).toBe('disabled');
    expect(status.get('eC')).toBe('active');
    expect(status.get('eCd')).toBe('active');
    expect(activeEdges.map((e) => e.id)).toEqual(['eC', 'eCd']);
  });

  it('入力edges配列の順序を保持する（決定性）', () => {
    const e3 = makeEdge('e3', 'A', 'D', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    const e1 = makeEdge('e1', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const e2 = makeEdge('e2', 'A', 'C', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const { activeEdges } = resolveRouteState([e3, e1, e2], NO_DISABLED, NO_BRANCH);
    expect(activeEdges.map((e) => e.id)).toEqual(['e3', 'e1', 'e2']);
  });
});

describe('findBranchPoints', () => {
  it('9. 出次数2以上のノードのみを、sourceの初出順・edges配列順で列挙する', () => {
    const eA1 = makeEdge('eA1', 'A', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eB1 = makeEdge('eB1', 'B', 'Y', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    const eA2 = makeEdge('eA2', 'A', 'Z', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const eA3 = makeEdge('eA3', 'A', 'W', [{ x: 0, y: 0 }, { x: -100, y: 0 }]);
    // A: 出次数3(分岐点) / B: 出次数1(分岐点でない)
    const branchPoints = findBranchPoints([eA1, eB1, eA2, eA3]);
    expect(branchPoints).toEqual([{ nodeId: 'A', outgoingEdgeIds: ['eA1', 'eA2', 'eA3'] }]);
  });

  it('浮遊エッジ（source/target欠落）は分岐点の対象外', () => {
    const floating = makeEdge('floating1', null, null, [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    expect(findBranchPoints([floating])).toEqual([]);
  });

  it('境界: 空グラフ・エッジ1本のみは分岐点なし', () => {
    expect(findBranchPoints([])).toEqual([]);
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    expect(findBranchPoints([eAB])).toEqual([]);
  });

  it('境界: 多重エッジ（同一ノード対A→Bを2本）は出次数2として分岐点になる', () => {
    const e1 = makeEdge('e1', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const e2 = makeEdge('e2', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 20 }]);
    expect(findBranchPoints([e1, e2])).toEqual([{ nodeId: 'A', outgoingEdgeIds: ['e1', 'e2'] }]);
  });

  it('境界: 自己ループ＋通常出エッジ（A→A, A→B）は出次数2として分岐点になる', () => {
    const eSelf = makeEdge('eSelf', 'A', 'A', [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 0 }]);
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    expect(findBranchPoints([eSelf, eAB])).toEqual([
      { nodeId: 'A', outgoingEdgeIds: ['eSelf', 'eAB'] },
    ]);
  });

  it('決定的である（同じ入力で常に同じ結果）', () => {
    const eA1 = makeEdge('eA1', 'A', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eA2 = makeEdge('eA2', 'A', 'Z', [{ x: 0, y: 0 }, { x: 0, y: 100 }]);
    const first = findBranchPoints([eA1, eA2]);
    const second = findBranchPoints([eA1, eA2]);
    expect(second).toEqual(first);
  });
});
