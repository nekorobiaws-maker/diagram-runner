# Diagram Runner

draw.io (diagrams.net) の構成図ファイル（`.drawio`）をアップロードすると、図中の矢印（エッジ＝トラフィック経路）の上をキャラクターが乗って移動するアニメーションを付加するWebアプリです。ブラウザ上での再生に加え、GIFアニメーションとして書き出せます。

完全クライアントサイドの静的Webアプリとして実装されており、サーバー処理は一切ありません。ローカルでの利用はもちろん、S3 / CloudFront などの静的ホスティングにそのまま配置して使えます。

詳細な設計は [`DESIGN.md`](./DESIGN.md) を参照してください。

詳しい操作はアプリ内の「使い方」リンク（`/usage.html`）を参照してください。

## 主な機能

- `.drawio` ファイルをドロップ（またはファイル選択）すると、1秒以内にキャラクターが自動で走り出す
- 図中の全エッジを、矢印の向きに沿って自動巡回（同一ノード内は歩いて渡り、行き止まりは放物線ジャンプ）
- 再生 / 一時停止 / シーク（スクラブ）/ 再生速度変更（0.5x〜10x。プレビュー専用でGIFの速さには影響しない）
- ズーム / パン / 全体表示（0.5〜4倍。複数ページの .drawio はページごとにズーム位置を保持）
- 経路編集サイドバー（レーンごとのキャラ・速度・トラフィック数の設定、エッジ行のドラッグ並べ替え）
- エッジ / ノードのポップオーバーによる通行トグル・レーン割当・順序変更・終了アクション編集
- 範囲選択（Shift+ドラッグ）でエッジをまとめてレーンへ振り分け
- 分岐ノードの流し方4モード（順番 / 交互 / 同時 / 特定の枝だけ）と、現在の状態を示す分岐バッジ
- 終了アクション6種（書き込み・やられる・検索・通信・待機・喜び）
- 複数シート（ページ）タブでのシート切り替え
- プリセットキャラクター5種（Kenney「Cube Pets」）の切替（走行中でも即時反映）＋ ユーザー画像（PNG/JPEG/WebP、2MBまで）のアップロード
- GIFアニメーションとしての書き出し（幅480/800/1280px・フレームレート5/10/20fpsを選択可能。1周30秒を超える場合は自動速度フィットを提案）
- 壊れたXML・圧縮ファイル・複数ページ・エッジ0本・巨大図面など、異常系でも画面が真っ白にならないハンドリング（`DESIGN.md` §11）

## 使い方

1. 依存関係をインストールする

   ```sh
   npm install
   ```

2. 開発サーバーを起動する（ポート4310）

   ```sh
   npm run dev
   ```

3. ブラウザで表示されたURLを開き、`.drawio` ファイルをドロップするか、「サンプルを試す」ボタンで同梱サンプル（`public/sample/aws-waf-alb-ec2-rds.drawio`）を読み込む
4. 再生コントロールバーで再生/一時停止/シーク/速度変更、ヘッダのキャラピッカーでキャラ切替、「GIFで保存」ボタンでGIF書き出しダイアログを開く

## 開発コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー起動（ポート4310固定。3100・5173は別サービス使用のため未使用） |
| `npm run build` | 本番ビルド（`dist/` に出力） |
| `npm run preview` | ビルド成果物のプレビューサーバー起動（ポート4311固定） |
| `npm run typecheck` | `tsc --noEmit` による型チェック |
| `npm run test` | Vitest によるユニットテスト実行（core層の純粋関数・adaptersの一部を対象） |

## ディレクトリ構成（抜粋）

```
public/
├── vendor/            # drawio公式ビューア（バージョン固定。VERSIONS.md参照）
├── characters/        # プリセットキャラの静止画PNG + manifest.json
├── sample/            # 「サンプルを試す」用の.drawioファイル
├── credits.html       # 素材クレジット一覧
└── usage.html         # アプリ内「使い方」ページ（完全静的・単一HTML）
src/
├── core/              # DOM非依存の純粋関数（巡回計画・タイムライン・sceneAt等）
├── adapters/           # 非公式内部API（GraphViewer/absolutePoints）を封じ込めるアダプタ層
├── render/            # canvasオーバーレイ描画
├── player/            # 再生制御（rAFクロック）
├── export/            # GIF書き出し（rasterize・エンコードWorker）
└── ui/                # 画面組み立て（charPicker・routePanel・nodePopover・edgePopover・
                        #   selectionBar・sheetTabs・exportDialog・dropzone・toast等）
tests/
├── core/              # core層のVitestテスト
├── adapters/           # loadDrawioFileのVitestテスト（jsdom環境）
├── export/             # GIF書き出し計算のVitestテスト
└── fixtures/           # サンプルXML・圧縮/壊れたXML/複数ページ/エッジ0本のフィクスチャ
```

