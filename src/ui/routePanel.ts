// 経路編集サイドバー（round2 機能A→round3 全面改訂→round4 全面改訂→round5 AWSコンソール風デザイン→
// round10 全面刷新: 統合設計書§2.3）。
// CharPicker/ExportDialogと同じ「クラス化UI部品」の流儀（innerHTML禁止・el()使用）。
// round3: デフォルト表示＋内蔵シェブロンでの折りたたみ、レーン（複数コース）のCRUD、
// エッジのD&D（レーン内並べ替え・レーン間移動）、レーン別キャラ選択を提供する。
// round4: 分岐スイッチ・各レーンを個別開閉のアコーディオンに改訂し、レーンごとに
// キャラ/速度/トラフィック数を設定できる設定行を追加。除外ノードセクション（キャンバス上の
// ノード除外操作の一覧＋復帰）を新設。ノード選択に応じたサイドバー項目のハイライト＋
// スクロール（highlightNode）を追加。RoutePanel自体はドラッグ中の一時状態・開閉状態・
// 直近のdataのみ持ち、実際のRouteConfig更新はmain.ts側のコールバック群（onMoveEdge等）が行う。
// round5: エッジ行をカードデザインへ刷新、レーン設定行のキャラ選択をアイコンタイル化
// （ui/charTile.ts・ui/laneControls.ts委譲）、ノード選択⇔レーン連動（highlightNode拡張・
// data-lane-section属性）を追加。
//
// round10: 役割を「編集盤」→「ルートの目次＋一括操作」へ刷新する（統合設計書§2.0/§2.3）。
// エッジ単位の直接編集（通行トグル・終了アクション・レーン割当・順序・分岐選択）は
// キャンバス上のEdgePopover（src/ui/edgePopover.ts）専任へ移し、本パネルは:
//   1. ヘッダ（固定）: 従来どおり
//   2. サマリー行（固定・新設）: 有効N/M本・レーン数・分岐数＋無経路警告の昇格
//   3. スクロール領域: 除外ノード（チップ化）・レーンカード群
//      （エッジ行を約30pxの1行へ圧縮。終了アクションは設定時のみ略記チップ表示）
// という3段構成に再編する（round13: 既定キャラピッカー(CharPicker)の受け皿だったフッタ
// extraSectionはヘッダへ移設したため廃止。main.ts側はcanvasCardHeader.insertBefore経由で
// charPicker.rootを直接ヘッダへ設置する）。行クリックでキャンバス上の該当エッジ/ノードを
// 選択する逆方向ナビ（onSelectEdge/onSelectNode）を新設し、終了アクション編集用の
// onSetEndActionは廃止した（編集はEdgePopover専任）。D&D並べ替え・キーボード↑↓移動・
// 全再生成流儀（update()毎にreplaceChildren()）・highlightNodeは既存挙動のまま温存する。
// round13: 分岐スイッチセクション（旧「3. スクロール領域」の1行select群）を全廃し、
// 分岐点の編集はキャンバス上のNodePopover「分岐の流し方」ラジオへ一本化した（見る＝キャンバス
// 常時バッジ、編集する＝NodePopover。統合実装指示書§Phase 2）。サマリー行の「分岐N」表示のみ残す。

import { LANE_COLORS } from '../core/constants.ts';
import { lanesTouchingNode } from '../core/lanes.ts';
import type { EdgeEndAction, EdgePath, LaneDef } from '../core/types.ts';
import type { CharacterManifestEntry } from '../render/characterManifest.ts';
import { CharTileList } from './charTile.ts';
import { createLaneSpeedSelect, createTrafficStepper, END_ACTION_ABBREVIATIONS } from './laneControls.ts';
import { el } from './dom.ts';

export interface RoutePanelRow {
  edge: EdgePath;
  /** レーン内連番。disabled等でnumberingに無ければnull（バッジは'-'表示） */
  number: number | null;
  /** 手動で通行禁止にしたか（disabledEdgeIds由来）。ノード除外由来の禁止はexcludedByNodeで区別する */
  disabled: boolean;
  endAction: EdgeEndAction | null;
  /** round4: ノード除外（excludedNodeIds）由来の実効通行禁止か。trueの間はcheckboxを無効化する */
  excludedByNode: boolean;
  /** round5: 上流ノードの'{ only: edgeId }'選択で非選択枝・その専属下流になり走行対象外か */
  blockedByBranch: boolean;
  /**
   * round: 実効並走グループのメンバーか（真実源はmain.tsのcomputeParallelGroups結果であり、
   * RouteConfig.parallelEdgeIdsの生フラグそのままではない。並べ替え等でスロットリーダー化した
   * フラグ付きエッジはfalseになる）。numberがnullの行では意味を持たない（バッジ側で無視）。
   */
  parallel: boolean;
}

export interface RoutePanelLaneData {
  def: LaneDef;
  /** 0始まりのレーン序数（LANE_COLORS・番号表記「序数-番号」に使う） */
  laneIndex: number;
  rows: RoutePanelRow[];
  /**
   * round14: レーンの実効トラフィック数（LaneRuntime.effectiveActorCountそのまま）。
   * def.actorCount===nullで「（既定）」追従表示中でも実数がここに入る。
   */
  effectiveActorCount: number;
}

