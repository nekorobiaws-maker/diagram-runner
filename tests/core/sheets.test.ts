import { describe, expect, it } from 'vitest';
import { sheetDisplayName, sheetFileNameBase } from '../../src/core/sheets.ts';

describe('sheetDisplayName', () => {
  it('nameがあればそのまま返す', () => {
    expect(sheetDisplayName('構成図', 0)).toBe('構成図');
  });

  it('nameがnullなら「ページN」(indexは0始まり→N=index+1)にフォールバックする', () => {
    expect(sheetDisplayName(null, 0)).toBe('ページ1');
    expect(sheetDisplayName(null, 2)).toBe('ページ3');
  });

  it('nameが空文字なら「ページN」にフォールバックする', () => {
    expect(sheetDisplayName('', 1)).toBe('ページ2');
  });

  it('nameが空白のみなら「ページN」にフォールバックする', () => {
    expect(sheetDisplayName('   ', 3)).toBe('ページ4');
    expect(sheetDisplayName('\t\n', 0)).toBe('ページ1');
  });
});

describe('sheetFileNameBase', () => {
  it('シートが1枚以下ならbaseをそのまま返す', () => {
    expect(sheetFileNameBase('diagram', '構成図', 0, 1)).toBe('diagram');
    expect(sheetFileNameBase('diagram', null, 0, 0)).toBe('diagram');
  });

  it('複数シートならbase-シート名になる', () => {
    expect(sheetFileNameBase('diagram', '構成図', 0, 2)).toBe('diagram-構成図');
  });

  it('nameがnullならbase-ページNになる', () => {
    expect(sheetFileNameBase('diagram', null, 1, 3)).toBe('diagram-ページ2');
  });

  it('ファイル名不正文字と空白をハイフンに置換する', () => {
    expect(sheetFileNameBase('diagram', 'a/b\\c:d*e?f"g<h>i|j', 0, 2)).toBe(
      'diagram-a-b-c-d-e-f-g-h-i-j',
    );
    expect(sheetFileNameBase('diagram', 'page one two', 0, 2)).toBe('diagram-page-one-two');
  });

  it('同一入力なら常に同じ結果を返す（決定性）', () => {
    const a = sheetFileNameBase('diagram', '構成図/v2', 0, 2);
    const b = sheetFileNameBase('diagram', '構成図/v2', 0, 2);
    expect(a).toBe(b);
  });

  it('同名シートは同じファイル名ベースを生成する（indexでは区別しない＝名前優先の仕様を固定）', () => {
    // 2つの異なるindexでも、name が同じなら同じベースになる（重複排除はしない）
    const s0 = sheetFileNameBase('diagram', '構成図', 0, 3);
    const s1 = sheetFileNameBase('diagram', '構成図', 1, 3);
    expect(s0).toBe('diagram-構成図');
    expect(s1).toBe('diagram-構成図');
    expect(s0).toBe(s1);
  });

  it('無名の同名シート（両方null）は「ページN」でindex差により区別される', () => {
    // name が無い場合のみ index 由来の「ページN」で自然に一意化される
    expect(sheetFileNameBase('diagram', null, 0, 2)).toBe('diagram-ページ1');
    expect(sheetFileNameBase('diagram', null, 1, 2)).toBe('diagram-ページ2');
  });
});

describe('sheetDisplayName: 表示名の境界（同名・多index）', () => {
  it('同名でも表示名はnameそのまま（タブラベルはname優先でindexを混ぜない）', () => {
    expect(sheetDisplayName('構成図', 0)).toBe('構成図');
    expect(sheetDisplayName('構成図', 5)).toBe('構成図');
  });
});
