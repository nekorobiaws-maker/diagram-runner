// mulberry32 シード付き乱数（DESIGN.md §6.2 / §8.1）。決定性の担保。
// パーティクル等の演出は必ずこのモジュール経由の乱数だけを使い、
// Math.random() は core層では一切使用しない。

/** mulberry32: 軽量・高速な32bitシード付き擬似乱数生成器。[0,1)の一様乱数を返す */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 文字列/数値を32bit整数ハッシュに変換する（決定的・FNV-1a） */
export function hashToSeed(value: string | number): number {
  const str = String(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 発生時刻をキーにした決定的シード計算（DESIGN.md §8.1）。
 * spawn時刻を quantizeMs 単位で量子化してからハッシュ化することで、
 * わずかな浮動小数点誤差でシードが変わってしまうのを防ぐ。
 */
export function spawnSeed(baseSeed: number, spawnTime: number, quantizeMs = 8): number {
  const quantized = Math.round((spawnTime * 1000) / quantizeMs);
  return (baseSeed ^ hashToSeed(quantized)) >>> 0;
}
