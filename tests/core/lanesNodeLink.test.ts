// ノード選択⇔レーン連動（round5補足 機能Y）のVitestテスト。
// lanesTouchingNodeはUI2箇所（サイドバーのレーンハイライト・NodePopoverの接続レーン編集ブロック）
// が同じ判定規則を共有するための共通の真実源。「構造的所属」（lane.edgeIdsベース。
// disabled/除外/分岐停止は問わない）判定であることを固定する。

import { describe, expect, it } from 'vitest';
import { lanesTouchingNode } from '../../src/core/lanes.ts';
import type { EdgePath, LaneDef } from '../../src/core/types.ts';

function makeEdge(
  id: string,
  sourceId: string | null,
  targetId: string | null,
  points: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }],
): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

function makeLane(id: string, name: string, edgeIds: string[]): LaneDef {
  return { id, name, characterId: null, edgeIds, speed: 1, actorCount: 1 };
}

const eAB = makeEdge('eAB', 'A', 'B');
const eBC = makeEdge('eBC', 'B', 'C');
const eCD = makeEdge('eCD', 'C', 'D');
const eDE = makeEdge('eDE', 'D', 'E');
const edges = [eAB, eBC, eCD, eDE];

describe('lanesTouchingNode', () => {
  it('source側の一致で検出する', () => {
    const lanes = [makeLane('lane-1', 'レーン1', ['eAB'])];
    expect(lanesTouchingNode(edges, lanes, 'A')).toEqual(['lane-1']);
  });

  it('target側の一致で検出する', () => {
    const lanes = [makeLane('lane-1', 'レーン1', ['eAB'])];
    expect(lanesTouchingNode(edges, lanes, 'B')).toEqual(['lane-1']);
  });

  it('複数レーンに接続エッジが分散していれば、レーン定義順で全件返る', () => {
    const lanes = [
      makeLane('lane-1', 'レーン1', ['eAB']),
      makeLane('lane-2', 'レーン2', ['eBC']),
      makeLane('lane-3', 'レーン3', ['eDE']),
    ];
    // ノードBはlane-1(eAB.target)・lane-2(eBC.source)の両方に接続
    expect(lanesTouchingNode(edges, lanes, 'B')).toEqual(['lane-1', 'lane-2']);
  });

  it('接続エッジが無いノードは空配列', () => {
    const lanes = [makeLane('lane-1', 'レーン1', ['eAB', 'eBC'])];
    expect(lanesTouchingNode(edges, lanes, 'Z')).toEqual([]);
  });

  it('disabled/除外ノード接続エッジでも構造的所属で検出する（実効走行状態を問わない）', () => {
    // このテストは「lanesTouchingNodeがdisabledEdgeIds/excludedNodeIdsを一切参照しない」
    // ことの固定化（引数自体に持たせていないため型的にも不可能だが、意図を明示する）
    const lanes = [makeLane('lane-1', 'レーン1', ['eCD'])];
    expect(lanesTouchingNode(edges, lanes, 'C')).toEqual(['lane-1']);
    expect(lanesTouchingNode(edges, lanes, 'D')).toEqual(['lane-1']);
  });

  it('陳腐化edgeId（edgesに実体が無いid）は無視する', () => {
    const lanes = [makeLane('lane-1', 'レーン1', ['eAB', 'stale-edge-id'])];
    expect(lanesTouchingNode(edges, lanes, 'A')).toEqual(['lane-1']);
    // stale-edge-idしか無いレーンは、他に一致がなければヒットしない
    const lanesStaleOnly = [makeLane('lane-2', 'レーン2', ['stale-edge-id'])];
    expect(lanesTouchingNode(edges, lanesStaleOnly, 'A')).toEqual([]);
  });
});
