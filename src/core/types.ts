// core層の共有データ契約（DESIGN.md §6.2 / §7）。
// DOM・viewer.min.js非依存の純粋データ型のみを置く。

/** モデル座標系（zoom非依存）の1点 */
export interface Pt {
  x: number;
  y: number;
}

/** 交差ジャンプ（round3 機能6）: エッジ自身の弧長座標系でのジャンプ区間 */
export interface JumpWindow {
  /** 弧長(px)。この区間内をkinematicsAtが放物線オフセットで飛び越える */
  start: number;
  end: number;
}

/**
 * 1本のエッジの折れ線経路（DESIGN.md §7③の出力）。
 * points はモデル座標に正規化済み（p_model = p_view/scale - translate）。
 * reversed は「draw.io上で矢印を手動反転したケース」を検出し、点列を
 * source→target方向になるよう反転済みであることを示す。
 */
export interface EdgePath {
  id: string;
  label: string;
  points: Pt[];
  length: number;
  sourceId: string | null;
  targetId: string | null;
  reversed: boolean;
  /**
   * 交差ジャンプ窓（round3 機能6）。ファイルロード時にcomputeCrossJumpWindows→
   * withJumpWindowsで焼き込む。未設定/空配列ならジャンプ演出なし（従来と完全一致）。
   */
  jumpWindows?: readonly JumpWindow[];
}

/** GraphViewerAdapterが検出した非致命的な問題（getState null等）の警告 */
export interface EdgeWarning {
  edgeId: string;
  message: string;
}

/**
 * 巡回計画（DESIGN.md §7④）。シリアライズ可能なJSON。
 * edgeOrder は EdgePath.id の巡回順序（重複なし・全エッジ網羅）。
 */
export interface TourPlan {
  version: number;
  edgeOrder: string[];
}

// --- 経路編集（round2 機能B+C→round3 レーン+交互分岐へ全面改訂）------------------
// round3: 「1分岐=1枝選択」のbranchChoicesモデルを廃止し、複数レーン（LaneDef）＋
// 交互分岐（alternatingNodeIds）モデルに置き換える（破壊的変更）。
// resolveRouteState()自体は disabledEdgeIds/branchChoices を直接引数で受ける汎用の
// 「除外集合の解決」関数としてsrc/core/traversal.tsに残り、src/core/lanes.tsが
// 交互分岐のバリアントごとの走行エッジ集合を求める内部部品として再利用する。

/**
 * エッジ1本の経路上の状態。
 * - active: 走行対象
 * - disabled: 明示的な通行禁止、または（レーン内で）分岐で選ばれなかった枝・
 *   その枝選択の結果新たに到達不能になった下流。resolveRouteStateの視点からは
 *   区別する意味が無いためひとつにまとめている（呼び出し側が用途に応じて解釈する）。
 */
export type EdgeRouteStatus = 'active' | 'disabled';

/**
 * エッジ終了アクション（round3 機能7）。'なし'はendActionsマップに未登録で表現する。
 * round5補足: 'wait'（待機）を追加。既存4種はEND_ACTION_DURATION(1.0s)のまま、
 * waitのみWAIT_ACTION_DURATION(2.0s)で可変長になる（buildTimeline.tsのendActionDuration参照）。
 * round11補足: 'joy'（喜び）を追加。既存4種と同じくEND_ACTION_DURATION(1.0s)の固定長。
 * round: 'exit'（終了）を追加。他の6種と異なり演出（ActionSegment）は一切生成しない特殊値
 * （buildTimeline.tsが専用に扱う）。'exit'が設定されたエッジを走り終えたトラックは、その場で
 * タイムラインが打ち切られ（それ以降のエッジは含まれない）、既存のFINALE_DURATION=0の
 * 「残留なしで即座に次の周回へ」と同じ挙動でキャラが消える。
 */
export type EdgeEndAction = 'write' | 'defeat' | 'search' | 'signal' | 'wait' | 'joy' | 'exit';

