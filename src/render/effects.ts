// 演出のペイント関数群（DESIGN.md §6.2 / §9 / §14 M4）。
//
// Sceneはsrc/core/scene.tsの時点で「その時刻に何をどう見せるか」のアニメーション値
// （半径・アルファ・スケール等）を既に解決済みの純粋データとして持つ。ここではその数値を
// 座標変換してcanvasに描くだけの「ペイント担当」に徹し、イージング計算はcore層に置く
// （squash/balloon.alpha等の既存パターンと同じ役割分担）。
// OverlayRenderer.draw()から呼ばれ、プレビュー(⑥)とGIF書き出し(⑦)の両方で共有される。

import type { Scene } from '../core/types.ts';
import { hashToSeed, mulberry32 } from '../core/rng.ts';
import { modelToScreen, type Transform } from './transform.ts';

/** ノード到達ぽよん（波紋＋パンチ。DESIGN.md §9） */
export function drawPulses(ctx: CanvasRenderingContext2D, pulses: Scene['pulses'], transform: Transform): void {
  for (const p of pulses) {
    const sp = modelToScreen({ x: p.x, y: p.y }, transform);

    if (p.ringAlpha > 0.002 && p.ringRadius > 0) {
      ctx.save();
      ctx.globalAlpha = p.ringAlpha;
      ctx.strokeStyle = '#FF9900';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, p.ringRadius * transform.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (p.punchScale > 1.002) {
      const bump = p.punchScale - 1;
      ctx.save();
      ctx.globalAlpha = Math.min(0.9, bump * 3);
      ctx.fillStyle = 'rgba(255,153,0,0.35)';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 16 * p.punchScale * transform.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

/** パーティクルトレイル（キャラごとのテーマ色。DESIGN.md §9） */
export function drawTrail(
  ctx: CanvasRenderingContext2D,
  trail: Scene['trail'],
  transform: Transform,
  color: string,
): void {
  for (const p of trail) {
    if (p.alpha <= 0.002 || p.r <= 0) continue;
    const sp = modelToScreen({ x: p.x, y: p.y }, transform);
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, p.r * transform.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/** hop着地の土煙（DESIGN.md §9: 「着地点に土煙パーティクル4粒」） */
export function drawDust(ctx: CanvasRenderingContext2D, dust: Scene['dust'], transform: Transform): void {
  for (const p of dust) {
    if (p.alpha <= 0.002 || p.r <= 0) continue;
    const sp = modelToScreen({ x: p.x, y: p.y }, transform);
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = 'rgba(196,178,148,0.9)';
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, p.r * transform.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// --- エッジ終了アクション演出（round3 機能7。DESIGN.md round3計画 §8） -----------
// progress(0..1)とEndActionEffectStateの位置(x/y)から完全に決定的に描く（時間非依存）。
// 位置ごとに安定しつつ演出ごとにバリエーションが出るよう、jitter用の乱数はx/y/actorIndexから
// 作った決定的シードで初期化する（Math.random()は一切使わない。sceneAt由来のbaseSeedは
// OverlayRendererの描画オプションに含まれないため、この関数専用の固定定数と混ぜる）。
const WRITE_EFFECT_JITTER_SEED = 0x57_e1_71_e5;

function effectRng(effect: Scene['endEffects'][number]): () => number {
  const key = `${effect.x.toFixed(1)}:${effect.y.toFixed(1)}:${effect.actorIndex}`;
  return mulberry32((WRITE_EFFECT_JITTER_SEED ^ hashToSeed(key)) >>> 0);
}

/** 書き込み(write): 白い書類カード＋横線が上から順に「書かれていく」、先端を鉛筆が追従する */
function drawWriteEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const rng = effectRng(effect);
  const jitters = [0.7, 0.85, 0.6, 0.9, 0.75].map((base) => base + (rng() - 0.5) * 0.3);

  const s = transform.scale;
  const cardW = 26 * s;
  const cardH = 32 * s;
  const cx = sp.x + 22 * s;
  const cy = sp.y - 36 * s;
  const fold = 7 * s;

  ctx.save();
  ctx.globalAlpha = Math.min(1, effect.progress * 4);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(35,47,62,0.6)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - cardW / 2, cy - cardH / 2);
  ctx.lineTo(cx + cardW / 2 - fold, cy - cardH / 2);
  ctx.lineTo(cx + cardW / 2, cy - cardH / 2 + fold);
  ctx.lineTo(cx + cardW / 2, cy + cardH / 2);
  ctx.lineTo(cx - cardW / 2, cy + cardH / 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + cardW / 2 - fold, cy - cardH / 2);
  ctx.lineTo(cx + cardW / 2 - fold, cy - cardH / 2 + fold);
  ctx.lineTo(cx + cardW / 2, cy - cardH / 2 + fold);
  ctx.strokeStyle = 'rgba(35,47,62,0.35)';
  ctx.stroke();

  const lineCount = Math.floor(effect.progress * 5);
  ctx.strokeStyle = '#232F3E';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  let tipX = cx;
  let tipY = cy - cardH / 2 + 8 * s;
  for (let i = 0; i < lineCount && i < 5; i++) {
    const ly = cy - cardH / 2 + (8 + i * 5) * s;
    const lw = cardW * 0.7 * (jitters[i] ?? 0.75);
    ctx.beginPath();
    ctx.moveTo(cx - cardW / 2 + 4 * s, ly);
    ctx.lineTo(cx - cardW / 2 + 4 * s + lw, ly);
    ctx.stroke();
    tipX = cx - cardW / 2 + 4 * s + lw;
    tipY = ly;
  }

  // 鉛筆アイコン（線の先端を追従）
  if (lineCount > 0) {
    ctx.save();
    ctx.translate(tipX + 3 * s, tipY - 3 * s);
    ctx.rotate((45 * Math.PI) / 180);
    ctx.fillStyle = '#FF9900';
    ctx.fillRect(-1.5 * s, -6 * s, 3 * s, 8 * s);
    ctx.fillStyle = '#5A3B1E';
    ctx.beginPath();
    ctx.moveTo(-1.5 * s, -6 * s);
    ctx.lineTo(1.5 * s, -6 * s);
    ctx.lineTo(0, -9 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** やられる(defeat): 黄色い星4つが頭上を楕円軌道で周回する（キャラ自身のグラグラ揺れはsprites.tsが担当） */
function drawDefeatEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const s = transform.scale;
  const cx = sp.x;
  const cy = sp.y - 46 * s;
  // レビュー指摘: 末尾フェードに+0.15の下駄を履かせていたため、progress=1でも
  // alpha=0.15残り、演出終了時に星が完全に消えきらなかった。searchの虫眼鏡演出とは
  // 意図が異なる（defeatは完全に消えて終わるべき）ため、この演出だけ下駄を除去する。
  const alpha = Math.min(1, effect.progress * 5) * Math.min(1, (1 - effect.progress) * 5);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = '#FFD24C';
  const starCount = 4;
  for (let i = 0; i < starCount; i++) {
    const angle = effect.progress * Math.PI * 3 + (i / starCount) * Math.PI * 2;
    const rx = 16 * s;
    const ry = 7 * s;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    drawStar(ctx, x, y, 3.5 * s);
  }
  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const outerAngle = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const innerAngle = outerAngle + Math.PI / 5;
    const ox = cx + Math.cos(outerAngle) * r;
    const oy = cy + Math.sin(outerAngle) * r;
    const ix = cx + Math.cos(innerAngle) * r * 0.45;
    const iy = cy + Math.sin(innerAngle) * r * 0.45;
    if (i === 0) ctx.moveTo(ox, oy);
    else ctx.lineTo(ox, oy);
    ctx.lineTo(ix, iy);
  }
  ctx.closePath();
  ctx.fill();
}

/** 検索(search): 虫眼鏡がリサージュ軌道で走査し、scaleが1→1.25→1で脈動する */
function drawSearchEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const s = transform.scale;
  const p = effect.progress;
  const wobbleX = Math.sin(p * Math.PI * 4) * 10 * s;
  const wobbleY = Math.sin(p * Math.PI * 6 + 1) * 6 * s;
  const cx = sp.x + wobbleX;
  const cy = sp.y - 34 * s + wobbleY;
  const scale = 1 + 0.25 * Math.sin(p * Math.PI);

  ctx.save();
  ctx.globalAlpha = Math.min(1, p * 4) * Math.min(1, (1 - p) * 4 + 0.15);
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  const lensR = 8 * s;
  ctx.fillStyle = 'rgba(102,194,255,0.25)';
  ctx.beginPath();
  ctx.arc(0, 0, lensR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#232F3E';
  ctx.lineWidth = 2 * s;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(lensR * 0.7, lensR * 0.7);
  ctx.lineTo(lensR * 1.6, lensR * 1.6);
  ctx.lineCap = 'round';
  ctx.lineWidth = 3 * s;
  ctx.stroke();
  ctx.restore();
}

/** 通信(signal): 同心円3本が位相をずらして拡がりフェード＋頭上に電波アイコン */
function drawSignalEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const s = transform.scale;
  const color = '#00A1C9';
  const ringCount = 3;

  ctx.save();
  for (let i = 0; i < ringCount; i++) {
    const phase = ((effect.progress + i / ringCount) % 1) as number;
    const radius = (6 + phase * 26) * s;
    const alpha = Math.max(0, 0.7 * (1 - phase));
    if (alpha <= 0.01) continue;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y - 8 * s, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 電波アイコン（扇形3本が順に点灯）
  const barsOn = Math.min(3, Math.floor(effect.progress * 3) + 1);
  ctx.globalAlpha = Math.min(1, effect.progress * 4);
  ctx.translate(sp.x, sp.y - 34 * s);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i < barsOn ? color : 'rgba(0,161,201,0.25)';
    const h = (3 + i * 3) * s;
    ctx.fillRect((i - 1) * 4 * s - 1 * s, -h, 2.4 * s, h);
  }
  ctx.restore();
}

/**
 * 待機(wait): 頭上に「…」の吹き出し。ドットが2.0秒で3周、0→1→2→3個と順に点灯してリセットする
 * （チャット入力インジケータ風。round5補足の待機エフェクト仕様）。
 */
function drawWaitEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const s = transform.scale;
  const p = effect.progress;

  // defeatと同じ「完全に消えて終わる」フェード式（登場・退場ともソフトに）
  const alpha = Math.min(1, p * 4) * Math.min(1, (1 - p) * 4);
  if (alpha <= 0.002) return;

  const w = 30 * s;
  const h = 16 * s;
  const cx = sp.x;
  const cy = sp.y - 40 * s;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(35,47,62,0.6)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 8 * s);
  ctx.fill();
  ctx.stroke();
  // 吹き出しのしっぽ（下辺中央の小さな三角）
  ctx.beginPath();
  ctx.moveTo(cx - 4 * s, cy + h / 2);
  ctx.lineTo(cx + 4 * s, cy + h / 2);
  ctx.lineTo(cx, cy + h / 2 + 5 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // ドット3つ: 2.0秒(=progress0..1)で3周、0→1→2→3個と順に点灯→リセット
  const cycle = (p * 3) % 1;
  const litCount = Math.min(3, Math.floor(cycle * 4));
  const dotR = 1.3 * s;
  const gap = 7 * s;
  for (let i = 0; i < 3; i++) {
    const dx = cx + (i - 1) * gap;
    ctx.fillStyle = i < litCount ? '#232F3E' : 'rgba(35,47,62,0.2)';
    ctx.beginPath();
    ctx.arc(dx, cy, dotR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 喜び(joy)演出（round11）: 終端で頭上に星5個が扇状に並び明滅する。キャラ本体の
 * 2連ジャンプはsprites.ts側（joyJumpY）が担当し、ここでは頭上の星のみを描く。
 * defeatと同じ「完全に消えて終わる」フェード式。乱数は使わず、明滅(twinkle)は
 * progressのみに依存する決定的な三角関数で表現する。
 */
function drawJoyEffect(
  ctx: CanvasRenderingContext2D,
  effect: Scene['endEffects'][number],
  transform: Transform,
): void {
  const p = effect.progress;
  const alpha = Math.min(1, p * 4) * Math.min(1, (1 - p) * 4);
  if (alpha <= 0.002) return;

  const sp = modelToScreen({ x: effect.x, y: effect.y }, transform);
  const s = transform.scale;
  const baseX = sp.x;
  const baseY = sp.y - 44 * s;
  const r = (6 + 16 * p) * s;

  ctx.save();
  ctx.globalAlpha = alpha;
  const starCount = 5;
  for (let i = 0; i < starCount; i++) {
    const theta = ((-140 + i * 25) * Math.PI) / 180;
    const x = baseX + Math.cos(theta) * r;
    const y = baseY + Math.sin(theta) * r * 0.8;
    const twinkle = 0.5 + 0.5 * Math.sin(p * Math.PI * 3 + i * 2.4);
    const starR = (2.2 + 1.2 * twinkle) * s;
    ctx.fillStyle = i % 2 === 0 ? '#FFD24C' : '#FF9900';
    drawStar(ctx, x, y, starR);
  }
  ctx.restore();
}

/**
 * エッジ終了アクション演出をまとめて描く（round3 機能7。round5補足でwaitを、round11でjoyを追加）。
 * OverlayRendererから全レーン分のScene.endEffectsを渡して呼ぶ。kindごとに演出関数へ振り分ける。
 * defaultのnever網羅性チェックにより、kind追加時にcase追加漏れがあれば型エラーで検出される。
 */
export function drawEndActionEffects(
  ctx: CanvasRenderingContext2D,
  effects: Scene['endEffects'],
  transform: Transform,
): void {
  for (const effect of effects) {
    switch (effect.kind) {
      case 'write':
        drawWriteEffect(ctx, effect, transform);
        break;
      case 'defeat':
        drawDefeatEffect(ctx, effect, transform);
        break;
      case 'search':
        drawSearchEffect(ctx, effect, transform);
        break;
      case 'signal':
        drawSignalEffect(ctx, effect, transform);
        break;
      case 'wait':
        drawWaitEffect(ctx, effect, transform);
        break;
      case 'joy':
        drawJoyEffect(ctx, effect, transform);
        break;
      case 'exit':
        // round: 「終了」は演出を持たない特殊値。buildTimeline.tsがactionセグメント自体を
        // 生成しないため実際には到達しないが、EdgeEndActionのnever網羅チェックのため
        // ケース自体は用意しておく（何も描かない）。
        break;
      default:
        effect.kind satisfies never;
    }
  }
}
