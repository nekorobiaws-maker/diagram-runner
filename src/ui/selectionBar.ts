// 範囲選択後のフローティング操作バー（round12: 範囲選択→まとめて新レーン。round12計画書§3.3）。
// EdgePopover（src/ui/edgePopover.ts）の規約を完全踏襲する: .dr-stage直下にposition:absoluteで
// 配置し、pointerdown/wheelは必ずstopPropagation（怠るとstage側のパン開始・ズーム誤爆を
// 引き起こす。EdgePopover冒頭コメントと同じ注意事項）、Escはdocument keydownで処理、
// 配置計算はsrc/core/popoverPlacement.tsのplacePopover()をNodePopover/EdgePopoverと共有する。
//
// EdgePopoverと異なり、データ供給は「件数＋既存レーン選択肢」のみのシンプルな契約にする
// （複数選択には「レーン内の順番」という単一選択特有の概念が無いため）。
// ただし選択エッジ全部が同一レーンに属する場合は、そのレーンチップだけEdgePopoverの
// dr-lane-chip-current相当（リング強調+押下不能）にする（round12レビュー: 実質no-opでの
// 「移動しました」トースト＋再生巻き戻しを未然に防ぐ。真実源はmain.ts側のcurrentLaneId）。
//
// main.ts側の複数選択状態（selectedEdgeIds等）には一切触れない。状態の二重管理はせず、
// 呼び出し側から渡されたデータをそのまま描画し、ユーザー操作をコールバックへ委譲するだけ。

import { el } from './dom.ts';
import { placePopover, type ScreenRect } from '../core/popoverPlacement.ts';

export type { ScreenRect };

/** 既存レーンへの移動チップの選択肢（round12）。真実源はmain.ts側 */
export interface SelectionBarLaneOption {
  id: string;
  name: string;
  color: string;
}

export interface SelectionBarOptions {
  /** 「＋ 新しいレーンへまとめて追加」。addLane+moveEdgesToLaneの合成をmain.ts側で1回のrebuildにまとめる */
  onMoveToNewLane(): void;
  /** 既存レーンチップクリック。対象レーン末尾へ選択中の順で移動する */
  onMoveToLane(laneId: string): void;
  onRequestClose(): void;
}

const POSITION_MARGIN_PX = 8;

export class SelectionBar {
  readonly root: HTMLDivElement;

  private readonly countEl: HTMLElement;
  private readonly laneSectionEl: HTMLDivElement;
  private readonly laneChipRowEl: HTMLDivElement;

  private lastStageSize: { width: number; height: number } = { width: 0, height: 0 };

