import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {once} from 'node:events';
import {spawn, execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS = path.join(ROOT, 'transit', 'gtfs');
const OUT_DIR = path.join(GTFS, 'japan_all');
const ZIP_PATH = path.join(GTFS, 'japan_all.zip');
const RAIL_STOPS_PATH = path.join(GTFS, 'japan_all.rail-stops.json');
const REPORT_PATH = path.join(__dirname, 'qa-reports', 'expansion', 'japan-gtfs-build.json');

const SOURCES = [
  {
    id: 'kanto',
    type: 'zip',
    zip: path.join(GTFS, 'tokyo_rail.zip'),
    railStopsFile: null,
    label: 'TokyoGTFS 鉄道GTFS（tokyo_rail.zip）',
  },
  {
    id: 'kansai',
    type: 'dir',
    dir: path.join(GTFS, 'kansai_all'),
    railStopsFile: path.join(GTFS, 'kansai_all.rail-stops.json'),
    label: '関西圏統合GTFS（kansai_all）',
  },
  {
    id: 'chubu',
    type: 'dir',
    dir: path.join(GTFS, 'chubu_all'),
    railStopsFile: path.join(GTFS, 'chubu_all.rail-stops.json'),
    label: '中部・東海圏統合GTFS（chubu_all）',
  },
  {
    id: 'kyushu',
    type: 'dir',
    dir: path.join(GTFS, 'kyushu_all'),
    railStopsFile: path.join(GTFS, 'kyushu_all.rail-stops.json'),
    label: '九州・沖縄圏統合GTFS（kyushu_all）',
  },
  {
    id: 'tohoku',
    type: 'dir',
    dir: path.join(GTFS, 'tohoku_all'),
    railStopsFile: path.join(GTFS, 'tohoku_all.rail-stops.json'),
    label: '東北圏統合GTFS（tohoku_all）',
  },
  {
    id: 'shikoku',
    type: 'dir',
    dir: path.join(GTFS, 'shikoku_all'),
    railStopsFile: path.join(GTFS, 'shikoku_all.rail-stops.json'),
    label: '四国圏統合GTFS（shikoku_all）',
  },
];

const SKIP_PREFIXES = {
  chubu: ['kintetsu__'],
};

const HEADERS = {
  agency: ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'],
  stops: ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
  routes: ['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type'],
  trips: ['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign'],
  stop_times: ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
  calendar: ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
  calendar_dates: ['service_id', 'date', 'exception_type'],
  feed_info: ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
};

const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').trim();
const pfx = (region, id) => `${region}__${id}`;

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

function csvCell(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function distKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

function tableStream(source, table) {
  if (source.type === 'zip') {
    const child = spawn('unzip', ['-p', source.zip, `${table}.txt`], {stdio: ['ignore', 'pipe', 'ignore']});
    return child.stdout;
  }
  const file = path.join(source.dir, `${table}.txt`);
  if (!fs.existsSync(file)) return null;
  return fs.createReadStream(file, 'utf8');
}

async function* readRows(source, table) {
  const stream = tableStream(source, table);
  if (!stream) return;
  const rl = readline.createInterface({input: stream, crlfDelay: Infinity});
  let header = null;
  for await (const line of rl) {
    if (!line.trim()) continue;
    if (!header) {
      header = parseCsvLine(line.replace(/^\uFEFF/, ''));
      continue;
    }
    const vals = parseCsvLine(line);
    const row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = vals[i] ?? '';
    yield row;
  }
}

function skippedByPrefix(region, values) {
  const prefixes = SKIP_PREFIXES[region] ?? [];
  return values.some((v) => prefixes.some((p) => String(v ?? '').startsWith(p)));
}

async function writeRow(stream, row) {
  if (!stream.write(`${row.map(csvCell).join(',')}\n`)) {
    await once(stream, 'drain');
  }
}

async function main() {
  for (const s of SOURCES) {
    if (s.type === 'zip') {
      if (!fs.existsSync(s.zip)) throw new Error(`Missing source zip: ${s.zip}`);
    } else if (!fs.existsSync(path.join(s.dir, 'stops.txt'))) {
      throw new Error(`Missing source GTFS dir: ${s.dir}`);
    }
  }
  fs.rmSync(OUT_DIR, {recursive: true, force: true});
  fs.mkdirSync(OUT_DIR, {recursive: true});

  // Stops: collect all source stops and cluster same-name stops within 500m across regions.
  const sourceStops = [];
  const stopSourceRows = {};
  let invalidStops = 0;
  for (const s of SOURCES) {
    let count = 0;
    for await (const row of readRows(s, 'stops')) {
      count++;
      const id = String(row.stop_id ?? '').trim();
      if (!id) {
        invalidStops++;
        continue;
      }
      let lat = Number(row.stop_lat);
      let lon = Number(row.stop_lon);
      if (lat > 90 && lon <= 90) [lat, lon] = [lon, lat];
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154)) {
        invalidStops++;
        continue;
      }
      const name = String(row.stop_name ?? '').trim();
      if (!name) {
        invalidStops++;
        continue;
      }
      sourceStops.push({key: pfx(s.id, id), region: s.id, sourceId: id, name, lat, lon});
    }
    stopSourceRows[s.id] = count;
  }

  const clusters = [];
  const clustersByKey = new Map();
  for (const st of sourceStops) {
    const key = norm(st.name);
    const list = clustersByKey.get(key) ?? [];
    let cluster = list.find((c) => distKm(c, st) <= 0.5);
    if (!cluster) {
      cluster = {key, name: st.name, lat: st.lat, lon: st.lon, sumLat: 0, sumLon: 0, count: 0, ids: [], regions: new Set()};
      clusters.push(cluster);
      list.push(cluster);
      clustersByKey.set(key, list);
    }
    cluster.ids.push(st.key);
    cluster.regions.add(st.region);
    cluster.count++;
    cluster.sumLat += st.lat;
    cluster.sumLon += st.lon;
  }
  clusters.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.sumLat - b.sumLat || a.sumLon - b.sumLon);
  const stopMap = new Map();
  clusters.forEach((c, i) => {
    c.canonicalId = `JP_S${String(i + 1).padStart(6, '0')}`;
    c.lat = c.sumLat / c.count;
    c.lon = c.sumLon / c.count;
    for (const id of c.ids) stopMap.set(id, c.canonicalId);
  });

  const stopsStream = fs.createWriteStream(path.join(OUT_DIR, 'stops.txt'), 'utf8');
  await writeRow(stopsStream, HEADERS.stops);
  for (const c of clusters) {
    await writeRow(stopsStream, [c.canonicalId, c.name, Number(c.lat.toFixed(6)), Number(c.lon.toFixed(6))]);
  }
  stopsStream.end();

  // Rail stop IDs in global canonical space.
  const railStops = new Set();
  let missingRailStops = 0;
  const railByRegion = {};
  for (const s of SOURCES) {
    const before = railStops.size;
    if (!s.railStopsFile) {
      for (const st of sourceStops) {
        if (st.region !== s.id) continue;
        const mapped = stopMap.get(st.key);
        if (mapped) railStops.add(mapped);
      }
    } else if (fs.existsSync(s.railStopsFile)) {
      const sidecar = JSON.parse(fs.readFileSync(s.railStopsFile, 'utf8'));
      for (const id of sidecar.railStopIds ?? []) {
        const mapped = stopMap.get(pfx(s.id, id));
        if (mapped) railStops.add(mapped);
        else missingRailStops++;
      }
    }
    railByRegion[s.id] = railStops.size - before;
  }
  fs.writeFileSync(
    RAIL_STOPS_PATH,
    JSON.stringify(
      {generatedAt: new Date().toISOString(), totalStops: clusters.length, railStopIds: [...railStops].sort()},
      null,
      2,
    ) + '\n',
  );
  const stopMapEntries = [...stopMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  fs.writeFileSync(
    path.join(GTFS, 'japan_all.stop-map.json'),
    JSON.stringify({generatedAt: new Date().toISOString(), stops: Object.fromEntries(stopMapEntries)}) + '\n',
  );

  // Stream other tables.
  const tableNames = ['agency', 'routes', 'trips', 'calendar', 'calendar_dates', 'stop_times'];
  const streams = {};
  for (const t of tableNames) {
    streams[t] = fs.createWriteStream(path.join(OUT_DIR, `${t}.txt`), 'utf8');
    await writeRow(streams[t], HEADERS[t]);
  }
  const outputCounts = Object.fromEntries(tableNames.map((t) => [t, 0]));
  const regionReport = {};
  let missingStopReferences = 0;

  for (const s of SOURCES) {
    const rr = {tables: {}, skipped: {}};
    for (const t of tableNames) {
      let sourceRows = 0;
      let skipped = 0;
      let written = 0;
      for await (const row of readRows(s, t)) {
        sourceRows++;
        if (t === 'agency' && skippedByPrefix(s.id, [row.agency_id])) {
          skipped++;
          continue;
        }
        if (t === 'routes' && skippedByPrefix(s.id, [row.route_id])) {
          skipped++;
          continue;
        }
        if (t === 'trips' && skippedByPrefix(s.id, [row.trip_id, row.route_id])) {
          skipped++;
          continue;
        }
        if ((t === 'calendar' || t === 'calendar_dates') && skippedByPrefix(s.id, [row.service_id])) {
          skipped++;
          continue;
        }
        if (t === 'stop_times' && skippedByPrefix(s.id, [row.trip_id])) {
          skipped++;
          continue;
        }
        let outRow;
        if (t === 'agency') {
          outRow = [pfx(s.id, row.agency_id), row.agency_name, row.agency_url, row.agency_timezone ?? 'Asia/Tokyo', row.agency_lang ?? 'ja'];
        } else if (t === 'routes') {
          outRow = [pfx(s.id, row.route_id), pfx(s.id, row.agency_id), row.route_short_name, row.route_long_name, row.route_type];
        } else if (t === 'trips') {
          outRow = [pfx(s.id, row.route_id), pfx(s.id, row.service_id), pfx(s.id, row.trip_id), row.direction_id, row.trip_headsign];
        } else if (t === 'calendar') {
          outRow = [pfx(s.id, row.service_id), row.monday, row.tuesday, row.wednesday, row.thursday, row.friday, row.saturday, row.sunday, row.start_date, row.end_date];
        } else if (t === 'calendar_dates') {
          outRow = [pfx(s.id, row.service_id), row.date, row.exception_type];
        } else {
          const stopId = stopMap.get(pfx(s.id, row.stop_id));
          if (!stopId) {
            missingStopReferences++;
            skipped++;
            continue;
          }
          outRow = [pfx(s.id, row.trip_id), row.arrival_time, row.departure_time, stopId, row.stop_sequence];
        }
        await writeRow(streams[t], outRow);
        written++;
        outputCounts[t]++;
      }
      rr.tables[t] = {source: sourceRows, skipped, written};
    }
    regionReport[s.id] = rr;
  }
  for (const t of tableNames) {
    streams[t].end();
  }
  await Promise.all(tableNames.map((t) => once(streams[t], 'close')));

  // Global feed_info / attribution.
  fs.writeFileSync(
    path.join(OUT_DIR, 'feed_info.txt'),
    `${HEADERS.feed_info.map(csvCell).join(',')}\n` +
      `1限リーチマップ,https://localhost/,ja,20260101,20271231,全国統合GTFS（関東・関西・中部・九州・東北・四国）\n`,
    'utf8',
  );
  const attrParts = ['全国統合GTFS（関東圏・関西圏・中部・東海圏・九州・沖縄圏・東北圏・四国圏）', ''];
  for (const s of SOURCES) {
    attrParts.push(`■ ${s.label}`);
    if (s.id === 'kanto') {
      attrParts.push('TokyoGTFS: GPL-3.0-or-later / mini-tokyo-3d: MIT');
    } else {
      const p = path.join(s.dir, 'ATTRIBUTION.txt');
      if (fs.existsSync(p)) attrParts.push(fs.readFileSync(p, 'utf8').trim());
    }
    attrParts.push('');
  }
  attrParts.push('■ 全国統合・重複方針');
  attrParts.push('nagoya_all は chubu_all に含まれるため除外。chubu_all の重複近鉄フィード（kintetsu__）は kansai_all 側の近鉄と重複するため除外。');
  attrParts.push('全IDに地域プレフィックスを付与し、地域をまたぐ同名・500m以内の停留所を JP_S... に統合。');
  fs.writeFileSync(path.join(OUT_DIR, 'ATTRIBUTION.txt'), `${attrParts.join('\n')}\n`, 'utf8');

  fs.rmSync(ZIP_PATH, {force: true});
  execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

  const mergedStopClusters = clusters.filter((c) => c.count > 1).length;
  const crossRegionStopClusters = clusters.filter((c) => c.regions.size > 1).length;
  const report = {
    generatedAt: new Date().toISOString(),
    output: {
      dir: path.relative(ROOT, OUT_DIR).split(path.sep).join('/'),
      zip: path.relative(ROOT, ZIP_PATH).split(path.sep).join('/'),
      stops: clusters.length,
      routes: outputCounts.routes,
      trips: outputCounts.trips,
      stopTimes: outputCounts.stop_times,
      railStops: railStops.size,
    },
    sources: SOURCES.map((s) => ({id: s.id, label: s.label, type: s.type, skippedFeedPrefixes: SKIP_PREFIXES[s.id] ?? []})),
    stopClustering: {
      sourceStops: sourceStops.length + invalidStops,
      validSourceStops: sourceStops.length,
      invalidStops,
      outputStops: clusters.length,
      mergedStopClusters,
      crossRegionStopClusters,
      missingRailStops,
      railByRegion,
    },
    counts: {
      sourceStopsByRegion: stopSourceRows,
      outputByTable: outputCounts,
      missingStopReferences,
      regions: regionReport,
    },
  };
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.output, null, 2));
  console.log('stopClustering', JSON.stringify(report.stopClustering));
}

await main();
