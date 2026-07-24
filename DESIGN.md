# DESIGN.md — Diagram Runner: draw.io構成図アニメーションWebアプリ（MVP最終設計書）

## 1. 概要

draw.io (diagrams.net) の構成図ファイル（.drawio）をアップロードすると、図中の矢印（エッジ）＝トラフィック経路の上をキャラクターが乗って移動するアニメーションを付加するWebアプリ。ブラウザ上での再生に加え、GIFアニメーションとして書き出せる。完全クライアントサイドの静的Webアプリとして実装し、ローカルでもS3/CloudFront等でもホスト可能とする。

設計方針は「設定より先に、気持ちよさ」。ファイルをドロップした瞬間、何も設定しなくてもデフォルトキャラが自動で走り出す。デモの最初の3秒に驚きを置き、キャラ選択や書き出しは走っている画面を見ながら行える体験にする。同時に、コア計算を「時刻t→シーン状態」の純粋関数に集約してプレビューとGIFの見た目一致を構造的に保証し、内部API依存の封じ込めとユニットテストで土台の堅牢性を確保する。

本設計書は設計コンペの勝者案（演出・体験重視案）をベースに、審査で指摘された事実誤認（巡回順のe9欠落、頂点数内訳、fps既定値、所要時間見積り）を修正し、他案から採用が指定された改善（delay整合のためのfps=10、canvas汚染二段フォールバック、GraphViewerAdapterによる内部API封じ込め、TourPlanのJSON化、Vitest回帰テスト等）を取り込んだ最終版である。

## 2. 確定要件

- 出力: ブラウザ上でのアニメーション再生 + GIFアニメーションとしての書き出し（ダウンロード）
- キャラクター: アプリ内蔵のプリセット数種類 + ユーザー画像アップロード（PNG等）の両対応
- 動き方（MVP）: 矢印の向きに沿って、図中の全エッジをキャラクターが順番に自動巡回
- 構成: 完全クライアントサイド（静的Webアプリ。サーバー処理なし）
- 将来拡張の構想（MP4書き出し、経路指定、複数キャラ同時など）はあるが、MVPスコープは上記のみ。差し込み口だけ確保する（第13章）

## 3. サンプル実データの分析（設計根拠）

サンプル `./architecture.drawio` の実測値。以下の数値はすべて実ファイルから再検証済みである。

| 項目 | 実データ | 設計への影響 |
|---|---|---|
| 頂点 | 11個（コンテナ枠2・AWS4リソースアイコン7・角丸矩形1・テキスト注記1）。コンテナの子は親相対座標 | 座標解決はviewerのライブAPIに任せる（自前計算しない） |
| エッジ | 12本（e1〜e12）、全て`orthogonalEdgeStyle`＋exit/entry指定、`rounded=0`、`strokeWidth=2.5` | absolutePoints（折れ線）ベースの経路モデルで完全表現できる |
| ラベル | 日本語（「質問」「A2A (SigV4)」「LLM推論」「publish」等）、`html=1` | ラベル吹き出し演出の素材になる。foreignObject対策が必須 |
| グラフ構造 | 入次数0は`user1`のみ。単一の弱連結成分。DynamoDB/Bedrock/ダッシュボードは行き止まり | 巡回起点は自然に決まる。行き止まりから次エッジへの「ジャンプ」演出が必須 |
| 巡回計画（机上検証済み） | 12 EdgeStep＋7 HopStep＋4 TransitStep（第8章） | テストの不変条件として固定する |
| 接続点の不連続 | 同一ノードで接続する連続エッジでも接続点が離れる（例: e1はオーケストレーター左辺着・e2は右辺発で約70px差） | hopとは別に、同一ノード内の接続点間を歩いて渡る`transit`セグメントを新設（第8章） |
| 迂回経路 | e3はたこ焼き屋ノードを上に迂回する長経路（exitY=0/entryY=0） | レンダラー計算の折れ線をそのまま使う必然性の裏付け |
| 総経路長 | 約4,240px。120px/sでエッジ走行約35秒＋ホップ約3.5秒＝約38秒。ノード停止・フィナーレ込みで1周約45秒 | GIFの尺上限（30秒）を既定サンプルでも超えるため、自動速度フィットは例外処理ではなく正常系として設計する |
| 図面バウンズ | 約1000×630px | GIF幅800px時の出力は約800×510px |
| 圧縮 | 非圧縮XML（一般の.drawioはbase64+deflate圧縮があり得る） | pakoによる展開パスを標準装備 |

## 4. 技術スタック

| 分類 | 採用 | 選定理由 |
|---|---|---|
| ビルド | Vite + TypeScript（UIフレームワークなし・vanilla DOM） | 画面は実質1枚でUI部品が少なく、フレームワーク分のコストを演出実装に回す。Viteの`new Worker(new URL(...))`でWorkerを同一オリジン問題なくバンドルできる |
| 図の描画 | drawio公式 `viewer.min.js`（約2.5MB）+ `shapes-14-6-5.min.js`（約1.47MB）をvendorディレクトリにセルフホスト | AWS4アイコンとorthogonalEdgeStyleの迂回経路が移植ゼロで忠実に描画され、`graph.view.getState(cell).absolutePoints`で経路座標が直接取れる。演出の質は「図が本物どおり美しく描けている」ことが土台であり、ここで妥協しない。取得元リリースタグ・URL・取得日を`vendor/VERSIONS.md`に記録し、更新は明示的な再検証作業としてのみ行う |
| ラベル描画モード | `mxClient.NO_FO = true`を初期化時に設定（ラベルをforeignObjectでなくSVG `<text>`で描画） | GIF書き出し時のcanvas taint（foreignObject既知問題）をプレビュー段階から根本回避し、プレビューと書き出しを同一描画にする。mxGraphの公式スイッチであり実在を確認済み。M1で実機検証し、描画劣化があればプレビューはFOあり・書き出しのみFO無しの二重レンダリングに切り替える。さらに保険として書き出し時の二段フォールバック（第10章）を併載する |
| 圧縮展開 | pako（MIT、数十KB） | base64+deflate圧縮.drawioの展開。数行で完結 |
| GIFエンコード | gifenc（MIT系、約35KB）+ 自前Web Workerラップ。退避先としてgif.jsを明記 | フラットなベクター図に最適でgif.js比2倍以上高速（README記載）。低レベルAPIのため全フレーム共通パレット1回計算の最適化がしやすい。gifencはexperimentalのため、M3のスパイクで問題が出た場合は進捗イベント込み・箱出しWorker動作が確実なgif.jsへ即時差し替える。差し替えはFrameSink抽象（第10章）の裏で完結する |
| テスト | Vitest（core層の純粋関数のみ対象） | サンプルXMLをフィクスチャに、巡回順序・ホップ回数・決定性を回帰テスト化する。DOM非依存のcore層だけを対象にするため、テスト基盤は最小で済む |
| アニメーション | 自前実装（折れ線上の`pointAtPolyline`を自作、外部依存ゼロ） | orthogonalエッジはabsolutePointsの折れ線で完全表現でき、SVG DOMのAPIすら不要。純粋関数化で決定性を100%制御できる |
| キャラ素材 | Kenney.nl（CC0）歩行スプライトシート3種 + 絵文字風静止画1種 | クレジット不要・歩行モーション付き。静止画キャラはボビング＋傾き演出で生き物感を補う。実物のフレーム数・向きはM4着手前にitch.ioで確認の上選定する |

不採用の明示: iframe埋め込み（クロスオリジンでSVG不可触）、@maxgraph/core（AWS4未搭載）、mxgraph npm（非推奨）、自前XML→SVG変換（経路計算の再発明）、CSS offset-path / SMIL（任意時刻tの決定的計算と相性が悪くGIF書き出しに不向き）、GSAP（依存を増やす価値がない）、React等（1画面MVPには足場が重い）。

## 5. 画面構成とユーザーフロー

### 5.1 画面（round5: AWSコンソール風ライトテーマ／Cloudscape風）

round4までのダークガラス風ステージから、round5でユーザー提供のデザインモック
（AWSコンソール風HTMLモック）に合わせたライトテーマへ全面刷新した。詳細は
§21補足「AWSコンソール風デザイン再構成」参照。

```
+----------------------------------------------------------------------+
| ◧ Diagram Runner │ クレジット              [＋ 新しいファイル]        |  ← トップナビ(#232f3e)
+----------------------------------------------------------------------+
| +------------------------------------------------+  +--------------+ |
| | 構成図 (architecture)      [経路デバッグ表示][－100%＋]|  | 経路編集［リセット］│ |
| | ────────────── シートタブ（複数枚時のみ） ───────── |  | 分岐スイッチ    | |
| | 図面ステージ（白背景・GraphViewer SVG+演出overlay）  |  | エッジ一覧      | |
| | ────────────────────────────────────────────── |  | レーン設定      | |
| | [▶] ●====|====○ シーク  [0.5x|1x|2x|5x|10x] [GIFで保存]| | キャラクター(既定)| |
| +------------------------------------------------+  +--------------+ |
+----------------------------------------------------------------------+
```

（round14: トップナビ直下にあったパンくず`.dr-breadcrumb`は廃止し、カードが直接続くレイアウトへ変更した）

- 初期状態: 画面全体が巨大なドロップゾーン。「.drawioをここにドロップ」＋「サンプルを試す」ボタン（同梱の`aws-waf-alb-ec2-rds.drawio`を即ロード。デモの導線）
- プレビュー中: 図の上をキャラが走行。トップナビはネイビー(`#232f3e`)＋オレンジロゴ、キャンバス・サイドバーは白カード（`box-shadow`薄め）。シークバーにはエッジ境界の目盛りが打たれ、ホバーでエッジラベル（「質問」等）をツールチップ表示
- シークバーのスクラブ: ドラッグ中もキャラ・点灯エッジ・パーティクルまでその瞬間の状態を完全再現する（決定的計算の見せ場）
- GIF保存ダイアログ: 幅/fps/尺のプリセット選択 → 進捗バー → 完了で自動ダウンロード＋ファイルサイズ表示（白モーダル・セグメントボタン）
- キャラ選択: サイドバー末尾「キャラクター（既定）」の角丸アイコンタイル列から選ぶ（`<select>`は使わない。round5機能A）

### 5.2 ユーザーフロー

1. アップロード: D&D またはファイル選択 → 圧縮判定・展開 → 描画 → エッジ抽出 → 1秒以内に自動再生開始（デフォルトキャラ）
2. プレビュー: 再生/一時停止/シーク/速度変更（0.5x/1x/2x）が常時可能
3. キャラ選択: 走行中でも即時差し替え（タイムラインは不変、見た目だけ変わる）。画像アップロードは選択パレットの`+`から
4. GIF書き出し: ダイアログ → 進捗表示 → ダウンロード

## 6. アーキテクチャとディレクトリ構造

### 6.1 層分離の規律

依存方向は `ui → adapters → core` の一方向に固定する。

- core層（`src/core/`）: DOM・viewer.min.js非依存の純粋関数群。巡回計画（traversal）、タイムライン構築、`sceneAt(t)`、折れ線補間、シード付き乱数。入力はシリアライズ可能な純粋データ（ポリライン配列・TourPlan JSON）のみ。Vitestでユニットテスト可能であり、将来の重い書き出しのサーバーオフロード（Node.jsでcore再利用）の余地を残す
- adapters層（`src/adapters/`）: 非公式内部API（`graphViewer.graph`・`absolutePoints`）への依存を`GraphViewerAdapter`1ファイルに封じ込める。抽出後は純粋データ（`EdgePath[]`）としてcoreへ渡す。`getState`がnullを返すエッジは内部API破壊の早期警報として警告列挙し、白画面にせず件数を画面通知する
- ui層（`src/ui/` ほか）: 画面組み立て・Player・OverlayRenderer・書き出し制御

### 6.2 ディレクトリ構造

```
./
├── index.html                    # viewer.min.js → shapes → appの順でロード
├── package.json / vite.config.ts / tsconfig.json / vitest.config.ts
├── vendor/                       # drawioバンドル（バージョン固定）
│   ├── viewer.min.js
│   ├── shapes-14-6-5.min.js
│   ├── VERSIONS.md               # 取得元リリースタグ・URL・取得日を記録
│   └── LICENSE-drawio.txt        # Apache-2.0本文＋NOTICE
├── public/
│   ├── characters/               # スプライトシートPNG + manifest.json
│   │   └── manifest.json         # {id,name,sheet,frameW,frameH,frames,anchor,scale,type:"sprite"|"static"}
│   ├── sample/aws-waf-alb-ec2-rds.drawio # 「サンプルを試す」用（architecture.drawioは検証フィクスチャとして併存）
│   └── credits.html              # Kenney等のクレジット（CC0だが礼儀として）
├── tests/
│   ├── fixtures/architecture.drawio.xml   # サンプルXMLフィクスチャ
│   └── core/                     # traversal / timeline / scene / polyline のVitest
└── src/
    ├── main.ts                   # 起動・mxClient.NO_FO設定・画面組み立て
    ├── app/AppState.ts           # 状態機械: empty→loading→ready→playing→exporting
    ├── adapters/
    │   ├── loadDrawioFile.ts     # File→XML文字列（圧縮判定＋pako展開＋検証）
    │   ├── renderDiagram.ts      # GraphViewerラッパ（スクリプトロード完了待ち・fit・zoom固定）
    │   └── GraphViewerAdapter.ts # 内部API依存を封じ込め。全edge→EdgePath[]（モデル座標正規化・方向検証・getState null警報）
    ├── core/
    │   ├── traversal.ts          # 弱連結成分→入次数0起点→DFS辺順序 → TourPlan(JSON)
    │   ├── buildTimeline.ts      # EdgePath[]+TourPlan→TimelineSegment[]（edge/transit/hop/pause/finale）
    │   ├── scene.ts              # 中核: sceneAt(t): Scene 純粋関数
    │   ├── polyline.ts           # 累積長テーブル＋二分探索のpointAtPolyline
    │   ├── rng.ts                # mulberry32 シード付き乱数（決定性の担保）
    │   ├── constants.ts          # 演出定数の一元管理
    │   └── types.ts              # EdgePath / TourPlan / Timeline / Scene / RoutePlanner 型契約
    ├── render/
    │   ├── OverlayRenderer.ts    # canvasオーバーレイ: Scene→描画（Transform注入で画面/GIF共用）
    │   ├── sprites.ts            # スプライト/静止画キャラ描画（コマ・反転・ボビング・影）
    │   └── effects.ts            # 点灯・塗り・波紋・吹き出し・トレイル・終了アクション演出(土煙/喜び等。round11: 紙吹雪は削除)
    ├── player/Player.ts          # rAFクロック（play/pause/seek/speed/loop）
    ├── export/
    │   ├── rasterizeSvg.ts       # 図SVG→静的背景canvas（taint自己検査＋二段フォールバック）
    │   ├── FrameSink.ts          # インターフェース（GIF/将来MP4の差し替え口）
    │   ├── GifSink.ts            # gifenc実装（Worker内: 共通パレット→writeFrame）。退避時はgif.js実装に差し替え
    │   ├── gif.worker.ts         # Viteバンドル対象のWorker本体
    │   └── exportGif.ts          # 全体制御（尺自動フィット・進捗・キャンセル・サイズ表示）
    └── ui/                       # dropzone / charPicker / controls / exportDialog / toast / theme.css
```

## 7. コアデータフロー

```
File (.drawio)
  │ ① loadDrawioFile: text読込 → DOMParser → <mxGraphModel>の有無で圧縮判定
  │    圧縮なら atob→pako.inflateRaw→decodeURIComponent。複数<diagram>は1ページ目＋トースト
  ▼
XML文字列
  │ ② renderDiagram: data-mxgraph divを生成し GraphViewer.processElements()
  │    （viewer/shapesスクリプトのonload完了をPromiseで待ち合わせてから実行）
  │    fit実行後に view.scale / view.translate を記録し、以後ズーム固定
  ▼
graphViewerInstance.graph（ライブmxGraph）
  │ ③ GraphViewerAdapter: XMLの<mxCell edge="1">出現順にidを収集 →
  │    各id: state = graph.view.getState(cell) → state.absolutePoints
  │    → モデル座標へ正規化: p_model = (p_view − translate) / scale
  │    → 方向検証: points[0]がsource頂点中心に近いか比較。逆なら reversed=true で点列反転
  │      （draw.io上で矢印を手動反転したケースの逆走対策。必須実装）
  │    → getStateがnullのエッジはスキップして警告列挙＋件数を画面通知
  ▼
EdgePath[]  { id, label, points[], length, sourceId, targetId, reversed }   ※以降は純粋データ
  │ ④ traversal (core): source/targetで有向グラフ構築 → 弱連結成分分割 →
  │    成分ごとに入次数0ノード（読み順ソート）起点にDFS、辺idを訪問済み管理でpreorder列挙
  │    浮遊エッジ（source/target欠落）は除外せず独立成分として末尾に追加
  │    出力はシリアライズ可能なJSON: TourPlan { version, edgeOrder: string[] }
  ▼
TourPlan（サンプル実測: e1→e2→e4→e7→e10→e12→e3→e5→e8→e11→e6→e9 の12本全網羅）
  │ ⑤ buildTimeline (core): 速度定数から各辺のdurationを算出し、
  │    edge / transit（同一ノード内の接続点移動）/ hop（別ノードへのジャンプ）/
  │    pause（ノード到達）/ finale を時間軸に敷き詰める
  │    サンプル実測: 12 edge ＋ 4 transit ＋ 7 hop
  ▼
Timeline { segments[], totalDuration }
  │ ⑥ 再生: Player(rAF) → t → sceneAt(t) → OverlayRenderer.draw(scene, previewTransform)
  │ ⑦ GIF: exportGif → 各フレーム時刻 t_i → sceneAt(t_i) → 背景canvas + OverlayRenderer.draw(scene, exportTransform)
  │        → ImageData → Worker(gifenc) → Blob → ダウンロード
  ▼
画面アニメーション ／ animated.gif
```

