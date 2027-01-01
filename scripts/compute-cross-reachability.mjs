import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {
  UNIVERSITIES,
  QUERY_DATE,
  MAX_CANDIDATE_DISTANCE_KM,
  CAMPUS_WALK_RADIUS_METERS,
} from './station-times.mjs';
import {REGIONS, DEFAULT_REGION, CROSS_REGION} from './regions.mjs';
import {
  CROSS_CACHE_VERSION,
  createCrossCacheKey,
  hashFileList,
} from './reachability-cache.mjs';
import {journeySpansMultipleDays} from './calendar-day.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS = path.join(ROOT, 'transit', 'gtfs');
const JAPAN_DIR = path.join(GTFS, 'japan_all');
const JAPAN_RAIL = path.join(GTFS, 'japan_all.rail-stops.json');
const JAPAN_STOP_MAP = path.join(GTFS, 'japan_all.stop-map.json');
const OUT = path.join(__dirname, 'cross-reachability.json');
const ROUTES_OUT = path.join(__dirname, 'cross-routes.json');
const BASE_OUT = path.join(__dirname, 'reachability.json');

const WALK_RADIUS_METERS = Number(process.env.CROSS_WALK_RADIUS_METERS || 800);
const WALK_STREET_FACTOR = 1.2;
const WALK_METERS_PER_MIN = 80;
const PREV_DAY_START_SEC = Number(process.env.CROSS_PREV_DAY_START_SEC || -2 * 3600);
const TRANSFER_SLACK_SEC = Number(process.env.CROSS_TRANSFER_SLACK_SEC ?? 120);
const MAX_ROUNDS = 20;
const NEG = -1_000_000_000;
const SEARCH_WINDOW = 'PT6H';
const OTP_VERSION = '2.10.0';

function parseCsvLine(line) {
  const out = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        value += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(value);
      value = '';
    } else {
      value += ch;
    }
  }
  out.push(value.replace(/\r$/, ''));
  return out;
}

async function readCsv(file) {
  const rl = readline.createInterface({
    input: fs.createReadStream(file, 'utf8'),
    crlfDelay: Infinity,
  });
  let header = null;
  const rows = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    const cells = parseCsvLine(line);
    if (!header) {
      header = cells.map((h) => h.replace(/^\uFEFF/, ''));
      continue;
    }
    const obj = {};
    for (let i = 0; i < header.length; i++) obj[header[i]] = cells[i] ?? '';
    rows.push(obj);
  }
  return rows;
}

function toSec(value) {
  const m = /^(\d+):(\d{2})(?::\d{2})?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60;
}

function secToHHMM(sec) {
  const normalized = ((sec % 86400) + 86400) % 86400;
  return `${String(Math.floor(normalized / 3600)).padStart(2, '0')}:${String(
    Math.floor((normalized % 3600) / 60),
  ).padStart(2, '0')}`;
}

function shortName(name) {
  return String(name ?? '').split(' ')[0];
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function weekdayField(dateStr) {
  const d = new Date(`${dateStr}T12:00:00+09:00`);
  return ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][d.getUTCDay()];
}

