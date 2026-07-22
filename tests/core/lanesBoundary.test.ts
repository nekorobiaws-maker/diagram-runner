// レーン＋分岐モード（round3 機能4/5/7→round5 4モード化）の境界ケース網羅（yui追補）。
// 合流(ダイヤ)・純サイクル・全枝disabled・空レーン・レーン間移動後の番号再計算・
// バリアント境界時刻の連続性・actorCount×交互・交差ジャンプ×action静止 を固定する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { sceneAt } from '../../src/core/scene.ts';
import {
  buildLaneRuntimes,
  computeVariantEdgeIds,
  concatTimelines,
  countVariants,
  defaultRouteConfig,
  moveEdge,
} from '../../src/core/lanes.ts';
import type { BranchMode, EdgeEndAction, EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

/** round5: alternatingNodeIds(Set)→branchModes(Map)への機械的な移行用ヘルパー。全ノードを'alternate'に設定する */
function altMap(...nodeIds: string[]): Map<string, BranchMode> {
  return new Map(nodeIds.map((id) => [id, 'alternate' as BranchMode]));
}

describe('computeVariantEdgeIds: 合流（ダイヤ）と純サイクル', () => {
  it('ダイヤ型 H→X→M / H→Z→M では、合流先Mの下流(eMN)が両バリアントに残る', () => {
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
    const eXM = mk('eXM', 'X', 'M', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
    const eZM = mk('eZM', 'Z', 'M', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
    const eMN = mk('eMN', 'M', 'N', [{ x: 100, y: 0 }, { x: 150, y: 0 }]);
    const lane = [eHX, eHZ, eXM, eZM, eMN];
    const alt = altMap('H');

    expect(countVariants(lane, alt)).toBe(2);
    // v0: eHX選択 → eHZ除外・eZM(専有下流)除外、eMNは合流下流なので残る
    expect(computeVariantEdgeIds(lane, alt, 0)).toEqual(['eHX', 'eXM', 'eMN']);
    // v1: eHZ選択 → eHX除外・eXM除外、eMNは残る
    expect(computeVariantEdgeIds(lane, alt, 1)).toEqual(['eHZ', 'eZM', 'eMN']);
  });

  it('純サイクル A⇄B / A⇄C に交互分岐。読み順先頭ノードから到達可能な枝が正しく残る', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
    const eBA = mk('eBA', 'B', 'A', [{ x: 50, y: -20 }, { x: 0, y: 0 }]);
    const eAC = mk('eAC', 'A', 'C', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
    const eCA = mk('eCA', 'C', 'A', [{ x: 50, y: 20 }, { x: 0, y: 0 }]);
    const lane = [eAB, eBA, eAC, eCA];
    const alt = altMap('A');
    expect(countVariants(lane, alt)).toBe(2);
    // entryは読み順先頭ノードB(y=-20)。v0(A→eAB)ではC系が到達不能に、v1(A→eAC)ではeABのみ除外。
    expect(computeVariantEdgeIds(lane, alt, 0)).toEqual(['eAB', 'eBA']);
    expect(computeVariantEdgeIds(lane, alt, 1)).toEqual(['eBA', 'eAC', 'eCA']);
  });
});

describe('countVariants / buildLaneRuntimes: 全枝disabledとdegree<2', () => {
  it('交互ノードの枝が全部disabledなら候補から消えV=1・空Timelineになる', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: altMap('H'),
      disabledEdgeIds: new Set(['eH1', 'eH2']),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.variantCount).toBe(1);
    expect(rt[0]!.candidateEdges).toEqual([]);
    expect(rt[0]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
  });

  it('片枝だけdisabledで残り1本ならdegree<2でV=1（交互が実質無効化）', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: altMap('H'),
      disabledEdgeIds: new Set(['eH2']),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.variantCount).toBe(1);
    expect(rt[0]!.candidateEdges.map((e) => e.id)).toEqual(['eH1']);
  });
});

describe('buildLaneRuntimes: 空レーン・全レーン空', () => {
  it('エッジを持たないレーンは空Timeline（dur0）になる', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const config: RouteConfig = {
      ...defaultRouteConfig([eAB]),
      lanes: [
        { id: 'lane-1', name: 'L1', characterId: null, edgeIds: ['eAB'], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'L2', characterId: null, edgeIds: [], speed: 1, actorCount: 1 },
      ],
    };
    const rt = buildLaneRuntimes([eAB], config);
    expect(rt).toHaveLength(2);
    expect(rt[1]!.candidateEdges).toEqual([]);
    expect(rt[1]!.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
    // lane-1は通常どおり構築される
    expect(rt[0]!.timelines[0]!.totalDuration).toBeGreaterThan(0);
  });

  it('エッジが1本も無い（全レーン空）なら全レーンが空Timelineになる', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig([]),
      lanes: [
        { id: 'lane-1', name: 'L1', characterId: null, edgeIds: [], speed: 1, actorCount: 1 },
        { id: 'lane-2', name: 'L2', characterId: null, edgeIds: [], speed: 1, actorCount: 1 },
      ],
    };
    const rt = buildLaneRuntimes([], config);
    expect(rt).toHaveLength(2);
    for (const r of rt) {
      expect(r.timelines[0]).toEqual({ segments: [], totalDuration: 0 });
    }
  });
});

