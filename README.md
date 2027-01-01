# 1限リーチマップ

各大学・キャンパスに1限（1時限目）に間に合う駅を、公開時刻表（GTFS）から OpenTripPlanner (OTP) と全国統合GTFSの逆CSAで計算して地図上に表示する静的Webアプリです。主地域に加え、300km以内の他地域鉄道駅からの通学圏も反映しています。

- 収録: 461キャンパスエントリ / 317大学
  - 関東圏: 257エントリ（170大学）
  - 名古屋圏: 65エントリ（45大学）
  - 関西圏: 88エントリ（59大学）
  - 中部・東海圏: 32エントリ（32大学）
  - 九州・沖縄圏: 7エントリ（6大学）
  - 東北圏: 7エントリ（5大学）
  - 四国圏: 5エントリ（2大学）
- 主な機能:
  - 大学・キャンパス選択、都道府県絞り込み、「通学圏のある大学のみ」トグル
  - 大学一覧は実際の読み仮名による五十音順で並び、ひらがな・カタカナの読みでも検索可能
  - 大学を選ぶと、1限に間に合う駅を所要時間の7段階色分けで表示
  - 駅クリックで大学までの経路（乗換・時刻・ジオメトリ）を表示
  - 「駅から大学を探す」逆引き検索
  - 全国横断の通学圏: 主地域の駅に加え、300km以内の他地域鉄道駅から1限に間に合う駅を表示（例: 大阪府の大学から中部圏の駅）
- 地図: Leaflet（Canvas描画）+ OpenStreetMap タイル

## 起動

静的ファイルなので任意のHTTPサーバで配信できます。

```bash
cd map-site
python3 -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/
```

`?debug=1` を付けると検証用に `window.__reachMap` が公開されます。

## ファイル構成

