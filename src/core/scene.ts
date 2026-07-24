// 中核: sceneAt(t) 純粋関数（DESIGN.md §6.2 / §8.1）。
//
// 副作用ゼロ・状態ゼロ。同じ(t, timeline, seed)を何度呼んでも同じSceneが返る。
// シーク・GIF書き出し・ループの全てがこの1点の決定性から自動的に正しくなる。
// パーティクル等の乱数は全てmulberry32のシード付きPRNGを、発生時刻をキーに
// 都度初期化して計算する（Math.random()は一切使わない）。

import {
  BALLOON_FADE_OUT,
  BALLOON_POPUP_DELAY,
  BALLOON_POP_DURATION,
  CROSS_JUMP_HEIGHT_MAX,
  CROSS_JUMP_HEIGHT_RATIO,
  EDGE_EASE_DURATION,
  HOP_DUST_COUNT,
  HOP_DUST_LIFETIME,
  HOP_DUST_RADIUS,
  HOP_HEIGHT_MAX,
  HOP_HEIGHT_RATIO,
  PULSE_DURATION,
  PULSE_PUNCH_DURATION,
  PULSE_PUNCH_PEAK_SCALE,
  PULSE_RADIUS_FROM,
  PULSE_RADIUS_TO,
  STRIDE_PX,
  TRAIL_COUNT,
  TRAIL_LIFETIME,
  TRAIL_RADIUS,
} from './constants.ts';
import {
  clamp,
  easeOutBack,
  easedEdgeProgress,
  jumpArc,
  lerp,
  punchCurve,
  smoothstep,
} from './mathUtils.ts';
import { lastHorizontalDirectionInPolyline, pointAtPolyline } from './polyline.ts';
import { mulberry32, spawnSeed } from './rng.ts';
import type { ActorState, BalloonState, JumpWindow, Pt, Scene, Timeline, TimelineSegment } from './types.ts';

// --- 時刻の正規化・セグメント探索 ------------------------------------------

/** ループを考慮してtを[0, totalDuration)に正規化する（ループ先頭でリセット） */
function wrapTime(t: number, totalDuration: number): number {
  if (totalDuration <= 0) return 0;
  return ((t % totalDuration) + totalDuration) % totalDuration;
}

/** tt が属するセグメントのインデックスを返す（segmentsは時間軸上で連続・昇順が前提） */
function findSegmentIndex(segments: readonly TimelineSegment[], tt: number): number {
  for (let i = 0; i < segments.length; i++) {
    if (tt < segments[i]!.t1 || i === segments.length - 1) return i;
  }
  return segments.length - 1;
}

// --- finaleの位置解決（レビュー指摘の修正） ----------------------------------
// 修正前は「直前がpauseでなければ{x:0,y:0}にフォールバック」しており、末尾が浮遊エッジ
// （source/target欠落でbuildTimelineがpauseを挿入しない）で終わる図ではキャラ・紙吹雪・
// トレイルがfinale開始時に原点へ瞬間移動する不具合があった。
// 種別を問わず「セグメントの終端座標」を定義し、直前セグメントから遡って最初に見つかった
// 有効座標を採用することで、pause以外（edge/transit/hop）で終わる場合も正しく解決する。

/**
 * セグメントの終端座標（=そのセグメントが終わった時点でキャラがいる位置）。finaleはnull。
 * round5: lanes.tsのpadTimelineが「最後の有効座標」を求めるためexportする（finale唯一のケース等
 * で遡り探索に使う。resolveFinaleOriginと同じロジックをlanes側で再利用するため公開する）。
 */
export function segmentEndPoint(seg: TimelineSegment): Pt | null {
  switch (seg.kind) {
    case 'edge': {
      const last = seg.edge.points[seg.edge.points.length - 1];
      return last ? { x: last.x, y: last.y } : null;
    }
    case 'pause':
      return seg.at;
    case 'transit':
    case 'hop':
      return seg.to;
    case 'action':
      return seg.at;
    case 'idle':
      return seg.at;
    case 'finale':
      return null;
  }
}

