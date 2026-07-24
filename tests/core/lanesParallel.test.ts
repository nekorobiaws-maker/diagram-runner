// round: 並走機能（RouteConfig.parallelEdgeIds）のVitestテスト。
// computeParallelGroups（グループ導出）・enumerateParallelExclusions（トラック除外集合の列挙）・
// buildLaneRuntimes（並走トラックのTimeline構築・他モードとの積・回帰ゼロ）・computeLaneNumbering
// （①①共有）・設定操作（setEdgeParallel/moveEdge/removeLaneのフラグ解除規則）を固定する。
// lanesSimultaneous.test.tsのmk/edgeIdsOfヘルパーを踏襲する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import {
  addLane,
  buildLaneRuntimes,
  computeLaneNumbering,
  computeParallelGroups,
  defaultRouteConfig,
  enumerateParallelExclusions,
  moveEdge,
  moveEdgesToLane,
  moveEdgesToNewLane,
  removeLane,
  setEdgeParallel,
} from '../../src/core/lanes.ts';
import { sceneAt } from '../../src/core/scene.ts';
import {
  NODE_PAUSE,
  PARALLEL_STAGGER_SECONDS,
  SIMULTANEOUS_TRACK_MAX,
  TRANSIT_MAX_DURATION,
} from '../../src/core/constants.ts';
import type { BranchMode, EdgePath, RouteConfig, Timeline, TimelineSegment } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

function edgeIdsOf(segments: readonly TimelineSegment[]): string[] {
  return segments.filter((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge').map((s) => s.edge.id);
}

// --- 1. computeParallelGroups -------------------------------------------------

describe('computeParallelGroups', () => {
  it('連続する2本のフラグ付きエッジは1グループ（サイズ2）になる', () => {
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 50 }, { x: 100, y: 0 }]);
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const runnableEdges = [eUW, eMW, eWA];
    const groups = computeParallelGroups(runnableEdges, new Set(['eMW']));
    expect(groups).toEqual([['eUW', 'eMW']]);
  });

  it('レーン先頭エッジのフラグは無視される（スロットリーダー扱い。直前が無いため単独グループはサイズ1で除外される）', () => {
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const runnableEdges = [eUW, eWA];
    const groups = computeParallelGroups(runnableEdges, new Set(['eUW']));
    expect(groups).toEqual([]);
  });

  it('リーダーがdisabledでrunnableEdgesに不在なら、フォロワーはその時点の直前の走行エッジに再結合する', () => {
    // eUW（本来のリーダー想定）は既にdisabled等でrunnableEdgesから除外済み、という前提で
    // eXW・eMWのみを渡す。eMWのフラグはeXWと結合する（決定的な再結合）。
    const eXW = mk('eXW', 'X', 'W', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 50 }, { x: 100, y: 0 }]);
    const runnableEdges = [eXW, eMW];
    const groups = computeParallelGroups(runnableEdges, new Set(['eMW']));
    expect(groups).toEqual([['eXW', 'eMW']]);
  });

  it('3本連続フラグは1つの3本グループになる', () => {
    const e1 = mk('e1', 'A', 'X', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const e2 = mk('e2', 'B', 'X', [{ x: 0, y: 5 }, { x: 10, y: -10 }]);
    const e3 = mk('e3', 'C', 'X', [{ x: 0, y: 10 }, { x: 10, y: -10 }]);
    const runnableEdges = [e1, e2, e3];
    const groups = computeParallelGroups(runnableEdges, new Set(['e2', 'e3']));
    expect(groups).toEqual([['e1', 'e2', 'e3']]);
  });

  it('parallelEdgeIdsが空なら常に空配列（従来構成）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    expect(computeParallelGroups([eAB], new Set())).toEqual([]);
  });
});

// --- 2. enumerateParallelExclusions -------------------------------------------

