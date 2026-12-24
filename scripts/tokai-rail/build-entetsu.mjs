import path from 'node:path';
import {RAW_ROOT, fetchCached, makeCoordResolver, writeFeed} from './lib.mjs';
import {reconstructTrips} from '../aichi-rail/common.mjs';

const STATIONS = [
  ['shinhamamatsu', '新浜松'], ['daiichi-dori', '第一通り'], ['enshubyoin', '遠州病院'],
  ['hachiman', '八幡'], ['sukenobu', '助信'], ['hikuma', '曳馬'], ['kamijima', '上島'],
  ['jidosyagakkomae', '自動車学校前'], ['saginomiya', 'さぎの宮'], ['sekishi', '積志'],
  ['nishigasaki', '西ヶ崎'], ['komatsu', '遠州小松'], ['hamakita', '浜北'],
  ['misonochuokoen', '美薗中央公園'], ['kobayashi', '遠州小林'], ['shibamoto', '遠州芝本'],
  ['gansuiji', '遠州岩水寺'], ['nishikajima', '西鹿島'],
];
const coords = makeCoordResolver(
  {
    西ヶ崎: [34.776757, 137.773843],
    遠州小林: [34.808232, 137.795494],
    遠州芝本: [34.823355, 137.798565],
    遠州岩水寺: [34.834462, 137.801144],
  },
  [34.77, 137.75],
);

function parseRows(html) {
  const start = html.indexOf('class="timetable"');
  if (start < 0) throw new Error('timetable container not found');
  const chunks = html.slice(start).split(/(?=<div class="timetable-row )/).slice(1);
  const up = [], down = [];
  for (const ch of chunks) {
    const hm = ch.match(/timetable-row__hour[^>]*>(\d+)</);
    if (!hm) continue;
    let hour = Number(hm[1]);
    if (hour < 4) hour += 24;
    const cells = ch.split('timetable-row__cell--minutes').slice(1, 3);
    const get = (cell) => [...(cell || '').matchAll(/station-time__value[^>]*>([^<]*)</g)].map((m) => m[1].trim()).filter((v) => /^\d{1,2}$/.test(v)).map((v) => hour * 60 + Number(v));
    up.push(...get(cells[0]));
    down.push(...get(cells[1]));
  }
  return {up, down};
}

async function main() {
  const upDeps = new Array(STATIONS.length).fill(null).map(() => []);
  const downDeps = new Array(STATIONS.length).fill(null).map(() => []);
  for (let i = 0; i < STATIONS.length; i++) {
    const [slug, name] = STATIONS[i];
    const url = `https://train.entetsu.co.jp/station/${slug}/timetable`;
    const html = await fetchCached(url, path.join(RAW_ROOT, 'entetsu', `${slug}.html`));
    const title = (html.match(/<title>([^<]+)<\/title>/) || [])[1] || '';
    if (!title.includes(name)) throw new Error(`station name mismatch ${slug}: ${title}`);
    const {up, down} = parseRows(html);
    upDeps[i] = [...new Set(up)].sort((a, b) => a - b);
    downDeps[i] = [...new Set(down)].sort((a, b) => a - b);
    console.log(`[${i + 1}] ${name}: up=${upDeps[i].length} down=${downDeps[i].length}`);
  }
  const seqDown = STATIONS.map((s) => s[1]);
  const seqUp = seqDown.slice().reverse();
  const downTrips = reconstructTrips(seqDown, downDeps, {maxGap: 12});
  const upTrips = reconstructTrips(seqUp, upDeps.slice().reverse(), {maxGap: 12});
  console.log('down seg gaps', downTrips.segGap.map((g) => Math.round(g * 10) / 10), 'trips', downTrips.trips.length);
  console.log('up seg gaps', upTrips.segGap.map((g) => Math.round(g * 10) / 10), 'trips', upTrips.trips.length);
  const stopList = STATIONS.map(([, name], i) => {
    const c = coords(name);
    return {id: `ENTETSU_S${String(i + 1).padStart(3, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  const stopId = new Map(STATIONS.map(([, name], i) => [name, `ENTETSU_S${String(i + 1).padStart(3, '0')}`]));
  const trips = [];
  let n = 0;
  for (const t of downTrips.trips) {
    n++;
    trips.push({id: `ENTETSU_T${String(n).padStart(4, '0')}`, routeId: 'ENTETSU', serviceId: 'ENTETSU_DAILY', directionId: '0', headsign: t.stops[t.stops.length - 1].name, stops: t.stops.map((s) => ({stopId: stopId.get(s.name), minutes: s.minutes}))});
  }
  for (const t of upTrips.trips) {
    n++;
    trips.push({id: `ENTETSU_T${String(n).padStart(4, '0')}`, routeId: 'ENTETSU', serviceId: 'ENTETSU_DAILY', directionId: '1', headsign: t.stops[t.stops.length - 1].name, stops: t.stops.map((s) => ({stopId: stopId.get(s.name), minutes: s.minutes}))});
  }
  writeFeed({
    dirName: 'entetsu',
    feedVersion: '20261224_遠州鉄道',
    stopList,
    routes: [{id: 'ENTETSU', agencyId: 'ETT', agencyName: '遠州鉄道', agencyUrl: 'https://train.entetsu.co.jp/', shortName: '遠鉄電車', longName: '遠州鉄道 鉄道線 新浜松↔西鹿島', routeType: 2}],
    calendar: [{id: 'ENTETSU_DAILY', days: ['1', '1', '1', '1', '1', '1', '1']}],
    trips,
    attribution: [
      '遠州鉄道 鉄道線 時刻表',
      '出典: 遠鉄電車公式サイト 各駅の時刻表 https://train.entetsu.co.jp/station',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は遠州鉄道株式会社に帰属します。',
    ],
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
