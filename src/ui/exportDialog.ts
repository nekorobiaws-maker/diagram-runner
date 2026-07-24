// GIF書き出しダイアログUI（DESIGN.md §5.1 / §14 M3）。
// 幅(480/800/1280)・fps(33.3/5/10/20)を選び「書き出し」→ 30秒超過なら自動フィット提案 →
// 承諾で書き出し実行 → 進捗2相表示・キャンセル → 完了でファイルサイズ表示。
// ダイアログのボタンとwindow.__dr.exportGifは、main.tsが注入する同一のrunExport実装
// （src/export/exportGif.tsのexportGif）を叩く（「UIと同じ実装を叩く」契約。DESIGN.md §14 M3）。

import {
  DEFAULT_GIF_FPS,
  DEFAULT_GIF_WIDTH,
  GIF_FPS_HIGH,
  GIF_FPS_OPTIONS,
  GIF_MAX_DURATION_SEC,
  GIF_WIDTH_OPTIONS,
  computeAutoFit,
  formatGifFpsLabel,
  type GifFps,
  type GifWidth,
} from '../export/gifPlan.ts';
import {
  AutoFitRequiredError,
  type ExportGifCallOptions,
  type ExportProgress,
} from '../export/exportGif.ts';
import { el } from './dom.ts';

export interface ExportDialogOptions {
  /** ダイアログを開く時点の1周の尺(秒。速度1x基準=timeline.totalDuration) */
  getTotalDurationSec: () => number;
  /** 実際の書き出し実行。main.tsが現在の状態を注入したexportGifをそのまま渡す */
  runExport: (opts: ExportGifCallOptions) => Promise<Blob>;
  /**
   * 現在ロード中の図面が「巨大図面」（DESIGN.md §11: エッジ>80本 or 図面積>6000×6000px）
   * に該当するか。trueの場合、書き出し解像度を下げる提案メッセージを表示する（処理自体は続行する）。
   */
  isLargeDiagram?: () => boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

type Phase = 'config' | 'progress' | 'done' | 'error';

export class ExportDialog {
  readonly root: HTMLDivElement;

  private readonly widthButtons: HTMLButtonElement[] = [];
  private readonly fpsButtons: HTMLButtonElement[] = [];
  private readonly autoFitMessage: HTMLParagraphElement;
  private readonly largeDiagramMessage: HTMLParagraphElement;
  private readonly fpsHighNotice: HTMLParagraphElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly cancelConfigBtn: HTMLButtonElement;
  private readonly cancelProgressBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly progressWrap: HTMLDivElement;
  private readonly progressFill: HTMLDivElement;
  private readonly progressLabel: HTMLParagraphElement;
  private readonly resultText: HTMLParagraphElement;
  private readonly errorText: HTMLParagraphElement;
  private readonly configSection: HTMLDivElement;
  private readonly progressSection: HTMLDivElement;
  private readonly dialogEl: HTMLDivElement;

  private width: GifWidth = DEFAULT_GIF_WIDTH;
  private fps: GifFps = DEFAULT_GIF_FPS;
  private autoFitAccepted = false;
  private controller: AbortController | null = null;

  constructor(private readonly opts: ExportDialogOptions) {
    this.root = el('div', {
      className: 'dr-export-overlay',
      attrs: { role: 'presentation' },
    });
    this.root.hidden = true;

    const dialog = el('div', {
      className: 'dr-export-dialog',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'GIF書き出し設定',
        tabindex: '-1',
      },
    });
    this.dialogEl = dialog;

    const heading = el('h2', { text: 'GIFで書き出す', className: 'dr-export-heading' });

    // --- 幅選択 ---
    const widthLabel = el('p', { text: '幅', className: 'dr-export-label' });
    const widthGroup = el('div', {
      className: 'dr-export-btn-group',
      attrs: { role: 'group', 'aria-label': '書き出し幅' },
    });
    for (const w of GIF_WIDTH_OPTIONS) {
      const btn = el('button', {
        className: 'dr-speed-btn',
        text: `${w}px`,
        attrs: {
          type: 'button',
          'aria-label': `幅を${w}pxにする`,
          'aria-pressed': String(w === this.width),
        },
      });
      btn.addEventListener('click', () => {
        this.width = w;
        this.refreshSelectionUI();
      });
      this.widthButtons.push(btn);
      widthGroup.append(btn);
    }

