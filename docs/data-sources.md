# データ出典・ライセンス・再生成手順

最終更新: 2026-12-23

本アプリは非公式の可視化ツールであり、大学・交通事業者・自治体とは提携・承認関係がありません。掲載内容は公開情報を基に作成していますが、正確性・最新性は保証しません。進学・通学の判断では必ず各公式情報を確認してください。

## 1. 対象範囲

- 大学・キャンパス: 1,016大学 / 1,477キャンパスのカタログ（`data/universities.json`）のうち、1限時刻を公式情報で確認でき、かつ対象GTFSの停留所から1.5km以内にある185エントリ（126大学）
  - 関東圏: 97エントリ（58大学）
  - 名古屋圏: 59エントリ（41大学）
  - 関西圏: 15エントリ（15大学）
  - 中部・東海圏: 8エントリ（8大学）
  - 九州・沖縄圏: 6エントリ（5大学）
- 経路検索対象の鉄道GTFS:
  - 関東圏: TokyoGTFS の鉄道GTFS（`tokyo_rail.zip`）
  - 名古屋圏: 名古屋市営地下鉄・名鉄・近鉄（鉄道線）・名古屋市営バス・愛知県内の市町村/事業者バス（10フィード）・愛知県内鉄道（愛知環状鉄道・あおなみ線・リニモ・豊橋鉄道・城北線）を統合したGTFS（`nagoya_all.zip`）
  - 関西圏: 近鉄（鉄道線20路線）・GTFSデータリポジトリの関西圏オープンGTFS 52フィード（バス・地域交通）を統合したGTFS（`kansai_all.zip`、5,582停留所・281鉄道駅）
  - 中部・東海圏: 名古屋圏19フィード・中部・東海圏オープンGTFS 117フィード（バス・明知鉄道等）を統合したGTFS（`chubu_all.zip`、18,058停留所・734鉄道駅）
  - 九州・沖縄圏: 九州・沖縄圏オープンGTFS 57フィード（熊本市電・熊本電鉄・地域バス等）を統合したGTFS（`kyushu_all.zip`、8,230停留所・52鉄道駅）
- 未収録:
  - JR東海（公式サイトの robots.txt が時刻表検索URLを拒否し、公開GTFSも無いため。詳細: `docs/jr-central-source-assessment.md`）
  - 名古屋ガイドウェイバス ゆとりーとライン（案内軌条式バス。GTFS未公開・PDF時刻表は系統別で複雑なため今回対象外）
  - 関西圏の近鉄以外の鉄道（大阪メトロ・JR西日本・阪急・阪神・南海・京阪・神戸市営地下鉄・京都市営地下鉄等の公開GTFS未確認。2026-12-23時点の調査と全国拡張計画は [national-expansion-plan.md](national-expansion-plan.md) を参照）
  - 中部・東海圏のJR東海・静岡鉄道・長野/山梨の鉄道網など（公開GTFS未確認）
  - 九州・沖縄圏の福岡市営地下鉄・JR九州・西日本鉄道・鹿児島市電など（公開GTFS未確認。熊本市電・熊本電鉄を除く）
  - 1.5km圏外のため未計算: 一宮研伸大学（利用可能な市区町村・事業者バスGTFSを確認できず）
  - バス停は1.5km以内だが公式1限時刻未確認のため保留: 愛知教育大学
  - バス停は1.5km以内だが鉄道駅と接続しないコミュニティバスのみのため保留: 名古屋学院大学 瀬戸キャンパス

## 2. 経路検索エンジン

- OpenTripPlanner 2.10.0（`transit/otp/otp-2.10.0-shaded.jar`、ローカル実行）
  - 上流: <https://github.com/opentripplanner/OpenTripPlanner>
- 実行方式:
  - 関東圏: ポート 8080、`transit/otpdata` のグラフ
  - 名古屋圏: ポート 8081、`transit/nagoya-otpdata` のグラフ
- ライセンスは上流配布物の表示に従ってください。

## 3. 時刻表・GTFSデータ

### 3.1 関東圏: TokyoGTFS `tokyo_rail.zip`

- ファイル: `transit/gtfs/tokyo_rail.zip`
- 出典: TokyoGTFS（<https://github.com/MKuranowski/TokyoGTFS>）の鉄道GTFS
- 元データ: mini-tokyo-3d（<https://github.com/nagix/mini-tokyo-3d>）
  - ライセンス: MIT License、`Copyright (c) 2019-2025 Akihiko Kusanagi`
- TokyoGTFS 本体のライセンス: GNU GPL v3 or later、`© Copyright 2025-2026 Mikołaj Kuranowski`
- 扱い: 上記帰属表示を保持したまま利用。アプリ内フッター・本ドキュメントに記載。

### 3.2 名古屋市営地下鉄GTFS

- 生成物: `transit/gtfs/nagoya_subway.zip`（展開元 `transit/gtfs/nagoya_subway/`）
- 元データ: 名古屋市オープンデータ「地下鉄駅別ポケット時刻表」
  - ライセンス: クリエイティブ・コモンズ 表示 4.0 国際（CC BY 4.0）
  - ライセンス文: <https://creativecommons.org/licenses/by/4.0/deed.ja>
- 派生元JSON: <https://magnel-san.github.io/nagoya-subway-timetable-data/v1/timetable-2026-10-03.json>（2026-10-03版）
- 改変内容: 駅時刻表データを GTFS（stops / routes / trips / stop_times / calendar 等）に変換、駅座標を OpenStreetMap から付与
- 注意: このデータは名古屋市が作成したものではなく、名古屋市による内容の保証・推奨を示すものではありません（生成物内 `ATTRIBUTION.txt` にも明記）
- 成果物の概要: 6路線・100駅・2,908列車・65,209 stop_times
- 生成スクリプト: `scripts/build-nagoya-subway-gtfs.mjs`
  - 入力: `transit/nagoya/raw/nagoya-subway.json`、`transit/nagoya/osm-stations.json`

### 3.3 名鉄GTFS

- 生成物: `transit/gtfs/meitetsu.zip`（展開元 `transit/gtfs/meitetsu/`）
- 出典: 名古屋鉄道公式サイト「路線別時刻表」<https://www.meitetsu.co.jp/train/timetable/>
  - 対象改正: 2026年3月14日改正
  - 取得日: 2026-12-18（60 PDF ＋ `manifest.json` を `transit/nagoya/raw/meitetsu/` に保存）
