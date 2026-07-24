// round5: IdleSegment（トラック等長化のための待機区間。padTimeline生成）のsceneAtテスト。
// 演出ゼロの純粋な静止区間であることと、既存の「終了アクション『待機』(ActionSegment)」とは
// 型レベルで別物であることを固定する（このテストではEdgeEndAction'wait'は一切使わない）。

import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/buildTimeline.ts';
import { padTimeline } from '../../src/core/lanes.ts';
import { sceneAt } from '../../src/core/scene.ts';
import type { EdgePath } from '../../src/core/types.ts';

const SEED = 777;

function makeEdge(id: string, sourceId: string | null, targetId: string | null, points: { x: number; y: number }[]): EdgePath {
  const length = points.reduce(
    (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y)),
    0,
  );
  return { id, label: '', points, length, sourceId, targetId, reversed: false };
}

describe('padTimeline', () => {
  const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const base = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] });

  it('target<=totalDurationならno-op', () => {
    expect(padTimeline(base, base.totalDuration)).toBe(base);
    expect(padTimeline(base, base.totalDuration - 1)).toBe(base);
  });

  it('末尾にIdleSegmentが1本追加され、totalDurationがtargetへ伸びる', () => {
    const target = base.totalDuration + 2.0;
    const padded = padTimeline(base, target);
    expect(padded.totalDuration).toBeCloseTo(target, 9);
    expect(padded.segments).toHaveLength(base.segments.length + 1);
    const last = padded.segments[padded.segments.length - 1]!;
    expect(last.kind).toBe('idle');
    expect(last.t0).toBeCloseTo(base.totalDuration, 9);
    expect(last.t1).toBeCloseTo(target, 9);
  });

  it('IdleSegment.atはfinale静止位置と同一点（エッジ終端座標）になる', () => {
    const target = base.totalDuration + 1.0;
    const padded = padTimeline(base, target);
    const idleSeg = padded.segments[padded.segments.length - 1]!;
    expect(idleSeg.kind).toBe('idle');
    if (idleSeg.kind === 'idle') {
      expect(idleSeg.at).toEqual({ x: 100, y: 0 });
    }
  });
});

describe('sceneAt: idle区間（round5）', () => {
  const eAB = makeEdge('eAB', 'A', 'B', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const base = buildTimeline([eAB], { version: 1, edgeOrder: ['eAB'] });
  const padded = padTimeline(base, base.totalDuration + 2.0);
  const idleSeg = padded.segments.find((s) => s.kind === 'idle')!;

  it('位置がidle.atに固定され、airborne=false・squash=1', () => {
    const mid = sceneAt(idleSeg.t0 + 1.0, padded, SEED);
    expect(mid.actor.x).toBeCloseTo(100, 5);
    expect(mid.actor.y).toBeCloseTo(0, 5);
    expect(mid.actor.airborne).toBe(false);
    expect(mid.actor.squash).toBe(1);
  });

  it('stationary=true（×N重なりバッジのクラスタリング対象になる）', () => {
    const mid = sceneAt(idleSeg.t0 + 1.0, padded, SEED);
    expect(mid.actor.stationary).toBe(true);
  });

  it('演出ゼロ: effect=null・endEffects=[]（waitアクションと違い一切の演出を出さない）', () => {
    const mid = sceneAt(idleSeg.t0 + 1.0, padded, SEED);
    expect(mid.actor.effect).toBeNull();
    expect(mid.endEffects).toEqual([]);
  });

  it('facingは直前セグメント（走行方向）から継承される', () => {
    const mid = sceneAt(idleSeg.t0 + 1.0, padded, SEED);
    // A(0,0)→B(100,0)は右向き走行なのでfacing=1が継承される
    expect(mid.actor.facing).toBe(1);
  });

  it('spriteFrameはidle区間内で不変（走行距離が進まないため）', () => {
    const early = sceneAt(idleSeg.t0 + 0.1, padded, SEED);
    const late = sceneAt(idleSeg.t1 - 0.1, padded, SEED);
    expect(late.actor.spriteFrame).toBe(early.actor.spriteFrame);
  });

  it('決定的である（同一(t,seed)で2回呼んでも深い等価）', () => {
    const t = idleSeg.t0 + 0.5;
    const a = sceneAt(t, padded, SEED, 3);
    const b = sceneAt(t, padded, SEED, 3);
    expect(b).toEqual(a);
  });

  it('actorCount>1のオフセット再生がidle跨ぎでも正しく機能する（有限値・決定的）', () => {
    const scene = sceneAt(idleSeg.t0 + 0.5, padded, SEED, 4);
    expect(scene.actors).toHaveLength(4);
    for (const actor of scene.actors) {
      expect(Number.isFinite(actor.x)).toBe(true);
      expect(Number.isFinite(actor.y)).toBe(true);
    }
    // 少なくとも1体はidle区間内（静止位置(100,0)）にいるはず（オフセットで各actorが別位相にいる）
    const atIdlePosition = scene.actors.some(
      (a) => Math.abs(a.x - 100) < 1e-6 && Math.abs(a.y - 0) < 1e-6,
    );
    expect(atIdlePosition).toBe(true);
  });
});
