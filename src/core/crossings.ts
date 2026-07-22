// 交差ジャンプ（round3 機能6）: 描画されている折れ線同士の交点を事前計算し、
// 走行中の弧長位置ベースで決定的にキャラをジャンプさせるための純粋関数群。
// DOM非依存。ファイルロード時に1回だけcomputeCrossJumpWindows→withJumpWindowsで
// EdgePath.jumpWindowsへ焼き込むことで、scene.tsのkinematicsAtが弧長ベースで
// 決定的にジャンプ演出を計算できる（時間ではなく弧長基準なので速度・シーク・GIFで揺れない）。

import { CROSS_ENDPOINT_EPS_PX, CROSS_JUMP_LEAD_PX, CROSS_JUMP_MERGE_GAP_PX } from './constants.ts';
import { clamp } from './mathUtils.ts';
import { buildCumulativeLengths } from './polyline.ts';
import type { EdgePath, JumpWindow, Pt } from './types.ts';

export interface SegmentIntersection {
  /** 線分Aの始点からの内分比(0..1) */
  u: number;
  /** 線分Bの始点からの内分比(0..1) */
  v: number;
  point: Pt;
}

/**
 * 線分a1→a2とb1→b2の交差判定（外積ベース標準アルゴリズム）。
 * 平行・共線（分母≈0）はnull。交点が両線分の範囲外（u/vが[0,1]外）もnull。
 */
export function segmentIntersection(a1: Pt, a2: Pt, b1: Pt, b2: Pt): SegmentIntersection | null {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null; // 平行・共線

  const qpX = b1.x - a1.x;
  const qpY = b1.y - a1.y;
  const u = (qpX * sY - qpY * sX) / denom;
  const v = (qpX * rY - qpY * rX) / denom;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;

  return { u, v, point: { x: a1.x + rX * u, y: a1.y + rY * u } };
}

interface EdgeGeometry {
  edge: EdgePath;
  cumulative: number[];
  length: number;
}

/** 隣接クラスタへ統合しながら[min-lead, max+lead]の窓集合を作る（統合後に重なる窓も再統合する） */
function buildWindowsFromPositions(positions: number[], length: number): JumpWindow[] {
  if (positions.length === 0) return [];
  const sorted = [...positions].sort((a, b) => a - b);

  // 1. 隣接間隔 <= CROSS_JUMP_MERGE_GAP_PX のクラスタへ統合
  const clusters: Array<{ min: number; max: number }> = [{ min: sorted[0]!, max: sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i]!;
    const last = clusters[clusters.length - 1]!;
    if (p - last.max <= CROSS_JUMP_MERGE_GAP_PX) {
      last.max = p;
    } else {
      clusters.push({ min: p, max: p });
    }
  }

  // 2. ±leadを付与して[0, length]にクランプ
  const rawWindows = clusters.map((c) => ({
    start: clamp(c.min - CROSS_JUMP_LEAD_PX, 0, length),
    end: clamp(c.max + CROSS_JUMP_LEAD_PX, 0, length),
  }));

  // 3. lead付与後に重なった窓を再統合（開始位置でソート済みのため単純な走査でよい）
  const merged: JumpWindow[] = [];
  for (const w of rawWindows) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end) {
      last.end = Math.max(last.end, w.end);
    } else {
      merged.push({ start: w.start, end: w.end });
    }
  }
  return merged;
}

/**
 * 描画されている全エッジ（disabled・他レーン含む）の折れ線同士の交点を計算し、
 * エッジごとのジャンプ窓（弧長区間）を返す（DESIGN.md round3計画 §7）。
 * O(E²·S²)だがE<=80程度なら十分軽い。純粋関数・決定的。
 */
export function computeCrossJumpWindows(edges: readonly EdgePath[]): Map<string, JumpWindow[]> {
  const geometries: EdgeGeometry[] = edges
    .filter((e) => e.points.length >= 2)
    .map((edge) => ({ edge, cumulative: buildCumulativeLengths(edge.points), length: edge.length }));

  const positionsByEdgeId = new Map<string, number[]>();
  const pushPosition = (edgeId: string, pos: number) => {
    const list = positionsByEdgeId.get(edgeId);
    if (list) list.push(pos);
    else positionsByEdgeId.set(edgeId, [pos]);
  };

  for (let i = 0; i < geometries.length; i++) {
    const gA = geometries[i]!;
    for (let j = i + 1; j < geometries.length; j++) {
      const gB = geometries[j]!;
      // 異なるエッジのペア(i<j)ごとに全区間(leg)組み合わせを総当たりする。
      // 同一エッジ内の自己交差(8の字状に折れ線が自分自身を跨ぐ形)は意図的に対象外とする:
      // 隣接legは共有頂点で必ず「交差」してしまい、通常の折れ線でも全ての屈曲点が
      // 誤ってジャンプ窓になるため。draw.ioのエッジはほぼ直交ルーティングで自己交差が
      // 稀なこと、後戻りルート(legの端点が別legの中間に乗る形)での誤検出を避けることを
      // 優先し、交点判定は「異なるエッジ同士」に限定する（round3計画§7「エッジ同士」）。
      for (let li = 0; li < gA.edge.points.length - 1; li++) {
        const a1 = gA.edge.points[li]!;
        const a2 = gA.edge.points[li + 1]!;
        for (let lj = 0; lj < gB.edge.points.length - 1; lj++) {
          const b1 = gB.edge.points[lj]!;
          const b2 = gB.edge.points[lj + 1]!;
          const hit = segmentIntersection(a1, a2, b1, b2);
          if (!hit) continue;

          const legLenA = gA.cumulative[li + 1]! - gA.cumulative[li]!;
          const legLenB = gB.cumulative[lj + 1]! - gB.cumulative[lj]!;
          const sA = gA.cumulative[li]! + hit.u * legLenA;
          const sB = gB.cumulative[lj]! + hit.v * legLenB;

          // 端点接触（ノード共有接続点含む）はε未満の弧長差で自動的に除外される
          if (sA < CROSS_ENDPOINT_EPS_PX || sA > gA.length - CROSS_ENDPOINT_EPS_PX) continue;
          if (sB < CROSS_ENDPOINT_EPS_PX || sB > gB.length - CROSS_ENDPOINT_EPS_PX) continue;

          pushPosition(gA.edge.id, sA);
          pushPosition(gB.edge.id, sB);
        }
      }
    }
  }

  const result = new Map<string, JumpWindow[]>();
  for (const g of geometries) {
    const positions = positionsByEdgeId.get(g.edge.id);
    if (!positions || positions.length === 0) continue;
    const windows = buildWindowsFromPositions(positions, g.length);
    if (windows.length > 0) result.set(g.edge.id, windows);
  }
  return result;
}

/** windowsをEdgePath.jumpWindowsとして焼き込んだ新しいEdgePath配列を返す（元配列は変更しない） */
export function withJumpWindows(
  edges: readonly EdgePath[],
  windows: ReadonlyMap<string, JumpWindow[]>,
): EdgePath[] {
  return edges.map((edge) => ({ ...edge, jumpWindows: windows.get(edge.id) ?? [] }));
}
