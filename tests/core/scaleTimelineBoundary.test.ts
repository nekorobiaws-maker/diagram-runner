// レーン速度（round4）scaleTimeline の境界ケース網羅（yui追補・復元）。
// - LANE_SPEED_OPTIONS両端（0.5/5）でのスケール
// - speed×バリアント連結の複合（スカラースケールと連結の可換性）
// - actorCountはtotalDurationに影響しない（位相オフセット再生）
// - GIF尺（=最長レーンのtotalDuration）へのspeed反映
//
// scaleTimeline.test.ts（基本挙動）と重複しない境界だけをここに置く。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import {
  buildLaneRuntimes,
  concatTimelines,
  defaultRouteConfig,
  scaleTimeline,
  setLaneActorCount,
  setLaneSpeed,
} from '../../src/core/lanes.ts';
import { LANE_SPEED_OPTIONS } from '../../src/core/constants.ts';
import type { EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)),
    0,
  );
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
const eBC = mk('eBC', 'B', 'C', [{ x: 300, y: 0 }, { x: 600, y: 0 }]);
const chain = [eAB, eBC];

describe('scaleTimeline: LANE_SPEED_OPTIONS両端', () => {
  const min = LANE_SPEED_OPTIONS[0];
  const max = LANE_SPEED_OPTIONS[LANE_SPEED_OPTIONS.length - 1];

  it('レーン速度=最小(0.5)で尺が2倍（factor=1/0.5）になり、種別・順序は不変', () => {
    // 前提ガード: LANE_SPEED_OPTIONSの両端が0.5/5であること（定数が変わったら気付けるように）
    expect(min).toBe(0.5);
    expect(max).toBe(5);
    const base = defaultRouteConfig(chain);
    const rtBase = buildLaneRuntimes(chain, base);
    const slow = buildLaneRuntimes(chain, setLaneSpeed(base, 'lane-1', min));
    expect(slow[0]!.timelines[0]!.totalDuration).toBeCloseTo(rtBase[0]!.timelines[0]!.totalDuration / min, 9);
    expect(slow[0]!.timelines[0]!.segments.map((s) => s.kind)).toEqual(
      rtBase[0]!.timelines[0]!.segments.map((s) => s.kind),
    );
  });

  it('レーン速度=最大(5)で尺が1/5になる', () => {
    const base = defaultRouteConfig(chain);
    const rtBase = buildLaneRuntimes(chain, base);
    const fast = buildLaneRuntimes(chain, setLaneSpeed(base, 'lane-1', max));
    expect(fast[0]!.timelines[0]!.totalDuration).toBeCloseTo(rtBase[0]!.timelines[0]!.totalDuration / max, 9);
  });
});

describe('scaleTimeline: speed×バリアント連結の複合（可換性）', () => {
  it('「スケール→連結」と「連結→スケール」は等価（スカラースケールと連結の可換性）', () => {
    const a = mk('a', 'A', 'B', [{ x: 0, y: 0 }, { x: 200, y: 0 }]);
    const b = mk('b', 'C', 'D', [{ x: 0, y: 0 }, { x: 130, y: 0 }]);
    const tlA = buildTimeline([a], { version: 1, edgeOrder: ['a'] });
    const tlB = buildTimeline([b], { version: 1, edgeOrder: ['b'] });
    const factor = 1 / 3;

    // スケールしてから連結
    const scaleThenConcat = concatTimelines([scaleTimeline(tlA, factor), scaleTimeline(tlB, factor)]);
    // 連結してからスケール
    const concatThenScale = scaleTimeline(concatTimelines([tlA, tlB]), factor);

    expect(scaleThenConcat.segments).toHaveLength(concatThenScale.segments.length);
    expect(scaleThenConcat.totalDuration).toBeCloseTo(concatThenScale.totalDuration, 9);
    scaleThenConcat.segments.forEach((seg, i) => {
      const other = concatThenScale.segments[i]!;
      expect(seg.kind).toBe(other.kind);
      expect(seg.t0).toBeCloseTo(other.t0, 9);
      expect(seg.t1).toBeCloseTo(other.t1, 9);
    });
  });
});

describe('actorCountはtotalDurationに影響しない', () => {
  it('actorCountを1→最大級に変えてもtimelineは深い等価（尺不変・位相オフセット再生）', () => {
    const base = defaultRouteConfig(chain);
    const one = buildLaneRuntimes(chain, setLaneActorCount(base, 'lane-1', 1));
    const many = buildLaneRuntimes(chain, setLaneActorCount(base, 'lane-1', 10));
    expect(many[0]!.timelines[0]!).toEqual(one[0]!.timelines[0]!);
    // speedと併用してもactorCountはtotalDurationに寄与しない
    const withSpeed = setLaneSpeed(base, 'lane-1', 2);
    const s1 = buildLaneRuntimes(chain, setLaneActorCount(withSpeed, 'lane-1', 1));
    const s5 = buildLaneRuntimes(chain, setLaneActorCount(withSpeed, 'lane-1', 5));
    expect(s5[0]!.timelines[0]!.totalDuration).toBeCloseTo(s1[0]!.timelines[0]!.totalDuration, 9);
  });
});

describe('GIF尺（最長レーン）へのspeed反映', () => {
  it('複数レーンでは最長レーンの尺がGIF尺になり、遅いレーン(speed<1)がそれを決める', () => {
    const laneAEdge = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    const laneBEdge = mk('eCD', 'C', 'D', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    const edges = [laneAEdge, laneBEdge];
    // lane-1=遅い(0.5→尺2倍) / lane-2=速い(2→尺半分)。同一長エッジなので遅いレーンが最長になる。
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      lanes: [
        { id: 'lane-1', name: 'L1', characterId: null, edgeIds: ['eAB'], speed: 0.5, actorCount: 1 },
        { id: 'lane-2', name: 'L2', characterId: null, edgeIds: ['eCD'], speed: 2, actorCount: 1 },
      ],
    };
    const rt = buildLaneRuntimes(edges, config);
    const slowDur = rt[0]!.timelines[0]!.totalDuration;
    const fastDur = rt[1]!.timelines[0]!.totalDuration;
    // main.tsのrebuildRouteと同じ「最長レーン」集約
    const gifDuration = rt.reduce((max, r) => Math.max(max, r.timelines[0]!.totalDuration), 0);

    expect(slowDur).toBeGreaterThan(fastDur);
    expect(gifDuration).toBeCloseTo(slowDur, 9);
    // 遅いレーン(0.5)は速いレーン(2)の4倍の尺（1/0.5 ÷ 1/2 = 4）になり、speedがGIF尺へ焼き込まれている
    expect(slowDur / fastDur).toBeCloseTo(4, 6);
  });
});