要点は、⑥と⑦が同一の`sceneAt(t)`と同一の描画関数を、Transform（scale/offset）だけ差し替えて使うことである。「プレビューで見たものがそのままGIFになる」ことを構造的に保証する。

サンプルの巡回遷移（机上検証済み・テスト不変条件）:

```
e1 →(transit)→ e2 →(transit)→ e4 →(hop)→ e7 →(hop)→ e10 →(transit)→ e12
→(hop)→ e3 →(transit)→ e5 →(hop)→ e8 →(hop)→ e11 →(hop)→ e6 →(hop)→ e9
```

transitは4回（e1→e2、e2→e4、e10→e12、e3→e5。前辺のtargetと次辺のsourceが同一ノード）、hopは7回（e4→e7、e7→e10、e12→e3、e5→e8、e8→e11、e11→e6、e6→e9）。

## 8. アニメーションエンジン

### 8.1 中核: `sceneAt(t)` 純粋関数

```ts
type Scene = {
  actor: { x: number; y: number; facing: 1 | -1; spriteFrame: number;
           squash: number;        // ジャンプ離着陸の縦横比 1.0=通常
           airborne: boolean };
  activeEdgeId: string | null;
  edgeProgress: Map<string, number>;   // 各エッジの走破率 0..1（点灯・塗り用）
  balloons: Array<{ actorIndex: number; text: string; x: number; y: number; alpha: number }>; // round11: 全actor分（旧balloon単数から改訂）
  pulses: Array<{ nodeId: string; age: number }>;      // ノード到達波紋
  trail: Array<{ x: number; y: number; alpha: number; r: number }>;
};
function sceneAt(t: number, timeline: Timeline, seed: number): Scene;
```

- 副作用ゼロ・状態ゼロ。同じtを何度呼んでも同じSceneが返る。シーク・GIF・ループの全てが自動的に正しくなる
- パーティクル等の乱数は全てmulberry32のシード付きPRNGを、発生時刻をキーに都度初期化して計算する（spawn時刻を量子化 → seed = baseSeed ^ hash(spawnTime)）。乱数演出でも決定的
- スプライトのコマは時間でなく移動距離で決める: `frame = floor(走行累計距離 / STRIDE_PX) % コマ数`（STRIDE_PX=24）。速度を変えても足と地面が滑らない

### 8.2 タイムライン構造

```ts
type TimelineSegment =
  | { kind: 'edge';    edge: EdgePath; t0: number; t1: number }
  | { kind: 'pause';   nodeId: string; at: Pt; t0: number; t1: number }        // ノード到達の間
  | { kind: 'transit'; nodeId: string; from: Pt; to: Pt; t0: number; t1: number } // 同一ノード内の接続点移動
  | { kind: 'hop';     from: Pt; to: Pt; t0: number; t1: number }              // 別ノードへのジャンプ
  | { kind: 'finale';  t0: number; t1: number };                               // 完走演出
```

- transitとhopの判定は接続点の距離ではなくノードidの比較で行う。前辺のtargetIdと次辺のsourceIdが同一ならtransit、異なればhop。浮遊エッジ（id欠落）間のみ点距離>2pxでhop扱い。座標の微差で判定すると、同一ノード通過時にも接続点が離れているため（サンプルではe1着点とe2発点が約70px差）全遷移がジャンプになり体感がブツ切りになる。transitはキャラがノードの上を歩いたまま直線移動する短い区間（duration = clamp(距離/240, 0.2, 0.5)秒）として描き、移動の連続感を保つ
- 速度正規化: `edgeDuration = max(length / PIXELS_PER_SECOND, MIN_EDGE_DURATION)`（PIXELS_PER_SECOND=120、MIN=0.45s）
- エッジ内は両端smoothstep（出発0.15s加速・到着0.15s減速）。等速の機械感を消す
- 折れ線上の位置は区間長の累積表から二分探索で求める自作`pointAtPolyline(length)`。進行方向は現在区間の単位ベクトル
- サンプルの1周: エッジ走行＋ホップで約38秒、ノード停止（12回×0.3s）・フィナーレ込みで約45秒（1x時）

### 8.3 再生制御（Player）

- `performance.now()`基準の論理クロック。`speed`倍率（0.5x/1x/2x）はクロック進行にのみ作用（sceneAtは不変）
- play / pause / seek(t) / ループ（totalDurationで折り返し）
- シークバードラッグ中は`pause`状態で`sceneAt(dragT)`を都度描画（スクラブ）

### 8.4 キャラの向き

- orthogonal図が主対象のため「回転させず反転のみ」: 水平移動で`facing`を更新（scaleX(-1)）、垂直移動中は直前のfacingを維持
- 静止画キャラ（Cube Pets・ユーザー画像）: sin波ボビング（周期0.4s・振幅3px）＋進行方向へ8°の傾き＋足元に楕円影。1枚絵でも走って見せる（round14: 左向き素材のCube Petsは右移動時に`baseFacing:-1`由来の水平反転も掛かる。§26参照）
- 設定オブジェクトに`rotationMode: 'flip' | 'tangent'`の枠を残す（MVPは'flip'固定）

## 9. 演出仕様

★=MVP必須、☆=MVPに入れるが後回し可（実装はM5、時間が許す範囲）。

| 演出 | 仕様 | 優先 |
|---|---|---|
| 走行エッジ点灯 | 走行中エッジをAWSオレンジ`#FF9900`・線幅+2px・外側グロー(blur 6px)でオーバーレイ描画。キャラ位置までの部分のみを描く（線が「引かれていく」） | ★ |
| 走破済みの塗り残し | 走破済みエッジは薄いオレンジ(alpha 0.45)で定着。図全体が進捗を語る。ループ先頭でリセット | ★ |
| ノード到達ぽよん | 到達時0.3s停止。対象ノード位置に波紋リング（半径20→48px・alpha 0.8→0）＋ノード中心にscale 1→1.18→1のパンチ風ハイライト（easeOutBack 0.35s） | ★ |
| ラベル吹き出し | エッジ走行開始0.15sでキャラ頭上にエッジラベル（「質問」「A2A (SigV4)」等）を白吹き出しでポップ→追従→終了0.2sフェード。図の意味が読めるデモになる | ★ |
| エッジ間ジャンプ | hop区間を0.5sの放物線（高さ=min(80px, 距離×0.25)）。離陸squash(1.0→0.85)・滞空stretch(1.1)・着地squash＋着地点に土煙パーティクル4粒 | ★ |
| パーティクルトレイル | キャラ後方に4粒（寿命0.6s・半径8px→0・alpha 0.5→0）。色はキャラごとのテーマ色 | ★ |
| 完走フィナーレ | 最終エッジ到達で終点に1.8s静止→ループ再開（round11: 紙吹雪・「Loop」バッジは削除。§24参照） | ★ |
| UIテーマ | ダークステージ＋図はホワイトカードで浮かせる(影 0 8px 32px)。コントロールはガラスモーフィズム | ★ |
| スポットライト | 図全体に半透明ダーク膜(alpha 0.35)を掛け、走行エッジ経路とキャラ周囲を`destination-out`でくり抜く。トグルON/OFF。GIF書き出し時はファイルサイズ増の注意書きを表示 | ☆ |
| 書き出し進捗の遊び | GIF生成中、進捗バーの上を選択中キャラのミニ版が歩く | ☆ |

演出定数は `src/core/constants.ts` に一元化する（PIXELS_PER_SECOND=120 / MIN_EDGE_DURATION=0.45 / NODE_PAUSE=0.3 / HOP_DURATION=0.5 / STRIDE_PX=24 / TRAIL_COUNT=4 …）。調整＝定数変更だけで済む形にし、デモ直前のチューニングを容易にする。

プリセットキャラは5種（round14でKenney「Cube Pets」の静止画5体へ全面差し替え。詳細は§26参照）。`manifest.json`駆動でキャラ追加はPNG+JSON1行（`sheet`にPNGパスを指定するだけの構成に統一。手続き生成キャラは廃止済み）。ユーザーアップロード画像は`type:"static"`として同じパイプラインに乗せる（FileReaderでdata URL化・最大2MB・128pxに縮小・足元影を自動付与）。

## 10. GIF書き出し

### 10.1 パラメータ

| 項目 | 既定 | 選択肢 | 備考 |
|---|---|---|---|
| 幅 | 800px（高さはアスペクト比から偶数丸め。サンプルは約800×510） | 480 / 800 / 1280 | 上限1280px |
| fps | 10 | 33.3 / 5 / 10 / 20 | GIFのdelayは10ms単位のため、10fps=delay100msちょうどでタイミング誤差ゼロ。プリセットは全て10ms単位に整合する値（30/200/100/50ms）のみとし、12fps（83.3ms→80ms丸めで約4%速くなる）は採用しない。33.3fps（=100/3。round: 滑らかさ重視の選択肢として最上位に追加）はdelay=30msちょうどで同様に誤差ゼロ。UIには「滑らかになる分、ファイルサイズが大きくなります」と軽い注記を表示する |
| 尺 | 1周ぴったり（ループGIF、repeat=∞） | 上限30秒 | サンプルは1周約45秒のため上限を超える。「再生速度を1.5倍に上げて30秒に収めますか？」と自動フィットを提案する（既定サンプルでも発動する正常系として設計）。決定的計算のため速度倍率換算のタイムライン再サンプリングだけで完結し、画質・整合性に影響しない |
| パレット | 128色・rgb444・ディザなし | 最大256色 | 背景1枚＋等間隔サンプル5フレームの合成ピクセルからquantizeを1回だけ実行し全フレーム共用（フラット図はこれで十分・高速） |

### 10.2 パイプライン

1. 背景ラスタライズ（1回だけ・二段フォールバック）: 図のSVGを`XMLSerializer`→`encodeURIComponent`のdata URL→`<img>`→offscreen canvasへdrawImage。`mxClient.NO_FO=true`によりforeignObject非含有の想定だが、描画直後に`getImageData(0,0,1,1)`のtry/catchでtaint自己検査を必ず行う。①成功なら最高忠実度の原本を採用。②汚染検出時のみ、SVG内のforeignObjectをx/y/width/heightとtextContentから復元したSVG `<text>`+`<tspan>`に置換して再ラスタライズ。③それでも失敗なら理由の説明付きエラー表示（白画面にしない）
2. フレーム合成ループ: `for i in 0..N-1: t = i/fps → sceneAt(t) → 背景copy + OverlayRenderer.draw(scene, exportTransform) → ImageData`。10フレームごとに`await requestAnimationFrame`でUIスレッドに制御を返し、進捗更新とキャンセル判定を確実に動かす
3. エンコード（Worker）: ImageDataを`postMessage`(transferable)でWorkerへ。Worker内でgifencの`applyPalette`→`writeFrame(delay=1000/fps)`。delayは10fps時に100msちょうどとなり、プレビューとGIFの再生速度が完全一致する
4. 進捗表示: フレーム合成0→80%＋エンコード80→100%の2相。キャンセルボタン付き（Worker terminate＋ループ中断）
5. 完了 → `Blob`→`URL.createObjectURL`→自動ダウンロード（ファイル名: `{元ファイル名}_runner.gif`）＋生成されたファイルサイズを画面表示（例: 「3.2 MB」）

FrameSinkインターフェースは `begin(w,h,fps)` / `addFrame(imageData,delayMs)` / `finish(): Promise<Blob>`。MVPはgifenc実装（GifSink）のみだが、gifencに問題が出た場合は同じインターフェースでgif.js実装に差し替える（gif.jsのworkerScriptはpublic/へのコピーで配置）。将来のMP4書き出しも同じ差し替え口に載る。

サンプル想定の実負荷: 30秒×10fps=300フレーム・800×510px。gifencのREADME実測値（1024²×150フレームで2〜5秒）から、エンコードは概ね5〜10秒、ファイルサイズ数MB見込み。

## 11. エラー処理

方針は「白画面にしない」。すべての異常系でユーザーに状況を説明し、可能な限り処理を続行する。

| ケース | 検出 | 挙動 |
|---|---|---|
| 壊れたXML | DOMParserの`parsererror` / `mxGraphModel`不在 | トースト「.drawioファイルとして読み込めませんでした」＋ドロップ画面へ復帰 |
| 圧縮ファイル | `querySelector('mxGraphModel')`が無くテキストのみ | pako.inflateRawで展開（正常系として透過処理）。展開失敗時のみエラー |
| 複数ページ | `<diagram>`要素が複数 | 1ページ目を採用しトースト「1ページ目を表示しています」（ページ選択はMVP外。loadDrawioFileは`diagrams[]`を返す形にし、MVPは`[0]`固定） |
| エッジ0本 | 抽出結果が空 | 図は静的表示し「アニメーションできる矢印がありません」＋再生/書き出しボタン無効化 |
| 浮遊エッジ（source/target欠落） | 属性欠落 | absolutePointsは取得できるため除外せず巡回対象に含める（独立成分として末尾に追加） |
| getStateがnullのエッジ | GraphViewerAdapterで検出 | 該当エッジをスキップし、件数を画面通知（「N本の矢印を読み込めませんでした」）。console.warnで対象idを警告列挙し、内部API破壊の早期警報とする |
| 方向逆転エッジ | absolutePoints始点とsource頂点中心の距離比較 | 自動で点列反転（`reversed`フラグ）。ユーザーには見せない |
| 純サイクル成分（入次数0なし） | traversalで検出 | 左上に最も近いノードを起点に採用（読み順ヒューリスティック） |
| 巨大図面 | エッジ>80本 or 図面積>6000×6000px | 警告トースト＋書き出し解像度の自動引き下げ提案。処理は続行 |
| 非対応形状 | viewerが未知shapeを矩形フォールバック描画 | そのまま許容（エラーにしない）。shapes-14-6-5.min.jsのonload完了待ちを徹底しアイコン未解決を予防 |
| キャラ画像不正 | 形式（PNG/JPEG/WebP以外）/2MB超 | 選択パレット上にインラインエラー表示 |
| canvas taint | 書き出し前の自己検査 | 10.2の二段フォールバック。最終失敗時は原因の説明付きエラー |
| GIF尺超過 | totalDuration/speed > 30秒 | 自動速度フィット提案（10.1）。サンプルでも発動する正常系 |

## 12. テスト戦略

core層は純粋関数のみで構成されるため、Vitestでユニットテストを行う。`tests/fixtures/architecture.drawio.xml`（サンプルXML）と、そこから抽出した`EdgePath[]`スナップショットをフィクスチャとして使う。

必須テストケース（本設計の実測値を期待値として固定）:

- traversal: サンプルの辺順序が `[e1,e2,e4,e7,e10,e12,e3,e5,e8,e11,e6,e9]` であること（全12エッジ網羅・重複なし）
- buildTimeline: セグメント数が EdgeStep=12・HopStep=7・TransitStep=4 であること（hop/transitの判定regression防止）
- buildTimeline: エッジ走行＋ホップの合計が約38秒@120px/s（許容誤差±10%）であること
- sceneAt: 同一t・同一seedで2回呼んで深い等価であること（決定性）。シーク前後・ループ跨ぎでも同一
- polyline: pointAtPolylineの境界値（length=0、全長、区間境界ちょうど）
- 方向検証: 点列を人工的に反転したフィクスチャで`reversed=true`が立ち、走行方向が矢印と一致すること

adapters層・render層はブラウザ実機での目視確認（マイルストーンごと）とし、MVPでは自動化しない。

## 13. 将来拡張（MVPスコープ外・差し込み口のみ確保）

| 拡張 | 差し込み口（MVPで用意しておく構造） |
|---|---|
| MP4書き出し | FrameSinkインターフェース。将来`Mp4Sink`（WebCodecs+mp4-muxer/Mediabunny）を追加してもフレーム生成側は無変更 |
| 経路指定UI | TourPlanはシリアライズ可能なJSONで、`buildTimeline(paths, tourPlan)`は注入引数。将来「エッジをクリックして順序指定」UIが同じ引数に配列を渡すだけ。経路設定の保存/共有もJSONのまま可能 |
| 複数キャラ同時 | **実装済み（M6。round7で交互ノードのラウンドロビン化を追加）**。`Scene.actors[]`（`actor`は`actors[0]`と参照一致のまま存置）。`sceneAt(t, timeline, seed, actorCount, actorOffsets?)`が時間オフセット再生でN体分を計算し、描画側(OverlayRenderer)がループで処理する。`actorOffsets`省略時は1本のタイムライン上を`t - i*totalDuration/actorCount`の等間隔で計算する（順番モード・交互モードでactorCount===1のときの周回ごとの枝切替）。交互ノード×actorCount>1では`buildLaneRuntimes`が並行トラックごとに`actorOffsets`を事前計算し「1体ずつ交互に別の枝へ」を実現する（第22章参照）。UIはプレイヤーバーのトラフィック数スライダー（1〜10、既定1）。GIF書き出しも`sceneAt`経由で自動追従 |
| 演出テーマ切替 | effects.tsの各演出は`EffectTheme`（色・粒数・波紋径）を受け取る構造にし、「サイバー」「ゆるかわ」等の差し替え口を確保 |
| ページ選択 | loadDrawioFileが`diagrams[]`を返す形（MVPは`[0]`固定） |
| キャラの接線回転 | `rotationMode: 'tangent'`の設定枠（MVPは'flip'固定） |
| サーバーオフロード | core層のDOM非依存規律により、重い書き出しをNode.jsでcore再利用して実行する余地を残す |

## 14. 実装マイルストーン

スコープ規律として、演出フルセットより先に「走る」（M2）と「GIFが出る」（M3）を通す。エンドツーエンドの成立を最優先し、演出（M4）はその後に積む。gifenc・スプライト素材調達・全演出を同時着手しない。

### M1: 図が正しく描けて、経路が取れる（土台）

- Viteスキャフォールド／vendor同梱＋VERSIONS.md作成／`mxClient.NO_FO=true`の実機検証（本家描画と目視比較）／D&Dロード＋pako展開／GraphViewer描画（fit・ズーム固定）／GraphViewerAdapter（抽出・モデル座標正規化・方向検証・getState null警報）
- デバッグオーバーレイ: 12本の折れ線と巡回順序番号を図上に重畳表示
- 完了条件: サンプルがAWS4アイコン・日本語ラベル込みで本家同等に描画される。e1〜e12の経路折れ線と巡回順序が図上に可視化され、順序が`e1,e2,e4,e7,e10,e12,e3,e5,e8,e11,e6,e9`と一致する。NO_FO描画の劣化有無が判定済み（劣化ありなら二重レンダリング方式への切替を決定済み）

