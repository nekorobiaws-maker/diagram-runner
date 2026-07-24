// 共通ミニアイコンタイル部品（round5: キャラ選択のアイコンタイル化。機能A）。
// CharPicker（サイドバー既定キャラ）・RoutePanelのレーン設定行・NodePopoverの
// 接続レーン編集ブロックの3箇所が同じタイル部品を共有する。<select>によるキャラ選択を置換する。
//
// RoutePanel/NodePopoverはupdate()/refresh()のたびにreplaceChildren()でDOM全体を
// 再生成するため、タイルの都度非同期ロードだとちらつく。対策としてモジュールレベルの
// Map<characterId, CanvasImageSource>キャッシュを持ち、ロード済みなら同期的にサムネイルを
// 描いて返す（canvas要素自体は複数の親に置けないため共有できない。毎回小さなcanvasへ
// 描き直す。40px/28px描画は十分軽量）。

import type { CharacterManifestEntry } from '../render/characterManifest.ts';
import { loadCharacterImage } from '../render/sprites.ts';
import { el } from './dom.ts';

/** ロード済み画像のモジュールレベルキャッシュ（同一キャラの二重ロード・ちらつきを防ぐ） */
const imageCache = new Map<string, CanvasImageSource>();

/** キャラ1体ぶんのサムネイルcanvas（THUMB描画）。CharPicker.renderThumbnailの移設 */
export function renderCharThumbnail(
  image: CanvasImageSource,
  entry: CharacterManifestEntry,
  px: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const fit = Math.min(px / entry.frameW, px / entry.frameH);
  const dw = entry.frameW * fit;
  const dh = entry.frameH * fit;
  // round17: ピクセルアート素材はサムネイルもnearest-neighbor描画にする（drawActorと同じ理由）。
  // このcanvasは呼び出しのたびに新規生成される使い切りのため、save/restoreせず直接設定してよい。
  if (entry.pixelArt) ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, entry.frameW, entry.frameH, (px - dw) / 2, (px - dh) / 2, dw, dh);
  return canvas;
}

/** entryの画像をキャッシュ経由でロードする（main.ts/charPicker.ts等からも呼べるよう export する） */
export function loadCharThumbnailImage(entry: CharacterManifestEntry): Promise<CanvasImageSource> {
  const cached = imageCache.get(entry.id);
  if (cached) return Promise.resolve(cached);
  return loadCharacterImage(entry).then((image) => {
    imageCache.set(entry.id, image);
    return image;
  });
}

/** 同期的に取得できるキャッシュ済み画像（無ければundefined） */
function getCachedImage(entryId: string): CanvasImageSource | undefined {
  return imageCache.get(entryId);
}

export type CharTileSize = 'md' | 'sm';

const TILE_PX: Record<CharTileSize, number> = { md: 40, sm: 28 };
const TILE_SIZE_CLASS: Record<CharTileSize, string> = { md: '', sm: 'dr-icon-tile-sm' };

export interface CharTileListOptions {
  /** md=40px（サイドバー既定キャラ） / sm=28px（レーン設定行・接続レーン編集ブロック） */
  size: CharTileSize;
  /** 先頭に「既定」タイル（characterId=null=グローバル既定キャラに追従）を出すか */
  withDefaultTile: boolean;
  ariaLabel: string;
  onSelect(characterId: string | null): void;
}

/** キャラ選択のミニアイコンタイル列（round5 機能A）。`<select>`の代替として使う */
export class CharTileList {
  readonly root: HTMLDivElement;

  private readonly px: number;
  private readonly sizeClass: string;
  private entries: readonly CharacterManifestEntry[] = [];
  private activeId: string | null = null;
  private readonly buttons = new Map<string | null, HTMLButtonElement>();

  constructor(private readonly opts: CharTileListOptions) {
    this.px = TILE_PX[opts.size];
    this.sizeClass = TILE_SIZE_CLASS[opts.size];
    this.root = el('div', {
      className: 'dr-icon-tile-list',
      attrs: { role: 'group', 'aria-label': opts.ariaLabel },
    });
  }

  /** キャラ選択肢一覧を反映する（main.tsのwindow.__dr.characters相当を渡す） */
  setEntries(entries: readonly CharacterManifestEntry[]): void {
    this.entries = entries;
    this.render();
  }

  /** 現在の選択キャラ（null=既定）を反映する */
  setActive(characterId: string | null): void {
    this.activeId = characterId;
    for (const [id, btn] of this.buttons) {
      btn.setAttribute('aria-pressed', String(id === characterId));
    }
  }

  private render(): void {
    this.root.replaceChildren();
    this.buttons.clear();

    if (this.opts.withDefaultTile) {
      const btn = this.buildTileButton(null, '既定', 'グローバル既定キャラに追従');
      btn.append(el('span', { className: 'dr-icon-tile-text', text: '既定' }));
      this.root.append(btn);
    }

    for (const entry of this.entries) {
      const btn = this.buildTileButton(entry.id, entry.name, entry.name);
      this.root.append(btn);
      const cached = getCachedImage(entry.id);
      if (cached) {
        btn.replaceChildren(renderCharThumbnail(cached, entry, this.px));
        continue;
      }
      void loadCharThumbnailImage(entry)
        .then((image) => {
          btn.replaceChildren(renderCharThumbnail(image, entry, this.px));
        })
        .catch((err: unknown) => {
          console.error('[Diagram Runner] failed to load character tile thumbnail', entry.id, err);
        });
    }
  }

  private buildTileButton(characterId: string | null, name: string, title: string): HTMLButtonElement {
    const className = this.sizeClass ? `dr-icon-tile ${this.sizeClass}` : 'dr-icon-tile';
    const btn = el('button', {
      className,
      attrs: {
        type: 'button',
        title,
        'aria-label': `${name}を選ぶ`,
        'aria-pressed': String(characterId === this.activeId),
      },
    });
    btn.addEventListener('click', () => this.opts.onSelect(characterId));
    this.buttons.set(characterId, btn);
    return btn;
  }
}
