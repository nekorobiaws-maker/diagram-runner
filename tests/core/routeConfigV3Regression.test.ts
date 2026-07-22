// round5境界: RouteConfig v3移行（alternatingNodeIds→branchModes）の完全回帰。
// branchModes未設定（=全ノードsequential）のとき、buildLaneRuntimesが分岐機能導入前と
// 「1トラック・1バリアント・buildTimeline直呼びと深く等価」であることを固定する。
// また setBranchMode('sequential') がキー削除（既定表現）へ正規化されることを固定する。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { buildLaneRuntimes, defaultRouteConfig, setBranchMode } from '../../src/core/lanes.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import type { BranchMode, EdgePath } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

describe('branchModes未設定=sequential の完全回帰', () => {
  const eAB = mk('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const eBC = mk('eBC', 'B', 'C', [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  const eCD = mk('eCD', 'C', 'D', [{ x: 200, y: 0 }, { x: 300, y: 0 }]);
  const edges = [eAB, eBC, eCD];

  it('defaultRouteConfigのbranchModesは空Mapである', () => {
    expect(defaultRouteConfig(edges).branchModes.size).toBe(0);
  });

  it('分岐なしレーンはtrackCount=1・variantCount=1で、timelines[0]がbuildTimeline直呼びと深く等価', () => {
    const rt = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    expect(rt[0]!.trackCount).toBe(1);
    expect(rt[0]!.variantCount).toBe(1);
    expect(rt[0]!.timelines).toHaveLength(1);
    const direct = buildTimeline(edges, computeTourPlan(edges));
    expect(rt[0]!.timelines[0]).toEqual(direct);
  });

  it('分岐ノードがあってもbranchModes未設定ならsequential（全枝DFS走行・1トラック）', () => {
    // H→X / H→Z の分岐だが、branchModes空なので従来どおり両枝を1トラックでDFS走行する
    const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
    const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
    const branched = [eSH, eHX, eHZ];
    const rt = buildLaneRuntimes(branched, defaultRouteConfig(branched));
    expect(rt[0]!.trackCount).toBe(1);
    expect(rt[0]!.variantCount).toBe(1);
    const direct = buildTimeline(branched, computeTourPlan(branched));
    expect(rt[0]!.timelines[0]).toEqual(direct);
  });
});

describe('setBranchMode の正規化', () => {
  const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
  const eHX = mk('eHX', 'H', 'X', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
  const edges = [eSH, eHX, eHZ];

  it("'sequential'指定はbranchModesからキーを削除する（既定はキー無しで表現）", () => {
    const base = setBranchMode(defaultRouteConfig(edges), 'H', 'alternate');
    expect(base.branchModes.get('H')).toBe('alternate');
    const back = setBranchMode(base, 'H', 'sequential');
    expect(back.branchModes.has('H')).toBe(false);
  });

  it('alternate→sequential往復後のランタイムは、一度も設定しなかった場合と深く等価', () => {
    const pristine = buildLaneRuntimes(edges, defaultRouteConfig(edges));
    const roundtripCfg = setBranchMode(setBranchMode(defaultRouteConfig(edges), 'H', 'alternate'), 'H', 'sequential');
    const roundtrip = buildLaneRuntimes(edges, roundtripCfg);
    expect(roundtrip).toEqual(pristine);
  });

  it('元のconfigは不変（純粋操作）', () => {
    const config = defaultRouteConfig(edges);
    const next = setBranchMode(config, 'H', { only: 'eHX' } as BranchMode);
    expect(config.branchModes.size).toBe(0); // 元は空のまま
    expect(next.branchModes.get('H')).toEqual({ only: 'eHX' });
  });
});