- ライセンス・条件: 名鉄の公式公開時刻表情報を解析・GTFS化した非公式データです。名鉄による承認・提携はありません。時刻表情報の権利は名古屋鉄道に帰属します。再配布・公開時は出典元の利用条件を確認してください。
- 成果物の概要: 14路線・295駅・7,662列車・100,925 stop_times
- PDF抽出改善（2026-12-23）: 続き表（知多新線 富貴→内海など、9行程度の短い表）で複数列の時刻が1セルに連結していた問題を、時刻数字グリフの x 座標クラスタから列を復元する方式で修正。`meitetsu-pdf-extract.py` に列再構成を追加し、`build-meitetsu-gtfs.mjs` は内部列キー `AUTO:` と行先矢印（↓↑）の補完に対応。全60PDF（`manifest.json`）を再抽出
- 直通列車の結合: 既存の安全条件（同一路線・運転日・方向、境界駅一致、時刻連続0〜3分、停車駅重複なし、相互一意）で **12件** を結合。名鉄名古屋→内海が1トリップでつながる便は8本。全トリップ時刻単調性違反0・重複停車0・stop_sequence連番を確認。検証詳細は `scripts/qa-reports/meitetsu-through-merge.md`
- 生成スクリプト:
  - 収集: `scripts/scrape-meitetsu.mjs`
  - PDF解析: `scripts/meitetsu-pdf-extract.py`（Python 3 + `pypdf`）
  - GTFS化: `scripts/build-meitetsu-gtfs.mjs`
  - 抽出キャッシュ: `transit/nagoya/raw/meitetsu/extracted/*.json`

### 3.4 近鉄GTFS（鉄道線ネットワーク）

- 生成物: `transit/gtfs/kintetsu.zip`（展開元 `transit/gtfs/kintetsu/`）
- 出典: 近畿日本鉄道公式サイト
  - 時刻表インデックス: <https://www.kintetsu.co.jp/tetsudo/zenekijikoku.html>
  - 時刻表メタデータJSON: <https://www.kintetsu.co.jp/common/rn/json/kttimetable.json?250714>
  - 駅時刻表ページ（T5）: `https://eki.kintetsu.co.jp/norikae/T5?USR=PC&slCode=<slCode>&d=<d>&dw=<0|1>`
  - 取得日: 2026-12-18
- 対象: 近鉄の鉄道線20路線（路線コード 349,350,351,352,353,354,355,356,357,358,359,360,361,373,409,413,415,452,453,454）
  - 南大阪線・難波線/奈良線・道明寺線・けいはんな線・田原本線・天理線・長野線・大阪線・生駒線・信貴線・御所線・京都線・橿原線・吉野線・湯の山線・名古屋線・鈴鹿線・山田線・鳥羽線・志摩線
  - 生駒ケーブル（665）・西信貴ケーブル（666）・葛城山ロープウェイ（667）は鉄道線から除外
- 取得方法: `kttimetable.json` から路線・駅・方面・T5 URL一覧を生成し、全ユニークT5ページ（1,138ページ）を取得。各駅の発車時刻（tx列車ID）を路線横断で集約して列車ごとの停車時刻を再構成（T7詳細の大量取得は不要）
  - リクエスト数: 累計2,229回（上限5,000、以前の名古屋線取得分1,263回を含む）、失敗0件
  - HTMLキャッシュ: `transit/nagoya/raw/kintetsu/cache/`（Shift_JIS）
  - 路線別生データ: `transit/nagoya/raw/kintetsu/lines/<code>.json`、集約: `kintetsu-raw.json`、路線一覧: `lines.json`
- ライセンス・条件: 近鉄の公式公開時刻表情報を解析・GTFS化した非公式データです。近鉄による承認・提携はありません。時刻表情報の権利は近畿日本鉄道に帰属します。再配布・公開時は出典元の利用条件を確認してください。
- 実装上の注意: 参考にした外部実装 `localhouse-jp/mon-API` はライセンス未確認のため、コードの流用は行っていません。
- 成果物の概要: 20路線・281駅・8,816列車・102,936 stop_times
- 生成スクリプト:
  - 収集: `scripts/scrape-kintetsu.mjs`（引数なしで全20路線。`KINTETSU_LINES=349,350` で路線指定、`KINTETSU_FORCE=1` で再取得。ルートIDは `KT_<路線コード>`）
  - GTFS化: `scripts/build-kintetsu-gtfs.mjs`

### 3.5 名古屋市営バスGTFS（GTFS-JP）

- 生成物: `transit/gtfs/nagoya_bus.zip`（展開元 `transit/gtfs/nagoya_bus/`）
- 出典: 名古屋市オープンデータ「市バスGTFS-JPデータ」
  - データセット: <https://data.bodik.jp/dataset/231002_7109030000_bus-gtfs-jp>
  - CKAN API: `https://data.bodik.jp/api/3/action/package_show?id=231002_7109030000_bus-gtfs-jp`
  - 使用リソース: 2026年3月28日改正 ZIP（2026-12-18取得）
- ライセンス: CC BY 4.0（<https://creativecommons.org/licenses/by/4.0/deed.ja>）
- 成果物の概要: 185系統・3,886停留所・30,417便・592,164 stop_times（feed_info: 20260328〜20270430）
- 取得スクリプト: `scripts/fetch-nagoya-bus-gtfs.mjs`（最新リソースを自動選択、旧リソースへのフォールバックあり。出典情報を `transit/nagoya/raw/nagoya_bus/SOURCE.json` に保存）
- 扱い: 停留所・系統・便・カレンダーを統合GTFSへ追加。起点駅は鉄道駅のみとし、バス停は最寄り停留所・経路検索の宛先として利用

### 3.6 愛知県内の市町村・事業者バスGTFS（10フィード）

1.5km圏外キャンパスの救済のため、以下のオープンライセンスGTFSを追加（すべてクエリ日 2026-12-18 をカレンダーに含むことを検証済み）。

| フィード | 提供者 | 取得元 | ライセンス | 停留所/路線/便/stop_times |
|---|---|---|---|---:|
| `nagakute_nbus` | 長久手市N-バス | GTFSデータリポジトリ | CC BY 4.0 | 164 / 8 / 74 / 2,396 |
| `kariya_karimaru` | 刈谷市コミュニティバス「かりまる」 | GTFSデータリポジトリ | CC BY 4.0 | 227 / 15 / 276 / 6,600 |
| `aoi_kotsu` | あおい交通 | GTFSデータリポジトリ | CC BY 4.0 | 87 / 5 / 190 / 3,285 |
| `miyoshi_sansanbus` | みよし市さんさんバス | GTFSデータリポジトリ | CC0 1.0 | 137 / 3 / 92 / 3,002 |
| `kasugai_citybus` | かすがいシティバス | GTFSデータリポジトリ | CC0 1.0 | 263 / 8 / 55 / 2,085 |
| `seto_citybus` | 瀬戸市コミュニティバス | GTFSデータリポジトリ | CC BY 4.0 | 231 / 19 / 104 / 1,693 |
| `owariasahi_asapy` | 尾張旭市あさぴー号 | GTFSデータリポジトリ | CC BY 4.0 | 169 / 4 / 76 / 3,599 |
| `toyota_chiikibus` | 豊田市 地域バス | GTFSデータリポジトリ | CC BY 4.0 | 499 / 31 / 264 / 6,115 |
| `okazaki_bus` | 岡崎市 GTFS-JP | BODIK（`232025_gtfs`） | CC BY 4.0 | 100 / 4 / 24 / 410 |
| `toyotetsu_bus` | 豊鉄バス | 豊鉄Bus-Vision | CC BY 4.0 | 1,216 / 216 / 3,062 / 67,891 |

