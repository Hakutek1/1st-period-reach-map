import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {makeCandidatesFor, resolveRouteCoords} from './nankai-lib.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'shintetsu');
const parsed = JSON.parse(fs.readFileSync(path.join(RAW, 'parsed.json'), 'utf8'));

const ROUTES = [
  {
    id: 'ST_ARIMA',
    key: 'arima',
    names: [
      '新開地', '湊川', '長田', '丸山', '鵯越', '鈴蘭台', '北鈴蘭台', '山の街', '箕谷', '谷上', '花山', '大池',
      '神鉄六甲', '唐櫃台', '有馬口', '有馬温泉',
    ],
    shortName: '有馬線',
    longName: '神戸電鉄 有馬線（新開地〜有馬温泉・全列車）',
    anchor: [34.6771, 135.1686],
  },
  {
    id: 'ST_SANDA',
    key: 'sanda',
    names: [
      '新開地', '湊川', '長田', '丸山', '鵯越', '鈴蘭台', '北鈴蘭台', '山の街', '箕谷', '谷上', '花山', '大池',
      '神鉄六甲', '唐櫃台', '有馬口', '五社', '岡場', '田尾寺', '二郎', '道場南口', '神鉄道場', '横山', '三田本町', '三田',
    ],
    shortName: '有馬・三田線',
    longName: '神戸電鉄 有馬・三田線（新開地〜三田・全列車）',
    anchor: [34.6771, 135.1686],
  },
  {
    id: 'ST_AO',
    key: 'ao',
    names: [
      '新開地', '湊川', '長田', '丸山', '鵯越', '鈴蘭台', '鈴蘭台西口', '西鈴蘭台', '藍那', '木津', '木幡', '栄',
      '押部谷', '緑が丘', '広野ゴルフ場前', '志染', '恵比須', '三木上の丸', '三木', '大村', '樫山', '市場', '小野', '葉多', '粟生',
    ],
    shortName: '粟生線',
    longName: '神戸電鉄 粟生線（新開地〜粟生・全列車）',
    anchor: [34.6771, 135.1686],
  },
  {
    id: 'ST_KOU',
    key: 'kou',
    names: ['三田', '三田本町', '横山', 'フラワータウン', '南ウッディタウン', 'ウッディタウン中央'],
    shortName: '公園都市線',
    longName: '神戸電鉄 公園都市線（三田〜ウッディタウン中央・全列車）',
    anchor: [34.8884, 135.2303],
  },
];

