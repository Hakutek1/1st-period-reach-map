/**
 * 愛知県「最寄り停留所まで1.5km超で準備中」大学キャンパス救済のためのバスGTFS定義。
 *
 * すべて無料・ログイン不要・オープンライセンス（CC BY 4.0 / CC0 1.0）のみ。
 * 依存元:
 *   - GTFSデータリポジトリ https://gtfs-data.jp/ (公開API https://api.gtfs-data.jp/v2)
 *   - BODIK https://data.bodik.jp/ (CKAN API)
 *   - 豊鉄Bus-Vision https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html
 */

/** @typedef {{name:string,kind:'gtfs-data'|'bodik'|'busvision'}} FeedBase */

/** 取得・検証して追加するフィード（対象キャンパスの1つ以上を 1.5km 以内でカバーするもの）。 */
export const FEEDS = [
  // ---- GTFSデータリポジトリ（愛知県内フィード・CC BY 4.0 / CC0 1.0）----
  {
    name: 'nagakute_nbus',
    kind: 'gtfs-data',
    org: 'nagakutecity',
    feedId: 'communitybus',
    title: '長久手市N-バス',
    operator: '長久手市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'kariya_karimaru',
    kind: 'gtfs-data',
    org: 'kariyacity',
    feedId: 'communitybus',
    title: '刈谷市コミュニティバス「かりまる」',
    operator: '刈谷市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'aoi_kotsu',
    kind: 'gtfs-data',
    org: 'aoi-komaki',
    feedId: 'aoikotsu',
    title: 'あおい交通',
    operator: 'あおい交通',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'miyoshi_sansanbus',
    kind: 'gtfs-data',
    org: 'aichi-miyoshicity',
    feedId: 'sansanbus',
    title: 'みよし市さんさんバス',
    operator: 'みよし市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'kasugai_citybus',
    kind: 'gtfs-data',
    org: 'kasugaicity',
    feedId: 'kasugaicitybus',
    title: 'かすがいシティバス',
    operator: '春日井市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'seto_citybus',
    kind: 'gtfs-data',
    org: 'setocity',
    feedId: 'setocitybus',
    title: '瀬戸市コミュニティバス',
    operator: '瀬戸市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'owariasahi_asapy',
    kind: 'gtfs-data',
    org: 'owariasahicity',
    feedId: 'communitybus',
    title: '尾張旭市あさぴー号',
    operator: '尾張旭市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  {
    name: 'toyota_chiikibus',
    kind: 'gtfs-data',
    org: 'toyotacity',
    feedId: 'chiikibus',
    title: '豊田市 地域バス',
    operator: '豊田市',
    datasetPage: 'https://gtfs-data.jp/',
  },
  // ---- BODIK（愛知県岡崎市・CC BY 4.0）----
  {
    name: 'okazaki_bus',
    kind: 'bodik',
    datasetId: '232025_gtfs',
    title: '岡崎市 標準的なバス情報フォーマット（GTFS-JP）',
    operator: '岡崎市',
    datasetPage: 'https://data.bodik.jp/dataset/232025_gtfs',
  },
  // ---- 豊鉄Bus-Vision（豊鉄バス・CC BY 4.0）----
  {
    name: 'toyotetsu_bus',
    kind: 'busvision',
    feedUrl: 'https://loc.bus-vision.jp/gtfs/toyotetsu/gtfsFeed',
    sourcePage: 'https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html',
    license: 'CC BY 4.0 (Creative Commons Attribution 4.0 International)',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/deed.ja',
    title: '豊鉄バス',
    operator: '豊鉄バス（豊橋鉄道）',
    providerUrl: 'https://www.toyotetsu.jp/',
    datasetPage: 'https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html',
  },
];

/**
 * 取得・検証は行うが「採用しない」ことが確定している候補。
 * スクリプトが実際に取得して検証し、機械的なスキップ理由を REPORT.json に記録する。
 */
