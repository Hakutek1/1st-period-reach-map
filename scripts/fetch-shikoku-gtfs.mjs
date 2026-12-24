import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {FEEDS, SKIPPED as DEFINITION_SKIPPED} from './expansion/feeds.shikoku.mjs';
import {OPEN_LICENSE_RE} from './aichi-bus/feeds.mjs';
import {
  activeServicesOn,
  calendarRange,
  countRows,
  readCsv,
  servedStopsOn,
} from './aichi-bus/gtfs-lib.mjs';
import {QUERY_DATE} from './station-times.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS_DIR = path.join(ROOT, 'transit', 'gtfs');
const RAW_DIR = path.join(ROOT, 'transit', 'shikoku', 'raw');
const REPORT_PATH = path.join(__dirname, 'qa-reports', 'expansion', 'shikoku-fetch-report.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ShikokuGTFS/1.0';
const CONCURRENCY = 4;
const REQUIRED = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'];
const MIN_ROWS = {stops: 3, routes: 1, trips: 1, stop_times: 3};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url, {binary = false, attempts = 3} = {}) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: {'User-Agent': UA, Accept: 'application/json, application/zip, */*'},
        redirect: 'follow',
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      if (binary) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 100 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
          throw new Error(`not a ZIP: ${url} (${buf.length}B)`);
        }
        return buf;
      }
      return await res.json();
    } catch (error) {
      lastError = error;
      await sleep(700 + i * 1000);
    }
  }
  throw lastError;
}

async function resolveSource(spec) {
  const metaUrl = `https://api.gtfs-data.jp/v2/organizations/${spec.org}/feeds/${spec.feedId}`;
  const meta = (await request(metaUrl)).body;
  const files = meta.gtfs_files || [];
  const file = files.find((f) => f.rid === 'current') || files[0] || {};
  return {
    sourceType: 'GTFSデータリポジトリ',
    datasetPage: meta.feed_page_url || spec.sourcePage || 'https://gtfs-data.jp/',
    sitePage: 'https://gtfs-data.jp/',
    apiEndpoint: metaUrl,
    feedUrl:
      file.gtfs_url ||
      `https://api.gtfs-data.jp/v2/organizations/${spec.org}/feeds/${spec.feedId}/files/feed.zip?rid=current`,
    title: meta.feed_name || spec.title,
    operator: meta.organization_name || spec.operator,
    publisher: meta.publisher_name || '',
    organizationId: meta.organization_id,
    feedId: meta.feed_id,
    license: meta.feed_license || '',
    licenseId: meta.feed_license || '',
    licenseUrl: meta.feed_license_url || '',
    feedVersion: {
      rid: file.rid || '',
      uid: file.gtfs_file_uid || '',
      createdAt: file.created_at || '',
      fromDate: file.from_date || '',
      toDate: file.to_date || '',
      memo: (file.memo || '').replace(/\n/g, ' '),
    },
  };
}

function parseGtfsTime(value) {
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3] || 0);
  if (min > 59 || sec > 59) return null;
  return h * 3600 + min * 60 + sec;
}

function findNonMonotonicTrip(dir) {
  const rows = readCsv(path.join(dir, 'stop_times.txt')).records;
  const last = new Map();
  for (const row of rows) {
    const arr = parseGtfsTime(row.arrival_time);
    const dep = parseGtfsTime(row.departure_time);
    if (arr === null || dep === null || dep < arr) return row.trip_id || '(empty trip_id)';
    const prev = last.get(row.trip_id);
    if (prev && (arr < prev.dep || Number(row.stop_sequence) <= prev.seq)) {
      return row.trip_id || '(empty trip_id)';
    }
    last.set(row.trip_id, {dep, seq: Number(row.stop_sequence)});
  }
  return null;
}

