import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {RAW_ROOT, ROOT, fetchCached, makeCoordResolver, writeFeed} from './lib.mjs';

const BASE = 'https://www.nagatetsu.co.jp/wp/wp-content/uploads/2026/04/';
const PDFS = [
  ['weekday', 'NAGARA_WEEKDAY', `${BASE}%E5%B9%B3%E6%97%A5.pdf`, 'nagaragawa-weekday.pdf'],
  ['holiday', 'NAGARA_HOLIDAY', `${BASE}%E5%9C%9F%E4%BC%91%E6%97%A5.pdf`, 'nagaragawa-holiday.pdf'],
];
const coords = makeCoordResolver({}, [35.7, 136.9]);

async function main() {
  const files = [];
  for (const [, , url, name] of PDFS) {
    const p = path.join(RAW_ROOT, 'nagaragawa', name);
    await fetchCached(url, p, {binary: true});
    files.push(p);
  }
  const out = JSON.parse(execFileSync('python3', [path.join(ROOT, 'scripts', 'tokai-rail', 'pdf_timetables.py'), '--kind', 'nagaragawa', ...files], {encoding: 'utf8', maxBuffer: 50e6}));
  const all = [];
  for (let i = 0; i < out.length; i++) {
    const [serviceKey, serviceId] = [PDFS[i][0], PDFS[i][1]];
    for (const page of out[i].pages) for (const b of page.blocks) all.push({serviceKey, serviceId, ...b});
  }
  const down = all.find((b) => b.serviceKey === 'weekday' && b.direction === 'down');
  if (!down) throw new Error('no weekday down block');
  const full = [...new Set(down.stations)];
  const idx = new Map(full.map((n, i) => [n, i]));
  const stopList = full.map((name, i) => {
    const c = coords(name);
    return {id: `NAGARA_S${String(i + 1).padStart(2, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  const trips = [];
  let n = 0;
  for (const b of all) {
    for (const t of b.trips) {
      const stops = t.stops.map((s) => ({name: s.station, minutes: s.minutes}));
      if (stops.some((s) => !idx.has(s.name))) throw new Error(`unknown Nagaragawa station ${stops.find((s) => !idx.has(s.name))?.name}`);
      let ok = true;
      for (let i = 1; i < stops.length; i++) if (stops[i].minutes <= stops[i - 1].minutes) ok = false;
      if (!ok) continue;
      n++;
      trips.push({
        id: `NAGARA_T${String(n).padStart(4, '0')}`, routeId: 'NAGARA', serviceId: b.serviceId, directionId: b.direction === 'down' ? '0' : '1',
        headsign: stops[stops.length - 1].name,
        stops: stops.map((s) => ({stopId: stopList[idx.get(s.name)].id, minutes: s.minutes})),
      });
    }
    console.log(b.serviceKey, b.direction, 'trips', t_count(b));
  }
  writeFeed({
    dirName: 'nagaragawa',
    feedVersion: '20261224_長良川鉄道',
    stopList,
    routes: [{id: 'NAGARA', agencyId: 'NGR', agencyName: '長良川鉄道', agencyUrl: 'http://www.nagatetsu.co.jp/', shortName: '越美南線', longName: '長良川鉄道 越美南線 美濃太田↔北濃', routeType: 2}],
    calendar: [
      {id: 'NAGARA_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
      {id: 'NAGARA_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
    ],
    trips,
    attribution: [
      '長良川鉄道 越美南線 時刻表（2025年10月18日改正）',
      '出典: 長良川鉄道公式「時刻表」平日・土休日PDF http://www.nagatetsu.co.jp/guide/timetable/',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は長良川鉄道株式会社に帰属します。',
    ],
  });
}
function t_count(b) { return b.trips.length; }

main().catch((e) => { console.error(e); process.exit(1); });
