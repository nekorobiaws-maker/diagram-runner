// public/characters/manifest.json のロード（DESIGN.md §6.2 / §9）。
// {id,name,sheet,frameW,frameH,frames,anchor,scale,type} 形式。
// sheet:null は「ユーザーアップロード画像専用」の状態を意味する
// （round14: M2〜round10にあった手続き生成キャラ（sheet:null＋canvasプリミティブ描画）は
//  全廃止し、プリセットは必ずsheet指定PNGを持つ構成に統一した。procedural/'sprite'型の
//  歩行アニメーション用途は現状使っていないが、将来的な歩行スプライト追加に備え
//  type自体は'sprite'|'static'のまま残している。round16で一時的に"procedural:<shapeId>"
//  というcanvas手続き生成の特殊sheet値を追加したが、round17でユーザー指示により図形キャラ
//  5体ごと撤去し、この方式自体も廃止した。プリセットは常にsheet指定PNGの構成に戻っている）。

export interface CharacterManifestEntry {
  id: string;
  name: string;
  /**
   * manifest.json上は"/characters/xxx.png"のようなサイトルート絶対パスで記述されているが、
   * loadCharacterManifest()がimport.meta.env.BASE_URLを前置した実URLへ変換してから返すため、
   * このプロパティを直接img.src等に渡す消費側（sprites.ts）は変換後の値を受け取る。
   * nullの場合はユーザーアップロード画像（登録済みcanvas）を使う。
   */
  sheet: string | null;
  frameW: number;
  frameH: number;
  frames: number;
  /** フレーム内の足元アンカー(px)。この点がScene.actorの(x,y)に一致するように描画する */
  anchor: { x: number; y: number };
  scale: number;
  type: 'sprite' | 'static';
  /**
   * スプライト素材の素の向き（M4拡張。DESIGN.md §8.4のfacing:1|-1との整合用）。
   * 1=素材は右向きに描かれている（既定。省略時もこの扱い） / -1=素材は左向きに描かれている
   * （例: Kenney Cube Petsの静止画は左向き素材。public/characters/README_assets.md参照）。
   * 描画時のscaleXは `facing * (baseFacing ?? 1)` で求める（type:'sprite'/'static'共通の
   * 計算式。round14で静止画キャラにも常時この反転が効いていることを確認・明文化した）。
   */
  baseFacing?: 1 | -1;
  /**
   * パーティクルトレイルの配色（M4拡張。DESIGN.md §9: 「色はキャラごとのテーマ色」）。
   * 省略時はDEFAULT_TRAIL_COLOR（core/constants.ts）を使う。
   */
  themeColor?: string;
  /**
   * ピクセルアート素材か（round17: Kenney「Pixel Platformer」24pxタイル追加時に新設）。
   * trueの間、描画直前に`ctx.imageSmoothingEnabled = false`を適用し、拡大描画時のぼやけ
   * （バイリニア補間によるにじみ）を防ぐ（nearest-neighbor描画）。省略時はfalse相当
   * （Cube Pets等、写実的な既存素材の見た目には一切影響しない。sprites.ts drawActor /
   * ui/charTile.ts renderCharThumbnailの2箇所が参照する）。
   */
  pixelArt?: boolean;
  /**
   * 進行方向への傾き(tilt)演出を無効化するか（round18 ユーザーフィードバック対応）。
   * trueの間、sprites.ts drawActorの`tilt`計算（facing方向へ8度回転）をスキップし、
   * 左右反転(facing)のみで向きを表現する。省略時はfalse相当（type:'static'の全キャラで
   * 従来どおりtiltが掛かる。Cube Pets等の既存キャラの見た目には一切影響しない）。
   */
  noTilt?: boolean;
  /**
   * sin波ボビング（上下にふわふわ弾む演出）を無効化するか（round18 ユーザーフィードバック対応）。
   * trueの間、sprites.ts drawActorの`bobY`計算をスキップし、キャラが線の上を
   * 純粋にスライドするだけの見た目にする。省略時はfalse相当（既存キャラの見た目には
   * 一切影響しない）。背景タイル系キャラ（pixel-bg-*）向けにnoTiltと合わせて使う想定。
   */
  noBob?: boolean;
  /**
   * パーティクルトレイル（進行方向に残る残像。DESIGN.md §9 / effects.ts drawTrail）を
   * 無効化するか（round19 ユーザーフィードバック対応）。trueの間、
   * OverlayRenderer.drawがそのキャラのdrawTrail呼び出しをスキップし、線の上を
   * 軌跡なしで移動するだけの見た目にする。省略時はfalse相当（既存キャラの見た目には
   * 一切影響しない）。背景タイル系キャラ（pixel-bg-*）向けにnoTilt/noBobと合わせて使う想定
   * （trail自体の生成はsrc/core/scene.tsのcomputeTrailがキャラ非依存で行うため、
   * このフラグは描画側（OverlayRenderer）でのみ判定する）。
   */
  noTrail?: boolean;
  /**
   * ユーザーが＋ボタンからアップロードしたキャラか（round: アップロードキャラの向き修正）。
   * trueの間、ui/charPicker.tsがタイルに左右反転トグルボタンを表示する（プリセットキャラには
   * 表示しない）。adapters/userCharacterImage.tsのbuildUserCharacterEntryのみがtrueを立てる。
   */
  isUploaded?: boolean;
}

/**
 * manifest.json内のsheetは"/characters/xxx.png"のようなサイトルート絶対パスで記述されている。
 * GitHub Pagesのプロジェクトページ配信(/moveing_drawio/配下)では先頭スラッシュのままだと
 * https://<user>.github.io/characters/xxx.png に解決されて404になるため、ここで一括して
 * import.meta.env.BASE_URL（vite.config.tsのbaseに連動、末尾スラッシュ込み）を前置する。
 * loadCharacterImage（sprites.ts）はこの変換後のsheetをそのままimg.srcへ渡すだけの単純な
 * 経路なので、変換はここ1箇所（読み込み側）に閉じ込めておけば全消費側に効く。
 */
function withBaseUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;
}

export async function loadCharacterManifest(
  // GitHub Pagesのプロジェクトページ配信(/moveing_drawio/配下)でも壊れないよう、
  // vite.config.tsのbaseに連動するimport.meta.env.BASE_URL（末尾スラッシュ込み）を使う。
  url = `${import.meta.env.BASE_URL}characters/manifest.json`,
): Promise<CharacterManifestEntry[]> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`キャラクターmanifestの取得に失敗しました (HTTP ${res.status})`);
  }
  const data = (await res.json()) as CharacterManifestEntry[];
  if (!Array.isArray(data)) {
    throw new Error('キャラクターmanifestの形式が不正です（配列ではありません）');
  }
  return data.map((entry) => ({
    ...entry,
    sheet: entry.sheet == null ? entry.sheet : withBaseUrl(entry.sheet),
  }));
}
