import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {resolveStationSequence, distanceKm} from '../tokai-rail/coord-utils.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'hanshin');
const parsed = JSON.parse(fs.readFileSync(path.join(RAW, 'parsed.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));
const linesJson = JSON.parse(fs.readFileSync(path.join(RAW, 'timetable.json'), 'utf8'));
const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();

// station slug -> Japanese name from Hanshin timetable metadata
const slugToName = new Map();
for (const line of linesJson) for (const st of line.station || []) slugToName.set(st.val, st.txt);
const lineByVal = Object.fromEntries(linesJson.map((l) => [l.val, l]));

// route definitions: travel order = forward (directionId 0)
const honsenBase = lineByVal.honsen.station.map((s) => s.txt);
const honsen = [...honsenBase, '西元町', '高速神戸', '新開地', '大開', '高速長田'];
const namba = lineByVal.nishiosaka.station.map((s) => s.txt);
const mukogawa = lineByVal.mukogawa.station.map((s) => s.txt);
const ROUTES = {
  honsen: {
    names: honsen,
    codeToTravel: {u: 'u', h: 'd'},
    routeId: 'HS_HONSEN', shortName: '阪神本線・神戸高速線', longName: '阪神電気鉄道 本線・神戸高速線（普通列車）',
    endpoint: {d: '高速長田', u: '大阪梅田'},
  },
  namba: {
    names: namba,
    codeToTravel: {n: 'd', a: 'u'},
    routeId: 'HS_NAMBA', shortName: '阪神なんば線', longName: '阪神電気鉄道 なんば線（普通列車）',
    endpoint: {d: '大阪難波', u: '尼崎'},
  },
  mukogawa: {
    names: mukogawa,
    codeToTravel: {d: 'd', m: 'u'},
    routeId: 'HS_MUKOGAWA', shortName: '阪神武庫川線', longName: '阪神電気鉄道 武庫川線（普通列車）',
    endpoint: {d: '武庫川団地前', u: '武庫川'},
  },
};
const codeToRoute = {u: 'honsen', h: 'honsen', n: 'namba', a: 'namba', d: 'mukogawa', m: 'mukogawa'};
const parseCache = new Map(parsed.map((p) => [p.file, p]));

// group parsed records: route|stationName|travelDir|service
const records = new Map();
for (const pdf of manifest.pdfs) {
  const routeKey = codeToRoute[pdf.dirCode];
  if (!routeKey || pdf.dirCode === 'k') continue;
  const travelDir = ROUTES[routeKey].codeToTravel[pdf.dirCode];
  if (!travelDir) continue;
  const name = slugToName.get(pdf.stationSlug);
  if (!name) throw new Error(`unknown station slug ${pdf.stationSlug}`);
  const p = parseCache.get(pdf.file);
  if (!p || !p.records) continue;
  const key = `${routeKey}|${norm(name)}|${travelDir}|${pdf.day}`;
  if (!records.has(key)) records.set(key, []);
  records.get(key).push(...p.records);
}

const fallbackLog = {};
function resolveDest(routeKey, order, idxInOrder, dest, pos) {
  const nd = norm(dest);
  let idx = order.findIndex((n) => norm(n) === nd);
  if (idx >= 0) {
    if (idx > pos) return idx;
  }
  if (routeKey === 'honsen') {
    // 尼崎から阪神なんば線・近鉄へ直通する列車は尼崎で切る
    if (['大阪難波', '近鉄奈良', '大和西大寺', '東生駒', '東花園'].some((n) => norm(n) === nd)) {
      const j = idxInOrder.get(norm('尼崎'));
      if (j !== undefined && j > pos) return j;
    }
  }
  const fb = `${routeKey}|${dest}|${nd}`;
  fallbackLog[fb] = (fallbackLog[fb] || 0) + 1;
  return order.length - 1;
}

function median(a) {
  a = a.slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function buildRouteDir(routeKey, svc, travelDir, stopIdsByPos) {
  const def = ROUTES[routeKey];
  const order = travelDir === 'd' ? def.names.slice() : def.names.slice().reverse();
  const idxInOrder = new Map(order.map((n, i) => [norm(n), i]));
  const deps = order.map((name, pos) => {
    const raw = records.get(`${routeKey}|${norm(name)}|${travelDir}|${svc}`) || [];
    const out = [];
    for (const r of raw) {
      const minutes = r.hour * 60 + r.minute;
      const destPos = resolveDest(routeKey, order, idxInOrder, r.dest, pos);
      if (destPos <= pos) continue;
      out.push({minutes, destPos, dest: order[destPos], rawDest: r.dest});
    }
    out.sort((a, b) => a.minutes - b.minutes);
    return out;
  });
  // infer segment gaps from nearest-later median
  const gaps = [];
  for (let j = 0; j < order.length - 1; j++) {
    const A = [...new Set(deps[j].map((x) => x.minutes))].sort((a, b) => a - b);
    const B = [...new Set(deps[j + 1].map((x) => x.minutes))].sort((a, b) => a - b);
    const diffs = [];
    for (const t of A) {
      const t2 = B.find((x) => x > t);
      if (t2 !== undefined) { const d = t2 - t; if (d >= 1 && d <= 25) diffs.push(d); }
    }
    gaps.push(diffs.length ? median(diffs) : null);
  }
  const defined = gaps.filter((g) => g !== null);
  const fallback = defined.length ? median(defined) : 1;
  for (let j = 0; j < gaps.length; j++) if (gaps[j] === null) {
    let nearest = null;
    for (let d = 1; d < gaps.length; d++) {
      if (j - d >= 0 && gaps[j - d] !== null) { nearest = gaps[j - d]; break; }
      if (j + d < gaps.length && gaps[j + d] !== null) { nearest = gaps[j + d]; break; }
    }
    gaps[j] = nearest ?? fallback;
  }
  // chains
  let active = [], complete = [], matched = 0, failed = 0, startedMid = 0, closedByDest = 0;
  for (let pos = 0; pos < order.length; pos++) {
    if (pos > 0) {
      const still = [];
      for (const c of active) {
        if (c.destPos === pos) {
          c.stops.push({pos, minutes: c.last + gaps[pos - 1]});
          complete.push(c); closedByDest++;
        } else still.push(c);
      }
      active = still;
    }
    const arr = deps[pos];
    const used = new Array(arr.length).fill(false);
    if (pos > 0) {
      const next = [];
      active.sort((a, b) => a.last - b.last);
      for (const c of active) {
        const gap = gaps[pos - 1]; const expected = c.last + gap;
        const tol = Math.max(3, Math.min(12, Math.round(gap * 2)));
        let best = -1, bd = Infinity;
        for (let k = 0; k < arr.length; k++) {
          if (used[k]) continue; const d = arr[k]; if (d.destPos !== c.destPos) continue;
          const diff = Math.abs(d.minutes - expected);
          if (diff <= tol && diff < bd) { bd = diff; best = k; }
        }
        if (best < 0) {
          bd = Infinity;
          for (let k = 0; k < arr.length; k++) {
            if (used[k]) continue; const d = arr[k]; if (d.destPos < pos) continue;
            const diff = Math.abs(d.minutes - expected);
            if (diff <= Math.max(2, Math.round(gap * 0.6)) && diff < bd) { bd = diff; best = k; }
          }
        }
        if (best >= 0) {
          used[best] = true; const d = arr[best];
          c.stops.push({pos, minutes: d.minutes}); c.last = d.minutes; next.push(c); matched++;
        } else failed++;
      }
      active = next;
    }
    for (let k = 0; k < arr.length; k++) {
      if (used[k]) continue;
      if (pos > 0) startedMid++;
      active.push({destPos: arr[k].destPos, last: arr[k].minutes, stops: [{pos, minutes: arr[k].minutes}]});
    }
  }
  return {order, deps, gaps, complete, matched, failed, startedMid, closedByDest, stopIdsByPos};
}

// --- coordinates ---
const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));
const osmIdx = new Map();
for (const o of osm) { const k = norm(o.name); if (!osmIdx.has(k)) osmIdx.set(k, []); osmIdx.get(k).push(o); }
const ANCHORS = {honsen: [34.7025, 135.4960], namba: [34.7187, 135.4800], mukogawa: [34.7130, 135.3860]};
function candidatesFor(name) {
  const all = osmIdx.get(norm(name)) || [];
  const plain = all.filter((c) => String(c.station || '').toLowerCase() !== 'subway' && c.subway !== 'yes');
  return plain.length ? plain : all;
}
const sharedCoords = new Map();
const coordPicks = [];
const warnings = [];
const stopList = [];
const routes = [];
const routeStops = {};
for (const [routeKey, def] of Object.entries(ROUTES)) {
  for (const n of def.names) if (!candidatesFor(n).length) throw new Error(`missing Hanshin coord: ${n}`);
  const anchor = {lat: ANCHORS[routeKey][0], lon: ANCHORS[routeKey][1]};
  const {byName, picks} = resolveStationSequence(def.names, candidatesFor, {anchor, maxJumpKm: 10, shared: sharedCoords, keyOf: norm});
  for (const p of picks) {
    if (p.candidates > 1) coordPicks.push({routeId: def.routeId, ...p});
    if (p.kmFromPrevious > 3.5) warnings.push({routeId: def.routeId, from: def.names[picks.indexOf(p)-1], to: p.name, km: p.kmFromPrevious});
  }
  routeStops[routeKey] = def.names.map((name, i) => {
    const c = byName.get(name);
    const id = `${def.routeId}_S${String(i + 1).padStart(3, '0')}`;
    stopList.push({id, name, lat: c.lat, lon: c.lon});
    return {id, name, lat: c.lat, lon: c.lon};
  });
  routes.push({id: def.routeId, agencyId: 'HS', agencyName: '阪神電気鉄道', agencyUrl: 'https://www.hanshin.co.jp/', shortName: def.shortName, longName: def.longName, routeType: 2});
}

// --- build trips ---
const trips = [];
let seq = 0;
const nambaOsakaGap = {};
const report = {generatedAt: new Date().toISOString(), source: 'https://www.hanshin.co.jp/station/ (official timetable PDF, revised 2025-02-22)', pdfCount: manifest.pdfs.length, routes: {}, coverageMissing: {}, fallbackDest: fallbackLog, coordinatePicks: coordPicks, warnings};
for (const [routeKey, def] of Object.entries(ROUTES)) {
  const stops = routeStops[routeKey];
  for (const svc of ['weekday', 'holiday']) {
    for (const travelDir of ['d', 'u']) {
      const order = travelDir === 'd' ? def.names.slice() : def.names.slice().reverse();
      const stopIdsByPos = order.map((n) => stops.find((s) => norm(s.name) === norm(n)).id);
      const r = buildRouteDir(routeKey, svc, travelDir, stopIdsByPos);
      if (routeKey === 'namba' && travelDir === 'd') nambaOsakaGap[svc] = r.gaps[order.length - 2] ?? 2;
      let syntheticOrigin = 0;
      if (routeKey === 'namba' && travelDir === 'u') {
        const gap = nambaOsakaGap[svc] ?? 2;
        for (const c of r.complete) {
          if (c.stops[0]?.pos === 1) {
            const firstMin = c.stops[0].minutes - gap;
            if (firstMin > 0) { c.stops.unshift({pos: 0, minutes: firstMin}); syntheticOrigin++; }
          }
        }
      }
      let kept = 0, dropped = 0, stopsCount = 0, depTotal = r.deps.reduce((a, d) => a + d.length, 0);
      for (const c of r.complete) {
        let ok = c.stops.length >= 2;
        for (let i = 1; i < c.stops.length; i++) if (c.stops[i].minutes <= c.stops[i - 1].minutes || c.stops[i].pos <= c.stops[i - 1].pos) ok = false;
        if (!ok) { dropped++; continue; }
        seq++; kept++;
        const tripStops = c.stops.map((s) => ({stopId: stopIdsByPos[s.pos], minutes: s.minutes}));
        stopsCount += tripStops.length;
        trips.push({id: `HS_T${String(seq).padStart(5, '0')}`, routeId: def.routeId, serviceId: svc === 'weekday' ? 'HS_WEEKDAY' : 'HS_HOLIDAY', directionId: travelDir === 'd' ? '0' : '1', headsign: order[c.destPos], stops: tripStops});
      }
      const key = `${def.routeId}|${svc}|${travelDir}`;
      report.routes[key] = {trips: kept, dropped, stopTimes: stopsCount, depTotal, matched: r.matched, failed: r.failed, startedMid: r.startedMid, closedByDest: r.closedByDest, syntheticOrigin, gaps: r.gaps.map((g) => Math.round(g * 10) / 10)};
      console.log(routeKey, svc, travelDir, 'trips', kept, 'dropped', dropped, 'dep', depTotal, 'failed', r.failed, 'gaps', r.gaps.map((g) => Math.round(g * 10) / 10).slice(0, 8));
    }
  }
}
// coverage check
const used = {};
for (const t of trips) {
  const sk = `${t.routeId}|${t.serviceId === 'HS_WEEKDAY' ? 'weekday' : 'holiday'}|${t.directionId === '0' ? 'd' : 'u'}`;
  used[sk] = used[sk] || new Set();
  for (const s of t.stops) used[sk].add(s.stopId);
}
for (const [routeKey, def] of Object.entries(ROUTES)) {
  for (const svc of ['weekday', 'holiday']) for (const travelDir of ['d','u']) {
    const key = `${def.routeId}|${svc}|${travelDir}`;
    const ids = routeStops[routeKey].map((s) => s.id);
    const missing = ids.filter((id) => !used[key]?.has(id));
    if (missing.length) report.coverageMissing[key] = missing.map((id) => stopList.find((s) => s.id === id).name);
  }
}
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);
report.tripCount = report.totalTrips;
report.stopTimes = report.totalStopTimes;
writeFeed({
  dirName: 'hanshin',
  feedVersion: '20261225_HANSHIN',
  stopList,
  routes,
  calendar: [
    {id: 'HS_WEEKDAY', days: ['1','1','1','1','1','0','0']},
    {id: 'HS_HOLIDAY', days: ['0','0','0','0','0','1','1']},
  ],
  trips,
  attribution: [
    '阪神電気鉄道（阪神本線・神戸高速線・阪神なんば線・阪神武庫川線）の駅別時刻表PDF（2025年2月22日改正）',
    '出典: 阪神電車 公式駅ページ https://www.hanshin.co.jp/station/ の標準発車時刻表PDF（2026-12-25取得）',
    '公式PDFの普通列車（黒字・当社列車）から再構成。快速急行・直通特急・特急・急行・区間急行・準急等は未収録。終着駅到着時刻は区間所要時間の中央値から推定。',
    '阪神なんば線の大阪難波駅は阪神PDFがなく近鉄時刻表のみのため、大阪難波発は桜川発車時刻と区間所要時間から推定補完。西代は阪神PDFなし（山陽電鉄側）のため高速長田まで収録。神戸高速線の阪急列車（花隈・高速神戸の阪急方面）は既存hankyuフィードを使用。',
    '非公式・非提携。時刻表の権利は阪神電気鉄道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'hanshin-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL', {trips: report.totalTrips, stopTimes: report.totalStopTimes, coverageMissing: report.coverageMissing, warnings});
