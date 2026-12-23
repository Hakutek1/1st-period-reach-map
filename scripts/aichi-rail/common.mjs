import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(__dirname, '..', '..');
export const GTFS_DIR = path.join(ROOT, 'transit', 'gtfs');
export const RAW_DIR = path.join(ROOT, 'transit', 'nagoya', 'raw', 'aichi-rail');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');

export const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .replace(/ヶ/g, 'ケ')
    .trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) NagoyaReachabilityPilot/1.0 (Aichi rail timetable research)';

export async function fetchCached(url, filePath, {sleepMs = 300, binary = false} = {}) {
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 100) {
    return binary ? fs.readFileSync(filePath) : fs.readFileSync(filePath, 'utf8');
  }
  fs.mkdirSync(path.dirname(filePath), {recursive: true});
  await sleep(sleepMs);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA}, redirect: 'follow'});
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(filePath, buf);
      return binary ? buf : buf.toString('utf8');
    } catch (e) {
      lastErr = e;
      await sleep(600 + attempt * 700);
    }
  }
  throw lastErr;
}

let osmCache = null;
export function loadOsmStations() {
  if (osmCache) return osmCache;
  osmCache = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
  return osmCache;
}

export function resolveSequenceCoords(sequences, {operatorPattern = null, aliases = {}} = {}) {
  const osm = loadOsmStations();
  const index = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(o);
  }
  const inArea = (o) => o.lat >= 34.5 && o.lat <= 35.6 && o.lon >= 136.6 && o.lon <= 137.6;
  const allNames = new Set();
  for (const seq of sequences) for (const n of seq) if (n) allNames.add(n);

  const candidates = new Map();
  for (const name of allNames) {
    const key = norm(aliases[name] || name);
    let cands = (index.get(key) || []).filter(inArea);
    if (cands.length > 1 && operatorPattern) {
      const filtered = cands.filter((o) => operatorPattern.test(o.operator || o.network || ''));
      if (filtered.length) cands = filtered;
    }
    candidates.set(name, cands);
  }

  const coords = new Map();
  for (const name of allNames) {
    const c = candidates.get(name) || [];
    if (c.length === 1) coords.set(name, {lat: c[0].lat, lon: c[0].lon});
  }
  const nearest = (cands, ref) => {
    if (!cands.length) return null;
    if (!ref) return cands[0];
    let best = cands[0];
    let bd = Infinity;
    for (const c of cands) {
      const d = Math.hypot(c.lat - ref.lat, c.lon - ref.lon);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  };
  for (let pass = 0; pass < 25; pass++) {
    let changed = 0;
    for (const seq of sequences) {
      for (const ordered of [seq, seq.slice().reverse()]) {
        let prev = null;
        for (const name of ordered) {
          if (coords.has(name)) {
            prev = coords.get(name);
            continue;
          }
          const cands = candidates.get(name) || [];
          if (!cands.length || !prev) continue;
          const pick = nearest(cands, prev);
          if (pick) {
            coords.set(name, {lat: pick.lat, lon: pick.lon});
            prev = coords.get(name);
            changed++;
          }
        }
      }
    }
    if (!changed) break;
  }
  const unresolved = [];
  for (const name of allNames) {
    if (coords.has(name)) continue;
    const c = candidates.get(name) || [];
    if (c.length) coords.set(name, {lat: c[0].lat, lon: c[0].lon});
    else unresolved.push(name);
  }
  if (unresolved.length) {
    throw new Error('Unresolved station coordinates: ' + unresolved.join(', '));
  }
  return coords;
}