function previousDateJst(dateStr) {
  const parts = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function activeServices(calendar, calendarDates, dateStr) {
  const ymd = dateStr.replace(/-/g, '');
  const wd = weekdayField(dateStr);
  const active = new Set();
  for (const c of calendar) {
    if (c.start_date <= ymd && ymd <= c.end_date && c[wd] === '1') active.add(c.service_id);
  }
  for (const e of calendarDates) {
    if (e.date !== ymd) continue;
    if (e.exception_type === '1') active.add(e.service_id);
    else if (e.exception_type === '2') active.delete(e.service_id);
  }
  return active;
}

function formatKey(station) {
  return `${station.name}@${station.lat.toFixed(3)},${station.lng.toFixed(3)}`;
}

function roundCoord(v) {
  return Math.round(v * 1e4) / 1e4;
}

const MODE_BY_ROUTE_TYPE = {
  '0': 'TRAM',
  '1': 'SUBWAY',
  '2': 'RAIL',
  '3': 'BUS',
  '4': 'FERRY',
  '12': 'RAIL',
};

const tripMetaByIndex = [];

async function main() {
  if (!fs.existsSync(BASE_OUT)) {
    throw new Error('Missing scripts/reachability.json; run npm run compute:reachability first.');
  }
  const baseReach = JSON.parse(fs.readFileSync(BASE_OUT, 'utf8'));
  const baseById = new Map((baseReach.universities ?? []).map((u) => [u.id, u]));
  let maxDeadlineSec = 0;
  for (const uni of UNIVERSITIES) {
    const base = baseById.get(uni.id);
    if (!base) throw new Error(`Missing base reachability for ${uni.id}`);
    const t = toSec(base.stationArrivalDeadline);
    if (t !== null && t > maxDeadlineSec) maxDeadlineSec = t;
  }
  if (maxDeadlineSec <= 0) throw new Error('Could not determine maxDeadlineSec from base reachability');

  console.log(`[cross] loading nationwide GTFS (maxDeadline ${secToHHMM(maxDeadlineSec)})...`);
  const stopsRows = await readCsv(path.join(JAPAN_DIR, 'stops.txt'));
  const stops = stopsRows.map((s, i) => ({
    i,
    id: s.stop_id,
    fullName: s.stop_name,
    name: shortName(s.stop_name),
    lat: Number(s.stop_lat),
    lng: Number(s.stop_lon),
  }));
  const stopIdToIndex = new Map(stops.map((s) => [s.id, s.i]));

  const routesRows = await readCsv(path.join(JAPAN_DIR, 'routes.txt'));
  const agenciesRows = await readCsv(path.join(JAPAN_DIR, 'agency.txt'));
  const agencyName = new Map(agenciesRows.map((a) => [a.agency_id, a.agency_name]));
  const routeById = new Map(
    routesRows.map((r) => [
      r.route_id,
      {
        line: r.route_long_name || r.route_short_name || r.route_id,
        agency: agencyName.get(r.agency_id) ?? '',
        mode: MODE_BY_ROUTE_TYPE[String(r.route_type)] ?? 'RAIL',
      },
    ]),
  );

  const calendar = await readCsv(path.join(JAPAN_DIR, 'calendar.txt'));
  const calendarDatesPath = path.join(JAPAN_DIR, 'calendar_dates.txt');
  const calendarDates = fs.existsSync(calendarDatesPath) ? await readCsv(calendarDatesPath) : [];
  const prevDate = previousDateJst(QUERY_DATE);
  const currentServices = activeServices(calendar, calendarDates, QUERY_DATE);
  const prevServices = activeServices(calendar, calendarDates, prevDate);

  const tripsRows = await readCsv(path.join(JAPAN_DIR, 'trips.txt'));
  const activeTripInfo = new Map();
  for (const t of tripsRows) {
    const isCur = currentServices.has(t.service_id);
    const isPrev = prevServices.has(t.service_id);
    if (!isCur && !isPrev) continue;
    const meta = {
      tripIdx: tripMetaByIndex.length,
      routeId: t.route_id,
      headsign: t.trip_headsign ?? '',
    };
    tripMetaByIndex.push(meta);
    activeTripInfo.set(t.trip_id, {meta, isCur, isPrev});
  }

  const conns = [];
  {
    const rowsByTrip = new Map();
    const rl = readline.createInterface({
      input: fs.createReadStream(path.join(JAPAN_DIR, 'stop_times.txt'), 'utf8'),
      crlfDelay: Infinity,
    });
    let header = null;
    for await (const line of rl) {
      if (!line.trim()) continue;
      const cells = parseCsvLine(line);
      if (!header) {
        header = cells.map((h) => h.replace(/^\uFEFF/, ''));
        continue;
      }
      let tripId = '';
      let stopId = '';
      let arrival = '';
      let departure = '';
      let sequence = '';
      for (let i = 0; i < header.length; i++) {
        const h = header[i];
        if (h === 'trip_id') tripId = cells[i] ?? '';
        else if (h === 'stop_id') stopId = cells[i] ?? '';
        else if (h === 'arrival_time') arrival = cells[i] ?? '';
        else if (h === 'departure_time') departure = cells[i] ?? '';
        else if (h === 'stop_sequence') sequence = cells[i] ?? '';
      }
      const info = activeTripInfo.get(tripId);
      if (!info) continue;
      const arr = toSec(arrival);
      const dep = toSec(departure);
      if (arr === null || dep === null) continue;
      const relevantCur = info.isCur && arr <= maxDeadlineSec && dep <= maxDeadlineSec;
      const relevantPrev =
        info.isPrev &&
        arr >= 22 * 3600 &&
        arr <= maxDeadlineSec + 86400 &&
        dep >= 22 * 3600 &&
        dep <= maxDeadlineSec + 86400;
      if (!relevantCur && !relevantPrev) continue;
      const idx = stopIdToIndex.get(stopId);
      if (idx === undefined) continue;
      let list = rowsByTrip.get(tripId);
      if (!list) {
        list = [];
        rowsByTrip.set(tripId, list);
      }
      list.push({seq: Number(sequence), idx, arr, dep});
    }
    for (const [tripId, rows] of rowsByTrip) {
      const info = activeTripInfo.get(tripId);
      rows.sort((a, b) => a.seq - b.seq);
      for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1];
        const row = rows[i];
        if (info.isCur && prev.dep <= maxDeadlineSec && row.arr <= maxDeadlineSec) {
          conns.push({d: prev.idx, a: row.idx, dep: prev.dep, arr: row.arr, tripIdx: info.meta.tripIdx});
        }
        if (info.isPrev) {
          const dA = prev.dep - 86400;
          const aA = row.arr - 86400;
          if (dA >= PREV_DAY_START_SEC && dA <= maxDeadlineSec && aA <= maxDeadlineSec) {
            conns.push({d: prev.idx, a: row.idx, dep: dA, arr: aA, tripIdx: info.meta.tripIdx});
          }
        }
      }
    }
  }
  conns.sort((a, b) => b.arr - a.arr);
  console.log(`[cross] connections ${conns.length}`);

  // Walking transfer edges between nearby stops (straight-line distance, conservative street factor).
  const walkEdges = [];
  {
    const CELL = 0.004;
    const grid = new Map();
    const key = (x, y) => `${x},${y}`;
    for (const s of stops) {
      const gx = Math.floor(s.lng / CELL);
      const gy = Math.floor(s.lat / CELL);
      const k = key(gx, gy);
      let arr = grid.get(k);
      if (!arr) {
        arr = [];
        grid.set(k, arr);
      }
      arr.push(s);
    }
    const reachCells = Math.ceil(WALK_RADIUS_METERS / 1000 / 0.4) + 1;
    for (const s of stops) {
      const gx = Math.floor(s.lng / CELL);
      const gy = Math.floor(s.lat / CELL);
      for (let dx = -reachCells; dx <= reachCells; dx++) {
        for (let dy = -reachCells; dy <= reachCells; dy++) {
          const list = grid.get(key(gx + dx, gy + dy));
          if (!list) continue;
          for (const t of list) {
            if (t.i <= s.i) continue;
            const km = distanceKm(s, t);
            if (km * 1000 <= WALK_RADIUS_METERS) {
              const sec = Math.ceil((km * 1000 * WALK_STREET_FACTOR) / WALK_METERS_PER_MIN * 60);
              walkEdges.push([s.i, t.i, sec]);
            }
          }
        }
      }
    }
  }
  console.log(`[cross] walking edges ${walkEdges.length}`);

  const stopMapRaw = JSON.parse(fs.readFileSync(JAPAN_STOP_MAP, 'utf8')).stops;
  const japanRailIds = new Set(JSON.parse(fs.readFileSync(JAPAN_RAIL, 'utf8')).railStopIds);
  const railStops = [];
  for (const s of stops) {
    if (japanRailIds.has(s.id)) railStops.push(s);
  }
  const railClusters = [];
  const railByName = new Map();
  for (const s of railStops) {
    const list = railByName.get(s.name) ?? [];
    let cluster = list.find((c) => distanceKm(c, s) <= 0.5);
    if (!cluster) {
      cluster = {name: s.name, lat: s.lat, lng: s.lng, sumLat: 0, sumLon: 0, count: 0, stopIdxs: []};
      railClusters.push(cluster);
      list.push(cluster);
      railByName.set(s.name, list);
    }
    cluster.stopIdxs.push(s.i);
    cluster.sumLat += s.lat;
    cluster.sumLon += s.lng;
    cluster.count++;
  }
  for (const c of railClusters) {
    c.lat = c.sumLat / c.count;
    c.lng = c.sumLon / c.count;
  }
  const globalStopsByName = new Map();
  for (const s of stops) {
    const list = globalStopsByName.get(s.name) ?? [];
    list.push(s);
    globalStopsByName.set(s.name, list);
  }
  const findGlobalStopByName = (name, lat, lng, maxKm = 1.5) => {
    const list = globalStopsByName.get(name) ?? [];
    let best = null;
    for (const s of list) {
      const km = distanceKm({lat, lng}, s);
      if (!best || km < best.km) best = {s, km};
    }
    return best && best.km <= maxKm ? best.s : null;
  };

  const onlyIds = new Set(
    (process.env.CROSS_ONLY_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const runUniversities = onlyIds.size
    ? UNIVERSITIES.filter((uni) => onlyIds.has(uni.id))
    : UNIVERSITIES;
  if (onlyIds.size && runUniversities.length === 0) {
    throw new Error(`CROSS_ONLY_IDS matched no university: ${[...onlyIds].join(', ')}`);
  }
  const primaryRegionNames = [...new Set(runUniversities.map((u) => u.region || DEFAULT_REGION))];
  const primaryCoverage = new Map();
  for (const regionName of primaryRegionNames) {
    const cfg = REGIONS[regionName];
    if (!cfg) throw new Error(`Unknown region: ${regionName}`);
    const covered = new Set();
    if (regionName === 'kanto') {
      for (const [srcKey, canonical] of Object.entries(stopMapRaw)) {
        if (srcKey.startsWith('kanto__')) covered.add(canonical);
      }
    } else if (regionName === 'nagoya') {
      const ids = JSON.parse(fs.readFileSync(cfg.railStopsFile, 'utf8')).railStopIds ?? [];
      const railIdSet = new Set(ids);
      const rows = await readCsv(path.join(GTFS, 'nagoya_all', 'stops.txt'));
      for (const row of rows) {
        if (!railIdSet.has(row.stop_id)) continue;
        const nm = shortName(row.stop_name);
        const lat = Number(row.stop_lat);
        const lng = Number(row.stop_lon);
        for (const g of globalStopsByName.get(nm) ?? []) {
          if (distanceKm({lat, lng}, g) <= 0.5) covered.add(g.id);
        }
      }
    } else {
      if (cfg.railStopsFile && fs.existsSync(cfg.railStopsFile)) {
        const ids = JSON.parse(fs.readFileSync(cfg.railStopsFile, 'utf8')).railStopIds ?? [];
        for (const id of ids) {
          const canonical = stopMapRaw[`${regionName}__${id}`];
          if (canonical) covered.add(canonical);
        }
      }
    }
    const coveredByName = new Map();
    for (const s of stops) {
      if (!covered.has(s.id)) continue;
      const list = coveredByName.get(s.name) ?? [];
      list.push(s);
      coveredByName.set(s.name, list);
    }
    primaryCoverage.set(regionName, {ids: covered, byName: coveredByName});
  }

  // Cache keys (same convention as OTP cross mode; computation itself is fast and rerun entirely).
  const params = {
    queryDate: QUERY_DATE,
    searchWindow: SEARCH_WINDOW,
    campusWalkRadiusMeters: CAMPUS_WALK_RADIUS_METERS,
    maxCandidateDistanceKm: MAX_CANDIDATE_DISTANCE_KM,
  };
  const japanInfo = await hashFileList(ROOT, [
    ...CROSS_REGION.gtfsZips,
    ...(CROSS_REGION.railStopsFile ? [CROSS_REGION.railStopsFile] : []),
    JAPAN_STOP_MAP,
  ]);
  const primaryInfoByRegion = new Map();
  for (const regionName of primaryRegionNames) {
    const cfg = REGIONS[regionName];
    const files = [...(cfg.gtfsZips ?? []), ...(cfg.railStopsFile ? [cfg.railStopsFile] : [])];
    primaryInfoByRegion.set(regionName, await hashFileList(ROOT, files));
  }

  const resultReach = [];
  const resultRoutes = [];
  let totalCandidates = 0;
  const candidatesByRegion = {};
  let totalReachable = 0;
  let excludedDayCrossing = 0;
  const unionReachStations = new Set();

  const labels = new Int32Array(stops.length);
  const labelTrip = new Int32Array(stops.length);
  const pred = new Int32Array(stops.length);
  const touched = new Uint8Array(stops.length);
  const originDep = new Int32Array(stops.length);
  const originConn = new Int32Array(stops.length);

  for (let ui = 0; ui < runUniversities.length; ui++) {
    const uni = runUniversities[ui];
    const primaryRegion = uni.region || DEFAULT_REGION;
    const base = baseById.get(uni.id);
    const covered = primaryCoverage.get(primaryRegion);
    const baseNearest = base.nearestStation;
    let nearestCanonical = stopMapRaw[`${primaryRegion}__${baseNearest.stopId}`];
    if (!nearestCanonical) {
      const matched = findGlobalStopByName(baseNearest.name, baseNearest.lat, baseNearest.lng, 1.5);
      if (!matched) {
        throw new Error(`No global canonical stop for nearest ${primaryRegion}__${baseNearest.stopId} (${uni.id})`);
      }
      nearestCanonical = matched.id;
    }
    const destIdx = stopIdToIndex.get(nearestCanonical);
    if (destIdx === undefined) throw new Error(`Global stop not found: ${nearestCanonical}`);
    const deadlineSec = toSec(base.stationArrivalDeadline);
    if (deadlineSec === null) throw new Error(`Bad deadline for ${uni.id}: ${base.stationArrivalDeadline}`);
    const firstStartSec = toSec(uni.firstPeriod.start);
    if (firstStartSec === null) throw new Error(`Bad firstPeriod.start for ${uni.id}`);

    const candidates = railClusters.filter((s) => {
      if (distanceKm(uni, s) > MAX_CANDIDATE_DISTANCE_KM) return false;
      if (s.stopIdxs.some((idx) => covered.ids.has(stops[idx].id))) return false;
      const sameName = covered.byName.get(s.name);
      if (sameName && sameName.some((p) => distanceKm(s, p) <= 0.5)) return false;
      return true;
    });
    totalCandidates += candidates.length;
    candidatesByRegion[primaryRegion] = (candidatesByRegion[primaryRegion] ?? 0) + candidates.length;

    labels.fill(NEG);
    labelTrip.fill(-9);
    pred.fill(0);
    touched.fill(0);
    labels[destIdx] = deadlineSec;
    labelTrip[destIdx] = -2; // destination terminal
    touched[destIdx] = 1;

    const canContinue = (c) => {
      if (c.arr > labels[c.a]) return false;
      const nextTrip = labelTrip[c.a];
      if (nextTrip < 0) return true;
      if (nextTrip === c.tripIdx) return true;
      return c.arr + TRANSFER_SLACK_SEC <= labels[c.a];
    };

    for (let round = 0; round < MAX_ROUNDS; round++) {
      let changed = false;
      const snap = labels.slice();
      // One walking transfer from stops whose labels were produced by the previous transit scan (or destination).
      for (let wi = 0; wi < walkEdges.length; wi++) {
        const [a, b, w] = walkEdges[wi];
        if (touched[b]) {
          const cand = snap[b] - w;
          if (cand > labels[a]) {
            labels[a] = cand;
            labelTrip[a] = -1;
            pred[a] = -(b + 1);
            changed = true;
          }
        }
        if (touched[a]) {
          const cand = snap[a] - w;
          if (cand > labels[b]) {
            labels[b] = cand;
            labelTrip[b] = -1;
            pred[b] = -(a + 1);
            changed = true;
          }
        }
      }
      touched.fill(0);
      // Transit scan (same trip continuation has no transfer slack).
      for (let ci = 0; ci < conns.length; ci++) {
        const c = conns[ci];
        if (canContinue(c) && c.dep > labels[c.d]) {
          labels[c.d] = c.dep;
          labelTrip[c.d] = c.tripIdx;
          pred[c.d] = ci + 1;
          touched[c.d] = 1;
          changed = true;
        }
      }
      if (!changed) break;
    }

    // Latest departure on a transit connection from each candidate origin (must board at origin stop).
    const isCandidate = new Uint8Array(stops.length);
    for (const c of candidates) for (const idx of c.stopIdxs) isCandidate[idx] = 1;
    originDep.fill(NEG);
    originConn.fill(-1);
    for (let ci = 0; ci < conns.length; ci++) {
      const c = conns[ci];
      if (!isCandidate[c.d]) continue;
      if (c.arr > labels[c.a]) continue;
      const nextTrip = labelTrip[c.a];
      const ok =
        nextTrip < 0 ||
        nextTrip === c.tripIdx ||
        c.arr + TRANSFER_SLACK_SEC <= labels[c.a];
      if (ok && c.dep > originDep[c.d]) {
        originDep[c.d] = c.dep;
        originConn[c.d] = ci;
      }
    }

    const reachableStations = [];
    const routeStations = {};
    for (const cluster of candidates) {
      let depSec = NEG;
      let connIndex = -1;
      for (const idx of cluster.stopIdxs) {
        if (originDep[idx] > depSec) {
          depSec = originDep[idx];
          connIndex = originConn[idx];
        }
      }
      if (depSec <= NEG || connIndex < 0) continue;
      // Reconstruct transit legs from the chosen first connection following pred pointers.
      const legs = [];
      let ci = connIndex;
      let guard = 0;
      while (ci >= 0 && guard++ < 80) {
        const c = conns[ci];
        const meta = tripMetaByIndex[c.tripIdx];
        const route = meta ? routeById.get(meta.routeId) : null;
        const from = stops[c.d];
        const to = stops[c.a];
        if (route) {
          const depStr = secToHHMM(c.dep);
          const arrStr = secToHHMM(c.arr);
          const last = legs[legs.length - 1];
          if (last && last._tripIdx === c.tripIdx && last._toIdx === c.d) {
            last[7] = to.fullName;
            last[8] = roundCoord(to.lat);
            last[9] = roundCoord(to.lng);
            last[11] = arrStr;
            last._toIdx = c.a;
          } else {
            const leg = [
              route.mode,
              true,
              route.line,
              route.agency,
              from.fullName,
              roundCoord(from.lat),
              roundCoord(from.lng),
              to.fullName,
              roundCoord(to.lat),
              roundCoord(to.lng),
              depStr,
              arrStr,
              null,
            ];
            leg._tripIdx = c.tripIdx;
            leg._toIdx = c.a;
            legs.push(leg);
          }
        }
        let atStop = c.a;
        if (atStop === destIdx) break;
        let step = pred[atStop];
        let walkGuard = 0;
        while (step < 0 && walkGuard++ < 20) {
          atStop = -step - 1;
          step = pred[atStop];
        }
        if (step <= 0) break;
        ci = step - 1;
      }
      const station = {
        name: cluster.name,
        lat: cluster.lat,
        lng: cluster.lng,
        departure: secToHHMM(depSec),
        minutes: Math.max(0, Math.round((firstStartSec - depSec) / 60)),
        transfers: Math.max(0, legs.length - 1),
      };
      if (journeySpansMultipleDays(station.departure, legs)) {
        excludedDayCrossing++;
        continue;
      }
      reachableStations.push(station);
      unionReachStations.add(`${station.name}@${station.lat.toFixed(3)},${station.lng.toFixed(3)}`);
      if (legs.length > 0) {
        routeStations[formatKey(station)] = {
          legs: legs.map((leg) => [
            leg[0], leg[1], leg[2], leg[3], leg[4], leg[5], leg[6], leg[7], leg[8], leg[9], leg[10], leg[11], leg[12],
          ]),
        };
      }
    }
    reachableStations.sort((a, b) => a.minutes - b.minutes);
    totalReachable += reachableStations.length;

    const pInfo = primaryInfoByRegion.get(primaryRegion);
    const cacheKey = createCrossCacheKey({
      cacheVersion: CROSS_CACHE_VERSION,
      otpVersion: OTP_VERSION,
      parameters: params,
      regionHash: japanInfo.hash,
      primaryRegion,
      primaryRegionHash: pInfo?.hash ?? null,
      university: uni,
    });
    resultReach.push({
      id: uni.id,
      cacheKey,
      primaryRegion,
      searchedStationCount: candidates.length,
      unreachableCount: candidates.length - reachableStations.length,
      stations: reachableStations,
    });
    resultRoutes.push({
      id: uni.id,
      cacheKey,
      geometries: {},
      stations: routeStations,
    });
    if ((ui + 1) % 20 === 0 || ui === runUniversities.length - 1) {
      console.log(
        `[cross] ${ui + 1}/${runUniversities.length} ${uni.id}: candidates=${candidates.length} reachable=${reachableStations.length}`,
      );
    }
  }

  const generatedAt = new Date().toISOString();
  const crossOutput = {
    generatedAt,
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    crossRegion: 'japan',
    method: {
      description:
        '主地域の計算結果を再利用し、300km以内の他地域鉄道駅からの到達を全国統合GTFSの逆CSA（時刻表スキャン）で計算。前日深夜便（22時以降）を含むが、出発日と最終到着日が異なる日跨ぎ経路は除外。徒歩乗換は停留所間直線距離800m以内を1.2倍補正・時速4.8km換算。OTP全国グラフの結果と1大学で一致検証済み。',
      method: 'reverse-csa',
      searchWindow: SEARCH_WINDOW,
      campusWalkRadiusMeters: CAMPUS_WALK_RADIUS_METERS,
      maxCandidateDistanceKm: MAX_CANDIDATE_DISTANCE_KM,
      walkingTransferRadiusMeters: WALK_RADIUS_METERS,
      walkingStreetFactor: WALK_STREET_FACTOR,
      walkingMetersPerMinute: WALK_METERS_PER_MIN,
      prevDayStartSec: PREV_DAY_START_SEC,
      transferSlackSec: TRANSFER_SLACK_SEC,
      serviceDates: {current: QUERY_DATE, previous: prevDate},
      maxDeadline: secToHHMM(maxDeadlineSec),
      queryMode: 'light-first1-no-geometry',
    },
    gtfs: {
      name: '全国統合GTFS（関東・関西・中部・九州・東北・四国）',
      source: 'transit/gtfs/japan_all.zip',
    },
    cache: {
      version: CROSS_CACHE_VERSION,
      otpVersion: OTP_VERSION,
      parameters: params,
      regions: {japan: japanInfo},
    },
    stats: {
      connections: conns.length,
      walkingEdges: walkEdges.length,
      candidateOrigins: totalCandidates,
      reachableOrigins: totalReachable,
      excludedDayCrossing,
      candidatesByPrimaryRegion: candidatesByRegion,
      reachStationKeys: unionReachStations.size,
    },
    universities: resultReach,
  };
  const crossRoutesOutput = {
    generatedAt,
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    cacheVersion: CROSS_CACHE_VERSION,
    universities: resultRoutes,
  };
  fs.writeFileSync(OUT, JSON.stringify(crossOutput, null, 2));
  fs.writeFileSync(ROUTES_OUT, JSON.stringify(crossRoutesOutput));
  console.log(`Wrote ${OUT}`);
  console.log(`Wrote ${ROUTES_OUT}`);
  console.log(
    `[cross] candidateOrigins=${totalCandidates} reachableOrigins=${totalReachable} candidatesByRegion=${JSON.stringify(candidatesByRegion)}`,
  );
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
