import { defineConfig } from 'vite';

// 注意: ポート3100と5173は別サービスが使用中のため使用禁止。
// dev/previewの既定ポートを別番号に固定する（実行時に -- --port N で上書き可能）。
export default defineConfig({
  // GitHub Pages（プロジェクトページ）配信用のベースパス。
  // https://nekorobiaws-maker.github.io/diagram-runner/ 配下に配信されるため、
  // ルート絶対パス('/vendor/...'等)は %BASE_URL% / import.meta.env.BASE_URL 経由に
  // 統一する必要がある（index.html・src/main.ts・src/render/characterManifest.ts参照）。
  base: '/diagram-runner/',
  server: {
    port: 4310,
  },
  preview: {
    port: 4311,
  },
  build: {
    outDir: 'dist',
    // vendor（viewer.min.js 約2.5MB）はpublic/経由でそのままコピーされる
    chunkSizeWarningLimit: 1024,
  },
});
