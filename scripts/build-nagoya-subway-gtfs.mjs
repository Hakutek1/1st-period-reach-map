import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'transit', 'nagoya', 'raw', 'nagoya-subway.json');
const OSM = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');
const OUT_DIR = path.join(ROOT, 'transit', 'gtfs', 'nagoya_subway');
const ZIP_PATH = path.join(ROOT, 'transit', 'gtfs', 'nagoya_subway.zip');

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .trim();

const sub = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const osm = JSON.parse(fs.readFileSync(OSM, 'utf8'));
const nagoyaOsm = osm.filter(
  (o) => o.lat >= 35.0 && o.lat <= 35.45 && o.lon >= 136.7 && o.lon <= 137.2,
);

function resolveCoord(name) {
  const candidates = nagoyaOsm.filter((o) => norm(o.name) === norm(name));
  if (candidates.length === 0) {
    throw new Error(`No OSM station coordinate for ${name}`);
  }
  const score = (o) => {
    let s = 0;
    if (o.subway === 'yes' || o.station === 'subway') s += 4;
    if (/名古屋市/.test(o.operator || '')) s += 2;
    if (o.station === 'subway' && /名古屋市/.test(o.operator || '')) s += 1;
    return s;
  };
  const best = candidates.slice().sort((a, b) => score(b) - score(a))[0];
  return {lat: best.lat, lon: best.lon, candidateCount: candidates.length};
}

const stationCoords = new Map();
for (const st of sub.stations) {
  if (!stationCoords.has(st.name)) stationCoords.set(st.name, resolveCoord(st.name));
}

const PALETTE = {
  H: {short: 'H', long: '東山線', color: 'F6AA00', text: '000000'},
  M: {short: 'M', long: '名城線', color: '8F76D6', text: 'FFFFFF'},
  E: {short: 'E', long: '名港線', color: '2477C7', text: 'FFFFFF'},
  T: {short: 'T', long: '鶴舞線', color: 'E7352C', text: 'FFFFFF'},
  S: {short: 'S', long: '桜通線', color: 'D81B4A', text: 'FFFFFF'},
  K: {short: 'K', long: '上飯田線', color: 'F28BB9', text: '000000'},
};

const parentIdByName = new Map();
let parentSeq = 0;
for (const st of sub.stations) {
  if (!parentIdByName.has(st.name)) {
    parentSeq += 1;
    parentIdByName.set(st.name, `NGS_P${String(parentSeq).padStart(3, '0')}`);
  }
}

const rows = {
  agency: [
    ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'],
    ['NGS', '名古屋市営地下鉄', 'https://www.kotsu.city.nagoya.jp/', 'Asia/Tokyo', 'ja'],
  ],
  stops: [['stop_id', 'stop_name', 'stop_lat', 'stop_lon', 'location_type', 'parent_station']],
  routes: [
    ['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type', 'route_color', 'route_text_color'],
  ],
  trips: [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']],
  stop_times: [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']],
  calendar: [
    ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
    ['NGS_WEEKDAY', '1', '1', '1', '1', '1', '0', '0', '20260101', '20271231'],
    ['NGS_HOLIDAY', '0', '0', '0', '0', '0', '1', '1', '20260101', '20271231'],
  ],
  feed_info: [
    ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
    [
      '1限リーチマップ',
      'https://localhost/',
      'ja',
      '20260101',
      '20271231',
      '名古屋市「地下鉄駅別ポケット時刻表」を改変 (dataVersion 2026-10-03)',
    ],
  ],
};

for (const [name, pid] of parentIdByName) {
  const c = stationCoords.get(name);
  rows.stops.push([pid, name, c.lat, c.lon, '1', '']);
}
for (const st of sub.stations) {
  const c = stationCoords.get(st.name);
  rows.stops.push([`NGS_${st.id}`, st.name, c.lat, c.lon, '0', parentIdByName.get(st.name)]);
}

for (const line of sub.lines) {
  const p = PALETTE[line.id] || {short: line.id, long: line.name, color: '666666', text: 'FFFFFF'};
  rows.routes.push([
    `NGS_${line.id}`,
    'NGS',
    p.short,
    `名古屋市営地下鉄${p.long}`,
    '1',
    p.color,
    p.text,
  ]);
}

const stationNameById = new Map(sub.stations.map((s) => [s.id, s.name]));

function formatTime(minutes) {
  const m = Math.round(Number(minutes));
  if (!Number.isFinite(m)) return null;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

let tripSeq = 0;
let stSeq = 0;
for (const trip of sub.trips) {
  tripSeq += 1;
  const tripId = `NGS_T${String(tripSeq).padStart(5, '0')}`;
  const letters = new Set(trip.stations.map((s) => s[0]));
  let routeLetter;
  if (letters.has('E')) routeLetter = 'E';
  else if (letters.size === 1) routeLetter = [...letters][0];
  else routeLetter = trip.stations[trip.stations.length - 1][0];
  const service = trip.dayType === 'holiday' ? 'NGS_HOLIDAY' : 'NGS_WEEKDAY';
  const dir = trip.direction === '下り' ? '1' : '0';
  const headsign = stationNameById.get(trip.stations[trip.stations.length - 1]) || '';
  rows.trips.push([`NGS_${routeLetter}`, service, tripId, dir, headsign]);

  for (let i = 0; i < trip.stations.length; i++) {
    const dep = trip.dep?.[i];
    const arr = trip.arr?.[i];
    const d = dep ?? arr;
    const a = arr ?? dep;
    const aStr = formatTime(a);
    const dStr = formatTime(d);
    if (!aStr || !dStr) continue;
    stSeq += 1;
    rows.stop_times.push([tripId, aStr, dStr, `NGS_${trip.stations[i]}`, String(i + 1)]);
  }
}

function csvEscape(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

fs.rmSync(OUT_DIR, {recursive: true, force: true});
fs.mkdirSync(OUT_DIR, {recursive: true});
const files = {
  'agency.txt': rows.agency,
  'stops.txt': rows.stops,
  'routes.txt': rows.routes,
  'trips.txt': rows.trips,
  'stop_times.txt': rows.stop_times,
  'calendar.txt': rows.calendar,
  'feed_info.txt': rows.feed_info,
};
for (const [name, table] of Object.entries(files)) {
  const content = table.map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';
  fs.writeFileSync(path.join(OUT_DIR, name), content, 'utf8');
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ATTRIBUTION.txt'),
  [
    'このGTFSデータは、名古屋市のオープンデータ「地下鉄駅別ポケット時刻表」',
    '（クリエイティブ・コモンズ ライセンス 表示4.0 国際 / CC BY 4.0）',
    'https://creativecommons.org/licenses/by/4.0/deed.ja',
    'を改変したデータです。',
    '派生元JSON: https://magnel-san.github.io/nagoya-subway-timetable-data/v1/timetable-2026-10-03.json',
    '改変内容: 駅時刻表データをGTFSへ変換、駅座標をOpenStreetMapから付与。',
    'このファイルは名古屋市が作成したものではなく、名古屋市による内容の保証・推奨を示すものではありません。',
    '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    '',
  ].join('\n'),
  'utf8',
);

fs.rmSync(ZIP_PATH, {force: true});
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

const stopTimeCount = rows.stop_times.length - 1;
console.log(
  JSON.stringify(
    {
      stops: rows.stops.length - 1,
      parentStations: parentSeq,
      routes: rows.routes.length - 1,
      trips: tripSeq,
      stopTimes: stopTimeCount,
      zip: ZIP_PATH,
      zipBytes: fs.statSync(ZIP_PATH).size,
    },
    null,
    2,
  ),
);
