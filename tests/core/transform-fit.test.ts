import { describe, expect, it } from 'vitest';
import { computeFitView } from '../../src/render/transform.ts';
import { ZOOM_MAX, ZOOM_MIN } from '../../src/core/constants.ts';

describe('computeFitView（round11 要望5: 「全体表示」ボタン）', () => {
  it('幅律速: (W-2m)/B.w と (H-2m)/B.h のうち小さい方（幅）がzoomに選ばれる', () => {
    // bounds: 400x100 → 幅を基準にすると zoom=(800-40)/400=1.9, 高さ基準だと(600-40)/100=5.6
    const bounds = { x: 0, y: 0, width: 400, height: 100 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 20);
    expect(result.zoom).toBeCloseTo(1.9, 8);
  });

  it('高さ律速: 高さ基準の比率が小さい方に選ばれる', () => {
    // bounds: 100x400 → 幅基準(800-40)/100=7.6、高さ基準(600-40)/400=1.4
    const bounds = { x: 0, y: 0, width: 100, height: 400 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 20);
    expect(result.zoom).toBeCloseTo(1.4, 8);
  });

  it('中央寄せの式検証: pan = viewport中心 - bounds中心*zoom', () => {
    const bounds = { x: 50, y: 30, width: 200, height: 100 };
    const viewport = { width: 800, height: 600 };
    const margin = 16;
    const result = computeFitView(bounds, viewport, margin);
    const boundsCenter = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const expectedPan = {
      x: viewport.width / 2 - boundsCenter.x * result.zoom,
      y: viewport.height / 2 - boundsCenter.y * result.zoom,
    };
    expect(result.pan.x).toBeCloseTo(expectedPan.x, 8);
    expect(result.pan.y).toBeCloseTo(expectedPan.y, 8);
  });

  it('marginが反映される: marginを大きくするとzoomが小さくなる', () => {
    const bounds = { x: 0, y: 0, width: 400, height: 300 };
    const viewport = { width: 800, height: 600 };
    const small = computeFitView(bounds, viewport, 10);
    const large = computeFitView(bounds, viewport, 100);
    expect(large.zoom).toBeLessThan(small.zoom);
  });

  it('ZOOM_MAXにクランプされる: 極小boundsでもzoomはZOOM_MAXを超えない', () => {
    const bounds = { x: 0, y: 0, width: 1, height: 1 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result.zoom).toBe(ZOOM_MAX);
  });

  it('ZOOM_MINにクランプされる: 極大boundsでもzoomはZOOM_MINを下回らない', () => {
    const bounds = { x: 0, y: 0, width: 100000, height: 100000 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result.zoom).toBe(ZOOM_MIN);
  });

  it('退化入力（bounds.width<=0）は{zoom:1, pan:{x:0,y:0}}を返す', () => {
    const bounds = { x: 0, y: 0, width: 0, height: 100 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });

  it('退化入力（bounds.height<=0）は{zoom:1, pan:{x:0,y:0}}を返す', () => {
    const bounds = { x: 0, y: 0, width: 100, height: -5 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });

  it('退化入力（viewport-2*marginが0以下）は{zoom:1, pan:{x:0,y:0}}を返す', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const viewport = { width: 40, height: 600 };
    const result = computeFitView(bounds, viewport, 20); // 40-2*20=0
    expect(result).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });

  it('退化入力（非有限値NaN）は{zoom:1, pan:{x:0,y:0}}を返す', () => {
    const bounds = { x: 0, y: 0, width: NaN, height: 100 };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });

  it('退化入力（非有限値Infinity）は{zoom:1, pan:{x:0,y:0}}を返す', () => {
    const bounds = { x: 0, y: 0, width: 100, height: Infinity };
    const viewport = { width: 800, height: 600 };
    const result = computeFitView(bounds, viewport, 16);
    expect(result).toEqual({ zoom: 1, pan: { x: 0, y: 0 } });
  });
});
