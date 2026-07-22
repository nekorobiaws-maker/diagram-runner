// 図SVG→静的背景canvas（DESIGN.md §6.2 / §10.2①）。
// taint自己検査＋二段フォールバックを実装する:
//   ①XMLSerializer→data URL→<img>→canvasへdrawImage。直後にgetImageData(0,0,1,1)の
//     try/catchでtaint自己検査。成功なら最高忠実度の原本を採用。
//   ②汚染検出時のみ、SVG内のforeignObjectをx/y/width/heightとtextContentから復元した
//     SVG <text>+<tspan>に置換して再ラスタライズ。
//   ③それでも失敗したら理由の説明付きエラーを投げる（白画面にしない）。
//
// ラベルをSVGに含めるため、この関数は常に noFo:false でオフスクリーン再描画する
// （renderDiagram.tsのM1実機所見: NO_FO=trueだとhtml=1ラベルはSVG外の絶対配置<div>に
//  なり、XMLSerializerでSVGだけを直列化するとラベルが消えてしまうため。プレビューは
//  NO_FO=true・書き出しはNO_FO=falseという「出し分け」をここで実施する）。

import { renderDiagram } from '../adapters/renderDiagram.ts';

export interface RasterizeBackgroundResult {
  /** width×heightの背景ラスタ（白背景＋図。以後の合成ループで毎フレームdrawImageする） */
  canvas: HTMLCanvasElement;
  /** この背景に対応するTransform（overlay側もこのscale/translateで描画すると位置が一致する） */
  scale: number;
  translate: { x: number; y: number };
  /** 二段目フォールバック（foreignObject→text/tspan置換）が発動したか */
  taintFallbackUsed: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createOffscreenContainer(width: number, height: number): HTMLDivElement {
  const container = document.createElement('div');
  // 画面には出さないが、レイアウト計算(offsetWidth/Height)が正しく機能するよう
  // 実サイズのままDOMに接続する（visibility:hiddenではなく画面外へ配置する方式。
  // display:noneやvisibility:hiddenはブラウザによってレイアウト計算自体が
  // スキップされ得るため避ける）。
  container.style.position = 'fixed';
  container.style.left = '-100000px';
  container.style.top = '0px';
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  container.style.overflow = 'hidden';
  container.style.background = '#ffffff';
  document.body.appendChild(container);
  return container;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('SVGラスタライズ用の画像読み込みに失敗しました'));
    img.src = url;
  });
}

function serializeSvgToDataUrl(svg: SVGSVGElement, width: number, height: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', SVG_NS);
  const xml = new XMLSerializer().serializeToString(clone);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
}

async function paintSvgOntoCanvas(
  svg: SVGSVGElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): Promise<void> {
  const dataUrl = serializeSvgToDataUrl(svg, width, height);
  const img = await loadImage(dataUrl);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
}

/** taint自己検査（DESIGN.md §10.2①）。汚染されていればgetImageDataがSecurityErrorを投げる */
function assertNotTainted(ctx: CanvasRenderingContext2D): void {
  ctx.getImageData(0, 0, 1, 1);
}

/**
 * foreignObjectをx/y/width/heightとtextContentから復元したSVG <text>+<tspan>に
 * 置換する（DESIGN.md §10.2①の二段目フォールバック）。
 */
function sanitizeForeignObjects(svg: SVGSVGElement): SVGSVGElement {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const foreignObjects = Array.from(clone.getElementsByTagName('foreignObject'));

  for (const fo of foreignObjects) {
    const x = Number(fo.getAttribute('x') ?? '0');
    const y = Number(fo.getAttribute('y') ?? '0');
    const w = Number(fo.getAttribute('width') ?? '0');
    const h = Number(fo.getAttribute('height') ?? '0');
    const text = (fo.textContent ?? '').trim();

    const textEl = document.createElementNS(SVG_NS, 'text');
    textEl.setAttribute('x', String(x + w / 2));
    textEl.setAttribute('y', String(y + h / 2));
    textEl.setAttribute('text-anchor', 'middle');
    textEl.setAttribute('dominant-baseline', 'middle');
    textEl.setAttribute('font-size', '12');
    textEl.setAttribute('font-family', 'sans-serif');
    textEl.setAttribute('fill', '#000000');

    const lines = text.length > 0 ? text.split(/\r?\n/) : [];
    lines.forEach((line, i) => {
      const tspan = document.createElementNS(SVG_NS, 'tspan');
      tspan.setAttribute('x', String(x + w / 2));
      tspan.setAttribute('dy', i === 0 ? '0' : '1.2em');
      tspan.textContent = line;
      textEl.appendChild(tspan);
    });

    fo.parentNode?.replaceChild(textEl, fo);
  }

  return clone;
}

/**
 * 図のSVGをwidth×heightの背景canvasへ1回だけラスタライズする（DESIGN.md §10.2①）。
 * xmlTextは元のdrawio XML文字列（読み込み時に保持しているものをそのまま渡す）。
 */
export async function rasterizeBackground(
  xmlText: string,
  width: number,
  height: number,
): Promise<RasterizeBackgroundResult> {
  const container = createOffscreenContainer(width, height);
  let destroyGraph: (() => void) | null = null;
  try {
    const { scale, translate, destroy } = await renderDiagram(container, xmlText, {
      noFo: false,
    });
    // GIF書き出しのたびにオフスクリーンで新viewerを生成するため、この関数を抜ける前に
    // 必ず破棄する（レビュー指摘: containerをremove()するだけではgraph/windowリスナが
    // 解放されずリークするため）。
    destroyGraph = destroy;
    const svg = container.querySelector('svg') as SVGSVGElement | null;
    if (!svg) {
      throw new Error(
        '書き出し用のSVGが見つかりませんでした（drawioの描画に失敗した可能性があります）',
      );
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D描画コンテキストを取得できませんでした');

    let taintFallbackUsed = false;
    try {
      await paintSvgOntoCanvas(svg, ctx, width, height);
      assertNotTainted(ctx);
    } catch {
      // ①が失敗（主にforeignObject由来のcanvas taint）した場合のみ②へフォールバックする。
      // 重要: HTML仕様上、一度汚染されたcanvasのorigin-cleanフラグはclearRect/再drawImage
      // では絶対にtrueへ戻らない（リセットされるのはビットマップの寸法(width/height)を
      // 再設定した時のみ）。同一canvas/ctxのまま②を再試行すると①の汚染を引きずって
      // assertNotTaintedが必ずSecurityErrorになり、③のエラー終了に落ちてしまう。
      // そのため②の再試行前に必ずwidth/heightを再代入し、ビットマップと
      // origin-cleanフラグを初期状態にリセットする（ctx自体は同じ参照のまま使い回せる）。
      taintFallbackUsed = true;
      canvas.width = width;
      canvas.height = height;
      try {
        const sanitized = sanitizeForeignObjects(svg);
        await paintSvgOntoCanvas(sanitized, ctx, width, height);
        assertNotTainted(ctx);
      } catch (err2) {
        throw new Error(
          `GIF書き出し用の背景画像を生成できませんでした（canvasが汚染されています）: ${
            err2 instanceof Error ? err2.message : String(err2)
          }`,
        );
      }
    }

    return { canvas, scale, translate, taintFallbackUsed };
  } finally {
    destroyGraph?.();
    container.remove();
  }
}
