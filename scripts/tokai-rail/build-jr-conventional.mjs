import fs from 'node:fs';
import path from 'node:path';
import {RAW_ROOT, ROOT, writeFeed} from './lib.mjs';
import {resolveStationSequence} from './coord-utils.mjs';

const RAW = path.join(RAW_ROOT, 'jr-central');
const parsed = JSON.parse(fs.readFileSync(path.join(RAW, 'parsed-departures.json'), 'utf8'));
const stationMap = JSON.parse(fs.readFileSync(path.join(RAW, 'station-map.json'), 'utf8'));
const listJson = JSON.parse(fs.readFileSync(path.join(RAW, 'list_line_station.json'), 'utf8'));
const extraCoords = JSON.parse(fs.readFileSync(path.join(RAW, 'extra-coords.json'), 'utf8'));
const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));

const LINE_PREFIX = {'東海道線':'tokaido','御殿場線':'gotemba','身延線':'minobu','関西線':'kansai','紀勢線':'kisei','参宮線':'sangu','高山線':'takayama','太多線':'taita','中央線':'chuo','飯田線':'iida','武豊線':'taketoyo','名松線':'meisho'};
const PREFIX_LINE = Object.fromEntries(Object.entries(LINE_PREFIX).map(([k,v])=>[v,k]));
const norm = s => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').replace(/驒/g, '騨');
const isLocal = t => !(/快速|特急|ライナー|急行/.test(t)) && /普通|ワンマン/.test(t);
const manualDir = {'kansai|奈良方面':'d','kisei|津・伊勢市方面':'d','sangu|松阪・名古屋方面':'u','takayama|富山方面':'d'};
const junctionMap = {
  tokaido: {'御殿場':'沼津','国府津':'沼津','武豊':'大府'},
  chuo: {'瀬戸口':'高蔵寺'},
  takayama: {'多治見':'美濃太田'},
  kisei: {'鳥羽':'多気','伊勢市':'多気'},
  kansai: {'玉垣':'河原田'},
  gotemba: {'三島':'沼津','静岡':'沼津'},
  minobu: {'熱海':'富士'},
  sangu: {'亀山':'多気','松阪':'多気'},
  taketoyo: {'岐阜':'大府'},
  iida: {'岡谷':'辰野','上諏訪':'辰野','松本':'辰野','茅野':'辰野'},
};

// --- coordinates (route-order sequential resolution to avoid same-name station collisions) ---
const coordIndex = new Map();
for (const o of osm) {
  const k = norm(o.name);
  if (!coordIndex.has(k)) coordIndex.set(k, []);
  coordIndex.get(k).push({
    lat: Number(o.lat),
    lon: Number(o.lon),
    operator: o.operator || '',
    network: o.network || '',
  });
}
const LINE_ANCHORS = {
  tokaido: {lat: 35.103852, lon: 139.078117}, // 熱海
  gotemba: {lat: 35.2812092, lon: 139.2142253}, // 国府津
  minobu: {lat: 35.151495, lon: 138.650923}, // 富士
  kansai: {lat: 35.170729, lon: 136.881843}, // 名古屋
  kisei: {lat: 34.8503, lon: 136.450333}, // 亀山
  sangu: {lat: 34.516396, lon: 136.57277}, // 多気
  takayama: {lat: 35.409486, lon: 136.756977}, // 岐阜
  taita: {lat: 35.3352, lon: 137.120813}, // 多治見
  chuo: {lat: 35.170729, lon: 136.881843}, // 名古屋
  iida: {lat: 34.763055, lon: 137.382176}, // 豊橋
  taketoyo: {lat: 35.008769, lon: 136.96176}, // 大府
  meisho: {lat: 34.577022, lon: 136.536447}, // 松阪
  tokaido_branch: {lat: 35.367084, lon: 136.6178}, // 大垣
};
const coordCache = new Map();
const coordPicks = [];
function isJrCandidate(c) {
  const op = `${c.operator || ''} ${c.network || ''}`.trim();
  if (!op) return true;
  return /東海旅客鉄道|JR\s*東海(?!交通事業)|JR\s*Central/i.test(op);
}
function coordCandidates(name) {
  if (extraCoords[name]) return [{lat: extraCoords[name].lat, lon: extraCoords[name].lon}];
  const all = coordIndex.get(norm(name)) || [];
  const jr = all.filter(isJrCandidate);
  return jr.length ? jr : all;
}
function resolveCoordsForLine(stationNames, anchorKey) {
  const {byName, picks} = resolveStationSequence(stationNames, coordCandidates, {
    anchor: LINE_ANCHORS[anchorKey],
    maxJumpKm: 20,
    shared: coordCache,
    keyOf: norm,
  });
  for (const p of picks) if (p.candidates > 1) coordPicks.push({...p, line: anchorKey});
  return byName;
}

