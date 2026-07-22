// round5: 分岐4モードのうち「同時に流す」（'simultaneous'）のVitestテスト。
// enumerateTrackChoiceMaps（トラック列挙・dedupe・クランプ・枝カバレッジ保証）と
// buildLaneRuntimes（並行トラックTimeline構築・等長パディング・交互との混在）を固定する。

import { describe, expect, it } from 'vitest';
import { computeTourPlan } from '../../src/core/traversal.ts';
import {
  buildLaneRuntimes,
  countVariants,
  defaultRouteConfig,
  enumerateTrackChoiceMaps,
} from '../../src/core/lanes.ts';
import { SIMULTANEOUS_TRACK_MAX } from '../../src/core/constants.ts';
import type { BranchMode, EdgePath, RouteConfig, TimelineSegment } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

function edgeIdsOf(segments: readonly TimelineSegment[]): string[] {
  return segments.filter((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge').map((s) => s.edge.id);
}

describe('enumerateTrackChoiceMaps: 単一ノードk枝→kトラック', () => {
  it('3枝の同時分岐ノードは3トラックに分裂する', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH3 = mk('eH3', 'H', 'X3', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const laneEdges = [eH1, eH2, eH3];
    const branchModes = new Map<string, BranchMode>([['H', 'simultaneous']]);
    const maps = enumerateTrackChoiceMaps(laneEdges, branchModes);
    expect(maps).toHaveLength(3);
    const chosen = new Set(maps.map((m) => m.get('H')));
    expect(chosen).toEqual(new Set(['eH1', 'eH2', 'eH3']));
  });

  it('simultaneousノードが無ければトラック1本（空Map）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const maps = enumerateTrackChoiceMaps([eAB], new Map());
    expect(maps).toHaveLength(1);
    expect(maps[0]!.size).toBe(0);
  });
});

describe('enumerateTrackChoiceMaps: 独立2ノード2×2→4トラック', () => {
  it('相互に無関係な2つの同時分岐ノードは直積4トラックになる', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eK1 = mk('eK1', 'K', 'Y1', [{ x: 100, y: 0 }, { x: 110, y: -10 }]);
    const eK2 = mk('eK2', 'K', 'Y2', [{ x: 100, y: 0 }, { x: 110, y: 10 }]);
    const laneEdges = [eH1, eH2, eK1, eK2];
    const branchModes = new Map<string, BranchMode>([
      ['H', 'simultaneous'],
      ['K', 'simultaneous'],
    ]);
    const maps = enumerateTrackChoiceMaps(laneEdges, branchModes);
    expect(maps).toHaveLength(4);
    const keys = new Set(maps.map((m) => `${m.get('H')}|${m.get('K')}`));
    expect(keys).toEqual(new Set(['eH1|eK1', 'eH1|eK2', 'eH2|eK1', 'eH2|eK2']));
  });
});

describe('enumerateTrackChoiceMaps: ネスト2×2→dedupe後3トラック', () => {
  it('上流の選択が下流分岐を到達不能にするネスト構成は3トラックへdedupeされる', () => {
    // H→X or H→Z（simultaneous）。Xの下流にさらにX→Y1/X→Y2（simultaneous）。
    // Z側にはY相当の分岐が無いため、Z選択時はY1/Y2どちらを選んでも同じ結果になりdedupeされる。
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
    const eXY1 = mk('eXY1', 'X', 'Y1', [{ x: 50, y: -20 }, { x: 100, y: -30 }]);
    const eXY2 = mk('eXY2', 'X', 'Y2', [{ x: 50, y: -20 }, { x: 100, y: -10 }]);
    const laneEdges = [eHX, eHZ, eXY1, eXY2];
    const branchModes = new Map<string, BranchMode>([
      ['H', 'simultaneous'],
      ['X', 'simultaneous'],
    ]);
    const maps = enumerateTrackChoiceMaps(laneEdges, branchModes);
    expect(maps).toHaveLength(3);
  });
});

