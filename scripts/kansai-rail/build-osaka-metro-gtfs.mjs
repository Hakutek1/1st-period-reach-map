import fs from 'node:fs';
import path from 'node:path';
import {ROOT, GTFS_DIR, fetchCached} from '../tokai-rail/lib.mjs';
import {resolveStationSequence, distanceKm} from '../tokai-rail/coord-utils.mjs';

const BASE = 'https://kensaku.osakametro.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'osaka-metro');
const CACHE = path.join(RAW, 'cache');
const REPORT_PATH = path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'osaka-metro-build.json');

const ROUTES = [
  {lineId: '1019', name: '御堂筋線・北大阪急行線', srcLines: [10, 90], prefix: 'M'},
  {lineId: '1020', name: '谷町線', srcLines: [20], prefix: 'T'},
  {lineId: '1021', name: '四つ橋線', srcLines: [30], prefix: 'Y'},
  {lineId: '1022', name: '中央線', srcLines: [40], prefix: 'C'},
  {lineId: '1023', name: '千日前線', srcLines: [50], prefix: 'S'},
  {lineId: '1024', name: '堺筋線', srcLines: [60], prefix: 'K'},
  {lineId: '1025', name: '長堀鶴見緑地線', srcLines: [70], prefix: 'N'},
  {lineId: '1026', name: 'ニュートラム', srcLines: [80], prefix: 'P'},
  {lineId: '1027', name: '今里筋線', srcLines: [75], prefix: 'I'},
];

const ALIAS = {'あびこ': '我孫子'};
const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();
const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '');
const decode = (s) => String(s ?? '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function parseLinePage(html) {
  const out = [];
  const re = /href="(\/timetable\/subway\/dia\/station\/(\d+))"[\s\S]*?<img src="[^"]*\/([A-Z]\d+)-[0-9a-f]+\.png"[\s\S]*?<p class="station">([\s\S]*?)<span>([\s\S]*?)<\/span>/g;
  for (const m of html.matchAll(re)) {
    out.push({sid: m[2], code: m[3], name: decode(stripTags(m[4])).replace(/\s+/g, ''), kana: decode(stripTags(m[5])).replace(/\s+/g, '')});
  }
  return out;
}

function parseStationLinks(html, sid) {
  const out = [];
  const re = /<a[^>]+href="(\/timetable\/subway\/dia\/station\/\d+\/(\d+)\/(\d+))"[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of html.matchAll(re)) {
    const label = decode(stripTags(m[4])).replace(/\s+/g, ' ').trim();
    if (!out.some((x) => x.lineId === m[2] && x.dir === m[3])) {
      out.push({lineId: m[2], dir: m[3], label, href: m[1]});
    }
  }
  return out;
}

function parseLegends(html) {
  const map = new Map();
  const re = /<span class="hanrei">([\s\S]*?)<\/span>/g;
  for (const m of html.matchAll(re)) {
    const text = norm(decode(stripTags(m[1])));
    const parts = text.split(/…|\.{2,}/);
    if (parts.length < 2) continue;
    let marker = parts[0].replace(/^無印$/, '無印');
    const dest = parts.slice(1).join('…').replace(/行$/, '');
    map.set(marker || '無印', dest);
  }
  return map;
}

function parseTableBlock(block) {
  const items = [];
  let lastHour = -1;
  const rowRe = /<tr>\s*<th class="h_cell">(\d+)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g;
  for (const m of block.matchAll(rowRe)) {
    let hour = Number(m[1]);
    if (hour < lastHour) hour += 24;
    lastHour = hour;
    const itemRe = /<div class="item">\s*<div class="sub">([\s\S]*?)<\/div>\s*<div>(\d+)<\/div>\s*<\/div>/g;
    for (const it of m[2].matchAll(itemRe)) {
      const markerRaw = decode(stripTags(it[1])).replace(/[\s　]/g, '');
      items.push({hour, minute: Number(it[2]), marker: markerRaw || '無印'});
    }
  }
  return items;
}

