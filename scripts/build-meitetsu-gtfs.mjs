import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RAW = path.join(ROOT, 'transit', 'nagoya', 'raw', 'meitetsu');
const EXTRACTED = path.join(RAW, 'extracted');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');
const OUT_DIR = path.join(ROOT, 'transit', 'gtfs', 'meitetsu');
const ZIP_PATH = path.join(ROOT, 'transit', 'gtfs', 'meitetsu.zip');

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .replace(/ヶ/g, 'ケ')
    .trim();

const ALIAS = {
  名古屋: '名鉄名古屋',
  一宮: '名鉄一宮',
  岐阜: '名鉄岐阜',
  '\ue016ケ丘': '巽ケ丘',
};

const manifest = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));
const osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
const osmIndex = new Map();
for (const o of osm) {
  const k = norm(o.name);
  if (!osmIndex.has(k)) osmIndex.set(k, []);
  osmIndex.get(k).push(o);
}
const inMeitetsuArea = (o) =>
  o.lat >= 34.55 && o.lat <= 35.75 && o.lon >= 136.15 && o.lon <= 137.45;

function stationCandidates(name) {
  const key = norm(ALIAS[name] || name);
  const direct = osmIndex.get(key) || [];
  let cand = direct.filter(inMeitetsuArea);
  if (cand.length === 0) {
    // fallback: name in other fields / with small variance
    for (const [k, list] of osmIndex) {
      if (k === key || k.startsWith(key) || key.startsWith(k)) {
        for (const o of list) if (inMeitetsuArea(o)) cand.push(o);
        if (cand.length) break;
      }
    }
  }
  return cand;
}

function toMinutes(d) {
  let h, mm;
  if (d.length === 4) {
    h = Number(d.slice(0, 2));
    mm = Number(d.slice(2));
  } else if (d.length === 3) {
    h = Number(d.slice(0, 1));
    mm = Number(d.slice(1));
  } else return null;
  if (!Number.isFinite(h) || !Number.isFinite(mm) || mm >= 60 || h > 30) return null;
  return h * 60 + mm;
}

function parseCellTimes(cell) {
  if (!cell) return [];
  const digits = norm(cell).replace(/[^\d]/g, '');
  if (digits.length < 3) return [];
  if (digits.length === 3 || digits.length === 4) {
    const t = toMinutes(digits);
    return t === null ? [] : [t];
  }
  if (digits.length >= 6 && digits.length <= 8) {
    const splits = [
      [3, 3],
      [4, 4],
      [3, 4],
      [4, 3],
    ];
    for (const [a, b] of splits) {
      if (a + b !== digits.length) continue;
      const t1 = toMinutes(digits.slice(0, a));
      const t2 = toMinutes(digits.slice(a));
      if (t1 !== null && t2 !== null && t2 >= t1 && t2 - t1 <= 15) return [t1, t2];
    }
  }
  const m = digits.match(/^\d{3,4}/);
  const t = m ? toMinutes(m[0]) : null;
  return t === null ? [] : [t];
}

