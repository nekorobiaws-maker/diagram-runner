// round5: 分岐4モードのうち「〈X〉だけ流す」（{ only: edgeId }）のVitestテスト。
// resolveOnlyChoices（選択の妥当性判定）とbuildLaneRuntimes（runnableEdges/numberingへの反映）を固定する。

import { describe, expect, it } from 'vitest';
import {
  buildLaneRuntimes,
  computeLaneNumbering,
  defaultRouteConfig,
  resolveOnlyChoices,
} from '../../src/core/lanes.ts';
import type { BranchMode, EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

describe('resolveOnlyChoices', () => {
  const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
  const laneEdges = [eHX, eHZ];

  it('有効なonlyId（当該ノードの出エッジに実在）は選択として返る', () => {
    const branchModes = new Map<string, BranchMode>([['H', { only: 'eHX' }]]);
    const choices = resolveOnlyChoices(laneEdges, branchModes);
    expect(choices.get('H')).toBe('eHX');
  });

  it('無効なonlyId（陳腐化・別レーン等）はエントリを作らない（全枝フォールバック）', () => {
    const branchModes = new Map<string, BranchMode>([['H', { only: 'ghost-edge' }]]);
    const choices = resolveOnlyChoices(laneEdges, branchModes);
    expect(choices.has('H')).toBe(false);
  });

  it('出次数1のノード（グループ不成立）はonly指定があっても無視される', () => {
    const single = [eHX];
    const branchModes = new Map<string, BranchMode>([['H', { only: 'eHX' }]]);
    const choices = resolveOnlyChoices(single, branchModes);
    expect(choices.has('H')).toBe(false);
  });

  it('sequential/alternate/simultaneousのノードは対象外', () => {
    const branchModes = new Map<string, BranchMode>([['H', 'alternate']]);
    const choices = resolveOnlyChoices(laneEdges, branchModes);
    expect(choices.size).toBe(0);
  });
});

describe('buildLaneRuntimes: onlyモード', () => {
  const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
  const eXM = mk('eXM', 'X', 'M', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
  const eZM = mk('eZM', 'Z', 'M', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
  const eLoose = mk('eLoose', 'P', 'Q', [{ x: 500, y: 500 }, { x: 600, y: 500 }]);
  const edges = [eHX, eHZ, eXM, eZM, eLoose];

  it('選択枝のみ走行し、非選択枝とその専属下流はrunnableEdgesから外れる', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'eHX' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    const candidateIds = rt[0]!.candidateEdges.map((e) => e.id);
    const runnableIds = rt[0]!.runnableEdges.map((e) => e.id);
    // 非選択枝eHZとその専属下流eZMがrunnableEdgesから除外され、それ以外はcandidateEdgesの順序を保つ
    expect(runnableIds).toEqual(candidateIds.filter((id) => id !== 'eHZ' && id !== 'eZM'));
    expect(runnableIds).toContain('eHX');
    expect(runnableIds).toContain('eXM');
    expect(runnableIds).toContain('eLoose');
    expect(runnableIds).not.toContain('eHZ');
    expect(runnableIds).not.toContain('eZM');
    // candidateEdgesは変化しない（disabled/除外ノードのみ反映。onlyの除外はrunnableEdges側の責務）
    expect(candidateIds.sort()).toEqual(['eHX', 'eHZ', 'eLoose', 'eXM', 'eZM'].sort());
  });

  it('無効edgeId（陳腐化）を指定すると全枝がフォールバックしてそのまま走行する', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'ghost-edge' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(rt[0]!.candidateEdges.map((e) => e.id));
  });

  it('手動配置の非連結エッジ（reachable_allにも入らない）は常に残る', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'eHZ' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toContain('eLoose');
  });

  it('numberingで非選択枝が番号を持たない（バッジ「-」表示に対応）', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'eHX' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.numbering.has('eHX')).toBe(true);
    expect(rt[0]!.numbering.has('eHZ')).toBe(false);
    expect(rt[0]!.numbering.has('eZM')).toBe(false);
  });

  it('onlyの選択枝は交互/同時のグループ化対象外で通常採番される（出次数1になるため）', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'eHX' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    const numbering = computeLaneNumbering(rt[0]!.runnableEdges, config.branchModes);
    expect(numbering).toEqual(rt[0]!.numbering);
    // eHXがeXMと同じグループ番号を共有していない（連番で1,2と個別に進む）
    expect(numbering.get('eHX')).toBe(1);
    expect(numbering.get('eXM')).toBe(2);
  });

  it('trackCount/variantCountはonlyのみのレーンでは1のまま（分裂・バリアント連結は起きない）', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map([['H', { only: 'eHX' }]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.trackCount).toBe(1);
    expect(rt[0]!.variantCount).toBe(1);
    expect(rt[0]!.timelines).toHaveLength(1);
  });
});
