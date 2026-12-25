# データ出典・ライセンス・再生成手順

最終更新: 2026-12-25

本アプリは非公式の可視化ツールであり、大学・交通事業者・自治体とは提携・承認関係がありません。掲載内容は公開情報を基に作成していますが、正確性・最新性は保証しません。進学・通学の判断では必ず各公式情報を確認してください。

## 1. 対象範囲

- 大学・キャンパス: 1,016大学 / 1,477キャンパスのカタログ（`data/universities.json`）のうち、1限時刻を公式情報で確認でき、かつ対象GTFSの停留所から1.5km以内にある360エントリ（224大学）
  - 関東圏: 215エントリ（128大学）
  - 名古屋圏: 60エントリ（41大学）
  - 関西圏: 42エントリ（20大学）
  - 中部・東海圏: 25エントリ（25大学）
  - 九州・沖縄圏: 6エントリ（5大学）
  - 東北圏: 7エントリ（5大学）
  - 四国圏: 5エントリ（2大学）
  - 追加済み大学の未実装キャンパスはPhase 10/11で計60件（24＋36）を追加し、全360エントリ / 224大学。詳細は 3.19・3.20 と `scripts/qa-reports/research/missing-campuses/README.md`
- 経路検索対象の鉄道GTFS:
  - 関東圏: TokyoGTFS の鉄道GTFS（`tokyo_rail.zip`）
  - 名古屋圏: 名古屋市営地下鉄・名鉄・近鉄（鉄道線）・名古屋市営バス・愛知県内の市町村/事業者バス（10フィード）・愛知県内鉄道（愛知環状鉄道・あおなみ線・リニモ・豊橋鉄道・城北線）を統合したGTFS（`nagoya_all.zip`）
  - 関西圏: 近鉄（鉄道線20路線）・大阪メトロ（北大阪急行・ニュートラム含む9路線）・京阪（6路線）・阪急（9路線）・阪神（3路線）・JR西日本（近畿8路線グループ）・京都市営地下鉄（2路線）・神戸市営地下鉄（2路線）・GTFSデータリポジトリの関西圏オープンGTFS 52フィード（バス含む）、統合GTFSは60フィード・6,219停留所・920鉄道駅
  - 中部・東海圏: 名古屋圏19フィード・中部・東海圏オープンGTFS 117フィード・追加鉄道8フィード（JR東海在来線13路線の普通列車、静岡鉄道・遠州鉄道・樽見鉄道・岳南電車・養老鉄道・長良川鉄道、TokyoGTFS一部）を統合したGTFS（`chubu_all.zip`、18,630停留所・1,346鉄道駅）
  - 九州・沖縄圏: 九州・沖縄圏オープンGTFS 57フィード（熊本市電・熊本電鉄・地域バス等）を統合したGTFS（`kyushu_all.zip`、8,230停留所・52鉄道駅）
  - 東北圏: 東北圏オープンGTFS 61フィード（弘南鉄道・山形鉄道・地域バス等）を統合したGTFS（`tohoku_all.zip`、7,454停留所・44鉄道駅）
  - 四国圏: 四国圏オープンGTFS 64フィード（とさでん路面電車・阿佐海岸鉄道・地域バス等）を統合したGTFS（`shikoku_all.zip`、6,540停留所・76鉄道駅）
- 未収録:
  - JR東海の快速・新快速・区間快速・特別快速・特急・ホームライナー等と東海道新幹線（在来線の普通・ワンマン列車は公式静止PDFから3.17で収録済み。公式サイトの robots.txt が時刻表検索URLを拒否しているため検索APIは未使用。詳細: `docs/jr-central-source-assessment.md`）
  - 名古屋ガイドウェイバス ゆとりーとライン（案内軌条式バス。GTFS未公開・PDF時刻表は系統別で複雑なため今回対象外）
  - 関西圏の未収録鉄道: 南海（`kensaku.nankai.co.jp` のrobots.txtがClaudeBotを拒否するため公式T5ページを自動取得しない。`www.nankai.co.jp` には静的時刻表PDFなし）・山陽・神戸電鉄・能勢電鉄・阪堺・泉北高速・近鉄の一部特急/ケーブルなど（近鉄20路線、大阪メトロ・京阪・阪急・阪神・JR西日本近畿8路線グループ・京都市営地下鉄・神戸市営地下鉄は3.18/3.20で収録済み）
  - 中部・東海圏のJR東海在来線の快速・新快速・区間快速・特別快速・特急・ホームライナー等、東海道新幹線、天竜浜名湖鉄道、大井川鐵道、長野/山梨の未収録鉄道網など
  - 九州・沖縄圏の福岡市営地下鉄・JR九州・西日本鉄道・鹿児島市電など（公開GTFS未確認。熊本市電・熊本電鉄を除く）
  - 東北圏のJR東日本・青い森鉄道・IGRいわて銀河鉄道・仙台市地下鉄など（公開GTFS未確認。弘南鉄道・山形鉄道を除く）
  - 四国圏のJR四国・伊予鉄道・琴平電鉄など（公開GTFS未確認。とさでん路面電車・阿佐海岸鉄道を除く）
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

### 3.10 関西圏 統合GTFS（近鉄・近畿追加鉄道・オープンGTFS）

- 生成物: `transit/gtfs/kansai_all.zip`（展開元 `transit/gtfs/kansai_all/`）と `transit/gtfs/kansai_all.rail-stops.json`
- 規模: 60フィード（近鉄＋大阪メトロ・京阪・阪急・阪神・JR西日本近畿8路線グループ・京都市営地下鉄・神戸市営地下鉄＋オープンGTFS 52フィード）・6,219停留所・鉄道駅920・425路線・41,257便・590,708 stop_times・calendar_dates 11,342
- 内訳:
  - 近鉄GTFS（鉄道線20路線。既存の `transit/gtfs/kintetsu` を再利用）: 281停留所・20路線・8,816便・102,936 stop_times
  - 大阪メトロGTFS（北大阪急行・ニュートラム含む9路線・公式HTML）: 139停留所・9路線・7,058便・104,007 stop_times（詳細 3.18）
  - 京阪GTFS（6路線・公式PDF）: 86停留所・6路線・3,442便・42,663 stop_times（詳細 3.18）
  - 阪急GTFS（9路線・公式HTML）: 88停留所・9路線・6,312便・59,714 stop_times（詳細 3.18）
  - 京都市営地下鉄GTFS（2路線・公式HTML）: 32停留所・2路線・1,358便・20,092 stop_times（詳細 3.18）
  - 神戸市営地下鉄GTFS（2路線・公式HTML）: 27停留所・2路線・1,037便・14,327 stop_times（詳細 3.18）
  - 関西圏オープンGTFS 52フィード（滋賀・京都・大阪・兵庫・奈良・和歌山のバス・地域交通。CC BY 4.0 / CC BY 2.1 JP / CC0 1.0）
  - 候補56フィードのうち4フィードを除外: 夢つばめ（カレンダーなし）、神河町コミュニティバス（stop_timesが時刻単調性違反）、西脇市ループバス/おりひめバス（`QUERY_DATE` をカバーしない）、淡路ジェノバライン（停留所2件で対象外）
- 生成スクリプト:
  - フィード定義: `scripts/expansion/feeds.kansai.mjs`
  - 取得・検証: `scripts/fetch-kansai-gtfs.mjs`（`scripts/qa-reports/expansion/kansai-fetch-report.json`）
  - 統合: `scripts/build-kansai-combined-gtfs.mjs`（`scripts/qa-reports/expansion/kansai-gtfs-build.json`）
  - 近畿追加鉄道: `scripts/kansai-rail/` 配下（詳細 3.18）
  - 座標補正: 淡路市あわ神あわ姫バスの2停留所で入れ替わっていた緯度経度を補正
- 出典・ライセンス: 各フィードの `transit/gtfs/<feed>/SOURCE.json`・`ATTRIBUTION.txt`、統合先の `transit/gtfs/kansai_all/ATTRIBUTION.txt` に記録。近畿追加鉄道は各社公式時刻表の非公式変換（権利は各社に帰属）
- 制約: 南海・山陽・神戸電鉄・能勢電鉄・阪堺・泉北高速などは未収録（JR西日本・阪神は3.20で追加）。関西42エントリの到達駅数は761〜858/920（収録ネットワーク内の920鉄道駅に対する値、2026-12-25時点）

### 3.11 中部・東海圏 統合GTFS（名古屋圏・明知鉄道・オープンGTFS）