/** finaleセグメント自身より前を種別問わず遡り、最後の有効座標を採る（{0,0}固定を避ける） */
function resolveFinaleOrigin(segments: readonly TimelineSegment[], finaleIdx: number): Pt {
  for (let i = finaleIdx - 1; i >= 0; i--) {
    const p = segmentEndPoint(segments[i]!);
    if (p) return p;
  }
  return { x: 0, y: 0 }; // 全セグメントがfinaleのみ等、位置を導けない特殊ケースの最終フォールバック
}

/**
 * セグメントの開始座標（=そのセグメントに入る直前にキャラがいる位置）。finaleはnull
 * （segmentEndPointと対の関数。round: 並走のスタッガー開始（lanes.tsのprependIdle）が
 * トラック先頭に足す待機区間の静止位置を求めるためexportする）。
 */
export function segmentStartPoint(seg: TimelineSegment): Pt | null {
  switch (seg.kind) {
    case 'edge': {
      const first = seg.edge.points[0];
      return first ? { x: first.x, y: first.y } : null;
    }
    case 'pause':
      return seg.at;
    case 'transit':
    case 'hop':
      return seg.from;
    case 'action':
      return seg.at;
    case 'idle':
      return seg.at;
    case 'finale':
      return null;
  }
}

// --- 位置・squash・airborne -------------------------------------------------

interface Kinematics {
  x: number;
  y: number;
  squash: number;
  airborne: boolean;
  /** 静止セグメント（pause/action/idle/finale）内か（round: ×N重なりバッジ用） */
  stationary: boolean;
  segIndex: number;
}

/**
 * 交差ジャンプ（round3 機能6）: 走行弧長distanceがjumpWindowsのいずれかの区間内なら
 * 放物線オフセットを返す。時間ではなく弧長基準のため、速度変更・シーク・GIF書き出し
 * いずれでも同じ位置で決定的にジャンプする（DESIGN.md round3計画 §7）。
 */
function crossJumpOffsetAt(
  windows: readonly JumpWindow[] | undefined,
  distance: number,
): { dy: number; squash: number } | null {
  if (!windows || windows.length === 0) return null;
  for (const w of windows) {
    if (distance < w.start || distance > w.end) continue;
    const span = w.end - w.start;
    if (span <= 0) return null;
    const u = (distance - w.start) / span;
    const height = Math.min(CROSS_JUMP_HEIGHT_MAX, span * CROSS_JUMP_HEIGHT_RATIO);
    return jumpArc(u, height);
  }
  return null;
}

function kinematicsAt(timeline: Timeline, tt: number): Kinematics {
  const segments = timeline.segments;
  const idx = findSegmentIndex(segments, tt);
  const seg = segments[idx]!;

  switch (seg.kind) {
    case 'edge': {
      const frac = easedEdgeProgress(tt - seg.t0, seg.t1 - seg.t0, EDGE_EASE_DURATION);
      const distance = frac * seg.edge.length;
      const { point } = pointAtPolyline(seg.edge.points, distance);
      const jump = crossJumpOffsetAt(seg.edge.jumpWindows, distance);
      if (jump) {
        return { x: point.x, y: point.y - jump.dy, squash: jump.squash, airborne: true, stationary: false, segIndex: idx };
      }
      return { x: point.x, y: point.y, squash: 1, airborne: false, stationary: false, segIndex: idx };
    }
    case 'transit': {
      const dur = seg.t1 - seg.t0;
      const frac = dur > 0 ? clamp((tt - seg.t0) / dur, 0, 1) : 1;
      return {
        x: lerp(seg.from.x, seg.to.x, frac),
        y: lerp(seg.from.y, seg.to.y, frac),
        squash: 1,
        airborne: false,
        stationary: false,
        segIndex: idx,
      };
    }
    case 'hop': {
      const dur = seg.t1 - seg.t0;
      const u = dur > 0 ? clamp((tt - seg.t0) / dur, 0, 1) : 1;
      const baseX = lerp(seg.from.x, seg.to.x, u);
      const baseY = lerp(seg.from.y, seg.to.y, u);
      const dist = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
      const height = Math.min(HOP_HEIGHT_MAX, dist * HOP_HEIGHT_RATIO);
      const { dy, squash } = jumpArc(u, height);
      return { x: baseX, y: baseY - dy, squash, airborne: true, stationary: false, segIndex: idx };
    }
    case 'action': {
      return { x: seg.at.x, y: seg.at.y, squash: 1, airborne: false, stationary: true, segIndex: idx };
    }
    case 'pause': {
      return { x: seg.at.x, y: seg.at.y, squash: 1, airborne: false, stationary: true, segIndex: idx };
    }
    case 'idle': {
      return { x: seg.at.x, y: seg.at.y, squash: 1, airborne: false, stationary: true, segIndex: idx };
    }
    case 'finale': {
      const at = resolveFinaleOrigin(segments, idx);
      return { x: at.x, y: at.y, squash: 1, airborne: false, stationary: true, segIndex: idx };
    }
  }
}