    // --- fps選択 ---
    const fpsLabel = el('p', { text: 'フレームレート', className: 'dr-export-label' });
    const fpsGroup = el('div', {
      className: 'dr-export-btn-group',
      attrs: { role: 'group', 'aria-label': 'フレームレート' },
    });
    for (const f of GIF_FPS_OPTIONS) {
      const label = formatGifFpsLabel(f);
      const btn = el('button', {
        className: 'dr-speed-btn',
        text: label,
        attrs: {
          type: 'button',
          'aria-label': `フレームレートを${label}にする`,
          'aria-pressed': String(f === this.fps),
        },
      });
      btn.addEventListener('click', () => {
        this.fps = f;
        this.refreshSelectionUI();
      });
      this.fpsButtons.push(btn);
      fpsGroup.append(btn);
    }

    this.autoFitMessage = el('p', { className: 'dr-export-autofit', attrs: { role: 'status' } });
    // 巨大図面（DESIGN.md §11）の解像度引き下げ提案。処理は続行するため警告トーンで表示するのみ
    this.largeDiagramMessage = el('p', {
      className: 'dr-export-large-notice',
      attrs: { role: 'status' },
    });
    // round: 33.3fps選択時、滑らかになる分ファイルサイズが増えることの軽い注記
    // （largeDiagramMessageと同じ「常時続行できる警告トーン」の流儀に合わせる）
    this.fpsHighNotice = el('p', {
      className: 'dr-export-large-notice',
      attrs: { role: 'status' },
    });

    this.configSection = el('div', { className: 'dr-export-config' });
    this.configSection.append(
      widthLabel,
      widthGroup,
      fpsLabel,
      fpsGroup,
      this.fpsHighNotice,
      this.largeDiagramMessage,
      this.autoFitMessage,
    );

    this.exportBtn = el('button', {
      className: 'dr-btn-primary',
      text: '書き出し',
      attrs: { type: 'button', 'aria-label': 'GIFを書き出す' },
    });
    this.exportBtn.addEventListener('click', () => {
      void this.startExport();
    });

    this.cancelConfigBtn = el('button', {
      className: 'dr-btn',
      text: 'キャンセル',
      attrs: { type: 'button', 'aria-label': 'ダイアログを閉じる' },
    });
    this.cancelConfigBtn.addEventListener('click', () => this.close());