describe('enumerateParallelExclusions', () => {
  it('groupsが空なら[空集合]の1要素（並走なし＝トラック1本）を返す', () => {
    const exclusions = enumerateParallelExclusions([]);
    expect(exclusions).toHaveLength(1);
    expect(exclusions[0]!.size).toBe(0);
  });

  it('サイズ2×サイズ3の独立2グループは6通り（直積）を列挙する', () => {
    const groups = [
      ['a1', 'a2'],
      ['b1', 'b2', 'b3'],
    ];
    const exclusions = enumerateParallelExclusions(groups);
    expect(exclusions).toHaveLength(6);
    // 各トラックの除外集合は「非選択メンバー」の合計（1+2=3個）
    for (const excl of exclusions) {
      expect(excl.size).toBe(3);
    }
    // 全体としてa1/a2/b1/b2/b3いずれも最低1トラックで選ばれている（=除外されていない）
    for (const member of ['a1', 'a2', 'b1', 'b2', 'b3']) {
      expect(exclusions.some((excl) => !excl.has(member))).toBe(true);
    }
  });

  it('単一グループ9本は9通りのうちSIMULTANEOUS_TRACK_MAX(8)にクランプされ、カバレッジ保証で1本追加される', () => {
    const group = Array.from({ length: 9 }, (_, i) => `m${i}`);
    const exclusions = enumerateParallelExclusions([group]);
    expect(exclusions.length).toBe(SIMULTANEOUS_TRACK_MAX + 1);
    for (const m of group) {
      expect(exclusions.some((excl) => !excl.has(m))).toBe(true);
    }
  });

  it('同一入力を2回呼んでも深い等価（決定性）', () => {
    const groups = [['a1', 'a2', 'a3']];
    const a = enumerateParallelExclusions(groups);
    const b = enumerateParallelExclusions(groups);
    expect(b).toEqual(a);
  });
});

// --- 3. WAFシナリオ統合: buildLaneRuntimes -------------------------------------

