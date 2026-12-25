import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'jrwest');
const parsed = JSON.parse(fs.readFileSync(path.join(RAW, 'parsed.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));
const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));
const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();

const PAGE_CONFIG = {
  2234: {route: 'JRW_TOKAIDO_KOBE', dir: '0'},
  2235: {route: 'JRW_TOKAIDO_KOBE', dir: '1'},
  2274: {route: 'JRW_GAKKENTOSHI', dir: '0'},
  2275: {route: 'JRW_GAKKENTOSHI', dir: '1'},
  2280: {route: 'JRW_HANWA', dir: '0'},
  2283: {route: 'JRW_HANWA', dir: '1'},
  2299: {route: 'JRW_YAMATOJI', dir: '0'},
  2298: {route: 'JRW_YAMATOJI', dir: '1'},
  2300: {route: 'JRW_NARA', dir: '0'},
  2301: {route: 'JRW_NARA', dir: '1'},
  2310: {route: 'JRW_OSAKA_HIGASHI', dir: '0'},
  2311: {route: 'JRW_OSAKA_HIGASHI', dir: '1'},
  2393: {route: 'JRW_SAGANO_SANIN', dir: '0'},
  2396: {route: 'JRW_SAGANO_SANIN', dir: '1'},
  2861: {route: 'JRW_OSAKA_LOOP', dir: '0'},
  2863: {route: 'JRW_OSAKA_LOOP', dir: '1'},
};
const ROUTES = {
  JRW_TOKAIDO_KOBE: {short: '琵琶湖線・JR京都線・JR神戸線', long: 'JR西日本 琵琶湖線・JR京都線・JR神戸線・山陽本線（米原〜姫路）'},
  JRW_GAKKENTOSHI: {short: '学研都市線・JR東西線・JR宝塚線', long: 'JR西日本 学研都市線・JR東西線・JR宝塚線・福知山線（木津・新大阪〜尼崎〜福知山）'},
  JRW_HANWA: {short: '阪和線・関西空港線', long: 'JR西日本 阪和線・関西空港線'},
  JRW_YAMATOJI: {short: '大和路線', long: 'JR西日本 大和路線（関西本線）'},
  JRW_NARA: {short: '奈良線', long: 'JR西日本 奈良線'},
  JRW_OSAKA_HIGASHI: {short: 'おおさか東線', long: 'JR西日本 おおさか東線'},
  JRW_SAGANO_SANIN: {short: '嵯峨野線・山陰本線', long: 'JR西日本 嵯峨野線・山陰本線（京都〜鳥取）'},
  JRW_OSAKA_LOOP: {short: '大阪環状線', long: 'JR西日本 大阪環状線'},
};
const EXTRA_COORDS = {
  '東浜': [35.59971944, 134.36266944],
  '岩美': [35.57427778, 134.33547778],
  '大岩': [35.56693333, 134.30846111],
  '福部': [35.54522778, 134.2875],
  '鳥取': [35.49431667, 134.22536667],
  '西宮': [34.736844, 135.338421],
  '住吉': [34.719535, 135.261879],
  '黒井': [35.168571, 135.097147],
  '曽根': [34.793036, 134.770105],
  '柏原|JRW_YAMATOJI': [34.586798, 135.623237],
  '柏原|JRW_GAKKENTOSHI': [35.127131, 135.077152],
  '柏原|JRW_SAGANO_SANIN': [35.127131, 135.077152],
  '豊岡': [35.544786, 134.813319],
};
const osmIdx = new Map();
for (const o of osm) { const k = norm(o.name); if (!osmIdx.has(k)) osmIdx.set(k, []); osmIdx.get(k).push(o); }
const distKm = (a, b) => Math.hypot((b.lat - a.lat) * 110.57, (b.lon - a.lon) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180));
const ambiguous = {};
function coordFor(routeId, rawName) {
  const key = norm(rawName);
  if (EXTRA_COORDS[`${key}|${routeId}`]) return EXTRA_COORDS[`${key}|${routeId}`];
  if (EXTRA_COORDS[key]) return EXTRA_COORDS[key];
  let cands = (osmIdx.get(key) || []).filter(o => o.subway !== 'yes' && o.station !== 'subway' && o.station !== 'light_rail');
  const jr = cands.filter(o => /西日本旅客鉄道|JR西日本/.test(o.operator || ''));
  if (jr.length) cands = jr;
  const plain = cands.filter(o => !o.operator || /西日本旅客鉄道|JR西日本/.test(o.operator));
  if (plain.length) cands = plain;
  if (!cands.length) {
    ambiguous[key] = ambiguous[key] || {missing: true, cands: (osmIdx.get(key) || []).length};
    throw new Error(`Unresolved JR West coordinate: ${routeId} ${rawName}`);
  }
  if (cands.length === 1) return [Number(cands[0].lat), Number(cands[0].lon)];
  const first = cands[0];
  let maxD = 0;
  for (const c of cands) maxD = Math.max(maxD, distKm({lat: Number(first.lat), lon: Number(first.lon)}, {lat: Number(c.lat), lon: Number(c.lon)}));
  if (maxD > 1.0) {
    ambiguous[`${key}|${routeId}`] = cands.map(o => ({lat: o.lat, lon: o.lon, operator: o.operator || ''}));
  }
  return [Number(first.lat), Number(first.lon)];
}

const stopMap = new Map();
const stopList = [];
let stopSeq = 0;
function stopFor(routeId, rawName) {
  const name = String(rawName).normalize('NFKC').replace(/[\s　]+/g, '').trim();
  const c = coordFor(routeId, rawName);
  const key = `${norm(name)}@${c[0].toFixed(4)},${c[1].toFixed(4)}`;
  if (!stopMap.has(key)) {
    const id = `JRW_S${String(++stopSeq).padStart(4, '0')}`;
    stopMap.set(key, id);
    stopList.push({id, name, lat: c[0], lon: c[1]});
  }
  return stopMap.get(key);
}