- 生成物: `transit/gtfs/chubu_all.zip`（展開元 `transit/gtfs/chubu_all/`）と `transit/gtfs/chubu_all.rail-stops.json`
- 規模: 144フィード（名古屋圏19フィード＋中部・東海圏オープンGTFS117フィード＋追加鉄道8フィード）・18,630停留所・鉄道駅1,346・1,522路線・82,191便・1,543,611 stop_times・calendar_dates 21,833
- 取得: `scripts/expansion/feeds.chubu.mjs` の125候補から117フィードを取得・検証（`scripts/fetch-chubu-gtfs.mjs` / `scripts/qa-reports/expansion/chubu-fetch-report.json`）
  - 除外8件: カレンダーが `QUERY_DATE` 非対応7件（濃飛バス観光路線、熊野市周遊バス、島田市アノリ、南部町、大滝村、南信州飯田3件）、津エアポートライン（停留所2件で対象外）
- 統合: `scripts/build-chubu-combined-gtfs.mjs`（`scripts/qa-reports/expansion/chubu-gtfs-build.json`）。名古屋圏19フィード（地下鉄・名鉄・近鉄・市バス・愛知県内交通）＋中部117フィード＋追加鉄道8フィード（詳細は 3.16・3.17）を名前空間化して統合
- OTPグラフ: `transit/chubu-otpdata`（OSMは `chubu-latest.osm.pbf` と `kansai-latest.osm.pbf`。三重県はGeofabrikの関西PBFに含まれるため両方必要。ヒープ8GB）
- 追加キャンパス: 既存8キャンパス（岐阜県3・三重県5）に加え、追加鉄道ネットワークで圏内化した公式1限確認済み16キャンパス（静岡9・山梨3・三重3・名古屋葵大学短期大学部1）を追加し、中部・東海圏は24エントリ（24大学）に。JR東海在来線の普通列車・快速追加後に全24エントリを再計算し、同名駅の座標誤解決修正後にも再計算した。既存8は521〜796（候補駅数1,334〜1,343）、新規16は55〜864（候補駅数1,163〜1,343）（山梨3は76〜82（候補駅数1,163〜1,190））、中部24全体は55〜864（候補駅数1,163〜1,343）。候補の岐阜大学・岐阜市立女子短期大学は今回も追加せず保留
- 制約: JR東海公式サイトのrobots.txtで拒否されたAPIは未使用。robots許可の静的PDFからJR東海在来線13路線の普通・ワンマン列車と中央線・関西線の快速・区間快速を収録した（詳細は 3.17）。東海道線の快速・新快速・区間快速・特別快速、特急等、東海道新幹線、天竜浜名湖鉄道（画像PDFのみ）・大井川鐵道（一部不通・日付依存）は未収録。中部24エントリの到達駅数は「収録ネットワーク内の1,346鉄道駅」に対する値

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

### 3.13 東北圏 統合GTFS（弘南鉄道・山形鉄道・地域バス）

- 生成物: `transit/gtfs/tohoku_all.zip`（展開元 `transit/gtfs/tohoku_all/`）と `transit/gtfs/tohoku_all.rail-stops.json`
- 規模: 61フィード・7,454停留所・鉄道駅44・621路線・7,584便・223,848 stop_times・calendar_dates 16,686
- 取得: `scripts/expansion/feeds.tohoku.mjs` の63候補から61フィードを取得・検証（`scripts/fetch-tohoku-gtfs.mjs` / `scripts/qa-reports/expansion/tohoku-fetch-report.json`）
  - 除外2件: 平川市・鶴田町（カレンダーが `QUERY_DATE` 非対応）
- 統合: `scripts/build-tohoku-combined-gtfs.mjs`（`scripts/qa-reports/expansion/tohoku-gtfs-build.json`）
- OTPグラフ: `transit/tohoku-otpdata`（OSM `transit/osm/tohoku-latest.osm.pbf`、ヒープ8GB）
- 追加キャンパス: 公式1限時刻を確認した7キャンパス（5大学）を追加（弘前学院大学、弘前医療福祉大学、弘前医療福祉大学短期大学部、柴田学園大学、弘前大学 文京町・本町・学園町）。到達駅数は21〜25/44。柴田学園大学短期大学部は公式1限時刻未確認のため保留
- 制約: 収録鉄道は弘南鉄道・山形鉄道のみ。JR東日本・青い森鉄道・仙台市地下鉄などは未収録のため、東北7エントリの到達駅数は「収録ネットワーク内の44鉄道駅」に対する値

### 3.14 四国圏 統合GTFS（とさでん路面電車・阿佐海岸鉄道・地域バス）

- 生成物: `transit/gtfs/shikoku_all.zip`（展開元 `transit/gtfs/shikoku_all/`）と `transit/gtfs/shikoku_all.rail-stops.json`
- 規模: 64フィード・6,540停留所・鉄道駅76・462路線・7,960便・274,139 stop_times・calendar_dates 5,374
- 取得: `scripts/expansion/feeds.shikoku.mjs` の70候補から64フィードを取得・検証（`scripts/fetch-shikoku-gtfs.mjs` / `scripts/qa-reports/expansion/shikoku-fetch-report.json`）
  - 除外6件: 日高村（stop_times非単調）、高知県営渡船（停留所2件で対象外）、高知西南交通3フィード・安田町（`QUERY_DATE` に運行便なし）
- 統合: `scripts/build-shikoku-combined-gtfs.mjs`（`scripts/qa-reports/expansion/shikoku-gtfs-build.json`）
- OTPグラフ: `transit/shikoku-otpdata`（OSM `transit/osm/shikoku-latest.osm.pbf`、ヒープ8GB）
- 追加キャンパス: 公式1限時刻を確認した5キャンパス（2大学）を追加（高知大学 朝倉・岡豊・物部、高知県立大学 池・永国寺）。到達駅数は67〜75/76。高知学園大学・高知学園短期大学は公式1限時刻未確認のため保留、高知工科大学は到達1/76駅のみのため除外
- 制約: 収録鉄道はとさでん路面電車・阿佐海岸鉄道のみ。JR四国・伊予鉄道・琴平電鉄などは未収録のため、四国5エントリの到達駅数は「収録ネットワーク内の76鉄道駅」に対する値

### 3.15 関東圏 追加拡張（既存TokyoGTFS・公式出典の横展開）

- 2026-12-24実施: 既存7地域で使うOTPグラフ・GTFSは変更せず、関東圏の既存TokyoGTFS（2,033鉄道駅）に48キャンパスを追加
  - 既存大学の全学共通公式出典による横展開: 18キャンパス（関東15・関西3）
    - 東京科学大学 湯島・駿河台・国府台、東京都立大学 晴海・荒川・日野、横浜市立大学 舞岡・鶴見、千葉大学 墨田サテライト・柏の葉、関東学院大学 横浜・関内、駒澤大学 深沢、中央大学 茗荷谷、東京電機大学 千葉ニュータウン、東海大学 伊勢原（1限 9:00〜10:00）、帝塚山大学 東生駒、天理大学 杣之内、同志社大学 学研都市
  - 公式1限時刻を新規確認した18大学30キャンパス:
    - 国際医療福祉大学 小田原・東京赤坂、東京国際大学 池袋・川越第1、淑徳大学 千葉、多摩大学 多摩・湘南、女子美術大学 杉並・相模原、宇都宮大学 陽東・峰、帝京平成大学 池袋・中野、新渡戸文化短期大学 東高円寺、日本体育大学 東京・世田谷／横浜・健志台、日本工業大学 埼玉、日本栄養大学 坂戸、日本薬科大学 お茶の水・さいたま、日本赤十字看護大学 広尾、明海大学 浦安・坂戸、東邦大学 習志野・大森、武蔵野大学 武蔵野・有明、鎌倉女子大学 大船・岩瀬、聖徳大学 松戸
  - 新規追加分の到達駅数は1,305〜1,871/2,033。関東圏は142エントリ（76大学）、全体で245エントリ（151大学）
- 保留・未確認:
  - 国際医療福祉大学 成田キャンパス（医学部と他学部で1限が異なるがカタログ座標と学部の対応を確定できない）
  - 東京国際大学 川越第2（独自の公式時限表未確認）、淑徳大学 千葉第二・東京（未確認）、人間総合科学大学 蓮田・岩槻（未確認）、新渡戸文化短期大学 中野臨検（未確認）、日本工業大学 神田（1限表記なし）、日本栄養大学 駒込（未確認）、日本赤十字看護大学 大宮（未確認）、昭和医科大学 旗の台・横浜（大学本体の時限時刻未確認）
  - 第2バッチ（2026-12-25）で投入した公式確認済み14キャンパス: 杉野服飾大学2、流通経済大学2、白鴎大学2、筑波大学2、お茶の水女子大学1、二松学舎大学1、大正大学1、立正大学1（品川）、共立女子大学1、跡見学園女子大学1（文京）の計14キャンパス（10大学）