describe('WAFシナリオ統合: 2本の入力が同じ番号で並走し合流後を重畳する', () => {
  it('trackCount=2、各トラックのedge列が[入力,合流後...]、スタッガーは先頭idleではなくtrackActorOffsetsの位相ずれで表現され、合流後の共有サフィックスの絶対時刻は両トラックで一致する（バグ修正: sink重なり回避）', () => {
    // WAFサンプルと同じく入りエッジ2本を左右対称（同じ長さ）にする。合流後の共有サフィックス
    // （eWA→eAR）と共通到達点（sink=R）を持ち、旧実装で重なりが発生していた構成を再現する。
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: -30 }, { x: 100, y: 0 }]); // 長さ√(100²+30²)
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 30 }, { x: 100, y: 0 }]); // eUWと同じ長さ（対称）
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eAR = mk('eAR', 'A', 'R', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const edges = [eUW, eMW, eWA, eAR];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        {
          id: 'lane-1',
          name: 'レーン1',
          characterId: null,
          edgeIds: ['eUW', 'eMW', 'eWA', 'eAR'],
          speed: 1,
          actorCount: 1,
        },
      ],
      parallelEdgeIds: new Set(['eMW']),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    expect(rt[0]!.timelines).toHaveLength(2);

    const idxU = rt[0]!.timelines.findIndex((tl) => edgeIdsOf(tl.segments).includes('eUW'));
    const idxM = rt[0]!.timelines.findIndex((tl) => edgeIdsOf(tl.segments).includes('eMW'));
    expect(idxU).toBeGreaterThanOrEqual(0);
    expect(idxM).toBeGreaterThanOrEqual(0);
    const trackU = rt[0]!.timelines[idxU]!;
    const trackM = rt[0]!.timelines[idxM]!;
    expect(edgeIdsOf(trackU.segments)).toEqual(['eUW', 'eWA', 'eAR']);
    expect(edgeIdsOf(trackM.segments)).toEqual(['eMW', 'eWA', 'eAR']);

    // 【バグ修正】スタッガーはTimelineへ焼き込まない。両トラックとも先頭は即時のedge（t0=0）で、
    // 先頭idle（旧prependIdle方式）は存在しない。
    expect(trackU.segments[0]!.kind).toBe('edge');
    expect(trackU.segments[0]!.t0).toBeCloseTo(0, 9);
    expect(trackM.segments[0]!.kind).toBe('edge');
    expect(trackM.segments[0]!.t0).toBeCloseTo(0, 9);

    // 入りエッジが対称（同じ長さ）なので、合流後の共有サフィックス（eWA）の絶対時刻は
    // 両トラックで一致する。ここが旧実装では「フォロワーが末尾idleでsinkに静止したリーダーへ
    // 重なる」原因だった。分離は下のtrackActorOffsetsの位相ずれだけで表現する。
    const trackUWaSeg = trackU.segments.find((s) => s.kind === 'edge' && s.edge.id === 'eWA')!;
    const trackMWaSeg = trackM.segments.find((s) => s.kind === 'edge' && s.edge.id === 'eWA')!;
    expect(trackMWaSeg.t0).toBeCloseTo(trackUWaSeg.t0, 9);

    // 周回長（totalDuration）は全トラック一致（等長化・同一周期の維持）。
    expect(trackU.totalDuration).toBeCloseTo(trackM.totalDuration, 9);

    // スタッガーはtrackActorOffsetsに乗る。リーダー（eUW側=parallelIndex 0）はオフセット0のため
    // 従来経路のnull、フォロワー（eMW側=parallelIndex 1）は[PARALLEL_STAGGER_SECONDS]（speed=1）。
    const offU = rt[0]!.trackActorOffsets[idxU];
    const offM = rt[0]!.trackActorOffsets[idxM];
    expect(offU).toBeNull();
    expect(offM).not.toBeNull();
    expect(offM!).toHaveLength(1);
    expect(offM![0]!).toBeCloseTo(PARALLEL_STAGGER_SECONDS, 9);
  });

  it('合流後もsink重なりが起きない: sceneAtで両トラックの実座標を周回全域でサンプリングし、2キャラが決して同一点に重ならない（旧実装は周回境界のsink=Rで距離0に張り付いていた）', () => {
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: -30 }, { x: 100, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 30 }, { x: 100, y: 0 }]);
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eAR = mk('eAR', 'A', 'R', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const edges = [eUW, eMW, eWA, eAR];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eUW', 'eMW', 'eWA', 'eAR'], speed: 1, actorCount: 1 },
      ],
      parallelEdgeIds: new Set(['eMW']),
    };
    const rt = buildLaneRuntimes(edges, config);
    const timelines = rt[0]!.timelines as Timeline[];
    const offsets = rt[0]!.trackActorOffsets;
    const N = rt[0]!.effectiveActorCount;
    const T = timelines[0]!.totalDuration;

    // 実描画（renderSceneFrame）と同じく、各トラックへ対応するtrackActorOffsetsを渡してsceneAtする。
    let minDist = Infinity;
    let minAtSink = Infinity; // 周回境界付近（リーダーがsink=Rへ到達する終盤）に限定した最小距離
    const STEPS = 240;
    for (let i = 0; i <= STEPS; i++) {
      const t = (T * i) / STEPS;
      const p0 = sceneAt(t, timelines[0]!, 0, N, offsets[0] ?? undefined).actor;
      const p1 = sceneAt(t, timelines[1]!, 0, N, offsets[1] ?? undefined).actor;
      const d = Math.hypot(p0.x - p1.x, p0.y - p1.y);
      minDist = Math.min(minDist, d);
      if (t >= T * 0.85) minAtSink = Math.min(minAtSink, d);
    }

    // 旧実装はsink（R=(300,0)）でリーダーが末尾idle静止し、フォロワーが重なって距離≈0だった。
    // 修正後は位相オフセットで連続ループするため、周回全域で明確に分離している。
    expect(minDist).toBeGreaterThan(10);
    // 周回終端（旧バグの震源）でも重ならない。
    expect(minAtSink).toBeGreaterThan(20);
  });

  it('並走なし（parallelEdgeIdsが空）はstaggerが一切適用されず、先頭segmentは常にedge（回帰）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eAB, eBC];
    const rt = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    expect(rt[0]!.trackCount).toBe(1);
    expect(rt[0]!.timelines[0]!.segments[0]!.kind).toBe('edge');
    expect(rt[0]!.timelines[0]!.segments[0]!.t0).toBeCloseTo(0, 9);
  });
});

// --- 4. 途中グループの下流刈り込み・only/ノード除外との併用 -----------------------