// --- 向き（facing） ---------------------------------------------------------
// DESIGN.md §8.4: 「回転させず反転のみ。水平移動でfacingを更新、垂直移動中は直前のfacingを維持」。
// sceneAtは状態を持たないため、「直前のfacing」を過去のセグメントを遡って都度再計算する。

function currentSegmentPartialFacing(seg: TimelineSegment, tt: number): 1 | -1 | null {
  switch (seg.kind) {
    case 'edge': {
      const frac = easedEdgeProgress(tt - seg.t0, seg.t1 - seg.t0, EDGE_EASE_DURATION);
      return lastHorizontalDirectionInPolyline(seg.edge.points, frac * seg.edge.length);
    }
    case 'transit':
    case 'hop': {
      const dur = seg.t1 - seg.t0;
      if (dur > 0 && tt - seg.t0 <= 0) return null;
      const dx = seg.to.x - seg.from.x;
      if (Math.abs(dx) < 1e-6) return null;
      return dx > 0 ? 1 : -1;
    }
    case 'pause':
    case 'action':
    case 'idle':
    case 'finale':
      return null;
  }
}

function fullSegmentFacing(seg: TimelineSegment): 1 | -1 | null {
  switch (seg.kind) {
    case 'edge':
      return lastHorizontalDirectionInPolyline(seg.edge.points, seg.edge.length);
    case 'transit':
    case 'hop': {
      const dx = seg.to.x - seg.from.x;
      if (Math.abs(dx) < 1e-6) return null;
      return dx > 0 ? 1 : -1;
    }
    case 'pause':
    case 'action':
    case 'idle':
    case 'finale':
      return null;
  }
}

function facingAt(timeline: Timeline, segIndex: number, tt: number): 1 | -1 {
  const segments = timeline.segments;
  const seg = segments[segIndex]!;

  const partial = currentSegmentPartialFacing(seg, tt);
  if (partial != null) return partial;

  for (let i = segIndex - 1; i >= 0; i--) {
    const full = fullSegmentFacing(segments[i]!);
    if (full != null) return full;
  }
  // ループ先頭より前は「前の周回の末尾」とみなして遡り続ける（周回間でも連続にする）
  for (let i = segments.length - 1; i > segIndex; i--) {
    const full = fullSegmentFacing(segments[i]!);
    if (full != null) return full;
  }
  return 1; // 水平移動が一切ない特殊ケースのデフォルト
}

// --- 走行累計距離（スプライトのコマ送り用） ---------------------------------

function segmentDistance(seg: TimelineSegment): number {
  switch (seg.kind) {
    case 'edge':
      return seg.edge.length;
    case 'transit':
    case 'hop':
      return Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
    case 'pause':
    case 'action':
    case 'idle':
    case 'finale':
      return 0;
  }
}

