import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {UNIVERSITIES, QUERY_DATE} from './station-times.mjs';
import {departsBeforeDayStart, journeySpansMultipleDays} from './calendar-day.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const reachability = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'reachability.json'), 'utf8'),
);
const routesPath = path.join(__dirname, 'routes.json');
if (!fs.existsSync(routesPath)) {
  throw new Error(`Missing ${routesPath}; run npm run compute:reachability first.`);
}
const routes = JSON.parse(fs.readFileSync(routesPath, 'utf8'));
const crossReachPath = path.join(__dirname, 'cross-reachability.json');
const crossRoutesPath = path.join(__dirname, 'cross-routes.json');
let crossReach = null;
let crossRoutes = null;
if (fs.existsSync(crossReachPath)) {
  crossReach = JSON.parse(fs.readFileSync(crossReachPath, 'utf8'));
}
if (fs.existsSync(crossRoutesPath)) {
  crossRoutes = JSON.parse(fs.readFileSync(crossRoutesPath, 'utf8'));
}
const crossReachById = new Map((crossReach?.universities ?? []).map((u) => [u.id, u]));
const crossRoutesById = new Map((crossRoutes?.universities ?? []).map((u) => [u.id, u]));

const ROUTE_SIZE_LIMIT = 1_000_000;
const GEOM_DROP_MINUTES_THRESHOLD = 240;
const ROUTES_DIR = path.join(ROOT, 'data', 'routes');
const STATIONS_DIR = path.join(ROOT, 'data', 'stations');

function stationKey(station) {
  return `${station.name}@${station.lat.toFixed(3)},${station.lng.toFixed(3)}`;
}

function mergeReachability(base, cross) {
  if (!cross) return base;
  const baseStations = base.stations ?? [];
  const nearest = baseStations.find((s) => s.nearest) ?? baseStations[0] ?? null;
  const merged = new Map();
  for (const station of baseStations) merged.set(stationKey(station), station);
  for (const station of cross.stations ?? []) {
    const key = stationKey(station);
    if (!merged.has(key)) merged.set(key, station);
  }
  const others = [...merged.values()]
    .filter((station) => station !== nearest)
    .sort((a, b) => a.minutes - b.minutes);
  return {
    ...base,
    stations: nearest ? [nearest, ...others] : others,
    searchedStationCount:
      (base.searchedStationCount ?? 0) + (cross.searchedStationCount ?? 0),
    unreachableCount: (base.unreachableCount ?? 0) + (cross.unreachableCount ?? 0),
    crossRegion: {
      region: 'japan',
      searchedStationCount: cross.searchedStationCount ?? 0,
      reachableStations: cross.stations?.length ?? 0,
    },
  };
}

function pruneUnusedGeometries(routeFile) {
  const used = new Set();
  for (const entry of Object.values(routeFile.stations)) {
    for (const leg of entry.legs) {
      if (Array.isArray(leg) && leg[12]) used.add(leg[12]);
    }
  }
  const next = {};
  const remap = new Map();
  for (const [oldKey, encoded] of Object.entries(routeFile.geometries ?? {})) {
    if (!used.has(oldKey)) continue;
    const newKey = `g${remap.size}`;
    remap.set(oldKey, newKey);
    next[newKey] = encoded;
  }
  for (const entry of Object.values(routeFile.stations)) {
    for (const leg of entry.legs) {
      if (!Array.isArray(leg) || !leg[12]) continue;
      leg[12] = remap.get(leg[12]) ?? null;
    }
  }
  routeFile.geometries = next;
  return {geometries: Object.keys(next).length, remapped: remap.size};
}

function dropGeometryRefsForLongStations(routeFile, stationsByKey) {
  let droppedStations = 0;
  let droppedLegs = 0;
  for (const [key, entry] of Object.entries(routeFile.stations)) {
    const minutes = stationsByKey.get(key)?.minutes;
    if (minutes === undefined || minutes <= GEOM_DROP_MINUTES_THRESHOLD) continue;
    let changed = false;
    for (const leg of entry.legs) {
      if (Array.isArray(leg) && leg[12]) {
        leg[12] = null;
        droppedLegs++;
        changed = true;
      }
    }
    if (changed) droppedStations++;
  }
  const pruned = pruneUnusedGeometries(routeFile);
  return {droppedStations, droppedLegs, geometries: pruned.geometries};
}

const weekday = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
}).format(new Date(`${QUERY_DATE}T12:00:00+09:00`));

fs.mkdirSync(ROUTES_DIR, {recursive: true});
fs.mkdirSync(STATIONS_DIR, {recursive: true});

