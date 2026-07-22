// GIFエンコード用Web Worker本体（DESIGN.md §6.2 / §10.2③）。
// gifencの低レベルAPI（quantize/applyPalette/GIFEncoder）をラップし、
// メインスレッド(GifSink.ts)とpostMessageでやり取りする。
//
// 型について: DOM libとWebWorker libはTypeScriptで同時にlibへ含められない
// （多数の識別子が競合する）ため、tsconfig.jsonのlib(DOM)は変更せず、
// このファイル内だけ`self`をDOM libが既に持つ`Worker`型（postMessage/onmessage/
// terminateの形が一致する）にキャストして使う（プロジェクト内の既存の型戦略と同じく
// アンビエント最小定義で済ませる）。
//
// 共通パレット1回計算（DESIGN.md §10.1/§10.2①）: 背景＋等間隔サンプルフレームの
// 合成ピクセルからquantizeを1回だけ実行し、以後の全フレームでapplyPaletteに使い回す。
// 最初のwriteFrameのみpalette+repeat(ループ回数)を渡し、以降はglobal color tableを
// 再利用する（DESIGN.md §10.1: 「パレット...最大256色」「128色・rgb444」）。

import { GIFEncoder, applyPalette, quantize, type Palette } from 'gifenc';

type PaletteFormat = 'rgb444';

interface BeginMsg {
  type: 'begin';
  width: number;
  height: number;
}
interface ComputePaletteMsg {
  type: 'computePalette';
  samples: ArrayBuffer[];
  maxColors: number;
  format: PaletteFormat;
}
interface FrameMsg {
  type: 'frame';
  buffer: ArrayBuffer;
  delay: number;
  first: boolean;
  repeat: number;
}
interface FinishMsg {
  type: 'finish';
}
type InMsg = BeginMsg | ComputePaletteMsg | FrameMsg | FinishMsg;

const ctx = self as unknown as Worker;

let encoder: ReturnType<typeof GIFEncoder> | null = null;
let width = 0;
let height = 0;
let palette: Palette | null = null;

function postError(err: unknown): void {
  ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
}

ctx.onmessage = (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'begin': {
        width = msg.width;
        height = msg.height;
        encoder = GIFEncoder();
        break;
      }

      case 'computePalette': {
        let total = 0;
        for (const buf of msg.samples) total += buf.byteLength;
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const buf of msg.samples) {
          combined.set(new Uint8Array(buf), offset);
          offset += buf.byteLength;
        }
        palette = quantize(combined, msg.maxColors, { format: msg.format });
        ctx.postMessage({ type: 'paletteReady' });
        break;
      }

      case 'frame': {
        if (!encoder) throw new Error('begin未実行のままframeを受信しました');
        if (!palette) throw new Error('パレット未計算のままframeを受信しました');
        const rgba = new Uint8Array(msg.buffer);
        const index = applyPalette(rgba, palette, 'rgb444');
        encoder.writeFrame(index, width, height, {
          delay: msg.delay,
          ...(msg.first ? { palette, repeat: msg.repeat } : {}),
        });
        ctx.postMessage({ type: 'frameAck' });
        break;
      }

      case 'finish': {
        if (!encoder) throw new Error('begin未実行のままfinishを受信しました');
        encoder.finish();
        const bytes = encoder.bytes();
        ctx.postMessage({ type: 'done', bytes }, [bytes.buffer]);
        break;
      }
    }
  } catch (err) {
    postError(err);
  }
};

export {};