### M2: キャラが走る（最小の感動）＋coreテスト

- traversal／buildTimeline（transit/hop判定含む）／sceneAt(t)／OverlayRenderer／Player（play・pause・seek・速度）／プリセットキャラ1種（スプライト歩行・反転・距離連動コマ）／transit（歩き渡り）／hop（放物線＋squash/stretch）
- 第12章のVitestテスト一式（traversal・timeline・scene・polyline・方向検証）
- 完了条件: サンプルで全12エッジを矢印の向きどおりに巡回し、同一ノード内は歩いて渡り、行き止まりからは放物線ジャンプで次エッジへ移る（transit=4回・hop=7回）。シークバーの任意位置スクラブで状態が完全再現される。`vitest run`が全件グリーン

### M3: GIF書き出し（エンドツーエンド成立）

- 冒頭にスパイク2件を最優先実施: (a) SVG data URLのdrawImageブラウザ差異（Chrome/Safari/Firefox、日本語フォント含む）、(b) gifenc Worker動作確認（NGならgif.jsへ即時退避を判断）
- rasterizeSvg（taint自己検査＋二段フォールバック）／FrameSink＋GifSink（Worker）／書き出しダイアログ（幅・fps=既定10・尺・自動速度フィット提案）／進捗2相表示・10フレームごとrAF・キャンセル／ダウンロード＋ファイルサイズ表示
- 完了条件: サンプルから800px/10fpsのループGIFが生成・ダウンロードでき、プレビューと見た目・再生速度が一致する（delay=100ms誤差ゼロ）。日本語ラベルが正しく写る。自動速度フィット提案がサンプルで発動し、承諾すると30秒に収まる。キャンセルが即座に効く

### M4: 演出★フルセット＋キャラ拡充（デモ映えの完成）

- 着手前にKenneyアセット選定（itch.ioで実物のフレーム数・向きを確認）
- 点灯・塗り残し・ノードぽよん波紋・ラベル吹き出し・トレイル・土煙（round11: 紙吹雪は削除。§24参照）／ダークステージUIテーマ／プリセット4種＋ユーザー画像アップロード（影・ボビング）
- 完了条件: ★演出の全てがプレビューとGIFの両方で動作し、スクラブでも完全再現される。キャラ切替が走行中に即反映される。ユーザーPNGアップロードキャラが影・ボビング付きで走る

### M5: 堅牢化・☆演出・配布準備

- 第11章のエラー処理一式／Chrome・Safari・Firefox実機確認／`vite build`成果物をローカル静的サーバ＋S3想定パスで確認／README（vendor取得手順含む）・LICENSE/NOTICE・クレジットページ
- 時間が許せば☆演出（スポットライト・進捗バーのミニキャラ）を追加
- 完了条件: 壊れたXML・圧縮ファイル・エッジ0本の3ケースが安全に処理される（白画面なし）。ビルド成果物が外部ネットワークなしの静的サーバ単独で完全動作する。ライセンス文書一式が同梱されている

## 15. リスクと対策

| リスク | 対策 |
|---|---|
| `graphViewer.graph`/`absolutePoints`は非公式内部API | vendor同梱でバージョン固定し、VERSIONS.mdに取得元タグ・URL・取得日を記録。更新は明示的な再検証作業としてのみ実施。依存はGraphViewerAdapter 1ファイルに封じ込め、getState nullの警告列挙を早期警報とする。M1の最初に成立検証 |
| `mxClient.NO_FO=true`での描画劣化（HTMLラベルの装飾等） | M1で本家描画と目視比較。問題があればプレビューはFOあり・書き出しのみFO無しの二重レンダリングに切替（renderDiagramに引数を用意）。さらに書き出し時のtaint自己検査＋サニタイズ再ラスタライズの二段フォールバックを常設 |
| SVG data URLのdrawImageブラウザ差異（Firefox既知バグ・Safariフォント） | M3冒頭に3ブラウザのスパイクを最優先で実施。日本語はシステムフォント描画のため原理上は写るが実機確認必須 |
| gifencがexperimental | FrameSink抽象の背後に隠蔽。M3スパイクで問題があれば、進捗イベント込み・箱出しWorker動作が確実なgif.jsへ即時差し替え（同じImageData入力） |
| GIFファイルサイズ肥大（キャラ移動で差分域が大きい） | パレット128色・10fps・幅800pxを既定に。スポットライトONは差分が増えるため書き出しダイアログで注意書き。完了時にサイズを表示しユーザーが判断できるようにする |
| 1周が長すぎてGIF上限超過（サンプル実測: 1周約45秒） | 自動速度フィット提案を正常系として実装（サンプルでも発動する）。決定的計算のため速度換算の再サンプリングだけで完結 |
| Kenney素材の実物仕様が未確認（フレーム数・向き） | M4着手前にアセット選定を先行。manifest.json駆動なので差し替えは軽微 |
| 巡回順序が図の「意味的な流れ」と食い違う可能性 | MVPはDFS準拠と割り切り、シークバー目盛り＋ラベル吹き出しで「今どこか」を常に可視化して違和感を緩和。本質対応は将来の経路指定機能 |
| 演出のスコープ膨張 | ★/☆の段階分けを厳守し、M2（走る）→M3（GIF）を先に通す。演出定数の一元化でチューニングコストを抑える |

## 16. 設計判断の理由（代替案と却下理由）

- キャラをDOM要素＋CSSアニメでなくcanvasオーバーレイに一本化: CSS steps()の方が実装は楽だが、GIF書き出しと画面再生で描画コードが分岐し「見た目の一致」が保証できなくなるため却下。sceneAt(t)＋単一描画関数がこの設計の生命線
- 経路はSVG `<path>`の`getPointAtLength`でなくabsolutePoints折れ線を自作補間: orthogonalエッジは折れ線で完全表現でき、DOM非依存の純粋計算にできる（テスト・Worker・将来のサーバーオフロードに有利）。rounded=1の角丸弧との誤差は数px以下で視認不能と判断（サンプルは全エッジrounded=0）
- 座標をモデル座標系に正規化してTransform注入: プレビュー（viewのscale/translate）と書き出し（exportスケール）を同一コードで扱うため。ズームを固定する簡略化とセット
- hop/transitをノードid比較で分離: 接続点の座標差だけで判定すると同一ノード通過でも全てジャンプになり移動の連続感が失われる（審査で指摘された案1の欠陥）。ノードidで意味的に判定し、同一ノード内は歩き渡り、別ノードへは放物線ジャンプという自然な使い分けにした
- fps既定を10に（勝者案の12から変更）: GIFのdelayは10ms単位であり、10fps=100msちょうどで誤差ゼロ。12fpsは83.3ms→80ms丸めで再生が約4%速くなり、プレビューとGIFの速度一致が崩れるため既定から外した。プリセットも10ms整合値（5/10/20）のみとする
- coreのDOM非依存＋GraphViewerAdapter封じ込め（案3から採用）: viewer.min.jsの内部API依存という最大の構造リスクを1ファイルに局所化し、心臓部（巡回・タイムライン・シーン計算）をテスト可能な純粋データの世界に置く。案3のフル4層＋Reactは1画面MVPには過剰のため、層分離の規律だけを軽量に取り込んだ
- 演出を定数テーブル＋シード付き乱数で構成: デモ直前の微調整と、GIF/シークの完全再現性を両立するため

## 17. 推奨タスク分担

- luna-coder: M1→M2→M3→M4→M5の実装（この順で。各Mが独立に動作確認可能）。Kenneyアセットの選定・トリミングはM4冒頭で担当
- yui-debugger: M1のNO_FO検証、M3冒頭のtaint/ブラウザ差異/gifencスパイク（リスク上位の早期潰し）、M2のVitestテスト整備支援
- shion-checker: 各マイルストーン完了時の目視確認（特にM2のスクラブ再現性、M3のプレビュー/GIF一致と3ブラウザ確認、M4の演出品質）
- tsubaki-reviewer: M2完了時（エンジン中核＋テスト）とM3完了時（書き出しパイプライン）の2回レビュー

## 18. 完了条件

- [ ] サンプル `./architecture.drawio` をドロップすると1秒以内にキャラが自動で走り出す
- [ ] 全12エッジを矢印の向きどおりに `e1→e2→e4→e7→e10→e12→e3→e5→e8→e11→e6→e9` の順で巡回し、同一ノード内の接続点間（4箇所）は歩いて渡り、行き止まり等（7箇所）は放物線ジャンプで移る
- [ ] 点灯・塗り残し・ぽよん波紋・吹き出し・トレイルの★演出がプレビューで動作する（round11: 紙吹雪は削除。§24参照）
- [ ] シークバーの任意位置へのスクラブで演出込みの状態が完全再現される
- [ ] 再生/一時停止/速度変更（0.5x/1x/2x）が動作する
- [ ] プリセット4キャラの切替とユーザーPNGアップロードが動作する
- [ ] 800px/10fps（delay=100ms誤差ゼロ）のループGIFがダウンロードでき、プレビューと見た目・再生速度が一致し、日本語ラベルが正しく写る。完了時にファイルサイズが表示される
- [ ] サンプルで自動速度フィット提案が発動し、承諾するとGIFが30秒に収まる
- [ ] `vitest run`が全件グリーン（巡回順序・EdgeStep=12/HopStep=7/TransitStep=4・sceneAt決定性・方向検証を含む）
- [ ] 壊れたXML・圧縮.drawio・エッジ0本の図が安全にハンドリングされる（白画面にならない）
- [ ] `vite build`の成果物が静的サーバ単独（外部ネットワークなし）で完全動作する
- [ ] vendor/VERSIONS.md、Apache-2.0（drawio）のLICENSE/NOTICE、クレジットページが同梱されている

## 19. round4: ノード直接操作＋レーン別設定（RouteConfig v2.1）

round3のレーン+交互分岐モデルを土台に、キャンバス上のノードを直接クリックして経路編集できる
機能（機能A）と、サイドバーをレーン別設定（キャラ/速度/トラフィック数）のアコーディオンへ
作り直す機能（機能B）を追加した（破壊的変更）。

- **RouteConfig v2.1**: `LaneDef`に`speed`（既定1）・`actorCount`（既定`DEFAULT_TRAFFIC_COUNT`）を、
  `RouteConfig`に`excludedNodeIds`（既定空集合）を追加。`defaultRouteConfig`/`addLane`がこれらの
  既定値を生成する唯一の入口。
- **ノード除外（機能A）**: `excludedNodeIds`は`disabledEdgeIds`とは独立した集合として保持する。
  実効通行禁止は`disabledEdgeIds ∪ {接続ノードがexcludedNodeIdsに含まれるエッジ}`
  （`edgeTouchesExcludedNode`で判定を一元化）。復帰時はexcludedNodeIdsから外すだけで、各エッジは
  自身のdisabledEdgeIdsの状態へ正確に戻る（手動チェック状態を上書きしない）。
- **レーン速度（機能B）**: `scaleTimeline(timeline, 1/lane.speed)`でTimeline全体（edge/pause/
  action/finale全セグメントのt0/t1/totalDuration）を一様スケールしてから焼き込む。scene.ts・
  Player・exportGifは無変更で追従し、GIFにも自動反映される。**意図的な仕様**として、pause/action/
  finaleも一様スケールされるため、速度5xではNODE_PAUSE(0.3s)が0.06sになり「ぽよん」演出（波紋・
  パンチ）がほぼ視認できなくなる。視覚上は軽微だが把握しておくこと。
- **レーン別トラフィック数**: `actorCount`は基本的にtimelineに影響しない（`sceneAt`の引数としてのみ使う）
  ため、変更時は`rebuildRoute({ preservePlayhead: true })`で再生位置を維持する（速度・除外・交互・D&D等の
  他の変更は従来どおり`seek(0)`）。**round7の例外**: 交互ノードを持つレーンは`actorCount`が1⇔2以上を
  跨ぐとラウンドロビン分割の有無が切り替わり、連結(V×T)⇔並行(T)でtimelineの尺そのものが変わりうる
  （第22章参照）。この場合も`preservePlayhead`自体は維持するが、`player.seek()`のwrapで安全側に
  収まるだけで「同じ地点」までは保証しないベストエフォートになる。
- **キャンバス直接操作**: `extractNodeGeometries`（GraphViewerAdapter）がロード時にノード矩形
  （モデル座標）を1回だけ抽出し、`hitTestNode`（面積最小優先の純粋関数）でクリック判定する。
  クリックとドラッグパンは移動量`CLICK_DRAG_THRESHOLD_PX`(5px)で区別する。選択中ノードは
  `NodePopover`（除外トグル・交互トグルの2ボタン）をノード近傍に表示し、除外ノード・選択ノードは
  `DebugOverlay`がデバッグ表示のON/OFFと独立に常時グレーアウト/選択枠を描画する（GIF非反映。
  プレビュー専用の注釈レイヤー）。
- **トラフィックスライダー撤去**: 全レーン共通のツールバースライダー（`trafficCount`/
  `setTrafficCount`）を撤去し、`RoutePanel`のレーン別設定行に一本化した。
  `window.__dr.route`に`setNodeExcluded`/`setLaneSpeed`/`setLaneActorCount`を追加し、
  `window.__dr.nodeGeometries`/`window.__dr.selectNode`をE2E用に追加した。

## 20. round4: 複数シート（drawioの複数&lt;diagram&gt;）対応

`loadDrawioFile`は元々全`<diagram>`を`DiagramEntry[]`として展開済みだったが、`main.ts`が
`diagrams[0]`固定＋「1ページ目を表示しています」トーストでお茶を濁していた。ステージ上部の
タブバー（`SheetTabs`）で全ページを切替表示できるようにし、シートごとに経路編集
（RouteConfig v2.1）・ズーム（ViewState）を独立保持する（round3/round4機能A/Bのレーン・
交互分岐・ノード直接操作の仕組みには一切手を入れない）。

- **遅延レンダリング＋インスタンス保持**: 全シート事前レンダリングは`renderDiagram`の`fit()`が
  可視・実寸のcontainerを要求するため不可。初回アクティブ化時にのみ`renderSheet()`でGraphViewerを
  描画し、以後は`.dr-diagram.dr-sheet-hidden`（`opacity:0`＋`pointer-events:none`＋`inert`。
  **`display:none`は禁止** — vendorのwindow resizeリスナがoffsetWidth=0のcontainerで発火する
  事故を避けるため。**`visibility:hidden`も禁止** — round13で、mxGraphがセル`<g>`へインラインで
  書く`visibility:visible`に継承で負けて旧シートの図形が残るバグを修正した。ベンダーが描いた
  DOMは、子孫が上書きできない`opacity`で隠すこと）で退避したまま
  インスタンスを保持する。切替は表示切替＋`rebuildRoute()`/`applyViewState()`の再実行だけで済み、
  container幅変化によるfitのscale/translateずれ（＝キャッシュ済みedgePathsの無効化）を避ける。
- **シート状態**: `SheetState { entry, rendered: RenderedSheet | null, routeConfig, viewState }`。
  `rendered`（`RenderedSheet`）は`diagramEl`/`graph`/`destroy`/`edgePaths`（jumpWindows焼き込み済み）
  /`transform`に加え、round4機能Aの`nodeGeometries`/`nodesWithEdges`/`nodeLabels`もシート単位で
  保持する。`currentEdgePaths`等の`current*`変数群は「アクティブシートの作業ビュー」として存続し、
  `rebuildRoute()`/`applyViewState()`の先頭で毎回`sheets[activeSheetIndex]`へ書き戻す（同期点2行）。
  この方式により、レーン操作・ノードクリック等の既存コールバック群は一切無変更でシート対応した。
- **選択状態のシート非依存化**: `selectedNodeId`・`NodePopover`はシート切替のたびに必ずクリアする
  （ノードidはシート間で衝突しうるため。`hoveredEdgeId`と同じ扱い）。
- **競合制御**: シート切替（`activateSheet`）とファイル再ロード（`destroyAllSheets`）は
  `sheetLoadGeneration`という1つの世代トークンを共有する。`destroyAllSheets`も加算するため、
  「シートB切替待機中にファイルを再ロードする」ケースも同じ仕組みで弾ける。加えて
  `sheetTabs.setEnabled(false)`でタブ連打自体を塞ぎ、同一シートへの多重呼び出し
  （`__dr.setActiveSheet`経由等）は`renderingSheets`集合でガードする。
- **通知の使い分け**: 警告バナー（`.dr-warning`）は「現在アクティブなシートの状態」を表す持続表示
  のため切替のたびに更新する。エッジ0本・巨大図面のトーストは初回アクティブ化時のみ（タブ往復の
  たびに再表示するとスパムになるため）。
- **GIF書き出し**: 表示中（アクティブ）シートのみが対象（`exportGif`の入力が`current*`由来のため
  自動的にそうなる）。複数シート時は`sheetFileNameBase`（`src/core/sheets.ts`。純粋関数）が
  ファイル名を`{base}-{シート名}`にする（シート1枚なら`base`のまま）。
- **タブバー**: `SheetTabs`（`src/ui/sheetTabs.ts`）はシート1枚以下で`root.hidden = true`にし、
  従来と同じ見た目・挙動を維持する。
- **`window.__dr`拡張**: `sheets: { count, activeIndex, names }`、`setActiveSheet: (index) => Promise<void>`
  を追加。既存フック（`edgePaths`/`warnings`/`timeline`/`laneTimelines`/`route`/`view`/
  `nodeGeometries`/`selectNode`）は「アクティブシートを指す」契約に統一した。
- **複数ページ通知の責務移動**: `loadDrawioFile`の「1ページ目を表示しています」警告は廃止し、
  複数ページ時のトースト（「Nページの図面です。上部のタブで切り替えられます。」）は`main.ts`が
  受け持つ（アダプタは純データ返却に徹する）。