const candidatesFor = makeCandidatesFor();
const sharedCoords = new Map();
const warnings = [];
const coordPicks = [];
const routeStops = {};
const routeIdx = new Map();
for (const route of ROUTES) {
  const {byName, picks} = resolveRouteCoords(route.names, route.anchor, sharedCoords, candidatesFor);
  routeStops[route.key] = route.names.map((name, i) => {
    const c = byName.get(name);
    return {id: `${route.id}_S${String(i + 1).padStart(3, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  routeIdx.set(route.key, new Map(route.names.map((n, i) => [n, i])));
  for (const p of picks) {
    if (p.candidates > 1) coordPicks.push({routeId: route.id, ...p});
    if (p.kmFromPrevious > 3.5) warnings.push({routeId: route.id, to: p.name, km: p.kmFromPrevious});
  }
}

const stopList = [];
const seenStop = new Set();
const routesOut = ROUTES.map((r) => {
  for (const s of routeStops[r.key]) {
    if (!seenStop.has(s.id)) { seenStop.add(s.id); stopList.push(s); }
  }
  return {
    id: r.id, agencyId: 'ST', agencyName: '神戸電鉄', agencyUrl: 'https://www.shintetsu.co.jp/',
    shortName: r.shortName, longName: r.longName, routeType: 2,
  };
});
const routeByKey = new Map(ROUTES.map((r) => [r.key, r]));

function assignRoute(tr) {
  if (tr.line_group === 'kou') return 'kou';
  if (tr.line_group === 'ao') return 'ao';
  if (tr.line_group === 'ari') {
    return tr.stops.some((s) => s.station === '有馬温泉') ? 'arima' : 'sanda';
  }
  throw new Error(`unknown line group ${tr.line_group}`);
}

const trips = [];
const stats = {};
const coverage = {};
const typeCounts = {};
const impossible = [];
let seq = 0;
for (const tr of parsed.trains) {
  const rkey = assignRoute(tr);
  const route = routeByKey.get(rkey);
  const idx = routeIdx.get(rkey);
  const key = `${route.id}|${tr.day}|${tr.direction}`;
  stats[key] ??= {trips: 0, stopTimes: 0, types: {}, skippedStops: 0};
  coverage[key] ??= new Set();
  typeCounts[tr.type] = (typeCounts[tr.type] ?? 0) + 1;

  let prevIdx = -1;
  let prevDep = -Infinity;
  const tripStops = [];
  const reversed = (tr.direction === 'up' && rkey !== 'kou') || (tr.direction === 'down' && rkey === 'kou');
  const effIdx = (fwd) => (reversed ? route.names.length - 1 - fwd : fwd);
  let firstEff = null, lastEff = null;
  for (const s of tr.stops) {
    const i = idx.get(s.station);
    if (i === undefined) { impossible.push({trip: tr.file, reason: `station ${s.station} not on route ${route.id}`}); break; }
    const ei = effIdx(i);
    if (ei <= prevIdx) { impossible.push({trip: tr.file, reason: `order violation ${s.station} on ${route.id}`}); break; }
    if (s.arr < prevDep) { impossible.push({trip: tr.file, reason: `time backwards at ${s.station}`}); break; }
    prevIdx = ei;
    if (firstEff === null) firstEff = ei;
    lastEff = ei;
    prevDep = s.dep;
    tripStops.push({
      stopId: routeStops[rkey][i].id,
      arrivalMinutes: s.arr,
      departureMinutes: s.dep,
    });
  }
  if (tripStops.length !== tr.stops.length) continue;
  if (tr.type === '普通') {
    if (lastEff - firstEff + 1 !== tr.stops.length) {
      warnings.push({type: '普通に通過駅あり', file: tr.file, origin: tr.origin, destination: tr.destination, n: tr.stops.length});
    }
  }
  seq++;
  const dirId = rkey === 'kou' ? (tr.direction === 'up' ? '0' : '1') : (tr.direction === 'up' ? '1' : '0');
  trips.push({
    id: `ST_T${String(seq).padStart(5, '0')}`,
    routeId: route.id,
    serviceId: tr.day === 'weekday' ? 'ST_WEEKDAY' : 'ST_HOLIDAY',
    directionId: dirId,
    headsign: tr.destination,
    stops: tripStops,
  });
  stats[key].trips++;
  stats[key].stopTimes += tripStops.length;
  stats[key].types[tr.type] = (stats[key].types[tr.type] ?? 0) + 1;
  for (const s of tripStops) coverage[key].add(s.stopId);
}

const coverageMissing = {};
for (const route of ROUTES) {
  for (const day of ['weekday', 'holiday']) {
    for (const dir of ['up', 'down']) {
      const key = `${route.id}|${day}|${dir}`;
      const cov = coverage[key] ?? new Set();
      const missing = routeStops[route.key].map((s) => s.id).filter((id) => !cov.has(id));
      if (missing.length) {
        coverageMissing[key] = missing.map((id) => routeStops[route.key].find((s) => s.id === id).name);
      }
    }
  }
}

writeFeed({
  dirName: 'shintetsu',
  feedVersion: '20270103_SHINTETSU',
  stopList,
  routes: routesOut,
  calendar: [
    {id: 'ST_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'ST_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '神戸電鉄（有馬線・三田線・公園都市線・粟生線）の公式列車別時刻表PDF（2025年3月15日改正）',
    '出典: 神戸電鉄 公式サイト「列車別時刻表」 https://www.shintetsu.co.jp/railway/schedule/ からリンクされるPDF https://www.shintetsu.co.jp/railway/timetbl/table/250315/{hei|kyu}_{ari|ao}_{up|down}.pdf および {hei|kyu}_kou.pdf（2027-01-03取得）。robots.txtは /cms/wp-admin/ のみDisallow（時刻表ページ・PDFは取得可）',
    'PyMuPDFで列車別時刻表の表（列=列車、行=駅）を座標解析し、始発駅・種別・各駅の着/発時刻・終着駅をそのままGTFS化。収録種別は普通・準急・急行・特快速。',
    '有馬線・三田線・公園都市線・粟生線の4路線（路線別停止ID。共通駅は近接クラスタ統合により乗換可能）。有馬・三田線と粟生線の新開地直通、公園都市線の三田〜ウッディタウン中央を収録。',
    '非公式・非提携。時刻表の権利は神戸電鉄株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
const report = {
  generatedAt: new Date().toISOString(),
  source: 'https://www.shintetsu.co.jp/railway/schedule/ (official train-by-train timetable PDFs, revised 2025-03-15)',
  files: parsed.files,
  routes: stats,
  types: typeCounts,
  coverageMissing,
  coordinatePicks: coordPicks,
  warnings,
  impossible,
  totalTrips: trips.length,
  totalStopTimes: trips.reduce((a, t) => a + t.stops.length, 0),
  stops: stopList.length,
};
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'shintetsu-build.json'), JSON.stringify(report, null, 2));
console.log('shintetsu', {trips: report.totalTrips, stopTimes: report.totalStopTimes, stops: stopList.length, routes: routesOut.length, types: typeCounts, coverageMissing, impossible: impossible.length, warnings: warnings.length, coordPicks: coordPicks.length});