function fmtTime(min) {
  const hh = Math.floor(min / 60);
  const mm = min % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function prepareRows(table, vocab) {
  const rows = table.rows.map((r) => ({
    kind: r.kind,
    label: norm(r.label),
    marker: r.marker || '',
    cells: r.cells || [],
    name: '',
  }));
  for (const r of rows) {
    if (r.kind === 'station' && r.marker && r.label.endsWith(r.marker) && r.label.length > r.marker.length) {
      r.name = r.label.slice(0, -r.marker.length);
    }
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== 'station' || rows[i].name) continue;
    let nm = '';
    if (i + 1 < rows.length && rows[i + 1].kind === 'other' && rows[i + 1].label) {
      nm = rows[i + 1].label;
      rows[i + 1].used = true;
    } else if (i > 0 && rows[i - 1].kind === 'other' && rows[i - 1].label) {
      nm = rows[i - 1].label;
      rows[i - 1].used = true;
    }
    if (!nm) continue;
    rows[i].name = nm;
    if (i + 2 < rows.length && rows[i + 2].kind === 'station' && !rows[i + 2].name) rows[i + 2].name = nm;
    if (i - 2 >= 0 && rows[i - 2].kind === 'station' && !rows[i - 2].name) rows[i - 2].name = nm;
  }
  // Some pages print station names without 発/着/〃 markers: treat leftover
  // 'other' rows between the header and footer as station rows.
  let headerEnd = -1;
  for (let i = 0; i < rows.length; i++) {
    if (['origin', 'prevpage', 'dest', 'type'].includes(rows[i].kind)) headerEnd = i;
    if (rows[i].kind === 'station' || rows[i].kind === 'other') break;
  }
  let footerStart = rows.length;
  for (let i = Math.max(0, headerEnd + 1); i < rows.length; i++) {
    if (['terminal', 'note', 'nextpage'].includes(rows[i].kind)) {
      footerStart = i;
      break;
    }
  }
  for (let i = Math.max(0, headerEnd + 1); i < footerStart; i++) {
    const r = rows[i];
    if (r.kind === 'other' && !r.used && r.label && (!vocab || vocab.has(r.label))) {
      r.kind = 'station';
      r.marker = '〃';
      r.name = r.label;
    }
  }
  return rows;
}

