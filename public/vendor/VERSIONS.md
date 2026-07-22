# vendor/VERSIONS.md — drawioバンドルのバージョン記録

drawio (diagrams.net) 公式ビューアのセルフホスト用ファイル。
非公式内部API（`graphViewer.graph` / `absolutePoints`）に依存するため、バージョンを固定する。
更新は明示的な再検証作業（M1相当の成立検証）としてのみ行うこと（DESIGN.md §4 / §15）。

## 取得記録

| ファイル | 取得元URL | 取得日 | バイトサイズ | sha256 |
|---|---|---|---|---|
| viewer.min.js | https://viewer.diagrams.net/js/viewer.min.js | 2026-07-17 | 2,524,962 | `43499a4e3cbe2edb85fc1d55a72fd3eaac2bc36c31f3a1d77398ab7c1f944178` |
| shapes-14-6-5.min.js | https://viewer.diagrams.net/js/shapes-14-6-5.min.js | 2026-07-17 | 1,468,811 | `e408e4a526d21e233e8eff235372acb76c954da9ba632e416c9c75caf99438a7` |
| shapes/mxAWS4.js | https://viewer.diagrams.net/shapes/mxAWS4.js | 2026-07-17 | 10,747 | `a889e235e5e8c38abf9e35b580f5add187f410046d023db13dfcc319c7cc17f8` |
| stencils/aws4.xml | https://viewer.diagrams.net/stencils/aws4.xml | 2026-07-17 | 6,507,954 | `f0f4161ddaba2b10c1d49c34917a6ef8abc1288b552dade0475c5e805c98c919` |

## バージョン情報

- viewer.min.js 内の `mxClient.VERSION` / `EditorUi.VERSION` 相当の埋め込みバージョン文字列: **30.3.13**
- 対応するリポジトリ: https://github.com/jgraph/drawio （リリースタグ v30.3.13 相当）

## 備考

- DESIGN.md §6.2 はルートの `vendor/` 配置と記載しているが、Viteが本番ビルド（`vite build`）で
  成果物にコピーするのは `public/` 配下のみであるため、意図的に `public/vendor/` に配置している。
  配信時のパスは `/vendor/viewer.min.js` / `/vendor/shapes-14-6-5.min.js`。
- viewer.min.js は先頭で `PROXY_URL` / `STYLE_PATH` / `SHAPES_PATH` / `STENCIL_PATH` を
  viewer.diagrams.net のURLにデフォルト設定する。完全オフライン動作（DESIGN §18）のため、
  `index.html` が viewer.min.js ロード**前**に `window.SHAPES_PATH='/vendor/shapes'` /
  `window.STENCIL_PATH='/vendor/stencils'` 等を設定し、セルフホストへ向けている。
- AWS4アイコンは `shape=mxgraph.aws4.*` 出現時に `SHAPES_PATH+"/mxAWS4.js"` と
  `STENCIL_PATH+"/aws4.xml"` を遅延ロードするため、この2ファイルを `shapes/` `stencils/` に同梱する。
- viewer.min.js 末尾は `Editor.initMath()` を無条件に呼び MathJax(`math4/es5/startup.js`)を
  外部ロードするが、本アプリはLaTeX数式を扱わないため `index.html` で `window.MathJax` を
  no-opスタブとして先に定義し、この外部ロードを抑止している。
- 完全オフライン動作の確認（M5）では、`scripts/verify-m5.mjs` が localhost 以外の全リクエストを
  `page.route` で abort し「外部リクエスト0件で完全動作」を判定基準とすること
  （同梱アセットが200で解決するだけでは不十分。viewer内部の遅延fetchを見落とすため）。
- ライセンス: Apache-2.0（同ディレクトリの LICENSE-drawio.txt を参照）