- 取得元URL: GTFSデータリポジトリ <https://gtfs-data.jp/>（組織別フィードAPI）、岡崎市 <https://data.bodik.jp/dataset/232025_gtfs>、豊鉄バス <https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html>。各フィードの直URL・出典ページ・ハッシュは `transit/nagoya/raw/aichi-bus/<name>/SOURCE.json` と `scripts/qa-reports/aichi-bus/REPORT.json` に保存
- 取得スクリプト: `scripts/fetch-aichi-bus-gtfs.mjs`（`QUERY_DATE` 環境変数で検証日変更可）、定義: `scripts/aichi-bus/feeds.mjs`、共通処理: `scripts/aichi-bus/gtfs-lib.mjs`、手順: `scripts/aichi-bus/NOTES.md`
- 成果物内の帰属: 展開先の `ATTRIBUTION.txt` と `SOURCE.json`
- カバー結果: 対象12大学のうち11大学のキャンパスが1.5km圏内に。うち1限時刻と鉄道駅からの接続を確認できた9キャンパスをエントリ追加（愛知医科大学・愛知文教大学・岡崎大学・岡崎短期大学・桜花学園大学・中部大学・日本赤十字豊田看護大学・豊橋技術科学大学・名古屋商科大学。最寄り停留所はすべてバス停で、直線距離188〜1,038m、徒歩6〜33分）。愛知教育大学は642mで圏内だが公式1限時刻未確認のため保留。名古屋学院大学 瀬戸キャンパスは233mにコミュニティバス停があるが、その路線は鉄道駅と接続しないため到達1駅のみとなり保留。一宮研伸大学は利用可能なGTFSを確認できず対象外

### 3.7 愛知県内の鉄道GTFS（名鉄・近鉄・地下鉄以外）

- 愛知環状鉄道（`transit/gtfs/aikan.zip`: 23駅・326列車・6,113 stop_times）
  - 出典: 公式時刻表PDF <https://www.aikanrailway.co.jp/pdf/timetable/timetable_UD260314.pdf>（令和8年3月14日改正、取得日 2026-12-18）
  - 生成: `scripts/aichi-rail/aikan.mjs` + `scripts/aichi-rail/parse_aikan_pdf.py`（pypdf座標解析）。平日・土休の運転区分は両数欄から判定
  - 非公式・非提携。時刻表の権利は愛知環状鉄道に帰属
- あおなみ線（`transit/gtfs/aonami.zip`: 11駅・304列車・3,334 stop_times）
  - 出典: 公式駅時刻表ページ <https://www.aonamiline.co.jp/train>（取得日 2026-12-18）
  - 生成: `scripts/aichi-rail/aonami.mjs`。稲永始発・終着の短縮列車を含む
  - 非公式・非提携。権利は名古屋臨海高速鉄道に帰属
- リニモ（`transit/gtfs/linimo.zip`: 9駅・521列車・4,685 stop_times）
  - 出典: 公式駅時刻表ページ <http://www.linimo.jp/>（取得日 2026-12-18）
  - 生成: `scripts/aichi-rail/linimo.mjs`。土休日・学校休業期間の「オレンジ時刻」を休日ダイヤとして収録
  - 非公式・非提携。権利は愛知高速交通に帰属
- 豊橋鉄道（`transit/gtfs/toyotetsu.zip`: 2路線・41停留所・1,133便・15,837 stop_times）
  - 出典: 豊鉄Bus-Vision オープンデータ（渥美線・市内線）<https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html>
  - フィードURL: `https://loc.bus-vision.jp/gtfs_v2/toyohashitetsudo/gtfsFeed`（feed_version 20260108_20261218）
  - ライセンス: CC BY 4.0。提供: 豊橋鉄道
  - 生成: `scripts/aichi-rail/toyotetsu.mjs`（ダウンロード・検証・出典保存）
- 城北線（`transit/gtfs/johoku.zip`: 6駅・88列車・528 stop_times）
  - 出典: JR東海交通事業公式「城北線 時刻表・運賃」駅別時刻表PDF <https://tkj-i.co.jp/johoku-line/timetable/>（2025.3.15改正、取得日 2026-12-18）
  - 生成: `scripts/aichi-rail/tkj.mjs` + `scripts/aichi-rail/parse_tkj_pdf.py`
  - 非公式・非提携。権利はJR東海交通事業に帰属
- 共通: 駅座標は `transit/nagoya/osm-stations.json`（OSM ODbL）、生成物内に `ATTRIBUTION.txt` を保存

### 3.8 名古屋圏 統合GTFS

- 生成物: `transit/gtfs/nagoya_all.zip`（展開元 `transit/gtfs/nagoya_all/`）
- 構成: 名古屋市営地下鉄・名鉄・近鉄（鉄道線）・名古屋市営バス・市町村/事業者バス10フィード・豊橋鉄道・あおなみ線・リニモ・愛知環状鉄道・城北線の19フィードを1フィードに統合
  - 同名・500m以内の停留所は1つの正規化stopsへ統合（2,456クラスタが複数停留所を統合し、3,926停留所に集約）
  - 駅座標・停留所座標は各フィードおよび OSM 由来のものを使用
  - 鉄道駅のみを抽出したサイドカー `transit/gtfs/nagoya_all.rail-stops.json`（714駅）を出力（経路検索の起点に使用）
- 成果物の概要: 3,926停留所（うち鉄道714）・544路線・56,392列車・988,807 stop_times
- 生成スクリプト: `scripts/build-nagoya-combined-gtfs.mjs`
- ID衝突対策: 各フィードの停留所・路線・便・サービス・事業者IDは統合時に `feed名__元ID` へ名前空間化（フィード間で同じ連番IDが衝突しても取り違えない）
- カレンダー例外: 各フィードの `calendar_dates.txt` も名前空間化して統合（日付限定サービス・運休日の例外を保持）
- 生成物内の帰属: `ATTRIBUTION.txt`

### 3.9 全国カバレッジ拡張の準備（Phase 0）

- 地域設定: `scripts/regions.mjs` に `kanto` / `nagoya` / `kansai`（準備中） / `chubu`（準備中）を定義。既存の関東・名古屋圏はパス・ポート・キャッシュ指紋を変えずに共通化
- 供給源調査: `npm run survey:expansion` でGTFSデータリポジトリ全624フィードを集計し、`scripts/qa-reports/expansion/gtfs-sources.json` と `candidate-universities.json` を生成
  - 関西圏: 68フィード（有効66・すべてオープンライセンス、`QUERY_DATE` カバー56）、候補196大学 / 297キャンパス（京都府は0件、大阪府は2件）
  - 中部・東海圏（愛知を除く）: 149フィード（有効145・オープン143、`QUERY_DATE` カバー127）、候補75大学 / 89キャンパス
- ODPT候補・利用条件確認状況: `scripts/expansion/odpt-candidates.json`（認証情報は保存しない）
- 地域別フィード定義テンプレート・統合GTFS要件: `scripts/expansion/README.md`
- 詳細なフェーズ計画・ライセンス方針・チェックリスト: [national-expansion-plan.md](national-expansion-plan.md)

### 3.10 関西圏 統合GTFS（近鉄・オープンGTFS）

