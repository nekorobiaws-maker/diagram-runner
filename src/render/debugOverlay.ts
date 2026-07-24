// M1デバッグオーバーレイ（DESIGN.md §14 M1）。
// 抽出した折れ線と巡回順序番号をcanvasに重畳表示する。
// 本番の演出オーバーレイ（src/render/OverlayRenderer.ts、M2以降）とは別物で、
// トグル可能な調査用の可視化に徹する。
// round2拡張: 経路編集（機能B+C）のstatusによる淡色表示と、サイドバー連動のホバーハイライトを追加。
// round3拡張: TourPlan単一巡回番号→レーンごとのnumberingマップに置き換え（複数レーン対応）。
// レーンが複数ある場合、バッジ表記は「レーン序数-番号」（例: 2-3）になり、縁色はレーン色になる。

import { pointAtPolyline } from '../core/polyline.ts';
import {
  BRANCH_BADGE_FILL,
  BRANCH_BADGE_HEIGHT_PX,
  BRANCH_BADGE_MAX_WIDTH_PX,
  BRANCH_BADGE_STROKE,
  BRANCH_BADGE_WARN_FILL,
  LANE_COLORS,
  NODE_EXCLUDED_FILL,
  NODE_SELECTED_STROKE,
} from '../core/constants.ts';
import type { EdgePath, EdgeRouteStatus, NodeGeometry, Pt } from '../core/types.ts';

export interface ScreenTransform {
  scale: number;
  translate: Pt;
}

/** モデル座標をGraphViewerの現在のscale/translateで画面（コンテナ内）座標へ変換する */
export function modelToScreen(p: Pt, t: ScreenTransform): Pt {
  return { x: (p.x + t.translate.x) * t.scale, y: (p.y + t.translate.y) * t.scale };
}

/**
 * round13: 分岐点ノードの常時バッジ1個分の描画情報（要望3）。main.ts側（rebuildRoute内の
 * buildBranchBadges）がBranchModeから略記済みの文字列を解決してから渡す（overlayはラベル解決を
 * 持たない既存流儀。エッジ番号バッジのlabelと同じ役割分担）。
 */
export interface NodeBranchBadge {
  /** '順'|'交'|'同'|'→<ラベル5文字…>'。非実効時はmain.ts側で'!'前置済み */
  label: string;
  /** true=非実効（枝が同一レーンに2本以上無く効果が無い）。アンバー地(BRANCH_BADGE_WARN_FILL)で描く */
  warn: boolean;
  /** true=既定モード（順番）。他ノードの中で埋没させるためα0.7でわずかにミュートする */
  isDefault: boolean;
}

/** ui/routePanel.ts のエッジ一覧バッジ色と揃えるため export する（round2） */
export const PALETTE = [
  '#FF9900',
  '#00A1C9',
  '#7AA116',
  '#D13212',
  '#8C4FFF',
  '#E7157B',
  '#1E8900',
  '#B0084D',
  '#527FFF',
  '#FF6666',
  '#00A88E',
  '#C7A600',
];

