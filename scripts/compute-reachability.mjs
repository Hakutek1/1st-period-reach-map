import {execFile, spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {
  UNIVERSITIES,
  QUERY_DATE,
  CAMPUS_WALK_RADIUS_METERS,
  MAX_CANDIDATE_DISTANCE_KM,
} from './station-times.mjs';
import {
  CACHE_VERSION,
  CROSS_CACHE_VERSION,
  createLimiter,
  createCrossCacheKey,
  createUniversityCacheKey,
  hashFileList,
  shouldReuseUniversity,
} from './reachability-cache.mjs';
import {REGIONS, DEFAULT_REGION, CROSS_REGION} from './regions.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OTP_JAR = path.join(ROOT, 'transit/otp/otp-2.10.0-shaded.jar');
const JAVA = path.join(ROOT, 'transit/java/Contents/Home/bin/java');
let OTP_URL = process.env.OTP_URL ?? 'http://localhost:8080/otp/gtfs/v1';
const OUT = path.join(__dirname, 'reachability.json');
const ROUTES_OUT = path.join(__dirname, 'routes.json');
const CROSS_OUT = path.join(__dirname, 'cross-reachability.json');
const CROSS_ROUTES_OUT = path.join(__dirname, 'cross-routes.json');
const OTP_VERSION = '2.10.0';
const SEARCH_WINDOW = 'PT6H';

function positiveInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const OTP_CONCURRENCY = positiveInt(process.env.OTP_CONCURRENCY, 16);
const UNIVERSITY_CONCURRENCY = positiveInt(process.env.UNIVERSITY_CONCURRENCY, 2);
const otpRequestLimit = createLimiter(OTP_CONCURRENCY);

// Route geometry simplification / encoding settings.
const GEOMETRY_TOLERANCE_METERS = 400;
const GEOMETRY_TOLERANCE_DEGREES = GEOMETRY_TOLERANCE_METERS / 111320;
const GEOMETRY_MAX_POINTS = 20;

const PLAN_QUERY = `
query Plan($origin: PlanLabeledLocationInput!, $destination: PlanLabeledLocationInput!, $dateTime: PlanDateTimeInput!, $modes: PlanModesInput, $searchWindow: Duration) {
  planConnection(origin: $origin, destination: $destination, dateTime: $dateTime, first: 5, modes: $modes, searchWindow: $searchWindow) {
    edges {
      node {
        start
        end
        duration
        numberOfTransfers
        legs {
          mode
          transitLeg
          start { scheduledTime }
          end { scheduledTime }
          from { name lat lon stop { name lat lon } }
          to { name lat lon stop { name lat lon } }
          route { longName shortName }
          agency { name }
          legGeometry { points }
        }
      }
    }
    routingErrors { code description }
  }
}`;

const LIGHT_PLAN_QUERY = `
query PlanLight($origin: PlanLabeledLocationInput!, $destination: PlanLabeledLocationInput!, $dateTime: PlanDateTimeInput!, $modes: PlanModesInput, $searchWindow: Duration) {
  planConnection(origin: $origin, destination: $destination, dateTime: $dateTime, first: 1, modes: $modes, searchWindow: $searchWindow) {
    edges {
      node {
        start
        end
        duration
        numberOfTransfers
        legs {
          mode
          transitLeg
          start { scheduledTime }
          end { scheduledTime }
          from { name lat lon stop { name lat lon } }
          to { name lat lon stop { name lat lon } }
          route { longName shortName }
          agency { name }
        }
      }
    }
    routingErrors { code description }
  }
}`;

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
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
      row.push(value);
      value = '';
    } else if (ch === '\n') {
      row.push(value.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      value = '';
    } else {
      value += ch;
    }
  }
  if (value.length > 0 || row.length > 0) {
    row.push(value.replace(/\r$/, ''));
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body
    .filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

function shortName(name) {
  return name.split(' ')[0];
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

async function readStations(gtfsZips, allowedStopIds = null) {
  const allRows = [];
  for (const zip of gtfsZips) {
    const {stdout} = await execFileAsync('unzip', ['-p', zip, 'stops.txt'], {
      maxBuffer: 50 * 1024 * 1024,
      encoding: 'utf8',
    });
    allRows.push(...parseCsv(stdout).filter((r) => r.stop_lat && r.stop_lon));
  }
  const rows = allowedStopIds ? allRows.filter((r) => allowedStopIds.has(r.stop_id)) : allRows;
  const groups = new Map();
  for (const r of rows) {
    const key = r.stop_name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      stopId: r.stop_id,
      lat: Number(r.stop_lat),
      lng: Number(r.stop_lon),
      locationType: r.location_type,
    });
  }
  const stations = [];
  for (const [name, points] of groups) {
    const clusters = [];
    for (const point of points) {
      let cluster = clusters.find((c) => distanceKm(c.center, point) < 0.5);
      if (!cluster) {
        cluster = {points: [], center: point};
        clusters.push(cluster);
      }
      cluster.points.push(point);
    }
    for (const cluster of clusters) {
      const lat = cluster.points.reduce((s, p) => s + p.lat, 0) / cluster.points.length;
      const lng = cluster.points.reduce((s, p) => s + p.lng, 0) / cluster.points.length;
      const stationPoint = cluster.points.find((p) => p.locationType === '1');
      stations.push({
        stopId: (stationPoint ?? cluster.points[0]).stopId,
        name: shortName(name),
        fullName: name,
        lat,
        lng,
      });
    }
  }
  const seen = new Set();
  return stations.filter((s) => {
    const key = `${s.name}@${s.lat.toFixed(3)},${s.lng.toFixed(3)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const children = [];

async function waitForOtp(quick = false) {
  const limit = quick ? 2 : 120;
  for (let i = 0; i < limit; i++) {
    try {
      const res = await fetch(OTP_URL, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({query: '{ __typename }'}),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function ensureOtp(regionName) {
  if (await waitForOtp(true)) return;
  const cfg = regionName === 'japan' ? CROSS_REGION : REGIONS[regionName];
  if (!cfg) throw new Error(`Unknown region: ${regionName}`);
  if (!fs.existsSync(JAVA) || !fs.existsSync(OTP_JAR)) {
    throw new Error(`OTP is not running at ${OTP_URL} and Java/OTP jar was not found.`);
  }
  console.log(`Starting OTP server for ${regionName} on port ${cfg.port}...`);
  const log = fs.openSync(path.join(ROOT, `transit/otp-server-${regionName}.log`), 'a');
  const child = spawn(
    JAVA,
    [
      `-Xmx${cfg.heap}`,
      '-jar',
      OTP_JAR,
      '--load',
      ...(cfg.maxThreads ? ['--maxThreads', String(cfg.maxThreads)] : []),
      '--port',
      String(cfg.port),
      cfg.otpDir,
    ],
    {stdio: ['ignore', log, log]},
  );
  children.push(child);
  if (!(await waitForOtp())) throw new Error('OTP did not become ready in time.');
}

async function gql(query, variables, attempt = 0) {
  try {
    return await otpRequestLimit(async () => {
      const res = await fetch(OTP_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'ja',
        },
        body: JSON.stringify({query, variables}),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.errors) throw new Error(JSON.stringify(json.errors).slice(0, 500));
      return json.data;
    });
  } catch (err) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      return gql(query, variables, attempt + 1);
    }
    throw err;
  }
}

function location(lat, lng) {
  return {location: {coordinate: {latitude: lat, longitude: lng}}};
}

function formatJst(iso) {
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m - minutes;
  const normalized = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(
    normalized % 60,
  ).padStart(2, '0')}`;
}

function stationKey(station) {
  return `${station.name}@${station.lat.toFixed(3)},${station.lng.toFixed(3)}`;
}

function roundCoordinate(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : null;
}

function decodePolyline(str, precision = 5) {
  const factor = 10 ** precision;
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < str.length) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    points.push([lat / factor, lng / factor]);
  }
  return points;
}

