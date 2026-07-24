// GIF書き出し全体制御（DESIGN.md §6.2 / §10.2）。
// 書き出しダイアログUI（src/ui/exportDialog.ts）とwindow.__dr.exportGifの両方が、
// main.tsが現在の状態（edgePaths/timeline/character等）を注入したこの関数を
// 同一実装として叩く（「プレビューで見たものがそのままGIFになる」構造の生命線）。
//
// パイプライン（DESIGN.md §10.2）:
//   1. 背景ラスタライズ（1回だけ・taint自己検査＋二段フォールバック。rasterizeSvg.ts）
//   2. 共通パレット1回計算（背景＋等間隔5フレームの合成ピクセルからquantize）
//   3. フレーム合成ループ（sceneAt(t)→背景copy+overlay描画→ImageData→Worker(gifenc)）
//      10フレームごとにawait requestAnimationFrameでUIスレッドに制御を返す
//   4. 進捗2相（合成0-80%／エンコード80-100%）＋キャンセル（Worker terminate＋ループ中断）
//   5. 完了→Blob→自動ダウンロード（{元ファイル名}_runner.gif）
//
// 実装上の注記（設計からの意図的な逸脱）: §10.2の記述は「②フレーム合成ループ」→
// 「③エンコード(Worker)」を完全に2段の別パスとして描いているが、300フレーム分の
// フルサイズImageDataを合成完了までメインスレッドに保持すると
// （800×510×4byte×300 ≈ 466MB）メモリ上のリスクが大きいため、本実装は
// 1フレームごとに「合成→即Worker転送(transferable)→await ack」を繰り返す
// インターリーブ方式にした。進捗表示は引き続き0-80%(合成)/80-100%(エンコード確定)の
// 2相UIを維持しつつ、メモリ使用量を1フレーム分に抑える。

import type { EdgePath, Timeline } from '../core/types.ts';
import { sceneAt } from '../core/scene.ts';
import { OverlayRenderer, type LaneRenderItem, type OverlayCharacter } from '../render/OverlayRenderer.ts';
import { rasterizeBackground } from './rasterizeSvg.ts';
import { GifSink } from './GifSink.ts';
import {
  DEFAULT_GIF_FPS,
  DEFAULT_GIF_WIDTH,
  GIF_MAX_DURATION_SEC,
  GIF_PALETTE_MAX_COLORS,
  GIF_PALETTE_SAMPLE_COUNT,
  computeAutoFit,
  computeExportHeight,
  computeFrameCount,
  computeFrameDelayMs,
  computeSampleFrameIndices,
  frameSceneTime,
  type AutoFitResult,
  type GifFps,
  type GifWidth,
} from './gifPlan.ts';

const YIELD_EVERY_N_FRAMES = 10;

export type ExportPhase = 'compose' | 'encode' | 'done';

export interface ExportProgress {
  phase: ExportPhase;
  /** 0..1（DESIGN.md §10.2④の2相進捗を合成した全体進捗） */
  fraction: number;
}

/** UI/E2Eから指定可能なオプション（window.__dr.exportGifの引数と同じ形） */
export interface ExportGifCallOptions {
  width?: GifWidth;
  fps?: GifFps;
  /** 30秒上限超過時、自動速度フィット提案を承諾したか */
  autoFitAccepted?: boolean;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
  /** 既定true。falseなら自動ダウンロードを行わない（テスト用途） */
  triggerDownload?: boolean;
  /**
   * ラベル吹き出し（Scene.balloons）を書き出すか（round: ヘッダのチェックボックスと連動）。
   * 省略時はtrue扱い（既定ON）。main.tsが常にプレビューと同じ値を注入する。
   */
  showBalloons?: boolean;
}

/**
 * 1レーン分のGIF書き出し材料（round3 機能5→round4でactorCountを追加→round5でtimeline→timelines[]化）。
 */
