// @vitest-environment jsdom
//
// loadDrawioFile（DESIGN.md §7① / §11）のVitestテスト。
// DOMParser・atob・pako.inflateRawはブラウザ/jsdom環境が必要なため、このファイルのみ
// jsdom環境を指定する（他のcore層テストはnode環境のまま。DESIGN.md §12の規律を維持）。
//
// フィクスチャ:
//   - tests/fixtures/broken.drawio.xml      … 閉じタグ崩れ（parsererror誘発）
//   - tests/fixtures/compressed.drawio.xml  … pako.deflateRaw+base64で自作した圧縮.drawio
//   - tests/fixtures/multipage.drawio.xml   … <diagram>要素が2つ
//   - tests/fixtures/edge0.drawio.xml       … 頂点のみでedge="1"セルが0本

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DrawioLoadError, loadDrawioFile } from '../../src/adapters/loadDrawioFile.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(here, '../fixtures');

function readFixture(name: string): string {
  return readFileSync(resolve(fixturesDir, name), 'utf8');
}

function blobOf(text: string): Blob {
  return new Blob([text], { type: 'application/xml' });
}

describe('loadDrawioFile', () => {
  it('壊れたXML（閉じタグ崩れ）はDrawioLoadErrorを投げる', async () => {
    const text = readFixture('broken.drawio.xml');
    await expect(loadDrawioFile(blobOf(text))).rejects.toBeInstanceOf(DrawioLoadError);
  });

  it('圧縮された.drawio（pako.deflateRaw+base64）を透過的に展開する', async () => {
    const text = readFixture('compressed.drawio.xml');
    const result = await loadDrawioFile(blobOf(text));
    expect(result.diagrams).toHaveLength(1);
    expect(result.warnings).toHaveLength(0);
    const xml = result.diagrams[0]!.xml;
    // 展開後は非圧縮の<mxGraphModel>...</mxGraphModel>のXML文字列になっている
    expect(xml).toContain('<mxGraphModel');
    expect(xml).toContain('nodeA');
    expect(xml).toContain('nodeB');
    expect(xml).toContain('次へ');
  });

  it('非圧縮の.drawioはそのままdiagrams[]として返す（サンプルfixture）', async () => {
    const text = readFixture('architecture.drawio.xml');
    const result = await loadDrawioFile(blobOf(text));
    expect(result.diagrams).toHaveLength(1);
    expect(result.diagrams[0]!.xml).toContain('<mxGraphModel');
    expect(result.warnings).toHaveLength(0);
  });

  it('複数ページの.drawioは全ページをdiagrams[]として返し、警告は積まない（round4: タブ切替対応）', async () => {
    const text = readFixture('multipage.drawio.xml');
    const result = await loadDrawioFile(blobOf(text));
    expect(result.diagrams).toHaveLength(2);
    expect(result.warnings).toHaveLength(0);
    // name/id/順序が保持されている
    expect(result.diagrams[0]!.id).toBe('page1');
    expect(result.diagrams[0]!.name).toBe('1ページ目');
    expect(result.diagrams[0]!.xml).toContain('p1nodeA');
    expect(result.diagrams[1]!.id).toBe('page2');
    expect(result.diagrams[1]!.name).toBe('2ページ目');
    expect(result.diagrams[1]!.xml).toContain('p2nodeA');
  });

  it('エッジ0本の図もエラーにならず読み込める（頂点のみのxml）', async () => {
    const text = readFixture('edge0.drawio.xml');
    const result = await loadDrawioFile(blobOf(text));
    expect(result.diagrams).toHaveLength(1);
    expect(result.warnings).toHaveLength(0);
    const xml = result.diagrams[0]!.xml;
    expect(xml).not.toMatch(/edge="1"/);
    expect(xml).toContain('loneNodeA');
    expect(xml).toContain('loneNodeB');
  });

  it('空文字列はDrawioLoadErrorを投げる', async () => {
    await expect(loadDrawioFile(blobOf(''))).rejects.toBeInstanceOf(DrawioLoadError);
  });

  it('未対応のルート要素はDrawioLoadErrorを投げる', async () => {
    const text = '<notADrawioFile><foo/></notADrawioFile>';
    await expect(loadDrawioFile(blobOf(text))).rejects.toBeInstanceOf(DrawioLoadError);
  });
});
