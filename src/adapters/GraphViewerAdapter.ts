// 非公式内部API（graph.view.getState / absolutePoints）依存を封じ込めるアダプタ
// （DESIGN.md §6.1 / §7③）。
//
// 手順:
//   1. XML文字列から<mxCell edge="1">を出現順に抽出（id/label/source/target）
//   2. 各idについて graph.getModel().getCell(id) → graph.view.getState(cell)
//      → state.absolutePoints を取得（view/画面座標のまま）
//   3. 方向検証: absolutePoints[0]がsource頂点中心とtarget頂点中心のどちらに
//      近いかをview座標のまま比較し、target側に近ければ点列を反転してreversed=trueにする
//   4. モデル座標へ正規化: p_model = p_view/scale - translate
//      （※ DESIGN.md §7③の文面は (p_view-translate)/scale だが、vendor実体
//        （mxGraphView.prototype.transformControlPoint等）を実機確認した結果、
//        実際の変換は view=(model+translate)*scale であり、逆変換は
//        model=view/scale-translate が数学的に正しい。ここでは正しい逆変換を採用する。
//        詳細は実装報告の「設計からの逸脱」を参照）
//   5. getStateがnull、またはabsolutePointsが2点未満のエッジはスキップして警告収集

import type { EdgePath, EdgeWarning, NodeGeometry, Pt } from '../core/types.ts';
import { polylineLength } from '../core/polyline.ts';
import { normalizeEdgeDirection } from '../core/directionCheck.ts';
import type { MxGraphLike, MxPointLike } from './mxgraphTypes.ts';

export interface ExtractResult {
  edgePaths: EdgePath[];
  warnings: EdgeWarning[];
}

interface EdgeXmlInfo {
  id: string;
  label: string;
  sourceId: string | null;
  targetId: string | null;
}

/**
 * value属性はHTMLエスケープされた文字列のことがあるため、プレーンテキストに変換する。
 * DOMParserでdocument外のHTML断片として解析するのみで、ライブDOMには一切挿入しない
 * （innerHTML代入によるリソース読み込み等を避けるため意図的にこの方式を採る）。
 */
function decodeLabel(raw: string | null): string {
  if (!raw) return '';
  const parsed = new DOMParser().parseFromString(raw, 'text/html');
  return parsed.body.textContent ?? '';
}

function parseEdgesFromXml(xmlText: string): EdgeXmlInfo[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const cells = Array.from(doc.getElementsByTagName('mxCell'));
  const edges: EdgeXmlInfo[] = [];
  for (const cell of cells) {
    if (cell.getAttribute('edge') !== '1') continue;
    const id = cell.getAttribute('id');
    if (!id) continue;
    edges.push({
      id,
      label: decodeLabel(cell.getAttribute('value')),
      sourceId: cell.getAttribute('source'),
      targetId: cell.getAttribute('target'),
    });
  }
  return edges;
}

/**
 * <mxCell vertex="1"> の id→表示ラベル（round2 機能A: サイドバーのノード名表示に使う）。
 * valueはdecodeLabelでプレーンテキスト化する。XMLパースのみで完結し、mxGraph内部APIには
 * 新たに依存しない（extractEdgePathsとは独立に、ロード直後のxmlTextに対して1回呼べば足りる）。
 * ラベル空のノードは空文字を返す（UI側でidの短縮表示へフォールバックする）。
 */
export function extractNodeLabels(xmlText: string): Map<string, string> {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const cells = Array.from(doc.getElementsByTagName('mxCell'));
  const labels = new Map<string, string>();
  for (const cell of cells) {
    if (cell.getAttribute('vertex') !== '1') continue;
    const id = cell.getAttribute('id');
    if (!id) continue;
    labels.set(id, decodeLabel(cell.getAttribute('value')));
  }
  return labels;
}

/**
 * <mxCell vertex="1"> の id ごとにノードの軸平行矩形（モデル座標）を抽出する（round4 機能A）。
 * extractEdgePathsと同じ逆変換 model = view/scale - translate（幅・高さはscaleで割るのみ）で
 * 正規化する。getStateがnull、またはx/y/width/heightのいずれかが欠落しているセルはスキップする
 * （回転シェイプ等でstateの標準プロパティが揃わないケースへの安全網）。
 * ロード時に一度だけ呼び、main.tsがcurrentNodeGeometriesとして保持する想定。
 */
export function extractNodeGeometries(
  xmlText: string,
  graph: MxGraphLike,
  scale: number,
  translate: Pt,
): NodeGeometry[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const cells = Array.from(doc.getElementsByTagName('mxCell'));
  const model = graph.getModel();
  const geometries: NodeGeometry[] = [];

  for (const cell of cells) {
    if (cell.getAttribute('vertex') !== '1') continue;
    const id = cell.getAttribute('id');
    if (!id) continue;

    const mxCell = model.getCell(id);
    if (!mxCell) continue;
    const state = graph.view.getState(mxCell);
    if (!state) continue;
    const { x, y, width, height } = state;
    if (x == null || y == null || width == null || height == null) continue;

    geometries.push({
      id,
      x: x / scale - translate.x,
      y: y / scale - translate.y,
      width: width / scale,
      height: height / scale,
    });
  }

  return geometries;
}

export function extractEdgePaths(
  xmlText: string,
  graph: MxGraphLike,
  scale: number,
  translate: Pt,
): ExtractResult {
  const edgeInfos = parseEdgesFromXml(xmlText);
  const edgePaths: EdgePath[] = [];
  const warnings: EdgeWarning[] = [];
  const model = graph.getModel();

  for (const info of edgeInfos) {
    const cell = model.getCell(info.id);
    if (!cell) {
      warnings.push({ edgeId: info.id, message: 'モデル上にセルが見つかりませんでした' });
      continue;
    }

    const state = graph.view.getState(cell);
    const rawPoints = (state?.absolutePoints ?? []).filter(
      (p): p is MxPointLike => p != null,
    );
    if (!state || rawPoints.length < 2) {
      warnings.push({
        edgeId: info.id,
        message: 'getStateがnull、または折れ線の座標(absolutePoints)が取得できませんでした',
      });
      continue;
    }

    let viewPoints: MxPointLike[] = rawPoints.map((p) => ({ x: p.x, y: p.y }));
    let reversed = false;

    const sourceCell = info.sourceId ? model.getCell(info.sourceId) : null;
    const targetCell = info.targetId ? model.getCell(info.targetId) : null;
    const sourceState = sourceCell ? graph.view.getState(sourceCell) : null;
    const targetState = targetCell ? graph.view.getState(targetCell) : null;

    if (sourceState && targetState) {
      const sourceCenter = { x: sourceState.getCenterX(), y: sourceState.getCenterY() };
      const targetCenter = { x: targetState.getCenterX(), y: targetState.getCenterY() };
      const normalized = normalizeEdgeDirection(viewPoints, sourceCenter, targetCenter);
      viewPoints = normalized.points;
      reversed = normalized.reversed;
    }

    const modelPoints: Pt[] = viewPoints.map((p) => ({
      x: p.x / scale - translate.x,
      y: p.y / scale - translate.y,
    }));

    edgePaths.push({
      id: info.id,
      label: info.label,
      points: modelPoints,
      length: polylineLength(modelPoints),
      sourceId: info.sourceId,
      targetId: info.targetId,
      reversed,
    });
  }

  return { edgePaths, warnings };
}
