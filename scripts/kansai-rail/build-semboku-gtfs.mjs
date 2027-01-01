import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {
  loadNankaiData, stationNamesForFamily, depsFor, chainDirection, cleanTitle,
  makeCandidatesFor, resolveRouteCoords,
} from './nankai-lib.mjs';

const data = loadNankaiData();
const candidatesFor = makeCandidatesFor();
const sharedCoords = new Map();

const titleOf = (r) => `${cleanTitle(r.dirTitle)} ${String(r.forLine || '').toUpperCase()}`;
const has = (r, ...kws) => {
  const t = titleOf(r);
  return kws.some((k) => t.includes(k));
};

const ROUTE = {
  id: 'SB_SEMBOKU',
  names: stationNamesForFamily(data.stations, '323'),
  shortName: '泉北線',
  longName: '泉北高速鉄道 泉北線（各停）',
  anchor: [34.5563, 135.5044],
  stationPrefixes: {中百舌鳥: ['k', 's']},
  pickOut: (r) => has(r, '和泉中央', 'IZUMI-CHUO') && !has(r, 'なんば', 'NAMBA', 'NAMIBA', '高野山', 'KOYASAN'),
  pickIn: (r) => has(r, 'なんば', 'NAMBA', 'NAMIBA', '中百舌鳥', 'NAKAMOZU'),
};

function stationDeps(name, svc, dir) {
  const st = data.stationByName.get(name);
  if (!st || !st.slug) return [];
  const prefixes = ROUTE.stationPrefixes?.[name] || ['s'];
  const picker = dir === 'out' ? ROUTE.pickOut : ROUTE.pickIn;
  const primary = depsFor(data, st.slug, prefixes, picker, svc);
  return primary ?? [];
}

const {byName, picks} = resolveRouteCoords(ROUTE.names, ROUTE.anchor, sharedCoords, candidatesFor);
const stops = ROUTE.names.map((name, i) => {
  const c = byName.get(name);
  return {id: `${ROUTE.id}_S${String(i + 1).padStart(3, '0')}`, name, lat: c.lat, lon: c.lon};
});
const stopByName = new Map(stops.map((s) => [s.name, s]));
const warnings = [];
const coordPicks = [];
for (const p of picks) {
  if (p.candidates > 1) coordPicks.push({routeId: ROUTE.id, ...p});
  if (p.kmFromPrevious > 3.5) warnings.push({routeId: ROUTE.id, to: p.name, km: p.kmFromPrevious});
}

const trips = [];
let seq = 0;
const report = {generatedAt: new Date().toISOString(), source: 'https://www.nankai.co.jp/traffic/jikoku.html (official station timetable PDFs, image-based)', routes: {}, coverageMissing: {}, coordinatePicks: coordPicks, warnings, notes: []};

for (const svc of ['weekday', 'holiday']) {
  // inbound first to estimate the 深井→中百舌鳥 run time for the synthetic 中百舌鳥 origin of outbound trips
  const inOrder = ROUTE.names.slice().reverse();
  const inDeps = inOrder.map((name) => stationDeps(name, svc, 'in'));
  const inRes = chainDirection(inOrder, inDeps);
  const runGap = inRes.gaps[inRes.gaps.length - 1];

  const outOrder = ROUTE.names.slice();
  const outDeps = outOrder.map((name) => stationDeps(name, svc, 'out'));
  const outRes = chainDirection(outOrder, outDeps);
  let synthetic = 0;
  for (const c of outRes.trips) {
    if (c.stops[0].pos === 1) {
      const first = c.stops[0].minutes - runGap;
      if (first >= 4 * 60) {
        c.stops.unshift({pos: 0, minutes: Math.round(first), estimated: true});
        synthetic++;
      }
    }
  }
  const coverageUsed = {};
  for (const [dir, order, res] of [['in', inOrder, inRes], ['out', outOrder, outRes]]) {
    let kept = 0, stopTimes = 0;
    const key = `${ROUTE.id}|${svc}|${dir}`;
    coverageUsed[key] = new Set();
    for (const c of res.trips) {
      if (c.stops.length < 2) continue;
      const tripStops = c.stops.map((s) => ({stopId: stopByName.get(order[s.pos]).id, minutes: s.minutes}));
      const headsign = order[c.stops[c.stops.length - 1].pos];
      seq++;
      kept++;
      stopTimes += tripStops.length;
      trips.push({
        id: `SB_T${String(seq).padStart(5, '0')}`,
        routeId: ROUTE.id,
        serviceId: svc === 'weekday' ? 'SB_WEEKDAY' : 'SB_HOLIDAY',
        directionId: dir === 'out' ? '0' : '1',
        headsign,
        stops: tripStops,
      });
      for (const s of tripStops) coverageUsed[key].add(s.stopId);
    }
    report.routes[key] = {
      trips: kept, stopTimes, depTotal: res.stats.depTotal, matched: res.stats.matched,
      startedMid: res.stats.startedMid, closedByEstimate: res.stats.closedEst, dropped: res.stats.dropped,
      gaps: res.gaps.map((g) => Math.round(g * 10) / 10),
      syntheticOrigin: dir === 'out' ? synthetic : 0,
    };
    console.log(ROUTE.id, svc, dir, 'trips', kept, 'dep', res.stats.depTotal, 'matched', res.stats.matched, 'startedMid', res.stats.startedMid, 'closedEst', res.stats.closedEst, 'gaps', res.gaps.map((x) => Math.round(x * 10) / 10));
  }
  for (const dir of ['out', 'in']) {
    const key = `${ROUTE.id}|${svc}|${dir}`;
    const missing = stops.map((s) => s.id).filter((id) => !coverageUsed[key]?.has(id));
    if (missing.length) report.coverageMissing[key] = missing.map((id) => stops.find((s) => s.id === id).name);
  }
}
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);

writeFeed({
  dirName: 'semboku',
  feedVersion: '20270101_SEMBOKU',
  stopList: stops,
  routes: [{
    id: ROUTE.id, agencyId: 'SB', agencyName: '泉北高速鉄道', agencyUrl: 'https://www.nankai.co.jp/traffic/jikoku.html',
    shortName: ROUTE.shortName, longName: ROUTE.longName, routeType: 2,
  }],
  calendar: [
    {id: 'SB_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'SB_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '泉北高速鉄道 泉北線（中百舌鳥〜和泉中央）の駅別標準時刻表PDF（画像ベース）',
    '出典: 南海電気鉄道 公式サイト https://www.nankai.co.jp/traffic/jikoku.html 配下の高野線・泉北線標準時刻表PDF（泉北線は /traffic/jikoku/pdf/{駅スラッグ}/s_{連番}.pdf、2027-01-01取得）',
    '公式PDFはテキストレイヤーのない画像PDFのため、macOS Vision OCRでレイアウトを取得し、時刻グリッドは画素解析（時計の数字グリフをテンプレートとして黒字の各停のみ抽出）で再構成。',
    '収録は各停（黒字）のみ。区急・準急・特急泉北ライナーは未収録。',
    '中百舌鳥駅の和泉中央方面PDFは公式に存在しないため、和泉中央方面の発車時刻は深井の発車時刻から区間所要時間（中央値）を引いて推定補完。中百舌鳥方面は高野線・泉北線標準時刻表（なんば方面）の発車時刻を使用。',
    '非公式・非提携。時刻表の権利は泉北高速鉄道株式会社・南海電気鉄道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'semboku-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL', {trips: report.totalTrips, stopTimes: report.totalStopTimes, coverageMissing: report.coverageMissing, warnings});
