import { describe, expect, it } from 'vitest';
import { normalizeEdgeDirection } from '../../src/core/directionCheck.ts';

// DESIGN.md §12: 「方向検証: 点列を人工的に反転したフィクスチャでreversed=trueが立ち、
// 走行方向が矢印と一致すること」。
// normalizeEdgeDirectionはGraphViewerAdapter.tsから切り出したDOM非依存の純粋関数のため、
// 実際のmxGraph/absolutePointsを用意しなくてもここで直接検証できる。

describe('directionCheck: normalizeEdgeDirection', () => {
  it('points[0]がtarget側に近い（人工的に反転させた）場合はreversed=trueになり、点列を反転する', () => {
    // 本来はsource(0,0)→target(100,0)だが、absolutePointsがtarget側から
    // 始まっている（draw.io上で矢印を手動反転したケース）を人工的に再現したフィクスチャ
    const reversedPoints = [
      { x: 100, y: 0 },
      { x: 0, y: 0 },
    ];
    const result = normalizeEdgeDirection(reversedPoints, { x: 0, y: 0 }, { x: 100, y: 0 });

    expect(result.reversed).toBe(true);
    expect(result.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it('走行方向が矢印(source→target)と一致する: 反転後の始点はsource側・終点はtarget側', () => {
    const reversedPoints = [
      { x: 100, y: 0 },
      { x: 0, y: 0 },
    ];
    const sourceCenter = { x: 0, y: 0 };
    const targetCenter = { x: 100, y: 0 };
    const result = normalizeEdgeDirection(reversedPoints, sourceCenter, targetCenter);

    const first = result.points[0]!;
    const last = result.points[result.points.length - 1]!;
    const distToSource = (p: { x: number; y: number }) => Math.hypot(p.x - sourceCenter.x, p.y - sourceCenter.y);
    const distToTarget = (p: { x: number; y: number }) => Math.hypot(p.x - targetCenter.x, p.y - targetCenter.y);

    expect(distToSource(first)).toBeLessThan(distToTarget(first));
    expect(distToTarget(last)).toBeLessThan(distToSource(last));
  });

  it('正しい向きの点列（既にsource→target）はreversed=falseで内容も変更されない', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const result = normalizeEdgeDirection(points, { x: 0, y: 0 }, { x: 100, y: 0 });

    expect(result.reversed).toBe(false);
    expect(result.points).toEqual(points);
  });

  it('折れ線（複数頂点）が反転している場合も正しく検出・反転する', () => {
    // orthogonalな迂回経路を模した4点の折れ線が逆順になっているケース
    const reversedPolyline = [
      { x: 100, y: 50 },
      { x: 100, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 50 },
    ];
    const result = normalizeEdgeDirection(reversedPolyline, { x: 0, y: 50 }, { x: 100, y: 50 });

    expect(result.reversed).toBe(true);
    expect(result.points[0]).toEqual({ x: 0, y: 50 });
    expect(result.points[result.points.length - 1]).toEqual({ x: 100, y: 50 });
  });

  it('頂点0個でも例外を投げず、reversed=falseを返す', () => {
    expect(() => normalizeEdgeDirection([], { x: 0, y: 0 }, { x: 1, y: 1 })).not.toThrow();
    const result = normalizeEdgeDirection([], { x: 0, y: 0 }, { x: 1, y: 1 });
    expect(result).toEqual({ points: [], reversed: false });
  });
});
