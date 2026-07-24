# characters/ — プリセットキャラ素材メモ

## round17: Kenney「Pixel Platformer」タイル10体を追加（現行構成。計15体）

ユーザー指示により、round16で追加した手続き生成の図形キャラ5体（shape-circle/square/stick/
lightning/germ。`src/render/proceduralCharacters.ts`ごと）を全廃し、代わりにKenney
「Pixel Platformer」から抜粋した背景タイル5種＋キャラタイル5種の計10体を追加した
（round14のCube Pets 5体はそのまま維持。並び順は「背景5→キャラ5→Cube Pets 5」の計15体）。

### 出典

- 素材パック: **Kenney「Pixel Platformer (1.2)」**（CC0）
- 取得元: https://kenney.nl/assets/pixel-platformer
- 取得日（パック内License.txt記載のCreation date）: 2023-10-07
- ライセンス原文: 同ディレクトリの`LICENSE-kenney.txt`に、round14のCube Pets原文の下へ
  Pixel Platformer同梱`License.txt`の内容を追記した（両方ともCC0）

### 加工内容

いずれも**24×24px・無加工でそのままコピー**（トリム・リサイズ・向き変更なし）。

| 種別 | 元ファイル | コピー先 |
|---|---|---|
| 背景タイル | `Tiles/Backgrounds/tile_0000.png` | `pixel-bg-sky.png` |
| 背景タイル | `Tiles/Backgrounds/tile_0004.png` | `pixel-bg-sand.png` |
| 背景タイル | `Tiles/Backgrounds/tile_0007.png` | `pixel-bg-grass.png` |
| 背景タイル | `Tiles/Backgrounds/tile_0020.png` | `pixel-bg-dirt.png` |
| 背景タイル | `Tiles/Backgrounds/tile_0022.png` | `pixel-bg-forest.png` |
| キャラタイル | `Tiles/Characters/tile_0000.png` | `pixel-char-green-alien.png` |
| キャラタイル | `Tiles/Characters/tile_0002.png` | `pixel-char-blue-alien.png` |
| キャラタイル | `Tiles/Characters/tile_0004.png` | `pixel-char-pink-alien.png` |
| キャラタイル | `Tiles/Characters/tile_0006.png` | `pixel-char-orange-alien.png` |
| キャラタイル | `Tiles/Characters/tile_0008.png` | `pixel-char-spiky.png` |

背景タイルは無地の単色24×24塗り（不透明・アルファなし）で、実測RGB値から見た目に合う
和名を付けた（`tile_0000`=(223,246,245)の薄いミント白→「そら」、`tile_0004`=(251,201,123)の
サンドオレンジ→「すな」、`tile_0007`=(127,240,165)の明るい緑→「くさ」、`tile_0020`=
(203,129,94)のテラコッタ→「つち」、`tile_0022`=(46,176,130)の深い緑→「もり」）。

キャラタイルは、ヘルメットを被った丸顔のエイリアン風4種（緑・青・ピンク・オレンジ、いずれも
Pillowで拡大表示して目視確認済み）＋グレーの棘だらけの笑顔キャラ1種（`tile_0008`）。
4種のエイリアンはヘルメット越しの正面顔で左右対称のデザインのため、`baseFacing`は
中立値`1`を明示的に設定した（反転しても見た目は変わらないが、ticket指示「向きを画像を見て
正しく設定する」に応え、省略せず明記した）。

### manifest.jsonへの反映

`frameW:24, frameH:24, frames:1, type:"static", pixelArt:true, scale:3`
（24px素材を72px相当まで拡大表示。round14のCube Pets（64px）に近い見た目サイズになるよう
整数倍率3を選んだ）。`anchor`はキャラタイル・背景タイルで異なる方針を採った。

- キャラタイル: Pillowでアルファ境界を実測すると5種とも共通で`x:2-21, y:1-23`
  （フレーム最下段=y23まで絵が達している）だったため、`anchor:{x:12, y:23}`
  （フレーム中央下端）を採用した。
- 背景タイル: 単色塗りで「足元」の概念が無いため、`anchor:{x:12, y:12}`（フレーム中央）
  を採用した（足元影は本体の少し下に小さく出るのみで見た目上の破綻はない）。

### ぼやけ対策（pixelArtフラグ）

24px素材を72px相当まで拡大描画するとブラウザ既定のバイリニア補間でにじむため、
`CharacterManifestEntry.pixelArt:true`を新設した。`src/render/sprites.ts`の`drawActor`と
`src/ui/charTile.ts`の`renderCharThumbnail`の2箇所（描画箇所の全て。GIF書き出しは
`drawActor`を経由するOverlayRendererを再利用するため自動的に対応する）で、pixelArt指定時のみ
`ctx.imageSmoothingEnabled = false`を適用しnearest-neighbor描画に切り替える。Cube Pets等
既存キャラはこのフラグを持たないため見た目に一切影響しない。