function encodeNumber(num) {
  let out = '';
  let value = num;
  while (value >= 0x20) {
    out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
    value >>= 5;
  }
  out += String.fromCharCode(value + 63);
  return out;
}

function encodeSignedNumber(num) {
  let value = num << 1;
  if (num < 0) value = ~value;
  return encodeNumber(value);
}

function encodePolyline(points, precision = 4) {
  const factor = 10 ** precision;
  let output = '';
  let prevLat = 0;
  let prevLng = 0;
  for (const [lat, lng] of points) {
    const iLat = Math.round(lat * factor);
    const iLng = Math.round(lng * factor);
    output += encodeSignedNumber(iLat - prevLat) + encodeSignedNumber(iLng - prevLng);
    prevLat = iLat;
    prevLng = iLng;
  }
  return output;
}

// Douglas-Peucker in a local equirectangular approximation: x = lng * cos(lat), y = lat.
function perpendicularDistance(point, start, end, cosLat) {
  const x = point[1] * cosLat;
  const y = point[0];
  const x1 = start[1] * cosLat;
  const y1 = start[0];
  const x2 = end[1] * cosLat;
  const y2 = end[0];
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  let t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function simplifyGeometry(points) {
  if (points.length <= 2) return points.slice();
  const cosLat = Math.cos(((points[0][0] + points[points.length - 1][0]) / 2) * Math.PI / 180);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxDistance = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const distance = perpendicularDistance(points[i], points[first], points[last], cosLat);
      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }
    if (maxDistance > GEOMETRY_TOLERANCE_DEGREES && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function capGeometryPoints(points, maxPoints = GEOMETRY_MAX_POINTS) {
  if (points.length <= maxPoints) return points;
  const capped = [];
  for (let i = 0; i < maxPoints; i++) {
    capped.push(points[Math.round((i * (points.length - 1)) / (maxPoints - 1))]);
  }
  return capped;
}

const routeStats = {legs: 0, otpGeometry: 0, fallbackGeometry: 0};

// Tuple layout per transit leg:
// [mode, transitLeg, line, agency, fromName, fromLat, fromLng, toName, toLat, toLng,
//  departure, arrival, geometryKey]
// fromLat/fromLng = fc, toLat/toLng = tc (fallback straight segment if geometryKey is null).
function buildRouteLeg(leg, geometries, geometryIndex, geometryPrefix = 'g', includeFallbackGeometry = true) {
  const fromStop = leg.from?.stop;
  const toStop = leg.to?.stop;
  const fromName = fromStop?.name ?? leg.from?.name ?? '';
  const toName = toStop?.name ?? leg.to?.name ?? '';
  const fromLat = roundCoordinate(fromStop?.lat ?? leg.from?.lat);
  const fromLng = roundCoordinate(fromStop?.lon ?? leg.from?.lon);
  const toLat = roundCoordinate(toStop?.lat ?? leg.to?.lat);
  const toLng = roundCoordinate(toStop?.lon ?? leg.to?.lon);
  const line = leg.route?.longName || leg.route?.shortName || '';
  const agency = leg.agency?.name ?? '';
  const departure = leg.start?.scheduledTime ? formatJst(leg.start.scheduledTime) : '';
  const arrival = leg.end?.scheduledTime ? formatJst(leg.end.scheduledTime) : '';

  let points = null;
  const encodedPoints = leg.legGeometry?.points;
  if (encodedPoints) {
    const decoded = decodePolyline(encodedPoints, 5);
    if (decoded.length >= 2) {
      points = decoded;
      routeStats.otpGeometry++;
    }
  }
  if (!points && includeFallbackGeometry) {
    if (
      fromLat !== null &&
      fromLng !== null &&
      toLat !== null &&
      toLng !== null &&
      (fromLat !== toLat || fromLng !== toLng)
    ) {
      points = [
        [fromLat, fromLng],
        [toLat, toLng],
      ];
      routeStats.fallbackGeometry++;
    } else if (fromLat !== null && fromLng !== null) {
      points = [
        [fromLat, fromLng],
        [fromLat, fromLng],
      ];
      routeStats.fallbackGeometry++;
    }
  }

  let geometryKey = null;
  if (points && points.length >= 2) {
    const simplified = capGeometryPoints(simplifyGeometry(points));
    const encoded = encodePolyline(simplified, 4);
    if (encoded) {
      geometryKey = geometryIndex.get(encoded) ?? null;
      if (!geometryKey) {
        geometryKey = `${geometryPrefix}${geometryIndex.size}`;
        geometryIndex.set(encoded, geometryKey);
        geometries[geometryKey] = encoded;
      }
    }
  }

  routeStats.legs++;
  return [
    leg.mode ?? '',
    true,
    line,
    agency,
    fromName,
    fromLat,
    fromLng,
    toName,
    toLat,
    toLng,
    departure,
    arrival,
    geometryKey,
  ];
}

async function walkMinutes(uni, station) {
  const data = await gql(PLAN_QUERY, {
    origin: location(station.lat, station.lng),
    destination: location(uni.lat, uni.lng),
    dateTime: {latestArrival: `${QUERY_DATE}T08:30:00+09:00`},
    modes: {direct: ['WALK'], directOnly: true},
    searchWindow: SEARCH_WINDOW,
  });
  const edges = data?.planConnection?.edges ?? [];
  if (edges.length === 0) return null;
  const duration = edges[0].node.duration;
  return {seconds: duration, minutes: Math.ceil(duration / 60)};
}

async function findNearestStation(uni, stations, maxWalkChecks = 25) {
  const candidates = stations
    .filter((s) => distanceKm(uni, s) * 1000 <= CAMPUS_WALK_RADIUS_METERS)
    .sort((a, b) => distanceKm(uni, a) - distanceKm(uni, b))
    .slice(0, maxWalkChecks);
  const checked = await mapLimit(candidates, OTP_CONCURRENCY, async (station) => {
    const walk = await walkMinutes(uni, station);
    return walk ? {station, walk} : null;
  });
  const results = checked.filter(Boolean);
  results.sort((a, b) => a.walk.seconds - b.walk.seconds);
  if (results.length === 0) throw new Error(`No walkable station found for ${uni.name}`);
  return results[0];
}

function stopLocation(stopId) {
  return {location: {stopLocation: {stopLocationId: `1:${stopId}`}}};
}

async function planStation(uni, station, nearest, deadline, light = false) {
  const data = await gql(light ? LIGHT_PLAN_QUERY : PLAN_QUERY, {
    origin: stopLocation(station.stopId),
    destination: stopLocation(nearest.station.stopId),
    dateTime: {latestArrival: `${QUERY_DATE}T${deadline}:00+09:00`},
    modes: {
      transit: {access: 'WALK', egress: 'WALK', transfer: 'WALK'},
      transitOnly: true,
    },
    searchWindow: SEARCH_WINDOW,
  });
  const pc = data?.planConnection;
  const edges = pc?.edges ?? [];
  const deadlineMs = new Date(`${QUERY_DATE}T${deadline}:00+09:00`).getTime();
  for (const edge of edges) {
    const node = edge.node;
    const legs = node.legs ?? [];
    const transitIdx = legs.findIndex((leg) => leg.transitLeg);
    if (transitIdx === -1) continue;
    const firstTransit = legs[transitIdx];
    const fromName = firstTransit.from?.stop?.name ?? firstTransit.from?.name ?? '';
    if (shortName(fromName).trim() !== station.name) continue;
    const firstTransitStart = firstTransit.start?.scheduledTime;
    if (!firstTransitStart) continue;
    const departure = formatJst(firstTransitStart);
    const transitMinutes = Math.round((deadlineMs - new Date(firstTransitStart).getTime()) / 60000);
    return {
      station: {
        name: station.name,
        lat: station.lat,
        lng: station.lng,
        departure,
        minutes: Math.max(0, transitMinutes) + nearest.walk.minutes,
        transfers: node.numberOfTransfers ?? 0,
      },
      legs: legs.filter((leg) => leg.transitLeg),
    };
  }
  return null;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function stationNameIndex(stations) {
  const map = new Map();
  for (const station of stations) {
    const list = map.get(station.name) ?? [];
    list.push(station);
    map.set(station.name, list);
  }
  return map;
}

function isCoveredByPrimaryStation(station, primaryByName) {
  const list = primaryByName.get(station.name);
  if (!list) return false;
  return list.some((primary) => distanceKm(station, primary) <= 0.5);
}

function findGlobalNearestStation(globalAllByName, baseNearest) {
  if (!baseNearest) throw new Error('Base reachability is missing nearestStation');
  const list = globalAllByName.get(baseNearest.name) ?? [];
  let best = null;
  for (const station of list) {
    const km = distanceKm(station, baseNearest);
    if (!best || km < best.km) best = {station, km};
  }
  if (!best || best.km > 1.5) {
    throw new Error(`No global stop match for primary nearest station ${baseNearest.name}`);
  }
  return best.station;
}

async function mainCross({dryRun, force, forceRegion, recomputeIds, parameters}) {
  if (!fs.existsSync(OUT)) {
    throw new Error(`Missing base ${OUT}; run npm run compute:reachability first.`);
  }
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
  const baseReach = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const baseReachById = new Map((baseReach.universities ?? []).map((u) => [u.id, u]));
  let existingCrossReach = [];
  let existingCrossRoutes = [];
  if (fs.existsSync(CROSS_OUT)) {
    try { existingCrossReach = JSON.parse(fs.readFileSync(CROSS_OUT, 'utf8')).universities ?? []; } catch {}
  }
  if (fs.existsSync(CROSS_ROUTES_OUT)) {
    try { existingCrossRoutes = JSON.parse(fs.readFileSync(CROSS_ROUTES_OUT, 'utf8')).universities ?? []; } catch {}
  }
  const existingCrossReachById = new Map(existingCrossReach.map((u) => [u.id, u]));
  const existingCrossRoutesById = new Map(existingCrossRoutes.map((u) => [u.id, u]));

  const japanInfo = await hashFileList(ROOT, [
    ...CROSS_REGION.gtfsZips,
    ...(CROSS_REGION.railStopsFile ? [CROSS_REGION.railStopsFile] : []),
  ]);
  if (!japanInfo.hash) {
    throw new Error(
      `Global GTFS files missing for japan: ${japanInfo.files.filter((f) => f.missing).map((f) => f.path).join(', ')}`,
    );
  }

  const primaryRegionNames = [...new Set(runUniversities.map((u) => u.region || DEFAULT_REGION))];
  const primaryInfoByRegion = new Map();
  for (const regionName of primaryRegionNames) {
    const cfg = REGIONS[regionName];
    if (!cfg) throw new Error(`Unknown region: ${regionName}`);
    const files = [...(cfg.gtfsZips ?? []), ...(cfg.railStopsFile ? [cfg.railStopsFile] : [])];
    primaryInfoByRegion.set(regionName, await hashFileList(ROOT, files));
  }

  const expectedKeys = new Map();
  const recomputeReasons = new Map();
  const reused = [];
  const needCompute = [];
  for (const uni of runUniversities) {
    const primaryRegion = uni.region || DEFAULT_REGION;
    const pInfo = primaryInfoByRegion.get(primaryRegion);
    const expectedKey = pInfo?.hash
      ? createCrossCacheKey({
          cacheVersion: CROSS_CACHE_VERSION,
          otpVersion: OTP_VERSION,
          parameters,
          regionHash: japanInfo.hash,
          primaryRegion,
          primaryRegionHash: pInfo.hash,
          university: uni,
        })
      : null;
    expectedKeys.set(uni.id, expectedKey);
    const prevReach = existingCrossReachById.get(uni.id);
    const prevRoute = existingCrossRoutesById.get(uni.id);
    const forceThis = force || forceRegion === primaryRegion || recomputeIds.has(uni.id);
    const decision = shouldReuseUniversity({prevReach, prevRoute, expectedKey, force: forceThis});
    if (decision.reuse) {
      reused.push(uni.id);
    } else {
      recomputeReasons.set(uni.id, decision.reason);
      needCompute.push(uni);
    }
  }

  const primaryStationsByRegion = new Map();
  for (const regionName of primaryRegionNames) {
    const cfg = REGIONS[regionName];
    const railStopIds =
      cfg.railStopsFile && fs.existsSync(cfg.railStopsFile)
        ? new Set(JSON.parse(fs.readFileSync(cfg.railStopsFile, 'utf8')).railStopIds || [])
        : null;
    const stations = await readStations(cfg.gtfsZips, railStopIds);
    primaryStationsByRegion.set(regionName, {stations, byName: stationNameIndex(stations)});
  }

  const globalRailStopIds = new Set(
    JSON.parse(fs.readFileSync(CROSS_REGION.railStopsFile, 'utf8')).railStopIds || [],
  );
  const globalRailStations = await readStations(CROSS_REGION.gtfsZips, globalRailStopIds);
  const globalAllStations = await readStations(CROSS_REGION.gtfsZips);
  const globalAllByName = stationNameIndex(globalAllStations);

  const candidateCache = new Map();
  const candidatesFor = (uni) => {
    if (candidateCache.has(uni.id)) return candidateCache.get(uni.id);
    const primaryRegion = uni.region || DEFAULT_REGION;
    const primary = primaryStationsByRegion.get(primaryRegion);
    const candidates = globalRailStations.filter(
      (station) =>
        distanceKm(uni, station) <= MAX_CANDIDATE_DISTANCE_KM &&
        !isCoveredByPrimaryStation(station, primary.byName),
    );
    candidateCache.set(uni.id, candidates);
    return candidates;
  };

  if (dryRun) {
    const counts = {};
    for (const reason of recomputeReasons.values()) counts[reason] = (counts[reason] ?? 0) + 1;
    let totalCandidates = 0;
    const candidatesByRegion = {};
    let recomputeCandidates = 0;
    for (const uni of runUniversities) {
      const candidates = candidatesFor(uni).length;
      totalCandidates += candidates;
      const primaryRegion = uni.region || DEFAULT_REGION;
      candidatesByRegion[primaryRegion] = (candidatesByRegion[primaryRegion] ?? 0) + candidates;
      if (recomputeReasons.has(uni.id)) recomputeCandidates += candidates;
    }
    console.log(
      `[dry-run cross] ${runUniversities.length} total: ${reused.length} reuse, ${recomputeReasons.size} recompute`,
    );
    console.log(`[dry-run cross] reasons: ${JSON.stringify(counts)}`);
    console.log(
      `[dry-run cross] additional candidate stations: all=${totalCandidates}, recompute=${recomputeCandidates}, by primary region=${JSON.stringify(candidatesByRegion)}`,
    );
    console.log(
      `[dry-run cross] recompute IDs: ${[...recomputeReasons.keys()].join(', ') || 'none'}`,
    );
    return;
  }

  const resultReach = new Map();
  const resultRoutes = new Map();
  for (const id of reused) {
    resultReach.set(id, existingCrossReachById.get(id));
    resultRoutes.set(id, existingCrossRoutesById.get(id));
  }

  if (needCompute.length > 0) {
    OTP_URL = process.env.OTP_URL ?? `http://localhost:${CROSS_REGION.port}/otp/gtfs/v1`;
    await ensureOtp('japan');
  }

  const crossOutput = {
    generatedAt: new Date().toISOString(),
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    crossRegion: 'japan',
    method: {
      description:
        '主地域の計算結果を再利用し、300km以内の他地域鉄道駅からの経路を全国統合GTFS/OTPグラフで追加計算',
      queryMode: 'light-first1-no-geometry',
      maxCandidateDistanceKm: MAX_CANDIDATE_DISTANCE_KM,
      searchWindow: SEARCH_WINDOW,
    },
    gtfs: {
      name: '全国統合GTFS（関東・関西・中部・九州・東北・四国）',
      source: 'transit/gtfs/japan_all.zip',
    },
    cache: {
      version: CROSS_CACHE_VERSION,
      otpVersion: OTP_VERSION,
      parameters,
      regions: {japan: japanInfo},
    },
    universities: [],
  };
  const crossRoutesOutput = {
    generatedAt: crossOutput.generatedAt,
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    cacheVersion: CROSS_CACHE_VERSION,
    universities: [],
  };

  await mapLimit(needCompute, UNIVERSITY_CONCURRENCY, async (uni) => {
    const reason = recomputeReasons.get(uni.id) ?? 'cross-cache-miss';
    const primaryRegion = uni.region || DEFAULT_REGION;
    const base = baseReachById.get(uni.id);
    if (!base) throw new Error(`Missing base reachability for ${uni.id}`);
    const baseNearest = base.nearestStation;
    if (!baseNearest) throw new Error(`Missing base nearestStation for ${uni.id}`);
    const globalNearest = findGlobalNearestStation(globalAllByName, baseNearest);
    const nearestForPlan = {
      station: globalNearest,
      walk: {minutes: baseNearest.walkMinutes},
    };
    const deadline = base.stationArrivalDeadline;
    const candidates = candidatesFor(uni);
    console.log(
      `\n=== ${uni.name} (${uni.id}) === cross recompute (${reason}); primary=${primaryRegion}; candidates=${candidates.length}`,
    );
    const routes = {geometries: {}, stations: {}};
    const geometryIndex = new Map();
    let done = 0;
    const planned = await mapLimit(candidates, OTP_CONCURRENCY, async (station) => {
      done++;
      if (done % 200 === 0) console.log(`  [${uni.id}] cross ${done}/${candidates.length}`);
      try {
        return await planStation(uni, station, nearestForPlan, deadline, true);
      } catch (err) {
        console.warn(`  [${uni.id}] cross failed ${station.name}: ${err.message}`);
        return null;
      }
    });
    const reachable = [];
    for (let i = 0; i < planned.length; i++) {
      const plan = planned[i];
      if (!plan) continue;
      const station = candidates[i];
      const legs = plan.legs.map((leg) =>
        buildRouteLeg(leg, routes.geometries, geometryIndex, 'cg', false),
      );
      if (legs.length > 0) routes.stations[stationKey(station)] = {legs};
      reachable.push(plan.station);
    }
    reachable.sort((a, b) => a.minutes - b.minutes);
    console.log(
      `[${uni.id}] cross reachable: ${reachable.length}/${candidates.length}, route entries: ${Object.keys(routes.stations).length}`,
    );
    resultReach.set(uni.id, {
      id: uni.id,
      cacheKey: expectedKeys.get(uni.id),
      primaryRegion,
      searchedStationCount: candidates.length,
      unreachableCount: candidates.length - reachable.length,
      stations: reachable,
    });
    resultRoutes.set(uni.id, {
      id: uni.id,
      cacheKey: expectedKeys.get(uni.id),
      geometries: routes.geometries,
      stations: routes.stations,
    });
  });

  crossOutput.universities = runUniversities.map((u) => resultReach.get(u.id)).filter(Boolean);
  crossRoutesOutput.universities = runUniversities.map((u) => resultRoutes.get(u.id)).filter(Boolean);
  fs.writeFileSync(CROSS_OUT, JSON.stringify(crossOutput, null, 2));
  fs.writeFileSync(CROSS_ROUTES_OUT, JSON.stringify(crossRoutesOutput));
  console.log(`\nWrote ${CROSS_OUT}`);
  console.log(
    `Cross universities: ${crossOutput.universities.length} total (${reused.length} reused)`,
  );
  console.log(`Wrote ${CROSS_ROUTES_OUT}`);
}

async function main() {
  const crossMode = process.argv.includes('--cross');
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === '1';
  const force = process.env.FORCE_RECOMPUTE === '1';
  const forceRegion = (process.env.FORCE_RECOMPUTE_REGION || '').trim();
  const recomputeIds = new Set(
    (process.env.RECOMPUTE_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const parameters = {
    queryDate: QUERY_DATE,
    searchWindow: SEARCH_WINDOW,
    campusWalkRadiusMeters: CAMPUS_WALK_RADIUS_METERS,
    maxCandidateDistanceKm: MAX_CANDIDATE_DISTANCE_KM,
  };
  if (crossMode) {
    await mainCross({dryRun, force, forceRegion, recomputeIds, parameters});
    return;
  }
  if (forceRegion) console.log(`Forced recompute region: ${forceRegion}`);
  if (recomputeIds.size) console.log(`Forced recompute IDs: ${[...recomputeIds].join(', ')}`);
  let existingReach = [];
  let existingRoutes = [];
  try {
    existingReach = JSON.parse(fs.readFileSync(OUT, 'utf8')).universities ?? [];
  } catch {}
  try {
    existingRoutes = JSON.parse(fs.readFileSync(ROUTES_OUT, 'utf8')).universities ?? [];
  } catch {}
  const existingReachById = new Map(existingReach.map((u) => [u.id, u]));
  const existingRoutesById = new Map(existingRoutes.map((u) => [u.id, u]));
  const reused = [];
  const resultReach = new Map();
  const resultRoutes = new Map();

  const regionNames = [...new Set(UNIVERSITIES.map((u) => u.region || DEFAULT_REGION))];
  const regionCache = new Map();
  for (const regionName of regionNames) {
    const cfg = REGIONS[regionName];
    if (!cfg) throw new Error(`Unknown region: ${regionName}`);
    const files = [
      ...(cfg.gtfsZips ?? []),
      ...(cfg.railStopsFile ? [cfg.railStopsFile] : []),
    ];
    const info = await hashFileList(ROOT, files);
    regionCache.set(regionName, info);
    if (!info.hash) {
      console.warn(
        `[cache] GTFS files missing for ${regionName}: ${info.files
          .filter((file) => file.missing)
          .map((file) => file.path)
          .join(', ')}`,
      );
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    gtfs: {
      name: 'TokyoGTFS tokyo_rail.zip / 名古屋圏（地下鉄・名鉄・近鉄・市バス・愛知県内鉄道・市町村バスの19フィード統合）',
      source:
        'https://github.com/MKuranowski/TokyoGTFS / 名古屋市オープンデータ / 名古屋鉄道 / 近畿日本鉄道 / 名古屋市交通局 / 愛知環状鉄道 / 名古屋臨海高速鉄道 / 愛知高速交通 / 豊橋鉄道（豊鉄Bus-Vision）/ JR東海交通事業 / 長久手市・刈谷市・あおい交通・みよし市・春日井市・瀬戸市・尾張旭市・豊田市・岡崎市・豊鉄バス（GTFSデータリポジトリ・BODIK・豊鉄Bus-Vision）',
      scheduleSource:
        'mini-tokyo-3d (MIT, Copyright (c) 2019-2025 Akihiko Kusanagi) / 名古屋市「地下鉄駅別ポケット時刻表」・「市バスGTFS-JP」(CC BY 4.0) / 名鉄・近鉄・愛知環状鉄道・あおなみ線・リニモ・城北線 公式時刻表 / 豊橋鉄道・豊鉄バス 豊鉄Bus-Vision (CC BY 4.0) / 愛知県内市町村・事業者GTFS (CC BY 4.0・CC0)',
    },
    method: {
      arrivalBuffer: '最寄り駅・バス停から大学までの徒歩所要時間',
      campusWalkRadiusMeters: CAMPUS_WALK_RADIUS_METERS,
      maxCandidateDistanceKm: MAX_CANDIDATE_DISTANCE_KM,
      regions: Object.fromEntries(
        regionNames.map((regionName) => [
          regionName,
          REGIONS[regionName]?.description ?? '',
        ]),
      ),
    },
    cache: {
      version: CACHE_VERSION,
      otpVersion: OTP_VERSION,
      parameters,
      regions: Object.fromEntries(regionCache.entries()),
    },
    universities: [],
  };

  const routesOutput = {
    generatedAt: output.generatedAt,
    queryDate: QUERY_DATE,
    otpVersion: OTP_VERSION,
    cacheVersion: CACHE_VERSION,
    universities: [],
  };

  const expectedKeys = new Map();
  const recomputeReasons = new Map();
  const needComputeByRegion = new Map();
  for (const uni of UNIVERSITIES) {
    const regionName = uni.region || DEFAULT_REGION;
    const info = regionCache.get(regionName);
    const expectedKey = info?.hash
      ? createUniversityCacheKey({
          cacheVersion: CACHE_VERSION,
          otpVersion: OTP_VERSION,
          parameters,
          region: regionName,
          regionHash: info.hash,
          university: uni,
        })
      : null;
    expectedKeys.set(uni.id, expectedKey);
    const prevReach = existingReachById.get(uni.id);
    const prevRoute = existingRoutesById.get(uni.id);
    const forceThis = force || forceRegion === regionName || recomputeIds.has(uni.id);
    const decision = shouldReuseUniversity({
      prevReach,
      prevRoute,
      expectedKey,
      force: forceThis,
    });
    if (decision.reuse) {
      console.log(`\n=== ${uni.name} (${uni.id}) === reuse existing (cache hit)`);
      resultReach.set(uni.id, prevReach);
      resultRoutes.set(uni.id, prevRoute);
      reused.push(uni.id);
    } else {
      recomputeReasons.set(uni.id, decision.reason);
      if (!needComputeByRegion.has(regionName)) needComputeByRegion.set(regionName, []);
      needComputeByRegion.get(regionName).push(uni);
    }
  }

  if (dryRun) {
    const counts = {};
    for (const reason of recomputeReasons.values()) counts[reason] = (counts[reason] ?? 0) + 1;
    console.log(
      `\n[dry-run] ${UNIVERSITIES.length} total: ${reused.length} reuse, ${
        recomputeReasons.size
      } recompute`,
    );
    console.log(`[dry-run] reasons: ${JSON.stringify(counts)}`);
    console.log(
      `[dry-run] recompute IDs: ${[...recomputeReasons.keys()].join(', ') || 'none'}`,
    );
    return;
  }

  for (const regionName of regionNames) {
    const needCompute = needComputeByRegion.get(regionName) ?? [];
    if (needCompute.length === 0) continue;
    const cfg = REGIONS[regionName];
    OTP_URL = process.env.OTP_URL ?? `http://localhost:${cfg.port}/otp/gtfs/v1`;
    await ensureOtp(regionName);
    const railStopIds =
      cfg.railStopsFile && fs.existsSync(cfg.railStopsFile)
        ? new Set(JSON.parse(fs.readFileSync(cfg.railStopsFile, 'utf8')).railStopIds || [])
        : null;
    const stations = await readStations(cfg.gtfsZips, railStopIds);
    const allStops = railStopIds ? await readStations(cfg.gtfsZips) : stations;
    console.log(
      `\n[${regionName}] Loaded ${stations.length} origin stops (rail), ${allStops.length} transit stops; computing ${needCompute.length} entries (university concurrency ${UNIVERSITY_CONCURRENCY}, OTP concurrency ${OTP_CONCURRENCY})`,
    );

    await mapLimit(needCompute, UNIVERSITY_CONCURRENCY, async (uni) => {
      const reason = recomputeReasons.get(uni.id) ?? 'cache-miss';
      console.log(`\n=== ${uni.name} (${uni.id}) === recompute (${reason})`);
      const routes = {geometries: {}, stations: {}};
      const geometryIndex = new Map();
      const nearest = await findNearestStation(uni, allStops);
      const nearestKind =
        railStopIds && !railStopIds.has(nearest.station.stopId) ? 'bus' : 'rail';
      const deadline = addMinutes(uni.firstPeriod.start, nearest.walk.minutes);
      console.log(
        `[${uni.id}] Nearest: ${nearest.station.name} (${nearest.walk.minutes} min walk), deadline ${deadline}`,
      );

      const candidates = stations.filter(
        (s) => distanceKm(uni, s) <= MAX_CANDIDATE_DISTANCE_KM,
      );
      console.log(`[${uni.id}] Querying ${candidates.length} candidate stations...`);
      let done = 0;
      const planned = await mapLimit(candidates, OTP_CONCURRENCY, async (station) => {
        done++;
        if (done % 100 === 0) console.log(`  [${uni.id}] ${done}/${candidates.length}`);
        if (station.name === nearest.station.name) return null;
        try {
          return await planStation(uni, station, nearest, deadline);
        } catch (err) {
          console.warn(`  [${uni.id}] failed ${station.name}: ${err.message}`);
          return null;
        }
      });
      const reachable = [];
      for (let i = 0; i < planned.length; i++) {
        const plan = planned[i];
        if (!plan) continue;
        const station = candidates[i];
        const legs = plan.legs.map((leg) => buildRouteLeg(leg, routes.geometries, geometryIndex));
        if (legs.length > 0) {
          routes.stations[stationKey(station)] = {legs};
        }
        reachable.push(plan.station);
      }
      reachable.sort((a, b) => a.minutes - b.minutes);
      reachable.unshift({
        name: nearest.station.name,
        lat: nearest.station.lat,
        lng: nearest.station.lng,
        departure: deadline,
        minutes: nearest.walk.minutes,
        transfers: 0,
        nearest: true,
      });

      console.log(
        `[${uni.id}] Reachable: ${reachable.length}/${candidates.length}, route entries: ${
          Object.keys(routes.stations).length
        }, geometries: ${Object.keys(routes.geometries).length}`,
      );
      const cacheKey = expectedKeys.get(uni.id);
      resultReach.set(uni.id, {
        id: uni.id,
        nearestStation: {
          name: nearest.station.name,
          stopId: nearest.station.stopId,
          kind: nearestKind,
          lat: nearest.station.lat,
          lng: nearest.station.lng,
          walkMinutes: nearest.walk.minutes,
        },
        stationArrivalDeadline: deadline,
        queryDate: QUERY_DATE,
        firstPeriodStart: uni.firstPeriod.start,
        searchedStationCount: candidates.length,
        unreachableCount: candidates.length - reachable.length,
        stations: reachable,
        cacheKey,
      });
      resultRoutes.set(uni.id, {
        id: uni.id,
        cacheKey,
        geometries: routes.geometries,
        stations: routes.stations,
      });
    });
  }

  output.universities = UNIVERSITIES.map((u) => resultReach.get(u.id)).filter(Boolean);
  routesOutput.universities = UNIVERSITIES.map((u) => resultRoutes.get(u.id)).filter(Boolean);

  fs.writeFileSync(OUT, JSON.stringify(output, null, 2));
  console.log(`\nWrote ${OUT}`);
  console.log(
    `Universities: ${output.universities.length} total (${reused.length} reused: ${
      reused.join(', ') || 'none'
    })`,
  );
  fs.writeFileSync(ROUTES_OUT, JSON.stringify(routesOutput));
  console.log(
    `Wrote ${ROUTES_OUT} (legs: ${routeStats.legs}, OTP geometries: ${routeStats.otpGeometry}, fallback geometries: ${routeStats.fallbackGeometry})`,
  );
}
main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const child of children) child.kill('SIGTERM');
  });
