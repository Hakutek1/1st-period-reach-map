import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
  RAW_DIR,
  fetchCached,
  resolveSequenceCoords,
  reconstructTrips,
  writeSimpleFeed,
} from './common.mjs';

const STATIONS = [
  {name: '枇杷島', slug: 'Biwajima', file: 'tkj_biwajima.pdf'},
  {name: '尾張星の宮', slug: 'Owari-hoshinomiya', file: 'tkj_Owari-hoshinomiya.pdf'},
  {name: '小田井', slug: 'Otai', file: 'tkj_Otai.pdf'},
  {name: '比良', slug: 'Hira', file: 'tkj_Hira.pdf'},
  {name: '味美', slug: 'Ajiyoshi', file: 'tkj_Ajiyoshi.pdf'},
  {name: '勝川', slug: 'Kachigawa', file: 'tkj_Kachigawa.pdf'},
];
const CACHE = path.join(RAW_DIR, 'tkj');
const PARSER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'parse_tkj_pdf.py');

async function main() {
  const pdfPaths = [];
  for (const st of STATIONS) {
    const url = `https://tkj-i.co.jp/content/wp-content/uploads/2026/04/20260402-${st.slug}-station.pdf`;
    const file = path.join(CACHE, st.file);
    await fetchCached(url, file, {binary: true, sleepMs: 300});
    pdfPaths.push(file);
  }
  const raw = JSON.parse(execFileSync('python3', [PARSER, ...pdfPaths], {encoding: 'utf8'}));
  const byStation = new Map(raw.map((r) => [r.station, r]));
  const names = STATIONS.map((s) => s.name);
  for (const n of names) {
    if (!byStation.has(n)) {
      console.warn(`parser station name mismatch: expected ${n}, got ${[...byStation.keys()].join(', ')}`);
    }
  }

  const getDeps = (station, toName, day) => {
    const rec = byStation.get(station);
    if (!rec) return [];
    const dir = rec.directions.find((d) => d.to === toName);
    return dir ? dir[day] : [];
  };

  const directions = [
    {key: 'down', directionId: '0', order: names, to: '勝川'},
    {key: 'up', directionId: '1', order: names.slice().reverse(), to: '枇杷島'},
  ];
  const trips = [];
  for (const day of ['weekday', 'holiday']) {
    const serviceId = day === 'weekday' ? 'JOHSEN_WEEKDAY' : 'JOHSEN_HOLIDAY';
    for (const dir of directions) {
      const deps = dir.order.map((name) => getDeps(name, dir.to, day));
      const res = reconstructTrips(dir.order, deps, {maxGap: 25});
      const endCounts = {};
      for (const t of res.trips) {
        const k = t.stops[0].name + '→' + t.stops[t.stops.length - 1].name;
        endCounts[k] = (endCounts[k] || 0) + 1;
      }
      console.log(
        `${dir.key} ${day}: counts=${JSON.stringify(res.counts)} gaps=${JSON.stringify(
          res.segGap.map((g) => Math.round(g * 10) / 10),
        )} trips=${res.trips.length} ends=${JSON.stringify(endCounts)}`,
      );
      for (const trip of res.trips) {
        trips.push({
          routeId: 'JOHSEN',
          serviceId,
          directionId: dir.directionId,
          headsign: trip.stops[trip.stops.length - 1].name,
          stops: trip.stops,
        });
      }
    }
  }

  const coords = resolveSequenceCoords([names], {operatorPattern: /東海交通/});
  writeSimpleFeed({
    dirName: 'johoku',
    prefix: 'JOHSEN',
    agencyId: 'JOHSEN',
    agencyName: 'JR東海交通事業',
    agencyUrl: 'https://tkj-i.co.jp/',
    routes: [
      {route_id: 'JOHSEN', shortName: '城北線', longName: 'JR東海交通事業城北線', routeType: '2'},
    ],
    stopsOrdered: names,
    coords,
    trips,
    feedVersion: '城北線 公式駅時刻表PDF（2025.3.15改正・2026-12-18取得）を元に生成',
    attributionLines: [
      '本GTFSデータは、JR東海交通事業公式サイト「城北線 時刻表・運賃」の駅別時刻表PDF',
      'https://tkj-i.co.jp/johoku-line/timetable/',
      'を解析・変換して作成した非公式データです（2025.3.15改正、取得日: 2026-12-18）。',
      'JR東海交通事業および関係機関とは提携・承認関係はありません。',
      '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
      '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    ],
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
