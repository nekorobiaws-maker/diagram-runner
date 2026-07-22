// GraphViewerラッパ（DESIGN.md §6.2 / §7②）。
// - vendorスクリプト（viewer.min.js / shapes-14-6-5.min.js）ロード完了をPromiseで待ち合わせる
// - mxClient.NO_FO を描画直前にも冪等に適用する（index.htmlでの初期設定と合わせた二重保険）
// - data-mxgraph divを生成し GraphViewer.createViewerForElement() で描画
// - fit実行後にview.scale/translateを記録し、以後ズーム固定できるようにする
//
// NO_FOの実機検証結果（DESIGN.md §14 M1 完了条件・§15リスク）:
//   vendor(30.3.13)では mxClient.NO_FO=true にしても html=1 ラベルは
//   SVGの<text>にはならず、絶対配置の<div>（SVG要素の兄弟。SVG部分木の外）として
//   描画される。プレビュー画面上の見た目は正常（劣化なし）だが、
//   XMLSerializerでSVGだけを直列化するM3のrasterizeSvgでは、
//   これらのdivラベルが一切含まれず「ラベルが消えたGIF」になってしまう。
//   このためDESIGN.mdが予告していた「プレビュー/書き出しでNO_FOを出し分ける」
//   二重レンダリング切替が必要になる。本関数はその切り替え口として
//   noFoオプションを用意する（M1ではデフォルトtrueで現状維持、
//   M3のGIF書き出しパスでは書き出し用レンダリングをnoFo:falseで
//   呼び出しforeignObjectをSVGに含める方式を検討すること）。

import type { MxGraphLike } from './mxgraphTypes.ts';

export interface RenderResult {
  /** GraphViewerインスタンス（非公開の内部構造。graphだけを外部契約として使う） */
  graph: MxGraphLike;
  scale: number;
  translate: { x: number; y: number };
  /**
   * この描画で確保されたリソースを解放する（graph.destroy() ＋ window 'resize'
   * リスナの解除）。次回このcontainerへ再描画する前・オフスクリーン書き出し完了後に
   * 必ず呼び出すこと。何度呼んでも安全（2回目以降は何もしない）。
   * レビュー指摘: GraphViewer/mxGraphインスタンスが一切破棄されずファイル再ロードや
   * GIF書き出しのたびにwindowリスナ・graphオブジェクトが蓄積するリークへの対策。
   */
  destroy(): void;
}

export interface RenderDiagramOptions {
  /**
   * mxClient.NO_FOをこの描画に対して明示指定する（既定true）。
   * falseにするとforeignObjectベースのHTMLラベル描画になり、
   * SVGのXMLSerializer直列化（M3のrasterizeSvg）にラベルが含まれるようになる
   * （代わりにcanvas taintの自己検査＋二段フォールバックが必要。DESIGN.md §10.1）。
   */
  noFo?: boolean;
}

/**
 * window.GraphViewer / window.mxClient がvendorスクリプトのロードにより
 * 利用可能になるまで待つ。index.htmlの読み込み順（同期script→module）により
 * 通常は即座に解決するが、将来の読み込み順変更に対する保険として
 * ポーリングによるPromise待ち合わせを実装する。
 */