describe('並走グループの下流刈り込み（非合流ケース）', () => {
  it('非選択リーダー/フォロワーの専属下流も一緒に刈り込まれる', () => {
    const eAL = mk('eAL', 'A', 'L', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eBF = mk('eBF', 'B', 'F', [{ x: 0, y: 10 }, { x: 10, y: 10 }]);
    const eLL2 = mk('eLL2', 'L', 'L2', [{ x: 10, y: -10 }, { x: 20, y: -10 }]);
    const eFF2 = mk('eFF2', 'F', 'F2', [{ x: 10, y: 10 }, { x: 20, y: 10 }]);
    const edges = [eAL, eBF, eLL2, eFF2];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        {
          id: 'lane-1',
          name: 'レーン1',
          characterId: null,
          edgeIds: ['eAL', 'eBF', 'eLL2', 'eFF2'],
          speed: 1,
          actorCount: 1,
        },
      ],
      parallelEdgeIds: new Set(['eBF']),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);

    const trackL = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eAL'))!;
    const trackF = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments).includes('eBF'))!;
    expect(edgeIdsOf(trackL.segments)).toEqual(['eAL', 'eLL2']);
    expect(edgeIdsOf(trackF.segments)).toEqual(['eBF', 'eFF2']);
  });
});

describe('only/ノード除外との併用', () => {
  it('ノード除外でリーダーが候補から消えると、フラグはレーン先頭扱いになり並走グループが形成されない', () => {
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 50 }, { x: 100, y: 0 }]);
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eUW, eMW, eWA];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eUW', 'eMW', 'eWA'], speed: 1, actorCount: 1 },
      ],
      parallelEdgeIds: new Set(['eMW']),
      excludedNodeIds: new Set(['U']), // eUWが候補から消える
    };
    const rt = buildLaneRuntimes(edges, config);
    // eUWが除外され、runnableEdges先頭がeMWになる→フラグは無視される（スロットリーダー扱い）
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(['eMW', 'eWA']);
    expect(rt[0]!.trackCount).toBe(1);
  });

  it('only選択で並走メンバーの片方が非選択枝側に落ちても矛盾なく構築される（onlyが優先）', () => {
    // H→X(only選択) / H→Z（非選択）。eZW（フラグ）はZ経由でHの非選択枝に属するため
    // resolveOnlyChoices由来のrunnableEdgesから消え、eUW→Wの並走相手が居なくなる。
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
    const eUW = mk('eUW', 'U', 'W', [{ x: 100, y: 0 }, { x: 150, y: 0 }]);
    const eZW = mk('eZW', 'Z', 'W', [{ x: 50, y: 20 }, { x: 150, y: 0 }]);
    const edges = [eHX, eHZ, eUW, eZW];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        {
          id: 'lane-1',
          name: 'レーン1',
          characterId: null,
          edgeIds: ['eHX', 'eHZ', 'eUW', 'eZW'],
          speed: 1,
          actorCount: 1,
        },
      ],
      branchModes: new Map<string, BranchMode>([['H', { only: 'eHX' }]]),
      parallelEdgeIds: new Set(['eZW']),
    };
    const rt = buildLaneRuntimes(edges, config);
    // eHZ/eZWはonly(eHX)により候補から落ち、runnableEdgesは[eHX, eUW]のみ→並走グループなし
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(['eHX', 'eUW']);
    expect(rt[0]!.trackCount).toBe(1);
  });
});

// --- 5. simultaneous分岐との積・alternate×actorCount>1との共存 -------------------