## vendor（drawio公式ビューア）の更新手順

`public/vendor/viewer.min.js` と `public/vendor/shapes-14-6-5.min.js` は、非公式の内部API
（`graphViewer.graph` / `absolutePoints`）に依存しているため、バージョンを明示的に固定しています。
更新は「明示的な再検証作業」としてのみ行ってください。

1. 取得元URL（`https://viewer.diagrams.net/js/viewer.min.js` 等）から最新版を取得し、
   `public/vendor/` の該当ファイルを差し替える
2. `public/vendor/VERSIONS.md` に、取得元URL・取得日・バイトサイズ・sha256・埋め込みバージョン文字列を追記する
3. `npm run dev` でサンプル（`architecture.drawio`）を読み込み、以下を目視確認する
   - AWS4アイコン・日本語ラベルが本家同等に描画されること
   - `window.__dr.edgePaths` / `window.__dr.tourPlan` が期待どおり（e1〜e12、巡回順序一致）であること
   - `mxClient.NO_FO` 設定後もラベル描画が劣化していないこと（劣化があれば `renderDiagram` の `noFo` 出し分けを見直す）
4. `npm run test` で回帰テストがグリーンであることを確認する
5. 問題がなければコミットする（取得元・取得日の記録を忘れずに）

## S3等への配布手順

本アプリは完全クライアントサイドの静的ファイル一式のため、`dist/` をそのままアップロードするだけで配布できます。

1. 本番ビルドを作成する

   ```sh
   npm run build
   ```

2. `dist/` 配下の全ファイル（`index.html` / `assets/` / `vendor/` / `characters/` / `sample/` / `credits.html` / `usage.html` 等）を、
   S3バケット（静的ウェブサイトホスティング有効化 or CloudFront経由）にそのままアップロードする

   ```sh
   aws s3 sync dist/ s3://<バケット名>/ --delete
   ```

3. S3を直接公開する場合はバケットのインデックスドキュメントを `index.html` に設定する。
   CloudFrontを前段に置く場合はオリジンをS3バケットに設定し、デフォルトルートオブジェクトを `index.html` にする
4. 配布後、ローカルの `npm run preview`（ポート4311）と同様に、外部ネットワークに一切依存せず
   完全に動作することを確認する（`public/vendor/` 配下のdrawioビューア本体・キャラクター素材は
   全て同梱済みのため、追加の外部リソース取得は発生しない設計）
5. サーバー側の処理・APIキー・環境変数は一切不要（完全クライアントサイドのため）

補足: `public/vendor/viewer.min.js` は内部的に `PROXY_URL` / `STYLE_PATH` / `SHAPES_PATH` / `STENCIL_PATH`
の既定値として `viewer.diagrams.net` のURLを保持しています。これらは同梱の `shapes-14-6-5.min.js` に
含まれないマイナーな図形ライブラリ（Cisco/Atlassian等の非対応形状）を参照した場合にのみ遅延フェッチが
試みられる経路であり、通常のAWS4構成図（本アプリの主対象）では発火しません。該当形状が使われた
`.drawio` を完全オフライン環境で開いた場合は、フェッチ失敗後にviewer側が矩形フォールバック描画に
切り替わります（DESIGN.md §11「非対応形状」）。詳細は `public/vendor/VERSIONS.md` を参照してください。

## ライセンス・クレジット

- 本体コード: MIT License（[`LICENSE`](./LICENSE) ファイル参照）
- drawio (diagrams.net) ビューア: Apache License 2.0（`public/vendor/LICENSE-drawio.txt`）
- Kenney「Cube Pets」静止画キャラ: CC0（`public/characters/LICENSE-kenney.txt`）
- 素材クレジット一覧: `public/credits.html`（ビルド後は `/credits.html` からアクセス可能）
- アプリ内の詳しい使い方: `public/usage.html`（ビルド後は `/usage.html` からアクセス可能。アプリ内トップナビ「使い方」リンクから遷移）