    // --- 進捗表示 ---
    this.progressLabel = el('p', {
      className: 'dr-export-progress-label',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    this.progressWrap = el('div', {
      className: 'dr-export-progress-track',
      attrs: {
        role: 'progressbar',
        'aria-label': '書き出し進捗',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '0',
      },
    });
    this.progressFill = el('div', { className: 'dr-export-progress-fill' });
    this.progressWrap.append(this.progressFill);

    this.cancelProgressBtn = el('button', {
      className: 'dr-btn',
      text: '書き出しをキャンセル',
      attrs: { type: 'button', 'aria-label': '書き出しをキャンセルする' },
    });
    this.cancelProgressBtn.addEventListener('click', () => {
      this.controller?.abort();
    });

    this.progressSection = el('div', { className: 'dr-export-progress' });
    this.progressSection.append(this.progressLabel, this.progressWrap, this.cancelProgressBtn);

    // --- 結果表示 ---
    this.resultText = el('p', {
      className: 'dr-export-result',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    this.errorText = el('p', { className: 'dr-export-error', attrs: { role: 'alert' } });
    this.closeBtn = el('button', {
      className: 'dr-btn',
      text: '閉じる',
      attrs: { type: 'button', 'aria-label': 'ダイアログを閉じる' },
    });
    this.closeBtn.addEventListener('click', () => this.close());

    const actions = el('div', { className: 'dr-export-actions' });
    actions.append(this.cancelConfigBtn, this.exportBtn);

    dialog.append(
      heading,
      this.configSection,
      actions,
      this.progressSection,
      this.resultText,
      this.errorText,
      this.closeBtn,
    );
    this.root.append(dialog);

    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close();
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });

    this.setPhase('config');
  }

  /** ダイアログを開く（都度、現在の尺から自動フィット提案の要否を計算し直す） */
  open(): void {
    this.autoFitAccepted = false;
    this.controller = null;
    this.errorText.textContent = '';
    this.resultText.textContent = '';
    this.setPhase('config');
    this.refreshSelectionUI();
    this.root.hidden = false;
    this.dialogEl.focus();
  }

  close(): void {
    this.controller?.abort();
    this.root.hidden = true;
  }

  private setPhase(phase: Phase): void {
    this.configSection.hidden = phase !== 'config';
    this.cancelConfigBtn.hidden = phase !== 'config';
    this.exportBtn.hidden = phase !== 'config';
    this.progressSection.hidden = phase !== 'progress';
    this.resultText.hidden = phase !== 'done';
    this.closeBtn.hidden = phase === 'config' || phase === 'progress';
    this.errorText.hidden = phase !== 'error';
  }

  private refreshSelectionUI(): void {
    this.widthButtons.forEach((btn, i) => {
      btn.setAttribute('aria-pressed', String(GIF_WIDTH_OPTIONS[i] === this.width));
    });
    this.fpsButtons.forEach((btn, i) => {
      btn.setAttribute('aria-pressed', String(GIF_FPS_OPTIONS[i] === this.fps));
    });

    const isLarge = this.opts.isLargeDiagram?.() ?? false;
    this.largeDiagramMessage.textContent = isLarge
      ? '図面が大きいため、書き出し解像度を下げる（幅480pxなど）ことをおすすめします。処理はこのまま続行できます。'
      : '';

    this.fpsHighNotice.textContent =
      this.fps === GIF_FPS_HIGH ? '滑らかになる分、ファイルサイズが大きくなります。' : '';

    const totalDurationSec = this.opts.getTotalDurationSec();
    const autoFit = computeAutoFit(totalDurationSec);
    if (autoFit.needsFit && !this.autoFitAccepted) {
      this.autoFitMessage.textContent =
        `1周が約${autoFit.originalDurationSec.toFixed(1)}秒あり、上限(${GIF_MAX_DURATION_SEC}秒)を` +
        `超えています。再生速度を${autoFit.multiplier.toFixed(2)}倍に上げて` +
        `${autoFit.fittedDurationSec}秒に収めますか？`;
      this.exportBtn.textContent = '承諾して書き出す';
      this.exportBtn.setAttribute('aria-label', '自動フィットを承諾して書き出す');
    } else {
      this.autoFitMessage.textContent = '';
      this.exportBtn.textContent = '書き出し';
      this.exportBtn.setAttribute('aria-label', 'GIFを書き出す');
    }
  }

  private updateProgressUI(progress: ExportProgress): void {
    const percent = Math.round(Math.min(1, Math.max(0, progress.fraction)) * 100);
    this.progressFill.style.width = `${percent}%`;
    this.progressWrap.setAttribute('aria-valuenow', String(percent));
    const label =
      progress.phase === 'compose'
        ? `フレームを合成中… ${percent}%`
        : progress.phase === 'encode'
          ? `エンコード中… ${percent}%`
          : `完了 ${percent}%`;
    this.progressLabel.textContent = label;
  }

  private async startExport(): Promise<void> {
    const totalDurationSec = this.opts.getTotalDurationSec();
    const autoFit = computeAutoFit(totalDurationSec);
    if (autoFit.needsFit && !this.autoFitAccepted) {
      // まだ承諾していない場合、このクリックは「承諾」の意思表示として扱う
      this.autoFitAccepted = true;
      this.refreshSelectionUI();
      return;
    }

    this.controller = new AbortController();
    this.setPhase('progress');
    this.updateProgressUI({ phase: 'compose', fraction: 0 });

    try {
      const blob = await this.opts.runExport({
        width: this.width,
        fps: this.fps,
        autoFitAccepted: this.autoFitAccepted,
        signal: this.controller.signal,
        onProgress: (p) => this.updateProgressUI(p),
      });
      this.resultText.textContent = `完了しました（${formatBytes(blob.size)}）`;
      this.setPhase('done');
    } catch (err) {
      if (err instanceof AutoFitRequiredError) {
        // 理論上ここには来ない（事前にautoFitAcceptedを揃えているため）が、念のため提案表示に戻す
        this.autoFitAccepted = false;
        this.setPhase('config');
        this.refreshSelectionUI();
        return;
      }
      const cancelled = err instanceof Error && err.name === 'GifExportCancelledError';
      this.errorText.textContent = cancelled
        ? 'キャンセルしました'
        : `書き出しに失敗しました: ${err instanceof Error ? err.message : String(err)}`;
      this.setPhase('error');
    }
  }
}