const trips = [];
let tripSeq = 0;
const report = {generatedAt: new Date().toISOString(), source: 'https://timetable.jr-odekake.net/line-timetable/', pages: {}, ambiguous, totalTrips: 0, totalStopTimes: 0, serviceCounts: {}};
for (const file of parsed) {
  if (file.error) throw new Error(`parse error ${file.file}: ${file.error}`);
  const pageBase = file.file.replace(/\.html$/, '');
  const [idStr, dayType] = pageBase.split('_');
  const cfg = PAGE_CONFIG[idStr];
  if (!cfg) continue;
  const svc = dayType === 'weekday' ? 'JRW_WEEKDAY' : 'JRW_HOLIDAY';
  let kept = 0, dropped = 0, stCount = 0;
  for (const tr of file.trains) {
    if (!tr.stops || tr.stops.length < 2) { dropped++; continue; }
    let ok = true;
    for (let i = 1; i < tr.stops.length; i++) {
      if (tr.stops[i].minutes <= tr.stops[i - 1].minutes) { ok = false; break; }
    }
    if (!ok) { dropped++; continue; }
    const stops = tr.stops.map(s => ({stopId: stopFor(cfg.route, s.station), minutes: s.minutes}));
    // Remove consecutive duplicate stop id (should not occur) and check >=2
    const dedup = [];
    for (const s of stops) {
      if (dedup.length && dedup[dedup.length - 1].stopId === s.stopId) { if (s.minutes > dedup[dedup.length - 1].minutes) dedup[dedup.length - 1] = s; continue; }
      dedup.push(s);
    }
    if (dedup.length < 2) { dropped++; continue; }
    tripSeq++; kept++; stCount += dedup.length;
    const headsign = String(tr.stops[tr.stops.length - 1].station).normalize('NFKC').replace(/[\s　]+/g, '');
    trips.push({
      id: `JRW_T${String(tripSeq).padStart(6, '0')}`, routeId: cfg.route, serviceId: svc,
      directionId: cfg.dir, headsign, stops: dedup,
    });
  }
  const key = `${idStr}|${dayType}`;
  report.pages[key] = {route: cfg.route, directionId: cfg.dir, kept, dropped, stopTimes: stCount};
  report.serviceCounts[svc] = (report.serviceCounts[svc] || 0) + kept;
}
// validate coordinate jumps (catch wrong duplicate-name coordinates)
const coordById = new Map(stopList.map(s => [s.id, s]));
const jumps = [];
for (const t of trips) {
  for (let i = 1; i < t.stops.length; i++) {
    const a = coordById.get(t.stops[i-1].stopId), b = coordById.get(t.stops[i].stopId);
    const km = Math.hypot((b.lat-a.lat)*110.57, (b.lon-a.lon)*111.32*Math.cos(((a.lat+b.lat)/2)*Math.PI/180));
    if (km > 20) jumps.push({trip: t.id, route: t.routeId, from: a.name, to: b.name, km: Math.round(km*10)/10});
  }
}
report.largeJumps = jumps.slice(0, 50);
report.largeJumpCount = jumps.length;
report.stopCount = stopList.length;
report.totalStops = stopList.length;
report.routeCount = Object.keys(ROUTES).length;
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);
for (const s of stopList) {
  if (Number.isNaN(s.lat) || Number.isNaN(s.lon)) throw new Error(`bad coord ${s.name}`);
}
const routeRows = Object.entries(ROUTES).map(([id, r]) => ({
  id, agencyId: 'JRW', agencyName: '西日本旅客鉄道（JR西日本）', agencyUrl: 'https://www.westjr.co.jp/',
  shortName: r.short, longName: r.long + '（快速・新快速・特急等を含む）', routeType: 2,
}));
writeFeed({
  dirName: 'jrwest_kansai',
  feedVersion: '20261225_JRWEST',
  stopList,
  routes: routeRows,
  calendar: [
    {id: 'JRW_WEEKDAY', days: ['1','1','1','1','1','0','0'], start: '20260101', end: '20271231'},
    {id: 'JRW_HOLIDAY', days: ['0','0','0','0','0','1','1'], start: '20260101', end: '20271231'},
  ],
  trips,
  attribution: [
    '西日本旅客鉄道（JR西日本）近畿エリア主要8路線グループ（琵琶湖線・JR京都線・JR神戸線・山陽本線、学研都市線・JR東西線・JR宝塚線・福知山線、阪和線・関西空港線、大和路線、奈良線、おおさか東線、嵯峨野線・山陰本線、大阪環状線）',
    '出典: JRおでかけネット「区間時刻表」https://timetable.jr-odekake.net/line-timetable/ の公式HTML（robots.txt: Allow: /、取得日 2026-12-25）。JRデータは株式会社交通新聞社発行「JR時刻表」に基づく',
    'ページ記載の全列車（普通・快速・新快速・特急・快速急行等）の停車駅・着発時刻をそのまま収録。平日は2026-12-22、土休日は2026-12-27時点の時刻表。',
    '非公式・非提携。時刻表データの権利は西日本旅客鉄道株式会社・株式会社交通新聞社に帰属します。',
  ],
});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'jrwest-build.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({stops: stopList.length, routes: routeRows.length, trips: report.totalTrips, stopTimes: report.totalStopTimes, serviceCounts: report.serviceCounts, pages: report.pages, ambiguous}, null, 2).slice(0, 4000));