- 生成物: `transit/gtfs/kansai_all.zip`（展開元 `transit/gtfs/kansai_all/`）と `transit/gtfs/kansai_all.rail-stops.json`
- 規模: 53フィード（近鉄＋GTFSデータリポジトリ52フィード）・5,582停留所・鉄道駅281・386路線・12,490便・196,568 stop_times・calendar_dates 11,342
- 内訳:
  - 近鉄GTFS（鉄道線20路線。既存の `transit/gtfs/kintetsu` を再利用）
  - 関西圏オープンGTFS 52フィード（滋賀・京都・大阪・兵庫・奈良・和歌山のバス・地域交通。CC BY 4.0 / CC BY 2.1 JP / CC0 1.0）
  - 候補56フィードのうち4フィードを除外: 夢つばめ（カレンダーなし）、神河町コミュニティバス（stop_timesが時刻単調性違反）、西脇市ループバス/おりひめバス（`QUERY_DATE` をカバーしない）、淡路ジェノバライン（停留所2件で対象外）
- 生成スクリプト:
  - フィード定義: `scripts/expansion/feeds.kansai.mjs`
  - 取得・検証: `scripts/fetch-kansai-gtfs.mjs`（`scripts/qa-reports/expansion/kansai-fetch-report.json`）
  - 統合: `scripts/build-kansai-combined-gtfs.mjs`（`scripts/qa-reports/expansion/kansai-gtfs-build.json`）
  - 座標補正: 淡路市あわ神あわ姫バスの2停留所で入れ替わっていた緯度経度を補正
- 出典・ライセンス: 各フィードの `transit/gtfs/<feed>/SOURCE.json`・`ATTRIBUTION.txt`、統合先の `transit/gtfs/kansai_all/ATTRIBUTION.txt` に記録
- 制約: 大阪メトロ・JR西日本・阪急・阪神・南海等は未収録。関西15エントリの到達駅数は「近鉄＋オープンGTFSネットワーク内の281鉄道駅」に対する値

### 3.11 中部・東海圏 統合GTFS（名古屋圏・明知鉄道・オープンGTFS）

- 生成物: `transit/gtfs/chubu_all.zip`（展開元 `transit/gtfs/chubu_all/`）と `transit/gtfs/chubu_all.rail-stops.json`
- 規模: 136フィード（名古屋圏19フィード＋中部・東海圏オープンGTFS117フィード）・18,058停留所・鉄道駅734・1,490路線・74,262便・1,436,123 stop_times・calendar_dates 21,801
- 取得: `scripts/expansion/feeds.chubu.mjs` の125候補から117フィードを取得・検証（`scripts/fetch-chubu-gtfs.mjs` / `scripts/qa-reports/expansion/chubu-fetch-report.json`）
  - 除外8件: カレンダーが `QUERY_DATE` 非対応7件（濃飛バス観光路線、熊野市周遊バス、島田市アノリ、南部町、大滝村、南信州飯田3件）、津エアポートライン（停留所2件で対象外）
- 統合: `scripts/build-chubu-combined-gtfs.mjs`（`scripts/qa-reports/expansion/chubu-gtfs-build.json`）。名古屋圏19フィード（地下鉄・名鉄・近鉄・市バス・愛知県内交通）＋中部117フィードを名前空間化して統合
- OTPグラフ: `transit/chubu-otpdata`（OSMは `chubu-latest.osm.pbf` と `kansai-latest.osm.pbf`。三重県はGeofabrikの関西PBFに含まれるため両方必要。ヒープ8GB）
- 追加キャンパス: 公式1限時刻を確認した8キャンパス（岐阜県3・三重県5）を追加。候補だった岐阜大学・岐阜市立女子短期大学は到達1駅/734のみ（バスが時間内に鉄道網へ接続せず）だったため見送り
- 制約: JR東海・静岡鉄道・長野/山梨の鉄道網などは未収録。中部8エントリの到達駅数は「収録ネットワーク内の734鉄道駅」に対する値

### 3.12 九州・沖縄圏 統合GTFS（熊本市電・熊本電鉄・地域バス）

- 生成物: `transit/gtfs/kyushu_all.zip`（展開元 `transit/gtfs/kyushu_all/`）と `transit/gtfs/kyushu_all.rail-stops.json`
- 規模: 57フィード・8,230停留所・鉄道駅52・1,728路線・26,988便・867,407 stop_times・calendar_dates 5,145
- 取得: `scripts/expansion/feeds.kyushu.mjs` の61候補から57フィードを取得・検証（`scripts/fetch-kyushu-gtfs.mjs` / `scripts/qa-reports/expansion/kyushu-fetch-report.json`）
  - 除外4件: 北九州市平尾台・中津市西谷（カレンダーが `QUERY_DATE` 非対応）、宗像市大島フェリー・新宮町渡船（停留所2件で対象外）
  - 柳川市コミュニティバスの arrival_time 欠損は departure_time で補完、豊前市バスの0始まり stop_sequence は1始まりに正規化
- 統合: `scripts/build-kyushu-combined-gtfs.mjs`（`scripts/qa-reports/expansion/kyushu-gtfs-build.json`）
- OTPグラフ: `transit/kyushu-otpdata`（OSM `transit/osm/kyushu-latest.osm.pbf`、ヒープ8GB）
- 追加キャンパス: 公式1限時刻を確認した6キャンパス（5大学）を追加（熊本学園大学、平成音楽大学、東海大学 熊本・阿蘇くまもと臨空、九州ルーテル学院大学、熊本県立大学）。熊本大学は学生便覧がログイン必須で公式確認できず保留
- 制約: 収録鉄道は熊本市電・熊本電鉄のみ。福岡・鹿児島・沖縄等の鉄道網は未収録のため、九州6エントリの到達駅数は「収録ネットワーク内の52鉄道駅」に対する値

## 4. 地図・道路・駅座標・大学データ

### 4.1 OpenStreetMap / Geofabrik

- 地図タイル（アプリ表示）: OpenStreetMap 標準タイル `https://tile.openstreetmap.org/{z}/{x}/{y}.png`
  - 帰属: © OpenStreetMap contributors
  - ライセンス: ODbL 1.0（<https://www.openstreetmap.org/copyright>）
  - 連続・大量アクセス時は OSM Foundation のタイル利用ポリシー（<https://operations.osmfoundation.org/policies/tiles/>）に従うこと
- 経路計算用OSM抽出: Geofabrik Japan（<https://download.geofabrik.de/asia/japan.html>）
  - `transit/osm/kanto-latest.osm.pbf`（関東圏OTPグラフ用）
  - `transit/osm/chubu-latest.osm.pbf`・`transit/osm/kansai-latest.osm.pbf`（名古屋圏OTPグラフ用）
- 駅座標抽出: `transit/nagoya/extract_osm_stations.py`（`pyosmium` 使用）→ `transit/nagoya/osm-stations.json`
  - 名古屋圏GTFSの駅座標に利用
- ライセンス: © OpenStreetMap contributors, ODbL 1.0

### 4.2 大学・キャンパスカタログ