export const CANDIDATES = [
  {
    name: 'nisshin_kururinbus',
    kind: 'gtfs-data',
    org: 'nisshincity',
    feedId: 'communitybus',
    title: 'くるりんばす（日進市巡回バス）',
    operator: '日進市',
    datasetPage: 'https://gtfs-data.jp/',
    note:
      'queryDate 2026-12-18 をカバーするカレンダーが公開版に存在しない（gtfs-data.jp 現行版は 2026-12-20〜2028-01-10、' +
      'BODIK 版 nisshin_gtfs_20250318.zip は 2025-03-18〜2025-09-30）。過去版は rid=prev* / files 一覧が 404 で取得不可（max_prev=37 だが非公開）。' +
      '名古屋商科大学キャンパスは長久手市N-バス（三ケ峯ニュータウン 1.04km）で代替カバー済み。',
    evidence: [
      'GET /v2/organizations/nisshincity/feeds/communitybus/files → gtfs_files は rid=current の1件のみ（from_date 2026-12-20）',
      'GET .../files/feed.zip?rid=prev / previous / past / prev0 / 1 → 404',
      'BODIK 232301_p_7787_7787 → nisshin_gtfs_20250318.zip（20250318-20250930）',
    ],
  },
  {
    name: 'toyohashi_city',
    kind: 'busvision',
    feedUrl: 'https://loc.bus-vision.jp/gtfs_v2/toyohashishi/gtfsFeed',
    sourcePage: 'https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html',
    license: 'CC BY 4.0 (Creative Commons Attribution 4.0 International)',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/deed.ja',
    title: '豊橋市バス（豊橋市 標準的なバス情報フォーマット）',
    operator: '豊橋市',
    datasetPage: 'https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html',
    note:
      '取得・展開は成功しカレンダーも queryDate を包含するが、対象12キャンパスのいずれからも 1.5km以内に停留所がない' +
      '（最寄りは豊橋技術科学大学 3.63km @ ヤマナカ二川店）。豊橋技術科学大学は豊鉄バス（竜ケ丘 0.34km）でカバー済みのため追加せず。',
    evidence: ['stops=143 routes=4 trips=52 stop_times=996', '最寄り: 豊橋技術科学大学 3625m'],
  },
];

/**
 * 取得自体ができない／オープンライセンスを確認できないため、スクリプトでは扱わない候補。
 */
export const SKIPPED = [
  {
    name: 'ichinomiya_ibus',
    title: '一宮市 i-バス（一宮市コミュニティバス）等',
    operator: '一宮市',
    url: '',
    sourcePage: 'https://gtfs-data.jp/ / https://data.bodik.jp/',
    license: '不明（オープンGTFSの公開を確認できず）',
    reason:
      '一宮市のオープンライセンスGTFSは存在を確認できず、一宮研伸大学（一宮市・既存最寄り鉄道 今伊勢 1.96km）は未カバーのまま。' +
      'gtfs-data.jp 全624フィード（愛知県32件）に一宮市なし、BODIK organization:232033 は 0 datasets、' +
      'Bus-Vision の ichinomiya パスは 404。名鉄バスもオープンGTFS未公開。',
    evidence: [
      'GET api.gtfs-data.jp/v2/feeds (624件) / ?pref=23 (32件) → 一宮市なし',
      'CKAN package_search fq=organization:232033 → count 0',
      'loc.bus-vision.jp/gtfs/ichinomiya/gtfsFeed → 404',
    ],
  },
  {
    name: 'meitetsu_bus',
    title: '名鉄バス（名古屋鉄道）',
    operator: '名鉄バス',
    url: '',
    sourcePage: 'https://gtfs-data.jp/',
    license: '不明（オープンGTFSの公開を確認できず）',
    reason:
      '名鉄バスのオープンライセンスGTFSは gtfs-data.jp・BODIK・豊鉄Bus-Vision のいずれにも見当たらず未採用' +
      '（一宮研伸大学は本来名鉄バス圏だがライセンス不明のためスキップ）。',
    evidence: ['gtfs-data.jp 全件検索で 名鉄 ヒットは 名鉄海上観光船（高速船）と名鉄東部交通バス（西尾市）のみ'],
  },
];

/** オープンライセンスの許容パターン（ライセンス不明はスキップ）。末尾の括弧書きは許容する。 */
export const OPEN_LICENSE_RE = /^(CC BY 4\.0|CC BY 2\.1 JP|CC0 1\.0|CC-BY-4\.0)(\b|\s|\()/i;
