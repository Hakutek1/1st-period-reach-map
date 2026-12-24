import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {GTFS_DIR, ROOT} from './lib.mjs';

const ZIP = path.join(ROOT, 'transit', 'gtfs', 'tokyo_rail.zip');
const WANT = /JR東海|JR Central|伊豆箱根鉄道|Izu Hakone|伊豆急行|Izukyu|富士急行|Fujikyu/i;

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const esc = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function read(entry) {
  const rows = parseCsv(execFileSync('unzip', ['-p', ZIP, entry], {encoding: 'utf8', maxBuffer: 200e6}).toString());
  const header = rows[0]; const idx = new Map(header.map((h, i) => [h, i]));
  return {header, idx, records: rows.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))};
}
function write(entry, header, records) {
  return [header, ...records.map((r) => header.map((h) => r[h] ?? ''))].map((r) => r.map(esc).join(',')).join('\n') + '\n';
}

const agency = read('agency.txt');
const wantedAgencyIds = new Set(agency.records.filter((a) => WANT.test(a.agency_name)).map((a) => a.agency_id));
const jrEastId = agency.records.find((a) => /JR東日本|JR East/.test(a.agency_name))?.agency_id;
const routes = read('routes.txt');
const routesF = routes.records.filter((r) => wantedAgencyIds.has(r.agency_id) || (jrEastId && r.agency_id === jrEastId && /中央本線|中央線快速|伊東線/.test(r.route_long_name)));
const outputAgencyIds = new Set([...wantedAgencyIds, ...routesF.map((r) => r.agency_id)]);
console.log('agencies', [...new Set(agency.records.filter((a) => outputAgencyIds.has(a.agency_id)).map((a) => a.agency_name))]);
const routeIds = new Set(routesF.map((r) => r.route_id));
const trips = read('trips.txt'); const tripsF = trips.records.filter((t) => routeIds.has(t.route_id));
const tripIds = new Set(tripsF.map((t) => t.trip_id));
const returnTripIds = new Set(tripsF.map((t) => t.return_trip_id).filter(Boolean));
for (const id of returnTripIds) tripIds.add(id);
const stopTimes = read('stop_times.txt'); const stF = stopTimes.records.filter((s) => tripIds.has(s.trip_id));
const zeroStart = new Set(stF.filter((s) => Number(s.stop_sequence) === 0).map((s) => s.trip_id));
for (const s of stF) if (zeroStart.has(s.trip_id)) s.stop_sequence = String(Number(s.stop_sequence) + 1);
const stopIds = new Set(stF.map((s) => s.stop_id));
const stops = read('stops.txt'); const stopsF = stops.records.filter((s) => stopIds.has(s.stop_id));
for (const s of stopsF) {
  const raw = String(s.stop_name || '').trim();
  const jp = raw.replace(/\s+[A-Za-z][A-Za-z0-9 .'’\-]*$/u, '').trim();
  if (jp && jp !== raw && /[\u3000-\u9fff\uff00-\uffef]/.test(jp)) s.stop_name = jp;
}
const serviceIds = new Set(tripsF.map((t) => t.service_id));
const calendar = read('calendar.txt'); const calF = calendar.records.filter((c) => serviceIds.has(c.service_id));
let calDatesHeader = null, calDatesF = [];
try { const cd = read('calendar_dates.txt'); calDatesHeader = cd.header; calDatesF = cd.records.filter((c) => serviceIds.has(c.service_id)); } catch {}
const outDir = path.join(GTFS_DIR, 'chubu_tokai_kanto_rail');
fs.rmSync(outDir, {recursive: true, force: true}); fs.mkdirSync(outDir, {recursive: true});
fs.writeFileSync(path.join(outDir, 'agency.txt'), write('agency.txt', agency.header, agency.records.filter((a) => outputAgencyIds.has(a.agency_id))));
fs.writeFileSync(path.join(outDir, 'routes.txt'), write('routes.txt', routes.header, routesF));
fs.writeFileSync(path.join(outDir, 'trips.txt'), write('trips.txt', trips.header, tripsF));
fs.writeFileSync(path.join(outDir, 'stop_times.txt'), write('stop_times.txt', stopTimes.header, stF));
fs.writeFileSync(path.join(outDir, 'stops.txt'), write('stops.txt', stops.header, stopsF));
fs.writeFileSync(path.join(outDir, 'calendar.txt'), write('calendar.txt', calendar.header, calF));
if (calDatesHeader) fs.writeFileSync(path.join(outDir, 'calendar_dates.txt'), write('calendar_dates.txt', calDatesHeader, calDatesF));
fs.writeFileSync(path.join(outDir, 'feed_info.txt'), write('feed_info.txt', ['feed_publisher_name','feed_publisher_url','feed_lang','feed_start_date','feed_end_date','feed_version'], [{feed_publisher_name:'1限リーチマップ',feed_publisher_url:'http://localhost/',feed_lang:'ja',feed_start_date:'20260101',feed_end_date:'20271231',feed_version:'TokyoGTFS subset 20261224'}]));
fs.writeFileSync(path.join(outDir, 'ATTRIBUTION.txt'), [
  '静岡県東部・山梨県の鉄道（JR東海・JR東日本中央本線/中央線快速/伊東線・伊豆箱根鉄道・伊豆急行・富士急行）',
  '出典: TokyoGTFS https://github.com/MKuranowski/TokyoGTFS (GPL-3.0-or-later) / mini-tokyo-3d (MIT)',
  'TokyoGTFSから対象事業者の路線を抽出（取得日: 2026-12-24）。',
].join('\n') + '\n');
const zipPath = path.join(GTFS_DIR, 'chubu_tokai_kanto_rail.zip');
fs.rmSync(zipPath, {force: true});
execFileSync('zip', ['-q', '-r', zipPath, '.'], {cwd: outDir});
console.log({agencies: wantedAgencyIds.size, routes: routesF.length, trips: tripsF.length, stopTimes: stF.length, stops: stopsF.length});
