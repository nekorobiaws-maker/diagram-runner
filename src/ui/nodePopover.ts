// キャンバス上のノード直接操作ポップオーバー（round4 機能A→round5で分岐4モードのラジオ化→
// round5補足でノード⇔レーン連動の接続レーン編集ブロックを追加→round7でトラフィック制御盤へ役割替え）。
// CharPicker/RoutePanelと同じ「クラス化UI部品」の流儀（innerHTML禁止・el()使用）。
// .dr-stage直下にposition:absoluteで配置し、選択中ノードの近傍に追従表示する。
//
// round7: 「経路から除外」トグル・接続レーン編集ブロック（キャラ/速度/トラフィック数）は撤去し、
// 代わりに「このノードに出入りするトラフィック（接続エッジ）の制御盤」として、AWSセキュリティ
// グループのルール表と同じ語彙（インバウンド/アウトバウンド）で、エッジごとの有効/無効・
// 終了アクションを編集できるようにする（レーン編集はサイドバー専任へ戻す。本クラス自体は
// RouteConfigに一切触れない。変更は既存のレーン設定アクションへの配線のみで、状態の
// 二重管理はしない）。分岐4モードのラジオ群（分岐ノードのみ表示）は従来どおり維持する。
//
// リスク対応（round4計画書の注意事項）: pointerdown/wheelは必ずstopPropagationする。
// .dr-stage自身がドラッグパン(pointerdown)・ホイールズーム(wheel)のリスナを持つため、
// 怠るとポップオーバー内のトグル操作がパン開始・ズーム誤爆を引き起こす。
//
// round5補足: 接続レーン数の増減でポップオーバーの高さが変わるため、show()/reposition()で
// 受けたanchorをlastAnchorに保持し、refresh()の末尾でも再配置する（stage外へはみ出さない）。
// round7でもトラフィック本数の増減で同じ課題があるため、この機構をそのまま流用する。
// 本体は縦スクロール＋sticky headerでstage内に収める（applyData()のたびに全体
// replaceChildren()する既存の流儀のため、ブロック単位の開閉状態は持たない）。

import { el } from './dom.ts';
import type { BranchMode, EdgeEndAction } from '../core/types.ts';
import { createEndActionSelect } from './laneControls.ts';
import { placePopover, type ScreenRect } from '../core/popoverPlacement.ts';

/**
 * ノード矩形のスクリーン座標（stage内px。screenToModelの逆でmodelToScreenして得る）。
 * round10で実体をsrc/core/popoverPlacement.tsへ移設し、既存のimport元
 * （main.tsの`import { ..., type ScreenRect } from './ui/nodePopover.ts'`等）を
 * 壊さないようここで型を再exportする。
 */
export type { ScreenRect };

/** 「〈X〉だけ流す」の動的選択肢（round5）。真実源はmain.tsのbranchOptionLabel() */
export interface NodePopoverBranchOption {
  edgeId: string;
  label: string;
}

/**
 * トラフィック行（round7）＝このノードに接続する1本のエッジ。
 * 真実源はmain.tsのbuildNodePopoverTrafficRows。inbound/outboundへの分類も呼び出し側が行う
 * （edge.targetId===nodeIdならinbound。自己ループも自然にinboundへ入り、
 * 「終了アクションはこのノードで再生される」という意味論と一致する）。
 */
export interface NodePopoverTrafficRow {
  edgeId: string;
  /** edge.label（空文字可）。空ならconnectionTextを主ラベルとして使う */
  label: string;
  /** 相手ノードの表示名（main.ts解決済み。終了アクションのaria-labelで使う） */
  peerName: string;
  /** 「A → B」（副次行。サイドバーのエッジ行と同一書式） */
  connectionText: string;
  /** レーン色（LANE_COLORS解決済み）。どのレーンにも属さない接続エッジはnull */
  laneColor: string | null;
  disabled: boolean;
  /** ノード除外（excludedNodeIds）由来の実効通行禁止か。trueの間はcheckboxを無効化する */
  excludedByNode: boolean;
  endAction: EdgeEndAction | null;
}