describe('simultaneous分岐との積', () => {
  it('同時分岐2トラック×並走2トラックで4トラックになる', () => {
    const eHX1 = mk('eHX1', 'H', 'X1', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eHX2 = mk('eHX2', 'H', 'X2', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eUW = mk('eUW', 'U', 'W', [{ x: 100, y: 0 }, { x: 110, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 100, y: 20 }, { x: 110, y: 0 }]);
    const edges = [eHX1, eHX2, eUW, eMW];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        {
          id: 'lane-1',
          name: 'レーン1',
          characterId: null,
          edgeIds: ['eHX1', 'eHX2', 'eUW', 'eMW'],
          speed: 1,
          actorCount: 1,
        },
      ],
      branchModes: new Map<string, BranchMode>([['H', 'simultaneous']]),
      parallelEdgeIds: new Set(['eMW']),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(4);
    // 4トラックとも、eHX1/eHX2のいずれか1本とeUW/eMWのいずれか1本ずつを持つ
    for (const tl of rt[0]!.timelines) {
      const ids = edgeIdsOf(tl.segments);
      const hasX1 = ids.includes('eHX1');
      const hasX2 = ids.includes('eHX2');
      const hasU = ids.includes('eUW');
      const hasM = ids.includes('eMW');
      expect(hasX1 !== hasX2).toBe(true);
      expect(hasU !== hasM).toBe(true);
    }
  });
});

describe('alternate×actorCount>1（ラウンドロビン）との共存', () => {
  it('ラウンドロビン分割（V=2）×並走（2トラック）で4トラックに展開される', () => {
    const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const eUW = mk('eUW', 'U', 'W', [{ x: 100, y: 0 }, { x: 110, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 100, y: 20 }, { x: 110, y: 0 }]);
    const edges = [eHX, eHZ, eUW, eMW];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        {
          id: 'lane-1',
          name: 'レーン1',
          characterId: null,
          edgeIds: ['eHX', 'eHZ', 'eUW', 'eMW'],
          speed: 1,
          actorCount: 4,
        },
      ],
      branchModes: new Map<string, BranchMode>([['H', 'alternate']]),
      parallelEdgeIds: new Set(['eMW']),
    };
    const rt = buildLaneRuntimes(edges, config);
    // variantCount=2、roundRobin=true（actorCount=4>1）、usedVariantCount=2
    // parallelTrackCount=2 → rawTracks = 1(simTrackCount) × 2(parallel) × 2(variant) = 4
    expect(rt[0]!.variantCount).toBe(2);
    expect(rt[0]!.trackCount).toBe(4);
    // ラウンドロビン由来のトラックは全てtrackActorOffsetsが非nullになる
    expect(rt[0]!.trackActorOffsets.every((o) => o != null)).toBe(true);
  });
});

// --- バグ1修正: 交互分岐が並走キャラに効く（連続出発の2キャラが別々の枝へ） -----------------

describe('バグ1: 並走×交互分岐で2トラックが別々の枝へ振り分けられる', () => {
  // 並走2本（正規eUW/攻撃eMW）→合流W→eWA→分岐ノードA（ALB相当・alternate。2本の出エッジ
  // eAX/eAY）。actorCount=1（既定）なのでroundRobinではなくconcat（周回交互）経路を通る。
  // 旧実装は両並走トラックが同一のバリアント順（先頭v=0）を共有し、連続出発する2キャラが
  // そろって同じ枝（eAX）へ流れていた。修正後は並走トラックindexぶんバリアント割当を回転させ、
  // 先に出るリーダー（parallelIndex 0）がeAX、次に出るフォロワー（parallelIndex 1）がeAYと
  // 別々の枝から始まる。
  const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: -30 }, { x: 100, y: 0 }]);
  const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 30 }, { x: 100, y: 0 }]);
  const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const eAX = mk('eAX', 'A', 'X', [{ x: 200, y: 0 }, { x: 300, y: -40 }]);
  const eAY = mk('eAY', 'A', 'Y', [{ x: 200, y: 0 }, { x: 300, y: 40 }]);
  const edges = [eUW, eMW, eWA, eAX, eAY];
  const config: RouteConfig = {
    ...defaultRouteConfig(edges),
    lanes: [
      { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eUW', 'eMW', 'eWA', 'eAX', 'eAY'], speed: 1, actorCount: 1 },
    ],
    branchModes: new Map<string, BranchMode>([['A', 'alternate']]),
    parallelEdgeIds: new Set(['eMW']),
  };

  /** トラックのエッジ列で最初に登場する分岐枝（eAX/eAY）を返す＝そのトラックが最初に走る枝 */
  const firstForkEdge = (segments: readonly TimelineSegment[]): string | null =>
    edgeIdsOf(segments).find((id) => id === 'eAX' || id === 'eAY') ?? null;

  it('交互分岐が並走トラックに効き、2トラックが別々の枝から始まる（旧実装は両方eAX）', () => {
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.variantCount).toBe(2);
    expect(rt[0]!.trackCount).toBe(2);

    // リーダー=正規(eUW)側=parallelIndex 0、フォロワー=攻撃(eMW)側=parallelIndex 1。
    const leader = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments)[0] === 'eUW')!;
    const follower = rt[0]!.timelines.find((tl) => edgeIdsOf(tl.segments)[0] === 'eMW')!;
    expect(leader).toBeDefined();
    expect(follower).toBeDefined();

    const leaderFork = firstForkEdge(leader.segments);
    const followerFork = firstForkEdge(follower.segments);
    // 両トラックとも最初にどちらかの枝を走り、かつ互いに異なる枝から始まる（＝交互が効いている）。
    expect(leaderFork).not.toBeNull();
    expect(followerFork).not.toBeNull();
    expect(leaderFork).not.toBe(followerFork);

    // 各トラックは周回全体では両方の枝を1回ずつ走る（周回交互＝concatバリアント連結の維持）。
    for (const tl of [leader, follower]) {
      const ids = edgeIdsOf(tl.segments);
      expect(ids.filter((id) => id === 'eAX')).toHaveLength(1);
      expect(ids.filter((id) => id === 'eAY')).toHaveLength(1);
    }
  });

  it('並走なし（交互分岐のみ）の周回交互は従来と完全一致（回帰の砦）', () => {
    // parallelEdgeIdsを空にしただけの構成。並走トラック回転（バグ1修正）はisParallel=falseで
    // 無効化され、単一トラックがconcat[v0=eAX, v1=eAY]の従来どおりの順で連結される。
    const noParallel: RouteConfig = { ...config, parallelEdgeIds: new Set<string>() };
    const rt = buildLaneRuntimes(edges, noParallel);
    expect(rt[0]!.trackCount).toBe(1);
    // eUW/eMWは合流Wへ入る2本で、いずれもレーン先頭群。単一トラックの最初の枝はv0側=eAX。
    expect(firstForkEdge(rt[0]!.timelines[0]!.segments)).toBe('eAX');
  });
});

