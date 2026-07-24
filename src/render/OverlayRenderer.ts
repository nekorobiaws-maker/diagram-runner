// canvasオーバーレイ: Scene→描画（DESIGN.md §6.2 / §7⑥⑦ / §9）。
// Transform注入で画面/GIF共用: プレビュー(⑥)とGIF書き出し(⑦)は同じsceneAt(t)と
// 同じdraw()を、Transform（scale/translate）だけ差し替えて使う。
// 「プレビューで見たものがそのままGIFになる」ことを構造的に保証する（DESIGN.md §7要点）。
// round3: 複数レーン（機能5）に対応するため、draw()はScene単体ではなく
// LaneRenderItem[]（レーンごとのScene・キャラ・プライマリフラグ）を受け取る形に全面改訂。
// round5: 分岐4モードの「同時に流す」に対応するため、LaneRenderItem.sceneを
// scenes: Scene[]（レーン内トラック群）へ改訂。エッジ点灯はレーン内でトラック間マージして
// 1回だけ描く（二重描画によるalpha重なり防止）。プライマリ限定演出はレーン内のscenes[0]のみが対象
// （分裂前後を通じて「代表アクター」を固定する）。
// round11: balloonsを全actor分の配列に拡張し、全レーン・全トラック分を描画するよう変更
// （endEffectsと同じ「全actor分描く」流儀に統一。confetti/finaleBadgeは廃止）。
// round: 待機中の重なりを可視化する「×N」バッジと、吹き出し表示のON/OFFトグルを追加。
// いずれもプレビュー(main.ts)・GIF書き出し(exportGif.ts)の両方が同じdraw()を呼ぶ経路に
// 乗るため、sceneAt由来の座標から計算する限り「プレビューで見たものがそのままGIFになる」が
// 保たれる。

import {
  ACTOR_CLUSTER_BADGE_FILL,
  ACTOR_CLUSTER_BADGE_STROKE,
  ACTOR_CLUSTER_BADGE_TEXT,
  ACTOR_CLUSTER_RADIUS_PX,
  DEFAULT_TRAIL_COLOR,
} from '../core/constants.ts';
import { clusterNearbyPoints } from '../core/actorCluster.ts';
import type { ActorState, BalloonState, EdgePath, Pt, Scene } from '../core/types.ts';
import type { CharacterManifestEntry } from './characterManifest.ts';
import { drawDust, drawEndActionEffects, drawPulses, drawTrail } from './effects.ts';
import { drawActor } from './sprites.ts';
import { modelToScreen, type Transform } from './transform.ts';

export { modelToScreen, type Transform } from './transform.ts';

export interface OverlayCharacter {
  entry: CharacterManifestEntry;
  image: CanvasImageSource;
}

/**
 * レーン1本分の描画材料（round3 機能5。round5でscene→scenes[]化）。
 * isPrimaryはlanes[0]（既定レーン）のみtrue。scenesはレーン内のトラック群（同時分岐で2本以上になる。
 * 通常は1本）で、scenes[0]がそのレーンの代表（endEffects/balloons以外のプライマリ限定演出の基準）。
 */
export interface LaneRenderItem {
  scenes: Scene[];
  character: OverlayCharacter | null;
  isPrimary: boolean;
}

export interface OverlayRenderOptions {
  edgePaths: readonly EdgePath[];
  /** 静止画キャラのボビングに使うPlayer論理時刻(秒) */
  time: number;
  /**
   * ラベル吹き出し（Scene.balloons）を描画するか（round: ヘッダのチェックボックスでON/OFF）。
   * 省略時はtrue扱い（既定ON。E2E/旧呼び出し元との後方互換）。
   */
  showBalloons?: boolean;
}

/** ×N重なりバッジの対象1体分（クラスタリング用の座標＋バッジ位置計算に使うキャラ情報） */
interface OverlapBadgeCandidate {
  actor: ActorState;
  character: OverlayCharacter;
}

export class OverlayRenderer {
  constructor(private readonly canvas: HTMLCanvasElement) {}

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  /**
   * 全レーンのScene群を1枚のcanvasに合成描画する（round3 機能5。round5でトラック並行対応。
   * round11でballoonsを全actor分描画するよう改訂）。
   * 描画順（奥→手前。round3計画 §4）: 全レーンのエッジ点灯（レーン内トラックはマージして1回）→
   * 全レーン・全トラックのpulses → 全レーン・全トラックのtrail/dust →
   * 全レーン・全トラックのactors（プライマリレーンのscenes[0].actors[0]が最前面）→
   * 全レーン・全トラックのendEffects → 全レーン・全トラックのballoons（items順→scenes順→
   * balloons配列順(actorIndex昇順)で決定的に描く。round11でconfetti/finaleBadgeは廃止）→
   * 待機の重なり「×N」バッジ（最前面レイヤ。round: stationary=trueのactorのみ近接
   * クラスタリングし、代表actorの頭上に描く）。
   */
  draw(items: readonly LaneRenderItem[], transform: Transform, options: OverlayRenderOptions): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    for (const item of items) {
      this.drawEdgeHighlights(ctx, item.scenes, transform, options.edgePaths);
    }
    for (const item of items) {
      for (const scene of item.scenes) drawPulses(ctx, scene.pulses, transform);
    }
    for (const item of items) {
      for (const scene of item.scenes) {
        // round19: entry.noTrail指定キャラ（背景タイル系pixel-bg-*等）はパーティクルトレイルを
        // 描かない。trail自体の生成（computeTrail）はキャラ非依存のためScene側では常に計算される
        // が、ここ（描画側）でスキップすれば見た目だけ無効化できる（noTilt/noBobと同じ流儀）。
        if (!item.character?.entry.noTrail) {
          drawTrail(ctx, scene.trail, transform, item.character?.entry.themeColor ?? DEFAULT_TRAIL_COLOR);
        }
        drawDust(ctx, scene.dust, transform);
      }
    }

