// トースト通知（DESIGN.md §6.2 ui/toast / §11エラー処理一式）。
// 「壊れたXML」「複数ページ」「巨大図面」等、画面右上に積み上がるスタック型の
// 一時通知として表示する。エラー種別はaria-live/roleを変え、スクリーンリーダーにも伝わるようにする。
// 閉じるボタン付き・一定時間で自動消滅（type別に既定秒数を変える）。

import { el } from './dom.ts';

export type ToastType = 'info' | 'warning' | 'error';

export interface ToastShowOptions {
  /** 自動消滅までの時間(ms)。0以下を指定すると自動消滅しない（閉じるボタンでのみ消える） */
  durationMs?: number;
}

const DEFAULT_DURATION_MS: Record<ToastType, number> = {
  info: 4500,
  warning: 6000,
  error: 7000,
};

export class Toast {
  readonly root: HTMLDivElement;

  constructor() {
    this.root = el('div', {
      className: 'dr-toast-region',
      attrs: { role: 'region', 'aria-label': '通知' },
    });
  }

  /** メッセージを1件、通知として積む（type既定は'info'） */
  show(message: string, type: ToastType = 'info', opts: ToastShowOptions = {}): void {
    const durationMs = opts.durationMs ?? DEFAULT_DURATION_MS[type];
    const isAssertive = type === 'error';

    const item = el('div', {
      className: `dr-toast dr-toast-${type}`,
      attrs: {
        role: isAssertive ? 'alert' : 'status',
        'aria-live': isAssertive ? 'assertive' : 'polite',
      },
    });
    const text = el('span', { className: 'dr-toast-text', text: message });
    const closeBtn = el('button', {
      className: 'dr-toast-close',
      text: '×',
      attrs: { type: 'button', 'aria-label': '通知を閉じる' },
    });

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    const dismiss = (): void => {
      if (timeoutHandle != null) clearTimeout(timeoutHandle);
      item.remove();
    };
    closeBtn.addEventListener('click', dismiss);

    item.append(text, closeBtn);
    this.root.append(item);

    if (durationMs > 0) {
      timeoutHandle = setTimeout(dismiss, durationMs);
    }
  }

  /** 現在表示中の全トーストを即座に消す（新しいファイルロード開始時のクリア等に使う） */
  clear(): void {
    this.root.replaceChildren();
  }
}
