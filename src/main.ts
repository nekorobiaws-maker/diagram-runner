// Diagram Runner エントリポイント（round3: 速度・レーン・交互分岐・交差ジャンプ・終了アクション）
// DESIGN.md §14 M1〜M5 / §6.2 / §8 / §9 / §10 / §11 参照。round3計画書のユニット6（UI＋配線）。
//
// 画面: 全画面ドロップゾーン＋「サンプルを試す」ボタン。
// ロード後は図面ステージ（GraphViewer描画＋M1デバッグオーバーレイ＋演出オーバーレイ）を表示し、
// 抽出した折れ線と巡回順序番号（デバッグ）に加え、レーンごとのTimeline/sceneAtで計算した
// キャラの走行アニメーション（★演出フルセット）を全レーン合成描画する。再生/一時停止/シーク/
// 速度変更に加え、「GIFで保存」からwindow.__dr.exportGifと同一実装のGIF書き出しダイアログを開ける。
// round3: 経路編集パネルはデフォルト表示＋内蔵シェブロンで開閉。レーン（複数コース）・
// 交互分岐・交差ジャンプ・終了アクションに対応（破壊的変更: RouteConfig v2）。
// M5: 第11章のエラー処理一式（壊れたXML/複数ページ/エッジ0本/巨大図面等）をトースト通知＋
// ボタン無効化で「白画面にしない」よう配線する。

import './ui/theme.css';

import { DrawioLoadError, loadDrawioFile, type DiagramEntry } from './adapters/loadDrawioFile.ts';
import { renderDiagram } from './adapters/renderDiagram.ts';
import { extractEdgePaths, extractNodeGeometries, extractNodeLabels } from './adapters/GraphViewerAdapter.ts';
import { computeCrossJumpWindows, withJumpWindows } from './core/crossings.ts';
import { findBranchPoints } from './core/traversal.ts';
import { hitTestNode } from './core/nodeHitTest.ts';
import { hitTestEdge } from './core/edgeHitTest.ts';
import { pointAtPolyline } from './core/polyline.ts';
import { clamp } from './core/mathUtils.ts';
import { edgesIntersectingRect, normalizeRect } from './core/rectSelect.ts';
import {
  addLane,
  buildLaneRuntimes,
  computeEffectiveBranchNodes,
  computeParallelGroups,
  defaultRouteConfig,
  edgeTouchesExcludedNode as laneEdgeTouchesExcludedNode,
  type LaneRuntime,
  moveEdge as laneMoveEdge,
  moveEdgesToLane as laneMoveEdgesToLane,
  moveEdgesToNewLane as laneMoveEdgesToNewLane,
  orderEdgeIdsByLanes,
  removeLane as laneRemoveLane,
  renameLane as laneRenameLane,
  setBranchMode as laneSetBranchMode,
  setDefaultActorCount as laneSetDefaultActorCount,
  setEdgeDisabled as laneSetEdgeDisabled,
  setEdgeEndAction as laneSetEdgeEndAction,
  setEdgeParallel as laneSetEdgeParallel,
  setLaneActorCount as laneSetLaneActorCount,
  setLaneCharacter as laneSetLaneCharacter,
  setLaneSpeed as laneSetLaneSpeed,
  setNodeExcluded as laneSetNodeExcluded,
} from './core/lanes.ts';
import { sceneAt } from './core/scene.ts';
import { hashToSeed } from './core/rng.ts';
import {
  CLICK_DRAG_THRESHOLD_PX,
  DEFAULT_SEED,
  EDGE_HIT_TOLERANCE_PX,
  FIT_MARGIN_PX,
  LANE_COLORS,
  SPEED_OPTIONS,
  TRAFFIC_COUNT_MAX,
  TRAFFIC_COUNT_MIN,
  ZOOM_STEP,
  ZOOM_WHEEL_FACTOR,
} from './core/constants.ts';
import { checkLargeDiagram } from './core/largeDiagramCheck.ts';
import type {
  BranchMode,
  EdgeEndAction,
  EdgePath,
  EdgeRouteStatus,
  EdgeWarning,
  LaneDef,
  NodeGeometry,
  RouteConfig,
  Timeline,
  TourPlan,
} from './core/types.ts';
import { DebugOverlay, type NodeBranchBadge, type ScreenTransform } from './render/debugOverlay.ts';
import { OverlayRenderer, type LaneRenderItem, type OverlayCharacter } from './render/OverlayRenderer.ts';
import {
  composeViewTransform,
  computeFitView,
  computeRevealPan,
  modelToScreen,
  screenToModel,
  zoomAtPoint,
  type ViewState,
} from './render/transform.ts';
import { loadCharacterManifest, type CharacterManifestEntry } from './render/characterManifest.ts';
import { loadCharacterImage } from './render/sprites.ts';
import { Player, type PlayerSpeed } from './player/Player.ts';
import { el, svgEl } from './ui/dom.ts';
import { createTrafficStepper, type TrafficStepperHandle } from './ui/laneControls.ts';
import { CharPicker } from './ui/charPicker.ts';
import { ExportDialog } from './ui/exportDialog.ts';
import { RoutePanel, type RoutePanelData, type RoutePanelLaneData, type RoutePanelRow } from './ui/routePanel.ts';
import { NodePopover, type NodePopoverData, type NodePopoverTrafficRow, type ScreenRect } from './ui/nodePopover.ts';
import { EdgePopover, type EdgePopoverData } from './ui/edgePopover.ts';
import { SelectionBar, type SelectionBarLaneOption } from './ui/selectionBar.ts';
import { SheetTabs } from './ui/sheetTabs.ts';
import { Toast } from './ui/toast.ts';
import { Tutorial, type TutorialStep } from './ui/tutorial.ts';
import { exportGif, type ExportGifCallOptions, type ExportGifLane } from './export/exportGif.ts';
import { sheetDisplayName, sheetFileNameBase } from './core/sheets.ts';
import type { MxGraphLike } from './adapters/mxgraphTypes.ts';

const SEED = DEFAULT_SEED;

const EMPTY_TIMELINE: Timeline = { segments: [], totalDuration: 0 };

// GitHub Pagesのプロジェクトページ配信(/diagram-runner/配下)でも壊れないよう、
// vite.config.tsのbaseに連動するimport.meta.env.BASE_URL（末尾スラッシュ込み）を使う。
const SAMPLE_URL = `${import.meta.env.BASE_URL}sample/aws-waf-alb-ec2-rds.drawio`;
const SAMPLE_FILE_NAME = 'aws-waf-alb-ec2-rds.drawio';
/**
 * round: 「サンプルを試す」で読み込んだ直後のみ、ALBノード（分岐点）の分岐モード初期値を
 * 「交互に流す」にシードするためのノードid（public/sample/aws-waf-alb-ec2-rds.drawioの
 * <mxCell id="alb1" value="ALB">で決め打ち。他の図・他のノードには一切影響しない）。
 * ユーザーが自分でモードを変更した後は、それがそのままRouteConfigとして使われ続ける
 * （このシードは新規RouteConfig構築時に1回だけ効く初期値であり、以後の操作を上書きしない）。
 */
const SAMPLE_ALB_NODE_ID = 'alb1';

/**
 * round10: サイドバーのエッジ行クリックでキャンバス選択したとき、アンカー（弧長中点）が
 * stage端からこのpx未満にあれば最小限パンして見えるようにする（computeRevealPanのmargin）。
 * NodePopover/EdgePopoverのapplyPosition側margin(8px)とは別概念（あちらはポップオーバー本体の
 * stage内クランプ）で、こちらは「クリックされた点そのもの」の可視性を確保するための値。
 */
const EDGE_REVEAL_MARGIN_PX = 32;

// --- round4: 複数シート（drawioの複数<diagram>）対応の型 ---------------------------
// current*/viewState/diagramElは既存どおり「アクティブシートの作業ビュー」として存続させ、
// sheets[]がシートごとの永続状態を持つ（round4計画書の設計判断: 全参照をsheets[i].xxxへ
// 書き換える案は波及が大きすぎるため却下し、「同期点2行＋切替関数」に局所化する）。

/**
 * アクティブ化済み（renderSheet完了済み）シートの描画・抽出結果一式。
 * round4機能A（ノード直接操作）の状態（nodeGeometries/nodesWithEdges）もここに含める
 * （実装1で追加されたcurrentNodeGeometries/nodesWithEdgesと同じ役割をシート単位で保持する）。
 */
interface RenderedSheet {
  /** stage直下の.dr-diagram（非アクティブ時は.dr-sheet-hiddenを付与して退避する） */
  diagramEl: HTMLElement;
  graph: MxGraphLike;
  /** graph.destroy()＋windowリスナ解除（renderDiagramのRenderResult.destroyそのもの） */
  destroy: () => void;
  /** jumpWindows焼き込み済みのエッジ折れ線経路 */
  edgePaths: EdgePath[];
  /** fit由来のtransform（このシートのdiagramEl専用。ズームはviewState側で別途合成する） */
  transform: ScreenTransform;
  nodeLabels: Map<string, string>;
  nodeGeometries: NodeGeometry[];
  nodesWithEdges: Set<string>;
  extractWarnings: EdgeWarning[];
  isLarge: boolean;
  /**
   * 計画書のRenderedSheetはisLarge:booleanのみだが、初回アクティブ化時に1回だけ出す
   * 巨大図面トーストの文言をactivateSheet側で組み立てられるよう理由文言も保持する（軽微な拡張）。
   */
  largeDiagramReasons: string[];
}

/** シートごとの永続状態。renderedがnullの間は未アクティブ化（遅延レンダリング） */
interface SheetState {
  entry: DiagramEntry;
  rendered: RenderedSheet | null;
  /** null=未初期化。rendered成立時にdefaultRouteConfig(edgePaths)を設定する */
  routeConfig: RouteConfig | null;
  viewState: ViewState;
}

const app = document.getElementById('app');
if (!app) throw new Error('#app root element not found');

// --- DOM構築（innerHTMLは使わずDOM APIのみで組み立てる） ---
const root = el('div', { className: 'dr-root' });

// --- トップナビ（round5: AWSコンソール風デザイン再構成。デザインモック§トップナビ） ---
const topnav = el('div', { className: 'dr-topnav' });
const navBrand = el('div', { className: 'dr-topnav-brand' });
const logoMark = el('span', { className: 'dr-logo-mark', text: '◧', attrs: { 'aria-hidden': 'true' } });
const title = el('h1', { text: 'Diagram Runner' });
navBrand.append(logoMark, title);
const navDivider = el('span', { className: 'dr-topnav-divider', attrs: { 'aria-hidden': 'true' } });
const usageLink = el('a', {
  className: 'dr-credits-link', // 流用。汎用化リネームはしない
  text: '使い方',
  attrs: { href: `${import.meta.env.BASE_URL}usage.html`, 'aria-label': '使い方ページを表示する' },
});
const creditsLink = el('a', {
  className: 'dr-credits-link',
  text: 'クレジット',
  attrs: { href: `${import.meta.env.BASE_URL}credits.html`, 'aria-label': '使用素材・ライブラリのクレジットを表示する' },
});
const navSpacer = el('div', { className: 'dr-topnav-spacer' });

// round15: ダークモード切替ボタン（DESIGN.md §27）。テキスト・aria属性はapplyTheme()が
// 一元管理するため、ここでは type='button' の器だけを作る。
const themeToggleBtn = el('button', {
  className: 'dr-theme-toggle',
  attrs: { type: 'button' },
});

// round17 依頼3補足: 初回チュートリアルを2回目以降も見返せる導線（任意ボーナス要件）。
// 既読フラグを無視して強制的に開く（tutorial.start()。クリックハンドラは下方のtutorial構築後に配線）。
const tutorialHelpBtn = el('button', {
  className: 'dr-tutorial-help-btn',
  text: '?',
  attrs: { type: 'button', 'aria-label': '使い方ガイドをもう一度見る', title: '使い方ガイドをもう一度見る' },
});

const resetBtn = el('button', {
  className: 'dr-pill dr-pill-primary',
  text: '＋ 新しいファイル',
  attrs: { type: 'button', 'aria-label': '新しいファイルを読み込み直す' },
});
resetBtn.hidden = true;
topnav.append(navBrand, navDivider, usageLink, creditsLink, navSpacer, tutorialHelpBtn, themeToggleBtn, resetBtn);

/**
 * round15: ダークモード切替の唯一の状態更新経路（DESIGN.md §27）。documentElementの
 * data-theme属性を真実源として set/delete し、トグルボタンの表示（テキスト・aria-label・
 * aria-pressed・title）を同期し、localStorage『dr-theme』へ保存する（次回訪問時の復元用）。
 * 「押すと切り替わる先」をラベルにする方式（ライト時は次にできる「☾ ダーク」を示す）。
 * 絵文字がカラー絵文字として描画される環境向けに異体字セレクタ U+FE0E を付けてモノクロ化する。
 */
function applyTheme(theme: 'light' | 'dark'): void {
  if (theme === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  } else {
    delete document.documentElement.dataset.theme;
  }
  const isDark = theme === 'dark';
  themeToggleBtn.textContent = isDark ? '☀︎ ライト' : '☾︎ ダーク';
  // aria-pressed(状態)を使うため、アクセシブル名は「押した先の動作」ではなく状態固定名にする
  // (WAI-ARIAトグルボタンの定石。名前が切替のたびに変わると読み上げが押下状態と矛盾する)。
  // 目で見るテキストは切替先を示す従来表記のまま。
  themeToggleBtn.setAttribute('aria-label', 'ダークモード');
  themeToggleBtn.setAttribute('title', isDark ? 'ライトモードに切り替える' : 'ダークモードに切り替える');
  themeToggleBtn.setAttribute('aria-pressed', String(isDark));
  try {
    localStorage.setItem('dr-theme', theme);
  } catch {
    // Safariプライベートモード等でstorageが使えない場合は永続化を諦める（切替自体は継続する）
  }
}

themeToggleBtn.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

// 起動時の初期同期: index.html側のFOUC対策インラインスクリプトが、localStorageの保存値を
// 見てdocumentElement.dataset.themeへ先行適用済み（CSSが当たるより前にJSで反映するため）。
// ここではその先行適用済みの状態を読み直してボタン表示・aria属性を合わせるだけで、
// documentElement自体への書き込みはapplyTheme内部で行われるため冪等（値は変わらない）。
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