export interface ExportGifLane {
  /** round5: レーン内トラック群（同時分岐で2本以上になる。通常は1本）。プレビューと同じ配列をmain.tsが注入する */
  timelines: readonly Timeline[];
  character: OverlayCharacter | null;
  seed: number;
  isPrimary: boolean;
  /**
   * レーン別トラフィック数（round4。LaneDef.actorCount）。プレビューと同じ値を
   * main.tsが注入する。sceneAtにそのまま渡すだけで合成フレーム・パレットサンプリング
   * 双方に自動追従する（レーン速度はtimelineへ焼き込み済みのためここでは扱わない）。
   */
  actorCount: number;
  /**
   * timelines[k]に対応するactor位相オフセット列（round7: 交互ノードのラウンドロビン分割）。
   * プレビュー（LaneRuntime.trackActorOffsets）と同じ配列をmain.tsが注入する。省略時（旧E2E
   * スクリプト互換）は全トラックが従来経路（actorCountからの等間隔計算）にフォールバックする。
   */
  trackActorOffsets?: readonly (readonly number[] | null)[];
}

/** main.tsが注入する、現在ロード中の図面に依存するランタイム値 */
export interface ExportGifRuntimeDeps {
  /** レーンごとのTimeline/キャラ/シード/トラフィック数（round3: 単数timeline/character/seedを置き換え） */
  lanes: readonly ExportGifLane[];
  edgePaths: readonly EdgePath[];
  /** 元のdrawio XML文字列（背景ラスタライズ用の再描画に使う） */
  xmlText: string;
  /** 図面のアスペクト比(width/height)。呼び出し側がgraph.getGraphBounds()等から算出する */
  aspectRatio: number;
  /** ダウンロードファイル名のベース（拡張子なし）。'{fileNameBase}_runner.gif' として使う */
  fileNameBase: string;
}

export type ExportGifOptions = ExportGifCallOptions & ExportGifRuntimeDeps;

/** 30秒上限超過時、autoFitAcceptedが未承諾のまま呼ばれたことを示すエラー */
export class AutoFitRequiredError extends Error {
  readonly autoFit: AutoFitResult;
  constructor(autoFit: AutoFitResult) {
    super(
      `1周の尺(${autoFit.originalDurationSec.toFixed(1)}秒)が上限(${GIF_MAX_DURATION_SEC}秒)を` +
        `超えています。再生速度を${autoFit.multiplier.toFixed(2)}倍に上げて` +
        `${autoFit.fittedDurationSec}秒に収めることを提案します。`,
    );
    this.name = 'AutoFitRequiredError';
    this.autoFit = autoFit;
  }
}

