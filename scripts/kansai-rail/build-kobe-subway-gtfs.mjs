import fs from 'node:fs';
import path from 'node:path';
import {ROOT, fetchCached, writeFeed} from '../tokai-rail/lib.mjs';
import {resolveStationSequence} from '../tokai-rail/coord-utils.mjs';
import {buildTripsFromDeps} from './trip-builder.mjs';

const BASE = 'https://kotsu.city.kobe.lg.jp/subway/timetable1';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'kobe-subway');
const CACHE = path.join(RAW, 'cache');
const REPORT_PATH = path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'kobe-subway-build.json');

const S_STATIONS = [
  ['S01', '谷上', 'tanigami'], ['S02', '新神戸', 'shinkobe'], ['S03', '三宮', 'sannomiya'], ['S04', '県庁前', 'kenchomae'],
  ['S05', '大倉山', 'okurayama'], ['S06', '湊川公園', 'minatogawakoen'], ['S07', '上沢', 'kamisawa'], ['S08', '長田', 'nagata'],
  ['S09', '新長田', 's-shinnagata'], ['S10', '板宿', 'itayado'], ['S11', '妙法寺', 'myohoji'], ['S12', '名谷', 'myodani'],
  ['S13', '総合運動公園', 'sogoundokoen'], ['S14', '学園都市', 'gakuentoshi'], ['S15', '伊川谷', 'ikawadani'],
  ['S16', '西神南', 'seishinminami'], ['S17', '西神中央', 'seishinchuo'],
];
const K_STATIONS = [
  ['K01', '三宮・花時計前', 'sannomiya-hanadokeimae'], ['K02', '旧居留地・大丸前', 'kyukyoryuchi-daimarumae'],
  ['K03', 'みなと元町', 'minatomotomachi'], ['K04', 'ハーバーランド', 'harborland'], ['K05', '中央市場前', 'chuoichibamae'],
  ['K06', '和田岬', 'wadamisaki'], ['K07', '御崎公園', 'misakikoen'], ['K08', '苅藻', 'karumo'],
  ['K09', '駒ヶ林', 'komagabayashi'], ['K10', '新長田', 'k-shinnagata'],
];
const LINES = [
  {routeId: 'KOBE_SUBWAY_SEISHIN_YAMATE', name: '西神・山手線・北神線', prefix: 'S', stations: S_STATIONS, anchor: [34.761, 135.166]},
  {routeId: 'KOBE_SUBWAY_KAIGAN', name: '海岸線', prefix: 'K', stations: K_STATIONS, anchor: [34.691, 135.195]},
];

const decode = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const strip = (s) => decode(s).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => strip(s).normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ');
const stripNoSpace = (s) => decode(s).replace(/<[^>]+>/g, '').replace(/[\s　]/g, '');