// round17（依頼2）: 「どこにドロップすればいいか分かりづらい」の改善。
// 実際のドラッグ&ドロップ受付領域は従来どおり画面いっぱいの.dr-dropzone（dragover時に
// 全体がハイライトする）のまま広く保ちつつ、中央に「点線枠+アイコン+説明文」の
// 明確な視覚的ターゲット（.dr-dropzone-card）を1つ置く。カード自体を<label>にして
// fileInputを内包することで、カード内のどこをクリックしてもファイル選択が開く
// （既存のfileLabel.prepend(fileInput)パターンをカード全体へ拡張したもの）。
function buildUploadIcon(): SVGSVGElement {
  const icon = svgEl('svg', {
    viewBox: '0 0 48 48',
    width: '40',
    height: '40',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2.2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  icon.append(
    svgEl('path', { d: 'M24 29V9' }),
    svgEl('path', { d: 'M16 17l8-8 8 8' }),
    svgEl('path', { d: 'M10 29v6a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4v-6' }),
  );
  return icon;
}

const dropzone = el('div', {
  className: 'dr-dropzone',
  attrs: { role: 'region', 'aria-label': 'drawioファイルのドロップ領域' },
});

const fileInput = el('input', {
  attrs: { type: 'file', accept: '.drawio,.xml', 'aria-label': '.drawioファイルを選択' },
});
const dropCard = el('label', { className: 'dr-dropzone-card' });
const dropTitle = el('p', { className: 'dr-dropzone-title', text: '.drawio ファイルをここにドロップ' });
const dropHint = el('p', {
  className: 'dr-dropzone-hint',
  text: 'またはクリックしてファイルを選択',
});
dropCard.append(fileInput, buildUploadIcon(), dropTitle, dropHint);

const dropOr = el('p', { className: 'dr-dropzone-or', text: 'または' });
const sampleBtn = el('button', {
  className: 'dr-btn-primary dr-dropzone-sample-btn',
  text: 'サンプルを試す',
  attrs: { type: 'button', 'aria-label': 'サンプルの構成図を読み込んで試す' },
});

const status = el('p', {
  className: 'dr-status',
  attrs: { role: 'status', 'aria-live': 'polite' },
});
dropzone.append(dropCard, dropOr, sampleBtn, status);

const stage = el('div', { className: 'dr-stage' });
stage.hidden = true;
// round4: 複数シート対応につき、シートごとの.dr-diagramはrenderSheet()がstageへ動的に追加する
// （GraphViewer/mxGraphがcontainer要素自体にmouseleave等のリスナを付けるため、シートごとに
// 別containerを持つことで旧リスナの蓄積を避ける、という既存方針をシート単位に一般化したもの）。
// diagramElは「現在アクティブなシートの.dr-diagram」を指す変数（ファイル未ロード時はnull）。
let diagramEl: HTMLElement | null = null;
const debugCanvas = el('canvas', {
  className: 'dr-overlay',
  attrs: { 'aria-hidden': 'true' },
});
const sceneCanvas = el('canvas', {
  className: 'dr-scene-overlay',
  attrs: { 'aria-hidden': 'true' },
});

// --- ノードポップオーバー（round4 機能A: キャンバス上のノード直接操作→round7でトラフィック制御盤へ役割替え）。
// .dr-stage（position:relative）の直下に置き、選択中ノードの近傍へ絶対配置で追従させる。
// onSetBranchMode/onToggleEdge/onSetEndAction/onHoverEdge/onRequestCloseは、この時点ではまだ
// 定義されていない下方の関数（function宣言のためホイスト済み）を参照するだけで、実際に呼ばれるのは
// ユーザー操作時（=モジュール全体の初期化完了後）なので問題ない（routePanel構築と同じ流儀）。
// round7: トラフィック行（接続エッジ）の有効/無効・終了アクションは、RoutePanelと同じ既存アクション
// （setEdgeDisabled/setEndAction）へそのまま委譲する（状態の二重管理はしない）。
const nodePopover = new NodePopover({
  onSetBranchMode: (nodeId, mode) => setBranchModeAction(nodeId, mode),
  onToggleEdge: (edgeId, disabled) => setEdgeDisabled(edgeId, disabled),
  onSetEndAction: (edgeId, action) => setEndAction(edgeId, action),
  onHoverEdge: (edgeId) => {
    hoveredEdgeId = edgeId;
    redrawDebugOverlay();
  },
  // round10: トラフィック行の「詳細」ミニリンク→EdgePopoverへジャンプ（相互排他はselectEdge内で行う）
  onSelectEdge: (edgeId) => selectEdge(edgeId),
  onRequestClose: () => selectNode(null),
});

// --- エッジポップオーバー（round10: エッジ選択+編集盤。統合設計書§2.2）。
// NodePopoverと同じく.dr-stage直下に配置し、選択中エッジの弧長アンカー近傍へ追従表示する。
// onXxxは既存アクション関数（setEdgeDisabled/setEndAction/moveEdgeAction/setBranchModeAction等）へ
// そのまま委譲するだけで、EdgePopover自身はRouteConfigに一切触れない（状態の二重管理はしない）。
const edgePopover = new EdgePopover({
  onToggleDisabled: (edgeId, disabled) => setEdgeDisabled(edgeId, disabled),
  onSetEndAction: (edgeId, action) => setEndAction(edgeId, action),
  onMoveToLane: (edgeId, laneId) => moveEdgeToLaneTailAction(edgeId, laneId),
  onAddLaneWithEdge: (edgeId) => addLaneWithEdgeAction(edgeId),
  onReorder: (edgeId, direction) => reorderEdgeInLaneAction(edgeId, direction),
  onSetParallel: (edgeId, enabled) => setEdgeParallelAction(edgeId, enabled),
  onSetBranchOnly: (sourceNodeId, edgeId, enable) =>
    setBranchModeAction(sourceNodeId, enable ? { only: edgeId } : 'sequential'),
  onOpenNode: (nodeId) => selectNode(nodeId),
  onSelectEdge: (edgeId) => selectEdge(edgeId),
  onRequestClose: () => selectEdge(null),
});

// --- 範囲選択の操作バー（round12: 範囲選択→まとめて新レーン。計画書§3.3）。
// EdgePopoverと同じくstage直下配置＋pointerdown/wheelのstopPropagation規約はSelectionBar内部で
// 完結する。main.ts側はコールバックで一括アクション関数（後述、hoisted）へ委譲するだけで、
// 複数選択状態(selectedEdgeIds等)そのものはここでは一切扱わない。
const selectionBar = new SelectionBar({
  onMoveToNewLane: () => {
    if (!selectedEdgeIds) return;
    moveEdgesToNewLaneAction([...selectedEdgeIds]);
  },
  onMoveToLane: (laneId) => {
    if (!selectedEdgeIds) return;
    moveEdgesToLaneAction([...selectedEdgeIds], laneId);
  },
  onRequestClose: () => clearSelection(),
});

stage.append(debugCanvas, sceneCanvas, nodePopover.root, edgePopover.root, selectionBar.root);

// --- 経路編集サイドバー（round2 機能A→round3 全面改訂: レーン+交互分岐+終了アクション）。
// onToggleEdge等のコールバックは、この時点ではまだ定義されていない下方の関数
// （function宣言のためホイスト済み）を参照するだけで、実際に呼ばれるのはユーザー操作時
// （=モジュール全体の初期化完了後）なので問題ない。round3: デフォルトで開いた状態で使う
// （routePanel自体が内蔵シェブロンで開閉するため、旧「経路編集」トグルボタンは廃止）。
const routePanel = new RoutePanel({
  onToggleEdge: (edgeId, disabled) => setEdgeDisabled(edgeId, disabled),
  onMoveEdge: (edgeId, laneId, index) => moveEdgeAction(edgeId, laneId, index),
  onAddLane: () => addLaneAction(),
  onRemoveLane: (laneId) => removeLaneAction(laneId),
  onRenameLane: (laneId, name) => renameLaneAction(laneId, name),
  onSelectLaneCharacter: (laneId, characterId) => void setLaneCharacterAction(laneId, characterId),
  onReset: () => resetRoute(),
  onHoverEdge: (edgeId) => {
    hoveredEdgeId = edgeId;
    redrawDebugOverlay();
  },
  onToggleNodeExcluded: (nodeId, excluded) => setNodeExcludedAction(nodeId, excluded),
  onSetLaneSpeed: (laneId, speed) => setLaneSpeedAction(laneId, speed),
  onSetLaneActorCount: (laneId, count) => setLaneActorCountAction(laneId, count),
  // round10: 行クリックでキャンバス上の該当エッジを選択する（統合設計書§2.3）。
  // アンカーが画面外（またはstage端のmargin未満）にあるときだけcomputeRevealPanで
  // 最小限パンして見えるようにする（アンカー自体を可視化するのみ。ポップオーバー全体の
  // 可視化はplacePopover側のクランプに委ねる。設計判断はrender/transform.ts§computeRevealPan参照）。
  onSelectEdge: (edgeId) => {
    selectEdge(edgeId);
    if (selectedEdgeId !== edgeId) return; // 陳腐化id等で選択自体が成立しなかった場合は何もしない
    const rect = edgeAnchorScreenRect(edgeId, selectedEdgeAnchorArc);
    if (!rect) return;
    const viewport = { width: stage.clientWidth, height: stage.clientHeight };
    const nextPan = computeRevealPan({ x: rect.x, y: rect.y }, viewport, viewState.pan, EDGE_REVEAL_MARGIN_PX);
    if (nextPan) {
      viewState = { zoom: viewState.zoom, pan: nextPan };
      applyViewState();
    }
  },
  // round10: 除外ノードチップ本体・分岐名クリックでキャンバス上の該当ノードを選択する
  onSelectNode: (nodeId) => selectNode(nodeId),
});

// --- シート切替タブ（round4: 複数<diagram>対応）。onSelectはこの時点ではまだ定義されていない
// 下方のactivateSheet関数（function宣言のためホイスト済み）を参照するだけで、実際に呼ばれるのは
// ユーザーのタブクリック時（=モジュール全体の初期化完了後）なので問題ない（routePanel等と同じ流儀）。
const sheetTabs = new SheetTabs({
  onSelect: (index) => {
    activateSheet(index).catch((err) => {
      console.error('[Diagram Runner] failed to activate sheet', index, err);
    });
  },
});

// --- キャンバスカードのヘッダ（round5: 旧toolbarを解体し、キャンバスカードのヘッダへ統合） ---
const canvasHeadingSub = el('span', { className: 'dr-card-heading-sub', text: '' });
const canvasHeading = el('h2', { className: 'dr-card-heading', text: '構成図 ' });
canvasHeading.append(canvasHeadingSub);
const cardHeaderSpacer = el('div', { className: 'dr-card-header-spacer' });

// round13: 既定キャラ選択ヘッダ移設のアンカー用divider。CharPicker生成部（下方）で
// canvasCardHeader.insertBefore(charPicker.root, charPickerDivider)により、このdividerの
// 直前にcharPicker.rootが差し込まれる。picker.root自体が図面未ロード時も常時表示なので、
// headerStatと違ってhidden制御はしない（marqueeBtn等が非表示のときもspacerとの区切りになる）。
const charPickerDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });

// round14: ヘッダの「全体のキャラ数」コントロール（charPickerDividerの直後・キャラ選択の右隣に配置）。
// round14レビュー修正: 以前はupdateHeaderActorCount()がreplaceChildrenで都度DOMごと再構築して
// いたため、±ボタン押下→rebuildRoute経由の再構築でフォーカス中のボタン自体が破棄される問題が
// あった。現在は初回のみcreateTrafficStepperでステッパーを生成してheaderActorGroupへ1回だけ
// 追加し（headerActorStepperに参照を保持）、以降は値のtextContentと±ボタンのdisabledだけを
// 差分更新する（DOM構造自体は不変のためフォーカスが失われない）。CharPickerと同じく図面未ロード
// 時も常時表示し、currentEdgePaths.length === 0の間はステッパーの±ボタンをdisabled化する。
// このdiv自体はrole無しの見た目グルーピングのため、アクセシブルな名前は可視ラベル
// （headerActorLabel「キャラ数」）＋ステッパー自身のaria-label「全体のキャラ数」で足りる
// （冗長なaria-labelは付与しない。round14レビュー指摘）。
const headerActorLabel = el('span', { className: 'dr-header-actor-count-label', text: 'キャラ数' });
const headerActorGroup = el('div', { className: 'dr-header-actor-count' });
headerActorGroup.append(headerActorLabel);
const headerActorDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });

const overlayToggleLabel = el('label', { className: 'dr-card-header-checkbox', text: ' 経路デバッグ表示' });
const overlayToggle = el('input', {
  attrs: { type: 'checkbox', 'aria-label': '経路デバッグ表示を切り替える' },
});
overlayToggle.checked = true;
overlayToggleLabel.prepend(overlayToggle);

// round: キャラ上のラベル吹き出し（Scene.balloons）表示ON/OFFトグル（ユーザー要望）。
// 経路デバッグ表示チェックボックスと同じ.dr-card-header-checkbox流儀。既定ON、
// localStorageへ永続化する（未設定時はON。overlayToggleと違い次回訪問にも引き継ぐ）。
const BALLOON_VISIBLE_STORAGE_KEY = 'dr-balloons-visible';
function loadBalloonsVisible(): boolean {
  try {
    const saved = localStorage.getItem(BALLOON_VISIBLE_STORAGE_KEY);
    return saved === null ? true : saved === '1';
  } catch {
    return true; // storage不可時は既定ON
  }
}
let balloonsVisible = loadBalloonsVisible();
const balloonToggleLabel = el('label', { className: 'dr-card-header-checkbox', text: ' 吹き出し' });
const balloonToggle = el('input', {
  attrs: { type: 'checkbox', 'aria-label': 'キャラの吹き出し表示を切り替える' },
});
balloonToggle.checked = balloonsVisible;
balloonToggleLabel.prepend(balloonToggle);
const balloonToggleDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });

// round11 要望5: 「1周 X.X秒」チップ（プレビュー1周の長さ。速度1x基準）。
// 図面未ロード時・全エッジ除外時はhidden（updateHeaderStatsが唯一の同期点）。
const headerStatLabel = el('span', { className: 'dr-header-stat-label', text: '1周' });
const headerStatValue = el('span', { className: 'dr-header-stat-value', text: '' });
const headerStat = el('span', {
  className: 'dr-header-stat',
  attrs: { title: 'プレビュー1周の長さ(速度1x基準)。GIFの尺もこの値が基準になります' },
});
headerStat.append(headerStatLabel, headerStatValue);
headerStat.hidden = true;
const headerStatDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });
headerStatDivider.hidden = true;

// round12: 「範囲選択」トグルボタン（計画書§3.4）。エッジ0本の間はupdateControlsEnabledが
// disabled化する（常時表示・非表示制御はしない）。クリック時のON/OFFはsetMarqueeMode()経由。
const marqueeToggleBtn = el('button', {
  className: 'dr-btn dr-marquee-toggle-btn',
  text: '⬚ 範囲選択',
  attrs: {
    type: 'button',
    'aria-label': '範囲選択モードを切り替える',
    'aria-pressed': 'false',
    title: 'ドラッグで囲んだ矢印をまとめて選択します(Shift+ドラッグでも使えます)',
  },
});
// exportBtn/playPauseBtnと同じく図面ロード前・エッジ0本では無効化する（updateControlsEnabledが同期する）
marqueeToggleBtn.disabled = true;
const marqueeToggleDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });

const cardHeaderDivider = el('span', { className: 'dr-card-header-divider', attrs: { 'aria-hidden': 'true' } });

// --- ズーム操作（round2 機能D。round11: 「全体表示」ボタンを追加し「表示操作」へ改称） ---
const zoomGroup = el('div', {
  className: 'dr-zoom-group',
  attrs: { role: 'group', 'aria-label': '表示操作' },
});
const zoomOutBtn = el('button', {
  className: 'dr-btn',
  text: '－',
  attrs: { type: 'button', 'aria-label': '縮小する' },
});
const zoomResetBtn = el('button', {
  className: 'dr-btn dr-zoom-reset-btn',
  text: '100%',
  attrs: { type: 'button', 'aria-label': 'ズームを100%表示にリセットする', title: '読み込み時の表示に戻す' },
});
const zoomInBtn = el('button', {
  className: 'dr-btn',
  text: '＋',
  attrs: { type: 'button', 'aria-label': '拡大する' },
});
const zoomFitBtn = el('button', {
  className: 'dr-btn dr-zoom-fit-btn',
  text: '全体',
  attrs: {
    type: 'button',
    'aria-label': '図全体が収まるように表示する',
    title: '図全体が収まるように表示',
  },
});
zoomGroup.append(zoomOutBtn, zoomResetBtn, zoomInBtn, zoomFitBtn);

const canvasCardHeader = el('div', { className: 'dr-card-header' });
canvasCardHeader.append(
  canvasHeading,
  cardHeaderSpacer,
  charPickerDivider,
  headerActorGroup,
  headerActorDivider,
  headerStat,
  headerStatDivider,
  marqueeToggleBtn,
  marqueeToggleDivider,
  balloonToggleLabel,
  balloonToggleDivider,
  overlayToggleLabel,
  cardHeaderDivider,
  zoomGroup,
);

// round5: 旧dr-warning(span、toolbar内)をカード内の帯(div)へ変更。空文字時は:emptyでCSSが高さ0にする
const warningBanner = el('div', { className: 'dr-warning-strip', attrs: { role: 'alert' } });

// --- 再生コントロールバー（DESIGN.md §5.1 / §8.3 / §14 M2。round5: カードフッタへ移設。旧playerBar） ---
const cardFooter = el('div', { className: 'dr-card-footer' });

const playPauseBtn = el('button', {
  className: 'dr-btn-icon',
  text: '▶',
  attrs: { type: 'button', 'aria-label': '再生' },
});
// エッジ0本の図は再生不可（DESIGN.md §11: エッジ0本ケース）。図面ロード時に有効化する
playPauseBtn.disabled = true;

const seekbar = el('div', {
  className: 'dr-seekbar',
  attrs: {
    role: 'slider',
    tabindex: '0',
    'aria-label': '再生位置',
    'aria-valuemin': '0',
    'aria-valuemax': '0',
    'aria-valuenow': '0',
  },
});
const seekTrack = el('div', { className: 'dr-seekbar-track' });
const seekFill = el('div', { className: 'dr-seekbar-fill' });
const seekTicks = el('div', { className: 'dr-seekbar-ticks' });
const seekThumb = el('div', { className: 'dr-seekbar-thumb' });
seekTrack.append(seekFill, seekTicks, seekThumb);
seekbar.append(seekTrack);

const speedGroup = el('div', {
  className: 'dr-speed-group',
  attrs: { role: 'group', 'aria-label': '再生速度' },
});
const speedButtons: HTMLButtonElement[] = [];
for (const speed of SPEED_OPTIONS) {
  const btn = el('button', {
    className: 'dr-speed-btn',
    text: `${speed}x`,
    attrs: {
      type: 'button',
      'aria-label': `再生速度を${speed}倍にする`,
      'aria-pressed': String(speed === 1),
    },
  });
  speedButtons.push(btn);
  speedGroup.append(btn);
}

// round4: トラフィック数スライダー（全レーン共通）は撤去し、レーンごとの設定行
// （src/ui/routePanel.ts）へ移行した。cardFooterには再生速度（視聴速度・全レーン共通・
// GIF非反映）のみを残す。

const exportBtn = el('button', {
  className: 'dr-pill',
  text: 'GIFで保存',
  attrs: { type: 'button', 'aria-label': 'GIFとして書き出す' },
});
// 図面ロード前・エッジ0本の図では無効化する（DESIGN.md §11: エッジ0本ケース）
exportBtn.disabled = true;

cardFooter.append(playPauseBtn, seekbar, speedGroup, exportBtn);

// --- キャンバスカード（round5: 旧stageCol。ヘッダ/シートタブ/警告帯/ステージ/フッタを
// 1枚の白カードへ統合する。デザインモックの「構成図」カードに対応） ---
const stageCol = el('div', { className: 'dr-canvas-card' });
stageCol.append(canvasCardHeader, sheetTabs.root, warningBanner, stage, cardFooter);

const mainRow = el('div', { className: 'dr-main' });
// 初期状態（ファイル未ロード）ではdropzoneのみ表示する。showStage()/showDropzone()で
// stage.hiddenと連動して切り替える（round2: stageがmainRowの子になったため、
// mainRow自体も隠さないと空のflexボックスがdropzoneの下に残ってレイアウトが崩れる）。
mainRow.hidden = true;
mainRow.append(stageCol, routePanel.root);

root.append(topnav, dropzone, mainRow);
app.append(root);

// --- トースト通知（DESIGN.md §11: 壊れたXML/複数ページ/巨大図面 等。M5） ---
const toast = new Toast();
app.append(toast.root);

// --- 状態 ---
const debugOverlay = new DebugOverlay(debugCanvas);
const sceneRenderer = new OverlayRenderer(sceneCanvas);

let currentEdgePaths: EdgePath[] = [];
let currentTransform: ScreenTransform = { scale: 1, translate: { x: 0, y: 0 } };
// round3: 単一Timeline/RouteConfig(branchChoices)モデルを廃止し、レーン群(RouteConfig v2)＋
// buildLaneRuntimesが計算するレーンごとのランタイム(candidateEdges/numbering/timeline)に一本化。
let currentRouteConfig: RouteConfig = defaultRouteConfig([]);
let currentLaneRuntimes: LaneRuntime[] = [];
/** レーンごとの巡回番号をエッジidキーでマージしたもの（デバッグオーバーレイ・サイドバー共用） */
let currentNumbering: Map<string, number> = new Map();
/**
 * round13: 分岐点ノードの常時バッジ情報（要望3。key=nodeId）。currentNumberingと同じ更新規約
 * （rebuildRoute()内で1回だけ構築。シート切替はrebuildRoute経由で自動失効し、ファイルを手放す
 * リセットブロックでも明示クリアする）でキャッシュし、毎pointermoveの高頻度パスである
 * redrawDebugOverlayには計算を持ち込まない。
 */
let currentBranchBadges: Map<string, NodeBranchBadge> = new Map();
/** エッジがどのレーン(序数)に属するか（デバッグオーバーレイのバッジ色・複数レーン表記に使う） */
let currentLaneIndexByEdgeId: Map<string, number> = new Map();
/** エッジごとの経路状態（active=いずれかのレーンで走行対象／disabled=通行禁止）。デバッグオーバーレイの淡色表示に使う */
let currentRouteStatus: Map<string, EdgeRouteStatus> = new Map();
/** window.__dr.tourPlan後方互換用（lanes[0]の候補エッジ順） */
let currentTourPlan: TourPlan = { version: 2, edgeOrder: [] };
// キャラクター画像キャッシュ（characterId→OverlayCharacter）。グローバル既定キャラ・
// レーン別キャラの両方がこのキャッシュを共有する（同じキャラを二重ロードしないため）。
const characterCache = new Map<string, OverlayCharacter>();
let currentCharacter: OverlayCharacter | null = null;
// M3: GIF書き出し（DESIGN.md §14 M3）に必要な、現在ロード中の図面に依存する状態
let currentGraph: MxGraphLike | null = null;
let currentDiagramXml = '';
let currentFileNameBase = 'diagram';
// M5: 巨大図面（DESIGN.md §11）の判定結果。ExportDialogの解像度引き下げ提案に使う
let currentDiagramIsLarge = false;
// round2 機能D: fit由来の基準transform(currentTransform)は不変のまま、ユーザー操作の
// zoom/panをこの状態に持ち、effectiveTransform()で合成する。ファイル再ロード・リセットで初期値へ戻す
let viewState: ViewState = { zoom: 1, pan: { x: 0, y: 0 } };
// round2 機能A: extractNodeLabelsで抽出したノードid→表示名（サイドバーのラベル表示用）
let currentNodeLabels: Map<string, string> = new Map();
// round2 機能A: サイドバー行ホバー中のエッジid（デバッグオーバーレイのハイライトに連動）
let hoveredEdgeId: string | null = null;
// round4 機能A: extractNodeGeometriesで抽出したノード矩形一覧（ヒット判定・グレーアウト・選択枠に使う）
let currentNodeGeometries: NodeGeometry[] = [];
// round4 機能A: 接続エッジが1本以上あるノードid集合（クリック対象の絞り込み。飾り図形は無反応にする）
let nodesWithEdges: Set<string> = new Set();
// round4 機能A: 現在ポップオーバーで選択中のノードid（未選択はnull）。ファイル再ロード・
// リセット・シート切替（round4複数シート対応）で必ずクリアする（ノードidはファイル間・
// シート間で衝突しうるため持ち越し禁止）
let selectedNodeId: string | null = null;
// round10: 現在EdgePopoverで選択中のエッジid（未選択はnull）。ノード選択とは常に相互排他
// （selectNode/selectEdgeの両方でclearSelection()経由の一本化を徹底する）。
let selectedEdgeId: string | null = null;
/**
 * 選択中エッジの「弧長アンカー」（round10。統合設計書§2.2）。クリック射影点の弧長
 * （hitTestEdgeが返すarcLength）、未指定時はedge.length/2。ズーム/パン追従（applyViewState）・
 * rebuildRoute後の再配置の基準座標として使う真実源。selectEdge(edgeId, arc?)呼び出し時に
 * 一度だけ確定し、以後の選択中は再計算しない（クリック位置の記憶であって、現在のポインタ位置ではない）。
 */
