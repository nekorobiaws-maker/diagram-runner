// round5境界: 「〈X〉だけ流す」（{ only: edgeId }）の複合・境界ケースをVitestで固定する。
// - only選択枝そのものがdisabled → 選択が無効化され全枝フォールバック（黙って全遮断しない）
// - only + 選択枝下流ノード除外 → 除外が優先し、onlyは残枝で成立
// - 直列2 only（独立） → 双方の選択が合成される
// - 上流only が下流only ノードを到達不能にする → 下流枝は自然に脱落（フォールバックしない）

import { describe, expect, it } from 'vitest';
import { buildLaneRuntimes, defaultRouteConfig, resolveOnlyChoices } from '../../src/core/lanes.ts';
import type { BranchMode, EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null, pts: { x: number; y: number }[]): EdgePath {
  const length = pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y)), 0);
  return { id, label: '', points: pts, length, sourceId: s, targetId: t, reversed: false };
}

describe('only選択枝そのものがdisabledのとき', () => {
  const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
  const eXM = mk('eXM', 'X', 'M', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
  const eZM = mk('eZM', 'Z', 'M', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
  const edges = [eHX, eHZ, eXM, eZM];

  it('disabledでeHXが候補から消えるとonly選択が無効化され、残りの枝がフォールバック走行する', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      disabledEdgeIds: new Set(['eHX']),
      branchModes: new Map([['H', { only: 'eHX' } as BranchMode]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    const candidateIds = rt[0]!.candidateEdges.map((e) => e.id);
    expect(candidateIds).not.toContain('eHX'); // disabledで候補外
    // only(eHX)は候補に無いためresolveOnlyChoicesはHのエントリを作らない
    expect(resolveOnlyChoices(rt[0]!.candidateEdges, config.branchModes).has('H')).toBe(false);
    // 全枝フォールバック: runnableEdgesはcandidateEdgesと一致（only由来の追加除外なし）
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(candidateIds);
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toContain('eHZ');
  });
});

describe('only + 選択枝下流ノード除外の複合', () => {
  const eHX = mk('eHX', 'H', 'X', [{ x: 0, y: 0 }, { x: 50, y: -20 }]);
  const eHZ = mk('eHZ', 'H', 'Z', [{ x: 0, y: 0 }, { x: 50, y: 20 }]);
  const eXM = mk('eXM', 'X', 'M', [{ x: 50, y: -20 }, { x: 100, y: 0 }]);
  const eZM = mk('eZM', 'Z', 'M', [{ x: 50, y: 20 }, { x: 100, y: 0 }]);
  const edges = [eHX, eHZ, eXM, eZM];

  it('only=eHX の下流ノードXを除外すると、eHX/eXMが候補から消えonlyは無効化される', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      excludedNodeIds: new Set(['X']),
      branchModes: new Map([['H', { only: 'eHX' } as BranchMode]]),
    };
    const rt = buildLaneRuntimes(edges, config);
    const candidateIds = rt[0]!.candidateEdges.map((e) => e.id);
    // Xに接続するeHX(target=X)・eXM(source=X)が両方除外由来で消える
    expect(candidateIds).toEqual(['eHZ', 'eZM']);
    expect(resolveOnlyChoices(rt[0]!.candidateEdges, config.branchModes).has('H')).toBe(false);
    // 残枝(eHZ→eZM)がそのまま走行する
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(['eHZ', 'eZM']);
  });
});

describe('直列2 only（別ノード）の合成と、上流onlyが下流onlyを断つ系', () => {
  // S→H(A|B)、A→K、K(C|D)。HとKにそれぞれonlyを設定する。
  const eSH = mk('eSH', 'S', 'H', [{ x: 0, y: 0 }, { x: 50, y: 0 }]);
  const eHA = mk('eHA', 'H', 'A', [{ x: 50, y: 0 }, { x: 100, y: -20 }]);
  const eHB = mk('eHB', 'H', 'B', [{ x: 50, y: 0 }, { x: 100, y: 20 }]);
  const eAK = mk('eAK', 'A', 'K', [{ x: 100, y: -20 }, { x: 150, y: 0 }]);
  const eKC = mk('eKC', 'K', 'C', [{ x: 150, y: 0 }, { x: 200, y: -20 }]);
  const eKD = mk('eKD', 'K', 'D', [{ x: 150, y: 0 }, { x: 200, y: 20 }]);
  const edges = [eSH, eHA, eHB, eAK, eKC, eKD];

  it('独立した2 only（H→A・K→D）は双方が成立し、非選択枝はいずれも脱落する', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([
        ['H', { only: 'eHA' }],
        ['K', { only: 'eKD' }],
      ]),
    };
    const rt = buildLaneRuntimes(edges, config);
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(['eSH', 'eHA', 'eAK', 'eKD']);
    // 両ノードのonly選択がresolveOnlyChoicesで揃って解決される
    const choices = resolveOnlyChoices(rt[0]!.candidateEdges, config.branchModes);
    expect(choices.get('H')).toBe('eHA');
    expect(choices.get('K')).toBe('eKD');
  });

  it('上流only=H→B が下流ノードK/Aを到達不能にすると、下流only(K)は勝手にフォールバックせず枝ごと脱落する', () => {
    const config: RouteConfig = {
      ...defaultRouteConfig(edges),
      branchModes: new Map<string, BranchMode>([
        ['H', { only: 'eHB' }],
        ['K', { only: 'eKD' }],
      ]),
    };
    const rt = buildLaneRuntimes(edges, config);
    // H→Bを選んだ結果A/K系すべて到達不能。runnableはS→Bのみ。
    expect(rt[0]!.runnableEdges.map((e) => e.id)).toEqual(['eSH', 'eHB']);
    // eKC/eKD/eAK/eHAは走行対象から消える（onlyのフォールバックで全枝復活したりしない）
    for (const id of ['eHA', 'eAK', 'eKC', 'eKD']) {
      expect(rt[0]!.runnableEdges.map((e) => e.id)).not.toContain(id);
    }
    expect(rt[0]!.trackCount).toBe(1);
    expect(rt[0]!.variantCount).toBe(1);
  });
});
