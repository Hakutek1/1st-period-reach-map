import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const GTFS_DIR = path.join(ROOT, 'transit', 'gtfs');
export const RAW_ROOT = path.join(ROOT, 'transit', 'chubu', 'raw', 'tokai-rail');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');

export const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();

export async function fetchCached(url, file, {binary = false, encoding = 'utf8'} = {}) {
  if (fs.existsSync(file) && fs.statSync(file).size > 20) {
    return binary ? fs.readFileSync(file) : fs.readFileSync(file, 'utf8');
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) map-site/1.0'}, redirect: 'follow'});
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(file, buf);
      if (binary) return buf;
      if (encoding === 'euc-jp') return new TextDecoder('euc-jp').decode(buf);
      return buf.toString('utf8');
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

let osm = null;
export function loadOsm() {
  if (!osm) osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
  return osm;
}

const MAX_ROUTE_CENTER_KM = 50;

function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * 111.32 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

export function makeCoordResolver(extra = {}, center = null) {
  const all = loadOsm();
  const idx = new Map();
  for (const s of all) {
    const k = norm(s.name);
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(s);
  }
  return (name) => {
    if (extra[name]) return {lat: extra[name][0], lon: extra[name][1]};
    const cands = idx.get(norm(name)) || [];
    if (!cands.length) {
      throw new Error(`Unresolved station coordinates: ${name}`);
    }
    let pick = cands[0];
    if (cands.length > 1) {
      if (!center) {
        throw new Error(`Ambiguous station coordinates without center hint: ${name} (${cands.length} candidates)`);
      }
      let best = Infinity;
      for (const c of cands) {
        const d = distanceKm({lat: Number(c.lat), lon: Number(c.lon)}, {lat: center[0], lon: center[1]});
        if (d < best) {
          best = d;
          pick = c;
        }
      }
    }
    if (center) {
      const d = distanceKm({lat: Number(pick.lat), lon: Number(pick.lon)}, {lat: center[0], lon: center[1]});
      if (d > MAX_ROUTE_CENTER_KM) {
        throw new Error(`Station coordinate too far from route center: ${name} (${d.toFixed(1)}km)`);
      }
    }
    return {lat: Number(pick.lat), lon: Number(pick.lon)};
  };
}

export function fmtTime(min) {
  const m = Math.round(min);
  const h = Math.floor(m / 60), mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function writeFeed({dirName, stopList, routes, calendar, trips, attribution, feedVersion, startDate = '20260101', endDate = '20271231'}) {
  const outDir = path.join(GTFS_DIR, dirName);
  const zipPath = path.join(GTFS_DIR, `${dirName}.zip`);
  fs.rmSync(outDir, {recursive: true, force: true});
  fs.mkdirSync(outDir, {recursive: true});
  const stops = [['stop_id', 'stop_name', 'stop_lat', 'stop_lon']];
  for (const s of stopList) stops.push([s.id, s.name, s.lat, s.lon]);
  const routesRows = [['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type']];
  for (const r of routes) routesRows.push([r.id, r.agencyId, r.shortName, r.longName, r.routeType ?? 2]);
  const agencies = new Map();
  for (const r of routes) if (!agencies.has(r.agencyId)) agencies.set(r.agencyId, r);
  const agencyRows = [['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang']];
  for (const [id, r] of agencies) agencyRows.push([id, r.agencyName, r.agencyUrl, 'Asia/Tokyo', 'ja']);
  const calRows = [['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date']];
  for (const c of calendar) calRows.push([c.id, ...c.days, c.start ?? startDate, c.end ?? endDate]);
  const tripRows = [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']];
  const stRows = [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']];
  for (const t of trips) {
    tripRows.push([t.routeId, t.serviceId, t.id, t.directionId ?? '0', t.headsign ?? '']);
    t.stops.forEach((st, i) => {
      const arrMin = st.arrivalMinutes ?? st.minutes;
      const depMin = st.departureMinutes ?? st.minutes;
      stRows.push([t.id, fmtTime(arrMin), fmtTime(depMin), st.stopId, String(i + 1)]);
    });
  }
  const feedInfo = [['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'], ['1限リーチマップ', 'http://localhost/', 'ja', startDate, endDate, feedVersion]];
  for (const [name, rows] of Object.entries({'agency.txt': agencyRows, 'stops.txt': stops, 'routes.txt': routesRows, 'trips.txt': tripRows, 'stop_times.txt': stRows, 'calendar.txt': calRows, 'feed_info.txt': feedInfo})) {
    fs.writeFileSync(path.join(outDir, name), rows.map((r) => r.map(esc).join(',')).join('\n') + '\n');
  }
  fs.writeFileSync(path.join(outDir, 'ATTRIBUTION.txt'), attribution.join('\n') + '\n');
  fs.rmSync(zipPath, {force: true});
  execFileSync('zip', ['-q', '-r', zipPath, '.'], {cwd: outDir});
  console.log(`${dirName}: stops=${stopList.length} routes=${routes.length} trips=${trips.length} stop_times=${stRows.length - 1}`);
  return {outDir, zipPath};
}
