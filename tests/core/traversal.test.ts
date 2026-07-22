import { describe, expect, it } from 'vitest';
import { computeTourPlan } from '../../src/core/traversal.ts';
import type { EdgePath, Pt } from '../../src/core/types.ts';

// tests/fixtures/architecture.drawio.xml から抽出したエッジ定義（DESIGN.md §3 実測値）。
// GraphViewerAdapterはブラウザ実機依存のためユニットテスト対象外（DESIGN.md §12）だが、
// そのアダプタが出力するであろうEdgePath[]と同じ形のデータをここで手動再現し、
// 純粋関数であるtraversalの巡回順序を検証する。
// 座標はfixtureのmxGeometryから算出したノード中心（絶対座標）を用いた簡易な2点折れ線。

const NODE_CENTER: Record<string, Pt> = {
  user1: { x: 170, y: 165 },
  dashboard1: { x: 170, y: 465 },
  orchestrator1: { x: 455, y: 165 },
  takoyaki1: { x: 710, y: 165 },
  tapioca1: { x: 965, y: 165 },
  iotcore1: { x: 455, y: 465 },
  bedrock1: { x: 710, y: 465 },
  dynamodb1: { x: 965, y: 465 },
};

function makeEdge(id: string, label: string, sourceId: string, targetId: string): EdgePath {
  const source = NODE_CENTER[sourceId]!;
  const target = NODE_CENTER[targetId]!;
  const points: Pt[] = [source, target];
  const length = Math.hypot(target.x - source.x, target.y - source.y);
  return { id, label, points, length, sourceId, targetId, reversed: false };
}

// XML出現順(e1〜e12)。DESIGN.md §3の実データと一致。
const sampleEdges: EdgePath[] = [
  makeEdge('e1', '質問', 'user1', 'orchestrator1'),
  makeEdge('e2', 'A2A (SigV4)', 'orchestrator1', 'takoyaki1'),
  makeEdge('e3', 'A2A (SigV4)', 'orchestrator1', 'tapioca1'),
  makeEdge('e4', 'メニュー取得', 'takoyaki1', 'dynamodb1'),
  makeEdge('e5', 'メニュー取得', 'tapioca1', 'dynamodb1'),
  makeEdge('e6', 'LLM推論', 'orchestrator1', 'bedrock1'),
  makeEdge('e7', 'LLM推論', 'takoyaki1', 'bedrock1'),
  makeEdge('e8', 'LLM推論', 'tapioca1', 'bedrock1'),
  makeEdge('e9', 'publish', 'orchestrator1', 'iotcore1'),
  makeEdge('e10', 'publish', 'takoyaki1', 'iotcore1'),
  makeEdge('e11', 'publish', 'tapioca1', 'iotcore1'),
  makeEdge('e12', '読み上げ', 'iotcore1', 'dashboard1'),
];

describe('traversal: computeTourPlan', () => {
  it('サンプルの巡回順序がDESIGN.mdの実測値と一致する', () => {
    const tourPlan = computeTourPlan(sampleEdges);
    expect(tourPlan.edgeOrder).toEqual([
      'e1',
      'e2',
      'e4',
      'e7',
      'e10',
      'e12',
      'e3',
      'e5',
      'e8',
      'e11',
      'e6',
      'e9',
    ]);
  });

  it('全12エッジを重複なく網羅する', () => {
    const tourPlan = computeTourPlan(sampleEdges);
    expect(tourPlan.edgeOrder).toHaveLength(12);
    expect(new Set(tourPlan.edgeOrder).size).toBe(12);
  });

  it('決定的である（同じ入力で常に同じ結果）', () => {
    const first = computeTourPlan(sampleEdges);
    const second = computeTourPlan(sampleEdges);
    expect(second).toEqual(first);
  });

  it('浮遊エッジ（source/target欠落）は除外せず末尾の独立成分として追加する', () => {
    const floating: EdgePath = {
      id: 'floating1',
      label: '浮遊',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
      length: Math.hypot(10, 10),
      sourceId: null,
      targetId: null,
      reversed: false,
    };
    const tourPlan = computeTourPlan([...sampleEdges, floating]);
    expect(tourPlan.edgeOrder).toHaveLength(13);
    expect(tourPlan.edgeOrder[tourPlan.edgeOrder.length - 1]).toBe('floating1');
  });

  it('入次数0ノードが無い純サイクル成分は左上に最も近いノードを起点にする', () => {
    // A(0,0) -> B(100,0) -> C(50,100) -> A の3ノードサイクル。indegree0ノードなし。
    const cycleEdges: EdgePath[] = [
      {
        id: 'eA',
        label: '',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        length: 100,
        sourceId: 'A',
        targetId: 'B',
        reversed: false,
      },
      {
        id: 'eB',
        label: '',
        points: [
          { x: 100, y: 0 },
          { x: 50, y: 100 },
        ],
        length: Math.hypot(50, 100),
        sourceId: 'B',
        targetId: 'C',
        reversed: false,
      },
      {
        id: 'eC',
        label: '',
        points: [
          { x: 50, y: 100 },
          { x: 0, y: 0 },
        ],
        length: Math.hypot(50, 100),
        sourceId: 'C',
        targetId: 'A',
        reversed: false,
      },
    ];
    const tourPlan = computeTourPlan(cycleEdges);
    // Aが読み順(y,x)最小=左上最近傍のため起点になり、eA->eB->eCの順で一周する
    expect(tourPlan.edgeOrder).toEqual(['eA', 'eB', 'eC']);
  });
});