- ファイル: `data/universities.json` / `data/universities.js`、読み仮名は `data/university-kana.json`
- 出典: OpenStreetMap via Overpass API（ODbL）+ 手動補正
- 読み仮名: `data/university-kana.json` に1,016大学のひらがな読みを保存し、`merge-universities.mjs` が各大学の `name_kana` に埋め込む。`app.js` は `name_kana` による五十音順ソートと、ひらがな・カタカナ読みの検索に対応（漢字の照合順序ではなく実際の読みで並べる）
  - 日本語Wikipedia各大学記事の冒頭記載を候補とし、旧称・別記事・難読校（東京藝術大学・國學院大學・白百合女子大学・愛知学泉大学など）は大学公式サイト等で個別確認
  - 大学名の公式表記（東京藝術大学・國學院大學・駒澤大学などの旧字体を含む）は維持し、読みを別フィールドで管理
  - `merge-universities.mjs` は読みの欠落・ひらがな/長音以外の文字を検出した場合にエラー終了し、`qa:universities` でも件数を検証
  - 補正データ: `data/university-overrides.json`、`data/university-name-overrides.json`、`data/campus-name-overrides.json`、`data/campus-drop-overrides.json`
  - 生成: `npm run merge:universities`（`scripts/merge-universities.mjs`）→ `npm run qa:universities`（`scripts/qa-universities.mjs`）
- 規模: 1,016大学・1,477キャンパス（大学775・短期大学241を含む）
- ライセンス: ODbL 1.0
- 大学名の公式補正・重複統合: `data/university-name-overrides.json` の `renames` に旧称・略称・誤記から公式名称への変更履歴を記録（2026-12-23に大学名26件を修正）。旧称・重複レコードはキャンパス単位で統合（近畿福祉大学→神戸医療未来大学、女子栄養大学→日本栄養大学、東京文化短期大学→新渡戸文化短期大学、佐野日本大学→佐野日本大学短期大学、松陰大学→松蔭大学、LEC系2件→LEC東京リーガルマインド大学院大学）。1,022→1,016大学（6件減）。公式現行名称を確認できなかった茨城県立産業技術短期大学は `skipped` に理由を記録して保留
- 注意: キャンパス位置・名称は OSM 由来のため、実際と異なる場合があります。

### 4.3 1限（時限）情報

- 定義ファイル: `scripts/station-times.mjs`
  - 各エントリに `firstPeriod`（`start` / `end` / `sourceLabel` / `sourceUrl` / `fetchedAt`）を記録
  - 根拠は各大学の公式サイト・公式PDFのみ
- 調査レポート:
  - `scripts/qa-reports/research/first-period/`（第1弾）
  - `scripts/qa-reports/research/first-period-wave2/`（第2弾）
  - `scripts/qa-reports/research/first-period-nagoya/`（名古屋圏。`supplemental-sources.md` に大学独自確認分を記載）
  - `scripts/qa-reports/research/aichi-all/batch-1.json〜batch-9.json`（愛知県全大学・全キャンパス調査。サブエージェント9本＋直接確認）
  - `scripts/qa-reports/aichi-all/targets.json`（愛知県61大学・93キャンパスの対象一覧）、`batches.json`、`confirmed-entries.json`
- 愛知県調査の結果: 45大学・56キャンパスを調査対象とし、第1回で24キャンパス、追加調査（Wave 2）で10キャンパスを追加（累計34キャンパス）。さらに市町村・事業者バスGTFS追加（Wave 3）により1.5km圏外だった11大学のキャンパスを圏内化し、うち公式1限時刻と鉄道駅からの接続を確認できた9キャンパスを追加（累計43キャンパス）。内訳は `scripts/qa-reports/aichi-all/confirmed-entries.json`・`confirmed-entries-wave2.json`・`station-times.mjs`。一宮研伸大学（GTFS未確認）、愛知教育大学（バス停642mだが公式時限時刻未確認）、名古屋学院大学 瀬戸キャンパス（バス停233mだが鉄道駅と接続しないコミュニティバスのみ）、公式時限表を確認できなかった残り22キャンパスは保留（準備中）。追加調査の記録は `wave2-batch-W1.json`〜`W5.json` と `scripts/qa-reports/aichi-bus/REPORT.json`。
- 既知の備考:
  - 一橋大学: 経済学部ページのみで確認
  - 東京農工大学: 2027年度から100分授業へ移行予定
  - 日本大学: 理工学部基準
  - 名古屋市立大学: 経済学部の2026年度前期時間割PDF基準
  - 中京大学: 名古屋キャンパスは経済学部の2026年度時間割PDF基準、豊田キャンパスは公式「授業について」のキャンパス別時限表による
  - 愛知学院大学 名城公園キャンパス: 公式ページのキャンパス別時限表による（日進キャンパスとは時限が異なる）
  - 金城学院大学: 2023年度版の教育情報公表資料PDF基準
  - 愛知大学 豊橋キャンパス・「愛知大学」キャンパス: 既存の短期大学部ページ（全キャンパス共通1限9:15〜10:45）と全学統一告知を根拠
  - 日本福祉大学 美浜キャンパス: 公式規程PDFの別表1による
  - 愛知工科大学: 2026年度学生便覧の授業時間表による
  - 名古屋市立大学 滝子・田辺通・北千種キャンパス: 教養教育履修要項（2022年度）の授業時間表による
  - 愛知学院大学: 歯学部公式資料に1限8:40〜10:10の記載があるが、末盛・楠元キャンパスと薬学部への適用範囲が公式に特定できないため保留
  - 星城大学 東海・名古屋丸の内キャンパス: 2026年度学生生活のしおり（各学部）の授業時間表による
  - 愛知みずほ大学: 履修の手引き2026内の履修規程 第10条による
  - 名古屋文理大学・同短期大学部: 2026年度履修の手引／学生便覧の授業時間による
  - 名古屋造形大学: 公式「授業について」の時間割（1限 9:00-10:30）による
  - 愛知学泉短期大学: 公式在学生ページの授業時間帯による
  - 愛知医科大学: 2026年度1年次授業時間割PDF（1限 8:50〜10:00）による
  - 愛知文教大学: 第2章教務関係（学生便覧より抜粋）2-5授業（1限 9:20〜10:50）による
  - 岡崎大学・岡崎短期大学: キャンパスライフQ&A（1限 9:00〜10:30）による
  - 桜花学園大学: 2026履修の手引き 5.授業時間（第1時限 9:00〜10:30）による
  - 中部大学: 学生生活「授業」授業時間と時限（1・2時限 9:30〜11:00）による
  - 日本赤十字豊田看護大学: 入試情報FAQ（1時限 9:00〜10:30）による
  - 豊橋技術科学大学: 2026年度時間割（第1時限 8:50〜10:20）による
  - 名古屋商科大学: 履修制度「授業期間 / 時間割」授業時間（1限 9:20〜11:00）による
  - 愛知教育大学: バス停が642mと圏内になったが、公開資料で公式の時限時刻を確認できず保留
  - 名古屋学院大学 瀬戸キャンパス: 1限 9:00〜10:30は2025年度時間割表（名古屋・瀬戸）で確認できるが、最寄り233mの瀬戸市コミュニティバス停は鉄道駅と接続せず到達駅が実質1駅のため保留

## 5. 帰属表示文（再配布・引用時）

フッターおよび生成物内の `ATTRIBUTION.txt` に以下の趣旨を記載しています。再配布時はこれらを保持してください。

