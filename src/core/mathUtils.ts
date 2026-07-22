// 汎用の数値ユーティリティ（DOM非依存の純粋関数）。
// buildTimeline/sceneAtの両方から使う小道具をここに集約する。

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 3x^2 - 2x^3。x<0で0、x>1で1にクランプする古典的なスムーズステップ */
export function smoothstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/** smoothstep(t)の原始関数（t^3 - t^4/2）。0..1で0..0.5。easedEdgeProgressの内部計算用 */
function smoothstepIntegral(x: number): number {
  const t = clamp(x, 0, 1);
  return t ** 3 - t ** 4 / 2;
}

/**
 * 両端smoothstepの速度プロファイルで走行距離の進捗(0..1)を計算する
 * （DESIGN.md §8.2: 「エッジ内は両端smoothstep（出発0.15s加速・到着0.15s減速）」）。
 * 前後 easeDur 秒はイージング、中間は等速。dur が 2*easeDur 未満の場合は
 * easeDur を dur/2 にクランプして退化を防ぐ。progress(0)=0, progress(dur)=1 を厳密に満たす。
 */
export function easedEdgeProgress(localT: number, dur: number, easeDur: number): number {
  if (dur <= 0) return 1;
  const t = clamp(localT, 0, dur);
  const ease = Math.min(easeDur, dur / 2);
  if (ease <= 0) return t / dur;

  const plateau = dur - 2 * ease;
  const easeDist = ease * 0.5; // smoothstepの原始関数は0..1で0..0.5
  const total = easeDist * 2 + plateau;
  if (total <= 0) return t / dur;

  let covered: number;
  if (t <= ease) {
    covered = ease * smoothstepIntegral(t / ease);
  } else if (t <= ease + plateau) {
    covered = easeDist + (t - ease);
  } else {
    const u = (t - ease - plateau) / ease;
    covered = easeDist + plateau + ease * (0.5 - smoothstepIntegral(1 - u));
  }
  return covered / total;
}

/**
 * easeOutBack: 0→(オーバーシュート)→1 のオーバーシュート付きイージング
 * （DESIGN.md §9: ノード到達ぽよんのパンチ演出・完走フィナーレのLoopバッジ登場に使う）。
 * x<0で0、x>1で1にクランプする。overshootは既定1.70158（Robert Penner版の定数）。
 */
export function easeOutBack(x: number, overshoot = 1.70158): number {
  const t = clamp(x, 0, 1);
  const c1 = overshoot;
  const c3 = c1 + 1;
  const p = t - 1;
  return 1 + c3 * p * p * p + c1 * p * p;
}

/**
 * 「1→peak→1」のパンチ風スケールカーブ（DESIGN.md §9: ノードぽよんの
 * 「scale 1→1.18→1のパンチ風ハイライト（easeOutBack 0.35s）」）。
 * u: 進捗(0..1)。前半はeaseOutBackで素早くpeakまで立ち上がり、
 * 後半はsmoothstepで滑らかに1へ戻る。u>=1で1に収束する。
 */
export function punchCurve(u: number, peak: number): number {
  const t = clamp(u, 0, 1);
  if (t >= 1) return 1;
  if (t <= 0.5) return lerp(1, peak, easeOutBack(t / 0.5));
  return lerp(peak, 1, smoothstep((t - 0.5) / 0.5));
}

/**
 * 「0→peak→1」のポップイン風スケールカーブ（DESIGN.md §9: ラベル吹き出しの
 * 「ポップ→追従→フェード」の登場・完走フィナーレの「Loop」バッジ登場に使う）。
 * u: 進捗(0..1)。u>=1で1に収束する。
 */
export function popInCurve(u: number, peak: number): number {
  const t = clamp(u, 0, 1);
  if (t >= 1) return 1;
  if (t <= 0.6) return lerp(0, peak, easeOutBack(t / 0.6));
  return lerp(peak, 1, smoothstep((t - 0.6) / 0.4));
}

/**
 * ジャンプ放物線の縦オフセットとsquash（round3 機能6の交差ジャンプ・DESIGN.md §8.2のhopと共用）。
 * u: 進捗(0..1、クランプ済み前提)。dyは正の値（呼び出し側がy座標から引くことで上に持ち上がる）。
 * squashはhopと同じ「離陸→滞空stretch→着地」を1つの連続関数で近似した値。
 */
export function jumpArc(u: number, height: number): { dy: number; squash: number } {
  const t = clamp(u, 0, 1);
  const dy = 4 * height * t * (1 - t);
  const squash = 0.85 + 0.25 * Math.sin(t * Math.PI);
  return { dy, squash };
}