function segmentProgressFraction(seg: TimelineSegment, tt: number): number {
  switch (seg.kind) {
    case 'edge':
      return easedEdgeProgress(tt - seg.t0, seg.t1 - seg.t0, EDGE_EASE_DURATION);
    case 'transit':
    case 'hop': {
      const dur = seg.t1 - seg.t0;
      return dur > 0 ? clamp((tt - seg.t0) / dur, 0, 1) : 1;
    }
    case 'pause':
    case 'action':
    case 'idle':
    case 'finale':
      return 0;
  }
}

/** actionセグメント内のprogress(0..1)。区間長0なら1（即完了扱い） */
function actionProgressAt(t0: number, t1: number, tt: number): number {
  const dur = t1 - t0;
  return dur > 0 ? clamp((tt - t0) / dur, 0, 1) : 1;
}

/** kinematicsAtが解決したセグメントから、actionセグメントであればeffectを取り出す */
function actionEffectFromSeg(seg: TimelineSegment, tt: number): ActorState['effect'] {
  if (seg.kind !== 'action') return null;
  return { kind: seg.action, progress: actionProgressAt(seg.t0, seg.t1, tt) };
}

function cumulativeDistanceAt(timeline: Timeline, segIndex: number, tt: number): number {
  let sum = 0;
  for (let i = 0; i < segIndex; i++) sum += segmentDistance(timeline.segments[i]!);
  const seg = timeline.segments[segIndex]!;
  sum += segmentDistance(seg) * segmentProgressFraction(seg, tt);
  return sum;
}

// --- 複数アクター（トラフィック数。M6拡張。DESIGN.md §13 / round7ラウンドロビン化） --------
// 時間オフセット再生方式: 各actorはプライマリ(tt)から特定の秒数だけ位相をずらした
// ActorStateを計算する（buildTimeline/traversal/Playerは無変更）。オフセットの決め方は
// 呼び出し側の意図によって2通りある（sceneAtの`actorOffsets`引数で切り替える）。
//
// 1. actorOffsets未指定（従来経路）: i体目は `t - i*totalDuration/actorCount` 秒
//    （1本のTimeline上を等間隔ですれ違う。順番モード・N=1の交互モード（周回ごとに枝が
//    切り替わる。1体では「群れが分裂する」意味を持てないため連結タイムラインのまま）で使う）。
// 2. actorOffsets指定（round7: 交互モードのラウンドロビン化）: lanes.tsのbuildLaneRuntimesが
//    「actor i → 枝(i mod V)」で1体ずつ交互に別の並行トラックへ振り分け、各トラックが
//    担当するactorの絶対位相オフセット列を事前計算して渡す。sceneAtはトラック内で
//    「actors[j] = 位相(t - offsets[j])の状態」を計算するだけで、その値の由来（交互分岐か
//    どうか）を一切知らない（責務分離。設計判断: オフセット導出はlanes.ts、消費はscene.tsに限定）。
//    offsets[0]がそのトラックの「代表actor」の位相になる（0とは限らない。トラックによっては
//    先頭actorも位相がずれている）。

// --- ラベル吹き出し（DESIGN.md §9: 「ポップ→追従→フェード」） -----------------
// エッジ走行中でラベルがあるactorの頭上に表示する。round11: 全actor分を配列で持つため、
// 「セグメント＋現在時刻＋座標」からballoon 1個分の状態を求める純関数として独立させ、
// プライマリ・オフセットアクターの両方から呼ぶ（endEffectsと同型パターン）。