## 21. round5: 分岐スイッチの4モード化（順番/交互/同時/枝限定）＋終了アクション「待機」

round3の交互分岐（`alternatingNodeIds`のON/OFF）を、分岐ノード（出次数2以上）ごとの
`BranchMode`（`RouteConfig.branchModes: ReadonlyMap<string, BranchMode>`。キー無し='sequential'）
へ拡張し、4モードを選べるようにした（破壊的変更。v2.1→v3）。

```ts
export type BranchMode =
  | 'sequential'      // 順番に流す（既定・従来のDFS順全枝走行。1トラック内で全枝を順に辿る）
  | 'alternate'       // 交互に流す（actorCount===1はバリアント直列連結で周回ごとに枝が切り替わる。
                       // actorCount>1は round7のラウンドロビン化により「1体ずつ交互に別の枝へ」。第22章参照）
  | 'simultaneous'    // 同時に流す（round5新規。分岐点でキャラが枝数分に分裂し、並行して走る）
  | { only: string };  // 指定枝(edgeId)だけ流す（round5新規。非選択枝と専属下流は走行対象外）
```

### 合成則（`src/core/lanes.ts`）

`buildLaneRuntimes`は候補エッジ（disabled/ノード除外反映後の`candidateEdges`）から、以下の順で
レーンのランタイム（`LaneRuntime`）を構築する。

1. **only解決**: `resolveOnlyChoices`が`{ only: edgeId }`ノードのうち、edgeIdがそのノードの
   実在する出エッジを指すものだけを`onlyChoices`として採用する（陳腐化idは黙って全枝
   フォールバック＝`resolveRouteState`の無効選択フォールバックと同じ原則）。
   `resolveRouteState(candidateEdges, ∅, onlyChoices)`で非選択枝とその専属下流を除いた
   `runnableEdges`を得る（onlyChoicesが空なら`candidateEdges`そのまま。回帰ゼロ）。
2. **番号付け**: `computeLaneNumbering`は`runnableEdges`上で、'alternate'・'simultaneous'の
   グループ（出次数>=2のノード）の枝が同一巡回番号を共有するよう採番する。onlyの選択枝は
   `runnableEdges`の時点で1本に絞られているため通常採番される。
3. **交互バリアント数V**: `countVariants`は'alternate'ノードのみを対象に`lcm(k_1..k_m)`
   （上限`ALTERNATING_VARIANT_MAX=12`。単一グループの出次数を下回らせない）を求める。
4. **同時トラック列挙**: `enumerateTrackChoiceMaps`は'simultaneous'ノード群の直積を
   混合基数で`p=0..min(Πk_j, SIMULTANEOUS_RAW_ENUM_MAX=64)-1`まで列挙し、結果の走行エッジ集合
   （`computeSelectionEdgeIds`）が同一になる組合せをdedupeしてから`SIMULTANEOUS_TRACK_MAX=8`へ
   クランプする。クランプ後も「各同時グループの各枝が最低1トラックで走る」ことを保証する
   （未カバーの枝があれば、それを選ぶ最初のdedup済みトラックを追加。トラック数が
   `SIMULTANEOUS_TRACK_MAX`をわずかに超える場合がある）。'simultaneous'ノードが無ければ
   トラック1本（空Map）。
5. **セル(p,v)の構築**: トラックpごとに、バリアントv=0..V-1について
   `combinedChoices = onlyChoices ∪ altChoices(v) ∪ simChoices(p)`を`computeSelectionEdgeIds`へ
   渡して走行エッジidを求める。**トラック数>1のレーンのみ**、走行順を
   `computeTourPlan(選択エッジの部分集合)`で再導出する（`computeTrackEdgeOrder`）。
   トラック数=1（従来のsequential/alternate/only構成）はレーン順フィルタのまま完全凍結し、
   純alternate構成の回帰リスクをゼロにする（設計判断参照）。
6. **バリアント連結→トラック等長化**: バリアントv=0..V-1の`buildTimeline`結果を
   `concatTimelines`で直列連結してトラックpのTimelineにし、全トラック中の最長へ
   `padTimeline`で等長化する（末尾に演出ゼロの`IdleSegment`を1本追加。個別ループは
   周回ごとに位相がずれ「合流→分裂」の再現性が壊れるため不採用）。最後にレーン速度
   （`1/speed`）を焼き込む。

`LaneRuntime`は`timeline: Timeline`単数から`timelines: Timeline[]`（トラック数分）へ改訂した。
`trackCount===1`のレーンは`timelines[0]`が従来の`timeline`と完全に一致する。

### IdleSegment（等長化専用の静止区間）

```ts
export interface IdleSegment {
  kind: 'idle';
  at: Pt;   // 静止位置（直前の有効座標。segmentEndPointの後方走査で求める）
  t0: number;
  t1: number;
}
```

`scene.ts`の網羅switch6箇所（`segmentEndPoint`/`kinematicsAt`/`currentSegmentPartialFacing`/
`fullSegmentFacing`/`segmentDistance`/`segmentProgressFraction`）へ追加。pauseと同様に
位置固定・facing直前継承・距離0だが、**波紋等の演出は一切出さない**（`Scene.effect`/
`endEffects`は空のまま）。`padTimeline`のみが生成し、ユーザーが設定する終了アクション
'wait'（`ActionSegment`。下記）とは型レベルで完全に別物（責務混同を防ぐ）。

### 描画（`OverlayRenderer`・`exportGif`）

`LaneRenderItem.scene: Scene`単数を`scenes: Scene[]`（レーン内トラック群）へ改訂。
レーンごとに`rt.timelines.map(tl => sceneAt(t, tl, laneSeed, actorCount))`で構築し、
**シードは全トラック共通**（分裂前のトレイル揺らぎまで完全一致させ「1体に見える」を保つ）。
エッジ点灯はレーン内でトラック間マージして1回だけ描く（`edgeProgress`はエッジごとに
トラック間max、activeはいずれかのトラックでactiveなら点灯。二重描画によるalpha重なり防止）。
pulses/trail/dust/endEffectsはトラックごとに描画。最前面はプライマリレーンの
`scenes[0].actors[0]`。`exportGif.ts`の`ExportGifLane.timelines: Timeline[]`も同様に対応する。
（round11: `balloons`はプライマリ限定を撤廃し全レーン・全トラック・全actor分を描くよう改訂。§24参照）

### UI（最小実装。見た目の刷新は別実装で行う）

NodePopover/RoutePanelの「交互に流す」チェックボックスを、分岐点のみ表示の
4+k個（sequential/alternate/simultaneous/枝数分のonly）のラジオ群に置換した。
枝ラベルの真実源は`main.ts`の`branchOptionLabel(edge)`に集約し（`edge.label`があれば
「〈質問〉だけ流す」、無ければ行き先ノード名で「→ DynamoDB だけ流す」）、両UIへ
構築済みのoptions配列として渡すことで表示揺れをなくす。`onlyChoices`で走行対象外になった
エッジはRoutePanelの接続表示に「（分岐設定で停止中）」を付記する（`RoutePanelRow.blockedByBranch`。
通行checkboxは操作可能のまま、ノード除外の`excludedByNode`と同じ「実効停止の注記」パターン）。

### `__dr`フック

`window.__dr.route.setBranchMode(nodeId, mode)`を新設。`setAlternating(nodeId, enabled)`は
`setBranchMode(nodeId, enabled ? 'alternate' : 'sequential')`へ委譲する互換ラッパーとして存続する
（既存E2Eスクリプトを壊さないため。非推奨）。`window.__dr.laneTimelines`は「各レーンの
`timelines[0]`」として互換維持し、`laneTrackTimelines: Timeline[][]`を新設。
`version`は`0.9.0-round5-branch-modes`。

### 既知の制約

- D&Dでレーン順を崩し、分岐下流のエッジを分岐前に並べた場合は「開幕から分裂して見える」
  （前半一致は「分岐到達までのエッジ列がトラック間で同一」の場合のみ成立する仕様）。
- 同時分岐の組合せが8トラック超の図では一部の組合せが走らない（各「枝」はカバレッジ保証で
  必ず走るが、全組合せは尽くさない）。
- **同時モード（simultaneous）** は「体数 = trackCount × actorCount」（各トラフィック単位が
  分岐点で複製されて全枝に分裂する意味論）。上限は8トラック×10体=80体/レーンで、追加クランプは
  設けていない。**交互モード（alternate）のラウンドロビン化（round7。第22章）はこれと異なり
  「分裂」ではなく「分割」**: actorCountのN体を`min(V,actorCount)`本のトラックへ`i mod V`で
  振り分けるだけなので、レーン全体の体数は常にactorCountのまま変わらない（複製されない）。
- idleで待つキャラは終点で静止表示のまま消えない（ボビング等の演出は継続する）。

### round5補足: 終了アクション「待機」(`wait`)

`EdgeEndAction`に`'wait'`を追加した（`'write' | 'defeat' | 'search' | 'signal' | 'wait'`）。
新セグメント種別は作らず、既存の`ActionSegment`（`kind:'action'`）の`action:'wait'`として
表現する（IdleSegmentとは無関係。waitは**ユーザーが設定した演出**、idleは**等長化のための
無演出パディング**という明確な役割分担）。演出時間は`WAIT_ACTION_DURATION=2.0秒`
（既存4種の`END_ACTION_DURATION=1.0秒`とは独立の定数。`buildTimeline.ts`の
`endActionDuration(action)`がアクション種別ごとの長さを解決する）。

演出は頭上の「…」吹き出し（`drawWaitEffect`。2.0秒で3周、ドット0→1→2→3個と順に点灯して
リセットするチャット入力インジケータ風の表現）と、キャラ自身の上下ボビング（`sprites.ts`。
`sin(progress * 2π * 2) * 1.5 * zoomScale`。2.0秒で2往復し、区間の入り・抜けでオフセット0に
収束する）で構成する。`scene.ts`のaction区間処理（kinematics静止・facing継承・距離0・
progress算出）はkind非依存のため無変更で自動追従する。

### round5補足: AWSコンソール風デザイン再構成＋キャラ選択のアイコンタイル化

ユーザー提供のデザインモック（Cloudscape風HTMLモック）に合わせ、`src/ui/theme.css`を
デザイントークン（`--dr-nav-bg`/`--dr-accent`/`--dr-link`/`--dr-surface`/`--dr-border`等。
色・形状・影を一元管理する`:root`変数）を唯一の真実源とするライトテーマへ全面刷新した。

**DOM再構成（`main.ts`）**: 旧`header`をトップナビ（`.dr-topnav`。ネイビー`#232f3e`＋
オレンジロゴ＋「＋新しいファイル」ピル）へ改造し、ファイル名を表示する`.dr-breadcrumb`を新設した
（round14: このパンくずは廃止。トップナビ直下にキャンバスカードが直接続く構成へ変更した）。
旧`toolbar`（経路デバッグ表示チェックボックス・ズーム・警告バナー）は解体し、
キャンバスカードのヘッダ（`.dr-card-header`）と警告帯（`.dr-warning-strip`）へ移設。
旧`playerBar`は`.dr-card-footer`としてキャンバスカード内部下端へ移設した。
シートタブ・ステージ・フッタを`.dr-canvas-card`という1枚の白カード（`box-shadow`薄め）に
まとめ、モックの「構成図」カードに対応させた。旧`charBar`（ツールバー下の独立バー）は廃止し、
既定キャラピッカー（CharPicker）は経路編集サイドバー末尾の`RoutePanel.extraSection`
（`update()`のreplaceChildren対象外＝常設）へ移設した。

**機能A: キャラ選択のアイコンタイル化**: 新規`src/ui/charTile.ts`が`CharTileList`
（角丸アイコンタイル列。`size:'md'`=40px/`'sm'`=28px、`withDefaultTile`で先頭に「既定」タイル）
と`renderCharThumbnail`/`loadCharThumbnailImage`（モジュールレベルの画像キャッシュ。
RoutePanel/NodePopoverは`update()`/`refresh()`のたびに`replaceChildren()`で全DOM再生成する
ため、ロード済みキャラは同期的にサムネイルを描いてちらつきを防ぐ）を提供する。
`<select>`によるレーン既定キャラ選択（`routePanel.ts`のレーン設定行）・CharPicker（サイドバー
既定キャラ）の両方がこの部品を使う（`<select>`は完全に消滅した）。

**共有レーンコントロール**: 新規`src/ui/laneControls.ts`が`createLaneSpeedSelect`/
`createTrafficStepper`（フォールバックoption生成・min/max無効化・aria-labelを単一実装に集約）
を提供し、RoutePanelのレーン設定行とNodePopoverの接続レーン編集ブロック（下記）が同じ実装を
共有する。

**分岐スイッチ・待機の表現**: 分岐4モードのラジオ群（`.dr-branch-group`/`.dr-branch-option`）は
ネイティブ`<input type="radio">`をCSSで視覚的に隠し、ラベル自体をセグメント風ピルとして描く
（`:has(input:checked)`で選択状態の塗り分け。`role=radiogroup`のフォーカス移動・スクリーン
リーダー読み上げは標準のラジオ挙動のまま）。終了アクションselectの選択肢はモック言語の
カード内2行目（「終了アクション:」ラベル＋select）に配置した。

**canvas描画色**: `debugOverlay.ts`のホバーハイライト色を`#66c2ff`→`#0972d3`
（UI側のリンク色トークンと統一）へ変更した以外は、白背景ステージは従来から変更不要のため無変更。

### round5補足: ノード選択⇔レーン連動（機能Y）

キャンバス上のノード選択と経路編集サイドバーを連動させる2つの機能を追加した。

**① サイドバーのレーン色ハイライト**: `src/core/lanes.ts`に純粋関数`lanesTouchingNode(edges, lanes, nodeId)`
を新設した。「構造的所属」（`lane.edgeIds`ベース。`disabled`/ノード除外/分岐停止は問わない）で
判定する（理由: 編集UIの目的は「このノードに関係する設定を触る」ことであり、実効走行状態で
編集口が消えると除外解除の導線が失われるため）。`RoutePanel.highlightNode(nodeId)`が
この関数の結果をもとに該当レーン（`.dr-route-lane[data-lane-section]`）へ
`.dr-lane-node-highlight`（レーン色の`box-shadow`＋`color-mix()`背景）を付与する。複数レーン
該当時は複数同時に点灯し、自動展開・自動スクロールはしない（レイアウトが跳ねるため。
既存の除外/分岐セクション自動展開の挙動とは異なる設計判断）。

**② NodePopoverの接続レーン編集ブロック**: `NodePopoverData.laneBlocks`
（`lanesTouchingNode`が真実源）に、接続レーンごとの`laneId`/`laneName`/`laneColor`/
`characterId`/`speed`/`actorCount`/`edgeCount`を持たせ、ポップオーバー内に
「接続レーン (N)」セクション（`.dr-popover-lanes`）としてブロック単位（`.dr-popover-lane-block`。
レーン色の左ボーダー）で描画する。各ブロックは`CharTileList`（キャラタイル）・
`createLaneSpeedSelect`（速度）・`createTrafficStepper`（トラフィック数）を使い、
変更は`NodePopoverOptions.onSelectLaneCharacter`/`onSetLaneSpeed`/`onSetLaneActorCount`
経由でRoutePanelと**同一の**既存アクション（`setLaneCharacterAction`等）へ委譲する
（状態の二重管理はしない）。ポップオーバーはレーン数増でも`width:280px`・
`max-height:min(400px, calc(100% - 16px))`のスクロール＋sticky headerでstage内に収まる。
ブロック数変化で高さが変わってもstage外へはみ出さないよう、`show()`/`reposition()`で
受けたanchorを`lastAnchor`に保持し、`refresh()`の末尾でも再配置する。

**既知の制約**: レーン削除・リネーム・D&Dはサイドバー専属のまま（ポップオーバーは
「よく触る3設定」に限定）。`color-mix()`はChromium/Firefox/Safari現行版で利用可（round4
残課題のFirefox/Safari確認にこの箇所も含める）。

## 22. round7: 交互モードのラウンドロビン化（1体ずつ交互に別の枝へ）

ユーザーフィードバック「交互に流すが、交互に流れない。5個上に行った後に5個下に行く。
交互に流れるようにして」を受け、交互モード(`alternate`)×複数体(`actorCount>1`)の意味論を
「群れ全体が周回ごとに枝を切り替える」から「**キャラが1体ずつ交互に別の枝へ振り分けられる**」
（ALBのround robinと同じイメージ）へ確定した。中断作業として一時的にscene.tsへ入っていた
「群れ単位で周回ごとに切り替える」実装（`variantRegionAt`/`finaleEndTimes`/バリアント区間ロック
版の`offsetActorTime`。専用テスト`sceneAlternateActors.test.ts`込み）は誤仕様と判断し、
実装・テストとも完全に撤去した。

### 方式

`actorCount===1`のときは従来どおりバリアントV本を`concatTimelines`で**直列連結**する
（周回ごとに枝が切り替わる。1体でのラウンドロビンは定義上「常に同じ枝」になり「交互」の
意味を失うため、この場合だけは連結のままにする設計判断）。

`actorCount>1`かつ交互ノードが存在する（`variantCount>1`）ときは、バリアントV本を連結せず
同時モードと同じ**並行トラック**として展開する（`buildLaneRuntimes`内、`roundRobin`条件）。
使用バリアント数は`usedVariantCount = min(variantCount, actorCount)`（N<Vの縮退。後述）。
actor `i`（0-indexed）はトラック`(i mod usedVariantCount)`へ割り当てられ、そのトラック内での
位相は`i * T / N`（Tはレーン内共通の最終尺=パディング＋速度適用後、N=`lane.actorCount`）。
このオフセット列を`LaneRuntime.trackActorOffsets: (readonly number[] | null)[]`として
`timelines[]`と同じ添字で事前計算する（`null`はラウンドロビン非対象の連結トラック）。