function makeCancelError(): Error {
  const err = new Error('GIF書き出しがキャンセルされました');
  err.name = 'GifExportCancelledError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw makeCancelError();
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Blob→自動ダウンロード（DESIGN.md §10.2⑤: 'architecture_runner.gif'のように命名） */
function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // click()直後の同期revokeは一部ブラウザでダウンロード自体を妨げることがあるため少し遅らせる
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * GIF書き出しパイプライン全体（DESIGN.md §10.2）。書き出しダイアログUIと
 * window.__dr.exportGifの両方から同一実装として呼ばれる。戻り値はBlob。
 */
export async function exportGif(opts: ExportGifOptions): Promise<Blob> {
  const width = opts.width ?? DEFAULT_GIF_WIDTH;
  const fps = opts.fps ?? DEFAULT_GIF_FPS;
  const signal = opts.signal;
  const shouldDownload = opts.triggerDownload ?? true;

  // round3: 尺は「最長レーンのtotalDuration」基準（round3計画§2「レーン合成」参照）。
  // round5: レーン内トラック群（同時分岐）も含めて最長を取る。
  const maxDuration = opts.lanes.reduce(
    (max, lane) => lane.timelines.reduce((m, tl) => Math.max(m, tl.totalDuration), max),
    0,
  );
  const autoFit = computeAutoFit(maxDuration);
  if (autoFit.needsFit && !opts.autoFitAccepted) {
    throw new AutoFitRequiredError(autoFit);
  }
  const speedMultiplier = autoFit.needsFit ? autoFit.multiplier : 1;
  const exportDurationSec = autoFit.needsFit
    ? autoFit.fittedDurationSec
    : autoFit.originalDurationSec;

  throwIfAborted(signal);
  opts.onProgress?.({ phase: 'compose', fraction: 0 });

  const height = computeExportHeight(width, opts.aspectRatio);
  const frameCount = computeFrameCount(exportDurationSec, fps);
  const delayMs = computeFrameDelayMs(fps);

  // --- 1. 背景ラスタライズ（1回だけ・taint自己検査＋二段フォールバック） ---
  const { canvas: backgroundCanvas, scale, translate } = await rasterizeBackground(
    opts.xmlText,
    width,
    height,
  );
  throwIfAborted(signal);
  const exportTransform = { scale, translate };

  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = width;
  overlayCanvas.height = height;
  const overlayRenderer = new OverlayRenderer(overlayCanvas);
  overlayRenderer.resize(width, height);

  const compositeCanvas = document.createElement('canvas');
  compositeCanvas.width = width;
  compositeCanvas.height = height;
  const compositeCtx = compositeCanvas.getContext('2d');
  if (!compositeCtx) throw new Error('2D描画コンテキストを取得できませんでした');

  const backgroundCtx = backgroundCanvas.getContext('2d');
  if (!backgroundCtx) throw new Error('2D描画コンテキストを取得できませんでした');

  /**
   * 背景copy + overlay描画（同一transform）→ 合成ImageData（DESIGN.md §7要点）。
   * round3: 全レーン分のSceneを同一tScene基準で計算し、LaneRenderItem[]として
   * OverlayRenderer.drawへ渡す（レーンごとに独立ループするsceneAtのwrapTimeは無変更）。
   */
  const composeFrame = (tScene: number): ImageData => {
    const items: LaneRenderItem[] = opts.lanes.map((lane) => ({
      scenes: lane.timelines.map((tl, k) =>
        sceneAt(tScene, tl, lane.seed, lane.actorCount, lane.trackActorOffsets?.[k] ?? undefined),
      ),
      character: lane.character,
      isPrimary: lane.isPrimary,
    }));
    overlayRenderer.draw(items, exportTransform, {
      edgePaths: opts.edgePaths,
      time: tScene,
      showBalloons: opts.showBalloons ?? true,
    });
    compositeCtx.clearRect(0, 0, width, height);
    compositeCtx.drawImage(backgroundCanvas, 0, 0);
    compositeCtx.drawImage(overlayCanvas, 0, 0);
    return compositeCtx.getImageData(0, 0, width, height);
  };

  const sink = new GifSink();
  const onAbort = () => sink.cancel();
  signal?.addEventListener('abort', onAbort);

  try {
    sink.begin(width, height, fps);
    throwIfAborted(signal);

    // --- 2. 共通パレット1回計算: 背景＋等間隔5フレームの合成ピクセルからquantize ---
    const backgroundRgba = backgroundCtx.getImageData(0, 0, width, height).data;
    const sampleIndices = computeSampleFrameIndices(frameCount, GIF_PALETTE_SAMPLE_COUNT);
    const paletteSamples: Uint8ClampedArray[] = [backgroundRgba];
    for (const idx of sampleIndices) {
      const tScene = frameSceneTime(idx, fps, speedMultiplier);
      paletteSamples.push(composeFrame(tScene).data);
    }
    await sink.preparePalette(paletteSamples, GIF_PALETTE_MAX_COLORS);
    throwIfAborted(signal);

    // --- 3. フレーム合成ループ（0-80%）。10フレームごとにawait rAFでUIスレッドへ制御を返す ---
    for (let i = 0; i < frameCount; i++) {
      throwIfAborted(signal);
      const tScene = frameSceneTime(i, fps, speedMultiplier);
      const imageData = composeFrame(tScene);
      await sink.addFrame(imageData, delayMs);

      opts.onProgress?.({ phase: 'compose', fraction: ((i + 1) / frameCount) * 0.8 });

      if ((i + 1) % YIELD_EVERY_N_FRAMES === 0) {
        await nextAnimationFrame();
      }
    }

    throwIfAborted(signal);
    opts.onProgress?.({ phase: 'encode', fraction: 0.9 });

    // --- 4. 完了 ---
    const blob = await sink.finish();
    opts.onProgress?.({ phase: 'done', fraction: 1 });

    if (shouldDownload) {
      triggerDownload(blob, `${opts.fileNameBase}_runner.gif`);
    }
    return blob;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    // 成功・失敗・キャンセルいずれの経路でもWorkerを確実に終了させる（多重terminateは安全）
    sink.cancel();
  }
}