- 2026-12-25実施（第2バッチ）: 関東圏39キャンパスを追加（公式1限確認済み14＋新規25大学25キャンパス）
  - 確認済み14キャンパス: 杉野服飾大学 目黒・日野、流通経済大学 新松戸・龍ケ崎、白鴎大学 大行寺・本、筑波大学 東京・春日エリア、お茶の水女子大学、二松学舎大学、大正大学、立正大学 品川、共立女子大学、跡見学園女子大学 文京
  - 新規確認25大学25キャンパス: 玉川大学、国士舘大学 世田谷、順天堂大学 本郷・お茶の水、国際基督教大学 三鷹、十文字学園女子大学、高千穂大学、日本獣医生命科学大学、日本医科大学、神田外語大学、千葉商科大学、獨協大学、駒沢女子大学、駒沢女子短期大学、東京家政大学、東京女子医科大学 河田町、明治学院大学 白金、目白大学 新宿、目白大学短期大学部、武蔵大学、文化学園大学、東京工芸大学 中野、東京成徳大学 十条台、東京成徳短期大学、相模女子大学、相模女子大学短期大学部
  - 新規追加39キャンパスの到達駅数は1,576〜1,871/2,033。この時点で関東圏は181エントリ（111大学）、全体で300エントリ（202大学）。その後Phase 10（3.19）で関東12キャンパスを追加し、関東193エントリ・全体324エントリ（202大学）
  - 調査記録: `scripts/qa-reports/research/kanto-batch2/wave1-a.json`〜`wave3.json`
- 保留・未確認（第2バッチ）:
  - デジタルハリウッド大学（公式シラバスは時限番号のみで時刻表非公開）、武蔵野音楽大学（学則・履修例に時刻記載なし）、東京慈恵会医科大学 国領キャンパス（公開資料に時限時刻なし）、日本歯科大学 東京キャンパス（学生便覧の時刻記載未確認）、麻布大学（履修ガイドに時刻記載なし）、聖路加国際大学（公式カリキュラム・シラバスに1限時刻なし）
  - 東京薬科大学 八王子キャンパス（同一PDF内で70分・90分の時限割が併記され、学科・年次の対応を確定できない）
  - 北里大学 白金キャンパス（医学部の「授業時間について」は1限 9:00〜10:20だが、同キャンパスの他学部の時限を未確認）
  - 学習院女子大学（2026年4月に学習院大学 国際文化交流学部へ統合。1限 8:45〜10:30は公式資料で確認したが、公式名称の扱いを確定できないため保留）
- 制約: 関東圏の追加は既存TokyoGTFSの鉄道ネットワーク内の到達駅数。関東以外の鉄道網は対象外

### 3.16 中部・東海圏 追加鉄道GTFS（静鉄・遠鉄・樽見・岳南・養老・長良川・TokyoGTFS一部）

- 背景: 静岡県・岐阜県などの鉄道情報が中部・東海圏GTFSに不足し、大学キャンパスの通学圏確認範囲が狭かったため、各社公式時刻表の非公式変換と既存TokyoGTFSのオープンライセンス範囲から複数路線を追加した
- 追加フィード7件（すべて `transit/gtfs/` 配下、`chubu_all.zip` に組み込み済み）:
  - 静岡鉄道 静岡清水線（`shizutetsu.zip`）: 15駅・1路線・507便・7,404 stop_times（平日下り139・土休下り113・平日上り141・土休上り114便）。公式「各駅時刻表」の列車別モーダル表（各駅発車時刻一覧）を直接解析し、急行の通過駅や途中始発をそのまま保持。出典: <https://train.shizutetsu.co.jp/timetable/timetable-station>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-shizutetsu.mjs`。非公式・非提携、権利は静岡鉄道株式会社
  - 遠州鉄道 鉄道線（`entetsu.zip`）: 18駅・1路線・166便・2,988 stop_times。公式各駅の時刻表ページから方面別の発車時刻を取得し、`reconstructTrips` で列車を再構成。出典: <https://train.entetsu.co.jp/station>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-entetsu.mjs`。非公式・非提携、権利は遠州鉄道株式会社
  - 樽見鉄道 樽見線（`tarumi.zip`）: 19駅・1路線・108便・1,204 stop_times（平日・土休日、本巣行き等の短距離列車は行先で切り詰め）。出典: <https://tarumi-railway.com/station/>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-tarumi.mjs`。非公式・非提携、権利は樽見鉄道株式会社
  - 岳南電車（`gakunan.zip`）: 10駅・1路線・132便・1,320 stop_times（平日上り36・下り36・土休上り30・下り30便）。公式「時刻表」HTML表から列車別の全駅時刻を直接抽出（2026年3月14日改定）。出典: <https://www.gakutetsu.jp/timetable/index.html>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-gakunan.mjs`。非公式・非提携、権利は岳南電車株式会社
  - 養老鉄道 養老線（`yoro.zip`）: 27駅・1路線・155便・1,838 stop_times（全列車普通・平日土休日共通、桑名〜大垣・大垣〜揖斐の区間便を含む）。公式「全体時刻表」PDFをPyMuPDFの座標情報で解析（2021年7月3日変更版）。出典: <https://www.yororailway.co.jp/station/stationall/>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-yoro.mjs`＋`scripts/tokai-rail/pdf_timetables.py`。非公式・非提携、権利は養老鉄道株式会社
  - 長良川鉄道 越美南線（`nagaragawa.zip`）: 38駅・1路線・86便・1,720 stop_times（平日下り26・上り22・土休日下り21・上り17便、区間列車を含む）。公式の平日・土休日時刻表PDFを座標情報で解析（2025年10月18日改正、着行→駅名行→発行の並びを処理）。出典: <http://www.nagatetsu.co.jp/guide/timetable/>（取得日 2026-12-24）。生成: `scripts/tokai-rail/build-nagaragawa.mjs`＋`scripts/tokai-rail/pdf_timetables.py`。非公式・非提携、権利は長良川鉄道株式会社
  - TokyoGTFS一部（`chubu_tokai_kanto_rail.zip`）: 5事業者・9路線・133停留所・3,178便・39,295 stop_times。内訳は JR東海 東海道線（熱海〜沼津）・御殿場線、JR東日本 中央本線・中央線快速・伊東線、伊豆箱根鉄道 駿豆線・大雄山線、伊豆急行線、富士急行線。既存 `tokyo_rail.zip` から対象事業者・路線を抽出し、0始まりの stop_sequence は1始まりに正規化。出典: TokyoGTFS <https://github.com/MKuranowski/TokyoGTFS>（GPL-3.0-or-later）／mini-tokyo-3d（MIT）。生成: `scripts/tokai-rail/extract-kanto-tokai.mjs`
  - 共通: 駅座標は `transit/nagoya/osm-stations.json`（OSM ODbL）を使用し、生成物内に `ATTRIBUTION.txt` を保存
- 取得・ビルド: `scripts/tokai-rail/lib.mjs`（共通GTFS出力）と上記各スクリプト。`scripts/build-chubu-combined-gtfs.mjs` の `EXTRA_RAIL_FEEDS` に追加し、`transit/chubu-otpdata` を再構築
- JR東海・新幹線の代替データ源探索（2026-12-24）:
  - GTFSデータリポジトリ全624フィード（v2 API）・ODPT/CKAN・GitHubリポジトリ検索・Mobility Database/Transitland・静岡県オープンデータ・BODIK・JR東海の別ドメイン/サイトマップを確認したが、JR東海・東海道新幹線の時刻表を収録できるオープンライセンスの代替源は確認できなかった
  - JR東海公式の静的PDF（`/time-schedule/srch/_pdf/`）はrobots.txtのDisallow対象外であることが分かり、CDXでURL一覧を補完して在来線13路線の普通・ワンマン列車を収録した（3.17）。東海道新幹線はCGIのみでPDFなしのため未収録
  - 詳細は `jr-central-source-assessment.md` に記録
- 未収録（制約）:
  - JR東海在来線の普通・ワンマン列車は3.17で収録済み。快速・新快速・区間快速・特別快速・特急・ホームライナーと東海道新幹線は未収録
  - 天竜浜名湖鉄道（公式時刻表は画像PDFのみでVision OCRの精度が不十分のため保留）
  - 大井川鐵道 本線・井川線（南アルプスあぷとライン）（2022年台風被害で一部不通、日付限定運転・代行バス・複雑なHTML時刻表のため本バッチでは保留）