function verifyFeed(dir) {
  const missing = REQUIRED.filter((file) => !fs.existsSync(path.join(dir, file)));
  if (missing.length) {
    return {ok: false, reason: `missing required files: ${missing.join(', ')}`};
  }
  const hasCalendar =
    fs.existsSync(path.join(dir, 'calendar.txt')) ||
    fs.existsSync(path.join(dir, 'calendar_dates.txt'));
  if (!hasCalendar) return {ok: false, reason: 'missing calendar.txt / calendar_dates.txt'};
  const stats = {
    stops: countRows(path.join(dir, 'stops.txt')),
    routes: countRows(path.join(dir, 'routes.txt')),
    trips: countRows(path.join(dir, 'trips.txt')),
    stopTimes: countRows(path.join(dir, 'stop_times.txt')),
    calendar: countRows(path.join(dir, 'calendar.txt')),
    calendarDates: countRows(path.join(dir, 'calendar_dates.txt')),
  };
  const tooSmall = Object.entries(MIN_ROWS).filter(([key, min]) => {
    const actual = stats[key === 'stop_times' ? 'stopTimes' : key] ?? 0;
    return actual < min;
  });
  if (tooSmall.length) return {ok: false, reason: `feed too small: ${JSON.stringify(stats)}`};
  const nonMonotonic = findNonMonotonicTrip(dir);
  if (nonMonotonic) {
    return {ok: false, reason: `non-monotonic stop_times: ${nonMonotonic}`};
  }
  return {ok: true, stats};
}

function attributionText(feed, src) {
  const lines = [
    `本GTFSデータは、${src.sourceType}「${src.title}」です。`,
    `提供: ${src.operator}${src.publisher ? `（${src.publisher}）` : ''}`,
    `データセット公開ページ: ${src.datasetPage}`,
    `データURL: ${src.feedUrl}`,
    `ライセンス: ${src.license}${src.licenseUrl ? `（${src.licenseUrl}）` : ''}`,
    `取得日: ${feed.fetchedAt}`,
  ];
  if (feed.feedInfo.version) lines.push(`フィード版: ${feed.feedInfo.version}`);
  if (feed.calendar.startDate) {
    lines.push(`カレンダー期間: ${feed.calendar.startDate}-${feed.calendar.endDate}`);
  }
  lines.push('');
  lines.push('本データを利用する際は、上記の出典・提供者・ライセンス表示を保持してください。');
  return `${lines.join('\n')}\n`;
}

