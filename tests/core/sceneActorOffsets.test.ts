// sceneAtの第5引数actorOffsets（round7: 交互モードのラウンドロビン化）の経路を固定する。
//
// 交互モード×複数体は「1体ずつ交互に別の枝へ振り分ける」仕様に確定した（ユーザーフィードバック:
// 「交互に流すが、交互に流れない。5個上に行った後に5個下に行く。交互に流れるようにして」）。
// lanes.tsのbuildLaneRuntimesが並行トラックごとにactor位相オフセット列を事前計算し、
// sceneAtはそれを「actors[j] = 位相(t - offsets[j])の状態」として消費するだけ（by design、
// sceneAt自身はその値が交互分岐由来かどうかを一切知らない。責務分離）。
// このファイルはsceneAt単体（黒箱の入出力）のみを対象とし、lanes.ts側のオフセット導出・
// 枝純度はtests/core/lanesRoundRobin.test.tsで検証する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { buildLaneRuntimes, defaultRouteConfig, setBranchMode, setLaneActorCount } from '../../src/core/lanes.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { TRAIL_LIFETIME } from '../../src/core/constants.ts';
import type { EdgeEndAction, EdgePath } from '../../src/core/types.ts';

const SEED = 999;

/**
 * 数値を丸めてから比較するための再帰ヘルパー（scene.test.tsのdeepRoundと同じ流儀）。
 * 「t - offsets[j]を直接渡す」経路と「base=wrapTime(t)を経てからoffsetを引く」経路は
 * 数学的には同一でもIEEE754の演算順序差でULP単位の誤差が生じ得るため、6桁丸めで比較する。
 */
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

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

// シンプルな単一エッジのTimeline（基本経路検証用）
const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
const simpleTimeline = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] });

// S(0,250) --eSH--> H(100,250) --eH1--> X1(300,0)   [枝A: y座標が0側へ大きく振れる]
//                            \--eH2--> X2(300,500)  [枝B: y座標が500側へ大きく振れる]
const eSH = makeEdge('eSH', 'S', 'H', [{ x: 0, y: 250 }, { x: 100, y: 250 }]);
const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 100, y: 250 }, { x: 300, y: 0 }]);
const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 100, y: 250 }, { x: 300, y: 500 }]);
const branchEdges = [eSH, eH1, eH2];

/** y座標から「今どちらの枝にいるか」を判定する。中立地帯（H・S付近やpause/transit中）はnullを返す */
function classify(y: number): 'A' | 'B' | null {
  if (y < 230) return 'A';
  if (y > 270) return 'B';
  return null;
}