/**
 * round10: サマリー行の集計値（統合設計書§2.3）。「有効N本」はdisabledEdgeIds＋
 * ノード除外実効無効の両方を引いた実効数（lanes.tsのedgeTouchesExcludedNode判定と一致。
 * 分岐{only}による停止は含めない）。main.tsのbuildRoutePanelData()が算出する。
 */
export interface RoutePanelSummary {
  /** 全レーンの行数合計（表示上の分母M） */
  totalEdges: number;
  /** 手動除外・ノード除外のいずれにも該当しない行数（表示上の分子N） */
  activeEdges: number;
  laneCount: number;
  branchCount: number;
}

export interface RoutePanelOptions {
  onToggleEdge(edgeId: string, disabled: boolean): void;
  onMoveEdge(edgeId: string, targetLaneId: string, targetIndex: number): void;
  onAddLane(): void;
  onRemoveLane(laneId: string): void;
  onRenameLane(laneId: string, name: string): void;
  /** null = レーンの既定キャラ設定を解除（グローバル既定キャラに追従） */
  onSelectLaneCharacter(laneId: string, characterId: string | null): void;
  onReset(): void;
  onHoverEdge(edgeId: string | null): void;
  /** round4 機能A: ノードの経路除外トグル（サイドバー側の「復帰」ボタンから呼ぶ） */
  onToggleNodeExcluded(nodeId: string, excluded: boolean): void;
  /** round4: レーン速度の設定 */
  onSetLaneSpeed(laneId: string, speed: number): void;
  /** round4: レーン別トラフィック数の設定。round14: null=上書き解除（ヘッダの全体既定値に追従） */
  onSetLaneActorCount(laneId: string, count: number | null): void;
  /** round10: エッジ行クリックでキャンバス上の該当エッジを選択する（EdgePopoverが開く） */
  onSelectEdge(edgeId: string): void;
  /** round10: 除外ノードチップ本体・分岐名クリックでキャンバス上の該当ノードを選択する */
  onSelectNode(nodeId: string): void;
}

export interface RoutePanelData {
  lanes: readonly RoutePanelLaneData[];
  /** キャラ選択肢（プリセット＋アップロード済み）。window.__dr.characters相当 */
  characters: readonly CharacterManifestEntry[];
  nodeLabels: ReadonlyMap<string, string>;
  /** round4 機能A: 現在経路から除外されているノードid集合 */
  excludedNodeIds: ReadonlySet<string>;
  /** round10: サマリー行の集計値（新設） */
  summary: RoutePanelSummary;
}

/** ノード表示名（ラベル空・不明の場合はidの先頭8文字にフォールバック） */
function nodeDisplayName(nodeId: string | null, nodeLabels: ReadonlyMap<string, string>): string {
  if (!nodeId) return '(不明)';
  const label = nodeLabels.get(nodeId);
  if (label) return label;
  return nodeId.length > 8 ? `${nodeId.slice(0, 8)}…` : nodeId;
}

/** バッジ背景色に対する文字色（AWSオレンジのみ濃色文字、他レーン色は白文字でコントラスト確保） */
function badgeTextColor(bgColor: string): string {
  return bgColor.toUpperCase() === '#FF9900' ? '#16191f' : '#ffffff';
}

export class RoutePanel {
  readonly root: HTMLElement;

  private readonly toggleBtn: HTMLButtonElement;
  private readonly toggleArrow: HTMLSpanElement;
  private readonly summarySection: HTMLDivElement;
  private readonly summaryStatsEl: HTMLParagraphElement;
  private readonly summaryWarningEl: HTMLParagraphElement;
  private readonly content: HTMLDivElement;
  private readonly excludedSection: HTMLDivElement;
  private readonly lanesSection: HTMLDivElement;
  private collapsed = false;
  /** D&D中に一時保持するドラッグ元edgeId（ドロップindex計算でその行を除外するために使う） */
  private draggingEdgeId: string | null = null;
  private dropIndicator: HTMLDivElement | null = null;

