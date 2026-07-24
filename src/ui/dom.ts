// DOM組み立ての小さな共通ヘルパー（innerHTMLは使わずDOM APIのみで組み立てる方針の共通化）。
// main.ts / ui/exportDialog.ts 等、複数箇所で使うため独立ファイルに切り出す。

export interface ElOptions {
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: ElOptions = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.text !== undefined) node.textContent = opts.text;
  if (opts.attrs) {
    for (const [key, value] of Object.entries(opts.attrs)) node.setAttribute(key, value);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * SVG要素の組み立て用ヘルパー（round17）。el()はdocument.createElementのみのため
 * SVGタグ（svg/path等）はcreateElementNSでないと正しく生成できない。innerHTML禁止方針は
 * SVGにも適用するため、el()と対になるDOM APIベースの組み立て手段としてここに新設する。
 */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}
