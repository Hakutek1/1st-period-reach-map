# 地域別GTFS拡張テンプレート

全国カバレッジ拡張（Phase 1以降）で地域を追加する際の共通ルールとテンプレートです。
関西圏（Phase 1）の実例は `scripts/expansion/feeds.kansai.mjs`、`scripts/fetch-kansai-gtfs.mjs`、`scripts/build-kansai-combined-gtfs.mjs` を、中部・東海圏（Phase 2）は `feeds.chubu.mjs` / `fetch-chubu-gtfs.mjs` / `build-chubu-combined-gtfs.mjs` を、九州・沖縄圏（Phase 3）は `feeds.kyushu.mjs` / `fetch-kyushu-gtfs.mjs` / `build-kyushu-combined-gtfs.mjs` を参照してください。 東北圏（Phase 4）は `feeds.tohoku.mjs` / `fetch-tohoku-gtfs.mjs` / `build-tohoku-combined-gtfs.mjs` を、四国圏（Phase 4）は `feeds.shikoku.mjs` / `fetch-shikoku-gtfs.mjs` / `build-shikoku-combined-gtfs.mjs` を参照してください。

## 1. 地域設定

計算対象の地域は `scripts/regions.mjs` の `REGIONS` に追加します。

```js
kansai: {
  id: 'kansai',
  label: '関西圏',
  status: 'planned',
  prefectures: ['滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
  gtfsZips: [path.join(ROOT, 'transit/gtfs/kansai_all.zip')],
  otpDir: path.join(ROOT, 'transit/kansai-otpdata'),
  port: envPort('KANSAI_OTP_PORT', 8082),
  heap: '5g',
  railStopsFile: path.join(ROOT, 'transit/gtfs/kansai_all.rail-stops.json'),
  description: '関西圏（...）',
  sources: [],
}
```

- `station-times.mjs` で地域を指定する場合は `region: 'kansai'` のように `REGIONS` のキーを使う
- 既存の `kanto` / `nagoya` はパス・ポート・キャッシュ指紋を変更しない
- `gtfsZips` は統合GTFSのZIP、`railStopsFile` は起点に使う鉄道駅ID一覧のサイドカー

## 2. フィード定義ファイル

地域ごとに `scripts/expansion/feeds.<region>.mjs` を作成します。形式は `scripts/aichi-bus/feeds.mjs` を踏襲します。

```js
export const FEEDS = [
  {
    name: 'feed_key',
    kind: 'gtfs-data', // 'gtfs-data' | 'bodik' | 'odpt' | 'busvision' | 'manual'
    org: 'organization_id',
    feedId: 'feed_id',
    title: 'フィード名',
    operator: '運行会社・自治体',
    license: 'CC BY 4.0',
    sourcePage: 'https://...',
  },
];

export const CANDIDATES = [];
export const SKIPPED = [
  {
    name: 'feed_key',
    title: 'フィード名',
    reason: '採用しない理由（ライセンス不明・対象日をカバーしない等）',
  },
];
```

採用条件:
- `CC BY 4.0` / `CC BY 2.1 JP` / `CC0 1.0` などのオープンライセンスを優先
- `QUERY_DATE` をサービス期間に含むこと
- ライセンス不明・利用条件未確認のフィードは `SKIPPED` に理由を記録して保留
- ODPTは `odpt-candidates.json` で条件確認状況を管理し、承認前に取得・統合しない

## 3. 統合GTFSビルダーの要件

地域用の統合スクリプト（例: `scripts/build-kansai-combined-gtfs.mjs`）は `scripts/build-nagoya-combined-gtfs.mjs` を参考にします。

- 各フィードの `stop_id` / `route_id` / `trip_id` / `service_id` を `feed名__元ID` で名前空間化する
- `calendar.txt` と `calendar_dates.txt` を両方取り込む
- 元フィード合計と統合後の件数（stops / routes / trips / stop_times）が一致することを検証する
- 鉄道駅だけを抽出した `<region>_all.rail-stops.json` を出力する
- フィードごとに `SOURCE.json` / `ATTRIBUTION.txt`（取得元URL・ライセンス・取得日・ハッシュ）を残す
- 生成先は `transit/gtfs/<region>_all.zip` と展開ディレクトリ `transit/gtfs/<region>_all/`

## 4. ODPT候補の管理

- 登録・利用条件の確認状況は `scripts/expansion/odpt-candidates.json` に記録する
- URL・データセット名・ライセンス・ステータス・確認メモのみを保存する
- APIキーやトークンなどの認証情報はリポジトリに保存しない
- 採用判断は「利用条件確認済み」かつ「対象地域のカバレッジ向上に必要」な場合に限定する

## 5. 地域追加チェックリスト

1. `scripts/expansion/feeds.<region>.mjs` に採用・保留フィードを定義
2. フィードを取得・検証し、`SOURCE.json` を保存
3. 統合GTFSと鉄道駅サイドカーを生成
4. `scripts/regions.mjs` の対象地域を `active` に更新
5. OSM抽出と統合GTFSでOTPグラフを構築
6. 公式資料で1限時刻を確認できたキャンパスだけを `station-times.mjs` に追加
7. `DRY_RUN=1 npm run compute:reachability` → `npm run compute:reachability` → `npm run build:data`
8. `npm run validate`・`npm test`・`npm run build:site` を実行
9. `docs/data-sources.md` と `docs/national-expansion-plan.md` にライセンス・対象ネットワーク・制約を追記
