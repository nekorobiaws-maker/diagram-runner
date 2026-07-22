// ポップオーバー（NodePopover/EdgePopover共通）の配置計算。DOM非依存の純粋関数。
//
// 元々はsrc/ui/nodePopover.tsのapplyPosition()（round4計画§2⑤）にDOM測定と一体化して
// 実装されていたロジックを、round10でEdgePopover（src/ui/edgePopover.ts、Phase 2）と共有
// できるよう挙動不変で抽出したもの。1pxも挙動を変えないことが最優先のため、元コードの
// 計算順序・条件分岐をそのまま移植している。
//
// 配置方針: アンカー矩形（screen座標）の右横marginpxを基本、右にはみ出すなら左側へフリップ、
// 上下はstage内marginpxマージンへクランプする。

/** アンカー矩形のスクリーン座標（stage内px）。ノード/エッジどちらのアンカーにも使う共通型。 */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** offsetWidth/Height未計測時（初回showの初期フレーム等）のフォールバック推定値。round5補足で280へ拡幅 */
export const FALLBACK_WIDTH_PX = 280;
export const FALLBACK_HEIGHT_PX = 160;

/**
 * ポップオーバーの配置先(left/top)を計算する。
 *
 * @param anchor 対象（ノード矩形/エッジ最近傍点など）のscreen座標矩形
 * @param size ポップオーバー本体の実測サイズ（未計測ならnull、またはwidth/heightが0の場合は
 *   その軸だけフォールバック値を使う。元コードの`this.root.offsetWidth || FALLBACK_WIDTH_PX`と
 *   同じ「0も未計測扱い」の挙動を軸ごとに保つ）
 * @param stageSize stage全体のサイズ
 * @param margin stage端・アンカーからのマージン(px)
 */
export function placePopover(
  anchor: ScreenRect,
  size: { width: number; height: number } | null,
  stageSize: { width: number; height: number },
  margin: number,
): { left: number; top: number } {
  const width = (size && size.width) || FALLBACK_WIDTH_PX;
  const height = (size && size.height) || FALLBACK_HEIGHT_PX;

  let left = anchor.x + anchor.width + margin;
  if (left + width > stageSize.width - margin) {
    left = anchor.x - width - margin; // 右にはみ出すなら左側へフリップ
  }
  const maxLeft = Math.max(margin, stageSize.width - width - margin);
  left = Math.min(Math.max(left, margin), maxLeft);

  const maxTop = Math.max(margin, stageSize.height - height - margin);
  const top = Math.min(Math.max(anchor.y, margin), maxTop);

  return { left, top };
}
