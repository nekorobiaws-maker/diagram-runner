// フレーム書き出し先の抽象契約（DESIGN.md §6.2 / §10.2 / §13）。
// MVPはgifenc実装（GifSink）のみだが、将来のMp4Sink（WebCodecs+mp4-muxer等）や
// gif.jsへの退避も、このインターフェースの裏側に隠蔽するだけで差し替えられる
// （フレーム生成側＝exportGif.tsの合成ループは無変更のまま）。

export interface FrameSink {
  /** エンコード開始。出力サイズとfpsを通知する */
  begin(width: number, height: number, fps: number): void | Promise<void>;
  /** 1フレーム分のピクセルデータを追加する（delayMsはこのフレームの表示時間） */
  addFrame(imageData: ImageData, delayMs: number): void | Promise<void>;
  /** 全フレーム追加後に呼び、最終的なBlobを得る */
  finish(): Promise<Blob>;
  /**
   * 即時中断（DESIGN.md §10.2④: 「キャンセル=Worker terminate＋ループ中断」）。
   * finish()を待たずに破棄する場合に呼ぶ。以後の呼び出しは全て拒否される。
   */
  cancel(): void;
}