let selectedEdgeAnchorArc: number | null = null;
/**
 * round12: 範囲選択（マーキー）で確定した複数エッジid（2本以上）。ノード選択(selectedNodeId)・
 * 単一エッジ選択(selectedEdgeId)とは常に相互排他（NONE/NODE/EDGE/MULTIの4状態は高々1つのみ
 * 真になる。計画書§3.3）。唯一の入口はselectEdges()。
 */
let selectedEdgeIds: ReadonlySet<string> | null = null;
/**
 * round12: MULTI選択エッジ群のモデル座標bbox（選択成立時に1回だけ計算・保持する真実源）。
 * SelectionBarのアンカー計算・applyViewStateでの追従再配置の両方がここを参照する
 * （nodeScreenRect/edgeAnchorScreenRectと同じ「都度再計算しない」設計）。
 */
let multiSelectBbox: { x: number; y: number; width: number; height: number } | null = null;
/**
 * round12: 範囲選択モード（ヘッダの「範囲選択」トグルボタンでON/OFF。ワンショット＝選択成立で
 * 自動OFF）。唯一の入口はsetMarqueeMode()（ボタンaria-pressed・stageの.dr-marquee-modeクラス・
 * window.__dr.marqueeModeの同期をそこへ一本化する）。
 */
let marqueeMode = false;
// レビュー指摘: handleFile()は複数の非同期処理をawaitするため、進行中に別のhandleFile呼び出しが
// 割り込む（サンプルボタン押下中にファイルをドロップする等）と、完了順によって新しい図面の
// diagramElが古い呼び出しに差し替えられ、破棄漏れ・グローバル状態の取り違えが起きる。
// handleFile呼び出しごとに世代を採番し、await復帰時に自分が最新世代でなければ即座に
// 後片付け(destroy)してreturnすることで多重ロードの競合を防ぐ。
let loadGeneration = 0;

// --- round4: 複数シート状態 -------------------------------------------------------
// sheets[]がシートごとの永続状態（RouteConfig/ViewState/レンダリング結果）を持つ。
// activeSheetIndex=-1は「まだどのシートもアクティブ化していない」ことを表す番兵値
// （0だと「新規ロード直後にactivateSheet(0)を呼ぶと"既にアクティブ"扱いでno-opになる」
// バグを生むため、0とは意図的に区別する）。
let sheets: SheetState[] = [];
let activeSheetIndex = -1;
/**
 * round: 「サンプルを試す」経由のロード中のみtrueにするフラグ。handleFile()冒頭でセットし、
 * 最初のactivateSheet(0)完了直後にfalseへ戻す（1ファイルにつき最初のシート化のみへ限定し、
 * タブ切替や2ページ目以降のactivateSheetには影響させないため）。ALBノードのbranchMode初期値
 * シード（SAMPLE_ALB_NODE_ID）の適用条件としてのみ参照する。
 */
let pendingSampleSeed = false;
// activateSheetの呼び出しごと（同期/非同期パス問わず）に採番する世代トークン。
// 「後から呼ばれた切替が先に完了する」インターリーブが起きても、先行した古い呼び出しが
// 自分の世代の陳腐化を検知して状態適用を諦められる。destroyAllSheets（ファイル再ロード）も
// 加算するため、ファイル再ロード・シート切替のどちらの競合も同じ仕組みで弾ける。
let sheetLoadGeneration = 0;
// 同一シートへのactivateSheet多重呼び出し（E2E連打等）をガードする（レンダリング中フラグ集合）。
// 通常のタブクリックはsheetTabs.setEnabled(false)で入口自体を塞ぐため、これは
// window.__dr.setActiveSheet経由の直接呼び出し等、UIを介さない多重呼び出しへの保険。
const renderingSheets = new Set<SheetState>();

function setStatus(message: string): void {
  status.textContent = message;
}

/**
 * GraphViewerAdapterのgetState null警告（DESIGN.md §11: 「getStateがnullのエッジ」）を
 * バナー表示＋console.warn列挙する。件数を画面通知しつつ、詳細（対象id）はコンソールへ
 * （「内部API破壊の早期警報」としてidを追いやすくする）。
 */
function setEdgeWarningBanner(warnings: EdgeWarning[]): void {
  if (warnings.length === 0) {
    warningBanner.textContent = '';
    return;
  }
  warningBanner.textContent = `${warnings.length}本の矢印を読み込めませんでした（詳細はコンソール参照）`;
  console.warn(
    '[Diagram Runner] edges skipped (getState null or insufficient absolutePoints)',
    warnings,
  );
}

/**
 * fit由来の基準transform(currentTransform)にユーザーのズーム/パン(viewState)を合成した
 * 実効Transform（round2 機能D）。デバッグオーバーレイ・演出オーバーレイの両方がこれを使うことで、
 * SVG(CSS transform)・キャラ(canvas)・デバッグ番号(canvas)の3層のズーム/パンが常に一致する。
 */
function effectiveTransform(): ScreenTransform {
  return composeViewTransform(currentTransform, viewState);
}

function redrawDebugOverlay(): void {
  // 描画バッファはcanvas自身のCSS表示ボックス(=.dr-stage全体)に合わせる。
  // diagramElはGraphViewerが内容サイズ(例1033x658)へ縮めるため、それを使うと
  // バッファ(内容サイズ)とcanvasのCSS表示box(ステージ全幅)が食い違い、
  // ブラウザがバッファを引き伸ばして折れ線・順序番号が実エッジからずれる。
  debugOverlay.resize(debugCanvas.clientWidth, debugCanvas.clientHeight);
  debugOverlay.draw(currentEdgePaths, effectiveTransform(), {
    status: currentRouteStatus,
    highlightEdgeId: hoveredEdgeId,
    // round10: 選択中エッジは重めのハイライト（drawHighlight）で描く。ホバーとは別スタイル
    selectedEdgeId,
    numbering: currentNumbering,
    laneIndexByEdgeId: currentLaneIndexByEdgeId,
    laneCount: currentLaneRuntimes.length,
    // round4 機能A: 除外グレーアウト・選択枠はデバッグ表示のON/OFFと独立に常時描画される
    nodeAnnotations: {
      geometries: currentNodeGeometries,
      excludedNodeIds: currentRouteConfig.excludedNodeIds,
      selectedNodeId,
      // round13: 分岐バッジ（要望3）。rebuildRoute()内で構築済みのキャッシュを渡すだけ
      branchBadges: currentBranchBadges,
    },
    // round12: マーキードラッグ中はライブプレビュー（ヒット中エッジ集合＋矩形）を、
    // それ以外はMULTI確定選択（selectedEdgeIds）を同じフィールドで描く（計画書§3.1/§3.3。
    // ドラッグ中は矩形自体が毎moveで動くため、呼び出し元（pointermove）は毎回このredrawDebugOverlay
    // 経由でdraw()し直す）。
    multiSelectedEdgeIds: marqueeDragging ? new Set(marqueeHitEdgeIds) : selectedEdgeIds,
    marqueeScreenRect: marqueeDragging ? marqueeScreenRectLive : null,
  });
}

/** レーンのシード（round3計画§2: laneSeed = (DEFAULT_SEED ^ hashToSeed(lane.id)) >>> 0） */
function laneSeed(laneId: string): number {
  return (SEED ^ hashToSeed(laneId)) >>> 0;
}

/** レーンの既定キャラを解決する。characterId未指定(null)ならグローバル既定キャラに追従する */
function resolveLaneCharacter(lane: LaneDef): OverlayCharacter | null {
  if (lane.characterId == null) return currentCharacter;
  return characterCache.get(lane.characterId) ?? null;
}

function renderSceneFrame(t: number): void {
  sceneRenderer.resize(sceneCanvas.clientWidth, sceneCanvas.clientHeight);
  const hasAnyTimeline = currentLaneRuntimes.some((rt) => rt.timelines.some((tl) => tl.segments.length > 0));
  if (!hasAnyTimeline) {
    const ctx = sceneCanvas.getContext('2d');
    ctx?.clearRect(0, 0, sceneCanvas.width, sceneCanvas.height);
    return;
  }
  // round5: レーンごとにtimelines[]（同時分岐のトラック群）をシード共通でsceneAtし、
  // scenes: Scene[]として渡す（分裂前のトレイル揺らぎまで完全一致させ「1体に見える」を保つため）。
  // round7: 交互ノードのラウンドロビン分割トラックにはtrackActorOffsets[k]（actor位相の
  // 事前計算列）を渡す。null（従来の連結トラック）はactorCountからの等間隔計算にフォールバックする。
  const items: LaneRenderItem[] = currentLaneRuntimes.map((rt, index) => ({
    scenes: rt.timelines.map((tl, k) =>
      sceneAt(t, tl, laneSeed(rt.lane.id), rt.effectiveActorCount, rt.trackActorOffsets[k] ?? undefined),
    ),
    character: resolveLaneCharacter(rt.lane),
    isPrimary: index === 0,
  }));
  sceneRenderer.draw(items, effectiveTransform(), {
    edgePaths: currentEdgePaths,
    time: t,
    showBalloons: balloonsVisible,
  });
}

/**
 * ユーザーのズーム/パン状態(viewState)をSVG(CSS transform)へ反映し、canvas2枚を再描画する
 * （round2 機能D）。GIF書き出しはこのviewStateを一切参照しない独立パイプラインのため、
 * 常に「全体をfitで書き出す」挙動になる（仕様。DESIGN.md round2計画参照）。
 * round4: 呼ばれるたびにviewStateをアクティブシートへ書き戻す（同期点。複数シート対応の
 * 設計判断: 「切替時にまとめて保存」ではなく「触れる箇所すべてで毎回同期」にすることで、
 * リセット・再ロード等どの離脱経路でも取りこぼしなく整合させる）。
 */
function applyViewState(): void {
  const activeSheet = sheets[activeSheetIndex];
  if (activeSheet) activeSheet.viewState = viewState;
  // round4: ファイル未ロード・シート未アクティブ化時はdiagramElがnullなので、
  // スタイル適用だけスキップする（ズームリセット表示・オーバーレイ再描画は行っても無害なため続行する）
  if (diagramEl) {
    diagramEl.style.transformOrigin = '0 0';
    diagramEl.style.transform = `translate(${viewState.pan.x}px, ${viewState.pan.y}px) scale(${viewState.zoom})`;
  }
  zoomResetBtn.textContent = `${Math.round(viewState.zoom * 100)}%`;
  redrawDebugOverlay();
  renderSceneFrame(player.getTime());
  // round4 機能A: ポップオーバーが開いていればズーム/パンに追従させる（開いたまま。パン昇格はしない）
  if (selectedNodeId != null) {
    const rect = nodeScreenRect(selectedNodeId);
    if (rect) nodePopover.reposition(rect, { width: stage.clientWidth, height: stage.clientHeight });
  }
  // round10: エッジポップオーバーも選択中なら弧長アンカー（selectedEdgeAnchorArc）へ追従させる
  if (selectedEdgeId != null) {
    const rect = edgeAnchorScreenRect(selectedEdgeId, selectedEdgeAnchorArc);
    if (rect) edgePopover.reposition(rect, { width: stage.clientWidth, height: stage.clientHeight });
  }
  // round12: SelectionBarもMULTI選択中ならbboxアンカーへズーム/パン追従させる（同列の同期点）
  if (selectedEdgeIds != null) {
    const rect = multiSelectAnchorScreenRect();
    if (rect) selectionBar.reposition(rect, { width: stage.clientWidth, height: stage.clientHeight });
  }
}

function updateSeekUI(t: number): void {
  const total = player.getTotalDuration();
  const fraction = total > 0 ? Math.min(1, Math.max(0, t / total)) : 0;
  seekFill.style.width = `${fraction * 100}%`;
  seekThumb.style.left = `${fraction * 100}%`;
  seekbar.setAttribute('aria-valuenow', t.toFixed(2));
  seekbar.setAttribute('aria-valuemax', total.toFixed(2));
}

function updatePlayPauseUI(): void {
  const playing = player.isPlaying();
  playPauseBtn.textContent = playing ? '⏸' : '▶';
  playPauseBtn.setAttribute('aria-label', playing ? '一時停止' : '再生');
}

function updateSpeedUI(): void {
  const speed = player.getSpeed();
  speedButtons.forEach((btn, i) => {
    btn.setAttribute('aria-pressed', String(SPEED_OPTIONS[i] === speed));
  });
}

/** シークバーの目盛りはプライマリレーン(lanes[0])のエッジラベルを表示する（round3の簡略仕様） */
function updateSeekTicks(timeline: Timeline): void {
  seekTicks.replaceChildren();
  if (timeline.totalDuration <= 0) return;
  for (const seg of timeline.segments) {
    if (seg.kind !== 'edge') continue;
    const fraction = seg.t0 / timeline.totalDuration;
    const label = seg.edge.label || seg.edge.id;
    const tick = el('span', {
      className: 'dr-seekbar-tick',
      // ticks自体はシークバー(role=slider)に内包される装飾的なホバー要素のため、
      // スクリーンリーダーには公開しない（値はseekbar本体のaria-valuenow等で伝わる）
      attrs: { 'data-tooltip': label, title: label, 'aria-hidden': 'true' },
    });
    tick.style.left = `${fraction * 100}%`;
    seekTicks.append(tick);
  }
}

/**
 * round11 要望5: ヘッダの「1周 X.X秒」チップを更新する（同期点方式。applyViewStateの
 * ズーム%更新と同じ流儀）。player.setTotalDuration()を呼んだ箇所には必ずこの関数呼び出しを
 * 隣接させる規約（現状の呼び出し元はrebuildRouteとresetBtnハンドラの2箇所）。
 * total<=0（未ロード・全エッジ除外等）はチップごと隠す。
 */
function updateHeaderStats(): void {
  const total = player.getTotalDuration();
  const show = total > 0;
  headerStat.hidden = !show;
  headerStatDivider.hidden = !show;
  headerStatValue.textContent = show ? `${total.toFixed(1)}秒` : '';
}

/**
 * round14: ヘッダの「全体のキャラ数」ステッパーの唯一の生成・保持元（round14レビュー修正）。
 * updateHeaderActorCount()が初回呼び出し時にcreateTrafficStepperで1回だけ生成し、
 * headerActorGroupへ追加する。以降はこの参照を使い回して値・disabledだけを差分更新する
 * （DOM構造を再生成しないことでフォーカス喪失を防ぐ）。
 */
let headerActorStepper: TrafficStepperHandle | null = null;

/**
 * round14: ヘッダの「全体のキャラ数」ステッパーを更新する（updateHeaderStatsと同じ隣接同期点規約。
 * 呼び出し元はrebuildRoute・resetBtnハンドラ・モジュール初期化時の3箇所）。
 * CharPickerと同じく図面未ロード時も常時表示するが、currentEdgePaths.length === 0の間は
 * marqueeToggleBtnと同じ流儀でステッパーの±ボタンをdisabled化する。
 * round14レビュー修正: ±押下→rebuildRoute経由のこの関数呼び出しでDOMを丸ごと再構築すると、
 * 押下直後のボタン自身が破棄されフォーカスを失っていたため、初回のみ生成し以降は
 * 値のtextContentと±ボタンのdisabledのみを更新する差分更新方式へ変更した。
 */
function updateHeaderActorCount(): void {
  const count = currentRouteConfig.defaultActorCount;
  const noEdges = currentEdgePaths.length === 0;
  if (!headerActorStepper) {
    headerActorStepper = createTrafficStepper('全体のキャラ数', count, (c) => setDefaultActorCountAction(c));
    headerActorGroup.append(headerActorStepper.root);
  } else {
    headerActorStepper.valueEl.textContent = String(count);
  }
  headerActorStepper.decBtn.disabled = noEdges || count <= TRAFFIC_COUNT_MIN;
  headerActorStepper.incBtn.disabled = noEdges || count >= TRAFFIC_COUNT_MAX;
}

// --- Player配線（DESIGN.md §8.3） ---
const player = new Player({
  totalDuration: 0,
  onChange: () => {
    updatePlayPauseUI();
    updateSpeedUI();
  },
});
player.setOnTick((t) => {
  updateSeekUI(t);
  renderSceneFrame(t);
});

/**
 * エッジ0本、または経路編集の結果全レーンのTimelineが空の場合は再生・書き出し不可にする
 * （DESIGN.md §11のエッジ0本ケースを、round3のレーンモデルに一般化）。
 */
function updateControlsEnabled(): void {
  const hasAnyTimeline = currentLaneRuntimes.some((rt) => rt.timelines.some((tl) => tl.segments.length > 0));
  const disabled = currentEdgePaths.length === 0 || !hasAnyTimeline;
  exportBtn.disabled = disabled;
  playPauseBtn.disabled = disabled;
  // round12: 範囲選択ボタンはエッジ0本の間だけ無効化する（走行可否＝hasAnyTimelineは問わない。
  // 計画書§3.2）。無効化した瞬間にモードONなら強制OFFにする（選択できないのにcrosshair
  // カーソルだけ残る事故を防ぐ）。
  const marqueeDisabled = currentEdgePaths.length === 0;
  marqueeToggleBtn.disabled = marqueeDisabled;
  if (marqueeDisabled && marqueeMode) setMarqueeMode(false);
}

/**
 * ノード表示名（サイドバー・ポップオーバー共通のフォールバック規則。round5 branchOptionLabel用）。
 * ラベル空・不明の場合はidの先頭8文字にフォールバックする（routePanel.tsのnodeDisplayNameと同じ規則）。
 */
function nodeDisplayNameForBranch(nodeId: string | null): string {
  if (!nodeId) return '(不明)';
  const label = currentNodeLabels.get(nodeId);
  if (label) return label;
  return nodeId.length > 8 ? `${nodeId.slice(0, 8)}…` : nodeId;
}

/**
 * 「〈X〉だけ流す」の表示ラベルの真実源（round5）。edge.labelがあればそれを使い、
 * 無ければ行き先ノード名で表現する。RoutePanel/NodePopover双方に構築済みのoptions配列として
 * 渡すことで、表示揺れをなくす（round5計画書の設計判断）。
 */
function branchOptionLabel(edge: EdgePath): string {
  if (edge.label) return `${edge.label}だけ流す`;
  return `→ ${nodeDisplayNameForBranch(edge.targetId)}だけ流す`;
}

/**
 * エッジの表示ラベル（round: 並走トグルの「〈直前エッジ名〉と並走させる」に使う）。
 * edge.labelがあればそれ、無ければ「A → B」（EdgePopoverのapplyDataのprimaryLabel計算と揃える）。
 */
function edgePrimaryLabel(edge: EdgePath): string {
  return edge.label || `${nodeDisplayNameForBranch(edge.sourceId)} → ${nodeDisplayNameForBranch(edge.targetId)}`;
}

/** 分岐点nodeIdの「〈X〉だけ流す」選択肢一覧（枝数分。findBranchPoints由来のoutgoingEdgeIds順） */
function buildBranchOptions(nodeId: string): { edgeId: string; label: string }[] {
  const branchPoint = findBranchPoints(currentEdgePaths).find((b) => b.nodeId === nodeId);
  if (!branchPoint) return [];
  const edgesById = new Map(currentEdgePaths.map((e) => [e.id, e] as const));
  const options: { edgeId: string; label: string }[] = [];
  for (const id of branchPoint.outgoingEdgeIds) {
    const edge = edgesById.get(id);
    if (edge) options.push({ edgeId: edge.id, label: branchOptionLabel(edge) });
  }
  return options;
}

