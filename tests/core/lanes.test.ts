import { describe, expect, it } from 'vitest';
import { computeTourPlan } from '../../src/core/traversal.ts';
import {
  addLane,
  buildLaneRuntimes,
  computeEffectiveBranchNodes,
  defaultRouteConfig,
  moveEdge,
  removeLane,
  renameLane,
  resolveEffectiveLanes,
  setDefaultActorCount,
  setEdgeDisabled,
  setEdgeEndAction,
  setLaneActorCount,
  setLaneCharacter,
  setLaneSpeed,
  setNodeExcluded,
  setBranchMode,
} from '../../src/core/lanes.ts';
import { DEFAULT_TRAFFIC_COUNT, TRAFFIC_COUNT_MAX, TRAFFIC_COUNT_MIN } from '../../src/core/constants.ts';
import type { EdgePath, RouteConfig } from '../../src/core/types.ts';

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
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

describe('defaultRouteConfig', () => {
  it('全エッジをlane-1に、順序=computeTourPlan(edges).edgeOrderで割り当てる', () => {
    const config = defaultRouteConfig(chain);
    expect(config.lanes).toHaveLength(1);
    expect(config.lanes[0]!.id).toBe('lane-1');
    expect(config.lanes[0]!.name).toBe('レーン1');
    expect(config.lanes[0]!.characterId).toBeNull();
    expect(config.lanes[0]!.edgeIds).toEqual(computeTourPlan(chain).edgeOrder);
    expect(config.disabledEdgeIds.size).toBe(0);
    expect(config.branchModes.size).toBe(0);
    expect(config.endActions.size).toBe(0);
  });

  it('round4: lanes[0]にspeed:1を既定値として持ち、excludedNodeIdsは空', () => {
    const config = defaultRouteConfig(chain);
    expect(config.lanes[0]!.speed).toBe(1);
    expect(config.excludedNodeIds.size).toBe(0);
  });

  it('round14: lanes[0].actorCountはnull（既定追従）、defaultActorCountはDEFAULT_TRAFFIC_COUNT', () => {
    const config = defaultRouteConfig(chain);
    expect(config.lanes[0]!.actorCount).toBeNull();
    expect(config.defaultActorCount).toBe(DEFAULT_TRAFFIC_COUNT);
  });

  it('シート別RouteConfigの独立性: 2回の呼び出しは可変集合を共有せず、片方の除外が他方へ漏れない', () => {
    // 各シートは defaultRouteConfig を個別に呼んで RouteConfig を持つ。
    // 生成される集合（excludedNodeIds/disabledEdgeIds/…）がシート間でエイリアスされていないことを固定する。
    const sheet1 = defaultRouteConfig(chain);
    const sheet2 = defaultRouteConfig(chain);

    // 参照が共有されていない（同値でも同一インスタンスではない）
    expect(sheet1.excludedNodeIds).not.toBe(sheet2.excludedNodeIds);
    expect(sheet1.disabledEdgeIds).not.toBe(sheet2.disabledEdgeIds);
    expect(sheet1.branchModes).not.toBe(sheet2.branchModes);
    expect(sheet1.endActions).not.toBe(sheet2.endActions);

    // シート1で 'B' を除外・'eAB' を通行禁止しても、シート2の状態は無変化
    const sheet1Excluded = setNodeExcluded(setEdgeDisabled(sheet1, 'eAB', true), 'B', true);
    expect(sheet1Excluded.excludedNodeIds.has('B')).toBe(true);
    expect(sheet2.excludedNodeIds.has('B')).toBe(false);
    expect(sheet2.disabledEdgeIds.has('eAB')).toBe(false);
    // 同名ノードidが両シートに存在しても、buildLaneRuntimesの結果はシート2だけ全エッジ健在
    expect(buildLaneRuntimes(chain, sheet2)[0]!.candidateEdges.map((e) => e.id)).toEqual(
      chain.map((e) => e.id),
    );
  });
});

