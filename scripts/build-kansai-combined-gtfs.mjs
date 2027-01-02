import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {FEEDS} from './expansion/feeds.kansai.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS = path.join(ROOT, 'transit', 'gtfs');
const OUT_DIR = path.join(GTFS, 'kansai_all');
const ZIP_PATH = path.join(GTFS, 'kansai_all.zip');
const RAIL_STOPS_PATH = path.join(GTFS, 'kansai_all.rail-stops.json');
const REPORT_PATH = path.join(__dirname, 'qa-reports', 'expansion', 'kansai-gtfs-build.json');

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .trim();

function parseCsv(text) {
  const rows = [];
  let row = [];
  let val = '';
  let q = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"' && clean[i + 1] === '"') {
        val += '"';
        i++;
      } else if (ch === '"') q = false;
      else val += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(val);
      val = '';
    } else if (ch === '\n') {
      row.push(val.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      val = '';
    } else val += ch;
  }
  if (val.length || row.length) {
    row.push(val.replace(/\r$/, ''));
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body
    .filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

function readFeed(dir) {
  const read = (name) => {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) return [];
    return parseCsv(fs.readFileSync(p, 'utf8'));
  };
  return {
    agency: read('agency.txt'),
    stops: read('stops.txt'),
    routes: read('routes.txt'),
    trips: read('trips.txt'),
    stopTimes: read('stop_times.txt'),
    calendar: read('calendar.txt'),
    calendarDates: read('calendar_dates.txt'),
    feedInfo: read('feed_info.txt'),
  };
}

const EXTRA_RAIL_FEEDS = ['osaka_metro', 'keihan', 'hankyu', 'hanshin', 'jrwest_kansai', 'kyoto_subway', 'kobe_subway', 'nankai', 'semboku', 'hankai', 'sanyo', 'shintetsu', 'noseden'];
const FEED_NAMES = ['kintetsu', ...EXTRA_RAIL_FEEDS, ...FEEDS.map((feed) => feed.name)];
const feeds = FEED_NAMES.map((name) => ({name, dir: path.join(GTFS, name)}))
  .filter((f) => fs.existsSync(path.join(f.dir, 'stops.txt')))
  .map((f) => ({...f, data: readFeed(f.dir)}));
if (feeds.length === 0) throw new Error('No Kansai GTFS feeds found in transit/gtfs');

const keyFor = (feedName, id) => `${feedName}__${id}`;
const stopInfo = new Map();
for (const f of feeds) {
  for (const s of f.data.stops) {
    if (!s.stop_id) continue;
    let lat = Number(s.stop_lat);
    let lon = Number(s.stop_lon);
    if (lat > 90 && lon <= 90) [lat, lon] = [lon, lat];
    if (!(lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154)) continue;
    stopInfo.set(keyFor(f.name, s.stop_id), {
      id: s.stop_id,
      name: s.stop_name,
      lat,
      lon,
    });
  }
}

const usedStopIds = new Set();
for (const f of feeds) {
  for (const r of f.data.stopTimes) usedStopIds.add(keyFor(f.name, r.stop_id));
}

const KM_PER_DEG = 111.32;
function distKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * KM_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

const clusters = [];
const clustersByKey = new Map();
const idToCanonical = new Map();
for (const id of usedStopIds) {
  const info = stopInfo.get(id);
  if (!info) continue;
  const key = norm(info.name);
  const candidates = clustersByKey.get(key) ?? [];
  let target = null;
  for (const c of candidates) {
    if (distKm({lat: c.lat, lon: c.lon}, {lat: info.lat, lon: info.lon}) <= 0.5) {
      target = c;
      break;
    }
  }
  if (!target) {
    target = {key, name: info.name, lat: info.lat, lon: info.lon, count: 0, ids: []};
    clusters.push(target);
    candidates.push(target);
    clustersByKey.set(key, candidates);
  }
  target.ids.push(id);
  target.count++;
  idToCanonical.set(id, target);
}

