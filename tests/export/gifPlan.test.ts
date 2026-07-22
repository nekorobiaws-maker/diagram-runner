import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  GIF_MAX_DURATION_SEC,
  computeAutoFit,
  computeExportHeight,
  computeFrameCount,
  computeFrameDelayMs,
  computeSampleFrameIndices,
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

  it('サンプル(architecture.drawio)の実タイムラインで自動フィットが発動する（DESIGN.md §10.1: 正常系）', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const fixture = JSON.parse(
      readFileSync(join(here, '../fixtures/edgePaths.sample.json'), 'utf-8'),
    ) as { edgePaths: EdgePath[] };
    const tourPlan = computeTourPlan(fixture.edgePaths);
    const timeline = buildTimeline(fixture.edgePaths, tourPlan);

    expect(timeline.totalDuration).toBeGreaterThan(GIF_MAX_DURATION_SEC);

    const autoFit = computeAutoFit(timeline.totalDuration);
    expect(autoFit.needsFit).toBe(true);
    expect(autoFit.fittedDurationSec).toBe(30);
    expect(autoFit.multiplier).toBeGreaterThan(1);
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
});

describe('computeFrameCount', () => {
  it('30秒×10fps=300フレーム（DESIGN.md §10.2実負荷想定と一致）', () => {
    expect(computeFrameCount(30, 10)).toBe(300);
  });

  it('最低1フレームを保証する', () => {
    expect(computeFrameCount(0, 10)).toBe(1);
  });
});

describe('frameSceneTime', () => {
  it('速度倍率1なら frameIndex/fps と一致する', () => {
    expect(frameSceneTime(10, 10, 1)).toBeCloseTo(1.0, 10);
  });

  it('速度倍率2ならタイムライン時刻が2倍で進む（決定的な再サンプリング）', () => {
    expect(frameSceneTime(10, 10, 2)).toBeCloseTo(2.0, 10);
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