describe('moveEdge', () => {
  it('レーン内並べ替え: 指定index位置へ挿入される', () => {
    const config = defaultRouteConfig(chain); // lane-1: [eAB, eBC, eCD]
    const next = moveEdge(config, 'eCD', 'lane-1', 0);
    expect(next.lanes[0]!.edgeIds).toEqual(['eCD', 'eAB', 'eBC']);
  });

  it('レーン間移動: 元レーンから消え、targetレーンのindex位置に入る', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB', 'eBC'], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'レーン2', characterId: null, edgeIds: ['eCD'], speed: 1, actorCount: 1 },
      ],
    };
    const next = moveEdge(base, 'eBC', 'lane-2', 0);
    expect(next.lanes[0]!.edgeIds).toEqual(['eAB']);
    expect(next.lanes[1]!.edgeIds).toEqual(['eBC', 'eCD']);
  });

  it('index範囲外は末尾にクランプされる', () => {
    const config = defaultRouteConfig(chain); // lane-1: [eAB, eBC, eCD]
    const next = moveEdge(config, 'eAB', 'lane-1', 999);
    // eAB除去後は[eBC, eCD]、末尾(index2)にクランプして挿入
    expect(next.lanes[0]!.edgeIds).toEqual(['eBC', 'eCD', 'eAB']);
  });

  it('負のindexは先頭にクランプされる', () => {
    const config = defaultRouteConfig(chain);
    const next = moveEdge(config, 'eCD', 'lane-1', -5);
    expect(next.lanes[0]!.edgeIds).toEqual(['eCD', 'eAB', 'eBC']);
  });

  it('存在しないedgeIdはno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = moveEdge(config, 'ghost', 'lane-1', 0);
    expect(next).toEqual(config);
  });

  it('存在しないtargetLaneIdはlanes[0]へフォールバックする', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'レーン2', characterId: null, edgeIds: ['eBC', 'eCD'], speed: 1, actorCount: 1 },
      ],
    };
    const next = moveEdge(base, 'eBC', 'ghost-lane', 0);
    expect(next.lanes[0]!.edgeIds).toEqual(['eBC', 'eAB']);
    expect(next.lanes[1]!.edgeIds).toEqual(['eCD']);
  });
});

describe('addLane / removeLane', () => {
  it('addLaneは既存idの最大数値サフィックス+1で採番する（連番）', () => {
    const config = defaultRouteConfig(chain); // lane-1のみ
    const next = addLane(config);
    expect(next.lanes).toHaveLength(2);
    expect(next.lanes[1]).toEqual({ id: 'lane-2', name: 'レーン2', characterId: null, edgeIds: [], speed: 1, actorCount: null });
  });

  it('addLaneは既存idが飛び番でも最大値+1を採番する（決定的）', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 },
        { id: 'lane-5', name: 'カスタム', characterId: null, edgeIds: [], speed: 1, actorCount: 1 },
      ],
    };
    const next = addLane(base);
    expect(next.lanes[2]!.id).toBe('lane-6');
    expect(next.lanes[2]!.name).toBe('レーン6');
  });

  it('removeLaneでlanes[0]（既定レーン）は削除できない（no-op）', () => {
    const config = defaultRouteConfig(chain);
    const next = removeLane(config, 'lane-1');
    expect(next).toEqual(config);
  });

  it('removeLaneで通常レーンを消すと、所属エッジがlanes[0]の末尾へ返却される', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'レーン2', characterId: 'virus', edgeIds: ['eBC', 'eCD'], speed: 1, actorCount: 1 },
      ],
    };
    const next = removeLane(base, 'lane-2');
    expect(next.lanes).toHaveLength(1);
    expect(next.lanes[0]!.edgeIds).toEqual(['eAB', 'eBC', 'eCD']);
  });

  it('存在しないlaneIdのremoveLaneはno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = removeLane(config, 'ghost-lane');
    expect(next).toEqual(config);
  });
});

describe('不変条件の安全網（resolveEffectiveLanes）', () => {
  it('どのレーンにも属さないエッジはedges配列順でlanes[0]の末尾へ回収される', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [{ id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 }],
    };
    const effective = resolveEffectiveLanes(chain, base);
    expect(effective).toHaveLength(1);
    expect(effective[0]!.edgeIds).toEqual(['eAB', 'eBC', 'eCD']);
  });

  it('実在しないedgeId参照（陳腐化id）は無視される', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [{ id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB', 'ghost', 'eBC'], speed: 1, actorCount: 1 }],
    };
    const effective = resolveEffectiveLanes([eAB, eBC], base);
    expect(effective[0]!.edgeIds).toEqual(['eAB', 'eBC']);
  });

  it('複数レーンに同じidが重複していたら最初に登場したレーンの所有として扱う', () => {
    const base: RouteConfig = {
      ...defaultRouteConfig(chain),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'レーン2', characterId: null, edgeIds: ['eAB', 'eBC'], speed: 1, actorCount: 1 },
      ],
    };
    const effective = resolveEffectiveLanes([eAB, eBC], base);
    expect(effective[0]!.edgeIds).toEqual(['eAB']);
    expect(effective[1]!.edgeIds).toEqual(['eBC']);
  });

  it('config.lanesが空なら空配列を返す', () => {
    const base: RouteConfig = { ...defaultRouteConfig(chain), lanes: [] };
    expect(resolveEffectiveLanes(chain, base)).toEqual([]);
  });
});

