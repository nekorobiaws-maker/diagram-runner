// EdgePath[] + TourPlan → TimelineSegment[]（DESIGN.md §7⑤ / §8.2）。
// DOM非依存の純粋関数。
//
// 並び: 各エッジについて [ (transit|hop|なし) → edge → pause → (endActions指定時のみaction) ] を
// 繰り返し、最後に finale を1本追加する。
// - finale自体はFINALE_DURATION=0（round: 到着後にその場へ残留しない仕様。constants.ts参照）の
//   ため区間長ゼロの通過点になり、到達後は即座に次の周回（ループ）へ移る。endActionsが設定された
//   エッジではaction区間（END_ACTION_DURATION/WAIT_ACTION_DURATION）がその前に挟まり、演出が
//   終わってから同様に即消える。
// - transit/hopの判定は接続点の座標差ではなくノードidの比較で行う
//   （座標の微差で判定すると同一ノード通過でも全遷移がジャンプになるため。DESIGN.md §8.2）。
//   前エッジのtargetIdと次エッジのsourceIdが同一ならtransit、異なればhop。
// - 浮遊エッジ（source/target idが欠落）間のみ、座標距離が
//   FLOATING_HOP_THRESHOLD_PXを超える場合にhop扱いにする。
// - pauseはtargetIdを持つエッジ（＝ノードに到達した）の後にのみ挿入する。
// - round: 'exit'（終了）が設定されたエッジは、走行順(tourPlan.edgeOrder)上で最初に現れた
//   時点でそれ以降のエッジを一切含めない（トラックそのものを打ち切る）。'exit'自体は
//   action区間を生成しない（演出なしで即消える。他の6種のactionと違いendActionDurationの
//   対象外）。さらにround: 'exit'が設定されたエッジの直後は、targetIdの有無にかかわらず
//   pause（到達ぽよん。NODE_PAUSE秒）も生成しない。到達後に一瞬でも留まると「即座に消える」
//   意図に反するため、edge区間が終わった時刻＝トラック終端（finaleへ直結）になる。

import {
  END_ACTION_DURATION,
  FINALE_DURATION,
  FLOATING_HOP_THRESHOLD_PX,
  HOP_DURATION,
  MIN_EDGE_DURATION,
  NODE_PAUSE,
  PIXELS_PER_SECOND,
  TRANSIT_DIVISOR,
  TRANSIT_MAX_DURATION,
  TRANSIT_MIN_DURATION,
  WAIT_ACTION_DURATION,
} from './constants.ts';
import { clamp } from './mathUtils.ts';
import type { EdgeEndAction, EdgePath, Pt, Timeline, TimelineSegment, TourPlan } from './types.ts';

function edgeDuration(length: number): number {
  return Math.max(length / PIXELS_PER_SECOND, MIN_EDGE_DURATION);
}

/**
 * アクション種別ごとの演出時間（round5補足）。既存4種=END_ACTION_DURATION(1.0)、
 * wait=WAIT_ACTION_DURATION(2.0)。将来アクションが増えても、この1関数を触るだけでよい。
 */
function endActionDuration(action: EdgeEndAction): number {
  return action === 'wait' ? WAIT_ACTION_DURATION : END_ACTION_DURATION;
}

function pointDistance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

type LinkKind = 'transit' | 'hop' | 'none';

/** transit/hop/なし の判定（DESIGN.md §8.2） */
function classifyLink(prev: EdgePath, curr: EdgePath): LinkKind {
  if (prev.targetId != null && curr.sourceId != null) {
    return prev.targetId === curr.sourceId ? 'transit' : 'hop';
  }
  const prevEnd = prev.points[prev.points.length - 1];
  const currStart = curr.points[0];
  if (!prevEnd || !currStart) return 'none';
  return pointDistance(prevEnd, currStart) > FLOATING_HOP_THRESHOLD_PX ? 'hop' : 'none';
}