- 追加キャンパス16（公式1限時刻確認済み、2026-12-24）:
  - 静岡県9: 静岡県立大学 09:00〜10:30、静岡県立大学短期大学部 09:00〜10:30、常葉大学 静岡草薙キャンパス 09:00〜10:30、静岡文化芸術大学 09:00〜10:30、浜松学院大学 09:00〜10:30、浜松学院大学短期大学部 09:00〜10:30、静岡英和学院大学 08:50〜10:20、静岡英和学院大学短期大学部 08:50〜10:20、日本大学短期大学部〔三島校舎〕 09:00〜10:30
  - 山梨県3: 都留文科大学 09:10〜10:40、大月短期大学 08:50〜10:20（月・水は9:50まで）、健康科学大学 桂川キャンパス 09:00〜10:30
  - 三重県3: 鈴鹿大学 09:00〜10:30（2027年度から1限 9:00〜10:40予定）、鈴鹿医療科学大学 千代崎キャンパス 09:30〜11:00、ユマニテク短期大学 09:20〜10:50
  - 名古屋葵大学短期大学部 09:00〜10:30（カタログ上は岐阜県、キャンパス所在地は愛知県名古屋市瑞穂区）
- 到達駅数: JR東海在来線の収録後に再計算済み（最終値は3.17を参照）
- 保留: 情報科学芸術大学院大学（IAMAS）は公式1限時刻未確認、岐阜大学・岐阜市立女子短期大学は今回も追加せず保留

### 3.17 JR東海在来線GTFS（公式静止PDF・普通・ワンマン列車）

- 生成物: `transit/gtfs/jr_central_conventional.zip`（展開元 `transit/gtfs/jr_central_conventional/`）
- 規模: 13路線＋快速系4ルート・476停留所（路線別延べ。駅名ベース403）・3,597便・51,719 stop_times
  - 路線別（便/stop_times）: 東海道1,185/20,889、御殿場163/2,255、身延246/3,875、関西240/2,734、紀勢128/1,898、参宮100/728、高山223/2,466、太多151/1,208、中央465/5,595、飯田288/5,374、武豊85/850、名松38/476、美濃赤坂73/219、中央線快速93/1,438、中央線区間快速72/1,186、関西線快速32/288、関西線区間快速15/240
- 出典: JR東海公式「各駅の時刻表」の静的PDF <https://railway.jr-central.co.jp/time-schedule/srch/_pdf/data/202603/>（2026年3月14日改正、取得日 2026-12-24）。robots.txtで拒否された `ResultControl`・`tokainr.cgi` は使用せず、robots.txtで許可された静的PDFのみ取得（URL一覧はInternet Archive CDXで全13路線416駅分を確認し、624PDF・約142MBを `transit/chubu/raw/tokai-rail/jr-central/pdfs/` に保存）
- 解析: `scripts/tokai-rail/parse_jr_pdf.py`（PyMuPDFの座標情報を使用）。時ラベル・発車セル（分・行先・種別）・1時間内の複数段・平日/土休日/毎日・上下/4分割レイアウトに対応。二川・豊橋上りPDF 2件は日本語フォントのToUnicode文字化けをOCR・語彙対応表・標準座標フォールバックで復号
- 再構成: `scripts/tokai-rail/build-jr-conventional.mjs`。普通・ワンマン（全駅停車）列車を対象に、行先・発車時刻から列車をチェーン。区間所要時間は駅別発車時刻から中央値推定し、終着駅到着時刻も推定。分岐接続先（東海道→沼津/大府、中央→高蔵寺、高山→美濃太田、紀勢→多気、関西→河原田、御殿場→沼津、身延→富士、参宮→多気、武豊→大府、飯田→辰野）と美濃赤坂線（大垣–荒尾–美濃赤坂）を処理。完走チェーンのみ収録し、全路線・全駅・上下・平日/土休日でトリップ被覆0欠落を確認
- 快速系の追加（2026-12-25）: 同じ公式PDFの発車記録から、駅ごとに「快速」「区間快速」の記録がある停車駅集合を求め、その停車駅順に種類・行先・時刻でチェーンして中央線 快速93便・区間快速72便、関西線 快速32便・区間快速15便（計212便・3,152 stop_times）を追加。停車駅はPDFの駅別発車記録から直接再構成し、区間所要時間は停車駅間の中央値で推定。武豊線の区間快速は名古屋直通で武豊線外の停車駅を含み武豊線内だけでは完結しないため未収録
- 制約: 収録は普通・ワンマン（全駅停車）列車と中央線・関西線の快速・区間快速のみ。東海道線の快速・新快速・区間快速・特別快速、その他の快速・特急・ホームライナー等は未再構成。終着駅到着時刻は推定値。駅別PDFの一致しない一部列車は未完走として除外。東海道新幹線は取得経路がなく未収録
- 記録: `scripts/qa-reports/expansion/jr-conventional-build.json`。出典・ライセンスは `transit/gtfs/jr_central_conventional/ATTRIBUTION.txt` に保存（非公式・非提携、権利は東海旅客鉄道株式会社）
- 座標修正（2026-12-24）: 同名駅の座標誤解決（東海道線「原」→名古屋市営地下鉄原、身延線「柚木」→静岡鉄道柚木、紀勢線「六軒」→名鉄各務原線六軒、関西線「富田」→高槻の富田）と、遠州鉄道3駅（遠州小林・遠州芝本・遠州岩水寺）の短縮名による誤解決を修正。統合GTFSの誤クラスタ（原・柚木・六軒の偽乗換）を解消し、OTPグラフ再構築後に中部24エントリを再計算した。`build-jr-conventional.mjs` は公式駅順の逐次最近傍解決＋JR事業者優先、`tokai-rail/lib.mjs` は曖昧・遠距離候補を例外化、`validate.mjs` に鉄道フィード座標外れ検査（50km、近鉄120km・TokyoGTFS一部100km）を追加
- 到達駅数: 中部24エントリ全体 55〜864（候補駅数1,163〜1,343）。既存8 521〜796（候補駅数1,334〜1,343）、新規16 55〜864（候補駅数1,163〜1,343）（山梨3は76〜82（候補駅数1,163〜1,190））（収録ネットワーク内の1,346鉄道駅に対する値、2026-12-25時点）

### 3.18 近畿圏 追加鉄道GTFS（大阪メトロ・京阪・阪急・京都市営地下鉄・神戸市営地下鉄）

- 生成物: `transit/gtfs/{osaka_metro,keihan,hankyu,kyoto_subway,kobe_subway}.zip`（展開元ディレクトリ＋`ATTRIBUTION.txt`）
- 合計: 5フィード・28路線・372停留所（路線別延べ）・19,207便・240,803 stop_times。関西統合GTFS（3.10）は58フィード・5,915停留所・615鉄道駅・414路線・31,697便・437,371 stop_times
- 共通方針:
  - 各社公式サイトの公開時刻表を非公式にGTFS化。時刻・路線情報の権利は各社に帰属し、公式GTFSではない旨を `ATTRIBUTION.txt` に明記
  - 取得ページは `transit/kansai/raw/<operator>/` にキャッシュ。`robots.txt` を確認し、拒否されたパスは取得しない
  - 駅座標は `transit/nagoya/osm-stations.json` から `scripts/tokai-rail/coord-utils.mjs` の逐次最近傍＋事業者優先で解決し、選定理由を各レポートの `coordinatePicks` に保存
- **大阪メトロ**（`scripts/kansai-rail/build-osaka-metro-gtfs.mjs` / `scripts/qa-reports/expansion/osaka-metro-build.json`）
  - 出典: Osaka Metro 公式「時刻表検索」 <https://kensaku.osakametro.co.jp/timetable/subway/dia/rail>（`robots.txt` は404で制限なし、取得日 2026-12-24、時刻表改定日 2025年10月14日現在）
  - 収録: 9路線（御堂筋線・北大阪急行線、谷町線、四つ橋線、中央線、千日前線、堺筋線、長堀鶴見緑地線、ニュートラム、今里筋線）・139停留所（路線別延べ）・7,058便・104,007 stop_times
  - 方式: 路線ページ→駅ページ→時刻表ページのサーバー生成HTMLを解析。駅コード（M06〜M30等）から駅順を構築し、平日/土休日の表・凡例略号（無印/天/あ等）から発車時刻と行先を取得。方面・行先・時刻を順序保存で対応付けて列車を再構成（終着駅到着は区間中央値で推定）
  - 直通運転: 北大阪急行は御堂筋線と一体の「御堂筋・北大阪急行線」として収録。中央線の近鉄けいはんな線直通（学研奈良登美ヶ丘・生駒方面）は長田で、堺筋線の阪急直通（北千里・高槻市・河原町等）は天神橋筋六丁目で区切る。境界駅以遠の直通区間は近鉄・阪急フィードと境界駅乗換で表現し、境界駅で範囲外となる発車はレポートの `skippedDeps` に記録
