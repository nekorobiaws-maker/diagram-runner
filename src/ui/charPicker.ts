// キャラクター選択パレット（DESIGN.md §5.1 / §9末尾 / §14 M4→round5でアイコンタイル化＋
// サイドバー移設）。プリセットのサムネイルタイル切替＋「＋」からのユーザー画像アップロードを提供する。
// 「キャラ切替は走行中即反映（タイムライン不変）」: ここではentryを選ぶだけで、
// 実際の切替（currentCharacterの差し替え）はmain.tsのselectCharacterが行う
// （Playerやtimelineには一切触れない。DESIGN.md §5.2）。
//
// round5: サムネイル生成・画像キャッシュはui/charTile.tsへ委譲し、本クラスは
// 「タイル列＋アップロードタイル＋エラー表示」の薄いラッパーに縮退した
// （RoutePanelのレーン設定行・NodePopoverの接続レーン編集ブロックと同じ描画実装を共有する）。
//
// round10: サイドバー刷新（統合設計書§2.3）に伴い、常時タイル列を表示するレイアウトから
// 「現在キャラのサムネ＋名前＋『変更』開閉ボタン」のコンパクト表示へ縮小した。
//
// round13: キャンバスカードヘッダへ移設（main.tsがcanvasCardHeader.insertBefore(charPicker.root,
// charPickerDivider)で設置する）。表示形態を「サムネ28px＋名前＋▾」のトリガーボタン→下開き
// ドロップダウンパネルへ改修。公開API（constructor(opts)/root/setEntries/addEntry/setActive）と
// DOM契約（root=.dr-char-picker、panel内file input）は既存検証（verify-final.mjs §18-6等）を
// 無改修で通すため完全に温存する（契約温存方針。main.ts側はヘッダ設置1行の差し替えのみ）。

import { buildUserCharacterEntry } from '../adapters/userCharacterImage.ts';
import type { CharacterManifestEntry } from '../render/characterManifest.ts';
import { registerUploadedCharacterImage } from '../render/sprites.ts';
import { loadCharThumbnailImage, renderCharThumbnail } from './charTile.ts';
import { el } from './dom.ts';

export interface CharPickerOptions {
  /** プリセット/アップロード問わず、キャラタイルがクリックされた時に呼ばれる */
  onSelect: (entry: CharacterManifestEntry) => void;
  /** アップロードが成功しentryが新規追加された時に呼ばれる（呼び出し側でcharacters[]へ追記する） */
  onUpload: (entry: CharacterManifestEntry) => void;
  /**
   * round: アップロードキャラの左右反転トグルが押され、entry.baseFacingが更新された直後に
   * 呼ばれる（entry自体はCharPicker内部でmutateされ、呼び出し側の配列(window.__dr.characters等)
   * とは同一参照を共有しているため、呼び出し側はこのentryが現在の描画に使われていれば
   * 再描画をトリガーするだけでよい）。
   */
  onToggleFlip: (entry: CharacterManifestEntry) => void;
}

const THUMB_SIZE = 40;
/** round10: トリガーボタンのサムネイルサイズ（.dr-icon-tile-smと同じ28px） */
const SUMMARY_THUMB_SIZE = 28;

export class CharPicker {
  readonly root: HTMLDivElement;
  /**
   * round18: 「＋」画像アップロードタイル自体への公開参照（チュートリアルのステップ4が
   * スポットライト対象として直接参照する。DOM構造・aria-labelは既存のまま変更しない）。
   */
  readonly uploadTileEl: HTMLLabelElement;

  private readonly triggerBtn: HTMLButtonElement;
  private readonly summaryThumbEl: HTMLSpanElement;
  private readonly summaryNameEl: HTMLSpanElement;
  private readonly panel: HTMLDivElement;
  private readonly listEl: HTMLDivElement;
  private readonly errorEl: HTMLParagraphElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  /** setActive()での名前・サムネ解決用（setEntries/addEntryの両方で追記する） */
  private entries: CharacterManifestEntry[] = [];
  private activeId: string | null = null;
  private expanded = false;

  /**
   * round13: 外側クリックで閉じる（stage側のpointerdown/wheelリスナはstage内でのみ発火し、
   * ヘッダはstageの兄弟要素のためstopPropagationは不要＝閉じるだけでイベント素通しにする）。
   * open中のみdocumentへ登録し、close時に必ず解除する（規約）。
   */
  private readonly onDocumentPointerDown = (e: PointerEvent): void => {
    if (e.target instanceof Node && this.root.contains(e.target)) return;
    this.setExpanded(false);
  };

