// render層で共有するTransform型とmodelToScreen変換（DESIGN.md §7要点）。
// OverlayRenderer.ts / effects.ts の両方から使う（相互import循環を避けるため独立ファイルに切り出す）。
// プレビュー(scale/translateはGraphViewerの現在のview)とGIF書き出し(exportTransform)は
// どちらもこの同じ変換式を通すことで、モデル座標→スクリーン座標の対応を完全に一致させる。

import type { Pt } from '../core/types.ts';
import { clamp } from '../core/mathUtils.ts';
import { ZOOM_MAX, ZOOM_MIN } from '../core/constants.ts';

export interface Transform {
  scale: number;
  translate: Pt;
}

/** モデル座標をTransformでスクリーン座標へ変換する（debugOverlay.tsのmodelToScreenと同じ式） */
export function modelToScreen(p: Pt, t: Transform): Pt {
  return { x: (p.x + t.translate.x) * t.scale, y: (p.y + t.translate.y) * t.scale };
}

/**
 * modelToScreenの逆変換（round4 機能A）: model = screen/t.scale - t.translate。
 * ノードクリック判定でstage内スクリーン座標をモデル座標へ戻すために使う
 * （tにはeffectiveTransform()＝ズーム/パン合成済みのTransformを渡せば、
 * ズーム・パンが何段合成されていてもこの1式で完結する）。
 */
export function screenToModel(p: Pt, t: Transform): Pt {
  return { x: p.x / t.scale - t.translate.x, y: p.y / t.scale - t.translate.y };
}

// --- ズーム/パン（round2 機能D）------------------------------------------
// fit由来の基準transform（base。GraphViewerの現在のscale/translate）は不変のまま、
// ユーザー操作のzoom/panを合成して1つのTransformへ畳み込む。この畳み込みのおかげで
// DebugOverlay.draw / OverlayRenderer.draw のシグネチャは一切変えずに済む
// （両者はTransform/ScreenTransformを受け取るだけなので）。

/** ユーザーのズーム/パン操作の状態（round2 機能D）。panは画面px単位（stage内座標） */
export interface ViewState {
  zoom: number;
  pan: Pt;
}

/**
 * screen = (model + base.translate)*base.scale*zoom + pan という定義から、
 * 既存の (p + translate)*scale 形式へ畳み込む:
 *   scale' = base.scale * zoom
 *   translate' = base.translate + pan/scale'
 * （検算: (model+translate')*scale' = (model+base.translate)*scale' + pan
 *         = (model+base.translate)*base.scale*zoom + pan で定義式と一致）
 */
export function composeViewTransform(base: Transform, view: ViewState): Transform {
  const scale = base.scale * view.zoom;
  if (scale === 0) return base;
  return {
    scale,
    translate: {
      x: base.translate.x + view.pan.x / scale,
      y: base.translate.y + view.pan.y / scale,
    },
  };
}

/**
 * カーソル位置(画面px。stage内座標)を不動点としてzoomを変更した新しいViewStateを返す
 * （nextZoomはZOOM_MIN..ZOOM_MAXへclamp）。
 * screen = baseScreen(model)*zoom + pan の関係だけから導出できるため、baseは不要:
 *   現在: cursor = baseScreen(M)*zoom + pan  →  baseScreen(M) = (cursor-pan)/zoom
 *   変更後: cursor = baseScreen(M)*nextZoom + pan'
 *   → pan' = cursor - (cursor-pan)*(nextZoom/zoom)
 */
export function zoomAtPoint(view: ViewState, cursor: Pt, nextZoom: number): ViewState {
  const clampedZoom = clamp(nextZoom, ZOOM_MIN, ZOOM_MAX);
  const ratio = clampedZoom / view.zoom;
  return {
    zoom: clampedZoom,
    pan: {
      x: cursor.x - (cursor.x - view.pan.x) * ratio,
      y: cursor.y - (cursor.y - view.pan.y) * ratio,
    },
  };
}

