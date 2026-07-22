// 演出定数の一元管理（DESIGN.md §9 / §14）。
// チューニングはこのファイルの値を変更するだけで完結させる。

/** エッジ走行速度（px/秒。round3: 体感速度アップのため120→200へ引き上げ） */
export const PIXELS_PER_SECOND = 200;
/** エッジ走行の最短所要時間（秒）。極端に短いエッジでも視認できる長さを確保する */
export const MIN_EDGE_DURATION = 0.45;
/** エッジ両端のsmoothstepイージング区間長（秒）。等速の機械感を消す */
export const EDGE_EASE_DURATION = 0.15;

/** ノード到達時の停止時間（秒） */
export const NODE_PAUSE = 0.3;
export const PULSE_RADIUS_FROM = 20;
export const PULSE_RADIUS_TO = 48;
/**
 * ぽよん演出（波紋＋パンチ）の表示時間（秒。DESIGN.md §9）。
 * NODE_PAUSE(0.3s)よりわずかに長く取り、パンチ演出(0.35s)のオーバーシュートが
 * pause区間の終わりで唐突に切れないようにする（区間を跨いでも自然にフェードする）。
 */
export const PULSE_DURATION = 0.4;
/** ノード中心のパンチ風ハイライトの所要時間（秒。DESIGN.md §9: 「easeOutBack 0.35s」） */
export const PULSE_PUNCH_DURATION = 0.35;
/** パンチのピーク倍率（DESIGN.md §9: 「scale 1→1.18→1」） */
export const PULSE_PUNCH_PEAK_SCALE = 1.18;

/** hop（別ノードへのジャンプ）の所要時間（秒。距離によらず固定） */
export const HOP_DURATION = 0.5;
/** hopの放物線の最大高さ(px) */
export const HOP_HEIGHT_MAX = 80;
/** hop高さ = min(HOP_HEIGHT_MAX, 距離 * この比率) */
export const HOP_HEIGHT_RATIO = 0.25;

/** transit（同一ノード内の接続点移動）所要時間 = clamp(距離/この値, MIN, MAX) */
export const TRANSIT_DIVISOR = 240;
export const TRANSIT_MIN_DURATION = 0.2;
export const TRANSIT_MAX_DURATION = 0.5;
/** 浮遊エッジ（source/target idなし）間でhop扱いにする座標距離のしきい値(px) */
export const FLOATING_HOP_THRESHOLD_PX = 2;

/** スプライトのコマ送り: floor(走行累計距離 / STRIDE_PX) がコマ番号（未モジュロ） */
export const STRIDE_PX = 24;

/** パーティクルトレイル（キャラ後方に追従する残像） */
export const TRAIL_COUNT = 4;
export const TRAIL_LIFETIME = 0.6;
export const TRAIL_RADIUS = 8;

/** ラベル吹き出し */
export const BALLOON_POPUP_DELAY = 0.15;
export const BALLOON_FADE_OUT = 0.2;
/** 吹き出し登場時のポップイン演出の所要時間（秒。DESIGN.md §9: 「ポップ→追従→フェード」） */
export const BALLOON_POP_DURATION = 0.12;

/** hop着地の土煙パーティクル（DESIGN.md §9: 「着地点に土煙パーティクル4粒」） */
export const HOP_DUST_COUNT = 4;
export const HOP_DUST_LIFETIME = 0.35;
export const HOP_DUST_RADIUS = 9;

/** 完走フィナーレ（終点で1.8s静止→ループ再開） */
export const FINALE_DURATION = 1.8;

/** テーマ色未指定キャラ（手続き生成の暫定キャラ等）のトレイル既定色 */
export const DEFAULT_TRAIL_COLOR = '#FF9900';

/** main.tsがTimelineに渡す既定のbaseSeed */
export const DEFAULT_SEED = 20260717;

/** round3: 10倍速まで選べるよう選択肢を拡張 */
export const SPEED_OPTIONS = [0.5, 1, 2, 5, 10] as const;
export type SpeedOption = (typeof SPEED_OPTIONS)[number];

/** トラフィック（同時走行キャラ）数の選択範囲と既定値（M6拡張。DESIGN.md §13） */
export const TRAFFIC_COUNT_MIN = 1;
export const TRAFFIC_COUNT_MAX = 10;
export const DEFAULT_TRAFFIC_COUNT = 1;

/** ズーム操作（round2 機能D）の範囲・刻み。src/render/transform.tsのcomposeViewTransform/zoomAtPointが使う */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;
/** +/-ボタン1回あたりの倍率 */
export const ZOOM_STEP = 1.25;
/** round11: 「全体表示」ボタン(computeFitView)が図面の周囲に残す余白(px)。stage内座標基準 */
export const FIT_MARGIN_PX = 16;
/** ホイールズーム: zoom *= FACTOR^(-deltaY) */
export const ZOOM_WHEEL_FACTOR = 1.0015;

// --- round3: 終了アクション（機能7）--------------------------------------------
/** エッジ終了アクション演出の表示時間（秒）。走行終了地点で1回だけ再生する */
export const END_ACTION_DURATION = 1.0;
/**
 * 「待機」アクションの静止時間（秒。round5補足）。既存4種のEND_ACTION_DURATION(1.0)とは
 * 独立した定数（buildTimeline.tsのendActionDuration()がactionの種別ごとに使い分ける）。
 */