- **京阪電車**（`scripts/kansai-rail/parse_keihan_pdfs.py`・`build-keihan-gtfs.mjs` / `scripts/qa-reports/expansion/keihan-build.json`）
  - 出典: 京阪公式「時刻表」 <https://www.keihan.co.jp/traffic/time-fare/time.html> の全列車PDF（本線・鴨東線・中之島線・交野線・宇治線）と駅別PDF（京津線・石山坂本線）。`robots.txt` は実質空（取得日 2026-12-24、標準時刻表改正 2026-08-24/22）
  - 収録: 6路線（京阪本線・鴨東線、中之島線、交野線、宇治線、京津線、石山坂本線）・86停留所・3,442便（平日1,846/土休日1,596）・42,663 stop_times
  - 方式: 本線系は全列車PDF（列＝列車、行＝駅の着/発/レ）をPyMuPDFで座標解析。大津線は駅別PDFを解析し、休日PDFのベクター数字・記号は学習済みビットマップテンプレートで復号（OCR不使用）。大津線は駅別発車時刻を行先クラス別に順序保存で対応付けて列車を再構成
  - 制約: 石清水八幡宮参道ケーブルは除外。京津線は御陵が京都市営地下鉄駅で京阪時刻表がないため京阪山科まで収録（御陵方面は京都市営地下鉄東西線と乗換）。中之島線の直通列車は天満橋で分割（天満橋の時刻一致を396/396確認）。快速特急の京橋〜七条（38.82km）等の大停車駅間スキップは公式パターンとして保持
- **阪急電鉄**（`scripts/kansai-rail/build-hankyu-gtfs.mjs` / `scripts/qa-reports/expansion/hankyu-build.json`）
  - 出典: 阪急公式 駅・時刻表 <https://www.hankyu.co.jp/station/>（`/station/html/*.html`、TX列車詳細 `/station/timetable.php`）。`robots.txt` は `/station/include/`・`/station/search/` のみDisallowで、時刻表ページは取得可（取得日 2026-12-24）
  - 収録: 9路線（神戸本線、宝塚本線、京都本線、千里線、嵐山線、今津線、甲陽線、伊丹線、箕面線）・88停留所・6,312便（平日3,375/土休日2,937）・59,714 stop_times
  - 方式: 駅ページ→方面・平日/休日の時刻表HTMLを取得し、発車リンクの `TX` 列車IDで全駅の発車を集約。TX列車詳細ページから実際の停車駅・時刻を取得して列車を再構成（TX対応率100%、未対応0）。直通列車は実際の停車順で収録し、阪急境界（天神橋筋六丁目、花隈、川西能勢口）で範囲外を切り捨て
  - 制約: 今津線の土曜のみダイヤページ18件は休日ダイヤを代用。0時台は24時台に変換。花隈（神戸高速線内の阪急駅）は収録、能勢電鉄・山陽電鉄などは未収録
- **京都市営地下鉄**（`scripts/kansai-rail/build-kyoto-subway-gtfs.mjs` / `scripts/qa-reports/expansion/kyoto-subway-build.json`）
  - 出典: 京都市交通局「京都市営地下鉄時刻表：ハイパー地下鉄ダイヤ」 <https://www2.city.kyoto.lg.jp/kotsu/tikadia/tikatime.htm>（`robots.txt` は制限なし、取得日 2026-12-24、令和8年3月14日改正以降）
  - 収録: 2路線（烏丸線、東西線）・32停留所・1,358便・20,092 stop_times。近鉄直通（竹田以遠）・京阪京津線直通（御陵以遠）は境界駅で区切り、他フィードとの乗換で表現
  - 補足: ODPTの京都市営地下鉄GTFS（2026年度チャレンジ期間限定）は開発者登録・APIキーが必要なため使用せず、公式HTML時刻表を解析
- **神戸市営地下鉄**（`scripts/kansai-rail/build-kobe-subway-gtfs.mjs` / `scripts/qa-reports/expansion/kobe-subway-build.json`）
  - 出典: 神戸市交通局「地下鉄 時刻表」 <https://kotsu.city.kobe.lg.jp/subway/timetable/>（`robots.txt` は制限なし、取得日 2026-12-24）
  - 収録: 2路線（西神・山手線・北神線、海岸線）・27停留所・1,037便・14,327 stop_times
  - 方式: 駅ページの方面別・平日/土休日HTML表と凡例（無印・●・▼・■等）から行先を解釈し、駅順に沿って列車を再構成。谷上〜新神戸の北神線を含む
- 未実装・保留:
  - 南海電気鉄道: 引き続き未収録。`kensaku.nankai.co.jp` のrobots.txtが `User-agent: ClaudeBot / Disallow: /` のためT5時刻表ページを自動取得しない。`www.nankai.co.jp/robots.txt` は一般パスを許可するが、公式駅ページはkensakuへのリンクのみで静的PDFはなく、GTFSデータリポジトリ・ODPT等にも南海の公開GTFSは確認できない。代替の合法経路なし
  - 阪神電気鉄道: 3.20で収録済み（公式駅別PDF202件・普通列車、3路線・53停留所・1,243便・19,520 stop_times）
  - JR西日本: 3.20で近畿8路線グループを収録済み（公式区間時刻表HTML・全列車、8路線・286停留所・8,317便・133,817 stop_times）
- 検証: 各フィードで時刻単調性・駅順・重複停車・未使用停留所・座標外れ値（最大でも北神線谷上〜新神戸6.5km、京阪快速特急の停車駅間38.8km等の実在パターン）を確認。新規5フィードを含む鉄道フィードの座標外れ検査は `validate.mjs` で通過
- 到達圏: 拡充後の関西統合GTFS（615鉄道駅）で29エントリを再計算し、到達駅数は518〜591（大阪樟蔭女子大学588、同志社大学553、龍谷大学553、大阪公立大学 中百舌鳥532、京都教育大学522等）。駅座標の誤解決や偽接続がないことは、代表駅の経路・駅間距離・元の各社公式駅順から確認済み

### 3.19 追加済み大学の未実装キャンパス追加（24キャンパス）

- 目的: すでに登録済みの大学について、カタログ（`data/universities.json`）にある未登録キャンパスを全地域で抽出し、公式1限確認できるものを追加
- 抽出: `node scripts/analyze-missing-campuses.mjs` → `scripts/qa-reports/expansion/missing-campuses-of-added-universities.json` / `.md`（追加済み224大学の未登録キャンパスを最寄り鉄道駅距離付きで出力、重複はエイリアスで除外）
- 追加24件（すべて既存大学）:
  - 早稲田大学 日本橋・喜久井町（08:50〜10:30、公式「大学暦・授業時間」2026年度）
  - 同志社大学 室町・今出川・新町・烏丸（09:00〜10:30、公式「在学生 授業時間等」）、同志社女子大学 今出川（09:00〜10:30、公式「在学生の方へ 授業時間」）
  - 大阪公立大学 I-siteなんば・森之宮・杉本・中百舌鳥（09:00〜10:30、公式「学事日程・授業関係 授業時間」）、龍谷大学 大宮・深草町家（09:15〜10:45、公式「在学生のみなさんへ 授業時間」）
  - 日本福祉大学 半田（09:30〜11:00、公式規程別表1、最寄りJR武豊線 亀崎1,075mのため中部圏GTFSで計算）、上智大学 目白聖母（09:00〜10:40、公式100分授業）、東京海洋大学 越中島（08:30〜10:15、公式2026年度注意事項）
  - 日本大学 三軒茶屋（09:00〜10:40）、津田沼（09:00〜10:40）、湘南（09:00〜10:30）、文理学部（09:00〜10:30）、板橋（09:00〜10:30）— 各学部公式資料
  - 東京大学 浅野（08:30〜10:15・工学系）、弥生（08:30〜10:15・農学部）、駒場I（原則90分 08:30〜10:00・教養学部前期課程）— 各部局公式資料
- 保留19キャンパス（1.5km圏内だが公式1限・単一時限を確定できない）: 国際医療福祉大学 成田、帝京大学 板橋・霞ヶ関、一橋大学 千代田・小平国際、日本栄養大学 駒込、新渡戸文化短期大学 中野臨検、東京大学 駒場リサーチ・柏II、愛知学院大学 末盛・楠元、日本工業大学 神田、近畿大学東京センター、亜細亜大学 日の出、東海大学 渋谷、東京国際大学 川越第2、日本赤十字看護大学 大宮、淑徳大学 千葉第二・東京
- 重複除外: 学習院大学（目白キャンパス）、慶應義塾大学（日吉キャンパス）、奈良女子大学（奈良県表記）
- 記録: `scripts/qa-reports/research/missing-campuses/README.md`。大学数は202大学のまま、エントリ数は300→324に増加
- 到達圏再計算（2026-12-25）: 関西GTFS変更により関西既存18エントリを再計算し、新規24エントリも新規計算（計42エントリ。新規内訳は関東12、関西11、中部1。関西29エントリ＝既存18＋新規11）
  - 関西29エントリ: 518〜591/615（既存18 522〜591、新規11 518〜586）
  - 関東193エントリ: 1,305〜1,874/2,033（Phase 10新規12は1,620〜1,807。早稲田日本橋1,770、喜久井町1,751、上智目白聖母1,807、東京海洋越中島1,733、日大三軒茶屋1,744、津田沼1,746、湘南1,620、文理1,750、板橋1,775、東大浅野1,728、弥生1,737、駒場I 1,715）
  - 中部・東海25エントリ: 全体55〜864（日本福祉大学 半田キャンパスは最寄りJR武豊線 亀崎（徒歩17分）で627/1,343、region は `chubu`）
  - `station-index.json` は3,539駅・388,877到達エントリ・324エントリ（202大学）


