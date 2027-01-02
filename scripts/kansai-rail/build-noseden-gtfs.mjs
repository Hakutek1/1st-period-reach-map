import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {makeCandidatesFor, resolveRouteCoords} from './nankai-lib.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'noseden');
const PAGE_DIR = path.join(RAW, 'pages');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));

const CODE_BY_STATION = {
  川西能勢口: '304-0', 絹延橋: '304-1', 滝山: '304-2', 鴬の森: '304-3', 鼓滝: '304-4', 多田: '304-5',
  平野: '304-6', 一の鳥居: '304-7', 畦野: '304-8', 山下: '304-9', 笹部: '304-10', 光風台: '304-11',
  ときわ台: '304-12', 妙見口: '304-13', 日生中央: '305-1',
};
const NISSEI_YAMASHITA_CODE = '305-0';

const htmlCache = new Map();
function loadPage(file) {
  if (!htmlCache.has(file)) {
    htmlCache.set(file, fs.readFileSync(path.join(PAGE_DIR, file), 'utf8'));
  }
  return htmlCache.get(file);
}

function stripTags(s) {
  return String(s ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}
const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  let v = h * 60 + m;
  if (h < 4) v += 24 * 60;
  return v;
};

// Extract departures for the requested day from an ekitan station timetable page.
// The page contains weekday and weekend lists; the weekend list starts at the first
// v-show="isWeekend" marker after the first ekldeptime occurrence.
function parsePage(html, day) {
  const times = [...html.matchAll(/class="ekldeptime">([^<]+)</g)].map((m) => ({pos: m.index, text: m[1].trim()}));
  if (!times.length) return {deps: [], warnings: ['no time items']};
  let boundary = null;
  for (const m of html.matchAll(/v-show="isWeekend"/g)) {
    if (m.index > times[0].pos) { boundary = m.index; break; }
  }
  if (boundary === null) return {deps: [], warnings: ['no weekend boundary']};
  const inSelected = (pos) => (day === 'weekday' ? pos < boundary : pos > boundary);
  const deps = [];
  const warnings = [];
  const liRe = /<li\b[^>]*class="[^"]*ekltip[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  for (const m of html.matchAll(liRe)) {
    const pos = m.index;
    if (!inSelected(pos)) continue;
    const block = m[1];
    const tm = block.match(/class="ekldeptime">([^<]+)</);
    if (!tm) continue;
    const type = stripTags((block.match(/class="ekltraintype[^"]*">([\s\S]*?)<\/span>/) || [])[1] || '');
    const dest = stripTags((block.match(/class="ekldest">([\s\S]*?)<\/span>/) || [])[1] || '');
    deps.push({minutes: toMinutes(tm[1].trim()), time: tm[1].trim(), type, dest});
  }
  // order check
  deps.sort((a, b) => a.minutes - b.minutes);
  return {deps, warnings};
}

const pageIndex = new Map();
let pageCount = 0;
const allDaysKeys = new Set();
const parseWarnings = [];
for (const p of MANIFEST.pages) {
  if (!p.file || !fs.existsSync(path.join(PAGE_DIR, p.file))) continue;
  const day = p.dw === '0' ? 'weekday' : 'holiday';
  const html = loadPage(p.file);
  const {deps, warnings} = parsePage(html, day);
  const key = `${p.code}|${p.dir}|${day}`;
  pageIndex.set(key, deps);
  pageCount++;
  if (warnings.length) parseWarnings.push({file: p.file, warnings});
  allDaysKeys.add(day);
}

function getDeps(code, dir, day) {
  return pageIndex.get(`${code}|${dir}|${day}`) || [];
}

// Nose routes (through service 川西能勢口〜日生中央 is modeled as NS_NISSEI).
const ROUTES = [
  {
    id: 'NS_MYOKEN', key: 'myoken',
    names: ['川西能勢口', '絹延橋', '滝山', '鴬の森', '鼓滝', '多田', '平野', '一の鳥居', '畦野', '山下', '笹部', '光風台', 'ときわ台', '妙見口'],
    shortName: '妙見線', longName: '能勢電鉄 妙見線（川西能勢口〜妙見口・普通）',
    anchor: [34.8276, 135.4143],
  },
  {
    id: 'NS_NISSEI', key: 'nissei',
    names: ['川西能勢口', '絹延橋', '滝山', '鴬の森', '鼓滝', '多田', '平野', '一の鳥居', '畦野', '山下', '日生中央'],
    shortName: '日生線', longName: '能勢電鉄 日生線（川西能勢口〜日生中央・普通）',
    anchor: [34.8276, 135.4143],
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

const isLocal = (type) => type.startsWith('普通');
const typeStats = {included: new Map(), excluded: new Map(), routeExcluded: new Map(), unknownDest: new Map()};
const KNOWN_DESTS = new Set(['川西能勢口', '妙見口', '日生中央', '山下']);

// deps[pos] = [{minutes, destPos|null}]
function makeDeps(route, day, dir) {
  const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
  const posOf = new Map(order.map((n, i) => [n, i]));
  const reversed = dir === 'in';
  const deps = order.map(() => []);
  for (let pos = 0; pos < order.length; pos++) {
    const station = order[pos];
    const collect = (code, pageDir, allowedDests, destMapper) => {
      for (const d of getDeps(code, pageDir, day)) {
        if (!d.type) { continue; }
        if (!isLocal(d.type)) {
          typeStats.excluded.set(d.type, (typeStats.excluded.get(d.type) || 0) + 1);
          continue;
        }
        typeStats.included.set('普通', (typeStats.included.get('普通') || 0) + 1);
        const dp = destMapper(d.dest);
        if (dp === null || dp === undefined) {
          if (KNOWN_DESTS.has(d.dest)) {
            const k = `${route.id}|${dir}|${day}|${d.dest}`;
            typeStats.routeExcluded.set(k, (typeStats.routeExcluded.get(k) || 0) + 1);
          } else {
            const k = `${route.id}|${dir}|${day}|${d.dest}`;
            typeStats.unknownDest.set(k, (typeStats.unknownDest.get(k) || 0) + 1);
          }
          continue;
        }
        if (dp <= pos) continue;
        deps[pos].push({minutes: d.minutes, destPos: dp});
      }
    };
    // destination position helpers
    const destPosOf = (dest) => (posOf.has(dest) ? posOf.get(dest) : null);

    if (route.key === 'myoken') {
      if (dir === 'out') {
        // 川西..畦野: d1(川西)/d2, only 妙見口直通. 山下: 304-9 d2 妙見口方面. 笹部..ときわ台: d2 (dest妙見口).
        if (station === '川西能勢口') collect('304-0', 'd1', null, (dest) => (dest === '妙見口' ? destPosOf('妙見口') : null));
        else if (station === '山下') collect('304-9', 'd2', null, (dest) => (dest === '妙見口' ? destPosOf('妙見口') : null));
        else if (station === '妙見口') { /* none */ }
        else if (['笹部', '光風台', 'ときわ台'].includes(station)) collect(CODE_BY_STATION[station], 'd2', null, (dest) => (dest === '妙見口' ? destPosOf('妙見口') : null));
        else collect(CODE_BY_STATION[station], 'd2', null, (dest) => (dest === '妙見口' ? destPosOf('妙見口') : null));
      } else {
        // in: 妙見口..笹部 (dest 山下) のみ。山下以遠は日生線側で収録するため空。
        if (['妙見口', 'ときわ台', '光風台', '笹部'].includes(station)) {
          collect(CODE_BY_STATION[station], 'd1', null, (dest) => (dest === '山下' ? destPosOf('山下') : null));
        }
      }
    } else if (route.key === 'nissei') {
      if (dir === 'out') {
        if (station === '日生中央') { /* none */ }
        else if (station === '山下') collect(NISSEI_YAMASHITA_CODE, 'd1', null, (dest) => (dest === '日生中央' ? destPosOf('日生中央') : null));
        else if (station === '川西能勢口') collect('304-0', 'd1', null, (dest) => (dest === '日生中央' ? destPosOf('日生中央') : null));
        else collect(CODE_BY_STATION[station], 'd2', null, (dest) => (dest === '日生中央' ? destPosOf('日生中央') : null));
      } else {
        if (station === '日生中央') collect('305-1', 'd1', null, (dest) => (dest === '川西能勢口' ? destPosOf('川西能勢口') : dest === '山下' ? destPosOf('山下') : null));
        else if (station === '山下') collect('304-9', 'd1', null, (dest) => (dest === '川西能勢口' ? destPosOf('川西能勢口') : null));
        else if (station === '川西能勢口') { /* none */ }
        else collect(CODE_BY_STATION[station], 'd1', null, (dest) => (dest === '川西能勢口' ? destPosOf('川西能勢口') : null));
      }
    }
    // dedupe same minute
    const seen = new Set();
    deps[pos] = deps[pos].filter((d) => { if (seen.has(d.minutes)) return false; seen.add(d.minutes); return true; }).sort((a, b) => a.minutes - b.minutes);
  }
  return {order, deps};
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function chainDirectionWithDest(order, deps) {
  const mins = deps.map((arr) => arr.map((d) => d.minutes));
  const gaps = [];
  for (let j = 0; j < order.length - 1; j++) {
    const A = [...new Set(mins[j])].sort((a, b) => a - b);
    const B = [...new Set(mins[j + 1])].sort((a, b) => a - b);
    const diffs = [];
    for (const t of A) {
      const t2 = B.find((x) => x > t);
      if (t2 !== undefined) { const d = t2 - t; if (d >= 1 && d <= 18) diffs.push(d); }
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
      active.push({destPos: dep.destPos !== null && dep.destPos > pos ? dep.destPos : null, last: dep.minutes, stops: [{pos, minutes: dep.minutes}]});
    }
  }
  for (const c of active) complete.push(c);
  const trips = [];
  for (const c of complete) {
    if (c.stops.length < 2) { dropped++; continue; }
    let ok = true;
    for (let i = 1; i < c.stops.length; i++) {
      if (c.stops[i].minutes <= c.stops[i - 1].minutes || c.stops[i].pos <= c.stops[i - 1].pos) { ok = false; break; }
    }
    if (!ok) { dropped++; continue; }
    trips.push(c);
  }
  return {gaps, trips, stats: {matched, startedMid, closedEst, closedAtDest, dropped, depTotal: deps.reduce((a, d) => a + d.length, 0)}};
}

const stopList = [];
const seenStop = new Set();
const routesOut = ROUTES.map((r) => {
  for (const s of routeStops[r.key]) {
    if (!seenStop.has(s.id)) { seenStop.add(s.id); stopList.push(s); }
  }
  return {
    id: r.id, agencyId: 'NS', agencyName: '能勢電鉄', agencyUrl: 'https://noseden.hankyu.co.jp/',
    shortName: r.shortName, longName: r.longName, routeType: 2,
  };
});

const trips = [];
const stats = {};
const coverageUsed = {};
let seq = 0;
for (const route of ROUTES) {
  const stops = routeStops[route.key];
  const stopByName = new Map(stops.map((s) => [s.name, s]));
  for (const day of ['weekday', 'holiday']) {
    for (const dir of ['out', 'in']) {
      const {order, deps} = makeDeps(route, day, dir);
      const r = chainDirectionWithDest(order, deps);
      let kept = 0, stopTimes = 0;
      const key = `${route.id}|${day}|${dir}`;
      coverageUsed[key] = new Set();
      for (const c of r.trips) {
        const tripStops = c.stops.map((s) => ({stopId: stopByName.get(order[s.pos]).id, minutes: s.minutes}));
        const headsign = order[c.stops[c.stops.length - 1].pos];
        seq++; kept++; stopTimes += tripStops.length;
        trips.push({
          id: `NS_T${String(seq).padStart(5, '0')}`,
          routeId: route.id,
          serviceId: day === 'weekday' ? 'NS_WEEKDAY' : 'NS_HOLIDAY',
          directionId: dir === 'out' ? '0' : '1',
          headsign,
          stops: tripStops,
        });
        for (const s of tripStops) coverageUsed[key].add(s.stopId);
      }
      stats[key] = {trips: kept, stopTimes, ...r.stats, gaps: r.gaps.map((g) => Math.round(g * 10) / 10)};
      console.log(route.id, day, dir, 'trips', kept, 'dep', r.stats.depTotal, 'matched', r.stats.matched, 'mid', r.stats.startedMid, 'dest', r.stats.closedAtDest, 'est', r.stats.closedEst, 'dropped', r.stats.dropped);
    }
  }
}
// Coverage is aggregated by physical station name across routes: inbound 妙見線
// passengers from 畦野〜川西 use the through NS_NISSEI trains (same direction).
const coverageMissing = {};
const coverageUsedByName = {};
for (const route of ROUTES) {
  for (const day of ['weekday', 'holiday']) {
    for (const dir of ['out', 'in']) {
      const key = `${route.id}|${day}|${dir}`;
      const nameKey = `${day}|${dir}`;
      coverageUsedByName[nameKey] ??= new Set();
      for (const id of coverageUsed[key] ?? []) {
        const st = routeStops[route.key].find((s) => s.id === id);
        if (st) coverageUsedByName[nameKey].add(st.name);
      }
    }
  }
}
const allNames = [...new Set(ROUTES.flatMap((r) => r.names))];
for (const day of ['weekday', 'holiday']) {
  for (const dir of ['out', 'in']) {
    const nameKey = `${day}|${dir}`;
    const missing = allNames.filter((n) => !coverageUsedByName[nameKey]?.has(n));
    if (missing.length) coverageMissing[nameKey] = missing;
  }
}

writeFeed({
  dirName: 'noseden',
  feedVersion: '20270103_NOSEDEN',
  stopList,
  routes: routesOut,
  calendar: [
    {id: 'NS_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'NS_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '能勢電鉄（妙見線・日生線）の公式駅別時刻表（2025年2月22日改正）',
    '出典: 能勢電鉄 公式サイト 路線図・駅情報 https://noseden.hankyu.co.jp/railway/station.html の各駅ページ（ns01〜ns14・ns21）からリンクされる駅時刻表 https://noseden.ekitan.com/norikae/timetable/station/{駅コード}/d{方向}?dw={0|1}（2027-01-03取得）。noseden.hankyu.co.jp・noseden.ekitan.com の robots.txt は取得を許可',
    '各ページの平日/土休日の発車時刻・種別・行先から普通列車のみを収録し、行先に応じて妙見線・日生線の列車を再構成（日生エクスプレス＝阪急大阪梅田直通は未収録）。終着・接続駅到着は区間所要時間の中央値から推定。',
    '妙見線（川西能勢口〜妙見口）と日生線（川西能勢口〜日生中央の直通）の2路線として収録。山下での妙見口方面シャトル接続は実ダイヤどおり山下で乗換として表現。',
    '非公式・非提携。時刻表の権利は能勢電鉄株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
const report = {
  generatedAt: new Date().toISOString(),
  source: 'https://noseden.hankyu.co.jp/railway/station.html -> https://noseden.ekitan.com/norikae/timetable/station/{code}/{dir}?dw={0|1} (official station timetables, revised 2025-02-22)',
  pagesParsed: pageCount,
  parseWarnings,
  routes: stats,
  types: {
    included: Object.fromEntries(typeStats.included),
    excluded: Object.fromEntries(typeStats.excluded),
    routeExcluded: Object.fromEntries(typeStats.routeExcluded),
    unknownDest: Object.fromEntries(typeStats.unknownDest),
  },
  coverageMissing,
  coordinatePicks: coordPicks,
  warnings,
  totalTrips: trips.length,
  totalStopTimes: trips.reduce((a, t) => a + t.stops.length, 0),
  stops: stopList.length,
};
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'noseden-build.json'), JSON.stringify(report, null, 2));
console.log('noseden', {trips: report.totalTrips, stopTimes: report.totalStopTimes, stops: stopList.length, routes: routesOut.length, coverageMissing, unknownDest: Object.keys(report.types.unknownDest).length, excluded: report.types.excluded, warnings: warnings.length, coordPicks: coordPicks.length});
