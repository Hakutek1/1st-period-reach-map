import fs from 'node:fs';
import path from 'node:path';
import {ROOT, fetchCached, writeFeed} from '../tokai-rail/lib.mjs';
import {resolveStationSequence} from '../tokai-rail/coord-utils.mjs';
import {buildTripsFromDeps} from './trip-builder.mjs';

const BASE = 'https://www2.city.kyoto.lg.jp/kotsu/tikadia/hyperdia';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'kyoto-subway');
const CACHE = path.join(RAW, 'cache');
const REPORT_PATH = path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'kyoto-subway-build.json');

const LINES = [
  {routeId: 'KYOTO_SUBWAY_KARASUMA', name: '烏丸線', prefix: 'K', page: 'line02.htm', anchor: [35.0628, 135.7609]},
  {routeId: 'KYOTO_SUBWAY_TOZAI', name: '東西線', prefix: 'T', page: 'line01.htm', anchor: [34.9333, 135.7960]},
];

const clean = (s) => {
  const decoded = String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '');
  return [...decoded]
    .filter((ch) => {
      const cp = ch.codePointAt(0);
      return !(cp >= 0xe0100 && cp <= 0xe01ef);
    })
    .join('')
    .replace(/\s+/g, '')
    .trim();
};
const norm = (s) => clean(s).normalize('NFKC').replace(/ヶ/g, 'ケ');
const ALIAS = {'椥辻': '椥辻'};

function parseLinePage(html, line) {
  const stations = [];
  const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  for (const row of rows) {
    if (!row.includes('ekinum/')) continue;
    const codes = [];
    for (const m of row.matchAll(/ekinum\/([a-z])(\d+)\.png/gi)) codes.push(`${m[1].toUpperCase()}${m[2]}`);
    for (const m of row.matchAll(/alt="([KT])(\d+)"/g)) codes.push(`${m[1]}${m[2]}`);
    const code = codes.find((c) => c.startsWith(line.prefix));
    const nm = /<span class="h3">([\s\S]*?)<\/span>/.exec(row);
    if (!code || !nm) continue;
    const name = clean(nm[1]);
    const links = {};
    for (const m of row.matchAll(/<a[^>]+href="([^"]+\.htm)"[^>]+title="([^"]*)"/g)) {
      const title = m[2];
      if (!title.includes('時刻表')) continue;
      if (title.includes('上り')) links.up = m[1];
      else if (title.includes('下り')) links.down = m[1];
    }
    const idx = Number(code.slice(1));
    stations.push({code, idx, name, links});
  }
  stations.sort((a, b) => a.idx - b.idx);
  return stations;
}

