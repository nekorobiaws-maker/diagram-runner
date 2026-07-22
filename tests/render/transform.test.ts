import { describe, expect, it } from 'vitest';
import {
  composeViewTransform,
  modelToScreen,
  screenToModel,
  zoomAtPoint,
  type ViewState,
} from '../../src/render/transform.ts';
import { ZOOM_MAX, ZOOM_MIN } from '../../src/core/constants.ts';
import type { Transform } from '../../src/render/transform.ts';

describe('composeViewTransform', () => {
  it('zoom=1, pan={0,0} のときbaseと恒等になる', () => {
    const base: Transform = { scale: 1.5, translate: { x: 10, y: -20 } };
    const view: ViewState = { zoom: 1, pan: { x: 0, y: 0 } };
    expect(composeViewTransform(base, view)).toEqual(base);
  });

  it('合成式が定義どおりの数値になる（screen = (model+base.translate)*base.scale*zoom + pan）', () => {
    const base: Transform = { scale: 2, translate: { x: 5, y: 3 } };
    const view: ViewState = { zoom: 1.5, pan: { x: 40, y: -10 } };
    const composed = composeViewTransform(base, view);

    const model = { x: 7, y: 11 };
    const expectedScreen = {
      x: (model.x + base.translate.x) * base.scale * view.zoom + view.pan.x,
      y: (model.y + base.translate.y) * base.scale * view.zoom + view.pan.y,
    };
    const actualScreen = modelToScreen(model, composed);
    expect(actualScreen.x).toBeCloseTo(expectedScreen.x, 8);
    expect(actualScreen.y).toBeCloseTo(expectedScreen.y, 8);
  });
});

