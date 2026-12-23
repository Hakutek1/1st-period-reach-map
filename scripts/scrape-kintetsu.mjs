#!/usr/bin/env node
// Scrape official Kintetsu timetables (eki.kintetsu.co.jp) into a local JSON model.
//
// Endpoints used:
//   T5: https://eki.kintetsu.co.jp/norikae/T5?USR=PC&slCode=<slCode>&d=<d>&dw=<0|1>
//       Station timetable page (Shift_JIS). Hour rows + departure cells linking to T7.
//   T7: https://eki.kintetsu.co.jp/norikae/T7?sf=<sf>&tx=<tx>&dw=<dw>&time=<t>
//       Train detail page: stop-by-stop arrival/departure times (from the queried station
//       to the train's terminus) + title with train type / destination / origin.
//
// Usage: node scripts/scrape-kintetsu.mjs [lineCode ...]      (default: 413 = 名古屋線)
// Env:   KINTETSU_LINES=413,356   KINTETSU_MAX_REQUESTS=1500   KINTETSU_SKIP_T7=1
//
// Every fetched page is cached (raw bytes) in transit/nagoya/raw/kintetsu/cache/ and
// the number of network requests is tracked in requests.json (hard cap, default 1500).
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'transit', 'nagoya', 'raw', 'kintetsu');
const CACHE_DIR = path.join(RAW_DIR, 'cache');
const LINES_DIR = path.join(RAW_DIR, 'lines');
const META_FILE = path.join(RAW_DIR, 'kttimetable.json');
const LINES_INDEX_FILE = path.join(RAW_DIR, 'lines.json');
const OUT_FILE = path.join(RAW_DIR, 'kintetsu-raw.json');
const REQ_FILE = path.join(RAW_DIR, 'requests.json');

const BASE = 'https://eki.kintetsu.co.jp/norikae/';
const KINTETSU_META_URL = 'https://www.kintetsu.co.jp/common/rn/json/kttimetable.json?250714';
const MAX_REQUESTS = Number(process.env.KINTETSU_MAX_REQUESTS || 5000);
const SLEEP_MS = 300;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) NagoyaReachabilityPilot/1.0 (Kintetsu timetable research)';

const FORCE = process.env.KINTETSU_FORCE === '1';
const CABLE_CODES = new Set(['665', '666', '667']);
const LINE_NAMES = {
  349: '南大阪線',
  350: '難波線・奈良線',
  351: '道明寺線',
  352: 'けいはんな線',
  353: '田原本線',
  354: '天理線',
  355: '長野線',
  356: '大阪線',
  357: '生駒線',
  358: '信貴線',
  359: '御所線',
  360: '京都線',
  361: '橿原線',
  373: '吉野線',
  409: '湯の山線',
  413: '名古屋線',
  415: '鈴鹿線',
  452: '山田線',
  453: '鳥羽線',
  454: '志摩線',
};
const cliCodes = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const REQUESTED_CODES = cliCodes.length ? cliCodes.join(',') : process.env.KINTETSU_LINES || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Request budget + caching
// ---------------------------------------------------------------------------
let reqCount = 0;
try {
  const j = JSON.parse(fs.readFileSync(REQ_FILE, 'utf8'));
  if (typeof j.count === 'number') reqCount = j.count;
} catch {}
let budgetHit = false;
const saveReq = () =>
  fs.writeFileSync(
    REQ_FILE,
    JSON.stringify({count: reqCount, max: MAX_REQUESTS, updatedAt: new Date().toISOString()}),
    'utf8',
  );

class BudgetError extends Error {}

function cacheName(s) {
  return String(s).replace(/[^\w.+-]/g, '_');
}

async function fetchBytes(fileName, url) {
  const fp = path.join(CACHE_DIR, fileName);
  if (fs.existsSync(fp) && fs.statSync(fp).size > 200) return fs.readFileSync(fp);
  if (reqCount >= MAX_REQUESTS) {
    budgetHit = true;
    throw new BudgetError('request budget exhausted');
  }
  await sleep(SLEEP_MS);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {'User-Agent': UA, Accept: 'text/html,*/*'},
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      reqCount += 1;
      saveReq();
      fs.writeFileSync(fp, buf);
      return buf;
    } catch (e) {
      lastErr = e;
      await sleep(600 + attempt * 800);
    }
  }
  throw lastErr;
}

