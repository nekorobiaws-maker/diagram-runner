// round7: 交互モード(alternate)×複数体(actorCount>1)の「1体ずつ交互に別の枝へ振り分ける」
// ラウンドロビン方式（buildLaneRuntimesのトラック分割・trackActorOffsets）を固定する。
//
// ユーザーフィードバック「交互に流すが、交互に流れない。5個上に行った後に5個下に行く。
// 交互に流れるようにして」を受け、「群れ全体が周回ごとに枝を切り替える」旧実装（中断作業）を
// 撤去し、「actor i → 枝(i mod V)」（ALBのround robinと同じ）へ作り替えた。
// N=1のときはラウンドロビンだと永遠に同じ枝に固定され「交互」の意味を失うため、
// 従来どおりバリアント直列連結（周回ごとに枝が切り替わる）のままにする。

import { describe, expect, it } from 'vitest';
import {
  buildLaneRuntimes,
  computeLaneNumbering,
  defaultRouteConfig,
  setBranchMode,
  setLaneActorCount,
  setLaneSpeed,
} from '../../src/core/lanes.ts';
import type { BranchMode, EdgeEndAction, EdgePath, RouteConfig, Timeline, TimelineSegment } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

function edgeIdsOf(segments: readonly TimelineSegment[]): string[] {
  return segments.filter((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge').map((s) => s.edge.id);
}

function findEdgeSeg(tl: Timeline, edgeId: string) {
  return tl.segments.find((s): s is Extract<TimelineSegment, { kind: 'edge' }> => s.kind === 'edge' && s.edge.id === edgeId);
}

// S(0,250) --eSH--> H(100,250) --eH1--> X1(300,0)   [枝A]
//                            \--eH2--> X2(300,500)  [枝B]
const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 250 }, { x: 100, y: 250 }]);
const eH1 = mk('eH1', 'H', 'X1', [{ x: 100, y: 250 }, { x: 300, y: 0 }]);
const eH2 = mk('eH2', 'H', 'X2', [{ x: 100, y: 250 }, { x: 300, y: 500 }]);
const branchEdges = [eSH, eH1, eH2];

function altConfig(actorCount: number, speed = 1): RouteConfig {
  const base = defaultRouteConfig(branchEdges);
  let config = setBranchMode(base, 'H', 'alternate');
  config = setLaneActorCount(config, 'lane-1', actorCount);
  if (speed !== 1) config = setLaneSpeed(config, 'lane-1', speed);
  return config;
}

describe('buildLaneRuntimes: ラウンドロビン枝純度（決定的・最重要）', () => {
  it('alternate+N=4でtimelines.length===2、各トラックが自分の枝エッジのみを含み相手の枝を一切含まない', () => {
    const rt = buildLaneRuntimes(branchEdges, altConfig(4))[0]!;
    expect(rt.timelines).toHaveLength(2);

    const idsPerTrack = rt.timelines.map((tl) => new Set(edgeIdsOf(tl.segments)));
    // track0/track1のどちらか一方がeH1のみを、もう一方がeH2のみを持つ（相互排他）
    const hasH1 = idsPerTrack.map((s) => s.has('eH1'));
    const hasH2 = idsPerTrack.map((s) => s.has('eH2'));
    for (let k = 0; k < 2; k++) {
      expect(hasH1[k]).not.toBe(hasH2[k]); // 同一トラックにeH1とeH2が両方入ることはない
    }
    expect(hasH1.some(Boolean)).toBe(true);
    expect(hasH2.some(Boolean)).toBe(true);
    // 共通の合流前エッジeSHは両トラックに現れる
    for (const ids of idsPerTrack) expect(ids.has('eSH')).toBe(true);
  });

  it('共通プレフィックス（分岐前のeSH）は両トラックでt0/t1が一致する（一列に見える根拠）', () => {
    const rt = buildLaneRuntimes(branchEdges, altConfig(4))[0]!;
    const [t0seg, t1seg] = rt.timelines.map((tl) => findEdgeSeg(tl, 'eSH')!);
    expect(t0seg).toBeDefined();
    expect(t1seg).toBeDefined();
    expect(t0seg.t0).toBeCloseTo(t1seg.t0, 9);
    expect(t0seg.t1).toBeCloseTo(t1seg.t1, 9);
  });
});