// --- バグ2修正: 合流後の共有サフィックスでトラック間の分離（滞留共鳴）が維持される -----------

describe('バグ2: 共有サフィックスでトラック間の時刻差Δが分離を保つ（ノード滞留共鳴の回帰テスト）', () => {
  // 合流ノードAが「pause(NODE_PAUSE) + transit」の滞留を持つ構成を再現する。入りエッジと
  // 合流後エッジの接続点座標は一致する（eUW/eMW→W(100,0)、eWA→A(200,0)、eAR→R(300,0)）が、
  // buildTimelineはノードid一致で必ずtransit（from==toでもTRANSIT_MIN_DURATION=0.2秒）を挿入する
  // ため、各合流ノードの滞留は pause0.3 + transit0.2 = 0.5秒になる。旧スタッガー0.5秒はこれと
  // 一致し、リーダーがノードAを発つ瞬間にフォロワーが距離0で重なっていた（ユーザー報告の震源）。
  const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: -30 }, { x: 100, y: 0 }]);
  const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 30 }, { x: 100, y: 0 }]);
  const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const eAR = mk('eAR', 'A', 'R', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
  const edges = [eUW, eMW, eWA, eAR];
  const config: RouteConfig = {
    ...defaultRouteConfig(edges),
    lanes: [
      { id: 'lane-1', name: 'レーン1', characterId: null, edgeIds: ['eUW', 'eMW', 'eWA', 'eAR'], speed: 1, actorCount: 1 },
    ],
    parallelEdgeIds: new Set(['eMW']),
  };

  it('スタッガーΔは1ノードの最大滞留（NODE_PAUSE+TRANSIT_MAX_DURATION）を上回る設計になっている', () => {
    // 根本原因の不変条件: Δ ≦ ノード滞留 だと共鳴する。Δ > 最大滞留 を構造的に保証する。
    expect(PARALLEL_STAGGER_SECONDS).toBeGreaterThan(NODE_PAUSE + TRANSIT_MAX_DURATION);
  });

  it('合流ノードAでリーダーが発つ瞬間もフォロワーは同点に重ならない（旧実装は距離0）', () => {
    const rt = buildLaneRuntimes(edges, config);
    const tls = rt[0]!.timelines as Timeline[];
    const offsets = rt[0]!.trackActorOffsets;
    const N = rt[0]!.effectiveActorCount;
    const T = tls[0]!.totalDuration;

    // フォロワーのオフセット＝Δ（共有サフィックス上でトラック間の時刻差Δが一定に保たれる）。
    const followerIdx = rt[0]!.timelines.findIndex((tl) => edgeIdsOf(tl.segments)[0] === 'eMW');
    expect(offsets[followerIdx]).not.toBeNull();
    expect(offsets[followerIdx]![0]!).toBeCloseTo(PARALLEL_STAGGER_SECONDS, 9);

    // 共有サフィックス（eWA→eAR）を走る時間帯を高解像度でサンプリングし、2キャラが常に閾値以上
    // 離れていることを確認する（滞留共鳴が消えたこと）。旧実装ではノードAでの1瞬に距離≈0だった。
    let minOnSuffix = Infinity;
    const STEPS = 4000;
    for (let i = 0; i <= STEPS; i++) {
      const t = (T * i) / STEPS;
      const s0 = sceneAt(t, tls[0]!, 0, N, offsets[0] ?? undefined);
      const s1 = sceneAt(t, tls[1]!, 0, N, offsets[1] ?? undefined);
      const onShared = (id: string | null) => id === 'eWA' || id === 'eAR';
      // 両者が共有サフィックスに載っている時間帯に限定して距離を評価する。
      if (onShared(s0.activeEdgeId) || onShared(s1.activeEdgeId)) {
        minOnSuffix = Math.min(minOnSuffix, Math.hypot(s0.actor.x - s1.actor.x, s0.actor.y - s1.actor.y));
      }
    }
    expect(minOnSuffix).toBeGreaterThan(10);
  });
});