/** currentLaneRuntimesからRoutePanelData（レーン×行データ）を組み立てる */
function buildRoutePanelData(): RoutePanelData {
  const edgesById = new Map(currentEdgePaths.map((e) => [e.id, e] as const));
  const lanes: RoutePanelLaneData[] = currentLaneRuntimes.map((rt, laneIndex) => {
    const candidateIds = new Set(rt.candidateEdges.map((e) => e.id));
    const runnableIds = new Set(rt.runnableEdges.map((e) => e.id));
    // round: ∥マーク表示用の実効並走グループメンバー集合（椿レビュー指摘）。生フラグ
    // （currentRouteConfig.parallelEdgeIds）そのままではなく、buildLaneRuntimesが並走トラックを
    // 構築する際に使うのと同じcomputeParallelGroups（runnableEdges基準）の結果を使う。並べ替えで
    // 直前の走行対象エッジが無くなった（スロットリーダー化した）フラグ付きエッジは、実際には
    // 並走グループを形成しないため∥を出さない（「マークが出てるのに並走してない」誤表示の解消）。
    const parallelGroupMemberIds = new Set(
      computeParallelGroups(rt.runnableEdges, currentRouteConfig.parallelEdgeIds).flat(),
    );
    const rows: RoutePanelRow[] = [];
    for (const id of rt.lane.edgeIds) {
      const edge = edgesById.get(id);
      if (!edge) continue;
      rows.push({
        edge,
        number: rt.numbering.get(id) ?? null,
        disabled: currentRouteConfig.disabledEdgeIds.has(id),
        endAction: currentRouteConfig.endActions.get(id) ?? null,
        // round4 機能A: ノード除外由来の実効通行禁止（disabledEdgeIdsとは独立集合）
        excludedByNode: laneEdgeTouchesExcludedNode(edge, currentRouteConfig.excludedNodeIds),
        // round5: 上流ノードの'{ only: edgeId }'選択で非選択枝・その専属下流になり走行対象外か
        blockedByBranch: candidateIds.has(id) && !runnableIds.has(id),
        // round: 並走の実効表示（バッジ横「∥」マーク用）。真実源はparallelGroupMemberIds
        // （computeParallelGroups結果）であり、生フラグそのままではない（椿レビュー指摘）。
        parallel: parallelGroupMemberIds.has(id),
      });
    }
    return { def: rt.lane, laneIndex, rows, effectiveActorCount: rt.effectiveActorCount };
  });

  // round13: 分岐スイッチ本体はキャンバス常時バッジ＋NodePopoverへ一本化したため、
  // findBranchPointsの結果はサマリー行「分岐N」の集計材料としてのみ残す
  // （branchModes/branchOptionsByNode/branchEffectiveNodeIdsはRoutePanelData側から廃止）。
  const branchPoints = findBranchPoints(currentEdgePaths);

  // round10: サマリー行（有効N/M本・レーン数・分岐数）の集計値。実効数の定義はlanes.tsの
  // edgeTouchesExcludedNode判定と一致させる（disabledEdgeIds＋ノード除外実効無効の両方を引く。
  // 分岐{only}による停止は含めない。統合設計書§2.3「特に注意」）。
  const totalEdges = lanes.reduce((sum, l) => sum + l.rows.length, 0);
  const activeEdges = lanes.reduce(
    (sum, l) => sum + l.rows.filter((r) => !r.disabled && !r.excludedByNode).length,
    0,
  );

  return {
    lanes,
    characters: window.__dr.characters ?? [],
    nodeLabels: currentNodeLabels,
    excludedNodeIds: currentRouteConfig.excludedNodeIds,
    summary: { totalEdges, activeEdges, laneCount: lanes.length, branchCount: branchPoints.length },
  };
}

/**
 * round13: 分岐バッジの略記ラベル（要望3）。branchModeDisplayLabel（表示用フルラベル。下記）と
 * 同じBranchModeの真実源から、キャンバス常時バッジ用に1〜2文字へ圧縮する。warnの'!'前置は
 * buildBranchBadges側が行う（overlayはラベル解決を持たない既存流儀に合わせ、ここでは
 * モードだけから純粋にラベルを組み立てる）。
 */
function branchBadgeLabel(mode: BranchMode): string {
  if (mode === 'sequential') return '順';
  if (mode === 'alternate') return '交';
  if (mode === 'simultaneous') return '同';
  const onlyEdge = currentEdgePaths.find((e) => e.id === mode.only);
  const target = onlyEdge?.label || nodeDisplayNameForBranch(onlyEdge?.targetId ?? null);
  // round13レビュー修正: target.slice(0,5)はUTF-16コード単位での切り詰めのため、絵文字等の
  // サロゲートペア文字がある場合に文字の途中で分割され得た。Array.fromでコードポイント単位の
  // 配列にしてからsliceすることで、文字の途中で切れないようにする。
  const codePoints = Array.from(target);
  const truncated = codePoints.length > 5 ? `${codePoints.slice(0, 5).join('')}…` : target;
  return `→${truncated}`;
}

/**
 * round13: 分岐点ノードの常時バッジ情報を構築する（要望3）。rebuildRoute()内で1回だけ呼び、
 * currentBranchBadgesへキャッシュする（currentNumberingと同じ更新規約）。
 */
function buildBranchBadges(): Map<string, NodeBranchBadge> {
  const branchPoints = findBranchPoints(currentEdgePaths);
  const effectiveNodeIds = computeEffectiveBranchNodes(currentLaneRuntimes);
  const badges = new Map<string, NodeBranchBadge>();
  for (const b of branchPoints) {
    const mode = currentRouteConfig.branchModes.get(b.nodeId) ?? 'sequential';
    const warn = !effectiveNodeIds.has(b.nodeId);
    const label = warn ? `!${branchBadgeLabel(mode)}` : branchBadgeLabel(mode);
    badges.set(b.nodeId, { label, warn, isDefault: mode === 'sequential' });
  }
  return badges;
}

/**
 * round7: nodeIdに出入りするトラフィック（接続エッジ）をインバウンド/アウトバウンドへ分類して返す。
 * 列挙順はcurrentRouteConfig.lanesの順→各lane.edgeIdsの順（サイドバーのレーン表示と同順にする）。
 * どのレーンにも属さない接続エッジは安全網としてlaneColor:nullで末尾に追加する
 * （通常のRouteConfig操作では起きないが、念のための取りこぼし防止）。
 * 分類はedge.targetId===nodeIdならinbound（自己ループも自然にinboundへ入り、
 * 「終了アクションはこのノードで再生される」という仕様と一致する）、それ以外で
 * edge.sourceId===nodeIdならoutbound。
 */
function buildNodePopoverTrafficRows(
  nodeId: string,
): { inbound: NodePopoverTrafficRow[]; outbound: NodePopoverTrafficRow[] } {
  const edgesById = new Map(currentEdgePaths.map((e) => [e.id, e] as const));
  const inbound: NodePopoverTrafficRow[] = [];
  const outbound: NodePopoverTrafficRow[] = [];
  const seenEdgeIds = new Set<string>();

  const pushRow = (edge: EdgePath, laneColor: string | null): void => {
    const peerId = edge.targetId === nodeId ? edge.sourceId : edge.targetId;
    const row: NodePopoverTrafficRow = {
      edgeId: edge.id,
      label: edge.label,
      peerName: nodeDisplayNameForBranch(peerId),
      connectionText: `${nodeDisplayNameForBranch(edge.sourceId)} → ${nodeDisplayNameForBranch(edge.targetId)}`,
      laneColor,
      disabled: currentRouteConfig.disabledEdgeIds.has(edge.id),
      excludedByNode: laneEdgeTouchesExcludedNode(edge, currentRouteConfig.excludedNodeIds),
      endAction: currentRouteConfig.endActions.get(edge.id) ?? null,
    };
    if (edge.targetId === nodeId) inbound.push(row);
    else if (edge.sourceId === nodeId) outbound.push(row);
  };

  currentRouteConfig.lanes.forEach((lane, laneIndex) => {
    const color = LANE_COLORS[laneIndex % LANE_COLORS.length]!;
    for (const edgeId of lane.edgeIds) {
      const edge = edgesById.get(edgeId);
      if (!edge || (edge.sourceId !== nodeId && edge.targetId !== nodeId)) continue;
      seenEdgeIds.add(edgeId);
      pushRow(edge, color);
    }
  });

  for (const edge of currentEdgePaths) {
    if (seenEdgeIds.has(edge.id)) continue;
    if (edge.sourceId !== nodeId && edge.targetId !== nodeId) continue;
    pushRow(edge, null);
  }

  return { inbound, outbound };
}

/**
 * 現在選択中ノードのNodePopoverData（round4 機能A→round7でトラフィック行を主体に改訂）。
 * geometry未検出（陳腐化id等）ならnullを返す（呼び出し側の安全網用）。
 */
function buildNodePopoverData(nodeId: string): NodePopoverData | null {
  const geom = currentNodeGeometries.find((g) => g.id === nodeId);
  if (!geom) return null;
  const isBranchPoint = findBranchPoints(currentEdgePaths).some((b) => b.nodeId === nodeId);
  const branchEffectiveNodeIds = computeEffectiveBranchNodes(currentLaneRuntimes);
  const label = currentNodeLabels.get(nodeId);
  const nodeName = label || (nodeId.length > 8 ? `${nodeId.slice(0, 8)}…` : nodeId);
  const { inbound, outbound } = buildNodePopoverTrafficRows(nodeId);
  return {
    nodeId,
    nodeName,
    isBranchPoint,
    branchMode: currentRouteConfig.branchModes.get(nodeId) ?? 'sequential',
    branchOptions: isBranchPoint ? buildBranchOptions(nodeId) : [],
    branchEffective: branchEffectiveNodeIds.has(nodeId),
    inbound,
    outbound,
  };
}

/** 選択中ノードの矩形をスクリーン座標（stage内px）で返す。geometry未検出ならnull */
function nodeScreenRect(nodeId: string): ScreenRect | null {
  const geom = currentNodeGeometries.find((g) => g.id === nodeId);
  if (!geom) return null;
  const t = effectiveTransform();
  const topLeft = modelToScreen({ x: geom.x, y: geom.y }, t);
  const bottomRight = modelToScreen({ x: geom.x + geom.width, y: geom.y + geom.height }, t);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };
}

// --- round10: エッジ選択+EdgePopover（統合設計書§2.2） -----------------------------

/**
 * エッジが所属するレーンでの位置を返す（round10）。currentLaneRuntimes[].lane.edgeIdsは
 * resolveEffectiveLanes（lanes.ts）で正規化済みのため、disabled/ノード除外中のエッジも含めて
 * 必ずどこか1レーンに属する（buildLaneRuntimesの不変条件。candidateEdges/runnableEdgesとは違い
 * lane.edgeIds自体はフィルタされていない点に注意）。見つからない場合はnull（陳腐化id等の安全網）。
 */
function findEdgeLanePosition(
  edgeId: string,
): { laneIndex: number; laneId: string; laneName: string; laneColor: string; index: number; total: number } | null {
  for (let laneIndex = 0; laneIndex < currentLaneRuntimes.length; laneIndex++) {
    const lane = currentLaneRuntimes[laneIndex]!.lane;
    const index = lane.edgeIds.indexOf(edgeId);
    if (index >= 0) {
      return {
        laneIndex,
        laneId: lane.id,
        laneName: lane.name,
        laneColor: LANE_COLORS[laneIndex % LANE_COLORS.length]!,
        index,
        total: lane.edgeIds.length,
      };
    }
  }
  return null;
}

/** 分岐モードの表示ラベル（round10）。「〈X〉だけ流す」はbranchOptionLabelと同じ真実源で揃える */
function branchModeDisplayLabel(mode: BranchMode): string {
  if (mode === 'sequential') return '順番に流す';
  if (mode === 'alternate') return '交互に流す';
  if (mode === 'simultaneous') return '同時に流す';
  const onlyEdge = currentEdgePaths.find((e) => e.id === mode.only);
  return onlyEdge ? branchOptionLabel(onlyEdge) : `${mode.only}だけ流す`;
}

/**
 * 現在選択中エッジのEdgePopoverData（round10。統合設計書§2.2）。データ供給の唯一の真実源。
 * EdgePopover自身はRouteConfigに一切触れず、ここで解決済みの値だけを渡す。
 * レーン未検出（陳腐化id等）ならnull（呼び出し側の安全網用。selectEdge/rebuildRouteがclearSelection()する）。
 */
function buildEdgePopoverData(edgeId: string): EdgePopoverData | null {
  const edge = currentEdgePaths.find((e) => e.id === edgeId);
  if (!edge) return null;
  const position = findEdgeLanePosition(edgeId);
  if (!position) return null;

  const excludedByNode = laneEdgeTouchesExcludedNode(edge, currentRouteConfig.excludedNodeIds);
  let excludedNodeId: string | null = null;
  if (excludedByNode) {
    if (edge.sourceId != null && currentRouteConfig.excludedNodeIds.has(edge.sourceId)) {
      excludedNodeId = edge.sourceId;
    } else if (edge.targetId != null && currentRouteConfig.excludedNodeIds.has(edge.targetId)) {
      excludedNodeId = edge.targetId;
    }
  }

  const lanes = currentLaneRuntimes.map((rt, i) => ({
    id: rt.lane.id,
    name: rt.lane.name,
    color: LANE_COLORS[i % LANE_COLORS.length]!,
  }));

  // 分岐セクションは「sourceが実効分岐点」のときのみ（統合設計書§2.2のASCIIモック注記）。
  // 実効判定はNodePopoverのbranchEffectiveと同じcomputeEffectiveBranchNodesを真実源にする。
  const branchPoint =
    edge.sourceId != null ? findBranchPoints(currentEdgePaths).find((b) => b.nodeId === edge.sourceId) : undefined;
  const branchEffectiveNodeIds = computeEffectiveBranchNodes(currentLaneRuntimes);
  let branch: EdgePopoverData['branch'] = null;
  if (branchPoint && edge.sourceId != null && branchEffectiveNodeIds.has(edge.sourceId)) {
    const mode = currentRouteConfig.branchModes.get(edge.sourceId) ?? 'sequential';
    const isOnly = typeof mode === 'object' && mode !== null;
    branch = {
      sourceNodeId: edge.sourceId,
      sourceNodeName: nodeDisplayNameForBranch(edge.sourceId),
      modeLabel: branchModeDisplayLabel(mode),
      onlyThis: isOnly && mode.only === edgeId,
      blockedByOther: isOnly && mode.only !== edgeId,
    };
  }

  const laneEdgeIds = currentLaneRuntimes[position.laneIndex]!.lane.edgeIds;
  // 前後ナビ（EdgePopoverの◀▶）はlane.edgeIds（disabled等も含む見た目上の並び）基準のまま。
  const prevEdgeId = position.index > 0 ? (laneEdgeIds[position.index - 1] ?? null) : null;

  // round: 並走トグルの相手表示名。椿レビュー指摘: 実行時に実際に並走する相手は
  // computeParallelGroups（buildLaneRuntimes）と同じ基準＝runnableEdges（disabled/only除外後）の
  // 直前エッジで決まる。lane.edgeIds基準のprevEdgeIdだと、直前エッジがdisabled等でrunnableEdgesに
  // 存在しない場合に表示上の相手と実際の並走相手が食い違う（そのエッジは実際にはスロットリーダー
  // 扱いになり並走しない）。
  const runnableEdges = currentLaneRuntimes[position.laneIndex]!.runnableEdges;
  const selfRunnableIndex = runnableEdges.findIndex((e) => e.id === edgeId);
  const partnerEdge = selfRunnableIndex > 0 ? runnableEdges[selfRunnableIndex - 1] : undefined;

  return {
    edgeId,
    label: edge.label,
    connectionText: `${nodeDisplayNameForBranch(edge.sourceId)} → ${nodeDisplayNameForBranch(edge.targetId)}`,
    laneId: position.laneId,
    laneName: position.laneName,
    laneColor: position.laneColor,
    positionInLane: { index: position.index, total: position.total },
    disabled: currentRouteConfig.disabledEdgeIds.has(edgeId),
    parallel: {
      enabled: currentRouteConfig.parallelEdgeIds.has(edgeId),
      partnerLabel: partnerEdge ? edgePrimaryLabel(partnerEdge) : null,
    },
    excludedByNode,
    excludedNodeId,
    excludedNodeName: excludedNodeId ? nodeDisplayNameForBranch(excludedNodeId) : null,
    endAction: currentRouteConfig.endActions.get(edgeId) ?? null,
    lanes,
    branch,
    nav: {
      prevEdgeId,
      nextEdgeId: position.index < position.total - 1 ? (laneEdgeIds[position.index + 1] ?? null) : null,
    },
  };
}

/**
 * 選択中エッジのアンカー矩形（弧長arcの位置）をスクリーン座標で返す（round10）。
 * ノード用のnodeScreenRectと違い、幅/高さ0の縮退矩形（クリックした線の最近傍点そのもの）になる。
 * arc未指定時はedge.length/2（設計書の弧長アンカー既定値）。エッジ未検出ならnull。
 */
function edgeAnchorScreenRect(edgeId: string, arc: number | null): ScreenRect | null {
  const edge = currentEdgePaths.find((e) => e.id === edgeId);
  if (!edge) return null;
  const targetArc = arc != null ? clamp(arc, 0, edge.length) : edge.length / 2;
  const modelPt = pointAtPolyline(edge.points, targetArc).point;
  const screenPt = modelToScreen(modelPt, effectiveTransform());
  return { x: screenPt.x, y: screenPt.y, width: 0, height: 0 };
}

/**
 * エッジidの現在の画面上の弧長中点（stage相対px。round10 E2E用、window.__dr.edgeScreenPoint）。
 * selectedEdgeAnchorArcとは独立に、常にedge.length/2の位置を返す（nodeScreenRectと同じ
 * 「実在エッジを実クリックするための代表点」という役割のため、選択状態に依存させない）。
 * エッジ未検出はnull。
 */
function edgeScreenPoint(edgeId: string): { x: number; y: number } | null {
  const edge = currentEdgePaths.find((e) => e.id === edgeId);
  if (!edge) return null;
  const modelPt = pointAtPolyline(edge.points, edge.length / 2).point;
  return modelToScreen(modelPt, effectiveTransform());
}

/**
 * round12: MULTI選択状態だけをクリアする内部ヘルパー。clearSelection()、およびselectNode/
 * selectEdgeの相互排他ブロック（NODE/EDGE/MULTIの4状態は高々1つのみ真になる）から呼ぶ。
 */
function clearMultiSelection(): void {
  selectedEdgeIds = null;
  multiSelectBbox = null;
  selectionBar.hide();
  window.__dr.selectedEdgeIds = null;
}

/**
 * 選択状態を一括クリアする（round10。統合設計書§2.2「clearSelection()一本化」。round12で
 * MULTI状態のクリアを追加）。ノード/エッジ/複数エッジどの選択・ポップオーバー/バーも閉じ、
 * サイドバーハイライト・ホバーハイライトも消す唯一の入口。外側クリック/Esc/シート切替/
 * リセット/ファイル再ロード/rebuildRouteのデータ陳腐化分岐など、選択を手放す全経路から呼ぶ
 * （round7の残留ハイライト対策=hoveredEdgeIdクリアも含む）。
 */
function clearSelection(): void {
  selectedNodeId = null;
  selectedEdgeId = null;
  selectedEdgeAnchorArc = null;
  nodePopover.hide();
  edgePopover.hide();
  routePanel.highlightNode(null);
  routePanel.highlightEdge(null);
  hoveredEdgeId = null;
  window.__dr.selectedEdgeId = null;
  clearMultiSelection();
  redrawDebugOverlay();
}

