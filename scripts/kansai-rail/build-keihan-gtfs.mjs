#!/usr/bin/env node
// Build a Keihan Electric Railway GTFS feed from official Keihan timetable PDFs.
//
// Sources:
//   https://www.keihan.co.jp/traffic/time-fare/time.html
//   full-train matrix PDFs: /traffic/time-fare/pdf/time01-1.pdf ... time03-4.pdf
//   per-station 大津線 PDFs: /traffic/station/assets/pdf/time/*.pdf
//
// The PDFs are cached under transit/kansai/raw/keihan/ (gitignored).
// All PDF parsing is done by scripts/kansai-rail/parse_keihan_pdfs.py (PyMuPDF).

import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {ROOT, fetchCached, writeFeed} from '../tokai-rail/lib.mjs';
import {resolveStationSequence, distanceKm} from '../tokai-rail/coord-utils.mjs';

const SITE = 'https://www.keihan.co.jp';
const TIME_PAGE = `${SITE}/traffic/time-fare/time.html`;
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'keihan');
const HTML_PATH = path.join(RAW, 'html', 'time.html');
const FULL_DIR = path.join(RAW, 'pdf', 'full');
const OTSU_DIR = path.join(RAW, 'pdf', 'otsu');
const PARSED_DIR = path.join(RAW, 'parsed');
const REPORT_PATH = path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'keihan-build.json');
const PY_HELPER = path.join(ROOT, 'scripts', 'kansai-rail', 'parse_keihan_pdfs.py');
const SYMBOL_TEMPLATES = path.join(ROOT, 'scripts', 'kansai-rail', 'keihan-otsu-symbols.json');
const RETRIEVAL_DATE = '2026-12-24';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPolite(url, file, opts = {}) {
  const existed = fs.existsSync(file) && fs.statSync(file).size > 20;
  const data = await fetchCached(url, file, opts);
  if (!existed) await sleep(220);
  return data;
}

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function cleanText(s) {
  return decodeEntities(String(s ?? '').replace(/<[^>]+>/g, '')).replace(/[\s　]+/g, '').trim();
}