// --- 6. computeLaneNumbering: 並走フラグ ----------------------------------------

describe('computeLaneNumbering: 並走フラグ', () => {
  it('並走フラグ付きエッジは直前エッジと同じ番号を共有し、後続の番号がシフトする', () => {
    const eUW = mk('eUW', 'U', 'W', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eMW = mk('eMW', 'M', 'W', [{ x: 0, y: 50 }, { x: 100, y: 0 }]);
    const eWA = mk('eWA', 'W', 'A', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const laneEdges = [eUW, eMW, eWA];
    const numbering = computeLaneNumbering(laneEdges, new Map(), new Set(['eMW']));
    expect(numbering.get('eUW')).toBe(1);
    expect(numbering.get('eMW')).toBe(1);
    expect(numbering.get('eWA')).toBe(2);
  });

  it('レーン先頭のフラグは無視され、通常どおり1から採番される', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
    const laneEdges = [eAB, eBC];
    const numbering = computeLaneNumbering(laneEdges, new Map(), new Set(['eAB']));
    expect(numbering.get('eAB')).toBe(1);
    expect(numbering.get('eBC')).toBe(2);
  });

  it('第3引数省略時は従来と完全互換（並走なしの既存呼び出しを壊さない）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
    const laneEdges = [eAB, eBC];
    const withoutArg = computeLaneNumbering(laneEdges, new Map());
    const withEmptySet = computeLaneNumbering(laneEdges, new Map(), new Set());
    expect(withoutArg).toEqual(withEmptySet);
    expect(withoutArg.get('eAB')).toBe(1);
    expect(withoutArg.get('eBC')).toBe(2);
  });
});

// --- 7. setEdgeParallel/moveEdge/removeLane のフラグ解除規則 ---------------------

