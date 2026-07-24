// 初回チュートリアル（round17 依頼3。round19ユーザーフィードバックで「手順」表現を廃止）:
// 構成図を初めて開いたときに、画面を暗転させて主要機能をカード形式で1つずつ紹介する。
// あくまで「機能の紹介」であって「作業手順」ではないため、進捗カウンター等の順序を
// 示すUIは持たない（「次へ」で送る動き自体はカードを切り替えるためだけの操作）。
// 表示は初回のみ（localStorage 'dr-theme'と同じ流儀で 'dr-tutorial-seen' フラグを見る）。
// ヘッダの「?」ボタンから既読フラグを無視して再表示もできる（main.ts側で配線）。
//
// スポットライトは対象要素のgetBoundingClientRect()を基にした「穴あき暗転」を、
// box-shadow(0 0 0 9999px rgba(...))トリックで描く純粋な装飾レイヤーとして実装する
// （intro.js/driver.js等で広く使われる手法）。実際のDOM要素のz-index/positionには
// 一切触れないため、既存UI（GIF書き出し・verifyスクリプト等）への副作用はゼロ。
// 対象要素が見つからない/サイズ0（レイアウト未確定・非表示中）の場合は、
// 全画面の単純な暗転(.dr-tutorial-fallback-dim)にフォールバックする。
//
// カードの配置はcore/popoverPlacement.tsのplacePopover()を、viewport全体を「stage」に
// 見立てて再利用する（NodePopover/EdgePopoverと同じ配置計算を流用し、実装を増やさない）。

import { el } from './dom.ts';
import { placePopover } from '../core/popoverPlacement.ts';

export interface TutorialStep {
  title: string;
  body: string;
  /**
   * スポットライトで強調する対象要素を都度取得する関数（DOM生成後に呼ばれるため関数化。
   * 図面ロード前後で要素が付け替わることはない前提だが、念のため遅延評価にしている）。
   * 空配列を返すとフォールバック（全画面暗転のみ）になる。
   */
  targets: () => HTMLElement[];
  /**
   * この項目を表示する直前に呼ばれる（round18 ユーザーフィードバック対応）。
   * targets()が普段は閉じているパネル内の要素（例: キャラ選択の「＋」アップロードタイル）を
   * 指す場合に、ここで該当パネルを開くなどの副作用に使う。省略可。
   */
  onEnter?: () => void;
  /**
   * この項目を離れる時（次へ進む・スキップ・Escape・最後の項目終了のいずれか）に
   * 呼ばれる（round18 ユーザーフィードバック対応）。onEnterで開いたパネルを閉じる等に使う。省略可。
   */
  onExit?: () => void;
}

const STORAGE_KEY = 'dr-tutorial-seen';
const SPOTLIGHT_PADDING_PX = 8;
const CARD_MARGIN_PX = 16;

export class Tutorial {
  readonly root: HTMLDivElement;

  private readonly spotlightLayer: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly skipBtn: HTMLButtonElement;

  private steps: readonly TutorialStep[] = [];
  private stepIndex = 0;
  private isOpen = false;

  private readonly handleResize = (): void => {
    if (this.isOpen) this.applyStep();
  };

  private readonly handleKeydown = (e: KeyboardEvent): void => {
    if (!this.isOpen) return;
    if (e.key === 'Escape') this.finish();
  };

  constructor() {
    this.root = el('div', {
      className: 'dr-tutorial-overlay',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '使い方ガイド' },
    });
    this.root.hidden = true;

    this.spotlightLayer = el('div', {
      className: 'dr-tutorial-spotlight-layer',
      attrs: { 'aria-hidden': 'true' },
    });

    this.card = el('div', { className: 'dr-tutorial-card' });
    this.titleEl = el('h2', { className: 'dr-tutorial-title', text: '' });
    this.bodyEl = el('p', { className: 'dr-tutorial-body', text: '' });

    const actions = el('div', { className: 'dr-tutorial-actions' });
    this.skipBtn = el('button', {
      className: 'dr-btn',
      text: 'スキップ',
      attrs: { type: 'button', 'aria-label': 'チュートリアルをスキップする' },
    });
    this.skipBtn.addEventListener('click', () => this.finish());
    this.nextBtn = el('button', {
      className: 'dr-btn-primary',
      text: '次へ',
      attrs: { type: 'button' },
    });
    this.nextBtn.addEventListener('click', () => this.goNext());
    actions.append(this.skipBtn, this.nextBtn);

