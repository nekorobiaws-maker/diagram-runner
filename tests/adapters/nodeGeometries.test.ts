// @vitest-environment jsdom
//
// extractNodeGeometries（round4 機能A）はDOMParserを使うため、このファイルのみjsdom環境を指定する
// （tests/adapters/nodeLabels.test.ts / loadDrawioFile.test.ts と同じ理由）。

import { describe, expect, it } from 'vitest';
import { extractNodeGeometries } from '../../src/adapters/GraphViewerAdapter.ts';
import type { MxCellLike, MxCellStateLike, MxGraphLike } from '../../src/adapters/mxgraphTypes.ts';

interface Geom {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** id→view座標の矩形（または null=getState nullを再現）のマップからモック MxGraphLike を作る */
function makeGraph(nodeStates: Record<string, Geom | null>): MxGraphLike {
  const cellsById = new Map<string, MxCellLike>();
  for (const id of Object.keys(nodeStates)) {
    cellsById.set(id, { __id: id } as unknown as MxCellLike);
  }

  const stateByCell = new Map<MxCellLike, MxCellStateLike | null>();
  for (const [id, geom] of Object.entries(nodeStates)) {
    const cell = cellsById.get(id)!;
    if (!geom) {
      stateByCell.set(cell, null);
      continue;
    }
    stateByCell.set(cell, {
      getCenterX: () => geom.x + geom.width / 2,
      getCenterY: () => geom.y + geom.height / 2,
      x: geom.x,
      y: geom.y,
      width: geom.width,
      height: geom.height,
    });
  }

  return {
    getModel: () => ({
      getCell: (id: string) => cellsById.get(id) ?? null,
    }),
    view: {
      getState: (cell) => (cell ? (stateByCell.get(cell) ?? null) : null),
      scale: 1,
      translate: { x: 0, y: 0 },
    },
    fit: () => 0,
    getGraphBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    destroy: () => {},
  };
}

describe('extractNodeGeometries', () => {
  it('vertex="1"のセルのみ抽出し、edge="1"セルは対象外', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" vertex="1" parent="1" />
      <mxCell id="e1" edge="1" source="n1" target="n1" parent="1" />
    </root></mxGraphModel>`;
    const graph = makeGraph({ n1: { x: 10, y: 20, width: 30, height: 40 } });
    const geometries = extractNodeGeometries(xml, graph, 1, { x: 0, y: 0 });
    expect(geometries).toHaveLength(1);
    expect(geometries[0]!.id).toBe('n1');
  });

  it('view→model変換式（scale=2, translate付きで検証）: model = view/scale - translate', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" vertex="1" parent="1" />
    </root></mxGraphModel>`;
    // view座標: x=100, y=200, width=60, height=80
    const graph = makeGraph({ n1: { x: 100, y: 200, width: 60, height: 80 } });
    const scale = 2;
    const translate = { x: 5, y: -3 };
    const geometries = extractNodeGeometries(xml, graph, scale, translate);
    expect(geometries).toHaveLength(1);
    const g = geometries[0]!;
    expect(g.x).toBeCloseTo(100 / scale - translate.x, 8); // 45
    expect(g.y).toBeCloseTo(200 / scale - translate.y, 8); // 103
    expect(g.width).toBeCloseTo(60 / scale, 8); // 30
    expect(g.height).toBeCloseTo(80 / scale, 8); // 40
  });

  it('getStateがnullのセルはスキップする', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" vertex="1" parent="1" />
      <mxCell id="n2" vertex="1" parent="1" />
    </root></mxGraphModel>`;
    const graph = makeGraph({ n1: { x: 0, y: 0, width: 10, height: 10 }, n2: null });
    const geometries = extractNodeGeometries(xml, graph, 1, { x: 0, y: 0 });
    expect(geometries.map((g) => g.id)).toEqual(['n1']);
  });

  it('width/height欠落（undefined）のセルはスキップする', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" vertex="1" parent="1" />
    </root></mxGraphModel>`;
    const cellsById = new Map<string, MxCellLike>([['n1', {} as MxCellLike]]);
    const graph: MxGraphLike = {
      getModel: () => ({ getCell: (id: string) => cellsById.get(id) ?? null }),
      view: {
        // xとyのみ持ちwidth/heightが欠落した状態(mxCellStateの標準プロパティが揃わないケース)
        getState: () => ({ getCenterX: () => 0, getCenterY: () => 0, x: 0, y: 0 }),
        scale: 1,
        translate: { x: 0, y: 0 },
      },
      fit: () => 0,
      getGraphBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
      destroy: () => {},
    };
    const geometries = extractNodeGeometries(xml, graph, 1, { x: 0, y: 0 });
    expect(geometries).toEqual([]);
  });

  it('モデル上にセルが見つからない(getCellがnull)場合はスキップする', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="ghost" vertex="1" parent="1" />
    </root></mxGraphModel>`;
    const graph = makeGraph({});
    const geometries = extractNodeGeometries(xml, graph, 1, { x: 0, y: 0 });
    expect(geometries).toEqual([]);
  });
});