describe('ダイヤモンド図でトラック間prefix一致＆分裂t0一致', () => {
  it('分岐点までのセグメント列が完全一致し、分岐セグメントのt0も一致する', () => {
    const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
    const eXM = mk('eXM', 'X', 'M', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
    const eZM = mk('eZM', 'Z', 'M', [{ x: 100, y: 20 }, { x: 150, y: 0 }]);
    const eMN = mk('eMN', 'M', 'N', [{ x: 150, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eSH, eHX, eHZ, eXM, eZM, eMN];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', 'simultaneous']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    expect(rt[0]!.timelines).toHaveLength(2);

    const [tlA, tlB] = rt[0]!.timelines as [import('../../src/core/types.ts').Timeline, import('../../src/core/types.ts').Timeline];
    // 共通prefix: 分岐(H)到達までのセグメント（edge(eSH)・pause(H)・transit(H内)）が完全一致
    const prefixLen = 3;
    for (let i = 0; i < prefixLen; i++) {
      expect(tlA.segments[i]).toEqual(tlB.segments[i]);
    }
    // 分岐セグメント自体のt0は一致するが、内容（選んだ枝）は異なる
    const branchSegA = tlA.segments[prefixLen]!;
    const branchSegB = tlB.segments[prefixLen]!;
    expect(branchSegA.t0).toBeCloseTo(branchSegB.t0, 9);
    expect(branchSegA.kind).toBe('edge');
    expect(branchSegB.kind).toBe('edge');
    if (branchSegA.kind === 'edge' && branchSegB.kind === 'edge') {
      expect(branchSegA.edge.id).not.toBe(branchSegB.edge.id);
      expect([branchSegA.edge.id, branchSegB.edge.id].sort()).toEqual(['eHX', 'eHZ']);
    }
    // 合流先ノードMの下流(eMN)は両トラックに残る
    expect(edgeIdsOf(tlA.segments)).toContain('eMN');
    expect(edgeIdsOf(tlB.segments)).toContain('eMN');
  });
});

describe('tour順導出でホップアーティファクトが消える', () => {
  it('合流のあるレーン順（下流エッジが分岐前に並ぶ配置）でも、走行順に不自然なホップが出ない', () => {
    // S→A→(B→D|C→D)→E。レーン順を意図的に「B分岐を先に辿った後Cへ戻る」DFS順
    // [eSA, eAB, eBD, eDE, eAC, eCD] にする（round5計画書で実測された合流型の
    // アーティファクト再現条件そのもの）。naive「レーン順フィルタ」だとC選択時に
    // eDEがeACより先に来てしまい、A→Dへ不自然にホップする。
    const eSA = mk('eSA', 'S', 'A', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eAB = mk('eAB', 'A', 'B', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
    const eBD = mk('eBD', 'B', 'D', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
    const eDE = mk('eDE', 'D', 'E', [{ x: 150, y: 0 }, { x: 200, y: 0 }]);
    const eAC = mk('eAC', 'A', 'C', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
    const eCD = mk('eCD', 'C', 'D', [{ x: 100, y: 20 }, { x: 150, y: 0 }]);
    const edges = [eSA, eAB, eBD, eDE, eAC, eCD];

    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [{ id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: edges.map((e) => e.id), speed: 1, actorCount: 1 }],
      branchModes: new Map([['A', 'simultaneous']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);

    // C選択トラック（eAB/eBDを含まずeACを含む方）を特定する
    const cTrack = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eAC'))!;
    expect(cTrack).toBeDefined();
    const order = edgeIdsOf(cTrack.segments);
    // 正しい走行順: S→A→C→D→E（eDEがeACより先に来る"ホップ"アーティファクトが無い）
    expect(order).toEqual(['eSA', 'eAC', 'eCD', 'eDE']);
    // hopセグメントが1つも無い（合流のホップ跳躍が解消されている）
    expect(cTrack.segments.some((s) => s.kind === 'hop')).toBe(false);
  });
});

describe('パディング後全トラック等長＆末尾idle', () => {
  it('短い枝のトラックは末尾にidleが付与され、全トラックが最長トラックへ等長化される', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 50, y: -10 }]); // 短い
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 500, y: 10 }]); // 長い
    const edges = [eH1, eH2];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', 'simultaneous']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    const durations = rt[0]!.timelines.map((tl) => tl.totalDuration);
    // 全トラックが同一の（最長の）尺に揃う
    expect(durations[0]).toBeCloseTo(durations[1]!, 9);

    const shortTrack = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eH1'))!;
    const lastSeg = shortTrack.segments[shortTrack.segments.length - 1]!;
    expect(lastSeg.kind).toBe('idle');
    expect(lastSeg.t1).toBeCloseTo(shortTrack.totalDuration, 9);

    const longTrack = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eH2'))!;
    // 最長トラック自身にはidleが付与されない（no-op）
    expect(longTrack.segments.some((s) => s.kind === 'idle')).toBe(false);
  });
});

describe('3×3=9→8クランプ＋枝カバレッジ保証', () => {
  it('独立した3枝×3枝の同時分岐は9通りのうち8つにクランプされ、枝カバレッジは保たれる', () => {
    const eN1a = mk('eN1a', 'N1', 'A1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eN1b = mk('eN1b', 'N1', 'A2', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eN1c = mk('eN1c', 'N1', 'A3', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eN2a = mk('eN2a', 'N2', 'B1', [{ x: 100, y: 0 }, { x: 110, y: -10 }]);
    const eN2b = mk('eN2b', 'N2', 'B2', [{ x: 100, y: 0 }, { x: 110, y: 0 }]);
    const eN2c = mk('eN2c', 'N2', 'B3', [{ x: 100, y: 0 }, { x: 110, y: 10 }]);
    const laneEdges = [eN1a, eN1b, eN1c, eN2a, eN2b, eN2c];
    const branchModes = new Map<string, BranchMode>([
      ['N1', 'simultaneous'],
      ['N2', 'simultaneous'],
    ]);
    const maps = enumerateTrackChoiceMaps(laneEdges, branchModes);
    expect(maps.length).toBeLessThanOrEqual(9);
    expect(maps.length).toBe(8); // dedupeなし(9通り全て別edgeセット)→SIMULTANEOUS_TRACK_MAX(8)へクランプ

    // 枝カバレッジ: N1/N2それぞれの全選択肢が、クランプ後も最低1トラックに現れる
    for (const id of ['eN1a', 'eN1b', 'eN1c']) {
      expect(maps.some((m) => m.get('N1') === id)).toBe(true);
    }
    for (const id of ['eN2a', 'eN2b', 'eN2c']) {
      expect(maps.some((m) => m.get('N2') === id)).toBe(true);
    }
  });

  it('単一ノード9枝の同時分岐はクランプ後も明示的なカバレッジ追加でトラック数がSIMULTANEOUS_TRACK_MAXを超える', () => {
    // 単一グループの9通りは全て別edgeセット（dedupeされない）ため、素朴なslice(0,8)では
    // 9番目の枝が完全に脱落する。カバレッジ保証がそれを1本追加で救うことを固定する。
    const outs = Array.from({ length: 9 }, (_, i) => mk(`e9-${i}`, 'N9', `T9-${i}`, [{ x: 0, y: 0 }, { x: i, y: 1 }]));
    const branchModes = new Map<string, BranchMode>([['N9', 'simultaneous']]);
    const maps = enumerateTrackChoiceMaps(outs, branchModes);
    expect(maps.length).toBe(SIMULTANEOUS_TRACK_MAX + 1); // 8(クランプ) + 1(カバレッジ追加)
    for (const e of outs) {
      expect(maps.some((m) => m.get('N9') === e.id)).toBe(true);
    }
  });
});

describe('交互×同時混在: 各トラックがV連結される', () => {
  it('simultaneousノードで分裂した各トラックの内部で、alternateノードのバリアントが連結される', () => {
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
    const eXK = mk('eXK', 'X', 'K', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
    const eZK = mk('eZK', 'Z', 'K', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
    const eKP = mk('eKP', 'K', 'P', [{ x: 100, y: 0 }, { x: 150, y: -10 }]);
    const eKQ = mk('eKQ', 'K', 'Q', [{ x: 100, y: 0 }, { x: 150, y: 10 }]);
    const edges = [eHX, eHZ, eXK, eZK, eKP, eKQ];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([
        ['H', 'simultaneous'],
        ['K', 'alternate'],
      ]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    expect(rt[0]!.variantCount).toBe(2);
    expect(rt[0]!.timelines).toHaveLength(2);

    for (const tl of rt[0]!.timelines) {
      const ids = edgeIdsOf(tl.segments);
      // Hの選択（X系かZ系）は1トラック内で一貫している（両方混ざらない）
      const hasX = ids.includes('eHX');
      const hasZ = ids.includes('eHZ');
      expect(hasX !== hasZ).toBe(true);
      // Kのバリアント(V=2)が連結され、両方のK枝(eKP/eKQ)が同一トラック内に現れる
      expect(ids).toContain('eKP');
      expect(ids).toContain('eKQ');
    }
  });
});

describe('dedupe・列挙の決定性', () => {
  it('同一入力でenumerateTrackChoiceMapsを2回呼んでも深い等価', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eH3 = mk('eH3', 'H', 'X3', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const branchModes = new Map<string, BranchMode>([['H', 'simultaneous']]);
    const a = enumerateTrackChoiceMaps([eH1, eH2, eH3], branchModes);
    const b = enumerateTrackChoiceMaps([eH1, eH2, eH3], branchModes);
    expect(b).toEqual(a);
  });

  it('buildLaneRuntimesも同一入力で2回呼んでも深い等価（トラック順・内容とも決定的）', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const edges = [eH1, eH2];
    const config: RouteConfig = { ...defaultRouteConfig(edges), branchModes: new Map([['H', 'simultaneous']]) };
    const a = buildLaneRuntimes(edges, config);
    const b = buildLaneRuntimes(edges, config);
    expect(b).toEqual(a);
  });
});

describe('countVariants×simultaneous: alternateグループのみ対象（simultaneousは無視される）', () => {
  it('simultaneousモードのノードはcountVariantsのバリアント計算に含まれない', () => {
    const eH1 = mk('eH1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eH2 = mk('eH2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const branchModes = new Map<string, BranchMode>([['H', 'simultaneous']]);
    expect(countVariants([eH1, eH2], branchModes)).toBe(1);
  });
});

describe('computeTourPlan回帰: simultaneous導入前後でsequential挙動が不変', () => {
  it('branchModesが空ならbuildLaneRuntimesはcomputeTourPlan順の単一トラック（従来どおり）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eAB, eBC];
    const rt = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    expect(rt[0]!.trackCount).toBe(1);
    expect(edgeIdsOf(rt[0]!.timelines[0]!.segments)).toEqual(computeTourPlan(edges).edgeOrder);
  });
});
