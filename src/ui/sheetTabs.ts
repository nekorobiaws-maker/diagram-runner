// シート切替タブバー（round4計画書「複数シート対応」）。
// <mxfile>内の複数<diagram>（シート）をステージ上部のタブとして横並び表示し、クリックで
// 切り替える。CharPicker/RoutePanel等と同じ「クラス化UI部品」の流儀（innerHTML禁止・el()使用）。
// シート1枚以下ならroot自体をhidden=trueにし、従来（単一シート）と同じ見た目・挙動を保つ。
// 本クラス自体はSheetState/RouteConfig等に一切触れない（main.ts側のonSelectコールバックが
// 実際のシート切替（activateSheet）を行う）。

import { el } from './dom.ts';

export interface SheetTabsOptions {
  onSelect: (index: number) => void;
}

export class SheetTabs {
  readonly root: HTMLDivElement;

  private tabs: HTMLButtonElement[] = [];
  private activeIndex = 0;

  constructor(private readonly opts: SheetTabsOptions) {
    this.root = el('div', {
      className: 'dr-sheet-tabs',
      attrs: { role: 'tablist', 'aria-label': 'シート切替' },
    });
    this.root.hidden = true;
  }

  /** タブを再構築する。names.length<=1の場合はタブバー自体を非表示にする */
  setSheets(names: string[]): void {
    this.root.replaceChildren();
    this.activeIndex = 0;
    this.tabs = names.map((name, index) => {
      const tab = el('button', {
        className: 'dr-sheet-tab',
        text: name,
        attrs: {
          role: 'tab',
          type: 'button',
          'aria-selected': String(index === this.activeIndex),
          'aria-label': `シート「${name}」に切り替える`,
        },
      });
      tab.addEventListener('click', () => this.opts.onSelect(index));
      return tab;
    });
    this.root.append(...this.tabs);
    this.root.hidden = names.length <= 1;
  }

  /** アクティブなタブの見た目（aria-selected / ハイライトクラス）を更新する */
  setActive(index: number): void {
    this.activeIndex = index;
    this.tabs.forEach((tab, i) => {
      const active = i === index;
      tab.classList.toggle('dr-sheet-tab-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
  }

  /** シート切替の非同期レンダリング中の連打防止（レンダリング完了までタブを無効化する） */
  setEnabled(enabled: boolean): void {
    for (const tab of this.tabs) tab.disabled = !enabled;
  }
}