export function fmtTime(min) {
  const m = Math.round(min);
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  if (!s.length) return 0;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Reconstruct trips from per-station departure minutes, supporting terminal
 * arrival inference and short-turn services (extra starts/ends at mid stations).
 * Returns {trips: [{stops:[{name, minutes}]}], counts}.
 */
export function reconstructTrips(sequences, depsByStation, {minGap = 1, maxGap = 45} = {}) {
  const n = sequences.length;
  const sorted = depsByStation.map((arr) => [...new Set(arr)].sort((a, b) => a - b));
  const counts = sorted.map((a) => a.length);
  const segGap = new Array(Math.max(0, n - 1)).fill(null);
  for (let j = 0; j < n - 1; j++) {
    const a = sorted[j];
    const b = sorted[j + 1];
    if (a.length > 0 && a.length === b.length) {
      const diffs = a
        .map((t, i) => b[i] - t)
        .filter((d) => d >= minGap && d <= maxGap);
      if (diffs.length >= Math.ceil(a.length * 0.5)) segGap[j] = median(diffs);
    }
  }
  const defined = segGap.filter((g) => g !== null);
  const fallback = defined.length ? median(defined) : 2;
  for (let j = 0; j < n - 1; j++) {
    if (segGap[j] !== null) continue;
    let nearest = null;
    for (let d = 1; d < n; d++) {
      if (j - d >= 0 && segGap[j - d] !== null) {
        nearest = segGap[j - d];
        break;
      }
      if (j + d < n - 1 && segGap[j + d] !== null) {
        nearest = segGap[j + d];
        break;
      }
    }
    segGap[j] = nearest ?? fallback;
  }

  let active = [];
  const finished = [];
  for (const t of sorted[0]) {
    active.push({stops: [{name: sequences[0], minutes: t}]});
  }
  for (let j = 1; j < n; j++) {
    const arr = sorted[j];
    const used = new Array(arr.length).fill(false);
    const gap = segGap[j - 1];
    const tol = Math.max(2, Math.ceil(gap * 0.5));
    active.sort((a, b) => a.stops[a.stops.length - 1].minutes - b.stops[b.stops.length - 1].minutes);
    const nextActive = [];
    for (const chain of active) {
      const last = chain.stops[chain.stops.length - 1].minutes;
      const expected = last + gap;
      let best = -1;
      let bd = Infinity;
      for (let k = 0; k < arr.length; k++) {
        if (used[k]) continue;
        const diff = arr[k] - expected;
        if (Math.abs(diff) <= tol && Math.abs(diff) < bd) {
          bd = Math.abs(diff);
          best = k;
        }
      }
      if (best >= 0) {
        used[best] = true;
        chain.stops.push({name: sequences[j], minutes: arr[best]});
        nextActive.push(chain);
      } else {
        chain.stops.push({name: sequences[j], minutes: last + gap});
        finished.push(chain);
      }
    }
    for (let k = 0; k < arr.length; k++) {
      if (!used[k]) nextActive.push({stops: [{name: sequences[j], minutes: arr[k]}]});
    }
    active = nextActive;
  }
  for (const c of active) finished.push(c);
  const trips = finished.filter((c) => c.stops.length >= 2);
  return {trips, counts, segGap};
}

const csv = (v) => {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
};

export function writeSimpleFeed({
  dirName,
  prefix,
  agencyId,
  agencyName,
  agencyUrl,
  routes,
  stopsOrdered,
  coords,
  trips,
  weekdayServiceId = `${prefix}_WEEKDAY`,
  holidayServiceId = `${prefix}_HOLIDAY`,
  feedVersion,
  attributionLines,
}) {
  const outDir = path.join(GTFS_DIR, dirName);
  const zipPath = path.join(GTFS_DIR, `${dirName}.zip`);
  const uniqueStops = [];
  const seenStop = new Set();
  for (const n of stopsOrdered) {
    if (!seenStop.has(n)) {
      seenStop.add(n);
      uniqueStops.push(n);
    }
  }
  const stopId = new Map();
  const stopsRows = [['stop_id', 'stop_name', 'stop_lat', 'stop_lon']];
  uniqueStops.forEach((name, i) => {
    const id = `${prefix}_S${String(i + 1).padStart(3, '0')}`;
    stopId.set(name, id);
    const c = coords.get(name);
    if (!c) throw new Error(`Missing coordinate for stop ${name}`);
    stopsRows.push([id, name, c.lat, c.lon]);
  });

  const agency = [
    ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'],
    [agencyId, agencyName, agencyUrl, 'Asia/Tokyo', 'ja'],
  ];
  const routesRows = [['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type']];
  for (const r of routes) {
    routesRows.push([r.route_id, agencyId, r.shortName, r.longName, r.routeType]);
  }
  const calendar = [
    ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
    [weekdayServiceId, '1', '1', '1', '1', '1', '0', '0', '20260101', '20271231'],
    [holidayServiceId, '0', '0', '0', '0', '0', '1', '1', '20260101', '20271231'],
  ];
  const tripsRows = [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']];
  const stopTimesRows = [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']];
  let tripSeq = 0;
  for (const t of trips) {
    tripSeq++;
    const tripId = `${prefix}_T${String(tripSeq).padStart(5, '0')}`;
    tripsRows.push([t.routeId, t.serviceId, tripId, t.directionId, t.headsign]);
    t.stops.forEach((s, idx) => {
      stopTimesRows.push([tripId, fmtTime(s.minutes), fmtTime(s.minutes), stopId.get(s.name), String(idx + 1)]);
    });
  }
  const feedInfo = [
    ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
    ['1限リーチマップ', 'https://localhost/', 'ja', '20260101', '20271231', feedVersion],
  ];
  fs.rmSync(outDir, {recursive: true, force: true});
  fs.mkdirSync(outDir, {recursive: true});
  const files = {
    'agency.txt': agency,
    'stops.txt': stopsRows,
    'routes.txt': routesRows,
    'trips.txt': tripsRows,
    'stop_times.txt': stopTimesRows,
    'calendar.txt': calendar,
    'feed_info.txt': feedInfo,
  };
  for (const [name, table] of Object.entries(files)) {
    fs.writeFileSync(path.join(outDir, name), table.map((r) => r.map(csv).join(',')).join('\n') + '\n', 'utf8');
  }
  fs.writeFileSync(path.join(outDir, 'ATTRIBUTION.txt'), attributionLines.join('\n') + '\n', 'utf8');
  fs.rmSync(zipPath, {force: true});
  execFileSync('zip', ['-q', '-r', zipPath, '.'], {cwd: outDir});
  console.log(
    `${dirName}: stops=${uniqueStops.length} routes=${routes.length} trips=${trips.length} stop_times=${stopTimesRows.length - 1} zip=${fs.statSync(zipPath).size}B`,
  );
}