describe('レーン間D&D移動後の番号再計算', () => {
  it('エッジを別レーンへ移すと、両レーンの番号が候補順で振り直される', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eCD = mk('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const edges = [eAB, eBC, eCD];
    // lane-1: [eAB, eBC, eCD]
    let config = defaultRouteConfig(edges);
    // lane-2を作り、eBCをlane-2の先頭へ移動
    config = { ...config, lanes: [...config.lanes, { id: 'lane-2', name: 'L2', characterId: null, edgeIds: [], speed: 1, actorCount: 1 }] };
    config = moveEdge(config, 'eBC', 'lane-2', 0);

    const rt = buildLaneRuntimes(edges, config);
    // lane-1は[eAB,eCD]で1,2に振り直し（eBCの2番が空かない）
    expect(rt[0]!.numbering.get('eAB')).toBe(1);
    expect(rt[0]!.numbering.get('eCD')).toBe(2);
    expect(rt[0]!.numbering.has('eBC')).toBe(false);
    // lane-2はeBC単独で1
    expect(rt[1]!.numbering.get('eBC')).toBe(1);
  });
});

describe('concatTimelines: バリアント境界時刻の連続性', () => {
  it('バリアント境界の前後でsceneAtが有限値を返し、後半で別枝に切り替わる', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 100, y: 80 }]);
    const lane = [eH1, eH2];
    const alt = altMap('H');
    const tls = [];
    for (let v = 0; v < countVariants(lane, alt); v++) {
      tls.push(buildTimeline(lane, { version: 2, edgeOrder: computeVariantEdgeIds(lane, alt, v) }));
    }
    const combined = concatTimelines(tls);
    const boundary = tls[0]!.totalDuration;

    for (const t of [boundary - 0.01, boundary, boundary + 0.01]) {
      const sc = sceneAt(t, combined, 111);
      expect(Number.isFinite(sc.actor.x)).toBe(true);
      expect(Number.isFinite(sc.actor.y)).toBe(true);
    }
    // 境界直後はバリアント1（eH2）を走行しているはず
    const after = sceneAt(boundary + 0.2, combined, 111);
    expect(after.activeEdgeId).toBe('eH2');
    // シーク再現性: 境界を跨いでも同一tは同一結果
    const s1 = sceneAt(boundary + 0.2, combined, 111);
    sceneAt(0, combined, 111);
    const s2 = sceneAt(boundary + 0.2, combined, 111);
    expect(s2).toEqual(s1);
  });
});

describe('相互作用: actorCount×交互分岐 / 交差ジャンプ×action静止', () => {
  it('actorCount>1でも決定的で、各actorが位相オフセットにより別位置を走る', () => {
    const eH1 = mk('eH1', 'H', 'X', [{ x: 0, y: 0 }, { x: 200, y: 0 }]);
    const eH2 = mk('eH2', 'H', 'Z', [{ x: 0, y: 0 }, { x: 200, y: 100 }]);
    const edges = [eH1, eH2];
    const rt = buildLaneRuntimes(edges, { ...defaultRouteConfig(edges), branchModes: altMap('H') });
    const tl = rt[0]!.timelines[0]!;

    const a = sceneAt(0.4, tl, 111, 3);
    const b = sceneAt(0.4, tl, 111, 3);
    expect(b).toEqual(a); // 決定性
    expect(a.actors).toHaveLength(3);
    // 3体が同一点に固まっていないこと（位相分散の確認）
    const xs = a.actors.map((ac) => Math.round(ac.x));
    expect(new Set(xs).size).toBeGreaterThan(1);
  });

  it('交差ジャンプ窓を持つエッジでも、action静止区間中はジャンプしない（airborne=false）', () => {
    const e = mk('e', null, null, [{ x: 0, y: 0 }, { x: 200, y: 0 }]);
    e.jumpWindows = [{ start: 0, end: 200 }]; // エッジ全域がジャンプ窓
    const endActions = new Map<string, EdgeEndAction>([['e', 'write']]);
    const tl = buildTimeline([e], { version: 1, edgeOrder: ['e'] }, { endActions });
    const action = tl.segments.find((s) => s.kind === 'action')!;

    const during = sceneAt(action.t0 + (action.t1 - action.t0) / 2, tl, 1);
    expect(during.actor.airborne).toBe(false);
    expect(during.actor.squash).toBe(1);
    expect(during.actor.effect!.kind).toBe('write');
    // 一方、edge走行中(窓内)はairborne=trueで浮く
    const edgeSeg = tl.segments.find((s) => s.kind === 'edge')!;
    const running = sceneAt(edgeSeg.t0 + (edgeSeg.t1 - edgeSeg.t0) / 2, tl, 1);
    expect(running.actor.airborne).toBe(true);
  });
});

describe('終了アクション×交互分岐: 枝ごとに別アクション', () => {
  it('交互分岐の各枝に別々の終了アクションを設定でき、連結Timelineに両方現れる', () => {
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 100, y: 80 }]);
    const edges = [eHX, eHZ];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: altMap('H'),
      endActions: new Map<string, EdgeEndAction>([['eHX', 'write'], ['eHZ', 'defeat']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    const actions = rt[0]!.timelines[0]!.segments
      .filter((s): s is Extract<typeof s, { kind: 'action' }> => s.kind === 'action')
      .map((s) => `${s.edgeId}:${s.action}`);
    expect(actions).toContain('eHX:write');
    expect(actions).toContain('eHZ:defeat');
  });
});