/**
 * ノード選択状態を更新する（round4 機能A→round10でエッジ選択との相互排他を追加）。
 * nodeId=nullはclearSelection()に委譲する。ポップオーバー表示・サイドバーハイライト・
 * デバッグオーバーレイの選択枠を同期させる唯一の入口。
 */
function selectNode(nodeId: string | null): void {
  if (nodeId == null) {
    clearSelection();
    return;
  }
  // round10: エッジ選択との相互排他（常に高々1選択）。round12: MULTI選択とも相互排他
  selectedEdgeId = null;
  selectedEdgeAnchorArc = null;
  edgePopover.hide();
  routePanel.highlightEdge(null);
  window.__dr.selectedEdgeId = null;
  clearMultiSelection();

  const data = buildNodePopoverData(nodeId);
  const rect = nodeScreenRect(nodeId);
  if (!data || !rect) {
    // geometry未検出（陳腐化id等）の安全網: 選択自体を諦める
    clearSelection();
    return;
  }
  selectedNodeId = nodeId;
  nodePopover.show(data, rect, { width: stage.clientWidth, height: stage.clientHeight });
  routePanel.highlightNode(nodeId);
  redrawDebugOverlay();
}

/**
 * エッジ選択状態を更新する（round10。統合設計書§2.2の唯一の入口）。edgeId=nullは
 * clearSelection()に委譲する。argはクリック射影点の弧長（hitTestEdgeのarcLength）で、
 * 未指定時はedge.length/2（選択アンカーの真実源=selectedEdgeAnchorArcとして保持する）。
 */
function selectEdge(edgeId: string | null, arc?: number): void {
  if (edgeId == null) {
    clearSelection();
    return;
  }
  // round10: ノード選択との相互排他（常に高々1選択）。round12: MULTI選択とも相互排他
  selectedNodeId = null;
  nodePopover.hide();
  routePanel.highlightNode(null);
  clearMultiSelection();

  const edge = currentEdgePaths.find((e) => e.id === edgeId);
  const data = edge ? buildEdgePopoverData(edgeId) : null;
  if (!edge || !data) {
    // 陳腐化id等の安全網: 選択自体を諦める
    clearSelection();
    return;
  }
  const resolvedArc = arc != null ? clamp(arc, 0, edge.length) : edge.length / 2;
  const rect = edgeAnchorScreenRect(edgeId, resolvedArc);
  if (!rect) {
    clearSelection();
    return;
  }
  selectedEdgeId = edgeId;
  selectedEdgeAnchorArc = resolvedArc;
  window.__dr.selectedEdgeId = edgeId;
  edgePopover.show(data, rect, { width: stage.clientWidth, height: stage.clientHeight });
  // round10: サイドバーの該当行もハイライト＋所属レーン自動展開する（統合設計書§2.3）
  routePanel.highlightEdge(edgeId);
  redrawDebugOverlay();
}

/**
 * round12: MULTI選択エッジ群のSelectionBarアンカー矩形（multiSelectBboxをmodelToScreenで
 * 射影したスクリーン座標）。nodeScreenRect/edgeAnchorScreenRectと同じ役割。未選択ならnull。
 */
function multiSelectAnchorScreenRect(): ScreenRect | null {
  if (!multiSelectBbox) return null;
  const t = effectiveTransform();
  const topLeft = modelToScreen({ x: multiSelectBbox.x, y: multiSelectBbox.y }, t);
  const bottomRight = modelToScreen(
    { x: multiSelectBbox.x + multiSelectBbox.width, y: multiSelectBbox.y + multiSelectBbox.height },
    t,
  );
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };
}

/**
 * 複数エッジ選択の唯一の入口（round12計画書§3.3）。currentEdgePathsに現存するid分だけへ
 * filterしてから0/1/≥2本で分岐する:
 * - 0本: clearSelection()（空振り=空クリックと同義。既存の単一選択があればそれも含めて手放す）
 * - 1本: selectEdge(id)へ縮退委譲する（EdgePopoverが開く。意図的にMULTIへ昇格しない。
 *   囲んだのに単一ポップオーバーが開く意外性より、単一選択UXとの一貫性を優先する設計判断）
 * - ≥2本: MULTI。ノード/単一エッジ選択と相互排他し、bboxを1回だけ計算してSelectionBarを表示する
 */
function selectEdges(ids: readonly string[]): void {
  const validIds = new Set(currentEdgePaths.map((e) => e.id));
  const filtered = ids.filter((id) => validIds.has(id));

  if (filtered.length === 0) {
    clearSelection();
    return;
  }
  if (filtered.length === 1) {
    selectEdge(filtered[0]!);
    return;
  }

  // round12: ノード/単一エッジ選択との相互排他（NONE/NODE/EDGE/MULTIは高々1つのみ真になる）
  selectedNodeId = null;
  nodePopover.hide();
  routePanel.highlightNode(null);
  selectedEdgeId = null;
  selectedEdgeAnchorArc = null;
  edgePopover.hide();
  routePanel.highlightEdge(null);
  window.__dr.selectedEdgeId = null;

  const idSet = new Set(filtered);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const edge of currentEdgePaths) {
    if (!idSet.has(edge.id)) continue;
    for (const p of edge.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  // 安全網: 選択されたエッジが1点もmodel座標を持たない縮退ケース(通常発生しない)は原点0x0矩形にする
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  selectedEdgeIds = idSet;
  multiSelectBbox = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  window.__dr.selectedEdgeIds = filtered.slice();

  const laneOptions: SelectionBarLaneOption[] = currentLaneRuntimes.map((rt, i) => ({
    id: rt.lane.id,
    name: rt.lane.name,
    color: LANE_COLORS[i % LANE_COLORS.length]!,
  }));
  // round12レビュー: 選択エッジ全部が同一レーンに属する場合のみ、そのレーンidをcurrentLaneIdとして
  // SelectionBarへ渡す（該当チップを現在レーン扱いで押下不能化する。複数レーンにまたがる場合はnull＝
  // 従来どおり全チップ有効）。
  const filteredLaneIds = new Set<string | null>(filtered.map((id) => findEdgeLanePosition(id)?.laneId ?? null));
  const currentLaneId =
    filteredLaneIds.size === 1 && !filteredLaneIds.has(null) ? [...filteredLaneIds][0]! : null;
  const anchor = multiSelectAnchorScreenRect() ?? { x: 0, y: 0, width: 0, height: 0 };
  selectionBar.show(
    filtered.length,
    laneOptions,
    anchor,
    { width: stage.clientWidth, height: stage.clientHeight },
    currentLaneId,
  );
  redrawDebugOverlay();
}

/**
 * round12 E2E用（window.__dr.selectEdgesInRect）: stage相対pxの矩形で範囲選択する。
 * 実際のマーキードラッグと同じscreenToModel→edgesIntersectingRectの経路を通してからselectEdges()
 * へ渡す（判定ロジックの二重実装を避ける）。
 */
function selectEdgesInRect(rect: { x: number; y: number; width: number; height: number }): void {
  const t = effectiveTransform();
  const p1 = screenToModel({ x: rect.x, y: rect.y }, t);
  const p2 = screenToModel({ x: rect.x + rect.width, y: rect.y + rect.height }, t);
  const modelRect = normalizeRect(p1, p2);
  selectEdges(edgesIntersectingRect(currentEdgePaths, modelRect));
}

/** レーンチップクリック: エッジを対象レーンの末尾へ移動する（round10） */
function moveEdgeToLaneTailAction(edgeId: string, laneId: string): void {
  const targetLane = currentLaneRuntimes.find((rt) => rt.lane.id === laneId)?.lane;
  const targetIndex = targetLane ? targetLane.edgeIds.length : 0;
  moveEdgeAction(edgeId, laneId, targetIndex);
}

/**
 * 「＋新規レーン」（round10）: addLane+moveEdgeを合成し、rebuildRouteを1回だけ実行する
 * （統合設計書§2.2）。
 */
function addLaneWithEdgeAction(edgeId: string): void {
  let nextConfig = addLane(currentRouteConfig);
  const newLane = nextConfig.lanes[nextConfig.lanes.length - 1]!;
  nextConfig = laneMoveEdge(nextConfig, edgeId, newLane.id, 0);
  currentRouteConfig = nextConfig;
  rebuildRoute();
}

/**
 * SelectionBar主役ボタン「＋ 新しいレーンへまとめて追加」の実体（round12。addLaneWithEdgeActionの
 * 複数版）。orderEdgeIdsByLanesでレーン定義順に整列→moveEdgesToNewLaneで純関数合成→
 * rebuildRoute()を1回だけ実行する（一括アクション自体がrebuildを起こすので、選択のクリアは
 * rebuildRoute内の無条件クリア分岐に委ねる。計画書§3.3/§4/§5）。
 */
function moveEdgesToNewLaneAction(edgeIds: readonly string[]): void {
  const ordered = orderEdgeIdsByLanes(currentRouteConfig, edgeIds);
  const { config, laneId } = laneMoveEdgesToNewLane(currentRouteConfig, ordered);
  if (laneId == null) return; // 有効なidが1本も無かった場合の安全網（陳腐化id等）
  const laneName = config.lanes.find((l) => l.id === laneId)?.name ?? laneId;
  currentRouteConfig = config;
  rebuildRoute();
  toast.show(`${ordered.length}本の矢印を「${laneName}」へ移動しました`, 'info');
}

/**
 * round12レビュー: moveEdgesToLaneAction用の安全網。全レーンのedgeIds配列が変更前後で
 * 完全一致（=実質no-op。選択エッジが既に対象レーンの末尾へ同順で存在していた等）なら
 * trueを返す。レーン数・レーンidの並びが変わることは無い前提（moveEdgesToLaneはレーンの
 * 追加/削除/並べ替えをしない）ため、インデックス対応でedgeIds配列だけを比較すれば十分。
 */
function laneEdgeIdsUnchanged(prev: RouteConfig, next: RouteConfig): boolean {
  if (prev.lanes.length !== next.lanes.length) return false;
  for (let i = 0; i < prev.lanes.length; i++) {
    const a = prev.lanes[i]!.edgeIds;
    const b = next.lanes[i]!.edgeIds;
    if (a.length !== b.length) return false;
    for (let j = 0; j < a.length; j++) {
      if (a[j] !== b[j]) return false;
    }
  }
  return true;
}

/**
 * SelectionBarの既存レーンチップクリックの実体（round12。moveEdgeToLaneTailActionの複数版）。
 * orderEdgeIdsByLanesで整列→moveEdgesToLaneで純関数合成→rebuildRoute()を1回だけ実行する。
 * 選択エッジが全て既に対象レーンへ同順で所属していた等の実質no-opケースは、rebuildRoute
 * （再生位置リセット）とトースト表示を安全網としてスキップする（round12レビュー: confirmed指摘）。
 */
function moveEdgesToLaneAction(edgeIds: readonly string[], laneId: string): void {
  const ordered = orderEdgeIdsByLanes(currentRouteConfig, edgeIds);
  if (ordered.length === 0) return; // 有効なidが1本も無かった場合の安全網
  const laneName = currentLaneRuntimes.find((rt) => rt.lane.id === laneId)?.lane.name ?? laneId;
  const prevConfig = currentRouteConfig;
  const nextConfig = laneMoveEdgesToLane(prevConfig, ordered, laneId);
  if (laneEdgeIdsUnchanged(prevConfig, nextConfig)) return; // 実質no-op: rebuild/トーストをスキップ
  currentRouteConfig = nextConfig;
  rebuildRoute();
  toast.show(`${ordered.length}本の矢印を「${laneName}」へ移動しました`, 'info');
}

/** 順序ステッパー（round10）: レーン内でエッジを1つ前(-1)/後ろ(+1)へ移動する。端ならno-op */
function reorderEdgeInLaneAction(edgeId: string, direction: -1 | 1): void {
  const position = findEdgeLanePosition(edgeId);
  if (!position) return;
  const targetIndex = position.index + direction;
  if (targetIndex < 0 || targetIndex >= position.total) return;
  moveEdgeAction(edgeId, position.laneId, targetIndex);
}

/** クリック対象に絞ったノード矩形一覧（接続エッジが1本以上あるノードのみ。飾り図形は無反応） */
function clickableNodeGeometries(): NodeGeometry[] {
  return currentNodeGeometries.filter((g) => nodesWithEdges.has(g.id));
}

/**
 * ステージのクリック（パンへ昇格しなかったpointerup）を処理する（round4 機能A→round10でエッジ
 * フォールバックを追加）。ノード優先→未ヒット時のみhitTestEdge→両方外れたらclearSelection()
 * （統合設計書§2.2）。
 */
function handleStageClick(e: PointerEvent): void {
  const rect = stage.getBoundingClientRect();
  const screenPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  const modelPt = screenToModel(screenPt, effectiveTransform());
  const nodeHit = hitTestNode(clickableNodeGeometries(), modelPt);
  if (nodeHit) {
    selectNode(nodeHit.id);
    return;
  }
  // round10: toleranceはスクリーンpx基準(EDGE_HIT_TOLERANCE_PX)をeffectiveTransform().scaleで
  // モデル座標へ換算する（ズームアウト時も押しやすさを一定に保つ。edgeHitTest.tsのコメント参照）。
  const edgeHit = hitTestEdge(currentEdgePaths, modelPt, EDGE_HIT_TOLERANCE_PX / effectiveTransform().scale);
  if (edgeHit) {
    selectEdge(edgeHit.edge.id, edgeHit.arcLength);
    return;
  }
  clearSelection();
}

/**
 * currentRouteConfig（レーン・通行禁止・交互分岐・終了アクション・除外ノード）からレーンごとの
 * ランタイム（buildLaneRuntimes）を再構築する（round3。round4でpreservePlayhead対応を追加）。
 * 既定は再生位置を0にリセットする（経路変更で全セグメントの時間割付が変わるため、旧tの維持は
 * 「無関係な位置へワープするだけ」で意味が無い。設計判断はround2計画を踏襲）。
 * opts.preservePlayhead=trueのときは旧再生位置を維持したままシークし直す
 * （round4: actorCount変更は基本的にtotalDurationに影響しないため、再生位置を飛ばさない。
 * round7の例外: 交互ノードを持つレーンはactorCount 1⇔2以上の切替でラウンドロビン分割の
 * 有無が変わり、連結(V×T)⇔並行(T)で尺そのものが変わりうる。その場合もpreservePlayhead自体は
 * 維持するが、player.seek()のwrapで安全側に収まるだけで「同じ地点」は保証されないベストエフォート）。
 * 再生中だったかどうか(wasPlaying)は維持する。
 * round4: 呼ばれるたびにcurrentRouteConfigをアクティブシートへ書き戻す（applyViewStateと同じ同期点）。
 */
function rebuildRoute(opts?: { preservePlayhead?: boolean }): void {
  const activeSheet = sheets[activeSheetIndex];
  if (activeSheet) activeSheet.routeConfig = currentRouteConfig;

  const targetTime = opts?.preservePlayhead ? player.getTime() : 0;
  currentLaneRuntimes = buildLaneRuntimes(currentEdgePaths, currentRouteConfig);

  const numbering = new Map<string, number>();
  const laneIndexByEdgeId = new Map<string, number>();
  currentLaneRuntimes.forEach((rt, laneIndex) => {
    for (const [edgeId, num] of rt.numbering) numbering.set(edgeId, num);
    for (const edge of rt.candidateEdges) laneIndexByEdgeId.set(edge.id, laneIndex);
  });
  currentNumbering = numbering;
  currentLaneIndexByEdgeId = laneIndexByEdgeId;

  const status = new Map<string, EdgeRouteStatus>();
  for (const e of currentEdgePaths) {
    status.set(e.id, numbering.has(e.id) ? 'active' : 'disabled');
  }
  currentRouteStatus = status;

  const primaryRuntime = currentLaneRuntimes[0] ?? null;
  currentTourPlan = { version: 2, edgeOrder: primaryRuntime ? primaryRuntime.candidateEdges.map((e) => e.id) : [] };

  // round5: レーンごとにtimelines[]（同時分岐のトラック群）を持つため、GIF尺=Player尺は
  // 全レーン・全トラックの最長で決める（同一レーン内は既にpadTimelineで等長化済みだが、
  // 念のためレーン間・トラック間どちらも網羅的にmaxを取る）。
  const maxDuration = currentLaneRuntimes.reduce(
    (max, rt) => rt.timelines.reduce((m, tl) => Math.max(m, tl.totalDuration), max),
    0,
  );

  const wasPlaying = player.isPlaying();
  player.setTotalDuration(maxDuration);
  updateHeaderStats(); // round11: setTotalDurationの隣接同期点（規約）
  updateHeaderActorCount(); // round14: ヘッダの「全体のキャラ数」もrebuildRouteの隣接同期点として揃える
  player.seek(targetTime);
  updateSeekTicks(primaryRuntime?.timelines[0] ?? EMPTY_TIMELINE);
  updateControlsEnabled();
  // round13: 分岐バッジ（要望3）はcurrentNumberingと同じくrebuildRoute内で1回だけ再構築する
  // （毎pointermoveのredrawDebugOverlayには計算を持ち込まない）。シート切替もactivateSheetが
  // 必ずrebuildRouteを通るため、この1箇所の再構築だけで前シートのnodeIdは自動的に失効する。
  currentBranchBadges = buildBranchBadges();
  redrawDebugOverlay();
  routePanel.update(buildRoutePanelData());
  // round12: 一括アクション自体がrebuildを引き起こすため、MULTI選択は経路を問わず無条件に
  // クリアする（filterして生かす案は複雑さの割にメリットが薄く不採用。計画書§3.3/§5）。
  // clearSelection()はNODE/EDGEも一緒にクリアするが、MULTI中はそれらが元々null（相互排他）
  // なので無害。
  if (selectedEdgeIds != null) clearSelection();
  // round4: 開いているポップオーバーがあれば最新状態へ同期する（別操作で除外/交互が変わった場合も追従）
  if (selectedNodeId != null) {
    const popoverData = buildNodePopoverData(selectedNodeId);
    if (popoverData) nodePopover.refresh(popoverData);
  }
  // round10: 開いているエッジポップオーバーも最新状態へ同期する。組めなければ選択自体を諦める
  // （データ陳腐化分岐。統合設計書§2.2「clearSelection()一本化」の対象経路のひとつ）。
  if (selectedEdgeId != null) {
    const edgePopoverData = buildEdgePopoverData(selectedEdgeId);
    if (edgePopoverData) edgePopover.refresh(edgePopoverData);
    else clearSelection();
  }

  window.__dr.tourPlan = currentTourPlan;
  // round13: 分岐バッジ（E2E用。Mapはevaluate境界を直接越えられないため、読み出し側で
  // [...map.entries()]へ変換すること）
  window.__dr.branchBadges = currentBranchBadges;
  // round5: 後方互換フィールド（「各レーンのtimelines[0]」）。全トラック分はlaneTrackTimelinesを参照する
  window.__dr.timeline = primaryRuntime?.timelines[0] ?? EMPTY_TIMELINE;
  window.__dr.laneTimelines = currentLaneRuntimes.map((rt) => rt.timelines[0] ?? EMPTY_TIMELINE);
  window.__dr.laneTrackTimelines = currentLaneRuntimes.map((rt) => rt.timelines);
  // round7: レーンごとのトラック別actor位相オフセット（交互ノードのラウンドロビン分割）。
  // E2E検証が「1体ずつ交互に別の枝へ」の実際の割当を直接確認できるようにする。
  window.__dr.laneTrackActorOffsets = currentLaneRuntimes.map((rt) => rt.trackActorOffsets);

  if (wasPlaying && maxDuration > 0) {
    player.play();
  } else {
    // レビュー指摘: 再生中に全エッジ除外等でmaxDuration=0になった場合、setTotalDuration(0)/
    // seek(0)だけではplayer.playing=trueのままrAFが回り続け、再生ボタンのアイコンも
    // 「一時停止（再生中）」のまま固まる状態不整合が起きる。ここで明示的にpause()し、
    // rAFループとUI（onChange→updatePlayPauseUI）を確実に停止/同期させる。
    if (wasPlaying) player.pause();
    renderSceneFrame(player.getTime());
  }
}

/** window.__dr.route.setDisabled(edgeId, disabled)の実体。呼ぶたびにrebuildRoute()する */
function setEdgeDisabled(edgeId: string, disabled: boolean): void {
  currentRouteConfig = laneSetEdgeDisabled(currentRouteConfig, edgeId, disabled);
  rebuildRoute();
}

/** window.__dr.route.setEndAction(edgeId, action)の実体。action=nullで「なし」に戻す */
function setEndAction(edgeId: string, action: EdgeEndAction | null): void {
  currentRouteConfig = laneSetEdgeEndAction(currentRouteConfig, edgeId, action);
  rebuildRoute();
}

/**
 * EdgePopoverの並走トグルの実体（round）。並走の有無でトラック数・尺（totalDuration）が
 * 変わりうるため、setBranchModeActionと同じくpreservePlayheadなし（seek(0)へ戻す）。
 */
function setEdgeParallelAction(edgeId: string, enabled: boolean): void {
  currentRouteConfig = laneSetEdgeParallel(currentRouteConfig, edgeId, enabled);
  rebuildRoute();
}

/**
 * window.__dr.route.setBranchMode(nodeId, mode)の実体（round5）。
 * totalDurationが変わりうるため従来どおりseek(0)（preservePlayheadなし）。
 */
function setBranchModeAction(nodeId: string, mode: BranchMode): void {
  currentRouteConfig = laneSetBranchMode(currentRouteConfig, nodeId, mode);
  rebuildRoute();
}

/**
 * window.__dr.route.setAlternating(nodeId, enabled)の互換ラッパー（round5。旧E2Eスクリプトを
 * 壊さないため存続）。setBranchMode(nodeId, enabled ? 'alternate' : 'sequential') へ委譲する。
 * @deprecated round5以降はwindow.__dr.route.setBranchModeを使うこと
 */
function setAlternating(nodeId: string, enabled: boolean): void {
  setBranchModeAction(nodeId, enabled ? 'alternate' : 'sequential');
}

/** window.__dr.route.setNodeExcluded(nodeId, excluded)の実体（round4 機能A） */
function setNodeExcludedAction(nodeId: string, excluded: boolean): void {
  currentRouteConfig = laneSetNodeExcluded(currentRouteConfig, nodeId, excluded);
  rebuildRoute();
}

/** window.__dr.route.setLaneSpeed(laneId, speed)の実体（round4）。速度変更は時間軸が変わるためseek(0) */
function setLaneSpeedAction(laneId: string, speed: number): void {
  currentRouteConfig = laneSetLaneSpeed(currentRouteConfig, laneId, speed);
  rebuildRoute();
}

/**
 * window.__dr.route.setLaneActorCount(laneId, count)の実体（round4。round14でnull対応）。
 * actorCountはtimelineのtotalDurationに影響しない（レーンに交互ノードが無い場合）ため、
 * 基本的には再生位置を維持する（preservePlayhead）。round7の例外として、交互ノードを持つ
 * レーンではactorCount 1⇔2以上の切替でラウンドロビン分割の有無が変わり尺が変化しうるが、
 * それでもpreservePlayhead自体は維持する（seekのwrapで安全側に収まる。設計判断はDESIGN.md参照）。
 * round14: count===nullはレーンの上書きを解除し、ヘッダの全体既定値へ追従させる
 * （サイドバーの「既定に戻す」ボタンから呼ばれる）。
 */
function setLaneActorCountAction(laneId: string, count: number | null): void {
  currentRouteConfig = laneSetLaneActorCount(currentRouteConfig, laneId, count);
  rebuildRoute({ preservePlayhead: true });
}

/**
 * window.__dr.route.setDefaultActorCount(count)の実体（round14）。
 * ヘッダの「全体のキャラ数」ステッパー操作時に呼ばれ、上書き（レーン別actorCount）が無い
 * 全レーンのトラフィック数が即座に変わる。setLaneActorCountActionと同じ理由でpreservePlayheadを維持する。
 */
function setDefaultActorCountAction(count: number): void {
  currentRouteConfig = laneSetDefaultActorCount(currentRouteConfig, count);
  rebuildRoute({ preservePlayhead: true });
}

/** window.__dr.route.moveEdge(edgeId, laneId, index)の実体（round3 機能3/5: D&D並べ替え・レーン間移動） */
function moveEdgeAction(edgeId: string, laneId: string, index: number): void {
  currentRouteConfig = laneMoveEdge(currentRouteConfig, edgeId, laneId, index);
  rebuildRoute();
}

/** window.__dr.route.addLane()の実体（round3 機能5） */
function addLaneAction(): void {
  currentRouteConfig = addLane(currentRouteConfig);
  rebuildRoute();
}

/** window.__dr.route.removeLane(laneId)の実体。lanes[0]は削除不可（no-op） */
function removeLaneAction(laneId: string): void {
  currentRouteConfig = laneRemoveLane(currentRouteConfig, laneId);
  rebuildRoute();
}

/** window.__dr.route.renameLane(laneId, name)の実体 */
function renameLaneAction(laneId: string, name: string): void {
  currentRouteConfig = laneRenameLane(currentRouteConfig, laneId, name);
  rebuildRoute();
}

/**
 * window.__dr.route.setLaneCharacter(laneId, characterId)の実体。
 * 画像未ロードのキャラなら先に読み込んでからもう一度描画する（selectCharacterと同じ流儀）。
 */
async function setLaneCharacterAction(laneId: string, characterId: string | null): Promise<void> {
  currentRouteConfig = laneSetLaneCharacter(currentRouteConfig, laneId, characterId);
  rebuildRoute();
  if (characterId != null && !characterCache.has(characterId)) {
    const entry = (window.__dr.characters ?? []).find((e) => e.id === characterId);
    if (entry) {
      try {
        await ensureCharacterLoaded(entry);
        renderSceneFrame(player.getTime());
      } catch (err) {
        console.error('[Diagram Runner] failed to load lane character', laneId, characterId, err);
      }
    }
  }
}

/** window.__dr.route.reset()の実体。経路編集をすべて解除し、1レーン・全通行可の既定状態へ戻す */
function resetRoute(): void {
  currentRouteConfig = defaultRouteConfig(currentEdgePaths);
  rebuildRoute();
}

playPauseBtn.addEventListener('click', () => {
  if (player.isPlaying()) player.pause();
  else player.play();
});

speedButtons.forEach((btn, i) => {
  btn.addEventListener('click', () => {
    player.setSpeed(SPEED_OPTIONS[i] as PlayerSpeed);
  });
});

// --- ズーム/パン操作（round2 機能D。DESIGN.md round2計画 ユニット1） ---

function zoomTo(nextZoom: number, cursor: { x: number; y: number }): void {
  viewState = zoomAtPoint(viewState, cursor, nextZoom);
  applyViewState();
}

function stageCenter(): { x: number; y: number } {
  return { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
}

zoomInBtn.addEventListener('click', () => zoomTo(viewState.zoom * ZOOM_STEP, stageCenter()));
zoomOutBtn.addEventListener('click', () => zoomTo(viewState.zoom / ZOOM_STEP, stageCenter()));
zoomResetBtn.addEventListener('click', () => {
  viewState = { zoom: 1, pan: { x: 0, y: 0 } };
  applyViewState();
});

/**
 * round11 要望5: 「全体表示」ボタン。現在のstageサイズに合わせて図全体が収まるzoom/panへ
 * 計算し直す（100%リセットとは異なり、リサイズ後・パネル幅変更後でも「今の画面」を基準にする）。
 * currentGraph.getGraphBounds()がbaseスクリーン座標（graph.view適用済み・描画後に不変）である
 * 前提はrunExportGif/巨大図面判定と同じ（L1583/L1794相当と同前提）。
 */
function fitToStage(): void {
  if (!currentGraph) return;
  const bounds = currentGraph.getGraphBounds();
  viewState = computeFitView(bounds, { width: stage.clientWidth, height: stage.clientHeight }, FIT_MARGIN_PX);
  applyViewState();
}
zoomFitBtn.addEventListener('click', fitToStage);

// ホイールズーム（カーソル位置を不動点に）。preventDefaultのため { passive: false } が必要
stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    // round12: マーキードラッグ中はズーム抑制する（計画書§3.1。これによりドラッグ中のアンカーは
    // スクリーン座標のままで安全＝モデル座標アンカーの保持は不要という設計判断が成立する）。
    if (marqueePending || marqueeDragging) return;
    const rect = stage.getBoundingClientRect();
    const cursor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    zoomTo(viewState.zoom * Math.pow(ZOOM_WHEEL_FACTOR, -e.deltaY), cursor);
  },
  { passive: false },
);

