// レーン速度（round4）のタイムライン焼き込み scaleTimeline のVitestテスト。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import {
  buildLaneRuntimes,
  concatTimelines,
  defaultRouteConfig,
  scaleTimeline,
  setLaneActorCount,
  setLaneSpeed,
  setBranchMode,
} from '../../src/core/lanes.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import { LANE_SPEED_OPTIONS } from '../../src/core/constants.ts';
import type { EdgePath } from '../../src/core/types.ts';

function makeEdge(
  id: string,
  sourceId: string | null,
  targetId: string | null,
  points: { x: number; y: number }[],
): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
const eBC = makeEdge('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
const chain = [eAB, eBC];

describe('scaleTimeline', () => {
  it('全セグメントのt0/t1・totalDurationがfactor倍になる', () => {
    const timeline = buildTimeline(chain, computeTourPlan(chain));
    const scaled = scaleTimeline(timeline, 2);
    expect(scaled.totalDuration).toBeCloseTo(timeline.totalDuration * 2, 9);
    expect(scaled.segments).toHaveLength(timeline.segments.length);
    scaled.segments.forEach((seg, i) => {
      const orig = timeline.segments[i]!;
      expect(seg.kind).toBe(orig.kind);
      expect(seg.t0).toBeCloseTo(orig.t0 * 2, 9);
      expect(seg.t1).toBeCloseTo(orig.t1 * 2, 9);
    });
  });

  it('factor=1で深い等価になる', () => {
    const timeline = buildTimeline(chain, computeTourPlan(chain));
    const scaled = scaleTimeline(timeline, 1);
    expect(scaled).toEqual(timeline);
  });

  it('不正factor（0・負・NaN・Infinity）はtimelineをそのまま返す（no-op）', () => {
    const timeline = buildTimeline(chain, computeTourPlan(chain));
    for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
      expect(scaleTimeline(timeline, bad)).toBe(timeline);
    }
  });

  it('決定性: 同一入力で2回呼んでも深い等価', () => {
    const timeline = buildTimeline(chain, computeTourPlan(chain));
    const a = scaleTimeline(timeline, 0.5);
    const b = scaleTimeline(timeline, 0.5);
    expect(b).toEqual(a);
  });
});

describe('buildLaneRuntimes: レーン速度の反映', () => {
  it('speed=2で尺が半分になり、セグメント種別・順序は不変', () => {
    const base = defaultRouteConfig(chain);
    const rtBase = buildLaneRuntimes(chain, base);

    const doubled = setLaneSpeed(base, 'lane-1', 2);
    const rtDoubled = buildLaneRuntimes(chain, doubled);

    expect(rtDoubled[0]!.timelines[0]!.totalDuration).toBeCloseTo(rtBase[0]!.timelines[0]!.totalDuration / 2, 9);
    expect(rtDoubled[0]!.timelines[0]!.segments.map((s) => s.kind)).toEqual(
      rtBase[0]!.timelines[0]!.segments.map((s) => s.kind),
    );
    expect(rtDoubled[0]!.timelines[0]!.segments).toHaveLength(rtBase[0]!.timelines[0]!.segments.length);
  });

  it('speed=1（既定）は従来のtimelineと深い等価', () => {
    const config = defaultRouteConfig(chain);
    const rt = buildLaneRuntimes(chain, config);
    const expected = buildTimeline(chain, computeTourPlan(chain));
    expect(rt[0]!.timelines[0]!).toEqual(expected);
  });

  it('境界: LANE_SPEED_OPTIONS両端（0.5x最遅・5x最速）で尺が1/speed倍・各セグメントも一様スケール', () => {
    const base = defaultRouteConfig(chain);
    const rtBase = buildLaneRuntimes(chain, base);
    const baseTl = rtBase[0]!.timelines[0]!;

    const slow = LANE_SPEED_OPTIONS[0]!; // 0.5x（最遅＝尺が2倍に伸びる）
    const fast = LANE_SPEED_OPTIONS[LANE_SPEED_OPTIONS.length - 1]!; // 5x（最速＝尺が1/5に縮む）

    for (const speed of [slow, fast]) {
      const rt = buildLaneRuntimes(chain, setLaneSpeed(base, 'lane-1', speed));
      const tl = rt[0]!.timelines[0]!;
      expect(tl.totalDuration).toBeCloseTo(baseTl.totalDuration / speed, 9);
      expect(tl.segments).toHaveLength(baseTl.segments.length);
      tl.segments.forEach((seg, i) => {
        const orig = baseTl.segments[i]!;
        expect(seg.kind).toBe(orig.kind);
        expect(seg.t0).toBeCloseTo(orig.t0 / speed, 9);
        expect(seg.t1).toBeCloseTo(orig.t1 / speed, 9);
      });
    }
  });
});