    this.card.append(this.titleEl, this.bodyEl, actions);
    this.root.append(this.spotlightLayer, this.card);
  }

  /** 初回のみ自動表示する（'dr-tutorial-seen'が未設定のときだけ）。図面ロード成功後に呼ぶ想定 */
  startIfFirstVisit(steps: readonly TutorialStep[]): void {
    if (this.hasSeen()) return;
    this.start(steps);
  }

  /** ヘッダの「?」等からの強制再表示（既読フラグの有無に関わらず開く） */
  start(steps: readonly TutorialStep[]): void {
    if (steps.length === 0 || this.isOpen) return;
    this.steps = steps;
    this.stepIndex = 0;
    this.isOpen = true;
    this.root.hidden = false;
    document.addEventListener('keydown', this.handleKeydown);
    window.addEventListener('resize', this.handleResize);
    this.applyStep();
  }

  /** 既読フラグだけを消す（E2E/デバッグ用。次回startIfFirstVisitで再び自動表示されるようにする） */
  resetSeen(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Safariプライベートモード等でstorageが使えない場合は何もしない
    }
  }

  destroy(): void {
    document.removeEventListener('keydown', this.handleKeydown);
    window.removeEventListener('resize', this.handleResize);
  }

  private hasSeen(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false; // storage不可時は「未読」扱い（毎回出てしまうのは安全側の許容妥協）
    }
  }

  private markSeen(): void {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Safariプライベートモード等でstorageが使えない場合は永続化を諦める（表示自体は継続する）
    }
  }

  private goNext(): void {
    if (this.stepIndex >= this.steps.length - 1) {
      // 最後の項目分のonExitはfinish()側に一本化する（二重呼び出しを避ける）
      this.finish();
      return;
    }
    this.steps[this.stepIndex]?.onExit?.();
    this.stepIndex++;
    this.applyStep();
  }

  private finish(): void {
    // round18: goNext()の最後の項目分岐からここへ来た場合はonExitを呼び終えているため、
    // ここでの再呼び出しは避ける（isOpenで一度だけの呼び出しを保証する）。
    if (this.isOpen) this.steps[this.stepIndex]?.onExit?.();
    this.isOpen = false;
    this.root.hidden = true;
    this.spotlightLayer.replaceChildren();
    document.removeEventListener('keydown', this.handleKeydown);
    window.removeEventListener('resize', this.handleResize);
    this.markSeen();
  }

  private applyStep(): void {
    const step = this.steps[this.stepIndex];
    if (!step) return;
    step.onEnter?.();

    // round19: 「1/4」等の進捗カウンター表示は持たない（機能紹介であって手順ではないため）。
    const isLast = this.stepIndex === this.steps.length - 1;
    this.titleEl.textContent = step.title;
    this.bodyEl.textContent = step.body;
    this.nextBtn.textContent = isLast ? 'はじめる' : '次へ';
    this.nextBtn.setAttribute('aria-label', isLast ? 'チュートリアルを終えてはじめる' : '次の機能紹介へ進む');

    const rects = step
      .targets()
      .map((target) => target.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);

    this.spotlightLayer.replaceChildren();
    if (rects.length === 0) {
      this.spotlightLayer.append(el('div', { className: 'dr-tutorial-fallback-dim' }));
    } else {
      for (const r of rects) {
        const box = el('div', { className: 'dr-tutorial-spotlight' });
        box.style.left = `${r.left - SPOTLIGHT_PADDING_PX}px`;
        box.style.top = `${r.top - SPOTLIGHT_PADDING_PX}px`;
        box.style.width = `${r.width + SPOTLIGHT_PADDING_PX * 2}px`;
        box.style.height = `${r.height + SPOTLIGHT_PADDING_PX * 2}px`;
        this.spotlightLayer.append(box);
      }
    }

    this.positionCard(rects);
  }

  private positionCard(rects: readonly DOMRect[]): void {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const cardSize = { width: this.card.offsetWidth, height: this.card.offsetHeight };

    const primary = rects[0];
    if (!primary) {
      // フォールバック: 対象なし＝画面中央に固定表示する
      this.card.style.left = `${Math.max(CARD_MARGIN_PX, (viewport.width - cardSize.width) / 2)}px`;
      this.card.style.top = `${Math.max(CARD_MARGIN_PX, (viewport.height - cardSize.height) / 2)}px`;
      return;
    }

    // NodePopover/EdgePopoverと同じ配置計算（右横基本→はみ出すなら左フリップ→上下クランプ）を
    // viewport全体を「stage」に見立てて再利用する。
    const anchor = { x: primary.left, y: primary.top, width: primary.width, height: primary.height };
    const { left, top } = placePopover(anchor, cardSize, viewport, CARD_MARGIN_PX);
    this.card.style.left = `${left}px`;
    this.card.style.top = `${top}px`;
  }
}