describe('zoomAtPoint', () => {
  it('カーソル位置(不動点)のスクリーン座標が、ズーム変更の前後で一致する', () => {
    const base: Transform = { scale: 1.2, translate: { x: -30, y: 15 } };
    const view: ViewState = { zoom: 1, pan: { x: 12, y: -4 } };
    const cursor = { x: 200, y: 120 };

    const beforeComposed = composeViewTransform(base, view);
    // cursorがスクリーン座標として指す先のモデル座標Mを逆算する
    const modelUnderCursor = {
      x: cursor.x / beforeComposed.scale - beforeComposed.translate.x,
      y: cursor.y / beforeComposed.scale - beforeComposed.translate.y,
    };

    const nextView = zoomAtPoint(view, cursor, 2);
    const afterComposed = composeViewTransform(base, nextView);
    const screenAfter = modelToScreen(modelUnderCursor, afterComposed);

    expect(screenAfter.x).toBeCloseTo(cursor.x, 6);
    expect(screenAfter.y).toBeCloseTo(cursor.y, 6);
    expect(nextView.zoom).toBe(2);
  });

  it('nextZoomはZOOM_MIN..ZOOM_MAXへclampされる', () => {
    const view: ViewState = { zoom: 1, pan: { x: 0, y: 0 } };
    const cursor = { x: 0, y: 0 };

    const tooBig = zoomAtPoint(view, cursor, ZOOM_MAX * 10);
    expect(tooBig.zoom).toBe(ZOOM_MAX);

    const tooSmall = zoomAtPoint(view, cursor, ZOOM_MIN / 10);
    expect(tooSmall.zoom).toBe(ZOOM_MIN);
  });

  it('境界: nextZoomがZOOM_MIN/ZOOM_MAXちょうどのときclampで値が変わらない', () => {
    const view: ViewState = { zoom: 1, pan: { x: 30, y: -15 } };
    const cursor = { x: 100, y: 80 };

    const atMax = zoomAtPoint(view, cursor, ZOOM_MAX);
    expect(atMax.zoom).toBe(ZOOM_MAX);
    const atMin = zoomAtPoint(view, cursor, ZOOM_MIN);
    expect(atMin.zoom).toBe(ZOOM_MIN);

    // 境界値ちょうどでもカーソル不動点性質が保たれる
    const base: Transform = { scale: 1, translate: { x: 0, y: 0 } };
    for (const nextView of [atMax, atMin]) {
      const before = composeViewTransform(base, view);
      const model = {
        x: cursor.x / before.scale - before.translate.x,
        y: cursor.y / before.scale - before.translate.y,
      };
      const after = modelToScreen(model, composeViewTransform(base, nextView));
      expect(after.x).toBeCloseTo(cursor.x, 6);
      expect(after.y).toBeCloseTo(cursor.y, 6);
    }
  });

  it('境界: 既にZOOM_MAXの状態でさらに拡大してもzoomはZOOM_MAXのまま・panは不変', () => {
    const view: ViewState = { zoom: ZOOM_MAX, pan: { x: 12, y: 34 } };
    const cursor = { x: 200, y: 150 };
    const next = zoomAtPoint(view, cursor, ZOOM_MAX * 2);
    expect(next.zoom).toBe(ZOOM_MAX);
    // ratio=1 のためpanは変化しない
    expect(next.pan.x).toBeCloseTo(view.pan.x, 10);
    expect(next.pan.y).toBeCloseTo(view.pan.y, 10);
  });

  it('境界: zoomAtPointを連続適用しても不動点(カーソル位置)が誤差なく保たれる', () => {
    const base: Transform = { scale: 1.3, translate: { x: -12, y: 22 } };
    const cursor = { x: 173, y: 91 };
    // カーソルが指すモデル座標（最初のviewで一度だけ逆算し、以降固定）
    let view: ViewState = { zoom: 1, pan: { x: 0, y: 0 } };
    const first = composeViewTransform(base, view);
    const model = {
      x: cursor.x / first.scale - first.translate.x,
      y: cursor.y / first.scale - first.translate.y,
    };

    // 拡大→拡大→縮小→拡大…と繰り返しても、同じカーソルを不動点に取り続ける
    const zoomSeq = [1.7, 2.9, 3.8, 1.1, 0.6, 2.2, 4, 0.5];
    for (const z of zoomSeq) {
      view = zoomAtPoint(view, cursor, z);
      const screen = modelToScreen(model, composeViewTransform(base, view));
      expect(screen.x).toBeCloseTo(cursor.x, 5);
      expect(screen.y).toBeCloseTo(cursor.y, 5);
    }
  });

  it('パン(pan)を保った状態からのズームでも不動点性質が成立する', () => {
    const view: ViewState = { zoom: 1.8, pan: { x: -75, y: 42 } };
    const cursor = { x: 50, y: 300 };

    const nextView = zoomAtPoint(view, cursor, 0.9);
    // 恒等base(zoom/pan合成のみを見るため、baseはscale1,translate0)でも不動点性質を確認
    const identityBase: Transform = { scale: 1, translate: { x: 0, y: 0 } };
    const before = modelToScreen(
      {
        x: cursor.x / view.zoom - view.pan.x / view.zoom,
        y: cursor.y / view.zoom - view.pan.y / view.zoom,
      },
      composeViewTransform(identityBase, view),
    );
    const after = modelToScreen(
      {
        x: cursor.x / view.zoom - view.pan.x / view.zoom,
        y: cursor.y / view.zoom - view.pan.y / view.zoom,
      },
      composeViewTransform(identityBase, nextView),
    );
    expect(before.x).toBeCloseTo(cursor.x, 6);
    expect(before.y).toBeCloseTo(cursor.y, 6);
    expect(after.x).toBeCloseTo(cursor.x, 6);
    expect(after.y).toBeCloseTo(cursor.y, 6);
  });
});

describe('screenToModel（round4 機能A）', () => {
  it('screenToModel ∘ modelToScreen は恒等（base transformのみ）', () => {
    const t: Transform = { scale: 1.7, translate: { x: 12, y: -8 } };
    const model = { x: 33.5, y: -120.25 };
    const screen = modelToScreen(model, t);
    const back = screenToModel(screen, t);
    expect(back.x).toBeCloseTo(model.x, 8);
    expect(back.y).toBeCloseTo(model.y, 8);
  });

  it('screenToModel ∘ modelToScreen は恒等（zoom/pan合成後のTransform込み）', () => {
    const base: Transform = { scale: 1.3, translate: { x: -12, y: 22 } };
    const view: ViewState = { zoom: 2.4, pan: { x: 40, y: -18 } };
    const t = composeViewTransform(base, view);
    const model = { x: 87, y: -55.5 };
    const screen = modelToScreen(model, t);
    const back = screenToModel(screen, t);
    expect(back.x).toBeCloseTo(model.x, 6);
    expect(back.y).toBeCloseTo(model.y, 6);
  });

  it('modelToScreen ∘ screenToModel も恒等（逆方向）', () => {
    const t: Transform = { scale: 0.8, translate: { x: 5, y: 5 } };
    const screen = { x: 300, y: 450 };
    const model = screenToModel(screen, t);
    const back = modelToScreen(model, t);
    expect(back.x).toBeCloseTo(screen.x, 8);
    expect(back.y).toBeCloseTo(screen.y, 8);
  });
});
