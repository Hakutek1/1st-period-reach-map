import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {findOutlierSteps} from './tokai-rail/coord-utils.mjs';
import {departsBeforeDayStart, journeySpansMultipleDays} from './calendar-day.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const errors = [];
let passed = 0;
let skipped = 0;

function record(pass, label, detail = '') {
  if (pass) {
    passed++;
    console.log(`OK  ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    errors.push(`${label}${detail ? `: ${detail}` : ''}`);
    console.log(`NG  ${label}${detail ? ` (${detail})` : ''}`);
  }
}

function check(label, fn) {
  try {
    const detail = fn();
    record(true, label, typeof detail === 'string' ? detail : '');
    return true;
  } catch (error) {
    record(false, label, error.message);
    return false;
  }
}

function section(title) {
  console.log(`\n## ${title}`);
}

function abs(rel) {
  return path.join(ROOT, rel);
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(abs(rel), 'utf8'));
}

function readText(rel) {
  return fs.readFileSync(abs(rel), 'utf8');
}

function listFiles(rel, suffix) {
  const dir = abs(rel);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(suffix))
    .map((f) => path.join(rel, f));
}

function parsePreload(text, prefix, suffix = ';') {
  const trimmed = text.trim();
  assert.ok(trimmed.startsWith(prefix), `missing prefix ${prefix}`);
  const body = trimmed.slice(prefix.length).replace(new RegExp(`\\s*${suffix}\\s*$`), '');
  return JSON.parse(body);
}

function parseDateMinutes(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value ?? ''));
  if (!m) return null;
  const h = Number(m[1]);
  const mnt = Number(m[2]);
  if (h > 23 || mnt > 59) return null;
  return h * 60 + mnt;
}

