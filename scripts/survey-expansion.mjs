import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {OPEN_LICENSE_RE} from './aichi-bus/feeds.mjs';
import {REGIONS} from './regions.mjs';
import {QUERY_DATE} from './station-times.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'qa-reports', 'expansion');
const API_URL = 'https://api.gtfs-data.jp/v2/feeds';
const USER_AGENT = 'map-site-expansion-survey/1.0';

const PREFECTURES = {
  1: '北海道',
  2: '青森県',
  3: '岩手県',
  4: '宮城県',
  5: '秋田県',
  6: '山形県',
  7: '福島県',
  8: '茨城県',
  9: '栃木県',
  10: '群馬県',
  11: '埼玉県',
  12: '千葉県',
  13: '東京都',
  14: '神奈川県',
  15: '新潟県',
  16: '富山県',
  17: '石川県',
  18: '福井県',
  19: '山梨県',
  20: '長野県',
  21: '岐阜県',
  22: '静岡県',
  23: '愛知県',
  24: '三重県',
  25: '滋賀県',
  26: '京都府',
  27: '大阪府',
  28: '兵庫県',
  29: '奈良県',
  30: '和歌山県',
  31: '鳥取県',
  32: '島根県',
  33: '岡山県',
  34: '広島県',
  35: '山口県',
  36: '徳島県',
  37: '香川県',
  38: '愛媛県',
  39: '高知県',
  40: '福岡県',
  41: '佐賀県',
  42: '長崎県',
  43: '熊本県',
  44: '大分県',
  45: '宮崎県',
  46: '鹿児島県',
  47: '沖縄県',
};

