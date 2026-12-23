/** GTFS CSV/カレンダー/距離の小さなユーティリティ（愛知バスGTFS取得用）。 */
import fs from 'node:fs';
import path from 'node:path';

export function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

/** RFC4180 ライクな最小CSVパーサ（引用符・カンマ・改行対応）。 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

/** CSVファイルを {header, records:[{col:val}]} として読み込む。 */
export function readCsv(file) {
  if (!fs.existsSync(file)) return {header: [], records: []};
  const rows = parseCsv(readText(file));
  if (rows.length === 0) return {header: [], records: []};
  const header = rows[0].map((h) => h.trim());
  const records = [];
  for (const r of rows.slice(1)) {
    if (r.length === 0 || (r.length === 1 && r[0].trim() === '')) continue;
    const obj = {};
    for (let i = 0; i < header.length; i++) obj[header[i]] = r[i] ?? '';
    records.push(obj);
  }
  return {header, records};
}

export function countRows(file) {
  return readCsv(file).records.length;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** 'YYYY-MM-DD' → 'YYYYMMDD' */
export function dateKey(isoDate) {
  return String(isoDate).replace(/-/g, '');
}

/**
 * queryDate に運行する service_id の集合を calendar.txt + calendar_dates.txt から算出。
 * calendar.txt の曜日フラグ（曜日は日本時間ベースの暦日で判定）に calendar_dates の例外を適用。
 */
export function activeServicesOn(dir, isoDate) {
  const key = dateKey(isoDate);
  const d = new Date(`${isoDate}T12:00:00Z`);
  const weekday = WEEKDAYS[d.getUTCDay()];
  const cal = readCsv(path.join(dir, 'calendar.txt')).records;
  const dates = readCsv(path.join(dir, 'calendar_dates.txt')).records;
  const active = new Set();
  for (const c of cal) {
    const sid = c.service_id;
    const start = c.start_date;
    const end = c.end_date;
    if (!sid || !start || !end) continue;
    if (c[weekday] === '1' && start <= key && key <= end) active.add(sid);
  }
  for (const e of dates) {
    if (!e.service_id || e.date !== key) continue;
    if (e.exception_type === '1') active.add(e.service_id);
    else if (e.exception_type === '2') active.delete(e.service_id);
  }
  return active;
}

export function calendarRange(dir) {
  const cal = readCsv(path.join(dir, 'calendar.txt')).records;
  const dates = readCsv(path.join(dir, 'calendar_dates.txt')).records;
  let start = '99999999';
  let end = '00000000';
  for (const c of cal) {
    if (c.start_date && c.start_date < start) start = c.start_date;
    if (c.end_date && c.end_date > end) end = c.end_date;
  }
  for (const e of dates) {
    if (e.date && e.exception_type === '1') {
      if (e.date < start) start = e.date;
      if (e.date > end) end = e.date;
    }
  }
  return {startDate: start === '99999999' ? '' : start, endDate: end === '00000000' ? '' : end};
}

const R = 6371000;
/** 2点間の大円距離（メートル）。 */
export function haversineM(aLat, aLon, bLat, bLon) {
  const p = Math.PI / 180;
  const dLat = (bLat - aLat) * p;
  const dLon = (bLon - aLon) * p;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(aLat * p) * Math.cos(bLat * p) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** GTFSディレクトリから「queryDateに実際に停車する停留所」を抽出。 */
export function servedStopsOn(dir, isoDate) {
  const active = activeServicesOn(dir, isoDate);
  const trips = readCsv(path.join(dir, 'trips.txt')).records;
  const stopTimes = readCsv(path.join(dir, 'stop_times.txt')).records;
  const activeTrips = new Set();
  for (const t of trips) if (active.has(t.service_id)) activeTrips.add(t.trip_id);
  const servedStopIds = new Set();
  let activeStopTimeRows = 0;
  for (const st of stopTimes) {
    if (activeTrips.has(st.trip_id)) {
      servedStopIds.add(st.stop_id);
      activeStopTimeRows++;
    }
  }
  return {activeServices: active, activeTrips, servedStopIds, activeStopTimeRows};
}
