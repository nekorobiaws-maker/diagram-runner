// Scene.balloons（round11: ラベル吹き出しの全actor配列化）を検証する。
// endEffects（既存の同型パターン）と同じ「actorごとに1エントリ、actorIndex昇順」の
// 仕様をballoonsでも満たすこと、位相計算がendEffectsと同じ経路（actorSnapshotAt/balloonFromSeg）
// を通ることを確認する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { BALLOON_POPUP_DELAY } from '../../src/core/constants.ts';
import type { EdgePath } from '../../src/core/types.ts';

const SEED = 4242;

function makeEdge(
  id: string,
  sourceId: string | null,
  targetId: string | null,
  label: string,
  points: { x: number; y: number }[],
): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label, points, length, sourceId, targetId, reversed: false };
}

/** 数値を丸めてから比較するための再帰ヘルパー（scene.test.tsのdeepRoundと同じ流儀） */
function deepRound(value: unknown, decimals = 6): unknown {
  const factor = 10 ** decimals;
  if (typeof value === 'number') return Math.round(value * factor) / factor;
  if (value instanceof Map) {
    return new Map([...value.entries()].map(([k, v]) => [k, deepRound(v, decimals)]));
  }
  if (Array.isArray(value)) return value.map((v) => deepRound(v, decimals));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepRound(v, decimals)]));
  }
  return value;
}

// ラベル付き単一エッジ（吹き出しが出る条件を満たす経路。300px/200(px/s)=1.5s走行→0.3s pause→1.8s finale）
const labeledEdge = makeEdge('eLabeled', 'A', 'B', 'ラベル', [
  { x: 0, y: 0 },
  { x: 300, y: 0 },
]);
const labeledTimeline = buildTimeline([labeledEdge], { version: 1, edgeOrder: ['eLabeled'] });

// ラベル無し単一エッジ（同じ形状・pauseなしとの比較用に対にしておく）
const unlabeledEdge = makeEdge('eNoLabel', 'A', 'B', '', [
  { x: 0, y: 0 },
  { x: 300, y: 0 },
]);
const unlabeledTimeline = buildTimeline([unlabeledEdge], { version: 1, edgeOrder: ['eNoLabel'] });

describe('sceneAt: balloons（round11: 全actor分の吹き出し配列化）', () => {
  it('actorCount=3で、各actorがエッジ走行中(BALLOON_POPUP_DELAY超過)のtでactorIndex=iのエントリがtext/位置つきで入る', () => {
    const N = 3;
    const T = labeledTimeline.totalDuration;
    for (let i = 0; i < N; i++) {
      // actor iの位相 tt_i = t - i*T/N がエッジ開始からBALLOON_POPUP_DELAY+0.05秒後になるよう
      // tを選ぶ（エッジ所要1.5s > 0.2sなのでエッジ走行中に収まる）。
      const t = (i * T) / N + BALLOON_POPUP_DELAY + 0.05;
      const scene = sceneAt(t, labeledTimeline, SEED, N);
      const balloon = scene.balloons.find((b) => b.actorIndex === i);
      expect(balloon).toBeDefined();
      expect(balloon!.text).toBe('ラベル');
      expect(Number.isFinite(balloon!.x)).toBe(true);
      expect(Number.isFinite(balloon!.y)).toBe(true);
      expect(balloon!.alpha).toBeGreaterThan(0);
    }
  });

  it('actor iのballoonsエントリ(actorIndexを除く)は sceneAt(t - i*T/N) のballoons[0]と位相的に等価になる（deepRound6桁）', () => {
    const N = 4;
    const T = labeledTimeline.totalDuration;
    const times = [T * 0.1, T * 0.3, T * 0.62, T * 0.9];
    let sawNonNullPair = false;
    for (const t of times) {
      const multi = sceneAt(t, labeledTimeline, SEED, N);
      for (let i = 1; i < N; i++) {
        const offsetScene = sceneAt(t - (i * T) / N, labeledTimeline, SEED);
        const multiBalloon = multi.balloons.find((b) => b.actorIndex === i);
        const offsetBalloon = offsetScene.balloons.find((b) => b.actorIndex === 0);
        // 存在有無自体も位相的に一致するはず
        expect(multiBalloon == null).toBe(offsetBalloon == null);
        if (multiBalloon && offsetBalloon) {
          const { actorIndex: _mi, ...multiRest } = multiBalloon;
          const { actorIndex: _oi, ...offsetRest } = offsetBalloon;
          expect(deepRound(multiRest)).toEqual(deepRound(offsetRest));
          sawNonNullPair = true;
        }
      }
    }
    expect(sawNonNullPair).toBe(true);
  });

  it('ラベル無しエッジの走行中、およびpause区間中はballoonsにエントリが入らない', () => {
    // actorCount=1（プライマリのみ）で検証する。actorCount>1だと他actorが別位相で
    // まだラベル付きエッジ走行中の可能性があり、この検証の主旨（該当区間中は出ない）とずれるため。
    const edgeSeg = unlabeledTimeline.segments.find((s) => s.kind === 'edge')!;
    const mid = edgeSeg.t0 + (edgeSeg.t1 - edgeSeg.t0) * 0.5;
    const sceneDuringUnlabeledEdge = sceneAt(mid, unlabeledTimeline, SEED, 1);
    expect(sceneDuringUnlabeledEdge.balloons).toEqual([]);

    const pauseSeg = labeledTimeline.segments.find((s) => s.kind === 'pause')!;
    expect(pauseSeg).toBeTruthy();
    const pauseMid = pauseSeg!.t0 + (pauseSeg!.t1 - pauseSeg!.t0) * 0.5;
    const sceneDuringPause = sceneAt(pauseMid, labeledTimeline, SEED, 1);
    expect(sceneDuringPause.balloons).toEqual([]);
  });

  it('actorOffsets指定時も、各actorのballoonsエントリがactorIndexで正しく帰属し重複しない', () => {
    const T = labeledTimeline.totalDuration;
    const offsets = [0, T * 0.2, T * 0.5];
    const t = BALLOON_POPUP_DELAY + 0.05; // offsets[0]=0のactorがエッジ走行中でBALLOON_POPUP_DELAY超過
    const scene = sceneAt(t, labeledTimeline, SEED, 1, offsets);
    expect(scene.actors).toHaveLength(3);
    const balloon0 = scene.balloons.find((b) => b.actorIndex === 0);
    expect(balloon0).toBeDefined();
    expect(balloon0!.text).toBe('ラベル');
    // actorIndexの重複が無いこと
    const indices = scene.balloons.map((b) => b.actorIndex);
    expect(new Set(indices).size).toBe(indices.length);
  });

  it('決定的である（同一(t,seed,actorCount)で2回呼ぶとballoonsが深い等価）', () => {
    const t = labeledTimeline.totalDuration * 0.2;
    const a = sceneAt(t, labeledTimeline, SEED, 4);
    const b = sceneAt(t, labeledTimeline, SEED, 4);
    expect(b.balloons).toEqual(a.balloons);
  });
});
