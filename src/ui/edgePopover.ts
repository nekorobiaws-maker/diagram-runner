// エッジ直接編集ポップオーバー（round10: エッジ選択+編集盤。統合設計書§2.2）。
// NodePopoverの一般化はせず、エッジ専用の小さな独立クラスとして新設する
// （「NodePopoverの一般化はせず小さな専用クラス」という設計判断の採用）。
// CharPicker/RoutePanel/NodePopoverと同じ「クラス化UI部品」の流儀（innerHTML禁止・el()使用）。
// .dr-stage直下にposition:absoluteで配置し、選択中エッジの最近傍点（弧長アンカー）近傍に
// 追従表示する。
//
// リスク対応（NodePopover冒頭コメントと同じ注意事項）: pointerdown/wheelは必ずstopPropagationする。
// .dr-stage自身がドラッグパン(pointerdown)・ホイールズーム(wheel)のリスナを持つため、
// 怠るとポップオーバー内のトグル操作がパン開始・ズーム誤爆を引き起こす。
//
// データ供給はmain.tsの新設buildEdgePopoverData()のみが真実源で、本クラス自体はRouteConfigに
// 一切触れない（既存の各種アクション関数へコールバックで委譲するだけ。状態の二重管理はしない）。
// 配置計算はsrc/core/popoverPlacement.tsのplacePopover()をNodePopoverと共有する
// （挙動不変抽出済み。round10計画のPhase1B成果物）。
// トラフィック本数（レーン数・分岐有無）で高さが変わるため、NodePopoverと同様に
// show()/reposition()で受けたanchorをlastAnchorに保持し、refresh()の末尾でも再配置する。

import { el } from './dom.ts';
import type { EdgeEndAction } from '../core/types.ts';
import { createEndActionPicker } from './laneControls.ts';
import { placePopover, type ScreenRect } from '../core/popoverPlacement.ts';

export type { ScreenRect };

/** レーン選択チップの選択肢（round10）。真実源はmain.tsのbuildEdgePopoverData */
export interface EdgePopoverLaneOption {
  id: string;
  name: string;
  color: string;
}

/** 「sourceが実効分岐点」のときのみ渡される分岐編集ブロックのデータ（round10） */
export interface EdgePopoverBranchData {
  sourceNodeId: string;
  sourceNodeName: string;
  /** 「順番に流す」「交互に流す」「同時に流す」「〈X〉だけ流す」のいずれか（真実源はmain.ts） */
  modeLabel: string;
  /** このエッジ自身が{only: このエッジ}で選ばれているか */
  onlyThis: boolean;
  /** 他の枝が{only}で選ばれているため、このエッジ（枝）が実効的に停止中か */
  blockedByOther: boolean;
}

/**
 * EdgePopoverの表示データ（round10。統合設計書§2.2のEdgePopoverData型どおり）。
 * excludedNodeId は設計書のASCIIモック上「〔ノードを開く〕」ボタンをselectNode()へ委譲するために
 * 実装上必須と判断し、excludedNodeName（表示用）と別に追加した（最もシンプルな解釈での補完）。
 */
export interface EdgePopoverData {
  edgeId: string;
  /** edge.label（空文字可）。空ならconnectionTextを主ラベルとして使う */
  label: string;
  /** 「A → B」 */
  connectionText: string;
  laneId: string;
  laneName: string;
  laneColor: string | null;
  /** レーン内の位置（0始まりindex、total本中）。表示はindex+1/total */
  positionInLane: { index: number; total: number };
  disabled: boolean;
  /**
   * 並走設定（round）。partnerLabelは実行時に実際に並走する相手（runnableEdges基準で直前に
   * 走行対象となるエッジ）の表示名。直前に走行対象エッジが無い場合（レーン内の実質的な先頭、
   * または直前がdisabled/only等で走行対象から外れている場合を含む）はnullになる。
   * partnerLabel===nullのときはUI側でチェックボックスをdisabled表示にする
   * （positionInLane.index===0＝レーン内の見た目上の先頭とは必ずしも一致しない点に注意）。
   */
  parallel: { enabled: boolean; partnerLabel: string | null };
  /** ノード除外（excludedNodeIds）由来の実効通行禁止か。trueの間はトグルを無効化する */
  excludedByNode: boolean;
  /** excludedByNode時の対象ノードid（「ノードを開く」ボタンがselectNode()を呼ぶために使う） */
  excludedNodeId: string | null;
  excludedNodeName: string | null;
  endAction: EdgeEndAction | null;
  /** レーンチップの選択肢一覧（全レーン。現在所属レーンも含む） */
  lanes: readonly EdgePopoverLaneOption[];
  /** sourceが実効分岐点のときのみ非null */
  branch: EdgePopoverBranchData | null;
  nav: { prevEdgeId: string | null; nextEdgeId: string | null };
}