    // トラフィック複数体・複数レーン・複数トラック（round5同時分岐）: プライマリレーンの
    // 代表トラック(scenes[0])のactors[0]が全体の最前面に来るよう、それ以外を先に描いてから
    // 最後にプライマリactorを描く。
    for (const item of items) {
      if (!item.character) continue;
      for (let si = 0; si < item.scenes.length; si++) {
        const actors = item.scenes[si]!.actors;
        const skipFirst = item.isPrimary && si === 0; // プライマリレーンscenes[0]のactors[0]は最後に描く
        for (let i = actors.length - 1; i >= (skipFirst ? 1 : 0); i--) {
          this.drawActorSprite(ctx, actors[i]!, transform, item.character, options.time);
        }
      }
    }
    const primaryItem = items.find((item) => item.isPrimary);
    const primaryScene = primaryItem?.scenes[0];
    if (primaryItem?.character && primaryScene?.actors[0]) {
      this.drawActorSprite(ctx, primaryScene.actors[0]!, transform, primaryItem.character, options.time);
    }

    for (const item of items) {
      for (const scene of item.scenes) drawEndActionEffects(ctx, scene.endEffects, transform);
    }

    // round: ヘッダのチェックボックスでON/OFF（既定ON）。プレビュー/GIF共通のこのdraw()自体で
    // 描画有無を分岐するため、両者は常に同じ見た目になる。
    if (options.showBalloons ?? true) {
      for (const item of items) {
        for (const scene of item.scenes) this.drawBalloons(ctx, scene.balloons, transform);
      }
    }