/** レーン定義（round3 機能5→round4でspeed/actorCountを追加） */
export interface LaneDef {
  /** 'lane-1'等。採番は既存idの最大N+1（決定的） */
  id: string;
  /** 既定'レーン1'。リネーム可 */
  name: string;
  /** null = グローバル既定キャラ（CharPicker選択）に追従 */
  characterId: string | null;
  /** レーン内巡回順（D&Dの真実源）。全エッジはちょうど1レーンに所属する */
  edgeIds: readonly string[];
  /** レーン速度係数（round4）。タイムライン全体を1/speedにスケールして焼き込む。既定1 */
  speed: number;
  /**
   * レーン別トラフィック数（round4→round14でnull許容化）。
   * null = ヘッダの全体既定値（RouteConfig.defaultActorCount）に追従する
   * （characterId: null=グローバル既定キャラに追従、と対称のモデル）。
   * 数値のときはTRAFFIC_COUNT_MIN..MAXにクランプ済みの上書き値。
   * 実効値（追従込みの解決済み数値）はbuildLaneRuntimesが求めるLaneRuntime.effectiveActorCountを見ること。
   */
  actorCount: number | null;
}

/**
 * 分岐ノードの動作モード（round5）。キー無し = 'sequential'（既定）。
 * - sequential: 順番に流す（既定・従来のDFS順全枝走行）
 * - alternate: 交互に流す（従来の交互＝バリアント直列連結。旧alternatingNodeIdsのON相当）
 * - simultaneous: 同時に流す（分裂＝トラック並行オーバーレイ。round5新規）
 * - { only: edgeId }: 指定枝(edgeId)だけ流す（round5新規）
 */
export type BranchMode = 'sequential' | 'alternate' | 'simultaneous' | { only: string };

/** 経路編集の設定（DOM非依存・シリアライズ不要のUI状態）。round3でLaneDef群を持つv2に全面改訂。round4でexcludedNodeIdsを追加（v2.1）。round5でalternatingNodeIds→branchModesへ破壊的変更（v3） */
export interface RouteConfig {
  /** 明示的に通行禁止にしたエッジid集合（レーン所属は維持したまま走行対象外にする） */
  disabledEdgeIds: ReadonlySet<string>;
  /**
   * 分岐ノードごとの動作モード（round5。旧alternatingNodeIdsを置換する破壊的変更）。
   * キー無し = 'sequential'（endActionsの「なし」と同じ、キー削除で既定を表現する流儀）。
   */
  branchModes: ReadonlyMap<string, BranchMode>;
  /** エッジごとの終了アクション（round3 機能7）。キー無し = 'なし' */
  endActions: ReadonlyMap<string, EdgeEndAction>;
  /** 経路から除外したノードid集合（round4 機能A）。接続エッジは実効的に通行禁止扱いになる */
  excludedNodeIds: ReadonlySet<string>;
  /** lanes[0]が既定レーン（削除不可） */
  lanes: readonly LaneDef[];
  /**
   * ヘッダの「全体のキャラ数」既定値（round14）。TRAFFIC_COUNT_MIN..MAXにクランプ済み。
   * lane.actorCount===nullのレーンはこの値に追従する（buildLaneRuntimesが解決する）。
   */
  defaultActorCount: number;
  /**
   * 並走フラグ付きエッジid集合（round: 並走機能）。フラグの意味は「レーン内で直前の走行対象
   * エッジと同じ順番で並走する」。レーン内の先頭エッジ（＝直前の走行対象エッジが存在しない）に
   * 付いたフラグは無視される（スロットリーダー扱い。runnableEdges基準でlanes.tsの
   * computeParallelGroupsが導出する）。並走グループ（サイズ2以上の連続フラグ塊）は
   * disabledEdgeIds/excludedNodeIds/branchModesと同じくrunnableEdgesの走査結果から都度
   * 導出するデータであり、LaneDef自体には手を入れない（disabledEdgeIdsと同じ流儀の独立集合）。
   */
  parallelEdgeIds: ReadonlySet<string>;
}