describe('sceneAt: actorOffsets引数（round7）', () => {
  it('actorOffsets=[0, T/4, T/2]で、actors[j]がsceneAt(t - offsets[j], tl, seed).actorと深い等価になる（j=0含む）', () => {
    const T = simpleTimeline.totalDuration;
    const offsets = [0, T / 4, T / 2];
    const t = T * 0.6;

    const scene = sceneAt(t, simpleTimeline, SEED, 1, offsets);
    expect(scene.actors).toHaveLength(3);
    for (let j = 0; j < offsets.length; j++) {
      const expected = sceneAt(t - offsets[j]!, simpleTimeline, SEED).actor;
      expect(deepRound(scene.actors[j])).toEqual(deepRound(expected));
    }
  });

  it('actorOffsets[0]!==0のとき、プライマリ限定演出もそのactorの位相基準になる（トラック内の代表actorが真のt=0基準とは限らない仕様）', () => {
    const T = simpleTimeline.totalDuration;
    const offset0 = T * 0.3;
    const t = T * 0.5;
    const scene = sceneAt(t, simpleTimeline, SEED, 1, [offset0]);
    const expected = sceneAt(t - offset0, simpleTimeline, SEED);
    expect(scene.actor).toEqual(expected.actor);
    expect(scene.balloons).toEqual(expected.balloons);
  });

  it('actorOffsets未指定/空配列は従来経路と深い等価になる（後方互換）', () => {
    const t = simpleTimeline.totalDuration * 0.42;
    const base = sceneAt(t, simpleTimeline, SEED, 4);
    const withUndefined = sceneAt(t, simpleTimeline, SEED, 4, undefined);
    const withEmpty = sceneAt(t, simpleTimeline, SEED, 4, []);
    expect(withUndefined).toEqual(base);
    expect(withEmpty).toEqual(base);
  });

  it('境界（t=0・T±ε・オフセット境界）で有限かつ例外を投げない', () => {
    const T = simpleTimeline.totalDuration;
    const offsets = [0, T * 0.25, T * 0.75];
    const candidates = [0, T - 0.001, T, T + 0.001, offsets[1]! - 0.001, offsets[1]!, offsets[2]! + 0.001];
    for (const t of candidates) {
      expect(() => sceneAt(t, simpleTimeline, SEED, 1, offsets)).not.toThrow();
      const scene = sceneAt(t, simpleTimeline, SEED, 1, offsets);
      for (const a of scene.actors) {
        expect(Number.isFinite(a.x)).toBe(true);
        expect(Number.isFinite(a.y)).toBe(true);
      }
    }
  });

  it('endEffectsのactorIndexが各actorのオフセット位相と一致して帰属する', () => {
    const tiny = makeEdge('f1', null, null, [{ x: 0, y: 0 }, { x: 1, y: 0 }]);
    const endActions = new Map<string, EdgeEndAction>([['f1', 'defeat']]);
    const timeline = buildTimeline([tiny], { version: 1, edgeOrder: ['f1'] }, { endActions });
    const actionSeg = timeline.segments.find((s) => s.kind === 'action')!;
    const mid = actionSeg.t0 + (actionSeg.t1 - actionSeg.t0) / 2;

    // オフセット0のactorが必ずaction区間内に来るよう先頭を0にし、残りはtotalDuration付近に逃がす
    const offsets = [0, timeline.totalDuration * 0.9];
    const scene = sceneAt(mid, timeline, SEED, 1, offsets);
    expect(scene.actors).toHaveLength(2);
    const idx0Effects = scene.endEffects.filter((e) => e.actorIndex === 0);
    expect(idx0Effects).toHaveLength(1);
    expect(idx0Effects[0]!.kind).toBe('defeat');
    // actorIndexの重複が無いこと
    const indices = scene.endEffects.map((e) => e.actorIndex);
    expect(new Set(indices).size).toBe(indices.length);
  });

  it('trail/dustが各actorの位相分だけ合成される（オフセット1体分=単体呼び出しの1体分と同数）', () => {
    // 各actorの位相(t-offsets[j])がいずれもTRAIL_LIFETIME以上になるよう選ぶことで、
    // 全員のtrail生成がspawnT<0でスキップされない（0を跨がない）ようにする
    // （tt=0はcomputeTrailの「同一周回内の履歴のみ」規則によりtrailが0粒になる意図的な仕様のため、
    // このテストの主旨=「体数分だけ単純加算されること」の検証からは意図的に外す。round: FINALE_
    // DURATION短縮でtotalDuration比率のoffsetだとTRAIL_LIFETIMEを割り込むため、絶対値で固定する）。
    const t = TRAIL_LIFETIME + 0.5;
    const offsets = [0, 0.1, 0.2];
    const single = sceneAt(t, simpleTimeline, SEED);
    const withOffsets = sceneAt(t, simpleTimeline, SEED, 1, offsets);
    expect(withOffsets.trail.length).toBe(single.trail.length * 3);
    expect(withOffsets.dust.length).toBe(single.dust.length * 3);
  });

  it('同一(t, timeline, seed, actorOffsets)なら決定的（2回呼んで深い等価）', () => {
    const T = simpleTimeline.totalDuration;
    const offsets = [0, T / 3, (2 * T) / 3];
    const t = T * 0.71;
    const a = sceneAt(t, simpleTimeline, SEED, 1, offsets);
    const b = sceneAt(t, simpleTimeline, SEED, 1, offsets);
    expect(b).toEqual(a);
  });

  it('順番モード(sequential)×actorCount>1は旧式t - i*totalDuration/Nの計算経路と深い等価になる（後方互換の回帰）', () => {
    const base = defaultRouteConfig(branchEdges);
    const runtimes = buildLaneRuntimes(branchEdges, base); // branchModes未設定=sequential
    expect(runtimes[0]!.variantCount).toBe(1);
    const timeline = runtimes[0]!.timelines[0]!;
    expect(runtimes[0]!.trackActorOffsets[0]).toBeNull();

    const N = 4;
    const t = timeline.totalDuration * 0.61;
    const multi = sceneAt(t, timeline, SEED, N);
    for (let i = 1; i < N; i++) {
      const oldFormulaScene = sceneAt(t - (i * timeline.totalDuration) / N, timeline, SEED);
      // 数学的には同一の位相でも、直接引数で渡す経路とtotalDuration計算を経由する経路とで
      // IEEE754の演算順序差によりULP単位の誤差が生じ得るため、深い等価ではなく6桁丸めで比較する
      // （ファイル冒頭のdeepRoundヘルパーのコメントと同じ理由。round: FINALE_DURATION短縮で
      // totalDurationの値が変わり、この差が顕在化したため追随修正）。
      expect(deepRound(multi.actors[i])).toEqual(deepRound(oldFormulaScene.actor));
    }
  });

  it('黒箱の仕様固定: buildLaneRuntimes出力(交互×N=4)のある時刻で、枝Aと枝Bのactorが同時に存在する（旧・群れ実装への回帰防止）', () => {
    const config = setBranchMode(setLaneActorCount(defaultRouteConfig(branchEdges), 'lane-1', 4), 'H', 'alternate');
    const runtimes = buildLaneRuntimes(branchEdges, config);
    const rt = runtimes[0]!;
    expect(rt.timelines.length).toBe(2); // ラウンドロビンで2トラックに分割される

    let sawBothBranchesAtSameTime = false;
    const T = rt.timelines[0]!.totalDuration;
    const steps = 400;
    for (let s = 0; s <= steps && !sawBothBranchesAtSameTime; s++) {
      const t = (T * s) / steps;
      const classesAtT = new Set<'A' | 'B'>();
      rt.timelines.forEach((tl, k) => {
        const scene = sceneAt(t, tl, SEED, rt.effectiveActorCount, rt.trackActorOffsets[k] ?? undefined);
        for (const actor of scene.actors) {
          const c = classify(actor.y);
          if (c) classesAtT.add(c);
        }
      });
      if (classesAtT.size === 2) sawBothBranchesAtSameTime = true;
    }
    expect(sawBothBranchesAtSameTime).toBe(true);
  });
});