### クレジット表記

`public/credits.html`にKenney「Pixel Platformer」のエントリを追加した（Cube Petsと同じ
CC0のフォーマットに揃えている）。

---

## round16: 手続き生成の図形キャラ5体（round17で撤去済み）

ユーザー指示により、`shape-circle`（小さい丸）/`shape-square`（四角）/`shape-stick`
（棒人間）/`shape-lightning`（雷マーク）/`shape-germ`（バイキンマーク）の5体を
`src/render/proceduralCharacters.ts`のcanvas手続き生成（`"procedural:<shapeId>"`という
manifest.json上の特殊sheet値をcharacterManifest.tsが検出し、`toDataURL('image/png')`の
data URLへ差し替える方式）で実装していたが、round17でユーザー指示によりPNGファイルを
持たない一時的な仕組みごと全廃した（`proceduralCharacters.ts`本体・関連テスト・
manifest.jsonのエントリ・characterManifest.tsの`parseProceduralSheet`等を削除）。
経緯の参照用にこの節のみ残す（PNGファイル自体はそもそも生成しておらず削除対象なし）。

## round14: Kenney「Cube Pets」5体へ全面差し替え

ユーザー指示により、それまでのプリセット9種（Kenney歩行スプライト3種＋絵文字風静止画1種＋
手続き生成5種）を全廃し、Kenney「Cube Pets」から抜粋した5体の静止画キャラへ入れ替えた
（経緯・設計判断はDESIGN.md §26参照）。**旧世代の記録はこのファイル末尾「旧世代（M2〜round10）
の記録」節に残している**（PNGファイル自体は削除済みだが、経緯の参照用に文章のみ保持）。

### 出典

- 素材パック: **Kenney「Cube Pets (2.0)」**（CC0 / クレジット不要だが礼儀として記載する）
- 取得元: https://www.kenney.nl/assets/cube-pets
- 取得日: 2026-07-20
- ライセンス原文: 同ディレクトリの `LICENSE-kenney.txt`（パック同梱`License.txt`のコピー、CC0。
  round14でCube Pets同梱の内容に更新した）

### 加工内容

パック内 `Previews/animal-{fox,cat,penguin,chick,panda}.png`（各64×64px・アルファ透過・
**左向き**3/4アングルの静止画1枚。スプライトシートではない）を**加工せずそのままコピー**した
（トリム・リサイズ・向き変更いずれも行っていない）。

### ファイル一覧

| ファイル | 元キャラ | サイズ |
|---|---|---|
| cubepet-fox.png | fox（きつね） | 64×64px |
| cubepet-cat.png | cat（ねこ） | 64×64px |
| cubepet-penguin.png | penguin（ぺんぎん） | 64×64px |
| cubepet-chick.png | chick（ひよこ） | 64×64px |
| cubepet-panda.png | panda（ぱんだ） | 64×64px |

### manifest.json（round14で5種に全置換）

`public/characters/manifest.json` は
`{id,name,sheet,frameW,frameH,frames,anchor,scale,type,baseFacing,themeColor}` 形式の配列。
5体全てが `type:"static"` ＋ `sheet` 指定PNG（`frameW:64,frameH:64,frames:1,scale:1`）という
同一構成。並び順が選択パレットの表示順＝先頭(`cubepet-fox`)が起動時の既定キャラになる。

| id | name | sheet | anchor | baseFacing | themeColor |
|---|---|---|---|---|---|
| cubepet-fox | きつね | cubepet-fox.png | {32,57} | -1（左向き素材） | #E8862E |
| cubepet-cat | ねこ | cubepet-cat.png | {32,57} | -1 | #8A7FA8 |
| cubepet-penguin | ぺんぎん | cubepet-penguin.png | {32,45} | -1 | #3A4A5A |
| cubepet-chick | ひよこ | cubepet-chick.png | {32,45} | -1 | #FFC53D |
| cubepet-panda | ぱんだ | cubepet-panda.png | {32,54} | -1 | #4A4A55 |

#### anchor.yはキャラ別の実測値（round14レビュー修正で個別値化）

`anchor`はフレーム内の足元アンカー（この点がScene.actorの座標に一致するように描画される）。
5体は同じ64×64フレームでもキャラ本体のサイズ・配置が異なり、Pillowでアルファチャンネルの
下端(y)を実測すると以下のようにばらついた（3Dプレビューをレンダリングした際のモデルサイズ差
により、フレーム内の上下余白が動物ごとに違うため）。