describe('scaleTimeline × concatTimelines の順序性（交互分岐バリアント連結との複合）', () => {
  it('scaleTimeline(concat(a,b)) と concat(scale(a),scale(b)) は深く等価（連結後スケールと個別スケール連結が可換）', () => {
    const a = makeEdge('a', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const b = makeEdge('b', 'C', 'D', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const tlA = buildTimeline([a], { version: 1, edgeOrder: ['a'] });
    const tlB = buildTimeline([b], { version: 1, edgeOrder: ['b'] });
    const factor = 1 / 2;

    const concatThenScale = scaleTimeline(concatTimelines([tlA, tlB]), factor);
    const scaleThenConcat = concatTimelines([scaleTimeline(tlA, factor), scaleTimeline(tlB, factor)]);

    expect(concatThenScale.totalDuration).toBeCloseTo(scaleThenConcat.totalDuration, 9);
    expect(concatThenScale.segments).toHaveLength(scaleThenConcat.segments.length);
    concatThenScale.segments.forEach((seg, i) => {
      const other = scaleThenConcat.segments[i]!;
      expect(seg.kind).toBe(other.kind);
      expect(seg.t0).toBeCloseTo(other.t0, 9);
      expect(seg.t1).toBeCloseTo(other.t1, 9);
    });
  });

  it('交互分岐レーン（V>=2）にspeedを掛けても、バリアント連結後の全体が一様スケールされる（順序性が保たれる）', () => {
    // H: 2枝の交互ノード（eH1/eH2）→ バリアント数2。連結タイムラインへspeed=2を適用
    const eAH = makeEdge('eAH', 'A', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eH1 = makeEdge('eH1', 'H', 'X1', [{ x: 50, y: 0 }, { x: 100, y: 0 }]);
    const eH2 = makeEdge('eH2', 'H', 'X2', [{ x: 50, y: 0 }, { x: 100, y: 50 }]);
    const laneEdges = [eAH, eH1, eH2];

    const base = setBranchMode(defaultRouteConfig(laneEdges), 'H', 'alternate');
    const rtBase = buildLaneRuntimes(laneEdges, base);
    expect(rtBase[0]!.variantCount).toBe(2); // 交互分岐が実効している前提を固定

    const rtFast = buildLaneRuntimes(laneEdges, setLaneSpeed(base, 'lane-1', 2));
    const baseTl = rtBase[0]!.timelines[0]!;
    const fastTl = rtFast[0]!.timelines[0]!;

    // バリアント数・セグメント数・種別順序は速度で不変
    expect(rtFast[0]!.variantCount).toBe(2);
    expect(fastTl.segments).toHaveLength(baseTl.segments.length);
    expect(fastTl.segments.map((s) => s.kind)).toEqual(baseTl.segments.map((s) => s.kind));
    // 連結後の全体（バリアント境界を跨ぐ後半セグメント含む）がまるごと1/2にスケールされる
    expect(fastTl.totalDuration).toBeCloseTo(baseTl.totalDuration / 2, 9);
    fastTl.segments.forEach((seg, i) => {
      const orig = baseTl.segments[i]!;
      expect(seg.t0).toBeCloseTo(orig.t0 / 2, 9);
      expect(seg.t1).toBeCloseTo(orig.t1 / 2, 9);
    });
  });
});

describe('actorCountはtotalDurationに影響しない（preservePlayheadの前提）', () => {
  it('setLaneActorCountを変えてもレーンのtimeline（segments/totalDuration）は深く等価', () => {
    const base = defaultRouteConfig(chain);
    const rtBase = buildLaneRuntimes(chain, base);

    for (const count of [1, 3, 10]) {
      const rt = buildLaneRuntimes(chain, setLaneActorCount(base, 'lane-1', count));
      expect(rt[0]!.lane.actorCount).toBe(count); // 設定自体は反映される
      // だがタイムライン（尺）は一切変わらない＝再生位置を保存しても意味がずれない
      expect(rt[0]!.timelines[0]!).toEqual(rtBase[0]!.timelines[0]!);
    }
  });

  it('speed変更は尺を変えるがactorCount変更は変えない（両者が直交していることを固定）', () => {
    const base = defaultRouteConfig(chain);
    const d0 = buildLaneRuntimes(chain, base)[0]!.timelines[0]!.totalDuration;
    const withActors = setLaneActorCount(base, 'lane-1', 7);
    const d1 = buildLaneRuntimes(chain, withActors)[0]!.timelines[0]!.totalDuration;
    expect(d1).toBeCloseTo(d0, 9); // actorCountでは不変
    const withSpeed = setLaneSpeed(withActors, 'lane-1', 2);
    const d2 = buildLaneRuntimes(chain, withSpeed)[0]!.timelines[0]!.totalDuration;
    expect(d2).toBeCloseTo(d0 / 2, 9); // speedでのみ変わる
  });
});
