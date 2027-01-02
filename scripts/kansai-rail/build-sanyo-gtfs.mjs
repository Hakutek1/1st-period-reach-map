import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {makeCandidatesFor, resolveRouteCoords} from './nankai-lib.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'sanyo');
const PARSED = JSON.parse(fs.readFileSync(path.join(RAW, 'parsed.json'), 'utf8'));

const MARK_RE = /[○◎●◇◆☆★▲△▽※\sＡ-ＺA-Z]/g;

const DEST_ALIAS = {
  浦: '須磨浦公園',
  須磨: '山陽須磨',
  明石: '山陽明石',
  姫路: '山陽姫路',
  網干: '山陽網干',
};
const OFFLINE_TOKENS = new Set(['神戸', '新開地', '三']);

const byKey = new Map();
for (const r of PARSED) {
  if (r.error) continue;
  byKey.set(`${r.line}|${r.station}|${r.dir}|${r.day}`, r);
}

const ROUTES = [
  {
    id: 'SY_HONSEN',
    line: 'honsen',
    key: 'honsen',
    names: [
      '西代', '板宿', '東須磨', '月見山', '須磨寺', '山陽須磨', '須磨浦公園', '山陽塩屋', '滝の茶屋', '東垂水',
      '山陽垂水', '霞ヶ丘', '舞子公園', '西舞子', '大蔵谷', '人丸前', '山陽明石', '西新町', '林崎松江海岸', '藤江',
      '中八木', '江井ヶ島', '西江井ヶ島', '山陽魚住', '東二見', '西二見', '播磨町', '別府', '浜の宮', '尾上の松',
      '高砂', '荒井', '伊保', '山陽曽根', '大塩', '的形', '八家', '白浜の宮', '妻鹿', '飾磨',
      '亀山', '手柄', '山陽姫路',
    ],
    shortName: '山陽電鉄本線',
    longName: '山陽電気鉄道 本線（普通）',
    anchor: [34.6624, 135.1442],
    defaultOut: '山陽姫路',
    defaultIn: '西代',
    dirOut: '2',
    dirIn: '1',
  },
  {
    id: 'SY_ABOSHI',
    line: 'aboshi',
    key: 'aboshi',
    names: ['飾磨', '西飾磨', '夢前川', '広畑', '山陽天満', '平松', '山陽網干'],
    shortName: '山陽電鉄網干線',
    longName: '山陽電気鉄道 網干線（普通）',
    anchor: [34.7997, 134.6754],
    defaultOut: '山陽網干',
    defaultIn: '飾磨',
    dirOut: '2',
    dirIn: '1',
  },
];