/**
 * ノードの軸平行矩形（モデル座標。round4 機能A）。
 * キャンバス上のクリックヒット判定・除外グレーアウト・選択枠の描画に使う。
 */
export interface NodeGeometry {
  id: string;
  /** 左上（モデル座標） */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 出次数2以上のノード（分岐点）とその出ていくエッジ一覧（機能B用） */
export interface BranchPoint {
  nodeId: string;
  outgoingEdgeIds: string[];
}

/** resolveRouteState()の戻り値 */
export interface RouteState {
  /** 走行対象。入力edges配列の順序を保持する */
  activeEdges: EdgePath[];
  status: Map<string, EdgeRouteStatus>;
}

// --- アニメーションエンジン（DESIGN.md §8）---------------------------------

/** エッジ走行中（DESIGN.md §8.2） */
export interface EdgeSegment {
  kind: 'edge';
  edge: EdgePath;
  t0: number;
  t1: number;
}

/** ノード到達の間（波紋・パンチ演出はrender層がこの区間内で計算する） */
export interface PauseSegment {
  kind: 'pause';
  nodeId: string;
  at: Pt;
  t0: number;
  t1: number;
}

/** 同一ノード内の接続点移動（歩き渡り。DESIGN.md §8.2） */
export interface TransitSegment {
  kind: 'transit';
  nodeId: string;
  from: Pt;
  to: Pt;
  t0: number;
  t1: number;
}

/** 別ノードへのジャンプ（放物線。DESIGN.md §8.2） */
export interface HopSegment {
  kind: 'hop';
  from: Pt;
  to: Pt;
  t0: number;
  t1: number;
}

/** 完走演出（紙吹雪等） */
export interface FinaleSegment {
  kind: 'finale';
  t0: number;
  t1: number;
}

/**
 * エッジ終了アクション演出区間（round3 機能7）。edge→pause（targetIdあり時）の後、
 * または浮遊エッジならedgeの直後に挿入される。atはエッジ終端座標（演出の原点）。
 */
export interface ActionSegment {
  kind: 'action';
  action: EdgeEndAction;
  edgeId: string;
  at: Pt;
  t0: number;
  t1: number;
}

/**
 * トラック等長化のための待機区間（round5）。padTimelineのみが生成する。演出ゼロ
 * （ノード波紋等は一切出さない）の純粋な静止区間で、ユーザーが設定する終了アクション
 * 'wait'（ActionSegment）とは型レベルで完全に別物（責務の混同を防ぐ）。
 */
export interface IdleSegment {
  kind: 'idle';
  /** 静止位置（直前の有効座標） */
  at: Pt;
  t0: number;
  t1: number;
}

export type TimelineSegment =
  | EdgeSegment
  | PauseSegment
  | TransitSegment
  | HopSegment
  | FinaleSegment
  | ActionSegment
  | IdleSegment;

/** buildTimelineの出力（DESIGN.md §7⑤）。segmentsは時間軸上で連続・非重複。 */
export interface Timeline {
  segments: TimelineSegment[];
  totalDuration: number;
}

// --- sceneAt(t) の出力（DESIGN.md §8.1）------------------------------------

export interface ActorState {
  x: number;
  y: number;
  facing: 1 | -1;
  spriteFrame: number;
  /** ジャンプ離着陸の縦横比。1.0=通常 */
  squash: number;
  airborne: boolean;
  /**
   * 静止セグメント（pause/action/idle/finale）にいるか（round: ×N重なりバッジ用）。
   * edge/transit/hopの走行中は常にfalse。近接クラスタリング（src/core/actorCluster.ts）は
   * このフラグがtrueのactorのみを対象にすることで、「走行中の一瞬の交差ですれ違いに
   * ×2が出てチラつく」誤爆を避ける。
   */
  stationary: boolean;
  /**
   * エッジ終了アクション演出中の状態（round3 機能7）。actionセグメント内のみ非null。
   * progressは0..1（区間内の経過割合）。render層（sprites.ts）がdefeat時の
   * 回転・傾き・スケール等、キャラ自身に掛かる演出をこの値から計算する。
   */
  effect: { kind: EdgeEndAction; progress: number } | null;
}

/**
 * ラベル吹き出しの状態（round11: 全actor分を配列で持つよう拡張）。
 * actorIndexはScene.actors[]のインデックス（どのactorの吹き出しか）。
 */
export interface BalloonState {
  text: string;
  x: number;
  y: number;
  alpha: number;
  /** ポップイン演出のスケール（M4拡張。DESIGN.md §9: 「ポップ→追従→フェード」の登場部分） */
  scale: number;
  /** どのactorの吹き出しか（Scene.actors[]のインデックス） */
  actorIndex: number;
}

/**
 * ノード到達ぽよん演出の状態（M4拡張。DESIGN.md §9）。
 * x/yはノード中心の位置（render層がnodeId→座標を再解決しなくて済むよう、
 * sceneAt側で解決済みの値を持つ）。ringRadius/ringAlpha/punchScaleは
 * ageから導かれる既に解決済みのアニメーション値で、render層は数値をそのまま描くだけでよい。
 */
export interface PulseState {
  nodeId: string;
  x: number;
  y: number;
  age: number;
  /** 波紋リングの半径(px)。PULSE_RADIUS_FROM→PULSE_RADIUS_TO */
  ringRadius: number;
  /** 波紋リングのアルファ(0..1)。0.8→0 */
  ringAlpha: number;
  /** ノード中心のパンチ風ハイライトのスケール(1.0=通常。ピークでPULSE_PUNCH_PEAK_SCALE) */
  punchScale: number;
}

export interface TrailParticle {
  x: number;
  y: number;
  alpha: number;
  r: number;
}

/** hop着地の土煙パーティクル（M4拡張。DESIGN.md §9: 「着地点に土煙パーティクル4粒」） */
export interface DustParticle {
  x: number;
  y: number;
  alpha: number;
  r: number;
}

/**
 * エッジ終了アクションの演出状態（round3 機能7）。actorごとに1エントリで、
 * actionセグメント区間内にいる間だけScene.endEffectsに積まれる。
 * x/yはエッジ終端座標（=actorの現在位置と同じ。render層が再解決しなくて済む）。
 */
export interface EndActionEffectState {
  kind: EdgeEndAction;
  x: number;
  y: number;
  /** 0..1（区間内の経過割合） */
  progress: number;
  /** どのactorの演出か（Scene.actors[]のインデックス） */
  actorIndex: number;
}

/**
 * sceneAt(t)の出力（DESIGN.md §8.1）。副作用ゼロ・状態ゼロの純粋データ。
 * 同じtを何度呼んでも同じSceneが返る（決定性）。
 */
export interface Scene {
  /** プライマリアクター（後方互換。常に actors[0] と同一参照） */
  actor: ActorState;
  /**
   * 全アクター（トラフィック複数体。M6拡張）。
   * i番目(i>=1)はプライマリからtimeline.totalDuration/actorCount*i秒だけ遅れた
   * 位相のActorState（時間オフセット再生。DESIGN.md §13）。長さは常に1以上で、
   * actors[0] === actor（参照一致）。
   */
  actors: ActorState[];
  activeEdgeId: string | null;
  /** 各エッジの走破率 0..1。未到達のエッジはキー自体が存在しない（0扱い） */
  edgeProgress: Map<string, number>;
  /**
   * ラベル吹き出し（round11: 全actor分を配列化。endEffectsと同型パターン）。
   * エッジ走行中でラベルがありalpha>0のactorの分だけactorIndex昇順で入る。
   */
  balloons: BalloonState[];
  pulses: PulseState[];
  trail: TrailParticle[];
  /** hop着地の土煙（M4拡張） */
  dust: DustParticle[];
  /** エッジ終了アクション演出（round3 機能7）。actionセグメント内にいるactorの分だけ入る */
  endEffects: EndActionEffectState[];
}
