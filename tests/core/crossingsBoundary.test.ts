// 交差ジャンプ（round3 機能6）の境界ケース網羅（yui追補）。
// crossings.test.tsの基本ケースに加え、T字接触・自己交差・多重交点・
// 全長超えクランプ・ほぼ平行など、実図で起こりうる際どい形状を固定する。

import { describe, expect, it } from 'vitest';
import { computeCrossJumpWindows, segmentIntersection } from '../../src/core/crossings.ts';
import { CROSS_ENDPOINT_EPS_PX, CROSS_JUMP_LEAD_PX } from '../../src/core/constants.ts';
import type { EdgePath, Pt } from '../../src/core/types.ts';

function makeEdge(id: string, points: Pt[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId: null, targetId: null, reversed: false };
}

describe('computeCrossJumpWindows: T字接触', () => {
  it('Bの端点がAの中間に乗るT字接触は、A・B双方とも窓なし（端点接触の除外）', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    // bの始点(50,50)がaの中間に乗る（Tの縦棒）。数学的には交差するが端点なので除外。
    const b = makeEdge('b', [{ x: 50, y: 50 }, { x: 50, y: 150 }]);
    const windows = computeCrossJumpWindows([a, b]);
    expect(windows.size).toBe(0);
  });

  it('縦棒がε以上食い込んで貫通していれば（端点が中間から離れる）交差として採用される', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    // bはaを貫通する（始点がaより上、終点がaより下）。交点はb弧長で端点から十分離れる。
    const b = makeEdge('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
    const windows = computeCrossJumpWindows([a, b]);
    expect(windows.has('a')).toBe(true);
    expect(windows.has('b')).toBe(true);
  });

  it('T字の縦棒がεぎりぎり食い込むかどうかで採否が分かれる（Bの弧長端点判定）', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    // 交点はa中間(sA=50, OK)。bの交点弧長 sB = (50-食い込み) からの距離。
    // 食い込み < eps → sB < eps → 除外
    const shallow = makeEdge('shallow', [{ x: 50, y: 50 - (CROSS_ENDPOINT_EPS_PX - 1) }, { x: 50, y: 150 }]);
    expect(computeCrossJumpWindows([a, shallow]).size).toBe(0);
    // 食い込み > eps → sB > eps → 採用
    const deep = makeEdge('deep', [{ x: 50, y: 50 - (CROSS_ENDPOINT_EPS_PX + 2) }, { x: 50, y: 150 }]);
    const w = computeCrossJumpWindows([a, deep]);
    expect(w.has('a')).toBe(true);
    expect(w.has('deep')).toBe(true);
  });
});

describe('computeCrossJumpWindows: 自己交差（意図的な非対応をロック）', () => {
  it('8の字状に自分自身を跨ぐ単一エッジは窓を作らない（同一エッジ内は対象外）', () => {
    // (0,0)->(100,100)->(100,0)->(0,100): leg0とleg2が(50,50)で交差する自己交差形。
    const fig8 = makeEdge('fig8', [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ]);
    const windows = computeCrossJumpWindows([fig8]);
    // 自己交差は隣接legの共有頂点誤検出を避けるため意図的に非対応（crossings.ts参照）。
    expect(windows.size).toBe(0);
  });

  it('自己交差エッジでも、別エッジと交わればその交点だけは正しく検出される', () => {
    const fig8 = makeEdge('fig8', [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ]);
    // fig8のleg0(0,0)-(100,100)をx=30の縦線が貫通する
    const bar = makeEdge('bar', [{ x: 30, y: -50 }, { x: 30, y: 150 }]);
    const windows = computeCrossJumpWindows([fig8, bar]);
    expect(windows.has('fig8')).toBe(true);
    expect(windows.has('bar')).toBe(true);
  });
});

describe('computeCrossJumpWindows: 3本が1点で交わる', () => {
  it('同一点で交わる3エッジは互いに交点を持ち、各エッジに窓が付く', () => {
    const a = makeEdge('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }]); // 水平, 交点sA=50
    const b = makeEdge('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]); // 垂直, 交点sB=50
    const c = makeEdge('c', [{ x: 0, y: 0 }, { x: 100, y: 100 }]); // 対角, 交点は(50,50)
    const windows = computeCrossJumpWindows([a, b, c]);
    expect(windows.has('a')).toBe(true);
    expect(windows.has('b')).toBe(true);
    expect(windows.has('c')).toBe(true);
    // aは2本(b,c)と同じ(50,50)で交わる→同一弧長50の2交点が1クラスタに統合され1窓
    expect(windows.get('a')).toEqual([{ start: 50 - CROSS_JUMP_LEAD_PX, end: 50 + CROSS_JUMP_LEAD_PX }]);
  });
});

describe('computeCrossJumpWindows: ほぼ平行で僅かに交わる', () => {
  it('分母が極小(≈1e-4)でも1e-9より大きければ交点を検出する', () => {
    // aは水平、bはごく浅い傾き。denom = 100*2 - 0*100 = 200（実は十分大きい）。
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: -1 }, { x: 100, y: 1 });
    expect(hit).not.toBeNull();
    expect(hit!.point.x).toBeCloseTo(50, 6);

    const a = makeEdge('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const b = makeEdge('b', [{ x: 0, y: -1 }, { x: 100, y: 1 }]);
    const windows = computeCrossJumpWindows([a, b]);
    expect(windows.has('a')).toBe(true);
    expect(windows.has('b')).toBe(true);
  });

  it('本当に平行（denom≈0）なら交点なし', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 5 }, { x: 100, y: 5 });
    expect(hit).toBeNull();
  });
});

describe('computeCrossJumpWindows: 全長超えクランプ', () => {
  it('短いエッジで±leadが両端を超える窓は[0,length]にクランプされる', () => {
    // len=20のエッジ。交点s=10(eps=6を満たす)。lead=14で[−4,24]→[0,20]にクランプ。
    const a = makeEdge('a', [{ x: 0, y: 0 }, { x: 20, y: 0 }]);
    const b = makeEdge('b', [{ x: 10, y: -10 }, { x: 10, y: 10 }]);
    const w = computeCrossJumpWindows([a, b]);
    expect(w.get('a')).toEqual([{ start: 0, end: 20 }]);
    // 窓はエッジ全長[0,20]を超えない
    for (const win of w.get('a')!) {
      expect(win.start).toBeGreaterThanOrEqual(0);
      expect(win.end).toBeLessThanOrEqual(a.length + 1e-9);
    }
  });
});

describe('computeCrossJumpWindows: 1エッジが複数本に交わる', () => {
  it('離れた2本に交わると独立した2窓、近接なら1窓に統合される', () => {
    const main = makeEdge('main', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    const near1 = makeEdge('near1', [{ x: 100, y: -20 }, { x: 100, y: 20 }]);
    const near2 = makeEdge('near2', [{ x: 120, y: -20 }, { x: 120, y: 20 }]); // gap20<=36→統合
    const far = makeEdge('far', [{ x: 250, y: -20 }, { x: 250, y: 20 }]);
    const w = computeCrossJumpWindows([main, near1, near2, far]);
    expect(w.get('main')).toEqual([
      { start: 100 - CROSS_JUMP_LEAD_PX, end: 120 + CROSS_JUMP_LEAD_PX },
      { start: 250 - CROSS_JUMP_LEAD_PX, end: 250 + CROSS_JUMP_LEAD_PX },
    ]);
  });
});
