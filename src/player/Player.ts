// rAFベースの再生制御（DESIGN.md §6.2 / §8.3）。
// performance.now()基準の論理クロック。speed倍率はクロック進行にのみ作用し、
// sceneAt自体は不変（時刻tから決定的に計算されるだけ）。
//
// シークバードラッグ中の運用: ui層がpointerdown時にpause()し、pointermove毎に
// seek(dragT)を呼ぶことで「pause状態でsceneAt(dragT)を都度描画」するスクラブを実現する
// （Player自身はドラッグの有無を知らず、seek()を呼ばれたら即座にonTickで再描画するだけ）。
//
// SPEED_OPTIONS/PlayerSpeedはcore/constants.tsのSPEED_OPTIONS/SpeedOptionをそのまま
// re-exportする（真実源の一元化。レビュー指摘: 二重定義するとPlayerとUI/定数がドリフトしうる）。

import { SPEED_OPTIONS, type SpeedOption } from '../core/constants.ts';

export { SPEED_OPTIONS };
export type PlayerSpeed = SpeedOption;

export interface PlayerOptions {
  totalDuration: number;
  /** play/pause/speed変更/seek等の状態変化のたびに呼ばれる（UI更新用） */
  onChange?: () => void;
}

export class Player {
  private totalDuration: number;
  private playing = false;
  private speed: PlayerSpeed = 1;
  /** 論理時刻(秒)。performance.now()基準クロックの積算値 */
  private t = 0;
  private lastTickMs: number | null = null;
  private rafHandle: number | null = null;
  private readonly onChange?: () => void;
  private onTick?: (t: number) => void;

  constructor(options: PlayerOptions) {
    this.totalDuration = options.totalDuration;
    this.onChange = options.onChange;
  }

  /** 毎tickの描画コールバック(t: 現在の論理時刻)を登録する */
  setOnTick(cb: (t: number) => void): void {
    this.onTick = cb;
  }

  setTotalDuration(duration: number): void {
    this.totalDuration = duration;
    this.t = this.totalDuration > 0 ? this.wrap(this.t) : 0;
  }

  getTotalDuration(): number {
    return this.totalDuration;
  }

  getTime(): number {
    return this.t;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getSpeed(): PlayerSpeed {
    return this.speed;
  }

  setSpeed(speed: PlayerSpeed): void {
    this.speed = speed;
    this.onChange?.();
  }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.lastTickMs = null;
    this.scheduleFrame();
    this.onChange?.();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.cancelFrame();
    this.onChange?.();
  }

  /** シーク/スクラブ。再生中に呼んでも良い（次のtickは新しいtから継続する） */
  seek(t: number): void {
    this.t = this.totalDuration > 0 ? this.wrap(t) : Math.max(0, t);
    this.onTick?.(this.t);
    this.onChange?.();
  }

  destroy(): void {
    this.cancelFrame();
  }

  private wrap(t: number): number {
    return ((t % this.totalDuration) + this.totalDuration) % this.totalDuration;
  }

  private scheduleFrame(): void {
    this.rafHandle = requestAnimationFrame((nowMs) => this.tick(nowMs));
  }

  private cancelFrame(): void {
    if (this.rafHandle != null) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  private tick(nowMs: number): void {
    if (!this.playing) return;
    if (this.lastTickMs == null) this.lastTickMs = nowMs;
    const deltaSec = ((nowMs - this.lastTickMs) / 1000) * this.speed;
    this.lastTickMs = nowMs;

    this.t += deltaSec;
    if (this.totalDuration > 0 && this.t >= this.totalDuration) {
      this.t = this.wrap(this.t); // ループ（totalDurationで折り返し）
    }

    this.onTick?.(this.t);
    this.scheduleFrame();
  }
}
