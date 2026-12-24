# JR東海 時刻表データ入手評価（2026-12-18）

## 結論

現時点で、利用条件・robots.txt を遵守して JR東海の愛知県内路線の時刻表を GTFS 化できる合法かつ現実的な公開データ源は確認できませんでした。**JR東海は今回の Phase 2 では未収録**とし、入手可能になった時点で追加できるよう統合GTFS・OTP・計算パイプライン側は汎用化しておきます。

## 調査内容

### 1. JR東海公式サイト

- `https://railway.jr-central.co.jp/robots.txt`（2026-12-18 確認）:
  - `Disallow: /time-schedule/search/ResultControl*`
  - `Disallow: /cgi-bin/timetable/tokainr.cgi`
  - `Disallow: /cgi-bin/timetable/tokainr_t.cgi`
- 駅時刻表検索の実データ取得先は `ResultControl` および `tokainr*.cgi` であり、robots.txt で明示的に拒否されているためアクセスしていません。
- 公式サイト上に、愛知県内全路線の時刻表を一括取得できる静的な CSV/JSON/GTFS/PDF は確認できませんでした（トップページの sitemap も確認）。

### 2. オープンデータ

- GTFSデータリポジトリ（`https://gtfs-data.jp/`）: 登録データはバス・コミュニティバス中心で、JR東海の鉄道GTFSは確認できませんでした。
- 公共交通オープンデータセンター（ODPT）: JR東海の鉄道時刻表GTFSは提供されていません。
- 東海地方の鉄道GTFS一覧（`https://www.gtfs.site/chubu/tokai_rail`）でも JR東海は掲載されていません。
- 国土数値情報等にも鉄道の駅別発着時刻データはありません。

### 3. 登録制・有償API

- ジョルダン「公共交通データHUBシステム」（`https://www.ptd-hs.jp/`）は GTFS 配信サービスだが、利用登録と規約同意が必要で、主な対象はバス事業者向け。鉄道（JR東海全線）の提供は確認できず、アカウント発行には申請・審査が必要です。
- 駅すぱあと・NAVITIME・交通新聞社の時刻表データは法人向け有償提供で、購入・契約は行わない方針としています。

## 対応方針

1. `docs/data-sources.md` と画面の method-note に「JR東海は公式サイトの robots.txt 制約および公開GTFS不在のため未収録」と明記する。
2. 将来、合法なデータ源（例：JR東海公式のオープンデータ化、利用可能なライセンスのGTFS）が得られた場合は、`transit/gtfs/jr_central/` を追加し、`build-nagoya-combined-gtfs.mjs` のフィード一覧に加えて再構築する。
3. ユーザーが有償APIの契約や登録制APIの利用を希望する場合は、別途アカウント・キーの提供を受けてから対応する（今回の実装では契約しない）。

## 2026-12-24 再確認

- `robots.txt` の拒否（`/time-schedule/search/ResultControl*`、`/cgi-bin/timetable/tokainr.cgi`）は継続しているため、JR東海公式サイトの時刻表データは取得・収録していません。
- 東海道新幹線も同サイトの時刻表CGIが情報源となるため、本バッチでは収録を見送りました（公開GTFS・ODPT等の合法な代替源を確認した時点で追加）。
- 中部・東海圏GTFSには、既存のTokyoGTFS（GPL-3.0-or-later）に含まれるJR東海 東海道線（熱海〜沼津）・御殿場線、およびJR東日本 中央本線・中央線快速の範囲だけをオープンライセンス経由で取り込みました。JR東海在来線の熱海以西（静岡・浜松・名古屋方面）や中央本線の名古屋側、高山本線などは引き続き未収録です。

## 2026-12-24 代替データ源の探索結果（JR東海・新幹線）

JR東海公式サイトのrobots.txt拒否以外の取得経路を以下のとおり探索しました。**JR東海（在来線・東海道新幹線）の時刻表を収録できる合法な代替データ源は確認できませんでした。**

- GTFSデータリポジトリ（`https://api.gtfs-data.jp/v2/feeds`、全624フィード）: JR東海・東海道新幹線・静岡/岐阜の鉄道事業者（静鉄・遠鉄・岳南・天浜・養老・長良川・樽見・大井川）のフィードなし。鉄道系は明知鉄道・伊勢鉄道・弘南鉄道・山形鉄道・熊本電鉄・とさでん等のみ
- 公共交通オープンデータセンター（ODPT）: `ckan.odpt.org` の検索で「東海」は東海汽船のみ、鉄道はJR東日本（東京エリア）等で、JR東海のデータなし。APIはconsumerKey必須
- GitHubリポジトリ検索（JR東海GTFS・Tokaido Shinkansen timetable・Japan railway GTFS等）: 該当するオープンライセンスの時刻表データなし（`shizukutanaka/Rails` は汎用時刻表アプリで公式データを同梱しない）
- Mobility Database / Transitland: 公開APIから日本の鉄道フィードを取得できず
- 静岡県オープンデータ（`opendata.pref.shizuoka.jp`）・BODIK: 鉄道は統計・駅一覧等のみで、鉄道時刻表GTFS・JR東海データなし
- JR東海の別ドメイン・サイトマップ: `line-shinkansen.jr-central.co.jp` は「LINEからEX」予約サイトのみで時刻表なし。`jr-central.co.jp` にも静的時刻表なし。`/jikoku/` は時刻表アプリ・アクセス検索・各駅時刻表への案内のみ
- JR東海公式の静的PDF（`/time-schedule/srch/_pdf/data/...`）はrobots.txtのDisallow対象外で存在するが、内容は**駅別の発車時刻表**であり列車ごとの全停車駅時刻ではない。またPDF URL一覧はrobots.txtで拒否されたResultControl経由でしか得られない。東海道新幹線の時刻表はCGI（tokainr.cgi）のみでPDFなし
- 結論: 東海道新幹線は取得経路なし。JR東海在来線は公式PDFの駅時刻表を将来的に解析する余地を残すが、13路線・全駅の列車再構成は別途大規模作業が必要で、今回バッチでは収録しない
- 追加できた周辺私鉄（別作業）: 岳南電車（公式HTML時刻表）・養老鉄道（公式PDF）・長良川鉄道（公式PDF）をGTFS化。天竜浜名湖鉄道は画像PDFのみでOCR精度が不十分、大井川鐵道は一部不通・日付依存の運行計画と複雑なHTML時刻表のため保留

## 2026-12-24 続報（在来線の公式静的PDFによる収録）

- JR東海公式サイトのrobots.txtで拒否されていない静的PDF（`/time-schedule/srch/_pdf/data/202603/`）について、Internet Archive CDXで全13路線・416駅分のURLパターンを確認し、624件のPDFを取得しました。
- 駅別の発車時刻表PDFをPyMuPDFの座標情報で解析し、**普通・ワンマン（全駅停車）列車**を路線順に再構成して `transit/gtfs/jr_central_conventional.zip` を生成しました（12路線＋美濃赤坂線、417停留所、3,385便、48,567 stop_times、2026年3月14日改正）。
- 快速・新快速・区間快速・特別快速・特急・ホームライナー等は今回再構成せず未収録です。東海道新幹線は依然として取得経路がなく未収録です（CGIのみでrobots拒否、公開GTFS・ODPT等の代替源なし）。
- 詳細は `docs/data-sources.md` 3.17 を参照。