export interface NodePopoverData {
  nodeId: string;
  nodeName: string;
  /** グラフ出次数>=2（findBranchPoints由来）。falseなら分岐モード行自体を表示しない */
  isBranchPoint: boolean;
  /** 現在の分岐モード（round5）。キー無しは呼び出し側が'sequential'解決済みで渡す */
  branchMode: BranchMode;
  /** 「〈X〉だけ流す」の動的選択肢（枝数分。round5） */
  branchOptions: readonly NodePopoverBranchOption[];
  /** いずれかのレーンのcandidateEdgesに同一sourceの枝が2本以上（computeEffectiveBranchNodes由来） */
  branchEffective: boolean;
  /** round7: このノードへ入ってくるトラフィック（edge.targetId===nodeId。並びはサイドバーと同順） */
  inbound: readonly NodePopoverTrafficRow[];
  /** round7: このノードから出ていくトラフィック（edge.sourceId===nodeId） */
  outbound: readonly NodePopoverTrafficRow[];
}

export interface NodePopoverOptions {
  /** round5: onToggleAlternatingを置換。sequential/alternate/simultaneous/{only:edgeId}を渡す */
  onSetBranchMode(nodeId: string, mode: BranchMode): void;
  /** round7: トラフィック行の有効/無効トグル。既存のsetEdgeDisabledへそのまま委譲する */
  onToggleEdge(edgeId: string, disabled: boolean): void;
  /** round7: トラフィック行の終了アクション変更。null = 'なし'（終了アクション解除） */
  onSetEndAction(edgeId: string, action: EdgeEndAction | null): void;
  /** round7: トラフィック行ホバー時のキャンバス上ハイライト連動（RoutePanelOptionsと同じ役割） */
  onHoverEdge(edgeId: string | null): void;
  /**
   * round10: トラフィック行の「詳細」ミニリンク。押すとそのエッジのEdgePopoverへジャンプする
   * （main.tsのselectEdgeへ委譲。ノード選択とエッジ選択は相互排他のため、このノードの
   * ポップオーバーは自動的に閉じる）。
   */
  onSelectEdge(edgeId: string): void;
  onRequestClose(): void;
}

const POSITION_MARGIN_PX = 8;

/** ラジオのvalue文字列⇔BranchModeの相互変換（'only'はedgeIdをエンコードする） */
const ONLY_PREFIX = 'only:';
function branchModeToRadioValue(mode: BranchMode): string {
  if (typeof mode === 'object' && mode !== null) return `${ONLY_PREFIX}${mode.only}`;
  return mode;
}
function radioValueToBranchMode(value: string): BranchMode {
  if (value.startsWith(ONLY_PREFIX)) return { only: value.slice(ONLY_PREFIX.length) };
  return value as BranchMode;
}
function branchModeEquals(a: BranchMode, b: BranchMode): boolean {
  return branchModeToRadioValue(a) === branchModeToRadioValue(b);
}

export class NodePopover {
  readonly root: HTMLDivElement;

  private readonly headerEl: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly branchRow: HTMLDivElement;
  private readonly branchRadioGroup: HTMLDivElement;
  private readonly hintEl: HTMLParagraphElement;
  private readonly trafficSection: HTMLDivElement;

  private currentNodeId: string | null = null;
  private lastStageSize: { width: number; height: number } = { width: 0, height: 0 };
  /** round5補足: refresh()（トラフィック本数増減で高さが変わる）後も再配置するため、直近のanchorを保持する */
  private lastAnchor: ScreenRect | null = null;

