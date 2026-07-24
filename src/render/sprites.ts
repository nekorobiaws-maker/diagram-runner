// キャラクター画像パイプライン（DESIGN.md §6.2 / §8.4 / §9）。
// manifest.json駆動: 全エントリがsheet指定PNGをfetchで読み込む方式に統一している
// （round14: Kenney「Cube Pets」から抜粋した5体の静止画キャラへ全キャラ差し替え。
//  M2〜round10で存在した手続き生成キャラ（歩行シート・絵文字風静止画・ウイルス・
//  AIロボット・芝犬・おばけ・サメ）はcanvasプリミティブ生成一式ごと撤去した。
//  経緯・旧デザインの詳細はDESIGN.md round6〜round10各章を参照）。
// ユーザーアップロード画像（DESIGN.md §9末尾）はadapters/userCharacterImage.tsが
// 既に縮小済みcanvasを生成しているため、registerUploadedCharacterImageで
// このモジュールのキャッシュに登録するだけで同じloadCharacterImage経路に乗る
// （こちらもsheet:null＋アップロード画像登録という構造は変えていない）。

import { clamp } from '../core/mathUtils.ts';
import type { ActorState } from '../core/types.ts';
import type { CharacterManifestEntry } from './characterManifest.ts';

export interface LoadedCharacter {
  entry: CharacterManifestEntry;
  image: CanvasImageSource;
}

const imageCache = new Map<string, HTMLImageElement>();
/**
 * ユーザーアップロード画像（DESIGN.md §9末尾）のcanvasキャッシュ。
 * adapters/userCharacterImage.tsが検証・縮小済みのcanvasを生成し、
 * registerUploadedCharacterImageでここに登録することでloadCharacterImageが
 * 手続き生成にフォールバックせず、そのままアップロード画像を使うようにする。
 */
const uploadedImageCache = new Map<string, CanvasImageSource>();

/** アップロード画像をentry.idに紐づけて登録する（main.ts/ui/charPicker.tsから呼ぶ） */
export function registerUploadedCharacterImage(entryId: string, image: CanvasImageSource): void {
  uploadedImageCache.set(entryId, image);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(url);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(url, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error(`キャラクター画像の読み込みに失敗しました: ${url}`));
    img.src = url;
  });
}

/**
 * manifestエントリに対応するCanvasImageSourceを取得する。
 * 優先順位: ①ユーザーアップロード登録済み → ②sheet指定ならPNGをfetch。
 * round14で手続き生成（sheet:null時のcanvasプリミティブ描画）を撤去したため、
 * sheet:nullかつ未アップロードのエントリは想定外（呼び出し元は必ずどちらかを満たす。
 * main.ts/ensureCharacterLoadedはmanifestのsheet指定エントリのみ、
 * ui/charPicker.tsのhandleUploadはregisterUploadedCharacterImage登録直後にしか
 * loadCharacterImageへ渡さない）。
 */
export async function loadCharacterImage(entry: CharacterManifestEntry): Promise<CanvasImageSource> {
  const uploaded = uploadedImageCache.get(entry.id);
  if (uploaded) return uploaded;
  if (entry.sheet == null) {
    throw new Error(`キャラクター画像が見つかりません（sheet未指定・未アップロード）: ${entry.id}`);
  }
  return loadImage(entry.sheet);
}

export interface DrawActorOptions {
  ctx: CanvasRenderingContext2D;
  image: CanvasImageSource;
  entry: CharacterManifestEntry;
  /** 描画先（画面/GIF共通のスクリーン座標） */
  x: number;
  y: number;
  facing: 1 | -1;
  /** sceneAtが返す未モジュロの距離ベースコマ番号。ここでentry.framesにモジュロする */
  spriteFrame: number;
  squash: number;
  airborne: boolean;
  /** 静止画キャラのsin波ボビングに使う秒数（sprite種別では未使用） */
  time: number;
  /** 図面のズーム倍率（Transform.scale）。キャラの見た目サイズを図と一致させる */
  zoomScale: number;
  /**
   * エッジ終了アクション演出中の状態（round3 機能7）。kind==='defeat'のとき、
   * キャラ自身に足元支点のグラグラ揺れ（ロッキング）演出を追加で掛ける
   * （round20: 回転(スピン)→傾き倒れ→ポップ復帰から変更。DESIGN.md round3計画 §8参照）。
   */
  effect?: ActorState['effect'];
}

/** 喜び(joy)演出のキャラ本体ジャンプ回数・高さ（round11）。waitBobYと同様sprites.ts側の見た目オフセット */
const JOY_JUMP_COUNT = 2;
const JOY_JUMP_HEIGHT_PX = 9;

/** やられる(defeat)演出のグラグラ揺れ（round20）: 最大振れ角・往復回数・減衰の強さ */
const DEFEAT_SHAKE_MAX_DEG = 13;
const DEFEAT_SHAKE_MAX_RAD = (DEFEAT_SHAKE_MAX_DEG * Math.PI) / 180;
const DEFEAT_SHAKE_CYCLES = 4;
const DEFEAT_SHAKE_DECAY_POWER = 2;