// --- official line orders ---
const lines = {};
for (const l of listJson.line_list) {
  const p = LINE_PREFIX[l.line_name];
  if (p) lines[p] = l.station.map(s => s.name);
}
const mainOrder = {};
for (const p of Object.keys(lines)) {
  mainOrder[p] = p === 'tokaido' ? lines[p].filter(n => n !== '荒尾' && n !== '美濃赤坂') : lines[p].slice();
}

// --- parsed cells ---
const cells = {};
for (const f of parsed) {
  const base = f.file.split('/').pop();
  const m = /^([^_]+)_(.+)_([A-Za-z]+_(w|h|wh|e)_(u|d|ud))\.pdf$/.exec(base);
  if (!m) continue;
  const [_, prefix, station, variant, dayTok, dirTok] = m;
  const key = prefix + '_' + station;
  const info = stationMap[key];
  if (!info) continue;
  const names = lines[prefix];
  const cur = info.index;
  for (const s of f.sections || []) {
    let dir = dirTok;
    if (dirTok === 'ud') {
      const txt = s.directionText || '';
      let less = [], more = [];
      for (let i = 0; i < names.length; i++) {
        const nm = names[i];
        if (nm.length >= 2 && txt.includes(nm)) {
          if (i < cur) less.push(i); else if (i > cur) more.push(i);
        }
      }
      dir = less.length && !more.length ? 'u' : more.length && !less.length ? 'd' : (manualDir[prefix + '|' + txt] || null);
      if (!dir) throw new Error(`unclassified direction ${key} ${txt}`);
    }
    const services = s.day === 'daily' ? ['weekday', 'holiday'] : [s.day];
    for (const svc of services) {
      const k = `${key}|${svc}|${dir}`;
      cells[k] = cells[k] || new Map();
      for (const r of s.records) {
        if (!isLocal(r.type)) continue;
        const rk = [r.hour, r.minute, r.type, r.dest].join('|');
        cells[k].set(rk, r);
      }
    }
  }
}