function parseTime(value) {
  const m = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mnt = Number(m[2]);
  const sec = Number(m[3] || 0);
  if (mnt > 59 || sec > 59) return null;
  return h * 3600 + mnt * 60 + sec;
}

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
      } else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(value);
      value = '';
    } else if (ch === '\n') {
      row.push(value.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      value = '';
    } else value += ch;
  }
  if (value.length || row.length) {
    row.push(value.replace(/\r$/, ''));
    rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) return [];
  return body
    .filter((r) => r.length === header.length && r.some((v) => v !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

function checkKana(value) {
  return /^[ぁ-ゖー]+$/.test(String(value ?? ''));
}

function weekDayName(dateStr) {
  const d = new Date(`${dateStr}T12:00:00+09:00`);
  return ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][
    d.getUTCDay()
  ];
}

section('必須ファイル');
const requiredFiles = [
  'index.html',
  'app.js',
  'styles.css',
  'data.js',
  'data/universities.json',
  'data/universities.js',
  'data/university-kana.json',
  'data/station-index.json',
  'docs/data-sources.md',
  'docs/data-sources.html',
  'scripts/station-times.mjs',
  'scripts/regions.mjs',
  'scripts/validate.mjs',
];
for (const rel of requiredFiles) {
  check(`${rel} exists`, () => {
    assert.ok(fs.statSync(abs(rel)).size > 0, 'empty or missing');
    return '';
  });
}

section('大学カタログ・読み仮名');
const catalog = readJson('data/universities.json');
let catalogUniversities = [];
check('universities.json structure', () => {
  assert.ok(Array.isArray(catalog.universities), 'universities not array');
  catalogUniversities = catalog.universities;
  assert.equal(catalog.stats?.universities, catalogUniversities.length);
  const countCampuses = catalogUniversities.reduce(
    (n, u) => n + (Array.isArray(u.campuses) ? u.campuses.length : 0),
    0,
  );
  assert.equal(catalog.stats?.campuses, countCampuses);
  return `${catalogUniversities.length} universities / ${countCampuses} campuses`;
});
check('universities.js matches universities.json', () => {
  const parsed = parsePreload(readText('data/universities.js'), 'window.UNIVERSITIES_DATA =');
  assert.deepStrictEqual(parsed, catalog);
  return '';
});
check('university names unique', () => {
  const seen = new Set();
  const duplicates = [];
  for (const u of catalogUniversities) {
    const name = String(u.name ?? '').trim();
    assert.ok(name, 'empty university name');
    if (seen.has(name)) duplicates.push(name);
    seen.add(name);
  }
  assert.equal(duplicates.length, 0, `duplicates: ${duplicates.slice(0, 5).join(', ')}`);
  return `${seen.size} names`;
});
check('name_kana present and valid for all universities', () => {
  const missing = [];
  const invalid = [];
  for (const u of catalogUniversities) {
    const kana = String(u.name_kana ?? '').trim();
    if (!kana) missing.push(u.name);
    else if (!checkKana(kana)) invalid.push(`${u.name}=${kana}`);
  }
  assert.equal(missing.length, 0, `missing: ${missing.slice(0, 5).join(', ')}`);
  assert.equal(invalid.length, 0, `invalid: ${invalid.slice(0, 5).join(', ')}`);
  return `${catalogUniversities.length} readings`;
});
check('campuses valid and main campus assigned', () => {
  for (const u of catalogUniversities) {
    assert.ok(Array.isArray(u.campuses) && u.campuses.length > 0, `no campuses: ${u.name}`);
    assert.ok(
      u.campuses.some((c) => c.isMain === true),
      `no main campus: ${u.name}`,
    );
    for (const c of u.campuses) {
      assert.ok(Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)), `bad coords: ${u.name}/${c.name}`);
      assert.ok(Number(c.lat) >= 20 && Number(c.lat) <= 46, `lat out of range: ${u.name}/${c.name}`);
      assert.ok(Number(c.lng) >= 122 && Number(c.lng) <= 154, `lng out of range: ${u.name}/${c.name}`);
    }
  }
  return '';
});
check('university-kana.json matches catalog', () => {
  const kana = readJson('data/university-kana.json');
  const readings = kana.readings ?? kana;
  const names = new Set(catalogUniversities.map((u) => u.name));
  const keys = Object.keys(readings);
  const missing = catalogUniversities.filter((u) => !(u.name in readings)).map((u) => u.name);
  const extra = keys.filter((k) => !names.has(k));
  const mismatch = catalogUniversities
    .filter((u) => readings[u.name] && readings[u.name] !== u.name_kana)
    .map((u) => u.name);
  assert.equal(missing.length, 0, `missing keys: ${missing.slice(0, 5).join(', ')}`);
  assert.equal(extra.length, 0, `extra keys: ${extra.slice(0, 5).join(', ')}`);
  assert.equal(mismatch.length, 0, `mismatch: ${mismatch.slice(0, 5).join(', ')}`);
  const invalid = keys.filter((k) => !checkKana(readings[k]));
  assert.equal(invalid.length, 0, `invalid kana: ${invalid.slice(0, 5).join(', ')}`);
  assert.equal(keys.length, catalogUniversities.length);
  return `${keys.length} readings`;
});
check('university-name-overrides.json schema and application', () => {
  const data = readJson('data/university-name-overrides.json');
  assert.ok(Array.isArray(data.renames), 'renames not array');
  const names = new Set(catalogUniversities.map((u) => u.name));
  for (const rename of data.renames) {
    assert.ok(rename.from && rename.to, 'missing from/to');
    assert.ok(rename.sourceLabel && rename.sourceUrl && rename.reason, `incomplete source: ${rename.from}`);
    assert.ok(rename.checkedAt, `missing checkedAt: ${rename.from}`);
    assert.ok(!names.has(rename.from), `old name still exists: ${rename.from}`);
    assert.ok(names.has(rename.to), `target name missing: ${rename.to}`);
  }
  for (const skip of data.skipped ?? []) {
    assert.ok(skip.name && skip.reason, 'skipped entry missing name/reason');
  }
  return `${data.renames.length} renames, ${(data.skipped ?? []).length} skipped`;
});