- 地図タイル・OSMデータ・駅座標: `© OpenStreetMap contributors`（ODbL）
- 関東圏GTFS: `TokyoGTFS` / `mini-tokyo-3d (MIT, Copyright (c) 2019-2025 Akihiko Kusanagi)`。TokyoGTFS本体は GPL-3.0-or-later。
- 名古屋市営地下鉄GTFS: 名古屋市オープンデータ「地下鉄駅別ポケット時刻表」（CC BY 4.0）を改変したデータ。派生元JSON: `https://magnel-san.github.io/nagoya-subway-timetable-data/v1/timetable-2026-10-03.json`。名古屋市が作成したものではない。
- 名鉄GTFS: 名古屋鉄道公式「路線別時刻表」（2026年3月14日改正）を変換した非公式データ。
- 近鉄GTFS: 近畿日本鉄道公式時刻表ページを変換した非公式データ（鉄道線20路線。鋼索線・ロープウェイ除く）。
- 名古屋市営バスGTFS: 名古屋市オープンデータ「市バスGTFS-JPデータ」（CC BY 4.0、2026年3月28日改正）を利用。提供: 名古屋市交通局。
- 名鉄GTFS（直通列車結合・抽出改善）: 2026-12-23に続き表の時刻セルを座標ベースで列分割し、安全条件で直通列車12件を結合。詳細は `scripts/qa-reports/meitetsu-through-merge.md` を参照。
- 愛知県内の市町村・事業者バスGTFS: 長久手市N-バス・刈谷市コミュニティバス「かりまる」・あおい交通・みよし市さんさんバス・かすがいシティバス・瀬戸市コミュニティバス・尾張旭市あさぴー号・豊田市地域バス・岡崎市GTFS-JP・豊鉄バス。各フィードの表示（CC BY 4.0 / CC0 1.0）に従う。詳細は3.6を参照。
- 愛知県内の鉄道GTFS: 各社公式サイトの公開時刻表（愛知環状鉄道・あおなみ線・リニモ・城北線）を変換した非公式データ、および豊橋鉄道の豊鉄Bus-Visionオープンデータ（CC BY 4.0）。詳細は3.7を参照。
- 時限情報: 各大学の公式サイト（取得日は `scripts/station-times.mjs` を参照）。

## 6. 再生成手順

### 6.1 前提

- Node.js（ES Modules）
- Python 3 + `pypdf`（名鉄PDF抽出に使用）
- `zip` / `unzip` コマンド
- Java（macOS同梱: `transit/java/Contents/Home/bin/java`。他OSでは適宜読み替え）
- OTP JAR: `transit/otp/otp-2.10.0-shaded.jar`
- ネットワークアクセス（初回のGTFS/OSM取得時）
- `transit/` は `.gitignore` 対象のため、上記ファイルおよび生データはローカルで取得・生成する

### 6.2 名古屋圏GTFSの再生成

```bash
cd map-site

# 0) OSM PBF（Geofabrik）と駅座標
curl -L -o transit/osm/chubu-latest.osm.pbf  https://download.geofabrik.de/asia/japan/chubu-latest.osm.pbf
curl -L -o transit/osm/kansai-latest.osm.pbf https://download.geofabrik.de/asia/japan/kansai-latest.osm.pbf
python3 transit/nagoya/extract_osm_stations.py chubu-latest.osm.pbf kansai-latest.osm.pbf
#   -> transit/nagoya/osm-stations.json

# 1) 名古屋市営地下鉄（派生JSONを取得）
curl -L -o transit/nagoya/raw/nagoya-subway.json \
  https://magnel-san.github.io/nagoya-subway-timetable-data/v1/timetable-2026-10-03.json
node scripts/build-nagoya-subway-gtfs.mjs
#   -> transit/gtfs/nagoya_subway.zip

# 2) 名鉄（公式PDF 60件を取得して解析・GTFS化）
node scripts/scrape-meitetsu.mjs
node scripts/build-meitetsu-gtfs.mjs
#   -> transit/gtfs/meitetsu.zip
#   * 初回は scripts/meitetsu-pdf-extract.py がPDFから表を抽出（pypdf 必須）

# 3) 近鉄（全鉄道線20路線。T5駅時刻表を取得してGTFS化）
node scripts/scrape-kintetsu.mjs
node scripts/build-kintetsu-gtfs.mjs
#   -> transit/gtfs/kintetsu.zip
#   * 路線指定: node scripts/scrape-kintetsu.mjs 349 350
#   * 取得上限は KINTETSU_MAX_REQUESTS 環境変数（既定5000）、KINTETSU_FORCE=1 で再取得
#   * 生データ: transit/nagoya/raw/kintetsu/lines/<code>.json → kintetsu-raw.json

# 4) 名古屋市営バス（BODIKの最新リソースを取得）
node scripts/fetch-nagoya-bus-gtfs.mjs
#   -> transit/gtfs/nagoya_bus.zip

# 5) 愛知県内の残り鉄道
node scripts/aichi-rail/toyotetsu.mjs
node scripts/aichi-rail/aonami.mjs
node scripts/aichi-rail/linimo.mjs
node scripts/aichi-rail/aikan.mjs
node scripts/aichi-rail/tkj.mjs
#   -> toyotetsu.zip / aonami.zip / linimo.zip / aikan.zip / johoku.zip

# 6) 愛知県内の市町村・事業者バス（10フィード）
node scripts/fetch-aichi-bus-gtfs.mjs
#   -> nagakute_nbus.zip / kariya_karimaru.zip / aoi_kotsu.zip / miyoshi_sansanbus.zip /
#      kasugai_citybus.zip / seto_citybus.zip / owariasahi_asapy.zip / toyota_chiikibus.zip /
#      okazaki_bus.zip / toyotetsu_bus.zip

# 7) 全フィードを統合
node scripts/build-nagoya-combined-gtfs.mjs
#   -> transit/gtfs/nagoya_all.zip（3,926停留所・544路線）
```

### 6.3 OTPグラフの再構築

関東圏（`transit/otpdata/`）:

```bash
cp transit/gtfs/tokyo_rail.zip transit/otpdata/tokyo_rail.gtfs.zip
cp transit/osm/kanto-latest.osm.pbf transit/otpdata/kanto.osm.pbf
# build-config.json は transit/otpdata/build-config.json に配置済み
transit/java/Contents/Home/bin/java -Xmx3g -jar transit/otp/otp-2.10.0-shaded.jar \
  --build --save transit/otpdata
```

名古屋圏（`transit/nagoya-otpdata/`）:

```bash
mkdir -p transit/nagoya-otpdata
cp transit/gtfs/nagoya_all.zip transit/nagoya-otpdata/nagoya_all.gtfs.zip
cat > transit/nagoya-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/chubu-latest.osm.pbf"},
    {"source": "../osm/kansai-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar \
  --build --save transit/nagoya-otpdata
```

補足:
- OTPグラフは `graph.obj` として保存されます。
- 名古屋圏は OSM が2ファイル必要なため `build-config.json` の `osm` 配列で指定します。
- GTFSのサービス期間（`transitServiceStart` / `transitServiceEnd`）はカレンダー（2026-01-01〜2027-12-31）の範囲内に設定します。