#### Phase 11追加（2026-12-25・36キャンパス）

- 関東17大学17キャンパス（公式1限確認）: 東京未来大学8:50〜10:30、東京福祉大学王子9:00〜10:30、作新学院大学9:00〜10:30、東洋学園大学9:00〜10:30、貞静学園短期大学9:00〜10:30、戸板女子短期大学9:00〜10:30、医療創生大学柏9:00〜10:30、共立女子短期大学9:00〜10:40、新島学園短期大学9:00〜10:30、東京医療保健大学五反田9:00〜10:30、千葉経済大学9:00〜10:30、聖徳大学短期大学部9:00〜10:30、東京富士大学9:00〜10:40、東京家政学院大学千代田三番町9:00〜10:40、高崎商科大学8:50〜10:30、城西国際大学9:05〜10:50、大妻女子大学短期大学部9:00〜10:30
- 保留19キャンパスのうち6キャンパスを公式再確認して追加: 一橋大学千代田8:45〜10:30、日本栄養大学駒込9:10〜10:40、東京大学駒場リサーチ8:30〜10:15、愛知学院大学末盛8:40〜10:10（region nagoya）、日本赤十字看護大学大宮9:00〜10:30、淑徳大学東京9:00〜10:30
- 関西5大学13キャンパス（公式全学時限を確認）: 大阪大学 箕面・豊中・吹田（8:50〜10:20）、神戸大学 楠・六甲台第1・六甲台第2・鶴甲第1（8:50〜10:20）、関西大学 千里山・高槻ミューズ・堺（9:00〜10:30）、佛教大学 二条（9:00〜10:30）、大谷大学（9:00〜10:30）、大阪公立大学 りんくう（9:00〜10:30）
- 引き続き保留13キャンパス: 日本工業大学神田（大学院MOTで曜日・コース別に1限が異なる）、国際医療福祉大学成田（医学部08:40〜09:40と他学部09:00〜10:30）、帝京大学霞ヶ関（研究・管理拠点で通常授業なし）・板橋（医学部必修M1限09:00〜10:00と共通教育1限09:00〜10:30）、近畿大学東京センター（就職支援拠点で通常授業なし）、新渡戸文化短期大学中野臨検（臨床検査学科の公式時限未確認）、愛知学院大学楠元（薬学部の公式時限未確認）、亜細亜大学日の出（スポーツ施設で1限なし）、一橋大学小平国際（大学院教育なし）、東海大学渋谷（試験場で通常授業なし）、東京国際大学川越第2（スポーツ施設・一部授業のみ）、東京大学柏II（研究施設で学部なし）、淑徳大学千葉第二（看護栄養学部固有の時限未確認）
- 関西の他候補は公式時限表を確認できず保留: 森ノ宮医療大学、京都先端科学大学、大阪経済大学、大阪工業大学 梅田、大阪医科薬科大学、神戸市外国語大学、京都工芸繊維大学、京都薬科大学、大阪音楽大学など（Web検索・公式ページで単一の1限開始終了を確定できず）

### 3.20 阪神電気鉄道・JR西日本（近畿）の鉄道GTFS追加

- **阪神電気鉄道**（`scripts/kansai-rail/fetch-hanshin.mjs`・`parse_hanshin_pdfs.py`・`build-hanshin-gtfs.mjs` / `scripts/qa-reports/expansion/hanshin-build.json`）
  - 出典: 阪神電車 公式駅ページ <https://www.hanshin.co.jp/station/> の標準発車時刻表PDF 202件（2025年2月22日改正、取得日 2026-12-25）。`robots.txt` は一般パスを制限せず、PDFのみ取得
  - 収録: 3路線（阪神本線・神戸高速線、阪神なんば線、阪神武庫川線）・53停留所・1,243便（平日663/土休日580）・19,520 stop_times
  - 方式: 各駅ページの方面・平日/土休日PDFリンクを収集し、PyMuPDFの文字色・座標から普通列車（黒字）の分・行先コード・時を抽出。凡例から行先略号（無印＝高速神戸等）を解決し、区間所要時間の中央値で列車を再構成。快速急行・直通特急・特急・急行・区間急行・準急等は未収録
  - 境界処理: 本線は神戸高速線の西元町〜高速長田まで収録（西代は阪神PDFなし・山陽側のため除外）。花隈・高速神戸の阪急方面は既存 `hankyu` フィードを使用。阪神なんば線の大阪難波駅は阪神PDFがなく近鉄T5のみのため、大阪難波発は桜川発車時刻と区間所要時間（1〜2分）から推定補完（平日77・土休日53便）。全駅・両方向・平日/土休日のトリップ被覆欠落0
- **JR西日本（近畿8路線グループ）**（`scripts/kansai-rail/fetch-jrwest.mjs`・`parse_jrwest_pages.py`・`build-jrwest-gtfs.mjs` / `scripts/qa-reports/expansion/jrwest-build.json`）
  - 出典: JRおでかけネット「区間時刻表」<https://timetable.jr-odekake.net/line-timetable/{id}>（`robots.txt: Allow: /`、取得日 2026-12-25。JRデータは株式会社交通新聞社発行「JR時刻表」に基づく）。平日2026-12-22・土休日2026-12-27の16ページ×2日付＝32 HTMLを保存
  - 収録: 8路線グループ・286停留所・8,317便（平日4,256/土休日4,061）・133,817 stop_times
    - 琵琶湖線・JR京都線・JR神戸線・山陽本線（米原〜姫路、1,666便）
    - 学研都市線・JR東西線・JR宝塚線・福知山線（木津・新大阪〜尼崎〜福知山、1,314便）
    - 阪和線・関西空港線（1,261便）、大和路線（685便）、奈良線（387便）、おおさか東線（290便）、嵯峨野線・山陰本線（京都〜鳥取、673便）、大阪環状線（内回り・外回り、2,041便）
  - 方式: 公式HTMLの「全列車×全駅」マトリクス（列車番号・種別・列車名・着/発行）を解析。**普通・快速・新快速・特急等の全列車**の停車駅・着発時刻をそのままトリップ化（`レ`通過・`||`対象外分岐・`・`対象外列車・`＝`同一駅着発同時刻/異駅終着を解釈、`┐`は始発扱い）。列車番号はページ内で保持
  - 制約: ページに他路線区間の途中駅が省略される直通列車（例: 特急こうのとり 大阪→福知山）は、そのページに現れる停車駅のみで収録（保守的）。湖西線・JRゆめ咲線・加古川線など近畿の他路線、山陽・南海・神戸電鉄などは未収録。座標はOSM/JR優先で解決し、同名別駅（柏原: 大和路線/福知山線、豊岡: 山陰本線等）は路線別に補正。最大駅間は大阪→福知山74.1km（直通特急の省略区間）で、それ以外の誤解決なし
- **南海電気鉄道**: 引き続き未収録。`kensaku.nankai.co.jp` のrobots.txtがClaudeBotを拒否するため公式T5ページは取得せず、`www.nankai.co.jp` には静的時刻表PDFがなく、オープンライセンスの代替GTFSも確認できない（2026-12-25再確認）
- **関西統合GTFS/OTP**: 再生成後に60フィード・6,219停留所・920鉄道駅・425路線・41,257便・590,708 stop_times。OTPグラフを再構築し、関西42エントリ（既存29＋新規13）を再計算。到達駅数は761〜858/920
- **追加キャンパス36件（Phase 11）**: 関東17大学17キャンパス＋保留解消6キャンパス＋関西5大学13キャンパス。詳細は3.19末尾・`scripts/qa-reports/research/missing-campuses/README.md`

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
- 地域設定は `scripts/regions.mjs` に集約。未保存の `region` は `kanto` 扱い。`region: 'nagoya'` は名古屋圏OTP（8081）、`region: 'kansai'` は関西圏OTP（8082）、`region: 'chubu'` は中部・東海圏OTP（8083）、`region: 'kyushu'` は九州・沖縄圏OTP（8084）、`region: 'tohoku'` は東北圏OTP（8085）、`region: 'shikoku'` は四国圏OTP（8086）を使用
- OTPサーバが起動していなければ自動で起動します（kanto=8080 / nagoya=8081 / kansai=8082 / chubu=8083 / kyushu=8084 / tohoku=8085 / shikoku=8086）
- ポート変更: `KANTO_OTP_PORT` / `NAGOYA_OTP_PORT` / `KANSAI_OTP_PORT` / `CHUBU_OTP_PORT` / `KYUSHU_OTP_PORT` / `TOHOKU_OTP_PORT` / `SHIKOKU_OTP_PORT`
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
# 近畿追加鉄道（キャッシュがあれば再取得を最小化）
node scripts/kansai-rail/build-osaka-metro-gtfs.mjs
node scripts/kansai-rail/build-keihan-gtfs.mjs
node scripts/kansai-rail/build-hankyu-gtfs.mjs
node scripts/kansai-rail/build-kyoto-subway-gtfs.mjs
node scripts/kansai-rail/build-kobe-subway-gtfs.mjs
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