section('エントリ定義・生成データ');
const stationTimes = await import(`${pathToFileURL(abs('scripts/station-times.mjs')).href}?t=${Date.now()}`);
const regionConfig = await import(`${pathToFileURL(abs('scripts/regions.mjs')).href}?t=${Date.now()}`);
const definitions = stationTimes.UNIVERSITIES;
let appData;
check('station-times definitions valid', () => {
  assert.ok(Array.isArray(definitions) && definitions.length > 0, 'UNIVERSITIES empty');
  const ids = new Set();
  const catalogNames = new Set(catalogUniversities.map((u) => u.name));
  for (const entry of definitions) {
    assert.ok(entry.id && !ids.has(entry.id), `duplicate/invalid id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.name && catalogNames.has(entry.name), `name not in catalog: ${entry.name}`);
    assert.ok(entry.campus, `missing campus: ${entry.id}`);
    assert.ok(Number.isFinite(Number(entry.lat)) && Number.isFinite(Number(entry.lng)), `bad coords: ${entry.id}`);
    const start = parseDateMinutes(entry.firstPeriod?.start);
    const end = parseDateMinutes(entry.firstPeriod?.end);
    assert.ok(start !== null, `bad start: ${entry.id}`);
    assert.ok(end !== null && end > start, `bad end: ${entry.id}`);
    assert.ok(entry.firstPeriod?.sourceLabel && entry.firstPeriod?.sourceUrl, `missing source: ${entry.id}`);
  }
  return `${definitions.length} entries`;
});
check('station-times regions configured', () => {
  const used = [...new Set(definitions.map((entry) => entry.region || regionConfig.DEFAULT_REGION))];
  for (const id of used) {
    assert.ok(regionConfig.REGIONS[id], `unknown region in station-times: ${id}`);
  }
  for (const [id, cfg] of Object.entries(regionConfig.REGIONS)) {
    assert.equal(cfg.id, id, `region id mismatch: ${id}`);
    assert.ok(cfg.label, `missing label: ${id}`);
    assert.ok(['active', 'planned'].includes(cfg.status), `bad status: ${id}`);
    assert.ok(
      Array.isArray(cfg.prefectures) && cfg.prefectures.length > 0,
      `missing prefectures: ${id}`,
    );
    assert.ok(Array.isArray(cfg.gtfsZips) && cfg.gtfsZips.length > 0, `missing gtfsZips: ${id}`);
    assert.ok(cfg.otpDir, `missing otpDir: ${id}`);
    assert.ok(Number.isFinite(cfg.port), `bad port: ${id}`);
    assert.ok(cfg.heap, `missing heap: ${id}`);
  }
  return `${used.length} used / ${Object.keys(regionConfig.REGIONS).length} configured`;
});
check('data.js entries match definitions', () => {
  appData = parsePreload(readText('data.js'), 'window.APP_DATA =');
  assert.ok(Array.isArray(appData.universities), 'universities missing');
  assert.equal(appData.universities.length, definitions.length);
  const defById = new Map(definitions.map((e) => [e.id, e]));
  const appIds = new Set();
  for (const entry of appData.universities) {
    assert.ok(!appIds.has(entry.id), `duplicate data.js id: ${entry.id}`);
    appIds.add(entry.id);
    const def = defById.get(entry.id);
    assert.ok(def, `entry missing in station-times: ${entry.id}`);
    assert.equal(entry.name, def.name, `name mismatch: ${entry.id}`);
    assert.equal(entry.campus, def.campus, `campus mismatch: ${entry.id}`);
  }
  for (const id of defById.keys()) assert.ok(appIds.has(id), `definition missing in data.js: ${id}`);
  return `${appData.universities.length} entries`;
});
const timePolicyViolations = [];
let timePolicyChecked = 0;
check('route/station files exist and match stationCount', () => {
  const routeFiles = new Set();
  const stationFiles = new Set();
  for (const entry of appData.universities) {
    assert.ok(entry.routeFile && entry.stationFile, `missing file path: ${entry.id}`);
    const routePath = abs(entry.routeFile);
    const stationPath = abs(entry.stationFile);
    assert.ok(fs.existsSync(routePath), `route file missing: ${entry.routeFile}`);
    assert.ok(fs.existsSync(stationPath), `station file missing: ${entry.stationFile}`);
    routeFiles.add(entry.routeFile);
    stationFiles.add(entry.stationFile);
    const route = JSON.parse(fs.readFileSync(routePath, 'utf8'));
    const station = JSON.parse(fs.readFileSync(stationPath, 'utf8'));
    assert.equal(route.universityId, entry.id, `route universityId mismatch: ${entry.id}`);
    assert.equal(station.universityId, entry.id, `station universityId mismatch: ${entry.id}`);
    assert.ok(Array.isArray(station.stations), `stations array missing: ${entry.id}`);
    assert.equal(station.stations.length, entry.stationCount, `stationCount mismatch: ${entry.id}`);
    assert.ok(route.stations && typeof route.stations === 'object', `route stations missing: ${entry.id}`);
    assert.ok(route.geometries && typeof route.geometries === 'object', `route geometries missing: ${entry.id}`);
    for (const s of station.stations) {
      assert.ok(s.name && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)), `bad station: ${entry.id}`);
      assert.ok(parseDateMinutes(s.departure) !== null, `bad departure: ${entry.id}/${s.name}`);
      assert.ok(Number.isFinite(Number(s.minutes)), `bad minutes: ${entry.id}/${s.name}`);
      if (!s.nearest) {
        timePolicyChecked++;
        if (departsBeforeDayStart(s.departure)) {
          timePolicyViolations.push(`before-04:00 ${entry.id}/${s.name} ${s.departure}`);
        }
        const key =
          s.routeKey ||
          `${s.name}@${Number(s.lat).toFixed(3)},${Number(s.lng).toFixed(3)}`;
        const routeEntry = route.stations[key];
        if (
          routeEntry &&
          Array.isArray(routeEntry.legs) &&
          routeEntry.legs.length > 0 &&
          journeySpansMultipleDays(s.departure, routeEntry.legs)
        ) {
          timePolicyViolations.push(`day-crossing ${entry.id}/${s.name} ${s.departure}`);
        }
      }
    }
  }
  const actualRoutes = new Set(listFiles('data/routes', '.json'));
  const actualStations = new Set(listFiles('data/stations', '.json'));
  const orphanRoutes = [...actualRoutes].filter((f) => !routeFiles.has(f));
  const orphanStations = [...actualStations].filter((f) => !stationFiles.has(f));
  assert.equal(orphanRoutes.length, 0, `orphan route files: ${orphanRoutes.slice(0, 5).join(', ')}`);
  assert.equal(orphanStations.length, 0, `orphan station files: ${orphanStations.slice(0, 5).join(', ')}`);
  return `${routeFiles.size} route files / ${stationFiles.size} station files`;
});
check('displayed stations exclude day-crossing and before-04:00 departures', () => {
  assert.equal(
    timePolicyViolations.length,
    0,
    `violations: ${timePolicyViolations.slice(0, 5).join('; ')}`,
  );
  return `${timePolicyChecked} stations checked`;
});
check('station-index.json consistent', () => {
  const index = readJson('data/station-index.json');
  const ids = appData.universities.map((e) => e.id);
  assert.ok(Array.isArray(index.universityIds) && Array.isArray(index.stations));
  assert.equal(index.universityIds.length, ids.length, 'universityIds count mismatch');
  assert.equal(new Set(index.universityIds).size, index.universityIds.length, 'duplicate universityIds');
  const idSet = new Set(ids);
  const missing = ids.filter((id) => !index.universityIds.includes(id));
  const extra = index.universityIds.filter((id) => !idSet.has(id));
  assert.equal(missing.length, 0, `missing universityIds: ${missing.slice(0, 5).join(', ')}`);
  assert.equal(extra.length, 0, `extra universityIds: ${extra.slice(0, 5).join(', ')}`);
  let reachCount = 0;
  for (const station of index.stations) {
    assert.ok(Array.isArray(station) && station.length >= 4, 'bad station tuple');
    assert.ok(station[0] && Number.isFinite(Number(station[1])) && Number.isFinite(Number(station[2])), `bad station: ${station[0]}`);
    assert.ok(Array.isArray(station[3]), `reach list missing: ${station[0]}`);
    for (const reach of station[3]) {
      assert.ok(Array.isArray(reach) && reach.length >= 4, `bad reach tuple: ${station[0]}`);
      assert.ok(
        Number.isInteger(reach[0]) && reach[0] >= 0 && reach[0] < index.universityIds.length,
        `bad university index: ${station[0]}`,
      );
      assert.ok(Number.isFinite(Number(reach[1])), `bad reach minutes: ${station[0]}`);
      reachCount++;
    }
  }
  return `${index.stations.length} stations / ${reachCount} reach entries / ${index.universityIds.length} universities`;
});
check('reachability/routes intermediate JSON valid', () => {
  if (
    !fs.existsSync(abs('scripts/reachability.json')) ||
    !fs.existsSync(abs('scripts/routes.json'))
  ) {
    skipped++;
    return 'SKIP (intermediate JSON not present)';
  }
  const reach = readJson('scripts/reachability.json');
  const routes = readJson('scripts/routes.json');
  assert.ok(Array.isArray(reach.universities) && reach.universities.length === appData.universities.length);
  assert.ok(Array.isArray(routes.universities) && routes.universities.length === appData.universities.length);
  if (
    fs.existsSync(abs('scripts/cross-reachability.json')) ||
    fs.existsSync(abs('scripts/cross-routes.json'))
  ) {
    assert.ok(fs.existsSync(abs('scripts/cross-reachability.json')), 'cross-routes without cross-reachability');
    assert.ok(fs.existsSync(abs('scripts/cross-routes.json')), 'cross-reachability without cross-routes');
    const crossReach = readJson('scripts/cross-reachability.json');
    const crossRoutes = readJson('scripts/cross-routes.json');
    assert.ok(
      Array.isArray(crossReach.universities) &&
        crossReach.universities.length === appData.universities.length,
      `cross reachability count mismatch: ${crossReach.universities?.length}`,
    );
    assert.ok(
      Array.isArray(crossRoutes.universities) &&
        crossRoutes.universities.length === appData.universities.length,
      `cross routes count mismatch: ${crossRoutes.universities?.length}`,
    );
  }
  return '';
});

section('ドキュメント・画面');
check('docs/data-sources.html synchronized with markdown', () => {
  execFileSync(process.execPath, [abs('scripts/build-docs.mjs'), '--check'], {cwd: ROOT, encoding: 'utf8'});
  return '';
});
check('index.html script versions consistent', () => {
  const html = readText('index.html');
  const localScripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((src) => !/^https?:\/\//.test(src));
  for (const required of ['data.js', 'data/universities.js', 'app.js']) {
    assert.ok(localScripts.some((src) => src.split('?')[0] === required), `missing script: ${required}`);
  }
  const versions = new Set();
  for (const src of localScripts) {
    const [file, query] = src.split('?');
    assert.ok(fs.existsSync(abs(file)), `script file missing: ${file}`);
    const v = new URLSearchParams(query || '').get('v');
    if (v) versions.add(v);
    assert.ok(v, `missing cache-busting v= on ${file}`);
  }
  assert.equal(versions.size, 1, `mixed script versions: ${[...versions].join(', ')}`);
  return [...versions][0];
});

section('GTFS（存在する場合）');
if (fs.existsSync(abs('transit/gtfs/nagoya_all')) || fs.existsSync(abs('transit/gtfs/meitetsu'))) {
  check('unified Nagoya GTFS structure', () => {
    const dir = abs('transit/gtfs/nagoya_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDatesPath = path.join(dir, 'calendar_dates.txt');
    const calendarDates = fs.existsSync(calendarDatesPath)
      ? parseCsv(fs.readFileSync(calendarDatesPath, 'utf8'))
      : [];
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(
          Number(st.stop_sequence) > prev.seq,
          `non-increasing stop_sequence in ${st.trip_id}`,
        );
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/nagoya_all.rail-stops.json');
    if (fs.existsSync(railPath)) {
      const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
      assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
      const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
      assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    }
    return `${stops.length} stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });
  check('unified Kansai GTFS structure', () => {
    const dir = abs('transit/gtfs/kansai_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDates = parseCsv(fs.readFileSync(path.join(dir, 'calendar_dates.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      assert.ok(lat >= 20 && lat <= 46, `bad stop latitude: ${s.stop_id}`);
      assert.ok(lon >= 122 && lon <= 154, `bad stop longitude: ${s.stop_id}`);
    }
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(Number(st.stop_sequence) > prev.seq, `non-increasing stop_sequence in ${st.trip_id}`);
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/kansai_all.rail-stops.json');
    const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
    assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
    const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
    assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    return `${stops.length} stops / ${rail.railStopIds.length} rail stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });
  check('unified Chubu GTFS structure', () => {
    const dir = abs('transit/gtfs/chubu_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDates = parseCsv(fs.readFileSync(path.join(dir, 'calendar_dates.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      assert.ok(lat >= 20 && lat <= 46, `bad stop latitude: ${s.stop_id}`);
      assert.ok(lon >= 122 && lon <= 154, `bad stop longitude: ${s.stop_id}`);
    }
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(Number(st.stop_sequence) > prev.seq, `non-increasing stop_sequence in ${st.trip_id}`);
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/chubu_all.rail-stops.json');
    const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
    assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
    const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
    assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    return `${stops.length} stops / ${rail.railStopIds.length} rail stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });
  check('unified Kyushu GTFS structure', () => {
    const dir = abs('transit/gtfs/kyushu_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDates = parseCsv(fs.readFileSync(path.join(dir, 'calendar_dates.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      assert.ok(lat >= 20 && lat <= 46, `bad stop latitude: ${s.stop_id}`);
      assert.ok(lon >= 122 && lon <= 154, `bad stop longitude: ${s.stop_id}`);
    }
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(Number(st.stop_sequence) > prev.seq, `non-increasing stop_sequence in ${st.trip_id}`);
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/kyushu_all.rail-stops.json');
    const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
    assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
    const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
    assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    return `${stops.length} stops / ${rail.railStopIds.length} rail stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });

  check('unified Tohoku GTFS structure', () => {
    const dir = abs('transit/gtfs/tohoku_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDates = parseCsv(fs.readFileSync(path.join(dir, 'calendar_dates.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      assert.ok(lat >= 20 && lat <= 46, `bad stop latitude: ${s.stop_id}`);
      assert.ok(lon >= 122 && lon <= 154, `bad stop longitude: ${s.stop_id}`);
    }
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(Number(st.stop_sequence) > prev.seq, `non-increasing stop_sequence in ${st.trip_id}`);
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/tohoku_all.rail-stops.json');
    const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
    assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
    const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
    assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    return `${stops.length} stops / ${rail.railStopIds.length} rail stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });

  check('unified Shikoku GTFS structure', () => {
    const dir = abs('transit/gtfs/shikoku_all');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const calendars = parseCsv(fs.readFileSync(path.join(dir, 'calendar.txt'), 'utf8'));
    const calendarDates = parseCsv(fs.readFileSync(path.join(dir, 'calendar_dates.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const serviceIds = new Set([
      ...calendars.map((c) => c.service_id),
      ...calendarDates.map((c) => c.service_id),
    ]);
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      assert.ok(lat >= 20 && lat <= 46, `bad stop latitude: ${s.stop_id}`);
      assert.ok(lon >= 122 && lon <= 154, `bad stop longitude: ${s.stop_id}`);
    }
    for (const cd of calendarDates) {
      assert.ok(/^\d{8}$/.test(cd.date), `bad calendar_dates date: ${cd.date}`);
      assert.ok(['1', '2'].includes(cd.exception_type), `bad exception_type: ${cd.exception_type}`);
    }
    const tripIds = new Set(trips.map((t) => t.trip_id));
    assert.equal(stopIds.size, stops.length, 'duplicate stop_id');
    assert.equal(tripIds.size, trips.length, 'duplicate trip_id');
    for (const t of trips) {
      assert.ok(routeIds.has(t.route_id), `missing route ${t.route_id} for trip ${t.trip_id}`);
      assert.ok(serviceIds.has(t.service_id), `missing service ${t.service_id} for trip ${t.trip_id}`);
    }
    const lastByTrip = new Map();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = lastByTrip.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(Number(st.stop_sequence) > prev.seq, `non-increasing stop_sequence in ${st.trip_id}`);
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      lastByTrip.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    const railPath = abs('transit/gtfs/shikoku_all.rail-stops.json');
    const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
    assert.ok(Array.isArray(rail.railStopIds) && rail.railStopIds.length > 0, 'railStopIds missing');
    const bad = rail.railStopIds.filter((id) => !stopIds.has(id));
    assert.equal(bad.length, 0, `rail stop missing from stops: ${bad.slice(0, 3).join(', ')}`);
    return `${stops.length} stops / ${rail.railStopIds.length} rail stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });
  check('Meitetsu GTFS integrity', () => {
    const dir = abs('transit/gtfs/meitetsu');
    if (!fs.existsSync(dir)) {
      skipped++;
      return 'SKIP (not built)';
    }
    for (const file of ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'feed_info.txt', 'ATTRIBUTION.txt']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }
    const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
    const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
    const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
    const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
    const stopIds = new Set(stops.map((s) => s.stop_id));
    const routeIds = new Set(routes.map((r) => r.route_id));
    const tripIds = new Set(trips.map((t) => t.trip_id));
    for (const t of trips) assert.ok(routeIds.has(t.route_id), `missing route for ${t.trip_id}`);
    const state = new Map();
    const seen = new Set();
    for (const st of stopTimes) {
      assert.ok(tripIds.has(st.trip_id), `missing trip ${st.trip_id}`);
      assert.ok(stopIds.has(st.stop_id), `missing stop ${st.stop_id}`);
      const arr = parseTime(st.arrival_time);
      const dep = parseTime(st.departure_time);
      assert.ok(arr !== null && dep !== null && dep >= arr, `bad time ${st.arrival_time}/${st.departure_time}`);
      const prev = state.get(st.trip_id);
      if (prev) {
        assert.ok(arr >= prev.dep, `non-monotonic stop_times in ${st.trip_id}`);
        assert.ok(
          Number(st.stop_sequence) > prev.seq,
          `non-increasing stop_sequence in ${st.trip_id}`,
        );
      } else {
        assert.ok(Number(st.stop_sequence) >= 1, `trip must start at valid sequence: ${st.trip_id}`);
      }
      const key = `${st.trip_id}|${st.stop_id}`;
      assert.ok(!seen.has(key), `duplicate stop in trip ${st.trip_id}`);
      seen.add(key);
      state.set(st.trip_id, {dep, seq: Number(st.stop_sequence)});
    }
    return `${stops.length} stops / ${routes.length} routes / ${trips.length} trips / ${stopTimes.length} stop_times`;
  });
  check('rail stop coordinate sanity', () => {
    const gtfsRoot = abs('transit/gtfs');
    if (!fs.existsSync(gtfsRoot)) {
      skipped++;
      return 'SKIP (not built)';
    }
    const feeds = fs
      .readdirSync(gtfsRoot, {withFileTypes: true})
      .filter((e) => e.isDirectory() && !e.name.includes('_all'))
      .map((e) => e.name)
      .filter((name) =>
        ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'].every((f) =>
          fs.existsSync(path.join(gtfsRoot, name, f)),
        ),
      );
    const violations = [];
    const seen = new Set();
    const checked = [];
    const FEED_COORD_MAX_KM = {kintetsu: 120, chubu_tokai_kanto_rail: 100, jrwest_kansai: 80};
    for (const name of feeds) {
      const dir = path.join(gtfsRoot, name);
      const routes = parseCsv(fs.readFileSync(path.join(dir, 'routes.txt'), 'utf8'));
      const railRoutes = new Set(
        routes
          .filter((r) => ['0', '1', '2'].includes(String(r.route_type)))
          .map((r) => r.route_id),
      );
      if (railRoutes.size === 0) continue;
      const stops = parseCsv(fs.readFileSync(path.join(dir, 'stops.txt'), 'utf8'));
      const trips = parseCsv(fs.readFileSync(path.join(dir, 'trips.txt'), 'utf8'));
      const stopTimes = parseCsv(fs.readFileSync(path.join(dir, 'stop_times.txt'), 'utf8'));
      const coords = new Map();
      const names = new Map();
      for (const s of stops) {
        const lat = Number(s.stop_lat);
        const lon = Number(s.stop_lon);
        names.set(s.stop_id, s.stop_name);
        if (!(lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154)) {
          const key = `${name}|range|${s.stop_id}`;
          if (!seen.has(key)) {
            seen.add(key);
            violations.push(`${name}: out-of-range ${s.stop_id} ${s.stop_name} (${lat},${lon})`);
          }
          continue;
        }
        coords.set(s.stop_id, {lat, lon});
      }
      const railTripIds = new Set(
        trips.filter((t) => railRoutes.has(t.route_id)).map((t) => t.trip_id),
      );
      const byTrip = new Map();
      for (const st of stopTimes) {
        if (!railTripIds.has(st.trip_id)) continue;
        let arr = byTrip.get(st.trip_id);
        if (!arr) {
          arr = [];
          byTrip.set(st.trip_id, arr);
        }
        arr.push({seq: Number(st.stop_sequence), stopId: st.stop_id});
      }
      const maxKm = FEED_COORD_MAX_KM[name] ?? 50;
      for (const [tripId, arr] of byTrip) {
        arr.sort((a, b) => a.seq - b.seq);
        for (const o of findOutlierSteps(arr.map((x) => x.stopId), coords, maxKm)) {
          const key = `${name}|${o.from}|${o.to}`;
          if (seen.has(key)) continue;
          seen.add(key);
          violations.push(
            `${name}: ${tripId} ${names.get(o.from) || o.from}->${names.get(o.to) || o.to} ${o.km}km`,
          );
        }
      }
      checked.push(name);
    }
    assert.equal(
      violations.length,
      0,
      `coordinate outliers: ${violations.slice(0, 5).join(' | ')}${
        violations.length > 5 ? ` (+${violations.length - 5} more)` : ''
      }`,
    );
    return `${checked.length} rail feeds checked (threshold 50km; ${Object.entries(FEED_COORD_MAX_KM).map(([k, v]) => `${k} ${v}km`).join(', ')})`;
  });
} else {
  skipped++;
  console.log('SKIP transit/gtfs not present');
}

console.log(`\n${passed} checks passed, ${errors.length} failed, ${skipped} skipped`);
if (errors.length > 0) {
  console.error('\nValidation failed:');
  for (const error of errors.slice(0, 30)) console.error(` - ${error}`);
  if (errors.length > 30) console.error(` ... and ${errors.length - 30} more`);
  process.exitCode = 1;
} else {
  console.log('Validation OK');
}
