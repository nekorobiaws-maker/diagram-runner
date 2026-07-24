// round16: EdgePopoverの終了アクション アイコン選択式ピッカー（createEndActionPicker）が
// 参照するEND_ACTION_ICON_OPTIONSの純粋データ部分のテスト。
// createEndActionPicker/createEndActionSelect等のDOM生成関数自体（document.createElement呼び出し）
// はnode環境のVitestでは検証しない（render/UI層はブラウザ実機確認の対象。DESIGN.md §12方針）。

import { describe, expect, it } from 'vitest';
import { END_ACTION_OPTIONS, END_ACTION_ICON_OPTIONS } from '../../src/ui/laneControls.ts';

describe('END_ACTION_ICON_OPTIONS', () => {
  it('END_ACTION_OPTIONSと同じ件数・同じ並び・同じvalue/labelを持つ（真実源はEND_ACTION_OPTIONS）', () => {
    expect(END_ACTION_ICON_OPTIONS).toHaveLength(END_ACTION_OPTIONS.length);
    END_ACTION_ICON_OPTIONS.forEach((opt, i) => {
      expect(opt.value).toBe(END_ACTION_OPTIONS[i]?.value);
      expect(opt.label).toBe(END_ACTION_OPTIONS[i]?.label);
    });
  });

  it('「なし」を含む全8件（write/defeat/search/signal/wait/joy/exit + なし）を網羅する', () => {
    expect(END_ACTION_ICON_OPTIONS).toHaveLength(8);
    const values = END_ACTION_ICON_OPTIONS.map((opt) => opt.value);
    expect(values).toEqual(['', 'write', 'defeat', 'search', 'signal', 'wait', 'joy', 'exit']);
  });

  it('全選択肢が空でないアイコンを持つ', () => {
    for (const opt of END_ACTION_ICON_OPTIONS) {
      expect(opt.icon.length).toBeGreaterThan(0);
    }
  });

  it('アイコンは選択肢間で重複しない（一目で区別できる）', () => {
    const icons = END_ACTION_ICON_OPTIONS.map((opt) => opt.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
