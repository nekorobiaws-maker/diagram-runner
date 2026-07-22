import { describe, expect, it } from 'vitest';
import { buildCumulativeLengths, pointAtPolyline, polylineLength } from '../../src/core/polyline.ts';
import type { Pt } from '../../src/core/types.ts';

// L字型の折れ線: (0,0)->(10,0)->(10,10)。区間長10ずつ、総延長20。
const points: Pt[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
];

describe('polyline', () => {
  it('polylineLength: 総延長を正しく計算する', () => {
    expect(polylineLength(points)).toBeCloseTo(20);
  });

  it('polylineLength: 頂点0/1個は0を返す', () => {
    expect(polylineLength([])).toBe(0);
    expect(polylineLength([{ x: 1, y: 1 }])).toBe(0);
  });

  it('buildCumulativeLengths: 累積長テーブルの境界値', () => {
    const cumulative = buildCumulativeLengths(points);
    expect(cumulative).toEqual([0, 10, 20]);
  });

  it('pointAtPolyline: 境界値 length=0 で始点を返す', () => {
    const sample = pointAtPolyline(points, 0);
    expect(sample.point).toEqual({ x: 0, y: 0 });
    expect(sample.direction).toEqual({ x: 1, y: 0 });
  });

  it('pointAtPolyline: 境界値 length=全長 で終点を返す', () => {
    const sample = pointAtPolyline(points, 20);
    expect(sample.point.x).toBeCloseTo(10);
    expect(sample.point.y).toBeCloseTo(10);
  });

  it('pointAtPolyline: 区間境界ちょうど(length=10)で頂点位置を返す', () => {
    const sample = pointAtPolyline(points, 10);
    expect(sample.point.x).toBeCloseTo(10);
    expect(sample.point.y).toBeCloseTo(0);
  });

  it('pointAtPolyline: 区間の中間点(length=5)を線形補間する', () => {
    const sample = pointAtPolyline(points, 5);
    expect(sample.point.x).toBeCloseTo(5);
    expect(sample.point.y).toBeCloseTo(0);
    expect(sample.direction).toEqual({ x: 1, y: 0 });
  });

  it('pointAtPolyline: 第2区間の中間点(length=15)を線形補間する', () => {
    const sample = pointAtPolyline(points, 15);
    expect(sample.point.x).toBeCloseTo(10);
    expect(sample.point.y).toBeCloseTo(5);
    expect(sample.direction).toEqual({ x: 0, y: 1 });
  });

  it('pointAtPolyline: 負の距離は0にクランプする', () => {
    const sample = pointAtPolyline(points, -5);
    expect(sample.point).toEqual({ x: 0, y: 0 });
  });

  it('pointAtPolyline: 全長を超える距離は終点にクランプする', () => {
    const sample = pointAtPolyline(points, 999);
    expect(sample.point.x).toBeCloseTo(10);
    expect(sample.point.y).toBeCloseTo(10);
  });

  it('pointAtPolyline: 頂点0個/1個でも例外を投げない', () => {
    expect(() => pointAtPolyline([], 5)).not.toThrow();
    expect(pointAtPolyline([{ x: 3, y: 4 }], 5).point).toEqual({ x: 3, y: 4 });
  });

  it('pointAtPolyline: 事前計算した累積長テーブルを渡しても同じ結果になる', () => {
    const cumulative = buildCumulativeLengths(points);
    const a = pointAtPolyline(points, 7);
    const b = pointAtPolyline(points, 7, cumulative);
    expect(b).toEqual(a);
  });
});