// ドラッグパン（round4: クリックとの区別のため移動量しきい値付きに変更）。
// .dr-diagramをpointer-events:noneにしたため、stage自身がポインタを受ける
// （シークバーの既存ドラッグ実装と同じsetPointerCaptureパターン）。
// pointerdown時点ではまだパンを開始せず(panPending)、移動量がCLICK_DRAG_THRESHOLD_PXを
// 超えた時点でパンへ昇格する(panDragging)。閾値未満のままpointerupを迎えたら
// クリックとしてhandleStageClickを実行する（round4 機能A）。
// round12: marqueeMode（ヘッダボタン）またはShift押下中のpointerdownは、同じ閾値ステート
// マシンの別分岐（マーキー範囲選択）へ入る（計画書§3.1）。pan系(panPending/panDragging)と
// marquee系(marqueePending/marqueeDragging)は同時にtrueにしない実装規約を徹底する。
let panPending = false;
let panDragging = false;
let panPointerStart = { x: 0, y: 0 };
let panOrigin = { x: 0, y: 0 };

let marqueePending = false;
let marqueeDragging = false;
// ドラッグ開始契機がモード経路(true)かShift経路(false)か。pointerdown時点のmarqueeModeを
// そのまま固定キャプチャする（up時のサブ閾値/0本ヒット時の分岐に使う。計画書§3.1）。
let marqueeViaMode = false;
// stage相対px。ドラッグ中はホイールズームを抑制しているため、モデル座標へ変換せず
// スクリーン座標のまま保持してよい（審査結果の設計判断）。
let marqueeAnchor = { x: 0, y: 0 };
// ドラッグ中にヒットしているエッジid一覧（毎moveで再計算。ドラッグ中以外は空配列）
let marqueeHitEdgeIds: string[] = [];
// ドラッグ中のマーキー矩形（stage相対px、スクリーン座標のまま）。ドラッグ中以外はnull
let marqueeScreenRectLive: { x: number; y: number; width: number; height: number } | null = null;

/**
 * round12: 範囲選択モードのON/OFFを切り替える唯一の入口（計画書§3.2）。ボタンのaria-pressed・
 * stageの.dr-marquee-modeクラス・window.__dr.marqueeModeの同期をここへ一本化する。
 * 選択状態(selectedEdgeIds等)には一切触れない（モードと選択状態は独立の状態遷移）。
 */
function setMarqueeMode(on: boolean): void {
  marqueeMode = on;
  marqueeToggleBtn.setAttribute('aria-pressed', String(on));
  stage.classList.toggle('dr-marquee-mode', on);
  window.__dr.marqueeMode = on;
}

stage.addEventListener('pointerdown', (e) => {
  if (marqueeMode || e.shiftKey) {
    marqueePending = true;
    marqueeDragging = false;
    marqueeViaMode = marqueeMode;
    const rect = stage.getBoundingClientRect();
    marqueeAnchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    marqueeHitEdgeIds = [];
    marqueeScreenRectLive = null;
    stage.setPointerCapture(e.pointerId);
    return;
  }
  panPending = true;
  panDragging = false;
  panPointerStart = { x: e.clientX, y: e.clientY };
  panOrigin = { ...viewState.pan };
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', (e) => {
  if (marqueePending) {
    const rect = stage.getBoundingClientRect();
    const current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (!marqueeDragging) {
      const dx = current.x - marqueeAnchor.x;
      const dy = current.y - marqueeAnchor.y;
      if (Math.hypot(dx, dy) < CLICK_DRAG_THRESHOLD_PX) return; // まだクリック候補（マーキー未昇格）
      marqueeDragging = true;
      stage.classList.add('dr-marquee-dragging');
      // round12レビュー(confirmed): 再ドラッグ昇格時に旧MULTIのSelectionBarが浮いたまま残るのを
      // 防ぐため表示だけ畳む。selectedEdgeIds等の状態は触らない
      // （pointerupのselectEdges/clearSelectionが最終決着する既存フローを維持する）。
      if (selectionBar.isOpen()) selectionBar.hide();
    }
    // round12計画書§3.1: マーキー矩形は毎moveで動くため毎move再判定+毎move再描画が必須
    // （ヒット集合変化時のみredrawする抑制は矩形自体が動くため成立しない。審査結果ドキュメント参照）。
    marqueeScreenRectLive = normalizeRect(marqueeAnchor, current);
    const t = effectiveTransform();
    const modelP1 = screenToModel({ x: marqueeScreenRectLive.x, y: marqueeScreenRectLive.y }, t);
    const modelP2 = screenToModel(
      {
        x: marqueeScreenRectLive.x + marqueeScreenRectLive.width,
        y: marqueeScreenRectLive.y + marqueeScreenRectLive.height,
      },
      t,
    );
    marqueeHitEdgeIds = edgesIntersectingRect(currentEdgePaths, normalizeRect(modelP1, modelP2));
    redrawDebugOverlay();
    return;
  }
  if (!panPending) return;
  const dx = e.clientX - panPointerStart.x;
  const dy = e.clientY - panPointerStart.y;
  if (!panDragging) {
    if (Math.hypot(dx, dy) < CLICK_DRAG_THRESHOLD_PX) return; // まだクリック候補（パン未昇格）
    panDragging = true;
  }
  viewState = {
    zoom: viewState.zoom,
    pan: { x: panOrigin.x + dx, y: panOrigin.y + dy },
  };
  applyViewState();
});
/**
 * round12: マーキードラッグの後始末（選択確定/サブ閾値キャンセル共通）。計画書§3.1のup分岐表:
 * - サブ閾値(ドラッグ未昇格): モード経路→setMarqueeMode(false)のみ(選択不変) /
 *   Shift経路→handleStageClick(e)(Shift+クリック=通常クリック)
 * - ドラッグ確定・ヒット≥1: selectEdges(ids) + setMarqueeMode(false)（ワンショット）
 * - ドラッグ確定・ヒット0: clearSelection()。モードは触らない
 *   （via mode時はONのまま＝リトライ、via shift時はもとからOFF）
 */
function endMarqueeInteraction(e: PointerEvent): void {
  const wasDragging = marqueeDragging;
  const hitIds = marqueeHitEdgeIds;
  const viaMode = marqueeViaMode;
  marqueePending = false;
  marqueeDragging = false;
  marqueeHitEdgeIds = [];
  marqueeScreenRectLive = null;
  stage.classList.remove('dr-marquee-dragging');

  if (!wasDragging) {
    if (viaMode) {
      setMarqueeMode(false);
    } else {
      handleStageClick(e);
    }
    return;
  }

  if (hitIds.length === 0) {
    clearSelection();
    return;
  }
  selectEdges(hitIds);
  setMarqueeMode(false); // ワンショット（成立で自動OFF。Shift経路でも安全にOFFへ倒す）
}
function endPanInteraction(e: PointerEvent): void {
  if (marqueePending) {
    endMarqueeInteraction(e);
    return;
  }
  if (panPending && !panDragging) {
    handleStageClick(e); // 移動量が閾値未満のまま終わった = クリック
  }
  panPending = false;
  panDragging = false;
}
stage.addEventListener('pointerup', endPanInteraction);
stage.addEventListener('pointercancel', () => {
  if (marqueePending) {
    // round12: pointercancelはクリック扱いしない・選択も不変（既存パンのpointercancel後始末と同型）
    marqueePending = false;
    marqueeDragging = false;
    marqueeHitEdgeIds = [];
    marqueeScreenRectLive = null;
    stage.classList.remove('dr-marquee-dragging');
    redrawDebugOverlay();
    return;
  }
  panPending = false;
  panDragging = false;
});

// round12: 範囲選択モード中のEsc（ドラッグ外）でモードを解除する（計画書§3.2）。ドラッグ確定中
// （marqueeDragging）は対象外にし、進行中のジェスチャーとモードON/OFF表示を混線させない。
// ポップオーバーのEsc処理（nodePopover.ts/edgePopover.ts、いずれもdocument keydown）と
// 同時発火しうる（ポップオーバーを開いたままモードもONの状態で1回のEscを押すと両方閉じる）が、
// 仕様として許容する。
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && marqueeMode && !marqueeDragging) setMarqueeMode(false);
});

// ノード/エッジホバー時のカーソル変化（round4 機能A→round10でエッジホバーを追加）。
// パン中は判定を省く（見た目のちらつき防止）。hoveredEdgeIdはキャンバス/サイドバー行/
// ポップオーバー行の3系統から書き込まれる共有状態のため、「ヒット結果が変わった時だけ更新して
// redrawDebugOverlay()」という抑制策を徹底する（統合設計書§2.2。後勝ち・離脱時は各書き込み元が
// 自分でnullへ戻す規約。round7の残留ハイライト対策の踏襲）。
stage.addEventListener('pointermove', (e) => {
  // NodePopover/EdgePopoverはpointermoveをstopPropagationしないためstageまでバブリングしてくる。
  // ポップオーバー上を移動中はキャンバスホバー扱いにしない。単純な早期returnだと直前に立った
  // hoveredEdgeIdが残留してしまう（round7残留ハイライト類型）ため、他分岐と同様に明示クリアする。
  const target = e.target as Node | null;
  if (
    target != null &&
    (edgePopover.root.contains(target) || nodePopover.root.contains(target) || selectionBar.root.contains(target))
  ) {
    stage.classList.remove('dr-node-hover');
    stage.classList.remove('dr-edge-hover');
    if (hoveredEdgeId != null) {
      hoveredEdgeId = null;
      redrawDebugOverlay();
    }
    return;
  }
  // round12: マーキー範囲選択モード中・ドラッグ中はホバー判定を抑制する（panDraggingガードと
  // 完全同型。計画書§3.1）
  if (panDragging || marqueeMode || marqueePending || marqueeDragging) {
    stage.classList.remove('dr-node-hover');
    stage.classList.remove('dr-edge-hover');
    if (hoveredEdgeId != null) {
      hoveredEdgeId = null;
      redrawDebugOverlay();
    }
    return;
  }
  const rect = stage.getBoundingClientRect();
  const screenPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  const modelPt = screenToModel(screenPt, effectiveTransform());
  const nodeHit = hitTestNode(clickableNodeGeometries(), modelPt);
  stage.classList.toggle('dr-node-hover', nodeHit != null);

  if (nodeHit != null) {
    // ノード優先（クリック判定と同じ優先順位）。エッジホバーは残さない
    stage.classList.remove('dr-edge-hover');
    if (hoveredEdgeId != null) {
      hoveredEdgeId = null;
      redrawDebugOverlay();
    }
    return;
  }

  const edgeHit = hitTestEdge(currentEdgePaths, modelPt, EDGE_HIT_TOLERANCE_PX / effectiveTransform().scale);
  const nextHoveredEdgeId = edgeHit ? edgeHit.edge.id : null;
  stage.classList.toggle('dr-edge-hover', nextHoveredEdgeId != null);
  if (nextHoveredEdgeId !== hoveredEdgeId) {
    hoveredEdgeId = nextHoveredEdgeId;
    redrawDebugOverlay();
  }
});

