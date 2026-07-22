import { describe, expect, it } from 'vitest';
import {
  edgesIntersectingRect,
  normalizeRect,
  polylineIntersectsRect,
  rectContainsPoint,
  type SelectRect,
} from '../../src/core/rectSelect.ts';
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

describe('normalizeRect', () => {
  it('左上→右下ドラッグはそのままの矩形になる', () => {
    const rect = normalizeRect({ x: 0, y: 0 }, { x: 10, y: 20 });
    expect(rect).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });

  it('逆隅（右下→左上）ドラッグでも同じ正規化矩形になる', () => {
    const rect = normalizeRect({ x: 10, y: 20 }, { x: 0, y: 0 });
    expect(rect).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });

  it('他の2隅（右上→左下・左下→右上）でも同じ正規化矩形になる', () => {
    const rect1 = normalizeRect({ x: 10, y: 0 }, { x: 0, y: 20 });
    const rect2 = normalizeRect({ x: 0, y: 20 }, { x: 10, y: 0 });
    expect(rect1).toEqual({ x: 0, y: 0, width: 10, height: 20 });
    expect(rect2).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });
});

describe('rectContainsPoint', () => {
  const rect: SelectRect = { x: 0, y: 0, width: 10, height: 10 };

  it('矩形の内部の点はtrue', () => {
    expect(rectContainsPoint(rect, { x: 5, y: 5 })).toBe(true);
  });

  it('境界ちょうど（辺・頂点）はtrue', () => {
    expect(rectContainsPoint(rect, { x: 0, y: 0 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 10, y: 10 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 5, y: 0 })).toBe(true);
  });

  it('矩形の外側の点はfalse', () => {
    expect(rectContainsPoint(rect, { x: -0.01, y: 5 })).toBe(false);
    expect(rectContainsPoint(rect, { x: 5, y: 10.01 })).toBe(false);
  });
});

