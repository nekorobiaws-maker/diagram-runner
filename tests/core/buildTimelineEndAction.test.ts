import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { END_ACTION_DURATION, NODE_PAUSE, WAIT_ACTION_DURATION } from '../../src/core/constants.ts';
import type { EdgeEndAction, EdgePath } from '../../src/core/types.ts';

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

describe('buildTimeline: 終了アクション（round3 機能7）', () => {
  it('挿入位置はedge→pause→action（targetIdありエッジ）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'write']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });

    const kinds = timeline.segments.map((s) => s.kind);
    expect(kinds).toEqual(['edge', 'pause', 'action', 'finale']);

    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    expect(actionSeg.kind).toBe('action');
    if (actionSeg.kind === 'action') {
      expect(actionSeg.action).toBe('write');
      expect(actionSeg.edgeId).toBe('eAB');
      expect(actionSeg.at).toEqual({ x: 100, y: 0 });
      expect(actionSeg.t1 - actionSeg.t0).toBeCloseTo(END_ACTION_DURATION, 9);
    }
  });

  it('浮遊エッジ（source/targetなし）はpauseを挟まずedge→actionになる', () => {
    const floating = makeEdge('f1', null, null, [{ x: 10, y: 20 }, { x: 110, y: 20 }]);
    const endActions = new Map<string, EdgeEndAction>([['f1', 'signal']]);
    const timeline = buildTimeline([floating], { version: 1, edgeOrder: ['f1'] }, { endActions });

    const kinds = timeline.segments.map((s) => s.kind);
    expect(kinds).toEqual(['edge', 'action', 'finale']);

    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    if (actionSeg.kind === 'action') {
      expect(actionSeg.action).toBe('signal');
      expect(actionSeg.at).toEqual({ x: 110, y: 20 });
    }
  });

  it('区間長は常にEND_ACTION_DURATION秒で、後続セグメントの時刻がその分ずれる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const withoutAction = buildTimeline([eAB, eBC], { version: 1, edgeOrder: ['eAB', 'eBC'] });
    const withAction = buildTimeline(
      [eAB, eBC],
      { version: 1, edgeOrder: ['eAB', 'eBC'] },
      { endActions: new Map([['eAB', 'search']]) },
    );

    // withActionの2本目のedgeセグメントは、withoutActionのそれよりちょうどEND_ACTION_DURATION秒後ろにずれる
    const edge2Without = withoutAction.segments.filter((s) => s.kind === 'edge')[1]!;
    const edge2With = withAction.segments.filter((s) => s.kind === 'edge')[1]!;
    expect(edge2With.t0 - edge2Without.t0).toBeCloseTo(END_ACTION_DURATION, 9);
    expect(withAction.totalDuration - withoutAction.totalDuration).toBeCloseTo(END_ACTION_DURATION, 9);
  });

  it('endActions未指定（opts省略・空opts・空Map）はすべてactionセグメントを含まず深い等価になる（後方互換）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const tourPlan = { version: 1, edgeOrder: ['eAB', 'eBC'] };

    const omitted = buildTimeline([eAB, eBC], tourPlan);
    const emptyOpts = buildTimeline([eAB, eBC], tourPlan, {});
    const emptyMap = buildTimeline([eAB, eBC], tourPlan, { endActions: new Map() });

    expect(emptyOpts).toEqual(omitted);
    expect(emptyMap).toEqual(omitted);
    expect(omitted.segments.some((s) => s.kind === 'action')).toBe(false);
  });

  it('joy指定エッジのaction区間長はEND_ACTION_DURATION(1.0秒)になり、後続セグメントのt0がその分ずれる（round11）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const withoutAction = buildTimeline([eAB, eBC], { version: 1, edgeOrder: ['eAB', 'eBC'] });
    const withAction = buildTimeline(
      [eAB, eBC],
      { version: 1, edgeOrder: ['eAB', 'eBC'] },
      { endActions: new Map([['eAB', 'joy']]) },
    );

    const actionSeg = withAction.segments.find((s) => s.kind === 'action')!;
    expect(actionSeg.kind).toBe('action');
    if (actionSeg.kind === 'action') {
      expect(actionSeg.action).toBe('joy');
      expect(actionSeg.edgeId).toBe('eAB');
      expect(actionSeg.t1 - actionSeg.t0).toBeCloseTo(END_ACTION_DURATION, 9);
    }

    const edge2Without = withoutAction.segments.filter((s) => s.kind === 'edge')[1]!;
    const edge2With = withAction.segments.filter((s) => s.kind === 'edge')[1]!;
    expect(edge2With.t0 - edge2Without.t0).toBeCloseTo(END_ACTION_DURATION, 9);
    expect(withAction.totalDuration - withoutAction.totalDuration).toBeCloseTo(END_ACTION_DURATION, 9);
  });

  it('該当キーが無いエッジには何も挿入されない（一部のエッジのみ終了アクション設定）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const timeline = buildTimeline(
      [eAB, eBC],
      { version: 1, edgeOrder: ['eAB', 'eBC'] },
      { endActions: new Map([['eBC', 'defeat']]) },
    );
    const actionSegs = timeline.segments.filter((s) => s.kind === 'action');
    expect(actionSegs).toHaveLength(1);
    expect(actionSegs[0]!.kind === 'action' && actionSegs[0]!.edgeId).toBe('eBC');
  });
});