describe('buildLaneRuntimes: trackActorOffsetsのストリーム交互性', () => {
  it('N=4(偶数)で、track0=[0, 2T/4]・track1=[T/4, 3T/4]になる', () => {
    const rt = buildLaneRuntimes(branchEdges, altConfig(4))[0]!;
    const T = rt.timelines[0]!.totalDuration;
    expect(rt.timelines[1]!.totalDuration).toBeCloseTo(T, 9);

    const offsets = rt.trackActorOffsets;
    expect(offsets).toHaveLength(2);
    const track0 = [...offsets[0]!].sort((a, b) => a - b);
    const track1 = [...offsets[1]!].sort((a, b) => a - b);
    expect(track0).toHaveLength(2);
    expect(track1).toHaveLength(2);
    // どちらのトラックが0起点かは列挙順依存なので、両トラックの合成が等間隔4分割であることを検証する
    const merged = [
      ...track0.map((o) => ({ o, k: 0 })),
      ...track1.map((o) => ({ o, k: 1 })),
    ].sort((a, b) => a.o - b.o);
    expect(merged.map((m) => m.o)).toEqual([0, T / 4, T / 2, (3 * T) / 4].map((v) => expect.closeTo(v, 6)));
    // 隣接するactorは必ず別トラック（=別の枝）になる: 連続する2体は交互にk=0,1が入れ替わる
    const trackSeq = merged.map((m) => m.k);
    for (let i = 1; i < trackSeq.length; i++) {
      expect(trackSeq[i]).not.toBe(trackSeq[i - 1]);
    }
  });

  it('N=5(奇数)でも、全体を合成すると等間隔5分割になり隣接actorは必ず別トラック', () => {
    const rt = buildLaneRuntimes(branchEdges, altConfig(5))[0]!;
    const T = rt.timelines[0]!.totalDuration;
    const offsets = rt.trackActorOffsets;
    expect(offsets).toHaveLength(2);

    const merged = offsets
      .flatMap((offs, k) => (offs ?? []).map((o) => ({ o, k })))
      .sort((a, b) => a.o - b.o);
    expect(merged).toHaveLength(5);
    const expected = Array.from({ length: 5 }, (_, i) => (i * T) / 5);
    merged.forEach((m, i) => expect(m.o).toBeCloseTo(expected[i]!, 6));
    for (let i = 1; i < merged.length; i++) {
      expect(merged[i]!.k).not.toBe(merged[i - 1]!.k);
    }
  });
});

describe('buildLaneRuntimes: N=1は連結を維持する（回帰ゼロ）', () => {
  it('N=1ではラウンドロビンにならず、timelines.length===1・finale2本・trackActorOffsets===[null]', () => {
    const rt = buildLaneRuntimes(branchEdges, altConfig(1))[0]!;
    expect(rt.timelines).toHaveLength(1);
    expect(rt.trackActorOffsets).toEqual([null]);
    const finaleCount = rt.timelines[0]!.segments.filter((s) => s.kind === 'finale').length;
    expect(finaleCount).toBe(2); // バリアント連結のまま（周回ごとに枝が切り替わる交互）
  });
});