```text
map-site/
├─ index.html / styles.css / app.js
├─ data.js                   大学一覧・メタ情報（軽量）
├─ data/
│  ├─ universities.json      大学・キャンパスカタログ（OSM/Overpass ベース）
│  ├─ university-kana.json   大学名のひらがな読み（五十音順ソート・検索用）
│  ├─ routes/<id>.json       駅→大学の経路ジオメトリ（校区単位・遅延取得）
│  ├─ stations/<id>.json     大学→各駅の所要時間一覧（遅延取得）
│  └─ station-index.json     駅名前引き用索引（初回検索時に遅延取得）
├─ scripts/
│  ├─ station-times.mjs      1限時刻・出典URL・座標・地域(region)の定義
│  ├─ regions.mjs            地域別のGTFS/OTP設定（kanto/nagoya/kansai/chubu/kyushu/tohoku/shikoku + CROSS_REGION）
│  ├─ survey-expansion.mjs   全国拡張用のGTFS供給源・候補大学調査
│  ├─ compute-reachability.mjs  OTPで主地域の経路検索（GTFSハッシュ増分キャッシュ・並列対応）
│  ├─ compute-cross-reachability.mjs 全国統合GTFSの逆CSAで他地域鉄道駅からの通学圏を追加計算
│  ├─ build-japan-combined-gtfs.mjs 全国統合GTFS（6地域統合GTFSのID統合・重複近鉄除外・駅クラスタリング）生成
│  ├─ reachability.json / routes.json 主地域OTP計算の中間生成物（.gitignore 対象）
│  ├─ cross-reachability.json / cross-routes.json 全国横断計算の中間生成物（.gitignore 対象）
│  ├─ reachability-cache.mjs  キャッシュ指紋・再利用判定・並列リミッタ
│  ├─ reachability-cache.test.mjs  キャッシュ判定の単体テスト
│  ├─ build-data.mjs         データ生成
│  ├─ build-docs.mjs         docs/data-sources.md からWeb配信用HTMLを生成
│  ├─ build-site.mjs         公開用 dist/ を生成（GitHub Pages デプロイ用）
│  ├─ scrape-meitetsu.mjs / build-meitetsu-gtfs.mjs / meitetsu-pdf-extract.py
│  ├─ scrape-kintetsu.mjs / build-kintetsu-gtfs.mjs
│  ├─ aichi-rail/           愛知県内鉄道（愛知環状・あおなみ・リニモ・城北）の取得/GTFS化
│  ├─ fetch-nagoya-bus-gtfs.mjs 名古屋市営バスGTFS取得
│  ├─ fetch-aichi-bus-gtfs.mjs 愛知県内の市町村・事業者バスGTFS取得（10フィード）
│  ├─ fetch-kansai-gtfs.mjs 関西圏オープンGTFS取得
│  ├─ build-kansai-combined-gtfs.mjs 関西圏統合GTFS（近鉄＋大阪メトロ・京阪・阪急・京都市営地下鉄・神戸市営地下鉄＋オープンGTFS）生成
│  ├─ kansai-rail/         近畿圏の公式時刻表GTFS化（大阪メトロ・京阪・阪急・京都市営地下鉄・神戸市営地下鉄）
│  ├─ analyze-missing-campuses.mjs 追加済み大学の未実装キャンパス抽出
│  ├─ research/crawl-official.mjs 公式サイト巡回・PDFリンク/時限候補・画像URL抽出（キャッシュ・並列対応）
│  ├─ research/classify-candidates.mjs 未登録大学候補の事前分類（大学院大学・サテライト・通信制・既知の廃止/統合/改称フラグ）
│  ├─ fetch-chubu-gtfs.mjs 中部・東海圏オープンGTFS取得
│  ├─ build-chubu-combined-gtfs.mjs 中部・東海圏統合GTFS（名古屋圏＋中部オープンGTFS＋追加鉄道）生成
│  ├─ tokai-rail/          静岡・岐阜・JR東海在来線のGTFS化（公式PDF座標パーサー、静鉄・遠鉄・樽見・岳南・養老・長良川、TokyoGTFS一部抽出）
│  ├─ fetch-kyushu-gtfs.mjs 九州・沖縄圏オープンGTFS取得
│  ├─ build-kyushu-combined-gtfs.mjs 九州・沖縄圏統合GTFS（熊本市電・熊本電鉄・九州オープンGTFS）生成
│  ├─ fetch-tohoku-gtfs.mjs 東北圏オープンGTFS取得
│  ├─ build-tohoku-combined-gtfs.mjs 東北圏統合GTFS（弘南鉄道・山形鉄道・東北オープンGTFS）生成
│  ├─ fetch-shikoku-gtfs.mjs 四国圏オープンGTFS取得
│  ├─ build-shikoku-combined-gtfs.mjs 四国圏統合GTFS（とさでん路面電車・阿佐海岸鉄道・四国オープンGTFS）生成
│  ├─ aichi-bus/            バスGTFS定義・共通処理
│  ├─ expansion/            地域別フィード定義テンプレート・ODPT候補管理
│  ├─ validate.mjs          カタログ・データ・docs・GTFSの自動検証
│  ├─ build-nagoya-subway-gtfs.mjs / build-nagoya-combined-gtfs.mjs
│  └─ qa-reports/            調査・検証レポート
├─ AGENTS.md                常時適用する作業効率・サブエージェントルール（正本）
├─ docs/
│  ├─ data-sources.md        データ出典・ライセンス・再生成手順
│  ├─ national-expansion-plan.md 全国カバレッジ拡張の計画・調査結果
│  └─ subagent-workflow.md   作業効率・サブエージェント運用ルール（詳細・実測根拠）
├─ .github/workflows/ci-cd.yml  GitHub Actions（テスト・検証・QA・Pagesデプロイ）
├─ dist/                     公開用ビルド出力（.gitignore 対象、npm run build:site で生成）
└─ transit/                  GTFS/OSM/OTP の生データ・生成物（.gitignore 対象）
```

## データ出典・ライセンス（概要）

