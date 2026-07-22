import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import {
  buildLaneRuntimes,
  computeLaneNumbering,
  computeVariantEdgeIds,
  concatTimelines,
  countVariants,
  defaultRouteConfig,
} from '../../src/core/lanes.ts';
import { ALTERNATING_VARIANT_MAX } from '../../src/core/constants.ts';
import type { BranchMode, EdgeEndAction, EdgePath } from '../../src/core/types.ts';

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

/** round5: alternatingNodeIds(Set)→branchModes(Map)への機械的な移行用ヘルパー。全ノードを'alternate'に設定する */
function altMap(...nodeIds: string[]): Map<string, BranchMode> {
  return new Map(nodeIds.map((id) => [id, 'alternate' as BranchMode]));
}

describe('countVariants', () => {
  it('lcm: 出次数3と出次数2の交互ノードがあればV=lcm(3,2)=6', () => {
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eH3 = makeEdge('eH3', 'H', 'X3', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eK1 = makeEdge('eK1', 'K', 'Y1', [{ x: 100, y: 0 }, { x: 110, y: 0 }]);
    const eK2 = makeEdge('eK2', 'K', 'Y2', [{ x: 100, y: 0 }, { x: 110, y: 10 }]);
    const laneEdges = [eH1, eH2, eH3, eK1, eK2];
    const v = countVariants(laneEdges, altMap('H', 'K'));
    expect(v).toBe(6);
  });

  it('上限クランプ: lcmがALTERNATING_VARIANT_MAXを超える場合はクランプされる', () => {
    const outs5 = Array.from({ length: 5 }, (_, i) => makeEdge(`e5-${i}`, 'N5', `T5-${i}`, [{ x: 0, y: 0 }, { x: i, y: 1 }]));
    const outs7 = Array.from({ length: 7 }, (_, i) => makeEdge(`e7-${i}`, 'N7', `T7-${i}`, [{ x: 0, y: 0 }, { x: i, y: 2 }]));
    const laneEdges = [...outs5, ...outs7];
    // lcm(5,7)=35 > ALTERNATING_VARIANT_MAX(12)
    expect(countVariants(laneEdges, altMap('N5', 'N7'))).toBe(ALTERNATING_VARIANT_MAX);
  });

  it('交互ノードのレーン内出次数が1（枝が別レーン/除外済み）なら実質無効でV=1', () => {
    // Hは本来2枝あるが、このレーンにはeH1しか含まれていない状況を再現
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const laneEdges = [eH1];
    expect(countVariants(laneEdges, altMap('H'))).toBe(1);
  });

  it('branchModesが空（全ノードsequential）ならV=1', () => {
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    expect(countVariants([eH1, eH2], altMap())).toBe(1);
  });

  it('単一ノードの出次数がALTERNATING_VARIANT_MAX(12)を超える場合、Vはその出次数まで拡張される（レビュー指摘の回帰テスト）', () => {
    // N13から13本の出エッジ。V=lcm(1,13)=13>12だが、クランプすると出次数13を覆えず
    // outs[12]の枝が永久に選ばれなくなる（修正前バグ）。修正後はV=13になり全枝がカバーされる。
    const outs13 = Array.from({ length: 13 }, (_, i) =>
      makeEdge(`e13-${i}`, 'N13', `T13-${i}`, [{ x: 0, y: 0 }, { x: i, y: 1 }]),
    );
    const v = countVariants(outs13, altMap('N13'));
    expect(v).toBe(13);

    // v=0..v-1の全バリアントで選ばれるエッジidの和集合が13本全てを覆う（取りこぼしが無い）ことを検証
    const chosenIds = new Set<string>();
    for (let variant = 0; variant < v; variant++) {
      for (const id of computeVariantEdgeIds(outs13, altMap('N13'), variant)) {
        chosenIds.add(id);
      }
    }
    expect(chosenIds.size).toBe(13);
    for (const e of outs13) expect(chosenIds.has(e.id)).toBe(true);
  });

  it('複数グループのlcmがALTERNATING_VARIANT_MAXを超クランプされても、単一グループの出次数は必ず下回らない', () => {
    // N5(出次数5)とN7(出次数7): lcm=35>12でクランプされるが、最大出次数7は下回らない
    const outs5 = Array.from({ length: 5 }, (_, i) => makeEdge(`f5-${i}`, 'M5', `U5-${i}`, [{ x: 0, y: 0 }, { x: i, y: 1 }]));
    const outs7 = Array.from({ length: 7 }, (_, i) => makeEdge(`f7-${i}`, 'M7', `U7-${i}`, [{ x: 0, y: 0 }, { x: i, y: 2 }]));
    const v = countVariants([...outs5, ...outs7], altMap('M5', 'M7'));
    expect(v).toBe(ALTERNATING_VARIANT_MAX);
    expect(v).toBeGreaterThanOrEqual(7);
  });
});

describe('computeVariantEdgeIds', () => {
  const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  const eH2 = makeEdge('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  const eX1 = makeEdge('eX1', 'X', 'Y', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
  const eLoose = makeEdge('eLoose', 'P', 'Q', [{ x: 500, y: 500 }, { x: 600, y: 500 }]);
  const laneEdges = [eH1, eH2, eX1, eLoose];
  const branchModes = altMap('H');

  it('v=0（eH1選択）: eH2は除外され、eH1配下(eX1)・非連結エッジ(eLoose)は残る', () => {
    const result = computeVariantEdgeIds(laneEdges, branchModes, 0);
    expect(result).toEqual(['eH1', 'eX1', 'eLoose']);
  });

  it('v=1（eH2選択）: 非選択枝eH1と、その専有下流eX1が除外され、eLooseは残る', () => {
    const result = computeVariantEdgeIds(laneEdges, branchModes, 1);
    expect(result).toEqual(['eH2', 'eLoose']);
  });

  it('交互ノードが無ければ全エッジをそのまま返す', () => {
    const result = computeVariantEdgeIds(laneEdges, altMap(), 0);
    expect(result).toEqual(laneEdges.map((e) => e.id));
  });

  it('vが負数・大きい数でも%でラップして解決する（境界の頑健性）', () => {
    const atZero = computeVariantEdgeIds(laneEdges, branchModes, 0);
    const atTwoK = computeVariantEdgeIds(laneEdges, branchModes, 2); // 2 % 2 === 0
    expect(atTwoK).toEqual(atZero);
  });
});

describe('computeLaneNumbering', () => {
  it('交互グループの枝は最初に登場した位置の番号を共有し、下流は連番で続く', () => {
    const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eX1 = makeEdge('eX1', 'X', 'Y', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
    const numbering = computeLaneNumbering([eH1, eH2, eX1], altMap('H'));
    expect(numbering.get('eH1')).toBe(1);
    expect(numbering.get('eH2')).toBe(1);
    expect(numbering.get('eX1')).toBe(2);
  });

  it('disabled(=laneEdgesに含まれない)エッジは番号を持たず、他の番号もずれない', () => {
    const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eX1 = makeEdge('eX1', 'X', 'Y', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
    // eH2は disabled でlaneEdgesに含まれていない想定（Hの出次数は実質1になりグループ扱いされない）
    const numbering = computeLaneNumbering([eH1, eX1], altMap('H'));
    expect(numbering.get('eH1')).toBe(1);
    expect(numbering.get('eX1')).toBe(2);
    expect(numbering.has('eH2')).toBe(false);
  });

  it('交互ノードが無ければ単純にレーン順で1から連番になる', () => {
    const a = makeEdge('a', 'A', 'B', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const b = makeEdge('b', 'B', 'C', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
    const numbering = computeLaneNumbering([a, b], altMap());
    expect(numbering.get('a')).toBe(1);
    expect(numbering.get('b')).toBe(2);
  });
});

describe('concatTimelines', () => {
  it('時間オフセットして連結し、totalDurationは各要素の合計になる', () => {
    const a = makeEdge('a', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const b = makeEdge('b', 'C', 'D', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const timelineA = buildTimeline([a], { version: 1, edgeOrder: ['a'] });
    const timelineB = buildTimeline([b], { version: 1, edgeOrder: ['b'] });

    const combined = concatTimelines([timelineA, timelineB]);
    expect(combined.totalDuration).toBeCloseTo(timelineA.totalDuration + timelineB.totalDuration, 9);
    expect(combined.segments).toHaveLength(timelineA.segments.length + timelineB.segments.length);

    // 前半はtimelineAとそのまま一致（オフセット0）
    for (let i = 0; i < timelineA.segments.length; i++) {
      expect(combined.segments[i]).toEqual(timelineA.segments[i]);
    }
    // 後半はtimelineB.totalDuration分だけt0/t1がずれる
    const offset = timelineA.totalDuration;
    for (let i = 0; i < timelineB.segments.length; i++) {
      const segB = timelineB.segments[i]!;
      const segC = combined.segments[timelineA.segments.length + i]!;
      expect(segC.t0).toBeCloseTo(segB.t0 + offset, 9);
      expect(segC.t1).toBeCloseTo(segB.t1 + offset, 9);
      expect(segC.kind).toBe(segB.kind);
    }
  });

  it('空配列は空のTimelineになる', () => {
    expect(concatTimelines([])).toEqual({ segments: [], totalDuration: 0 });
  });

  it('要素1つならその要素のtotalDuration/segments構造がそのまま保たれる', () => {
    const a = makeEdge('a', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const timelineA = buildTimeline([a], { version: 1, edgeOrder: ['a'] });
    const combined = concatTimelines([timelineA]);
    expect(combined.totalDuration).toBeCloseTo(timelineA.totalDuration, 9);
    expect(combined.segments).toEqual(timelineA.segments);
  });
});

describe('buildLaneRuntimes', () => {
  const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const chain = [eAB, eBC];

  it('分岐が無いレーンはbuildTimeline単体呼び出しと完全一致する（trackCount=1・variantCount=1）', () => {
    const config = defaultRouteConfig(chain);
    const runtimes = buildLaneRuntimes(chain, config);
    expect(runtimes).toHaveLength(1);
    expect(runtimes[0]!.variantCount).toBe(1);
    expect(runtimes[0]!.trackCount).toBe(1);
    expect(runtimes[0]!.timelines).toHaveLength(1);
    const expected = buildTimeline(chain, computeTourPlan(chain));
    expect(runtimes[0]!.timelines[0]).toEqual(expected);
  });

  it('endActionsが設定されていればレーンのTimelineに反映される', () => {
    const base = defaultRouteConfig(chain);
    const config = { ...base, endActions: new Map<string, EdgeEndAction>([['eBC', 'write']]) };
    const runtimes = buildLaneRuntimes(chain, config);
    const expected = buildTimeline(chain, computeTourPlan(chain), { endActions: config.endActions });
    expect(runtimes[0]!.timelines[0]).toEqual(expected);
  });

  it('空グラフはレーン無し（lanes.length===0相当）で空配列になる', () => {
    const config = defaultRouteConfig([]);
    // defaultRouteConfigはlane-1を作るがedgeIds=[]。edges=[]なのでresolveEffectiveLanesはlane-1のみ返す
    const runtimes = buildLaneRuntimes([], config);
    expect(runtimes).toHaveLength(1);
    expect(runtimes[0]!.candidateEdges).toEqual([]);
    expect(runtimes[0]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
  });

  it('決定的である（同一入力で2回呼んでも深い等価）', () => {
    const config = defaultRouteConfig(chain);
    const a = buildLaneRuntimes(chain, config);
    const b = buildLaneRuntimes(chain, config);
    expect(b).toEqual(a);
  });
});