  /**
   * round4: アコーディオン開閉状態（キー='excluded'|laneId）。update()を跨いで維持する。
   * round13: 分岐スイッチセクション廃止に伴い既定キー'branches'は廃止した。除外セクションは
   * トグルが開いている時だけitem（チップ）を描画するため、既定を閉にするとノード除外直後に
   * 「除外ノード(N)」の見出しだけ出て中身が空に見えるバグになる（既定開でその不整合を防ぐ）。
   */
  private readonly openSections = new Set<string>(['excluded']);
  /** 一度でも描画したセクションid（レーンの「新規は開で追加」の既定判定に使う） */
  private readonly seenSectionIds = new Set<string>(['excluded']);
  /** 直近のupdate()データ（highlightNode/highlightEdge/toggleSectionでの内部再描画に使う） */
  private lastData: RoutePanelData | null = null;
  /** round4: ノード選択に連動したサイドバーハイライト対象（キャンバスのノードクリックから設定される） */
  private highlightedNodeId: string | null = null;
  /** round10: エッジ選択に連動したサイドバーハイライト対象（キャンバスのエッジクリック/前後ナビから設定される） */
  private highlightedEdgeId: string | null = null;
  /**
   * レビュー指摘: キーボード並べ替え（ArrowUp/ArrowDown）はonMoveEdge→rebuildRoute→update()が
   * 同期的に呼ばれ、renderLanesSection()がreplaceChildren()で行DOMを全再生成するため、
   * 押下起点のドラッグハンドルがフォーカスを失い連続移動できなくなる。移動対象のedgeIdを
   * ここに保持しておき、renderAll()の最後で該当行の新しいハンドルへfocus()を復元する。
   */
  private pendingFocusEdgeId: string | null = null;

  constructor(private readonly opts: RoutePanelOptions) {
    this.root = el('aside', {
      className: 'dr-route-panel',
      attrs: { 'aria-label': '経路編集パネル' },
    });

    const header = el('div', { className: 'dr-route-panel-header' });
    const heading = el('h2', { text: '経路編集', className: 'dr-route-panel-heading' });
    const resetBtn = el('button', {
      className: 'dr-pill',
      text: 'リセット',
      attrs: { type: 'button', 'aria-label': '経路編集をすべてリセットする（1レーン・全通行可・アクションなしに戻す）' },
    });
    resetBtn.addEventListener('click', () => this.opts.onReset());

    header.append(heading, resetBtn);

    // --- round10: サマリー行（固定表示。無経路警告もここへ昇格） ---
    this.summarySection = el('div', { className: 'dr-route-summary' });
    this.summaryStatsEl = el('p', { className: 'dr-route-summary-stats', text: '' });
    this.summaryWarningEl = el('p', {
      className: 'dr-route-summary-warning',
      text: '⚠ 走行できるルートがありません（エッジの除外や分岐設定を見直してください）',
      attrs: { role: 'status' },
    });
    this.summaryWarningEl.hidden = true;
    this.summarySection.append(this.summaryStatsEl, this.summaryWarningEl);

    this.excludedSection = el('div', {
      className: 'dr-route-excluded-section',
      attrs: { 'aria-label': '除外ノード' },
    });
    this.excludedSection.hidden = true;

    this.lanesSection = el('div', {
      className: 'dr-route-lanes-section',
      attrs: { 'aria-label': 'レーン' },
    });

    this.content = el('div', { className: 'dr-route-panel-content' });
    this.content.append(this.excludedSection, this.lanesSection);

    // round14: 開閉トグルを1本のボタンに統合（開時=パネル左辺の常設12pxハンドル、
    // 閉時=28px帯全体がボタンで縦書き「経路編集」タブ。draw.io Formatパネル相当）。
    // contentの外に置き、CSSでabsolute配置してrootの左辺に常設する。
    this.toggleArrow = el('span', { className: 'dr-route-toggle-arrow', text: '»', attrs: { 'aria-hidden': 'true' } });
    const toggleLabel = el('span', { className: 'dr-route-toggle-label', text: '経路編集', attrs: { 'aria-hidden': 'true' } });
    this.toggleBtn = el('button', { className: 'dr-route-toggle', attrs: { type: 'button' } });
    this.toggleBtn.append(this.toggleArrow, toggleLabel);
    this.toggleBtn.addEventListener('click', () => this.setOpen(this.collapsed));

    this.root.append(header, this.summarySection, this.content, this.toggleBtn);
    this.setOpen(true); // 初期属性（aria/title/矢印）の真実源をsetOpenに一本化する
  }

  /** 折りたたみ/展開（round3: 完全非表示ではなく縦28px帯へ縮む） */
  setOpen(open: boolean): void {
    this.collapsed = !open;
    this.root.classList.toggle('dr-route-panel-collapsed', this.collapsed);
    this.toggleArrow.textContent = open ? '»' : '«'; // パネルは右側: »=右へ畳む、«=左へ開く
    const label = open ? '経路編集パネルを折りたたむ' : '経路編集パネルを開く';
    this.toggleBtn.setAttribute('aria-label', label);
    this.toggleBtn.title = label; // ホバーツールチップ（draw.io流）
    this.toggleBtn.setAttribute('aria-expanded', String(open));
  }

  isOpen(): boolean {
    return !this.collapsed;
  }

  /**
   * round18: チュートリアル（ui/tutorial.ts）が「＋ レーン追加」ボタンをスポットライトする際に
   * 参照する公開メソッド。renderLanesSection()がupdate()毎にボタンを再生成するため、
   * 都度DOM検索して最新の要素を返す（TutorialStep.targets()と同じ遅延評価の流儀）。
   */
  getAddLaneButton(): HTMLElement | null {
    return this.lanesSection.querySelector<HTMLElement>('.dr-route-add-lane-btn');
  }

