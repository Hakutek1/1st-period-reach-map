import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS = path.join(ROOT, 'transit', 'gtfs');
const OUT_DIR = path.join(GTFS, 'nagoya_all');
const ZIP_PATH = path.join(GTFS, 'nagoya_all.zip');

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

const FEED_NAMES = [
  'nagoya_subway', 'meitetsu', 'kintetsu', 'nagoya_bus',
  'toyotetsu', 'aonami', 'linimo', 'aikan', 'johoku',
  'nagakute_nbus', 'kariya_karimaru', 'aoi_kotsu', 'miyoshi_sansanbus',
  'kasugai_citybus', 'seto_citybus', 'owariasahi_asapy', 'toyota_chiikibus',
  'okazaki_bus', 'toyotetsu_bus',
];
const feeds = FEED_NAMES.map((name) => ({name, dir: path.join(GTFS, name)}))
  .filter((f) => fs.existsSync(path.join(f.dir, 'stops.txt')))
  .map((f) => ({...f, data: readFeed(f.dir)}));
if (feeds.length === 0) throw new Error('No GTFS feeds found in transit/gtfs');

const keyFor = (feedName, id) => `${feedName}__${id}`;
const stopInfo = new Map();
for (const f of feeds) {
  for (const s of f.data.stops) {
    if (!s.stop_id) continue;
    stopInfo.set(keyFor(f.name, s.stop_id), {
      id: s.stop_id,
      name: s.stop_name,
      lat: Number(s.stop_lat),
      lon: Number(s.stop_lon),
    });
  }
}

const usedStopIds = new Set();
for (const f of feeds) for (const r of f.data.stopTimes) usedStopIds.add(keyFor(f.name, r.stop_id));

// Cluster used stops by normalized name + 0.5km proximity, creating canonical stops.
const KM_PER_DEG = 111.32;
function distKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * KM_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

const clusters = [];
const idToCanonical = new Map();
for (const id of usedStopIds) {
  const info = stopInfo.get(id);
  if (!info) {
    console.error('missing stop info for', id);
    continue;
  }
  const key = norm(info.name);
  let target = null;
  for (const c of clusters) {
    if (c.key !== key) continue;
    if (distKm({lat: c.lat, lon: c.lon}, {lat: info.lat, lon: info.lon}) <= 0.5) {
      target = c;
      break;
    }
  }
  if (!target) {
    target = {key, name: info.name, lat: info.lat, lon: info.lon, count: 0, ids: []};
    clusters.push(target);
  }
  target.ids.push(id);
  target.count++;
  idToCanonical.set(id, target);
}

clusters.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.lat - b.lat || a.lon - b.lon);
clusters.forEach((c, i) => {
  c.canonicalId = `NG_S${String(i + 1).padStart(4, '0')}`;
});
for (const c of clusters) {
  // average coordinates of all clustered stops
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
      '名古屋圏 各交通事業者 公式時刻表データを元に生成',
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
for (const f of feeds) {
  const feedRouteType = new Map(f.data.routes.map((r) => [r.route_id, r.route_type]));
  const tripRouteType = new Map();
  for (const t of f.data.trips) tripRouteType.set(t.trip_id, feedRouteType.get(t.route_id));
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
    if (rt && rt !== '3') railStopIds.add(c.canonicalId);
    out.stopTimes.push([
      keyFor(f.name, st.trip_id),
      st.arrival_time,
      st.departure_time,
      c.canonicalId,
      st.stop_sequence,
    ]);
  }
}
fs.writeFileSync(
  path.join(GTFS, 'nagoya_all.rail-stops.json'),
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
  fs.writeFileSync(path.join(OUT_DIR, name), table.map((r) => r.map(csv).join(',')).join('\n') + '\n', 'utf8');
}
const readAttribution = (dir) => {
  try {
    return fs.readFileSync(path.join(GTFS, dir, 'ATTRIBUTION.txt'), 'utf8').trim();
  } catch {
    return '';
  }
};
const ATTRIBUTION_FEEDS = [
  ['nagoya_subway', '名古屋市営地下鉄'],
  ['meitetsu', '名鉄'],
  ['kintetsu', '近鉄'],
  ['nagoya_bus', '名古屋市営バス'],
  ['toyotetsu', '豊橋鉄道（渥美線・市内線）'],
  ['aonami', 'あおなみ線'],
  ['linimo', 'リニモ'],
  ['aikan', '愛知環状鉄道'],
  ['johoku', '城北線'],
  ['nagakute_nbus', '長久手市N-バス'],
  ['kariya_karimaru', '刈谷市コミュニティバス「かりまる」'],
  ['aoi_kotsu', 'あおい交通'],
  ['miyoshi_sansanbus', 'みよし市さんさんバス'],
  ['kasugai_citybus', 'かすがいシティバス'],
  ['seto_citybus', '瀬戸市コミュニティバス'],
  ['owariasahi_asapy', '尾張旭市あさぴー号'],
  ['toyota_chiikibus', '豊田市地域バス'],
  ['okazaki_bus', '岡崎市GTFS-JP'],
  ['toyotetsu_bus', '豊鉄バス'],
];
const attributionSections = [];
for (const [name, title] of ATTRIBUTION_FEEDS) {
  if (!feeds.some((f) => f.name === name)) continue;
  attributionSections.push('■ ' + title, readAttribution(name), '');
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ATTRIBUTION.txt'),
  [
    '名古屋圏 統合GTFS（名古屋市営地下鉄・名鉄・近鉄・名古屋市営バス・愛知県内鉄道・市町村バス）',
    '',
    ...attributionSections,
    '■ 統合・駅名正規化',
    `${feeds.length}フィードの同名・近接駅（500m以内）を統合し、単一GTFSへ結合。時刻・便の内容は各フィードのものを保持。`,
    '',
  ].join('\n'),
  'utf8',
);
fs.rmSync(ZIP_PATH, {force: true});
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

// Report merged station cluster stats
let mergedCount = 0;
for (const c of clusters) if (c.ids.length > 1) mergedCount++;
console.log(
  JSON.stringify(
    {
      stops: out.stops.length - 1,
      railStops: railStopIds.size,
      mergedClusters: mergedCount,
      feeds: feeds.map((f) => f.name),
      routes: out.routes.length - 1,
      trips: out.trips.length - 1,
      stopTimes: out.stopTimes.length - 1,
      calendarServices: out.calendar.length - 1,
      calendarDates: out.calendarDates.length - 1,
      zipBytes: fs.statSync(ZIP_PATH).size,
    },
    null,
    2,
  ),
);