  /**
   * round13: Escapeで閉じてトリガーへフォーカスを返す。main.ts側にmarqueeMode解除用の
   * documentレベルEscapeリスナが別途あり、開いた状態でのEscで両方が同時に反応するのは
   * 許容仕様（DESIGN.md round13章参照）。
   */
  private readonly onDocumentKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    this.setExpanded(false);
    this.triggerBtn.focus();
  };

  constructor(private readonly opts: CharPickerOptions) {
    this.root = el('div', {
      className: 'dr-char-picker',
      attrs: { role: 'group', 'aria-label': 'キャラクター選択' },
    });

    // round13: 「サムネ28px＋名前＋▾」の下開きドロップダウントリガー。図面未ロード時も
    // 常時表示・常時有効（disabled制御しない）。
    this.triggerBtn = el('button', {
      className: 'dr-char-picker-trigger',
      attrs: {
        type: 'button',
        'aria-haspopup': 'true',
        'aria-expanded': 'false',
        'aria-controls': 'dr-char-picker-panel',
        'aria-label': '既定キャラクターを選ぶ',
      },
    });
    this.summaryThumbEl = el('span', {
      className: 'dr-icon-tile dr-icon-tile-sm dr-char-picker-summary-thumb',
      attrs: { 'aria-hidden': 'true' },
    });
    this.summaryNameEl = el('span', { className: 'dr-char-picker-summary-name', text: 'キャラ' });
    const caretEl = el('span', {
      className: 'dr-char-picker-caret',
      text: '▾',
      attrs: { 'aria-hidden': 'true' },
    });
    this.triggerBtn.append(this.summaryThumbEl, this.summaryNameEl, caretEl);
    this.triggerBtn.addEventListener('click', () => this.setExpanded(!this.expanded));

    // round13: 展開時にだけ見えるタイル列（実装自体はround5から変更していない）
    this.panel = el('div', {
      className: 'dr-char-picker-panel',
      attrs: { id: 'dr-char-picker-panel' },
    });
    this.panel.hidden = true;

    this.listEl = el('div', {
      className: 'dr-icon-tile-list',
      attrs: { role: 'group', 'aria-label': 'プリセットキャラクター' },
    });

    const uploadInput = el('input', {
      attrs: {
        type: 'file',
        accept: 'image/png,image/jpeg,image/webp',
        'aria-label': 'キャラクター画像をアップロードする（PNG・JPEG・WebP、2MBまで）',
      },
    });
    const uploadLabel = el('label', {
      className: 'dr-icon-tile dr-icon-tile-upload',
      text: '＋',
      attrs: { 'aria-label': '画像をアップロードしてキャラクターに追加する', tabindex: '0' },
    });
    uploadLabel.prepend(uploadInput);
    this.uploadTileEl = uploadLabel;
    uploadInput.addEventListener('change', () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (file) void this.handleUpload(file);
    });
    uploadLabel.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        uploadInput.click();
      }
    });

    this.errorEl = el('p', { className: 'dr-char-error', attrs: { role: 'alert' } });

    this.panel.append(this.listEl, uploadLabel, this.errorEl);
    this.root.append(this.triggerBtn, this.panel);
  }

  /** manifest読み込み完了後に一括登録する（画面初期化時に1回呼ぶ） */
  setEntries(entries: readonly CharacterManifestEntry[]): void {
    this.listEl.replaceChildren();
    this.buttons.clear();
    this.entries = [];
    for (const entry of entries) this.addEntry(entry);
  }

  /** 1件追加する（起動時のプリセット登録・アップロード成功時の両方から呼ぶ） */
  addEntry(entry: CharacterManifestEntry): void {
    this.entries.push(entry);
    const btn = el('button', {
      className: 'dr-icon-tile',
      attrs: {
        type: 'button',
        'aria-label': `${entry.name}を選ぶ`,
        'aria-pressed': String(entry.id === this.activeId),
        title: entry.name,
      },
    });
    btn.addEventListener('click', () => {
      this.opts.onSelect(entry);
      // round13: 選択で自動クローズし、フォーカスをトリガーへ返す
      this.setExpanded(false);
      this.triggerBtn.focus();
    });
    this.buttons.set(entry.id, btn);

    // round: アップロードキャラのみタイルを反転トグルボタンとまとめてwrapで囲む
    // （プリセットキャラは対象外＝素材そのまま表示・見た目変更なし）。
    if (entry.isUploaded) {
      const wrap = el('div', { className: 'dr-icon-tile-wrap' });
      wrap.append(btn, this.buildFlipButton(entry));
      this.listEl.append(wrap);
    } else {
      this.listEl.append(btn);
    }

    void loadCharThumbnailImage(entry)
      .then((image) => {
        btn.replaceChildren(renderCharThumbnail(image, entry, THUMB_SIZE));
        // 追加されたのが現在アクティブなキャラなら、トリガーのサムネも同時に更新する
        // （アップロード直後はまだsetActive()が呼ばれておらずthis.activeIdが旧キャラのままの
        // 場合もあるが、その後のsetActive()呼び出しで再度正しく反映されるため無害）。
        if (entry.id === this.activeId) this.updateSummaryThumb(entry, image);
      })
      .catch((err: unknown) => {
        console.error('[Diagram Runner] failed to load character thumbnail', entry.id, err);
      });
  }

  /**
   * round: アップロードキャラ専用の左右反転トグルボタン（タイル右下に小さく重ねる意匠。
   * theme.css .dr-icon-tile-flip-btn参照）。entry.baseFacingを直接mutateする
   * （characterCache/window.__dr.charactersとentryが同一参照のため、呼び出し側が
   * onToggleFlip経由で再描画をトリガーするだけで即座に反映される）。
   */
  private buildFlipButton(entry: CharacterManifestEntry): HTMLButtonElement {
    const isFlipped = (): boolean => entry.baseFacing === 1; // 既定(-1=素材どおり左向き)から反転中か
    const flipBtn = el('button', {
      className: 'dr-icon-tile-flip-btn',
      text: '⇄',
      attrs: {
        type: 'button',
        title: '向きを反転する',
        'aria-label': `${entry.name}を左右反転する`,
        'aria-pressed': String(isFlipped()),
      },
    });
    flipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      entry.baseFacing = isFlipped() ? -1 : 1;
      flipBtn.setAttribute('aria-pressed', String(isFlipped()));
      this.opts.onToggleFlip(entry);
    });
    return flipBtn;
  }

  /**
   * 現在選択中のキャラを見た目に反映する（タイル列のaria-pressed＋トリガーのサムネ・名前）。
   * round13レビュー修正: トリガーのaria-labelも選択中キャラ名込みで更新する
   * （固定文言「既定キャラクターを選ぶ」のままだと、支援技術のユーザーが現在の選択が
   * 何かをボタンのアクセシブルネームから知る手段が無かったため）。
   */
  setActive(id: string): void {
    this.activeId = id;
    for (const [entryId, btn] of this.buttons) {
      btn.setAttribute('aria-pressed', String(entryId === id));
    }
    const entry = this.entries.find((e) => e.id === id);
    this.summaryNameEl.textContent = entry?.name ?? '';
    this.triggerBtn.setAttribute(
      'aria-label',
      entry ? `既定キャラクター: ${entry.name}（変更）` : '既定キャラクターを選ぶ',
    );
    if (!entry) {
      this.summaryThumbEl.replaceChildren();
      return;
    }
    void loadCharThumbnailImage(entry)
      .then((image) => this.updateSummaryThumb(entry, image))
      .catch((err: unknown) => {
        console.error('[Diagram Runner] failed to load character thumbnail', entry.id, err);
      });
  }

  private updateSummaryThumb(entry: CharacterManifestEntry, image: CanvasImageSource): void {
    // 非同期ロード完了時点でさらに別キャラへ切り替わっていたら、古い結果を反映しない
    if (entry.id !== this.activeId) return;
    this.summaryThumbEl.replaceChildren(renderCharThumbnail(image, entry, SUMMARY_THUMB_SIZE));
  }

  /**
   * round18: チュートリアル（ui/tutorial.ts）が「＋」アップロードタイルをスポットライトする際、
   * ステップ表示直前にパネルを開くために使う公開メソッド（TutorialStep.onEnterから呼ばれる）。
   * 内部実装はsetExpanded()に委譲するだけで、開閉ロジック自体はround13から変更しない。
   */
  openPanel(): void {
    this.setExpanded(true);
  }

  /** round18: 上記チュートリアルのステップを離れる際にパネルを閉じるための公開メソッド（対）。 */
  closePanel(): void {
    this.setExpanded(false);
  }

  /**
   * round13: 開閉状態の一元管理。documentレベルのpointerdown/keydownリスナは開時に登録・
   * 閉時に必ず解除する（規約）。開くときは前回のアップロードエラー文を持ち越さない。
   */
  private setExpanded(open: boolean): void {
    if (this.expanded === open) return;
    this.expanded = open;
    this.panel.hidden = !open;
    this.triggerBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.errorEl.textContent = '';
      document.addEventListener('pointerdown', this.onDocumentPointerDown);
      document.addEventListener('keydown', this.onDocumentKeyDown);
    } else {
      document.removeEventListener('pointerdown', this.onDocumentPointerDown);
      document.removeEventListener('keydown', this.onDocumentKeyDown);
    }
  }

  /**
   * アップロード処理（DESIGN.md §9末尾 / §11: キャラ画像不正）。
   * 検証・128px縮小・data URL化はadapters/userCharacterImage.tsが行い、
   * ここでは結果をsprites.tsのuploadedImageCacheへ登録してから同じパイプラインに乗せる。
   */
  private async handleUpload(file: File): Promise<void> {
    this.errorEl.textContent = '';
    try {
      const { entry, image } = await buildUserCharacterEntry(file);
      registerUploadedCharacterImage(entry.id, image);
      this.addEntry(entry);
      this.opts.onUpload(entry);
      // round13: 成功時のみ閉じる（失敗時はcatch側で開いたままエラー表示を残す）
      this.setExpanded(false);
    } catch (err) {
      this.errorEl.textContent = err instanceof Error ? err.message : 'アップロードに失敗しました';
      console.error('[Diagram Runner] character upload failed', err);
    }
  }
}