function median(a) {
  a = a.slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

const routes = [];
const stopList = [];
const stopIdFor = new Map();
const stopByLineIndex = new Map();
const trips = [];
let tripSeq = 0;
const report = { lines: {}, fallbackDest: {}, totalTrips: 0, totalStopTimes: 0 };

function addLineStops(prefix, routeId, stationNames) {
  const coords = resolveCoordsForLine(stationNames, prefix === 'tokaido' ? routeId === 'JR_TOKAIDO_BRANCH' ? 'tokaido_branch' : 'tokaido' : prefix);
  return stationNames.map((name, i) => {
    const id = `${routeId}_S${String(i + 1).padStart(3, '0')}`;
    const c = coords.get(name);
    stopList.push({id, name, lat: c.lat, lon: c.lon});
    stopIdFor.set(id, name);
    return id;
  });
}

function destInfo(prefix, names, dest, dir, curIdx, curPos, idxInOrder, strictNames = null) {
  const nd = norm(dest);
  let idx = names.findIndex(n => norm(n) === nd);
  if (idx < 0) idx = names.findIndex(n => norm(n).length >= 2 && (nd.includes(norm(n)) || norm(n).includes(nd)));
  if (idx < 0 && junctionMap[prefix]) {
    const jn = junctionMap[prefix][dest] || junctionMap[prefix][nd];
    if (jn) idx = names.findIndex(n => norm(n) === norm(jn));
  }
  if (idx < 0) {
    if (strictNames) return null;
    idx = dir === 'd' ? names.length - 1 : 0;
    const fbKey = `${prefix}|${dest}|${dir}`;
    report.fallbackDest[fbKey] = (report.fallbackDest[fbKey] || 0) + 1;
  }
  const dp = idxInOrder.get(names[idx]);
  if (dp === undefined || dp <= curPos) {
    if (strictNames) return null;
    const fallback = dir === 'd' ? names.length - 1 : 0;
    return {idx: fallback, pos: idxInOrder.get(names[fallback])};
  }
  return {idx, pos: dp};
}

function buildTrips({prefix, routeId, names, svc, dir, stopIds, strictDest = null}) {
  const n = names.length;
  const order = dir === 'd' ? names.slice() : names.slice().reverse();
  const idxInOrder = new Map(order.map((nm, i) => [nm, i]));
  const deps = order.map((name, pos) => {
    const origIdx = lines[prefix].indexOf(name);
    const mappingKey = Object.keys(stationMap).find(k => stationMap[k].prefix === prefix && stationMap[k].ja === name);
    const raw = [...(cells[mappingKey + '|' + svc + '|' + dir]?.values() || [])];
    const arr = [];
    for (const r of raw) {
      if (strictDest && !strictDest.has(norm(r.dest))) continue;
      if (prefix === 'tokaido' && !strictDest && (norm(r.dest) === '荒尾' || norm(r.dest) === '美濃赤坂')) continue;
      const dm = destInfo(prefix, strictDest ? order : lines[prefix], r.dest, dir, origIdx, pos, idxInOrder, strictDest);
      if (!dm) continue;
      const minutes = r.hour * 60 + r.minute;
      arr.push({minutes, destPos: dm.pos, destName: order[dm.pos], type: r.type, rawDest: r.dest});
    }
    arr.sort((a, b) => a.minutes - b.minutes);
    return arr;
  });
  const gaps = [];
  for (let j = 0; j < n - 1; j++) {
    const A = [...new Set(deps[j].map(x => x.minutes))].sort((a, b) => a - b);
    const B = [...new Set(deps[j + 1].map(x => x.minutes))].sort((a, b) => a - b);
    const diffs = [];
    for (const t of A) {
      const t2 = B.find(x => x > t);
      if (t2 !== undefined) { const d = t2 - t; if (d >= 1 && d <= 45) diffs.push(d); }
    }
    gaps.push(diffs.length ? median(diffs) : null);
  }
  const defined = gaps.filter(g => g !== null);
  const fallback = defined.length ? median(defined) : 3;
  for (let j = 0; j < gaps.length; j++) if (gaps[j] === null) {
    let nearest = null;
    for (let d = 1; d < gaps.length; d++) {
      if (j - d >= 0 && gaps[j - d] !== null) { nearest = gaps[j - d]; break; }
      if (j + d < gaps.length && gaps[j + d] !== null) { nearest = gaps[j + d]; break; }
    }
    gaps[j] = nearest ?? fallback;
  }
  let active = [], matched = 0, failed = 0, startedMid = 0, closedByDest = 0;
  const complete = [];
  for (let pos = 0; pos < n; pos++) {
    if (pos > 0) {
      const still = [];
      for (const c of active) {
        if (c.destPos === pos) {
          c.stops.push({pos, minutes: c.last + gaps[pos - 1]});
          c.complete = true; complete.push(c); closedByDest++;
        } else still.push(c);
      }
      active = still;
    }
    const arr = deps[pos]; const used = new Array(arr.length).fill(false);
    if (pos > 0) {
      const nextActive = [];
      active.sort((a, b) => a.last - b.last);
      for (const c of active) {
        const gap = gaps[pos - 1]; const expected = c.last + gap;
        const tol = Math.max(10, Math.min(25, Math.round(gap * 2)));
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
            if (diff <= Math.max(4, Math.round(gap * 0.6)) && diff < bd) { bd = diff; best = k; }
          }
        }
        if (best >= 0) {
          used[best] = true; const d = arr[best];
          c.stops.push({pos, minutes: d.minutes}); c.last = d.minutes; nextActive.push(c); matched++;
        } else {
          failed++;
        }
      }
      active = nextActive;
    }
    for (let k = 0; k < arr.length; k++) {
      if (used[k]) continue;
      if (pos > 0) startedMid++;
      active.push({destPos: arr[k].destPos, last: arr[k].minutes, stops: [{pos, minutes: arr[k].minutes}]});
    }
  }
  // Build trips from complete chains only
  let kept = 0, dropped = 0, stopTimes = 0;
  for (const c of complete) {
    // ensure terminal stop is last and monotonic
    let ok = c.stops.length >= 2;
    for (let i = 1; i < c.stops.length; i++) {
      if (c.stops[i].minutes <= c.stops[i - 1].minutes) ok = false;
      if (c.stops[i].pos <= c.stops[i - 1].pos) ok = false;
    }
    if (!ok) { dropped++; continue; }
    tripSeq++; kept++;
    const tripStops = c.stops.map(s => ({stopId: stopIds[s.pos], minutes: s.minutes}));
    stopTimes += tripStops.length;
    trips.push({
      id: `JR_T${String(tripSeq).padStart(5, '0')}`, routeId, serviceId: svc === 'weekday' ? 'JR_WEEKDAY' : 'JR_HOLIDAY',
      directionId: dir === 'd' ? '0' : '1', headsign: order[c.destPos], stops: tripStops,
    });
  }
  const key = `${routeId}|${svc}|${dir}`;
  report.lines[key] = {trips: kept, dropped, stopTimes, depTotal: deps.reduce((a, d) => a + d.length, 0), matched, failed, startedMid, closedByDest, gaps: gaps.map(g => Math.round(g*10)/10)};
  return {kept, dropped, stopTimes, order, complete, deps, gaps};
}

