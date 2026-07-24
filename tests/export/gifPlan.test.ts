import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  GIF_FPS_HIGH,
  GIF_FPS_OPTIONS,
  GIF_MAX_DURATION_SEC,
  computeAutoFit,
  computeExportHeight,
  computeFrameCount,
  computeFrameDelayMs,
  computeSampleFrameIndices,
  formatGifFpsLabel,
  frameSceneTime,
} from '../../src/export/gifPlan.ts';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { computeTourPlan } from '../../src/core/traversal.ts';
import type { EdgePath } from '../../src/core/types.ts';

describe('computeAutoFit', () => {
  it('上限以下ならフィット不要（倍率1・尺そのまま）', () => {
    const result = computeAutoFit(20);
    expect(result).toEqual({
      needsFit: false,
      multiplier: 1,
      fittedDurationSec: 20,
      originalDurationSec: 20,
    });
  });

  it('ちょうど上限ならフィット不要', () => {
    const result = computeAutoFit(GIF_MAX_DURATION_SEC);
    expect(result.needsFit).toBe(false);
  });

  it('上限超過ならフィット必要（倍率=元尺/上限、フィット後は上限ぴったり）', () => {
    const result = computeAutoFit(45);
    expect(result.needsFit).toBe(true);
    expect(result.multiplier).toBeCloseTo(45 / 30, 10);
    expect(result.fittedDurationSec).toBe(30);
    expect(result.originalDurationSec).toBe(45);
  });

  it('尺0以下は安全側でフィット不要扱い', () => {
    expect(computeAutoFit(0).needsFit).toBe(false);
    expect(computeAutoFit(-5).needsFit).toBe(false);
  });

  it('サンプル(architecture.drawio)の実タイムラインでは、到着後即消え仕様(FINALE_DURATION=0)により1周が30秒未満になり自動フィットは不要になる', () => {
    // round: 旧仕様（終点で1.8秒静止してからループ。FINALE_DURATION=1.8）では、サンプルの1周が
    // 約38秒台後半となりGIF_MAX_DURATION_SEC(30秒)を超えるため「サンプルでも自動フィットが
    // 発動する」ことをDESIGN.md §10.1の正常系として固定していた。「到着後の残留を撤廃する」
    // ユーザー要望によりFINALE_DURATIONを0にした結果、サンプルの1周は約29.4秒まで短縮し、
    // 30秒を下回るようになった（自動フィットの前提自体が変わったため、実態に合わせて反転する）。
    const here = dirname(fileURLToPath(import.meta.url));
    const fixture = JSON.parse(
      readFileSync(join(here, '../fixtures/edgePaths.sample.json'), 'utf-8'),
    ) as { edgePaths: EdgePath[] };
    const tourPlan = computeTourPlan(fixture.edgePaths);
    const timeline = buildTimeline(fixture.edgePaths, tourPlan);

    expect(timeline.totalDuration).toBeLessThanOrEqual(GIF_MAX_DURATION_SEC);

    const autoFit = computeAutoFit(timeline.totalDuration);
    expect(autoFit.needsFit).toBe(false);
    expect(autoFit.fittedDurationSec).toBe(timeline.totalDuration);
    expect(autoFit.multiplier).toBe(1);
  });
});

describe('computeExportHeight', () => {
  it('偶数のまま丸められるケース', () => {
    expect(computeExportHeight(800, 2)).toBe(400);
  });

  it('端数は偶数に丸める', () => {
    // 800/(800/501) = 501(奇数) -> 502に丸められる
    expect(computeExportHeight(800, 800 / 501)).toBe(502);
  });

  it('サンプルの実測アスペクト比(約1000x630)で約800x504相当になる', () => {
    const height = computeExportHeight(800, 1000 / 630);
    expect(height).toBe(504);
  });

  it('不正なアスペクト比(0以下やNaN)は安全側でwidthをそのまま返す', () => {
    expect(computeExportHeight(800, 0)).toBe(800);
    expect(computeExportHeight(800, -1)).toBe(800);
    expect(computeExportHeight(800, Number.NaN)).toBe(800);
  });
});

