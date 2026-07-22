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
