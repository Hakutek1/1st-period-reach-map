import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';
import {resolveStationSequence} from '../tokai-rail/coord-utils.mjs';

export const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'nankai');
export const STATIONS_PATH = path.join(RAW, 'stations.json');
export const PARSED_PATH = path.join(RAW, 'parsed.json');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');

export const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();

const TITLE_FIX = [
  [/中百舌島/g, '中百舌鳥'],
  [/ヵ面|万面|力面/g, '方面'],
  [/ゆき|行き/g, '方面'],
];

export function cleanTitle(title) {
  let t = String(title ?? '').normalize('NFKC').replace(/\s+/g, '');
  for (const [re, rep] of TITLE_FIX) t = t.replace(re, rep);
  return t;
}

export function loadNankaiData() {
  const stations = JSON.parse(fs.readFileSync(STATIONS_PATH, 'utf8'));
  const parsed = JSON.parse(fs.readFileSync(PARSED_PATH, 'utf8'));
  const bySlugPrefix = new Map();
  for (const r of parsed) {
    const key = `${r.slug}|${r.prefix}`;
    if (!bySlugPrefix.has(key)) bySlugPrefix.set(key, []);
    bySlugPrefix.get(key).push(r);
  }
  const stationByName = new Map(stations.map((s) => [s.name, s]));
  return {stations, parsed, bySlugPrefix, stationByName};
}

export function stationNamesForFamily(stations, family, overrides = {}) {
  const list = [];
  for (const st of stations) {
    for (const c of st.codes) {
      const [fam, num] = c.split('-');
      if (fam === family) list.push({num: Number(num), name: st.name});
    }
  }
  list.sort((a, b) => a.num - b.num);
  const names = list.map((x) => x.name);
  if (overrides.moveBefore) {
    for (const {name, before} of overrides.moveBefore) {
      const i = names.indexOf(name);
      if (i >= 0) names.splice(i, 1);
      const j = names.indexOf(before);
      names.splice(j, 0, name);
    }
  }
  return names;
}

/**
 * Choose the PDF record(s) for a station/route direction and return departure minutes.
 * selector(rec, dirNum) returns true when the record matches the requested direction.
 */
export function depsFor(data, slug, prefixes, selector, svc) {
  for (const prefix of prefixes) {
    const recs = data.bySlugPrefix.get(`${slug}|${prefix}`) || [];
    if (!recs.length) continue;
    const matched = recs.filter((r) => !r.error && selector(r));
    if (matched.length) {
      const out = new Set();
      for (const r of matched) for (const m of r[svc] || []) out.add(m);
      return [...out].sort((a, b) => a - b);
    }
  }
  return null;
}

export function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Chain per-station departure lists into trips (order-preserving matching).
 * Each stop minutes is the official departure time at that station; a terminating
 * train is closed by appending the next station with an estimated arrival
 * (last departure + median segment run time).
 */
export function chainDirection(order, deps, opts = {}) {
  const gaps = [];
  for (let j = 0; j < order.length - 1; j++) {
    const A = [...new Set(deps[j])].sort((a, b) => a - b);
    const B = [...new Set(deps[j + 1])].sort((a, b) => a - b);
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
  let matched = 0, startedMid = 0, closedEst = 0, failed = 0, closedDropped = 0;
  for (let pos = 0; pos < order.length; pos++) {
    const arr = [...new Set(deps[pos])].sort((a, b) => a - b);
    const used = new Array(arr.length).fill(false);
    if (pos > 0) {
      active.sort((a, b) => a.last - b.last);
      const next = [];
      for (const c of active) {
        const gap = gaps[pos - 1];
        const expected = c.last + gap;
        const tol = Math.max(2, Math.min(8, Math.round(gap * 1.5)));
        let best = -1, bd = Infinity;
        for (let k = 0; k < arr.length; k++) {
          if (used[k]) continue;
          const diff = Math.abs(arr[k] - expected);
          if (diff <= tol && diff < bd) { bd = diff; best = k; }
        }
        if (best >= 0) {
          used[best] = true;
          c.stops.push({pos, minutes: arr[best]});
          c.last = arr[best];
          c.matchedOnce = true;
          next.push(c);
          matched++;
        } else {
          const allow = opts.closeEst !== 'matchedOnly' || c.matchedOnce;
          if (allow) {
            c.stops.push({pos, minutes: Math.round(c.last + gap), estimated: true});
            complete.push(c);
            closedEst++;
          } else {
            closedDropped++;
          }
        }
      }
      active = next;
    }
    for (let k = 0; k < arr.length; k++) {
      if (used[k]) continue;
      if (pos > 0) startedMid++;
      active.push({last: arr[k], stops: [{pos, minutes: arr[k]}]});
    }
  }
  for (const c of active) complete.push(c);
  // filter invalid
  const trips = [];
  let dropped = 0;
  for (const c of complete) {
    if (c.stops.length < 2) { dropped++; continue; }
    let ok = true;
    for (let i = 1; i < c.stops.length; i++) {
      if (c.stops[i].minutes <= c.stops[i - 1].minutes || c.stops[i].pos <= c.stops[i - 1].pos) { ok = false; break; }
    }
    if (!ok) { dropped++; continue; }
    trips.push(c);
  }
  return {gaps, trips, stats: {matched, startedMid, closedEst, failed, dropped, closedDropped, depTotal: deps.reduce((a, d) => a + new Set(d).size, 0)}};
}

// --- coordinates ---
let osmIndex = null;
function loadOsmIndex() {
  if (osmIndex) return osmIndex;
  const osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
  osmIndex = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!osmIndex.has(k)) osmIndex.set(k, []);
    osmIndex.get(k).push(o);
  }
  return osmIndex;
}

const NAME_ALIAS = {なんば: '難波'};

export function makeCandidatesFor() {
  const idx = loadOsmIndex();
  return (name) => {
    const key = norm(NAME_ALIAS[name] ?? name);
    const all = idx.get(key) || [];
    const nankai = all.filter((c) => /南海/.test(String(c.operator || '')) || /南海/.test(String(c.network || '')));
    if (nankai.length) return nankai;
    const plain = all.filter((c) => String(c.station || '').toLowerCase() !== 'subway' && c.subway !== 'yes');
    return plain.length ? plain : all;
  };
}

export function resolveRouteCoords(names, anchor, shared, candidatesFor) {
  const anchorObj = Array.isArray(anchor) ? {lat: anchor[0], lon: anchor[1]} : anchor;
  return resolveStationSequence(names, candidatesFor, {anchor: anchorObj, maxJumpKm: 10, shared, keyOf: norm});
}

export function fmtMinToDate(min) {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