| id | アルファ下端(y) |
|---|---|
| fox | 57 |
| cat | 57 |
| penguin | 45 |
| chick | 45 |
| panda | 54 |

当初は既存のemoji-runner（`(32,60)`という単一値を全キャラで共有する設計）を踏襲し、5体の
中央値`54`を単一の統一値として採用していたが、検証員の実機確認でpenguin/chickが足元影から
約9px浮いて見える違和感が指摘されたため、round14レビュー修正でキャラごとの実測値をそのまま
`anchor.y`に採用する**個別値**方式へ変更した（`anchor.x`は5体とも`32`で変更なし）。

| id | anchor.y（採用値） |
|---|---|
| fox | 57 |
| cat | 57 |
| penguin | 45 |
| chick | 45 |
| panda | 54 |

### 左右反転（最重要のユーザー指示）

Cube Pets素材は**左向き**のため、5体とも `baseFacing:-1` を設定した。
`src/render/sprites.ts`の`drawActor`で `flip = facing * (entry.baseFacing ?? 1)` として
`ctx.scale(flip, ...)`する反転処理は、**`type:'sprite'`/`type:'static'`を問わず既存のまま
共通に適用される**（round14で新規実装したのではなく、既存の計算式がそのまま機能することを
精読で確認した。DESIGN.md §26.3参照）。これにより「素材は左向き・右方向へ移動中は自動的に
水平反転して右向きになる・左方向への移動時は素のまま」という仕様どおりの見た目になる。

ユーザーアップロード画像（`src/adapters/userCharacterImage.ts`）は同じ`drawActor`経路を通る
ため同じ反転が適用されるが、アップロード素材の向きは不明なため引き続き`baseFacing:1`
（中立・右向き扱い）を既定にしている。

### 静止画キャラ共通の演出（`drawActor`が自動付与。無改修）

足元影・sin波ボビング（周期0.4s・振幅3px）・進行方向への8°傾きは`type:"static"`共通の演出
として`src/render/sprites.ts`の`drawActor`が自動付与する（DESIGN.md §8.4）。Cube Pets・
ユーザーアップロード画像のどちらも同じ演出を受ける。

---

## 旧世代（M2〜round10）の記録

以下はround14で削除済みのプリセット（PNGファイル自体は残っていない）についての経緯メモ。
参照用に文章のみ残す。

### 旧Kenney「Toon Characters」スプライト3種（削除済み）

- 素材パック: Kenney「Toon Characters」（CC0）
- 取得元: https://kenney.nl/assets/toon-characters
- 加工内容: `PNG/Poses/character_*_walk0.png`〜`walk7.png`（各96×128px）をImageMagickの
  `+append`で横一列に連結し、歩行専用スプライトシート（768×128px・8コマ）を生成
- ファイル: `robot_walk.png` / `male_adventurer_walk.png` / `female_adventurer_walk.png`
  （id: `robot` / `male-adventurer` / `female-adventurer`。いずれも`baseFacing:-1`）
- M2時点のプレースホルダー（procedural-runner）はM4で実体のKenneyキャラに置き換えられていた

### 旧絵文字風静止画1種（削除済み）

- id: `emoji-runner`。`sheet:null`＋`generateProceduralStaticFace`によるcanvasプリミティブ
  生成（黄色い顔＋目＋ほっぺ＋笑顔）。`anchor:{32,60}`・`baseFacing:1`（左右対称デザインの
  ため反転の効果が見た目上顕在化していなかった）

### 旧手続き生成キャラ5種（M6/round6/round10、削除済み）

`sheet:null`＋`procedural`フィールドで種別指定していた、外部素材不使用のオリジナルデザイン
キャラ群。乱数(`Math.random`)は一切使わずフレーム番号由来の三角関数のみで決定的に
アニメーションを生成していた。

| id | procedural | 概要 |
|---|---|---|
| virus | virus | パステル紫のトゲトゲ球体ブロブが脈動する8コマ歩行（M6） |
| ai-robot | ai-robot | デフォルメ2頭身のちびロボット。アンテナ先端が明滅しつつ左右に揺れる（round6） |
| shiba | shiba | 横長体型の芝犬。4足のトロット歩様（round6） |
| ghost | ghost | 白いゴースト。丸い頭部＋波打つ裾で上下浮遊（round6） |
| shark | shark | 横長体型のオレンジのサメ。尾びれスイング＋全身の上下スイム（round10） |

いずれも`src/render/sprites.ts`の各`generateProcedural*Sheet`関数（`arc`/`roundRect`/
`quadraticCurveTo`等のcanvasプリミティブ）で実装されており、round14で関数ごと削除した。
