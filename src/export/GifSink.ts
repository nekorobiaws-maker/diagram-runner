// gifenc実装のFrameSink（DESIGN.md §6.2 / §10.2③）。
// エンコード本体はgif.worker.ts（Web Worker）に隠蔽し、メインスレッドとは
// postMessage(transferable)でやり取りする。gifencに問題が出た場合はgif.js実装に
// 差し替える想定だが、その際もこのクラスの公開契約（FrameSink＋preparePalette）だけ
// 保てば呼び出し側（exportGif.ts）は無変更で済む。
//
// メッセージはメインスレッド→Workerともに単一のWorkerスレッドが順序通り処理するため
// （postMessageはFIFO）、送信した順に応答が返ってくることが保証される。よって
// 「保留中のリクエスト1件ずつをFIFOキューで待つ」実装で、逐次呼び出しはもちろん
// 将来のパイプライン化（複数フレームを待たずに送る）にも安全に対応できる。

import type { FrameSink } from './FrameSink.ts';

type WorkerOutMsg =
  | { type: 'paletteReady' }
  | { type: 'frameAck' }
  | { type: 'done'; bytes: Uint8Array }
  | { type: 'error'; message: string };

function makeCancelError(): Error {
  const err = new Error('GIF書き出しがキャンセルされました');
  err.name = 'GifExportCancelledError';
  return err;
}

interface QueueEntry {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export class GifSink implements FrameSink {
  private readonly worker: Worker;
  private frameIndex = 0;
  private readonly queue: QueueEntry[] = [];
  private cancelled = false;

  constructor() {
    this.worker = new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerOutMsg>) => {
      this.handleMessage(ev.data);
    };
    this.worker.onerror = (ev) => {
      this.rejectAll(new Error(`GIF Workerでエラーが発生しました: ${ev.message}`));
    };
  }

  begin(width: number, height: number, _fps: number): void {
    this.frameIndex = 0;
    this.worker.postMessage({ type: 'begin', width, height });
  }

  /**
   * GIF固有の補助API（FrameSink抽象の外側）: 共通パレットを背景＋サンプルフレームから
   * 1回だけ計算する（DESIGN.md §10.1/§10.2①）。addFrame()より前に必ず呼ぶこと。
   */
  preparePalette(samples: readonly Uint8ClampedArray[], maxColors: number): Promise<void> {
    const buffers = samples.map((s) => new Uint8Array(s).buffer);
    return this.enqueue<void>(() => {
      this.worker.postMessage(
        { type: 'computePalette', samples: buffers, maxColors, format: 'rgb444' },
        buffers,
      );
    });
  }

  addFrame(imageData: ImageData, delayMs: number): Promise<void> {
    const first = this.frameIndex === 0;
    this.frameIndex += 1;
    const buffer = new Uint8Array(imageData.data).buffer;
    return this.enqueue<void>(() => {
      this.worker.postMessage({ type: 'frame', buffer, delay: delayMs, first, repeat: 0 }, [
        buffer,
      ]);
    });
  }

  async finish(): Promise<Blob> {
    try {
      return await this.enqueue<Blob>(() => {
        this.worker.postMessage({ type: 'finish' });
      });
    } finally {
      this.worker.terminate();
    }
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.rejectAll(makeCancelError());
    this.worker.terminate();
  }

  private enqueue<T>(post: () => void): Promise<T> {
    if (this.cancelled) return Promise.reject(makeCancelError());
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ resolve: resolve as (value: unknown) => void, reject });
      post();
    });
  }

  private handleMessage(msg: WorkerOutMsg): void {
    if (msg.type === 'error') {
      this.queue.shift()?.reject(new Error(msg.message));
      return;
    }
    const entry = this.queue.shift();
    if (!entry) return;
    if (msg.type === 'done') {
      // msg.bytesはUint8Array<ArrayBufferLike>（TypedArrayのbuffer型がSharedArrayBufferも
      // 許容する新しいlib定義）だが、BlobPartはArrayBufferのビューのみを受け付けるため、
      // 独立したArrayBuffer上のUint8Arrayへ作り直す（一度きり・数MB程度で軽微なコスト）。
      entry.resolve(new Blob([new Uint8Array(msg.bytes)], { type: 'image/gif' }));
    } else {
      entry.resolve(undefined);
    }
  }

  private rejectAll(err: Error): void {
    const pending = this.queue.splice(0);
    for (const entry of pending) entry.reject(err);
  }
}
