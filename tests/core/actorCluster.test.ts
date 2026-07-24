// 待機中の重なりクラスタリング（×Nバッジ用純粋関数）のユニットテスト。
// ユーザー要望: 「重なっている人数を『×5』のようにキャラの上に表示」の判定ロジック本体。

import { describe, expect, it } from 'vitest';
import { clusterNearbyPoints } from '../../src/core/actorCluster.ts';

describe('clusterNearbyPoints', () => {
  it('空配列は空配列を返す', () => {
    expect(clusterNearbyPoints([], 10)).toEqual([]);
  });

  it('1点だけなら単独クラスタ(indices=[0])になる', () => {
    const clusters = clusterNearbyPoints([{ x: 5, y: 5 }], 10);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.indices).toEqual([0]);
    expect(clusters[0]!.x).toBe(5);
    expect(clusters[0]!.y).toBe(5);
  });

  it('半径以内の2点は同一クラスタにまとまる', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 3, y: 4 }, // 距離5
    ];
    const clusters = clusterNearbyPoints(points, 5);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.indices).toEqual([0, 1]);
  });

  it('境界値: 距離がちょうど半径なら同一クラスタ(<=判定)', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 }, // 距離ちょうど10
    ];
    const clusters = clusterNearbyPoints(points, 10);
    expect(clusters).toHaveLength(1);
  });

  it('半径をわずかに超える2点は別クラスタになる', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10.01, y: 0 },
    ];
    const clusters = clusterNearbyPoints(points, 10);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]!.indices).toEqual([0]);
    expect(clusters[1]!.indices).toEqual([1]);
  });

  it('推移的に連結する（A-B近接・B-C近接だがA-Cは半径超）と1クラスタにまとまる', () => {
    const points = [
      { x: 0, y: 0 }, // A
      { x: 8, y: 0 }, // B (A-B=8, 半径10以内)
      { x: 16, y: 0 }, // C (B-C=8, 半径10以内。A-C=16は半径超)
    ];
    const clusters = clusterNearbyPoints(points, 10);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.indices.slice().sort()).toEqual([0, 1, 2]);
  });

  it('離れた2グループはそれぞれ独立したクラスタになる', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1000, y: 0 },
      { x: 1001, y: 0 },
    ];
    const clusters = clusterNearbyPoints(points, 5);
    expect(clusters).toHaveLength(2);
    const sizes = clusters.map((c) => c.indices.length).sort();
    expect(sizes).toEqual([2, 2]);
  });

  it('代表点(x,y)はクラスタ内で最初に登録された点の座標と一致する', () => {
    const points = [
      { x: 10, y: 20 },
      { x: 12, y: 21 },
      { x: 11, y: 19 },
    ];
    const clusters = clusterNearbyPoints(points, 5);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.x).toBe(10);
    expect(clusters[0]!.y).toBe(20);
  });

  it('半径0でも完全一致する点同士は同一クラスタになる（<=0判定）', () => {
    const points = [
      { x: 5, y: 5 },
      { x: 5, y: 5 },
      { x: 5.0001, y: 5 },
    ];
    const clusters = clusterNearbyPoints(points, 0);
    expect(clusters).toHaveLength(2);
    const sizes = clusters.map((c) => c.indices.length).sort();
    expect(sizes).toEqual([1, 2]);
  });

  it('決定的である（同一入力なら常に同一の分割結果になる）', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 100, y: 100 },
      { x: 3, y: 1 },
    ];
    const a = clusterNearbyPoints(points, 5);
    const b = clusterNearbyPoints(points, 5);
    expect(b).toEqual(a);
  });

  it('全indicesの和集合が入力配列の全インデックスと一致する（取りこぼし・重複なし）', () => {
    const points = Array.from({ length: 12 }, (_, i) => ({ x: i * 3, y: (i % 2) * 3 }));
    const clusters = clusterNearbyPoints(points, 4);
    const all = clusters.flatMap((c) => c.indices).sort((a, b) => a - b);
    expect(all).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });
});
