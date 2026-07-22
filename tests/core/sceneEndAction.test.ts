import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { END_ACTION_DURATION, WAIT_ACTION_DURATION } from '../../src/core/constants.ts';
import type { EdgeEndAction, EdgePath } from '../../src/core/types.ts';

const SEED = 555;

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

describe('sceneAt: 終了アクション（round3 機能7）', () => {
  it('action区間中は位置が終端座標に固定され、effect.progressが0→1へ単調増加する', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'write']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const start = sceneAt(actionSeg.t0, timeline, SEED);
    expect(start.actor.x).toBeCloseTo(100, 5);
    expect(start.actor.y).toBeCloseTo(0, 5);
    expect(start.actor.effect!.kind).toBe('write');
    expect(start.actor.effect!.progress).toBeCloseTo(0, 9);

    const mid = sceneAt(actionSeg.t0 + (actionSeg.t1 - actionSeg.t0) / 2, timeline, SEED);
    expect(mid.actor.x).toBeCloseTo(100, 5);
    expect(mid.actor.y).toBeCloseTo(0, 5);
    expect(mid.actor.effect!.progress).toBeCloseTo(0.5, 5);

    const nearEnd = sceneAt(actionSeg.t1 - 0.001, timeline, SEED);
    expect(nearEnd.actor.effect!.progress).toBeGreaterThan(0.99);

    // action区間外ではeffectはnull
    const beforeAction = sceneAt(0, timeline, SEED);
    expect(beforeAction.actor.effect).toBeNull();
  });

  it('defeat時はActorState.effect.kindが"defeat"になり、progressが区間内で解決される', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'defeat']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const scene = sceneAt(actionSeg.t0 + 0.2, timeline, SEED);
    expect(scene.actor.effect).not.toBeNull();
    expect(scene.actor.effect!.kind).toBe('defeat');
    expect(scene.actor.effect!.progress).toBeCloseTo(0.2 / END_ACTION_DURATION, 5);
    expect(scene.actors[0]).toBe(scene.actor);
  });

  it('joy時はActorState.effect.kindが"joy"になり、位置が終端に固定・endEffectsに積まれ、決定的（round11）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'joy']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const scene = sceneAt(actionSeg.t0 + 0.3, timeline, SEED);
    expect(scene.actor.effect).not.toBeNull();
    expect(scene.actor.effect!.kind).toBe('joy');
    expect(scene.actor.effect!.progress).toBeCloseTo(0.3 / END_ACTION_DURATION, 5);
    expect(scene.actor.x).toBeCloseTo(100, 5);
    expect(scene.actor.y).toBeCloseTo(0, 5);

    expect(scene.endEffects).toHaveLength(1);
    expect(scene.endEffects[0]).toEqual({
      kind: 'joy',
      x: 100,
      y: 0,
      progress: scene.actor.effect!.progress,
      actorIndex: 0,
    });

    const a = sceneAt(actionSeg.t0 + 0.3, timeline, SEED, 3);
    const b = sceneAt(actionSeg.t0 + 0.3, timeline, SEED, 3);
    expect(b).toEqual(a);
  });

  it('Scene.endEffectsにaction中のactorのエントリが積まれる（kind/x/y/progress/actorIndex）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'search']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const scene = sceneAt(actionSeg.t0 + 0.3, timeline, SEED);
    expect(scene.endEffects).toHaveLength(1);
    expect(scene.endEffects[0]).toEqual({
      kind: 'search',
      x: 100,
      y: 0,
      progress: scene.actor.effect!.progress,
      actorIndex: 0,
    });

    const outside = sceneAt(0, timeline, SEED);
    expect(outside.endEffects).toEqual([]);
  });

  it('actorCount>1のとき、複数のactorが同時にaction区間内に居ればendEffectsが複数になる', () => {
    // action区間(幅1.0s)が全体(3.25s)に対して広く、actorCount=8にすると同時刻に複数体が
    // action内に入る（浮遊エッジ・小さい長さでMIN_EDGE_DURATIONへ張り付かせ、都合の良い総尺にする）。
    const tiny = makeEdge('f1', null, null, [{ x: 0, y: 0 }, { x: 1, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['f1', 'defeat']]);
    const timeline = buildTimeline([tiny], { version: 1, edgeOrder: ['f1'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    const mid = actionSeg.t0 + (actionSeg.t1 - actionSeg.t0) / 2;

    const scene = sceneAt(mid, timeline, SEED, 8);
    expect(scene.actors).toHaveLength(8);
    expect(scene.endEffects.length).toBeGreaterThanOrEqual(2);
    for (const eff of scene.endEffects) {
      expect(eff.kind).toBe('defeat');
      expect(eff.actorIndex).toBeGreaterThanOrEqual(0);
      expect(eff.actorIndex).toBeLessThan(8);
    }
    // actorIndexの重複が無いこと
    const indices = scene.endEffects.map((e) => e.actorIndex);
    expect(new Set(indices).size).toBe(indices.length);
  });

  it('決定的である（同一t・同一seed・同一actorCountで2回呼ぶと深い等価）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'signal']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    const t = actionSeg.t0 + 0.4;
    const a = sceneAt(t, timeline, SEED, 3);
    const b = sceneAt(t, timeline, SEED, 3);
    expect(b).toEqual(a);
  });

  it('endActions未指定のタイムラインでは、actionセグメントもeffectもendEffectsも一切発生しない', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] });
    for (const t of [0, 0.2, 0.5, timeline.totalDuration - 0.01]) {
      const scene = sceneAt(t, timeline, SEED);
      expect(scene.actor.effect).toBeNull();
      expect(scene.endEffects).toEqual([]);
    }
  });
});

