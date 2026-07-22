import { describe, expect, it } from 'vitest';
import { easeOutBack, popInCurve, punchCurve, smoothstep } from '../../src/core/mathUtils.ts';

// DESIGN.md §9: ノード到達ぽよんの「scale 1→1.18→1のパンチ風ハイライト（easeOutBack 0.35s）」、
// ラベル吹き出しの「ポップ→追従→フェード」、完走フィナーレの「Loop」バッジ登場に使う
// イージングカーブ（M4で追加）の境界値・単調性を検証する。

describe('easeOutBack', () => {
  it('x=0で0、x=1で1になる', () => {
    expect(easeOutBack(0)).toBeCloseTo(0, 9);
    expect(easeOutBack(1)).toBeCloseTo(1, 9);
  });

  it('範囲外はクランプされる（x<0→0相当、x>1→1相当）', () => {
    expect(easeOutBack(-1)).toBeCloseTo(easeOutBack(0), 9);
    expect(easeOutBack(2)).toBeCloseTo(easeOutBack(1), 9);
  });
});

describe('punchCurve: 「1→peak→1」のパンチ風スケール', () => {
  it('u=0で1、u=0.5でpeak、u=1で1になる', () => {
    expect(punchCurve(0, 1.18)).toBeCloseTo(1, 5);
    expect(punchCurve(0.5, 1.18)).toBeCloseTo(1.18, 5);
    expect(punchCurve(1, 1.18)).toBeCloseTo(1, 5);
  });

  it('u>1でも1に収束する（クランプ）', () => {
    expect(punchCurve(1.5, 1.18)).toBeCloseTo(1, 9);
  });
});

describe('popInCurve: 「0→peak→1」のポップインスケール', () => {
  it('u=0で0、u=1で1になる', () => {
    expect(popInCurve(0, 1.15)).toBeCloseTo(0, 9);
    expect(popInCurve(1, 1.15)).toBeCloseTo(1, 9);
  });

  it('u>1でも1に収束する（クランプ）', () => {
    expect(popInCurve(2, 1.15)).toBeCloseTo(1, 9);
  });
});

describe('smoothstep（既存関数の境界値。回帰防止の一環で軽く確認）', () => {
  it('x<=0で0、x>=1で1、x=0.5で0.5になる', () => {
    expect(smoothstep(-1)).toBe(0);
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(smoothstep(2)).toBe(1);
    expect(smoothstep(0.5)).toBeCloseTo(0.5, 9);
  });
});
