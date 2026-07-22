import { describe, expect, it } from 'vitest';
import { computeCrossJumpWindows, segmentIntersection, withJumpWindows } from '../../src/core/crossings.ts';
import { CROSS_ENDPOINT_EPS_PX, CROSS_JUMP_LEAD_PX } from '../../src/core/constants.ts';
import type { EdgePath, Pt } from '../../src/core/types.ts';

function makeEdge(id: string, points: Pt[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId: null, targetId: null, reversed: false };
}

describe('segmentIntersection', () => {
  it('十字に交差する線分は交点を返す', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: -50 }, { x: 50, y: 50 });
    expect(hit).not.toBeNull();
    expect(hit!.point.x).toBeCloseTo(50, 6);
    expect(hit!.point.y).toBeCloseTo(0, 6);
  });

  it('平行な線分は交差なし', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 10 }, { x: 100, y: 10 });
    expect(hit).toBeNull();
  });

  it('共線（重なる同一直線上）は交差なし扱い（分母≈0）', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, { x: 150, y: 0 });
    expect(hit).toBeNull();
  });

  it('範囲外（線分の延長線上の交点）はnull', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 50, y: -50 }, { x: 50, y: 50 });
    expect(hit).toBeNull();
  });
});

describe('computeCrossJumpWindows', () => {
  it('十字交差の検出: 交差する2エッジ双方にジャンプ窓が付き、±lead分の幅を持つ', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]); // length 100
    const b = makeEdge('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]); // length 100
    const windows = computeCrossJumpWindows([a, b]);

    expect(windows.get('a')).toEqual([{ start: 50 - CROSS_JUMP_LEAD_PX, end: 50 + CROSS_JUMP_LEAD_PX }]);
    expect(windows.get('b')).toEqual([{ start: 50 - CROSS_JUMP_LEAD_PX, end: 50 + CROSS_JUMP_LEAD_PX }]);
  });

  it('端点接触（ノード共有接続点含む）は交差ジャンプの対象外', () => {
    // cの終点(50,50)がdの始点と一致する「接続点」。数学的には交差するが端点なので除外されるべき。
    const c = makeEdge('c', [{ x: 0, y: 0 }, { x: 50, y: 50 }]);
    const d = makeEdge('d', [{ x: 50, y: 50 }, { x: 100, y: 0 }]);
    const windows = computeCrossJumpWindows([c, d]);
    expect(windows.has('c')).toBe(false);
    expect(windows.has('d')).toBe(false);
  });

  it('平行・共線のエッジは無視される（交点自体が発生しない）', () => {
    const e = makeEdge('e', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const f = makeEdge('f', [{ x: 0, y: 10 }, { x: 100, y: 10 }]);
    const windows = computeCrossJumpWindows([e, f]);
    expect(windows.size).toBe(0);
  });

  it('ε境界: 端点近傍(eps未満)の交点は除外され、eps超なら採用される', () => {
    // near: Aとの交点弧長が CROSS_ENDPOINT_EPS_PX 未満 → 除外
    const aNear = makeEdge('aNear', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const bNear = makeEdge('bNear', [{ x: CROSS_ENDPOINT_EPS_PX - 1, y: -50 }, { x: CROSS_ENDPOINT_EPS_PX - 1, y: 50 }]);
    expect(computeCrossJumpWindows([aNear, bNear]).size).toBe(0);

    // far: 交点弧長が CROSS_ENDPOINT_EPS_PX を安全に超える → 採用される
    const aFar = makeEdge('aFar', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const bFar = makeEdge('bFar', [{ x: CROSS_ENDPOINT_EPS_PX + 1, y: -50 }, { x: CROSS_ENDPOINT_EPS_PX + 1, y: 50 }]);
    const windowsFar = computeCrossJumpWindows([aFar, bFar]);
    expect(windowsFar.has('aFar')).toBe(true);
    expect(windowsFar.has('bFar')).toBe(true);
  });

  it('クラスタ統合と±leadクランプ: 近接する交点は1つの窓にまとまり、遠い交点は別窓になる。端付近はクランプされる', () => {
    const main = makeEdge('main', [{ x: 0, y: 0 }, { x: 200, y: 0 }]); // length 200
    // main上のs=10（±lead付与で左端が負→0にクランプされる想定）
    const crossNearStart = makeEdge('crossNearStart', [{ x: 10, y: -30 }, { x: 10, y: 30 }]);
    // main上のs=50とs=60（gap=10 <= MERGE_GAP → 統合される）
    const crossA = makeEdge('crossA', [{ x: 50, y: -30 }, { x: 50, y: 30 }]);
    const crossB = makeEdge('crossB', [{ x: 60, y: -30 }, { x: 60, y: 30 }]);
    // main上のs=150（他から十分離れており独立クラスタになる）
    const crossFar = makeEdge('crossFar', [{ x: 150, y: -30 }, { x: 150, y: 30 }]);

    const windows = computeCrossJumpWindows([main, crossNearStart, crossA, crossB, crossFar]);
    const mainWindows = windows.get('main')!;
    expect(mainWindows).toBeTruthy();
    // 3クラスタ: [0(クランプ済み),24] / [36,74] / [136,164]
    expect(mainWindows).toEqual([
      { start: 0, end: 10 + CROSS_JUMP_LEAD_PX },
      { start: 50 - CROSS_JUMP_LEAD_PX, end: 60 + CROSS_JUMP_LEAD_PX },
      { start: 150 - CROSS_JUMP_LEAD_PX, end: 150 + CROSS_JUMP_LEAD_PX },
    ]);
  });

  it('同一入力での決定性（同じedgesを渡せば常に同じMap内容になる）', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    const b = makeEdge('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
    const w1 = computeCrossJumpWindows([a, b]);
    const w2 = computeCrossJumpWindows([a, b]);
    expect([...w1.entries()]).toEqual([...w2.entries()]);
  });

  it('交点が無いエッジ群は空のMapを返す', () => {
    const a = makeEdge('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const b = makeEdge('b', [{ x: 0, y: 100 }, { x: 100, y: 100 }]);
    expect(computeCrossJumpWindows([a, b]).size).toBe(0);
  });
});

describe('withJumpWindows', () => {
  it('windowsをEdgePath.jumpWindowsとして焼き込む。該当なしエッジは空配列になる', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    const b = makeEdge('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
    const lonely = makeEdge('lonely', [{ x: 0, y: 200 }, { x: 100, y: 200 }]);
    const windows = computeCrossJumpWindows([a, b, lonely]);

    const annotated = withJumpWindows([a, b, lonely], windows);
    expect(annotated.find((e) => e.id === 'a')!.jumpWindows).toEqual(windows.get('a'));
    expect(annotated.find((e) => e.id === 'lonely')!.jumpWindows).toEqual([]);

    // 元配列は変更しない（イミュータブル）
    expect(a.jumpWindows).toBeUndefined();
  });
});