export async function waitForVendorReady(timeoutMs = 8000): Promise<void> {
  const start = performance.now();
  while (typeof window.GraphViewer === 'undefined' || typeof window.mxClient === 'undefined') {
    if (performance.now() - start > timeoutMs) {
      throw new Error(
        'drawio vendorスクリプト（viewer.min.js / shapes-14-6-5.min.js）のロードがタイムアウトしました',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** container配下の子要素を全て取り除く（innerHTML代入によるXSS指摘を避けるためDOM APIで実施） */
function clearContainer(container: HTMLElement): void {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

interface CapturedWindowListener {
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
}

// レビュー指摘: 従来は「fn実行中だけwindow.addEventListenerを差し替え、finallyで
// 差し替え直前の値へ戻す」LIFO前提の実装だったが、2つのrenderDiagram呼び出しが
// await境界で交互実行される（例: GIF書き出し中のオフスクリーン描画とユーザーの
// ファイル再ロードが重なる）と復元順序が崩れ、window.addEventListenerが
// パッチ済み関数のまま恒久的に固定され、以後の全'resize'リスナが解放されない
// クロージャの配列へ蓄積し続けるリークになる。
// 対策として深度カウンタ方式にし、パッチの適用/復元はネストが最も外側の
// 呼び出し（depth 0→1 / 1→0）でだけ行う。パッチ本体は「現在アクティブな
// 全ての捕捉リスト」へ同時にプッシュすることで、どの呼び出しのremoveCapturedListeners
// が先に実行されても正しく自分の分だけ解除できる（2重removeEventListenerは安全）。
let patchDepth = 0;
let realAddEventListener: typeof window.addEventListener | null = null;
const activeCapturedLists: CapturedWindowListener[][] = [];

/**
 * vendor（GraphViewer）は初期化中にmxEvent.addListener(window,"resize",...)で
 * windowへ直接リスナを追加することがあるが、GraphViewer/mxGraphには対応する
 * destroy用の参照が公開されていない（レビュー指摘）。fn()の実行中だけ
 * window.addEventListenerを一時的にラップして追加された'resize'リスナを記録し、
 * 呼び出し元があとから確実にremoveEventListenerできるようにする。
 * 並行呼び出し安全（深度カウンタ。上の注記参照）。
 */
async function withCapturedWindowResizeListeners<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; removeCapturedListeners: () => void }> {
  const captured: CapturedWindowListener[] = [];
  activeCapturedLists.push(captured);

  if (patchDepth === 0) {
    realAddEventListener = window.addEventListener;
    const patched = (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void => {
      if (type === 'resize') {
        for (const list of activeCapturedLists) list.push({ listener, options });
      }
      realAddEventListener!.call(window, type, listener, options);
    };
    window.addEventListener = patched as unknown as typeof window.addEventListener;
  }
  patchDepth += 1;

  try {
    const result = await fn();
    return {
      result,
      removeCapturedListeners: () => {
        for (const { listener, options } of captured) {
          window.removeEventListener('resize', listener, options);
        }
      },
    };
  } finally {
    patchDepth -= 1;
    const idx = activeCapturedLists.indexOf(captured);
    if (idx >= 0) activeCapturedLists.splice(idx, 1);
    if (patchDepth === 0 && realAddEventListener) {
      window.addEventListener = realAddEventListener;
      realAddEventListener = null;
    }
  }
}

/**
 * containerに対してGraphViewerを初期化し、mxGraphModel XML文字列を描画する。
 * containerはあらかじめDOMに接続され、CSSで実寸のサイズ・overflow:hiddenを
 * 持っている必要がある（fit()がcontainer.offsetWidth/Heightを参照するため。
 * overflow:hiddenでないと、mxUtils.hasScrollbars()がtrueとなりfit()が
 * view.translateではなくcontainer.scrollLeft/Topを書き換える別経路になり、
 * 以降のモデル座標正規化の前提が崩れる）。
 */
export async function renderDiagram(
  container: HTMLElement,
  xmlText: string,
  options: RenderDiagramOptions = {},
): Promise<RenderResult> {
  await waitForVendorReady();

  // ロード順序の保険として描画直前にも再設定する（index.htmlの初期設定が主）。
  // mxClient.NO_FOはグローバル静的フラグのため、この描画直前に明示的にセットする
  // （M3の書き出し用レンダリングがnoFo:falseを指定できるようにするための切り替え口）。
  if (window.mxClient) {
    window.mxClient.NO_FO = options.noFo ?? true;
  }

  clearContainer(container);
  container.classList.add('mxgraph');
  container.style.overflow = 'hidden';
  container.scrollLeft = 0;
  container.scrollTop = 0;
  container.setAttribute(
    'data-mxgraph',
    JSON.stringify({
      xml: xmlText,
      // toolbarを指定しない = ツールバー・zoom・lightboxを全て無効化（vendor既定）。
      // lightboxは未指定だと既定でtrueになる実装のため明示的にfalseにする。
      lightbox: false,
    }),
  );

  if (!window.GraphViewer) {
    throw new Error('window.GraphViewerが利用できません（vendorスクリプト未ロード）');
  }
  const graphViewer = window.GraphViewer;

  // GraphViewerの初期化中に追加されうるwindow 'resize'リスナを捕捉する
  // （レビュー指摘: destroy用の公開APIがないための自前対策。上のwithCapturedWindowResizeListeners参照）。
  const { result: viewer, removeCapturedListeners } = await withCapturedWindowResizeListeners(
    () =>
      new Promise<{ graph: MxGraphLike }>((resolve, reject) => {
        try {
          graphViewer.createViewerForElement(container, (instance) => {
            resolve(instance);
          });
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }),
  );

  const graph = viewer.graph;
  graph.fit();

  const scale = graph.view.scale;
  const translate = { x: graph.view.translate.x, y: graph.view.translate.y };

  let destroyed = false;
  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    removeCapturedListeners();
    try {
      graph.destroy();
    } catch (err) {
      // 破棄処理自体の失敗でアプリを落とさない（後始末はベストエフォート）
      console.warn('[Diagram Runner] graph.destroy() failed', err);
    }
  };

  return { graph, scale, translate, destroy };
}