  update(data: RoutePanelData): void {
    this.lastData = data;
    this.renderAll(data);
    this.applyHighlight();
  }

  /**
   * ノード選択と連動してサイドバーの該当項目をハイライト＋スクロールする（round4）。
   * round5: 接続レーンのセクション（複数可）もレーン色でハイライトする（機能Y①）。
   * 該当セクション（除外ノード）が閉じていれば自動的に開く
   * （レーンセクションは複数該当・大型DOMのため自動展開しない。設計判断）。
   * round13: 分岐スイッチセクション廃止に伴い、対応する自動展開分岐は削除した
   * （分岐点ノードの編集はキャンバス上のNodePopoverへ一本化。統合実装指示書§Phase 2）。
   * nodeId=nullでハイライト解除。
   */
  highlightNode(nodeId: string | null): void {
    this.highlightedNodeId = nodeId;
    if (nodeId != null && this.lastData) {
      if (this.lastData.excludedNodeIds.has(nodeId) && !this.openSections.has('excluded')) {
        this.openSections.add('excluded');
        this.renderAll(this.lastData);
      }
    }
    this.applyHighlight();
  }

  /**
   * round10: エッジ選択と連動してサイドバーの該当行をハイライト＋スクロールする
   * （統合設計書§2.2「サイドバーの新設highlightEdge」）。highlightNodeと異なり、エッジは
   * 必ずちょうど1レーンに所属するため（「複数レーンで跳ねる」という自動展開回避の理由が
   * 当たらない）、所属レーンのアコーディオンが閉じていれば自動的に開く。edgeId=nullで解除。
   */
  highlightEdge(edgeId: string | null): void {
    this.highlightedEdgeId = edgeId;
    if (edgeId != null && this.lastData) {
      const laneId = this.findLaneIdForEdge(edgeId, this.lastData);
      if (laneId != null && !this.openSections.has(laneId)) {
        this.openSections.add(laneId);
        this.renderAll(this.lastData);
      }
    }
    this.applyHighlight();
  }

  private findLaneIdForEdge(edgeId: string, data: RoutePanelData): string | null {
    for (const lane of data.lanes) {
      if (lane.rows.some((r) => r.edge.id === edgeId)) return lane.def.id;
    }
    return null;
  }

  // --- アコーディオン開閉 ---------------------------------------------------

  private isSectionOpen(id: string): boolean {
    return this.openSections.has(id);
  }

  private toggleSection(id: string): void {
    if (this.openSections.has(id)) this.openSections.delete(id);
    else this.openSections.add(id);
    if (this.lastData) this.update(this.lastData);
  }

  /** 初出のセクションidにだけ既定開閉状態を適用する（新規レーンは開で追加） */
  private ensureSectionKnown(id: string, defaultOpen: boolean): void {
    if (this.seenSectionIds.has(id)) return;
    this.seenSectionIds.add(id);
    if (defaultOpen) this.openSections.add(id);
  }

  private buildSectionToggleBtn(sectionKey: string, label: string): HTMLButtonElement {
    const open = this.isSectionOpen(sectionKey);
    const btn = el('button', {
      className: 'dr-route-section-toggle',
      text: `${open ? '▾' : '▸'} ${label}`,
      attrs: { type: 'button', 'aria-expanded': String(open) },
    });
    btn.addEventListener('click', () => this.toggleSection(sectionKey));
    return btn;
  }

  // --- ハイライト同期 ---------------------------------------------------------

