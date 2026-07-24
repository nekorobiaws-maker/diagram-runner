// GIF書き出しの純粋な数値計算（DOM非依存。DESIGN.md §10.1）。
// exportGif.ts / ui/exportDialog.ts の両方から使う「真実源」をここに集約する。
// DOM非依存のためVitestで直接ユニットテスト可能（core層と同じ規律）。

/** GIFの尺の上限（秒。DESIGN.md §10.1） */
export const GIF_MAX_DURATION_SEC = 30;

export const GIF_WIDTH_OPTIONS = [480, 800, 1280] as const;
export type GifWidth = (typeof GIF_WIDTH_OPTIONS)[number];

/**
 * 33.3fps（=100/3）ぴったりのIEEE754倍精度リテラル。`100 / 3` を実行時に割り算した結果と
 * ビット単位で完全一致する値であることをtests/export/gifPlan.test.tsで固定している。
 * 除算式（`100 / 3`）をそのまま`as const`配列の要素にすると、TypeScriptの型推論では
 * 数値リテラル型に絞り込まれず`GifFps`がただの`number`に広がってしまうため、
 * 数値リテラルとして直接書く（コメントで由来を明記する）。
 * 1000ms/この値=30ms（10ms単位の1コマとして正確。GIF_FPS_OPTIONSのJSDoc参照）。
 */
const GIF_FPS_33_3 = 33.333333333333336;

/**
 * fpsプリセット。昇順（33.3fps=100/3、フレーム間隔30msは末尾=UI上の一番右）。
 * GIFのdelayは10ms単位（1/100秒）のため、5/10/20/33.3fpsは全て10ms単位に整合する値
 * （200/100/50/30ms）になる（DESIGN.md §10.1: 「12fpsは不採用」の理由と対）。
 */
export const GIF_FPS_OPTIONS = [5, 10, 20, GIF_FPS_33_3] as const;
export type GifFps = (typeof GIF_FPS_OPTIONS)[number];

export const DEFAULT_GIF_WIDTH: GifWidth = 800;
export const DEFAULT_GIF_FPS: GifFps = 10;
/** 33.3fps選択時、UIがファイルサイズ増の注記を出す判定に使う（gifPlan.tsを真実源にする） */
export const GIF_FPS_HIGH: GifFps = GIF_FPS_33_3;

/** パレット共通化のquantize設定（DESIGN.md §10.1: 「128色・rgb444・ディザなし」） */
export const GIF_PALETTE_MAX_COLORS = 128;
export const GIF_PALETTE_FORMAT = 'rgb444';
/** 共通パレット計算に使う等間隔サンプルフレーム数（背景とは別に。DESIGN.md §10.2①） */
export const GIF_PALETTE_SAMPLE_COUNT = 5;

export interface AutoFitResult {
  /** 30秒上限を超えており、自動フィット（速度アップ）が必要か */
  needsFit: boolean;
  /** 適用すべき速度倍率（needsFit=falseなら1固定） */
  multiplier: number;
  /** フィット後の書き出し尺(秒)。needsFit=falseならoriginalDurationSecと同じ */
  fittedDurationSec: number;
  /** 元の1周の尺(秒。速度1x基準) */
  originalDurationSec: number;
}

/**
 * 自動速度フィット提案（DESIGN.md §10.1/§11）。
 * 「totalDuration/speed > 30秒なら『再生速度を上げて30秒に収める』自動フィットを提案する」。
 * 提案する倍率は、ちょうど上限に収まる値（totalDuration / capSec）。
 * サンプル（1周約45秒）では既定サンプルでも必ず発動する正常系として設計する（DESIGN.md §10.1）。
 */
export function computeAutoFit(
  totalDurationSec: number,
  capSec: number = GIF_MAX_DURATION_SEC,
): AutoFitResult {
  if (totalDurationSec <= 0 || totalDurationSec <= capSec) {
    return {
      needsFit: false,
      multiplier: 1,
      fittedDurationSec: totalDurationSec,
      originalDurationSec: totalDurationSec,
    };
  }
  return {
    needsFit: true,
    multiplier: totalDurationSec / capSec,
    fittedDurationSec: capSec,
    originalDurationSec: totalDurationSec,
  };
}

/**
 * 書き出し高さをアスペクト比から偶数丸めで算出する（DESIGN.md §10.1:
 * 「高さはアスペクト比から偶数丸め。サンプルは約800×510」）。
 * aspectRatio は width/height（0以下や非有限値なら安全側でwidthをそのまま返す）。
 */
export function computeExportHeight(width: number, aspectRatio: number): number {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return width;
  const raw = width / aspectRatio;
  const rounded = Math.round(raw / 2) * 2;
  return Math.max(2, rounded);
}

/**
 * fpsからGIFのフレームdelay(ms)を求める。
 * GIFのdelayは10ms単位のため、5/10/20/33.3fpsは全て10ms単位に整合する値
 * （200/100/50/30ms）になる（DESIGN.md §10.1: 「12fpsは不採用」の理由と対）。
 * 33.3fps（=100/3。GIF_FPS_33_3）はMath.round(1000/(100/3))が誤差なくちょうど30を
 * 返すことをtests/export/gifPlan.test.tsで固定済み。
 */
export function computeFrameDelayMs(fps: GifFps): number {
  return Math.round(1000 / fps);
}

/**
 * fpsの表示用ラベル（例: 10→'10fps'、33.333...→'33.3fps'）。
 * 整数fpsはそのまま、非整数（33.3fps）は小数第1位までに丸めて表示する。
 */
export function formatGifFpsLabel(fps: GifFps): string {
  return Number.isInteger(fps) ? `${fps}fps` : `${fps.toFixed(1)}fps`;
}

/** 書き出し尺(秒)とfpsから総フレーム数を求める（1周ぴったり。最低1フレーム） */
export function computeFrameCount(durationSec: number, fps: GifFps): number {
  return Math.max(1, Math.round(durationSec * fps));
}

/**
 * 書き出しフレームindexに対応する「タイムライン上の再生時刻」を返す。
 * speedMultiplier(>1)は自動フィット適用時の速度アップに対応する再サンプリングを表し、
 * 決定的計算のため速度倍率換算のタイムライン再サンプリングだけで完結する（DESIGN.md §10.1）。
 */
export function frameSceneTime(frameIndex: number, fps: GifFps, speedMultiplier: number): number {
  return (frameIndex / fps) * speedMultiplier;
}

/**
 * frameCount本のフレームから、共通パレット計算用に均等にsampleCount個のindexを選ぶ
 * （DESIGN.md §10.2①: 「背景＋等間隔サンプル5フレームの合成ピクセルからquantize」）。
 * 重複は除去する（frameCountがsampleCount未満の場合等に発生し得る）。
 */
export function computeSampleFrameIndices(frameCount: number, sampleCount: number): number[] {
  if (frameCount <= 0 || sampleCount <= 0) return [];
  const n = Math.min(sampleCount, frameCount);
  if (n === 1) return [0];

  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    indices.push(Math.round((i * (frameCount - 1)) / (n - 1)));
  }
  return Array.from(new Set(indices));
}