const candidatesFor = makeCandidatesFor();
const sharedCoords = new Map();
const warnings = [];
const coordPicks = [];
const routeStops = {};
for (const route of ROUTES) {
  const {byName, picks} = resolveRouteCoords(route.names, route.anchor, sharedCoords, candidatesFor);
  routeStops[route.key] = route.names.map((name, i) => {
    const c = byName.get(name);
    return {id: `${route.id}_S${String(i + 1).padStart(3, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  for (const p of picks) {
    if (p.candidates > 1) coordPicks.push({routeId: route.id, ...p});
    if (p.kmFromPrevious > 3.5) warnings.push({routeId: route.id, to: p.name, km: p.kmFromPrevious});
  }
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Destination-aware order-preserving chaining.
 * deps[pos] = [{minutes, destPos|null}]
 */
function chainDirectionWithDest(order, deps) {
  const mins = deps.map((arr) => arr.map((d) => d.minutes));
  const gaps = [];
  for (let j = 0; j < order.length - 1; j++) {
    const A = [...new Set(mins[j])].sort((a, b) => a - b);
    const B = [...new Set(mins[j + 1])].sort((a, b) => a - b);
    const diffs = [];
    for (const t of A) {
      const t2 = B.find((x) => x > t);
      if (t2 !== undefined) {
        const d = t2 - t;
        if (d >= 1 && d <= 18) diffs.push(d);
      }
    }
    gaps.push(diffs.length ? median(diffs) : null);
  }
  const defined = gaps.filter((g) => g !== null);
  const fallback = defined.length ? median(defined) : 2;
  for (let j = 0; j < gaps.length; j++) {
    if (gaps[j] === null) {
      let nearest = null;
      for (let d = 1; d < gaps.length; d++) {
        if (j - d >= 0 && gaps[j - d] !== null) { nearest = gaps[j - d]; break; }
        if (j + d < gaps.length && gaps[j + d] !== null) { nearest = gaps[j + d]; break; }
      }
      gaps[j] = nearest ?? fallback;
    }
  }
  let active = [];
  const complete = [];
  let matched = 0, startedMid = 0, closedEst = 0, closedAtDest = 0, dropped = 0;
  for (let pos = 0; pos < order.length; pos++) {
    const arr = deps[pos].slice().sort((a, b) => a.minutes - b.minutes);
    const used = new Array(arr.length).fill(false);
    if (pos > 0) {
      const gap = gaps[pos - 1];
      // chains whose destination is this station terminate here with estimated arrival
      const still = [];
      for (const c of active) {
        if (c.destPos === pos) {
          c.stops.push({pos, minutes: Math.round(c.last + gap), estimated: true});
          complete.push(c);
          closedAtDest++;
        } else still.push(c);
      }
      active = still.sort((a, b) => a.last - b.last);
      const next = [];
      for (const c of active) {
        const expected = c.last + gap;
        const tol = Math.max(2, Math.min(8, Math.round(gap * 1.5)));
        let best = -1, bd = Infinity;
        for (let k = 0; k < arr.length; k++) {
          if (used[k]) continue;
          if (arr[k].minutes <= c.last) continue;
          const diff = Math.abs(arr[k].minutes - expected);
          if (diff <= tol && diff < bd) { bd = diff; best = k; }
        }
        if (best >= 0) {
          used[best] = true;
          const dep = arr[best];
          c.stops.push({pos, minutes: dep.minutes});
          c.last = dep.minutes;
          if (dep.destPos !== null && dep.destPos > pos) c.destPos = dep.destPos;
          else if (c.destPos !== null && c.destPos <= pos) c.destPos = null;
          next.push(c);
          matched++;
        } else {
          c.stops.push({pos, minutes: Math.round(c.last + gap), estimated: true});
          complete.push(c);
          closedEst++;
        }
      }
      active = next;
    }
    for (let k = 0; k < arr.length; k++) {
      if (used[k]) continue;
      if (pos > 0) startedMid++;
      const dep = arr[k];
      active.push({
        destPos: dep.destPos !== null && dep.destPos > pos ? dep.destPos : null,
        last: dep.minutes,
        stops: [{pos, minutes: dep.minutes}],
      });
    }
  }
  for (const c of active) complete.push(c);
  const trips = [];
  for (const c of complete) {
    if (c.stops.length < 2) { dropped++; continue; }
    let ok = true;
    for (let i = 1; i < c.stops.length; i++) {
      if (c.stops[i].minutes <= c.stops[i - 1].minutes || c.stops[i].pos <= c.stops[i - 1].pos) {
        ok = false;
        if (process.env.DEBUG_DROP) console.log('DROP', order[c.stops[0].pos], c.stops.map((s) => `${s.pos}:${s.minutes}${s.estimated ? 'e' : ''}`).join(' '));
        break;
      }
    }
    if (!ok) { dropped++; continue; }
    trips.push(c);
  }
  return {gaps, trips, stats: {matched, startedMid, closedEst, closedAtDest, dropped, depTotal: deps.reduce((a, d) => a + d.length, 0)}};
}

const destStats = {unknownToken: new Map(), behind: 0, offline: 0, defaults: 0};

function buildDeps(route, svc, dir) {
  const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
  const posOf = new Map(order.map((n, i) => [n, i]));
  const dirNum = dir === 'out' ? route.dirOut : route.dirIn;
  const defaultName = dir === 'out' ? route.defaultOut : route.defaultIn;
  const defaultPos = posOf.get(defaultName);
  const lastPos = order.length - 1;
  return order.map((name, pos) => {
    const rec = byKey.get(`${route.line}|${name}|${dirNum}|${svc === 'weekday' ? 'weekday' : 'holiday'}`);
    if (!rec) return [];
    const destMap = rec.dests || {};
    const outMap = new Map();
    for (const m of rec.minutes) {
      const raw = destMap[String(m)] || '';
      const token = raw.replace(MARK_RE, '');
      let destPos = null;
      if (token === '') {
        destPos = defaultPos;
        destStats.defaults++;
      } else if (OFFLINE_TOKENS.has(token)) {
        destPos = lastPos; // beyond the line end (新開地/高速神戸/三宮方面) -> close at route end
        destStats.offline++;
      } else {
        const destName = DEST_ALIAS[token] || token;
        const dp = posOf.get(destName);
        if (dp === undefined) {
          const k = `${token}`;
          destStats.unknownToken.set(k, (destStats.unknownToken.get(k) || 0) + 1);
          destPos = null;
        } else if (dp <= pos) {
          destPos = null;
          destStats.behind++;
        } else {
          destPos = dp;
        }
      }
      if (destPos !== null && destPos <= pos) destPos = null;
      outMap.set(m, destPos);
    }
    return [...outMap.entries()].sort((a, b) => a[0] - b[0]).map(([minutes, destPos]) => ({minutes, destPos}));
  });
}

const stopList = [];
const seenStop = new Set();
const routesOut = [];
for (const route of ROUTES) {
  for (const s of routeStops[route.key]) {
    if (!seenStop.has(s.id)) { seenStop.add(s.id); stopList.push(s); }
  }
  routesOut.push({
    id: route.id, agencyId: 'SY', agencyName: '山陽電気鉄道', agencyUrl: 'https://www.sanyo-railway.co.jp/',
    shortName: route.shortName, longName: route.longName, routeType: 2,
  });
}

const trips = [];
let seq = 0;
const report = {generatedAt: new Date().toISOString(), source: 'https://www.sanyo-railway.co.jp/tt/index.php (official timetable search PDF, revised 2025-02-22)', routes: {}, coverageMissing: {}, coordinatePicks: coordPicks, warnings};
for (const route of ROUTES) {
  const stops = routeStops[route.key];
  const stopByName = new Map(stops.map((s) => [s.name, s]));
  const coverageUsed = {};
  for (const svc of ['weekday', 'holiday']) {
    for (const dir of ['out', 'in']) {
      const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
      const deps = buildDeps(route, svc, dir);
      const r = chainDirectionWithDest(order, deps);
      let kept = 0, stopTimes = 0;
      const key = `${route.id}|${svc}|${dir}`;
      coverageUsed[key] = new Set();
      for (const c of r.trips) {
        const tripStops = c.stops.map((s) => ({stopId: stopByName.get(order[s.pos]).id, minutes: s.minutes}));
        const headsign = order[c.stops[c.stops.length - 1].pos];
        seq++; kept++; stopTimes += tripStops.length;
        trips.push({
          id: `SY_T${String(seq).padStart(5, '0')}`,
          routeId: route.id,
          serviceId: svc === 'weekday' ? 'SY_WEEKDAY' : 'SY_HOLIDAY',
          directionId: dir === 'out' ? '0' : '1',
          headsign,
          stops: tripStops,
        });
        for (const s of tripStops) coverageUsed[key].add(s.stopId);
      }
      report.routes[key] = {
        trips: kept, stopTimes, depTotal: r.stats.depTotal, matched: r.stats.matched,
        startedMid: r.stats.startedMid, closedAtDest: r.stats.closedAtDest, closedByEstimate: r.stats.closedEst,
        dropped: r.stats.dropped, gaps: r.gaps.map((g) => Math.round(g * 10) / 10),
      };
      console.log(route.id, svc, dir, 'trips', kept, 'dep', r.stats.depTotal, 'matched', r.stats.matched, 'mid', r.stats.startedMid, 'destClose', r.stats.closedAtDest, 'est', r.stats.closedEst, 'dropped', r.stats.dropped, 'gaps', r.gaps.map((x) => Math.round(x * 10) / 10).slice(0, 5));
    }
  }
  for (const svc of ['weekday', 'holiday']) for (const dir of ['out', 'in']) {
    const key = `${route.id}|${svc}|${dir}`;
    const missing = stops.map((s) => s.id).filter((id) => !coverageUsed[key]?.has(id));
    if (missing.length) report.coverageMissing[key] = missing.map((id) => stops.find((s) => s.id === id).name);
  }
}
report.destStats = {unknownToken: Object.fromEntries(destStats.unknownToken), behind: destStats.behind, offline: destStats.offline, defaults: destStats.defaults};
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);

writeFeed({
  dirName: 'sanyo',
  feedVersion: '20270102_SANYO',
  stopList,
  routes: routesOut,
  calendar: [
    {id: 'SY_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'SY_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '山陽電気鉄道（本線・網干線）の公式時刻表検索PDF（2025年2月22日改正）',
    '出典: 山陽電車 公式サイト 時刻表検索 https://www.sanyo-railway.co.jp/railway/search/timetable/form.html の結果PDF（https://www.sanyo-railway.co.jp/tt/index.php?code_station_from=...&code_direction=...&weekend=0|1&version=20200315、2027-01-02取得）。robots.txtは未設置（制限なし）',
    'PDFの文字色で種別を判定し、普通（黒字）のみ収録。直通特急・山陽特急・S特急（赤字・緑字・青字・橙字等）は未収録。',
    '各駅の普通発車の行先表示（東二見・霞ヶ丘・高砂・浦（須磨浦公園）・東須磨・須磨・明石・飾磨・姫路等、および新開地・神戸（高速神戸）・阪神/阪急神戸三宮方面）を利用して列車を再構成し、終着駅到着は区間所要時間の中央値から推定。新開地・神戸・三宮方面の直通は西代で打ち切り。',
    '阪神直通区間は既存hanshinフィード（高速長田まで）との徒歩乗換で表現。須磨浦山上遊園のリフト・ロープウェイ等は収録対象外。',
    '非公式・非提携。時刻表の権利は山陽電気鉄道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'sanyo-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL', {trips: report.totalTrips, stopTimes: report.totalStopTimes, stops: stopList.length, routes: routesOut.length, coverageMissing: report.coverageMissing, destStats: report.destStats, warnings});
