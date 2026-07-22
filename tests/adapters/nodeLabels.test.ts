// @vitest-environment jsdom
//
// extractNodeLabelsはDOMParserを使うため、このファイルのみjsdom環境を指定する
// （adapters/loadDrawioFile.test.tsと同じ理由。他のcore層テストはnode環境のまま）。

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractNodeLabels } from '../../src/adapters/GraphViewerAdapter.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureXml = readFileSync(resolve(here, '../fixtures/architecture.drawio.xml'), 'utf-8');

describe('extractNodeLabels', () => {
  it('fixtureのvertexセルからid→表示ラベルを抽出する', () => {
    const labels = extractNodeLabels(fixtureXml);
    expect(labels.get('user1')).toBe('ユーザー');
    expect(labels.get('dashboard1')).toBe('音声ダッシュボード');
    expect(labels.get('orchestrator1')).toBe('オーケストレーター');
    expect(labels.get('takoyaki1')).toBe('たこ焼き屋エージェント');
    expect(labels.get('bedrock1')).toBe('Amazon Bedrock');
  });

  it('edge="1"のセル（矢印）はラベル一覧に含めない', () => {
    const labels = extractNodeLabels(fixtureXml);
    // e1〜e12はmxCell edge="1"（vertexではない）ため対象外
    expect(labels.has('e1')).toBe(false);
    expect(labels.has('e12')).toBe(false);
  });

  it('HTMLエスケープされたvalue属性（リッチテキストラベル）をプレーンテキストへデコードする', () => {
    // drawioのhtml=1ラベルはvalue属性に「エスケープ済みHTML」を持つことがある
    // （XML属性としての&lt;div&gt;等）。XMLパース時に1段階アンエスケープされ、
    // decodeLabelがそれをHTMLとして解析してタグを剥がしプレーンテキストにする。
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" value="&lt;div&gt;Hello &lt;b&gt;World&lt;/b&gt;&lt;/div&gt;" style="rounded=0;html=1;" vertex="1" parent="1">
        <mxGeometry x="0" y="0" width="10" height="10" as="geometry" />
      </mxCell>
    </root></mxGraphModel>`;
    const labels = extractNodeLabels(xml);
    expect(labels.get('n1')).toBe('Hello World');
  });

  it('value属性が無いvertexセルは空文字を返す（UI側でidの短縮表示にフォールバックする前提）', () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0" />
      <mxCell id="1" parent="0" />
      <mxCell id="n1" style="rounded=0;" vertex="1" parent="1">
        <mxGeometry x="0" y="0" width="10" height="10" as="geometry" />
      </mxCell>
    </root></mxGraphModel>`;
    const labels = extractNodeLabels(xml);
    expect(labels.get('n1')).toBe('');
  });
});