| 区分 | 出典 | ライセンス / 条件 | 備考 |
| --- | --- | --- | --- |
| 経路計算 | OpenTripPlanner 2.10.0 | 配布物のライセンスに従う | ローカル実行 |
| 関東圏GTFS | TokyoGTFS（`tokyo_rail.zip`）/ mini-tokyo-3d | mini-tokyo-3d: MIT（Copyright (c) 2019-2025 Akihiko Kusanagi） / TokyoGTFS: GPL-3.0-or-later | 帰属表示を保持 |
| 名古屋市営地下鉄GTFS | 名古屋市オープンデータ「地下鉄駅別ポケット時刻表」派生JSON（2026-10-03） | CC BY 4.0 | 改変データ。名古屋市が作成したものではない |
| 名鉄GTFS | 名古屋鉄道公式「路線別時刻表」（2026年3月14日改正） | 公式公開情報の変換。再配布時は利用条件を確認 | 非公式・非提携 |
| 近鉄GTFS | 近鉄公式時刻表ページ（鉄道線20路線） | 公式公開情報の変換。再配布時は利用条件を確認 | 非公式・非提携 |
| 関西圏GTFS | 近鉄GTFS＋大阪メトロ（9路線）・京阪（6路線）・阪急（9路線）・阪神（本線・神戸高速・なんば・武庫川線）・JR西日本（近畿8路線グループ）・京都市営地下鉄（2路線）・神戸市営地下鉄（2路線）の公式時刻表＋GTFSデータリポジトリの関西圏オープンGTFS 52フィード | 公式公開情報の変換（非公式・各社権利帰属）／各オープンフィードの CC BY 4.0 / CC BY 2.1 JP / CC0 1.0 等。詳細は `docs/data-sources.md` 3.10・3.18・3.20 | 南海・山陽・神戸電鉄・能勢電鉄・阪堺・泉北高速などは未収録 |
| 中部・東海圏GTFS | 名古屋圏19＋中部オープンGTFS117＋追加鉄道8フィード（JR東海在来線12路線＋美濃赤坂線の公式PDF普通列車＋中央線・関西線の快速・区間快速、静鉄・遠鉄・樽見・岳南・養老・長良川、TokyoGTFS一部：JR東海東海道・御殿場、JR東日本中央本線・中央線快速・伊東線、伊豆箱根・伊豆急・富士急） | 各フィード条件／JR東海・各社公式時刻表（非公式）／TokyoGTFS GPL-3.0-or-later。詳細は `docs/data-sources.md` 3.11・3.16・3.17 | JR東海在来線の上記以外の快速・新快速・特別快速・特急・ホームライナー等と東海道新幹線、天竜浜名湖鉄道、大井川鐵道などは未収録 |
| 九州・沖縄圏GTFS | 九州・沖縄圏オープンGTFS 57フィード（熊本市電・熊本電鉄・地域バス） | 各フィードの CC BY 4.0 / CC BY 2.1 JP / CC0 1.0 等。詳細は `docs/data-sources.md` 3.12 | 他地域の鉄道網は未収録 |
| 東北圏GTFS | 東北圏オープンGTFS 61フィード（弘南鉄道・山形鉄道・地域バス） | 各フィードの CC BY 4.0 / CC BY 2.1 JP / CC0 1.0 等。詳細は `docs/data-sources.md` 3.13 | JR東日本・青い森鉄道等は未収録 |
| 四国圏GTFS | 四国圏オープンGTFS 64フィード（とさでん路面電車・阿佐海岸鉄道・地域バス） | 各フィードの CC BY 4.0 / CC BY 2.1 JP / CC0 1.0 等。詳細は `docs/data-sources.md` 3.14 | JR四国・伊予鉄道・琴電等は未収録 |
| 名古屋市営バスGTFS | 名古屋市オープンデータ「市バスGTFS-JPデータ」（2026-03-28改正） | CC BY 4.0 | 提供: 名古屋市交通局 |
| 愛知県内バスGTFS（市町村・事業者） | 長久手市N-バス・刈谷市コミュニティバス「かりまる」・あおい交通・みよし市さんさんバス・かすがいシティバス・瀬戸市コミュニティバス・尾張旭市あさぴー号・豊田市地域バス・岡崎市GTFS-JP（GTFSデータリポジトリ / BODIK）、豊鉄バス（豊鉄Bus-Vision） | CC BY 4.0 / CC0 1.0 | 詳細は docs/data-sources.md 3.6 |
| 愛知県内鉄道GTFS | 愛知環状鉄道・あおなみ線・リニモ・城北線の公式時刻表 / 豊橋鉄道は豊鉄Bus-Visionオープンデータ | 非公式（豊橋鉄道はCC BY 4.0） | 各社非提携・権利は各社 |
| 地図・道路・駅座標 | OpenStreetMap / Geofabrik | ODbL 1.0 | © OpenStreetMap contributors |
| 大学・キャンパス一覧 | OpenStreetMap via Overpass API + 手動補正 | ODbL | `data/universities.json`。旧称・誤記は `data/university-name-overrides.json` で公式名称に補正し、同一大学の重複レコードはキャンパス単位で統合 |
| 大学名の読み仮名 | 日本語Wikipedia記事冒頭・各大学公式サイト等で確認 | 事実情報（確認値） | `data/university-kana.json`。五十音順ソート・読み検索用 |
| 1限（時限）情報 | 各大学の公式サイト・公式PDF | 各権利者に帰属 | 根拠URLは `scripts/station-times.mjs` に記載 |

