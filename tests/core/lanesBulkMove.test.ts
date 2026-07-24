import { describe, expect, it } from 'vitest';
import {
  addLane,
  moveEdgesToLane,
  moveEdgesToNewLane,
  orderEdgeIdsByLanes,
  setEdgeDisabled,
} from '../../src/core/lanes.ts';
import type { RouteConfig } from '../../src/core/types.ts';

/** 3レーン構成のRouteConfigを作る（lane-1: eAB,eBC / lane-2: eCD / lane-3: eDE）。ローカルヘルパー。 */
function makeConfig(): RouteConfig {
  return {
    disabledEdgeIds: new Set<string>(),
    branchModes: new Map(),
    endActions: new Map(),
    excludedNodeIds: new Set<string>(),
    lanes: [
      { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB', 'eBC'], speed: 1, actorCount: 1 },
      { id: 'lane-2', name: 'レーン2', characterId: null, edgeIds: ['eCD'], speed: 1, actorCount: 1 },
      { id: 'lane-3', name: 'レーン3', characterId: null, edgeIds: ['eDE'], speed: 1, actorCount: 1 },
    ],
    defaultActorCount: 1,
    parallelEdgeIds: new Set<string>(),
  };
}

describe('moveEdgesToLane', () => {
  it('複数レーン跨ぎ一括移動: 元レーンから消え、target末尾に指定順で入る', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, ['eBC', 'eCD'], 'lane-3');
    expect(next.lanes[0]!.edgeIds).toEqual(['eAB']);
    expect(next.lanes[1]!.edgeIds).toEqual([]);
    expect(next.lanes[2]!.edgeIds).toEqual(['eDE', 'eBC', 'eCD']); // 指定順(eBC→eCD)で末尾に追記
  });

  it('指定順は入力edgeIds順であり、元のレーン内順ではない', () => {
    const config = makeConfig();
    // lane-1内の実際の並びは eAB, eBC だが、指定順を eBC, eAB と逆にする
    const next = moveEdgesToLane(config, ['eBC', 'eAB'], 'lane-3');
    expect(next.lanes[2]!.edgeIds).toEqual(['eDE', 'eBC', 'eAB']);
  });

  it('未所属（実在しないedgeId）は無視される', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, ['eAB', 'ghost'], 'lane-2');
    expect(next.lanes[0]!.edgeIds).toEqual(['eBC']);
    expect(next.lanes[1]!.edgeIds).toEqual(['eCD', 'eAB']);
  });

  it('重複idは1回だけ移動する', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, ['eAB', 'eAB'], 'lane-2');
    expect(next.lanes[1]!.edgeIds).toEqual(['eCD', 'eAB']);
  });

  it('有効なidが0本（全て未所属）ならconfigをそのまま返す（同一参照）', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, ['ghost1', 'ghost2'], 'lane-2');
    expect(next).toBe(config);
  });

  it('空配列を渡した場合もconfig同一参照', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, [], 'lane-2');
    expect(next).toBe(config);
  });

  it('target不在のlaneIdはlanes[0]へフォールバックする', () => {
    const config = makeConfig();
    const next = moveEdgesToLane(config, ['eCD'], 'no-such-lane');
    expect(next.lanes[0]!.edgeIds).toEqual(['eAB', 'eBC', 'eCD']);
    expect(next.lanes[1]!.edgeIds).toEqual([]);
  });

  it('disabledEdgeIdsはレーン移動の影響を受けない（同じSetのまま維持される）', () => {
    const base = setEdgeDisabled(makeConfig(), 'eBC', true);
    const next = moveEdgesToLane(base, ['eBC'], 'lane-3');
    expect(next.disabledEdgeIds).toBe(base.disabledEdgeIds);
    expect(next.disabledEdgeIds.has('eBC')).toBe(true);
    expect(next.lanes[2]!.edgeIds).toEqual(['eDE', 'eBC']);
  });
});

describe('moveEdgesToNewLane', () => {
  it('採番はaddLane（nextLaneId）互換で、新レーンにedgeIdsが移り、laneIdを返す', () => {
    const config = makeConfig();
    const { config: next, laneId } = moveEdgesToNewLane(config, ['eAB', 'eCD']);
    expect(laneId).toBe('lane-4'); // addLane(config)と同じ採番規則
    const newLane = next.lanes.find((l) => l.id === laneId);
    expect(newLane).toBeDefined();
    expect(newLane!.edgeIds).toEqual(['eAB', 'eCD']);
    expect(next.lanes[0]!.edgeIds).toEqual(['eBC']);
    expect(next.lanes[1]!.edgeIds).toEqual([]);
  });

  it('addLaneを直接呼んだ場合と同じレーンid/名前が採番される（互換性）', () => {
    const config = makeConfig();
    const viaAddLane = addLane(config);
    const { config: viaBulk, laneId } = moveEdgesToNewLane(config, ['eAB']);
    const expectedLane = viaAddLane.lanes[viaAddLane.lanes.length - 1]!;
    const actualLane = viaBulk.lanes.find((l) => l.id === laneId)!;
    expect(actualLane.id).toBe(expectedLane.id);
    expect(actualLane.name).toBe(expectedLane.name);
  });

  it('有効なedgeIdが0本（全て未所属）ならレーンを追加せず、laneId:nullを返す', () => {
    const config = makeConfig();
    const { config: next, laneId } = moveEdgesToNewLane(config, ['ghost1', 'ghost2']);
    expect(laneId).toBeNull();
    expect(next).toBe(config);
    expect(next.lanes).toHaveLength(3);
  });

  it('空配列を渡した場合もレーンを追加せずlaneId:null', () => {
    const config = makeConfig();
    const { config: next, laneId } = moveEdgesToNewLane(config, []);
    expect(laneId).toBeNull();
    expect(next).toBe(config);
  });
});

describe('orderEdgeIdsByLanes', () => {
  it('config.lanes定義順×レーン内edgeIds順で連結する（入力順には依存しない）', () => {
    const config = makeConfig(); // lane-1:[eAB,eBC] lane-2:[eCD] lane-3:[eDE]
    const result = orderEdgeIdsByLanes(config, ['eDE', 'eBC', 'eAB', 'eCD']);
    expect(result).toEqual(['eAB', 'eBC', 'eCD', 'eDE']);
  });

  it('重複idは1回だけ出力する', () => {
    const config = makeConfig();
    const result = orderEdgeIdsByLanes(config, ['eAB', 'eAB', 'eBC']);
    expect(result).toEqual(['eAB', 'eBC']);
  });

  it('どのレーンにも属さないidは落とす', () => {
    const config = makeConfig();
    const result = orderEdgeIdsByLanes(config, ['eAB', 'ghost']);
    expect(result).toEqual(['eAB']);
  });

  it('部分集合のみを渡してもその部分集合だけがレーン順で返る', () => {
    const config = makeConfig();
    const result = orderEdgeIdsByLanes(config, ['eDE', 'eAB']);
    expect(result).toEqual(['eAB', 'eDE']);
  });

  it('空配列は空配列を返す', () => {
    const config = makeConfig();
    expect(orderEdgeIdsByLanes(config, [])).toEqual([]);
  });
});