async function fetchOne(spec) {
  const outDir = path.join(GTFS_DIR, spec.name);
  const outZip = path.join(GTFS_DIR, `${spec.name}.zip`);
  const rawDir = path.join(RAW_DIR, spec.name);
  console.log(`\n=== ${spec.name} (${spec.organization || spec.org}/${spec.feedId}) ===`);
  const src = await resolveSource(spec);
  if (!OPEN_LICENSE_RE.test(String(src.license || '').trim())) {
    return {
      skipped: {
        name: spec.name,
        title: src.title,
        operator: src.operator,
        license: src.license || 'unknown',
        reason: `オープンライセンスを確認できないためスキップ（license=${src.license || 'unknown'}）`,
      },
    };
  }
  const buf = await request(src.feedUrl, {binary: true});
  fs.mkdirSync(rawDir, {recursive: true});
  const rawZip = path.join(rawDir, 'source.zip');
  fs.writeFileSync(rawZip, buf);

  fs.rmSync(outDir, {recursive: true, force: true});
  fs.mkdirSync(outDir, {recursive: true});
  execFileSync('unzip', ['-q', '-o', rawZip, '-d', outDir]);

  const entries = fs.readdirSync(outDir, {withFileTypes: true});
  if (
    !fs.existsSync(path.join(outDir, 'stops.txt')) &&
    entries.length === 1 &&
    entries[0].isDirectory()
  ) {
    const sub = path.join(outDir, entries[0].name);
    for (const entry of fs.readdirSync(sub)) {
      fs.renameSync(path.join(sub, entry), path.join(outDir, entry));
    }
    fs.rmdirSync(sub);
  }

  const ver = verifyFeed(outDir);
  if (!ver.ok) {
    fs.rmSync(outDir, {recursive: true, force: true});
    fs.rmSync(rawDir, {recursive: true, force: true});
    return {skipped: {name: spec.name, title: src.title, operator: src.operator, license: src.license, reason: `検証失敗: ${ver.reason}`}};
  }

  const active = activeServicesOn(outDir, QUERY_DATE);
  const served = servedStopsOn(outDir, QUERY_DATE);
  const cal = calendarRange(outDir);
  const coversQueryDate = active.size > 0 && served.activeTrips.size > 0;
  if (!coversQueryDate) {
    fs.rmSync(outDir, {recursive: true, force: true});
    fs.rmSync(rawDir, {recursive: true, force: true});
    return {
      skipped: {
        name: spec.name,
        title: src.title,
        operator: src.operator,
        license: src.license,
        reason: `カレンダーが queryDate ${QUERY_DATE} を包含しない（${cal.startDate}-${cal.endDate}, activeServices=${active.size}, activeTrips=${served.activeTrips.size}）`,
      },
    };
  }

  const feedInfoRec = readCsv(path.join(outDir, 'feed_info.txt')).records[0] || {};
  const fetchedAt = new Date().toISOString();
  const feed = {
    name: spec.name,
    title: src.title,
    operator: src.operator,
    publisher: src.publisher,
    sourceType: src.sourceType,
    datasetPage: src.datasetPage,
    sitePage: src.sitePage,
    apiEndpoint: src.apiEndpoint,
    feedUrl: src.feedUrl,
    license: src.license,
    licenseUrl: src.licenseUrl,
    fetchedAt,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    zipBytes: buf.length,
    dir: path.relative(ROOT, outDir),
    zip: path.relative(ROOT, outZip),
    stats: ver.stats,
    feedInfo: {
      publisher: feedInfoRec.feed_publisher_name || '',
      publisherUrl: feedInfoRec.feed_publisher_url || '',
      lang: feedInfoRec.feed_lang || '',
      startDate: feedInfoRec.feed_start_date || '',
      endDate: feedInfoRec.feed_end_date || '',
      version: feedInfoRec.feed_version || '',
    },
    calendar: {
      startDate: cal.startDate,
      endDate: cal.endDate,
      activeServicesOnQueryDate: [...active].sort(),
      activeTripsOnQueryDate: served.activeTrips.size,
      activeStopTimeRowsOnQueryDate: served.activeStopTimeRows,
      servedStopsOnQueryDate: served.servedStopIds.size,
      coversQueryDate,
    },
    sourceVersion: src.feedVersion || {},
  };

  fs.writeFileSync(outZip, buf);
  const sourceJson = {
    feed: {
      name: spec.name,
      title: feed.title,
      operator: feed.operator,
      sourceType: feed.sourceType,
      datasetPage: feed.datasetPage,
      feedUrl: feed.feedUrl,
    },
    license: {id: src.licenseId, name: src.license, url: src.licenseUrl},
    fetchedAt,
    sha256: feed.sha256,
    stats: feed.stats,
    calendar: feed.calendar,
    feedInfo: feed.feedInfo,
    sourceVersion: feed.sourceVersion,
    queryDate: QUERY_DATE,
  };
  fs.writeFileSync(path.join(outDir, 'SOURCE.json'), `${JSON.stringify(sourceJson, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'ATTRIBUTION.txt'), attributionText(feed, src));
  fs.writeFileSync(path.join(rawDir, 'SOURCE.json'), `${JSON.stringify(sourceJson, null, 2)}\n`);

  console.log(
    `ok: stops=${ver.stats.stops} routes=${ver.stats.routes} trips=${ver.stats.trips} stop_times=${ver.stats.stopTimes} activeTrips=${served.activeTrips.size}`,
  );
  return {feed};
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  fs.mkdirSync(GTFS_DIR, {recursive: true});
  fs.mkdirSync(RAW_DIR, {recursive: true});
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});

  const results = await mapLimit(FEEDS, CONCURRENCY, async (spec) => {
    try {
      return await fetchOne(spec);
    } catch (error) {
      return {
        skipped: {
          name: spec.name,
          title: spec.title,
          operator: spec.operator,
          license: spec.license,
          reason: `取得・検証エラー: ${error.message}`,
        },
      };
    }
  });

  const feeds = results
    .map((result) => result.feed)
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
  const skipped = [...DEFINITION_SKIPPED, ...results.map((result) => result.skipped).filter(Boolean)];

  const report = {
    generatedAt: new Date().toISOString(),
    queryDate: QUERY_DATE,
    source: {
      name: 'GTFSデータリポジトリ',
      api: 'https://api.gtfs-data.jp/v2',
      licenseNote: '各フィードの license / licenseUrl に従う',
    },
    summary: {defined: FEEDS.length, fetched: feeds.length, skipped: skipped.length},
    feeds,
    skipped,
  };
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `\nShikoku GTFS: ${feeds.length}/${FEEDS.length} fetched, ${skipped.length} skipped -> ${path.relative(ROOT, REPORT_PATH)}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