/** draw()の第3引数（round2: 経路編集の可視化オプション。round3: レーン番号表示を追加） */
export interface DebugOverlayDrawOptions {
  /** エッジごとの経路状態。未指定/未登録キーは'active'扱い */
  status?: ReadonlyMap<string, EdgeRouteStatus>;
  /**
   * ホバー中のエッジid（null=なし）。round2ではサイドバー/ポップオーバー行ホバーのみが書き込む
   * 値だったが、round10からキャンバス上のエッジホバーもこの同じフィールドを共有する
   * （main.tsのhoveredEdgeIdが3系統の書き込み元を持つ単一の真実源になる）。
   * 白7px+#0972d3 3px・グロー無しの軽量ハイライトで描く（選択中エッジのハイライトとは
   * 別スタイル。下記selectedEdgeId参照）。
   */
  highlightEdgeId?: string | null;
  /**
   * 選択中のエッジid（round10: エッジクリック選択→EdgePopover。null=なし）。
   * 白9px+#0972d3 5px+グローの、従来highlightEdgeIdが使っていた重めのスタイルで描く。
   */
  selectedEdgeId?: string | null;
  /** レーン内連番（round3 機能4/5）。lanes.tsのcomputeLaneNumbering相当をレーン横断でまとめたもの */
  numbering?: ReadonlyMap<string, number>;
  /** エッジが属するレーンの序数(0始まり)。バッジ縁色・複数レーン表記（レーン序数-番号）に使う */
  laneIndexByEdgeId?: ReadonlyMap<string, number>;
  /** レーン総数。2以上なら「レーン序数-番号」表記、1（またはundefined）なら番号のみ表示する */
  laneCount?: number;
  /**
   * ノード除外グレーアウト・選択枠の描画情報（round4 機能A）。
   * デバッグ表示のON/OFF（visible）と独立に常時描画する（GIFには出さない。プレビュー専用の注釈レイヤー）。
   */
  nodeAnnotations?: {
    geometries: readonly NodeGeometry[];
    excludedNodeIds: ReadonlySet<string>;
    selectedNodeId: string | null;
    /**
     * 分岐点ノードのバッジ（key=nodeId。GIFには出さない）。round13では除外グレーアウト・選択枠と
     * 同じ常時描画ブロックに置いていたが、round16でユーザー要望によりデバッグ表示のON/OFF
     * （visible）に連動する表示へ変更した（除外グレーアウト・選択枠は引き続き常時描画）。
     * 未指定/空なら描画しない。
     */
    branchBadges?: ReadonlyMap<string, NodeBranchBadge>;
  };
  /**
   * 複数選択中のエッジid集合（round12: 範囲選択で確定した2本以上のエッジ。SelectionBar表示中）。
   * 白8px+#0972d3 4px・グロー無しの中間スタイル（ホバーhighlightEdgeIdの白7+青3と、
   * 単一選択selectedEdgeIdの白9+青5+グローの間）で描く。null/未指定/空Setなら描画しない。
   * selectedEdgeIdと同じく visible=false でも常時描画する（GIF非反映は自動成立）。
   */
  multiSelectedEdgeIds?: ReadonlySet<string> | null;
  /**
   * マーキードラッグ中の矩形（round12）。スクリーン座標のまま（modelToScreenを通さず）描く
   * ドラッグ中の生の矩形そのもの。破線1.5px #0972d3 + 半透明塗り。null/未指定なら描画しない。
   * visible=false でも常時描画し、GIF書き出しはこのcanvasを使わないため自動的に非反映になる。
   */
  marqueeScreenRect?: { x: number; y: number; width: number; height: number } | null;
}