const routeFileSummary = [];
const stationFileSummary = [];
let totalDayCrossingExcluded = 0;
let totalBeforeDayStartExcluded = 0;
// Reverse-search index accumulator: stationKey -> {name, lat, lng, reach}.
// Populated while iterating universities (index in this map = index into `universityIds`).
const stationIndexMap = new Map();
const universities = UNIVERSITIES.map((uni, uniIndex) => {
  const baseComputed = reachability.universities.find((u) => u.id === uni.id);
  if (!baseComputed) throw new Error(`No reachability data for ${uni.id}`);
  let computed = mergeReachability(baseComputed, crossReachById.get(uni.id));
  const baseRoutesUni = (routes.universities ?? []).find((u) => u.id === uni.id);
  if (!baseRoutesUni) throw new Error(`No route data for ${uni.id}`);
  const crossRoutesUni = crossRoutesById.get(uni.id) ?? null;
  const combinedRoutesStations = {...(baseRoutesUni.stations ?? {})};
  const combinedGeometries = {...(baseRoutesUni.geometries ?? {})};
  if (crossRoutesUni) {
    for (const [key, entry] of Object.entries(crossRoutesUni.stations ?? {})) {
      if (!(key in combinedRoutesStations)) combinedRoutesStations[key] = entry;
    }
    for (const [key, encoded] of Object.entries(crossRoutesUni.geometries ?? {})) {
      if (!(key in combinedGeometries)) combinedGeometries[key] = encoded;
    }
  }

  let excludedDayCrossing = 0;
  let excludedBeforeDayStart = 0;
  const filteredStations = [];
  for (const station of computed.stations) {
    if (station.nearest) {
      filteredStations.push(station);
      continue;
    }
    const key = stationKey(station);
    const routeEntry = combinedRoutesStations[key];
    if (departsBeforeDayStart(station.departure)) {
      excludedBeforeDayStart++;
      delete combinedRoutesStations[key];
      continue;
    }
    if (
      routeEntry &&
      Array.isArray(routeEntry.legs) &&
      routeEntry.legs.length > 0 &&
      journeySpansMultipleDays(station.departure, routeEntry.legs)
    ) {
      excludedDayCrossing++;
      delete combinedRoutesStations[key];
      continue;
    }
    filteredStations.push(station);
  }
  const totalExcludedThisUni = excludedDayCrossing + excludedBeforeDayStart;
  if (totalExcludedThisUni > 0) {
    totalDayCrossingExcluded += excludedDayCrossing;
    totalBeforeDayStartExcluded += excludedBeforeDayStart;
    computed = {
      ...computed,
      stations: filteredStations,
      unreachableCount: (computed.unreachableCount ?? 0) + totalExcludedThisUni,
    };
  }

  const lines = [];
  const lineIndex = new Map();
  const agencies = [];
  const agencyIndex = new Map();
  const intern = (list, index, value) => {
    let i = index.get(value);
    if (i === undefined) {
      i = list.length;
      list.push(value);
      index.set(value, i);
    }
    return i;
  };
  for (const entry of Object.values(combinedRoutesStations)) {
    for (const leg of entry.legs ?? []) {
      if (!Array.isArray(leg)) continue;
      leg[2] = intern(lines, lineIndex, leg[2] ?? '');
      leg[3] = intern(agencies, agencyIndex, leg[3] ?? '');
    }
  }

  const routeFile = {
    universityId: uni.id,
    generatedAt: routes.generatedAt ?? reachability.generatedAt,
    queryDate: routes.queryDate ?? QUERY_DATE,
    lines,
    agencies,
    geometries: combinedGeometries,
    stations: combinedRoutesStations,
  };

  const stationsByKey = new Map(computed.stations.map((s) => [stationKey(s), s]));
  const nonNearestKeys = computed.stations
    .filter((s) => !s.nearest)
    .map((s) => stationKey(s));
  const missingKeys = nonNearestKeys.filter((key) => !routeFile.stations[key]);
  if (missingKeys.length > 0) {
    console.warn(
      `  warning ${uni.id}: ${missingKeys.length}/${nonNearestKeys.length} reachable stations have no route entry (e.g. ${missingKeys[0]})`,
    );
  }

  // Accumulate reverse-search index entries for every station this university can reach.
  for (const station of computed.stations) {
    const key = stationKey(station);
    let record = stationIndexMap.get(key);
    if (!record) {
      record = {
        name: station.name,
        lat: Number(station.lat.toFixed(4)),
        lng: Number(station.lng.toFixed(4)),
        reach: [],
      };
      stationIndexMap.set(key, record);
    }
    record.reach.push([
      uniIndex,
      station.minutes,
      station.departure,
      station.transfers ?? 0,
    ]);
  }

  let json = JSON.stringify(routeFile);
  let bytes = Buffer.byteLength(json, 'utf8');
  let guard = null;
  if (bytes >= ROUTE_SIZE_LIMIT) {
    const beforeBytes = bytes;
    const beforeGeometries = Object.keys(routeFile.geometries).length;
    guard = dropGeometryRefsForLongStations(routeFile, stationsByKey);
    json = JSON.stringify(routeFile);
    bytes = Buffer.byteLength(json, 'utf8');
    console.log(
      `  ${uni.id}: over size limit (${beforeBytes} bytes) -> dropped geometry refs for ${guard.droppedStations} stations / ${guard.droppedLegs} legs (>${GEOM_DROP_MINUTES_THRESHOLD} min), geometries ${beforeGeometries} -> ${guard.geometries}, new size ${bytes} bytes`,
    );
    if (bytes >= ROUTE_SIZE_LIMIT) {
      console.warn(
        `  warning ${uni.id}: still ${bytes} bytes (>= ${ROUTE_SIZE_LIMIT}) after geometry fallback`,
      );
    }
  }

  const outPath = path.join(ROUTES_DIR, `${uni.id}.json`);
  fs.writeFileSync(outPath, json);

  const legCount = Object.values(routeFile.stations).reduce(
    (sum, entry) => sum + entry.legs.length,
    0,
  );
  const summary = {
    id: uni.id,
    file: `data/routes/${uni.id}.json`,
    bytes,
    stations: Object.keys(routeFile.stations).length,
    geometries: Object.keys(routeFile.geometries).length,
    lines: lines.length,
    agencies: agencies.length,
    legs: legCount,
    guard,
  };
  routeFileSummary.push(summary);
  console.log(
    `Wrote ${outPath}: ${bytes} bytes, ${summary.stations} route stations, ${summary.geometries} geometries, ${lines.length} lines, ${agencies.length} agencies, ${legCount} legs${
      guard
        ? ` (fallback: ${guard.droppedStations} stations / ${guard.droppedLegs} legs dropped geometry refs)`
        : ''
    }`,
  );

  const stationList = computed.stations.map((station) => ({
    ...station,
    routeKey: stationKey(station),
  }));
  const stationsJson = JSON.stringify({universityId: uni.id, stations: stationList});
  const stationOutPath = path.join(STATIONS_DIR, `${uni.id}.json`);
  fs.writeFileSync(stationOutPath, stationsJson);
  const stationBytes = Buffer.byteLength(stationsJson, 'utf8');
  stationFileSummary.push({id: uni.id, bytes: stationBytes, stations: stationList.length});

  return {
    id: uni.id,
    name: uni.name,
    campus: uni.campus,
    lat: uni.lat,
    lng: uni.lng,
    color: uni.color,
    firstPeriod: uni.firstPeriod,
    routeFile: `data/routes/${uni.id}.json`,
    stationFile: `data/stations/${uni.id}.json`,
    stationCount: stationList.length,
    nearestStation: computed.nearestStation,
    stationArrivalDeadline: computed.stationArrivalDeadline,
  };
});