clusters.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.lat - b.lat || a.lon - b.lon);
clusters.forEach((c, i) => {
  c.canonicalId = `KS_S${String(i + 1).padStart(5, '0')}`;
});
for (const c of clusters) {
  let lat = 0;
  let lon = 0;
  let n = 0;
  for (const id of c.ids) {
    const info = stopInfo.get(id);
    lat += info.lat;
    lon += info.lon;
    n++;
  }
  c.lat = lat / n;
  c.lon = lon / n;
}

const out = {
  agency: [['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang']],
  stops: [['stop_id', 'stop_name', 'stop_lat', 'stop_lon']],
  routes: [['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type']],
  trips: [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']],
  stopTimes: [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']],
  calendar: [
    ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
  ],
  calendarDates: [['service_id', 'date', 'exception_type']],
  feedInfo: [
    ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
    [
      '1限リーチマップ',
      'https://localhost/',
      'ja',
      '20260101',
      '20271231',
      '関西圏 近鉄・近畿鉄道・オープンGTFS 統合',
    ],
  ],
};

for (const c of clusters) {
  out.stops.push([c.canonicalId, c.name, Number(c.lat.toFixed(6)), Number(c.lon.toFixed(6))]);
}

const seenAgency = new Set();
const seenRoute = new Set();
const seenTrip = new Set();
const seenService = new Set();
const railStopIds = new Set();
const feedSummaries = [];
for (const f of feeds) {
  const feedRouteType = new Map(f.data.routes.map((r) => [r.route_id, r.route_type]));
  const tripRouteType = new Map();
  for (const t of f.data.trips) tripRouteType.set(t.trip_id, feedRouteType.get(t.route_id));
  const before = {routes: out.routes.length, trips: out.trips.length, stopTimes: out.stopTimes.length};
  for (const a of f.data.agency) {
    const agencyId = keyFor(f.name, a.agency_id);
    if (seenAgency.has(agencyId)) continue;
    seenAgency.add(agencyId);
    out.agency.push([agencyId, a.agency_name, a.agency_url, a.agency_timezone, a.agency_lang ?? 'ja']);
  }
  for (const r of f.data.routes) {
    const routeId = keyFor(f.name, r.route_id);
    if (seenRoute.has(routeId)) continue;
    seenRoute.add(routeId);
    out.routes.push([
      routeId,
      keyFor(f.name, r.agency_id),
      r.route_short_name,
      r.route_long_name,
      r.route_type,
    ]);
  }
  for (const t of f.data.trips) {
    const tripId = keyFor(f.name, t.trip_id);
    if (seenTrip.has(tripId)) continue;
    seenTrip.add(tripId);
    out.trips.push([
      keyFor(f.name, t.route_id),
      keyFor(f.name, t.service_id),
      tripId,
      t.direction_id,
      t.trip_headsign,
    ]);
  }
  for (const c of f.data.calendar) {
    const serviceId = keyFor(f.name, c.service_id);
    if (seenService.has(serviceId)) continue;
    seenService.add(serviceId);
    out.calendar.push([
      serviceId,
      c.monday,
      c.tuesday,
      c.wednesday,
      c.thursday,
      c.friday,
      c.saturday,
      c.sunday,
      c.start_date,
      c.end_date,
    ]);
  }
  for (const cd of f.data.calendarDates) {
    if (!cd.service_id || !cd.date) continue;
    out.calendarDates.push([
      keyFor(f.name, cd.service_id),
      cd.date,
      cd.exception_type ?? '1',
    ]);
  }
  for (const st of f.data.stopTimes) {
    const c = idToCanonical.get(keyFor(f.name, st.stop_id));
    if (!c) continue;
    const rt = tripRouteType.get(st.trip_id);
    if (rt && ['0', '1', '2'].includes(String(rt))) railStopIds.add(c.canonicalId);
    out.stopTimes.push([
      keyFor(f.name, st.trip_id),
      st.arrival_time,
      st.departure_time,
      c.canonicalId,
      st.stop_sequence,
    ]);
  }
  feedSummaries.push({
    name: f.name,
    stops: f.data.stops.length,
    routes: out.routes.length - before.routes,
    trips: out.trips.length - before.trips,
    stopTimes: out.stopTimes.length - before.stopTimes,
  });
}

fs.writeFileSync(
  RAIL_STOPS_PATH,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      totalStops: out.stops.length - 1,
      railStopIds: [...railStopIds].sort(),
    },
    null,
    2,
  ),
  'utf8',
);

