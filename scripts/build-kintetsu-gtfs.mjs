import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RAW_FILE = path.join(ROOT, 'transit', 'nagoya', 'raw', 'kintetsu', 'kintetsu-raw.json');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');
const OUT_DIR = path.join(ROOT, 'transit', 'gtfs', 'kintetsu');
const ZIP_PATH = path.join(ROOT, 'transit', 'gtfs', 'kintetsu.zip');

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .replace(/ヶ/g, 'ケ')
    .trim();

const raw = JSON.parse(fs.readFileSync(RAW_FILE, 'utf8'));
const osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));

if (!Array.isArray(raw.lines) || raw.lines.length === 0) {
  throw new Error('No lines in kintetsu-raw.json');
}
if (!Array.isArray(raw.departures) || raw.departures.length === 0) {
  throw new Error('No departures in kintetsu-raw.json');
}

const lines = raw.lines.slice().sort((a, b) => Number(a.code) - Number(b.code));
const lineByCode = new Map(
  lines.map((l) => [
    l.code,
    {
      ...l,
      stations: (l.stations || []).slice().sort((a, b) => a.index - b.index),
      indexByName: new Map((l.stations || []).map((s) => [s.name, s.index])),
      indexBySlCode: new Map((l.stations || []).map((s) => [s.slCode, s.index])),
    },
  ]),
);

// ---------------------------------------------------------------------------
// Stop coordinates from OSM (Kansai + Tokai bbox, Kintetsu operator preference)
// ---------------------------------------------------------------------------
const osmIndex = new Map();
for (const o of osm) {
  const k = norm(o.name);
  if (!osmIndex.has(k)) osmIndex.set(k, []);
  osmIndex.get(k).push(o);
}
const inArea = (o) => o.lat >= 34.2 && o.lat <= 35.6 && o.lon >= 135.2 && o.lon <= 137.2;

function candidatesFor(name) {
  const key = norm(name);
  const direct = (osmIndex.get(key) || []).filter(inArea);
  if (direct.length <= 1) return direct;
  const withOp = direct.filter(
    (o) => /近畿日本鉄道|近鉄|Kintetsu/.test(o.operator || '') || /近鉄/.test(o.network || ''),
  );
  return withOp.length ? withOp : direct;
}

const stopNames = new Set();
for (const l of lines) for (const s of l.stations) if (s.name) stopNames.add(s.name);

const coordByName = new Map();
const candidatesByName = new Map();
for (const name of stopNames) {
  const cands = candidatesFor(name);
  candidatesByName.set(name, cands);
  if (cands.length === 1) coordByName.set(name, {lat: cands[0].lat, lon: cands[0].lon});
}

