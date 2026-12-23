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