`sceneAt`は`actorOffsets?: readonly number[]`という第5引数を受け取るだけで、値の由来
（交互ノードのラウンドロビンかどうか）を一切知らない（責務分離。導出は`lanes.ts`、消費は
`scene.ts`に限定）。`actorOffsets`指定時は`actorCount`を無視し、`actors[j]`を
「位相 `t - actorOffsets[j]` のActorState」として計算する。省略/空配列（既定）は従来経路
（`t - i*totalDuration/actorCount`の等間隔計算）のままで、**ビット同一の後方互換**を保つ
（プライマリの計算経路は`actorOffsets`の有無で分岐しない限り一切変更されない）。

`main.ts`（プレビュー描画）と`exportGif.ts`（GIF書き出し）はどちらも
`sceneAt(t, tl, seed, actorCount, trackActorOffsets[k] ?? undefined)`という同一の呼び出し形へ
揃えており、「プレビューで見たものがそのままGIFになる」構造を崩さない。
`window.__dr.laneTrackActorOffsets: (readonly number[] | null)[][]`をE2E検証用に新設した。

### 意味論の整理（同時モードとの違い）

- **同時モード（simultaneous）**: 「分裂」。1トラフィック単位が分岐点で複製され、全枝へ
  同時に流れる（体数 = trackCount × actorCount）。
- **交互モード（alternate）のラウンドロビン化**: 「分割」。actorCountのN体が
  `min(V, N)`本のトラックへ`i mod V`で振り分けられるだけで、複製はされない
  （レーン全体の体数は常にactorCountのまま）。

両者は`buildLaneRuntimes`の同じ`timelines[]`配列上で共存でき（同時ノード+交互ノードが
同一レーンに混在する場合、同時トラックごとに交互のラウンドロビン分割が重畳する）、
トラック順は`(sim0,v0),(sim0,v1),…,(sim1,v0),…`になる。

### 既知の制約

- **N<Vの縮退**: 枝V本に対しトラフィックN体しかない場合、使用バリアントは`min(V,N)`本になり、
  余った枝には永続的にトラフィックが流れない（静的割当の本質的制約。実ALBもターゲット数>
  同時フロー数なら同様の偏りが起きる）。将来案として「周回ごとのバリアントローテーション」で
  緩和する余地はあるが、MVPスコープ外。
- **actorCount変更で尺が変わりうる**: 交互ノードを持つレーンは`actorCount`が1⇔2以上を跨ぐと
  連結(V×T)⇔並行(T)が切り替わり、`totalDuration`が変化する（GIF尺はむしろ短くなる＝改善）。
  `rebuildRoute({ preservePlayhead: true })`は維持するが、`player.seek()`のwrapで安全側に
  収まるだけで「同じ地点」までは保証しないベストエフォートになる。
- **手動レーン並べ替え**: 共通プレフィックスエッジ（分岐前に共有される区間）がレーン順の先頭側に
  無い特殊構成では、プレフィックス上のタイミング一致（「一列に見える」演出）が崩れうる。枝の
  振り分け自体（枝純度）は常に正しい。既知の見た目限界として許容する。
- `scenes[0]`以外のトラックの`Scene.actor`はそのトラックの先頭actor（オフセット≠0）になるが、
  `sceneAt`のプライマリ位相基準（`pulses`/`activeEdgeId`/`edgeProgress`のみ）はプライマリレーンの
  `scenes[0]`の値を用いるため、表示への影響はない（round11: `balloons`/`endEffects`は全actor分・
  全トラック分がそのまま描かれる。§24参照）。

## 22.5. round7補遺: NodePopoverの「トラフィック制御盤」化（未記載分の追いつき）

round7では第22章の交互モード・ラウンドロビン化と**同時に**、`NodePopover`（`src/ui/nodePopover.ts`）
の役割替えも行っていた。当時DESIGN.mdへの記載が漏れていたため、実装（同ファイル冒頭コメント）を
正として本節にまとめる。

round4機能A（除外トグル・交互トグルの2ボタン）→round5（分岐4モードのラジオ化）→round5補足
（ノード⇔レーン連動の「接続レーン編集ブロック」= キャラ/速度/トラフィック数編集）と積み重ねてきた
`NodePopover`から、「経路から除外」トグルと接続レーン編集ブロックを**撤去**し、代わりに
**「このノードに出入りするトラフィック（接続エッジ）の制御盤」**として作り直した。

- **語彙**: AWSセキュリティグループのルール表と同じ語彙（インバウンド/アウトバウンド）で、
  ノードに接続するエッジ1本ごとに有効/無効・終了アクションを一覧編集できるようにする。
- **責務境界**: レーン編集（キャラ・速度・トラフィック数・レーン移動等）はサイドバー
  （`RoutePanel`）専任へ完全に戻す。`NodePopover`自体は`RouteConfig`に一切触れず、変更は
  既存のレーン設定アクション関数への配線のみで、状態の二重管理はしない（round5補足から続く
  設計原則の踏襲）。
- **維持した部分**: 分岐4モードのラジオ群（分岐ノードのみ表示）は従来どおり維持。
  リスク対応（`pointerdown`/`wheel`の`stopPropagation`）、可変高さに追従する
  `lastAnchor`保持＋`refresh()`末尾再配置の機構（round5補足で導入）もそのまま流用している。

この役割替えにより、round10でのEdgePopover新設時は「エッジ単体編集はEdgePopover、ノードの
インバウンド/アウトバウンド一覧編集はNodePopover、レーン全体設定はRoutePanel」という三者の
責務分担が既に地ならしされていたことになる（round10ではNodePopoverへ「詳細」ミニリンクを
1つ追加してEdgePopoverへジャンプできるようにしただけで、トラフィック制御盤自体は無変更）。

## 23. round10: エッジ直接編集＋サイドバーIA刷新（RouteConfig編集の主役をキャンバスへ）

「見た場所＝直す場所」というコンセプトのもと、キャンバス上でエッジ（矢印）を直接クリックして
通行可否・終了アクション・レーン割当・レーン内順序・分岐選択の全編集をその場で完結できる
`EdgePopover`を新設し、サイドバー（`RoutePanel`）は「ルート全体の目次＋一括操作」へ役割を
絞り込む形で刷新した（破壊的変更）。

### 23.1 エッジヒット判定（`src/core/edgeHitTest.ts`）

`nodeHitTest.ts`と対になる、DOM非依存・モデル座標の純関数として新設した。

```ts
export interface EdgeHit {
  edge: EdgePath;
  distance: number;   // 点→折れ線の最短距離（モデル単位）
  arcLength: number;  // 最近傍点の弧長（弧長アンカーの真実源）
}
export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): { distance: number; t: number };
export function hitTestEdge(edges: readonly EdgePath[], pt: Pt, tolerance: number): EdgeHit | null;
```

全エッジ×全セグメントを走査し、エッジごとのAABB（tolerance分膨張）で早期棄却、距離比較は
二乗のまま行う。タイ（距離同値）は配列先勝ちで決定的。`src/core/constants.ts`に
`EDGE_HIT_TOLERANCE_PX = 8`を追加し、呼び出し側（`main.ts`）で`effectiveTransform().scale`で
モデル座標へ換算してから渡す。対象は`currentEdgePaths`**全件**（`disabled`エッジも編集対象。
`nodesWithEdges`との非対称は意図的）。

`handleStageClick`（`main.ts`）の判定順は「ノード優先 → 未ヒット時のみ`hitTestEdge` →
両方外れたら`clearSelection()`」。ドラッグパン閾値（5px）の扱いは無変更。

### 23.2 選択状態管理の一本化（`main.ts`）

- `selectedEdgeId: string | null` と `selectedEdgeAnchorArc: number | null`（**弧長アンカー**。
  クリック射影点の弧長=`hitTestEdge`が返す`arcLength`。未指定時は`edge.length / 2`）を新設。
- `selectEdge(edgeId, arc?)`を選択の唯一の入口とし、`selectNode`と**相互排他**（常に高々1選択）。
  両方を畳む`clearSelection()`を新設し、外側クリック・Esc・`activateSheet`（シート切替）・
  リセット・ファイル再ロード・`rebuildRoute`のデータ陳腐化分岐など、選択を手放す全経路から
  呼ぶ。`clearSelection()`は`hoveredEdgeId = null`も明示する（round7の残留ハイライト対策の踏襲）。
- ズーム/パン追従: `applyViewState()`末尾で選択中エッジの弧長アンカー
  （`pointAtPolyline(edge.points, clamp(arc, 0, length))` → `modelToScreen`）を縮退`ScreenRect`
  （width/height=0）として`edgePopover.reposition()`へ渡す。
- `rebuildRoute()`末尾で`NodePopover`と同様に`edgePopover.refresh(buildEdgePopoverData(selectedEdgeId))`
  を呼び、レーン構成が変わり選択が組めなくなった場合は`clearSelection()`する。
- `window.__dr`拡張: `selectEdge(edgeId | null)` / `selectedEdgeId` / `edgeScreenPoint(edgeId)`
  （弧長中点のstage相対px）をE2E用に追加。

### 23.3 EdgePopover（`src/ui/edgePopover.ts`、新設）

`NodePopover`の一般化はせず、エッジ専用の小さな独立クラスとして新設した。`el()`構築・
innerHTML禁止・root上`pointerdown`/`wheel`の`stopPropagation`必須・Escで`onRequestClose`・
`refresh()`末尾で再配置、という既存UI部品群と同じ流儀に従う。

配置計算は`NodePopover.applyPosition`から挙動不変抽出した`src/core/popoverPlacement.ts`の
純関数`placePopover(anchor, size, stageSize, margin)`に委譲する（フォールバック寸法
280×160・margin 8pxを含め挙動を変えていない）。`NodePopover`側もこの関数へ委譲するよう
切り替えた。

`EdgePopoverData`（データ供給は`main.ts`の`buildEdgePopoverData(edgeId): EdgePopoverData | null`
のみが真実源。`EdgePopover`自体は`RouteConfig`に一切触れない）:

```ts
interface EdgePopoverData {
  edgeId: string; label: string; connectionText: string;
  laneId: string; laneName: string; laneColor: string | null;
  positionInLane: { index: number; total: number };
  disabled: boolean; excludedByNode: boolean;
  excludedNodeId: string | null; excludedNodeName: string | null;
  endAction: EdgeEndAction | null;
  lanes: readonly { id: string; name: string; color: string }[];
  branch: { sourceNodeId: string; sourceNodeName: string; modeLabel: string;
            onlyThis: boolean; blockedByOther: boolean } | null;
  nav: { prevEdgeId: string | null; nextEdgeId: string | null };
}
```

設計書のASCIIモック上「〔ノードを開く〕」ボタンを`selectNode()`へ委譲するため、実装時に
`excludedNodeId`（selectNode呼び出し用のid）を`excludedNodeName`（表示用文字列）とは別に
追加した（最もシンプルな解釈での補完。設計書の型定義にはなかった実装確定分）。

搭載内容（案1「全部載せ」採用）:

- **通行トグル**: `onToggleDisabled`。`excludedByNode`（ノード除外由来の実効通行禁止）時は
  チェックボックスを無効化し、「ノード除外により通行禁止中です」の説明文＋
  〔ノードを開く〕ボタンを表示する。
- **レーン**: 色チップ列（現在所属レーンはリング強調・クリック不可）＋「＋新規レーン」
  （`onAddLaneWithEdge`）。順序ステッパー（◀/▶、`onReorder`。端でボタンdisabled）。
- **終了アクション**: `createEndActionSelect`（`laneControls.ts`）をそのまま再利用。
- **分岐**（`sourceが実効分岐点のときのみ`表示）: 「この枝だけ流す」チェックボックス
  （`onSetBranchOnly`。ON→`{only: edgeId}`、OFF→`'sequential'`）と、
  別枝が`{only}`中で自枝が実効停止中の場合の注意文、〔分岐元ノードを開く〕
  （`onOpenNode` → `selectNode`）。
- **前後ナビ**: 同一レーンの隣接エッジへ選択を移す〔◀ 前のエッジ〕〔次のエッジ ▶〕
  （`onSelectEdge`）。図上を巡回する総点検動線として機能する。

### 23.4 ホバー/ハイライト

既存の`pointermove`リスナ（`main.ts`）に「ノード未ヒット時のみ`hitTestEdge`判定」を追加し、
**ヒット結果が変わった時だけ**`hoveredEdgeId`を更新して`redrawDebugOverlay()`する
（毎フレーム再描画の抑制策）。stage `pointerleave`でクリアする。

`DebugOverlayDrawOptions`に`selectedEdgeId`を追加した。選択中は既存`drawHighlight`
（白9px＋`#0972d3`5px＋グロー）の強ハイライト、ホバーは軽量版（白7px＋3px、グローなし）に
統一し、描画順はホバー→選択とする。この描き分けは`DebugOverlay`層（デバッグ表示ON時のみ）に
閉じているため、選択枠・ホバー枠ともにGIF書き出しには一切写らない構造をそのまま保っている。

`hoveredEdgeId`は3系統（キャンバス・サイドバー行・EdgePopover行）から書き込まれうるため、
「後勝ち＋離脱時に自分でnull化＋行DOM破棄前に`onHoverEdge(null)`確定」という規約をコメントで
明文化した（round7のNodePopover残留ハイライト対策と同じ枠組みの適用）。

### 23.5 ノード選択との相互作用

常に高々1選択（ノードXORエッジ）。`NodePopover`のトラフィック行に「詳細」ミニリンクを追加し
（`onSelectEdge`オプション経由でEdgePopoverへジャンプ）、`EdgePopover`の
「〔分岐元ノードを開く〕」「〔ノードを開く〕」は`onOpenNode` → `selectNode`でノード側へ
戻る、という1クリック相互ジャンプを実現した。

エッジ選択時は`RoutePanel.highlightEdge(edgeId | null)`（新設）で該当行に
`.dr-sync-highlight`付与＋`scrollIntoView({ block: 'nearest' })`＋所属レーン自動展開を行う。
エッジはちょうど1レーンにしか所属しないため、既存`highlightNode`が複数レーン展開を避けていた
理由（レイアウトが跳ねる）が当たらないと判断し、`highlightEdge`では自動展開する設計にした。

サイドバー起点でエッジ行をクリックした場合は、アンカー（弧長点）がstage端のmargin未満に
あるときだけ`computeRevealPan`（`src/render/transform.ts`。新設・純関数。可視なら`null`を
返す）で最小限パンして見えるようにする。それ以外の可視化は`placePopover`側のクランプに
委ねる。

### 23.6 サイドバー刷新（`src/ui/routePanel.ts`）

役割を「編集盤」から「ルート全体の目次＋一括操作」へ絞り込んだ。エッジ単位の直接編集
（通行トグル・終了アクション・レーン割当・順序・分岐選択）はすべてEdgePopover専任へ移し、
サイドバーには有効チェックとD&D並べ替えだけを残す（行クリック＝キャンバス上の該当エッジを
選択する逆方向ナビ）。4段構成に再編した:

1. **ヘッダ（固定）**: 従来どおり。
2. **サマリー行（固定・新設）**: `RoutePanelSummary`（`totalEdges`/`activeEdges`/`laneCount`/
   `branchCount`。「有効N本」は`disabledEdgeIds`＋ノード除外実効無効の両方を引いた実効数で、
   `lanes.ts`の`edgeTouchesExcludedNode`判定と一致させる。分岐`{only}`による停止は含めない）。
   無経路警告もこの固定領域へ昇格した。
3. **スクロール領域（唯一のスクロール）**: 除外ノード（チップ化。本体クリック＝`selectNode`、
   ✕＝復帰）／分岐スイッチ（1分岐＝1行select。ラジオ群からselect化）／レーンカード群
   （ヘッダ行全体クリックで開閉。`closest('button, input, label, select')`ガード付きで内部の
   ボタン等への誤爆を防止）。エッジ行は約30pxの1行へ圧縮し、終了アクションは設定時のみ
   略記チップ（`END_ACTION_ABBREVIATIONS`。「書/や/検/通/待」を`laneControls.ts`が
   `END_ACTION_OPTIONS`から導出してexportし、チップとEdgePopoverのselect表示の揺れを防ぐ）
   で表示する。
4. **フッタ（固定）**: `extraSection`（CharPicker）の移設先。`main.ts`の
   `routePanel.extraSection.append(charPicker.root)`呼び出しは無変更のまま動く
   （契約温存。案2の手法を採用）。

**契約変更**: 追加＝`onSelectEdge`/`onSelectNode`/`highlightEdge()`。削除＝
`onSetEndAction`（行内終了アクション編集を撤去したため。コンパイルエラーで波及箇所を
検出できる設計）。`data-edge-id`と主要class名は温存し、D&D・キーボード↑↓並べ替え・
`highlightNode`・全再生成流儀（`update()`毎に`replaceChildren()`）は既存挙動のまま維持した。

**リネームは✎ボタンのみ**（24px化）に統一した。名前クリック/dblclickでのリネーム案は、
レーンヘッダ行全体クリック開閉と同一領域でクリック意味が衝突するため採用しなかった。

### 23.7 やらないことリスト（明示的スコープ外・round10時点）

1. **エッジの方向反転** — 下記23.8にスケッチのみ残し、次ラウンド候補とする。
2. **エッジ複数選択・矩形選択・一括編集** — 単一選択＋前後ナビで総点検動線は成立する。
3. **サイドバー幅リサイズ／`@media`レスポンシブ** — 1行化で320px内の密度問題が緩和した。
4. **エッジ検索／フィルタ** — 主動線がキャンバス直接選択に移り優先度が下がった。
5. **差分DOM更新への移行** — 全再生成流儀の維持を明示的に選択した。
6. **レーン名の名前クリック／dblclickリネーム** — ヘッダ全体クリック開閉と衝突するため。
7. **`NodePopover`（トラフィック制御盤。§22.5参照）の再設計** — 「詳細」リンク追加のみ。
8. **`RouteConfig`の永続化・undo、README更新** — 別課題。

### 23.8 方向反転の将来スケッチ（見送り・下地のみ）