### 6.4 経路検索とデータ生成

```bash
cd map-site

# 再計算対象だけ確認（OTP不要・出力は変更しない）
DRY_RUN=1 npm run compute:reachability

# GTFSハッシュ・入力指紋で差分を自動判定し、変更分だけ計算
npm run compute:reachability

# 並列度を調整（既定: OTP 16 / 大学 2）
OTP_CONCURRENCY=16 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability

# 既存分も含めて全件再計算する場合
FORCE_RECOMPUTE=1 npm run compute:reachability

# 地域限定・ID指定で再計算する場合
FORCE_RECOMPUTE_REGION=nagoya npm run compute:reachability
RECOMPUTE_IDS=nagoya-u,meijo npm run compute:reachability

# data.js / data/routes / data/stations / data/station-index.json を生成
npm run build:data

# 全国拡張用の供給源・候補大学調査
npm run survey:expansion

# 単体テスト・公開用静的サイト（dist/）生成
npm test
npm run build:site

# 確認用の静的サーバ
python3 -m http.server 8765 --bind 127.0.0.1
```

`compute-reachability.mjs` の挙動:
- 地域設定は `scripts/regions.mjs` に集約。未保存の `region` は `kanto` 扱い。`region: 'nagoya'` は名古屋圏OTP（8081）、`region: 'kansai'` は関西圏OTP（8082）、`region: 'chubu'` は中部・東海圏OTP（8083）、`region: 'kyushu'` は九州・沖縄圏OTP（8084）を使用
- OTPサーバが起動していなければ自動で起動します（kanto=8080 / nagoya=8081 / kansai=8082 / chubu=8083 / kyushu=8084）
- ポート変更: `KANTO_OTP_PORT` / `NAGOYA_OTP_PORT` / `KANSAI_OTP_PORT` / `CHUBU_OTP_PORT` / `KYUSHU_OTP_PORT`
- **増分キャッシュ**: `scripts/reachability-cache.mjs` が地域GTFS（`tokyo_rail.zip` / `nagoya_all.zip` と `nagoya_all.rail-stops.json`）のSHA-256と、大学ごとの入力（ID・名称・キャンパス・座標・1限開始・地域）＋計算条件（`QUERY_DATE`・`searchWindow: PT6H`・徒歩半径・候補距離・OTP版・キャッシュ版）から指紋を作成。`reachability.json` の `cache` と各エントリの `cacheKey`、`routes.json` の `cacheKey` が一致する場合だけ再利用します
- GTFSが変更された地域のエントリ、入力（1限時刻・座標・名称等）が変更された大学、共通条件が変更された全エントリだけが再計算対象になります。旧出力（`cacheKey` なし）は初回のみ全件再計算（`legacy-cache`）され、以後は差分のみです。`FORCE_RECOMPUTE=1` / `FORCE_RECOMPUTE_REGION` / `RECOMPUTE_IDS` は従来どおりキャッシュを無視する強制再計算として使えます
- `DRY_RUN=1` または `--dry-run` で、再計算対象と理由（`legacy-cache` / `cache-miss` / `new` など）を表示し、OTP起動やファイル更新を行わずに確認できます
- `scripts/reachability.json` と `scripts/routes.json` はローカル中間生成物で `.gitignore` 対象です。存在する場合は `npm run validate` が件数整合を検証し、存在しない場合（CIのクリーンクローン等）は該当チェックをスキップします
- **並列化**: OTP HTTPリクエストは全体で `OTP_CONCURRENCY`（既定16）に制限し、同一地域内の大学は `UNIVERSITY_CONCURRENCY`（既定2）で並列処理。最寄り駅候補の徒歩判定も並列化しています
- 名古屋圏の起点候補は `nagoya_all.rail-stops.json` の鉄道駅のみ（714駅）。最寄り停留所は鉄道＋バス停の全停留所から徒歩上位25件を判定し、`nearestStation.kind` に `rail` / `bus` を出力します
- OTP検索は `searchWindow: PT6H` を指定し、知多新線や地方路線など運転間隔が長い路線でも直前の便を見落とさないようにしています
- キャンパスから1.5km以内にGTFS停留所が無い場合、`findNearestStation` で失敗します。事前に `data/universities.json` の座標と対象GTFS停留所の距離を確認してください

### 6.5 大学・キャンパスの追加

1. `data/universities.json` から大学名・キャンパス名・座標を確認（表記一致必須）
2. `scripts/station-times.mjs` にエントリを追加:
   ```js
   {
     id: 'nagoya-u',
     name: '名古屋大学',
     campus: '東山キャンパス',
     lat: 35.1533217,
     lng: 136.9675059,
     region: 'nagoya', // 関東圏は省略可
     firstPeriod: {
       start: '08:45',
       end: '10:15',
       sourceLabel: '2026 全学教育科目授業時間割（名古屋大学）',
       sourceUrl: 'https://…',
       fetchedAt: '2026-12-18',
     },
     color: '#xxxxxx',
   },
   ```
3. `npm run compute:reachability` → `npm run build:data`
4. 調査結果は `scripts/qa-reports/research/` 配下に保存し、`sourceUrl` を公式情報のURLにする

### 6.6 関西圏GTFSの再生成

```bash
cd map-site
node scripts/fetch-kansai-gtfs.mjs
node scripts/build-kansai-combined-gtfs.mjs

mkdir -p transit/kansai-otpdata
cp transit/gtfs/kansai_all.zip transit/kansai-otpdata/kansai_all.gtfs.zip
cat > transit/kansai-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/kansai-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx6g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/kansai-otpdata

# 関西圏のキャッシュ失効分だけ再計算（GTFSハッシュ変更を検知）
DRY_RUN=1 npm run compute:reachability
npm run compute:reachability
npm run build:data
npm run validate
```

### 6.7 中部・東海圏GTFSの再生成

```bash
cd map-site
node scripts/fetch-chubu-gtfs.mjs
node scripts/build-chubu-combined-gtfs.mjs

mkdir -p transit/chubu-otpdata
cp transit/gtfs/chubu_all.zip transit/chubu-otpdata/chubu_all.gtfs.zip
cat > transit/chubu-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/chubu-latest.osm.pbf"},
    {"source": "../osm/kansai-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx10g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/chubu-otpdata

# OTP_CONCURRENCYはサーバーのHTTPスレッド上限(12)以下に抑える
DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=8 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

### 6.8 九州・沖縄圏GTFSの再生成

```bash
cd map-site
node scripts/fetch-kyushu-gtfs.mjs
node scripts/build-kyushu-combined-gtfs.mjs

mkdir -p transit/kyushu-otpdata
cp transit/gtfs/kyushu_all.zip transit/kyushu-otpdata/kyushu_all.gtfs.zip
cat > transit/kyushu-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/kyushu-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/kyushu-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=8 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

## 7. 検証・QAレポート