function pickNearest(cands, ref) {
  if (!cands.length) return null;
  if (!ref) return cands[0];
  let best = cands[0];
  let bd = Infinity;
  for (const c of cands) {
    const d = Math.hypot(c.lat - ref.lat, c.lon - ref.lon);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

for (let pass = 0; pass < 30; pass++) {
  let changed = 0;
  for (const l of lines) {
    const stations = lineByCode.get(l.code).stations;
    for (const dir of [1, -1]) {
      const ordered = dir === 1 ? stations : stations.slice().reverse();
      let prev = null;
      for (const st of ordered) {
        if (coordByName.has(st.name)) {
          prev = coordByName.get(st.name);
          continue;
        }
        const cands = candidatesByName.get(st.name) || [];
        if (!cands.length) continue;
        if (!prev) continue;
        const pick = pickNearest(cands, prev);
        if (pick) {
          coordByName.set(st.name, {lat: pick.lat, lon: pick.lon});
          prev = coordByName.get(st.name);
          changed++;
        }
      }
    }
  }
  if (changed === 0) break;
}

for (const name of stopNames) {
  if (coordByName.has(name)) continue;
  const cands = candidatesByName.get(name) || [];
  if (cands.length) {
    coordByName.set(name, {lat: cands[0].lat, lon: cands[0].lon});
  }
}
const unresolved = [...stopNames].filter((n) => !coordByName.has(n));
console.log('stop names:', stopNames.size, 'resolved:', coordByName.size, 'unresolved:', unresolved);
if (unresolved.length) {
  console.error('Unresolved Kintetsu station coordinates:', unresolved);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Group T5 departures into trips by (dw, tx)
// ---------------------------------------------------------------------------
const depByKey = new Map();
let duplicateConflicts = 0;
for (const d of raw.departures || []) {
  if (!d || !d.tx || !d.stationName) continue;
  const key = `${d.dw}|${d.tx}`;
  if (!depByKey.has(key)) depByKey.set(key, {dw: Number(d.dw), tx: d.tx, deps: []});
  const group = depByKey.get(key);
  const dupIdx = group.deps.findIndex((x) => x.stationName === d.stationName);
  if (dupIdx === -1) {
    group.deps.push(d);
  } else {
    const prev = group.deps[dupIdx];
    if (prev.depMinutes !== d.depMinutes) {
      duplicateConflicts++;
      if (d.depMinutes < prev.depMinutes) group.deps[dupIdx] = d;
    }
  }
}
console.log('train groups:', depByKey.size, 'duplicate station conflicts:', duplicateConflicts);

function fmtTime(min) {
  const m = Math.round(min);
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

const stopIdByName = new Map();
const sortedStopNames = [...stopNames].sort();
sortedStopNames.forEach((n, i) => stopIdByName.set(n, `KT_S${String(i + 1).padStart(3, '0')}`));

const stops = [['stop_id', 'stop_name', 'stop_lat', 'stop_lon']];
for (const n of sortedStopNames) {
  const c = coordByName.get(n);
  stops.push([stopIdByName.get(n), n, c.lat, c.lon]);
}

const routeIds = new Map();
lines.forEach((l) => routeIds.set(l.code, `KT_${l.code}`));

const routes = [['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type']];
for (const l of lines) {
  routes.push([routeIds.get(l.code), 'KT', l.name, `近鉄${l.name}`, '2']);
}
const agency = [
  ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'],
  ['KT', '近畿日本鉄道', 'https://www.kintetsu.co.jp/', 'Asia/Tokyo', 'ja'],
];
const calendar = [
  ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
  ['KT_WEEKDAY', '1', '1', '1', '1', '1', '0', '0', '20260101', '20271231'],
  ['KT_HOLIDAY', '0', '0', '0', '0', '0', '1', '1', '20260101', '20271231'],
];
const trips = [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']];
const stopTimes = [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']];
const feedInfo = [
  ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
  [
    '1限リーチマップ',
    'https://localhost/',
    'ja',
    '20260101',
    '20271231',
    '近鉄公式 駅時刻表（全鉄道線・鋼索線除く）を元に生成',
  ],
];

let tripSeq = 0;
let skippedSingle = 0;
let skippedInvalid = 0;
const tripsByRoute = new Map();
const invalidSamples = [];
const sortedGroups = [...depByKey.values()].sort((a, b) => a.dw - b.dw || (a.tx < b.tx ? -1 : 1));

for (const group of sortedGroups) {
  let deps = group.deps.slice();
  if (deps.length < 2) {
    skippedSingle++;
    continue;
  }
  const hasLate = deps.some((d) => d.depMinutes >= 20 * 60);
  const hasEarly = deps.some((d) => d.depMinutes < 4 * 60);
  if (hasLate && hasEarly) {
    deps = deps.map((d) =>
      d.depMinutes < 4 * 60 ? {...d, depMinutes: d.depMinutes + 1440} : d,
    );
  }
  deps.sort((a, b) => a.depMinutes - b.depMinutes);
  let ok = true;
  for (let i = 1; i < deps.length; i++) {
    if (deps[i].depMinutes < deps[i - 1].depMinutes) {
      ok = false;
      if (invalidSamples.length < 5) {
        invalidSamples.push({
          tx: group.tx,
          dw: group.dw,
          stops: deps.map((d) => `${d.stationName}:${d.depTime}`).slice(0, 12),
        });
      }
      break;
    }
  }
  if (!ok) {
    skippedInvalid++;
    continue;
  }

  const lineCounts = new Map();
  for (const d of deps) lineCounts.set(d.lineCode, (lineCounts.get(d.lineCode) || 0) + 1);
  let primaryLine = deps[0].lineCode;
  let bestCount = -1;
  for (const lc of lineCounts.keys()) {
    const c = lineCounts.get(lc);
    if (c > bestCount) {
      bestCount = c;
      primaryLine = lc;
    }
  }
  if (!lineByCode.has(primaryLine)) primaryLine = lines[0].code;

  const primaryMeta = lineByCode.get(primaryLine);
  const primaryDeps = deps.filter((d) => d.lineCode === primaryLine);
  let dirId = '0';
  if (primaryDeps.length >= 2) {
    const firstIdx = primaryMeta.indexByName.get(primaryDeps[0].stationName);
    const lastIdx = primaryMeta.indexByName.get(primaryDeps[primaryDeps.length - 1].stationName);
    if (firstIdx !== undefined && lastIdx !== undefined && lastIdx < firstIdx) dirId = '1';
  }

  tripSeq += 1;
  const tripId = `KT_T${String(tripSeq).padStart(6, '0')}`;
  const serviceId = group.dw === 1 ? 'KT_HOLIDAY' : 'KT_WEEKDAY';
  const headsign = deps[deps.length - 1].stationName;
  const routeId = routeIds.get(primaryLine) || routeIds.get(lines[0].code);
  trips.push([routeId, serviceId, tripId, dirId, headsign]);
  tripsByRoute.set(primaryLine, (tripsByRoute.get(primaryLine) || 0) + 1);
  deps.forEach((s, idx) => {
    const stopId = stopIdByName.get(s.stationName);
    if (!stopId) return;
    stopTimes.push([tripId, fmtTime(s.depMinutes), fmtTime(s.depMinutes), stopId, String(idx + 1)]);
  });
}

function csv(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
fs.rmSync(OUT_DIR, {recursive: true, force: true});
fs.mkdirSync(OUT_DIR, {recursive: true});
const files = {
  'agency.txt': agency,
  'stops.txt': stops,
  'routes.txt': routes,
  'trips.txt': trips,
  'stop_times.txt': stopTimes,
  'calendar.txt': calendar,
  'feed_info.txt': feedInfo,
};
for (const [name, table] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT_DIR, name), table.map((r) => r.map(csv).join(',')).join('\n') + '\n', 'utf8');
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ATTRIBUTION.txt'),
  [
    '本GTFSデータは、近畿日本鉄道公式サイトの時刻表ページ',
    'https://www.kintetsu.co.jp/tetsudo/zenekijikoku.html',
    'および駅時刻表ページ https://eki.kintetsu.co.jp/ の情報を解析・変換して作成した',
    '非公式データです（近鉄の鉄道線。生駒ケーブル・西信貴ケーブル・葛城山ロープウェイは除く）。',
    '近畿日本鉄道および関係機関とは提携・承認関係はありません。',
    '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
    '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    '',
  ].join('\n'),
  'utf8',
);
fs.rmSync(ZIP_PATH, {force: true});
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

console.log('Skipped single-stop groups:', skippedSingle, 'invalid:', skippedInvalid);
if (invalidSamples.length) console.log('Invalid samples:', JSON.stringify(invalidSamples.slice(0, 2)));
console.log('Trips by route:', Object.fromEntries([...tripsByRoute.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))));
console.log(
  JSON.stringify(
    {
      stops: stops.length - 1,
      routes: routes.length - 1,
      trips: trips.length - 1,
      stopTimes: stopTimes.length - 1,
      zipBytes: fs.statSync(ZIP_PATH).size,
    },
    null,
    2,
  ),
);