出典URL・帰属文面・詳しい注意事項は [docs/data-sources.md](docs/data-sources.md) を参照してください。全国カバレッジ拡張の方針・GTFS供給源調査・Phase 1計画は [docs/national-expansion-plan.md](docs/national-expansion-plan.md) にまとめています。
Webサイトのフッターからは、`docs/data-sources.md` をUTF-8のHTMLに変換した `docs/data-sources.html` にリンクしています（`docs/data-sources.md` を更新したら `npm run build:docs` で再生成してください）。

## データ再生成（要約）

`transit/` は `.gitignore` 対象のため、GTFS や OTP グラフはローカルで再生成します。完全な手順は [docs/data-sources.md](docs/data-sources.md#再生成手順) にあります。

```bash
# 再計算対象だけ確認（OTP不要・出力は変更しない）
DRY_RUN=1 npm run compute:reachability

# GTFSハッシュ・入力指紋で差分を自動判定し、変更分だけ OTP 計算
npm run compute:reachability
# 並列度調整（既定: OTP 16 / 大学 2）
OTP_CONCURRENCY=16 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
# 全件を再計算する場合
FORCE_RECOMPUTE=1 npm run compute:reachability

# data.js / data/routes / data/stations / station-index.json を生成
npm run build:data

# 全国拡張用のGTFS供給源・候補大学調査（ネットワーク取得）
npm run survey:expansion

# 単体テスト・自動検証
npm test
npm run validate

# 公開用静的サイト（dist/）生成
npm run build:site
```

OTP計算は `scripts/reachability-cache.mjs` が地域GTFS（`tokyo_rail.zip` / `nagoya_all.zip` と鉄道停留所ファイル）のSHA-256と、大学ごとの入力（ID・名称・キャンパス・座標・1限開始・地域）＋計算条件（日付・検索窓・徒歩半径・候補距離・OTP版）から指紋を作り、`reachability.json` の `cache` / 各エントリの `cacheKey` と `routes.json` の `cacheKey` が一致する場合だけ再利用します。GTFSが変わった地域、入力が変わった大学、共通条件が変わった場合だけ再計算されます。旧出力（`cacheKey` なし）は初回だけ全件再計算（`legacy-cache`）され、以後は差分のみです。`--dry-run` / `DRY_RUN=1` で再計算対象と理由を確認できます。

`scripts/reachability.json` と `scripts/routes.json` は計算時の中間生成物で `.gitignore` 対象です。ローカルに存在する場合は `npm run validate` が内容整合を確認し、存在しない環境（CIのクリーンクローン等）では該当チェックをスキップします。

## 検証

`npm run validate` は以下を読み取り専用でチェックし、問題があれば非0終了します。`npm test` はキャッシュ指紋・再利用判定・並列リミッタの単体テストを実行します。

- 大学カタログ（1,016大学）の一意性・座標・キャンパス・読み仮名（全件必須）
- 読み仮名辞書と大学名オーバーライドの整合
- 全461エントリの定義・`data.js`・route/stationファイル・stationCount・station-index
- `docs/data-sources.html` と Markdown の同期、`index.html` のキャッシュ回避版数
- 統合GTFS・名鉄GTFSの構造、カレンダー、時刻単調性、駅/路線/便の参照整合（`transit/` が無い場合はスキップ）

## CI/CD・公開

`.github/workflows/ci-cd.yml` で以下を自動化しています。

- Pull Request / main への push: `npm test` → `npm run validate` → `npm run qa:universities` → `npm run build:site`
- main への push: 検証成功後に `dist/` を GitHub Pages へデプロイ

初回のみ GitHub リポジトリの Settings → Pages → Build and deployment → Source を「GitHub Actions」に設定し、main ブランチへ push してください。ローカルでは `npm run build:site` で `dist/` を生成して内容を確認できます。

## Git管理

このプロジェクトは `map-site/` をルートとするGitリポジトリで管理しています。`transit/`（数GBの生データ・OTPグラフ・GTFS生成物）は `.gitignore` 対象です。

```bash
git status                 # 変更確認
git log --oneline -5       # 履歴確認
git add -A && npm run validate
git commit -m "変更内容"
git restore -- data.js     # 生成物などを元に戻す例
```

## 大学・キャンパスの追加手順

1. `data/universities.json` から大学名・キャンパス名・座標を確認する（表記一致が必須）
2. `scripts/station-times.mjs` にエントリを追加する
   - `region`: 関東圏は省略可（`kanto` 扱い）、名古屋圏は `'nagoya'`、関西圏は `'kansai'`、中部・東海圏は `'chubu'`、九州・沖縄圏は `'kyushu'`、東北圏は `'tohoku'`、四国圏は `'shikoku'`
   - `firstPeriod`: `start` / `end` / `sourceLabel` / `sourceUrl` / `fetchedAt` を必須で記入
3. 1限時刻は必ず大学の公式サイト・公式PDFで確認する（確認できない場合は追加しない）
4. キャンパスから最寄りの対象GTFS駅まで 1.5km 以内であること（超える場合は保留とし、別キャンパスへ案内）
5. `npm run compute:reachability` → `npm run build:data` を実行する

## 既知の制約・注意

- 名古屋圏の対象は名古屋市営地下鉄・名鉄・近鉄（鉄道線20路線）・名古屋市営バス・愛知県内の市町村/事業者バス（10フィード）・愛知環状鉄道・あおなみ線・リニモ・豊橋鉄道（渥美線/市内線・豊鉄バス）・城北線。
- 名鉄GTFSは続き表の時刻セルを座標ベースで列分割し、安全条件（同一路線・運転日・方向、境界駅一致、時刻連続0〜3分、停車駅重複なし、相互一意）で直通列車を12件結合済み。
- 近鉄は鉄道線20路線に対応（生駒ケーブル・西信貴ケーブル・葛城山ロープウェイは除外）。
- 関西圏の対象は近鉄（鉄道線20路線）＋大阪メトロ（9路線）＋京阪（6路線）＋阪急（9路線）＋阪神（本線・神戸高速線・なんば線・武庫川線の普通列車）＋JR西日本（近畿8路線グループ、快速・新快速・特急等を含む全列車）＋京都市営地下鉄（2路線）＋神戸市営地下鉄（2路線）＋関西圏オープンGTFS 52フィード（統合GTFSは計60フィード・6,219停留所・920鉄道駅・425路線・41,257便・590,708 stop_times）。関西88エントリ（59大学）の到達駅数は全国横断・日跨ぎ除外・04:00以降で767〜1,273（候補駅数1,846〜2,015）。主地域（関西圏）のみの計算時点では761〜863/920（Phase 12第1バッチの新規10キャンパスは771〜828/920、Phase 13第2バッチの新規10キャンパスは762〜848/920、Phase 14第3バッチの新規10キャンパスは772〜854/920、Phase 15第4バッチの新規11キャンパスは765〜850/920、Phase 16既存大学5キャンパスは799〜863/920）。南海・山陽・神戸電鉄などは未収録。詳細は `docs/data-sources.md` 3.10・3.18・3.20および `docs/national-expansion-plan.md`。
- 追加済み大学の未実装キャンパスはPhase 10で24件、Phase 11で36件を追加（関東17大学17キャンパス、保留解消6キャンパス、関西5大学13キャンパス）。大学数は202→224、エントリは324→360に増加。Phase 12第1バッチでは公式1限確認済みの未登録大学20キャンパス（関東10・関西10）を追加し、大学数224→244、エントリ360→380に増加。Phase 13第2バッチでは公式1限確認済みの未登録大学20キャンパス（関東10・関西10、同一公式時限表適用2件を含む）を追加し、大学数244→262、エントリ380→400に増加。Phase 14第3バッチでは公式1限確認済みの未登録大学20キャンパス（関東10・関西10）を追加し、大学数262→282、エントリ400→420に増加。Phase 15第4バッチでは公式1限確認済みの未登録大学20キャンパス（関東9・関西11、第3バッチneedsReview再調査からの確認3件を含む）を追加し、大学数282→302、エントリ420→440に増加。Phase 16では既存大学の未実装キャンパス再抽出により5キャンパス（関西、既存大学）を追加し、大学数302のままエントリ440→445に増加。Phase 17第6バッチでは中部・東海圏（岐阜・静岡・三重・長野・山梨）の未登録大学7キャンパス（初回3＋needsReview再確認4）を追加し、大学数302→309、エントリ445→452に増加（1.5km以内候補12件中7件確認・5件保留）。Phase 18第7バッチでは全国の未登録大学から30件を選定して調査し、名古屋圏5・九州1の計6キャンパスを追加（excluded 24件・needsReview 0）、大学数309→314、エントリ452→458に増加。Phase 19第8バッチでは残りの未調査候補を距離順の上から30件そのまま選定して調査し、関東3キャンパス（国際仏教学大学院大学・文化ファッション大学院大学・大原大学院大学）を追加（needsReview 1件・excluded 26件）、大学数314→317、エントリ458→461に増加。1.5km圏内で公式1限を確認できなかった13キャンパスは引き続き保留（既存大学再抽出の残り1.5km以内17キャンパスは保留）。記録: `scripts/qa-reports/research/missing-campuses/README.md`。
- 中部・東海圏の対象は名古屋圏19＋中部オープンGTFS117＋追加鉄道8フィード（JR東海在来線12路線＋美濃赤坂線の公式静止PDFによる普通・ワンマン列車と中央線・関西線の快速・区間快速、静岡鉄道・遠州鉄道・樽見鉄道・岳南電車・養老鉄道・長良川鉄道の公式時刻表、TokyoGTFS由来のJR東海 東海道線（熱海〜沼津）・御殿場線、JR東日本 中央本線・中央線快速・伊東線、伊豆箱根・伊豆急・富士急）。統合GTFSは計144フィード・18,630停留所・1,346鉄道駅・1,522路線・82,191便・1,543,611 stop_times。JR東海在来線は公式サイトのrobots.txtで許可された静的PDF624件（2026年3月14日改正）から普通・ワンマン（全駅停車）列車に加え中央線・関西線の快速・区間快速を再構成（476停留所（延べ）・3,597便・51,719 stop_times）。東海道線の快速・新快速・区間快速・特別快速、特急・ホームライナーと東海道新幹線は未収録。同名駅の座標誤解決（原・柚木・六軒・富田・遠州小林）を修正し、誤接続を解消した統合GTFSで再計算済み。Phase 10で日本福祉大学 半田キャンパス（最寄りJR武豊線 亀崎、627/1,343）を加え、Phase 17第6バッチで中部・東海圏（岐阜・静岡・三重・長野・山梨）の未登録大学7キャンパス（needsReview再確認4件を含む）を追加し、中部・東海圏は32エントリ（32大学）・全国横断・日跨ぎ除外・04:00以降で29〜1,601（候補駅数2,581〜3,843）（主地域（中部・東海圏）のみの計算時点では全体29〜864/1,343、Phase 17新規7件29〜737/1,310〜1,343）（収録ネットワーク内の値、2027-01-01時点）。JR東海公式のrobots拒否APIは使用していない。天竜浜名湖鉄道は画像PDFのみ、大井川鐵道は一部不通・日付依存のため保留。岐阜大学・岐阜市立女子短期大学は候補のまま保留。
- 九州・沖縄圏の対象は九州・沖縄圏オープンGTFS 57フィード（熊本市電・熊本電鉄・熊本/九州各地の地域バス。統合GTFSは8,230停留所・52鉄道駅・26,988便）。福岡・鹿児島・沖縄などの鉄道網は未収録のため、九州7エントリ（Phase 18で熊本大学 大江地区 08:40〜10:10 を追加）の到達駅数は収録ネットワーク内の値（2027-01-01時点、全国横断後も38〜51/128。他地域の鉄道駅候補はあるが鉄道接続はない）。熊本大学は学生便覧がログイン必須で公式1限時刻を確認できず保留していたが、Phase 18で大江地区のみ公式PDFの現行時限表により追加。
- 東北圏の対象は東北圏オープンGTFS 61フィード（弘南鉄道・山形鉄道・東北各地の地域バス。統合GTFSは7,454停留所・44鉄道駅・7,584便）。JR東日本・青い森鉄道・仙台市地下鉄などは未収録のため、東北7エントリ（弘前大学3キャンパス等）の到達駅数は収録ネットワーク内の値（全国横断後も21〜25/44、2027-01-01時点）。柴田学園大学短期大学部は公式1限時刻未確認のため保留。
- 四国圏の対象は四国圏オープンGTFS 64フィード（とさでん路面電車・阿佐海岸鉄道・四国各地の地域バス。統合GTFSは6,540停留所・76鉄道駅・7,960便）。JR四国・伊予鉄道・琴電などは未収録のため、四国5エントリ（高知大学3キャンパス、高知県立大学2キャンパス）の到達駅数は収録ネットワーク内の値（全国横断・日跨ぎ除外後67〜75/994〜1,044、2027-01-01時点）。高知学園大学・高知学園短期大学は公式1限時刻未確認のため保留、高知工科大学は到達1/76駅のみのため除外。
- 関東圏は既存TokyoGTFS（2,033鉄道駅）を拡張し、2026-12-24に48キャンパス、2026-12-25に39キャンパス、Phase 10で12キャンパス、Phase 11で22キャンパス（新規17大学17＋保留解消5）を追加して215エントリ（128大学）に。Phase 12第1バッチで関東10キャンパスを追加し225エントリ（138大学）に。Phase 13第2バッチで関東10キャンパスを追加し235エントリ（148大学）に。Phase 14第3バッチで関東10キャンパスを追加し245エントリ（158大学）に。Phase 15第4バッチで関東9キャンパスを追加し254エントリ（167大学）に。Phase 19第8バッチで関東3キャンパスを追加し257エントリ（170大学）に。Phase 11の新規22キャンパスは1,347〜1,854/2,033、Phase 12の新規10キャンパスは1,350〜1,811/2,033、Phase 13の新規10キャンパスは1,564〜1,809/2,033、Phase 14の新規10キャンパスは1,019〜1,782/2,033、Phase 15の新規9キャンパスは1,508〜1,781/2,033、Phase 19の新規3キャンパスは1,801〜1,867/2,033、関東257エントリ全体は全国横断・日跨ぎ除外・04:00以降で415〜1,893/2,240〜3,086（主地域のみの計算時点では1,305〜1,874/2,033）。国際医療福祉大学成田キャンパスは医学部と他学部で1限が異なるため保留、東京国際大学川越第2・デジタルハリウッド大学・武蔵野音楽大学・東京慈恵会医科大学・日本歯科大学・麻布大学・聖路加国際大学などは公式1限未確認のため保留、学習院女子大学は2026年4月に学習院大学へ統合されたため保留。
- JR東海公式サイトのrobots.txtは時刻表検索URL（ResultControl・tokainr.cgi）を拒否しているため検索APIは未使用（詳細: `docs/jr-central-source-assessment.md`）。在来線13路線の普通・ワンマン（全駅停車）列車と中央線・関西線の快速・区間快速はrobots.txtで許可された公式静止PDF624件からGTFS化して収録済み。東海道線の快速・新快速・区間快速・特別快速、特急・ホームライナー等と東海道新幹線（CGIのみでPDFなし）は未収録。既存TokyoGTFS（GPL-3.0-or-later）に含まれるJR東海 東海道線（熱海〜沼津）・御殿場線とJR東日本 中央本線・中央線快速も中部・東海圏GTFSへ取り込み済み。ゆとりーとラインは対象外。
- 1.5km圏外の大学のうち11大学のキャンパスは市町村・事業者バスGTFS追加で圏内化。うち公式1限時刻と鉄道駅からの接続を確認できた9キャンパスを追加。名古屋学院大学 瀬戸キャンパスは最寄りバス停が鉄道駅に接続しないコミュニティバス停のみのため保留、愛知教育大学はバス停642mと圏内だが公式1限時刻未確認のため保留、一宮研伸大学は利用可能なGTFSが確認できず圏外のため「準備中」。そのほか公式時限表を確認できない大学・キャンパスも「準備中」とする。
- 経路検索は固定日 `QUERY_DATE = '2026-12-18'` の平日ダイヤ。遅延・運休は反映しない。
- 全国横断（Phase 20）は主地域のOTP計算結果を再利用し、300km以内の他地域鉄道駅を全国統合GTFSの逆CSAで追加計算。**最初の乗車と最後の降車が異なる暦日になる日跨ぎ経路（前日22時・23時台発→翌朝着など）は範囲外として除外**し、さらに**当日00〜03時台発の便は除外して当日04:00以降（当日始発の代替基準）の便のみを採用**（主地域OTPの日跨ぎ485駅・04:00未満946駅を除外、全国横断CSAは前日深夜便を使わず当日04:00以降の当日便のみでクロス到達37,448駅）。徒歩乗換は停留所間直線800m以内を1.2倍補正・80m/分換算、便間の最小乗換余裕120秒。全国統合OSMは関東・中部・関西の道路・プラットフォームのみ（他圏はGTFSの鉄道接続がないため）。
- 時限根拠の備考:
  - 一橋大学: 経済学部ページのみで確認
  - 東京農工大学: 2027年度から100分授業へ移行予定
  - 日本大学: 学部別（理工学部 09:00〜10:40、文理学部・医学部・生物資源科学部 09:00〜10:30、危機管理学部・生産工学部 09:00〜10:40）
  - 名古屋市立大学・中京大学: 学部時間割PDF基準
- 本アプリは非公式であり、各大学・交通事業者とは関係ありません。最新情報は公式情報を確認してください。

## 帰属表示

- 地図: © OpenStreetMap contributors (ODbL)
- 大学一覧・キャンパス位置: OpenStreetMap contributors (ODbL)
- 時刻表: TokyoGTFS（GPL-3.0-or-later、JR東海・JR東日本中央線・伊東線・伊豆箱根・伊豆急・富士急の一部を含む） / mini-tokyo-3d (MIT)・OpenTripPlanner / 名古屋市オープンデータ (CC BY 4.0)・名鉄・近鉄・大阪メトロ（北大阪急行含む）・京阪・阪急・京都市営地下鉄・神戸市営地下鉄 公式時刻表 / JR東海在来線 公式静止PDF（普通列車・非公式変換）/ 静岡鉄道・遠州鉄道・樽見鉄道・岳南電車・養老鉄道・長良川鉄道 公式時刻表（非公式変換）/ 豊橋鉄道・豊鉄バス 豊鉄Bus-Vision (CC BY 4.0) / 愛知県内市町村・事業者GTFS (CC BY 4.0・CC0 1.0)
- 時限情報: 各大学の公式サイト（取得日は `scripts/station-times.mjs` を参照）
