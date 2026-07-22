import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Setupミッションのプレースホルダテスト。
// M2でtraversal/timeline/scene/polylineの本テストに置き換わる（DESIGN.md §12）。
describe('scaffold placeholder', () => {
  it('sanity: test runner works', () => {
    expect(1 + 1).toBe(2);
  });

  it('fixture: architecture.drawio.xml exists and contains mxGraphModel', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const xml = readFileSync(join(here, '../fixtures/architecture.drawio.xml'), 'utf-8');
    expect(xml).toContain('<mxGraphModel');
    // サンプルはエッジ12本（e1〜e12）を含む（DESIGN.md §3）
    const edgeCount = (xml.match(/edge="1"/g) ?? []).length;
    expect(edgeCount).toBe(12);
  });
});