describe('setEdgeParallel/moveEdge/removeLane: 並走フラグの操作', () => {
  const edges = [
    mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]),
    mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]),
  ];

  it('setEdgeParallelでフラグをon/offできる（元のconfigは不変）', () => {
    const config = defaultRouteConfig(edges);
    const on = setEdgeParallel(config, 'eBC', true);
    expect(on.parallelEdgeIds.has('eBC')).toBe(true);
    expect(config.parallelEdgeIds.has('eBC')).toBe(false); // 元は不変
    const off = setEdgeParallel(on, 'eBC', false);
    expect(off.parallelEdgeIds.has('eBC')).toBe(false);
  });

  it('moveEdgeでレーンが変わる移動は並走フラグを解除する', () => {
    let config = defaultRouteConfig(edges);
    config = addLane(config);
    config = setEdgeParallel(config, 'eBC', true);
    const newLaneId = config.lanes[1]!.id;
    const moved = moveEdge(config, 'eBC', newLaneId, 0);
    expect(moved.parallelEdgeIds.has('eBC')).toBe(false);
  });

  it('moveEdgeで同一レーン内の並べ替えは並走フラグを維持する', () => {
    let config = defaultRouteConfig(edges);
    config = setEdgeParallel(config, 'eBC', true);
    const laneId = config.lanes[0]!.id;
    const moved = moveEdge(config, 'eBC', laneId, 0); // 同一レーン内で先頭へ並べ替え
    expect(moved.parallelEdgeIds.has('eBC')).toBe(true);
  });

  it('removeLaneで既定レーンへ返却されるエッジは並走フラグを解除する', () => {
    let config = defaultRouteConfig(edges);
    config = addLane(config);
    const newLaneId = config.lanes[1]!.id;
    config = moveEdge(config, 'eBC', newLaneId, 0);
    config = setEdgeParallel(config, 'eBC', true);
    expect(config.parallelEdgeIds.has('eBC')).toBe(true);
    const removed = removeLane(config, newLaneId);
    expect(removed.lanes[0]!.edgeIds).toContain('eBC'); // 既定レーンへ返却される
    expect(removed.parallelEdgeIds.has('eBC')).toBe(false);
  });

  // レビュー指摘: moveEdge（1本ずつ）だけでなく、範囲選択の一括移動経路
  // （moveEdgesToLane/moveEdgesToNewLane。lanes.ts:294のlaneChangedIdsフィルタ）でも
  // 同じフラグ解除規則が成立することを固定する。
  it('moveEdgesToLaneで複数エッジを一括移動すると、レーンが変わるエッジの並走フラグは解除される', () => {
    let config = defaultRouteConfig(edges);
    config = addLane(config);
    const newLaneId = config.lanes[1]!.id;
    config = setEdgeParallel(config, 'eBC', true);
    const moved = moveEdgesToLane(config, ['eBC'], newLaneId);
    expect(moved.lanes[1]!.edgeIds).toContain('eBC');
    expect(moved.parallelEdgeIds.has('eBC')).toBe(false);
  });

  it('moveEdgesToLaneで同一レーン内への一括移動（並べ替え）は並走フラグを維持する', () => {
    let config = defaultRouteConfig(edges);
    config = setEdgeParallel(config, 'eBC', true);
    const laneId = config.lanes[0]!.id;
    const moved = moveEdgesToLane(config, ['eBC'], laneId);
    expect(moved.parallelEdgeIds.has('eBC')).toBe(true);
  });

  it('moveEdgesToNewLaneで新規レーンへ移動されるエッジは並走フラグを解除する', () => {
    let config = defaultRouteConfig(edges);
    config = setEdgeParallel(config, 'eBC', true);
    const { config: nextConfig, laneId } = moveEdgesToNewLane(config, ['eBC']);
    expect(laneId).not.toBeNull();
    expect(nextConfig.lanes.find((l) => l.id === laneId)!.edgeIds).toContain('eBC');
    expect(nextConfig.parallelEdgeIds.has('eBC')).toBe(false);
  });
});

// --- 8. 回帰の砦 ----------------------------------------------------------------

describe('回帰の砦: parallelEdgeIdsが空ならbuildLaneRuntimesは従来と深い等価', () => {
  it('分岐なしレーンはtrackCount=1で、timelines[0]がbuildTimeline直呼びと深く等価', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eAB, eBC];
    const rt = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    expect(rt[0]!.trackCount).toBe(1);
    const direct = buildTimeline(edges, computeTourPlan(edges));
    expect(rt[0]!.timelines[0]).toEqual(direct);
  });

  it('simultaneous×並走なしのダイヤモンド図は、並走導入前と同じtrackCount/内容になる', () => {
    const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
    const eXM = mk('eXM', 'X', 'M', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
    const eZM = mk('eZM', 'Z', 'M', [{ x: 100, y: 20 }, { x: 150, y: 0 }]);
    const edges = [eSH, eHX, eHZ, eXM, eZM];
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([['H', 'simultaneous']]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(2);
    expect(rt[0]!.timelines).toHaveLength(2);
  });

  it('buildLaneRuntimesを同一入力で2回呼んでも深い等価（決定性は並走導入後も維持）', () => {
    const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const edges = [eAB, eBC];
    const config = defaultRouteConfig(edges);
    const a = buildLaneRuntimes(edges, config);
    const b = buildLaneRuntimes(edges, config);
    expect(b).toEqual(a);
  });
});