/** セグメントがedge・ラベルあり・表示条件を満たす場合のみ吹き出し状態を返す（actorIndexは呼び出し側が付与） */
function balloonFromSeg(
  seg: TimelineSegment,
  tt: number,
  x: number,
  y: number,
): Omit<BalloonState, 'actorIndex'> | null {
  if (seg.kind !== 'edge' || !seg.edge.label) return null;
  const localT = tt - seg.t0;
  if (localT < BALLOON_POPUP_DELAY) return null;
  const dur = seg.t1 - seg.t0;
  const fadeStart = Math.max(dur - BALLOON_FADE_OUT, BALLOON_POPUP_DELAY);
  const fadeSpan = Math.max(dur - fadeStart, 1e-6);
  const alpha = localT <= fadeStart ? 1 : 1 - clamp((localT - fadeStart) / fadeSpan, 0, 1);
  if (alpha <= 0) return null;
  // ポップイン（DESIGN.md §9: 「ポップ→追従→フェード」）。登場直後のみeaseOutBackで
  // 軽くオーバーシュートさせ、以降は1に収束する（フェード中もscaleは1のまま）
  const popU = (localT - BALLOON_POPUP_DELAY) / BALLOON_POP_DURATION;
  const scale = popU >= 1 ? 1 : easeOutBack(popU, 2.2);
  return { text: seg.edge.label, x, y: y - 30, alpha, scale };
}

/**
 * 時刻tt（wrap済み）における1体分のスナップショット（ActorState＋吹き出し）。
 * オフセットアクター専用ヘルパー。kinematicsAt/segはActorStateとballoon計算で
 * 1回だけ算出して両方に流用する。
 */
function actorSnapshotAt(
  timeline: Timeline,
  tt: number,
): { actor: ActorState; balloon: Omit<BalloonState, 'actorIndex'> | null } {
  const kin = kinematicsAt(timeline, tt);
  const seg = timeline.segments[kin.segIndex]!;
  const facing = facingAt(timeline, kin.segIndex, tt);
  const distance = cumulativeDistanceAt(timeline, kin.segIndex, tt);
  const actor: ActorState = {
    x: kin.x,
    y: kin.y,
    facing,
    spriteFrame: Math.floor(distance / STRIDE_PX),
    squash: kin.squash,
    airborne: kin.airborne,
    stationary: kin.stationary,
    effect: actionEffectFromSeg(seg, tt),
  };
  const balloon = balloonFromSeg(seg, tt, kin.x, kin.y);
  return { actor, balloon };
}

// --- トレイル（乱数演出。spawn時刻キー/固定シード） -------------------------

function computeTrail(timeline: Timeline, tt: number, seed: number): Scene['trail'] {
  const step = TRAIL_LIFETIME / (TRAIL_COUNT + 1);
  const particles: Scene['trail'] = [];

  for (let i = 1; i <= TRAIL_COUNT; i++) {
    const age = i * step;
    if (age > TRAIL_LIFETIME) continue;
    const spawnT = tt - age;
    // レビュー指摘: 周回リスタート直後（tt-age<0）にwrapTimeで前周回のfinale/終点付近へ
    // 回り込むと、始点にいるはずのキャラのトレイルだけ終点にテレポートして散る。
    // spawnTが負（=前周回に発生した粒子）はスキップし、同一周回内の履歴のみ描画する
    // （0<=spawnT<tt<=totalが保証されるためwrapTimeは不要）。
    if (spawnT < 0) continue;
    const kin = kinematicsAt(timeline, spawnT);
    const rng = mulberry32(spawnSeed(seed, spawnT));
    const jitterX = (rng() - 0.5) * 6;
    const jitterY = (rng() - 0.5) * 6;
    const lifeFrac = age / TRAIL_LIFETIME;
    particles.push({
      x: kin.x + jitterX,
      y: kin.y + jitterY,
      alpha: Math.max(0, 0.5 * (1 - lifeFrac)),
      r: Math.max(0, TRAIL_RADIUS * (1 - lifeFrac)),
    });
  }
  return particles;
}

// --- ノード到達ぽよん（波紋＋パンチ。DESIGN.md §9） --------------------------
// pauseセグメント自体（NODE_PAUSE=0.3s）より表示時間(PULSE_DURATION)をわずかに長く取り、
// 区間を跨いでも自然にフェードするようにする（trail/dustと同様、spawn時刻起点で
// 「発生してから何秒経ったか」をwrapTime経由で求めるイベント駆動方式）。