  private applyHighlight(): void {
    const highlighted = this.root.querySelectorAll<HTMLElement>('.dr-sync-highlight');
    highlighted.forEach((elx) => elx.classList.remove('dr-sync-highlight'));
    const laneHighlighted = this.root.querySelectorAll<HTMLElement>('.dr-lane-node-highlight');
    laneHighlighted.forEach((elx) => elx.classList.remove('dr-lane-node-highlight'));

    if (this.highlightedNodeId != null) {
      const candidates = this.root.querySelectorAll<HTMLElement>('[data-node-id]');
      for (const candidate of Array.from(candidates)) {
        if (candidate.dataset.nodeId === this.highlightedNodeId) {
          candidate.classList.add('dr-sync-highlight');
          candidate.scrollIntoView({ block: 'nearest' });
        }
      }

      // round5 機能Y①: 選択ノードに接続するレーンのセクションを色付きハイライトする（複数可）
      if (this.lastData) {
        const edges = this.lastData.lanes.flatMap((l) => l.rows.map((r) => r.edge));
        const laneDefs = this.lastData.lanes.map((l) => l.def);
        const touchingLaneIds = new Set(lanesTouchingNode(edges, laneDefs, this.highlightedNodeId));
        if (touchingLaneIds.size > 0) {
          const laneSections = this.root.querySelectorAll<HTMLElement>('[data-lane-section]');
          for (const section of Array.from(laneSections)) {
            if (touchingLaneIds.has(section.dataset.laneSection ?? '')) {
              section.classList.add('dr-lane-node-highlight');
            }
          }
        }
      }
    }

    // round10: エッジ選択のハイライト（該当行の.dr-sync-highlight＋スクロール）
    if (this.highlightedEdgeId != null) {
      const candidates = this.root.querySelectorAll<HTMLElement>('[data-edge-id]');
      for (const candidate of Array.from(candidates)) {
        if (candidate.dataset.edgeId === this.highlightedEdgeId) {
          candidate.classList.add('dr-sync-highlight');
          candidate.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }

  // --- 描画本体 ---------------------------------------------------------------

  private renderAll(data: RoutePanelData): void {
    this.renderSummary(data);
    this.renderExcludedSection(data);
    this.renderLanesSection(data);
    this.restorePendingFocus();
  }

  /** round10: サマリー行（固定）の集計値表示＋無経路警告の昇格表示 */
  private renderSummary(data: RoutePanelData): void {
    const { totalEdges, activeEdges, laneCount, branchCount } = data.summary;
    this.summaryStatsEl.textContent = `有効 ${activeEdges}/${totalEdges}本 · レーン${laneCount} · 分岐${branchCount}`;
    this.summaryWarningEl.hidden = !(totalEdges > 0 && activeEdges === 0);
  }

  /** pendingFocusEdgeIdがあれば、再生成後の該当行のドラッグハンドルへフォーカスを復元する */
  private restorePendingFocus(): void {
    if (this.pendingFocusEdgeId == null) return;
    const edgeId = this.pendingFocusEdgeId;
    this.pendingFocusEdgeId = null;
    // CSS.escape依存を避け（環境依存・edgeIdの特殊文字を気にしなくて済むよう）dataset比較で探す
    const rows = this.lanesSection.querySelectorAll<HTMLElement>('[data-edge-id]');
    for (const row of Array.from(rows)) {
      if (row.dataset.edgeId !== edgeId) continue;
      row.querySelector<HTMLButtonElement>('.dr-route-edge-row-handle')?.focus();
      break;
    }
  }

  /** round10: 除外ノードチップ行。本体クリック=onSelectNode、✕=onToggleNodeExcluded(false) */
  private renderExcludedSection(data: RoutePanelData): void {
    this.excludedSection.replaceChildren();
    if (data.excludedNodeIds.size === 0) {
      this.excludedSection.hidden = true;
      return;
    }
    this.excludedSection.hidden = false;

    const toggle = this.buildSectionToggleBtn('excluded', `除外ノード (${data.excludedNodeIds.size})`);
    this.excludedSection.append(toggle);
    if (!this.isSectionOpen('excluded')) return;

    const chipRow = el('div', { className: 'dr-route-excluded-chip-row' });
    for (const nodeId of data.excludedNodeIds) {
      const name = nodeDisplayName(nodeId, data.nodeLabels);
      const chip = el('div', { className: 'dr-route-excluded-chip', attrs: { 'data-node-id': nodeId } });

      const nameBtn = el('button', {
        className: 'dr-route-excluded-chip-name',
        text: name,
        attrs: { type: 'button', 'aria-label': `${name}を選択して開く` },
      });
      nameBtn.addEventListener('click', () => this.opts.onSelectNode(nodeId));

      const removeBtn = el('button', {
        className: 'dr-route-excluded-chip-remove',
        text: '✕',
        attrs: { type: 'button', 'aria-label': `${name}を経路除外から復帰する` },
      });
      removeBtn.addEventListener('click', () => this.opts.onToggleNodeExcluded(nodeId, false));

      chip.append(nameBtn, removeBtn);
      chipRow.append(chip);
    }
    this.excludedSection.append(chipRow);
  }

  private renderLanesSection(data: RoutePanelData): void {
    this.lanesSection.replaceChildren();

    for (const lane of data.lanes) {
      this.lanesSection.append(this.renderLane(lane, data));
    }

    const addLaneBtn = el('button', {
      className: 'dr-pill dr-route-add-lane-btn',
      text: '＋ レーン追加',
      attrs: { type: 'button', 'aria-label': '新しいレーン（走行コース）を追加する' },
    });
    addLaneBtn.addEventListener('click', () => this.opts.onAddLane());
    this.lanesSection.append(addLaneBtn);
  }

  private renderLane(lane: RoutePanelLaneData, data: RoutePanelData): HTMLDivElement {
    this.ensureSectionKnown(lane.def.id, true); // 新規レーンは開で追加
    const open = this.isSectionOpen(lane.def.id);
    const color = LANE_COLORS[lane.laneIndex % LANE_COLORS.length]!;
    const isDefault = lane.laneIndex === 0;

    // round5 機能Y①: ノード選択⇔レーン連動のハイライト対象を特定するための属性
    const laneEl = el('div', { className: 'dr-route-lane', attrs: { 'data-lane-section': lane.def.id } });
    laneEl.style.setProperty('--dr-lane-color', color);
    laneEl.classList.toggle('dr-route-lane-collapsed', !open);

    const header = el('div', { className: 'dr-route-lane-header' });
    // round10: ヘッダ行全体クリックで開閉する（統合設計書§2.3）。内部の対話要素
    // （開閉トグル/リネーム/削除ボタン等）をクリックした場合はそちらの操作を優先し、
    // ここでの二重トグルを避ける（closest guard。押下対象がbutton等自身の場合はそのまま
    // 各要素自身のclickリスナに処理を委ね、ここでは何もしない）。
    header.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button, input, label, select')) return;
      this.toggleSection(lane.def.id);
    });

    const toggleBtn = el('button', {
      className: 'dr-route-lane-toggle-btn',
      text: open ? '▾' : '▸',
      attrs: {
        type: 'button',
        'aria-expanded': String(open),
        'aria-label': `${lane.def.name}の設定を${open ? '折りたたむ' : '開く'}`,
      },
    });
    toggleBtn.addEventListener('click', () => this.toggleSection(lane.def.id));

    const bar = el('span', { className: 'dr-route-lane-bar', attrs: { 'aria-hidden': 'true' } });
    bar.style.backgroundColor = color;

    const nameWrap = el('div', { className: 'dr-route-lane-name-wrap' });
    const nameText = el('span', { className: 'dr-route-lane-name', text: lane.def.name });
    nameWrap.append(nameText);

    const renameBtn = el('button', {
      className: 'dr-route-lane-icon-btn',
      text: '✎',
      attrs: { type: 'button', 'aria-label': `${lane.def.name}の名前を変更する` },
    });
    renameBtn.addEventListener('click', () => {
      const input = el('input', {
        className: 'dr-route-lane-name-input',
        attrs: { type: 'text', 'aria-label': `${lane.def.name}の新しい名前` },
      });
      input.value = lane.def.name;
      nameWrap.replaceChildren(input);
      input.focus();
      input.select();
      const commit = () => {
        const value = input.value.trim();
        if (value && value !== lane.def.name) this.opts.onRenameLane(lane.def.id, value);
        else nameWrap.replaceChildren(nameText);
      };
      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') {
          input.value = lane.def.name;
          input.blur();
        }
      });
    });

    header.append(toggleBtn, bar, nameWrap, renameBtn);

    if (!open) {
      const activeCount = lane.rows.filter((r) => !r.disabled && !r.excludedByNode).length;
      const summary = el('span', {
        className: 'dr-route-lane-summary',
        text: `${activeCount}本 · ${lane.def.speed}x · ${lane.effectiveActorCount}体`,
      });
      header.append(summary);
    }

    if (!isDefault) {
      const removeBtn = el('button', {
        className: 'dr-route-lane-icon-btn',
        text: '×',
        attrs: { type: 'button', 'aria-label': `${lane.def.name}を削除する（所属エッジは既定レーンへ戻ります）` },
      });
      removeBtn.addEventListener('click', () => this.opts.onRemoveLane(lane.def.id));
      header.append(removeBtn);
    }

    laneEl.append(header);

    if (!open) {
      // アコーディオン閉レーンへのD&D継続性（round4計画の簡易対応: 自動展開はしない）
      this.wireLaneDropTarget(header, lane.def.id);
      return laneEl;
    }

    laneEl.append(this.renderLaneSettingsRow(lane, data));

    const rowsContainer = el('div', {
      className: 'dr-route-lane-rows',
      attrs: { 'aria-label': `${lane.def.name}のエッジ一覧`, 'data-lane-id': lane.def.id },
    });

    if (lane.rows.length === 0) {
      rowsContainer.append(
        el('p', { className: 'dr-route-lane-placeholder', text: 'ここにドロップしてエッジを追加' }),
      );
    } else {
      lane.rows.forEach((row, index) => {
        rowsContainer.append(this.renderRow(row, lane, index, data));
      });
    }

    this.wireLaneDropTarget(rowsContainer, lane.def.id);

    laneEl.append(rowsContainer);
    return laneEl;
  }

  /** round4: レーンごとの設定行（キャラタイル・速度select・トラフィック数ステッパー）。round5でキャラをタイル化 */
  private renderLaneSettingsRow(lane: RoutePanelLaneData, data: RoutePanelData): HTMLDivElement {
    const settingsRow = el('div', { className: 'dr-route-lane-settings' });

    const charRow = el('div', { className: 'dr-route-lane-char-row' });
    charRow.append(el('span', { className: 'dr-route-lane-char-label', text: 'キャラ:' }));
    const charTiles = new CharTileList({
      size: 'sm',
      withDefaultTile: true,
      ariaLabel: `${lane.def.name}の既定キャラ`,
      onSelect: (characterId) => this.opts.onSelectLaneCharacter(lane.def.id, characterId),
    });
    charTiles.setEntries(data.characters);
    charTiles.setActive(lane.def.characterId);
    charRow.append(charTiles.root);

    const speedLabel = el('label', { className: 'dr-route-lane-speed-label', text: '速度:' });
    const speedSelect = createLaneSpeedSelect(lane.def.name, lane.def.speed, (speed) => {
      this.opts.onSetLaneSpeed(lane.def.id, speed);
    });
    speedLabel.append(speedSelect);

    // round14: ステッパーには実効値（追従中でも実数）を表示する。aria文字列は既存互換
    // （`${lane.def.name}のトラフィック数`）のまま。
    const stepper = createTrafficStepper(`${lane.def.name}のトラフィック数`, lane.effectiveActorCount, (count) => {
      this.opts.onSetLaneActorCount(lane.def.id, count);
    });

    const trafficGroup = el('div', { className: 'dr-route-lane-traffic-group' });
    trafficGroup.append(stepper.root);

    if (lane.def.actorCount === null) {
      // round14: 追従中は淡色スパンで「（既定）」を明示する
      trafficGroup.append(
        el('span', {
          className: 'dr-route-lane-traffic-follow',
          text: '（既定）',
          attrs: { title: 'ヘッダの全体キャラ数に追従中' },
        }),
      );
    } else {
      // round14: 上書き中は「既定に戻す」導線を用意する（characterIdの既定タイルと対称）
      const revertBtn = el('button', {
        className: 'dr-route-lane-traffic-revert',
        text: '既定に戻す',
        attrs: { type: 'button', 'aria-label': `${lane.def.name}のトラフィック数をヘッダの全体既定値に戻す` },
      });
      revertBtn.addEventListener('click', () => this.opts.onSetLaneActorCount(lane.def.id, null));
      trafficGroup.append(revertBtn);
    }

    settingsRow.append(charRow, speedLabel, trafficGroup);
    return settingsRow;
  }

  /**
   * round10: エッジ行を約30pxの1行へ圧縮（統合設計書§2.3）。
   * [☰ハンドル|番号バッジ|ラベル|終了アクション略記チップ(設定時のみ)|状態●○|有効checkbox]。
   * 行クリック=onSelectEdge（キャンバス選択）。checkbox/☰はstopPropagationで行クリックと分離する。
   */
  private renderRow(row: RoutePanelRow, lane: RoutePanelLaneData, index: number, data: RoutePanelData): HTMLDivElement {
    const edge = row.edge;
    const color = LANE_COLORS[lane.laneIndex % LANE_COLORS.length]!;
    const isBlocked = row.disabled || row.excludedByNode;

    const labelText = edge.label || `${nodeDisplayName(edge.sourceId, data.nodeLabels)}→${nodeDisplayName(edge.targetId, data.nodeLabels)}`;
    const connectionText = `${nodeDisplayName(edge.sourceId, data.nodeLabels)} → ${nodeDisplayName(edge.targetId, data.nodeLabels)}`;

    const rowEl = el('div', {
      className: 'dr-route-edge-row',
      attrs: {
        'data-edge-id': edge.id,
        'data-status': isBlocked ? 'disabled' : 'active',
        draggable: 'true',
      },
    });

    // round5の状態行（手動除外中/ノード除外で通行禁止/分岐で停止中）は1行化により本文表示を
    // やめ、titleツールチップへ集約する（優先順位は従来どおり: 手動除外 > ノード除外 > 分岐停止）。
    const statusText = row.disabled
      ? '手動除外中'
      : row.excludedByNode
        ? 'ノード除外で通行禁止'
        : row.blockedByBranch
          ? '分岐で停止中'
          : null;
    rowEl.title = statusText ? `${labelText}（${connectionText}） ${statusText}` : `${labelText}（${connectionText}）`;

    const handle = el('button', {
      className: 'dr-route-edge-row-handle',
      text: '☰',
      attrs: {
        type: 'button',
        'aria-label': `${labelText}をドラッグして並べ替え（フォーカス中は上下矢印キーでも移動できます）`,
      },
    });
    // round10: 対話要素（☰）はstopPropagationで行クリック（onSelectEdge）と分離する
    handle.addEventListener('click', (e) => e.stopPropagation());
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.pendingFocusEdgeId = edge.id;
        this.opts.onMoveEdge(edge.id, lane.def.id, Math.max(0, index - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.pendingFocusEdgeId = edge.id;
        this.opts.onMoveEdge(edge.id, lane.def.id, index + 1);
      }
    });

    const badge = el('span', {
      className: 'dr-route-edge-row-badge',
      text: row.number != null ? String(row.number) : '-',
    });
    badge.style.backgroundColor = color;
    badge.style.color = badgeTextColor(color);

    // round: 並走フラグ付き（かつ番号ありの）行はバッジ横に「∥」マークを添える
    const parallelMark =
      row.parallel && row.number != null
        ? el('span', {
            className: 'dr-route-edge-row-parallel',
            text: '∥',
            attrs: { 'aria-hidden': 'true', title: '並走中' },
          })
        : null;

    const label = el('span', { className: 'dr-route-edge-row-label', text: labelText });

    // round10: 終了アクションselectは行から撤去（編集はEdgePopover専任）。設定時のみ略記チップを表示する
    const endActionInfo = row.endAction ? END_ACTION_ABBREVIATIONS.get(row.endAction) : undefined;
    const chip = endActionInfo
      ? el('span', {
          className: 'dr-route-edge-row-chip',
          text: endActionInfo.abbr,
          attrs: { title: `アクション: ${endActionInfo.label}` },
        })
      : null;

    // 状態ドットは手動除外(row.disabled)だけでなくノード除外接触(row.excludedByNode)も含めた
    // 実効通行禁止状態(isBlocked)で判定する。data-status/ラベル減光と同じ実効判定に揃えることで
    // 「ラベルは減光しているのに状態ドットだけ緑●」という矛盾表示を防ぐ。
    const statusDot = el('span', {
      className: `dr-route-edge-row-status-dot ${isBlocked ? 'dr-route-edge-row-state-off' : 'dr-route-edge-row-state-on'}`,
      text: isBlocked ? '○' : '●',
      attrs: { 'aria-hidden': 'true' },
    });

    const checkboxLabel = el('label', { className: 'dr-route-edge-row-checkbox' });
    const checkbox = el('input', {
      attrs: {
        type: 'checkbox',
        'aria-label': row.excludedByNode
          ? `${labelText}はノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）`
          : `${labelText}の通行を許可する`,
      },
    });
    checkbox.checked = !row.disabled;
    checkbox.disabled = row.excludedByNode;
    if (row.excludedByNode) {
      checkboxLabel.title = 'ノード除外により通行禁止中です（ノードの除外を解除すると元の設定に戻ります）';
    }
    checkbox.addEventListener('change', () => {
      // レビュー指摘（round7由来）: この後のrebuildRoute→update()がreplaceChildren()で当該行
      // （フォーカス中の要素含む）を破棄する際、focusoutが確実に発火する保証が無くhoveredEdgeIdが
      // 残留しうる。rebuildRouteが起きる前に明示的にホバー解除しておく。
      this.opts.onHoverEdge(null);
      this.opts.onToggleEdge(edge.id, !checkbox.checked);
    });
    // round10: 対話要素（checkbox）はstopPropagationで行クリック（onSelectEdge）と分離する
    checkboxLabel.addEventListener('click', (e) => e.stopPropagation());
    checkboxLabel.append(checkbox);

    rowEl.append(handle, badge);
    if (parallelMark) rowEl.append(parallelMark);
    rowEl.append(label);
    if (chip) rowEl.append(chip);
    rowEl.append(statusDot, checkboxLabel);

    // round10: 行クリック=キャンバス上の該当エッジを選択する（EdgePopoverが開く）
    rowEl.addEventListener('click', () => this.opts.onSelectEdge(edge.id));

    rowEl.addEventListener('mouseenter', () => this.opts.onHoverEdge(edge.id));
    rowEl.addEventListener('mouseleave', () => this.opts.onHoverEdge(null));
    rowEl.addEventListener('focusin', () => this.opts.onHoverEdge(edge.id));
    rowEl.addEventListener('focusout', () => this.opts.onHoverEdge(null));

    rowEl.addEventListener('dragstart', (e) => {
      this.draggingEdgeId = edge.id;
      rowEl.classList.add('dr-dragging');
      e.dataTransfer?.setData('text/plain', edge.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    rowEl.addEventListener('dragend', () => {
      this.draggingEdgeId = null;
      rowEl.classList.remove('dr-dragging');
      this.clearDropIndicator();
    });

    return rowEl;
  }

  /** レーンの行コンテナ（空レーンのプレースホルダ含む。またはアコーディオン閉時はレーンヘッダ）にD&Dのdragover/dropを配線する */
  private wireLaneDropTarget(container: HTMLElement, laneId: string): void {
    container.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      this.showDropIndicator(container, e.clientY);
    });
    container.addEventListener('dragleave', (e) => {
      // 子要素間の移動によるdragleaveを無視し、コンテナから完全に出た時だけ消す
      if (e.target === container) this.clearDropIndicator();
    });
    container.addEventListener('drop', (e) => {
      e.preventDefault();
      const edgeId = e.dataTransfer?.getData('text/plain') || this.draggingEdgeId;
      this.clearDropIndicator();
      if (!edgeId) return;
      const index = this.computeDropIndex(container, edgeId, e.clientY);
      this.opts.onMoveEdge(edgeId, laneId, index);
    });
  }

  /** ドラッグ中の行を除いた「移動後の配列」における挿入indexを、マウスY座標から求める */
  private computeDropIndex(container: HTMLElement, excludeEdgeId: string, clientY: number): number {
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.dr-route-edge-row')).filter(
      (r) => r.dataset.edgeId !== excludeEdgeId,
    );
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i]!.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return i;
    }
    return rows.length;
  }

  private showDropIndicator(container: HTMLElement, clientY: number): void {
    if (!this.dropIndicator) {
      this.dropIndicator = el('div', { className: 'dr-drop-indicator', attrs: { 'aria-hidden': 'true' } });
    }
    const indicator = this.dropIndicator;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.dr-route-edge-row'));
    let before: HTMLElement | null = null;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        before = row;
        break;
      }
    }
    if (before) container.insertBefore(indicator, before);
    else container.append(indicator);
  }

  private clearDropIndicator(): void {
    this.dropIndicator?.remove();
  }
}
