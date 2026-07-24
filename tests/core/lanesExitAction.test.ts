// round: 終了アクション「exit」（EdgeEndAction 'exit'）によるトラック単位の打ち切りのテスト。
// buildTimeline.tsのユニットテスト（buildTimelineEndAction.test.ts）は単一トラックの基本挙動を
// 固定しているため、こちらはbuildLaneRuntimesを通した「並走・分岐(交互/同時)との組合せでも
// 破綻しない」ことを確認する（ユーザー要望: 並走・同時分岐は独立したトラック=独立した
// buildTimeline呼び出しのため'exit'は該当トラックのみを打ち切る。alternate(交互)は
// 「1トラック=複数バリアントの連結」という特殊構造のため、'exit'はそのバリアント
// （＝その周に選ばれた枝）単位で打ち切られ、次の周（別のバリアント）は通常どおり走る）。

import { describe, expect, it } from 'vitest';
import { buildLaneRuntimes, computeLaneNumbering, defaultRouteConfig } from '../../src/core/lanes.ts';
import type { BranchMode, EdgeEndAction, EdgePath, RouteConfig, TimelineSegment } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

function edgeIdsOf(segments: readonly TimelineSegment[]): string[] {
  return segments.filter((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge').map((s) => s.edge.id);
}

describe('buildLaneRuntimes: sequentialレーンでのexit打ち切り', () => {
  const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const eCD = mk('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
  const edges = [eAB, eBC, eCD];

  it('途中のエッジにexitを設定すると、それ以降のエッジはタイムラインに含まれない', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      endActions: new Map<string, EdgeEndAction>([['eBC', 'exit']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(1);
    expect(edgeIdsOf(rt[0]!.timelines[0]!.segments)).toEqual(['eAB', 'eBC']);
  });

  it('exitを設定しても、レーン番号(numbering)はルート定義そのままで変化しない（サイドバー番号表示は不変）', () => {
    const withoutExit = defaultRouteConfig(edges);
    const withExit: RouteConfig = {
      ...withoutExit,
      endActions: new Map<string, EdgeEndAction>([['eBC', 'exit']]),
    };
    const rtWithout = buildLaneRuntimes(edges, withoutExit);
    const rtWith = buildLaneRuntimes(edges, withExit);
    const numberingWithout = computeLaneNumbering(rtWithout[0]!.runnableEdges, withoutExit.branchModes);
    const numberingWith = computeLaneNumbering(rtWith[0]!.runnableEdges, withExit.branchModes);
    expect([...numberingWith.entries()]).toEqual([...numberingWithout.entries()]);
    // runnableEdges自体（ルート定義）もexitの影響を受けず、eCDを含んだまま
    expect(rtWith[0]!.runnableEdges.map((e) => e.id)).toEqual(['eAB', 'eBC', 'eCD']);
  });
});

describe('simultaneous分岐×exit: 該当トラックのみ打ち切られる', () => {
  it('片方の枝の下流にexitを設定すると、その枝のトラックだけが打ち切られ、もう片方は通常どおり走る', () => {
    const eHX1 = mk('eHX1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eHX2 = mk('eHX2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eX1E = mk('eX1E', 'X1', 'E1', [{ x: 10, y: -10 }, { x: 20, y: -10 }]);
    const eX2E = mk('eX2E', 'X2', 'E2', [{ x: 10, y: 10 }, { x: 20, y: 10 }]);
    const edges = [eHX1, eHX2, eX1E, eX2E];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([['H', 'simultaneous']]),
      endActions: new Map<string, EdgeEndAction>([['eHX1', 'exit']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);

    const trackX1 = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eHX1'))!;
    const trackX2 = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eHX2'))!;
    // exitが設定されたX1側は、eHX1で打ち切られ下流(eX1E)を含まない
    expect(edgeIdsOf(trackX1.segments)).toEqual(['eHX1']);
    // X2側はexitの影響を受けず、通常どおり下流まで走る
    expect(edgeIdsOf(trackX2.segments)).toEqual(['eHX2', 'eX2E']);
  });
});

describe('並走(parallelEdgeIds)×exit: 該当トラックのみ打ち切られる', () => {
  const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: -30 }, { x: 100, y: 0 }]);
  const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 30 }, { x: 100, y: 0 }]);
  const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const eAR = mk('eAR', 'A', 'R', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
  const edges = [eUW, eMW, eWA, eAR];
  const baseLanes = [
    { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eUW', 'eMW', 'eWA', 'eAR'], speed: 1, actorCount: 1 },
  ];

  it('並走フォロワー側のエッジ自体にexitを設定すると、フォロワートラックのみ打ち切られ、リーダーは通常どおり走る', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: baseLanes,
      parallelEdgeIds: new Set(['eMW']),
      endActions: new Map<string, EdgeEndAction>([['eMW', 'exit']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);

    const trackLeader = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eUW'))!;
    const trackFollower = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eMW'))!;
    expect(edgeIdsOf(trackLeader.segments)).toEqual(['eUW', 'eWA', 'eAR']);
    expect(edgeIdsOf(trackFollower.segments)).toEqual(['eMW']); // 合流後(eWA/eAR)には進まない
  });

  it('合流後の共通区間にexitを設定すると、リーダー・フォロワーの両トラックともそこで打ち切られる', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: baseLanes,
      parallelEdgeIds: new Set(['eMW']),
      endActions: new Map<string, EdgeEndAction>([['eWA', 'exit']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    for (const tl of rt[0]!.timelines) {
      const ids = edgeIdsOf(tl.segments);
      expect(ids).toContain('eWA');
      expect(ids).not.toContain('eAR'); // 誰もeARへは進まない
    }
  });
});

describe('alternate(交互分岐)×exit: そのバリアント（周）単位で打ち切られる', () => {
  it('片方の枝にexitを設定すると、その枝を選んだ周はそこで打ち切られ、連結された次の周（別の枝）は通常どおり走る', () => {
    const eHA = mk('eHA', 'H', 'A', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eHB = mk('eHB', 'H', 'B', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eAE = mk('eAE', 'A', 'E1', [{ x: 10, y: -10 }, { x: 20, y: -10 }]);
    const eBE = mk('eBE', 'B', 'E2', [{ x: 10, y: 10 }, { x: 20, y: 10 }]);
    const edges = [eHA, eHB, eAE, eBE];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([['H', 'alternate']]),
      endActions: new Map<string, EdgeEndAction>([['eHA', 'exit']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    // actorCount=1（既定）なのでラウンドロビンではなくバリアント直列連結（concat）経路
    expect(rt[0]!.variantCount).toBe(2);
    expect(rt[0]!.trackCount).toBe(1);

    const ids = edgeIdsOf(rt[0]!.timelines[0]!.segments);
    // eHA(exit)の直後にeAEは来ない（そのバリアントは打ち切り）が、
    // 連結された次のバリアント（eHB→eBE、通常どおり）はそのまま走る。
    const idxHA = ids.indexOf('eHA');
    expect(idxHA).toBeGreaterThanOrEqual(0);
    expect(ids[idxHA + 1]).not.toBe('eAE');
    expect(ids).not.toContain('eAE'); // exitが設定された枝の下流には誰も進まない
    expect(ids).toContain('eHB');
    expect(ids).toContain('eBE'); // 別バリアント（別の枝）は通常どおり最後まで走る
  });
});