// round10: ステージからポインタが離脱したらホバー状態をクリアする（統合設計書§2.2）
stage.addEventListener('pointerleave', () => {
  stage.classList.remove('dr-node-hover');
  stage.classList.remove('dr-edge-hover');
  if (hoveredEdgeId != null) {
    hoveredEdgeId = null;
    redrawDebugOverlay();
  }
});

// シークバーのドラッグ（スクラブ。DESIGN.md §5.1/§8.3: ドラッグ中はpause状態でsceneAt(dragT)を都度描画） ---
let dragging = false;
let wasPlayingBeforeDrag = false;

function fractionFromClientX(clientX: number): number {
  const rect = seekTrack.getBoundingClientRect();
  if (rect.width === 0) return 0;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

function seekToClientX(clientX: number): void {
  const total = player.getTotalDuration();
  if (total <= 0) return;
  player.seek(fractionFromClientX(clientX) * total);
}

seekTrack.addEventListener('pointerdown', (e) => {
  if (player.getTotalDuration() <= 0) return;
  dragging = true;
  wasPlayingBeforeDrag = player.isPlaying();
  player.pause();
  seekTrack.setPointerCapture(e.pointerId);
  seekToClientX(e.clientX);
});
seekTrack.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  seekToClientX(e.clientX);
});
function endDrag(): void {
  if (!dragging) return;
  dragging = false;
  if (wasPlayingBeforeDrag) player.play();
}
seekTrack.addEventListener('pointerup', endDrag);
seekTrack.addEventListener('pointercancel', endDrag);

seekbar.addEventListener('keydown', (e) => {
  const total = player.getTotalDuration();
  if (total <= 0) return;
  const step = e.shiftKey ? 5 : 1;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    player.pause();
    player.seek(player.getTime() - step);
    e.preventDefault();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    player.pause();
    player.seek(player.getTime() + step);
    e.preventDefault();
  } else if (e.key === 'Home') {
    player.pause();
    player.seek(0);
    e.preventDefault();
  } else if (e.key === 'End') {
    player.pause();
    // レビュー指摘: Player.seek()はtotalDurationちょうどをwrap()で0へ折り返すため、
    // player.seek(total)のままだとEndキーで末尾ではなく先頭(0秒)へ飛んでしまう。
    // 微小量を引いてwrap後も末尾近傍に留まるようにする。
    player.seek(Math.max(0, total - 1e-3));
    e.preventDefault();
  }
});

/**
 * stageに新しい.dr-diagramを追加し、GraphViewer描画→エッジ/ノード抽出→jumpWindows焼き込みまで
 * 行う（round4計画書: 複数シート対応）。生成した.dr-diagramは常に.dr-sheet-hidden付き（非表示）で
 * stageへ追加する（表示するかどうかはactivateSheetの責務。本関数は「描画結果を作るだけ」）。
 */
async function renderSheet(sheet: SheetState): Promise<RenderedSheet> {
  const newDiagramEl = el('div', { className: 'dr-diagram dr-sheet-hidden' });
  newDiagramEl.inert = true; // round13: opacity退避はa11yツリー/タブ順に残るためinertも併記する
  // debugCanvas（オーバーレイ2枚・ポップオーバー）より手前に挿入し、常に下のペイントレイヤーに
  // 収める（非表示シートはopacity:0でどのみち描画が見えないため、複数枚重なっても無害）。
  stage.insertBefore(newDiagramEl, debugCanvas);

  const { graph, scale, translate, destroy } = await renderDiagram(newDiagramEl, sheet.entry.xml);
  const { edgePaths, warnings: extractWarnings } = extractEdgePaths(sheet.entry.xml, graph, scale, translate);
  // round4 機能A: ノード矩形一覧・接続ノード集合（クリック対象の絞り込み）をシートごとに1回だけ抽出する
  const nodeGeometries = extractNodeGeometries(sheet.entry.xml, graph, scale, translate);
  const connectedNodeIds = new Set<string>();
  for (const e of edgePaths) {
    if (e.sourceId != null) connectedNodeIds.add(e.sourceId);
    if (e.targetId != null) connectedNodeIds.add(e.targetId);
  }

  // round3 機能6: 描画されている全エッジ同士の折れ線交点を1回だけ計算し、jumpWindowsとして焼き込む
  const jumpWindows = computeCrossJumpWindows(edgePaths);
  const finalEdgePaths = withJumpWindows(edgePaths, jumpWindows);
  const nodeLabels = extractNodeLabels(sheet.entry.xml);

  // 巨大図面の判定（DESIGN.md §11）。getGraphBoundsはview.scale適用後の画面座標のため、
  // モデル座標（zoom非依存）へ戻してから判定する
  const bounds = graph.getGraphBounds();
  const modelWidth = scale > 0 ? bounds.width / scale : bounds.width;
  const modelHeight = scale > 0 ? bounds.height / scale : bounds.height;
  const largeDiagram = checkLargeDiagram(finalEdgePaths.length, modelWidth, modelHeight);
  const largeDiagramReasons: string[] = [];
  if (largeDiagram.edgeCountExceeded) largeDiagramReasons.push(`エッジ${finalEdgePaths.length}本`);
  if (largeDiagram.areaExceeded) {
    largeDiagramReasons.push(`図面積約${Math.round(modelWidth)}×${Math.round(modelHeight)}px`);
  }

  return {
    diagramEl: newDiagramEl,
    graph,
    destroy,
    edgePaths: finalEdgePaths,
    transform: { scale, translate },
    nodeLabels,
    nodeGeometries,
    nodesWithEdges: connectedNodeIds,
    extractWarnings,
    isLarge: largeDiagram.isLarge,
    largeDiagramReasons,
  };
}

/**
 * シートを切り替える（round4計画書）。window.__dr.setActiveSheetの実体。未レンダリングの
 * シートは初回のみrenderSheet()を実行し、以後はGraphViewerインスタンスを保持したまま
 * 表示/非表示（.dr-sheet-hidden）を切り替えるだけの同期処理になる（遅延レンダリング＋
 * インスタンス保持。round4計画書の設計判断①）。
 */
async function activateSheet(index: number): Promise<void> {
  if (index < 0 || index >= sheets.length) return;
  if (index === activeSheetIndex) return;
  const sheet = sheets[index]!;
  if (renderingSheets.has(sheet)) return; // 同一シートへの多重切替呼び出しをガード（E2E連打等）

  // このactivateSheet呼び出し自身の世代を、同期パス（既にレンダリング済み）・非同期パス
  // （初回renderSheet待機）を問わず必ず採番する。「後から呼ばれた（=より新しい意図の）
  // activateSheetが先に完了する」インターリーブが起きても、先行した古い呼び出しが自分の
  // 世代の陳腐化を検知して状態適用を諦められるようにするため（sheetTabs.setEnabled(false)は
  // 通常のタブクリックを塞ぐが、window.__dr.setActiveSheet経由の直接呼び出しはすり抜けうる）。
  const gen = ++sheetLoadGeneration;

  const wasPlaying = player.isPlaying();
  player.pause();

  // 旧アクティブシートを退避する（round4計画書の注意事項: display:noneではなくopacity:0で
  // レイアウトを維持したまま隠す。vendorのwindow resizeリスナがoffsetWidth=0のcontainerで
  // 発火する事故を避けるため。round13: opacity:0への変更理由はtheme.cssの.dr-sheet-hiddenコメント
  // 参照）。旧シートのRouteConfig/ViewStateはrebuildRoute/applyViewStateの
  // 同期点により、この時点で既にsheets[]へ書き戻し済みになっている。
  const prevSheet = sheets[activeSheetIndex];
  prevSheet?.rendered?.diagramEl.classList.add('dr-sheet-hidden');
  if (prevSheet?.rendered) prevSheet.rendered.diagramEl.inert = true;

  let isFirstRender = false;
  if (!sheet.rendered) {
    isFirstRender = true;
    renderingSheets.add(sheet);
    sheetTabs.setEnabled(false);
    let rendered: RenderedSheet;
    try {
      rendered = await renderSheet(sheet);
    } catch (err) {
      renderingSheets.delete(sheet);
      sheetTabs.setEnabled(true);
      prevSheet?.rendered?.diagramEl.classList.remove('dr-sheet-hidden'); // 失敗時は元の表示へ戻す
      if (prevSheet?.rendered) prevSheet.rendered.diagramEl.inert = false;
      const message = err instanceof Error ? err.message : String(err);
      toast.show(
        `シート「${sheetDisplayName(sheet.entry.name, index)}」の読み込みに失敗しました: ${message}`,
        'error',
      );
      console.error('[Diagram Runner] failed to render sheet', index, err);
      return;
    }
    renderingSheets.delete(sheet);
    sheetTabs.setEnabled(true);
    if (gen !== sheetLoadGeneration) {
      // 待っている間に別の切替/ファイル再ロードが割り込んだ→自分の描画結果は孤児化させ、
      // 即座に破棄する（destroyAllSheetsもsheetLoadGenerationを加算するため、
      // ファイル再ロードとの競合もこの1つの世代トークンで弾ける）。
      rendered.destroy();
      rendered.diagramEl.remove();
      return;
    }
    sheet.rendered = rendered;
    sheet.routeConfig = defaultRouteConfig(rendered.edgePaths);
    // round: 「サンプルを試す」直後の最初のシート化に限り、ALBノード（分岐点）の分岐モード
    // 初期値を「交互に流す」にシードする（SAMPLE_ALB_NODE_ID定義のコメント参照）。
    // 対象ノードが実在する図面（サンプル本体）でのみ効かせ、他の図・他のノードには影響しない。
    if (pendingSampleSeed && rendered.nodeGeometries.some((n) => n.id === SAMPLE_ALB_NODE_ID)) {
      sheet.routeConfig = laneSetBranchMode(sheet.routeConfig, SAMPLE_ALB_NODE_ID, 'alternate');
    }
  }

  if (gen !== sheetLoadGeneration) return; // 同期パスでも、待っていた間に別の切替が先着していたら諦める

  const rendered = sheet.rendered!;

  activeSheetIndex = index;
  currentEdgePaths = rendered.edgePaths;
  currentTransform = rendered.transform;
  currentGraph = rendered.graph;
  currentDiagramXml = sheet.entry.xml;
  currentNodeLabels = rendered.nodeLabels;
  currentDiagramIsLarge = rendered.isLarge;
  currentNodeGeometries = rendered.nodeGeometries;
  nodesWithEdges = rendered.nodesWithEdges;
  currentRouteConfig = sheet.routeConfig ?? defaultRouteConfig(rendered.edgePaths);
  viewState = sheet.viewState;
  // round4 機能A: ノードid・エッジidはシート間で衝突しうるため、シート切替のたびに選択・
  // ポップオーバーを必ずクリアする（main.ts統合注意点の規約どおり。round10でエッジ選択も追加）
  clearSelection();
  setMarqueeMode(false); // round12: 範囲選択モードもシート切替のたびに解除する（計画書§3.2）

  diagramEl = rendered.diagramEl;
  diagramEl.classList.remove('dr-sheet-hidden');
  diagramEl.inert = false;

  applyViewState();
  rebuildRoute();
  routePanel.highlightNode(null);

  // 警告バナーは「現在アクティブなシートの状態」を表す持続表示のため、切替のたびに更新する
  // （下のトースト通知とは性質が異なり、常に最新のアクティブシートを指すべきという判断）。
  setEdgeWarningBanner(rendered.extractWarnings);

  // エッジ0本・巨大図面のトーストは「初回アクティブ化時に1回だけ」出す（round4計画書どおり。
  // 既にレンダリング済みのシートへ戻るたびに再表示すると、タブ往復のたびにスパムになるため）。
  if (isFirstRender) {
    if (rendered.edgePaths.length === 0) {
      toast.show(
        'アニメーションできる矢印(エッジ)がありませんでした。図は静的表示のみです。',
        'warning',
      );
    }
    if (rendered.isLarge && rendered.largeDiagramReasons.length > 0) {
      toast.show(
        `巨大な図面です（${rendered.largeDiagramReasons.join('・')}）。GIF書き出し時は解像度を下げることをおすすめします。`,
        'warning',
      );
    }
  }

  window.__dr.edgePaths = currentEdgePaths;
  window.__dr.warnings = rendered.extractWarnings;
  window.__dr.nodeGeometries = currentNodeGeometries;
  window.__dr.sheets = {
    count: sheets.length,
    activeIndex: activeSheetIndex,
    names: sheets.map((s, i) => sheetDisplayName(s.entry.name, i)),
  };

  sheetTabs.setActive(index);

  if (wasPlaying && player.getTotalDuration() > 0) {
    player.play();
  }
}

/**
 * 全シートのrendered.destroy()とdiagramElの除去を行う（ファイル再ロード・「新しいファイル」
 * リセット時。round4計画書の注意事項: 呼び忘れ＝リーク再発）。
 */
function destroyAllSheets(): void {
  // 進行中のrenderSheet/activateSheetを陳腐化させ、完了後に自己破棄させる
  // （activateSheetのgenチェックと同じ世代トークンを共有することで、
  // ファイル再ロードとシート切替の両方の競合を1つの仕組みで弾ける）
  sheetLoadGeneration++;
  for (const sheet of sheets) {
    if (sheet.rendered) {
      sheet.rendered.destroy();
      sheet.rendered.diagramEl.remove();
    }
  }
}

function showStage(): void {
  dropzone.hidden = true;
  // round2: stageは.dr-main（ステージ＋経路編集パネルの横並びコンテナ）の子になったため、
  // mainRow自体もここで表示する（mainRowはstage.hiddenと独立にflex:1の箱を持つため、
  // 表示しないとdropzone非表示中に空のmainRowだけが残ってレイアウトが崩れる）。
  // round5: toolbar/playerBar/charBarはキャンバスカード（mainRow内）へ統合されたため、
  // 個別のhidden管理は不要になった（mainRowの表示/非表示に自動的に追従する）。
  mainRow.hidden = false;
  stage.hidden = false;
  resetBtn.hidden = false;
}

function showDropzone(): void {
  dropzone.hidden = false;
  mainRow.hidden = true;
  stage.hidden = true;
  resetBtn.hidden = true;
}

// round2: パネル開閉（機能A）でも.dr-stageの幅が変わるがwindow resizeは発火しないため、
// window resizeではなくResizeObserver（stage監視）を使う。SVG側は再fitしない
// （fit由来transformとモデル座標の対応が崩れるため。ズームアウトで見える範囲を広げて対処する）。
const stageResizeObserver = new ResizeObserver(() => {
  redrawDebugOverlay();
  renderSceneFrame(player.getTime());
});
stageResizeObserver.observe(stage);

overlayToggle.addEventListener('change', () => {
  debugOverlay.setVisible(overlayToggle.checked);
  redrawDebugOverlay();
});

balloonToggle.addEventListener('change', () => {
  balloonsVisible = balloonToggle.checked;
  try {
    localStorage.setItem(BALLOON_VISIBLE_STORAGE_KEY, balloonsVisible ? '1' : '0');
  } catch {
    // Safariプライベートモード等でstorageが使えない場合は永続化を諦める（切替自体は継続する）
  }
  renderSceneFrame(player.getTime());
});

// round12: 「範囲選択」トグルボタン。選択状態には触れず、setMarqueeMode()へモード切替のみ委譲する
marqueeToggleBtn.addEventListener('click', () => {
  setMarqueeMode(!marqueeMode);
});

// --- GIF書き出し（DESIGN.md §6.2 / §10 / §14 M3） ---
// ダイアログUIとwindow.__dr.exportGifの両方が、この関数を「同一実装」として呼ぶ。
// 現在ロード中の図面の状態（edgePaths/レーンごとのtimeline・character・seed等）を
// ここでexportGif()に注入する（round3: 単数timeline/character/seedからlanes[]へ変更）。
async function runExportGif(callOpts: ExportGifCallOptions): Promise<Blob> {
  if (!currentGraph) {
    throw new Error('図面が読み込まれていません。先にファイルを読み込んでください。');
  }
  const bounds = currentGraph.getGraphBounds();
  const aspectRatio = bounds.height > 0 ? bounds.width / bounds.height : 1;

  const lanes: ExportGifLane[] = currentLaneRuntimes.map((rt, index) => ({
    timelines: rt.timelines,
    character: resolveLaneCharacter(rt.lane),
    seed: laneSeed(rt.lane.id),
    isPrimary: index === 0,
    // round14: GIF書き出しはプレビュー(renderSceneFrame)と必ず同じeffectiveActorCountを参照する
    // （片方だけ変更すると「プレビュー3体・GIF1体」の不一致事故になる）。
    actorCount: rt.effectiveActorCount,
    // round7: 交互ノードのラウンドロビン分割トラックのactor位相オフセット。プレビューと
    // 完全に同じ配列をそのまま注入する（「プレビューで見たものがそのままGIFになる」の生命線）。
    trackActorOffsets: rt.trackActorOffsets,
  }));

  // round4: GIF書き出しは表示中（アクティブ）シートのみを対象とする。複数シート時は
  // ファイル名にシート名を付与して区別する（sheetFileNameBaseがシート1枚なら素通しする）。
  const activeSheet = sheets[activeSheetIndex];
  const fileNameBase = sheetFileNameBase(
    currentFileNameBase,
    activeSheet?.entry.name ?? null,
    activeSheetIndex,
    sheets.length,
  );

  return exportGif({
    ...callOpts,
    lanes,
    edgePaths: currentEdgePaths,
    xmlText: currentDiagramXml,
    aspectRatio,
    fileNameBase,
    // round: 吹き出しトグルはプレビューと必ず同じ値をGIFへ反映する
    // （「プレビューで見たものがそのままGIFになる」の生命線。showBalloons/renderSceneFrameと対）。
    showBalloons: balloonsVisible,
  });
}

const exportDialog = new ExportDialog({
  getTotalDurationSec: () =>
    currentLaneRuntimes.reduce(
      (max, rt) => rt.timelines.reduce((m, tl) => Math.max(m, tl.totalDuration), max),
      0,
    ),
  runExport: runExportGif,
  isLargeDiagram: () => currentDiagramIsLarge,
});
app.append(exportDialog.root);

exportBtn.addEventListener('click', () => {
  exportDialog.open();
});

// --- キャラクター選択パレット（DESIGN.md §5.2/§9末尾/§14 M4。round13: ヘッダへ移設
// （canvasCardHeaderのcharPickerDivider直前にinsertBefore）。旧ツールバー下のcharBar・
// round5〜10のサイドバーextraSectionはいずれも廃止） ---
// onSelect/onUploadはentryを渡すだけ。実際の切替（currentCharacterの差し替え）は
// selectCharacter()が行い、Player/Timelineには一切触れない
// （「キャラ切替は走行中即反映（タイムライン不変）」）。
const charPicker = new CharPicker({
  onSelect: (entry) => {
    void selectCharacter(entry);
  },
  onUpload: (entry) => {
    window.__dr.characters = [...(window.__dr.characters ?? []), entry];
    void selectCharacter(entry);
    // レビュー指摘: RoutePanelのレーン「キャラ」タイルはbuildRoutePanelData()経由の
    // characters一覧をupdate()時にしか再構築しないため、呼ばないとアップロード直後は
    // 何らかの経路編集操作をするまで新キャラをレーン既定キャラに選べない。即時反映する。
    routePanel.update(buildRoutePanelData());
  },
  // round: アップロードキャラの反転トグル。entry.baseFacingは既にCharPicker側でmutate済みのため、
  // ここでは現在のプレイヘッド位置で再描画するだけでよい（レーン既定キャラ・グローバル既定キャラの
  // どちらであってもcharacterCache経由で同じentry参照を見ているため、レーン特定は不要）。
  onToggleFlip: () => {
    renderSceneFrame(player.getTime());
  },
});
canvasCardHeader.insertBefore(charPicker.root, charPickerDivider);

