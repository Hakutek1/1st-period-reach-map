import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS_DIR = path.join(ROOT, 'transit', 'gtfs');
const OUT_ZIP = path.join(GTFS_DIR, 'nagoya_bus.zip');
const OUT_DIR = path.join(GTFS_DIR, 'nagoya_bus');
const SOURCE_DIR = path.join(ROOT, 'transit', 'nagoya', 'raw', 'nagoya_bus');
const SOURCE_FILE = path.join(SOURCE_DIR, 'SOURCE.json');

const DATASET_PAGE = 'https://data.bodik.jp/dataset/231002_7109030000_bus-gtfs-jp';
const API_URL =
  'https://data.bodik.jp/api/3/action/package_show?id=231002_7109030000_bus-gtfs-jp';
const QUERY_DATE = process.env.QUERY_DATE || '2026-12-18';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) NagoyaReachabilityPilot/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function revisionKey(resource) {
  const name = String(resource.name || resource.description || '');
  const m = /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/.exec(name);
  if (m) return `${m[1]}${String(m[2]).padStart(2, '0')}${String(m[3]).padStart(2, '0')}`;
  const d = String(resource.last_modified || resource.created || '').slice(0, 10).replace(/-/g, '');
  return d || '00000000';
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function countLines(text) {
  return Math.max(0, text.trim().split('\n').length - 1);
}

async function main() {
  fs.mkdirSync(SOURCE_DIR, {recursive: true});
  console.log('Fetching CKAN metadata:', API_URL);
  const res = await fetch(API_URL, {headers: {'User-Agent': UA, Accept: 'application/json'}});
  if (!res.ok) throw new Error(`CKAN API HTTP ${res.status}`);
  const json = await res.json();
  if (!json.success || !json.result) throw new Error('CKAN API returned success=false');
  const pkg = json.result;
  const license = {
    id: pkg.license_id || '',
    title: pkg.license_title || '',
    url: pkg.license_url || '',
  };
  console.log('dataset:', pkg.title || pkg.name, '| license:', license.id || license.title);

  const candidates = (pkg.resources || [])
    .filter((r) => r.url && (String(r.format || '').toLowerCase() === 'zip' || /\.zip(\?|$)/i.test(r.url)))
    .sort((a, b) => revisionKey(b).localeCompare(revisionKey(a)));
  if (candidates.length === 0) throw new Error('No ZIP resources in dataset');

  let chosen = null;
  let lastErr = null;
  for (const resource of candidates) {
    console.log(`trying resource: ${resource.name} (${resource.id})`);
    try {
      const dl = await fetch(resource.url, {headers: {'User-Agent': UA}});
      if (!dl.ok) throw new Error(`HTTP ${dl.status}`);
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length < 10000 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
        throw new Error('downloaded file is not a ZIP');
      }
      fs.mkdirSync(GTFS_DIR, {recursive: true});
      fs.writeFileSync(OUT_ZIP, buf);
      fs.rmSync(OUT_DIR, {recursive: true, force: true});
      fs.mkdirSync(OUT_DIR, {recursive: true});
      execFileSync('unzip', ['-q', OUT_ZIP, '-d', OUT_DIR]);
      const required = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt'];
      const missing = required.filter((f) => !fs.existsSync(path.join(OUT_DIR, f)));
      // allow nested folder in zip
      if (missing.length) {
        const entries = fs.readdirSync(OUT_DIR);
        if (entries.length === 1 && fs.statSync(path.join(OUT_DIR, entries[0])).isDirectory()) {
          const sub = path.join(OUT_DIR, entries[0]);
          for (const f of fs.readdirSync(sub)) {
            fs.renameSync(path.join(sub, f), path.join(OUT_DIR, f));
          }
          fs.rmdirSync(sub);
        }
      }
      const missing2 = required.filter((f) => !fs.existsSync(path.join(OUT_DIR, f)));
      if (missing2.length) throw new Error(`missing required files: ${missing2.join(', ')}`);
      const stopsTxt = readText(path.join(OUT_DIR, 'stops.txt'));
      const routesTxt = readText(path.join(OUT_DIR, 'routes.txt'));
      const tripsTxt = readText(path.join(OUT_DIR, 'trips.txt'));
      const stTxt = readText(path.join(OUT_DIR, 'stop_times.txt'));
      const stops = countLines(stopsTxt);
      const routes = countLines(routesTxt);
      const trips = countLines(tripsTxt);
      const stopTimes = countLines(stTxt);
      if (stops < 100 || routes < 10 || trips < 100 || stopTimes < 1000) {
        throw new Error(`feed too small: stops=${stops} routes=${routes} trips=${trips} stop_times=${stopTimes}`);
      }
      const feedInfo = fs.existsSync(path.join(OUT_DIR, 'feed_info.txt'))
        ? readText(path.join(OUT_DIR, 'feed_info.txt')).trim().split('\n')[1]?.split(',') || []
        : [];
      const feedStart = feedInfo[3] || '';
      const feedEnd = feedInfo[4] || '';
      const q = QUERY_DATE.replace(/-/g, '');
      const coversQueryDate = feedStart && feedEnd ? feedStart <= q && q <= feedEnd : true;
      chosen = {
        fetchedAt: new Date().toISOString(),
        dataset: {
          page: DATASET_PAGE,
          api: API_URL,
          title: pkg.title || '',
          id: pkg.id || '',
          modified: pkg.metadata_modified || '',
        },
        license,
        resource: {
          id: resource.id,
          name: resource.name || '',
          description: resource.description || '',
          url: resource.url,
          format: resource.format || '',
          lastModified: resource.last_modified || '',
          size: buf.length,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        },
        feedInfo: {
          publisher: feedInfo[0] || '',
          startDate: feedStart,
          endDate: feedEnd,
          version: feedInfo[5] || '',
          coversQueryDate,
        },
        stats: {stops, routes, trips, stopTimes},
      };
      if (!coversQueryDate) {
        console.warn(
          `warning: resource calendar (${feedStart}-${feedEnd}) does not cover ${QUERY_DATE}; keeping best available`,
        );
      }
      console.log('extracted feed ok:', JSON.stringify(chosen.stats), 'coversQueryDate=', coversQueryDate);
      break;
    } catch (e) {
      lastErr = e;
      console.warn(`resource failed (${resource.name}): ${e.message}; trying older resource`);
      await sleep(500);
    }
  }
  if (!chosen) throw new Error(`All Nagoya bus GTFS resources failed: ${lastErr?.message || 'unknown'}`);

  fs.writeFileSync(SOURCE_FILE, JSON.stringify(chosen, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(OUT_DIR, 'ATTRIBUTION.txt'),
    [
      '本GTFSデータは、名古屋市オープンデータ「市バスGTFS-JPデータ」',
      '（クリエイティブ・コモンズ ライセンス 表示4.0 国際 / CC BY 4.0）',
      'https://creativecommons.org/licenses/by/4.0/deed.ja',
      `データセット: ${DATASET_PAGE}`,
      `対象改正: ${chosen.resource.name}`,
      '提供: 名古屋市交通局',
      '',
    ].join('\n'),
    'utf8',
  );
  console.log('Wrote', OUT_ZIP, 'and', SOURCE_FILE);
  console.log(JSON.stringify(chosen.stats, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
