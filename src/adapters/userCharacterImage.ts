// ユーザー画像アップロード → CharacterManifestEntry生成（DESIGN.md §9末尾 / §11: キャラ画像不正）。
// 「選択パレットの『+』→FileReaderでdata URL化・PNG/JPEG/WebPのみ・最大2MB・128pxへ縮小・
//  足元影自動付与・type:"static"として同パイプラインへ」を実装する。
// 足元影・ボビング・傾きはtype:"static"共通の演出としてsrc/render/sprites.tsのdrawActorが
// 全キャラ共通で自動付与するため、ここでは検証・リサイズ・エントリ生成に専念する。

import type { CharacterManifestEntry } from '../render/characterManifest.ts';

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BYTES = 2 * 1024 * 1024;
/** 長辺をこのpx以下へ縮小する（DESIGN.md §9末尾: 「128pxへ縮小」） */
const MAX_DIMENSION = 128;
/** 他プリセット（Cube Pets: 64×64*1）と見た目の大きさを揃えるための表示スケール */
const DISPLAY_SCALE = 0.5;

export class UserCharacterImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserCharacterImageError';
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new UserCharacterImageError('画像の読み込みに失敗しました'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new UserCharacterImageError('画像のデコードに失敗しました'));
    img.src = src;
  });
}

let uploadSeq = 0;

export interface UserCharacterResult {
  entry: CharacterManifestEntry;
  /** リサイズ済みのcanvas。呼び出し側がsprites.tsのregisterUploadedCharacterImageに登録する */
  image: HTMLCanvasElement;
}

/**
 * アップロードされたFileを検証・128pxへ縮小し、type:"static"のCharacterManifestEntryと
 * 描画用canvasを生成する。不正な形式・サイズはUserCharacterImageErrorを投げる
 * （DESIGN.md §11: 「キャラ画像不正...選択パレット上にインラインエラー表示」）。
 */
export async function buildUserCharacterEntry(file: File): Promise<UserCharacterResult> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new UserCharacterImageError('PNG・JPEG・WebP形式の画像のみアップロードできます');
  }
  if (file.size > MAX_BYTES) {
    throw new UserCharacterImageError('画像サイズは2MB以内にしてください');
  }

  const dataUrl = await readAsDataUrl(file);
  const img = await loadImageElement(dataUrl);
  const longSide = Math.max(img.naturalWidth, img.naturalHeight) || 1;
  const fitScale = Math.min(1, MAX_DIMENSION / longSide);
  const w = Math.max(1, Math.round(img.naturalWidth * fitScale));
  const h = Math.max(1, Math.round(img.naturalHeight * fitScale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new UserCharacterImageError('画像の縮小処理に失敗しました');
  ctx.drawImage(img, 0, 0, w, h);

  uploadSeq += 1;
  const id = `user-upload-${Date.now()}-${uploadSeq}`;
  const entry: CharacterManifestEntry = {
    id,
    name: file.name || 'アップロード画像',
    // 手続き生成にフォールバックさせないため、呼び出し側がsprites.tsの
    // registerUploadedCharacterImage(id, image)でこのcanvasを直接登録する
    sheet: null,
    frameW: w,
    frameH: h,
    frames: 1,
    anchor: { x: w / 2, y: h - 2 },
    scale: DISPLAY_SCALE,
    type: 'static',
    // round: 組み込みキャラ（Kenney Cube Pets等）は全て「左向き素材+baseFacing:-1」の流儀
    // （characterManifest.tsのbaseFacing JSDoc参照）。アップロード画像もこの流儀に合わせて
    // 既定を-1にする（右向き素材の場合はcharPicker.tsの反転トグルで1に切り替えられる）。
    baseFacing: -1,
    themeColor: '#FFB74D',
    isUploaded: true,
  };
  return { entry, image: canvas };
}