方向反転（エッジの巡回方向を個別に逆転させる編集）は、`jumpWindows`の弧長反転・
`branchModes`の分岐グループ再構成・`tourPlan`/`transit`判定への影響が横断的で、
最重要ゴール（ルート修正の簡単さ）への寄与に対して回帰面積が最大になると判断し、
round10では見送った。次ラウンド以降で着手する場合の構想を残す。

- **モデル拡張案**: `RouteConfig`へ`reversedEdgeIds: ReadonlySet<string>`を追加する
  （`disabledEdgeIds`/`excludedNodeIds`と同型の集合フラグ。既定は空集合）。
  `GraphViewerAdapter`が抽出する`EdgePath.reversed`（方向逆転エッジの自動検出。第7章③）
  とは別軸で、こちらは**ユーザーが明示的に指定する**巡回方向の逆転である。
- **派生EdgePath合成**: 実際の点列反転は`EdgePath`そのものを書き換えず、
  `reversedEdgeIds`を見て`points`を反転し`sourceId`/`targetId`を入れ替えた**派生EdgePath**を
  都度合成する層（`traversal`/`lanes`より手前）を新設する想定。`length`は不変、
  `arcLength`（弧長アンカー）の基準点だけ入れ替わる。
- **影響範囲の列挙**:
  - `jumpWindows`: hop（放物線ジャンプ）の始点・終点がエッジの実効`sourceId`/`targetId`に
    依存するため、反転エッジをまたぐ`transit`/`hop`判定（ノードid比較）を派生EdgePath側の
    id基準で再計算する必要がある。
  - `branchModes`: 分岐点は「出次数2以上のノード」の判定に依存するため、反転により
    ある枝の分岐元ノードが入れ替わると`resolveOnlyChoices`/`computeLaneNumbering`の
    グループ化が変わりうる。反転エッジを含む分岐は、反転適用**後**のグラフに対して
    分岐判定をやり直す必要がある。
  - `tourPlan`/`traversal`: DFS辺順序の起点（入次数0ノード）自体が反転で変わりうる
    （行き止まりが起点化する等）。反転後グラフで`computeTourPlan`を再実行する前提になる。
  - `EdgeHit.arcLength`は既にround10で「弧長アンカーの真実源」として`hitTestEdge`が返す
    設計にしてあり、方向反転時も同じ仕組み（点列ベースの弧長計算）をそのまま使い回せる
    下地になっている（round10で意図的に残した布石）。

## 24. round11: 吹き出し全キャラ化／Loop・紙吹雪削除／終了アクション「喜び」／ヘッダ改善

round11では4件の要望をまとめて実施した。詳細は各要望ごとに節を分ける。

### 24.1 吹き出しの全キャラ化（`Scene.balloon`単数 → `balloons`配列）

トラフィック数>1のレーンでも、これまでラベル吹き出しはプライマリ(`actors[0]`)にしか
出ていなかった（`Scene.balloon: BalloonState | null`はプライマリ限定演出の1つだった）。
round11では**全actor分**に拡張した。

- `BalloonState`に`actorIndex: number`を追加し、`Scene.balloon`（単数・null許容）を
  `Scene.balloons: BalloonState[]`（配列）へ改訂した。エッジ走行中でラベルがあり
  `alpha>0`のactorの分だけ、`actorIndex`昇順で入る（該当なしなら空配列）。
- `scene.ts`は`actorStateAt`を`actorSnapshotAt(timeline, tt): { actor: ActorState; balloon: Omit<BalloonState,'actorIndex'> | null }`
  へ改名・拡張し、プライマリ・オフセットactor双方（`endEffects`と同型のパターン）から
  同じ計算経路（`balloonFromSeg`ヘルパー）を呼ぶことで、位相計算・BALLOON_POPUP_DELAY・
  ポップイン(`easeOutBack`)・フェードのロジックを1本化した。
- 描画側（`OverlayRenderer.drawBalloons`）は`for (const item of items) for (const scene of item.scenes) drawBalloons(scene.balloons)`
  で全レーン・全トラック・配列内の全エントリを描く。描画順は「items順→scenes順→
  balloons配列順(actorIndex昇順)」で決定的（重なり回避・dedupeはあえて実装しない。
  YAGNI判断）。最前面レイヤ（`endEffects`描画の後）である点は従来どおり。
- `sceneAt`のプライマリ位相基準（プライマリの`kinematicsAt`結果が全actor共通で使われる値）は
  `pulses`/`activeEdgeId`/`edgeProgress`のみに整理し、`balloons`/`endEffects`は
  各actorの位相基準で個別に計算される（§21末尾の記述もこの前提に更新済み）。

### 24.2 Loopバッジ・紙吹雪の削除（完走フィナーレの簡素化）

完走フィナーレ演出のうち「紙吹雪60枚」と「Loop」バッジ表示を削除し、**終点で1.8秒静止して
ループ再開する**だけのシンプルな挙動にした（`finale`セグメント・`FINALE_DURATION=1.8`・
`resolveFinaleOrigin`は温存。削除したのはパーティクル演出のみ）。

- 型: `ConfettiParticle`・`FinaleBadgeState`・`Scene.confetti`・`Scene.finaleBadge`を
  `src/core/types.ts`から削除。
- ロジック: `scene.ts`の`computeFinaleBadge`/`computeConfetti`と、それらの呼び出し・
  `Scene`生成時の対応フィールドを削除。
- 描画: `effects.ts`の`drawConfetti`/`drawFinaleBadge`、`OverlayRenderer.ts`からの
  呼び出しを削除。
- 定数: `constants.ts`の`CONFETTI_COUNT`/`CONFETTI_SEED`/`CONFETTI_COLORS_DEFAULT`/
  `FINALE_BADGE_DELAY`/`FINALE_BADGE_POP_DURATION`/`FINALE_BADGE_PEAK_SCALE`を削除
  （`FINALE_DURATION`のみ「完走フィナーレ（終点で1.8s静止→ループ再開）」というコメントに
  更新して存続）。
- 物理削除方針（コメントアウトではなく削除）を採用し、`tsc --noEmit`で参照漏れを
  型エラーとして検出できるようにした（波及箇所の取りこぼし防止）。

### 24.3 終了アクション「喜び」(`joy`)の追加

`EdgeEndAction`に既存5種（`write`/`defeat`/`search`/`signal`/`wait`）に加えて`'joy'`を
追加した。既存4種と同じ`END_ACTION_DURATION=1.0秒`の固定長で、`buildTimeline.ts`・
`scene.ts`のkinematics/action区間処理は無変更のまま自動追従する（`wait`が確立した
「kind非依存の区間処理」の流儀をそのまま踏襲。joy専用のduration定数やscene.ts側の
分岐は追加していない）。

- 見た目オフセットは`sprites.ts`側で完結させる（`wait`のボビングと同じ流儀）:
  `JOY_JUMP_COUNT=2` / `JOY_JUMP_HEIGHT_PX=9`を定数に追加し、
  `joyJumpY = -|sin(progress*π*JOY_JUMP_COUNT)| * JOY_JUMP_HEIGHT_PX * zoomScale`
  （乱数不使用・決定的）をキャラのY座標へ加算し、2連ジャンプに見せる。
- 頭上演出は`effects.ts`の`drawJoyEffect`（新設）が担当する:
  `alpha = min(1, progress*4) * min(1, (1-progress)*4)`（フェードイン/アウト。
  `alpha<=0.002`で早期return）、基点`(actor.x, actor.y - 44*scale)`を中心に星5個を
  `θ_i = (-140 + i*25)°`の扇状に配置（半径`r=(6+16*progress)*scale`・y成分は0.8倍）、
  各星は`twinkle_i = 0.5 + 0.5*sin(progress*π*3 + i*2.4)`で明滅し
  `starRadius=(2.2+1.2*twinkle_i)*scale`、色は`#FFD24C`/`#FF9900`を交互（`drawStar`を流用）。
- `laneControls.ts`の`END_ACTION_OPTIONS`（真実源）に`{ value: 'joy', label: '喜び' }`を
  1行追加。略記チップ「喜」・EdgePopover/RoutePanelのselect表示は自動導出のため無変更。
- `effects.ts`の`drawEndActionEffects`switchに`default: effect.kind satisfies never;`を
  追加した。case追加漏れが「型エラーなしで無描画」になる構造的欠陥（joy追加時に一度
  顕在化しかけた）の再発防止策で、以降の終了アクション追加はこの網羅性チェックで
  必ずコンパイルエラーとして検出される。

### 24.4 ヘッダ改善（「1周 X.X秒」チップ＋「全体表示」ボタン）

キャンバスカードヘッダ（`main.ts`のL311付近、`.dr-card-header`）に情報系1個・操作系1個の
計2要素を追加した（役割が排他でなく補完のため両方採用。ヘッダへの追加要素はこの2つで
打ち止めとし、再生複製・ズームプリセット・フルスクリーン・ミニマップ等は却下/別トラック）。

- **「1周 X.X秒」チップ**（`.dr-header-stat`）: プレビュー1周の長さ（速度1x基準。
  GIFの尺の基準にもなる値）を表示する。`updateHeaderStats()`が
  `player.getTotalDuration()`を読み、`total>0`なら`${total.toFixed(1)}秒`を表示し、
  それ以外（未ロード・全エッジ除外等）はチップごと隠す。`player.setTotalDuration()`を
  呼ぶ箇所（`rebuildRoute`／`resetBtn`ハンドラの2箇所）には必ず`updateHeaderStats()`を
  隣接させる同期点方式を採用した（`applyViewState()`のズーム%更新と同じ既存の流儀）。
- **「全体表示」ボタン**（`.dr-zoom-fit-btn`。ズーム操作群の末尾に追加し、群のaria-labelは
  「ズーム操作」→「表示操作」へ改称）: クリックで現在のstageサイズに図全体が収まる
  zoom/panへ再計算する。100%リセット（`zoomResetBtn`）が「読み込み時の初期表示」に
  戻すのに対し、こちらは「リサイズ・パネル幅変更後の“今の画面”基準」で再フィットする点が
  異なる（リサイズ後にfitし直す手段がこれまで存在しなかった穴を埋める）。
  - `src/render/transform.ts`の純関数`computeFitView(contentBounds, viewport, margin): ViewState`
    が実体。`zoom = clamp(min((viewport.width-2*margin)/bounds.width, (viewport.height-2*margin)/bounds.height), ZOOM_MIN, ZOOM_MAX)`、
    `pan = viewportの中心 - boundsの中心*zoom`（clamp後のzoomで中央寄せ）で計算する。
    退化入力（bounds.width/height<=0、viewport-2*margin<=0、非有限値のいずれか）は
    `{zoom:1, pan:{x:0,y:0}}`を返す。ZOOM_MIN/MAXでクランプされた場合は中央寄せのみが
    成立する縮退動作になる（極端な図面サイズでの既知の仕様）。
  - `main.ts`の`fitToStage()`が`currentGraph.getGraphBounds()`（baseスクリーン座標。
    `runExportGif`・巨大図面判定と同じ前提）と`stage.clientWidth/clientHeight`を
    `computeFitView`へ渡し、結果を`viewState`へ反映して`applyViewState()`する。
    `FIT_MARGIN_PX=16`（`constants.ts`）を余白として使う。
  - `window.__dr.view.fit()`としてE2Eからも同じ実装を呼べる。
- 落としたもの: 案A（全体表示ボタン）の任意項目「Escapeで選択解除」はスコープ外として
  見送った。狭幅（〜900px）でのヘッダ折り返し（`flex-wrap`）も、実測で溢れが確認されるまでは
  追加しない方針とした。

## 25. round13: 既定キャラのヘッダ移設／複数シート切替の描画残留バグ修正／分岐スイッチのキャンバスバッジ化

3件の要望をまとめて実施した（統合実装指示書に基づく）。§23.6（round10サイドバーIA）・
§20（round4複数シート）は歴史記述として書き換えず、本章からの上書き注記として扱う:
**§23.6の「4. フッタ（固定）: `extraSection`（CharPicker）の移設先」は本章25.1で廃止し、
「3. スクロール領域」の「分岐スイッチ（1行select化）」は本章25.3で廃止した**（サイドバーは
現在「ヘッダ＋サマリー行＋除外ノード／レーンカード群のスクロール領域」の構成になっている）。

### 25.1 要望1: 既定キャラ選択のヘッダ移設（`CharPicker`のその場改修）

**設計判断**: `CharPicker`を新部品に作り直さず、公開API（`constructor(opts)`/`root`/
`setEntries`/`addEntry`/`setActive`）とDOM契約（`root`=`.dr-char-picker`、パネル内`file input`）
を完全温存したまま「その場改修」した。これにより`scripts/verify-final.mjs`（§18-6の
`.dr-char-picker input[type="file"]`への`setInputFiles`）・`scripts/shark-check-fix.cjs`
（`.dr-char-picker`可視性チェック）を**無改修のまま**通せる（契約温存方針）。設置は
`src/main.ts`の`canvasCardHeader.insertBefore(charPicker.root, charPickerDivider)`1行に
とどめ、`CharPicker`生成箇所自体は移動していない（round12並行修正が触れているヘッダ周辺の
churnを最小化するため）。

**表示形態**: 「サムネ28px＋名前＋▾」のトリガーボタン（`.dr-char-picker-trigger`）→
下開きドロップダウン（`.dr-char-picker-panel`。`position: absolute; top: calc(100% + 6px);
right: 0; width: 280px; max-width: calc(100vw - 48px); z-index: 30;`。影は
`--dr-shadow-popover`でNodePopover等の既存ポップオーバーと統一）。設置位置はヘッダの
`cardHeaderSpacer`と「1周」チップ（`headerStat`）の間（`charPickerDivider`という区切りdiv
をアンカーに`insertBefore`する）。**図面未ロード時も常時表示・常時有効**（disabled制御しない。
キャラはファイルをまたいで持ち越すグローバル状態のため、リセット/新規ロードでも
`currentCharacter`/`charPicker`の状態には触れない既存設計をそのまま踏襲した）。

**開閉仕様**:
- トリガークリックでトグル。開くときは前回のアップロードエラー文をクリアする
  （`errorEl.textContent = ''`）。
- 閉じる契機は4つ: (a) トリガー再クリック (b) 外側`pointerdown`
  （`!root.contains(e.target)`判定。**captureにせず、stopPropagation/preventDefaultもしない**。
  ヘッダはstage(`.dr-stage`)の兄弟要素であり、stage側のpointerdown/wheelリスナはstage内でのみ
  発火するため、素通しにしてもパン・クリック・マーキーを一切妨げない） (c) Escape（閉じて
  トリガーへフォーカス返却） (d) タイルクリック（`onSelect`呼び出し後に閉じてフォーカス返却）
  (e) アップロード**成功**時のみ（失敗時は開いたままエラー表示を残す）。
- documentレベルの`pointerdown`/`keydown`リスナは開時にのみ登録し、閉時に必ず解除する
  （フォーカストラップ等のリーク防止規約）。

**Escape併発は許容仕様**: `main.ts`にはマーキーモード解除用のdocumentレベルEscapeリスナが
別途あり、ドロップダウンを開いた状態＋範囲選択モードONの状態でEscapeを押すと両方が同時に
閉じる。`CharPicker`側でstopPropagationして抑止することはせず、意図的な許容仕様として扱う
（2つの独立したUI状態が同じキーで畳まれるだけで、データの矛盾や事故は起きないため）。

**やらないこと**: ヘッダへのタイル列常時展開（280pxパネルの幅制約から非現実的）、図面未ロード時の
disabled制御（常時有効が仕様）、`CharPicker`公開APIの変更、`charTile.ts`/`nodePopover.ts`/
`selectionBar.ts`/`export/exportGif.ts`への変更。

### 25.2 要望2: 複数シート切替時の描画残留バグ修正（`.dr-diagram.dr-sheet-hidden`）

**症状**: `drawio`ファイルが複数`<diagram>`（シート）を持つ場合、シートタブを切り替えると
旧シートのSVG図形の一部（ラベルではなく図形本体）が新シートに重なって残留するゴーストが
発生していた。

**原因**: §20で定めていた退避方式`.dr-diagram.dr-sheet-hidden { visibility: hidden; }`は
`visibility`が**継承プロパティ**であるため、GraphViewer（mxGraph）がセルの`<g>`要素へ
インラインで`style="visibility:visible"`を書き込んでいるケースがあると、子孫側の明示指定が
親の`hidden`を上書きしてしまい、その図形だけが可視のまま残る（ラベル用の`div`は明示的な
`visibility`指定を持たないため正しく親に従って消える、という非対称な挙動が原因特定の決め手に
なった）。

**修正**: `visibility:hidden`を`opacity: 0; pointer-events: none;`へ差し替えた。`opacity`は
**非継承・合成プロパティ**であり、子孫がどんなインラインスタイルを持っていても祖先の
`opacity:0`をレンダリング結果で上書きできないため、サブツリー全体を確実に不可視化できる
（`display:none`は使わない。vendorのwindow resizeリスナが`offsetWidth=0`のcontainerで
発火する事故を避けるための既存方針を維持）。`transition`は付けない（切替瞬間に旧シートが
半透明で映り込むゴーストの再発を避けるため）。

**inertの4箇所同期**: `opacity:0`はCSSの可視性だけを変えるプロパティで、アクセシビリティ
ツリー・タブ順には引き続き残ってしまう。そのため`HTMLElement.inert`を4箇所で明示的に
同期させた: (1) `.dr-diagram`生成時（`renderSheet`。初期状態から`inert=true`） (2) シート
退避時（`activateSheet`が旧シートへ`.dr-sheet-hidden`を付けるのと同時に`inert=true`）
(3) **初回レンダリング失敗時の復帰パス**（`catch`節で`.dr-sheet-hidden`を外す箇所。
表示状態へ戻すのだから`inert=false`も必要。round13で見つかった同期漏れ） (4) 通常の
表示成功時の復帰（`.dr-sheet-hidden`を外すのと同時に`inert=false`）。

詳細な設計原則（CSS本体・`display:none`禁止の理由）は §20 を参照。

### 25.3 要望3: 分岐スイッチのキャンバスバッジ化＋サイドバー分岐セクション廃止