describe('sceneAt: 待機アクション（round5補足）', () => {
  it('wait区間中は位置がエッジ終端に固定され、airborne=false・squash=1', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const mid = sceneAt(actionSeg.t0 + WAIT_ACTION_DURATION / 2, timeline, SEED);
    expect(mid.actor.x).toBeCloseTo(100, 5);
    expect(mid.actor.y).toBeCloseTo(0, 5);
    expect(mid.actor.airborne).toBe(false);
    expect(mid.actor.squash).toBe(1);
  });

  it('effect.progressが区間内(2.0秒)でt比例に0→1へ単調増加する', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    // レビュー既知の挙動: actionSeg.t0 ちょうど（前区間pauseとの境界）はwrapTimeの浮動小数点誤差で
    // 稀にどちら側の区間に丸まるか変わりうる（既存write系テストが偶然action側に丸まっているだけで、
    // 境界そのものの決定性はwrapTime/findSegmentIndexの設計上保証されない）。安定した区間内の値で検証する。
    const start = sceneAt(actionSeg.t0 + 1e-6, timeline, SEED);
    expect(start.actor.effect!.kind).toBe('wait');
    expect(start.actor.effect!.progress).toBeCloseTo(0, 5);

    const quarter = sceneAt(actionSeg.t0 + WAIT_ACTION_DURATION * 0.25, timeline, SEED);
    expect(quarter.actor.effect!.progress).toBeCloseTo(0.25, 5);

    const nearEnd = sceneAt(actionSeg.t1 - 0.001, timeline, SEED);
    expect(nearEnd.actor.effect!.progress).toBeGreaterThan(0.99);
  });

  it('endEffects[0].kind==="wait"で、Scene.endEffectsに積まれる', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const scene = sceneAt(actionSeg.t0 + 0.5, timeline, SEED);
    expect(scene.endEffects).toHaveLength(1);
    expect(scene.endEffects[0]!.kind).toBe('wait');
    expect(scene.endEffects[0]!.x).toBeCloseTo(100, 5);
    expect(scene.endEffects[0]!.y).toBeCloseTo(0, 5);
  });

  it('spriteFrameは区間内で不変（走行距離が進まないため）で、facingは直前エッジから継承する', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;

    const early = sceneAt(actionSeg.t0 + 0.1, timeline, SEED);
    const late = sceneAt(actionSeg.t1 - 0.1, timeline, SEED);
    expect(late.actor.spriteFrame).toBe(early.actor.spriteFrame);
    expect(early.actor.facing).toBe(1); // A(0,0)→B(100,0)は右向き走行なのでfacing継承も1
    expect(late.actor.facing).toBe(1);
  });

  it('決定的である（同一(t,seed)で2回呼んでも深い等価）', () => {
    const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['eAB', 'wait']]);
    const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    const t = actionSeg.t0 + 0.7;
    const a = sceneAt(t, timeline, SEED, 3);
    const b = sceneAt(t, timeline, SEED, 3);
    expect(b).toEqual(a);
  });
});