/**
 * やられる(defeat)演出のキャラ自身への追加回転（round20 / DESIGN.md round3計画 §8）。
 * 足元（drawActorのtranslate原点＝entry.anchor基準の接地点）を支点に、
 * ±DEFEAT_SHAKE_MAX_RADを上限としたsin波の首振りを(1-p)^DEFEAT_SHAKE_DECAY_POWERで
 * 減衰させる「グラグラ揺れ」。p=0では振幅0（sin項が0）、p=1では減衰項が0になるため、
 * どちらの端でも回転0＝区間前後の通常ポーズと滑らかに繋がる。progressのみに依存する
 * 決定的な計算（乱数は使わない。回転させず反転のみという基本方針の例外はdefeat中のみ）。
 */
function defeatShakeRotation(progress: number): number {
  const p = clamp(progress, 0, 1);
  const envelope = Math.pow(1 - p, DEFEAT_SHAKE_DECAY_POWER);
  return Math.sin(p * DEFEAT_SHAKE_CYCLES * Math.PI * 2) * DEFEAT_SHAKE_MAX_RAD * envelope;
}

/**
 * Scene.actorをキャラ画像でcanvasに描画する（コマ・反転・ボビング・影。DESIGN.md §8.4）。
 * 「回転させず反転のみ」: facingの符号でscaleX相当の反転のみ行い、回転はしない
 * （rotationMode:'flip'固定。'tangent'は将来拡張の枠のみ。DESIGN.md §8.4）。
 * round3: kind==='defeat'の間だけdefeatShakeRotation()による足元支点の追加回転を重ねる
 * （round20でグラグラ揺れに変更。スケールは変形しない）。
 */
export function drawActor(opts: DrawActorOptions): void {
  const { ctx, image, entry, x, y, facing, spriteFrame, squash, airborne, time, zoomScale, effect } = opts;
  const isStatic = entry.type === 'static';
  const frameIndex = isStatic ? 0 : ((spriteFrame % entry.frames) + entry.frames) % entry.frames;
  const sx = frameIndex * entry.frameW;
  // 素材の素の向きがfacing=1(右向き)と異なる場合（例: Kenney Cube Petsの静止画は左向き素材。
  // baseFacing:-1）、ここで反転の符号を打ち消し合わせる（DESIGN.md §8.4のfacingとの整合。
  // public/characters/README_assets.md参照）。type:'sprite'/'static'を問わず同じ計算式で
  // 反転する（round14: static経路にも既にこの反転が効いていたことを確認・維持した。
  // 旧emoji-runnerがbaseFacing:1の左右対称デザインだったため見た目上顕在化しなかっただけで、
  // アップロードキャラ・Cube Petsのような非対称の静止画では常に有効な反転処理）。
  const flip = facing * (entry.baseFacing ?? 1);

  // 静止画キャラのみsin波ボビング＋進行方向への傾き（DESIGN.md §8.4）。airborne中は付けない
  // round18: entry.noBob/noTilt指定時はそれぞれのオフセットを0に固定し、線上を純粋にスライド
  // するだけの見た目にする（背景タイル系pixel-bg-*等、既存キャラに影響しない不透明なオプトイン）。
  const bobY = isStatic && !airborne && !entry.noBob ? Math.sin((time / 0.4) * Math.PI * 2) * 3 : 0;
  const tilt = isStatic && !entry.noTilt ? (facing * 8 * Math.PI) / 180 : 0;

  const extraRotation = effect?.kind === 'defeat' ? defeatShakeRotation(effect.progress) : 0;

  // 待機(wait)演出（round5補足）: キャラ種別を問わず2.0秒で2往復するボビングを追加する。
  // sin波なのでprogress=0/1でオフセット0＝区間の入り・抜けが滑らか。
  const waitBobY = effect?.kind === 'wait' ? Math.sin(effect.progress * Math.PI * 2 * 2) * 1.5 * zoomScale : 0;

  // 喜び(joy)演出（round11）: 終端で2連ジャンプする。sin波の絶対値なので0を跨がず
  // 常に上方向（マイナス）にのみオフセットし、区間の入り・抜け(progress=0/1)でオフセット0。
  const joyJumpY =
    effect?.kind === 'joy'
      ? -Math.abs(Math.sin(effect.progress * Math.PI * JOY_JUMP_COUNT)) * JOY_JUMP_HEIGHT_PX * zoomScale
      : 0;

  const effectiveScale = entry.scale * zoomScale;
  const drawW = entry.frameW * effectiveScale;
  const drawH = entry.frameH * effectiveScale;
  const anchorX = entry.anchor.x * effectiveScale;
  const anchorY = entry.anchor.y * effectiveScale;

  // 足元の楕円影（キャラ本体より先に描く）
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(x, y + 4 * zoomScale, drawW * 0.28, drawH * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y + bobY + waitBobY + joyJumpY);
  ctx.rotate(tilt + extraRotation);
  ctx.scale(flip, squash);
  // round17: ピクセルアート素材（Kenney「Pixel Platformer」24pxタイル等）は拡大描画時に
  // バイリニア補間でぼやけるため、entry.pixelArt指定時のみnearest-neighbor描画に切り替える。
  // save/restoreの対象（canvas描画状態）にimageSmoothingEnabledも含まれるため、この
  // save()ブロックを抜けると自動的に既定値へ戻る（他キャラの描画に影響しない）。
  if (entry.pixelArt) ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, sx, 0, entry.frameW, entry.frameH, -anchorX, -anchorY, drawW, drawH);
  ctx.restore();
}