**設計判断**: 「分岐を見る」と「分岐を編集する」を分離した。**見る**＝キャンバス上の
分岐点ノードに常時表示するピルバッジ（`nodeAnnotations`系。ノード除外グレーアウト・選択枠と
同じ「デバッグ表示のON/OFFと独立に常時描画するレイヤー」に相乗りする）、**編集する**＝
既存の`NodePopover`「分岐の流し方」ラジオへ一本化する（round7で完成済みの同期ループ
`onSetBranchMode → setBranchModeAction → rebuildRoute → nodePopover.refresh`を
そのまま利用。追加実装ゼロ）。サイドバー（`RoutePanel`）の分岐スイッチセクション
（1分岐＝1行select、round10形）は全廃し、サマリー行の「分岐N」表示のみ残した。
`EdgePopover`の「この枝だけ流す」トグル（第2の編集口。`onSetBranchOnly`）はそのまま存続する
（エッジ側から`{only}`を切れる導線として引き続き有用なため）。

**GIF非反映は構造的に自動成立する**: GIF書き出し（`export/exportGif.ts`）は背景canvasと
専用の`OverlayRenderer`（演出オーバーレイ）だけをcompositeし、`DebugOverlay`のcanvasを
一切読まない。分岐バッジは`DebugOverlay`にしか描かないため、実装上「反映させない特別処理」は
不要で、既存のノード除外グレーアウト・選択枠・マーキー矩形と同じ構造的な保証をそのまま
引き継ぐ。

**バッジの描画仕様**（`src/render/debugOverlay.ts`の`drawBranchBadges`。`DebugOverlay.draw()`
の常時描画ブロック内、`drawNodeAnnotations`の直後・マーキー矩形描画の前に呼ぶ。
`if (!this.visible) return;`より前＝**デバッグ表示OFFでも常時描画**する）:

- 角丸ピル（高さ`BRANCH_BADGE_HEIGHT_PX=18px`固定・幅`min(テキスト幅+12,
  BRANCH_BADGE_MAX_WIDTH_PX=72px)`で最低18px＝ほぼ円形）。ノード右上コーナー
  `modelToScreen({x: g.x+g.width, y: g.y})`を基準に、ピル右端を`cornerX+8`で右揃え・
  垂直中心を`cornerY`に配置する（幅の広いピルはノード上へ左に伸びる）。
- 位置のみズーム/パン追従（`modelToScreen`）、サイズ・フォント（`bold 11px sans-serif`）は
  固定px。エッジ番号バッジ（レーンの巡回順序数字バッジ）と同方針。
- 塗り色は既定`BRANCH_BADGE_FILL`（エッジ番号バッジと同じ`rgba(17,17,17,0.85)`）、
  非実効（`warn`。同一レーンに枝が2本以上無く効果が無い状態）はアンバー系の
  `BRANCH_BADGE_WARN_FILL`。レーン色は使わない（分岐の枝は複数レーンに跨り得るため、
  白縁＋ダーク地の固定配色にした）。
- 透過度: 除外ノード（`excludedNodeIds`）上はα0.55でミュート、既定モード（順番）は
  α0.7でわずかに埋没させ、それ以外（交互/同時/{only}）はα1で目立たせる。
- ラベル略記（`main.ts`の`branchBadgeLabel`。表示用フルラベル`branchModeDisplayLabel`と
  同じ`BranchMode`の真実源から導出）: 順番=`順`／交互=`交`／同時=`同`／`{only}`=`→`+
  （`edge.label`があればそれ、無ければ行き先ノード名）を5文字超で`…`切り詰め。非実効時は
  `main.ts`側の`buildBranchBadges`が`!`を前置する（overlay自体はラベル解決を持たない既存流儀
  を踏襲し、⚠絵文字は不採用＝Firefox/Safari未確認の現況で絵文字の見え方揺れを避けるため）。
- **ヒット判定は持たない**（クリックはノード本体→`NodePopover`という既存動線のみ。round12の
  ポインタ経路には一切触れていない）。

**キャッシュ規約**: `currentBranchBadges`は`currentNumbering`と全く同じ更新規約に従う。
`rebuildRoute()`内で`buildBranchBadges()`により1回だけ再構築し、毎`pointermove`で呼ばれる
高頻度パスの`redrawDebugOverlay()`には計算を持ち込まない。シート切替（`activateSheet`）は
必ず`rebuildRoute()`を経由するため、前シートの`nodeId`はこの1箇所の再構築だけで自動的に
失効する。ファイルを手放すリセットブロックでも明示的に`new Map()`へクリアする。
`window.__dr.branchBadges`（E2E用。`ReadonlyMap<string, NodeBranchBadge>`）も同じタイミングで
同期する。Mapは`page.evaluate`境界を直接越えられないため、E2Eからは
`[...window.__dr.branchBadges.entries()]`のように変換してから読むこと。

**サイドバー側の変更**: `RoutePanel`から`branchSection`（DOM）・`renderBranchSection`・
`ONLY_PREFIX`/`branchModeToValue`/`valueToBranchMode`（select値エンコード）・
`RoutePanelOptions.onSetBranchMode`・`highlightNode`の分岐点自動展開ブロック・
`openSections`/`seenSectionIds`初期値の`'branches'`・`RoutePanelData`の`branchPoints`/
`branchModes`/`branchOptionsByNode`/`branchEffectiveNodeIds`の4フィールドを削除した。
`findBranchPoints`の呼び出し自体はサマリー行「分岐N」の集計材料として`main.ts`の
`buildRoutePanelData()`に残る。`.dr-branch-group`/`.dr-branch-option`（セグメント風ピル
ラジオのCSS）は`NodePopover`が引き続き使用しているため削除していない。

**やらないことリスト**: バッジ自体のクリックヒット判定・新規ポインタ経路の追加、
`EdgePopover`の「この枝だけ流す」トグルの廃止、サマリー行「分岐N」の削除、
「非既定のみ表示」トグル等の表示オプション追加（要望が出てから検討。`drawBranchBadges`の
入口に1判定を足すだけで後付け可能な構造にはしてある）。

## 26. round14: プリセットキャラをKenney「Cube Pets」5体へ全面差し替え

**ユーザー指示**: 「キャラクター全部これに変えてほしい。5キャラ抜粋。左を向いてるから右に移動する
時は左右反転して」。M2〜round10で積み上げてきたプリセット9種（Kenney歩行スプライト3種＋絵文字風
静止画1種＋手続き生成5種: ウイルス/AIロボット/芝犬/おばけ/サメ）を全廃し、Kenney「Cube Pets
(2.0)」（CC0）のプレビュー静止画から5体（きつね/ねこ/ぺんぎん/ひよこ/ぱんだ）を抜粋した構成へ
入れ替えた。

### 26.1 素材と加工方針

- 取得元: https://www.kenney.nl/assets/cube-pets（CC0。ライセンス原文は
  `public/characters/LICENSE-kenney.txt`をCube Pets同梱の`License.txt`で更新済み）
- 使用ファイル: パック内`Previews/animal-{fox,cat,penguin,chick,panda}.png`
  （64×64px・アルファ透過・**左向き**3/4アングルの静止画1枚。スプライトシートではない）
- 加工は一切行わず、5枚を`public/characters/cubepet-{fox,cat,penguin,chick,panda}.png`へ
  そのままコピーしただけ（トリム・リサイズなし）
- 詳細な採番・アルファ境界の実測値は`public/characters/README_assets.md`参照

### 26.2 manifest.jsonの構成

全5エントリを`type:"static"`＋`sheet`指定PNG（`frameW:64, frameH:64, frames:1, scale:1`）で
統一した。`anchor:{x:32, y:54}`は5体共通の単一値（既存パターン踏襲。emoji-runner時代の
`(32,60)`と同様、1つのyを全キャラで共有する設計を維持した）。yの根拠: 5体それぞれの
実画像アルファ下端をPillowで実測すると`fox/cat=57, penguin/chick=45, panda=54`とばらつく
（3Dプレビューレンダリング時のモデルサイズ差によるフレーム内余白の違い）。個別にanchorを
持たせる案もあったが、仕様のシンプルさを優先し中央値`54`（pandaの実測値）を統一値として
採用した。結果としてpenguin/chickは見た目上わずかに高い位置に浮いて見えるトレードオフを
許容している（実機確認で著しい違和感があれば個別anchor化を再検討する）。
`baseFacing:-1`（素材は左向き）は全5体共通。

### 26.3 左右反転の実装（最重要指示）

**既存の`drawActor`（`src/render/sprites.ts`）に既に反転処理があることを精読で確認し、
新規実装は不要だった**: `flip = facing * (entry.baseFacing ?? 1)` → `ctx.scale(flip, ...)`は
`type:'sprite'`/`type:'static'`を問わず共通に適用される計算式で、旧`type:'static'`の
`emoji-runner`が`baseFacing:1`の左右対称デザインだったため反転の効果が見た目上顕在化して
いなかっただけだった。Cube Petsは非対称デザインのため`baseFacing:-1`を設定するだけで
「左向きが素・右移動時は水平反転」が正しく機能する。ユーザーアップロード画像
（`src/adapters/userCharacterImage.ts`）も同じ`drawActor`経路を通るため、同じ反転が
自動的に適用される（`baseFacing:1`のままなので、右移動時は素のまま・左移動時に反転される。
アップロード素材の向きは不明なため中立側を既定とする従来仕様を維持）。
`facing`自体の真実源は`core/scene.ts`の`facingAt`（水平移動でのみ更新・垂直移動中は直前を
維持）で従来通り。`sceneAt`の決定性・GIF書き出しとプレビューの同一描画という不変条件には
一切触れていない（`drawActor`の描画ロジック自体は無変更）。

### 26.4 手続き生成キャラの全廃（`src/render/sprites.ts`）

`generateProceduralWalkSheet`/`StaticFace`/`VirusSheet`/`AiRobotSheet`/`ShibaSheet`/
`GhostSheet`/`SharkSheet`の7関数と、それらを呼び分けていた`loadCharacterImage`の
`kind`スイッチ、`CharacterManifestEntry.procedural`フィールドを全て削除した。
`loadCharacterImage`は「①アップロード登録済みか→②sheet指定PNGをfetch」の2択のみに縮退し、
`sheet:null`かつ未アップロードの呼び出しは例外を投げる（現状の呼び出し元は必ずどちらかを
満たすため到達しない安全網）。**`type:'static'`の描画経路（`drawActor`のボビング・傾き・
足元影）とアップロード機構（`userCharacterImage.ts`/`registerUploadedCharacterImage`）は
無改修で温存**した。旧walkスプライト3枚（`robot_walk.png`/`male_adventurer_walk.png`/
`female_adventurer_walk.png`）は`public/characters/`から削除した。

### 26.5 やらないことリスト

- `verify-m4.mjs`は既に凍結済み（早期exit）のため無改修。`verify-final.mjs §18-6`は
  プリセット数を動的に検証する作りのため5体でもPASSする想定（実行結果は完了条件参照）
- `tests/`内の`characterId: 'virus'`等の文字列はレーン設定の純データ（実際のキャラ定義とは
  無関係な識別子）として使われているだけのため無改修（`grep`で確認済み）
- キャラごとの個別anchor化（§26.2のトレードオフ参照。実機確認結果次第で別途検討）

### 26.6 使い方ページ（`public/usage.html`）とトップナビリンク

`public/credits.html`と同じ完全自己完結の単一HTML（外部fetch・外部画像・CDN参照ゼロ）として
`public/usage.html`を新設した。`vite.config.ts`にbase設定はなく、`public/`直下のファイルは
無加工で`dist/`直下へコピーされるため、credits.htmlと同じ`/usage.html`絶対パスでアクセスできる。

配色は`theme.css`の主要トークン値のみを`<style>`冒頭にライトのAWSコンソール風として転記した
（`--nav-bg:#232f3e`・`--accent:#ff9900`・`--link:#0972d3`・`--bg:#f2f3f3`・`--surface:#ffffff`・
`--border:#d5dbdb`・`--text:#16191f`・`--text-sub:#545b64`・`--warning:#8d6605`。credits.htmlの
ダーク配色とは意図的に別トーンとし、アプリ本体のライトなAWSコンソール風カード言語に揃えた）。
上部にアプリのトップナビと同じ高さ44pxのネイビー帯、mainは`max-width:860px`中央寄せ、各節は
白surface・1px border・radius8px・薄いshadowのカードで、冒頭にページ内アンカーの目次を置く。

本文は「1. はじめに」から「9. トラブルシューティング」までの9節構成で、ファイルの開き方・
再生とシーク・ルート編集（エッジ/ノードポップオーバー・範囲選択・サイドバー）・分岐バッジの
見方・キャラクター選択・シートとズーム・GIF書き出し・トラブルシューティングを解説する。
ノードを「除外する」手順は記載していない（round7でUI入口が撤去済みのため）。

トップナビには`creditsLink`の直前に同型の`usageLink`（`href:'/usage.html'`）を追加し、
`topnav.append(navBrand, navDivider, usageLink, creditsLink, navSpacer, resetBtn)`とした。

### 26.7 ヘッダの「全体のキャラ数」ステッパー

サイドバーのレーン別トラフィック数（`RouteLane.actorCount`）とは別に、図全体の既定同時走行数
`RouteConfig.defaultActorCount`をヘッダに新設した。キャラピッカーの右隣（`charPickerDivider`の
直後）に「キャラ数」ラベル＋`createTrafficStepper`（レーン設定行と共有するステッパー部品）を
配置し、`rebuildRoute`・`resetBtn`ハンドラ・モジュール初期化時の3箇所で`updateHeaderActorCount`
を呼んで再構築する（`updateHeaderStats`と同じ隣接同期点規約）。`currentEdgePaths.length === 0`
の間は他のヘッダコントロールと同様に±ボタンをdisabled化する。

レーン別設定はデフォルトで`actorCount: null`（＝ヘッダの既定値に追従）を持ち、サイドバーの
ステッパーで数値を指定すると`setLaneActorCount`がそのレーンだけを上書きする。上書き中の行には
「既定に戻す」ボタンが現れ、押すと`actorCount`を`null`に戻してヘッダ既定へ再追従する。逆に
上書きなし（追従中）の行には「（既定）」の淡色表示が付く。ヘッダのステッパー操作は
`setDefaultActorCount`（`RouteLane.actorCount`のクランプ規則と同一のfloor後
`TRAFFIC_COUNT_MIN..MAX`クランプ）を呼び、`defaultActorCount`を更新する。実際にレーンへ反映
される走行数（`effectiveActorCount`）は追従中なら`defaultActorCount`、上書き中ならその
`actorCount`を採用する形で`buildLaneRuntimes`が解決する。

（round14b: 「サンプルを試す」ボタンの読み込み先を`aws-waf-alb-ec2-rds.drawio`へ変更。旧`architecture.drawio`は検証用フィクスチャとして`public/sample/`に残置している）

## 27. round15: ダークモード対応（ヘッダ切替・初期値ライト）

トップナビにテーマ切替ボタンを新設し、UIクローム（トップナビ・カード・サイドバー・
ポップオーバー・トースト・ダイアログ等）をライト⇔ダークで切替可能にした。初期値はライト
（`prefers-color-scheme`によるOS追従はしない、ユーザー要望どおりの固定初期値）。

### 27.1 テーマ機構: `data-theme`属性方式

`<html>`（documentElement）に`data-theme='dark'`を付与し、`theme.css`に
`:root[data-theme='dark']`ブロックを新設してトークン値を上書きする。ライト時は属性なし
（＝初期値ライトがDOM上も自明）。クラス切替（`.dark`）ではなく属性方式を選んだのは、
`:root[data-theme='dark']`が`:root`より詳細度で確実に勝つことと、FOUC対策のインライン
スクリプトから`document.documentElement.dataset.theme = 'dark'`の1行で操作できるため。
CSSファイル2枚方式（切替読み込み）は「theme.css唯一の真実源」構造を壊すため採用しなかった。

新設トークンは6個（`--dr-stage-bg`/`--dr-warning-bg`/`--dr-warning-border`/
`--dr-tooltip-bg`/`--dr-tooltip-text`/`--dr-accent-text`）に絞った。既存の直書き22箇所の
内訳は「トークン化8箇所＋据え置き14箇所」。据え置き14箇所（トップナビの`#fff`/`#d1d5db`、
`--dr-seg-active`背景に対する`color:#fff`4箇所、sync-highlightの青系rgba、export-overlayの
スクリム）は「両テーマ共通のダーク面／効果」に載っており据え置きが最小差分。トークン化は
元の8箇所（警告帯・route-empty-notice・シークバーtick/tooltip/thumb・dropzoneのdragover透過等）に、
設計照合時に新たに見つかったオレンジ地ボタン3種の文字色（`color: var(--dr-text)`のままだと
ダークで明文字×オレンジ地に破綻）を加えた計11箇所。

**最大の落とし穴はオレンジ地ボタン3種**（`.dr-btn-primary`/`.dr-pill-primary`/
`.dr-btn-icon`）だった。いずれも`color: var(--dr-text)`を使っており、`--dr-text`が
ダークで明色（`#eef0f4`）に変わると「オレンジ地×明文字」で読めなくなる。両テーマで
固定の`--dr-accent-text: #16191f`を新設して置き換えた。

### 27.2 ステージ（`.dr-stage`）は両テーマとも白固定

`.dr-stage`は専用トークン`--dr-stage-bg`（両テーマとも`#ffffff`固定）を切り出し、カード面と
共有していた`--dr-surface`から独立させた。ダーク化を見送った理由:

- drawio図のラベルはvendorが既定色`black`をインラインで焼くため、CSSでの救済ができない
  （ダーク地では図が読めなくなる）
- canvas側（`render/effects.ts`・`render/debugOverlay.ts`・`render/OverlayRenderer.ts`・
  `core/constants.ts`）の色は全て明地前提の生値で、CSS変数を一切読まない
  （`getComputedStyle`使用箇所ゼロ）
- GIF書き出し（`export/rasterizeSvg.ts`）は背景`#ffffff`固定であり、ステージを白のままに
  すれば「画面プレビュー＝GIF出力」の見た目一致が保たれる