- 大学カタログQA: `npm run qa:universities`（`scripts/qa-reports/`）。読み仮名は全1,016大学で欠落0・不正文字0を確認。2026-12-23に大学名の旧称・略称・誤記26件を公式名称へ修正し、旧称・重複レコード6件をキャンパス単位で統合（`data/university-name-overrides.json`）
- 自動検証: `npm run validate`（`scripts/validate.mjs`）。必須ファイル、大学カタログ・読み仮名、全185エントリ・route/station・station-index、地域設定、docs同期、`index.html` 版数、統合/名鉄/関西/中部/九州GTFSの構造（`calendar_dates`・時刻単調性・参照整合）を検証
- 単体テスト: `npm test`（`scripts/reachability-cache.test.mjs`）。キャッシュ指紋の安定性・GTFS/入力変更時の失効・再利用判定・並列リミッタを検証
- 全国拡張調査: `npm run survey:expansion`。GTFSデータリポジトリのフィード一覧と大学カタログを集計し、`scripts/qa-reports/expansion/` に保存（Phase 0の調査結果）
- CI/CD: `.github/workflows/ci-cd.yml`。Pull Request / main push で `npm test` → `npm run validate` → `npm run qa:universities` → `npm run build:site` を実行し、main push 時は検証成功後に `dist/` を GitHub Pages へデプロイ。初回はリポジトリの Settings → Pages → Build and deployment → Source を「GitHub Actions」に設定する
- 時限調査: `scripts/qa-reports/research/` 配下の JSON（第1弾・第2弾・名古屋圏・愛知県全大学 `aichi-all/batch-1〜9.json`）。愛知県の集計と保留理由は `scripts/qa-reports/aichi-all/RESEARCH-SUMMARY.md`
- 旧画面検証（名古屋圏16エントリ時点）: ヘッドレスChrome＋CDPでフィルタ件数（69校）、名古屋大学の駅取得・駅クリック経路表示、名城大学のキャンパス切替、愛知学院大学/愛知淑徳大学の「準備中」案内、愛知大学の2キャンパス、駅逆引き検索「名古屋」、都道府県フィルタ（愛知県）、1440/390/320pxの横溢れ、console error/404なしを確認済み
- Phase 1〜3＋愛知県追加調査（Wave 2）＋市町村バスGTFS追加・名鉄直通結合（Wave 3）更新後の検証（2026-12-23）:
  - 全185エントリ（126大学）の `routeFile` / `stationFile` 存在・JSON整合・`stationCount` 一致、`station-index.json`（2,761駅・204,255到達エントリ・185大学）の整合を確認。孤立した瀬戸キャンパスの旧ファイルなし
  - ローカルHTTP（127.0.0.1:8765）で `/`、`/docs/data-sources.html`、`/data.js`、新規キャンパスの `/data/stations/*.json`・`/data/routes/*.json` が200、HTMLがUTF-8で日本語表示可能なことを確認
  - 市町村・事業者バス10フィード追加で統合GTFSは19フィード（3,926停留所・うち鉄道714、544路線、56,392便、988,807 stop_times）。フィード間ID衝突を `feed名__元ID` の名前空間化で解消し、元フィード合計と件数一致を確認
  - 新規9キャンパス（愛知医科大学・愛知文教大学・岡崎大学・岡崎短期大学・桜花学園大学・中部大学・日本赤十字豊田看護大学・豊橋技術科学大学・名古屋商科大学）は最寄りがバス停（徒歩6〜33分）で、到達駅数372〜479。名古屋学院大学 瀬戸キャンパスはコミュニティバス停が鉄道駅と接続せず到達1駅のためエントリ追加を見送り
  - 名鉄PDFの続き表を座標ベースで列分割する抽出改善を実施（全60PDF再抽出）。直通結合12件（すべて富貴境界・行先内海・接続差0分）、名鉄名古屋→内海が1トリップでつながる便8本を確認。trips 7,662・stop_times 100,925、全トリップ時刻単調性違反0・重複停車0・stop_sequence連番
  - 大学名の公式名称修正26件と旧称・重複レコードの統合6件を反映し、1,016大学・重複なし・読み仮名欠落0・不正文字0を確認
  - 経路再計算は名古屋圏59エントリすべて成功（エラー0）、OTPグラフは修正後の統合GTFSで再構築。名鉄抽出改善後の経路で到達エントリは195,831→195,917に増加
  - バス最寄り（例: 名古屋工業大学 曙町一丁目、愛知淑徳大学 長久手 猪高緑地、名古屋市立大学 滝子・田辺通・北千種）・バス経路区間を確認
  - OTP `searchWindow: PT6H` 修正により、日本福祉大学 美浜キャンパスの到達が3駅→344駅に改善することを確認
  - `agent-browser` CLIが環境に未導入のため、今回追加分のブラウザ対話操作テストは未実施（静的チェックとデータ整合性は確認済み）
- 関西圏パイロット追加後の検証（2026-12-24）:
  - 関西圏統合GTFS: 53フィード（近鉄＋オープンGTFS52）・5,582停留所・鉄道駅281・386路線・12,490便・196,568 stop_times。取得候補56件のうち4件を理由付きで除外
  - 公式1限時刻を確認した関西15キャンパス（大阪・京都・奈良）を追加し、全171エントリ / 114大学に。到達駅数は202〜271/281、最寄り駅はすべて鉄道（徒歩4〜24分）
  - 関西OTPグラフを `transit/kansai-otpdata` に構築。GTFSハッシュ変更により関西15件だけが `cache-miss` として再計算され、既存156件は再利用されることを確認
  - `data/station-index.json` は2,679駅・199,596到達エントリ・171大学、`npm run validate` は31項目OK
  - 関西圏の大阪メトロ・JR西日本・阪急・阪神・南海等は未収録のため、到達駅数は収録ネットワーク内の値
- 中部・東海圏パイロット追加後の検証（2026-12-24）:
  - 中部・東海圏統合GTFS: 136フィード（名古屋圏19＋中部オープンGTFS117）・18,058停留所・鉄道駅734・1,490路線・74,262便・1,436,123 stop_times。取得候補125件のうち8件を理由付きで除外
  - 公式1限時刻を確認した8キャンパス（岐阜県3・三重県5）を追加し、全179エントリ / 122大学に。到達駅数は299〜680/734
  - 岐阜大学・岐阜市立女子短期大学は候補だったが到達1駅/734のみのため追加を見送り
  - 中部OTPグラフは三重県の道路を含む関西OSMも併用し `transit/chubu-otpdata` に構築。`npm run validate` は32項目OK
- 九州・沖縄圏パイロット追加後の検証（2026-12-24）:
  - 九州・沖縄圏統合GTFS: 57フィード・8,230停留所・鉄道駅52・1,728路線・26,988便・867,407 stop_times。取得候補61件のうち4件を理由付きで除外
  - 公式1限時刻を確認した6キャンパス（熊本学園大学、平成音楽大学、東海大学 熊本・阿蘇くまもと臨空、九州ルーテル学院大学、熊本県立大学）を追加し、全185エントリ / 126大学に。到達駅数は38〜46/52
  - 熊本大学は学生便覧がログイン必須で公式1限時刻を確認できず保留
  - 九州OTPグラフを `transit/kyushu-otpdata` に構築（九州市外の鉄道網は未収録）。`npm run validate` は33項目OK
