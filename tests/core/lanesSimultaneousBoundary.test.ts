// round5境界: 「同時に流す」の複合・境界ケースをVitestで固定する。
// - 同時×交互×only の三者混在合成（1ノード1モードの排他性が保たれ、各トラック内で
//   alternateバリアント連結・only枝限定が同時に成立する）
// - D&Dでレーン順を崩してもトラック走行順がtour再導出で安定する（ホップ非発生）
// - dead枝（下流ゼロ）を含む同時分岐の等長パディング境界
// これらは既存 lanesSimultaneous.test.ts（単機能）を跨いだ組合せの回帰網を張るもの。

import { describe, expect, it } from 'vitest';
import { buildLaneRuntimes, defaultRouteConfig } from '../../src/core/lanes.ts';
import type { BranchMode, EdgePath, RouteConfig, Timeline, TimelineSegment } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

function edgeIdsOf(segments: readonly TimelineSegment[]): string[] {
  return segments.filter((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge').map((s) => s.edge.id);
}

describe('同時×交互×only の三者混在合成', () => {
  // S→H(=simultaneous 2枝: X/Z)→…→K(=alternate 2枝: P/Q)…、末尾G(=only eG1)。
  const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
  const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
  const eXK = mk('eXK', 'X', 'K', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
  const eZK = mk('eZK', 'Z', 'K', [{ x: 100, y: 20 }, { x: 150, y: 0 }]);
  const eKP = mk('eKP', 'K', 'P', [{ x: 150, y: 0 }, { x: 200, y: -10 }]);
  const eKQ = mk('eKQ', 'K', 'Q', [{ x: 150, y: 0 }, { x: 200, y: 10 }]);
  const ePG = mk('ePG', 'P', 'G', [{ x: 200, y: -10 }, { x: 250, y: -10 }]);
  const eG1 = mk('eG1', 'G', 'U1', [{ x: 250, y: -10 }, { x: 300, y: -20 }]);
  const eG2 = mk('eG2', 'G', 'U2', [{ x: 250, y: -10 }, { x: 300, y: 0 }]);
  const edges = [eSH, eHX, eHZ, eXK, eZK, eKP, eKQ, ePG, eG1, eG2];

  const config: RouteConfig = {
    ...defaultRouteConfig(edges),
    branchModes: new Map<string, BranchMode>([
      ['H', 'simultaneous'],
      ['K', 'alternate'],
      ['G', { only: 'eG1' }],
    ]),
  };

  it('trackCount=2（H分裂）・variantCount=2（K交互）で各トラックが独立に成立する', () => {
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    expect(rt[0]!.variantCount).toBe(2);
    expect(rt[0]!.timelines).toHaveLength(2);
  });

  it('各トラック内: Hの選択は一貫（X系/Z系が混ざらない）、Kの両バリアント(P/Q)は連結される', () => {
    const rt = buildLaneRuntimes(edges, config);
    for (const tl of rt[0]!.timelines) {
      const ids = edgeIdsOf(tl.segments);
      const hasX = ids.includes('eHX');
      const hasZ = ids.includes('eHZ');
      expect(hasX !== hasZ).toBe(true); // 排他
      // Kのalternate(V=2)連結: eKP側の周回とeKQ側の周回が同一トラック内に両方現れる
      expect(ids).toContain('eKP');
      expect(ids).toContain('eKQ');
    }
  });

  it('only(G→eG1)が全トラック・全バリアントで一貫し、非選択枝eG2はどのトラックにも現れない', () => {
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.runnableEdges.map((e) => e.id)).not.toContain('eG2');
    for (const tl of rt[0]!.timelines) {
      expect(edgeIdsOf(tl.segments)).not.toContain('eG2');
    }
  });

  it('決定的: 三者混在でも2回呼んで深い等価', () => {
    const a = buildLaneRuntimes(edges, config);
    const b = buildLaneRuntimes(edges, config);
    expect(b).toEqual(a);
  });
});

describe('D&Dでレーン順を崩しても同時トラック走行順がtour再導出で安定する', () => {
  // ダイヤモンド S→H→(X|Z)→M→N。edgeIds順を全反転した「壊れた」レーン配置を与える。
  const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
  const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
  const eXM = mk('eXM', 'X', 'M', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
  const eZM = mk('eZM', 'Z', 'M', [{ x: 100, y: 20 }, { x: 150, y: 0 }]);
  const eMN = mk('eMN', 'M', 'N', [{ x: 150, y: 0 }, { x: 200, y: 0 }]);
  const edges = [eSH, eHX, eHZ, eXM, eZM, eMN];

  function buildWith(order: string[]): Timeline[] {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [{ id: 'lane-1', name: 'L', characterId: null, edgeIds: order, speed: 1, actorCount: 1 }],
      branchModes: new Map([['H', 'simultaneous']]),
    };
    return buildLaneRuntimes(edges, config)[0]!.timelines;
  }

  it('全反転レーン順でも各トラックはS始点から連続走行し、hopが発生しない', () => {
    const reversed = edges.map((e) => e.id).slice().reverse();
    const tls = buildWith(reversed);
    expect(tls).toHaveLength(2);
    for (const tl of tls) {
      const ids = edgeIdsOf(tl.segments);
      expect(ids[0]).toBe('eSH'); // tour再導出で始点はSに正規化される
      expect(ids).toContain('eMN'); // 合流先下流は両トラックに残る
      expect(tl.segments.some((s) => s.kind === 'hop')).toBe(false);
    }
  });

  it('レーン順（正順 vs 反転）で走行エッジ集合は不変（順序だけがtour再導出で正される）', () => {
    const forward = buildWith(edges.map((e) => e.id));
    const reversed = buildWith(edges.map((e) => e.id).slice().reverse());
    const setOf = (tls: Timeline[]) => tls.map((tl) => new Set(edgeIdsOf(tl.segments)));
    const fSets = setOf(forward).map((s) => [...s].sort().join(','));
    const rSets = setOf(reversed).map((s) => [...s].sort().join(','));
    // トラック集合（順不同）が一致する
    expect(new Set(fSets)).toEqual(new Set(rSets));
  });
});

describe('dead枝（下流ゼロ）を含む同時分岐の等長パディング境界', () => {
  // H→X1（下流なし・短い）／ H→X2→Y（下流あり・長い）
  const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 20, y: 0 }]);
  const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 20, y: 40 }]);
  const eX2 = mk('eX2', 'X2', 'Y', [{ x: 20, y: 40 }, { x: 400, y: 40 }]);
  const edges = [eH1, eH2, eX2];
  const config: RouteConfig = {
    ...defaultRouteConfig(edges),
    branchModes: new Map([['H', 'simultaneous']]),
  };

  it('短い(dead)トラックは末尾idleで最長トラックへ等長化され、長い側はfinaleで終わる', () => {
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    const durations = rt[0]!.timelines.map((tl) => tl.totalDuration);
    expect(durations[0]).toBeCloseTo(durations[1]!, 9);

    const short = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eH1'))!;
    expect(short.segments[short.segments.length - 1]!.kind).toBe('idle');

    const long = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eX2'))!;
    expect(long.segments[long.segments.length - 1]!.kind).toBe('finale');
    expect(long.segments.some((s) => s.kind === 'idle')).toBe(false);
  });

  it('idle区間はfinaleの後に付き、totalDurationにちょうど接する（境界の連続性）', () => {
    const rt = buildLaneRuntimes(edges, config);
    const short = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eH1'))!;
    const idle = short.segments[short.segments.length - 1]!;
    const prev = short.segments[short.segments.length - 2]!;
    expect(idle.kind).toBe('idle');
    expect(prev.kind).toBe('finale'); // idleは各バリアント末尾finaleのさらに後ろ
    // 時間軸が隙間なく連続する
    expect(idle.t0).toBeCloseTo(prev.t1, 9);
    expect(idle.t1).toBeCloseTo(short.totalDuration, 9);
  });
});