function cleanStationName(s) {
  return decodeEntities(String(s ?? '').replace(/<[^>]+>/g, ''))
    .normalize('NFKC')
    .replace(/[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu, '')
    .replace(/[\s　]+/g, '')
    .trim();
}

function norm(s) {
  return cleanStationName(s).normalize('NFKC').replace(/ヶ/g, 'ケ').replace(/衹/g, '祇');
}

function parseTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim());
  if (!m) throw new Error(`invalid time: ${t}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtMin(v) {
  const m = Math.round(v);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Landing page parsing
// ---------------------------------------------------------------------------

const LINE_NAMES = ['京阪本線・鴨東線', '中之島線', '交野線', '宇治線', '京津線', '石山坂本線'];
const OTSU_LINES = new Set(['京津線', '石山坂本線']);

function parseLandingPage(html) {
  const stationsByLine = new Map();
  for (const l of LINE_NAMES) stationsByLine.set(l, new Map());
  const otsuLinks = {};
  const sections = html.split(/(?=<h2[\s>])/i).slice(1);
  for (const sec of sections) {
    const hm = /^<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(sec);
    if (!hm) continue;
    const line = cleanText(hm[1]);
    if (!LINE_NAMES.includes(line)) continue;
    const lineMap = stationsByLine.get(line);
    const itemRe = /<div class="cmn-station-guide__item-v2">([\s\S]*?)(?=<div class="cmn-station-guide__item-v2">|<h2|$)/gi;
    let im;
    while ((im = itemRe.exec(sec))) {
      const it = im[1];
      const codeM = /__numbering__route">([^<]*)<\/span>\s*<span class="cmn-station-guide__numbering__number">([^<]*)</.exec(it);
      const nameM = /__heading__name">([\s\S]*?)<\/a>/.exec(it) || /__heading__name">([^<]+)/.exec(it);
      if (!nameM) continue;
      const name = cleanStationName(nameM[1]);
      let code = '';
      if (codeM) {
        code = cleanText(codeM[1]) + cleanText(codeM[2]).padStart(2, '0');
      }
      if (code && !lineMap.has(code)) lineMap.set(code, {code, name});
      const dtRe = /<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi;
      let dm;
      while ((dm = dtRe.exec(it))) {
        const dirLabel = cleanText(dm[1]);
        const dd = dm[2];
        const aRe = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let am;
        while ((am = aRe.exec(dd))) {
          const href = am[1];
          const fm = /\/traffic\/station\/assets\/pdf\/time\/(\d+)\.pdf/.exec(href);
          if (!fm) continue;
          const fn = `${fm[1]}.pdf`;
          const label = cleanText(am[2]);
          const service = label.includes('平日') ? 'weekday' : (label.includes('土') || label.includes('休') ? 'holiday' : null);
          if (!service || !OTSU_LINES.has(line)) continue;
          if (name === '御陵') continue;
          otsuLinks[fn] = {station: name, dir: dirLabel, service, line, url: href};
        }
      }
    }
  }
  return {stationsByLine, otsuLinks};
}

// ---------------------------------------------------------------------------
// Otsu-line trip reconstruction (departure tables + destination symbols)
// ---------------------------------------------------------------------------

const SYMBOL_CONNECT = new Set(['circle', 'triangle', 'square', 'diamond']);

function alignGroup(active, deps) {
  // active: trip objects with .last, sorted by last
  // deps: departure objects with .minute, sorted by minute
  if (!active.length) {
    return {pairs: [], unmatchedActive: [], unmatchedDeps: deps.map((_, j) => j), offset: 0, tol: 0};
  }
  if (!deps.length) {
    return {pairs: [], unmatchedActive: active.map((_, i) => i), unmatchedDeps: [], offset: 0, tol: 0};
  }
  let best = null;
  for (let off = 1; off <= 15; off++) {
    for (const tol of [1, 2, 3]) {
      let i = 0;
      const pairs = [];
      let err = 0;
      const usedA = new Set();
      const usedD = new Set();
      for (let j = 0; j < deps.length; j++) {
        const dm = deps[j].minute;
        while (i < active.length && dm - active[i].last > off + tol) i++;
        if (i >= active.length) break;
        const diff = dm - active[i].last;
        if (diff >= off - tol && diff <= off + tol) {
          pairs.push([i, j]);
          usedA.add(i);
          usedD.add(j);
          err += Math.abs(diff - off);
          i++;
        }
      }
      const key = [pairs.length, -err, -tol];
      if (
        !best ||
        key[0] > best.key[0] ||
        (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))
      ) {
        best = {key, pairs, usedA, usedD, off, tol};
      }
    }
  }
  return {
    pairs: best.pairs.map(([i, j]) => ({activeIndex: i, depIndex: j})),
    unmatchedActive: active.map((_, i) => i).filter((i) => !best.usedA.has(i)),
    unmatchedDeps: deps.map((_, j) => j).filter((j) => !best.usedD.has(j)),
    offset: best.off,
    tol: best.tol,
  };
}

function reconstructLinear({stationNames, positions, terminal, getDepsAt, routeId, service, directionId, emitTrip, stats, segFallback = {}}) {
  let tripSeq = 0;
  const active = [];
  const segDiffs = new Map();
  const allDiffs = [];

  function segMedian(pos) {
    const arr = segDiffs.get(pos);
    if (arr && arr.length) return median(arr);
    if (segFallback[pos] != null) return segFallback[pos];
    if (allDiffs.length) return median(allDiffs);
    return 2;
  }

  function closeAt(trip, pos) {
    if (trip.closed) return;
    if (trip.lastPos === pos) {
      // shouldn't normally happen: don't duplicate arrival at same stop
    } else {
      const med = segMedian(pos);
      let arr = Math.round(trip.last + med);
      if (arr <= trip.last) arr = trip.last + 1;
      trip.stops.push({pos, minutes: arr});
    }
    trip.closed = true;
    emitTrip({
      routeId,
      service,
      directionId,
      stops: trip.stops.map((s) => ({stopId: stationNames[s.pos].stopId, minutes: s.minutes})),
      headsign: stationNames[pos].name,
      source: trip.source,
    });
  }

  for (let step = 0; step < positions.length; step++) {
    const pos = positions[step];
    const rawDeps = getDepsAt(pos).map((d) => ({...d})).sort((a, b) => a.minute - b.minute || a.dest - b.dest);
    const deps = rawDeps.filter((d) => {
      const ahead = directionId === 0 ? d.dest > pos : d.dest < pos;
      if (!ahead) {
        stats.invalidDeps = (stats.invalidDeps || 0) + 1;
        return false;
      }
      return true;
    });
    const ending = active.filter((t) => t.dest === pos);
    const continuing = active.filter((t) => t.dest !== pos);
    const ag = groupBy(continuing, (t) => t.dest);
    const dg = groupBy(deps, (d) => d.dest);
    const destKeys = new Set([...ag.keys(), ...dg.keys()]);
    const pendingClose = [];
    const matchedDiffs = [];
    for (const dest of destKeys) {
      const at = (ag.get(dest) || []).slice().sort((a, b) => a.last - b.last);
      const dt = (dg.get(dest) || []).slice().sort((a, b) => a.minute - b.minute);
      const res = alignGroup(at, dt);
      for (const {activeIndex, depIndex} of res.pairs) {
        const t = at[activeIndex];
        const d = dt[depIndex];
        matchedDiffs.push(d.minute - t.last);
        t.stops.push({pos, minutes: d.minute});
        t.last = d.minute;
        t.lastPos = pos;
      }
      for (const di of res.unmatchedDeps) {
        const d = dt[di];
        tripSeq++;
        active.push({
          id: tripSeq,
          dest: dest,
          last: d.minute,
          lastPos: pos,
          stops: [{pos, minutes: d.minute}],
          closed: false,
          source: d.source,
        });
        stats.newAt[pos] = (stats.newAt[pos] || 0) + 1;
      }
      for (const ai of res.unmatchedActive) {
        pendingClose.push(at[ai]);
      }
    }
    if (matchedDiffs.length) {
      segDiffs.set(pos, matchedDiffs);
      allDiffs.push(...matchedDiffs);
    }
    for (const t of ending) closeAt(t, pos);
    for (const t of pendingClose) {
      if (!t.closed) {
        stats.unmatchedActive = (stats.unmatchedActive || 0) + 1;
        stats.closedAtPos = stats.closedAtPos || {};
        stats.closedAtPos[pos] = (stats.closedAtPos[pos] || 0) + 1;
        closeAt(t, pos);
      }
    }
    // drop closed trips from active
    for (let i = active.length - 1; i >= 0; i--) if (active[i].closed) active.splice(i, 1);
  }
  for (const t of active) {
    if (t.closed) continue;
    closeAt(t, t.dest);
  }
  return segDiffs;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(path.dirname(HTML_PATH), {recursive: true});
  fs.mkdirSync(FULL_DIR, {recursive: true});
  fs.mkdirSync(OTSU_DIR, {recursive: true});
  fs.mkdirSync(PARSED_DIR, {recursive: true});
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});

  // 1. landing page + related PDFs (cached)
  const html = await fetchPolite(TIME_PAGE, HTML_PATH);
  const landing = parseLandingPage(html);

  const MATRIX_FILES = [
    {name: 'time01-1', line: 'main', service: 'weekday', up: true},
    {name: 'time01-2', line: 'main', service: 'weekday', up: false},
    {name: 'time01-3', line: 'main', service: 'holiday', up: true},
    {name: 'time01-4', line: 'main', service: 'holiday', up: false},
    {name: 'time02-1', line: 'katano', service: 'weekday', up: true},
    {name: 'time02-2', line: 'katano', service: 'weekday', up: false},
    {name: 'time02-3', line: 'katano', service: 'holiday', up: true},
    {name: 'time02-4', line: 'katano', service: 'holiday', up: false},
    {name: 'time03-1', line: 'uji', service: 'weekday', up: true},
    {name: 'time03-2', line: 'uji', service: 'weekday', up: false},
    {name: 'time03-3', line: 'uji', service: 'holiday', up: true},
    {name: 'time03-4', line: 'uji', service: 'holiday', up: false},
  ];
  for (const f of MATRIX_FILES) {
    await fetchPolite(`${SITE}/traffic/time-fare/pdf/${f.name}.pdf`, path.join(FULL_DIR, `${f.name}.pdf`), {binary: true});
  }
  for (const [fn, meta] of Object.entries(landing.otsuLinks)) {
    await fetchPolite(`${SITE}${meta.url}`, path.join(OTSU_DIR, fn), {binary: true});
  }

  // 2. parse PDFs with PyMuPDF helper
  const matrixManifestPath = path.join(PARSED_DIR, 'matrix-manifest.json');
  const matrixParsedPath = path.join(PARSED_DIR, 'matrix-parsed.json');
  const otsuManifestPath = path.join(PARSED_DIR, 'otsu-manifest.json');
  const otsuParsedPath = path.join(PARSED_DIR, 'otsu-parsed.json');
  fs.writeFileSync(
    matrixManifestPath,
    JSON.stringify(
      MATRIX_FILES.map((f) => ({
        name: f.name,
        path: path.join(FULL_DIR, `${f.name}.pdf`),
        line: f.line,
        service: f.service,
      })),
      null,
      1,
    ),
  );
  const otsuManifest = {};
  for (const [fn, meta] of Object.entries(landing.otsuLinks)) {
    otsuManifest[fn] = {...meta, path: path.join(OTSU_DIR, fn)};
  }
  fs.writeFileSync(otsuManifestPath, JSON.stringify(otsuManifest, null, 1));

  execFileSync('python3', [PY_HELPER, 'matrix', matrixManifestPath, matrixParsedPath], {stdio: 'pipe'});
  execFileSync('python3', [PY_HELPER, 'otsu', otsuManifestPath, SYMBOL_TEMPLATES, otsuParsedPath], {stdio: 'pipe'});
  const matrixParsed = JSON.parse(fs.readFileSync(matrixParsedPath, 'utf8'));
  const otsuParsed = JSON.parse(fs.readFileSync(otsuParsedPath, 'utf8'));

  // 3. official station lists (from landing page)
  const stationLists = {
    KEIHAN_MAIN: [...landing.stationsByLine.get('京阪本線・鴨東線').values()],
    KEIHAN_NAKANOSHIMA: [],
    KEIHAN_KATANO: [...landing.stationsByLine.get('交野線').values()],
    KEIHAN_UJI: [...landing.stationsByLine.get('宇治線').values()],
    KEIHAN_KEISHIN: [...landing.stationsByLine.get('京津線').values()],
    KEIHAN_ISHIYAMA: [...landing.stationsByLine.get('石山坂本線').values()],
  };
  // 中之島線 = 中之島 → 渡辺橋 → 大江橋 → なにわ橋 → 天満橋 (shared KH03)
  const nakaCodes = [...landing.stationsByLine.get('中之島線').values()].map((s) => s.code);
  const mainTenman = stationLists.KEIHAN_MAIN.find((s) => s.code === 'KH03');
  for (const code of nakaCodes) {
    const s = landing.stationsByLine.get('中之島線').get(code);
    stationLists.KEIHAN_NAKANOSHIMA.push({code: s.code, name: s.name});
  }
  stationLists.KEIHAN_NAKANOSHIMA.push({code: mainTenman.code, name: mainTenman.name});

  // sanity check official station counts / order
  const EXPECTED_COUNTS = {
    KEIHAN_MAIN: 42,
    KEIHAN_NAKANOSHIMA: 5,
    KEIHAN_KATANO: 8,
    KEIHAN_UJI: 8,
    KEIHAN_KEISHIN: 6,
    KEIHAN_ISHIYAMA: 21,
  };
  for (const [rid, list] of Object.entries(stationLists)) {
    if (list.length !== EXPECTED_COUNTS[rid]) {
      throw new Error(`official station count mismatch ${rid}: got ${list.length}, expected ${EXPECTED_COUNTS[rid]}`);
    }
  }
  // 京津線 order from HTML currently 京阪山科 → びわ湖浜大津 (matches official numbering OT31→OT12)
  // 石山坂本線 order from HTML 坂本比叡山口 → 石山寺 (matches OT21→OT01)

  // 4. coordinates (OSM index via tokai coord-utils)
  const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json'), 'utf8'));
  const osmIdx = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!osmIdx.has(k)) osmIdx.set(k, []);
    osmIdx.get(k).push(o);
  }
  const KEIHAN_RE = /京阪電気鉄道|京阪/;
  const EXTRA_COORDS = {}; // filled below if an OSM name has a known different spelling
  function candidatesFor(name) {
    const k = norm(name);
    if (EXTRA_COORDS[k]) return [{lat: EXTRA_COORDS[k][0], lon: EXTRA_COORDS[k][1]}];
    const all = osmIdx.get(k) || [];
    const kei = all.filter((c) => KEIHAN_RE.test(`${c.operator || ''} ${c.network || ''}`));
    if (kei.length) return kei;
    // Fallback: avoid same-name subway / monorail / other-company stations when
    // plain railway station candidates exist (e.g. 京橋, 北浜, 門真市).
    const plain = all.filter((c) => {
      const kind = String(c.station || c.subway || '').toLowerCase();
      if (kind === 'subway' || kind === 'monorail' || c.subway === 'yes') return false;
      if (c.operator && !KEIHAN_RE.test(c.operator)) return false;
      return true;
    });
    return plain.length ? plain : all;
  }

  const ANCHORS = {
    KEIHAN_MAIN: [34.6926, 135.5013], // 淀屋橋
    KEIHAN_NAKANOSHIMA: [34.6921, 135.4916], // 中之島
    KEIHAN_KATANO: [34.8163, 135.6504], // 枚方市
    KEIHAN_UJI: [34.9262, 135.7603], // 中書島
    KEIHAN_KEISHIN: [34.9921, 135.8166], // 京阪山科
    KEIHAN_ISHIYAMA: [35.0705, 135.8713], // 坂本比叡山口
  };
  const sharedCoords = new Map();
  const coordPicks = [];
  const routeStations = {};
  const routeMaxGapKm = {};
  for (const rid of Object.keys(stationLists)) {
    const names = stationLists[rid].map((s) => s.name);
    for (const n of names) {
      if (!candidatesFor(n).length) {
        throw new Error(`Unresolved Keihan station coordinate: ${rid} ${n}`);
      }
    }
    const anchor = {lat: ANCHORS[rid][0], lon: ANCHORS[rid][1]};
    const {byName, picks} = resolveStationSequence(names, candidatesFor, {
      anchor,
      maxJumpKm: 8,
      shared: sharedCoords,
      keyOf: norm,
    });
    for (const p of picks) {
      if (p.candidates > 1) coordPicks.push({routeId: rid, ...p});
    }
    let maxGap = 0;
    routeStations[rid] = stationLists[rid].map((s, i) => {
      const c = byName.get(s.name);
      const st = {
        code: s.code,
        stopId: `KEIHAN_${s.code}`,
        name: s.name,
        lat: c.lat,
        lon: c.lon,
        idx: i,
      };
      if (i > 0) {
        const prev = byName.get(stationLists[rid][i - 1].name);
        const d = distanceKm({lat: prev.lat, lon: prev.lon}, {lat: st.lat, lon: st.lon});
        if (d > maxGap) maxGap = d;
      }
      return st;
    });
    routeMaxGapKm[rid] = Math.round(maxGap * 100) / 100;
  }

  // Stop list: unique station codes across all routes
  const stopById = new Map();
  for (const rid of Object.keys(routeStations)) {
    for (const s of routeStations[rid]) {
      if (stopById.has(s.stopId)) {
        const ex = stopById.get(s.stopId);
        if (ex.name !== s.name) throw new Error(`stop name conflict ${s.stopId}: ${ex.name} vs ${s.name}`);
        if (Math.abs(ex.lat - s.lat) > 1e-6 || Math.abs(ex.lon - s.lon) > 1e-6) {
          throw new Error(`stop coordinate conflict ${s.stopId}`);
        }
      } else {
        stopById.set(s.stopId, {id: s.stopId, name: s.name, lat: s.lat, lon: s.lon, code: s.code});
      }
    }
  }
  const stopList = [...stopById.values()].map((s) => ({id: s.id, name: s.name, lat: s.lat, lon: s.lon}));

  const routeMeta = {
    KEIHAN_MAIN: {
      shortName: '京阪本線・鴨東線',
      longName: '京阪本線・鴨東線（淀屋橋〜出町柳）',
    },
    KEIHAN_NAKANOSHIMA: {
      shortName: '中之島線',
      longName: '中之島線（中之島〜天満橋）',
    },
    KEIHAN_KATANO: {shortName: '交野線', longName: '交野線（枚方市〜私市）'},
    KEIHAN_UJI: {shortName: '宇治線', longName: '宇治線（中書島〜宇治）'},
    KEIHAN_KEISHIN: {shortName: '京津線', longName: '京津線（京阪山科〜びわ湖浜大津）'},
    KEIHAN_ISHIYAMA: {shortName: '石山坂本線', longName: '石山坂本線（坂本比叡山口〜石山寺）'},
  };
  const routes = Object.keys(routeMeta).map((rid) => ({
    id: rid,
    agencyId: 'keihan',
    agencyName: '京阪電気鉄道',
    agencyUrl: 'https://www.keihan.co.jp/',
    shortName: routeMeta[rid].shortName,
    longName: routeMeta[rid].longName,
    routeType: 2,
  }));
  const routeStationsById = routeStations;
  const routeNameIdx = {};
  const routeNameStop = {};
  for (const rid of Object.keys(routeStationsById)) {
    routeNameIdx[rid] = new Map(routeStationsById[rid].map((s) => [s.name, s.idx]));
    routeNameStop[rid] = new Map(routeStationsById[rid].map((s) => [s.name, s.stopId]));
  }

  // 5. build trips
  const trips = [];
  const tripCounters = new Map();
  const routeStats = {};
  for (const rid of Object.keys(routeMeta)) {
    routeStats[rid] = {
      routeId: rid,
      name: routeMeta[rid].shortName,
      stations: routeStationsById[rid].length,
      stationNames: routeStationsById[rid].map((s) => s.name),
      trips: {weekday: 0, holiday: 0},
      byDirection: {
        weekday_0: 0, weekday_1: 0, holiday_0: 0, holiday_1: 0,
      },
      stopTimes: 0,
      sources: {},
    };
  }
  function emitTrip({routeId, service, directionId, stops, headsign, source}) {
    const key = `${routeId}|${service}|${directionId}`;
    const n = (tripCounters.get(key) || 0) + 1;
    tripCounters.set(key, n);
    const id = `${routeId}_${service}_${directionId}_${String(n).padStart(4, '0')}`;
    const trip = {
      routeId,
      serviceId: `keihan_${service}`,
      id,
      directionId: String(directionId),
      headsign,
      stops,
      source: source || '',
    };
    trips.push(trip);
    const rs = routeStats[routeId];
    rs.trips[service]++;
    rs.byDirection[`${service}_${directionId}`]++;
    rs.stopTimes += stops.length;
    if (source) {
      const sk = String(source).split(':')[0];
      rs.sources[sk] = (rs.sources[sk] || 0) + 1;
    }
    return trip;
  }

  // ---- 5a. matrix PDFs (main + nakanoshima, katano, uji) ----
  const MATRIX_META_BY_NAME = new Map(MATRIX_FILES.map((f) => [f.name, f]));
  const NAKA_SET = new Set(['中之島', '渡辺橋', '大江橋', 'なにわ橋']);
  const MAIN_SET = new Set(routeStationsById.KEIHAN_MAIN.map((s) => s.name));
  const splitStats = {
    nakanoshimaBranchColumns: 0,
    splitColumns: 0,
    splitSegments: 0,
    droppedSegments: 0,
    skippedColumns: 0,
    mainDirectionMismatch: 0,
  };
  const matrixStats = {};
  const badMatrixColumns = [];

  function columnToStops(col) {
    if (!col.stops.length) return [];
    const firstH = Number(col.stops[0].time.split(':')[0]);
    const add = firstH < 4 ? 1440 : 0;
    const out = [];
    let prev = null;
    for (const st of col.stops) {
      let v = parseTime(st.time) + add;
      if (prev !== null && v < prev - 600) v += 1440;
      out.push({name: st.name, minutes: v});
      prev = v;
    }
    return out;
  }
  function checkRouteOrder(routeId, stops) {
    const idxMap = routeNameIdx[routeId];
    const idxs = [];
    for (const s of stops) {
      if (!idxMap.has(s.name)) return {ok: false, reason: `unknown station ${s.name}`};
      idxs.push(idxMap.get(s.name));
    }
    let inc = true;
    let dec = true;
    for (let i = 1; i < idxs.length; i++) {
      if (idxs[i] <= idxs[i - 1]) inc = false;
      if (idxs[i] >= idxs[i - 1]) dec = false;
    }
    if (!inc && !dec) return {ok: false, reason: 'non-monotone station order'};
    if (idxs.length >= 2 && idxs[0] === idxs[idxs.length - 1]) return {ok: false, reason: 'duplicate stations'};
    return {ok: true, directionId: inc ? 0 : 1, idxs};
  }
  function mapStopsToIds(routeId, stops) {
    const m = routeNameStop[routeId];
    return stops.map((s) => ({stopId: m.get(s.name), minutes: s.minutes}));
  }

  for (const f of MATRIX_FILES) {
    const parsed = matrixParsed[f.name];
    if (!parsed) throw new Error(`missing matrix parse for ${f.name}`);
    matrixStats[f.name] = {
      revision: parsed.revision,
      columns: parsed.columns.length,
      anomalies: parsed.anomalies.length,
    };
    let colIdx = 0;
    for (const col of parsed.columns) {
      colIdx++;
      const stops = columnToStops(col);
      const src = `${f.name}:${colIdx}`;
      if (stops.length < 2) {
        splitStats.skippedColumns++;
        if (badMatrixColumns.length < 30) badMatrixColumns.push({source: src, reason: 'fewer than 2 stops'});
        continue;
      }
      if (f.line === 'main') {
        const names = stops.map((s) => s.name);
        const hasNaka = names.some((n) => NAKA_SET.has(n));
        const hasMain = names.some((n) => MAIN_SET.has(n) && n !== '天満橋');
        const segments = [];
        if (!hasNaka) {
          segments.push({routeId: 'KEIHAN_MAIN', stops});
        } else if (hasMain) {
          splitStats.nakanoshimaBranchColumns++;
          splitStats.splitColumns++;
          const tIdx = names.indexOf('天満橋');
          if (tIdx < 0) {
            splitStats.skippedColumns++;
            if (badMatrixColumns.length < 30) badMatrixColumns.push({source: src, reason: 'branch column without 天満橋'});
            continue;
          }
          if (f.up) {
            segments.push({routeId: 'KEIHAN_NAKANOSHIMA', stops: stops.slice(0, tIdx + 1)});
            segments.push({routeId: 'KEIHAN_MAIN', stops: stops.slice(tIdx)});
          } else {
            segments.push({routeId: 'KEIHAN_MAIN', stops: stops.slice(0, tIdx + 1)});
            segments.push({routeId: 'KEIHAN_NAKANOSHIMA', stops: stops.slice(tIdx)});
          }
        } else {
          // branch-only column (e.g. 中之島→天満橋 or 天満橋→中之島)
          splitStats.nakanoshimaBranchColumns++;
          segments.push({routeId: 'KEIHAN_NAKANOSHIMA', stops});
        }
        for (const seg of segments) {
          if (seg.stops.length < 2) {
            splitStats.droppedSegments++;
            continue;
          }
          const chk = checkRouteOrder(seg.routeId, seg.stops);
          if (!chk.ok) {
            if (badMatrixColumns.length < 30) badMatrixColumns.push({source: src, reason: `${seg.routeId}: ${chk.reason}`});
            splitStats.skippedColumns++;
            continue;
          }
          if (hasMain && hasNaka) splitStats.splitSegments++;
          emitTrip({
            routeId: seg.routeId,
            service: f.service,
            directionId: chk.directionId,
            stops: mapStopsToIds(seg.routeId, seg.stops),
            headsign: seg.stops.at(-1).name,
            source: src,
          });
        }
      } else {
        const routeId = f.line === 'katano' ? 'KEIHAN_KATANO' : 'KEIHAN_UJI';
        const chk = checkRouteOrder(routeId, stops);
        if (!chk.ok) {
          splitStats.skippedColumns++;
          if (badMatrixColumns.length < 30) badMatrixColumns.push({source: src, reason: `${routeId}: ${chk.reason}`});
          continue;
        }
        emitTrip({
          routeId,
          service: f.service,
          directionId: chk.directionId,
          stops: mapStopsToIds(routeId, stops),
          headsign: stops.at(-1).name,
          source: src,
        });
      }
    }
  }

  // ---- 5b. Otsu-line departures (京津線 / 石山坂本線) ----
  const otsuIndex = new Map();
  for (const v of Object.values(otsuParsed)) {
    const m = v.meta;
    const key = `${m.line}|${m.station}|${m.dir}|${m.service}`;
    otsuIndex.set(key, v.departures);
  }
  function getOtsuDeps(line, station, dir, service) {
    return otsuIndex.get(`${line}|${station}|${dir}|${service}`) || [];
  }
  const otsuStats = {filesParsed: Object.keys(otsuParsed).length, departures: 0, modes: {text: 0, glyph: 0}, maxDigitDist: 0, warnings: []};
  for (const v of Object.values(otsuParsed)) {
    otsuStats.departures += v.departures.length;
    otsuStats.modes[v.mode] = (otsuStats.modes[v.mode] || 0) + 1;
    otsuStats.maxDigitDist = Math.max(otsuStats.maxDigitDist, v.maxDigitDist || 0);
  }

  // KEIHAN_KEISHIN route order: 京阪山科(0) → 四宮(1) → 追分(2) → 大谷(3) → 上栄町(4) → びわ湖浜大津(5)
  const KEISHIN_NAMES = routeStationsById.KEIHAN_KEISHIN.map((s) => s.name);
  const KEISHIN_STOP_META = routeStationsById.KEIHAN_KEISHIN.map((s) => ({name: s.name, stopId: s.stopId}));
  const keishinStats = {};
  for (const service of ['weekday', 'holiday']) {
    // down: 京阪山科 → びわ湖浜大津 (direction_id 0)
    {
      const stats = {newAt: {}, unmatchedActive: 0};
      const positions = [0, 1, 2, 3, 4]; // 京阪山科..上栄町 (びわ湖 terminal has no departure table)
      const getDepsAt = (pos) =>
        getOtsuDeps('京津線', KEISHIN_NAMES[pos], 'びわ湖浜大津方面', service).map((d) => ({
          minute: d.minute,
          dest: 5,
          source: `keishin-down:${KEISHIN_NAMES[pos]}:${d.hour}:${d.min}`,
        }));
      for (const pos of positions) {
        if (!getOtsuDeps('京津線', KEISHIN_NAMES[pos], 'びわ湖浜大津方面', service).length) {
          throw new Error(`missing Keishin down table: ${KEISHIN_NAMES[pos]} ${service}`);
        }
      }
      reconstructLinear({
        stationNames: KEISHIN_STOP_META,
        positions,
        terminal: 5,
        getDepsAt,
        routeId: 'KEIHAN_KEISHIN',
        service,
        directionId: 0,
        emitTrip,
        stats,
      });
      keishinStats[`down_${service}`] = stats;
    }
    // up: びわ湖浜大津 → 京阪山科 (direction_id 1); 京阪山科 is the truncated terminal
    {
      const stats = {newAt: {}, unmatchedActive: 0};
      const positions = [5, 4, 3, 2, 1]; // びわ湖浜大津..四宮; 京阪山科 = terminal 0
      const getDepsAt = (pos) =>
        getOtsuDeps('京津線', KEISHIN_NAMES[pos], '太秦天神川方面', service).map((d) => ({
          minute: d.minute,
          dest: 0,
          source: `keishin-up:${KEISHIN_NAMES[pos]}:${d.hour}:${d.min}`,
        }));
      for (const pos of positions) {
        if (!getOtsuDeps('京津線', KEISHIN_NAMES[pos], '太秦天神川方面', service).length) {
          throw new Error(`missing Keishin up table: ${KEISHIN_NAMES[pos]} ${service}`);
        }
      }
      // The 京阪山科 太秦天神川方面 table lies beyond our truncated line, but its
      // departure times let us estimate the 四宮→京阪山科 segment run time.
      const shimiyaDeps = getOtsuDeps('京津線', KEISHIN_NAMES[1], '太秦天神川方面', service)
        .map((d) => d.minute).sort((a, b) => a - b);
      const beyondDeps = getOtsuDeps('京津線', '京阪山科', '太秦天神川方面', service)
        .map((d) => d.minute).sort((a, b) => a - b);
      let terminalSegMedian = null;
      if (shimiyaDeps.length && shimiyaDeps.length === beyondDeps.length) {
        terminalSegMedian = median(shimiyaDeps.map((v, i) => beyondDeps[i] - v));
      }
      reconstructLinear({
        stationNames: KEISHIN_STOP_META,
        positions,
        terminal: 0,
        getDepsAt,
        routeId: 'KEIHAN_KEISHIN',
        service,
        directionId: 1,
        emitTrip,
        stats,
        segFallback: terminalSegMedian != null ? {0: terminalSegMedian} : {},
      });
      keishinStats[`up_${service}`] = stats;
      keishinStats[`up_${service}`].beyondBoundaryTableCount = beyondDeps.length;
      keishinStats[`up_${service}`].terminalSegmentMedian = terminalSegMedian;
    }
  }

  // KEIHAN_ISHIYAMA route order: 坂本比叡山口(0) ... びわ湖浜大津(9) ... 石山寺(20)
  const ISHI_NAMES = routeStationsById.KEIHAN_ISHIYAMA.map((s) => s.name);
  const ISHI_STOP_META = routeStationsById.KEIHAN_ISHIYAMA.map((s) => ({name: s.name, stopId: s.stopId}));
  const ISHI_POS = new Map(ISHI_NAMES.map((n, i) => [n, i]));
  const ISHI_NEAR_IDX = ISHI_POS.get('近江神宮前');
  const ISHI_BIWAKO_IDX = ISHI_POS.get('びわ湖浜大津');
  const ISHI_TERM_FWD = ISHI_POS.get('石山寺');
  const ISHI_TERM_BWD = ISHI_POS.get('坂本比叡山口');
  if ([ISHI_NEAR_IDX, ISHI_BIWAKO_IDX, ISHI_TERM_FWD, ISHI_TERM_BWD].some((x) => x == null)) {
    throw new Error('Ishiyama station index lookup failed');
  }
  const ishiyamaStats = {};
  function ishiDest(dep, pos, fwd) {
    const syms = dep.syms || [];
    let dest;
    if (syms.includes('near')) dest = ISHI_NEAR_IDX;
    else if (syms.some((s) => SYMBOL_CONNECT.has(s))) dest = ISHI_BIWAKO_IDX;
    else dest = fwd ? ISHI_TERM_FWD : ISHI_TERM_BWD;
    return dest;
  }
  for (const service of ['weekday', 'holiday']) {
    for (const dirInfo of [
      {label: '石山寺方面', fwd: true, directionId: 0},
      {label: '坂本比叡山口方面', fwd: false, directionId: 1},
    ]) {
      const stats = {newAt: {}, unmatchedActive: 0};
      const positions = dirInfo.fwd
        ? Array.from({length: ISHI_TERM_FWD}, (_, i) => i) // 0..19 (石山寺 terminal)
        : Array.from({length: ISHI_NAMES.length - 1}, (_, i) => ISHI_NAMES.length - 1 - i); // 20..1
      const terminal = dirInfo.fwd ? ISHI_TERM_FWD : ISHI_TERM_BWD;
      const getDepsAt = (pos) => {
        const station = ISHI_NAMES[pos];
        return getOtsuDeps('石山坂本線', station, dirInfo.label, service).map((d) => ({
          minute: d.minute,
          dest: ishiDest(d, pos, dirInfo.fwd),
          source: `ishiyama-${dirInfo.directionId}:${station}:${d.hour}:${d.min}`,
        }));
      };
      for (const pos of positions) {
        if (!getOtsuDeps('石山坂本線', ISHI_NAMES[pos], dirInfo.label, service).length) {
          throw new Error(`missing Ishiyama table: ${ISHI_NAMES[pos]} ${dirInfo.label} ${service}`);
        }
      }
      reconstructLinear({
        stationNames: ISHI_STOP_META,
        positions,
        terminal,
        getDepsAt,
        routeId: 'KEIHAN_ISHIYAMA',
        service,
        directionId: dirInfo.directionId,
        emitTrip,
        stats,
      });
      ishiyamaStats[`${dirInfo.fwd ? 'fwd' : 'bwd'}_${service}`] = stats;
    }
  }

  // 6. validation
  const validation = {
    trips: trips.length,
    minStopsBad: 0,
    nonMonotone: 0,
    duplicateConsecutiveStop: 0,
    unknownStop: 0,
    wrongDirectionOrder: 0,
    maxConsecutiveStopKm: 0,
    maxConsecutiveStop: null,
    longSkips: [],
    badTrips: [],
  };
  const routeDirMonotoneBad = [];
  for (const t of trips) {
    if (t.stops.length < 2) validation.minStopsBad++;
    const idxs = [];
    for (let i = 0; i < t.stops.length; i++) {
      const s = t.stops[i];
      const st = stopById.get(s.stopId);
      if (!st) {
        validation.unknownStop++;
        continue;
      }
      if (!routeStationsById[t.routeId].some((rs) => rs.stopId === s.stopId)) {
        validation.unknownStop++;
      }
      idxs.push(routeStationsById[t.routeId].find((rs) => rs.stopId === s.stopId)?.idx ?? -1);
      if (i > 0) {
        const prev = t.stops[i - 1];
        if (s.minutes <= prev.minutes) {
          validation.nonMonotone++;
          if (validation.badTrips.length < 10) validation.badTrips.push({tripId: t.id, i});
        }
        if (s.stopId === prev.stopId) validation.duplicateConsecutiveStop++;
        const a = stopById.get(prev.stopId);
        const b = stopById.get(s.stopId);
        if (a && b) {
          const km = distanceKm({lat: a.lat, lon: a.lon}, {lat: b.lat, lon: b.lon});
          if (km > validation.maxConsecutiveStopKm) {
            validation.maxConsecutiveStopKm = Math.round(km * 100) / 100;
            validation.maxConsecutiveStop = {tripId: t.id, from: a.name, to: b.name, km: Math.round(km * 100) / 100};
          }
          if (km > 25 && validation.longSkips.length < 20) {
            validation.longSkips.push({tripId: t.id, from: a.name, to: b.name, km: Math.round(km * 100) / 100});
          }
        }
      }
    }
    const dir = Number(t.directionId);
    for (let i = 1; i < idxs.length; i++) {
      const ok = dir === 0 ? idxs[i] > idxs[i - 1] : idxs[i] < idxs[i - 1];
      if (!ok) {
        validation.wrongDirectionOrder++;
        if (routeDirMonotoneBad.length < 10) routeDirMonotoneBad.push(t.id);
        break;
      }
    }
  }
  validation.maxConsecutiveStopKm = Math.round(validation.maxConsecutiveStopKm * 100) / 100;
  validation.routeDirMonotoneBad = routeDirMonotoneBad;
  validation.longSkipNote =
    '>25km consecutive stops are 快速特急 (洛楽) services skipping intermediate stations between 京橋 and 七条; not a parsing error.';

  // per-route station usage + counts
  const stationUsage = {};
  for (const rid of Object.keys(routeStationsById)) {
    const used = new Set();
    for (const t of trips) if (t.routeId === rid) for (const s of t.stops) used.add(s.stopId);
    const unused = routeStationsById[rid].filter((s) => !used.has(s.stopId)).map((s) => s.name);
    stationUsage[rid] = {
      stations: routeStationsById[rid].length,
      usedStations: used.size,
      unusedStations: unused,
      trips: {
        weekday: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_weekday').length,
        holiday: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_holiday').length,
      },
      directions: {
        weekday_0: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_weekday' && t.directionId === '0').length,
        weekday_1: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_weekday' && t.directionId === '1').length,
        holiday_0: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_holiday' && t.directionId === '0').length,
        holiday_1: trips.filter((t) => t.routeId === rid && t.serviceId === 'keihan_holiday' && t.directionId === '1').length,
      },
      stopTimes: routeStats[rid].stopTimes,
    };
  }

  const officialCountsOk =
    Object.keys(EXPECTED_COUNTS).every((rid) => routeStationsById[rid].length === EXPECTED_COUNTS[rid]) &&
    stopList.length === 86;
  if (!officialCountsOk) throw new Error(`station count validation failed: stops=${stopList.length}`);
  const unusedAll = Object.values(stationUsage).flatMap((u) => u.unusedStations.map((n) => `${n}`));
  if (unusedAll.length) throw new Error(`unused route stations: ${unusedAll.join(',')}`);
  if (validation.minStopsBad || validation.nonMonotone || validation.duplicateConsecutiveStop || validation.unknownStop || validation.wrongDirectionOrder) {
    throw new Error(`trip validation failed: ${JSON.stringify(validation)}`);
  }
  if (!trips.length) throw new Error('no trips built');

  // spot-check samples
  const samples = [];
  for (const rid of Object.keys(routeMeta)) {
    for (const dir of [0, 1]) {
      const candidates = trips.filter(
        (t) => t.routeId === rid && t.directionId === String(dir) && t.stops.length >= 6,
      );
      const t = candidates.sort((a, b) => b.stops.length - a.stops.length)[0] || trips.find((x) => x.routeId === rid && x.directionId === String(dir));
      if (!t) continue;
      samples.push({
        tripId: t.id,
        routeId: t.routeId,
        serviceId: t.serviceId,
        directionId: t.directionId,
        headsign: t.headsign,
        source: t.source,
        stops: t.stops.map((s) => `${stopById.get(s.stopId)?.name}@${fmtMin(s.minutes)}`),
      });
    }
  }

  // 7. feed + report
  const calendar = [
    {id: 'keihan_weekday', days: [1, 1, 1, 1, 1, 0, 0], start: '20260101', end: '20271231'},
    {id: 'keihan_holiday', days: [0, 0, 0, 0, 0, 1, 1], start: '20260101', end: '20271231'},
  ];
  const attribution = [
    '京阪電気鉄道 GTFS（非公式変換）',
    '出典: 京阪電気鉄道 公式サイト「時刻表」 https://www.keihan.co.jp/traffic/time-fare/time.html',
    `取得日: ${RETRIEVAL_DATE} / 平日時刻表改定日: 2026-08-24 / 土休日時刻表改定日: 2026-08-22`,
    '対象路線: 京阪本線・鴨東線、中之島線、交野線、宇治線、京津線、石山坂本線',
    '石清水八幡宮参道ケーブルは対象外です。',
    '京津線は京阪山科より先（御陵・太秦天神川方面）を省略しています。',
    '中之島線直通列車は天満橋で中之島線と京阪本線の2列車に分割しています。',
    '時刻・路線情報の権利は京阪電気鉄道株式会社に帰属します。',
    '本ファイルは公式GTFSではありません。',
  ];
  const feedVersion = 'keihan-2026-08-24';
  writeFeed({
    dirName: 'keihan',
    stopList,
    routes,
    calendar,
    trips,
    attribution,
    feedVersion,
    startDate: '20260101',
    endDate: '20271231',
  });

  const totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);
  const byService = {
    weekday: trips.filter((t) => t.serviceId === 'keihan_weekday').length,
    holiday: trips.filter((t) => t.serviceId === 'keihan_holiday').length,
  };
  const report = {
    generatedAt: new Date().toISOString(),
    source: {
      timetablePage: TIME_PAGE,
      retrievalDate: RETRIEVAL_DATE,
      format: 'official PDF timetable (full-train matrix PDFs for 京阪本線・鴨東線・中之島線/交野線/宇治線; per-station vector PDFs for 京津線/石山坂本線)',
      revisionDates: {
        weekday: [...new Set(MATRIX_FILES.filter((f) => f.service === 'weekday').map((f) => matrixParsed[f.name]?.revision))].filter(Boolean),
        holiday: [...new Set(MATRIX_FILES.filter((f) => f.service === 'holiday').map((f) => matrixParsed[f.name]?.revision))].filter(Boolean),
      },
      cachedFiles: {
        landingPage: 1,
        fullTrainPdfs: MATRIX_FILES.length,
        otsuStationPdfs: Object.keys(otsuManifest).length,
      },
    },
    constraints: {
      sourceUrl: TIME_PAGE,
      retrievalDate: RETRIEVAL_DATE,
      skippedLines: [
        {line: '石清水八幡宮参道ケーブル', reason: '別路線・公式時刻表ページに独立掲載のため対象外'},
      ],
      excludedStations: [
        {station: '御陵', line: '京津線', reason: '京都市交通局（地下鉄東西線）の駅で、京阪の駅時刻表に発車時刻がないため'},
      ],
      throughServiceHandling:
        '中之島線直通列車は天満橋で中之島線（中之島〜天満橋）と京阪本線（天満橋〜出町柳方面）の2 trip に分割。京津線は京阪山科で打ち切り。',
    },
    attribution,
    lines: routeStats,
    stationUsage,
    summary: {
      routes: routes.length,
      stations: stopList.length,
      officialLineStationCounts: EXPECTED_COUNTS,
      totalTrips: trips.length,
      tripsByService: byService,
      totalStopTimes,
      stops: stopList.length,
      tripsByRoute: Object.fromEntries(Object.keys(routeMeta).map((rid) => [rid, routeStats[rid].trips])),
    },
    validation: {
      ...validation,
      stationCountsOk: officialCountsOk,
      expectedStops: 86,
    },
    coordinatePicks: coordPicks,
    stationCoordinates: stopList.map((s) => ({stopId: s.id, name: s.name, lat: s.lat, lon: s.lon})),
    coordinateSummary: {
      maxRouteStationGapKm: Math.max(...Object.values(routeMaxGapKm)),
      routeMaxStationGapKm: routeMaxGapKm,
      anchors: ANCHORS,
      extraCoords: EXTRA_COORDS,
    },
    matrixStats,
    splitStats,
    badMatrixColumns,
    otsuStats,
    keishinStats,
    ishiyamaStats,
    limitations: [
      '石清水八幡宮参道ケーブルは別路線のため対象外（skipped）。',
      '京津線は京阪山科以東（御陵・太秦天神川方面）の京都市営地下鉄直通区間を省略し、京阪山科を終点として扱った。御陵駅は京都市交通局のため station として含めていない。',
      '中之島線直通列車（淀屋橋・中之島経由）は天満橋を境界に中之島線と京阪本線の2つの trip に分割した（同じ列車・同じ天満橋時刻を持つ）。',
      '石山坂本線・京津線の駅時刻表は発車時刻のみのため、終点駅の到着時刻は同区間の中央値（median segment run time）で推定した。',
      '京津線の上り列車は四宮始発2本・四宮終点2本を含む（四宮の 太秦天神川方面 時刻表と 京阪山科 方面の関係から導出）。',
      '石山坂本線の記号「近◇」のように近江神宮前行きと接続記号が併記された1件は「近」（近江神宮前ゆき）を優先した。',
      '学休期ダイヤ・大晦日・正月の特別時刻表は対象外（通常の平日・土休日のみ）。',
    ],
    samples,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log(
    JSON.stringify(
      {
        drop: 'keihan',
        routes: Object.fromEntries(
          Object.keys(routeMeta).map((rid) => [
            rid,
            {
              name: routeMeta[rid].shortName,
              stations: routeStationsById[rid].length,
              weekday: stationUsage[rid].trips.weekday,
              holiday: stationUsage[rid].trips.holiday,
            },
          ]),
        ),
        stops: stopList.length,
        totalTrips: trips.length,
        totalStopTimes,
        validation: {
          minStopsBad: validation.minStopsBad,
          nonMonotone: validation.nonMonotone,
          duplicateConsecutiveStop: validation.duplicateConsecutiveStop,
          maxConsecutiveStopKm: validation.maxConsecutiveStopKm,
          maxRouteStationGapKm: report.coordinateSummary.maxRouteStationGapKm,
        },
        splitStats,
        keishinStats,
        report: REPORT_PATH,
      },
      null,
      2,
    ),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e) => {
    console.error(e.stack || e);
    process.exit(1);
  });
}