function computePulses(timeline: Timeline, tt: number): Scene['pulses'] {
  const total = timeline.totalDuration;
  const pulses: Scene['pulses'] = [];

  for (const seg of timeline.segments) {
    if (seg.kind !== 'pause') continue;
    const age = wrapTime(tt - seg.t0, total);
    if (age > PULSE_DURATION) continue;

    const ringU = smoothstep(age / PULSE_DURATION);
    const ringRadius = lerp(PULSE_RADIUS_FROM, PULSE_RADIUS_TO, ringU);
    const ringAlpha = lerp(0.8, 0, ringU);
    const punchScale = punchCurve(age / PULSE_PUNCH_DURATION, PULSE_PUNCH_PEAK_SCALE);

    pulses.push({ nodeId: seg.nodeId, x: seg.at.x, y: seg.at.y, age, ringRadius, ringAlpha, punchScale });
  }
  return pulses;
}

// --- hop着地の土煙（DESIGN.md §9: 「着地点に土煙パーティクル4粒」） ----------
// hopセグメントの終端(t1=着地時刻)をイベント起点に、寿命HOP_DUST_LIFETIMEの間だけ
// 発生させる。乱数はspawnSeed(着地時刻)で決定的に初期化する。

function computeDust(timeline: Timeline, tt: number, seed: number): Scene['dust'] {
  const total = timeline.totalDuration;
  const particles: Scene['dust'] = [];

  for (const seg of timeline.segments) {
    if (seg.kind !== 'hop') continue;
    const age = wrapTime(tt - seg.t1, total);
    if (age > HOP_DUST_LIFETIME) continue;

    const rng = mulberry32(spawnSeed(seed, seg.t1));
    const lifeFrac = age / HOP_DUST_LIFETIME;
    for (let i = 0; i < HOP_DUST_COUNT; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = rng() * 10 * (0.4 + lifeFrac); // 着地後にじわっと広がる土煙
      particles.push({
        x: seg.to.x + Math.cos(angle) * dist,
        y: seg.to.y + Math.sin(angle) * dist * 0.4, // 接地面付近なので縦方向は控えめに広がる
        alpha: Math.max(0, 0.55 * (1 - lifeFrac)),
        r: Math.max(0, HOP_DUST_RADIUS * (1 - lifeFrac * 0.6)),
      });
    }
  }
  return particles;
}

// --- sceneAt本体 ------------------------------------------------------------

function emptyScene(): Scene {
  const actor: ActorState = {
    x: 0,
    y: 0,
    facing: 1,
    spriteFrame: 0,
    squash: 1,
    airborne: false,
    stationary: false,
    effect: null,
  };
  return {
    actor,
    actors: [actor],
    activeEdgeId: null,
    edgeProgress: new Map(),
    balloons: [],
    pulses: [],
    trail: [],
    dust: [],
    endEffects: [],
  };
}

/**
 * 時刻tにおけるSceneを計算する（DESIGN.md §8.1 / §13 / round7ラウンドロビン化）。
 * 副作用ゼロ・状態ゼロの純粋関数。同一(t, timeline, seed, actorCount, actorOffsets)なら常に
 * 深く等価な結果を返す。
 *
 * - `actorOffsets`省略/空配列（既定）: 従来経路。`actorCount`（既定1）体分を
 *   `t - i*totalDuration/actorCount`秒の位相でactors[]に並べる（1本のTimeline上で等間隔に
 *   すれ違う）。actorCount省略時は完全に従来と同じ計算経路・同じ結果になる（後方互換）。
 * - `actorOffsets`指定: `actorCount`は無視し、`actors[j]`を「位相 `t - actorOffsets[j]` の
 *   ActorState」として計算する（round7: 交互モードのラウンドロビン化。lanes.tsの
 *   buildLaneRuntimesが並行トラックごとに事前計算したオフセット列を渡す）。
 *
 * プライマリ位相基準（=`actors[0]`の位相）で変化しないのは`pulses`/`activeEdgeId`/
 * `edgeProgress`のみ（round11: 画面が混沌としないための意図的な仕様は維持しつつ、範囲を縮小）。
 * `balloons`/`endEffects`は各actorの位相基準でactorIndex昇順に全actor分入る
 * （endEffectsと同型パターン。round11でballoonもこの流儀に統一した）。
 */
