import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { CROSS_JUMP_HEIGHT_RATIO } from '../../src/core/constants.ts';
import type { EdgePath, JumpWindow } from '../../src/core/types.ts';

const SEED = 777;

// 水平な浮遊エッジ(0,0)->(200,0)。x座標=走行距離になるため、期待y/airborneの検証が単純になる。
function makeHorizontalEdge(id: string, jumpWindows?: JumpWindow[]): EdgePath {
  return {
    id,
    label: '',
    points: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
    length: 200,
    sourceId: null,
    targetId: null,
    reversed: false,
    ...(jumpWindows !== undefined ? { jumpWindows } : {}),
  };
}

const WINDOW: JumpWindow = { start: 80, end: 120 };

describe('sceneAt: 交差ジャンプ（round3 機能6）', () => {
  it('窓内(distance=100=中央)ではairborne=trueになり、yが持ち上がる（負方向へオフセット）', () => {
    const edge = makeHorizontalEdge('e', [WINDOW]);
    const timeline = buildTimeline([edge], { version: 1, edgeOrder: ['e'] });
    // 対称なイージングにより、区間中央の時刻でdistance=length/2=100（窓の中心）になる
    const edgeSeg = timeline.segments.find((s) => s.kind === 'edge')!;
    const mid = edgeSeg.t0 + (edgeSeg.t1 - edgeSeg.t0) / 2;

    const scene = sceneAt(mid, timeline, SEED);
    expect(scene.actor.x).toBeCloseTo(100, 5);
    expect(scene.actor.airborne).toBe(true);
    expect(scene.actor.y).toBeLessThan(0);

    // 窓の弧長(40px)*RATIOがCROSS_JUMP_HEIGHT_MAX未満なのでheight=40*RATIO、u=0.5でdy=height
    const expectedHeight = (WINDOW.end - WINDOW.start) * CROSS_JUMP_HEIGHT_RATIO;
    expect(scene.actor.y).toBeCloseTo(-expectedHeight, 5);
  });

  it('窓外（走行開始直後）は従来と一致（airborne=false・yはエッジそのままの座標）', () => {
    const edge = makeHorizontalEdge('e', [WINDOW]);
    const timeline = buildTimeline([edge], { version: 1, edgeOrder: ['e'] });
    const scene = sceneAt(0, timeline, SEED);
    expect(scene.actor.x).toBeCloseTo(0, 5);
    expect(scene.actor.y).toBeCloseTo(0, 5);
    expect(scene.actor.airborne).toBe(false);
    expect(scene.actor.squash).toBe(1);
  });

  it('jumpWindows未指定・空配列のエッジは完全に従来一致（airborne=falseのまま・yは常に0）', () => {
    const edgeUndefined = makeHorizontalEdge('u');
    const edgeEmpty = makeHorizontalEdge('e2', []);
    const timelineUndefined = buildTimeline([edgeUndefined], { version: 1, edgeOrder: ['u'] });
    const timelineEmpty = buildTimeline([edgeEmpty], { version: 1, edgeOrder: ['e2'] });

    const samples = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0];
    for (const t of samples) {
      const sceneUndefined = sceneAt(t, timelineUndefined, SEED);
      const sceneEmpty = sceneAt(t, timelineEmpty, SEED);
      expect(sceneEmpty.actor.x).toBeCloseTo(sceneUndefined.actor.x, 6);
      expect(sceneEmpty.actor.y).toBeCloseTo(sceneUndefined.actor.y, 6);
      expect(sceneEmpty.actor.airborne).toBe(sceneUndefined.actor.airborne);
      expect(sceneUndefined.actor.airborne).toBe(false);
      expect(sceneUndefined.actor.y).toBeCloseTo(0, 6);
    }
  });

  it('シーク再現性: 窓内時刻を経由してから同じ時刻に戻っても同じSceneになる', () => {
    const edge = makeHorizontalEdge('e', [WINDOW]);
    const timeline = buildTimeline([edge], { version: 1, edgeOrder: ['e'] });
    const edgeSeg = timeline.segments.find((s) => s.kind === 'edge')!;
    const mid = edgeSeg.t0 + (edgeSeg.t1 - edgeSeg.t0) / 2;

    const before = sceneAt(mid, timeline, SEED);
    // round: FINALE_DURATION=0のため終端付近はfinale区間ではなくエッジ終盤になるが、
    // 「別の時刻を経由してから戻っても同じSceneになる（状態を持たない）」という検証意図は不変
    sceneAt(timeline.totalDuration - 0.01, timeline, SEED);
    sceneAt(0.001, timeline, SEED);
    const after = sceneAt(mid, timeline, SEED);

    expect(after.actor).toEqual(before.actor);
  });

  it('決定的である（同一t・同一seedで2回呼ぶと深い等価）', () => {
    const edge = makeHorizontalEdge('e', [WINDOW]);
    const timeline = buildTimeline([edge], { version: 1, edgeOrder: ['e'] });
    const edgeSeg = timeline.segments.find((s) => s.kind === 'edge')!;
    const mid = edgeSeg.t0 + (edgeSeg.t1 - edgeSeg.t0) / 2;
    const a = sceneAt(mid, timeline, SEED);
    const b = sceneAt(mid, timeline, SEED);
    expect(b).toEqual(a);
  });
});
