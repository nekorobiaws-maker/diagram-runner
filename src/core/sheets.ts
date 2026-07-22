// drawio複数シート（ページ）対応の純粋関数群（round4計画書「複数シート対応」）。
// DOM非依存・決定的。シート表示名の解決とGIFファイル名のシート別サフィックス付与のみを担う。
// loadDrawioFileが返すDiagramEntry[]の並び順・main.tsのSheetState配列はここでは扱わない。

/**
 * シートの表示名（タブラベル・トースト文言・GIFファイル名の基礎）を解決する。
 * name が null・空文字・空白のみの場合は「ページN」（indexは0始まり→N=index+1）にフォールバックする。
 */
export function sheetDisplayName(name: string | null, index: number): string {
  if (name != null && name.trim().length !== 0) return name;
  return `ページ${index + 1}`;
}

/** ファイル名として不正な文字（Windows/macOS双方の禁止文字相当）と空白をハイフンへ置換する */
function sanitizeForFileName(text: string): string {
  return text.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-');
}

/**
 * GIF書き出しファイル名のベース（拡張子なし。exportGifが `${base}_runner.gif` として使う）を、
 * シート数に応じて決定する。シートが1枚以下ならbaseをそのまま返す（従来と同じ挙動を維持）。
 * 複数シートがある場合は `${base}-${表示名}` にし、表示名中の不正文字・空白はハイフンに置換する。
 */
export function sheetFileNameBase(
  base: string,
  name: string | null,
  index: number,
  sheetCount: number,
): string {
  if (sheetCount <= 1) return base;
  const displayName = sheetDisplayName(name, index);
  return `${base}-${sanitizeForFileName(displayName)}`;
}