describe('renameLane / setLaneCharacter / setEdgeEndAction / setBranchMode / setEdgeDisabled', () => {
  it('renameLaneは名前を変更し、存在しないidはno-op', () => {
    const config = defaultRouteConfig(chain);
    const renamed = renameLane(config, 'lane-1', 'メインルート');
    expect(renamed.lanes[0]!.name).toBe('メインルート');

    const noop = renameLane(config, 'ghost', 'x');
    expect(noop).toEqual(config);
  });

  it('setLaneCharacterはcharacterIdを設定・null解除できる', () => {
    const config = defaultRouteConfig(chain);
    const withChar = setLaneCharacter(config, 'lane-1', 'virus');
    expect(withChar.lanes[0]!.characterId).toBe('virus');
    const cleared = setLaneCharacter(withChar, 'lane-1', null);
    expect(cleared.lanes[0]!.characterId).toBeNull();
  });

  it('setEdgeEndActionは設定・null解除ができる', () => {
    const config = defaultRouteConfig(chain);
    const withAction = setEdgeEndAction(config, 'eAB', 'write');
    expect(withAction.endActions.get('eAB')).toBe('write');
    const cleared = setEdgeEndAction(withAction, 'eAB', null);
    expect(cleared.endActions.has('eAB')).toBe(false);
  });

  it('setBranchModeはノードのモードを設定・sequentialへ戻すとキーが削除される', () => {
    const config = defaultRouteConfig(chain);
    const enabled = setBranchMode(config, 'B', 'alternate');
    expect(enabled.branchModes.get('B')).toBe('alternate');
    const disabled = setBranchMode(enabled, 'B', 'sequential');
    expect(disabled.branchModes.has('B')).toBe(false);
  });

  it('setEdgeDisabledは通行禁止フラグを設定・解除できる（レーン所属は維持される）', () => {
    const config = defaultRouteConfig(chain);
    const disabled = setEdgeDisabled(config, 'eBC', true);
    expect(disabled.disabledEdgeIds.has('eBC')).toBe(true);
    expect(disabled.lanes[0]!.edgeIds).toEqual(config.lanes[0]!.edgeIds); // レーン所属は不変
    const enabled = setEdgeDisabled(disabled, 'eBC', false);
    expect(enabled.disabledEdgeIds.has('eBC')).toBe(false);
  });
});

describe('setLaneSpeed（round4）', () => {
  it('有効な正の有限値を設定できる', () => {
    const config = defaultRouteConfig(chain);
    const next = setLaneSpeed(config, 'lane-1', 2);
    expect(next.lanes[0]!.speed).toBe(2);
  });

  it('0・負値・非有限値はno-op', () => {
    const config = defaultRouteConfig(chain);
    for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
      const next = setLaneSpeed(config, 'lane-1', bad);
      expect(next).toEqual(config);
    }
  });

  it('存在しないlaneIdはno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = setLaneSpeed(config, 'ghost', 2);
    expect(next).toEqual(config);
  });
});

describe('setLaneActorCount（round4）', () => {
  it('floor後TRAFFIC_COUNT_MIN..MAXへクランプする', () => {
    const config = defaultRouteConfig(chain);
    expect(setLaneActorCount(config, 'lane-1', 3.9).lanes[0]!.actorCount).toBe(3);
    expect(setLaneActorCount(config, 'lane-1', TRAFFIC_COUNT_MAX + 100).lanes[0]!.actorCount).toBe(
      TRAFFIC_COUNT_MAX,
    );
    expect(setLaneActorCount(config, 'lane-1', TRAFFIC_COUNT_MIN - 100).lanes[0]!.actorCount).toBe(
      TRAFFIC_COUNT_MIN,
    );
  });

  it('非有限値（NaN等）はno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = setLaneActorCount(config, 'lane-1', NaN);
    expect(next).toEqual(config);
  });

  it('round14: count=nullで上書きを解除し、既定追従（null）へ戻す', () => {
    const config = defaultRouteConfig(chain);
    const overridden = setLaneActorCount(config, 'lane-1', 5);
    expect(overridden.lanes[0]!.actorCount).toBe(5);
    const reverted = setLaneActorCount(overridden, 'lane-1', null);
    expect(reverted.lanes[0]!.actorCount).toBeNull();
  });

  it('round14: 存在しないlaneIdへのnull解除はno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = setLaneActorCount(config, 'ghost', null);
    expect(next).toEqual(config);
  });
});