  private readonly handleKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !this.root.hidden) this.opts.onRequestClose();
  };

  constructor(private readonly opts: SelectionBarOptions) {
    this.root = el('div', {
      className: 'dr-selection-bar',
      attrs: { role: 'dialog', 'aria-label': '複数選択したエッジの操作' },
    });
    this.root.hidden = true;

    // stopPropagation必須（EdgePopoverと同じ規約。stage側のpointerdown/wheelリスナへ
    // イベントが伝播する前に、バー内で完結させる。怠るとパン開始・ズーム誤爆を引き起こす）。
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());

    const header = el('div', { className: 'dr-selection-bar-header' });
    this.countEl = el('p', { className: 'dr-selection-bar-count', text: '' });
    const closeBtn = el('button', {
      className: 'dr-selection-bar-close-btn',
      text: '✕',
      attrs: { type: 'button', 'aria-label': '選択を解除する' },
    });
    closeBtn.addEventListener('click', () => this.opts.onRequestClose());
    header.append(this.countEl, closeBtn);

    const body = el('div', { className: 'dr-selection-bar-body' });

    const primaryBtn = el('button', {
      className: 'dr-pill-primary dr-selection-bar-primary-btn',
      text: '＋ 新しいレーンへまとめて追加',
      attrs: { type: 'button', 'aria-label': '選択中のエッジをまとめて新しいレーンへ移動する' },
    });
    primaryBtn.addEventListener('click', () => this.opts.onMoveToNewLane());

    // レーンチップは.dr-lane-chip+--dr-lane-color流用（edgePopover.tsのrenderLaneSectionが手本）。
    // 複数選択には「現在の所属レーン」という単一の概念が無いため、dr-lane-chip-current相当は付けない。
    this.laneSectionEl = el('div', { className: 'dr-edge-popover-section' });
    this.laneSectionEl.append(
      el('h3', { className: 'dr-edge-popover-section-heading', text: '既存レーンへ' }),
    );
    this.laneChipRowEl = el('div', { className: 'dr-edge-popover-chip-row' });
    this.laneSectionEl.append(this.laneChipRowEl);

    body.append(primaryBtn, this.laneSectionEl);
    this.root.append(header, body);

    // Escで閉じる（NodePopover/EdgePopoverと同じ規約。round12計画書§3.2: ポップオーバー開＋
    // モードON時に両方閉じる多重発火は仕様として許容する）。
    document.addEventListener('keydown', this.handleKeydown);
  }

  /**
   * 表示する（範囲選択で2本以上確定した時）。件数・レーン選択肢反映→位置計算の順で行う。
   * currentLaneIdは選択エッジ全部が同一レーンに属する場合のみそのレーンidを渡す
   * （複数レーンにまたがる場合はnull/undefined＝全チップ有効のまま）。
   */
  show(
    count: number,
    laneOptions: readonly SelectionBarLaneOption[],
    anchor: ScreenRect,
    stageSize: { width: number; height: number },
    currentLaneId?: string | null,
  ): void {
    this.lastStageSize = stageSize;
    this.applyData(count, laneOptions, currentLaneId);
    this.root.hidden = false;
    this.applyPosition(anchor, stageSize);
  }

  /** ズーム/パン追従用の再配置のみ（NodePopover/EdgePopoverと同じ挙動） */
  reposition(anchor: ScreenRect, stageSize?: { width: number; height: number }): void {
    if (stageSize) this.lastStageSize = stageSize;
    if (this.root.hidden) return;
    this.applyPosition(anchor, this.lastStageSize);
  }

  hide(): void {
    this.root.hidden = true;
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  destroy(): void {
    document.removeEventListener('keydown', this.handleKeydown);
  }

  private applyData(
    count: number,
    laneOptions: readonly SelectionBarLaneOption[],
    currentLaneId?: string | null,
  ): void {
    this.countEl.textContent = `${count}本の矢印を選択中`;

    if (laneOptions.length === 0) {
      this.laneChipRowEl.replaceChildren();
      this.laneSectionEl.hidden = true;
      return;
    }
    this.laneSectionEl.hidden = false;

    const chips: HTMLElement[] = laneOptions.map((lane) => {
      const isCurrent = currentLaneId != null && lane.id === currentLaneId;
      const chip = el('button', {
        className: `dr-lane-chip${isCurrent ? ' dr-lane-chip-current' : ''}`,
        attrs: {
          type: 'button',
          'aria-pressed': String(isCurrent),
          'aria-label': isCurrent
            ? `${lane.name}（選択中のエッジは既にこのレーンに所属）`
            : `選択中のエッジをまとめて${lane.name}へ移動する`,
        },
      });
      chip.style.setProperty('--dr-lane-color', lane.color);
      const dot = el('span', { className: 'dr-lane-chip-dot', attrs: { 'aria-hidden': 'true' } });
      chip.append(dot, document.createTextNode(lane.name));
      if (isCurrent) {
        chip.disabled = true;
      } else {
        chip.addEventListener('click', () => this.opts.onMoveToLane(lane.id));
      }
      return chip;
    });
    this.laneChipRowEl.replaceChildren(...chips);
  }

  /**
   * 配置: NodePopover/EdgePopoverと同じくsrc/core/popoverPlacement.tsのplacePopover()へ委譲する。
   * anchorは選択中エッジ群のモデル座標bbox（multiSelectBbox）をmodelToScreenした矩形（main.ts側で計算）。
   */
  private applyPosition(anchor: ScreenRect, stageSize: { width: number; height: number }): void {
    const size = { width: this.root.offsetWidth, height: this.root.offsetHeight };
    const { left, top } = placePopover(anchor, size, stageSize, POSITION_MARGIN_PX);

    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
  }
}
