import { describe, expect, it } from 'vitest';
import { hitTestNode } from '../../src/core/nodeHitTest.ts';
import type { NodeGeometry } from '../../src/core/types.ts';

const outer: NodeGeometry = { id: 'outer', x: 0, y: 0, width: 200, height: 200 };
const inner: NodeGeometry = { id: 'inner', x: 50, y: 50, width: 50, height: 50 };
const sibling: NodeGeometry = { id: 'sibling', x: 300, y: 300, width: 20, height: 20 };

describe('hitTestNode', () => {
  it('命中: 矩形内部の点はそのノードを返す', () => {
    expect(hitTestNode([sibling], { x: 305, y: 305 })?.id).toBe('sibling');
  });

  it('ミス: どの矩形にも含まれない点はnull', () => {
    expect(hitTestNode([outer, inner, sibling], { x: 1000, y: 1000 })).toBeNull();
  });

  it('空配列は常にnull', () => {
    expect(hitTestNode([], { x: 0, y: 0 })).toBeNull();
  });

  it('境界: 辺上の点はヒットに含む', () => {
    expect(hitTestNode([sibling], { x: 300, y: 300 })?.id).toBe('sibling'); // 左上角
    expect(hitTestNode([sibling], { x: 320, y: 320 })?.id).toBe('sibling'); // 右下角
    expect(hitTestNode([sibling], { x: 300, y: 310 })?.id).toBe('sibling'); // 左辺上
  });

  it('境界: 矩形の外側1pxはミス', () => {
    expect(hitTestNode([sibling], { x: 299, y: 305 })).toBeNull();
    expect(hitTestNode([sibling], { x: 321, y: 305 })).toBeNull();
  });

  it('入れ子コンテナ: 内側の点は面積最小(inner)を優先して返す', () => {
    expect(hitTestNode([outer, inner], { x: 60, y: 60 })?.id).toBe('inner');
  });

  it('入れ子コンテナ: innerの外・outerの内側の点はouterを返す', () => {
    expect(hitTestNode([outer, inner], { x: 150, y: 150 })?.id).toBe('outer');
  });

  it('同面積タイは配列で先に登場した方を採用する（決定的な安定選択）', () => {
    const a: NodeGeometry = { id: 'a', x: 0, y: 0, width: 10, height: 10 };
    const b: NodeGeometry = { id: 'b', x: 0, y: 0, width: 10, height: 10 };
    expect(hitTestNode([a, b], { x: 5, y: 5 })?.id).toBe('a');
    expect(hitTestNode([b, a], { x: 5, y: 5 })?.id).toBe('b');
  });
});