describe('setDefaultActorCount（round14）', () => {
  it('floor後TRAFFIC_COUNT_MIN..MAXへクランプする', () => {
    const config = defaultRouteConfig(chain);
    expect(setDefaultActorCount(config, 3.9).defaultActorCount).toBe(3);
    expect(setDefaultActorCount(config, TRAFFIC_COUNT_MAX + 100).defaultActorCount).toBe(TRAFFIC_COUNT_MAX);
    expect(setDefaultActorCount(config, TRAFFIC_COUNT_MIN - 100).defaultActorCount).toBe(TRAFFIC_COUNT_MIN);
  });

  it('非有限値（NaN等）はno-op', () => {
    const config = defaultRouteConfig(chain);
    const next = setDefaultActorCount(config, NaN);
    expect(next).toEqual(config);
  });

  it('lanes配列には触れない（レーン別上書きを破壊しない）', () => {
    const config = setLaneActorCount(defaultRouteConfig(chain), 'lane-1', 4);
    const next = setDefaultActorCount(config, 8);
    expect(next.lanes).toBe(config.lanes);
  });
});

describe('buildLaneRuntimes: effectiveActorCountの解決（round14）', () => {
  it('lane.actorCount===null（既定追従）はconfig.defaultActorCountに解決される', () => {
    const config = setDefaultActorCount(defaultRouteConfig(chain), 5);
    const runtimes = buildLaneRuntimes(chain, config);
    expect(runtimes[0]!.lane.actorCount).toBeNull();
    expect(runtimes[0]!.effectiveActorCount).toBe(5);
  });

  it('lane.actorCountの上書きがあればdefaultActorCountより優先される', () => {
    const config = setLaneActorCount(setDefaultActorCount(defaultRouteConfig(chain), 5), 'lane-1', 2);
    const runtimes = buildLaneRuntimes(chain, config);
    expect(runtimes[0]!.lane.actorCount).toBe(2);
    expect(runtimes[0]!.effectiveActorCount).toBe(2);
  });

  it('既定値2×交互ノードでラウンドロビンが発動し、trackActorOffsetsが配列化する（上書き無しレーンでも既定値変更が効く）', () => {
    const eSH = makeEdge('eSH', 'S', 'H', [{ x: 0, y: 250 }, { x: 100, y: 250 }]);
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 100, y: 250 }, { x: 300, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 100, y: 250 }, { x: 300, y: 500 }]);
    const branchEdges = [eSH, eH1, eH2];
    const base = setBranchMode(defaultRouteConfig(branchEdges), 'H', 'alternate');

    // 既定値1（DEFAULT_TRAFFIC_COUNT）のときは従来どおり連結トラック（trackActorOffsets=[null]）
    const runtimesN1 = buildLaneRuntimes(branchEdges, base);
    expect(runtimesN1[0]!.timelines).toHaveLength(1);
    expect(runtimesN1[0]!.trackActorOffsets).toEqual([null]);

    // レーン側は一切触らずヘッダの既定値だけを2にすると、追従中のレーンにもラウンドロビンが発動する
    const withDefault2 = setDefaultActorCount(base, 2);
    const runtimesN2 = buildLaneRuntimes(branchEdges, withDefault2);
    expect(runtimesN2[0]!.effectiveActorCount).toBe(2);
    expect(runtimesN2[0]!.timelines).toHaveLength(2); // 交互2枝→2トラックに分割
    expect(runtimesN2[0]!.trackActorOffsets.every((o) => o !== null)).toBe(true);
  });
});

describe('computeEffectiveBranchNodes（round4→round5改名）', () => {
  it('同一レーンのcandidateEdgesに同一sourceの枝が2本以上あるノードを含む', () => {
    const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const runtimes = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    const result = computeEffectiveBranchNodes(runtimes);
    expect(result.has('H')).toBe(true);
  });

  it('disabled反映後は候補外になり、実効ノード集合から外れる', () => {
    const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const config = setEdgeDisabled(defaultRouteConfig(edges), 'eH2', true);
    const runtimes = buildLaneRuntimes(edges, config);
    const result = computeEffectiveBranchNodes(runtimes);
    expect(result.has('H')).toBe(false);
  });

  it('除外ノード反映後は候補外になり、実効ノード集合から外れる', () => {
    const eH1 = makeEdge('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const config: RouteConfig = { ...defaultRouteConfig(edges), excludedNodeIds: new Set(['Z']) };
    const runtimes = buildLaneRuntimes(edges, config);
    const result = computeEffectiveBranchNodes(runtimes);
    expect(result.has('H')).toBe(false);
  });
});