    this.drawOverlapBadges(ctx, this.collectStationaryActors(items), transform);
  }

  /** stationary=trueの全actorを、描画に使うキャラ情報とセットで集める（レーン順→トラック順→actor順） */
  private collectStationaryActors(items: readonly LaneRenderItem[]): OverlapBadgeCandidate[] {
    const candidates: OverlapBadgeCandidate[] = [];
    for (const item of items) {
      if (!item.character) continue;
      for (const scene of item.scenes) {
        for (const actor of scene.actors) {
          if (actor.stationary) candidates.push({ actor, character: item.character });
        }
      }
    }
    return candidates;
  }

  /**
   * 待機中の重なりを「×N」バッジで可視化する（ユーザー要望）。
   * stationary=trueのactor座標（モデル座標）だけをACTOR_CLUSTER_RADIUS_PX以内で近接
   * クラスタリングし、2体以上まとまったクラスタの代表（indices[0]）の頭上にバッジを描く。
   * 1体だけのクラスタは何も描かない。
   */
  private drawOverlapBadges(
    ctx: CanvasRenderingContext2D,
    candidates: readonly OverlapBadgeCandidate[],
    transform: Transform,
  ): void {
    if (candidates.length < 2) return;
    const points = candidates.map((c) => ({ x: c.actor.x, y: c.actor.y }));
    const clusters = clusterNearbyPoints(points, ACTOR_CLUSTER_RADIUS_PX);
    for (const cluster of clusters) {
      if (cluster.indices.length < 2) continue;
      const rep = candidates[cluster.indices[0]!]!;
      const sp = modelToScreen({ x: rep.actor.x, y: rep.actor.y }, transform);
      const entry = rep.character.entry;
      // sprites.tsのdrawActor同様、entry.anchor.y*scaleがアンカーからキャラ画像上端までの
      // オフセット（zoomScale=transform.scale倍）。そこからさらに少し余白を空けてバッジを置く。
      const headOffsetPx = entry.anchor.y * entry.scale * transform.scale;
      this.drawCountBadge(ctx, sp.x, sp.y - headOffsetPx - 6, cluster.indices.length);
    }
  }

  /** 「×N」ピル型バッジ（BRANCH_BADGE系と同じ濃色地+白文字。ステージ背景は両テーマ共通で白固定のため配色は据え置きでよい） */
  private drawCountBadge(ctx: CanvasRenderingContext2D, x: number, y: number, count: number): void {
    const text = `×${count}`;
    const height = 16;
    const paddingX = 6;

    ctx.save();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textWidth = ctx.measureText(text).width;
    const width = textWidth + paddingX * 2;

    ctx.fillStyle = ACTOR_CLUSTER_BADGE_FILL;
    ctx.strokeStyle = ACTOR_CLUSTER_BADGE_STROKE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - height / 2, width, height, height / 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ACTOR_CLUSTER_BADGE_TEXT;
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  /**
   * 走行エッジ点灯＋走破済みの塗り残し（DESIGN.md §9。round5でレーン内トラックのマージ描画に対応）。
   * トラック間でedgeProgressはmax、activeはいずれかのトラックでactiveなら点灯とする
   * （二重描画によるalpha重なりで塗りが濃くなるのを防ぐため、レーンにつき1回だけ描く）。
   */
  private drawEdgeHighlights(
    ctx: CanvasRenderingContext2D,
    scenes: readonly Scene[],
    transform: Transform,
    edgePaths: readonly EdgePath[],
  ): void {
    const edgeProgress = new Map<string, number>();
    const activeEdgeIds = new Set<string>();
    for (const scene of scenes) {
      for (const [edgeId, progress] of scene.edgeProgress) {
        edgeProgress.set(edgeId, Math.max(edgeProgress.get(edgeId) ?? 0, progress));
      }
      if (scene.activeEdgeId != null) activeEdgeIds.add(scene.activeEdgeId);
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const edge of edgePaths) {
      const progress = edgeProgress.get(edge.id) ?? 0;
      if (progress <= 0 || edge.points.length < 2) continue;

      const isActive = activeEdgeIds.has(edge.id);
      ctx.shadowBlur = 0;
      ctx.shadowColor = 'transparent';
      if (isActive) {
        ctx.strokeStyle = '#FF9900';
        ctx.lineWidth = 4.5;
        ctx.shadowColor = 'rgba(255,153,0,0.85)';
        ctx.shadowBlur = 6;
      } else {
        ctx.strokeStyle = 'rgba(255,153,0,0.45)';
        ctx.lineWidth = 3.5;
      }

      const targetLen = edge.length * progress;
      let drawn = 0;
      ctx.beginPath();
      for (let i = 0; i < edge.points.length - 1 && drawn < targetLen + 1e-6; i++) {
        const p0 = edge.points[i]!;
        const p1 = edge.points[i + 1]!;
        const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const remain = targetLen - drawn;
        const frac = segLen > 0 ? Math.min(1, remain / segLen) : 1;
        const end: Pt = { x: p0.x + (p1.x - p0.x) * frac, y: p0.y + (p1.y - p0.y) * frac };
        const sp0 = modelToScreen(p0, transform);
        const spEnd = modelToScreen(end, transform);
        if (i === 0) ctx.moveTo(sp0.x, sp0.y);
        ctx.lineTo(spEnd.x, spEnd.y);
        drawn += segLen;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * ラベル吹き出し（DESIGN.md §9: 「ポップ→追従→フェード」。round11で全actor分の配列に対応）。
   * alpha<=0/text空のエントリはエントリ単位でスキップする。
   */
  private drawBalloons(
    ctx: CanvasRenderingContext2D,
    balloons: readonly BalloonState[],
    transform: Transform,
  ): void {
    for (const balloon of balloons) {
      if (balloon.alpha <= 0 || !balloon.text) continue;
      const { text, x, y, alpha, scale } = balloon;
      const sp = modelToScreen({ x, y }, transform);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const paddingX = 8;
      const paddingY = 5;
      const textWidth = ctx.measureText(text).width;
      const boxW = textWidth + paddingX * 2;
      const boxH = 14 + paddingY * 2;

      // sp(=吹き出しの根元＝キャラ頭上の点)を基準にポップイン（scale）させる。
      // 根元から膨らむように見せるため、原点をsp、ボックスをその上側に描く。
      ctx.translate(sp.x, sp.y);
      ctx.scale(scale, scale);

      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = 'rgba(35,47,62,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-boxW / 2, -boxH, boxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#232F3E';
      ctx.fillText(text, 0, -boxH / 2);
      ctx.restore();
    }
  }

  /** 1体分のActorStateを描画する（M6拡張: scene全体ではなくActorState単体を受け取りループ対応） */
  private drawActorSprite(
    ctx: CanvasRenderingContext2D,
    actor: ActorState,
    transform: Transform,
    character: OverlayCharacter,
    time: number,
  ): void {
    const sp = modelToScreen({ x: actor.x, y: actor.y }, transform);
    drawActor({
      ctx,
      image: character.image,
      entry: character.entry,
      x: sp.x,
      y: sp.y,
      facing: actor.facing,
      spriteFrame: actor.spriteFrame,
      squash: actor.squash,
      airborne: actor.airborne,
      time,
      zoomScale: transform.scale,
      effect: actor.effect,
    });
  }
}
