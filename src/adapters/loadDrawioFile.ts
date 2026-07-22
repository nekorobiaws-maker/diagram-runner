// File→XML文字列（DESIGN.md §6.2 / §7① / §11）。
// DOMParserで解析し、<mxGraphModel>の有無で圧縮判定。圧縮時は
// atob → pako.inflateRaw → decodeURIComponent で展開する。
// 複数<diagram>はdiagrams[]として全件返す（round4: 複数シートタブ対応により、
// 呼び出し側=main.tsが全件をタブとして表示する。このアダプタは選択責務を持たない）。

import { inflateRaw } from 'pako';

export interface DiagramEntry {
  id: string | null;
  name: string | null;
  /** 展開済み・非圧縮の<mxGraphModel>...</mxGraphModel> XML文字列 */
  xml: string;
}

export interface LoadedDrawio {
  diagrams: DiagramEntry[];
  warnings: string[];
}

export class DrawioLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DrawioLoadError';
  }
}

function binaryStringToBytes(binary: string): Uint8Array {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** drawio標準の圧縮payload（base64 + deflate-raw + URI encode）を展開する */
function decompressDiagramPayload(payload: string): string {
  const trimmed = payload.trim();
  if (trimmed.length === 0) {
    throw new DrawioLoadError('圧縮されたdiagramの中身が空でした');
  }
  try {
    const binary = atob(trimmed);
    const bytes = binaryStringToBytes(binary);
    const inflated = inflateRaw(bytes, { toText: true });
    return decodeURIComponent(inflated);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new DrawioLoadError(`圧縮された.drawioファイルの展開に失敗しました: ${detail}`);
  }
}

function serializeElement(el: Element): string {
  return new XMLSerializer().serializeToString(el);
}

/**
 * File（またはFileと同じ .text() を持つBlob。fetchしたサンプルもここに渡せる）
 * を読み込み、diagrams[] とページ数超過などの警告を返す。
 */
export async function loadDrawioFile(file: Blob): Promise<LoadedDrawio> {
  const text = await file.text();
  const doc = new DOMParser().parseFromString(text, 'application/xml');

  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    throw new DrawioLoadError('.drawioファイルとして読み込めませんでした（XMLの構文エラー）');
  }

  const root = doc.documentElement;
  if (!root) {
    throw new DrawioLoadError('.drawioファイルとして読み込めませんでした（空のドキュメント）');
  }

  const warnings: string[] = [];
  let diagrams: DiagramEntry[];

  if (root.nodeName === 'mxfile') {
    const diagramNodes = Array.from(root.getElementsByTagName('diagram'));
    if (diagramNodes.length === 0) {
      throw new DrawioLoadError('.drawioファイルとして読み込めませんでした（diagramが見つかりません）');
    }

    diagrams = diagramNodes.map((node): DiagramEntry => {
      const id = node.getAttribute('id');
      const name = node.getAttribute('name');
      const modelEl = node.getElementsByTagName('mxGraphModel')[0];

      if (modelEl) {
        // 非圧縮: mxGraphModelがそのまま子要素として存在する
        return { id, name, xml: serializeElement(modelEl) };
      }

      // 圧縮: <diagram>のテキストノードがbase64+deflateペイロード
      const xml = decompressDiagramPayload(node.textContent ?? '');
      return { id, name, xml };
    });
    // 複数ページの通知（「1ページ目を表示しています」）は、タブ切替対応（round4）により
    // 全ページが利用可能になったため廃止。アダプタは純データ返却に徹し、複数ページである旨の
    // 通知（何ページあるか等のUI文言）はmain.ts側（SheetTabsへの配線）が担う。
  } else if (root.nodeName === 'mxGraphModel') {
    // mxfileラッパーの無い単独mxGraphModel形式
    diagrams = [{ id: null, name: null, xml: serializeElement(root) }];
  } else {
    throw new DrawioLoadError(
      `.drawioファイルとして読み込めませんでした（未対応のルート要素: ${root.nodeName}）`,
    );
  }

  return { diagrams, warnings };
}
