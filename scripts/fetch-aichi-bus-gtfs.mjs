/**
 * 愛知県の「最寄り停留所まで1.5km超で準備中」大学キャンパス救済用、バスGTFS取得スクリプト。
 *
 * 対象: map-site/scripts/qa-reports/aichi-all/research-targets.json の uncoveredUniversities（12大学キャンパス）
 * 取得元:
 *   - GTFSデータリポジトリ https://gtfs-data.jp/ （公開API https://api.gtfs-data.jp/v2・CC BY 4.0 / CC0 1.0）
 *   - BODIK https://data.bodik.jp/ （CKAN API・CC BY 4.0）
 *   - 豊鉄Bus-Vision https://loc.bus-vision.jp/ （CC BY 4.0）
 *
 * 出力:
 *   - transit/gtfs/<name>.zip と transit/gtfs/<name>/（展開・正規ファイル検証済み）
 *   - transit/gtfs/<name>/ATTRIBUTION.txt, transit/gtfs/<name>/SOURCE.json
 *   - transit/nagoya/raw/aichi-bus/<name>/sources.zip, SOURCE.json
 *   - scripts/qa-reports/aichi-bus/REPORT.json
 *
 * 使い方: node scripts/fetch-aichi-bus-gtfs.mjs   （QUERY_DATE=2026-12-18 が既定）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {FEEDS, CANDIDATES, SKIPPED, OPEN_LICENSE_RE} from './aichi-bus/feeds.mjs';
import {
  activeServicesOn,
  calendarRange,
  countRows,
  haversineM,
  readCsv,
  readText,
  servedStopsOn,
} from './aichi-bus/gtfs-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS_DIR = path.join(ROOT, 'transit', 'gtfs');
const RAW_DIR = path.join(ROOT, 'transit', 'nagoya', 'raw', 'aichi-bus');
const REPORT_DIR = path.join(ROOT, 'scripts', 'qa-reports', 'aichi-bus');
const TARGETS_FILE = path.join(ROOT, 'scripts', 'qa-reports', 'aichi-all', 'research-targets.json');
const QUERY_DATE = process.env.QUERY_DATE || '2026-12-18';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AichiBusReachability/1.0';
const REQUIRED = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt'];
const MIN = {stops: 20, routes: 2, trips: 10, stop_times: 100};
const RADIUS_M = 1500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, {binary = false, attempts = 3} = {}) {
  let lastErr = null;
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
        if (buf.length < 300 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error(`not a ZIP: ${url} (${buf.length}B)`);
        return buf;
      }
      return await res.json();
    } catch (e) {
      lastErr = e;
      await sleep(500 + i * 700);
    }
  }
  throw lastErr;
}

/** フィード定義から取得メタデータ（URL・ライセンス・出典）を解決する。 */
async function resolveSource(spec) {
  if (spec.kind === 'gtfs-data') {
    const metaUrl = `https://api.gtfs-data.jp/v2/organizations/${spec.org}/feeds/${spec.feedId}`;
    const meta = (await request(metaUrl)).body;
    const files = meta.gtfs_files || [];
    const file = files.find((f) => f.rid === 'current') || files[0] || {};
    const feedUrl =
      file.gtfs_url ||
      `https://api.gtfs-data.jp/v2/organizations/${spec.org}/feeds/${spec.feedId}/files/feed.zip?rid=current`;
    return {
      sourceType: 'GTFSデータリポジトリ',
      datasetPage: meta.feed_page_url || spec.datasetPage,
      sitePage: 'https://gtfs-data.jp/',
      apiEndpoint: metaUrl,
      feedUrl,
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
  if (spec.kind === 'bodik') {
    const api = `https://data.bodik.jp/api/3/action/package_show?id=${spec.datasetId}`;
    const json = await request(api);
    if (!json.success || !json.result) throw new Error('BODIK API success=false');
    const pkg = json.result;
    const resources = (pkg.resources || [])
      .filter((r) => r.url && (/\.zip(\?|$)/i.test(r.url) || String(r.format || '').toUpperCase() === 'ZIP'))
      .sort((a, b) => String(b.last_modified || '').localeCompare(String(a.last_modified || '')));
    if (!resources.length) throw new Error('BODIK dataset has no ZIP resource');
    const r = resources[0];
    return {
      sourceType: 'BODIK（地域オープンデータカタログ）',
      datasetPage: spec.datasetPage || `https://data.bodik.jp/dataset/${spec.datasetId}`,
      sitePage: 'https://data.bodik.jp/',
      apiEndpoint: api,
      feedUrl: r.url,
      title: spec.title || pkg.title || spec.name,
      datasetTitle: pkg.title || '',
      operator: spec.operator,
      publisher: (pkg.organization || {}).title || spec.operator,
      resource: {id: r.id, name: r.name, format: r.format, lastModified: r.last_modified || ''},
      licenseId: pkg.license_id || '',
      license:
        /^cc-by-40-intl$/i.test(pkg.license_id || '')
          ? 'CC BY 4.0 (Creative Commons Attribution 4.0 International)'
          : pkg.license_title || pkg.license_id || '',
      licenseUrl: pkg.license_url || '',
      feedVersion: {resourceName: r.name || '', lastModified: r.last_modified || ''},
    };
  }
  if (spec.kind === 'busvision') {
    return {
      sourceType: '豊鉄Bus-Vision（バスロケーションオープンデータ）',
      datasetPage: spec.datasetPage,
      sitePage: spec.sourcePage,
      apiEndpoint: '',
      feedUrl: spec.feedUrl,
      title: spec.title,
      operator: spec.operator,
      publisher: spec.operator,
      providerUrl: spec.providerUrl || '',
      licenseId: spec.license,
      license: spec.license,
      licenseUrl: spec.licenseUrl,
      feedVersion: {},
    };
  }
  throw new Error(`unknown kind: ${spec.kind}`);
}

function isOpenLicense(src) {
  const l = String(src.license || '').trim();
  if (!l || /不明|unknown/i.test(l)) return false;
  if (OPEN_LICENSE_RE.test(l)) return true;
  if (/cc-by-40-intl|cc-by-4\.0|cc0/i.test(`${l} ${src.licenseId || ''}`)) return true;
  return false;
}

/** スキップ記録を生成（候補の補足説明・根拠を引き継ぐ）。 */
function skipRecord(spec, src, reason) {
  return {
    name: spec.name,
    title: (src && src.title) || spec.title || spec.name,
    operator: (src && src.operator) || spec.operator || '',
    url: (src && src.feedUrl) || spec.feedUrl || spec.datasetPage || '',
    sourcePage: (src && src.datasetPage) || spec.datasetPage || '',
    license: (src && (src.license || src.licenseId)) || spec.license || 'unknown',
    reason,
    ...(spec.note ? {note: spec.note} : {}),
    ...(spec.evidence ? {evidence: spec.evidence} : {}),
  };
}

function verifyFeed(dir) {
  const missing = REQUIRED.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) return {ok: false, reason: `missing required files: ${missing.join(', ')}`, missing};
  const stats = {
    stops: countRows(path.join(dir, 'stops.txt')),
    routes: countRows(path.join(dir, 'routes.txt')),
    trips: countRows(path.join(dir, 'trips.txt')),
    stopTimes: countRows(path.join(dir, 'stop_times.txt')),
    calendar: countRows(path.join(dir, 'calendar.txt')),
    calendarDates: countRows(path.join(dir, 'calendar_dates.txt')),
  };
  const tooSmall = Object.entries(MIN).filter(([k, v]) => {
    const key = k === 'stop_times' ? 'stopTimes' : k;
    return (stats[key] ?? 0) < v;
  });
  if (tooSmall.length) {
    return {ok: false, reason: `feed too small: ${JSON.stringify(stats)}`, stats};
  }
  return {ok: true, stats};
}

function attributionText(feed, src) {
  const lines = [
    `本GTFSデータは、${src.sourceType}「${src.title}」です。`,
    `提供: ${src.operator}${src.providerUrl ? `（${src.providerUrl}）` : ''}`,
    `データセット公開ページ: ${src.datasetPage}`,
    `データURL: ${src.feedUrl}`,
    `ライセンス: ${src.license}${src.licenseUrl ? `（${src.licenseUrl}）` : ''}`,
    `取得日: ${feed.fetchedAt}`,
  ];
  if (feed.feedInfo.version) lines.push(`フィード版: ${feed.feedInfo.version}`);
  if (feed.calendar.startDate) lines.push(`カレンダー期間: ${feed.calendar.startDate}-${feed.calendar.endDate}`);
  lines.push('');
  lines.push('本データを利用する際は、上記の出典・提供者・ライセンス表示を保持してください。');
  return lines.join('\n') + '\n';
}

async function main() {
  fs.mkdirSync(GTFS_DIR, {recursive: true});
  fs.mkdirSync(RAW_DIR, {recursive: true});
  fs.mkdirSync(REPORT_DIR, {recursive: true});

  const targetsJson = JSON.parse(fs.readFileSync(TARGETS_FILE, 'utf8'));
  const campuses = [];
  for (const u of targetsJson.uncoveredUniversities || []) {
    for (const c of u.campuses || []) {
      campuses.push({
        university: u.name,
        campus: c.name,
        lat: c.lat,
        lng: c.lng,
        previous: {nearest: c.nearest, distanceKm: c.d, reachable: c.reachable},
      });
    }
  }
  console.log(`target campuses: ${campuses.length} (query date ${QUERY_DATE})`);

  const addedFeeds = [];
  const skipped = SKIPPED.map((s) => ({...s}));
  /** campusKey -> [{feed, stopName, distanceM}] */
  const campusHits = new Map();
  const hit = (key, feedName, stopName, d) => {
    if (!campusHits.has(key)) campusHits.set(key, []);
    campusHits.get(key).push({feed: feedName, stopName, distanceM: Math.round(d)});
  };

  for (const spec of [...FEEDS, ...CANDIDATES]) {
    const name = spec.name;
    const outDir = path.join(GTFS_DIR, name);
    const outZip = path.join(GTFS_DIR, `${name}.zip`);
    const rawDir = path.join(RAW_DIR, name);
    try {
      console.log(`\n=== ${name} (${spec.kind}) ===`);
      const src = await resolveSource(spec);
      if (!isOpenLicense(src)) {
        skipped.push(skipRecord(spec, src, `オープンライセンスを確認できないためスキップ（license=${src.license || 'unknown'}）`));
        console.log(`SKIP (license): ${src.license}`);
        continue;
      }
      const buf = await request(src.feedUrl, {binary: true});
      fs.mkdirSync(rawDir, {recursive: true});
      const rawZip = path.join(rawDir, 'source.zip');
      fs.writeFileSync(rawZip, buf);

      fs.rmSync(outDir, {recursive: true, force: true});
      fs.mkdirSync(outDir, {recursive: true});
      execFileSync('unzip', ['-q', '-o', rawZip, '-d', outDir]);
      // zip内に単一のサブフォルダがある場合は平す
      const entries = fs.readdirSync(outDir, {withFileTypes: true});
      if (!fs.existsSync(path.join(outDir, 'stops.txt')) && entries.length === 1 && entries[0].isDirectory()) {
        const sub = path.join(outDir, entries[0].name);
        for (const e of fs.readdirSync(sub)) fs.renameSync(path.join(sub, e), path.join(outDir, e));
        fs.rmdirSync(sub);
      }

      const ver = verifyFeed(outDir);
      if (!ver.ok) {
        fs.rmSync(outDir, {recursive: true, force: true});
        fs.rmSync(rawDir, {recursive: true, force: true});
        skipped.push(skipRecord(spec, src, `検証失敗: ${ver.reason}`));
        console.log(`SKIP (verify): ${ver.reason}`);
        continue;
      }

      const active = activeServicesOn(outDir, QUERY_DATE);
      const served = servedStopsOn(outDir, QUERY_DATE);
      const cal = calendarRange(outDir);
      const coversQueryDate = active.size > 0 && served.activeTrips.size > 0;
      if (!coversQueryDate) {
        fs.rmSync(outDir, {recursive: true, force: true});
        fs.rmSync(rawDir, {recursive: true, force: true});
        skipped.push(
          skipRecord(
            spec,
            src,
            `カレンダーが queryDate ${QUERY_DATE} を包含しない（calendar期間 ${cal.startDate}-${cal.endDate}, ` +
              `activeServices=${active.size}, activeTrips=${served.activeTrips.size}）`,
          ),
        );
        console.log(`SKIP (calendar): ${cal.startDate}-${cal.endDate} active=${active.size}`);
        continue;
      }

      // queryDate に実際に停車する停留所でキャンパス近傍を判定
      const stopRecs = readCsv(path.join(outDir, 'stops.txt')).records;
      const servedStops = [];
      for (const s of stopRecs) {
        if (!served.servedStopIds.has(s.stop_id)) continue;
        const lat = Number(s.stop_lat);
        const lon = Number(s.stop_lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        servedStops.push({id: s.stop_id, name: s.stop_name, lat, lon});
      }
      const feedHits = [];
      const nearestByCampus = [];
      for (const c of campuses) {
        let best = null;
        for (const s of servedStops) {
          const d = haversineM(c.lat, c.lng, s.lat, s.lon);
          if (!best || d < best.d) best = {d, stopName: s.name, stopId: s.id};
        }
        if (!best) continue;
        nearestByCampus.push({label: `${c.university}/${c.campus}`, d: best.d, stopName: best.stopName});
        if (best.d <= RADIUS_M) {
          feedHits.push({campus: `${c.university}/${c.campus}`, distanceM: Math.round(best.d), stopName: best.stopName});
          hit(`${c.university}/${c.campus}`, name, best.stopName, best.d);
        }
      }
      console.log(
        `verified: stops=${ver.stats.stops} routes=${ver.stats.routes} trips=${ver.stats.trips} ` +
          `stop_times=${ver.stats.stopTimes} calendar=${ver.stats.calendar} ` +
          `| calendar ${cal.startDate}-${cal.endDate} activeServices=${active.size} activeTrips=${served.activeTrips.size} ` +
          `| servedStops=${servedStops.length} hits=${feedHits.length}`,
      );

      if (feedHits.length === 0) {
        fs.rmSync(outDir, {recursive: true, force: true});
        fs.rmSync(rawDir, {recursive: true, force: true});
        const nearestText = nearestByCampus
          .slice()
          .sort((a, b) => a.d - b.d)
          .slice(0, 3)
          .map((n) => `${n.label} ${Math.round(n.d)}m @ ${n.stopName}`)
          .join(' ; ');
        skipped.push(
          skipRecord(
            spec,
            src,
            `対象キャンパスから ${RADIUS_M}m 以内に停車停留所なし（検証は成功: stops=${ver.stats.stops}, routes=${ver.stats.routes}, ` +
              `trips=${ver.stats.trips}, stop_times=${ver.stats.stopTimes}, calendar=${ver.stats.calendar}）／最寄り: ${nearestText}`,
          ),
        );
        console.log('SKIP (no target stop within 1.5km)');
        console.log('   nearest:', nearestText);
        continue;
      }

      const feedInfoRec = readCsv(path.join(outDir, 'feed_info.txt')).records[0] || {};
      const fetchedAt = new Date().toISOString();
      const feed = {
        name,
        title: src.title,
        operator: src.operator,
        publisher: src.publisher,
        sourceType: src.sourceType,
        datasetPage: src.datasetPage,
        sitePage: src.sitePage,
        apiEndpoint: src.apiEndpoint,
        feedUrl: src.feedUrl,
        providerUrl: src.providerUrl || '',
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
          servedStopsOnQueryDate: servedStops.length,
          coversQueryDate,
        },
        sourceVersion: src.feedVersion || {},
        targetCampusHits: feedHits,
      };

      // 出力: zip複製・ATTRIBUTION.txt・SOURCE.json（展開先と raw の両方）
      fs.writeFileSync(outZip, buf);
      const sourceJson = {
        feed: {
          name,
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
        targetCampusHits: feedHits,
      };
      fs.writeFileSync(path.join(outDir, 'SOURCE.json'), JSON.stringify(sourceJson, null, 2) + '\n', 'utf8');
      fs.writeFileSync(path.join(outDir, 'ATTRIBUTION.txt'), attributionText(feed, src), 'utf8');
      fs.writeFileSync(path.join(rawDir, 'SOURCE.json'), JSON.stringify(sourceJson, null, 2) + '\n', 'utf8');
      addedFeeds.push(feed);
    } catch (e) {
      // 失敗したフィードは残さない
      try {
        fs.rmSync(outDir, {recursive: true, force: true});
        fs.rmSync(outZip, {force: true});
        fs.rmSync(path.join(rawDir, 'source.zip'), {force: true});
      } catch {}
      skipped.push(skipRecord(spec, null, `取得/展開に失敗: ${e.message}`));
      console.warn(`SKIP (error): ${e.message}`);
    }
  }

  // ---- キャンパス別カバレッジ集計 ----
  const coverage = campuses.map((c) => {
    const key = `${c.university}/${c.campus}`;
    const hits = (campusHits.get(key) || []).slice().sort((a, b) => a.distanceM - b.distanceM);
    const best = hits[0] || null;
    return {
      university: c.university,
      campus: c.campus,
      lat: c.lat,
      lng: c.lng,
      coveredByBusGtfs: Boolean(best),
      nearestBusStop: best
        ? {name: best.stopName, feed: best.feed, distanceM: best.distanceM, distanceKm: Number((best.distanceM / 1000).toFixed(2))}
        : null,
      feedsWithin1500m: hits,
      before: {
        nearestRailOrBusStop: c.previous.nearest,
        distanceKm: c.previous.distanceKm,
        reachable: c.previous.reachable,
      },
    };
  });

  const uncoveredAfter = coverage.filter((c) => !c.coveredByBusGtfs).map((c) => c.university);
  const report = {
    generatedAt: new Date().toISOString(),
    queryDate: QUERY_DATE,
    scope: {
      source: path.relative(ROOT, TARGETS_FILE),
      targetCampuses: campuses.length,
      targetUniversities: (targetsJson.uncoveredUniversities || []).length,
      radiusMeters: RADIUS_M,
      policy: '無料・ログイン不要・オープンライセンス（CC BY 4.0 / CC BY 2.1 JP / CC0 1.0）のみ採用。ライセンス不明はスキップ。',
    },
    summary: {
      feedsAdded: addedFeeds.length,
      campusesTotal: campuses.length,
      campusesCoveredByAddedBusGtfs: coverage.filter((c) => c.coveredByBusGtfs).length,
      campusesStillUncovered: uncoveredAfter,
      feeds: addedFeeds.map((f) => ({
        name: f.name,
        title: f.title,
        operator: f.operator,
        sourceType: f.sourceType,
        license: f.license,
        stops: f.stats.stops,
        routes: f.stats.routes,
        trips: f.stats.trips,
        stopTimes: f.stats.stopTimes,
        calendar: `${f.calendar.startDate}-${f.calendar.endDate}`,
        coversQueryDate: f.calendar.coversQueryDate,
      })),
    },
    addedFeeds,
    coverage,
    skipped,
  };
  fs.writeFileSync(path.join(REPORT_DIR, 'REPORT.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log('\n===== SUMMARY =====');
  console.log(JSON.stringify(report.summary, null, 2));
  for (const c of coverage) {
    console.log(
      `${c.coveredByBusGtfs ? 'OK  ' : 'MISS'} ${c.university} / ${c.campus} -> ` +
        (c.nearestBusStop
          ? `${c.nearestBusStop.distanceM}m @ ${c.nearestBusStop.name} [${c.nearestBusStop.feed}]`
          : `none (before: ${c.before.nearestRailOrBusStop} ${c.before.distanceKm}km)`),
    );
  }
  console.log('\nwrote', path.join(REPORT_DIR, 'REPORT.json'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
