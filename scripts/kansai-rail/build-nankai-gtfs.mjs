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
const warnings = [];
const coordPicks = [];

const titleOf = (r) => `${cleanTitle(r.dirTitle)} ${String(r.forLine || '').toUpperCase()}`;
const has = (r, ...kws) => {
  const t = titleOf(r);
  return kws.some((k) => t.includes(k));
};

/**
 * Route definitions.
 * stationPrefixes: prefixes to search for PDF records per station (default route.prefix).
 * pick(svc, dir, dirNum, r): boolean - records matching this direction.
 * fallbackDirNum: when no record matched keywords, accept records with this number.
 */
const ROUTES = [
  {
    id: 'NK_HONSEN',
    key: 'honsen',
    names: stationNamesForFamily(data.stations, '306', {moveBefore: [{name: '和歌山大学前', before: '紀ノ川'}]}),
    prefix: 'n',
    shortName: '南海本線',
    longName: '南海電気鉄道 南海本線（普通）',
    anchor: [34.6637, 135.5018],
    pickOut: (r) => has(r, '和歌山市', '関西空港', 'WAKAYAMASHI', 'KANSAI-AIRPORT') && !has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    pickIn: (r) => has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
  {
    id: 'NK_AIRPORT',
    key: 'airport',
    names: stationNamesForFamily(data.stations, '311'),
    prefix: 'a',
    shortName: '南海空港線',
    longName: '南海電気鉄道 空港線（普通）',
    anchor: [34.4112, 135.3170],
    stationPrefixes: {泉佐野: ['n', 'a'], りんくうタウン: ['a'], 関西空港: ['a']},
    pickOut: (r) => has(r, '関西空港', 'KANSAI-AIRPORT') && !has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    pickIn: (r) => has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
  {
    id: 'NK_KOYA',
    key: 'koya',
    names: stationNamesForFamily(data.stations, '309'),
    prefix: 'k',
    shortName: '高野線',
    longName: '南海電気鉄道 高野線（各停）',
    anchor: [34.6637, 135.5018],
    pickOut: (r) => has(r, '高野山', 'KOYASAN'),
    pickIn: (r) => has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    fallbackDirNum: {out: '01', in: '02'},
    // 極楽橋の高野山方面PDFは鋼索線時刻表のため、高野線の終着到着は推定で補完
    skipDep: (name, dir) => name === '極楽橋' && dir === 'out',
  },
  {
    id: 'NK_SHIONOMI',
    key: 'shiomomi',
    names: stationNamesForFamily(data.stations, '308'),
    prefix: 'k',
    shortName: '高野線（汐見橋〜岸里玉出）',
    longName: '南海電気鉄道 汐見橋線（各停）',
    anchor: [34.6680, 135.4863],
    pickOut: (r) => has(r, '岸里玉出', 'KISHINOSATO'),
    pickIn: (r) => has(r, '汐見橋', 'SHIOMIBASHI'),
    fallbackDirNum: {out: '02', in: '01'},
    skipDep: () => false,
  },
  {
    id: 'NK_KADA',
    key: 'kada',
    names: stationNamesForFamily(data.stations, '312'),
    prefix: 'n',
    shortName: '加太線',
    longName: '南海電気鉄道 加太線（普通）',
    anchor: [34.2367, 135.1666],
    pickOut: (r) => has(r, '加太方面', 'KADA'),
    pickIn: (r) => has(r, '和歌山市', 'WAKAYAMASHI', 'WAKAYAMIASHI'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
  {
    id: 'NK_TANAGAWA',
    key: 'tanagawa',
    names: stationNamesForFamily(data.stations, '307'),
    prefix: 'n',
    shortName: '多奈川線',
    longName: '南海電気鉄道 多奈川線（普通）',
    anchor: [34.3242, 135.1612],
    pickOut: (r) => has(r, '多奈川', 'TANAGAWA'),
    pickIn: (r) => has(r, 'みさき公園', 'MISAKIKOEN'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
  {
    id: 'NK_TAKASHINOHAMA',
    key: 'takashinohama',
    names: stationNamesForFamily(data.stations, '310'),
    prefix: 'n',
    shortName: '高師浜線',
    longName: '南海電気鉄道 高師浜線（普通）',
    anchor: [34.5341, 135.4417],
    pickOut: (r) => has(r, '高師浜', 'TAKASHINOHAMA'),
    pickIn: (r) => has(r, '羽衣', 'HAGOROMO'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
  {
    id: 'NK_WAKAYAMAKO',
    key: 'wakayamako',
    names: stationNamesForFamily(data.stations, '657'),
    prefix: 'n',
    shortName: '和歌山港線',
    longName: '南海電気鉄道 和歌山港線（普通）',
    anchor: [34.2367, 135.1666],
    pickOut: (r) => has(r, '和歌山港', 'WAKAYAMAKO'),
    pickIn: (r) => has(r, 'なんば', 'NAMBA', 'NAMIBA'),
    fallbackDirNum: {out: '01', in: '02'},
    skipDep: () => false,
  },
];

/** Station deps using dirNum fallback logic that is not used when keywords matched. */
function stationDepsWithFallback(route, name, svc, dir) {
  if (route.skipDep(name, dir)) return [];
  const st = data.stationByName.get(name);
  if (!st || !st.slug) return [];
  const prefixes = route.stationPrefixes?.[name] || [route.prefix];
  const picker = dir === 'out' ? route.pickOut : route.pickIn;
  const otherPicker = dir === 'out' ? route.pickIn : route.pickOut;
  for (const prefix of prefixes) {
    const recs = data.bySlugPrefix.get(`${st.slug}|${prefix}`) || [];
    if (!recs.length) continue;
    const matched = recs.filter((r) => !r.error && picker(r));
    if (matched.length) {
      const out = new Set();
      for (const r of matched) for (const m of r[svc] || []) out.add(m);
      return [...out].sort((a, b) => a - b);
    }
    const wantNum = route.fallbackDirNum?.[dir];
    const fb = recs.filter((r) => !r.error && r.dirNum === wantNum && !otherPicker(r) && !cleanTitle(r.dirTitle) && !String(r.forLine || '').trim());
    if (fb.length && !recs.some((r) => picker(r)) ) {
      // only use dirNum fallback when no record in this prefix matched keywords at all
      const out = new Set();
      for (const r of fb) for (const m of r[svc] || []) out.add(m);
      return [...out].sort((a, b) => a - b);
    }
  }
  return null;
}

// coordinate resolution (routes processed in order; shared points reused)
const routeStops = {};
for (const route of ROUTES) {
  const {byName, picks} = resolveRouteCoords(route.names, route.anchor, sharedCoords, candidatesFor);
  routeStops[route.key] = route.names.map((name, i) => {
    const c = byName.get(name);
    const id = `${route.id}_S${String(i + 1).padStart(3, '0')}`;
    return {id, name, lat: c.lat, lon: c.lon};
  });
  for (const p of picks) {
    if (p.candidates > 1) coordPicks.push({routeId: route.id, ...p});
    if (p.kmFromPrevious > 3.5) warnings.push({routeId: route.id, to: p.name, km: p.kmFromPrevious});
  }
}

const stopList = [];
const seenStop = new Set();
const routesOut = [];
for (const route of ROUTES) {
  const stops = routeStops[route.key];
  for (const s of stops) if (!seenStop.has(s.id)) { seenStop.add(s.id); stopList.push(s); }
  routesOut.push({
    id: route.id, agencyId: 'NK', agencyName: '南海電気鉄道', agencyUrl: 'https://www.nankai.co.jp/',
    shortName: route.shortName, longName: route.longName, routeType: 2,
  });
}

const trips = [];
let seq = 0;
const report = {generatedAt: new Date().toISOString(), source: 'https://www.nankai.co.jp/traffic/jikoku.html (official station timetable PDFs, image-based)', routes: {}, coverageMissing: {}, coordinatePicks: coordPicks, warnings, notes: []};
for (const route of ROUTES) {
  const stops = routeStops[route.key];
  const stopByName = new Map(stops.map((s) => [s.name, s]));
  const coverageUsed = {};
  for (const svc of ['weekday', 'holiday']) {
    for (const dir of ['out', 'in']) {
      const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
      const deps = order.map((name) => stationDepsWithFallback(route, name, svc, dir) || []);
      const closeEst = (route.key === 'airport' && dir === 'out') || (route.key === 'kada' && dir === 'in') ? 'matchedOnly' : 'all';
      const r = chainDirection(order, deps, {closeEst});
      let kept = 0, stopTimes = 0;
      for (const c of r.trips) {
        const tripStops = c.stops.map((s) => ({stopId: stopByName.get(order[s.pos]).id, minutes: s.minutes}));
        const headsign = order[c.stops[c.stops.length - 1].pos];
        seq++;
        kept++;
        stopTimes += tripStops.length;
        trips.push({
          id: `NK_T${String(seq).padStart(5, '0')}`,
          routeId: route.id,
          serviceId: svc === 'weekday' ? 'NK_WEEKDAY' : 'NK_HOLIDAY',
          directionId: dir === 'out' ? '0' : '1',
          headsign,
          stops: tripStops,
        });
        const key = `${route.id}|${svc}|${dir}`;
        coverageUsed[key] = coverageUsed[key] || new Set();
        for (const s of tripStops) coverageUsed[key].add(s.stopId);
      }
      const key = `${route.id}|${svc}|${dir}`;
      report.routes[key] = {
        trips: kept, stopTimes, depTotal: r.stats.depTotal, matched: r.stats.matched,
        startedMid: r.stats.startedMid, closedByEstimate: r.stats.closedEst, dropped: r.stats.dropped, closedDropped: r.stats.closedDropped,
        gaps: r.gaps.map((g) => Math.round(g * 10) / 10),
      };
      console.log(route.id, svc, dir, 'trips', kept, 'dep', r.stats.depTotal, 'matched', r.stats.matched, 'startedMid', r.stats.startedMid, 'closedEst', r.stats.closedEst, 'dropped', r.stats.dropped, 'gaps', r.gaps.map((x) => Math.round(x * 10) / 10).slice(0, 6));
    }
  }
  for (const svc of ['weekday', 'holiday']) for (const dir of ['out', 'in']) {
    const key = `${route.id}|${svc}|${dir}`;
    const missing = stops.map((s) => s.id).filter((id) => !coverageUsed[key]?.has(id));
    if (missing.length) report.coverageMissing[key] = missing.map((id) => stops.find((s) => s.id === id).name);
  }
}
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);

writeFeed({
  dirName: 'nankai',
  feedVersion: '20270101_NANKAI',
  stopList,
  routes: routesOut,
  calendar: [
    {id: 'NK_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'NK_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '南海電気鉄道（南海本線・空港線・高野線・汐見橋線・加太線・多奈川線・高師浜線・和歌山港線）の駅別標準時刻表PDF（画像ベース）',
    '出典: 南海電気鉄道 公式サイト https://www.nankai.co.jp/traffic/jikoku.html 配下の駅別標準時刻表PDF https://www.nankai.co.jp/traffic/jikoku/pdf/{駅スラッグ}/{種別}_{連番}.pdf（2027-01-01取得）',
    '公式PDFはテキストレイヤーのない画像PDFのため、macOS Vision OCRで行・時・方面のレイアウトを取得し、時刻グリッドは画素解析（時計の数字グリフをテンプレートとして黒字の普通・各停のみ抽出）で再構成。',
    '収録は普通・各停（黒字）のみ。特急ラピート・サザン・特急こうや・観光列車GRAN天空・快速急行・急行・区急・準急等は未収録。',
    '終着駅の到着時刻は直前駅の発車時刻と区間所要時間の中央値から推定。高野線の極楽橋以遠（鋼索線）・泉北高速鉄道の泉北線は別フィード（semboku）を使用。',
    '非公式・非提携。時刻表の権利は南海電気鉄道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'nankai-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL', {trips: report.totalTrips, stopTimes: report.totalStopTimes, stops: stopList.length, routes: routesOut.length, coverageMissing: report.coverageMissing, warnings});