describe('computeFrameDelayMs', () => {
  it('5/10/20fpsは全て10ms単位に整合する(200/100/50ms)', () => {
    expect(computeFrameDelayMs(5)).toBe(200);
    expect(computeFrameDelayMs(10)).toBe(100);
    expect(computeFrameDelayMs(20)).toBe(50);
  });

  it('33.3fps(=100/3。GIF_FPS_HIGH)はdelay=30msちょうどになる（誤差ゼロ。round）', () => {
    expect(computeFrameDelayMs(GIF_FPS_HIGH)).toBe(30);
    // GIF_FPS_HIGHが実行時の100/3割り算と完全に同じ浮動小数点値であることも固定する
    // （gifPlan.ts側のリテラル値が将来変わった場合に検知するための回帰）
    expect(GIF_FPS_HIGH).toBe(100 / 3);
  });
});

describe('GIF_FPS_OPTIONS', () => {
  it('33.3fpsが末尾（UI上の一番右）にあり、既定は10fpsのまま', () => {
    expect(GIF_FPS_OPTIONS[GIF_FPS_OPTIONS.length - 1]).toBe(GIF_FPS_HIGH);
    expect(GIF_FPS_OPTIONS).toContain(5);
    expect(GIF_FPS_OPTIONS).toContain(10);
    expect(GIF_FPS_OPTIONS).toContain(20);
  });
});

describe('formatGifFpsLabel', () => {
  it('整数fpsはそのまま表示する', () => {
    expect(formatGifFpsLabel(5)).toBe('5fps');
    expect(formatGifFpsLabel(10)).toBe('10fps');
    expect(formatGifFpsLabel(20)).toBe('20fps');
  });

  it('33.3fpsは小数第1位までに丸めて表示する', () => {
    expect(formatGifFpsLabel(GIF_FPS_HIGH)).toBe('33.3fps');
  });
});

describe('computeFrameCount', () => {
  it('30秒×10fps=300フレーム（DESIGN.md §10.2実負荷想定と一致）', () => {
    expect(computeFrameCount(30, 10)).toBe(300);
  });

  it('最低1フレームを保証する', () => {
    expect(computeFrameCount(0, 10)).toBe(1);
  });

  it('30秒×33.3fps(=100/3)は誤差なくちょうど1000フレームになる（round）', () => {
    expect(computeFrameCount(30, GIF_FPS_HIGH)).toBe(1000);
  });

  it('サンプル相当の尺(約29.4秒)×33.3fpsでも丸め誤差で1フレームずれない（round）', () => {
    // 29.4 * (100/3) は数学的にちょうど980。浮動小数点演算でもMath.roundの丸め境界に
    // 乗らないことを固定する（設計指示の「1フレームずれたりしないこと」の回帰）
    expect(computeFrameCount(29.4, GIF_FPS_HIGH)).toBe(980);
  });
});

describe('frameSceneTime', () => {
  it('速度倍率1なら frameIndex/fps と一致する', () => {
    expect(frameSceneTime(10, 10, 1)).toBeCloseTo(1.0, 10);
  });

  it('速度倍率2ならタイムライン時刻が2倍で進む（決定的な再サンプリング）', () => {
    expect(frameSceneTime(10, 10, 2)).toBeCloseTo(2.0, 10);
  });

  it('33.3fpsでもフレーム番号の増加に対して単調増加する（シーン時刻の単調性。round）', () => {
    let prev = -Infinity;
    for (let i = 0; i < 1000; i++) {
      const tScene = frameSceneTime(i, GIF_FPS_HIGH, 1);
      expect(tScene).toBeGreaterThan(prev);
      prev = tScene;
    }
    // 999番目のフレーム(0-indexed。1000フレーム=30秒尺の最終フレーム)はほぼ30秒に一致する
    expect(frameSceneTime(999, GIF_FPS_HIGH, 1)).toBeCloseTo(29.97, 2);
  });
});

describe('computeSampleFrameIndices', () => {
  it('frameCount=300, sampleCount=5で均等な5点になる', () => {
    const indices = computeSampleFrameIndices(300, 5);
    expect(indices).toEqual([0, 75, 150, 224, 299]);
  });

  it('frameCountがsampleCount未満なら重複除去したうえで収まる', () => {
    const indices = computeSampleFrameIndices(2, 5);
    expect(indices.length).toBeLessThanOrEqual(2);
    expect(indices).toContain(0);
    expect(indices).toContain(1);
  });

  it('frameCount=1なら[0]のみ', () => {
    expect(computeSampleFrameIndices(1, 5)).toEqual([0]);
  });
});
