// round5境界: 待機アクション（EdgeEndAction 'wait'）とidleパディングの、
// ジャンプ抑止・ループwrap境界・複数アクター位相の固定。
// jumpWindows付きエッジに待機を重ねても、待機中は決して跳ねない（airborne=false）ことを保証する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { padTimeline } from '../../src/core/lanes.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { WAIT_ACTION_DURATION } from '../../src/core/constants.ts';
import type { EdgeEndAction, EdgePath, JumpWindow } from '../../src/core/types.ts';

const SEED = 909;

function mk(
  id: string,
  s: string | null,
  t: string | null,
  pts: { x: number; y: number }[],
  jumpWindows?: JumpWindow[],
): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false, jumpWindows };
}

describe('待機中のジャンプ抑止', () => {
  // 弧長50..150に交差ジャンプ窓を持つエッジ + 末尾wait。
  const eJ = mk('eJ', 'A', 'B', [{ x: 0, y: 0 }, { x: 200, y: 0 }], [{ start: 50, end: 150 }]);
  const timeline = buildTimeline([eJ], { version: 1, edgeOrder: ['eJ'] }, { endActions: new Map<string, EdgeEndAction>([['eJ', 'wait']]) });

  it('前提: エッジ走行中はジャンプ窓内でairborne=trueになる（抑止対象が実在する）。stationaryもfalse', () => {
    const edgeSeg = timeline.segments.find((s) => s.kind === 'edge')!;
    const mid = sceneAt((edgeSeg.t0 + edgeSeg.t1) / 2, timeline, SEED);
    expect(mid.actor.airborne).toBe(true);
    expect(mid.actor.stationary).toBe(false);
  });

  it('待機(action)区間中はジャンプ窓に関係なくairborne=false・y不変（終端に静止）。stationary=true', () => {
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    for (const f of [0.01, 0.5, 0.99]) {
      const sc = sceneAt(actionSeg.t0 + (actionSeg.t1 - actionSeg.t0) * f, timeline, SEED);
      expect(sc.actor.airborne).toBe(false);
      expect(sc.actor.y).toBeCloseTo(0, 9); // 跳ねない
      expect(sc.actor.x).toBeCloseTo(200, 5); // 終端に固定
      expect(sc.actor.stationary).toBe(true);
    }
  });

  it('idleパディング区間でもairborne=falseで静止する（jumpWindowsとは無縁）', () => {
    const padded = padTimeline(timeline, timeline.totalDuration + 2.0);
    const idle = padded.segments.find((s) => s.kind === 'idle')!;
    const sc = sceneAt(idle.t0 + 1.0, padded, SEED);
    expect(sc.actor.airborne).toBe(false);
    expect(sc.actor.y).toBeCloseTo(0, 9);
  });
});

describe('待機のループwrap境界', () => {
  const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions: new Map<string, EdgeEndAction>([['eAB', 'wait']]) });

  it('sceneAt(totalDuration)はsceneAt(0)へwrapして深く等価（周回の連続性）', () => {
    const a = sceneAt(0, timeline, SEED);
    const b = sceneAt(timeline.totalDuration, timeline, SEED);
    expect(b).toEqual(a);
  });

  it('負の時刻もwrapして有限・決定的（-0.5s == totalDuration-0.5s）', () => {
    const neg = sceneAt(-0.5, timeline, SEED);
    const pos = sceneAt(timeline.totalDuration - 0.5, timeline, SEED);
    expect(neg).toEqual(pos);
    expect(Number.isFinite(neg.actor.x)).toBe(true);
  });

  it('wait区間の総尺への寄与はWAIT_ACTION_DURATION分（totalDurationにwait尺が含まれる）', () => {
    const without = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] });
    expect(timeline.totalDuration - without.totalDuration).toBeCloseTo(WAIT_ACTION_DURATION, 9);
  });
});

describe('待機×複数アクター位相', () => {
  const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const timeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] }, { endActions: new Map<string, EdgeEndAction>([['eAB', 'wait']]) });

  it('actorCount>1でも全アクターが有限座標・決定的（wait跨ぎのオフセット再生が壊れない）', () => {
    const a = sceneAt(0.3, timeline, SEED, 4);
    const b = sceneAt(0.3, timeline, SEED, 4);
    expect(a.actors).toHaveLength(4);
    for (const actor of a.actors) {
      expect(Number.isFinite(actor.x)).toBe(true);
      expect(Number.isFinite(actor.y)).toBe(true);
      expect(actor.airborne).toBe(false); // jumpWindowsなしなので誰も跳ねない
    }
    expect(b).toEqual(a);
  });
});
