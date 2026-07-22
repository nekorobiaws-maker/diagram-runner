// 巨大図面の判定（DESIGN.md §11: 「エッジ>80本 or 図面積>6000×6000px」）。
// DOM非依存の純粋関数。呼び出し側（main.ts）がedgePaths.lengthと
// モデル座標系（zoom非依存）でのバウンディングボックス幅・高さを渡す。
// 判定結果に基づき、呼び出し側が警告トースト＋書き出し解像度引き下げ提案を表示する。

/** この本数を超えるとエッジ超過扱い（DESIGN.md §11） */
export const LARGE_DIAGRAM_EDGE_THRESHOLD = 80;
/** 6000×6000pxを超える面積で図面積超過扱い（DESIGN.md §11） */
export const LARGE_DIAGRAM_AREA_THRESHOLD_PX2 = 6000 * 6000;

export interface LargeDiagramCheckResult {
  /** どちらか一方でも該当すれば true */
  isLarge: boolean;
  edgeCountExceeded: boolean;
  areaExceeded: boolean;
}

/**
 * edgeCount本のエッジ・widthPx×heightPxのバウンディングボックスから
 * 「巨大図面」に該当するかを判定する（DESIGN.md §11）。
 * widthPx/heightPxはモデル座標系（view.scaleで割った後の値）で渡すこと。
 */
export function checkLargeDiagram(
  edgeCount: number,
  widthPx: number,
  heightPx: number,
): LargeDiagramCheckResult {
  const edgeCountExceeded = edgeCount > LARGE_DIAGRAM_EDGE_THRESHOLD;
  const safeWidth = Number.isFinite(widthPx) ? Math.max(0, widthPx) : 0;
  const safeHeight = Number.isFinite(heightPx) ? Math.max(0, heightPx) : 0;
  const areaExceeded = safeWidth * safeHeight > LARGE_DIAGRAM_AREA_THRESHOLD_PX2;
  return {
    isLarge: edgeCountExceeded || areaExceeded,
    edgeCountExceeded,
    areaExceeded,
  };
}