describe('buildTimeline: 待機アクション（round5補足。可変長）', () => {
  it('wait指定エッジのaction区間長はWAIT_ACTION_DURATION(2.0秒)になる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });

    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    expect(actionSeg.kind).toBe('action');
    if (actionSeg.kind === 'action') {
      expect(actionSeg.action).toBe('wait');
      expect(actionSeg.t1 - actionSeg.t0).toBeCloseTo(WAIT_ACTION_DURATION, 9);
    }
  });

  it('write(1.0s)とwait(2.0s)が同一タイムライン内で混在しても、後続セグメントのt0が正しく積み上がる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([
      ['eAB', 'write'],
      ['eBC', 'wait'],
    ]);
    const withoutAction = buildTimeline([eAB, eBC], { version: 1, edgeOrder: ['eAB', 'eBC'] });
    const withAction = buildTimeline([eAB, eBC], { version: 1, edgeOrder: ['eAB', 'eBC'] }, { endActions });

    const edge2Without = withoutAction.segments.filter((s) => s.kind === 'edge')[1]!;
    const edge2With = withAction.segments.filter((s) => s.kind === 'edge')[1]!;
    // eABの直後にwrite(1.0s)が挟まるため、eBCのedgeセグメントはEND_ACTION_DURATION分だけ後ろへずれる
    expect(edge2With.t0 - edge2Without.t0).toBeCloseTo(END_ACTION_DURATION, 9);

    const finale = withAction.segments.find((s) => s.kind === 'finale')!;
    const finaleWithout = withoutAction.segments.find((s) => s.kind === 'finale')!;
    // 末尾は write(1.0) + wait(2.0) の合計分だけ後ろへ積み上がる
    expect(finale.t0 - finaleWithout.t0).toBeCloseTo(END_ACTION_DURATION + WAIT_ACTION_DURATION, 9);
    expect(withAction.totalDuration - withoutAction.totalDuration).toBeCloseTo(
      END_ACTION_DURATION + WAIT_ACTION_DURATION,
      9,
    );
  });

  it('endActions未指定は従来と深く等価（回帰）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const tourPlan = { version: 1, edgeOrder: ['eAB'] };
    expect(buildTimeline([eAB], tourPlan)).toEqual(buildTimeline([eAB], tourPlan, { endActions: new Map() }));
  });
});

