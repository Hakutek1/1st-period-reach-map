import path from 'node:path';
import {RAW_ROOT, fetchCached, makeCoordResolver, writeFeed} from './lib.mjs';
import {reconstructTrips} from '../aichi-rail/common.mjs';

const STATIONS = [
  ['ogaki', '大垣'], ['higashiogaki', '東大垣'], ['yokoya', '横屋'], ['jukujo', '十九条'],
  ['mieji', '美江寺'], ['kitagatamakuwa', '北方真桑'], ['moreragifu', 'モレラ岐阜'],
  ['itonuki', '糸貫'], ['motosu', '本巣'], ['oribe', '織部'], ['kochibora', '木知原'],
  ['tanigumiguchi', '谷汲口'], ['komi', '神海'], ['takashina', '高科'], ['nabera', '鍋原'],
  ['hinata', '日当'], ['takao', '高尾'], ['midori', '水鳥'], ['tarumi', '樽見'],
];
const coords = makeCoordResolver({}, [35.5, 136.6]);
const idxByName = new Map(STATIONS.map(([, n], i) => [n, i]));

function parsePage(html) {
  const start = html.indexOf('class="box-timetable"');
  if (start < 0) return {};
  const block = html.slice(start, html.indexOf('</section>', start) < 0 ? undefined : html.indexOf('</section>', start));
  const out = {down: [], up: []};
  const listRe = /<div class="box-list">([\s\S]*?)(?=<div class="box-list">|<\/div>\s*<\/div>)/g;
  let lm;
  while ((lm = listRe.exec(block))) {
    const h3 = lm[1].match(/<h3[^>]*>([\s\S]*?)<\/h3>/);
    if (!h3) continue;
    const h = h3[1].replace(/<[^>]+>/g, '').trim();
    const dir = h.startsWith('樽見') ? 'down' : h.startsWith('大垣') ? 'up' : null;
    if (!dir) continue;
    const items = [];
    const chunks = lm[1].split(/(?=<p class="hour">)/).slice(1);
    for (const chunk of chunks) {
      const hm = chunk.match(/<p class="hour">(\d{1,2})<\/p>/);
      if (!hm) continue;
      const hour = Number(hm[1]);
      const minRe = /<li([^>]*)>([\s\S]*?)<\/li>/g;
      let mm;
      while ((mm = minRe.exec(chunk))) {
        const attrs = mm[1];
        const inner = mm[2];
        const tm = inner.match(/>\s*(\d{1,2})\s*</);
        if (!tm) continue;
        const destM = inner.match(/class="direction">([^<]+)</);
        const colorM = inner.match(/color:\s*([^;"']+)/);
        const holidayOnly = /class="[^"]*holiday/.test(attrs) || (colorM && /^(#e|red|rgb\(2)/i.test(colorM[1].trim()));
        const minutes = hour * 60 + Number(tm[1]);
        items.push({minutes, dest: destM ? destM[1].trim() : null, holidayOnly});
      }
    }
    out[dir].push(...items);
  }
  return out;
}

function trimTrip(trip, firstDep) {
  const last = trip.stops[trip.stops.length - 1];
  let dest = firstDep?.dest;
  let destIdx = dest && idxByName.has(dest) ? idxByName.get(dest) : null;
  const firstIdx = idxByName.get(trip.stops[0].name);
  if (destIdx === null) return trip;
  // stop list order can be down (ascending) or up (descending)
  const ascending = trip.stops.length > 1 && idxByName.get(trip.stops[1].name) > firstIdx;
  const trimmed = trip.stops.filter((s) => (ascending ? idxByName.get(s.name) <= destIdx : idxByName.get(s.name) >= destIdx));
  return {...trip, stops: trimmed};
}

async function main() {
  const deps = {};
  for (const dir of ['down', 'up']) deps[dir] = {weekday: [], holiday: [], destMaps: []};
  for (let i = 0; i < STATIONS.length; i++) {
    const [slug, name] = STATIONS[i];
    const html = await fetchCached(`https://tarumi-railway.com/station/${slug}/`, path.join(RAW_ROOT, 'tarumi', `${slug}.html`));
    if (!html.includes(name)) throw new Error(`tarumi station name mismatch ${slug}`);
    const {down, up} = parsePage(html);
    for (const [dir, arr] of [['down', down], ['up', up]]) {
      deps[dir].weekday[i] = arr.filter((x) => !x.holidayOnly).map((x) => x.minutes);
      deps[dir].holiday[i] = arr.map((x) => x.minutes);
      const map = new Map();
      for (const x of arr) map.set(`${x.minutes}|${name}`, x.dest);
      deps[dir].destMaps[i] = map;
    }
    console.log(`[${i + 1}] ${name}: down wd=${deps.down.weekday[i].length} hd=${deps.down.holiday[i].length} | up wd=${deps.up.weekday[i].length} hd=${deps.up.holiday[i].length}`);
  }
  const seqDown = STATIONS.map((s) => s[1]);
  const seqUp = seqDown.slice().reverse();
  const stopList = STATIONS.map(([, name], i) => {
    const c = coords(name);
    return {id: `TARUMI_S${String(i + 1).padStart(2, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  const stopId = new Map(STATIONS.map(([, name], i) => [name, `TARUMI_S${String(i + 1).padStart(2, '0')}`]));
  const trips = [];
  let n = 0;
  for (const [serviceKey, serviceId] of [['weekday', 'TARUMI_WEEKDAY'], ['holiday', 'TARUMI_HOLIDAY']]) {
    for (const [dir, seq, depArr] of [
      ['down', seqDown, deps.down[serviceKey]],
      ['up', seqUp, deps.up[serviceKey].slice().reverse()],
    ]) {
      const res = reconstructTrips(seq, depArr, {maxGap: 25});
      const gaps = res.segGap.map((g) => Math.round(g * 10) / 10);
      let kept = 0;
      for (const t of res.trips) {
        const first = t.stops[0];
        const stationIdx = idxByName.get(first.name);
        const dest = deps[dir].destMaps[stationIdx]?.get(`${first.minutes}|${first.name}`);
        const trimmed = trimTrip(t, {dest});
        if (trimmed.stops.length < 2) continue;
        let ok = true;
        for (let k = 1; k < trimmed.stops.length; k++) if (trimmed.stops[k].minutes <= trimmed.stops[k - 1].minutes) ok = false;
        if (!ok) continue;
        n++; kept++;
        trips.push({
          id: `TARUMI_T${String(n).padStart(4, '0')}`, routeId: 'TARUMI', serviceId, directionId: dir === 'down' ? '0' : '1',
          headsign: trimmed.stops[trimmed.stops.length - 1].name,
          stops: trimmed.stops.map((s) => ({stopId: stopId.get(s.name), minutes: s.minutes})),
        });
      }
      console.log(`${serviceKey} ${dir}: gaps=${gaps.join(',')} raw=${res.trips.length} kept=${kept}`);
    }
  }
  writeFeed({
    dirName: 'tarumi',
    feedVersion: '20261224_樽見鉄道',
    stopList,
    routes: [{id: 'TARUMI', agencyId: 'TR', agencyName: '樽見鉄道', agencyUrl: 'https://tarumi-railway.com/', shortName: '樽見線', longName: '樽見鉄道 樽見線 大垣↔樽見', routeType: 2}],
    calendar: [
      {id: 'TARUMI_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
      {id: 'TARUMI_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
    ],
    trips,
    attribution: [
      '樽見鉄道 樽見線 時刻表',
      '出典: 樽見鉄道公式サイト 時刻表・駅情報 https://tarumi-railway.com/station/',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は樽見鉄道株式会社に帰属します。',
    ],
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