function parseKyotoTimetable(html) {
  const out = {weekday: [], holiday: [], revision: '', legends: []};
  const rev = /id="pcttdate"[^>]*>([^<]+)</.exec(html);
  if (rev) out.revision = clean(rev[1]);
  const leg = /備考([\s\S]*?)<div class="text-right"/.exec(html);
  if (leg) out.legends = [clean(leg[1])];
  for (const m of html.matchAll(/<tr class="time (wektime|holtime)">([\s\S]*?)<\/tr>/g)) {
    const svc = m[1] === 'wektime' ? 'weekday' : 'holiday';
    const hourM = /<h3[^>]*>(\d+)<\/h3>/.exec(m[2]);
    if (!hourM) continue;
    let hour = Number(hourM[1]);
    if (out[svc].length && hour < out[svc].at(-1).hour) hour += 24;
    const spans = [...m[2].matchAll(/<span data-no="\d+" class="disptn(?:wek|hol)">([\s\S]*?)<\/span>/g)];
    for (const sp of spans) {
      const txt = clean(sp[1]);
      const mm = /(\d{1,2})/.exec(txt);
      if (!mm) continue;
      const minute = Number(mm[1]);
      if (minute < 0 || minute > 59) continue;
      out[svc].push({minutes: hour * 60 + minute, hour, minute, marker: txt.replace(mm[1], '')});
    }
  }
  out.weekday.sort((a, b) => a.minutes - b.minutes);
  out.holiday.sort((a, b) => a.minutes - b.minutes);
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
  const KYOTO_RE = /京都市交通局|京都市営地下鉄|京都市地下鉄/;
  const candidatesFor = (name) => {
    const key = norm(ALIAS[name] || name);
    const all = coordIndex.get(key) || [];
    const om = all.filter((c) => KYOTO_RE.test(`${c.operator} ${c.network}`));
    return om.length ? om : all;
  };

  const routes = [];
  const stopList = [];
  const allTrips = [];
  const report = {generatedAt: new Date().toISOString(), lines: {}, coordinatePicks: [], warnings: []};
  let seq = 0;
  const nextTripSeq = () => ++seq;

  for (const line of LINES) {
    const lineHtml = await fetchCached(`${BASE}/${line.page}`, path.join(CACHE, `line_${line.prefix}.html`));
    const stations = parseLinePage(lineHtml, line);
    if (!stations.length) throw new Error(`Kyoto line ${line.name}: no stations parsed`);
    for (const s of stations) {
      if (!s.links.up && !s.links.down) report.warnings.push(`no timetable links: ${line.name} ${s.code} ${s.name}`);
    }
    const names = stations.map((s) => s.name);
    const {byName, picks} = resolveStationSequence(names, (n) => candidatesFor(n), {
      anchor: {lat: line.anchor[0], lon: line.anchor[1]},
      maxJumpKm: 12,
      keyOf: norm,
    });
    for (const p of picks) if (p.candidates > 1) report.coordinatePicks.push({...p, line: line.name});
    const withCoords = stations.map((s, i) => {
      const c = byName.get(s.name);
      return {...s, stopId: `${line.routeId}_${s.code}`, lat: c.lat, lon: c.lon};
    });
    for (const s of withCoords) stopList.push({id: s.stopId, name: s.name, lat: s.lat, lon: s.lon});
    routes.push({
      id: line.routeId,
      agencyId: 'kyoto_subway',
      agencyName: '京都市交通局',
      agencyUrl: 'https://www2.city.kyoto.lg.jp/kotsu/',
      shortName: line.name,
      longName: `${line.name}（${withCoords[0].name}〜${withCoords.at(-1).name}）`,
      routeType: 1,
    });

    const timetables = {};
    for (const s of withCoords) {
      for (const dir of ['up', 'down']) {
        if (!s.links[dir]) continue;
        const file = path.join(CACHE, `tt_${s.code}_${dir}.html`);
        const html = await fetchCached(`${BASE}/${s.links[dir]}`, file);
        timetables[`${s.code}|${dir}`] = parseKyotoTimetable(html);
      }
    }
    report.lines[line.name] = {stationCount: withCoords.length, stations: withCoords.map((s) => `${s.code}:${s.name}`), tripDirections: {}, revisions: [...new Set(Object.values(timetables).map((t) => t.revision).filter(Boolean))]};

    for (const service of ['weekday', 'holiday']) {
      for (const dir of ['up', 'down']) {
        const ordering = dir === 'up' ? 'desc' : 'asc';
        const order = ordering === 'asc' ? withCoords : withCoords.slice().reverse();
        const n = order.length;
        const destName = order.at(-1).name;
        const skipped = {};
        const depsByPos = order.map((s, pos) => {
          if (pos >= n - 1) return [];
          const tt = timetables[`${s.code}|${dir}`];
          if (!tt) return [];
          const out = [];
          for (const r of tt[service]) {
            let destStation = destName;
            if (line.prefix === 'T') {
              if (r.marker.includes('浜')) destStation = '御陵';
              else if (r.marker.includes('市')) destStation = '京都市役所前';
            }
            const ascIdx = withCoords.findIndex((x) => x.name === destStation);
            const destPos = ordering === 'asc' ? ascIdx : n - 1 - ascIdx;
            const rawDest = r.marker.includes('浜') ? 'びわ湖浜大津' : destStation;
            if (destPos <= pos || ascIdx < 0) {
              const key = `${s.code}|${r.marker || '無印'}|${destStation}`;
              skipped[key] = (skipped[key] || 0) + 1;
              continue;
            }
            out.push({
              minutes: r.minutes,
              rawDest,
              destKey: destStation,
              destPos,
              marker: r.marker,
            });
          }
          return out;
        });
        const res = buildTripsFromDeps({
          stations: order.map((s) => ({stopId: s.stopId, name: s.name})),
          depsByPos,
          routeId: line.routeId,
          serviceId: `kyoto_subway_${service}`,
          directionId: dir === 'up' ? '1' : '0',
          idPrefix: `KYOTO_${line.prefix}_${service}_${dir}`,
          nextTripSeq,
        });
        allTrips.push(...res.trips);
        report.lines[line.name].tripDirections[`${service}_${dir}`] = {
          ordering,
          destination: destName,
          departures: depsByPos.reduce((a, x) => a + x.length, 0),
          created: res.created,
          trips: res.trips.length,
          segTimes: res.segTimes,
          unmatchedCloses: res.unmatchedCloses,
          unmatchedByStation: res.unmatchedByStation,
          skippedDepartures: skipped,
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
    dirName: 'kyoto_subway',
    stopList,
    routes,
    calendar: [
      {id: 'kyoto_subway_weekday', days: [1, 1, 1, 1, 1, 0, 0], start: '20260101', end: '20271231'},
      {id: 'kyoto_subway_holiday', days: [0, 0, 0, 0, 0, 1, 1], start: '20260101', end: '20271231'},
    ],
    trips: allTrips,
    attribution: [
      '京都市営地下鉄GTFS（非公式変換）',
      '出典: 京都市交通局「京都市営地下鉄時刻表 ハイパー地下鉄ダイヤ」 https://www2.city.kyoto.lg.jp/kotsu/tikadia/tikatime.htm',
      '取得日: 2026-12-24',
      '烏丸線の近鉄線直通列車は竹田駅以遠を省略。東西線の京阪京津線直通列車は太秦天神川駅〜御陵駅間の地下鉄線内のみ収録。',
      '時刻・路線情報の権利は京都市交通局に帰属します。本ファイルは公式GTFSではありません。',
    ],
    feedVersion: 'kyoto-subway-2026',
    startDate: '20260101',
    endDate: '20271231',
  });

  report.totalTrips = allTrips.length;
  report.totalStopTimes = allTrips.reduce((a, t) => a + t.stops.length, 0);
  report.stops = stopList.length;
  report.badTrips = bad.slice(0, 20);
  report.badCount = bad.length;
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({lines: Object.fromEntries(Object.entries(report.lines).map(([k, v]) => [k, {stations: v.stationCount, trips: Object.values(v.tripDirections).reduce((a, x) => a + x.trips, 0), directions: v.tripDirections}])), totalTrips: report.totalTrips, stops: report.stops, badCount: report.badCount, warnings: report.warnings}, null, 2));
  if (bad.length) throw new Error(`bad trips: ${bad.length}`);
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