describe('buildTimeline: 終了アクション「exit」（round: トラック打ち切り）', () => {
  it('途中のエッジにexitを設定すると、それ以降のエッジは一切タイムラインに含まれない', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eCD = makeEdge('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eBC', 'exit']]);
    const timeline = buildTimeline(
      [eAB, eBC, eCD],
      { version: 1, edgeOrder: ['eAB', 'eBC', 'eCD'] },
      { endActions },
    );

    const edgeIds = timeline.segments
      .filter((s): s is Extract<typeof s, { kind: 'edge' }> => s.kind === 'edge')
      .map((s) => s.edge.id);
    expect(edgeIds).toEqual(['eAB', 'eBC']); // eCDは含まれない

    // exit自体は演出（action区間）を生成しない
    expect(timeline.segments.some((s) => s.kind === 'action')).toBe(false);

    // round: exitで打ち切られたエッジ(eBC)の直後はpause(到達ぽよん)も生成せず、
    // edge走行が終わった時刻でそのまま即finale（FINALE_DURATION=0）になる＝即座に消える
    const kinds = timeline.segments.map((s) => s.kind);
    expect(kinds).toEqual(['edge', 'pause', 'transit', 'edge', 'finale']);

    const lastEdgeSeg = timeline.segments.filter((s) => s.kind === 'edge').at(-1)!;
    const finaleSeg = timeline.segments.find((s) => s.kind === 'finale')!;
    expect(finaleSeg.t0).toBeCloseTo(lastEdgeSeg.t1, 9);
    expect(timeline.totalDuration).toBeCloseTo(lastEdgeSeg.t1, 9);
  });

  it('exitトラックの最終セグメントはedge走行で終わり、pauseが挟まらない（round: 即消え仕様）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const timeline = buildTimeline(
      [eAB, eBC],
      { version: 1, edgeOrder: ['eAB', 'eBC'] },
      { endActions: new Map<string, EdgeEndAction>([['eAB', 'exit']]) },
    );

    // exit対象のeAB1本だけが走り、直後はpauseを挟まずfinaleへ直結する
    const kinds = timeline.segments.map((s) => s.kind);
    expect(kinds).toEqual(['edge', 'finale']);

    const edgeSeg = timeline.segments.find((s) => s.kind === 'edge')!;
    const finaleSeg = timeline.segments.find((s) => s.kind === 'finale')!;
    expect(finaleSeg.t0).toBeCloseTo(edgeSeg.t1, 9);
    expect(timeline.totalDuration).toBeCloseTo(edgeSeg.t1, 9);
  });

  it('最終エッジにexitを設定すると、末尾のpauseが省かれ、exit無しよりNODE_PAUSE秒だけ尺が短くなる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const tourPlan = { version: 1, edgeOrder: ['eAB', 'eBC'] };
    const without = buildTimeline([eAB, eBC], tourPlan);
    const withExitOnLast = buildTimeline([eAB, eBC], tourPlan, {
      endActions: new Map<string, EdgeEndAction>([['eBC', 'exit']]),
    });

    // round: 以前は「末尾でのexit指定は無害（無指定と完全一致）」だったが、
    // 即消え仕様により末尾のpauseも省かれるため、その分だけ尺が短くなるのが正しい挙動になった
    expect(without.segments.map((s) => s.kind)).toEqual(['edge', 'pause', 'transit', 'edge', 'pause', 'finale']);
    expect(withExitOnLast.segments.map((s) => s.kind)).toEqual(['edge', 'pause', 'transit', 'edge', 'finale']);
    expect(without.totalDuration - withExitOnLast.totalDuration).toBeCloseTo(NODE_PAUSE, 9);
  });

  it('先頭エッジにexitを設定すると、そのエッジ1本だけのタイムラインになる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const timeline = buildTimeline(
      [eAB, eBC],
      { version: 1, edgeOrder: ['eAB', 'eBC'] },
      { endActions: new Map<string, EdgeEndAction>([['eAB', 'exit']]) },
    );
    const edgeIds = timeline.segments
      .filter((s): s is Extract<typeof s, { kind: 'edge' }> => s.kind === 'edge')
      .map((s) => s.edge.id);
    expect(edgeIds).toEqual(['eAB']);
  });

  it('write等の演出アクションとexitが混在しても、exit以前のアクションは通常どおり再生される', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
    const eCD = makeEdge('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([
      ['eAB', 'write'],
      ['eBC', 'exit'],
    ]);
    const timeline = buildTimeline(
      [eAB, eBC, eCD],
      { version: 1, edgeOrder: ['eAB', 'eBC', 'eCD'] },
      { endActions },
    );
    const actionSegs = timeline.segments.filter((s) => s.kind === 'action');
    expect(actionSegs).toHaveLength(1);
    expect(actionSegs[0]!.kind === 'action' && actionSegs[0]!.edgeId).toBe('eAB');
    const edgeIds = timeline.segments
      .filter((s): s is Extract<typeof s, { kind: 'edge' }> => s.kind === 'edge')
      .map((s) => s.edge.id);
    expect(edgeIds).toEqual(['eAB', 'eBC']);
  });
});