export function sceneAt(
  t: number,
  timeline: Timeline,
  seed: number,
  actorCount = 1,
  actorOffsets?: readonly number[],
): Scene {
  if (timeline.segments.length === 0) {
    return emptyScene();
  }

  const total = timeline.totalDuration;
  const base = wrapTime(t, total);
  const useOffsets = actorOffsets != null && actorOffsets.length > 0;
  const tt = useOffsets ? wrapTime(base - actorOffsets[0]!, total) : base;
  const kin = kinematicsAt(timeline, tt);
  const seg = timeline.segments[kin.segIndex]!;

  const facing = facingAt(timeline, kin.segIndex, tt);
  const distance = cumulativeDistanceAt(timeline, kin.segIndex, tt);
  const spriteFrame = Math.floor(distance / STRIDE_PX);

  const activeEdgeId = seg.kind === 'edge' ? seg.edge.id : null;

  const edgeProgress = new Map<string, number>();
  for (let i = 0; i <= kin.segIndex; i++) {
    const s = timeline.segments[i]!;
    if (s.kind !== 'edge') continue;
    if (i < kin.segIndex) {
      edgeProgress.set(s.edge.id, 1);
    } else {
      edgeProgress.set(s.edge.id, easedEdgeProgress(tt - s.t0, s.t1 - s.t0, EDGE_EASE_DURATION));
    }
  }

  const pulses = computePulses(timeline, tt);
  const trail = computeTrail(timeline, tt, seed);
  const dust = computeDust(timeline, tt, seed);

  // エッジ終了アクション演出（round3 機能7）。actionセグメント内のみ非null
  const effect = actionEffectFromSeg(seg, tt);
  const actor: ActorState = {
    x: kin.x,
    y: kin.y,
    facing,
    spriteFrame,
    squash: kin.squash,
    airborne: kin.airborne,
    stationary: kin.stationary,
    effect,
  };
  const actors: ActorState[] = [actor];
  const endEffects: Scene['endEffects'] = [];
  if (effect) {
    endEffects.push({ kind: effect.kind, x: kin.x, y: kin.y, progress: effect.progress, actorIndex: 0 });
  }

  const balloons: Scene['balloons'] = [];
  const primaryBalloon = balloonFromSeg(seg, tt, kin.x, kin.y);
  if (primaryBalloon) {
    balloons.push({ ...primaryBalloon, actorIndex: 0 });
  }

  // トラフィック数>1: 時間オフセット再生（DESIGN.md §13 / round7）。プライマリの計算経路
  // （上のkin/facing/spriteFrame）は一切変えず、2体目以降だけ追加で計算する
  // （actorCount:1と省略時のプライマリが完全に同一になることを保証するため）。
  const count = useOffsets ? actorOffsets!.length : Math.max(1, Math.floor(actorCount));
  for (let i = 1; i < count; i++) {
    const ttI = useOffsets
      ? wrapTime(base - actorOffsets![i]!, total)
      : wrapTime(tt - (i * total) / count, total);
    const { actor: actorI, balloon: balloonI } = actorSnapshotAt(timeline, ttI);
    actors.push(actorI);
    if (actorI.effect) {
      endEffects.push({ kind: actorI.effect.kind, x: actorI.x, y: actorI.y, progress: actorI.effect.progress, actorIndex: i });
    }
    if (balloonI) {
      balloons.push({ ...balloonI, actorIndex: i });
    }
    trail.push(...computeTrail(timeline, ttI, seed));
    dust.push(...computeDust(timeline, ttI, seed));
  }

  return {
    actor,
    actors,
    activeEdgeId,
    edgeProgress,
    balloons,
    pulses,
    trail,
    dust,
    endEffects,
  };
}