function parseLegendText(text) {
  const map = {};
  const clean = strip(text);
  for (const m of clean.matchAll(/([●▼■▲◆★☆◎○△□◇▼▽]|無印)\s*[：:]\s*([^（(]+?)行/g)) {
    map[m[1] === '無印' ? '無印' : m[1]] = m[2].replace(/\s+/g, '').trim();
  }
  return map;
}

function pageHasDirections(html) {
  return html.includes('route-destination__tabitem');
}

function parseKobeStationPage(html, line, stations) {
  const labels = [...html.matchAll(/class="route-destination__btn[^"]*"[^>]*>\s*<button>([\s\S]*?)<\/button>/g)].map((m) => strip(m[1]));
  const blocks = [];
  const starts = [...html.matchAll(/<div class="route-destination__tabitem js-tab-item[^"]*">/g)].map((m) => m.index);
  for (let i = 0; i < starts.length; i++) {
    blocks.push(html.slice(starts[i], starts[i + 1] ?? html.length));
  }
  const out = [];
  const seenLabels = new Set();
  for (let bi = 0; bi < Math.min(blocks.length, labels.length); bi++) {
    const block = blocks[bi];
    const label = labels[bi] || '';
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    const legend = parseLegendText((/<div class="box">([\s\S]*?)<\/div>/.exec(block) || [])[1] || '');
    const tables = [...block.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((m) => m[1]);
    for (let ti = 0; ti < tables.length; ti++) {
      const service = ti === 0 ? 'weekday' : 'holiday';
      const records = [];
      let lastHour = -1;
      for (const rm of tables[ti].matchAll(/<tr>\s*<td[^>]*>(\d+)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g)) {
        let hour = Number(rm[1]);
        if (hour < lastHour) hour += 24;
        lastHour = hour;
        const cell = strip(rm[2]);
        for (const tok of cell.replace(/　/g, ' ').split(/\s+/).filter(Boolean)) {
          const tm = /^([^\d]*)(\d{1,2})$/.exec(tok);
          if (!tm) continue;
          let symbol = tm[1] || '';
          symbol = symbol.replace(/□/g, '');
          if (!symbol) symbol = '無印';
          const minute = Number(tm[2]);
          if (minute < 0 || minute > 59) continue;
          records.push({minutes: hour * 60 + minute, symbol, minute});
        }
      }
      records.sort((a, b) => a.minutes - b.minutes);
      out.push({label, legend, service, records});
    }
  }
  return out;
}

async function main() {
  fs.mkdirSync(CACHE, {recursive: true});
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});
  const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));
  const coordIndex = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!coordIndex.has(k)) coordIndex.set(k, []);
    coordIndex.get(k).push({lat: Number(o.lat), lon: Number(o.lon), operator: o.operator || '', network: o.network || ''});
  }
  const KOBE_RE = /神戸市交通局|神戸市営地下鉄|神戸市地下鉄/;
  const candidatesFor = (name) => {
    const key = norm(name);
    const all = coordIndex.get(key) || [];
    const om = all.filter((c) => KOBE_RE.test(`${c.operator} ${c.network}`));
    return om.length ? om : all;
  };

  const routes = [];
  const stopList = [];
  const allTrips = [];
  const report = {generatedAt: new Date().toISOString(), lines: {}, coordinatePicks: [], warnings: [], unknownSymbols: {}};
  let seq = 0;
  const nextTripSeq = () => ++seq;

  for (const line of LINES) {
    const stations = line.stations.map(([code, name, slug], idx) => ({code, name, slug, idx}));
    const names = stations.map((s) => s.name);
    const {byName, picks} = resolveStationSequence(names, (n) => candidatesFor(n), {
      anchor: {lat: line.anchor[0], lon: line.anchor[1]},
      maxJumpKm: 12,
      keyOf: norm,
    });
    for (const p of picks) if (p.candidates > 1) report.coordinatePicks.push({...p, line: line.name});
    const withCoords = stations.map((s) => {
      const c = byName.get(s.name);
      return {...s, stopId: `${line.routeId}_${s.code}`, lat: c.lat, lon: c.lon};
    });
    for (const s of withCoords) stopList.push({id: s.stopId, name: s.name, lat: s.lat, lon: s.lon});
    routes.push({
      id: line.routeId,
      agencyId: 'kobe_subway',
      agencyName: '神戸市交通局',
      agencyUrl: 'https://kotsu.city.kobe.lg.jp/subway/',
      shortName: line.name,
      longName: `${line.name}（${withCoords[0].name}〜${withCoords.at(-1).name}）`,
      routeType: 1,
    });

    const stationPages = {};
    for (const s of withCoords) {
      const file = path.join(CACHE, `station_${s.slug}.html`);
      const html = await fetchCached(`${BASE}/${s.slug}/`, file);
      stationPages[s.code] = parseKobeStationPage(html, line, withCoords);
    }

    const deps = {weekday: {asc: [], desc: []}, holiday: {asc: [], desc: []}};
    // deps[service][orientation][pos] = array
    for (const service of ['weekday', 'holiday']) {
      for (const ori of ['asc', 'desc']) {
        deps[service][ori] = Array.from({length: withCoords.length}, () => []);
      }
    }
    for (const s of withCoords) {
      for (const entry of stationPages[s.code] || []) {
        const lab = entry.label.replace(/方面行き$/, '').replace(/方面行$/, '').replace(/方面$/, '');
        const tokens = lab.split(/[・／/]/).map((t) => norm(t)).filter(Boolean);
        const matchedIdx = [];
        for (const t of tokens) {
          let idx = withCoords.findIndex((x) => norm(x.name) === t);
          if (idx < 0) idx = withCoords.findIndex((x) => norm(x.name).includes(t) || t.includes(norm(x.name)));
          if (idx >= 0) matchedIdx.push(idx);
        }
        let orientation = null;
        if (matchedIdx.length && matchedIdx.every((i) => i > s.idx)) orientation = 'asc';
        else if (matchedIdx.length && matchedIdx.every((i) => i < s.idx)) orientation = 'desc';
        else if (matchedIdx.length) {
          const up = matchedIdx.filter((i) => i > s.idx).length;
          const down = matchedIdx.filter((i) => i < s.idx).length;
          orientation = up >= down ? 'asc' : 'desc';
        }
        if (!orientation) {
          report.warnings.push(`cannot determine orientation: ${line.name} ${s.code} ${entry.label}`);
          orientation = line.prefix === 'S' ? (s.idx <= 8 ? 'asc' : 'desc') : (s.idx <= 4 ? 'asc' : 'desc');
        }
        const defaultDest = orientation === 'asc' ? withCoords.at(-1).name : withCoords[0].name;
        for (const rec of entry.records) {
          let destName = entry.legend[rec.symbol];
          if (!destName) {
            if (rec.symbol !== '無印' && rec.symbol !== '●' && rec.symbol !== '▼' && rec.symbol !== '■') {
              const key = `${line.prefix}|${rec.symbol}`;
              report.unknownSymbols[key] = (report.unknownSymbols[key] || 0) + 1;
            }
            destName = entry.legend['無印'] || defaultDest;
          }
          if (destName === '御崎公園') destName = '御崎公園';
          let destIdx = withCoords.findIndex((x) => norm(x.name) === norm(destName));
          if (destIdx < 0) destIdx = withCoords.findIndex((x) => norm(x.name).includes(norm(destName)) || norm(destName).includes(norm(x.name)));
          if (destIdx < 0) {
            report.warnings.push(`unknown destination: ${line.name} ${s.code} ${entry.label} ${destName}`);
            continue;
          }
          deps[entry.service][orientation][s.idx].push({
            minutes: rec.minutes,
            destIdx,
            destName: withCoords[destIdx].name,
            rawDest: withCoords[destIdx].name,
            symbol: rec.symbol,
          });
        }
      }
    }

    report.lines[line.name] = {stationCount: withCoords.length, stations: withCoords.map((s) => `${s.code}:${s.name}`), tripDirections: {}};
    for (const service of ['weekday', 'holiday']) {
      for (const ori of ['asc', 'desc']) {
        const order = ori === 'asc' ? withCoords : withCoords.slice().reverse();
        const n = order.length;
        const depsByPos = order.map((s, pos) => deps[service][ori][s.idx].map((d) => {
          const destPos = ori === 'asc' ? d.destIdx : n - 1 - d.destIdx;
          return {minutes: d.minutes, rawDest: d.rawDest, destKey: d.destName, destPos};
        }).filter((d) => d.destPos > pos));
        const res = buildTripsFromDeps({
          stations: order.map((s) => ({stopId: s.stopId, name: s.name})),
          depsByPos,
          routeId: line.routeId,
          serviceId: `kobe_subway_${service}`,
          directionId: ori === 'asc' ? '0' : '1',
          idPrefix: `KOBE_${line.prefix}_${service}_${ori}`,
          nextTripSeq,
        });
        allTrips.push(...res.trips);
        report.lines[line.name].tripDirections[`${service}_${ori}`] = {
          ordering: ori,
          departures: depsByPos.reduce((a, x) => a + x.length, 0),
          created: res.created,
          trips: res.trips.length,
          segTimes: res.segTimes,
          unmatchedCloses: res.unmatchedCloses,
          unmatchedByStation: res.unmatchedByStation,
        };
      }
    }
  }

  const bad = [];
  for (const t of allTrips) {
    if (t.stops.length < 2) bad.push({trip: t.id, issue: 'short'});
    for (let i = 1; i < t.stops.length; i++) {
      if (t.stops[i].minutes <= t.stops[i - 1].minutes) bad.push({trip: t.id, issue: 'non-monotonic', i});
      if (t.stops[i].stopId === t.stops[i - 1].stopId) bad.push({trip: t.id, issue: 'same-stop', i});
    }
  }

  writeFeed({
    dirName: 'kobe_subway',
    stopList,
    routes,
    calendar: [
      {id: 'kobe_subway_weekday', days: [1, 1, 1, 1, 1, 0, 0], start: '20260101', end: '20271231'},
      {id: 'kobe_subway_holiday', days: [0, 0, 0, 0, 0, 1, 1], start: '20260101', end: '20271231'},
    ],
    trips: allTrips,
    attribution: [
      '神戸市営地下鉄GTFS（非公式変換）',
      '出典: 神戸市交通局「地下鉄 時刻表」 https://kotsu.city.kobe.lg.jp/subway/timetable/',
      '取得日: 2026-12-24',
      '西神・山手線、北神線、海岸線を収録。',
      '時刻・路線情報の権利は神戸市交通局に帰属します。本ファイルは公式GTFSではありません。',
    ],
    feedVersion: 'kobe-subway-2026',
    startDate: '20260101',
    endDate: '20271231',
  });

  report.totalTrips = allTrips.length;
  report.totalStopTimes = allTrips.reduce((a, t) => a + t.stops.length, 0);
  report.stops = stopList.length;
  report.badCount = bad.length;
  report.badTrips = bad.slice(0, 20);
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({lines: Object.fromEntries(Object.entries(report.lines).map(([k, v]) => [k, {stations: v.stationCount, trips: Object.values(v.tripDirections).reduce((a, x) => a + x.trips, 0), directions: Object.fromEntries(Object.entries(v.tripDirections).map(([d, x]) => [d, {trips: x.trips, departures: x.departures, unmatched: x.unmatchedCloses}]))}])), totalTrips: report.totalTrips, stops: report.stops, badCount: report.badCount, warnings: report.warnings.slice(0, 10), unknownSymbols: report.unknownSymbols}, null, 2));
  if (bad.length) throw new Error(`bad trips: ${bad.length}`);
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