/**
 * round10: サイドバー行クリック等「キャンバス外からの選択」で、選択したアンカーが画面外
 * （またはmargin未満の隙間）にあるとき、それを見えるようにする最小限のpanを計算する
 * （統合設計書§2.2）。Phase 2時点ではmain.tsからは未配線（Phase 3のサイドバー刷新が使う）。
 *
 * anchorScreenは既にeffectiveTransform()（ズーム/パン合成済み）でmodelToScreenした後の
 * スクリーン座標（=現在のpanが反映済み）。screen = baseScreen(model)*zoom + pan という
 * 関係から、panをΔだけ動かすとscreen座標も同じΔだけ動く（スクリーン空間では加算のみ）ため、
 * 「anchorScreenをどれだけ動かせばmargin内に収まるか」がそのままpanへの加算量になる。
 * 完全に可視（[margin, viewport-margin]の範囲内、境界含む）ならnullを返す（パン不要）。
 */
export function computeRevealPan(
  anchorScreen: Pt,
  viewport: { width: number; height: number },
  pan: Pt,
  margin: number,
): Pt | null {
  let dx = 0;
  if (anchorScreen.x < margin) dx = margin - anchorScreen.x;
  else if (anchorScreen.x > viewport.width - margin) dx = viewport.width - margin - anchorScreen.x;

  let dy = 0;
  if (anchorScreen.y < margin) dy = margin - anchorScreen.y;
  else if (anchorScreen.y > viewport.height - margin) dy = viewport.height - margin - anchorScreen.y;

  if (dx === 0 && dy === 0) return null;
  return { x: pan.x + dx, y: pan.y + dy };
}

/**
 * round11: 「全体表示」ボタン（要望5）向け。contentBounds（graph.getGraphBounds()＝
 * baseTransform適用済みのスクリーン座標系でのbounding box）が、marginぶんの余白を残して
 * viewport内に収まるようなViewStateを計算する。
 *
 * screen = baseScreen(model)*zoom + pan（zoomAtPointと同じ定義）という関係のもとで、
 * baseScreen座標系のboundsであるcontentBoundsをそのまま「動かす対象」として扱えるため、
 * zoom = clamp(min((viewport.width-2*margin)/bounds.width, (viewport.height-2*margin)/bounds.height), ZOOM_MIN, ZOOM_MAX)
 * pan = viewportの中心 - boundsの中心*zoom （clamp後のzoomで中央寄せする）
 * の2式だけで求まる（base自体は引数に取らない。baseScreen座標系がそのままcontentBoundsの単位系のため）。
 *
 * 退化入力（bounds.width<=0 / bounds.height<=0 / viewport-2*margin<=0 / 非有限値のいずれか）は
 * `{ zoom: 1, pan: { x: 0, y: 0 } }`（＝100%リセットと同じ値）を返す。
 * ZOOM_MIN/ZOOM_MAXでクランプされた場合、bounds全体を余白ぴったりに収める効果は失われ、
 * 中央寄せのみが成立する縮退動作になる（極端に小さい/大きい図面での既知の仕様）。
 */
export function computeFitView(
  contentBounds: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
  margin: number,
): ViewState {
  const availW = viewport.width - margin * 2;
  const availH = viewport.height - margin * 2;
  const degenerate =
    !Number.isFinite(contentBounds.x) ||
    !Number.isFinite(contentBounds.y) ||
    !Number.isFinite(contentBounds.width) ||
    !Number.isFinite(contentBounds.height) ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    !Number.isFinite(margin) ||
    contentBounds.width <= 0 ||
    contentBounds.height <= 0 ||
    availW <= 0 ||
    availH <= 0;
  if (degenerate) return { zoom: 1, pan: { x: 0, y: 0 } };

  const zoom = clamp(Math.min(availW / contentBounds.width, availH / contentBounds.height), ZOOM_MIN, ZOOM_MAX);
  const contentCenter = {
    x: contentBounds.x + contentBounds.width / 2,
    y: contentBounds.y + contentBounds.height / 2,
  };
  const viewportCenter = { x: viewport.width / 2, y: viewport.height / 2 };
  return {
    zoom,
    pan: {
      x: viewportCenter.x - contentCenter.x * zoom,
      y: viewportCenter.y - contentCenter.y * zoom,
    },
  };
}