describe('buildLaneRuntimes: 枝3本(V=3)のラウンドロビン', () => {
  const eH3_1 = mk('eH3_1', 'H', 'X1', [{ x: 100, y: 250 }, { x: 300, y: 0 }]);
  const eH3_2 = mk('eH3_2', 'H', 'X2', [{ x: 100, y: 250 }, { x: 300, y: 250 }]);
  const eH3_3 = mk('eH3_3', 'H', 'X3', [{ x: 100, y: 250 }, { x: 300, y: 500 }]);
  const edges3 = [eSH, eH3_1, eH3_2, eH3_3];

  function config3(actorCount: number): RouteConfig {
    const base = defaultRouteConfig(edges3);
    let config = setBranchMode(base, 'H', 'alternate');
    config = setLaneActorCount(config, 'lane-1', actorCount);
    return config;
  }

  it('N=6(V=3の倍数): 3トラックに分割され、各actorがi mod 3でトラックへ割り当てられる', () => {
    const rt = buildLaneRuntimes(edges3, config3(6))[0]!;
    expect(rt.timelines).toHaveLength(3);
    const idsPerTrack = rt.timelines.map((tl) => new Set(edgeIdsOf(tl.segments)));
    for (const branchId of ['eH3_1', 'eH3_2', 'eH3_3']) {
      const owners = idsPerTrack.filter((s) => s.has(branchId));
      expect(owners).toHaveLength(1); // ちょうど1トラックだけがその枝を持つ（枝純度）
    }
    const T = rt.timelines[0]!.totalDuration;
    const merged = rt.trackActorOffsets
      .flatMap((offs, k) => (offs ?? []).map((o) => ({ o, k })))
      .sort((a, b) => a.o - b.o);
    expect(merged).toHaveLength(6);
    const expected = Array.from({ length: 6 }, (_, i) => (i * T) / 6);
    merged.forEach((m, i) => expect(m.o).toBeCloseTo(expected[i]!, 6));
  });

  it('N=2<V=3(縮退): 使用バリアントはmin(V,N)=2本のみで、トラックも2本に留まる', () => {
    const rt = buildLaneRuntimes(edges3, config3(2))[0]!;
    expect(rt.timelines).toHaveLength(2);
    const idsAll = new Set(rt.timelines.flatMap((tl) => edgeIdsOf(tl.segments)));
    // 3本目の枝(eH3_3)は永続的にどのトラックにも現れない（静的割当の本質的制約）
    expect(idsAll.has('eH3_3')).toBe(false);
    expect(idsAll.has('eH3_1')).toBe(true);
    expect(idsAll.has('eH3_2')).toBe(true);
  });
});