const sjDec = new TextDecoder('shift_jis');
const decodeEki = (buf) => sjDec.decode(buf);

// ---------------------------------------------------------------------------
// Parsing helpers (Shift_JIS HTML -> data)
// ---------------------------------------------------------------------------
const ENT = {'&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"'};
function decodeEntities(s) {
  return String(s ?? '').replace(/&(?:nbsp|amp|lt|gt|quot);/g, (m) => ENT[m] || m);
}
function stripTags(s) {
  return decodeEntities(String(s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Header: `■&nbsp;<b>名古屋線&nbsp;&nbsp;川原町駅</b>` + station_info link -> 駅コード */
function parseT5Header(html) {
  const m = /■\s*(?:&nbsp;)?\s*<b>([\s\S]*?)<\/b>/.exec(html);
  if (!m) return null;
  const raw = decodeEntities(m[1]).replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
  const mm = /^(.+?)\s+(.+?)駅$/.exec(raw);
  if (!mm) return null;
  const line = mm[1].trim();
  const station = mm[2].trim();
  const cm = /station\/station_info\/station(\d+)\.html/.exec(html);
  const stationCode = cm ? cm[1].replace(/^0+(?=\d{4,})/, '') : null;
  return {line, station, stationCode};
}

/** Directions per dw from the inline JS arrays (direction[0]/direction[1]). */
function parseT5Directions(html) {
  const texts = {};
  const codes = {};
  for (let dw = 0; dw <= 1; dw++) {
    const tm = new RegExp(`direction\\[${dw}\\]\\s*=\\s*new Array\\(([^\\n]*?)\\);`).exec(html);
    const cm = new RegExp(`directionCode\\[${dw}\\]\\s*=\\s*new Array\\(([^\\n]*?)\\);`).exec(html);
    if (!tm || !cm) continue;
    const t = [...tm[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    const c = [...cm[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    const opts = [];
    for (let i = 0; i < Math.max(t.length, c.length); i++) {
      const cw = String(c[i] ?? '').split(',');
      opts.push({d: Number(cw[1] ?? i + 1), slCode: cw[0] ?? '', text: t[i] ?? ''});
    }
    texts[dw] = opts;
  }
  return texts;
}

/**
 * Departure cells from a T5 page.
 * Hour rows: <td ... bgcolor="#C6FBB1"><b>5</b></td>
 * Cells:     <td ... class="jikoku"><A HREF="T7?sf=..&tx=..&dw=..&time=..">
 *              <div class="K_1901">DESTABBR<br><DIV class=min>18</div></div></a></td>
 */
function parseT5Departures(html) {
  const out = [];
  // weekday hour cells use bgcolor #C6FBB1, holiday (dw=1) use #FCD5C8
  const re =
    /<td[^>]*bgcolor="#(?:C6FBB1|FCD5C8)"[^>]*>\s*<b>(\d+)<\/b>|<td[^>]*class="jikoku"[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let curHour = null;
  let prevHour = null;
  let dayOffset = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) {
      const h = Number(m[1]);
      if (prevHour !== null && h < prevHour) dayOffset += 24;
      curHour = h + dayOffset;
      prevHour = h;
      continue;
    }
    const href = m[2];
    const inner = m[3];
    if (!/T7\?/i.test(href)) continue;
    const clsM = /class=["']?(K_\d+)/i.exec(inner);
    const minM = /class=["']?min["']?>\s*(\d+)/i.exec(inner);
    if (!minM || curHour === null) continue;
    const minute = Number(minM[1]);
    const destAbbr = stripTags(inner.split(/<br/i)[0]);
    const q = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    const tx = q.get('tx');
    const sf = q.get('sf');
    if (!tx) continue;
    out.push({
      hour: curHour,
      minute,
      depMinutes: curHour * 60 + minute,
      destAbbr,
      trainClass: clsM ? clsM[1] : null,
      tx,
      sf,
      dwParam: q.get('dw'),
      timeParam: q.get('time'),
      href,
    });
  }
  return out;
}

function parseTimeCell(raw) {
  const t = decodeEntities(String(raw ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\u3000/g, ' ')
    .trim();
  if (!t || /^[−\-–—―ー]$/.test(t)) return null;
  const m = /(\d{1,2})\s*[：:]\s*(\d{2})/.exec(t);
  if (!m) return null;
  return {h: Number(m[1]), m: Number(m[2])};
}

/** T7 train detail page. */
function parseT7(html) {
  const titleM = /<b>([^<]*?行き（始発駅：[^<]*?）[^<]*?)<\/b>/.exec(html);
  let type = null;
  let dest = null;
  let origin = null;
  let dayType = null;
  if (titleM) {
    const t = decodeEntities(titleM[1]).replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
    const mm = /^(.*?)\s+(.+?)行き（始発駅：(.+?)）\s+(\S+)のダイヤ/.exec(t);
    if (mm) {
      type = mm[1].trim();
      dest = mm[2].trim();
      origin = mm[3].trim();
      dayType = mm[4].trim();
    }
  }
  // stop rows
  const rows = [];
  const rowRe =
    /<tr[^>]*>\s*<td[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html))) {
    const href = m[1];
    if (!/\/norikae\/T[0-9]/.test(href)) continue;
    const name = stripTags(m[2]);
    if (!name) continue;
    const arr = parseTimeCell(m[3]);
    const dep = parseTimeCell(m[4]);
    if (!arr && !dep) continue;
    const sl = /slCode=([0-9]+-[0-9]+)/.exec(href);
    rows.push({
      name,
      arr,
      dep,
      slCode: sl ? sl[1] : null,
      arrRaw: decodeEntities(m[3]).replace(/\s+/g, ' ').trim(),
      depRaw: decodeEntities(m[4]).replace(/\s+/g, ' ').trim(),
    });
  }
  // Normalise roll-over midnight times to monotonic minutes from service-day start.
  let prev = -1;
  const stops = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    let arrMin = null;
    let depMin = null;
    if (r.arr) {
      arrMin = r.arr.h * 60 + r.arr.m;
      while (arrMin < prev) arrMin += 1440;
    }
    if (r.dep) {
      depMin = r.dep.h * 60 + r.dep.m;
      const ref = arrMin !== null ? arrMin : prev;
      while (depMin < ref) depMin += 1440;
    }
    if (arrMin === null) arrMin = depMin;
    if (depMin === null) depMin = arrMin;
    const v = Math.max(arrMin, depMin);
    prev = v;
    stops.push({
      name: r.name,
      slCode: r.slCode,
      arrivalMinutes: arrMin,
      departureMinutes: depMin,
      arrRaw: r.arrRaw,
      depRaw: r.depRaw,
    });
  }
  // first stop: arrival = departure ; last stop: departure = arrival
  if (stops.length) {
    stops[0].arrivalMinutes = Math.min(stops[0].arrivalMinutes, stops[0].departureMinutes);
    stops[stops.length - 1].departureMinutes = stops[stops.length - 1].arrivalMinutes;
  }
  return {type, dest, origin, dayType, stops};
}

function fmtMin(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Metadata + scrape
// ---------------------------------------------------------------------------

async function loadTimetableMeta(log) {
  fs.mkdirSync(RAW_DIR, {recursive: true});
  if (fs.existsSync(META_FILE) && fs.statSync(META_FILE).size > 10000) {
    log('kttimetable metadata: cache hit');
    return JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
  }
  if (reqCount >= MAX_REQUESTS) {
    budgetHit = true;
    throw new BudgetError('request budget exhausted before metadata fetch');
  }
  await sleep(SLEEP_MS);
  const res = await fetch(KINTETSU_META_URL, {
    headers: {'User-Agent': UA, Accept: 'application/json,*/*'},
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${KINTETSU_META_URL}`);
  const text = await res.text();
  reqCount += 1;
  saveReq();
  fs.writeFileSync(META_FILE, text, 'utf8');
  log('kttimetable metadata fetched');
  return JSON.parse(text);
}

function buildLineMetadata(rows) {
  const byCode = new Map();
  for (const row of rows || []) {
    const url = String(row.URL || '');
    const m = /slCode=(\d+)-(\d+)&d=(\d+)&dw=(\d+)/.exec(url);
    if (!m) continue;
    const code = m[1];
    if (CABLE_CODES.has(code)) continue;
    const idx = Number(m[2]);
    const d = Number(m[3]);
    const dw = Number(m[4]);
    const stationName = String(row['駅名'] || '').trim();
    if (!stationName) continue;
    if (!byCode.has(code)) {
      const rawName = String(row['路線名'] || '').replace(/<[^>]+>/g, '').trim();
      byCode.set(code, {
        code,
        name: LINE_NAMES[code] || rawName.replace(/^【.*?】/, '').replace(/※.*$/, '') || code,
        stationsMap: new Map(),
        urls: new Map(),
      });
    }
    const line = byCode.get(code);
    if (!line.stationsMap.has(idx)) line.stationsMap.set(idx, stationName);
    const key = `${code}-${idx}|d${d}|dw${dw}`;
    if (!line.urls.has(key)) {
      line.urls.set(key, {
        slCode: `${code}-${idx}`,
        index: idx,
        d,
        dw,
        directionText: String(row['方面名'] || '').replace(/\s+/g, ' ').trim(),
      });
    }
  }
  return [...byCode.values()]
    .sort((a, b) => Number(a.code) - Number(b.code))
    .map((line) => ({
      code: line.code,
      name: line.name,
      stations: [...line.stationsMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([index, name]) => ({slCode: `${line.code}-${index}`, index, name})),
      urls: [...line.urls.values()].sort(
        (a, b) => a.slCode.localeCompare(b.slCode) || a.d - b.d || a.dw - b.dw,
      ),
    }));
}

async function scrapeLine(line, log) {
  fs.mkdirSync(LINES_DIR, {recursive: true});
  const outFile = path.join(LINES_DIR, `${line.code}.json`);
  if (!FORCE && fs.existsSync(outFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      if (prev && prev.complete !== false && Array.isArray(prev.departures)) {
        log(`line ${line.code} (${line.name}): reuse ${prev.departures.length} departures`);
        return prev;
      }
    } catch {}
  }
  const stationNames = new Map(line.stations.map((s) => [s.slCode, s.name]));
  const departures = [];
  const failures = [];
  let complete = true;
  for (const u of line.urls) {
    const url = `${BASE}T5?USR=PC&slCode=${u.slCode}&d=${u.d}&dw=${u.dw}`;
    const file = `T5_${cacheName(u.slCode)}_d${u.d}_dw${u.dw}.html`;
    let html;
    try {
      html = decodeEki(await fetchBytes(file, url));
    } catch (e) {
      if (e instanceof BudgetError) {
        complete = false;
        log(`budget exhausted during line ${line.code}`);
        break;
      }
      failures.push({stage: 'T5', lineCode: line.code, url, error: e.message});
      complete = false;
      continue;
    }
    const rows = parseT5Departures(html);
    const stationName = stationNames.get(u.slCode) || '';
    for (const d of rows) {
      departures.push({
        lineCode: line.code,
        lineName: line.name,
        slCode: u.slCode,
        stationIndex: u.index,
        stationName,
        dw: u.dw,
        d: u.d,
        directionText: u.directionText,
        tx: d.tx,
        sf: d.sf,
        timeParam: d.timeParam,
        hour: d.hour,
        minute: d.minute,
        depMinutes: d.depMinutes,
        depTime: fmtMin(d.depMinutes),
        destAbbr: d.destAbbr,
        trainClass: d.trainClass,
        t7url: new URL(d.href, BASE).href,
      });
    }
  }
  const out = {
    code: line.code,
    name: line.name,
    stations: line.stations.map((s) => ({slCode: s.slCode, index: s.index, name: s.name})),
    departures,
    failures,
    complete,
  };
  fs.writeFileSync(outFile, JSON.stringify(out), 'utf8');
  log(
    `line ${line.code} (${line.name}): ${line.stations.length} stations, ${departures.length} departures, failures ${failures.length}, complete=${complete}`,
  );
  return out;
}

function aggregateOutput(log) {
  fs.mkdirSync(LINES_DIR, {recursive: true});
  const files = fs
    .readdirSync(LINES_DIR)
    .filter((f) => /^\d+\.json$/.test(f))
    .sort();
  const lines = [];
  const departures = [];
  const failures = [];
  const incompleteLines = [];
  const warnings = [];
  for (const f of files) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(LINES_DIR, f), 'utf8'));
      if (!d || !d.code) continue;
      lines.push({code: d.code, name: d.name, stations: d.stations});
      for (const x of d.departures || []) departures.push(x);
      for (const x of d.failures || []) failures.push(x);
      if (d.complete === false) incompleteLines.push(d.code);
    } catch (e) {
      warnings.push({file: f, error: e.message});
    }
  }
  lines.sort((a, b) => Number(a.code) - Number(b.code));
  const trainKeys = new Set(departures.map((d) => `${d.dw}|${d.tx}`));
  const out = {
    generatedAt: new Date().toISOString(),
    source: {
      timetableIndex: 'https://www.kintetsu.co.jp/tetsudo/zenekijikoku.html',
      timetableJson: KINTETSU_META_URL,
      stationJson: 'https://www.kintetsu.co.jp/common/rn/json/station.json',
      t5: `${BASE}T5?USR=PC&slCode=<slCode>&d=<d>&dw=<0|1>`,
      note: 'Shift_JIS pages cached under transit/nagoya/raw/kintetsu/cache/; original T7 data not re-fetched',
    },
    requests: {used: reqCount, max: MAX_REQUESTS, stoppedEarly: budgetHit},
    lines,
    departures,
    failures,
    incompleteLines,
    warnings,
    stats: {
      lines: lines.length,
      stations: lines.reduce((a, l) => a + l.stations.length, 0),
      departures: departures.length,
      uniqueTrainKeys: trainKeys.size,
      stopNames: new Set(departures.map((d) => d.stationName)).size,
    },
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out), 'utf8');
  fs.writeFileSync(
    LINES_INDEX_FILE,
    JSON.stringify({
      generatedAt: out.generatedAt,
      lines: lines.map((l) => ({code: l.code, name: l.name, stations: l.stations})),
    }),
    'utf8',
  );
  log('wrote', OUT_FILE, `(${(fs.statSync(OUT_FILE).size / 1e6).toFixed(2)} MB)`);
  log(JSON.stringify(out.stats, null, 2));
  log(`requests used: ${reqCount}/${MAX_REQUESTS}`);
  if (failures.length) log(`failures: ${failures.length} (see JSON)`);
  if (incompleteLines.length) log(`incomplete lines: ${incompleteLines.join(', ')}`);
  if (warnings.length) log(`warnings: ${JSON.stringify(warnings)}`);
}

async function main() {
  fs.mkdirSync(CACHE_DIR, {recursive: true});
  fs.mkdirSync(LINES_DIR, {recursive: true});
  const log = (...a) => console.log(...a);
  const rows = await loadTimetableMeta(log);
  const allLines = buildLineMetadata(rows);
  const allCodes = allLines.map((l) => l.code);
  const requested = REQUESTED_CODES
    ? new Set(
        REQUESTED_CODES.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : new Set(allCodes);
  for (const code of requested) {
    if (!allCodes.includes(code)) log(`warning: requested line code ${code} not found in metadata`);
  }
  log(
    `Kintetsu scrape: requested=${[...requested].join(',')} railLines=${allCodes.length} req=${reqCount}/${MAX_REQUESTS}`,
  );
  for (const line of allLines) {
    if (!requested.has(line.code)) continue;
    if (budgetHit) {
      log(`budget exhausted before line ${line.code}; stopping`);
      break;
    }
    await scrapeLine(line, log);
  }
  aggregateOutput(log);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
