# 愛知県バスGTFS（大学キャンパス救済）

`scripts/fetch-aichi-bus-gtfs.mjs` は、`scripts/qa-reports/aichi-all/research-targets.json` の
`uncoveredUniversities`（最寄り停留所まで 1.5km 超の 12 大学キャンパス）を救済するための
**無料・ログイン不要・オープンライセンス（CC BY 4.0 / CC BY 2.1 JP / CC0 1.0）** のバス GTFS を取得・検証・展開する。

## 使い方

```bash
node scripts/fetch-aichi-bus-gtfs.mjs
# 検証対象日を変える場合
QUERY_DATE=2026-12-18 node scripts/fetch-aichi-bus-gtfs.mjs
```

## 処理内容

1. `scripts/aichi-bus/feeds.mjs` の `FEEDS`（採用）と `CANDIDATES`（検証して不採用を記録）を順に処理。
2. 取得元ごとにメタデータを解決（gtfs-data.jp 公開 API / BODIK CKAN API / 豊鉄Bus-Vision 直リンク）。
3. ライセンスがオープンでなければスキップ（`OPEN_LICENSE_RE`）。
4. ZIP を `transit/nagoya/raw/aichi-bus/<name>/source.zip` に保存し、`unzip` で `transit/gtfs/<name>/` に展開。
5. 必須ファイル（stops/routes/trips/stop_times/calendar）と行数（stops>=20, routes>=2, trips>=10, stop_times>=100）を検証。
6. `calendar.txt` + `calendar_dates.txt` から `QUERY_DATE`（既定 2026-12-18・金曜）に運行する service_id と trip を算出し、
   **クエリ日のカレンダー包含**を必須とする（非包含はスキップ）。
7. クエリ日に実際に停車する停留所からキャンパスへの最短距離（大円距離）を算出し、1.5km 以内の対象が無ければスキップ。
8. 採用フィードは `transit/gtfs/<name>.zip` と `transit/gtfs/<name>/` に書き出し、
   `ATTRIBUTION.txt`・`SOURCE.json`（展開先にも raw にも）を保存。
9. 結果を `scripts/qa-reports/aichi-bus/REPORT.json` に記録（追加フィード・URL・ライセンス・停留所数・
   キャンパス別の最近傍バス停と距離・スキップ理由）。

## 出力例（2026-12-18 時点）

- 追加フィード: 10（gtfs-data.jp 8・BODIK 1・豊鉄Bus-Vision 1）
- カバーできた対象キャンパス: 12 中 11（未カバーは一宮研伸大学のみ／一宮市のオープンGTFSが存在しない）
- スキップ: 日進市くるりんばす（現行版が 2026-12-20 開始でクエリ日非包含）、豊橋市（1.5km 以内に停留所なし）、
  一宮市 i-バス・名鉄バス（オープンGTFS未公開・ライセンス不明）

詳細は `scripts/qa-reports/aichi-bus/REPORT.json` を参照。
