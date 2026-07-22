import { describe, expect, it } from 'vitest';
import { FALLBACK_HEIGHT_PX, FALLBACK_WIDTH_PX, placePopover } from '../../src/core/popoverPlacement.ts';

const STAGE = { width: 800, height: 600 };
const MARGIN = 8;

describe('placePopover', () => {
  it('右横基本: アンカーの右側にmargin分離して配置する', () => {
    const anchor = { x: 100, y: 100, width: 50, height: 20 };
    const size = { width: 200, height: 100 };
    const { left, top } = placePopover(anchor, size, STAGE, MARGIN);
    expect(left).toBe(anchor.x + anchor.width + MARGIN); // 100+50+8=158
    expect(top).toBe(anchor.y); // 上下クランプの範囲内ならanchor.yそのまま
  });

  it('左フリップ: 右に置くとstage右端をはみ出す場合は左側へ反転する', () => {
    const anchor = { x: 700, y: 100, width: 50, height: 20 };
    const size = { width: 200, height: 100 };
    const { left } = placePopover(anchor, size, STAGE, MARGIN);
    // 700+50+8=758, 758+200=958 > 800-8=792 なので左フリップ
    expect(left).toBe(anchor.x - size.width - MARGIN); // 700-200-8=492
  });

  it('左フリップ後もさらに左マージンでクランプされる', () => {
    // フリップ後の座標がmarginより小さくなる（anchor.xが極端に小さいケース）
    const anchor = { x: 10, y: 100, width: 5000, height: 20 };
    const size = { width: 200, height: 100 };
    const { left } = placePopover(anchor, size, STAGE, MARGIN);
    // 右横基本 = 10+5000+8=5018 > 792 なので左フリップ: 10-200-8=-198 → margin(8)にクランプ
    expect(left).toBe(MARGIN);
  });

  it('上下クランプ: アンカーがstage下端付近だとmaxTopにクランプされる', () => {
    const anchor = { x: 100, y: 590, width: 50, height: 20 };
    const size = { width: 200, height: 100 };
    const { top } = placePopover(anchor, size, STAGE, MARGIN);
    const maxTop = Math.max(MARGIN, STAGE.height - size.height - MARGIN); // 600-100-8=492
    expect(top).toBe(maxTop);
  });

  it('上下クランプ: アンカーがstage上端より上(負値)だとmarginにクランプされる', () => {
    const anchor = { x: 100, y: -50, width: 50, height: 20 };
    const size = { width: 200, height: 100 };
    const { top } = placePopover(anchor, size, STAGE, MARGIN);
    expect(top).toBe(MARGIN);
  });

  it('縮退矩形(w/h=0): エッジアンカーのような幅0高さ0でも右横基本の計算が成立する', () => {
    const anchor = { x: 300, y: 200, width: 0, height: 0 };
    const size = { width: 200, height: 100 };
    const { left, top } = placePopover(anchor, size, STAGE, MARGIN);
    expect(left).toBe(anchor.x + MARGIN); // width=0なのでanchor.x+0+8
    expect(top).toBe(anchor.y);
  });

  it('フォールバック寸法: sizeがnullならFALLBACK_WIDTH_PX/HEIGHT_PXを使う', () => {
    const anchor = { x: 100, y: 100, width: 50, height: 20 };
    const { left, top } = placePopover(anchor, null, STAGE, MARGIN);
    expect(left).toBe(anchor.x + anchor.width + MARGIN + 0); // 右横基本のまま(はみ出さない)
    // 明示的にフォールバック値で計算した結果と一致することも確認
    const expected = placePopover(anchor, { width: FALLBACK_WIDTH_PX, height: FALLBACK_HEIGHT_PX }, STAGE, MARGIN);
    expect({ left, top }).toEqual(expected);
  });

  it('フォールバック寸法: sizeのwidth/heightが0(未計測扱い)の軸だけ個別にフォールバックする', () => {
    const anchor = { x: 100, y: 100, width: 50, height: 20 };
    const partial = placePopover(anchor, { width: 0, height: 50 }, STAGE, MARGIN);
    const widthOnlyFallback = placePopover(anchor, { width: FALLBACK_WIDTH_PX, height: 50 }, STAGE, MARGIN);
    expect(partial).toEqual(widthOnlyFallback);
  });
});