export const WAIT_ACTION_DURATION = 2.0;

// --- round3: 交互分岐（機能4） --------------------------------------------------
/** 交互分岐のバリアント数(lcm)の上限クランプ。出次数の異なる交互ノードが多い図での爆発を防ぐ */
export const ALTERNATING_VARIANT_MAX = 12;

// --- round5: 分岐4モード（同時に流す） ------------------------------------------
/**
 * 「同時に流す」の並行トラック数上限クランプ（dedupe後）。ネストした同時分岐の組合せ爆発を防ぐ
 * （countVariants/ALTERNATING_VARIANT_MAXと同じ哲学。カバレッジ保証で「各枝は必ず1トラックで走る」
 * ことは維持しつつ、全組合せは尽くさない）。
 */
export const SIMULTANEOUS_TRACK_MAX = 8;
/**
 * 同時分岐の混合基数列挙を打ち切る生の組合せ数上限（dedupe/クランプ前）。
 * SIMULTANEOUS_TRACK_MAXより大きく取ることで、dedupe後にカバレッジを満たせる余地を残す。
 */
export const SIMULTANEOUS_RAW_ENUM_MAX = 64;

// --- round3: 交差ジャンプ（機能6） ----------------------------------------------
/** 交点判定で端点（ノード接続点）を除外する弧長マージン(px) */
export const CROSS_ENDPOINT_EPS_PX = 6;
/** ジャンプ窓の前後に付与する余白(px)。踏切前後で軽く浮き始める/着地する余裕を作る */
export const CROSS_JUMP_LEAD_PX = 14;
/** 近接する交点をまとめて1回の大きめジャンプにする際の弧長マージン(px) */
export const CROSS_JUMP_MERGE_GAP_PX = 36;
/** 交差ジャンプの放物線の最大高さ(px) */
export const CROSS_JUMP_HEIGHT_MAX = 26;
/** 交差ジャンプ高さ = min(CROSS_JUMP_HEIGHT_MAX, ジャンプ窓の弧長 * この比率) */
export const CROSS_JUMP_HEIGHT_RATIO = 0.3;

// --- round3: 複数レーン（機能5） ------------------------------------------------
/** レーンごとのバッジ縁色パレット（レーン序数でローテーション） */
export const LANE_COLORS = [
  '#FF9900',
  '#00A1C9',
  '#7AA116',
  '#D13212',
  '#8C4FFF',
  '#E7157B',
];

// --- round4: ノード直接操作＋レーン別設定 ----------------------------------------
/**
 * レーン速度の選択肢（round4）。再生速度のSPEED_OPTIONSとは意図的に別定数
 * （「再生速度＝視聴速度・全レーン共通・GIF非反映」と「レーン速度＝コンテンツ設定・
 * タイムラインへ焼き込み・GIF反映」の概念分離を型でも表現する）。
 */
export const LANE_SPEED_OPTIONS = [0.5, 1, 1.5, 2, 3, 5] as const;
export type LaneSpeedOption = (typeof LANE_SPEED_OPTIONS)[number];

/** クリックとドラッグパンを区別する移動量しきい値(px)。未満ならクリック扱い */
export const CLICK_DRAG_THRESHOLD_PX = 5;

/** 経路除外ノードのグレーアウト塗り色（デバッグ表示のON/OFFと独立に常時描画） */
export const NODE_EXCLUDED_FILL = 'rgba(120,120,120,0.45)';
/** 選択中ノードの枠線色 */
export const NODE_SELECTED_STROKE = '#FF9900';

// --- round13: 分岐バッジ（キャンバス常時表示。debugOverlay.ts drawBranchBadges） ---------------
/** 分岐バッジの既定塗り色（エッジ番号バッジのrgba(17,17,17,0.85)と同一。ノード除外グレーアウト
 * と同じく、デバッグ表示のON/OFFと独立に常時描画するレイヤーで使う） */
export const BRANCH_BADGE_FILL = 'rgba(17,17,17,0.85)';
/** 非実効（枝が同一レーンに2本以上無く効果が無い）時のアンバー塗り色。--dr-warning: #8d6605 に対応させたrgba */
export const BRANCH_BADGE_WARN_FILL = 'rgba(141,102,5,0.92)';
/** バッジの縁取り色 */
export const BRANCH_BADGE_STROKE = '#ffffff';
/** バッジの高さ(px)。エッジ番号バッジと同方針でズームしても固定サイズにする（位置のみ追従） */
export const BRANCH_BADGE_HEIGHT_PX = 18;
/** バッジの最大幅(px)。{only}の枝名ラベルが長い場合はこの幅で収まるよう文字を切り詰める */
export const BRANCH_BADGE_MAX_WIDTH_PX = 72;

// --- エッジ直接編集: エッジヒット判定 -------------------------------------------
/**
 * エッジクリック/ホバー判定の許容距離(スクリーンpx)。呼び出し側で
 * `EDGE_HIT_TOLERANCE_PX / effectiveTransform().scale` によりモデル座標へ換算してから
 * src/core/edgeHitTest.ts の hitTestEdge に渡す（hitTestNodeのモデル座標流儀と整合）。
 */
export const EDGE_HIT_TOLERANCE_PX = 8;
