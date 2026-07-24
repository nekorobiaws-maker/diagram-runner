import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import { sceneAt } from '../../src/core/scene.ts';
import { TRAIL_COUNT, TRAIL_LIFETIME } from '../../src/core/constants.ts';
import type { EdgePath, Timeline } from '../../src/core/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '../fixtures/edgePaths.sample.json'), 'utf-8'),
) as { edgePaths: EdgePath[] };
const edgePaths = fixture.edgePaths;
const tourPlan = computeTourPlan(edgePaths);
const timeline = buildTimeline(edgePaths, tourPlan);
const SEED = 12345;

/**
 * 数値を丸めてから比較するための再帰ヘルパー。
 * 「ループ跨ぎ」等でtの生の値そのものが異なる（t vs t+totalDuration vs t-totalDuration）
 * ケースでは、wrapTime後の値はIEEE754の浮動小数点誤差（1e-10前後の相対誤差）で
 * ULP単位のズレが生じ得る。これは決定性の破れではなく浮動小数点演算の性質であり、
 * 視覚的には完全に同一（誤差は描画に一切影響しない）。そのため深い等価の判定は
 * 小数点以下6桁への丸めを介して行う。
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

describe('sceneAt: 決定性・スクラブ再現性', () => {
  it('同一t・同一seedで2回呼ぶと深い等価になる（丸め誤差もゼロ・完全に同一の計算経路）', () => {
    const t = timeline.totalDuration * 0.37;
    const a = sceneAt(t, timeline, SEED);
    const b = sceneAt(t, timeline, SEED);
    expect(b).toEqual(a);
  });

  it('ループを跨いでも同一tなら同じSceneになる（+1周・-1周。丸め6桁で深い等価）', () => {
    const t = timeline.totalDuration * 0.6;
    const base = sceneAt(t, timeline, SEED);
    const plusLap = sceneAt(t + timeline.totalDuration, timeline, SEED);
    const minusLap = sceneAt(t - timeline.totalDuration, timeline, SEED);
    expect(deepRound(plusLap)).toEqual(deepRound(base));
    expect(deepRound(minusLap)).toEqual(deepRound(base));
  });

  it('ちょうどtotalDuration(ループ境界)はt=0と同じSceneになる', () => {
    const atZero = sceneAt(0, timeline, SEED);
    const atWrap = sceneAt(timeline.totalDuration, timeline, SEED);
    expect(atWrap).toEqual(atZero);
  });

  it('シークで別時刻を経由してから同じtに戻っても同じSceneになる（スクラブ再現性）', () => {
    const t = 3.21;
    const before = sceneAt(t, timeline, SEED);
    sceneAt(999, timeline, SEED); // 別時刻を経由（状態を持たないことの確認）
    sceneAt(0.001, timeline, SEED);
    const after = sceneAt(t, timeline, SEED);
    expect(after).toEqual(before);
  });

  it('異なるseedでは（一般に）trailの内容が変わる', () => {
    // 走行中の適当な時刻でtrail粒子のjitterがseedに依存することを確認する
    const t = 2.5;
    const a = sceneAt(t, timeline, 1);
    const b = sceneAt(t, timeline, 2);
    expect(a.trail).not.toEqual(b.trail);
  });
});

describe('sceneAt: 移動状態（edge/transit/hop）', () => {
  it('t=0.05はe1(user1→orchestrator1)の走行中', () => {
    const scene = sceneAt(0.05, timeline, SEED);
    expect(scene.activeEdgeId).toBe('e1');
    expect(scene.actor.airborne).toBe(false);
  });

  it('hop区間中央ではairborne=trueになる', () => {
    const hopSeg = timeline.segments.find((s) => s.kind === 'hop');
    expect(hopSeg).toBeTruthy();
    const mid = hopSeg!.t0 + (hopSeg!.t1 - hopSeg!.t0) / 2;
    const scene = sceneAt(mid, timeline, SEED);
    expect(scene.actor.airborne).toBe(true);
    expect(scene.activeEdgeId).toBeNull();
  });

  it('transit区間中はairborne=falseのまま（歩き渡り。放物線ジャンプしない）', () => {
    const transitSeg = timeline.segments.find((s) => s.kind === 'transit');
    expect(transitSeg).toBeTruthy();
    const mid = transitSeg!.t0 + (transitSeg!.t1 - transitSeg!.t0) / 2;
    const scene = sceneAt(mid, timeline, SEED);
    expect(scene.actor.airborne).toBe(false);
  });

  it('pause区間中は対象ノード位置で静止し、pulsesにそのnodeIdが入る', () => {
    const pauseSeg = timeline.segments.find((s) => s.kind === 'pause');
    expect(pauseSeg).toBeTruthy();
    const mid = pauseSeg!.t0 + (pauseSeg!.t1 - pauseSeg!.t0) / 2;
    const scene = sceneAt(mid, timeline, SEED);
    if (pauseSeg!.kind === 'pause') {
      expect(scene.actor.x).toBeCloseTo(pauseSeg!.at.x, 5);
      expect(scene.actor.y).toBeCloseTo(pauseSeg!.at.y, 5);
      expect(scene.pulses).toHaveLength(1);
      expect(scene.pulses[0]!.nodeId).toBe(pauseSeg!.nodeId);
      expect(scene.pulses[0]!.age).toBeCloseTo(mid - pauseSeg!.t0, 9);
    }
  });

  it('エッジ走行終了時点でedgeProgressは全12エッジが1になる', () => {
    const lastPause = [...timeline.segments].reverse().find((s) => s.kind === 'pause')!;
    const scene = sceneAt(lastPause.t0 + 0.01, timeline, SEED);
    for (const id of tourPlan.edgeOrder) {
      expect(scene.edgeProgress.get(id)).toBeCloseTo(1, 5);
    }
  });

  it('スプライトのコマは走行累計距離/STRIDE_PXで単調非減少になる（滑らない）', () => {
    const samples = [0.1, 0.5, 1.0, 2.0, 4.0];
    let prevFrame = -Infinity;
    for (const t of samples) {
      const scene = sceneAt(t, timeline, SEED);
      expect(scene.actor.spriteFrame).toBeGreaterThanOrEqual(prevFrame);
      prevFrame = scene.actor.spriteFrame;
    }
  });
});

describe('sceneAt: エッジ0本（異常系）', () => {
  it('例外を投げず既定Sceneを返す', () => {
    const empty = buildTimeline([], { version: 1, edgeOrder: [] });
    expect(() => sceneAt(5, empty, SEED)).not.toThrow();
    const scene = sceneAt(5, empty, SEED);
    expect(scene.activeEdgeId).toBeNull();
    expect(scene.edgeProgress.size).toBe(0);
  });
});

describe('sceneAt: finale区間の位置解決（前工程レビュー指摘の回帰防止）', () => {
  // レビュー指摘: 「finaleセグメントのkinematicsは直前がpause以外だと座標を{x:0,y:0}に
  // フォールバックする。末尾が浮遊エッジ（source/target欠落）で終わる図ではbuildTimelineが
  // pauseを挿入しないため、finale直前がedgeになりキャラ・紙吹雪・トレイルが原点へ
  // 瞬間移動する」不具合を、直前セグメントを種別問わず遡って最後の有効座標を採るよう修正した。
  // ここではその不具合を直接再現する合成タイムライン（targetId欠落の浮遊エッジで終わる）で検証する。

  const floatingEdge: EdgePath = {
    id: 'f1',
    label: '',
    points: [
      { x: 10, y: 20 },
      { x: 110, y: 20 },
    ],
    length: 100,
    sourceId: null,
    targetId: null, // targetId欠落 → buildTimelineはpauseを挿入しない（buildTimeline.ts L91ガード）
    reversed: false,
  };
  const floatingTimeline = buildTimeline([floatingEdge], { version: 1, edgeOrder: ['f1'] });

  it('finale直前がpauseでなくedge（浮遊エッジ）でも、座標は{0,0}にフォールバックせず直前エッジの終端になる', () => {
    const kinds = floatingTimeline.segments.map((s) => s.kind);
    // pauseが挿入されないため edge -> finale の並びになっていること（不具合の前提条件）を確認
    expect(kinds).toEqual(['edge', 'finale']);

    // round: FINALE_DURATION=0（到着後は即座に次の周回へ移る仕様）のため、buildTimeline経由の
    // finaleセグメントは区間長ゼロで時間的に到達不能（wrapTimeで必ず次周回の先頭に丸められる）。
    // resolveFinaleOriginの位置解決ロジック自体は健在なので、finale区間に幅を持たせた合成
    // Timelineを直接組み立てて回帰防止する。
    const floatingEdgeSeg = floatingTimeline.segments.find((s) => s.kind === 'edge')!;
    const widenedTimeline: Timeline = {
      segments: [floatingEdgeSeg, { kind: 'finale', t0: floatingEdgeSeg.t1, t1: floatingEdgeSeg.t1 + 1 }],
      totalDuration: floatingEdgeSeg.t1 + 1,
    };
    const scene = sceneAt(floatingEdgeSeg.t1 + 0.05, widenedTimeline, SEED);

    expect(scene.actor.x).toBeCloseTo(110, 5);
    expect(scene.actor.y).toBeCloseTo(20, 5);
    // 修正前の不具合ならここが{0,0}になっていた
    expect(scene.actor.x).not.toBeCloseTo(0, 1);
  });
});

describe('sceneAt: トレイルのループ境界（レビュー指摘の回帰防止）', () => {
  // レビュー指摘: computeTrailはwrapTime(tt-age, total)で残像の発生源を求めるため、
  // 周回リスタート直後（tt-age<0）はtotal付近＝finale（終点）へ回り込み、始点にいる
  // はずのキャラのトレイルだけ終点ノード付近に散る（テレポート的なゴースト残像）。
  // 始点(A)と終点(C)が離れた直線状の巡回で検証する。
  const eAB: EdgePath = {
    id: 'gAB',
    label: '',
    points: [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
    ],
    length: 500,
    sourceId: 'A',
    targetId: 'B',
    reversed: false,
  };
  const eBC: EdgePath = {
    id: 'gBC',
    label: '',
    points: [
      { x: 500, y: 0 },
      { x: 1000, y: 0 },
    ],
    length: 500,
    sourceId: 'B',
    targetId: 'C',
    reversed: false,
  };
  const straightTimeline = buildTimeline([eAB, eBC], { version: 1, edgeOrder: ['gAB', 'gBC'] });

  it('周回開始直後（t<TRAIL_LIFETIME）はどの粒子も前周回のfinale時刻へ回り込まず、本来age<=tを満たす粒子だけが残る', () => {
    const step = TRAIL_LIFETIME / (TRAIL_COUNT + 1);
    const t = step * 0.5; // 最初のage(=step*1)未満 → 全粒子がspawnT<0でスキップされるはず
    const scene = sceneAt(t, straightTimeline, SEED);
    expect(scene.trail.length).toBe(0);
  });

  it('周回開始直後に生成される粒子があっても、終点(finale)付近にワープせず現在のアクター位置の近傍にとどまる', () => {
    const step = TRAIL_LIFETIME / (TRAIL_COUNT + 1);
    const t = step * 2.5; // age=step*1, step*2の2粒子だけspawnT>=0で生成される想定
    const scene = sceneAt(t, straightTimeline, SEED);
    expect(scene.trail.length).toBeGreaterThan(0);

    // finale（終点C=x:1000）近傍の座標に落ちていないことを確認する
    // （修正前バグならwrapTimeでfinale=x:1000へ回り込んでいた）
    for (const p of scene.trail) {
      expect(Math.abs(p.x - 1000)).toBeGreaterThan(100);
    }
  });

  it('十分時間が経過した後（t>=TRAIL_LIFETIME）は通常通りTRAIL_COUNT分のトレイルが生成される', () => {
    const t = TRAIL_LIFETIME + 0.5;
    const scene = sceneAt(t, straightTimeline, SEED);
    expect(scene.trail.length).toBe(TRAIL_COUNT);
  });
});

describe('sceneAt: M4演出（ぽよん波紋・土煙・吹き出しポップ）', () => {
  it('pause区間中はpulsesにringRadius/ringAlpha/punchScaleが解決済みで入る', () => {
    const pauseSeg = timeline.segments.find((s) => s.kind === 'pause')!;
    const scene = sceneAt(pauseSeg.t0 + 0.05, timeline, SEED);
    expect(scene.pulses).toHaveLength(1);
    const pulse = scene.pulses[0]!;
    expect(pulse.ringRadius).toBeGreaterThan(0);
    expect(pulse.ringAlpha).toBeGreaterThan(0);
    expect(pulse.ringAlpha).toBeLessThanOrEqual(0.8);
    expect(pulse.punchScale).toBeGreaterThanOrEqual(1);
  });

  it('パンチスケールはpause開始直後と終了間際で1に近く、中間でピーク(約1.18)に近づく', () => {
    const pauseSeg = timeline.segments.find((s) => s.kind === 'pause')!;
    const early = sceneAt(pauseSeg.t0 + 0.001, timeline, SEED).pulses[0]!.punchScale;
    const mid = sceneAt(pauseSeg.t0 + 0.175, timeline, SEED).pulses[0]!.punchScale; // PULSE_PUNCH_DURATION/2
    expect(early).toBeCloseTo(1, 1);
    expect(mid).toBeGreaterThan(1.05);
  });

  it('hop着地直後にdustが4粒生成され、時間経過でフェードする', () => {
    const hopSeg = timeline.segments.find((s) => s.kind === 'hop')!;
    const justLanded = sceneAt(hopSeg.t1 + 0.01, timeline, SEED);
    expect(justLanded.dust.length).toBe(4);
    const later = sceneAt(hopSeg.t1 + 0.5, timeline, SEED); // HOP_DUST_LIFETIMEを超えている
    expect(later.dust.length).toBe(0);
  });

  it('吹き出し登場直後はscaleが1未満から始まり、時間経過で1に収束する（ポップイン）', () => {
    // BALLOON_POPUP_DELAY(0.15s)直後（ポップし始めた瞬間）
    const scene = sceneAt(0.15 + 0.001, timeline, SEED);
    // e1走行中でラベルがある前提（架空データではなく実サンプルのため、balloonがnullの可能性は低いが念のため確認）
    const balloon = scene.balloons.find((b) => b.actorIndex === 0);
    if (balloon) {
      expect(balloon.scale).toBeGreaterThanOrEqual(0);
      expect(balloon.scale).toBeLessThan(1);
      const later = sceneAt(0.15 + 0.3, timeline, SEED);
      const laterBalloon = later.balloons.find((b) => b.actorIndex === 0);
      if (laterBalloon) {
        expect(laterBalloon.scale).toBeCloseTo(1, 5);
      }
    }
  });

  it('同一t・同一seedなら決定的（M4拡張フィールドを含めて深い等価）', () => {
    const t = timeline.totalDuration * 0.42;
    const a = sceneAt(t, timeline, SEED);
    const b = sceneAt(t, timeline, SEED);
    expect(b).toEqual(a);
  });
});

describe('sceneAt: 複数アクター（時間オフセット再生。M6拡張・DESIGN.md §13）', () => {
  it('第4引数(actorCount)省略時はactorsの長さが1で、actors[0]がactorと参照一致する（後方互換）', () => {
    const t = timeline.totalDuration * 0.3;
    const scene = sceneAt(t, timeline, SEED);
    expect(scene.actors).toHaveLength(1);
    expect(scene.actors[0]).toBe(scene.actor);
  });

  it('actorCount:1を明示しても省略時と深い等価になる（完全後方互換）', () => {
    const t = timeline.totalDuration * 0.55;
    const omitted = sceneAt(t, timeline, SEED);
    const explicit = sceneAt(t, timeline, SEED, 1);
    expect(explicit).toEqual(omitted);
  });

  it('actorCount:5を指定するとactorsが5体になる', () => {
    const t = timeline.totalDuration * 0.4;
    const scene = sceneAt(t, timeline, SEED, 5);
    expect(scene.actors).toHaveLength(5);
  });

  it('i体目(i=1..3)は t - i*totalDuration/N 時点のプライマリActorStateと丸め6桁で深い等価になる', () => {
    const t = timeline.totalDuration * 0.62;
    const N = 4;
    const multi = sceneAt(t, timeline, SEED, N);
    for (let i = 1; i < N; i++) {
      const offsetScene = sceneAt(t - (i * timeline.totalDuration) / N, timeline, SEED);
      expect(deepRound(multi.actors[i])).toEqual(deepRound(offsetScene.actor));
    }
  });

  it('同一(t, seed, actorCount)なら決定的（2回呼んで深い等価）。ループ跨ぎでも丸め6桁で一致する', () => {
    const t = timeline.totalDuration * 0.48;
    const a = sceneAt(t, timeline, SEED, 6);
    const b = sceneAt(t, timeline, SEED, 6);
    expect(b).toEqual(a);

    const plusLap = sceneAt(t + timeline.totalDuration, timeline, SEED, 6);
    expect(deepRound(plusLap)).toEqual(deepRound(a));
  });

  it('体数がプライマリ位相の演出(pulses/activeEdgeId/edgeProgress)に影響せず、balloonsのactorIndex 0エントリは体数不変', () => {
    const times = [0.05, timeline.totalDuration * 0.3, timeline.totalDuration * 0.9];
    for (const t of times) {
      const single = sceneAt(t, timeline, SEED, 1);
      const multi = sceneAt(t, timeline, SEED, 7);
      expect(multi.balloons.filter((b) => b.actorIndex === 0)).toEqual(single.balloons);
      expect(multi.pulses).toEqual(single.pulses);
      expect(multi.activeEdgeId).toBe(single.activeEdgeId);
      expect(multi.edgeProgress).toEqual(single.edgeProgress);
    }
  });

  it('trail/dustは各アクターの分が合成され、actorCount:3のtrail粒数はactorCount:1の3倍になる', () => {
    const t = timeline.totalDuration * 0.35;
    const single = sceneAt(t, timeline, SEED, 1);
    const triple = sceneAt(t, timeline, SEED, 3);
    expect(triple.trail.length).toBe(single.trail.length * 3);
  });

  it('異常系: 空タイムラインでactorCount:5を指定しても例外を投げず、actorsは1体のまま', () => {
    const empty = buildTimeline([], { version: 1, edgeOrder: [] });
    expect(() => sceneAt(5, empty, SEED, 5)).not.toThrow();
    expect(sceneAt(5, empty, SEED, 5).actors).toHaveLength(1);
  });

  it('異常系: actorCountが0や負数・小数でも1体以上に丸められる（floor→最低1）', () => {
    expect(sceneAt(1, timeline, SEED, 0).actors).toHaveLength(1);
    expect(sceneAt(1, timeline, SEED, -3).actors).toHaveLength(1);
    expect(sceneAt(1, timeline, SEED, 2.9).actors).toHaveLength(2);
  });
});