describe('polylineIntersectsRect', () => {
  const rect: SelectRect = { x: 10, y: 10, width: 20, height: 20 }; // (10,10)-(30,30)

  it('完全包含: 折れ線の全頂点が矩形内ならtrue', () => {
    const points: Pt[] = [
      { x: 15, y: 15 },
      { x: 20, y: 20 },
      { x: 25, y: 15 },
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(true);
  });

  it('貫通: 全頂点が矩形外でもlegが矩形を横切ればtrue', () => {
    // (0,20)->(40,20) は矩形(10,10)-(30,30)のy=20ラインを水平に貫通する
    const points: Pt[] = [
      { x: 0, y: 20 },
      { x: 40, y: 20 },
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(true);
  });

  it('AABBは重なるがL字が矩形をすり抜けて非交差', () => {
    // L字 (0,0)->(0,50)->(50,50) はAABB(0,0)-(50,50)が矩形(10,10)-(30,30)を包含するが、
    // 折れ線自体は矩形の外周（左辺x=0と下辺y=50）を通るだけで矩形の内部には入らない
    const points: Pt[] = [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 50, y: 50 },
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(false);
  });

  it('境界ちょうど接触（頂点が矩形の辺上）はtrue', () => {
    const points: Pt[] = [
      { x: 10, y: 0 }, // 矩形上辺の延長線上、x=10で辺に接触
      { x: 10, y: 10 }, // 矩形の左上頂点そのもの
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(true);
  });

  it('境界のわずか外側（すれすれ非接触）はfalse', () => {
    const points: Pt[] = [
      { x: 9.99, y: -5 },
      { x: 9.99, y: 5 },
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(false);
  });

  it('1点に縮退したポリライン: 矩形内ならtrue', () => {
    expect(polylineIntersectsRect([{ x: 20, y: 20 }], rect)).toBe(true);
  });

  it('1点に縮退したポリライン: 矩形外ならfalse', () => {
    expect(polylineIntersectsRect([{ x: 0, y: 0 }], rect)).toBe(false);
  });

  it('空pointsは常にfalse', () => {
    expect(polylineIntersectsRect([], rect)).toBe(false);
  });

  it('幅0・高さ0（点に縮退した）矩形: 折れ線の頂点がちょうどその点に一致すればtrue', () => {
    const zeroRect: SelectRect = { x: 5, y: 5, width: 0, height: 0 };
    const points: Pt[] = [
      { x: 5, y: 5 },
      { x: 10, y: 10 },
    ];
    expect(polylineIntersectsRect(points, zeroRect)).toBe(true);
  });

  it('幅0・高さ0矩形: legがその点を素通りするだけ（頂点が一致しない）場合はfalse（既知の縮退。下記テスト参照）', () => {
    const zeroRect: SelectRect = { x: 5, y: 5, width: 0, height: 0 };
    const points: Pt[] = [
      { x: 0, y: 5 },
      { x: 10, y: 5 },
    ];
    expect(polylineIntersectsRect(points, zeroRect)).toBe(false);
  });

  it('幅0・高さ0矩形: 通らなければfalse', () => {
    const zeroRect: SelectRect = { x: 5, y: 5, width: 0, height: 0 };
    const points: Pt[] = [
      { x: 0, y: 6 },
      { x: 10, y: 6 },
    ];
    expect(polylineIntersectsRect(points, zeroRect)).toBe(false);
  });

  it('既知の縮退（仕様固定）: 高さ0の矩形の辺の延長線上に両端点が矩形外で共線に重なるlegは検出しない', () => {
    // rect: (0,5)-(10,5) に退化した高さ0の矩形。leg (-5,5)->(15,5) は同じy=5の直線上で
    // 矩形の全区間を覆う形で重なるが、両端点(x=-5, x=15)はどちらも矩形の外側(x範囲[0,10]外)。
    // 高さ0のため矩形の「上辺」「下辺」は互いに共線（segmentIntersectionはparallelでnull）、
    // 「左辺」「右辺」は長さ0に縮退（同じくsegmentIntersectionがnullを返す）ため、
    // どの辺との交差判定でも捕まらず、頂点包含（境界含む）も外れて非検出になる
    // （rectSelect.tsのコメント参照。実用上無視できる縮退として仕様固定する）。
    const zeroHeightRect: SelectRect = { x: 0, y: 5, width: 10, height: 0 };
    const points: Pt[] = [
      { x: -5, y: 5 },
      { x: 15, y: 5 },
    ];
    expect(polylineIntersectsRect(points, zeroHeightRect)).toBe(false);
  });

  it('通常サイズ矩形の辺と共線なlegは隣接辺の頂点交点(v境界包含)経由で検出される（rectSelect.tsコメントの正例固定）', () => {
    // leg (0,10)->(40,10) は矩形(10,10)-(30,30)の上辺(y=10)と共線に重なり、両端点はどちらも
    // 矩形外(x=0, x=40はx範囲[10,30]外)。上辺自身とはsegmentIntersectionが平行でnullになるが、
    // 右辺(30,10)->(30,30)との判定でu=0.75, v=0(境界)となり交点(30,10)を検出してtrueになる。
    const points: Pt[] = [
      { x: 0, y: 10 },
      { x: 40, y: 10 },
    ];
    expect(polylineIntersectsRect(points, rect)).toBe(true);
  });
});

describe('edgesIntersectingRect', () => {
  const rect: SelectRect = { x: 10, y: 10, width: 20, height: 20 }; // (10,10)-(30,30)

  it('矩形と交差するエッジidをedges引数順で返す', () => {
    const inside = makeEdge('inside', [
      { x: 15, y: 15 },
      { x: 20, y: 20 },
    ]);
    const outside = makeEdge('outside', [
      { x: 100, y: 100 },
      { x: 110, y: 110 },
    ]);
    const crossing = makeEdge('crossing', [
      { x: 0, y: 20 },
      { x: 40, y: 20 },
    ]);
    const result = edgesIntersectingRect([inside, outside, crossing], rect);
    expect(result).toEqual(['inside', 'crossing']);
  });

  it('引数順が変われば戻り値の順も変わる（配列順を保持する）', () => {
    const inside = makeEdge('inside', [
      { x: 15, y: 15 },
      { x: 20, y: 20 },
    ]);
    const crossing = makeEdge('crossing', [
      { x: 0, y: 20 },
      { x: 40, y: 20 },
    ]);
    expect(edgesIntersectingRect([crossing, inside], rect)).toEqual(['crossing', 'inside']);
    expect(edgesIntersectingRect([inside, crossing], rect)).toEqual(['inside', 'crossing']);
  });

  it('AABBが矩形と重ならないエッジは早期棄却されて含まれない', () => {
    const farAway = makeEdge('far', [
      { x: 1000, y: 1000 },
      { x: 1010, y: 1010 },
    ]);
    expect(edgesIntersectingRect([farAway], rect)).toEqual([]);
  });

  it('空配列は空配列を返す', () => {
    expect(edgesIntersectingRect([], rect)).toEqual([]);
  });

  it('points空配列のエッジは無視される', () => {
    const empty = makeEdge('empty', []);
    const inside = makeEdge('inside', [
      { x: 15, y: 15 },
      { x: 20, y: 20 },
    ]);
    expect(edgesIntersectingRect([empty, inside], rect)).toEqual(['inside']);
  });
});