function csv(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
fs.rmSync(OUT_DIR, {recursive: true, force: true});
fs.mkdirSync(OUT_DIR, {recursive: true});
const files = {
  'agency.txt': out.agency,
  'stops.txt': out.stops,
  'routes.txt': out.routes,
  'trips.txt': out.trips,
  'stop_times.txt': out.stopTimes,
  'calendar.txt': out.calendar,
  'calendar_dates.txt': out.calendarDates,
  'feed_info.txt': out.feedInfo,
};
for (const [name, table] of Object.entries(files)) {
  fs.writeFileSync(
    path.join(OUT_DIR, name),
    `${table.map((r) => r.map(csv).join(',')).join('\n')}\n`,
    'utf8',
  );
}

function readAttribution(name) {
  try {
    return fs.readFileSync(path.join(GTFS, name, 'ATTRIBUTION.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}
const FEED_LABELS = {
  kintetsu: '近鉄（鉄道線20路線）',
  osaka_metro: '大阪メトロ（御堂筋線・北大阪急行線、谷町線、四つ橋線、中央線、千日前線、堺筋線、長堀鶴見緑地線、今里筋線、ニュートラム）',
  keihan: '京阪電車（京阪本線・鴨東線、中之島線、交野線、宇治線、京津線、石山坂本線）',
  hankyu: '阪急電鉄',
  hanshin: '阪神電車',
  kyoto_subway: '京都市営地下鉄',
  kobe_subway: '神戸市営地下鉄',
  nankai: '南海電鉄',
  semboku: '泉北高速鉄道',
  hankai: '阪堺電気軌道（阪堺線・上町線）',
  sanyo: '山陽電気鉄道（本線・網干線）',
  shintetsu: '神戸電鉄（有馬線・有馬・三田線・粟生線・公園都市線）',
  noseden: '能勢電鉄（妙見線・日生線）',
};
function feedLabel(name) {
  if (FEED_LABELS[name]) return FEED_LABELS[name];
  try {
    const source = JSON.parse(fs.readFileSync(path.join(GTFS, name, 'SOURCE.json'), 'utf8'));
    return source.feed?.title || name;
  } catch {
    return name;
  }
}
const attributionSections = [];
for (const f of feeds) {
  attributionSections.push('■ ' + feedLabel(f.name), readAttribution(f.name), '');
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ATTRIBUTION.txt'),
  [
    '関西圏 統合GTFS（近鉄・近畿鉄道・関西圏オープンGTFS）',
    '',
    ...attributionSections,
    '■ 統合・駅名正規化',
    `${feeds.length}フィードの同名・近接停留所（500m以内）を統合し、単一GTFSへ結合。時刻・便の内容は各フィードのものを保持。`,
    '',
  ].join('\n'),
  'utf8',
);
fs.rmSync(ZIP_PATH, {force: true});
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

let mergedCount = 0;
for (const c of clusters) if (c.ids.length > 1) mergedCount++;
const report = {
  generatedAt: new Date().toISOString(),
  region: 'kansai',
  stops: out.stops.length - 1,
  railStops: railStopIds.size,
  mergedClusters: mergedCount,
  feedCount: feeds.length,
  feeds: feeds.map((f) => f.name),
  routes: out.routes.length - 1,
  trips: out.trips.length - 1,
  stopTimes: out.stopTimes.length - 1,
  calendarServices: out.calendar.length - 1,
  calendarDates: out.calendarDates.length - 1,
  zipBytes: fs.statSync(ZIP_PATH).size,
  feedSummaries,
};
fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});
fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({...report, feedSummaries: undefined}, null, 2));