周囲（トップナビ・ヘッダカード・サイドバー・フッタ）が全てダーク面になるため、白いステージは
Figma／draw.ioダークモードの「白いアートボード」と同じ扱いになり、意図的な「文書領域」として
見える。この方針により、canvas描画色・GIF書き出しパイプラインは一切変更不要になった。

### 27.3 永続化: localStorageの初導入

キー`'dr-theme'`、値`'light' | 'dark'`でlocalStorageへ保存する（本プロジェクト初の
ストレージ利用）。保存値なし＝ライト（初期値＝デフォルト値であり、再訪時の復元は
UX改善として矛盾しない）。読み書きとも`try/catch`で保護し、Safariプライベートモード等で
ストレージが使えない環境でもテーマ切替自体は継続動作する。

**FOUC対策**: ビルド後はCSSが先に当たるため、`main.ts`実行までの一瞬ライトで描画される
恐れがある。`index.html`の`<head>`（`<title>`の直後、CSS/JS読み込みより前）に3行のインライン
スクリプトを追加し、`localStorage.getItem('dr-theme') === 'dark'`なら
`document.documentElement.dataset.theme = 'dark'`を先行適用する。`main.ts`側は起動時に
`applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')`を呼んで
先行適用済みの状態からボタン表示（テキスト・aria-label・aria-pressed・title）を同期する
（`documentElement`への書き込みは冪等なので、この呼び出しで値が変わることはない）。

### 27.4 トグルUI

トップナビの`navSpacer`と`resetBtn`の間に`button.dr-theme-toggle`（ナビ用ゴーストボタン、
新設）を配置した。「押すと切り替わる先」をラベルにする方式（ライト時は`☾︎ ダーク`、
ダーク時は`☀︎ ライト`。異体字セレクタU+FE0Eでカラー絵文字化を防ぐ）。表示・aria属性・
localStorage保存は全て`applyTheme('light' | 'dark')`関数に一元化し、クリックハンドラは
現在の`documentElement.dataset.theme`を見て次の状態を渡すだけにした。

### 27.5 スコープ外にしたもの

- canvas描画色（`effects`/`debugOverlay`/`OverlayRenderer`/`constants`/`sprites`）は無改修
- GIF書き出し（`export/rasterizeSvg.ts`/`export/exportGif.ts`）は無改修
- `public/usage.html`（独立ライトテーマ）・`public/credits.html`（既にダーク固定）は
  theme.css非参照の完全独立スタイルのため対象外（ダークのアプリから遷移するとusageは
  ライトのまま表示されるが許容する）
- `routePanel.ts`の`badgeTextColor`等、JS側の色ロジックは無変更

## 28. round16: EdgePopoverの終了アクションをアイコン選択式に／図形バージョンのキャラ5体追加

### 28.1 EdgePopover終了アクションのアイコン選択式UI

`EdgePopover`（`ui/edgePopover.ts`）の終了アクションを`<select>`プルダウンから、アイコン+
ラベルのタイルを3列グリッドで並べて1つ選ぶ形式へ変更した。真実源`END_ACTION_OPTIONS`
（`ui/laneControls.ts`）にアイコン絵文字を合成した`END_ACTION_ICON_OPTIONS`を新設し、
新関数`createEndActionPicker`がそれを描画する。アイコンは`render/effects.ts`の各演出の
絵柄に対応させた（write=📝書類、defeat=💫周回する星、search=🔍虫眼鏡、signal=📶電波、
wait=💬吹き出し、joy=✨きらめく星、なし=－）。選択中タイルは`aria-pressed`+強調枠
（`--dr-link`の2px枠＋`--dr-selected-bg`）でハイライトする。CSSは新規`.dr-end-action-picker`/
`.dr-end-action-tile`系（`theme.css`）で、既存の`.dr-icon-tile`系トークンと同じダークモード
対応トークンのみを参照するため個別のダーク上書きは不要。ポップオーバー幅280pxのまま崩れない
（3列×最大3行=7択が収まる設計）。

`NodePopover`のトラフィック行の終了アクション（`<select>`のまま）は変更していない。行が
最大インバウンド/アウトバウンド合わせて多数並ぶコンパクトな一覧のため、行ごとにアイコン
グリッドを展開すると縦に長大化しすぎると判断し、ユーザー指示どおり「エッジ側が主目的、
無理に広げなくてもよい」を採用した（`createEndActionSelect`は現状維持で温存）。

### 28.2 図形バージョンのキャラ5体（procedural生成の小さな復活。round17で撤去済み）

**round17追記: 本節で追加した図形キャラ5体・`render/proceduralCharacters.ts`一式は、
ユーザー指示により round17（§29.5参照）で全廃した。** 以下は当時の実装記録として残す。

キャラクターピッカーに「小さい丸／四角／棒人間／雷マーク／バイキンマーク」の5体を、既存の
Cube Pets動物5体より前の並び順で追加した（`public/characters/manifest.json`が唯一の並び順の
真実源であり、`CharPicker`・`CharTileList`（RoutePanelレーン設定行）はいずれも同じ配列を
そのままタイル化するため、manifest側の並びを変えるだけで両方に反映される）。

round14で全廃した手続き生成キャラのフレームワーク（`generateProceduralWalkSheet`等7関数＋
`CharacterManifestEntry.procedural`フィールド）を復活させるのではなく、
「`shapeId`→64x64 canvasへの決定的描画→`toDataURL('image/png')`」という最小構成だけを
`render/proceduralCharacters.ts`に新設した。manifest.json側は`sheet: "procedural:<shapeId>"`
という特殊値を書くだけで、`characterManifest.ts`の`loadCharacterManifest`がロード時にこれを
検出し、`generateProceduralCharacterDataUrl`が返すdata URLへ差し替える（純粋関数
`parseProceduralSheet`でプレフィックス判定を分離し、Vitestで直接テストできるようにした）。
以降（`sprites.ts`の`loadCharacterImage`/`drawActor`、GIF書き出し）は通常のsheet指定PNG
キャラと完全に同じ経路（`new Image(); img.src = <文字列>`）に乗るため無改修で動く
（`loadCharacterImage`がfetchでなくImage要素でロードする実装だったことがdata URL対応を
無償で成立させた）。

5体とも`type:"static"`・`frameW/frameH:64`・`anchor:{x:32,y:54}`統一（round14のCube Pets
anchor統一方針を踏襲）。`baseFacing`は指定しない（省略時=1のまま）。全形状は元々「素の姿が
右向き基準」として描いているため、円・四角のような対称図形はもちろん、棒人間・雷・
バイキンのような非対称図形も既存の`flip = facing * (baseFacing ?? 1)`機構だけで正しく反転する
（新規の向き制御コードは不要）。白背景ステージでの視認性確保のため、全形状に共通の
ダーク輪郭線（`#232F3E`、他コンポーネントと同じインク色）を必ず付けた。

バイキンマーク（`shape-germ`）は、round9で作られ後にround14で撤去されていた「かわいい系
ウイルスデザイン」（パステル紫ピンク＋こんぺいとう突起＋つぶらな目＋ω口＋頬赤み）の記述を
踏襲して新規に描き起こした（旧実装のコード自体はgit履歴の圧縮により参照できなかったため、
記録されていた特徴語から再構成した）。

`generateProceduralCharacterDataUrl`は`${shapeId}:${size}`でキャッシュし、`size!==64`のときは
`ctx.scale(size/64, size/64)`で描画全体を拡大縮小する（実装中の自己レビューで、キャッシュキーを
shapeIdのみにしていたため異なるsizeを指定しても最初に生成したサイズのdata URLが返ってしまう
不具合と、size未対応で描画座標が64px固定のままだった不具合の2点を発見し修正した。現状の
呼び出し元は常に既定size=64のみを使うため実害はなかったが、関数として不正確だったため
修正した）。

動作確認はブラウザ（Playwright, `npm run dev`/`preview`）で①ヘッダドロップダウンに図形5体
→Cube Pets5体の順で10タイル表示、②各キャラへの切替が例外なく完了、③サンプル図面上で
選択キャラが走行、④EdgePopoverのアイコングリッドがライト/ダーク両テーマで崩れずハイライト
表示、の4点を目視確認済み（コンソール/ページエラー0件）。E2E（`scripts/verify-round14.mjs`）は
round14当時のmanifest件数=5固定チェックが本ラウンドの変更と矛盾するため、cubepet-*5体＋
図形5体の計10件・図形エントリは`procedural:*`sheetでPNGを持たない、という新しい期待値に
更新した。

## 29. round17: UX改善3件／devサーバーのvendorロード二重base pathバグ修正／キャラ差し替え（図形5体→Kenney Pixel Platformer 10体）

### 29.1 devサーバーで図が描画できない不具合の調査・修正（発端: shionの実機確認報告）

**症状**: `npm run dev`でのみ（`npm run preview`のビルド成果物では非再現）、
`waitForVendorReady`が8秒でタイムアウトし「drawio vendorスクリプトのロードがタイムアウトしました」
となって図が一切描画できない。

**原因**: `index.html`の`<script src="%BASE_URL%vendor/viewer.min.js">`のような、
**HTML属性内で`%BASE_URL%`プレースホルダーを使ったscript src**が、devサーバー限定で
base pathが二重に付与されていた（実測: `http://localhost:PORT/moveing_drawio/moveing_drawio/vendor/viewer.min.js`
への404）。Viteのdevサーバーは、HTML内の`src`/`href`属性が`/`始まりのとき自動でbaseを
前置する機能を持つ（module script `src="/src/main.ts"`が`%BASE_URL%`無しで動いている理由）。
`%BASE_URL%`置換（index.html内テキストのプレースホルダー展開）を経て既に
`/moveing_drawio/vendor/...`（`/`始まり）になった文字列に対し、この自動前置がもう一度
働いてしまい二重化する。`vite build`の成果物（`dist/index.html`）ではこの自動前置パスが
通らず`%BASE_URL%`置換のみが効くため単一base付与のままで、previewでは再現しなかった
（devサーバーとbuildでHTML変換パイプラインの一部が異なることに起因する差分）。
`window.SHAPES_PATH`等、`<script>`の**テキスト内容**として書かれた`%BASE_URL%`は
HTML属性のsrc/href自動前置の対象外のため二重化しない（実際に二重化していたのは
`<script src=...>`2箇所のみだった）。

**修正**: 該当2箇所を`%BASE_URL%`を使わずルート絶対パス直書き（`/vendor/viewer.min.js`等）に
変更した。module entry scriptと同じ「ルート絶対パスを直書きし、base付与はVite/devサーバーの
自動前置1回だけに任せる」方式に統一したことで、dev/build両方で正しく単一baseが付与される。
`vite build`後の`dist/index.html`で二重化していないこと・`npm run dev`でサンプル図面が
実際に描画されることの両方を確認済み。

### 29.2 usage.htmlの常時「アプリに戻る」導線＋ダークモード追従

`.usage-nav`（トップの紺ナビ帯）に`position: sticky; top: 0`を付与し、右端に
`← アプリに戻る`リンク（`href="./"`、既存の最下部`.back`リンクと同じ相対パス。最下部の
リンクも温存）を追加した。スクロール位置に関わらず常時アプリへ戻れる。

usage.htmlはDESIGN.md §27.5で「theme.css非参照の独立ライトテーマ、ダークモード対象外」と
意図的にスコープ外にしていたが、今回「ダークモードのスタイルも既存の仕組みに合わせる」
指示を受け、メインアプリと**同じlocalStorageキー`'dr-theme'`を読むだけの最小限の追従**を
追加した（index.htmlと同じFOUC対策インラインスクリプトをhead先頭に設置し、
`:root[data-theme='dark']`ブロックでtheme.cssのダーク値と同じ色をトークン上書きする）。
usage.html自体にトグルボタンは置かない（メインアプリ側の選択に追従するのみ。「合わせる」の
最も単純な解釈）。

### 29.3 初期画面ドロップUIの再設計

`.dr-dropzone`（画面いっぱいの受付領域、dragover時ハイライトは維持）の中に、新設した
`.dr-dropzone-card`（点線枠・上向き矢印アイコン(SVG, currentColor)・タイトル・補足文の
明確な視覚ターゲット）を1つ中央配置した。カード自体を`<label>`にして`fileInput`を内包し、
カード内どこをクリックしてもファイル選択ダイアログが開く（`ui/charPicker.ts`の
アップロードタイルと同じ`<label>`+`prepend(fileInput)`パターンをカード全体へ拡張）。
dragover中は外側全体の色づけに加え、カード自体もアクセント色の太枠＋わずかな拡大
（`transform: scale(1.02)`）で二重に強調する。「サンプルを試す」ボタンはカードの下に
「または」区切りを挟んで引き続き目立つ位置（`.dr-btn-primary`）に配置した。

SVG組み立てのため、`el()`（`document.createElement`のみ対応）とは別に
`svgEl()`（`document.createElementNS`）を`ui/dom.ts`へ新設した（innerHTML禁止方針を
SVGにも適用するため）。

既存のE2Eセレクタ（`.dr-dropzone input[type="file"]`・`.dr-status`）は構造変更後も
そのまま存在するため無改修で動く。

### 29.4 初回チュートリアル（暗転オーバーレイ＋3ステップ）

新規`ui/tutorial.ts`の`Tutorial`クラス。構成図を初めて開いたとき（`handleFile`成功時、
二重`requestAnimationFrame`でレイアウト確定を待ってから）、`localStorage['dr-tutorial-seen']`
が未設定の場合のみ自動表示する。

**ステップ構成（3ステップ）**:

1. 「① 再生してキャラを走らせる」— `playPauseBtn`＋`speedGroup`をスポットライト
2. 「② 経路を編集する」— `stage`（キャンバス全体）をスポットライト
3. 「③ キャラを選んでGIFに保存」— `charPicker.root`＋`exportBtn`をスポットライト（2対象）

各ステップは「スキップ」「次へ」ボタン（最終ステップのみ「はじめる」）。Escでも終了できる。
いずれの終了経路（スキップ／最終ステップ完了／Esc相当）も`localStorage`へ既読フラグを書く。

**スポットライトの実装方式**: 対象要素の`getBoundingClientRect()`を基に、
`box-shadow: 0 0 0 9999px rgba(10,14,20,0.65)`トリック（intro.js/driver.js等で広く使われる
手法）で「穴あき暗転」を描く純粋な装飾`<div>`（`position:fixed`、対象と同じ矩形＋8pxパディング）
を1対象につき1枚生成する。実際のDOM要素のz-index/positionには一切触れないため、
GIF書き出し（別canvas）・既存verifyスクリプト・popover等の重なり順に副作用ゼロ。
対象が0件（またはサイズ0＝非表示中）の場合は`.dr-tutorial-fallback-dim`（単純な全画面暗転）
にフォールバックする。カードの配置は`core/popoverPlacement.ts`の`placePopover()`を
viewport全体を「stage」に見立てて再利用し、実装を増やさなかった。

**再表示導線（任意ボーナス要件）**: トップナビに「?」ボタン（`.dr-tutorial-help-btn`）を
新設し、既読フラグを無視して`tutorial.start()`を呼ぶ。`window.__dr.tutorial`に
`start`/`resetSeen`のE2Eフックも追加した（`resetSeen`は既読フラグのみ削除し、次回の
図面ロード成功時に自動表示を再現できるようにする代替手段）。

z-indexは既存の階層（popover20・selectionbar30・exportダイアログ100・toast200）を踏まえ、
exportダイアログより上・toastより下の`150`を採用した。

### 29.5 キャラクター差し替え: 図形5体（round16）を撤去し、Kenney「Pixel Platformer」10体を追加

ユーザー方針変更により、round16で追加した手続き生成の図形キャラ5体と、それを支える
`render/proceduralCharacters.ts`（shapeId→canvas描画→data URL化）一式・
`characterManifest.ts`の`parseProceduralSheet`等の対応コード・関連テストを全て削除した
（§28.2に撤去済みの記録を残す）。

代わりにKenney「Pixel Platformer」から、背景タイル5種（そら/すな/くさ/つち/もり。
24×24pxの無地単色タイル）とキャラクタータイル5種（みどり/あおい/ピンク/オレンジの
エイリアン風＋とげとげキャラ。同じく24×24px）の計10体を、`cubepet-*`5体より前
（背景5→キャラ5→Cube Pets 5の順、計15体）に追加した。詳細な採番・実測値は
`public/characters/README_assets.md`「round17」節を参照。

**ぼやけ対策**: 24px素材を`scale:3`（72px相当。Cube Petsの64pxに近い見た目サイズ）で
拡大描画するとブラウザ既定のバイリニア補間でにじむため、`CharacterManifestEntry`に
`pixelArt?: boolean`を新設した。描画箇所は`sprites.ts`の`drawActor`と`ui/charTile.ts`の
`renderCharThumbnail`の2箇所のみ（GIF書き出しは`drawActor`を内包する`OverlayRenderer`を
そのまま再利用するため自動的に対応する）で、`pixelArt:true`のときだけ描画直前に
`ctx.imageSmoothingEnabled = false`を設定する（`ctx.save()`/`restore()`の対象に
`imageSmoothingEnabled`も含まれるため、他キャラの描画には一切影響しない）。

**anchor/baseFacing**: キャラタイル5種はPillowでアルファ境界を実測すると共通で
`x:2-21, y:1-23`だったため`anchor:{x:12,y:23}`（フレーム中央下端）に統一。背景タイルは
「足元」概念が無い単色塗りのため`anchor:{x:12,y:12}`（フレーム中央）とした。キャラタイル
5種は目視確認の結果いずれもヘルメット越しの正面顔で左右対称のデザインだったため、
`baseFacing:1`（中立）を明示的に設定した（反転しても見た目は変わらないが、値を省略せず
明記することで「向きを画像を見て判断した」という意図をmanifest上に残した）。

**E2E**: `scripts/verify-round14.mjs`のmanifest静的検査を、cubepet-*5体（`baseFacing:-1`
固定）＋新規10体の計15エントリという新しい期待値に更新した（PNGファイル存在チェックは
cubepet-*.pngのみを対象にしていたため無改修のまま通る）。