export interface BuildTimelineOptions {
  /**
   * エッジごとの終了アクション（round3 機能7）。edge→pause（targetIdあり時）の直後、
   * または浮遊エッジならedgeの直後にaction区間（END_ACTION_DURATION秒）を挿入する。
   * 未指定/該当キー無しのエッジは従来どおり何も挿入しない（後方互換を厳密に保つ）。
   */
  endActions?: ReadonlyMap<string, EdgeEndAction>;
}

/**
 * EdgePath[]とTourPlanからTimelineを構築する。
 * tourPlan.edgeOrderに載っているがedgePathsに実体が無いidは無視する
 * （GraphViewerAdapterのgetState null警報等で既に除外済みの整合性を前提とする）。
 */
export function buildTimeline(
  edgePaths: readonly EdgePath[],
  tourPlan: TourPlan,
  opts?: BuildTimelineOptions,
): Timeline {
  const byId = new Map(edgePaths.map((e) => [e.id, e] as const));
  const orderedEdges: EdgePath[] = [];
  for (const id of tourPlan.edgeOrder) {
    const edge = byId.get(id);
    if (edge) orderedEdges.push(edge);
  }

  if (orderedEdges.length === 0) {
    return { segments: [], totalDuration: 0 };
  }

  const endActions = opts?.endActions;

  // round: 「終了」（'exit'）が設定されたエッジで、このトラックのタイムラインを打ち切る。
  // 走行順で最初に現れた'exit'エッジまで（それ自身を含む）だけを実際に走行させ、
  // それ以降のエッジは一切走らない（ユーザーの意図どおり「そこでルートを終了する」）。
  const exitIndex = endActions ? orderedEdges.findIndex((e) => endActions.get(e.id) === 'exit') : -1;
  const effectiveEdges = exitIndex === -1 ? orderedEdges : orderedEdges.slice(0, exitIndex + 1);

  const segments: TimelineSegment[] = [];
  let t = 0;

  effectiveEdges.forEach((edge, i) => {
    if (i > 0) {
      const prev = effectiveEdges[i - 1]!;
      const link = classifyLink(prev, edge);
      const from = prev.points[prev.points.length - 1]!;
      const to = edge.points[0]!;

      if (link === 'transit') {
        const dist = pointDistance(from, to);
        const dur = clamp(dist / TRANSIT_DIVISOR, TRANSIT_MIN_DURATION, TRANSIT_MAX_DURATION);
        segments.push({ kind: 'transit', nodeId: prev.targetId!, from, to, t0: t, t1: t + dur });
        t += dur;
      } else if (link === 'hop') {
        segments.push({ kind: 'hop', from, to, t0: t, t1: t + HOP_DURATION });
        t += HOP_DURATION;
      }
      // 'none': 座標がほぼ一致しており追加のセグメントは不要
    }

    const dur = edgeDuration(edge.length);
    segments.push({ kind: 'edge', edge, t0: t, t1: t + dur });
    t += dur;

    const action = endActions?.get(edge.id);
    const isExit = action === 'exit';

    // round: 'exit'が設定されたエッジは即座に消える仕様のため、到達ぽよん(pause)も生成しない。
    if (edge.targetId != null && !isExit) {
      const at = edge.points[edge.points.length - 1]!;
      segments.push({ kind: 'pause', nodeId: edge.targetId, at, t0: t, t1: t + NODE_PAUSE });
      t += NODE_PAUSE;
    }

    // round: 'exit'は演出を持たない特殊値（即消え）のため、action区間は生成しない。
    if (action && !isExit) {
      const at = edge.points[edge.points.length - 1]!;
      const dur = endActionDuration(action);
      segments.push({ kind: 'action', action, edgeId: edge.id, at, t0: t, t1: t + dur });
      t += dur;
    }
  });

  segments.push({ kind: 'finale', t0: t, t1: t + FINALE_DURATION });
  t += FINALE_DURATION;

  return { segments, totalDuration: t };
}