export function parseTimetablePage(html) {
  const legends = parseLegends(html);
  const services = {};
  const blockRe = /<div class="section_s timetable_body (heijitsu|kyujitsu)">([\s\S]*?)<\/table>/g;
  for (const m of html.matchAll(blockRe)) {
    const svc = m[1] === 'heijitsu' ? 'weekday' : 'holiday';
    const raw = parseTableBlock(m[2]);
    services[svc] = raw.map((r) => {
      const marker = r.marker === '無印' || r.marker === '' ? '無印' : r.marker;
      const dest = legends.get(marker) ?? legends.get('無印') ?? '';
      return {minutes: r.hour * 60 + r.minute, hour: r.hour, minute: r.minute, marker, dest: dest.replace(/行$/, '')};
    }).sort((a, b) => a.minutes - b.minutes);
  }
  const rev = /<p class="text right">\s*([^<]+?)\s*<\/p>/.exec(html);
  return {services, legends: Object.fromEntries(legends), revision: rev ? decode(rev[1]).trim() : ''};
}

async function main() {
  fs.mkdirSync(CACHE, {recursive: true});
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});
  const lineStations = new Map();
  for (const r of ROUTES) {
    const byCode = new Map();
    for (const src of r.srcLines) {
      const file = path.join(CACHE, `rail_${src}.html`);
      const html = await fetchCached(`${BASE}/timetable/subway/dia/rail/${src}`, file);
      for (const s of parseLinePage(html)) {
        if (!byCode.has(s.code)) byCode.set(s.code, s);
      }
    }
    const stations = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric: true}));
    if (stations.length < 2) throw new Error(`line ${r.lineId}: no stations`);
    lineStations.set(r.lineId, stations);
  }

  const stationIds = new Set();
  for (const stations of lineStations.values()) for (const s of stations) stationIds.add(s.sid);
  const stationLinks = new Map();
  const stationNames = new Map();
  for (const sid of stationIds) {
    const file = path.join(CACHE, `station_${sid}.html`);
    const html = await fetchCached(`${BASE}/timetable/subway/dia/station/${sid}`, file);
    stationLinks.set(sid, parseStationLinks(html, sid));
    const nm = /<title>([\s\S]*?)<\/title>/.exec(html);
    if (nm) stationNames.set(sid, decode(stripTags(nm[1])).split(' - ')[0].trim());
  }

  const timetables = new Map();
  let fetchedPages = 0;
  for (const r of ROUTES) {
    const stations = lineStations.get(r.lineId);
    for (const s of stations) {
      const links = stationLinks.get(s.sid) || [];
      for (const l of links.filter((x) => x.lineId === r.lineId)) {
        const key = `${s.sid}|${l.lineId}|${l.dir}`;
        if (timetables.has(key)) continue;
        const file = path.join(CACHE, `tt_${s.sid}_${l.lineId}_${l.dir}.html`);
        const existed = fs.existsSync(file) && fs.statSync(file).size > 20;
        const html = await fetchCached(`${BASE}${l.href}`, file);
        if (!existed) {
          fetchedPages++;
          await new Promise((res) => setTimeout(res, 60));
        }
        const parsed = parseTimetablePage(html);
        timetables.set(key, {...parsed, sid: s.sid, lineId: l.lineId, dir: l.dir, directionLabel: l.label});
      }
    }
  }

  const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));
  const coordIndex = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!coordIndex.has(k)) coordIndex.set(k, []);
    coordIndex.get(k).push({lat: Number(o.lat), lon: Number(o.lon), operator: o.operator || '', network: o.network || ''});
  }
  const OM_RE = /大阪市高速電気軌道|大阪高速鉄道|北大阪急行|大阪メトロ|Osaka Metro/i;
  function candidatesFor(name) {
    const key = norm(ALIAS[name] || name);
    const all = coordIndex.get(key) || [];
    const om = all.filter((c) => OM_RE.test(`${c.operator} ${c.network}`));
    return om.length ? om : all;
  }

  const OSM = loadOsm();
  function loadOsm() {
    return osm;
  }
  const ANCHORS = {
    '1019': [34.831376, 135.48906],
    '1020': [34.754, 135.575],
    '1021': [34.699482, 135.49565],
    '1022': [34.652946, 135.390524],
    '1023': [34.694371, 135.474873],
    '1024': [34.710, 135.510],
    '1025': [34.665618, 135.47869],
    '1026': [34.649, 135.411],
    '1027': [34.752, 135.545],
  };
  const extraCoords = {};
  const coordCache = new Map();
  const routeStations = {};
  const coordPicks = [];
  for (const r of ROUTES) {
    const stations = lineStations.get(r.lineId);
    const names = stations.map((s) => s.name);
    for (const s of stations) {
      if (!candidatesFor(s.name).length) {
        throw new Error(`Unresolved Osaka Metro coordinate: ${r.lineId} ${s.code} ${s.name}`);
      }
    }
    const {byName, picks} = resolveStationSequence(names, candidatesFor, {
      anchor: {lat: ANCHORS[r.lineId][0], lon: ANCHORS[r.lineId][1]},
      maxJumpKm: 15,
      shared: coordCache,
      keyOf: norm,
    });
    for (const p of picks) if (p.candidates > 1) coordPicks.push({...p, lineId: r.lineId});
    routeStations[r.lineId] = stations.map((s, i) => {
      const c = byName.get(s.name);
      return {...s, idx: i, lat: c.lat, lon: c.lon, stopId: `OM${r.lineId}_${s.code}`};
    });
  }

  const THROUGH = {
    '1022': {boundary: '長田', tokens: ['学研奈良登美ケ丘', '学研奈良登美ヶ丘', '生駒']},
    '1024': {boundary: '天神橋筋六丁目', tokens: ['北千里', '高槻', '高槻市', '京都', '京都河原町', '河原町']},
  };

  function directionOrdering(r) {
    const stations = routeStations[r.lineId];
    const votes = new Map();
    for (const s of stations) {
      for (const l of (stationLinks.get(s.sid) || []).filter((x) => x.lineId === r.lineId)) {
        const lab = norm(l.label).replace(/方面行$/, '').replace(/方面$/, '');
        let destIdx = stations.findIndex((x) => lab.includes(norm(x.name)) || norm(x.name).includes(lab));
        if (destIdx < 0 && THROUGH[r.lineId]) {
          if (THROUGH[r.lineId].tokens.some((t) => lab.includes(norm(t)))) {
            destIdx = stations.findIndex((x) => x.name === THROUGH[r.lineId].boundary);
          }
        }
        if (destIdx >= 0 && destIdx !== s.idx) {
          const v = votes.get(l.dir) || {asc: 0, desc: 0, labels: new Set()};
          if (destIdx > s.idx) v.asc++;
          else v.desc++;
          v.labels.add(l.label);
          votes.set(l.dir, v);
        }
      }
    }
    const dirs = [...new Set([...(votes.keys())])].sort();
    const dirInfo = {};
    for (const d of dirs) {
      const v = votes.get(d);
      dirInfo[d] = v.asc >= v.desc ? 'asc' : 'desc';
    }
    if (!dirInfo['1']) dirInfo['1'] = 'asc';
    if (!dirInfo['2']) dirInfo['2'] = 'desc';
    return {dirInfo, votes: Object.fromEntries([...votes].map(([k, v]) => [k, {asc: v.asc, desc: v.desc, labels: [...v.labels]}]))};
  }

  const routes = ROUTES.map((r) => ({
    id: `OSAKA_METRO_${r.lineId}`,
    agencyId: 'osaka_metro',
    agencyName: '大阪市高速電気軌道',
    agencyUrl: 'https://www.osakametro.co.jp/',
    shortName: r.name,
    longName: `${r.name}（${routeStations[r.lineId][0].name}〜${routeStations[r.lineId].at(-1).name}）`,
    routeType: 1,
    lineId: r.lineId,
  }));
  const routeMap = new Map(routes.map((r) => [r.lineId, r]));
  const stopList = [];
  for (const r of routes) {
    for (const s of routeStations[r.lineId]) {
      stopList.push({id: s.stopId, name: s.name, lat: s.lat, lon: s.lon});
    }
  }

  const fallbackDest = {};
  const skippedDeps = {};
  const directionReport = {};
  const trips = [];
  let tripSeq = 0;

  function mapDest(r, stationOrder, destRaw) {
    const nd = norm(destRaw).replace(/行$/, '');
    let idx = stationOrder.findIndex((s) => norm(s.name) === nd);
    if (idx < 0) idx = stationOrder.findIndex((s) => nd.length >= 2 && (nd.includes(norm(s.name)) || norm(s.name).includes(nd)));
    if (idx < 0 && THROUGH[r.lineId]) {
      idx = stationOrder.findIndex((s) => s.name === THROUGH[r.lineId].boundary);
    }
    return idx;
  }

  function buildFor(r, service, dir, ordering) {
    const stations = routeStations[r.lineId];
    const order = ordering === 'asc' ? stations : stations.slice().reverse();
    const n = order.length;
    const dirInfo = directionOrdering(r);
    const directionLabel = timetables.get(`${stations[0].sid}|${r.lineId}|${dir}`)?.directionLabel || '';
    const depByPos = [];
    for (let pos = 0; pos < n; pos++) {
      const s = order[pos];
      const tt = timetables.get(`${s.sid}|${r.lineId}|${dir}`);
      const recs = tt?.services?.[service] || [];
      const deps = [];
      for (const rec of recs) {
        const dp = mapDest(r, order, rec.dest);
        if (dp < 0) {
          const key = `${r.lineId}|${dir}|${service}|${rec.dest}`;
          fallbackDest[key] = (fallbackDest[key] || 0) + 1;
          const fb = ordering === 'asc' ? n - 1 : 0;
          dp = fb;
        }
        if (dp <= pos) {
          const key = `${r.lineId}|${dir}|${service}|${rec.dest}`;
          skippedDeps[key] = (skippedDeps[key] || 0) + 1;
          continue;
        }
        deps.push({minutes: rec.minutes, destRaw: rec.dest, destKey: norm(rec.dest).replace(/行$/, ''), destPos: dp, marker: rec.marker});
      }
      deps.sort((a, b) => a.minutes - b.minutes || a.destPos - b.destPos);
      depByPos[pos] = deps;
    }

    let active = [];
    const segTimes = new Map();
    const newTrip = (pos, dep) => {
      const id = `OSM_${r.lineId}_${service}_${dir}_${String(++tripSeq).padStart(5, '0')}`;
      const t = {id, destPos: dep.destPos, destRaw: dep.destRaw, destKey: dep.destKey, lastPos: pos, lastMin: dep.minutes, stops: [{pos, stopId: order[pos].stopId, min: dep.minutes, arr: false}]};
      return t;
    };
    const closeAt = (t, pos, arrMin) => {
      if (t.stops.at(-1)?.pos === pos) return;
      t.stops.push({pos, stopId: order[pos].stopId, min: arrMin, arr: true});
    };
    const hyd = {};

    for (let pos = 0; pos < n; pos++) {
      const deps = depByPos[pos] || [];
      if (pos === 0) {
        for (const d of deps) active.push(newTrip(0, d));
        continue;
      }
      const continuing = active.filter((t) => t.destPos > pos);
      const ending = active.filter((t) => t.destPos === pos);
      const groups = new Map();
      for (const t of continuing) {
        if (!groups.has(t.destKey)) groups.set(t.destKey, {trips: [], deps: []});
        groups.get(t.destKey).trips.push(t);
      }
      for (const d of deps) {
        if (!groups.has(d.destKey)) groups.set(d.destKey, {trips: [], deps: []});
        groups.get(d.destKey).deps.push(d);
      }
      const matchedPairs = [];
      const unmatchedActive = [];
      for (const [, g] of groups) {
        g.trips.sort((a, b) => a.lastMin - b.lastMin);
        g.deps.sort((a, b) => a.minutes - b.minutes);
        if (!g.trips.length) {
          for (const d of g.deps) active.push(newTrip(pos, d));
          continue;
        }
        if (!g.deps.length) {
          unmatchedActive.push(...g.trips);
          continue;
        }
        const diffCount = new Map();
        for (const t of g.trips) for (const d of g.deps) {
          const diff = d.minutes - t.lastMin;
          if (diff > 0 && diff <= 15) diffCount.set(diff, (diffCount.get(diff) || 0) + 1);
        }
        let offset = 0, bestCount = 0;
        for (const [diff, count] of diffCount) {
          if (count > bestCount || (count === bestCount && diff > 0 && offset === 0)) {
            bestCount = count;
            offset = diff;
          }
        }
        if (!bestCount) offset = [...segTimes.values()].length ? median([...segTimes.values()]) : 2;
        const used = new Set();
        for (const d of g.deps) {
          let best = null, bestErr = Infinity;
          for (const t of g.trips) {
            if (used.has(t)) continue;
            const diff = d.minutes - t.lastMin;
            const err = Math.abs(diff - offset);
            if (diff > 0 && err <= 2 && err < bestErr) {
              best = t;
              bestErr = err;
            }
          }
          if (best) {
            best.stops.push({pos, stopId: order[pos].stopId, min: d.minutes, arr: false});
            matchedPairs.push(d.minutes - best.lastMin);
            best.lastMin = d.minutes;
            best.lastPos = pos;
            used.add(best);
          } else {
            active.push(newTrip(pos, d));
          }
        }
        for (const t of g.trips) if (!used.has(t)) unmatchedActive.push(t);
      }
      if (matchedPairs.length) {
        const med = median(matchedPairs);
        segTimes.set(pos, med);
      } else if (!segTimes.has(pos)) {
        segTimes.set(pos, median([...segTimes.values()].length ? [...segTimes.values()] : [2]));
      }
      const arrMed = segTimes.get(pos);
      for (const t of ending) closeAt(t, pos, t.lastMin + arrMed);
      for (const t of unmatchedActive) closeAt(t, pos, t.lastMin + arrMed);
      active = [...continuing.filter((t) => t.lastPos === pos), ...active.filter((t) => t.lastPos === pos)];
      active = active.filter((t, i, a) => a.indexOf(t) === i);
      if (pos === n - 1) {
        for (const t of active) closeAt(t, n - 1, t.lastMin + arrMed);
        active = [];
      }
    }
    for (const t of active) {
      if (t.destPos > t.lastPos) closeAt(t, t.destPos, t.lastMin + (segTimes.get(t.destPos) || 2));
    }
    const built = trips.length;
    for (const t of trips.slice(built)) {}
    return {segTimes: Object.fromEntries([...segTimes].map(([k, v]) => [k, Math.round(v * 10) / 10])), depCount: depByPos.reduce((a, x) => a + x.length, 0), label: directionLabel};
  }

  function median(a) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function alignGroup(trips, deps) {
    trips.sort((a, b) => a.lastMin - b.lastMin);
    deps.sort((a, b) => a.minutes - b.minutes);
    if (!trips.length) return {pairs: [], unmatchedTrips: [], unmatchedDeps: deps.slice(), offset: 0};
    if (!deps.length) return {pairs: [], unmatchedTrips: trips.slice(), unmatchedDeps: [], offset: 0};
    let best = null;
    for (let offset = 1; offset <= 12; offset++) {
      for (const tol of [1, 2]) {
        let i = 0;
        const pairs = [];
        let err = 0;
        for (let j = 0; j < deps.length; j++) {
          const b = deps[j].minutes;
          while (i < trips.length && b - trips[i].lastMin > offset + tol) i++;
          if (i >= trips.length) break;
          const diff = b - trips[i].lastMin;
          if (diff >= offset - tol && diff <= offset + tol) {
            pairs.push([trips[i], deps[j]]);
            err += Math.abs(diff - offset);
            i++;
          }
        }
        if (!best || pairs.length > best.pairs.length || (pairs.length === best.pairs.length && err < best.err)) {
          best = {pairs, err, offset, tol};
        }
      }
    }
    const mt = new Set(best.pairs.map((p) => p[0]));
    const md = new Set(best.pairs.map((p) => p[1]));
    return {
      pairs: best.pairs,
      unmatchedTrips: trips.filter((t) => !mt.has(t)),
      unmatchedDeps: deps.filter((d) => !md.has(d)),
      offset: best.offset,
      tol: best.tol,
    };
  }

  function emitTripsFor(r, service, dir, ordering) {
    const stations = routeStations[r.lineId];
    const order = ordering === 'asc' ? stations : stations.slice().reverse();
    const n = order.length;
    const depByPos = [];
    for (let pos = 0; pos < n; pos++) {
      const s = order[pos];
      const tt = timetables.get(`${s.sid}|${r.lineId}|${dir}`);
      const recs = tt?.services?.[service] || [];
      const deps = [];
      for (const rec of recs) {
        let dp = mapDest(r, order, rec.dest);
        if (dp < 0) {
          const key = `${r.lineId}|${dir}|${service}|${rec.dest}`;
          fallbackDest[key] = (fallbackDest[key] || 0) + 1;
          dp = ordering === 'asc' ? n - 1 : 0;
        }
        if (dp <= pos) {
          const key = `${r.lineId}|${dir}|${service}|${rec.dest}`;
          skippedDeps[key] = (skippedDeps[key] || 0) + 1;
          continue;
        }
        deps.push({minutes: rec.minutes, destRaw: rec.dest, destKey: norm(rec.dest).replace(/行$/, ''), destPos: dp, marker: rec.marker});
      }
      deps.sort((a, b) => a.minutes - b.minutes || a.destPos - b.destPos);
      depByPos[pos] = deps;
    }
    const active = [];
    const segTimes = new Map();
    let created = 0;
    const newTrip = (pos, dep) => {
      const id = `OSM_${r.lineId}_${service}_${dir}_${String(++tripSeq).padStart(5, '0')}`;
      created++;
      const t = {id, destPos: dep.destPos, destRaw: dep.destRaw, destKey: dep.destKey, lastPos: pos, lastMin: dep.minutes, stops: [{pos, stopId: order[pos].stopId, min: dep.minutes, arr: false}]};
      return t;
    };
    const closeAt = (t, pos, arrMin) => {
      if (t.stops.at(-1)?.pos === pos) return;
      if (arrMin <= t.lastMin) arrMin = t.lastMin + 1;
      t.stops.push({pos, stopId: order[pos].stopId, min: arrMin, arr: true});
      t.closed = true;
      trips.push({routeId: routeMap.get(r.lineId).id, serviceId: `osaka_metro_${service}`, id: t.id, directionId: dir === '1' ? '0' : '1', headsign: t.destRaw, stops: t.stops.map((x) => ({stopId: x.stopId, minutes: x.min}))});
    };

    for (let pos = 0; pos < n; pos++) {
      const deps = depByPos[pos] || [];
      if (pos === 0) {
        for (const d of deps) active.push(newTrip(0, d));
        continue;
      }
      const continuing = active.filter((t) => !t.closed && t.destPos > pos);
      const ending = active.filter((t) => !t.closed && t.destPos === pos);
      const groups = new Map();
      for (const t of continuing) {
        if (!groups.has(t.destKey)) groups.set(t.destKey, {trips: [], deps: []});
        groups.get(t.destKey).trips.push(t);
      }
      for (const d of deps) {
        if (!groups.has(d.destKey)) groups.set(d.destKey, {trips: [], deps: []});
        groups.get(d.destKey).deps.push(d);
      }
      const matchedPairs = [];
      const unmatchedActive = [];
      for (const [, g] of groups) {
        const res = alignGroup(g.trips, g.deps);
        for (const [t, d] of res.pairs) {
          t.stops.push({pos, stopId: order[pos].stopId, min: d.minutes, arr: false});
          matchedPairs.push(d.minutes - t.lastMin);
          t.lastMin = d.minutes;
          t.lastPos = pos;
        }
        for (const d of res.unmatchedDeps) active.push(newTrip(pos, d));
        unmatchedActive.push(...res.unmatchedTrips);
      }
      if (matchedPairs.length) segTimes.set(pos, median(matchedPairs));
      else if (!segTimes.has(pos)) segTimes.set(pos, segTimes.size ? median([...segTimes.values()]) : 2);
      const arrMed = segTimes.get(pos);
      for (const t of ending) closeAt(t, pos, t.lastMin + arrMed);
      for (const t of unmatchedActive) closeAt(t, pos, t.lastMin + arrMed);
      if (pos === n - 1) {
        for (const t of continuing) closeAt(t, n - 1, t.lastMin + arrMed);
      }
    }
    for (const t of active) {
      if (!t.closed) closeAt(t, t.destPos, t.lastMin + (segTimes.get(t.destPos) || 2));
    }
    return {
      created,
      depCount: depByPos.reduce((a, x) => a + x.length, 0),
      label: timetables.get(`${stations[0].sid}|${r.lineId}|${dir}`)?.directionLabel || '',
      segTimes: [...segTimes.entries()].map(([k, v]) => [k, Math.round(v * 10) / 10]),
    };
  }

  const routeReports = {};
  for (const r of ROUTES) {
    const {dirInfo, votes} = directionOrdering(r);
    directionReport[r.lineId] = {dirInfo, votes};
    routeReports[r.lineId] = {name: r.name, stations: routeStations[r.lineId].length, directions: {}, trips: 0, depCount: 0};
    const stationOrder = routeStations[r.lineId];
    const dirsPresent = new Set();
    for (const s of stationOrder) {
      for (const l of (stationLinks.get(s.sid) || []).filter((x) => x.lineId === r.lineId)) dirsPresent.add(l.dir);
    }
    for (const service of ['weekday', 'holiday']) {
      for (const dir of [...dirsPresent].sort()) {
        const ordering = dirInfo[dir] || (dir === '1' ? 'asc' : 'desc');
        const before = trips.length;
        const res = emitTripsFor(r, service, dir, ordering);
        const added = trips.length - before;
        routeReports[r.lineId].trips += added;
        routeReports[r.lineId].depCount += res.depCount;
        routeReports[r.lineId].directions[`${service}_${dir}`] = {ordering, label: res.label, created: res.created, tripsClosing: added, departures: res.depCount, segTimes: res.segTimes};
        if (ordering === 'asc' && res.label && !/方面/.test(res.label)) throw new Error(`bad label ${r.lineId}`);
      }
    }
  }

  const badTrips = [];
  let monotonicBad = 0, minStopsBad = 0;
  for (const t of trips) {
    if (t.stops.length < 2) minStopsBad++;
    for (let i = 1; i < t.stops.length; i++) {
      if (t.stops[i].minutes <= t.stops[i - 1].minutes) {
        monotonicBad++;
        if (badTrips.length < 10) badTrips.push({trip: t.id, i, a: t.stops[i - 1], b: t.stops[i]});
      }
    }
  }

  const stopsOut = stopList;
  const calendar = [
    {id: 'osaka_metro_weekday', days: [1, 1, 1, 1, 1, 0, 0], start: '20260101', end: '20271231'},
    {id: 'osaka_metro_holiday', days: [0, 0, 0, 0, 0, 1, 1], start: '20260101', end: '20271231'},
  ];
  const {writeFeed} = await import('../tokai-rail/lib.mjs');
  writeFeed({
    dirName: 'osaka_metro',
    stopList: stopsOut,
    routes,
    calendar,
    trips,
    attribution: [
      '大阪メトロGTFS（非公式変換）',
      '出典: Osaka Metro 公式サイト「時刻表検索」 https://kensaku.osakametro.co.jp/timetable/',
      '取得日: 2026-12-24 / 時刻表改定日: 2025年10月14日現在',
      '北大阪急行電鉄の駅・列車を含みます。',
      '時刻・路線情報の権利は大阪市高速電気軌道株式会社・北大阪急行電鉄株式会社に帰属します。',
      '本ファイルは公式GTFSではありません。',
    ],
    feedVersion: 'osaka-metro-2025-10-14',
    startDate: '20260101',
    endDate: '20271231',
  });

  const report = {
    generatedAt: new Date().toISOString(),
    fetchedPages,
    revisionDates: [...new Set([...timetables.values()].map((t) => t.revision).filter(Boolean))],
    routes: routeReports,
    directionOrdering: directionReport,
    totalTrips: trips.length,
    totalStopTimes: trips.reduce((a, t) => a + t.stops.length, 0),
    stops: stopsOut.length,
    fallbackDest,
    skippedDeps,
    coordinatePicks: coordPicks,
    monotonicBad,
    minStopsBad,
    badTrips,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(RAW, 'parsed-summary.json'), JSON.stringify({generatedAt: report.generatedAt, routes: routeReports, directionOrdering: directionReport}, null, 2));
  console.log(JSON.stringify({routes: Object.fromEntries(Object.entries(routeReports).map(([k, v]) => [k, {name: v.name, stations: v.stations, trips: v.trips, depCount: v.depCount}])), totalTrips: trips.length, totalStopTimes: report.totalStopTimes, stops: stopsOut.length, fallbackDest, skippedDeps, monotonicBad, minStopsBad, revisionDates: report.revisionDates}, null, 2));
  if (monotonicBad) throw new Error(`non-monotonic trips: ${monotonicBad}`);
}

import {pathToFileURL} from 'node:url';

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  main().catch((e) => {
    console.error(e.stack || e);
    process.exit(1);
  });
}