### 6.9 東北圏GTFSの再生成

```bash
cd map-site
node scripts/fetch-tohoku-gtfs.mjs
node scripts/build-tohoku-combined-gtfs.mjs

mkdir -p transit/tohoku-otpdata
cp transit/gtfs/tohoku_all.zip transit/tohoku-otpdata/tohoku_all.gtfs.zip
cat > transit/tohoku-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/tohoku-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/tohoku-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=8 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

### 6.10 四国圏GTFSの再生成

```bash
cd map-site
node scripts/fetch-shikoku-gtfs.mjs
node scripts/build-shikoku-combined-gtfs.mjs

mkdir -p transit/shikoku-otpdata
cp transit/gtfs/shikoku_all.zip transit/shikoku-otpdata/shikoku_all.gtfs.zip
cat > transit/shikoku-otpdata/build-config.json <<'EOF'
{
  "transitServiceStart": "2026-12-01",
  "transitServiceEnd": "2027-12-31",
  "maxStopToShapeSnapDistance": 350,
  "osm": [
    {"source": "../osm/shikoku-latest.osm.pbf"}
  ]
}
EOF
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/shikoku-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=8 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

### 6.11 中部・東海圏の追加鉄道GTFSの再生成

```bash
cd map-site
node scripts/tokai-rail/build-shizutetsu.mjs
node scripts/tokai-rail/build-entetsu.mjs
node scripts/tokai-rail/build-tarumi.mjs
node scripts/tokai-rail/build-gakunan.mjs
node scripts/tokai-rail/build-yoro.mjs
node scripts/tokai-rail/build-nagaragawa.mjs
node scripts/tokai-rail/extract-kanto-tokai.mjs
node scripts/build-chubu-combined-gtfs.mjs

cp transit/gtfs/chubu_all.zip transit/chubu-otpdata/chubu_all.gtfs.zip
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/chubu-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=24 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

### 6.12 JR東海在来線GTFSの再生成

```bash
cd map-site
# PDFは transit/chubu/raw/tokai-rail/jr-central/pdfs/ にキャッシュ済み（CDX/公式静的PDF、robots許可）
python3 scripts/tokai-rail/parse_jr_pdf.py transit/chubu/raw/tokai-rail/jr-central/pdfs/*.pdf --out transit/chubu/raw/tokai-rail/jr-central/parsed-departures.json
node scripts/tokai-rail/build-jr-conventional.mjs
node scripts/build-chubu-combined-gtfs.mjs

cp transit/gtfs/chubu_all.zip transit/chubu-otpdata/chubu_all.gtfs.zip
transit/java/Contents/Home/bin/java -Xmx8g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/chubu-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=24 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm run validate
```

### 6.13 近畿圏 追加鉄道GTFSの再生成

```bash
cd map-site
# 各スクリプトは transit/kansai/raw/<operator>/ のキャッシュを再利用し、必要分のみ取得
node scripts/kansai-rail/build-osaka-metro-gtfs.mjs
node scripts/kansai-rail/build-keihan-gtfs.mjs   # PyMuPDFで公式PDFを解析（parse_keihan_pdfs.pyを呼び出し）
node scripts/kansai-rail/build-hankyu-gtfs.mjs
node scripts/kansai-rail/build-kyoto-subway-gtfs.mjs
node scripts/kansai-rail/build-kobe-subway-gtfs.mjs
node scripts/build-kansai-combined-gtfs.mjs
node scripts/analyze-missing-campuses.mjs        # 未実装キャンパス候補の再抽出（任意）

cp transit/gtfs/kansai_all.zip transit/kansai-otpdata/kansai_all.gtfs.zip
transit/java/Contents/Home/bin/java -Xmx6g -jar transit/otp/otp-2.10.0-shaded.jar --build --save transit/kansai-otpdata

DRY_RUN=1 npm run compute:reachability
OTP_CONCURRENCY=16 UNIVERSITY_CONCURRENCY=2 npm run compute:reachability
npm run build:data
npm test
npm run validate
```

- 大阪メトロ: 公式HTML（`kensaku.osakametro.co.jp`、robots 404）。路線ID 10/20/30/40/50/60/70/75/80/90 → 駅ページ → 時刻表ページ（`{sid}/{lineId}/{dir}`）を解析
- 京阪: 公式PDF（本線系は全列車マトリクス、大津線は駅別PDF）。`parse_keihan_pdfs.py` はベクター数字のテンプレート復号に対応（`keihan-otsu-symbols.json`）
- 阪急: 公式駅ページの時刻表HTMLとTX列車詳細ページ（`robots.txt` で許可された `/station/html/`・`/station/timetable.php` のみ使用）
- 京都市営地下鉄: 公式ハイパー地下鉄ダイヤHTML（`www2.city.kyoto.lg.jp`、`2026年3月14日`改正以降）
- 神戸市営地下鉄: 公式地下鉄時刻表HTML（`kotsu.city.kobe.lg.jp/subway/timetable/`）

## 7. 検証・QAレポート

- 大学カタログQA: `npm run qa:universities`（`scripts/qa-reports/`）。読み仮名は全1,016大学で欠落0・不正文字0を確認。2026-12-23に大学名の旧称・略称・誤記26件を公式名称へ修正し、旧称・重複レコード6件をキャンパス単位で統合（`data/university-name-overrides.json`）
- 自動検証: `npm run validate`（`scripts/validate.mjs`）。必須ファイル、大学カタログ・読み仮名、全360エントリ・route/station・station-index、地域設定、docs同期、`index.html` 版数、統合/名鉄/関西/中部/九州/東北/四国GTFSの構造（`calendar_dates`・時刻単調性・参照整合）を検証
- 単体テスト: `npm test`（`scripts/reachability-cache.test.mjs`）。キャッシュ指紋の安定性・GTFS/入力変更時の失効・再利用判定・並列リミッタを検証
- 近畿圏追加鉄道・未実装キャンパス追加のQA（2026-12-25）:
  - 大阪メトロ: 9路線・139停留所・7,058便・104,007 stop_times、時刻単調性違反0、境界範囲外発車は `skippedDeps` に記録（`osaka-metro-build.json`）
  - 京阪: 6路線・86停留所・3,442便・42,663 stop_times、minStopsBad/非単調/重複/未使用0、中之島線天満橋一致396/396（`keihan-build.json`）
  - 阪急: 9路線・88停留所・6,312便・59,714 stop_times、TX対応率100%（53,665/53,665一致）、非単調・順序違反0（`hankyu-build.json`）
  - 京都市営地下鉄: 2路線・32停留所・1,358便・20,092 stop_times、時刻単調性・駅順検証済み（`kyoto-subway-build.json`）
  - 神戸市営地下鉄: 2路線・27停留所・1,037便・14,327 stop_times、凡例解釈・時刻単調性検証済み（`kobe-subway-build.json`）
  - 未実装キャンパス: `missing-campuses-of-added-universities.json`（2026-12-25時点で追加済み大学の未登録キャンパス63件、うち1.5km圏内19件を保留）と `scripts/qa-reports/research/missing-campuses/README.md`
  - 関西統合GTFS・OTPグラフ再構築後に、関西既存18エントリを再計算し、新規24エントリを計算（計42エントリ。DRY_RUNで cache-miss 18 / new 24 を確認）。結果は関西518〜591/615、関東新規12 1,620〜1,807/2,033、中部半田627/1,343、`station-index.json` 3,539駅・388,877到達エントリ
- 全国拡張調査: `npm run survey:expansion`。GTFSデータリポジトリのフィード一覧と大学カタログを集計し、`scripts/qa-reports/expansion/` に保存（Phase 0の調査結果）
- CI/CD: `.github/workflows/ci-cd.yml`。Pull Request / main push で `npm test` → `npm run validate` → `npm run qa:universities` → `npm run build:site` を実行し、main push 時は検証成功後に `dist/` を GitHub Pages へデプロイ。初回はリポジトリの Settings → Pages → Build and deployment → Source を「GitHub Actions」に設定する
- 時限調査: `scripts/qa-reports/research/` 配下の JSON（第1弾・第2弾・名古屋圏・愛知県全大学 `aichi-all/batch-1〜9.json`）。愛知県の集計と保留理由は `scripts/qa-reports/aichi-all/RESEARCH-SUMMARY.md`
- 旧画面検証（名古屋圏16エントリ時点）: ヘッドレスChrome＋CDPでフィルタ件数（69校）、名古屋大学の駅取得・駅クリック経路表示、名城大学のキャンパス切替、愛知学院大学/愛知淑徳大学の「準備中」案内、愛知大学の2キャンパス、駅逆引き検索「名古屋」、都道府県フィルタ（愛知県）、1440/390/320pxの横溢れ、console error/404なしを確認済み
- Phase 1〜3＋愛知県追加調査（Wave 2）＋市町村バスGTFS追加・名鉄直通結合（Wave 3）更新後の検証（2026-12-23）:
  - 全245エントリ（151大学）の `routeFile` / `stationFile` 存在・JSON整合・`stationCount` 一致、`station-index.json`（2,872駅・282,274到達エントリ・245大学）の整合を確認。孤立した瀬戸キャンパスの旧ファイルなし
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
  - （Phase 10時点の記録）関西圏の大阪メトロ・JR西日本・阪急・阪神・南海等は未収録のため、到達駅数は収録ネットワーク内の値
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
- 東北圏・四国圏パイロット追加後の検証（2026-12-24）:
  - 東北圏統合GTFS: 61フィード・7,454停留所・鉄道駅44・621路線・7,584便・223,848 stop_times。候補63件のうち2件を理由付きで除外
  - 公式1限時刻を確認した7キャンパス（弘前学院大学、弘前医療福祉大学、同短期大学部、柴田学園大学、弘前大学 文京町・本町・学園町）を追加。到達駅数は21〜25/44。柴田学園大学短期大学部は公式1限時刻未確認で保留
  - 四国圏統合GTFS: 64フィード・6,540停留所・鉄道駅76・462路線・7,960便・274,139 stop_times。候補70件のうち6件を理由付きで除外
  - 公式1限時刻を確認した5キャンパス（高知大学 朝倉・岡豊・物部、高知県立大学 池・永国寺）を追加。到達駅数は67〜75/76。高知学園大学・短期大学は未確認、高知工科大学は1/76駅で除外
  - 東北OTPグラフ `transit/tohoku-otpdata`・四国OTPグラフ `transit/shikoku-otpdata` を構築。全197エントリ / 133大学に。`npm run validate` は35項目OK
- 関東圏大規模追加後の検証（2026-12-24）:
  - 既存公式出典の横展開で18キャンパス（関東15・関西3）を追加。東海大学伊勢原キャンパスは医学部の1限 9:00〜10:00、その他は既存の全学共通時刻を適用
  - 新規に公式1限を確認した18大学30キャンパスを追加。新規分の到達駅数は1,305〜1,871/2,033
  - 全245エントリ / 151大学（関東142・76大学、関西18・15大学）に。`station-index.json` は2,872駅・282,274到達エントリ。`npm run validate` は35項目OK
- 中部・東海圏 追加鉄道ネットワーク拡張・代替源探索後の検証（2026-12-24）:
  - 追加鉄道7フィード（静鉄507便・遠鉄166便・樽見108便・岳南132便・養老155便・長良川86便・TokyoGTFS一部3,178便）を統合し、中部・東海圏統合GTFSは143フィード・18,295停留所・鉄道駅986・1,505路線・78,594便・1,491,892 stop_timesに
  - TokyoGTFSサブセットにJR伊東線を追加（9路線・133停留所）。Chubu OTPグラフを再構築し、既存8＋新規16の計24エントリを再計算
  - `station-index.json` は3,023駅・285,730到達エントリ・261エントリ（167大学）。`npm run validate` は35項目OK
  - 新規16キャンパスの到達は15〜735（候補駅数822〜986、山梨3は60〜61/822〜845）、既存8キャンパスの再計算後は443〜714/986。他地域のキャッシュは再利用
  - JR東海公式サイトはrobots.txt拒否のため未使用。代替源（GTFSデータリポジトリ624フィード、ODPT/CKAN、GitHub、Mobility Database/Transitland、静岡県オープンデータ、BODIK、JR東海別ドメイン・サイトマップ）を探索したが、JR東海・新幹線の合法な代替源なし（`jr-central-source-assessment.md`）。その後、robots許可の静的PDFから在来線13路線の普通列車を収録（3.17）
  - 天竜浜名湖鉄道（画像PDF・OCR精度不足）・大井川鐵道（一部不通・日付依存）は保留
- JR東海在来線GTFS追加後の検証（2026-12-24）:
  - JR東海公式静止PDF624件を解析し、在来線13路線・417駅・3,385便・48,567 stop_times（普通・ワンマン列車）を生成。全駅・両方向・平日/土休日のトリップ被覆欠落0
  - Chubu統合GTFSへ組み込み、144フィード・18,630停留所・鉄道駅1,346・1,518路線・81,979便・1,540,459 stop_timesに拡張。OTPグラフを再構築
  - 座標誤解決修正（2026-12-24）: JR東海在来線4駅（原・柚木・六軒・富田）と遠州鉄道3駅（遠州小林・遠州芝本・遠州岩水寺）の座標を修正。`chubu_all` の誤クラスタ（原・柚木・六軒の偽乗換）が解消し、18,627→18,630停留所・鉄道駅1,343→1,346に。OTPグラフ再構築後に中部24エントリを再計算し、静岡系（585→73〜90等）を含む値を確定
  - Chubu24エントリ再計算: 既存8 521〜787（候補駅数1,334〜1,343）、新規16 55〜844（候補駅数1,163〜1,343）（山梨3 76〜82（候補駅数1,163〜1,190））、中部24全体 55〜844（候補駅数1,163〜1,343）
  - `station-index.json` は3,183駅・287,194到達エントリ・261エントリ（167大学）。`npm run validate` は36項目OK（鉄道フィード座標外れ検査を追加）
- 関東第2バッチ・JR東海在来線快速追加後の検証（2026-12-25）:
  - 関東39キャンパス追加（公式確認済み14＋新規25大学25キャンパス）で全300エントリ / 202大学（関東181・111大学、名古屋59・41大学、関西18・15大学、中部24・24大学、九州・沖縄6・5大学、東北7・5大学、四国5・2大学）。新規39キャンパスの到達駅数は1,576〜1,871/2,033
  - JR東海在来線に中央線 快速93便・区間快速72便、関西線 快速32便・区間快速15便を追加（公式PDFの駅別発車記録から停車駅を再構成、計212便・3,152 stop_times）。JR在来線GTFSは476停留所（延べ）・3,597便・51,719 stop_times、普通系のトリップ被覆欠落0
  - Chubu統合GTFS: 144フィード・18,630停留所・鉄道駅1,346・1,522路線・82,191便・1,543,611 stop_times、OTPグラフ再構築後に中部24エントリ再計算（既存8 521〜796（候補駅数1,334〜1,343）、新規16 55〜864（候補駅数1,163〜1,343）（山梨3は76〜82（1,163〜1,190））、全体 55〜864（1,163〜1,343））
  - `station-index.json` は3,201駅・355,596到達エントリ・300エントリ（202大学）。`npm test` 8件OK、`npm run validate` 36項目OK
  - 関東第2バッチ保留: デジタルハリウッド大学・武蔵野音楽大学・東京慈恵会医科大学・日本歯科大学・麻布大学・聖路加国際大学（公式1限時刻未確認）、東京薬科大学（学科・年次で時限割が異なる）、北里大学 白金（医学部以外の時限未確認）、学習院女子大学（2026年4月に学習院大学へ統合）
- 阪神・JR西日本・追加36キャンパス後の検証（2026-12-25）:
  - 阪神3路線（1,243便・19,520 stop_times）、JR西日本近畿8路線グループ（8,317便・133,817 stop_times）を追加。関西統合GTFSは60フィード・6,219停留所・920鉄道駅・425路線・41,257便・590,708 stop_times
  - 追加36キャンパスで全360エントリ / 224大学（関東215/128、名古屋60/41、関西42/20、中部25/25、九州・沖縄6/5、東北7/5、四国5/2）
  - 到達圏再計算（57エントリ＋追加8エントリ）: 関西42 761〜858/920、関東215 1,305〜1,874/2,033（Phase 11新規22 1,347〜1,854/2,033）、名古屋60 372〜514/714
  - `station-index.json` は3,835駅・445,327到達エントリ・360エントリ（224大学）
  - `npm run validate` 36項目OK、`npm test` 8件OK