describe('buildLaneRuntimes: 同時×交互の直積', () => {
  // H(simultaneous: X/Z) → K(alternate: P/Q)。lanesSimultaneous.test.tsの「交互×同時混在」と同じ構図。
  const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
  const eXK = mk('eXK', 'X', 'K', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
  const eZK = mk('eZK', 'Z', 'K', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
  const eKP = mk('eKP', 'K', 'P', [{ x: 100, y: 0 }, { x: 150, y: -10 }]);
  const eKQ = mk('eKQ', 'K', 'Q', [{ x: 100, y: 0 }, { x: 150, y: 10 }]);
  const edges = [eHX, eHZ, eXK, eZK, eKP, eKQ];

  it('同時2トラック×交互ラウンドロビン2分割でtimelines.length===4、simグループごとにoffsets=[[0],[T/2]]が繰り返す', () => {
    const base = defaultRouteConfig(edges);
    const config: RouteConfig = {
      ...setLaneActorCount(base, 'lane-1', 2),
      branchModes: new Map<string, BranchMode>([
        ['H', 'simultaneous'],
        ['K', 'alternate'],
      ]),
    };
    const rt = buildLaneRuntimes(edges, config)[0]!;
    expect(rt.timelines).toHaveLength(4);
    const T = rt.timelines[0]!.totalDuration;

    // 4トラックとも同時分岐(H)のX系/Z系のどちらか一方＋交互分岐(K)のP/Qのどちらか一方を持つ
    for (const tl of rt.timelines) {
      const ids = edgeIdsOf(tl.segments);
      expect(ids.includes('eHX') !== ids.includes('eHZ')).toBe(true);
      expect(ids.includes('eKP') !== ids.includes('eKQ')).toBe(true);
    }
    // オフセットパターンは[[0],[T/2]]がsimグループごとに繰り返す
    for (let k = 0; k < 4; k += 2) {
      expect(rt.trackActorOffsets[k]).toEqual([0]);
      expect(rt.trackActorOffsets[k + 1]).toHaveLength(1);
      expect(rt.trackActorOffsets[k + 1]![0]).toBeCloseTo(T / 2, 6);
    }
  });
});

describe('buildLaneRuntimes: レーン速度との複合（最終時間軸基準の確認）', () => {
  it('speed=2でTが半分になり、trackActorOffsetsもTに追従して半分になる', () => {
    const rtSlow = buildLaneRuntimes(branchEdges, altConfig(4, 1))[0]!;
    const rtFast = buildLaneRuntimes(branchEdges, altConfig(4, 2))[0]!;
    const Tslow = rtSlow.timelines[0]!.totalDuration;
    const Tfast = rtFast.timelines[0]!.totalDuration;
    expect(Tfast).toBeCloseTo(Tslow / 2, 9);

    const mergedSlow = rtSlow.trackActorOffsets.flatMap((o) => o ?? []).sort((a, b) => a - b);
    const mergedFast = rtFast.trackActorOffsets.flatMap((o) => o ?? []).sort((a, b) => a - b);
    mergedSlow.forEach((v, i) => expect(mergedFast[i]!).toBeCloseTo(v / 2, 6));
  });
});

describe('buildLaneRuntimes: 順番モード(sequential)は無変更（回帰ゼロ）', () => {
  it('branchModes未設定+N=4はラウンドロビンにならず、trackActorOffsets===[null]・timelinesはactorCount=1と深い等価', () => {
    const base = defaultRouteConfig(branchEdges);
    const rtOne = buildLaneRuntimes(branchEdges, setLaneActorCount(base, 'lane-1', 1))[0]!;
    const rtFour = buildLaneRuntimes(branchEdges, setLaneActorCount(base, 'lane-1', 4))[0]!;
    expect(rtFour.timelines).toHaveLength(1);
    expect(rtFour.trackActorOffsets).toEqual([null]);
    expect(rtFour.timelines[0]).toEqual(rtOne.timelines[0]);
  });
});

describe('buildLaneRuntimes: only×交互×終了アクション', () => {
  // O(only: oOA選択。oOBは非選択で全トラックから消える) と H(alternate: eHP/eHQ、両方に終了アクション)
  const oOA = mk('oOA', 'O', 'A', [{ x: 0, y: 0 }, { x: 10, y: -10 }]);
  const oOB = mk('oOB', 'O', 'B', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  const eHP = mk('eHP', 'H', 'P', [{ x: 100, y: 0 }, { x: 200, y: -10 }]);
  const eHQ = mk('eHQ', 'H', 'Q', [{ x: 100, y: 0 }, { x: 200, y: 10 }]);
  const edges = [oOA, oOB, eHP, eHQ];

  it('onlyの非選択枝(oOB)は全トラックに現れず、終了アクションのactionセグメントが各トラックに残る', () => {
    const base = defaultRouteConfig(edges);
    const endActions = new Map<string, EdgeEndAction>([
      ['eHP', 'write'],
      ['eHQ', 'defeat'],
    ]);
    const config: RouteConfig = {
      ...setLaneActorCount(base, 'lane-1', 2),
      branchModes: new Map<string, BranchMode>([
        ['O', { only: 'oOA' }],
        ['H', 'alternate'],
      ]),
      endActions,
    };
    const rt = buildLaneRuntimes(edges, config)[0]!;
    expect(rt.timelines).toHaveLength(2); // 交互ラウンドロビンで2トラック

    for (const tl of rt.timelines) {
      const ids = edgeIdsOf(tl.segments);
      expect(ids).toContain('oOA');
      expect(ids).not.toContain('oOB');
      const actionSegs = tl.segments.filter((s) => s.kind === 'action');
      expect(actionSegs.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('buildLaneRuntimes: numberingは交互ラウンドロビンでも不変', () => {
  it('N=1とN=4で候補集合が同じならnumberingは深い等価になる（枝同番号共有が崩れない）', () => {
    const rtOne = buildLaneRuntimes(branchEdges, altConfig(1))[0]!;
    const rtFour = buildLaneRuntimes(branchEdges, altConfig(4))[0]!;
    expect(rtFour.numbering).toEqual(rtOne.numbering);
    // 直接computeLaneNumberingで求めた値とも一致する（真実源の再確認）
    const expected = computeLaneNumbering(rtFour.runnableEdges, altConfig(4).branchModes);
    expect(rtFour.numbering).toEqual(expected);
  });
});

describe('buildLaneRuntimes: 決定性（同一入力を2回呼んでも深い等価）', () => {
  it('ラウンドロビン構成でも2回呼べば同一結果になる', () => {
    const config = altConfig(5);
    const a = buildLaneRuntimes(branchEdges, config);
    const b = buildLaneRuntimes(branchEdges, config);
    expect(b).toEqual(a);
  });
});