export class DebugOverlay {
  private visible = true;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /**
   * round13レビュー修正: 以前はcanvas.style.displayでcanvas要素ごと隠していたが、draw()には
   * ホバー/選択/複数選択ハイライト・ノード注釈（選択枠/除外グレーアウト）・マーキー矩形という
   * visibleに関わらず常時描画すべきブロックがある（下記draw()コメント参照）。canvas自体を
   * display:noneにするとこれらまで一緒に消えてしまうため、ここではフラグの更新のみ行い、
   * canvasは常時表示のままにする（デバッグ専用描画＝エッジ折れ線＋番号バッジの出し分けは
   * draw()内の`if (!this.visible) return`ゲートが担う）。
   * round16: 分岐点ノードの常時バッジ（旧・要望3）は、ユーザー要望によりこのvisibleフラグに
   * 連動させる方針に変更した（デバッグ表示ON時のみ表示。選択枠/除外グレーアウトは引き続き
   * 常時描画のまま。draw()内drawBranchBadges呼び出し箇所参照）。
   */
  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  isVisible(): boolean {
    return this.visible;
  }

  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
  }

  draw(edgePaths: readonly EdgePath[], transform: ScreenTransform, opts?: DebugOverlayDrawOptions): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // ホバー・選択ハイライトは visible=false（デバッグ表示OFF）でも描画する意図仕様
    // （サイドバーの行ホバー対応・round10のエッジ選択をデバッグ表示のON/OFFに関わらず
    // 効かせるため。バグではない）。描画順はホバー→選択（選択の方を上に重ねて優先表示する）。
    const highlightId = opts?.highlightEdgeId;
    if (highlightId != null) {
      const highlighted = edgePaths.find((e) => e.id === highlightId);
      if (highlighted && highlighted.points.length >= 2) {
        this.drawHoverHighlight(ctx, highlighted, transform);
      }
    }

    // round12: 複数選択（範囲選択で確定したエッジ群。SelectionBar表示中）の中間ハイライト。
    // 単一選択（drawHighlight、下記）より下に敷く＝描画順はホバー→複数→単一選択。
    const multiIds = opts?.multiSelectedEdgeIds;
    if (multiIds && multiIds.size > 0) {
      for (const edge of edgePaths) {
        if (!multiIds.has(edge.id)) continue;
        if (edge.points.length < 2) continue;
        this.drawMultiHighlight(ctx, edge, transform);
      }
    }

    const selectedId = opts?.selectedEdgeId;
    if (selectedId != null) {
      const selected = edgePaths.find((e) => e.id === selectedId);
      if (selected && selected.points.length >= 2) {
        this.drawHighlight(ctx, selected, transform);
      }
    }

    // round4 機能A: ノード除外グレーアウト・選択枠は、デバッグ表示のON/OFF(visible)と
    // 独立に常時描画する（GIFはこのcanvasを使わないため自動的に非反映になる）。
    if (opts?.nodeAnnotations) {
      this.drawNodeAnnotations(ctx, opts.nodeAnnotations, transform);

      // round16: 分岐バッジ（要望3）は選択枠・除外グレーアウトと異なり、デバッグ表示（黄色い
      // 折れ線・順序番号バッジ）のON/OFFに連動させる（ユーザー要望）。this.visibleのみで
      // ゲートし、選択枠・除外グレーアウト（drawNodeAnnotations）は引き続き常時描画のまま。
      if (this.visible && opts.nodeAnnotations.branchBadges && opts.nodeAnnotations.branchBadges.size > 0) {
        this.drawBranchBadges(ctx, opts.nodeAnnotations, transform);
      }
    }

    // round12: マーキードラッグ中の矩形。nodeAnnotationsの後・可視判定(visible)の前に置き、
    // デバッグ表示のON/OFFと独立に常時描画する（GIF書き出しはこのcanvasを使わないため
    // 自動的に非反映になる。nodeAnnotationsと同じ扱い）。スクリーン座標のまま描くため
    // modelToScreenは通さない（ドラッグ中の生の矩形そのもの）。
    if (opts?.marqueeScreenRect) {
      this.drawMarqueeRect(ctx, opts.marqueeScreenRect);
    }

    if (!this.visible) return;

    const laneCount = opts?.laneCount ?? 1;

    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    edgePaths.forEach((edge, i) => {
      if (edge.points.length < 2) return;
      const color = PALETTE[i % PALETTE.length]!;
      const status = opts?.status?.get(edge.id) ?? 'active';
      const isMuted = status !== 'active';

      ctx.strokeStyle = color;
      ctx.globalAlpha = isMuted ? 0.25 : 1;
      ctx.setLineDash(isMuted ? [6, 4] : []);
      ctx.beginPath();
      edge.points.forEach((p, idx) => {
        const sp = modelToScreen(p, transform);
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // 非active（通行禁止・分岐で選ばれなかった枝等）は順序番号バッジを描かない
      // （numberingに載らないため番号は自然に消えるが、意図を明示するためここでも早期returnする）。
      if (isMuted) return;

      const order = opts?.numbering?.get(edge.id);
      if (order == null) return;

      // 頂点インデックスの中央ではなく弧長の中点を使う（多角形の頂点分布が
      // 偏っている場合でも順序番号が経路の視覚的な中央に来るようにする）。
      const mid = pointAtPolyline(edge.points, edge.length / 2).point;
      const sp = modelToScreen(mid, transform);

      const laneIndex = opts?.laneIndexByEdgeId?.get(edge.id) ?? 0;
      const badgeColor = LANE_COLORS[laneIndex % LANE_COLORS.length]!;
      const label = laneCount > 1 ? `${laneIndex + 1}-${order}` : String(order);

      ctx.fillStyle = 'rgba(17,17,17,0.85)';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, laneCount > 1 ? 13 : 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#fff';
      ctx.font = laneCount > 1 ? 'bold 10px sans-serif' : 'bold 12px sans-serif';
      ctx.fillText(label, sp.x, sp.y);
      ctx.font = 'bold 12px sans-serif';
    });

    ctx.restore();
  }

  /**
   * round10: キャンバス上のエッジホバー（+サイドバー/ポップオーバー行ホバー）用の軽量ハイライト。
   * 白7px+#0972d3 3px、グローなし。選択中エッジの太い発光ストローク（drawHighlight）とは
   * 描き分ける（選択の方が視覚的に強く目立つようにする）。
   */
  private drawHoverHighlight(ctx: CanvasRenderingContext2D, edge: EdgePath, transform: ScreenTransform): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;

    ctx.beginPath();
    edge.points.forEach((p, idx) => {
      const sp = modelToScreen(p, transform);
      if (idx === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.globalAlpha = 0.9;
    ctx.stroke();

    ctx.strokeStyle = '#0972d3';
    ctx.lineWidth = 3;
    ctx.globalAlpha = 1;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * round12: 複数選択（範囲選択で確定した2本以上のエッジ）用の中間ハイライト。
   * 白8px+#0972d3 4px・グロー無し（drawHoverHighlight 白7+青3 と drawHighlight 白9+青5+グロー の中間）。
   */
  private drawMultiHighlight(ctx: CanvasRenderingContext2D, edge: EdgePath, transform: ScreenTransform): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;

    ctx.beginPath();
    edge.points.forEach((p, idx) => {
      const sp = modelToScreen(p, transform);
      if (idx === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.globalAlpha = 0.9;
    ctx.stroke();

    ctx.strokeStyle = '#0972d3';
    ctx.lineWidth = 4;
    ctx.globalAlpha = 1;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * round12: マーキードラッグ中の矩形。スクリーン座標のまま（modelToScreenを通さず）破線1.5px
   * #0972d3 + 半透明塗り(rgba(9,114,211,0.08))で描く。ドラッグ中は矩形自体が毎pointermoveで
   * 動くため、呼び出し側（main.ts）は毎moveでdraw()ごと再描画する（round12計画書§3.1）。
   */
  private drawMarqueeRect(
    ctx: CanvasRenderingContext2D,
    rect: { x: number; y: number; width: number; height: number },
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(9,114,211,0.08)';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = '#0972d3';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.restore();
  }

  /** 選択中エッジ（round10）/従来のサイドバー行ホバー用の重いハイライト。太い発光ストローク＋白縁取り */
  private drawHighlight(ctx: CanvasRenderingContext2D, edge: EdgePath, transform: ScreenTransform): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;

    ctx.beginPath();
    edge.points.forEach((p, idx) => {
      const sp = modelToScreen(p, transform);
      if (idx === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 9;
    ctx.globalAlpha = 0.9;
    ctx.stroke();

    // round5: UI側のリンク色トークン(--dr-link:#0972d3)と統一。白いキャンバス地でのコントラストも向上する
    ctx.strokeStyle = '#0972d3';
    ctx.lineWidth = 5;
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'rgba(9,114,211,0.9)';
    ctx.shadowBlur = 10;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * ノード除外グレーアウト（半透明グレー塗り＋対角線）と選択枠（オレンジ角丸ストローク）を描く
   * （round4 機能A）。同一ノードが除外かつ選択の状態でも両方描画する。
   */
  private drawNodeAnnotations(
    ctx: CanvasRenderingContext2D,
    annotations: NonNullable<DebugOverlayDrawOptions['nodeAnnotations']>,
    transform: ScreenTransform,
  ): void {
    const { geometries, excludedNodeIds, selectedNodeId } = annotations;

    for (const g of geometries) {
      const excluded = excludedNodeIds.has(g.id);
      const selected = g.id === selectedNodeId;
      if (!excluded && !selected) continue;

      const topLeft = modelToScreen({ x: g.x, y: g.y }, transform);
      const bottomRight = modelToScreen({ x: g.x + g.width, y: g.y + g.height }, transform);
      const w = bottomRight.x - topLeft.x;
      const h = bottomRight.y - topLeft.y;

      if (excluded) {
        ctx.save();
        ctx.fillStyle = NODE_EXCLUDED_FILL;
        ctx.fillRect(topLeft.x, topLeft.y, w, h);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(topLeft.x, topLeft.y);
        ctx.lineTo(bottomRight.x, bottomRight.y);
        ctx.moveTo(bottomRight.x, topLeft.y);
        ctx.lineTo(topLeft.x, bottomRight.y);
        ctx.stroke();
        ctx.restore();
      }

      if (selected) {
        const padding = 3;
        const radius = 6;
        ctx.save();
        ctx.strokeStyle = NODE_SELECTED_STROKE;
        ctx.lineWidth = 2;
        this.roundRectPath(
          ctx,
          topLeft.x - padding,
          topLeft.y - padding,
          w + padding * 2,
          h + padding * 2,
          radius,
        );
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /**
   * round13: 分岐点ノード右上の常時バッジ（要望3）。ヒット判定は持たない（クリックはノード本体→
   * NodePopoverの「分岐の流し方」ラジオへ一本化する既存動線。統合実装指示書§Phase 2）。
   * 角丸ピル（高さBRANCH_BADGE_HEIGHT_PX固定・幅min(テキスト幅+12,BRANCH_BADGE_MAX_WIDTH_PX)）を
   * ノード右上コーナー `(g.x+g.width, g.y)` の画面座標へ、ピル右端を`cornerX+8`で右揃え・
   * 垂直中心を`cornerY`に配置する（幅の広いピルはノード上へ左に伸びる）。レーン色は使わず
   * 白縁+ダーク地（warn時はアンバー地）で固定する（分岐の枝は複数レーンに跨り得るため）。
   * 除外ノード上はα0.55でミュート、既定モード（順番）はα0.7でわずかに薄める。
   */
  private drawBranchBadges(
    ctx: CanvasRenderingContext2D,
    annotations: NonNullable<DebugOverlayDrawOptions['nodeAnnotations']>,
    transform: ScreenTransform,
  ): void {
    const { geometries, excludedNodeIds, branchBadges } = annotations;
    if (!branchBadges) return;

    ctx.save();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const g of geometries) {
      const badge = branchBadges.get(g.id);
      if (!badge) continue;

      const corner = modelToScreen({ x: g.x + g.width, y: g.y }, transform);
      const textWidth = ctx.measureText(badge.label).width;
      const width = Math.max(
        BRANCH_BADGE_HEIGHT_PX,
        Math.min(textWidth + 12, BRANCH_BADGE_MAX_WIDTH_PX),
      );
      const height = BRANCH_BADGE_HEIGHT_PX;
      const right = corner.x + 8;
      const left = right - width;
      const top = corner.y - height / 2;

      ctx.globalAlpha = excludedNodeIds.has(g.id) ? 0.55 : badge.isDefault ? 0.7 : 1;

      ctx.fillStyle = badge.warn ? BRANCH_BADGE_WARN_FILL : BRANCH_BADGE_FILL;
      this.roundRectPath(ctx, left, top, width, height, height / 2);
      ctx.fill();
      ctx.strokeStyle = BRANCH_BADGE_STROKE;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // round13レビュー修正: ラベルが長い場合、measureTextの実測幅と実際のグリフ描画幅の
      // 誤差やBRANCH_BADGE_MAX_WIDTH_PXでのクランプにより、テキストがピルの外へはみ出すことが
      // あったため、ピルと同形状でクリップしてから描く（save/restoreで他バッジへ持ち越さない）。
      ctx.fillStyle = '#ffffff';
      ctx.save();
      this.roundRectPath(ctx, left, top, width, height, height / 2);
      ctx.clip();
      ctx.fillText(badge.label, left + width / 2, top + height / 2);
      ctx.restore();
    }

    ctx.restore();
  }

  /** 角丸矩形のパスを作る（ブラウザ間差異を避けるためctx.roundRectに依存せず自前実装） */
  private roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }
}