const MACRO_REGIONS = {
  hokkaido: {label: '北海道', prefectures: ['北海道']},
  tohoku: {
    label: '東北',
    prefectures: ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'],
  },
  kanto: {
    label: '関東',
    prefectures: ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県'],
  },
  chubu: {
    label: '中部',
    prefectures: [
      '新潟県',
      '富山県',
      '石川県',
      '福井県',
      '山梨県',
      '長野県',
      '岐阜県',
      '静岡県',
      '愛知県',
      '三重県',
    ],
  },
  kansai: {
    label: '近畿',
    prefectures: ['滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
  },
  chugoku: {label: '中国', prefectures: ['鳥取県', '島根県', '岡山県', '広島県', '山口県']},
  shikoku: {label: '四国', prefectures: ['徳島県', '香川県', '愛媛県', '高知県']},
  kyushu: {
    label: '九州・沖縄',
    prefectures: [
      '福岡県',
      '佐賀県',
      '長崎県',
      '熊本県',
      '大分県',
      '宮崎県',
      '鹿児島県',
      '沖縄県',
    ],
  },
};

const PREFECTURE_OF = new Map(
  Object.entries(PREFECTURES).map(([id, name]) => [name, Number(id)]),
);

function compare(a, b) {
  return String(a).localeCompare(String(b), 'ja');
}

function classifyLicense(license) {
  const value = String(license ?? '').trim();
  if (!value) return 'unknown';
  if (OPEN_LICENSE_RE.test(value)) return 'open';
  if (/^CC[- ]?BY\b/i.test(value) || /^CC0\b/i.test(value)) return 'review';
  return 'conditional';
}

async function fetchFeeds() {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(API_URL, {
        headers: {'User-Agent': USER_AGENT, Accept: 'application/json'},
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${API_URL}`);
      const json = await res.json();
      if (!Array.isArray(json.body)) throw new Error('unexpected GTFS Data Repository response');
      return json.body;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }
  throw lastError;
}

function simplifyFeed(feed) {
  const prefId = Number(feed.feed_pref_id);
  const prefecture = PREFECTURES[prefId] ?? `unknown-${feed.feed_pref_id}`;
  const license = String(feed.feed_license ?? '').trim();
  const start = String(feed.latest_feed_start_date ?? '');
  const end = String(feed.latest_feed_end_date ?? '');
  const discontinued = Boolean(feed.feed_is_discontinued);
  return {
    organizationId: feed.organization_id,
    organizationName: feed.organization_name,
    feedId: feed.feed_id,
    feedName: feed.feed_name,
    prefecture,
    prefectureId: prefId,
    license,
    licenseUrl: feed.feed_license_url ?? '',
    licenseClass: classifyLicense(license),
    discontinued,
    discontinuedDate: feed.feed_discontinued_date || '',
    servicePeriod: {start, end},
    coversQueryDate: !discontinued && Boolean(start && end) && start <= QUERY_DATE && QUERY_DATE <= end,
    lastUpdatedAt: feed.last_updated_at || '',
    apiUrl: `https://api.gtfs-data.jp/v2/organizations/${feed.organization_id}/feeds/${feed.feed_id}`,
  };
}

function countSummary(feeds) {
  const active = feeds.filter((feed) => !feed.discontinued);
  const open = active.filter((feed) => feed.licenseClass === 'open');
  return {
    total: feeds.length,
    active: active.length,
    discontinued: feeds.length - active.length,
    coveringQueryDate: active.filter((feed) => feed.coversQueryDate).length,
    openLicense: open.length,
    openLicenseCoveringQueryDate: open.filter((feed) => feed.coversQueryDate).length,
  };
}

function summarizeFeeds(feeds) {
  const byPrefecture = {};
  for (const name of Object.values(PREFECTURES)) {
    byPrefecture[name] = {total: 0, active: 0, coveringQueryDate: 0, openLicense: 0};
  }
  for (const feed of feeds) {
    const bucket = (byPrefecture[feed.prefecture] ??= {
      total: 0,
      active: 0,
      coveringQueryDate: 0,
      openLicense: 0,
    });
    bucket.total++;
    if (!feed.discontinued) {
      bucket.active++;
      if (feed.coversQueryDate) bucket.coveringQueryDate++;
      if (feed.licenseClass === 'open') bucket.openLicense++;
    }
  }

  const macroRegions = {};
  for (const [id, region] of Object.entries(MACRO_REGIONS)) {
    const memberFeeds = feeds.filter((feed) => region.prefectures.includes(feed.prefecture));
    macroRegions[id] = {
      id,
      label: region.label,
      prefectures: region.prefectures,
      counts: countSummary(memberFeeds),
    };
  }

  const configuredRegions = {};
  for (const [id, cfg] of Object.entries(REGIONS)) {
    const memberFeeds = feeds
      .filter((feed) => cfg.prefectures.includes(feed.prefecture))
      .sort(
        (a, b) =>
          compare(a.prefecture, b.prefecture) ||
          compare(a.organizationName, b.organizationName) ||
          compare(a.feedName, b.feedName),
      );
    configuredRegions[id] = {
      id,
      label: cfg.label,
      status: cfg.status,
      prefectures: cfg.prefectures,
      counts: countSummary(memberFeeds),
      feeds: memberFeeds,
    };
  }

  return {byPrefecture, macroRegions, configuredRegions};
}

function buildCandidateReport(catalog) {
  const regions = {};
  for (const regionId of ['kansai', 'chubu']) {
    const cfg = REGIONS[regionId];
    const prefSet = new Set(cfg.prefectures);
    const candidates = catalog.universities
      .filter(
        (uni) =>
          prefSet.has(uni.prefecture) ||
          (uni.campuses ?? []).some((campus) => prefSet.has(campus.prefecture)),
      )
      .map((uni) => ({
        name: uni.name,
        name_kana: uni.name_kana,
        kind: uni.kind,
        prefecture: uni.prefecture,
        campuses: (uni.campuses ?? [])
          .filter((campus) => prefSet.has(campus.prefecture))
          .map((campus) => ({
            name: campus.name,
            prefecture: campus.prefecture,
            lat: campus.lat,
            lng: campus.lng,
            isMain: Boolean(campus.isMain),
          })),
      }))
      .sort((a, b) => compare(a.name_kana, b.name_kana) || compare(a.name, b.name));

    const byPrefecture = Object.fromEntries(
      cfg.prefectures.map((prefecture) => [
        prefecture,
        {universities: 0, campuses: 0, university: 0, junior_college: 0},
      ]),
    );
    const seenByPref = new Map();
    for (const candidate of candidates) {
      for (const campus of candidate.campuses) {
        const bucket = byPrefecture[campus.prefecture];
        if (!bucket) continue;
        bucket.campuses++;
        const key = `${candidate.kind}\0${candidate.name}`;
        if (!seenByPref.has(campus.prefecture)) seenByPref.set(campus.prefecture, new Set());
        const seen = seenByPref.get(campus.prefecture);
        if (!seen.has(key)) {
          seen.add(key);
          bucket.universities++;
          bucket[candidate.kind] = (bucket[candidate.kind] ?? 0) + 1;
        }
      }
    }

    regions[regionId] = {
      id: regionId,
      label: cfg.label,
      status: cfg.status,
      prefectures: cfg.prefectures,
      totals: {
        universities: candidates.length,
        campuses: candidates.reduce((sum, uni) => sum + uni.campuses.length, 0),
        byKind: {
          university: candidates.filter((uni) => uni.kind === 'university').length,
          junior_college: candidates.filter((uni) => uni.kind === 'junior_college').length,
        },
      },
      byPrefecture,
      candidates,
    };
  }
  return {
    generatedAt: new Date().toISOString(),
    source: 'data/universities.json',
    regions,
  };
}

async function main() {
  const rawFeeds = await fetchFeeds();
  const feeds = rawFeeds
    .map(simplifyFeed)
    .sort(
      (a, b) =>
        Number(a.prefectureId) - Number(b.prefectureId) ||
        compare(a.organizationName, b.organizationName) ||
        compare(a.feedName, b.feedName),
    );
  const catalog = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'universities.json'), 'utf8'),
  );
  const feedReport = {
    generatedAt: new Date().toISOString(),
    source: {
      name: 'GTFSデータリポジトリ',
      api: API_URL,
      licenseNote: '各フィードの feed_license / feed_license_url に従う',
    },
    queryDate: QUERY_DATE,
    openLicensePattern: String(OPEN_LICENSE_RE),
    summary: countSummary(feeds),
    ...summarizeFeeds(feeds),
  };
  const candidateReport = buildCandidateReport(catalog);

  fs.mkdirSync(OUT_DIR, {recursive: true});
  const sourcesPath = path.join(OUT_DIR, 'gtfs-sources.json');
  const candidatesPath = path.join(OUT_DIR, 'candidate-universities.json');
  fs.writeFileSync(sourcesPath, `${JSON.stringify(feedReport, null, 2)}\n`);
  fs.writeFileSync(candidatesPath, `${JSON.stringify(candidateReport, null, 2)}\n`);

  console.log(
    `Feeds: ${feedReport.summary.total} total, ${feedReport.summary.active} active, ${feedReport.summary.openLicense} open-license active`,
  );
  for (const id of ['kansai', 'chubu']) {
    const region = feedReport.configuredRegions[id];
    const candidates = candidateReport.regions[id];
    console.log(
      `${region.label}: ${region.counts.total} feeds (${region.counts.active} active, ${region.counts.openLicense} open), ${candidates.totals.universities} universities / ${candidates.totals.campuses} campuses`,
    );
  }
  console.log(`Wrote ${path.relative(ROOT, sourcesPath)} and ${path.relative(ROOT, candidatesPath)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