// --- build routes/trips ---
const services = ['weekday', 'holiday'];
for (const [lineName, prefix] of Object.entries(LINE_PREFIX)) {
  if (prefix === 'tokaido') continue;
  const names = mainOrder[prefix];
  const routeId = `JR_${prefix.toUpperCase()}`;
  const stopIds = addLineStops(prefix, routeId, names);
  routes.push({id: routeId, agencyId: 'JRCONV', agencyName: '東海旅客鉄道（JR東海）', agencyUrl: 'https://jr-central.co.jp/', shortName: lineName, longName: `JR東海 ${lineName}（普通・ワンマン列車）`, routeType: 2});
  const byDir = {};
  for (const svc of services) for (const dir of ['d','u']) {
    const r = buildTrips({prefix, routeId, names, svc, dir, stopIds});
    byDir[svc + '|' + dir] = r;
    console.log(`${prefix} ${svc} ${dir}: trips=${r.kept} dropped=${r.dropped} dep=${r.deps.reduce((a,d)=>a+d.length,0)} failed=${report.lines[`JR_${prefix.toUpperCase()}|${svc}|${dir}`].failed}`);
  }
}
// --- Tokaido main + Mino-Akasaka branch ---
{
  const names = mainOrder.tokaido;
  const routeId = 'JR_TOKAIDO';
  const stopIds = addLineStops('tokaido', routeId, names);
  routes.push({id: routeId, agencyId: 'JRCONV', agencyName: '東海旅客鉄道（JR東海）', agencyUrl: 'https://jr-central.co.jp/', shortName: '東海道線', longName: 'JR東海 東海道線（熱海〜米原・普通列車）', routeType: 2});
  for (const svc of services) for (const dir of ['d','u']) {
    const r = buildTrips({prefix:'tokaido', routeId, names, svc, dir, stopIds});
    console.log(`tokaido ${svc} ${dir}: trips=${r.kept} dropped=${r.dropped} dep=${r.deps.reduce((a,d)=>a+d.length,0)} failed=${report.lines[`JR_TOKAIDO|${svc}|${dir}`].failed}`);
  }
  // branch 美濃赤坂線: 大垣 - 荒尾 - 美濃赤坂
  const bnames = ['大垣','荒尾','美濃赤坂'];
  const bRoute = 'JR_TOKAIDO_BRANCH';
  const bStops = addLineStops('tokaido', bRoute, bnames);
  routes.push({id: bRoute, agencyId: 'JRCONV', agencyName: '東海旅客鉄道（JR東海）', agencyUrl: 'https://jr-central.co.jp/', shortName: '美濃赤坂線', longName: 'JR東海 東海道本線 大垣〜美濃赤坂（美濃赤坂線・普通列車）', routeType: 2});
  const branchStrict = new Set(bnames.map(norm));
  for (const svc of services) for (const dir of ['d','u']) {
    const r = buildTrips({prefix:'tokaido', routeId:bRoute, names:bnames, svc, dir, stopIds:bStops, strictDest:branchStrict});
    console.log(`tokaido-branch ${svc} ${dir}: trips=${r.kept} dropped=${r.dropped} dep=${r.deps.reduce((a,d)=>a+d.length,0)} failed=${r.dropped}`);
  }
}

