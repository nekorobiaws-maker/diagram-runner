import { describe, expect, it } from 'vitest';
import { computeRevealPan } from '../../src/render/transform.ts';

const VIEWPORT = { width: 800, height: 600 };
const MARGIN = 24;
const PAN = { x: 10, y: -5 };

describe('computeRevealPan', () => {
  it('完全に可視（中央）ならnullを返す（パン不要）', () => {
    const result = computeRevealPan({ x: 400, y: 300 }, VIEWPORT, PAN, MARGIN);
    expect(result).toBeNull();
  });

  it('左にはみ出し(x<margin)なら、margin位置まで運ぶdxをpanへ加算する', () => {
    const result = computeRevealPan({ x: 5, y: 300 }, VIEWPORT, PAN, MARGIN);
    expect(result).not.toBeNull();
    expect(result!.x).toBe(PAN.x + (MARGIN - 5)); // 10 + 19 = 29
    expect(result!.y).toBe(PAN.y); // yは可視のため不変
  });

  it('右にはみ出し(x>viewport.width-margin)なら、右マージン位置まで戻すdx(負)をpanへ加算する', () => {
    const result = computeRevealPan({ x: 790, y: 300 }, VIEWPORT, PAN, MARGIN);
    expect(result).not.toBeNull();
    // viewport.width - margin = 776, dx = 776 - 790 = -14
    expect(result!.x).toBe(PAN.x - 14);
    expect(result!.y).toBe(PAN.y);
  });

  it('上にはみ出し(y<margin)なら、margin位置まで運ぶdyをpanへ加算する', () => {
    const result = computeRevealPan({ x: 400, y: 3 }, VIEWPORT, PAN, MARGIN);
    expect(result).not.toBeNull();
    expect(result!.x).toBe(PAN.x);
    expect(result!.y).toBe(PAN.y + (MARGIN - 3)); // -5 + 21 = 16
  });

  it('下にはみ出し(y>viewport.height-margin)なら、下マージン位置まで戻すdy(負)をpanへ加算する', () => {
    const result = computeRevealPan({ x: 400, y: 590 }, VIEWPORT, PAN, MARGIN);
    expect(result).not.toBeNull();
    // viewport.height - margin = 576, dy = 576 - 590 = -14
    expect(result!.x).toBe(PAN.x);
    expect(result!.y).toBe(PAN.y - 14);
  });

  it('左上の角に同時にはみ出す場合はdx/dyの両方が加算される', () => {
    const result = computeRevealPan({ x: -10, y: -20 }, VIEWPORT, PAN, MARGIN);
    expect(result).not.toBeNull();
    expect(result!.x).toBe(PAN.x + (MARGIN - -10)); // 10 + 34 = 44
    expect(result!.y).toBe(PAN.y + (MARGIN - -20)); // -5 + 44 = 39
  });

  it('境界ちょうど（x===margin, y===viewport.height-margin）は可視扱いでnullを返す', () => {
    const result = computeRevealPan({ x: MARGIN, y: VIEWPORT.height - MARGIN }, VIEWPORT, PAN, MARGIN);
    expect(result).toBeNull();
  });

  it('margin=0でも、はみ出し量そのものがdx/dyになる', () => {
    const result = computeRevealPan({ x: -5, y: 610 }, VIEWPORT, { x: 0, y: 0 }, 0);
    expect(result).not.toBeNull();
    expect(result!.x).toBe(5); // 0 - (-5) = 5
    expect(result!.y).toBe(VIEWPORT.height - 610); // 600-610=-10
  });

  it('現在のpanが結果に加算される（pan非ゼロでも同じdxだけ動く）', () => {
    const withoutPan = computeRevealPan({ x: 5, y: 300 }, VIEWPORT, { x: 0, y: 0 }, MARGIN);
    const withPan = computeRevealPan({ x: 5, y: 300 }, VIEWPORT, { x: 100, y: 50 }, MARGIN);
    expect(withoutPan).not.toBeNull();
    expect(withPan).not.toBeNull();
    expect(withPan!.x).toBe(withoutPan!.x + 100);
    expect(withPan!.y).toBe(withoutPan!.y + 50);
  });
});
