// 複数シート（round4）sheets.ts の境界ケース網羅（yui追補・復元）。
// - 同名シートのファイル名（同名許容を仕様として固定。呼び出し側がindexで区別する想定）
// - 空名・全角スペース(U+3000)のみの名前（末尾ハイフンの壊れたファイル名を作らない回帰）
// - ファイル名不正文字・空白（半角/全角）の置換
// - シート別RouteConfigの独立性（純粋操作なので他シートのconfigに波及しない）
//
// sheets.test.ts（基本挙動）と重複しない境界だけをここに置く。

import { describe, expect, it } from 'vitest';
import { sheetDisplayName, sheetFileNameBase } from '../../src/core/sheets.ts';
import {
  addLane,
  defaultRouteConfig,
  setEdgeDisabled,
  setNodeExcluded,
} from '../../src/core/lanes.ts';
import type { EdgePath, RouteConfig } from '../../src/core/types.ts';

function mk(id: string, s: string | null, t: string | null): EdgePath {
  const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  return { id, label: '', points: pts, length: 100, sourceId: s, targetId: t, reversed: false };
}

describe('sheetFileNameBase: 同名シート許容', () => {
  it('同名シートでもindexに依らず同じファイル名ベースを返す（同名許容を仕様として固定）', () => {
    // 同名2シートを許容する（衝突回避はしない）。呼び出し側がindex等で区別する前提。
    const a = sheetFileNameBase('diagram', '構成図', 0, 3);
    const b = sheetFileNameBase('diagram', '構成図', 1, 3);
    const c = sheetFileNameBase('diagram', '構成図', 2, 3);
    expect(a).toBe('diagram-構成図');
    expect(b).toBe('diagram-構成図');
    expect(c).toBe('diagram-構成図');
  });
});

describe('sheetDisplayName / sheetFileNameBase: 空名・全角スペースのみ', () => {
  it('空名はページNにフォールバックし、末尾ハイフンの壊れたファイル名を生成しない', () => {
    expect(sheetDisplayName('', 0)).toBe('ページ1');
    // 'diagram-' のような末尾ハイフンにならず、'diagram-ページ1' になる
    expect(sheetFileNameBase('diagram', '', 0, 2)).toBe('diagram-ページ1');
  });

  it('全角スペース(U+3000)のみの名前もページNにフォールバックする（trim空判定・末尾ハイフンなし回帰）', () => {
    // かつて U+3000 のみの名前で 'diagram-' / 'diagram--' 等の壊れた名前を生成したバグの回帰テスト。
    expect(sheetDisplayName('　', 0)).toBe('ページ1');
    expect(sheetDisplayName('　　', 1)).toBe('ページ2');
    const name = sheetFileNameBase('diagram', '　', 0, 2);
    expect(name).toBe('diagram-ページ1');
    expect(name.endsWith('-')).toBe(false);
    expect(name).not.toContain('--');
    // 半角・全角スペース混在のみの名前も同様にフォールバックする
    expect(sheetFileNameBase('diagram', ' 　\t', 2, 3)).toBe('diagram-ページ3');
  });
});

describe('sheetFileNameBase: 不正文字・空白の置換', () => {
  it('空白（半角/全角）は単一ハイフンに畳み、Windows/macOS禁止文字は各1文字をハイフンにする', () => {
    // 連続半角スペースは \s+ で単一ハイフンに畳まれる
    expect(sheetFileNameBase('d', 'a   b', 0, 2)).toBe('d-a-b');
    // 全角スペース(U+3000)も \s に含まれ、単一ハイフンに畳まれる
    expect(sheetFileNameBase('d', 'x　　y', 0, 2)).toBe('d-x-y');
    // 禁止文字は文字クラス（+なし）で1文字ずつ置換されるため畳まれない
    expect(sheetFileNameBase('d', 'p//q', 0, 2)).toBe('d-p--q');
    // Windows/macOS双方の禁止文字を一括でハイフンへ置換する
    expect(sheetFileNameBase('diagram', 'a/b\\c:d*e?f"g<h>i|j', 0, 2)).toBe(
      'diagram-a-b-c-d-e-f-g-h-i-j',
    );
  });
});

describe('シート別RouteConfigの独立性（純粋操作の非破壊性）', () => {
  const sheet1Edges = [mk('s1a', 'A', 'B'), mk('s1b', 'B', 'C')];
  const sheet2Edges = [mk('s2a', 'P', 'Q')];

  it('あるシートのRouteConfigへの除外操作は元configを破壊せず、別シートのconfigに波及しない', () => {
    const cfg1: RouteConfig = defaultRouteConfig(sheet1Edges);
    const cfg2: RouteConfig = defaultRouteConfig(sheet2Edges);

    const cfg1Next = setNodeExcluded(cfg1, 'B', true);
    // 元config（cfg1）は不変
    expect(cfg1.excludedNodeIds.has('B')).toBe(false);
    // 新config（cfg1Next）にのみ反映
    expect(cfg1Next.excludedNodeIds.has('B')).toBe(true);
    // 別シート（cfg2）は一切影響を受けない
    expect(cfg2.excludedNodeIds.size).toBe(0);
    expect(cfg2.lanes[0]!.edgeIds).toEqual(['s2a']);
  });

  it('レーン追加・エッジ通行禁止も同様にシート間で独立している', () => {
    const cfg1: RouteConfig = defaultRouteConfig(sheet1Edges);
    const cfg2: RouteConfig = defaultRouteConfig(sheet2Edges);

    const cfg1WithLane = addLane(cfg1);
    const cfg1Disabled = setEdgeDisabled(cfg1WithLane, 's1a', true);

    // cfg1側の変更（レーン2追加・s1a通行禁止）
    expect(cfg1Disabled.lanes).toHaveLength(2);
    expect(cfg1Disabled.disabledEdgeIds.has('s1a')).toBe(true);
    // cfg2側は既定のまま（レーン1つ・disabledなし）
    expect(cfg2.lanes).toHaveLength(1);
    expect(cfg2.disabledEdgeIds.size).toBe(0);
    // 元のcfg1も非破壊（レーンは依然1つ・disabledなし）
    expect(cfg1.lanes).toHaveLength(1);
    expect(cfg1.disabledEdgeIds.size).toBe(0);
  });
});