const payload = {
  meta: {
    method: 'GTFS時刻表ベース',
    queryDate: QUERY_DATE,
    queryDateLabel: weekday,
    arrivalBuffer: '最寄り駅・バス停から大学までの徒歩所要時間',
    generatedAt: reachability.generatedAt,
    otpVersion: reachability.otpVersion,
    gtfs: reachability.gtfs,
    methodDetail: reachability.method,
    excludedDayCrossingStations: totalDayCrossingExcluded,
    excludedBeforeDayStartStations: totalBeforeDayStartExcluded,
    ...(crossReach
      ? {
          crossRegion: {
            enabled: true,
            region: 'japan',
            method: crossReach.method,
            gtfs: crossReach.gtfs,
            generatedAt: crossReach.generatedAt,
          },
        }
      : {}),
  },
  universities,
};

const outFile = path.join(ROOT, 'data.js');
fs.writeFileSync(outFile, `window.APP_DATA = ${JSON.stringify(payload)};\n`);
console.log(`Excluded day-crossing stations: ${totalDayCrossingExcluded}`);
console.log(`Excluded before-04:00 stations: ${totalBeforeDayStartExcluded}`);
console.log(
  `Wrote ${outFile} (${universities
    .map((u) => `${u.name}: ${u.stationCount} stations, nearest ${u.nearestStation.name}`)
    .join('; ')})`,
);
// Lazy reverse-search index: station -> which universities can reach it, and how fast.
const universityIds = UNIVERSITIES.map((u) => u.id);
const stationIndexStations = [...stationIndexMap.values()]
  .map((record) => {
    record.reach.sort((a, b) => a[1] - b[1]);
    return [record.name, record.lat, record.lng, record.reach];
  })
  .sort((a, b) => {
    const byName = a[0].localeCompare(b[0], 'ja');
    if (byName !== 0) return byName;
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[2] - b[2];
  });

const stationIndexData = {
  generatedAt: reachability.generatedAt,
  queryDate: QUERY_DATE,
  universityIds,
  stations: stationIndexStations,
};
const stationIndexPath = path.join(ROOT, 'data', 'station-index.json');
const stationIndexJson = JSON.stringify(stationIndexData);
fs.writeFileSync(stationIndexPath, stationIndexJson);
const stationIndexBytes = Buffer.byteLength(stationIndexJson, 'utf8');
const stationIndexReachCount = stationIndexStations.reduce(
  (sum, station) => sum + station[3].length,
  0,
);
console.log(
  `Wrote ${stationIndexPath}: ${stationIndexBytes} bytes, ${stationIndexStations.length} stations, ${stationIndexReachCount} reach entries, ${universityIds.length} universities`,
);

console.log(
  `Station files: ${stationFileSummary
    .map((s) => `${s.id}=${s.bytes}B/${s.stations}st`)
    .join(', ')}`,
);
console.log(
  `Route files: ${routeFileSummary
    .map((s) => `${s.id}=${s.bytes}B/${s.stations}st/${s.geometries}geom`)
    .join(', ')}`,
);

