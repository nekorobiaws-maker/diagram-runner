import { describe, expect, it } from 'vitest';
import { hitTestEdge, pointSegmentDistance } from '../../src/core/edgeHitTest.ts';
import { polylineLength } from '../../src/core/polyline.ts';
import type { EdgePath, Pt } from '../../src/core/types.ts';

function makeEdge(id: string, points: Pt[]): EdgePath {
  return {
    id,
    label: id,
    points,
    length: polylineLength(points),
    sourceId: null,
    targetId: null,
    reversed: false,
  };
}

// L字型の折れ線: (0,0)->(10,0)->(10,10)。区間長10ずつ、総延長20（polyline.test.tsと同一形状）。
const lShape: Pt[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
];

describe('pointSegmentDistance', () => {
  it('垂直射影: 線分の内側に垂線の足が落ちる場合はtが中間値になる', () => {
    const result = pointSegmentDistance({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(result.t).toBeCloseTo(0.5);
    expect(result.distance).toBeCloseTo(5);
  });

  it('端点クランプ: 射影がa側の外に出る場合はt=0でaへの距離になる', () => {
    const result = pointSegmentDistance({ x: -5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(result.t).toBe(0);
    expect(result.distance).toBeCloseTo(Math.hypot(5, 5));
  });

  it('端点クランプ: 射影がb側の外に出る場合はt=1でbへの距離になる', () => {
    const result = pointSegmentDistance({ x: 15, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(result.t).toBe(1);
    expect(result.distance).toBeCloseTo(Math.hypot(5, 5));
  });

  it('1点に縮退した線分（a===b）はaへの距離、t=0を返す', () => {
    const result = pointSegmentDistance({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 });
    expect(result.t).toBe(0);
    expect(result.distance).toBeCloseTo(5);
  });
});

describe('hitTestEdge', () => {
  it('垂直射影がセグメント内にヒットし、arcLengthは始点からの累積弧長になる', () => {
    const edge = makeEdge('e1', lShape);
    const hit = hitTestEdge([edge], { x: 5, y: 3 }, 10);
    expect(hit).not.toBeNull();
    expect(hit!.edge.id).toBe('e1');
    expect(hit!.distance).toBeCloseTo(3);
    expect(hit!.arcLength).toBeCloseTo(5);
  });

  it('折れ点近傍: 両セグメントの候補があるとき、より近い方のセグメントとarcLengthが選ばれる', () => {
    const edge = makeEdge('e1', lShape);
    // (11,1): 第1セグメント(0,0)-(10,0)への距離はhypot(1,1)≈1.414、
    // 第2セグメント(10,0)-(10,10)への距離は1（第2セグメントの方が近い）
    const hit = hitTestEdge([edge], { x: 11, y: 1 }, 10);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(1);
    expect(hit!.arcLength).toBeCloseTo(11); // cumulative[1]=10 + t(0.1)*segLen(10)
  });

  it('tolerance境界ちょうどはヒットに含む', () => {
    const edge = makeEdge('e1', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const hit = hitTestEdge([edge], { x: 5, y: 1 }, 1);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(1);
  });

  it('tolerance未満のわずかな超過はミス（null）', () => {
    const edge = makeEdge('e1', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const hit = hitTestEdge([edge], { x: 5, y: 1 }, 0.999);
    expect(hit).toBeNull();
  });

  it('複数エッジ最近傍: より近いエッジが選ばれる（配列の並び順に依存しない）', () => {
    const near = makeEdge('near', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const far = makeEdge('far', [
      { x: 0, y: 5 },
      { x: 10, y: 5 },
    ]);
    const pt = { x: 5, y: 1 };
    expect(hitTestEdge([near, far], pt, 10)!.edge.id).toBe('near');
    expect(hitTestEdge([far, near], pt, 10)!.edge.id).toBe('near');
  });

  it('タイ決定性: 同距離の候補は配列で先に登場した方を採用する', () => {
    const a = makeEdge('a', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const b = makeEdge('b', [
      { x: 0, y: 2 },
      { x: 10, y: 2 },
    ]);
    const pt = { x: 5, y: 1 }; // aへの距離もbへの距離も1で同一
    expect(hitTestEdge([a, b], pt, 10)!.edge.id).toBe('a');
    expect(hitTestEdge([b, a], pt, 10)!.edge.id).toBe('b');
  });

  it('空配列は常にnull', () => {
    expect(hitTestEdge([], { x: 0, y: 0 }, 100)).toBeNull();
  });

  it('1点に縮退したエッジ（頂点1個のみ）はその点への距離で判定し、arcLengthは常に0', () => {
    const edge = makeEdge('degenerate', [{ x: 5, y: 5 }]);
    const hitInTolerance = hitTestEdge([edge], { x: 8, y: 9 }, 5);
    expect(hitInTolerance).not.toBeNull();
    expect(hitInTolerance!.distance).toBeCloseTo(5);
    expect(hitInTolerance!.arcLength).toBe(0);

    const hitOutOfTolerance = hitTestEdge([edge], { x: 8, y: 9 }, 4.9);
    expect(hitOutOfTolerance).toBeNull();
  });

  it('対角コーナー: 各軸ではtolerance以内でAABBを通過するがユークリッド距離では超過してnull', () => {
    // 線分(0,0)-(10,0)の端点(0,0)近傍、pt=(-0.8,-0.8): dx=0.8<tol=1, dy=0.8<tol=1でAABBは通過するが、
    // 最近傍点は端点(0,0)にクランプされユークリッド距離はhypot(0.8,0.8)≈1.131でtolerance=1を超えるためnull。
    const edge = makeEdge('e1', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const hit = hitTestEdge([edge], { x: -0.8, y: -0.8 }, 1);
    expect(hit).toBeNull();
  });

  it('頂点0個のエッジ（points空配列）は無視される', () => {
    const empty = makeEdge('empty', []);
    const real = makeEdge('real', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const hit = hitTestEdge([empty, real], { x: 5, y: 1 }, 10);
    expect(hit!.edge.id).toBe('real');
  });
});