export interface EdgePopoverOptions {
  /** 通行トグル。既存のsetEdgeDisabledへそのまま委譲する */
  onToggleDisabled(edgeId: string, disabled: boolean): void;
  /** 終了アクション変更。null='なし'（解除） */
  onSetEndAction(edgeId: string, action: EdgeEndAction | null): void;
  /** レーンチップクリック。対象レーン末尾へ移動する（末尾index解決はmain.ts側の責務） */
  onMoveToLane(edgeId: string, laneId: string): void;
  /** 「＋新規レーン」。addLane+moveEdgeの合成（main.ts側でrebuildRoute 1回にまとめる） */
  onAddLaneWithEdge(edgeId: string): void;
  /** 順序ステッパー。direction=-1(◀)/+1(▶) */
  onReorder(edgeId: string, direction: -1 | 1): void;
  /** 並走トグル（round）。レーン先頭エッジ（partnerLabel===null）ではUI側で呼ばれない */
  onSetParallel(edgeId: string, enabled: boolean): void;
  /** 「この枝だけ流す」トグル。enable=trueで{only:edgeId}、falseで'sequential'へ */
  onSetBranchOnly(sourceNodeId: string, edgeId: string, enable: boolean): void;
  /** 「ノードを開く」「分岐元ノードを開く」共通。selectNodeへ委譲する */
  onOpenNode(nodeId: string): void;
  /** 前後ナビ。同一レーンの隣接エッジへ選択を移す */
  onSelectEdge(edgeId: string): void;
  onRequestClose(): void;
}

const POSITION_MARGIN_PX = 8;

export class EdgePopover {
  readonly root: HTMLDivElement;

  private readonly laneBarEl: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLDivElement;

  private currentEdgeId: string | null = null;
  private lastStageSize: { width: number; height: number } = { width: 0, height: 0 };
  /** refresh()（レーン数・分岐有無で高さが変わる）後も再配置するため、直近のanchorを保持する */
  private lastAnchor: ScreenRect | null = null;