// coverage check: all stations with local departures vs stops in complete trips
const covMiss = {};
for (const t of trips) {
  const sk = t.serviceId === 'JR_WEEKDAY' ? 'weekday' : 'holiday'; const dk = t.directionId === '0' ? 'd' : 'u'; const k = t.routeId + '|' + sk + '|' + dk;
  covMiss[k] = covMiss[k] || new Set();
  for (const st of t.stops) covMiss[k].add(st.stopId);
}
report.coverageMissing = {};
const lineStopCounts = new Map();
for (const r of routes) {
  const ids = stopList.filter(s => s.id.startsWith(r.id + '_S')).map(s => s.id);
  for (const svc of ['weekday','holiday']) for (const dir of ['d','u']) {
    const k = r.id + '|' + svc + '|' + dir;
    const used = covMiss[k] || new Set();
    const missing = ids.filter(id => !used.has(id));
    if (missing.length) report.coverageMissing[k] = missing.map(id => stopList.find(s=>s.id===id).name);
  }
}
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a,t)=>a+t.stops.length,0);
report.coordinateResolved = coordCache.size;
report.coordinateAmbiguous = coordPicks;
writeFeed({
  dirName: 'jr_central_conventional',
  feedVersion: '20261224_JR東海在来線普通',
  stopList,
  routes,
  calendar: [
    {id: 'JR_WEEKDAY', days: ['1','1','1','1','1','0','0']},
    {id: 'JR_HOLIDAY', days: ['0','0','0','0','0','1','1']},
  ],
  trips,
  attribution: [
    '東海旅客鉄道（JR東海）在来線12路線（東海道線・御殿場線・身延線・関西線・紀勢線・参宮線・高山線・太多線・中央線・飯田線・武豊線・名松線＋美濃赤坂線）',
    '出典: JR東海公式「各駅の時刻表」静止PDF https://railway.jr-central.co.jp/time-schedule/srch/_pdf/（2026年3月14日改正、取得日 2026-12-24）',
    '公式PDFの駅別発車時刻表から普通・ワンマン（全駅停車）列車を再構成。快速・新快速・区間快速・特急・ホームライナー等は未収録。終着駅の到着時刻は区間所要時間の中央値から推定。',
    '非公式・非提携。時刻表の権利は東海旅客鉄道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'jr-conventional-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL trips', report.totalTrips, 'stopTimes', report.totalStopTimes, 'routes', routes.length, 'stops', stopList.length, 'fallbackDests', Object.keys(report.fallbackDest).length); console.log('COVERAGE MISSING', JSON.stringify(report.coverageMissing).slice(0,1500));
