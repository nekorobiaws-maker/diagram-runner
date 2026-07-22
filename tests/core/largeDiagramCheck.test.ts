import { describe, expect, it } from 'vitest';
import {
  LARGE_DIAGRAM_AREA_THRESHOLD_PX2,
  LARGE_DIAGRAM_EDGE_THRESHOLD,
  checkLargeDiagram,
} from '../../src/core/largeDiagramCheck.ts';

describe('checkLargeDiagram', () => {
  it('通常サイズの図面（サンプル相当）はどちらも該当しない', () => {
    const result = checkLargeDiagram(12, 1000, 630);
    expect(result).toEqual({ isLarge: false, edgeCountExceeded: false, areaExceeded: false });
  });

  it('エッジ本数がちょうど閾値の場合は超過しない（>のみ超過扱い）', () => {
    const result = checkLargeDiagram(LARGE_DIAGRAM_EDGE_THRESHOLD, 100, 100);
    expect(result.edgeCountExceeded).toBe(false);
    expect(result.isLarge).toBe(false);
  });

  it('エッジ本数が閾値を1本超えると超過する', () => {
    const result = checkLargeDiagram(LARGE_DIAGRAM_EDGE_THRESHOLD + 1, 100, 100);
    expect(result.edgeCountExceeded).toBe(true);
    expect(result.isLarge).toBe(true);
  });

  it('面積がちょうど閾値の場合は超過しない', () => {
    const side = Math.sqrt(LARGE_DIAGRAM_AREA_THRESHOLD_PX2);
    const result = checkLargeDiagram(0, side, side);
    expect(result.areaExceeded).toBe(false);
    expect(result.isLarge).toBe(false);
  });

  it('面積が閾値をわずかに超えると超過する', () => {
    const result = checkLargeDiagram(0, 6001, 6001);
    expect(result.areaExceeded).toBe(true);
    expect(result.isLarge).toBe(true);
  });

  it('非有限値（NaN/負値）を渡しても例外を投げず安全側で判定する', () => {
    expect(() => checkLargeDiagram(0, Number.NaN, -100)).not.toThrow();
    const result = checkLargeDiagram(0, Number.NaN, -100);
    expect(result.areaExceeded).toBe(false);
  });
});