// --- 初回チュートリアル（round17 依頼3）。構成図を初めて開いたとき、暗転オーバーレイ+説明カードで
// 主要機能を1つずつ紹介する。「手順」ではなく「機能紹介」という位置づけのため、進捗カウンター等の
// 順序を示すUIは持たない（round19ユーザーフィードバック対応。tutorial.ts側の対応と対）。
// 表示は初回のみ（localStorage 'dr-tutorial-seen'。handleFile成功時のstartIfFirstVisit呼び出しが
// 唯一の自動起点。§handleFile末尾参照）。ヘッダの「?」ボタン（tutorialHelpBtn）は既読フラグを
// 無視して強制的に再表示する。
const tutorial = new Tutorial();
app.append(tutorial.root);

// round18 ユーザーフィードバック対応: 再生/GIFの説明を廃し、
// 「エッジの終了アクション」「ヘッダのキャラ変更」「サイドバーのレーン追加」
// 「＋ボタンでの自分のキャラ取り込み」の4つの機能紹介へ全面差し替え。
// round19: 見出しの丸数字（①②③④）は「手順」を連想させるため撤去。
// round: 「終了アクション」の次に「巡回の順番を変更する」を追加（ユーザー要望）。
const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'アクションを設定する',
    body: '矢印（線）のアイコンをクリックすると、ポップアップが開いてアクション（書き込み・やられる等の演出、走行終了も設定可）を選べます。',
    // round19: 説明だけでなく実物のエッジポップオーバー（.dr-edge-popover）を開いて見せる。
    // サンプル図の先頭エッジをselectEdge()で選択する（④の「＋」タイルをopenPanelで開いて
    // 見せるのと同じ要領。onExitで選択解除して元の状態へ戻す）。
    targets: () => (edgePopover.root.hidden ? [] : [edgePopover.root]),
    onEnter: () => {
      const firstEdge = currentEdgePaths[0];
      if (firstEdge) selectEdge(firstEdge.id);
    },
    onExit: () => selectEdge(null),
  },
  {
    title: '巡回の順番を変更する',
    body: 'エッジのポップアップにある「順番」の◀▶ボタンで1つずつ移動できるほか、サイドバーのレーン内の一覧をドラッグ＆ドロップして並び替えることもできます。',
    // サイドバー（RoutePanel）側の並びをスポットライトする（エッジポップオーバーは直前の
    // ステップで既に見せているため、ここではドラッグ＆ドロップの説明と実物の対応が
    // 取りやすいサイドバー側を見せる。「終了アクション」ステップとのtargets重複を避ける意味もある）。
    targets: () => [routePanel.root],
    onEnter: () => routePanel.setOpen(true),
  },
  {
    title: 'キャラクターを変更する',
    body: 'ヘッダのキャラ設定から、好きなキャラクターに切り替えられます。',
    targets: () => [charPicker.root],
  },
  {
    title: 'レーンを追加する',
    body: 'サイドバーの「＋ レーン追加」から、新しい走行レーン（コース）を作成できます。',
    targets: () => {
      const addLaneBtn = routePanel.getAddLaneButton();
      return addLaneBtn ? [addLaneBtn] : [routePanel.root];
    },
    onEnter: () => routePanel.setOpen(true),
  },
  {
    title: '自分のキャラクターを取り込む',
    body: 'キャラクター選択の「＋」ボタンから、好きな画像をアップロードして自分だけのキャラクターにできます。',
    targets: () => [charPicker.uploadTileEl],
    onEnter: () => charPicker.openPanel(),
    onExit: () => charPicker.closePanel(),
  },
];

tutorialHelpBtn.addEventListener('click', () => tutorial.start(TUTORIAL_STEPS));

// --- window.__dr（デバッグ用グローバル。E2E検証が使う。M1〜M5・round3拡張・round4拡張） ---
window.__dr = {
  version: '0.10.0-round5-aws-console-design',
  ready: false,
  edgePaths: [],
  tourPlan: { version: 2, edgeOrder: [] },
  branchBadges: currentBranchBadges, // round13: 分岐バッジ（要望3。E2E向け。key=nodeId）
  warnings: [],
  debugOverlay,
  timeline: EMPTY_TIMELINE,
  laneTimelines: [],
  laneTrackTimelines: [],
  laneTrackActorOffsets: [],
  player,
  sceneAt,
  overlayCanvas: sceneCanvas,
  seed: SEED,
  exportGif: runExportGif,
  setCharacter: setCharacterById,
  toast,
  isLargeDiagram: () => currentDiagramIsLarge,
  // round4 機能A: ノード矩形一覧・現在の選択ノードをE2Eから直接操作できるようにする
  // （いずれもアクティブシートを指す。シート切替でactivateSheetが更新する）
  nodeGeometries: currentNodeGeometries,
  selectNode: (nodeId: string | null) => selectNode(nodeId),
  // round4 機能A: ノードの現在の画面矩形（stage相対px）。E2Eが実在ノードを実クリックするために使う
  nodeScreenRect: (nodeId: string) => nodeScreenRect(nodeId),
  // round10: エッジ選択（E2E検証用。キャンバスクリック/サイドバー等どの経路で選択されても、
  // selectEdge()が単一の入口としてこの値を更新する）
  selectedEdgeId: null as string | null,
  selectEdge: (edgeId: string | null) => selectEdge(edgeId),
  // round10: エッジidの現在の弧長中点（stage相対px）。E2Eが実在エッジを実クリックするために使う
  edgeScreenPoint: (edgeId: string) => edgeScreenPoint(edgeId),
  // round12: 複数エッジ選択（E2E検証用。計画書§2論点7）。selectEdges()が単一の入口としてこの値を
  // 更新する（selectedEdgeIdとは相互排他。MULTI以外は常にnull）
  selectedEdgeIds: null as string[] | null,
  selectEdges: (edgeIds: readonly string[]) => selectEdges(edgeIds),
  // round12: stage相対pxの矩形で範囲選択する（E2Eが実マーキードラッグを再現するために使う）
  selectEdgesInRect: (rect: { x: number; y: number; width: number; height: number }) => selectEdgesInRect(rect),
  // round12: 範囲選択モード（ヘッダの「範囲選択」トグルボタンでON/OFF）の現在値と切替
  marqueeMode: false,
  setMarqueeMode: (on: boolean) => setMarqueeMode(on),
  // round4: 複数シート対応。setActiveSheetはactivateSheetそのもの（タブクリックと同じ経路）
  sheets: { count: 0, activeIndex: 0, names: [] },
  setActiveSheet: activateSheet,
  route: {
    getConfig: () => currentRouteConfig,
    setDisabled: setEdgeDisabled,
    setEndAction,
    setBranchMode: setBranchModeAction,
    // round5: 互換ラッパー（旧E2Eスクリプトを壊さないため存続。非推奨）
    setAlternating,
    moveEdge: moveEdgeAction,
    addLane: addLaneAction,
    removeLane: removeLaneAction,
    renameLane: renameLaneAction,
    setLaneCharacter: setLaneCharacterAction,
    // round4: ノード除外・レーン別速度・レーン別トラフィック数
    setNodeExcluded: setNodeExcludedAction,
    setLaneSpeed: setLaneSpeedAction,
    setLaneActorCount: setLaneActorCountAction,
    // round14: ヘッダの「全体のキャラ数」既定値を設定する（上書きの無いレーン全体が追従する）
    setDefaultActorCount: setDefaultActorCountAction,
    // round12: 範囲選択→まとめてレーン移動（既存/新規）。いずれもorderEdgeIdsByLanesで整列後、
    // 純関数合成→rebuildRoute()を1回だけ実行する
    moveEdgesToLane: (edgeIds: readonly string[], laneId: string) => moveEdgesToLaneAction(edgeIds, laneId),
    moveEdgesToNewLane: (edgeIds: readonly string[]) => moveEdgesToNewLaneAction(edgeIds),
    reset: resetRoute,
  },
  view: {
    setZoom: (zoom: number) => zoomTo(zoom, stageCenter()),
    reset: () => {
      viewState = { zoom: 1, pan: { x: 0, y: 0 } };
      applyViewState();
    },
    fit: () => fitToStage(),
  },
  // round17: 初回チュートリアルのE2E/デバッグフック。startは既読フラグを無視して強制的に開く
  // （ヘッダの「?」ボタンと同じ経路）。resetSeenは既読フラグを消し、次回のhandleFile成功時に
  // 再び自動表示されるようにする（「localStorageクリアで初回状態を再現」の代替手段）。
  tutorial: {
    start: () => tutorial.start(TUTORIAL_STEPS),
    resetSeen: () => tutorial.resetSeen(),
  },
};

// --- キャラクターmanifestのロード（ファイルロードと独立に起動時に行う） ---
void (async () => {
  try {
    const manifest = await loadCharacterManifest();
    window.__dr.characters = manifest;
    charPicker.setEntries(manifest);
    // manifest遅延ロード完了のタイミングでもレーンのキャラ選択肢を最新化しておく
    // （初回ロード時、rebuildRouteより後にmanifestが解決する競合を防ぐ保険）
    routePanel.update(buildRoutePanelData());
    const entry = manifest[0];
    if (entry) {
      await selectCharacter(entry);
    }
  } catch (err) {
    console.error('[Diagram Runner] failed to load character manifest', err);
  }
})();

/** キャラ画像をロードしてcharacterCacheに登録する（未ロードなら読み込み、ロード済みならキャッシュを返す） */
async function ensureCharacterLoaded(entry: CharacterManifestEntry): Promise<OverlayCharacter> {
  const cached = characterCache.get(entry.id);
  if (cached) return cached;
  const image = await loadCharacterImage(entry);
  const oc: OverlayCharacter = { entry, image };
  characterCache.set(entry.id, oc);
  return oc;
}

async function selectCharacter(entry: CharacterManifestEntry): Promise<void> {
  const oc = await ensureCharacterLoaded(entry);
  currentCharacter = oc;
  window.__dr.activeCharacterId = entry.id;
  charPicker.setActive(entry.id);
  renderSceneFrame(player.getTime());
}

/** window.__dr.setCharacter(id)の実体（DESIGN.md §14 M4完了条件: 「キャラ切替が走行中に即反映される」） */
function setCharacterById(id: string): Promise<void> | void {
  const entry = (window.__dr.characters ?? []).find((e) => e.id === id);
  if (!entry) {
    console.warn(`[Diagram Runner] character not found: ${id}`);
    return;
  }
  return selectCharacter(entry);
}

/**
 * round4: 複数シート対応。全<diagram>をsheets[]として初期化し、シート0をactivateSheet()で
 * アクティブ化する（実際のGraphViewer描画・エッジ抽出等はrenderSheet/activateSheetへ移設済み）。
 * round: isSample=trueのときのみ、最初のシート化でALBノードのbranchModeを「交互に流す」へ
 * シードする（pendingSampleSeed経由。SAMPLE_ALB_NODE_ID参照）。
 */
async function handleFile(file: File, opts?: { isSample?: boolean }): Promise<void> {
  // レビュー指摘: 世代トークンを採番し、await復帰のたびに自分が最新世代かを確認する
  const gen = ++loadGeneration;
  pendingSampleSeed = opts?.isSample === true;
  setStatus('読み込み中…');
  toast.clear();
  currentDiagramIsLarge = false;
  try {
    const { diagrams, warnings: loadWarnings } = await loadDrawioFile(file);
    if (gen !== loadGeneration) return; // 待っている間により新しいロードが開始された→自分は何もせず終了
    if (diagrams.length === 0) {
      throw new DrawioLoadError('diagramが1件も見つかりませんでした');
    }

    showStage();

    // 前回ロード分の全シートのGraphViewer/mxGraphリソースを破棄してからシート状態を作り直す
    // （レビュー指摘: 破棄しないままだとファイル再ロードのたびにwindowリスナ・graphオブジェクトが
    // 蓄積するリークになる。round4: シートが複数ありうるため全件まとめて破棄する）。
    destroyAllSheets();
    sheets = diagrams.map(
      (entry): SheetState => ({
        entry,
        rendered: null,
        routeConfig: null,
        viewState: { zoom: 1, pan: { x: 0, y: 0 } },
      }),
    );
    activeSheetIndex = -1; // まだどのシートもアクティブ化していない（番兵値）
    sheetTabs.setSheets(diagrams.map((d, i) => sheetDisplayName(d.name, i)));
    currentFileNameBase = file.name.replace(/\.[^./\\]+$/, '') || 'diagram';
    // round5: キャンバスカード見出しにファイル名を反映する
    canvasHeadingSub.textContent = `(${currentFileNameBase})`;

    await activateSheet(0);
    // round: シード適用は「このファイルロードの最初のシート化」1回限りにする（タブ切替や
    // 2ページ目以降のactivateSheetには波及させない）。
    pendingSampleSeed = false;
    if (gen !== loadGeneration) return; // 待っている間により新しいロードが開始された→自分は何もせず終了
    if (activeSheetIndex === -1) {
      // シート0の初回レンダリングに失敗した（activateSheetが内部でエラートーストを出し済み）。
      // 表示できる図面が1つも無いため、M5「白画面にしない」方針でドロップゾーンへ戻す。
      showDropzone();
      setStatus('');
      return;
    }

    // 複数ページ等、loadDrawioFileからの文字列警告は個別トーストで通知する（DESIGN.md §11）
    for (const message of loadWarnings) {
      toast.show(message, 'info');
    }
    // round4: 複数シートがある場合はタブ切替の存在をトーストで案内する
    // （旧「1ページ目を表示しています」警告に代わる通知。責務をloadDrawioFileからmain.tsへ移した）
    if (diagrams.length > 1) {
      toast.show(`${diagrams.length}ページの図面です。上部のタブで切り替えられます。`, 'info');
    }

    setStatus('');
    // round3: 経路編集パネルはロード直後から開いた状態で見せる
    routePanel.setOpen(true);

    window.__dr.ready = true;
    // activateSheet(0)が既にwindow.__dr.warningsをrendered.extractWarningsで更新済みだが、
    // loadDrawioFileからの文字列警告（複数ページ等。現状は常に空だが将来の拡張に備える）もマージする
    window.__dr.warnings = [...loadWarnings, ...(sheets[activeSheetIndex]?.rendered?.extractWarnings ?? [])];

    // ロード完了後1秒以内に自動再生開始（DESIGN.md §5.2 / §14 M2）。
    // rebuildRoute()は「再生中だったか」を維持するだけなので、新規ロード時は明示的に再生開始する。
    const hasAnyTimeline = currentLaneRuntimes.some((rt) => rt.timelines.some((tl) => tl.segments.length > 0));
    if (hasAnyTimeline) {
      player.play();
    }

    // round17 依頼3: 「構成図を初めて開いたとき」に初回チュートリアルを自動表示する
    // （localStorage 'dr-tutorial-seen'未設定時のみ。Tutorial.startIfFirstVisit側で判定）。
    // showStage()直後のレイアウト確定を待つため、二重rAFで1フレーム分の描画完了を挟んでから
    // スポットライト対象のgetBoundingClientRect()を測る（開いた直後の0サイズ矩形を防ぐ）。
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (gen === loadGeneration) tutorial.startIfFirstVisit(TUTORIAL_STEPS);
      });
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setStatus(`エラー: ${message}`);
    toast.show(message, 'error');
    showDropzone();
    console.error('[Diagram Runner] failed to load file', err);
  }
}

sampleBtn.addEventListener('click', () => {
  void (async () => {
    setStatus('サンプルを読み込み中…');
    try {
      const res = await fetch(SAMPLE_URL);
      if (!res.ok) throw new Error(`サンプルの取得に失敗しました (HTTP ${res.status})`);
      const blob = await res.blob();
      // fetchで取得したBlobにはファイル名が無いため、GIF書き出しファイル名の
      // ベース（元ファイル名）を得るためにFileへ包み直す
      const file = new File([blob], SAMPLE_FILE_NAME, {
        type: blob.type || 'application/xml',
      });
      await handleFile(file, { isSample: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setStatus(`エラー: ${message}`);
      toast.show(message, 'error');
    }
  })();
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void handleFile(file);
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => {
  dropzone.classList.remove('dragover');
});
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) void handleFile(file);
});

resetBtn.addEventListener('click', () => {
  player.pause();
  exportDialog.close();
  showDropzone();
  setStatus('');
  toast.clear();
  fileInput.value = '';
  // 「新しいファイル」で明示的に手放す時点でも即座に破棄する（次回ロードまで待たずメモリを解放。
  // レビュー指摘対応。round4: シートが複数ありうるため全件まとめて破棄する）。
  destroyAllSheets();
  sheets = [];
  activeSheetIndex = -1;
  sheetTabs.setSheets([]);
  diagramEl = null;
  currentEdgePaths = [];
  currentTourPlan = { version: 2, edgeOrder: [] };
  currentLaneRuntimes = [];
  currentNumbering = new Map();
  currentBranchBadges = new Map(); // round13: 分岐バッジ（要望3）もファイルを手放す時点でクリアする
  currentLaneIndexByEdgeId = new Map();
  currentGraph = null;
  currentDiagramXml = '';
  currentFileNameBase = 'diagram';
  canvasHeadingSub.textContent = '';
  currentDiagramIsLarge = false;
  // round2: 経路編集・ノード名・ズーム・ホバー状態も新しいファイルロードまで持ち越さない
  currentRouteConfig = defaultRouteConfig([]);
  currentRouteStatus = new Map();
  currentNodeLabels = new Map();
  // round4 機能A: ノード矩形・選択・ポップオーバーもリセットする（ファイル間でidが衝突しうるため。
  // round10でエッジ選択も追加）
  currentNodeGeometries = [];
  nodesWithEdges = new Set();
  clearSelection();
  setMarqueeMode(false); // round12: 範囲選択モードも新しいファイルロードまで持ち越さない
  stage.classList.remove('dr-node-hover');
  stage.classList.remove('dr-edge-hover');
  viewState = { zoom: 1, pan: { x: 0, y: 0 } };
  applyViewState();
  routePanel.update(buildRoutePanelData());
  routePanel.highlightNode(null);
  exportBtn.disabled = true;
  playPauseBtn.disabled = true;
  marqueeToggleBtn.disabled = true; // round12: エッジ0本の間はupdateControlsEnabledと同じ条件で無効化
  warningBanner.textContent = '';
  player.setTotalDuration(0);
  updateHeaderStats(); // round11: setTotalDurationの隣接同期点（規約）
  updateHeaderActorCount(); // round14: ヘッダの「全体のキャラ数」もrebuildRouteと同じ隣接同期点として揃える
  player.seek(0);
  updateSeekTicks(EMPTY_TIMELINE);
  window.__dr = {
    ...window.__dr,
    ready: false,
    edgePaths: [],
    tourPlan: { version: 2, edgeOrder: [] },
    branchBadges: new Map(), // round13: 分岐バッジ（要望3）
    warnings: [],
    timeline: EMPTY_TIMELINE,
    laneTimelines: [],
    laneTrackTimelines: [],
    nodeGeometries: [],
    selectedEdgeId: null,
    selectedEdgeIds: null,
    sheets: { count: 0, activeIndex: 0, names: [] },
  };
});

updateHeaderActorCount(); // round14: モジュール初期化時の1回（rebuildRoute/resetBtnハンドラに続く3箇所目の同期点）

console.log('[Diagram Runner] round4 ready', window.__dr);

export {};
