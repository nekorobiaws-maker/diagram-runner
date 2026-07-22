// vendor（viewer.min.js / shapes-14-6-5.min.js）が公開するグローバルAPIの
// 最小アンビエント型定義。非公式内部API依存はadapters層に封じ込める
// （DESIGN.md §6.1）。型はここで契約するが、実行時の値は常にvendor実体。

export interface MxPointLike {
  x: number;
  y: number;
}

/** mxCell。プロパティには立ち入らずgetState等へ渡すだけの不透明ハンドル */
export type MxCellLike = object;

export interface MxCellStateLike {
  absolutePoints?: (MxPointLike | null)[] | null;
  getCenterX(): number;
  getCenterY(): number;
  /**
   * mxCellStateの標準プロパティ（round4: extractNodeGeometriesがノード矩形の抽出に使う）。
   * view座標系（画面座標）。x/yは矩形の左上、width/heightはそのサイズ。
   */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface MxGraphModelLike {
  getCell(id: string): MxCellLike | null;
}

export interface MxGraphViewLike {
  getState(cell: MxCellLike | null): MxCellStateLike | null;
  readonly scale: number;
  readonly translate: MxPointLike;
}

export interface MxGraphLike {
  getModel(): MxGraphModelLike;
  readonly view: MxGraphViewLike;
  /** mxGraph標準API。fit(border, keepOrigin, margin, enabled, ignoreWidth, ignoreHeight, maxHeight) */
  fit(
    border?: number,
    keepOrigin?: boolean,
    margin?: number,
    enabled?: boolean,
    ignoreWidth?: boolean,
    ignoreHeight?: boolean,
    maxHeight?: number,
  ): number;
  /**
   * mxGraph標準API。図全体のバウンディングボックス（現在のview.scaleでの画面座標系）を返す。
   * M3のGIF書き出しでアスペクト比（width/height。scaleに依存せず一定）の算出に使う
   * （DESIGN.md §10.1「高さはアスペクト比から偶数丸め」）。
   */
  getGraphBounds(): { x: number; y: number; width: number; height: number };
  container?: HTMLElement;
  /**
   * mxGraph標準API。tooltipHandler/selectionCellsHandler/panningHandler/
   * popupMenuHandler/connectionHandler/graphHandler/cellEditor/viewの各内部ハンドラを
   * 破棄し、モデルへのリスナ登録も解除する。GraphViewerインスタンスがcontainerを
   * 再利用しながら繰り返し生成されるとリスナが蓄積するため、再描画前・書き出し完了後に
   * 必ず呼ぶ（レビュー指摘: GraphViewer/mxGraphインスタンス未破棄によるリソースリーク対策）。
   */
  destroy(): void;
}

export interface GraphViewerInstanceLike {
  graph: MxGraphLike;
}

export interface GraphViewerStatic {
  createViewerForElement(
    element: HTMLElement,
    callback?: (viewer: GraphViewerInstanceLike) => void,
  ): void;
  processElements(className?: string): void;
}

declare global {
  interface Window {
    mxClient?: { NO_FO?: boolean; [key: string]: unknown };
    GraphViewer?: GraphViewerStatic;
    mxLoadResources?: boolean;
    mxLoadStylesheets?: boolean;
    DIAGRAM_RUNNER_NO_FO?: boolean;
  }
}

export {};