  private readonly handleKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !this.root.hidden) this.opts.onRequestClose();
  };

  constructor(private readonly opts: EdgePopoverOptions) {
    this.root = el('div', {
      className: 'dr-edge-popover',
      attrs: { role: 'dialog', 'aria-label': 'エッジ操作' },
    });
    this.root.hidden = true;

    // stopPropagation必須（上記コメント参照）。stage側のpointerdown/wheelリスナへ
    // イベントが伝播する前に、ポップオーバー内で完結させる。
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());

    const header = el('div', { className: 'dr-edge-popover-header' });
    this.laneBarEl = el('div', { className: 'dr-edge-popover-lane-bar', attrs: { 'aria-hidden': 'true' } });
    this.titleEl = el('p', { className: 'dr-edge-popover-title', text: '' });
    const closeBtn = el('button', {
      className: 'dr-edge-popover-close-btn',
      text: '✕',
      attrs: { type: 'button', 'aria-label': '閉じる' },
    });
    closeBtn.addEventListener('click', () => this.opts.onRequestClose());
    header.append(this.laneBarEl, this.titleEl, closeBtn);

    this.bodyEl = el('div', { className: 'dr-edge-popover-body' });

    this.root.append(header, this.bodyEl);

    // Escで閉じる（NodePopoverと同じ規約）
    document.addEventListener('keydown', this.handleKeydown);
  }

  /** ポップオーバーを開く（新規エッジ選択時）。データ反映→位置計算の順で行う */
  show(data: EdgePopoverData, anchor: ScreenRect, stageSize: { width: number; height: number }): void {
    this.currentEdgeId = data.edgeId;
    this.lastStageSize = stageSize;
    this.lastAnchor = anchor;
    this.applyData(data);
    this.root.hidden = false;
    this.applyPosition(anchor, stageSize);
  }

  /**
   * 開いたまま状態だけ更新する（RouteConfig変更後のrebuildRouteに連動して呼ぶ）。別エッジなら無視。
   * レーン数・分岐有無で高さが変わりうるため、末尾で再配置も行う。
   */
  refresh(data: EdgePopoverData): void {
    if (this.currentEdgeId !== data.edgeId) return;
    this.applyData(data);
    if (this.lastAnchor) this.applyPosition(this.lastAnchor, this.lastStageSize);
  }

  /** ズーム/パン追従用の再配置のみ（NodePopoverと同じ挙動）。 */
  reposition(anchor: ScreenRect, stageSize?: { width: number; height: number }): void {
    if (stageSize) this.lastStageSize = stageSize;
    this.lastAnchor = anchor;
    if (this.root.hidden) return;
    this.applyPosition(anchor, this.lastStageSize);
  }

  hide(): void {
    this.currentEdgeId = null;
    this.lastAnchor = null;
    this.root.hidden = true;
  }

  isOpenFor(edgeId: string): boolean {
    return !this.root.hidden && this.currentEdgeId === edgeId;
  }

  /** 現在開いているエッジid（開いていなければnull）。main.tsのEsc/外側クリック処理が使う */
  openEdgeId(): string | null {
    return this.root.hidden ? null : this.currentEdgeId;
  }

  destroy(): void {
    document.removeEventListener('keydown', this.handleKeydown);
  }

  private applyData(data: EdgePopoverData): void {
    const primaryLabel = data.label || data.connectionText;
    this.titleEl.textContent = primaryLabel;
    this.laneBarEl.style.setProperty('--dr-lane-color', data.laneColor ?? 'var(--dr-accent)');

    const sections: HTMLElement[] = [this.renderSubheading(data)];
    // ラベル無しエッジはタイトルに既にconnectionText（"A → B"）が出ているため、
    // 同じ文言を接続行として重複表示しない（ラベルありエッジのみ接続行を出す）。
    if (data.label) sections.push(this.renderConnectionRow(data));
    sections.push(this.renderToggleSection(data), this.renderLaneSection(data), this.renderEndActionSection(data));
    if (data.branch) sections.push(this.renderBranchSection(data.edgeId, data.branch));
    sections.push(this.renderNavSection(data.nav));

    this.bodyEl.replaceChildren(...sections);
  }

  private renderConnectionRow(data: EdgePopoverData): HTMLElement {
    return el('p', { className: 'dr-edge-popover-connection', text: data.connectionText });
  }

  private renderSubheading(data: EdgePopoverData): HTMLElement {
    const statusText = data.excludedByNode ? '除外中(ノード除外)' : data.disabled ? '除外(通行禁止)' : '有効';
    const { index, total } = data.positionInLane;
    return el('p', {
      className: 'dr-edge-popover-subheading',
      text: `状態: ${statusText} · ${data.laneName} ${index + 1}/${total}番目`,
    });
  }

  private renderToggleSection(data: EdgePopoverData): HTMLElement {
    const primaryLabel = data.label || data.connectionText;
    const section = el('div', { className: 'dr-edge-popover-section' });
    const label = el('label', { className: 'dr-edge-popover-toggle-row' });
    const checkbox = el('input', {
      attrs: {
        type: 'checkbox',
        'aria-label': data.excludedByNode
          ? `${primaryLabel}はノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）`
          : `${primaryLabel}の通行を許可する`,
      },
    });
    checkbox.checked = !data.disabled;
    checkbox.disabled = data.excludedByNode;
    checkbox.addEventListener('change', () => {
      this.opts.onToggleDisabled(data.edgeId, !checkbox.checked);
    });
    label.append(checkbox, document.createTextNode(' このエッジを通す'));
    section.append(label);

    if (data.excludedByNode) {
      section.append(
        el('p', {
          className: 'dr-edge-popover-hint',
          text: 'ノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）',
        }),
      );
      if (data.excludedNodeId) {
        const nodeId = data.excludedNodeId;
        const openNodeBtn = el('button', {
          className: 'dr-edge-popover-link-btn',
          text: `〔${data.excludedNodeName ?? 'ノード'}を開く〕`,
          attrs: { type: 'button', 'aria-label': `${data.excludedNodeName ?? 'ノード'}を選択して開く` },
        });
        openNodeBtn.addEventListener('click', () => this.opts.onOpenNode(nodeId));
        section.append(openNodeBtn);
      }
    }

    return section;
  }

  private renderLaneSection(data: EdgePopoverData): HTMLElement {
    const section = el('div', { className: 'dr-edge-popover-section' });
    section.append(el('h3', { className: 'dr-edge-popover-section-heading', text: 'レーン' }));

    const chipRow = el('div', { className: 'dr-edge-popover-chip-row' });
    for (const lane of data.lanes) {
      const isCurrent = lane.id === data.laneId;
      const chip = el('button', {
        className: `dr-lane-chip${isCurrent ? ' dr-lane-chip-current' : ''}`,
        attrs: {
          type: 'button',
          'aria-pressed': String(isCurrent),
          'aria-label': isCurrent ? `${lane.name}（現在の所属レーン）` : `${lane.name}へ移動する`,
        },
      });
      chip.style.setProperty('--dr-lane-color', lane.color);
      const dot = el('span', { className: 'dr-lane-chip-dot', attrs: { 'aria-hidden': 'true' } });
      chip.append(dot, document.createTextNode(lane.name));
      if (isCurrent) {
        chip.disabled = true;
      } else {
        chip.addEventListener('click', () => this.opts.onMoveToLane(data.edgeId, lane.id));
      }
      chipRow.append(chip);
    }
    const addLaneChip = el('button', {
      className: 'dr-lane-chip dr-lane-chip-add',
      text: '＋新規レーン',
      attrs: { type: 'button', 'aria-label': '新しいレーンを追加してこのエッジを移す' },
    });
    addLaneChip.addEventListener('click', () => this.opts.onAddLaneWithEdge(data.edgeId));
    chipRow.append(addLaneChip);
    section.append(chipRow);

    const { index, total } = data.positionInLane;
    const stepper = el('div', {
      className: 'dr-order-stepper',
      attrs: { role: 'group', 'aria-label': `${data.laneName}内の順番` },
    });
    const stepLabel = el('span', { className: 'dr-order-stepper-label', text: '順番' });
    const prevBtn = el('button', {
      className: 'dr-order-stepper-btn',
      text: '◀',
      attrs: { type: 'button', 'aria-label': '1つ前へ移動する' },
    });
    prevBtn.disabled = index <= 0;
    prevBtn.addEventListener('click', () => this.opts.onReorder(data.edgeId, -1));
    const valueEl = el('span', { className: 'dr-order-stepper-value', text: `${index + 1} / ${total}` });
    const nextBtn = el('button', {
      className: 'dr-order-stepper-btn',
      text: '▶',
      attrs: { type: 'button', 'aria-label': '1つ後ろへ移動する' },
    });
    nextBtn.disabled = index >= total - 1;
    nextBtn.addEventListener('click', () => this.opts.onReorder(data.edgeId, 1));
    stepper.append(stepLabel, prevBtn, valueEl, nextBtn);
    section.append(stepper);

    section.append(this.renderParallelToggle(data));

    return section;
  }

  /**
   * 並走トグル（round）。直前に走行対象エッジが存在しない（partnerLabel===null。レーン内の
   * 見た目上の先頭とは限らず、直前がdisabled/only等で走行対象から外れている場合も含む）ときは
   * チェックボックスをdisabledにしてヒントを添える。
   */
  private renderParallelToggle(data: EdgePopoverData): HTMLElement {
    const wrapper = el('div', { className: 'dr-edge-popover-parallel' });
    const disabledByPosition = data.parallel.partnerLabel == null;
    const partnerLabel = data.parallel.partnerLabel;

    const label = el('label', { className: 'dr-edge-popover-toggle-row' });
    const checkbox = el('input', {
      attrs: {
        type: 'checkbox',
        'aria-label': disabledByPosition
          ? '直前に並走できるエッジがないため設定できません'
          : `〈${partnerLabel}〉と並走させる（少し遅れて一緒に出発する）`,
      },
    });
    checkbox.checked = data.parallel.enabled;
    checkbox.disabled = disabledByPosition;
    checkbox.addEventListener('change', () => {
      this.opts.onSetParallel(data.edgeId, checkbox.checked);
    });
    const labelText = disabledByPosition
      ? '並走させる（少し遅れて一緒に出発）'
      : `〈${partnerLabel}〉と並走させる（少し遅れて一緒に出発）`;
    label.append(checkbox, document.createTextNode(` ${labelText}`));
    wrapper.append(label);

    if (disabledByPosition) {
      wrapper.append(
        el('p', {
          className: 'dr-edge-popover-hint',
          text: '直前に並走できるエッジがないため設定できません（並走は直前の走行対象エッジと少し遅れて一緒に出発する機能です）。',
        }),
      );
    }

    return wrapper;
  }

  private renderEndActionSection(data: EdgePopoverData): HTMLElement {
    const section = el('div', { className: 'dr-edge-popover-section' });
    section.append(el('h3', { className: 'dr-edge-popover-section-heading', text: 'アクション' }));
    const primaryLabel = data.label || data.connectionText;
    // round16: `<select>`からアイコン選択式（createEndActionPicker）へ変更。
    // 選択中のタイルはaria-pressed=trueかつ強調枠でハイライトされる。
    const picker = createEndActionPicker(`${primaryLabel}のアクション`, data.endAction, (action) => {
      this.opts.onSetEndAction(data.edgeId, action);
    });
    section.append(picker);
    return section;
  }

  private renderBranchSection(edgeId: string, branch: EdgePopoverBranchData): HTMLElement {
    const section = el('div', { className: 'dr-edge-popover-section dr-edge-popover-branch' });
    section.append(
      el('h3', {
        className: 'dr-edge-popover-section-heading',
        text: `分岐〈${branch.sourceNodeName}〉 現在: ${branch.modeLabel}`,
      }),
    );

    const label = el('label', { className: 'dr-edge-popover-toggle-row' });
    const checkbox = el('input', {
      attrs: {
        type: 'checkbox',
        'aria-label': `${branch.sourceNodeName}の分岐でこの枝だけ流す（他の枝は停止します）`,
      },
    });
    checkbox.checked = branch.onlyThis;
    checkbox.addEventListener('change', () => {
      this.opts.onSetBranchOnly(branch.sourceNodeId, edgeId, checkbox.checked);
    });
    label.append(checkbox, document.createTextNode(' この枝だけ流す(他の枝は停止)'));
    section.append(label);

    if (branch.blockedByOther) {
      section.append(
        el('p', {
          className: 'dr-edge-popover-hint',
          text: '別の枝が「だけ流す」設定中のため、この枝は現在停止しています。',
        }),
      );
    }

    const sourceNodeId = branch.sourceNodeId;
    const openSourceBtn = el('button', {
      className: 'dr-edge-popover-link-btn',
      text: '〔分岐元ノードを開く〕',
      attrs: { type: 'button', 'aria-label': `分岐元の${branch.sourceNodeName}を選択して開く` },
    });
    openSourceBtn.addEventListener('click', () => this.opts.onOpenNode(sourceNodeId));
    section.append(openSourceBtn);

    return section;
  }

  private renderNavSection(nav: { prevEdgeId: string | null; nextEdgeId: string | null }): HTMLElement {
    const section = el('div', { className: 'dr-edge-popover-nav' });
    const prevBtn = el('button', {
      className: 'dr-edge-popover-nav-btn',
      text: '◀ 前のエッジ',
      attrs: { type: 'button', 'aria-label': '前のエッジを選択する' },
    });
    prevBtn.disabled = nav.prevEdgeId == null;
    if (nav.prevEdgeId) {
      const id = nav.prevEdgeId;
      prevBtn.addEventListener('click', () => this.opts.onSelectEdge(id));
    }
    const nextBtn = el('button', {
      className: 'dr-edge-popover-nav-btn',
      text: '次のエッジ ▶',
      attrs: { type: 'button', 'aria-label': '次のエッジを選択する' },
    });
    nextBtn.disabled = nav.nextEdgeId == null;
    if (nav.nextEdgeId) {
      const id = nav.nextEdgeId;
      nextBtn.addEventListener('click', () => this.opts.onSelectEdge(id));
    }
    section.append(prevBtn, nextBtn);
    return section;
  }

  /**
   * 配置: NodePopoverと同じくsrc/core/popoverPlacement.tsのplacePopover()へ委譲する。
   * anchorはエッジ最近傍点（弧長アンカー）をmodelToScreenした縮退矩形（width/height 0）。
   */
  private applyPosition(anchor: ScreenRect, stageSize: { width: number; height: number }): void {
    const size = { width: this.root.offsetWidth, height: this.root.offsetHeight };
    const { left, top } = placePopover(anchor, size, stageSize, POSITION_MARGIN_PX);

    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
  }
}