// Load extracted JSONs (run extractor if missing)
if (!fs.existsSync(EXTRACTED)) fs.mkdirSync(EXTRACTED, {recursive: true});
for (const e of manifest) {
  const outFile = path.join(EXTRACTED, e.file + '.json');
  if (!fs.existsSync(outFile)) {
    const out = execFileSync('python3', [path.join(__dirname, 'meitetsu-pdf-extract.py'), path.join(RAW, e.file)], {
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.writeFileSync(outFile, out);
  }
}

// Pre-scan: collect station-name vocabulary from labeled rows (for filtering junk other rows).
const vocab = new Set();
for (const e of manifest) {
  const doc = JSON.parse(fs.readFileSync(path.join(EXTRACTED, e.file + '.json'), 'utf8'));
  for (const pg of doc.pages ?? []) {
    for (const t of pg.tables ?? []) {
      const rs = (t.rows ?? []).map((r) => ({
        kind: r.kind,
        label: norm(r.label),
        marker: r.marker || '',
      }));
      for (let i = 0; i < rs.length; i++) {
        const r = rs[i];
        if (r.kind !== 'station') continue;
        if (r.marker && r.label.endsWith(r.marker) && r.label.length > r.marker.length) {
          vocab.add(r.label.slice(0, -r.marker.length));
        } else if (i + 1 < rs.length && rs[i + 1].kind === 'other' && rs[i + 1].label) {
          vocab.add(rs[i + 1].label);
        } else if (i > 0 && rs[i - 1].kind === 'other' && rs[i - 1].label) {
          vocab.add(rs[i - 1].label);
        }
      }
    }
  }
}

// First pass: collect station sequences for coordinate disambiguation
const allEntries = manifest.map((e) => {
  const doc = JSON.parse(fs.readFileSync(path.join(EXTRACTED, e.file + '.json'), 'utf8'));
  const tables = doc.pages.flatMap((p) => p.tables).map((t) => {
    const rows = prepareRows(t, vocab);
    const stationRows = rows.filter((r) => r.kind === 'station' && r.name);
    const seq = [];
    for (const r of stationRows) {
      if (seq.length === 0 || seq[seq.length - 1] !== r.name) seq.push(r.name);
    }
    return {title: t.title, cols: t.cols, rows, stationRows, seq};
  });
  return {...e, tables};
});

const coordByName = new Map();
const unresolved = new Set();

function pickCandidate(cands, prevCoord) {
  if (!cands || cands.length === 0) return null;
  if (cands.length === 1) return cands[0];
  const withOp = cands.filter((o) => /名古屋鉄道|名鉄|Meitetsu/.test(o.operator || '') || /名鉄/.test(o.network || ''));
  const pool = withOp.length ? withOp : cands;
  if (prevCoord) {
    let best = pool[0];
    let bd = Infinity;
    for (const o of pool) {
      const d = Math.hypot(o.lat - prevCoord.lat, o.lon - prevCoord.lon);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }
  return pool[0];
}

// Resolve coordinates by walking sequences (choose candidate nearest previous station)
for (const entry of allEntries) {
  for (const tbl of entry.tables) {
    let prev = null;
    for (const name of tbl.seq) {
      if (coordByName.has(name)) {
        prev = coordByName.get(name);
        continue;
      }
      const cands = stationCandidates(name);
      const pick = pickCandidate(cands, prev);
      if (!pick) {
        unresolved.add(name);
        continue;
      }
      coordByName.set(name, {lat: pick.lat, lon: pick.lon});
      prev = coordByName.get(name);
    }
  }
}

console.log('stations resolved:', coordByName.size, 'unresolved:', unresolved.size, [...unresolved]);
if (unresolved.size > 0) {
  console.error('Unresolved station coordinates; fix aliases before building GTFS.');
  process.exit(1);
}

// Build GTFS rows
const stationNames = [...coordByName.keys()].sort();
const stopIdByName = new Map();
stationNames.forEach((n, i) => stopIdByName.set(n, `MT_S${String(i + 1).padStart(3, '0')}`));

const lineIds = new Map();
let lineSeq = 0;
function routeIdFor(lineName) {
  if (!lineIds.has(lineName)) {
    lineSeq += 1;
    lineIds.set(lineName, `MT_R${String(lineSeq).padStart(2, '0')}`);
  }
  return lineIds.get(lineName);
}
for (const e of manifest) routeIdFor(e.line);

const agency = [
  ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'],
  ['MT', '名古屋鉄道', 'https://www.meitetsu.co.jp/', 'Asia/Tokyo', 'ja'],
];
const stops = [['stop_id', 'stop_name', 'stop_lat', 'stop_lon']];
for (const name of stationNames) {
  const c = coordByName.get(name);
  stops.push([stopIdByName.get(name), name, c.lat, c.lon]);
}
const routes = [['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type']];
for (const [lineName, rid] of lineIds) {
  routes.push([rid, 'MT', lineName, `${lineName}`, '2']);
}
const calendar = [
  ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
  ['MT_WEEKDAY', '1', '1', '1', '1', '1', '0', '0', '20260101', '20271231'],
  ['MT_HOLIDAY', '0', '0', '0', '0', '0', '1', '1', '20260101', '20271231'],
];
const trips = [['route_id', 'service_id', 'trip_id', 'direction_id', 'trip_headsign']];
const stopTimes = [['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']];
const feedInfo = [
  ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version'],
  ['1限リーチマップ', 'https://localhost/', 'ja', '20260101', '20271231', '名古屋鉄道 公式路線別時刻表 (2026.3.14改正) を元に生成'],
];

let tripSeq = 0;
const seenTripKeys = new Map();
const tripRecords = [];

for (const entry of allEntries) {
  const serviceId = entry.dayType === 'holiday' ? 'MT_HOLIDAY' : 'MT_WEEKDAY';
  const rid = routeIdFor(entry.line);
  const dirId = /上り/.test(entry.direction) ? '1' : '0';
  for (const tbl of entry.tables) {
    if (!tbl.rows.length) continue;
    const destRow = tbl.rows.find((r) => r.kind === 'dest');
    const nCols = tbl.cols.length;
    for (let j = 0; j < nCols; j++) {
      const trainNo = norm(tbl.cols[j]);
      if (!/^[0-9]{2,4}[A-Za-z]?$/.test(trainNo) && !/^AUTO:/.test(trainNo)) continue;
      const stopsArr = [];
      for (const r of tbl.stationRows) {
        const times = parseCellTimes(r.cells[j]);
        if (times.length === 0) continue;
        let arr = null;
        let dep = null;
        if (times.length >= 2) {
          arr = times[0];
          dep = times[1];
        } else if (r.marker === '着') {
          arr = times[0];
        } else {
          dep = times[0];
        }
        if (stopsArr.length && stopsArr[stopsArr.length - 1].name === r.name) {
          const last = stopsArr[stopsArr.length - 1];
          if (arr !== null) last.arr = arr;
          if (dep !== null) last.dep = dep;
        } else {
          stopsArr.push({name: r.name, arr, dep});
        }
      }
      // Fill missing arr/dep and ensure monotonic (handle midnight rollover)
      let prev = -1;
      let ok = true;
      for (const s of stopsArr) {
        if (s.arr === null && s.dep !== null) s.arr = s.dep;
        if (s.dep === null && s.arr !== null) s.dep = s.arr;
        if (s.arr === null || s.dep === null) {
          ok = false;
          break;
        }
        if (s.dep < s.arr) s.dep = s.arr;
        if (s.arr < prev) {
          // midnight rollover
          const add = 1440;
          s.arr += add;
          s.dep += add;
        }
        if (s.arr < prev || s.dep < s.arr) {
          ok = false;
          break;
        }
        prev = s.dep;
      }
      if (!ok || stopsArr.length < 2) continue;

      const isContinuation = tbl.rows.length <= 12 || /^AUTO:/.test(trainNo);
      const key = isContinuation
        ? `${entry.line}|${dirId}|${entry.dayType}|CONT|${entry.file}|${entry.tables.indexOf(tbl)}|${j}`
        : `${entry.line}|${dirId}|${entry.dayType}|${trainNo}`;
      if (!isContinuation && seenTripKeys.has(key)) {
        const prevIdx = seenTripKeys.get(key);
        if (prevIdx.stops >= stopsArr.length) continue;
      }
      tripSeq += 1;
      const tripId = `MT_T${String(tripSeq).padStart(5, '0')}`;
      const destCell = destRow ? norm(destRow.cells[j]).replace(/[↓↑]/g, '') : '';
      const headsign = destCell || stopsArr[stopsArr.length - 1].name;
      tripRecords.push({
        tripId,
        routeId: rid,
        serviceId,
        directionId: dirId,
        headsign,
        trainNo,
        source: `${entry.file}#tbl${entry.tables.indexOf(tbl)}`,
        stops: stopsArr.map((s) => ({
          name: s.name,
          stopId: stopIdByName.get(s.name),
          arr: s.arr,
          dep: s.dep,
        })),
      });
      seenTripKeys.set(key, {stops: stopsArr.length});
    }
  }
}

// ---------------------------------------------------------------------------
// 直通列車の安全な結合 (PDF表の分割で途中駅から別トリップになっている列車)
// ---------------------------------------------------------------------------
// 名鉄の路線別時刻表PDFでは、知多新線 (富貴→内海) のような支線・続き区間が
// 別の表・別ページに分割され、同じ直通列車が「前表の終着駅で切れたトリップ」と
// 「その駅を始発とする続きのトリップ」に分かれることがある。
// 誤結合を避けるため、以下のすべてを満たす相互に一意なペアのみを結合する:
//   1. 同一路線 (route_id)・同一運転日 (service_id)・同一方向 (direction_id)
//   2. A の終着駅と B の始発駅が完全一致し、停車駅の重複がその境界駅のみ
//      (途中駅の重複・ループ・逆向きの誤結合を排除)
//   3. A の行先 (headsign) がまだ到達されておらず、B の行先と一致し、
//      かつ B の終着駅がその行先と一致する (例: 内海行きの前半が富貴止まり、後半が内海着)
//   4. 時刻連続性: B の始発時刻が A の境界駅発時刻と一致または 0〜3 分後
//      (A の境界駅発時刻より前は不可)。駅での待ち時間・日跨ぎは扱わない
//   5. 列車番号は表間で変わる場合があるため一致を必須としない (同一なら補強材料)。
//      代わりに上記 1〜4 と相互一意性を必須とする。
//   6. A に接続候補が複数、または B に接続候補が複数ある場合は誤結合防止のため結合しない。
//   7. 結合後の全停車駅時刻が単調増加であることを再検証し、満たさなければ不採用。
// 結合ログは [through-merge] プレフィックスで標準出力に出力する。
const THROUGH_MERGE_MAX_GAP_MIN = 3; // 境界駅での許容接続時間 (分)
const canonicalName = (s) => {
  const cleaned = norm(s).replace(/[↓↑]/g, '');
  return ALIAS[cleaned] || cleaned;
};

function hasDuplicateStops(stops) {
  const ids = new Set();
  for (const s of stops) {
    if (!s.stopId || ids.has(s.stopId)) return true;
    ids.add(s.stopId);
  }
  return false;
}

function isMonotonic(stops) {
  let prev = -1;
  for (const s of stops) {
    if (!Number.isFinite(s.arr) || !Number.isFinite(s.dep)) return false;
    if (s.arr < prev || s.dep < s.arr) return false;
    prev = s.dep;
  }
  return true;
}

function mergeThroughTrips(records) {
  const mergeLog = [];
  const rejectedAmbiguous = [];
  const active = new Map(records.map((r) => [r.tripId, r]));
  let mergedCount = 0;

  // 相互に一意な候補を繰り返し処理 (連鎖分割にも対応)
  for (let round = 0; round < 5; round++) {
    const outCandidates = new Map(); // A -> [B]
    const inCandidates = new Map(); // B -> [A]
    for (const a of active.values()) {
      const aLast = a.stops[a.stops.length - 1];
      const dest = canonicalName(a.headsign);
      // 行先が既に終着駅なら分割トリップではない
      if (!dest) continue;
      if (canonicalName(aLast.name) === dest) continue;
      if (a.stops.length < 2 || hasDuplicateStops(a.stops)) continue;
      if (!isMonotonic(a.stops)) continue;
      for (const b of active.values()) {
        if (a.tripId === b.tripId) continue;
        if (a.routeId !== b.routeId) continue;
        if (a.serviceId !== b.serviceId) continue;
        if (a.directionId !== b.directionId) continue;
        const bFirst = b.stops[0];
        const bLast = b.stops[b.stops.length - 1];
        // 境界駅一致 (A 終着 = B 始発)
        if (aLast.stopId !== bFirst.stopId) continue;
        // 行先整合: B の行先 (無ければ終着) と B 終着駅が A の行先と一致
        const bDest = canonicalName(b.headsign) || canonicalName(bLast.name);
        if (bDest !== dest) continue;
        if (canonicalName(bLast.name) !== dest) continue;
        // 途中駅の重複なし (境界駅のみ共有)
        const bIds = new Set(b.stops.map((s) => s.stopId));
        let overlap = 0;
        for (const s of a.stops) if (bIds.has(s.stopId)) overlap += 1;
        if (overlap !== 1) continue;
        // B 自体が異常な重複停車や非単調時刻を持たない
        if (b.stops.length < 2 || hasDuplicateStops(b.stops) || !isMonotonic(b.stops)) continue;
        // 時刻連続性: A の境界駅発時刻 <= B の始発時刻 <= +THROUGH_MERGE_MAX_GAP_MIN 分
        const gap = bFirst.dep - aLast.dep;
        if (gap < 0 || gap > THROUGH_MERGE_MAX_GAP_MIN) continue;
        if (bFirst.dep < aLast.arr) continue;
        // 候補登録
        if (!outCandidates.has(a.tripId)) outCandidates.set(a.tripId, []);
        outCandidates.get(a.tripId).push(b);
        if (!inCandidates.has(b.tripId)) inCandidates.set(b.tripId, []);
        inCandidates.get(b.tripId).push(a);
      }
    }
    if (outCandidates.size === 0) break;

    const pairs = [];
    for (const [aId, bs] of outCandidates) {
      if (bs.length !== 1) {
        rejectedAmbiguous.push({a: aId, candidates: bs.map((b) => b.tripId), reason: 'multiple-continuations'});
        continue;
      }
      const b = bs[0];
      const as = inCandidates.get(b.tripId) || [];
      if (as.length !== 1) {
        rejectedAmbiguous.push({b: b.tripId, candidates: as.map((a) => a.tripId), reason: 'multiple-predecessors'});
        continue;
      }
      pairs.push([active.get(aId), b]);
    }
    if (pairs.length === 0) break;
    pairs.sort((x, y) => x[0].tripId.localeCompare(y[0].tripId));

    let appliedThisRound = 0;
    for (const [a, b] of pairs) {
      if (!active.has(a.tripId) || !active.has(b.tripId)) continue;
      const aLast = a.stops[a.stops.length - 1];
      const bFirst = b.stops[0];
      const mergedStops = a.stops
        .slice(0, -1)
        .concat([{
          name: aLast.name,
          stopId: aLast.stopId,
          arr: aLast.arr,
          dep: Math.max(aLast.dep, bFirst.dep),
        }])
        .concat(b.stops.slice(1));
      if (hasDuplicateStops(mergedStops) || !isMonotonic(mergedStops)) {
        rejectedAmbiguous.push({a: a.tripId, b: b.tripId, reason: 'post-merge-validation-failed'});
        continue;
      }
      const log = {
        a: a.tripId,
        b: b.tripId,
        route_id: a.routeId,
        service_id: a.serviceId,
        direction_id: a.directionId,
        boundary: canonicalName(aLast.name),
        headsign: canonicalName(a.headsign),
        gap_min: bFirst.dep - aLast.dep,
        a_train_no: a.trainNo,
        b_train_no: b.trainNo,
        same_train_no: a.trainNo === b.trainNo,
        stops_before: a.stops.length,
        b_stops_before: b.stops.length,
        stops_after: mergedStops.length,
      };
      a.stops = mergedStops;
      a.headsign = canonicalName(a.headsign);
      active.delete(b.tripId);
      mergedCount += 1;
      appliedThisRound += 1;
      mergeLog.push(log);
      console.log(
        `[through-merge] ${log.a} + ${log.b} => ${log.route_id}/${log.service_id}/dir${log.direction_id} ` +
          `${log.boundary}(${log.gap_min}min) dest=${log.headsign} ` +
          `stops ${log.stops_before}+${log.b_stops_before}->${log.stops_after} ` +
          `trainNo ${log.a_train_no}/${log.b_train_no}${log.same_train_no ? '(same)' : ''}`,
      );
    }
    if (appliedThisRound === 0) break;
  }

  for (const r of rejectedAmbiguous) {
    console.log(`[through-merge:skip] ${JSON.stringify(r)}`);
  }
  const remaining = records.filter((r) => active.has(r.tripId));
  return {records: remaining, mergeLog, mergedCount};
}

const merged = mergeThroughTrips(tripRecords);
const finalTrips = merged.records;

for (const t of finalTrips) {
  trips.push([t.routeId, t.serviceId, t.tripId, t.directionId, t.headsign]);
  t.stops.forEach((s, idx) => {
    stopTimes.push([t.tripId, fmtTime(s.arr), fmtTime(s.dep), s.stopId, String(idx + 1)]);
  });
}

function csv(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

fs.rmSync(OUT_DIR, {recursive: true, force: true});
fs.mkdirSync(OUT_DIR, {recursive: true});
const files = {
  'agency.txt': agency,
  'stops.txt': stops,
  'routes.txt': routes,
  'trips.txt': trips,
  'stop_times.txt': stopTimes,
  'calendar.txt': calendar,
  'feed_info.txt': feedInfo,
};
for (const [name, table] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT_DIR, name), table.map((r) => r.map(csv).join(',')).join('\n') + '\n', 'utf8');
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ATTRIBUTION.txt'),
  [
    '本GTFSデータは、名古屋鉄道公式サイト「路線別時刻表」',
    'https://www.meitetsu.co.jp/train/timetable/',
    '（2026年3月14日改正）の時刻表PDFを解析・変換して作成した非公式データです。',
    '名古屋鉄道および関係機関とは提携・承認関係はありません。',
    '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
    '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    '',
  ].join('\n'),
  'utf8',
);
fs.rmSync(ZIP_PATH, {force: true});
execFileSync('zip', ['-q', '-r', ZIP_PATH, '.'], {cwd: OUT_DIR});

console.log(
  JSON.stringify(
    {
      stops: stops.length - 1,
      routes: routes.length - 1,
      trips: trips.length - 1,
      stopTimes: stopTimes.length - 1,
      throughMerged: merged.mergedCount,
      throughMergeLog: merged.mergeLog,
      zipBytes: fs.statSync(ZIP_PATH).size,
    },
    null,
    2,
  ),
);
