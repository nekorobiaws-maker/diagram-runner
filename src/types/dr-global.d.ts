// デバッグ用グローバル window.__dr の型契約。E2E検証（yui-debugger等）が参照する。
// 各ミッションで中身を拡張していく（Setupミッション→M1→M2で本実装に置き換え）。

import type {
  BranchMode,
  EdgeEndAction,
  EdgePath,
  EdgeWarning,
  NodeGeometry,
  RouteConfig,
  Scene,
  Timeline,
  TourPlan,
} from '../core/types.ts';
import type { sceneAt } from '../core/scene.ts';
import type { DebugOverlay, NodeBranchBadge } from '../render/debugOverlay.ts';
import type { CharacterManifestEntry } from '../render/characterManifest.ts';
import type { Player } from '../player/Player.ts';
import type { ExportGifCallOptions } from '../export/exportGif.ts';
import type { Toast } from '../ui/toast.ts';

export interface DrDebugGlobal {
  version: string;
  ready: boolean;
  /**
   * GraphViewerAdapterが抽出した折れ線経路一覧（M1〜）。
   * round4: 複数シート対応により「アクティブシート（window.__dr.sheets.activeIndex）の」
   * 折れ線経路を指す。シート切替のたびにactivateSheetが更新する。
   */
  edgePaths: EdgePath[];
  /** traversalが計算した巡回計画（M1〜。round4: アクティブシートを指す） */
  tourPlan: TourPlan;
  /** loadDrawioFile / GraphViewerAdapterからの警告メッセージ（M1〜。round4: アクティブシートを指す） */
  warnings: (string | EdgeWarning)[];
  /** M1デバッグオーバーレイの操作ハンドル（トグル確認用） */
  debugOverlay?: DebugOverlay;
  /**
   * lanes[0]（既定レーン）のTimeline（M2〜。ファイル未ロード時はsegments:[]）。
   * round3: 複数レーンのうちプライマリ（既定）レーンのみを指す後方互換フィールド。
   * 全レーン分はwindow.__dr.laneTimelinesを参照する。round4: アクティブシートを指す。
   */
  timeline: Timeline;
  /**
   * レーンごとのTimeline一覧（round3 機能5。lanes[i]の走行データ。順序はRouteConfig.lanesと同じ。
   * round4: アクティブシートを指す。round5: 各レーンのtimelines[0]（代表トラック）を指す
   * 後方互換フィールド。全トラック分はlaneTrackTimelinesを参照する）
   */
  laneTimelines?: Timeline[];
  /**
   * レーンごとの全トラックのTimeline一覧（round5。lanes[i].timelines[j]＝レーンiのトラックj）。
   * 「同時に流す」で分裂したトラックも含む。通常（分裂なし）は各要素が長さ1の配列になる。
   */
  laneTrackTimelines?: Timeline[][];
  /**
   * レーンごとの全トラックのactor位相オフセット一覧（round7。lanes[i][j]＝レーンiのトラックjに
   * 対応するオフセット秒配列）。交互ノードのラウンドロビン分割（「1体ずつ交互に別の枝へ」）が
   * 実際にどう割り当てられているかをE2Eから直接確認できる。`null`はそのトラックがラウンドロビン
   * 対象外（従来の連結トラック＝actorCountからの等間隔計算）であることを示す。
   */
  laneTrackActorOffsets?: (readonly number[] | null)[][];
  /** 再生制御インスタンス（M2〜。play/pause/seek/speedをE2Eから直接呼べる） */
  player: Player;
  /** sceneAt関数そのもの。window.__dr.sceneAt(t, window.__dr.timeline, window.__dr.seed)で
   *  任意時刻のSceneを取得し、スクラブ再現性の検証に使える（M2〜） */
  sceneAt: typeof sceneAt;
  /** 演出オーバーレイ用canvas（Scene描画。M1のdebugOverlay用canvasとは別物。M2〜） */
  overlayCanvas?: HTMLCanvasElement;
  /** sceneAtに渡しているbaseSeed（M2〜） */
  seed: number;
  /** ロード済みキャラクターmanifest（M2〜） */
  characters?: CharacterManifestEntry[];
  /** 現在選択中のキャラクターid（M2〜） */
  activeCharacterId?: string;
  /**
   * GIF書き出し（M3〜）。書き出しダイアログUIと同一実装を叩く。
   * width/fps/autoFitAccepted/onProgress/signalを指定でき、Promise<Blob>を返す
   * （成功時は自動ダウンロードも実行される）。E2Eから直接呼べる。
   */
  exportGif?: (opts: ExportGifCallOptions) => Promise<Blob>;
  /**
   * キャラクターをidで切り替える（M4〜）。window.__dr.charactersに載っているid
   * （プリセットまたはアップロード済みキャラ）を指定する。タイムラインには触れず
   * 見た目だけが即時切り替わる（DESIGN.md §5.2: 「走行中でも即時差し替え」）。
   * 該当idが無ければconsole.warnのみでエラーは投げない。
   */
  setCharacter?: (id: string) => void | Promise<void>;
  /**
   * トースト通知インスタンス（M5〜）。`toast.root`（`.dr-toast-region`）配下に現在表示中の
   * `.dr-toast-info` / `.dr-toast-warning` / `.dr-toast-error` 要素が積まれる
   * （DESIGN.md §11: 壊れたXML・複数ページ・巨大図面等の通知をE2Eから確認できる）。
   */
  toast?: Toast;
  /**
   * 現在ロード中の図面が「巨大図面」（DESIGN.md §11: エッジ>80本 or 図面積>6000×6000px）
   * に該当するか（M5〜）。
   */
  isLargeDiagram?: () => boolean;
  /**
   * ノード矩形一覧（round4 機能A。extractNodeGeometries由来）。クリックヒット判定・除外
   * グレーアウト・選択枠の描画に使う。ファイル未ロード時は空配列。round4: アクティブシートを指す。
   */
  nodeGeometries?: NodeGeometry[];
  /**
   * round13: 分岐点ノードの常時バッジ情報（要望3。key=nodeId）。rebuildRoute()内で1回だけ
   * 構築される（currentNumberingと同じ更新規約。アクティブシートを指す）。Mapはevaluate境界を
   * 直接越えられないため、E2Eからは`[...window.__dr.branchBadges.entries()]`のように
   * 変換してから読むこと。
   */
  branchBadges?: ReadonlyMap<string, NodeBranchBadge>;
  /**
   * ノードをidで選択する（round4 機能A）。null=選択解除（ポップオーバーを閉じる）。
   * キャンバス上のノードクリックと同じ経路（selectNode）をE2Eから直接呼べる（アクティブシート対象）。
   */
  selectNode?: (nodeId: string | null) => void;
  /**
   * ノードidの現在の画面矩形（.dr-stage左上を原点とするstage相対px。round4 機能A）を返す。
   * handleStageClickが使う effectiveTransform（ズーム/パン合成済み）＋modelToScreenで解決するため、
   * この矩形中心を stage.getBoundingClientRect().left/top へ足した座標を実クリックすれば、
   * ズーム・パンの有無に関わらずそのノードにヒットする。E2Eが「図中央」ではなく実在ノードの
   * 座標を算出してクリックするために使う。ノード未検出（陳腐化id等）はnull。
   */
  nodeScreenRect?: (nodeId: string) => { x: number; y: number; width: number; height: number } | null;
  /**
   * round10: 現在選択中のエッジid（未選択はnull）。selectEdge()が単一の入口としてこの値を更新する
   * （キャンバスクリック/サイドバー等どの経路で選択されても反映される）。round12まで宣言漏れで
   * 末尾の[key: string]: unknownで通っていた負債を解消した。
   */
  selectedEdgeId?: string | null;
  /** round10: エッジ選択（E2E検証用）。null=選択解除（clearSelection()経由） */
  selectEdge?: (edgeId: string | null) => void;
  /**
   * round10: エッジidの現在の弧長中点（stage相対px）をE2Eから取得する。実在エッジを実クリックする
   * ための代表点（nodeScreenRectのエッジ版）。選択状態には依存しない。エッジ未検出はnull。
   */
  edgeScreenPoint?: (edgeId: string) => { x: number; y: number } | null;
  /**
   * round12: 範囲選択（マーキー）で確定した複数エッジid（2本以上。null=未選択）。
   * selectedEdgeIdとは相互排他（NONE/NODE/EDGE/MULTIは高々1つのみ真になる）。
   */
  selectedEdgeIds?: string[] | null;
  /**
   * round12: 複数エッジ選択の直接呼び出し（E2E用）。currentEdgePaths現存分にフィルタしてから
   * 0本→クリア、1本→selectEdgeへ縮退委譲、2本以上→MULTI（SelectionBar表示）に分岐する。
   */
  selectEdges?: (edgeIds: readonly string[]) => void;
  /**
   * round12: stage相対pxの矩形で範囲選択する（E2E用）。実際のマーキードラッグと同じ
   * screenToModel→edgesIntersectingRectの経路を通ってからselectEdges()を呼ぶ。
   */
  selectEdgesInRect?: (rect: { x: number; y: number; width: number; height: number }) => void;
  /** round12: 範囲選択モード（ヘッダの「範囲選択」トグルボタンでON/OFF）の現在値 */
  marqueeMode?: boolean;
  /**
   * round12: 範囲選択モードのON/OFF切り替え（E2E用）。ヘッダボタンクリックと同じ
   * setMarqueeMode()経路（ボタンaria-pressed・stageの.dr-marquee-modeクラス・
   * window.__dr.marqueeMode自身の同期を一本化する唯一の入口）を通る。
   */
  setMarqueeMode?: (on: boolean) => void;
  /**
   * 複数シート（drawioの複数<diagram>）対応の状態（round4）。ファイル未ロード時は
   * { count: 0, activeIndex: 0, names: [] }。namesはsheetDisplayName解決済みの表示名一覧。
   */
  sheets?: { count: number; activeIndex: number; names: string[] };
  /**
   * シートをindexで切り替える（round4）。ステージ上部のタブクリックと同じ経路
   * （activateSheetそのもの）。未レンダリングのシートは初回のみ遅延レンダリングする。
   * 範囲外indexや現在アクティブなシートと同じindexを指定した場合はno-op。
   */
  setActiveSheet?: (index: number) => Promise<void>;
  /**
   * 経路編集（round3: レーン+交互分岐+終了アクション。round4: ノード除外+レーン別速度/
   * トラフィック数を追加）操作用のE2Eフック。いずれの操作も呼ぶたびに内部でrebuildRoute()相当の
   * 再構築（レーンごとのTimeline再計算・再生位置リセットまたは維持）が走る。
   * resetでdefaultRouteConfig（1レーン・全通行可・終了アクションなし・除外ノードなし）へ戻す。
   * round4: 複数シート対応により、常に「アクティブシート（window.__dr.sheets.activeIndex）の」
   * RouteConfigを対象とする契約になった（他シートのRouteConfigはシート切替まで手を付けられない）。
   */
  route?: {
    getConfig: () => RouteConfig;
    /** エッジの通行禁止フラグを設定する（レーン所属は維持したまま走行対象外にする） */
    setDisabled: (edgeId: string, disabled: boolean) => void;
    /** エッジの終了アクションを設定する。null='なし'（解除） */
    setEndAction: (edgeId: string, action: EdgeEndAction | null) => void;
    /**
     * ノードの分岐モードを設定する（round5。sequential/alternate/simultaneous/{only:edgeId}）。
     * 同一レーンに出次数2以上の枝が無いと効果なし。
     */
    setBranchMode: (nodeId: string, mode: BranchMode) => void;
    /**
     * @deprecated round5以降はsetBranchModeを使うこと。旧E2Eスクリプト互換のためのラッパーで、
     * setBranchMode(nodeId, enabled ? 'alternate' : 'sequential') へ委譲する。
     */
    setAlternating: (nodeId: string, enabled: boolean) => void;
    /** エッジをレーン内で並べ替え、またはレーン間で移動する（D&D並べ替えの実体） */
    moveEdge: (edgeId: string, targetLaneId: string, targetIndex: number) => void;
    /** 新規レーンを追加する（既存idの最大N+1で決定的に採番） */
    addLane: () => void;
    /** レーンを削除する。lanes[0]（既定レーン）は削除不可（no-op）。所属エッジはlanes[0]へ返却される */
    removeLane: (laneId: string) => void;
    /** レーン名を変更する */
    renameLane: (laneId: string, name: string) => void;
    /** レーンの既定キャラを設定する。null=グローバル既定キャラ（CharPicker選択）に追従 */
    setLaneCharacter: (laneId: string, characterId: string | null) => void | Promise<void>;
    /** ノードの経路除外を設定する（round4 機能A）。接続エッジは実効的に通行禁止扱いになる */
    setNodeExcluded: (nodeId: string, excluded: boolean) => void;
    /** レーン速度を設定する（round4）。タイムラインに焼き込まれ、プレビュー・GIF双方に反映される */
    setLaneSpeed: (laneId: string, speed: number) => void;
    /**
     * レーン別トラフィック数を設定する（round4。round14でnull対応）。TRAFFIC_COUNT_MIN〜MAXにクランプされる。
     * count=nullでレーンの上書きを解除し、ヘッダの全体既定値（defaultActorCount）に追従させる。
     */
    setLaneActorCount: (laneId: string, count: number | null) => void;
    /**
     * ヘッダの「全体のキャラ数」既定値を設定する（round14）。TRAFFIC_COUNT_MIN〜MAXにクランプされる。
     * lane.actorCount===null（上書き無し）の全レーンが即座にこの値へ追従する。
     */
    setDefaultActorCount: (count: number) => void;
    /**
     * round12: 範囲選択で確定した複数エッジをまとめてtargetLaneId末尾へ移動する。
     * レーン定義順→レーン内edgeIds順（orderEdgeIdsByLanes）に整列してから移動する。
     */
    moveEdgesToLane: (edgeIds: readonly string[], laneId: string) => void;
    /** round12: 複数エッジをまとめて新規レーンへ移動する（addLane+moveEdgesToLaneの合成） */
    moveEdgesToNewLane: (edgeIds: readonly string[]) => void;
    reset: () => void;
  };
  /**
   * ズーム/パン（round2 機能D）操作用のE2Eフック。setZoomはstage中心を不動点にズームする。
   * round4: アクティブシートのViewStateを対象とする（他シートは切替まで維持される）。
   */
  view?: {
    setZoom: (zoom: number) => void;
    reset: () => void;
    /**
     * round11: 「全体表示」ボタンと同じ実装（computeFitView）を呼び、現在のstageサイズに
     * 図全体が収まるzoom/panへ変更する。図面未ロード時はno-op。
     */
    fit: () => void;
  };
  /**
   * round17: 初回チュートリアル（暗転オーバーレイ+3ステップ）用のE2Eフック。
   * startは既読フラグ（localStorage 'dr-tutorial-seen'）を無視して強制的に開く
   * （ヘッダの「?」ボタンと同じ経路）。resetSeenは既読フラグを消し、次回の図面ロード成功時に
   * 再び自動表示されるようにする（実機で「localStorageクリア→リロード」を模したい場合の代替）。
   */
  tutorial?: {
    start: () => void;
    resetSeen: () => void;
  };
  [key: string]: unknown;
}

declare global {
  interface Window {
    __dr: DrDebugGlobal;
  }
}

export {};
