import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import { HOP_DURATION, MIN_EDGE_DURATION, PIXELS_PER_SECOND } from '../../src/core/constants.ts';
import type { EdgePath } from '../../src/core/types.ts';

// tests/fixtures/edgePaths.sample.json は実機（GraphViewerAdapter経由、scripts/capture-edgepaths.mjs）で
// architecture.drawioから抽出した本物のabsolutePoints折れ線のスナップショット
// （DESIGN.md §12: 「tests/fixtures/architecture.drawio.xmlと、そこから抽出したEdgePath[]
//  スナップショットをフィクスチャとして使う」）。総延長は約4,228px（DESIGN.md §3実測値の約4,240pxと一致）。

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(here, '../fixtures/edgePaths.sample.json'), 'utf-8'),
) as { edgePaths: EdgePath[] };
const edgePaths = fixture.edgePaths;
const tourPlan = computeTourPlan(edgePaths);

describe('buildTimeline', () => {
  it('セグメント数がedge=12・hop=7・transit=4であること（DESIGN.md §7/§14実測値）', () => {
    const timeline = buildTimeline(edgePaths, tourPlan);
    const counts = { edge: 0, hop: 0, transit: 0, pause: 0, finale: 0, action: 0, idle: 0 };
    for (const seg of timeline.segments) counts[seg.kind]++;

    expect(counts.edge).toBe(12);
    expect(counts.hop).toBe(7);
    expect(counts.transit).toBe(4);
    expect(counts.pause).toBe(12);
    expect(counts.finale).toBe(1);
  });

  it('エッジ走行＋ホップの合計が、定数PIXELS_PER_SECONDから導く理論値と一致する（round3: 速度定数変更に追従）', () => {
    const timeline = buildTimeline(edgePaths, tourPlan);
    const sum = timeline.segments
      .filter((s) => s.kind === 'edge' || s.kind === 'hop')
      .reduce((acc, s) => acc + (s.t1 - s.t0), 0);

    const expectedEdgeSum = edgePaths.reduce(
      (acc, e) => acc + Math.max(e.length / PIXELS_PER_SECOND, MIN_EDGE_DURATION),
      0,
    );
    const hopCount = timeline.segments.filter((s) => s.kind === 'hop').length;
    const expected = expectedEdgeSum + hopCount * HOP_DURATION;

    expect(sum).toBeCloseTo(expected, 5);
  });

  it('セグメントが時間軸上で連続している（隙間・重複なし）', () => {
    const timeline = buildTimeline(edgePaths, tourPlan);
    expect(timeline.segments[0]?.t0).toBe(0);
    for (let i = 1; i < timeline.segments.length; i++) {
      expect(timeline.segments[i]!.t0).toBeCloseTo(timeline.segments[i - 1]!.t1, 6);
    }
    expect(timeline.totalDuration).toBeCloseTo(
      timeline.segments[timeline.segments.length - 1]!.t1,
      6,
    );
  });

  it('transit区間のnodeIdは前エッジのtargetIdと一致する（同一ノード内の歩き渡り）', () => {
    const timeline = buildTimeline(edgePaths, tourPlan);
    const byId = new Map(edgePaths.map((e) => [e.id, e]));
    let prevEdgeId: string | null = null;
    for (const seg of timeline.segments) {
      if (seg.kind === 'edge') {
        prevEdgeId = seg.edge.id;
      } else if (seg.kind === 'transit' && prevEdgeId) {
        expect(seg.nodeId).toBe(byId.get(prevEdgeId)!.targetId);
      }
    }
  });

  it('決定的である（同じ入力で常に同じ結果）', () => {
    const a = buildTimeline(edgePaths, tourPlan);
    const b = buildTimeline(edgePaths, tourPlan);
    expect(b).toEqual(a);
  });

  it('エッジ0本の場合は空のタイムラインを返す（DESIGN.md §11: エッジ0本ケース）', () => {
    const timeline = buildTimeline([], { version: 1, edgeOrder: [] });
    expect(timeline.segments).toEqual([]);
    expect(timeline.totalDuration).toBe(0);
  });

  it('tourPlanに存在するがedgePathsに実体がないidは無視する', () => {
    const timeline = buildTimeline(edgePaths, {
      version: 1,
      edgeOrder: [...tourPlan.edgeOrder, 'not-exist'],
    });
    const edgeCount = timeline.segments.filter((s) => s.kind === 'edge').length;
    expect(edgeCount).toBe(12);
  });

  // レビュー指摘: transit/hopは座標距離でなくノードid比較で判定する不変条件を、
  // 合成EdgePathで直接検証する（DESIGN.md §8.2 / §16: サンプルではe1着点とe2発点が
  // 約70px差でもtransitになる、という最重要論点のregression防止）。
  describe('classifyLinkの不変条件（座標距離でなくノードidで判定する）', () => {
    it('前辺のtargetIdと次辺のsourceIdが同一なら、接続点が離れていてもtransitになる', () => {
      const prev: EdgePath = {
        id: 'p1',
        label: '',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        length: 100,
        sourceId: 'A',
        targetId: 'shared-node',
        reversed: false,
      };
      const curr: EdgePath = {
        id: 'p2',
        label: '',
        points: [
          { x: 100, y: 70 }, // prevの終点(100,0)から約70px離れているが同一ノード発
          { x: 200, y: 70 },
        ],
        length: 100,
        sourceId: 'shared-node',
        targetId: 'B',
        reversed: false,
      };
      const timeline = buildTimeline([prev, curr], {
        version: 1,
        edgeOrder: ['p1', 'p2'],
      });
      const kinds = timeline.segments.map((s) => s.kind);
      // p1(edge) -> pause -> transit -> p2(edge) -> pause -> finale
      expect(kinds).toContain('transit');
      expect(kinds).not.toContain('hop');
      const transitSeg = timeline.segments.find((s) => s.kind === 'transit');
      expect(transitSeg && transitSeg.kind === 'transit' && transitSeg.nodeId).toBe(
        'shared-node',
      );
    });

    it('ノードidが異なれば、接続点の座標がほぼ一致していてもhopになる', () => {
      const prev: EdgePath = {
        id: 'q1',
        label: '',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        length: 100,
        sourceId: 'A',
        targetId: 'node-1',
        reversed: false,
      };
      const curr: EdgePath = {
        id: 'q2',
        label: '',
        points: [
          { x: 100, y: 0 }, // 座標はprevの終点とほぼ一致（1px未満の差）
          { x: 200, y: 0 },
        ],
        length: 100,
        sourceId: 'node-2', // idはprevのtargetIdと異なる別ノード
        targetId: 'B',
        reversed: false,
      };
      const timeline = buildTimeline([prev, curr], {
        version: 1,
        edgeOrder: ['q1', 'q2'],
      });
      const kinds = timeline.segments.map((s) => s.kind);
      expect(kinds).toContain('hop');
      expect(kinds).not.toContain('transit');
    });
  });
});