  private readonly handleKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !this.root.hidden) this.opts.onRequestClose();
  };

  constructor(private readonly opts: NodePopoverOptions) {
    this.root = el('div', {
      className: 'dr-node-popover',
      attrs: { role: 'dialog', 'aria-label': 'ノード操作' },
    });
    this.root.hidden = true;

    // stopPropagation必須（上記コメント参照）。stage側のpointerdown/wheelリスナへ
    // イベントが伝播する前に、ポップオーバー内で完結させる。
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());

    this.headerEl = el('div', { className: 'dr-node-popover-header' });
    this.titleEl = el('p', { className: 'dr-node-popover-title', text: '' });
    const closeBtn = el('button', {
      className: 'dr-node-popover-close-btn',
      text: '✕',
      attrs: { type: 'button', 'aria-label': '閉じる' },
    });
    closeBtn.addEventListener('click', () => this.opts.onRequestClose());
    this.headerEl.append(this.titleEl, closeBtn);

    this.branchRow = el('div', { className: 'dr-node-popover-branch' });
    const branchHeading = el('p', { className: 'dr-node-popover-branch-heading', text: '分岐の流し方' });
    this.branchRadioGroup = el('div', {
      className: 'dr-node-popover-branch-group dr-branch-group',
      attrs: { role: 'radiogroup', 'aria-label': '分岐の流し方' },
    });
    this.hintEl = el('p', {
      className: 'dr-node-popover-hint',
      text: '枝が同一レーンに2本以上無いため、現在は効果がありません。',
    });
    this.branchRow.append(branchHeading, this.branchRadioGroup, this.hintEl);

    this.trafficSection = el('div', { className: 'dr-popover-traffic' });

    const body = el('div', { className: 'dr-node-popover-body' });
    body.append(this.branchRow, this.trafficSection);

    this.root.append(this.headerEl, body);

    // Escで閉じる（round4計画: 「閉じる契機: 外側クリック・Esc・パン昇格はしない」）
    document.addEventListener('keydown', this.handleKeydown);
  }

  /** ポップオーバーを開く（新規ノード選択時）。データ反映→位置計算の順で行う */
  show(data: NodePopoverData, anchor: ScreenRect, stageSize: { width: number; height: number }): void {
    this.currentNodeId = data.nodeId;
    this.lastStageSize = stageSize;
    this.lastAnchor = anchor;
    this.applyData(data);
    this.root.hidden = false;
    this.applyPosition(anchor, stageSize);
  }

  /**
   * 開いたまま状態だけ更新する（RouteConfig変更後のrebuildRouteに連動して呼ぶ）。別ノードなら無視。
   * round5補足: トラフィック行数（≒高さ）が変わりうるため、末尾で再配置も行う。
   */
  refresh(data: NodePopoverData): void {
    if (this.currentNodeId !== data.nodeId) return;
    this.applyData(data);
    if (this.lastAnchor) this.applyPosition(this.lastAnchor, this.lastStageSize);
  }

  /**
   * ズーム/パン追従用の再配置。stageSizeを省略した場合は直近show()/reposition()時の値を再利用する
   * （main.tsのapplyViewStateは頻繁に呼ばれるため、stage自体のサイズが変わらない限りstageSizeの
   * 再取得は不要という判断。stage自体のリサイズはResizeObserver経由で別途stageSize込みで
   * 呼び直される想定）。
   */
  reposition(anchor: ScreenRect, stageSize?: { width: number; height: number }): void {
    if (stageSize) this.lastStageSize = stageSize;
    this.lastAnchor = anchor;
    if (this.root.hidden) return;
    this.applyPosition(anchor, this.lastStageSize);
  }

  hide(): void {
    this.currentNodeId = null;
    this.lastAnchor = null;
    this.root.hidden = true;
  }

  isOpenFor(nodeId: string): boolean {
    return !this.root.hidden && this.currentNodeId === nodeId;
  }

  /** 現在開いているノードid（開いていなければnull）。main.tsのEsc/外側クリック処理が使う */
  openNodeId(): string | null {
    return this.root.hidden ? null : this.currentNodeId;
  }

  /** documentへのkeydownリスナを解除する（現状のライフサイクルでは呼ばれないが将来の後始末用に用意） */
  destroy(): void {
    document.removeEventListener('keydown', this.handleKeydown);
  }

  private applyData(data: NodePopoverData): void {
    this.titleEl.textContent = data.nodeName;

    this.branchRow.hidden = !data.isBranchPoint;
    if (data.isBranchPoint) {
      this.renderBranchOptions(data);
      this.hintEl.hidden = data.branchEffective;
    }

    this.renderTraffic(data);
  }

  /** round5: 4+k個の分岐モードラジオを再生成する（branchOptionsが可変長のため） */
  private renderBranchOptions(data: NodePopoverData): void {
    this.branchRadioGroup.replaceChildren();
    const name = `dr-popover-branch-${data.nodeId}`;
    const options: { mode: BranchMode; label: string }[] = [
      { mode: 'sequential', label: '順番に流す' },
      { mode: 'alternate', label: '交互に流す' },
      { mode: 'simultaneous', label: '同時に流す' },
      ...data.branchOptions.map((opt) => ({ mode: { only: opt.edgeId } as BranchMode, label: opt.label })),
    ];

    for (const opt of options) {
      const label = el('label', { className: 'dr-node-popover-radio-row dr-branch-option' });
      const input = el('input', {
        attrs: {
          type: 'radio',
          name,
          value: branchModeToRadioValue(opt.mode),
          'aria-label': `${data.nodeName}を${opt.label}にする`,
        },
      });
      input.checked = branchModeEquals(data.branchMode, opt.mode);
      input.addEventListener('change', () => {
        if (!input.checked || !this.currentNodeId) return;
        this.opts.onSetBranchMode(this.currentNodeId, radioValueToBranchMode(input.value));
      });
      label.append(input, document.createTextNode(` ${opt.label}`));
      this.branchRadioGroup.append(label);
    }
  }

  /**
   * round7: このノードに出入りするトラフィック（接続エッジ）をインバウンド/アウトバウンドの
   * 2セクションに分けて再生成する（AWSセキュリティグループのルール表と同じ語彙・構造）。
   * 空の方向は見出しごと非表示にする（クリック可能ノードは接続エッジ>=1保証があるため、
   * 両方空になることは起きない）。applyData()のたびにreplaceChildren()する（RoutePanelと同じ流儀）。
   */
  private renderTraffic(data: NodePopoverData): void {
    this.trafficSection.replaceChildren();
    if (data.inbound.length > 0) {
      this.trafficSection.append(
        this.renderTrafficGroup('インバウンド', '終了アクションはこのノードで再生されます', data.inbound, 'inbound'),
      );
    }
    if (data.outbound.length > 0) {
      this.trafficSection.append(
        this.renderTrafficGroup('アウトバウンド', '終了アクションは接続先のノードで再生されます', data.outbound, 'outbound'),
      );
    }
  }

  private renderTrafficGroup(
    heading: string,
    hint: string,
    rows: readonly NodePopoverTrafficRow[],
    kind: 'inbound' | 'outbound',
  ): HTMLDivElement {
    const group = el('div', { className: 'dr-popover-traffic-group' });
    group.append(
      el('h3', { className: 'dr-popover-traffic-heading', text: `${heading} (${rows.length})` }),
      el('p', { className: 'dr-popover-traffic-hint', text: hint }),
    );
    for (const row of rows) group.append(this.renderTrafficRow(row, kind));
    return group;
  }

  private renderTrafficRow(row: NodePopoverTrafficRow, kind: 'inbound' | 'outbound'): HTMLDivElement {
    const primaryLabel = row.label || row.connectionText;

    const rowEl = el('div', { className: 'dr-popover-traffic-row', attrs: { 'data-edge-id': row.edgeId } });

    const mainRow = el('div', { className: 'dr-popover-traffic-row-main' });
    const dot = el('span', { className: 'dr-popover-traffic-dot', attrs: { 'aria-hidden': 'true' } });
    if (row.laneColor) dot.style.setProperty('--dr-lane-color', row.laneColor);
    else dot.classList.add('dr-popover-traffic-dot-none');
    const labelEl = el('span', { className: 'dr-popover-traffic-label', text: primaryLabel });

    const checkboxLabel = el('label', { className: 'dr-route-edge-checkbox-label' });
    const checkbox = el('input', {
      attrs: {
        type: 'checkbox',
        'aria-label': row.excludedByNode
          ? `${primaryLabel}はノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）`
          : `${primaryLabel}の通行を許可する`,
      },
    });
    checkbox.checked = !row.disabled;
    checkbox.disabled = row.excludedByNode;
    if (row.excludedByNode) {
      checkboxLabel.title = 'ノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）';
    }
    checkbox.addEventListener('change', () => {
      // routePanel.tsと同様、rebuildRouteによる行DOM破棄前にホバー状態を確定させる
      this.opts.onHoverEdge(null);
      this.opts.onToggleEdge(row.edgeId, !checkbox.checked);
    });
    const stateText = el('span', {
      className: row.disabled ? 'dr-route-edge-state-off' : 'dr-route-edge-state-on',
      text: row.disabled ? '○ 除外' : '● 有効',
    });
    checkboxLabel.append(checkbox, stateText);

    mainRow.append(dot, labelEl, checkboxLabel);

    const subRow = el('div', { className: 'dr-popover-traffic-row-sub' });
    if (row.label) {
      subRow.append(el('span', { className: 'dr-popover-traffic-connection', text: row.connectionText }));
    }
    const actionLabel = el('span', { className: 'dr-route-edge-actions-label', text: '終了アクション:' });
    const actionAriaSuffix = kind === 'inbound' ? 'このノードで再生' : `${row.peerName}側で再生`;
    const actionSelect = createEndActionSelect(
      `${primaryLabel}の終了アクション（${actionAriaSuffix}）`,
      row.endAction,
      (action) => {
        this.opts.onHoverEdge(null);
        this.opts.onSetEndAction(row.edgeId, action);
      },
    );
    subRow.append(actionLabel, actionSelect);

    // round10: このエッジのEdgePopoverへジャンプする「詳細」ミニリンク
    // （統合設計書§2.2: 「NodePopoverのトラフィック行に「詳細」ミニリンク追加」）。
    const detailBtn = el('button', {
      className: 'dr-popover-traffic-detail-link',
      text: '詳細',
      attrs: { type: 'button', 'aria-label': `${primaryLabel}の詳細を開く` },
    });
    detailBtn.addEventListener('click', () => this.opts.onSelectEdge(row.edgeId));
    subRow.append(detailBtn);

    rowEl.append(mainRow, subRow);

    rowEl.addEventListener('pointerenter', () => this.opts.onHoverEdge(row.edgeId));
    rowEl.addEventListener('pointerleave', () => this.opts.onHoverEdge(null));
    rowEl.addEventListener('focusin', () => this.opts.onHoverEdge(row.edgeId));
    rowEl.addEventListener('focusout', () => this.opts.onHoverEdge(null));

    return rowEl;
  }

  /**
   * 配置: ノード矩形（screen座標）の右横8pxを基本、右にはみ出すなら左側へフリップ、
   * 上下はstage内8pxマージンへクランプする（round4計画§2⑤）。
   * round10: 計算本体はsrc/core/popoverPlacement.tsのplacePopover()へ挙動不変で委譲し、
   * ここではDOM実測サイズの取得とstyle反映のみを行う。
   */
  private applyPosition(anchor: ScreenRect, stageSize: { width: number; height: number }): void {
    const size = { width: this.root.offsetWidth, height: this.root.offsetHeight };
    const { left, top } = placePopover(anchor, size, stageSize, POSITION_MARGIN_PX);

    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
  }
}
