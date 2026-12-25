import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT, fetchCached, writeFeed} from '../tokai-rail/lib.mjs';
import {resolveStationSequence, distanceKm} from '../tokai-rail/coord-utils.mjs';

// Unofficial conversion of Hankyu Railway's official station timetables.
// Source pages (robots.txt allows these; /include/, /station/include/ etc. are never requested):
//   https://www.hankyu.co.jp/station/{slug}.html
//   https://www.hankyu.co.jp/station/html/{stationCode}_{lineCode}_{dir}_{w|h|s}.html
//   https://www.hankyu.co.jp/station/timetable.php?... (per-train stop list referenced by TX ids)
const BASE = 'https://www.hankyu.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'hankyu');
const REPORT_PATH = path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'hankyu-build.json');
const OSM_PATH = path.join(ROOT, 'transit', 'nagoya', 'osm-stations.json');
const RETRIEVAL_DATE = '2026-12-24';
const FEED_VERSION = 'hankyu-2026-12-24';
const START_DATE = '20260101';
const END_DATE = '20271231';

const LINE_PAGES = [
  {key: 'kobe', url: `${BASE}/station/kobe/index.html`, file: 'lines/kobe.html'},
  {key: 'takarazuka', url: `${BASE}/station/takarazuka/index.html`, file: 'lines/takarazuka.html'},
  {key: 'kyoto', url: `${BASE}/station/kyoto/index.html`, file: 'lines/kyoto.html'},
];

// Official line groups (from the three line pages) and how we map them into GTFS routes.
// 神戸高速線 has only one Hankyu station (花隈) and all its trains are 神戸本線 through services,
// so 花隈 is appended to 神戸本線. 堺筋線 is Osaka Metro and is not part of this feed.
const LINE_DEFS = [
  {
    key: 'kobe',
    name: '神戸本線',
    codes: ['ko', 'kko'],
    sourceGroups: ['神戸本線', '神戸高速線'],
    routeId: 'HANKYU_神戸本線',
    longName: '神戸本線（大阪梅田〜神戸三宮・花隈）',
    startSlug: 'umeda',
    directionLabels: ['大阪梅田方面', '神戸三宮・花隈方面'],
    anchor: [34.705419, 135.498372],
  },
  {
    key: 'takarazuka',
    name: '宝塚本線',
    codes: ['ta'],
    sourceGroups: ['宝塚本線'],
    routeId: 'HANKYU_宝塚本線',
    longName: '宝塚本線（大阪梅田〜宝塚）',
    startSlug: 'umeda',
    directionLabels: ['大阪梅田方面', '宝塚方面'],
    anchor: [34.705419, 135.498372],
  },
  {
    key: 'kyoto',
    name: '京都本線',
    codes: ['ky'],
    sourceGroups: ['京都本線'],
    routeId: 'HANKYU_京都本線',
    longName: '京都本線（大阪梅田〜京都河原町）',
    startSlug: 'umeda',
    directionLabels: ['大阪梅田方面', '京都河原町方面'],
    anchor: [34.705419, 135.498372],
  },
  {
    key: 'senri',
    name: '千里線',
    codes: ['se'],
    sourceGroups: ['千里線'],
    routeId: 'HANKYU_千里線',
    longName: '千里線（天神橋筋六丁目〜北千里）',
    startSlug: 'tenroku',
    directionLabels: ['天神橋筋六丁目方面', '北千里方面'],
    anchor: [34.709807, 135.510782],
  },
  {
    key: 'arashiyama',
    name: '嵐山線',
    codes: ['ar'],
    sourceGroups: ['嵐山線'],
    routeId: 'HANKYU_嵐山線',
    longName: '嵐山線（桂〜嵐山）',
    startSlug: 'katsura',
    directionLabels: ['桂方面', '嵐山方面'],
    anchor: [34.979432, 135.703261],
  },
  {
    key: 'imazu',
    name: '今津線',
    codes: ['im'],
    sourceGroups: ['今津線'],
    routeId: 'HANKYU_今津線',
    longName: '今津線（西宮北口〜今津・宝塚）',
    startSlug: 'nishinomiya_kitaguchi',
    directionLabels: ['西宮北口方面', '今津・宝塚方面'],
    anchor: [34.745961, 135.356804],
  },
  {
    key: 'koyo',
    name: '甲陽線',
    codes: ['koyo'],
    sourceGroups: ['甲陽線'],
    routeId: 'HANKYU_甲陽線',
    longName: '甲陽線（夙川〜甲陽園）',
    startSlug: 'shukugawa',
    directionLabels: ['夙川方面', '甲陽園方面'],
    anchor: [34.74227, 135.328158],
  },
  {
    key: 'itami',
    name: '伊丹線',
    codes: ['it'],
    sourceGroups: ['伊丹線'],
    routeId: 'HANKYU_伊丹線',
    longName: '伊丹線（塚口〜伊丹）',
    startSlug: 'tsukaguchi',
    directionLabels: ['塚口方面', '伊丹方面'],
    anchor: [34.752934, 135.416267],
  },
  {
    key: 'minoo',
    name: '箕面線',
    codes: ['mi'],
    sourceGroups: ['箕面線'],
    routeId: 'HANKYU_箕面線',
    longName: '箕面線（石橋阪大前〜箕面）',
    startSlug: 'ishibashi',
    directionLabels: ['石橋阪大前方面', '箕面方面'],
    anchor: [34.808003, 135.445762],
  },
];

const LINE_CODE_TO_KEY = new Map();
for (const def of LINE_DEFS) for (const code of def.codes) LINE_CODE_TO_KEY.set(code, def.key);

const norm = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .replace(/ヶ/g, 'ケ')
    .trim();
const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '');
const decodeHtml = (s) =>
  String(s ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
const textOf = (s) => decodeHtml(stripTags(s)).replace(/\s+/g, ' ').trim();
const canonicalStationName = (raw) =>
  String(raw ?? '')
    .normalize('NFKC')
    .replace(/\(阪急\)/g, '')
    .replace(/（阪急）/g, '')
    .replace(/\(地下鉄\)/g, '')
    .replace(/（地下鉄）/g, '')
    .replace(/\s+/g, '')
    .trim();
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const median = (arr) => {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function parseLinePageGroups(html) {
  const groups = [];
  const re = /<li><p class="station_aco_btn[^"]*"[^>]*>(.*?)<\/p>\s*<ul class="station_aco_inner">(.*?)<\/ul>/gs;
  for (const m of html.matchAll(re)) {
    const name = textOf(m[1]);
    const stations = [];
    for (const sm of m[2].matchAll(/href="\/station\/([a-z0-9_]+)\.html"[^>]*>(.*?)<\/a>/gs)) {
      stations.push({slug: sm[1], name: textOf(sm[2])});
    }
    groups.push({name, stations});
  }
  return groups;
}

function sliceJikoku(html) {
  const i = html.indexOf('id="jikoku"');
  const j = html.indexOf('id="diagram"');
  return i >= 0 && j > i ? html.slice(i, j) : html;
}

function parseStationBlocks(html) {
  const seg = sliceJikoku(html);
  const blocks = [];
  const parts = seg.split('<div class="timetable_cnt">').slice(1);
  for (const part of parts) {
    const h4 = /<h4>([\s\S]*?)<\/h4>/.exec(part);
    if (!h4) continue;
    const lineName = textOf(h4[1]);
    const re = /<h5>([\s\S]*?)<\/h5>[\s\S]*?<ul class="timetable_cnt_link">([\s\S]*?)<\/ul>/g;
    for (const m of part.matchAll(re)) {
      const dirLabel = textOf(m[1]);
      const files = [...m[2].matchAll(/href="\/station\/html\/([^"/]+)\.html"/g)].map((x) => x[1]);
      for (const file of files) {
        const p = file.split('_');
        if (p.length !== 4) continue;
        blocks.push({
          lineName,
          dirLabel,
          stationCode: p[0],
          lineCode: p[1],
          dir: p[2],
          svc: p[3],
          file,
        });
      }
    }
  }
  return blocks;
}

function parseTimetablePage(html) {
  const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(html);
  const title = textOf(titleMatch?.[1] || '');
  const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  const h1 = textOf(h1Match?.[1] || '');
  const deps = [];
  const hourRe =
    /<li class="timetable_hour[^"]*"[^>]*><span[^>]*>(\d+)<\/span>[\s\S]*?<li class="timetable_mins">([\s\S]*?)<\/ul>\s*<\/li>/g;
  for (const hm of html.matchAll(hourRe)) {
    const hourRaw = Number(hm[1]);
    const body = hm[2];
    for (const am of body.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const href = decodeHtml(am[1]);
      const inner = am[2];
      const txm = /[?&]TX=([^&"]+)/.exec(href);
      const tmm = /[?&]TM=(\d+)/.exec(href);
      const minm = /timetable_min[^>]*>[\s\S]*?data-wovn-ignore>(\d+)</.exec(inner);
      if (!txm || !minm) continue;
      const typ = /timetable_train_type">([\s\S]*?)<\/p>/.exec(inner);
      const dest = /timetable_station_name">([\s\S]*?)<\/p>/.exec(inner);
      const minute = Number(minm[1]);
      // Hankyu prints after-midnight departures in the 0時 block, as part of the same service day.
      const hour = hourRaw < 4 ? hourRaw + 24 : hourRaw;
      deps.push({
        hour,
        minute,
        time: hour * 60 + minute,
        tx: txm[1],
        code: txm[1].split('-').pop(),
        tm: tmm ? tmm[1] : null,
        type: typ ? textOf(typ[1]) : '',
        dest: dest ? textOf(dest[1]) : '',
        href,
      });
    }
  }
  deps.sort((a, b) => a.time - b.time || a.code.localeCompare(b.code));
  return {title, h1, deps};
}

function parseTxPage(html) {
  const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(html);
  const title = textOf(titleMatch?.[1] || '');
  const typeMatch = /^\[([^\]]+)\]/.exec(title);
  const type = typeMatch ? typeMatch[1].trim() : '';
  let origin = '';
  let destination = '';
  const od = /^\[[^\]]+\]\s*(.*?)発\s*(.*?)行き/.exec(title);
  if (od) {
    origin = canonicalStationName(od[1]);
    destination = canonicalStationName(od[2]);
  }
  const rows = [];
  const trRe = /<tr class="t_bd[^"]*">([\s\S]*?)<\/tr>/g;
  for (const m of html.matchAll(trRe)) {
    const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1]);
    if (tds.length < 2) continue;
    const rawName = textOf(tds[0]);
    const timeCell = decodeHtml(tds[1].replace(/<br\s*\/?>/gi, ' | ').replace(/<[^>]+>/g, ' '));
    const times = [...timeCell.matchAll(/(\d{1,2}):(\d{2})/g)].map((x) => Number(x[1]) * 60 + Number(x[2]));
    if (!times.length) continue;
    const hasArr = /到着/.test(timeCell);
    const hasDep = /出発/.test(timeCell);
    let arr;
    let dep;
    if (hasArr && hasDep) {
      arr = times[0];
      dep = times[times.length - 1];
    } else {
      arr = times[0];
      dep = times[0];
    }
    rows.push({rawName, name: canonicalStationName(rawName), arrMin: arr, depMin: dep});
  }
  if (!rows.length) return {title, type, origin, destination, rows};
  // Normalize after-midnight times onto the service day (times > 24:00).
  if (rows[0].depMin < 4 * 60) {
    for (const r of rows) {
      r.arrMin += 1440;
      r.depMin += 1440;
    }
  }
  let prevDep = null;
  for (const r of rows) {
    if (prevDep !== null) {
      while (r.arrMin < prevDep) r.arrMin += 1440;
    }
    if (r.depMin < r.arrMin) r.depMin += 1440;
    prevDep = r.depMin;
  }
  return {title, type, origin, destination, rows};
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let val = '';
  let q = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"' && clean[i + 1] === '"') {
        val += '"';
        i++;
      } else if (ch === '"') q = false;
      else val += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(val);
      val = '';
    } else if (ch === '\n') {
      row.push(val.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      val = '';
    } else val += ch;
  }
  if (val.length || row.length) {
    row.push(val.replace(/\r$/, ''));
    rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) return [];
  return body
    .filter((r) => r.length === header.length && r.some((v) => v !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

async function fetchPool(tasks, worker, concurrency = 4) {
  let idx = 0;
  let done = 0;
  const total = tasks.length;
  const workers = Array.from({length: Math.min(concurrency, total)}, async () => {
    while (true) {
      const i = idx++;
      if (i >= total) return;
      await worker(tasks[i], i);
      done++;
      if (done % 500 === 0) console.log(`  fetched/checked ${done}/${total}`);
    }
  });
  await Promise.all(workers);
}

async function main() {
  fs.mkdirSync(RAW, {recursive: true});
  fs.mkdirSync(path.join(RAW, 'lines'), {recursive: true});
  fs.mkdirSync(path.join(RAW, 'stations'), {recursive: true});
  fs.mkdirSync(path.join(RAW, 'tt'), {recursive: true});
  fs.mkdirSync(path.join(RAW, 'tx'), {recursive: true});
  fs.mkdirSync(path.dirname(REPORT_PATH), {recursive: true});

  let fetchedPages = 0;
  let cachedPages = 0;
  async function loadPage(url, rel) {
    const file = path.join(RAW, rel);
    const existed = fs.existsSync(file) && fs.statSync(file).size > 20;
    const text = await fetchCached(url, file);
    if (existed) cachedPages++;
    else fetchedPages++;
    return text;
  }

  // ---------- 1. official line pages -> station groups ----------
  const groupStations = new Map();
  const stationNameBySlug = new Map();
  for (const lp of LINE_PAGES) {
    const html = await loadPage(lp.url, lp.file);
    for (const g of parseLinePageGroups(html)) {
      if (!groupStations.has(g.name)) groupStations.set(g.name, g.stations);
      for (const s of g.stations) {
        if (!stationNameBySlug.has(s.slug)) stationNameBySlug.set(s.slug, s.name);
      }
    }
  }
  const allSlugs = [...stationNameBySlug.keys()];
  for (const def of LINE_DEFS) {
    def.stationSlugs = [];
    for (const gname of def.sourceGroups) {
      const st = groupStations.get(gname);
      if (!st) throw new Error(`line page group not found: ${gname}`);
      for (const s of st) if (!def.stationSlugs.includes(s.slug)) def.stationSlugs.push(s.slug);
    }
    def.stationSet = new Set(def.stationSlugs);
    def.officialOrder = def.stationSlugs.slice();
    if (!def.stationSlugs.includes(def.startSlug)) {
      throw new Error(`start station ${def.startSlug} not in line ${def.name}`);
    }
  }

  // ---------- 2. station pages -> codes, blocks, timetable links ----------
  const stationBySlug = new Map();
  const stationByCode = new Map();
  const stationByNorm = new Map();
  const dirLabels = new Map();
  const timetableCodesByLineName = new Map();
  const timetableFiles = new Set();
  const saFiles = new Set();
  const stationBlocks = new Map();
  for (const slug of allSlugs) {
    const html = await loadPage(`${BASE}/station/${slug}.html`, path.join('stations', `${slug}.html`));
    const blocks = parseStationBlocks(html);
    const codes = [...new Set(blocks.map((b) => b.stationCode))];
    if (codes.length !== 1) throw new Error(`station ${slug}: expected 1 code, got ${codes.join(',')}`);
    const code = codes[0];
    const name = stationNameBySlug.get(slug);
    const st = {slug, code, name};
    stationBySlug.set(slug, st);
    stationByCode.set(code, st);
    stationByNorm.set(norm(name), st);
    stationBlocks.set(slug, blocks);
    for (const b of blocks) {
      if (!timetableCodesByLineName.has(b.lineName)) timetableCodesByLineName.set(b.lineName, new Set());
      timetableCodesByLineName.get(b.lineName).add(b.lineCode);
      const k = `${b.lineCode}_${b.dir}`;
      if (!dirLabels.has(k)) dirLabels.set(k, new Set());
      dirLabels.get(k).add(b.dirLabel);
      if (b.lineCode === 'sa') saFiles.add(b.file);
      else timetableFiles.add(b.file);
    }
  }
  const missingStations = allSlugs.filter((s) => !stationBySlug.has(s));
  if (missingStations.length) throw new Error(`missing station pages: ${missingStations.join(',')}`);

  // ---------- 3. timetable pages ----------
  const ttList = [...timetableFiles].sort();
  let ttFetched = 0;
  for (const file of ttList) {
    const f = path.join(RAW, 'tt', `${file}.html`);
    if (fs.existsSync(f) && fs.statSync(f).size > 20) continue;
    await loadPage(`${BASE}/station/html/${file}.html`, path.join('tt', `${file}.html`));
    ttFetched++;
  }
  const departures = [];
  const ttMeta = {};
  for (const file of ttList) {
    const html = fs.readFileSync(path.join(RAW, 'tt', `${file}.html`), 'utf8');
    const parsed = parseTimetablePage(html);
    const [stationCode, lineCode, dir, svc] = file.split('_');
    const st = stationByCode.get(stationCode);
    if (!st) throw new Error(`unknown station code in ${file}`);
    ttMeta[file] = {
      file,
      stationSlug: st.slug,
      stationCode,
      lineCode,
      dir,
      svc,
      title: parsed.title,
      h1: parsed.h1,
      depCount: parsed.deps.length,
    };
    for (const d of parsed.deps) {
      departures.push({
        ...d,
        file,
        stationSlug: st.slug,
        stationCode,
        lineCode,
        dir,
        svc,
      });
    }
  }
  const saDepartureCount = saFiles.size; // Osaka Metro pages are not fetched in this build.

  // ---------- 4. group departures by line/dir/service/train-code ----------
  const groups = new Map();
  const skippedSaturday = {files: 0, departureRows: 0, uniqueCodes: 0};
  const skippedSvc = {files: 0, departureRows: 0};
  for (const d of departures) {
    if (d.svc === 's') {
      skippedSaturday.departureRows++;
      continue;
    }
    if (d.svc !== 'w' && d.svc !== 'h') continue;
    const key = `${d.lineCode}|${d.dir}|${d.svc}|${d.code}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        lineCode: d.lineCode,
        dir: d.dir,
        svc: d.svc,
        code: d.code,
        deps: [],
      });
    }
    groups.get(key).deps.push(d);
  }
  for (const file of ttList) {
    if (file.split('_')[3] === 's') skippedSaturday.files++;
  }
  skippedSaturday.uniqueCodes = groups.size ? 0 : 0; // filled below from im_s codes
  {
    const imCodesBySvc = new Map();
    for (const d of departures) {
      if (d.lineCode !== 'im') continue;
      const k = `${d.lineCode}|${d.dir}|${d.svc}`;
      if (!imCodesBySvc.has(k)) imCodesBySvc.set(k, new Set());
      imCodesBySvc.get(k).add(d.code);
    }
    const sCodes = new Set();
    for (const [k, v] of imCodesBySvc) if (k.endsWith('|s')) for (const c of v) sCodes.add(`${k.split('|')[1]}|${c}`);
    skippedSaturday.uniqueCodes = sCodes.size;
  }

  const koCodeKeys = new Set(
    [...groups.values()].filter((g) => g.lineCode === 'ko').map((g) => `${g.dir}|${g.svc}|${g.code}`),
  );

  const fetchTasks = [];
  const groupToAlias = new Map();
  const groupTxId = new Map();
  for (const g of groups.values()) {
    if (g.lineCode === 'kko') {
      const koKey = `${g.dir}|${g.svc}|${g.code}`;
      if (koCodeKeys.has(koKey)) {
        groupToAlias.set(g.key, `ko|${g.dir}|${g.svc}|${g.code}`);
        continue;
      }
    }
    g.deps.sort((a, b) => a.time - b.time || a.stationCode.localeCompare(b.stationCode));
    const rep = g.deps[0];
    groupTxId.set(g.key, rep.tx);
    const safeTx = rep.tx.replace(/[^A-Za-z0-9._-]/g, '_');
    fetchTasks.push({
      groupKey: g.key,
      tx: rep.tx,
      txFile: `tx/${safeTx}.html`,
      href: rep.href,
    });
  }

  // ---------- 5. fetch per-train TX detail pages ----------
  console.log(`TX detail pages to ensure: ${fetchTasks.length}`);
  let txFetched = 0;
  let txCached = 0;
  const txFailures = [];
  await fetchPool(
    fetchTasks,
    async (task) => {
      const file = path.join(RAW, task.txFile);
      const existed = fs.existsSync(file) && fs.statSync(file).size > 20;
      try {
        await fetchCached(`${BASE}${task.href}`, file);
        if (existed) txCached++;
        else {
          txFetched++;
          await sleep(35);
        }
      } catch (e) {
        txFailures.push({...task, error: String(e && e.message ? e.message : e)});
      }
    },
    4,
  );
  console.log(`TX detail pages fetched=${txFetched} cached=${txCached} failures=${txFailures.length}`);

  // ---------- 6. parse TX pages, build canonical full trips, dedupe ----------
  const groupToCanonical = new Map();
  const canonicalBySig = new Map();
  const txParseFailures = [];
  for (const task of fetchTasks) {
    if (txFailures.some((f) => f.groupKey === task.groupKey)) continue;
    const file = path.join(RAW, task.txFile);
    let html;
    try {
      html = fs.readFileSync(file, 'utf8');
    } catch (e) {
      txParseFailures.push({...task, error: 'read failed'});
      continue;
    }
    if (!/一列車時刻表/.test(html)) {
      txParseFailures.push({...task, error: 'not a train timetable page'});
      continue;
    }
    const parsed = parseTxPage(html);
    if (parsed.rows.length < 2) {
      txParseFailures.push({...task, error: `too few rows: ${parsed.rows.length}`});
      continue;
    }
    const svc = task.groupKey.split('|')[2];
    const sig =
      `${svc}|${parsed.type}|` +
      parsed.rows.map((r) => `${norm(r.name)}:${r.arrMin}:${r.depMin}`).join(';');
    let canon = canonicalBySig.get(sig);
    if (!canon) {
      canon = {
        sig,
        svc,
        type: parsed.type,
        title: parsed.title,
        origin: parsed.origin,
        destination: parsed.destination,
        rows: parsed.rows,
        sourceGroups: new Set([task.groupKey]),
        txIds: new Set([task.tx]),
      };
      canonicalBySig.set(sig, canon);
    } else {
      canon.sourceGroups.add(task.groupKey);
      canon.txIds.add(task.tx);
    }
    groupToCanonical.set(task.groupKey, canon);
  }
  // kko groups that alias a ko group share its canonical trip.
  for (const [gkey, aliasKey] of groupToAlias) {
    const canon = groupToCanonical.get(aliasKey);
    if (canon) {
      groupToCanonical.set(gkey, canon);
      canon.sourceGroups.add(gkey);
    }
  }

  // ---------- 7. verify every timetable departure against the canonical TX trip ----------
  const matchStats = {
    totalDepartureRows: 0,
    matchedExact: 0,
    matchedWithin1Min: 0,
    unmatched: 0,
    mismatchSamples: [],
    unmatchedSamples: [],
    groupsWithCanonical: 0,
    groupsWithoutCanonical: 0,
    monotoneGroups: 0,
    monotoneGroupRate: 0,
    groupingSuccessRate: 0,
  };
  const skippedGroups = [];
  for (const g of groups.values()) {
    const canon = groupToCanonical.get(g.key);
    if (!canon) {
      matchStats.groupsWithoutCanonical++;
      skippedGroups.push({groupKey: g.key, departures: g.deps.length, reason: 'no canonical TX trip'});
      matchStats.totalDepartureRows += g.deps.length;
      matchStats.unmatched += g.deps.length;
      continue;
    }
    matchStats.groupsWithCanonical++;
    // map canonical rows to our stations for quick lookup
    const rowByStationSlug = new Map();
    const rowIndexByStationSlug = new Map();
    canon.rows.forEach((r, idx) => {
      const st = stationByNorm.get(norm(r.name));
      if (!st) return;
      if (!rowByStationSlug.has(st.slug)) rowByStationSlug.set(st.slug, r);
      if (!rowIndexByStationSlug.has(st.slug)) rowIndexByStationSlug.set(st.slug, idx);
    });
    const groupDeps = g.deps.slice().sort((a, b) => a.time - b.time);
    const groupPositions = [];
    let groupAllExact = true;
    for (const dep of groupDeps) {
      matchStats.totalDepartureRows++;
      const st = stationBySlug.get(dep.stationSlug);
      const row = rowByStationSlug.get(dep.stationSlug);
      if (!row) {
        matchStats.unmatched++;
        groupAllExact = false;
        if (matchStats.unmatchedSamples.length < 25) {
          matchStats.unmatchedSamples.push({
            groupKey: g.key,
            station: st?.name || dep.stationSlug,
            time: dep.time,
            dest: dep.dest,
            tx: dep.tx,
          });
        }
        continue;
      }
      const diff = dep.time - row.depMin;
      if (diff === 0) {
        matchStats.matchedExact++;
        const pos = rowIndexByStationSlug.get(dep.stationSlug);
        if (pos !== undefined) groupPositions.push(pos);
      } else if (Math.abs(diff) <= 1) {
        matchStats.matchedWithin1Min++;
        groupAllExact = false;
      } else {
        matchStats.unmatched++;
        groupAllExact = false;
        if (matchStats.mismatchSamples.length < 25) {
          matchStats.mismatchSamples.push({
            groupKey: g.key,
            station: st?.name || dep.stationSlug,
            timetableTime: dep.time,
            txTime: row.depMin,
            diff,
            tx: dep.tx,
          });
        }
      }
    }
    if (
      groupAllExact &&
      groupPositions.length > 0 &&
      groupPositions.every((p, i) => i === 0 || p > groupPositions[i - 1])
    ) {
      matchStats.monotoneGroups++;
    }
  }
  matchStats.groupingSuccessRate =
    matchStats.totalDepartureRows > 0
      ? Math.round(((matchStats.matchedExact + matchStats.matchedWithin1Min) / matchStats.totalDepartureRows) * 10000) / 10000
      : 0;
  matchStats.monotoneGroupRate =
    matchStats.groupsWithCanonical > 0
      ? Math.round((matchStats.monotoneGroups / matchStats.groupsWithCanonical) * 10000) / 10000
      : 0;

  // ---------- 8. truncate canonical trips to the Hankyu network ----------
  const allHankyuSlugs = new Set(allSlugs);
  const truncationStats = {
    canonicalTrips: canonicalBySig.size,
    tripsWithDroppedStops: 0,
    droppedPrefixStops: {},
    droppedSuffixStops: {},
    truncatedByDestination: {},
    externalInMiddle: [],
    skippedTooShort: [],
    skippedNonMonotonicSource: [],
  };
  const tick = (obj, key) => {
    obj[key] = (obj[key] || 0) + 1;
  };
  const trips = [];
  for (const canon of canonicalBySig.values()) {
    const mapped = canon.rows.map((r) => {
      const st = stationByNorm.get(norm(r.name));
      return {r, st};
    });
    const idxs = [];
    for (let i = 0; i < mapped.length; i++) if (mapped[i].st) idxs.push(i);
    if (idxs.length < 2) {
      if (truncationStats.skippedTooShort.length < 25) {
        truncationStats.skippedTooShort.push({
          svc: canon.svc,
          title: canon.title,
          stops: mapped.filter((x) => x.st).map((x) => x.st.name),
        });
      }
      continue;
    }
    const first = idxs[0];
    const last = idxs[idxs.length - 1];
    const middleExternal = [];
    for (let i = first; i <= last; i++) if (!mapped[i].st) middleExternal.push(mapped[i].r.rawName);
    if (middleExternal.length) {
      if (truncationStats.externalInMiddle.length < 25) {
        truncationStats.externalInMiddle.push({
          svc: canon.svc,
          title: canon.title,
          external: middleExternal,
          stops: mapped.slice(first, last + 1).map((x) => x.st?.name || `[${x.r.rawName}]`),
        });
      }
      continue;
    }
    // ensure no non-internal stop between retained ones and no repeats
    const retained = mapped.slice(first, last + 1);
    const stopSlugs = retained.map((x) => x.st.slug);
    if (new Set(stopSlugs).size !== stopSlugs.length) {
      if (truncationStats.skippedNonMonotonicSource.length < 25) {
        truncationStats.skippedNonMonotonicSource.push({
          svc: canon.svc,
          title: canon.title,
          reason: 'repeated station',
          stops: stopSlugs,
        });
      }
      continue;
    }
    const stops = retained.map((x) => {
      const st = x.st;
      return {
        slug: st.slug,
        code: st.code,
        name: st.name,
        arr: x.r.arrMin,
        dep: x.r.depMin,
      };
    });
    // stop_times minute: departure for non-terminal stops, arrival for the last retained stop.
    const times = stops.map((s, i) => (i === stops.length - 1 ? s.arr : s.dep));
    let bad = false;
    for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1]) bad = true;
    if (bad) {
      if (truncationStats.skippedNonMonotonicSource.length < 25) {
        truncationStats.skippedNonMonotonicSource.push({
          svc: canon.svc,
          title: canon.title,
          reason: 'non-increasing source times',
          stops: stops.map((s, i) => `${s.name}@${times[i]}`),
        });
      }
      continue;
    }
    const droppedPrefix = mapped.slice(0, first).map((x) => x.r.name);
    const droppedSuffix = mapped.slice(last + 1).map((x) => x.r.name);
    if (droppedPrefix.length || droppedSuffix.length) {
      truncationStats.tripsWithDroppedStops++;
      for (const n of droppedPrefix) tick(truncationStats.droppedPrefixStops, n);
      for (const n of new Set(droppedSuffix)) tick(truncationStats.droppedSuffixStops, n);
      tick(truncationStats.truncatedByDestination, canon.destination || '(unknown)');
    }
    trips.push({
      canon,
      svc: canon.svc,
      stops,
      times,
      droppedPrefix,
      droppedSuffix,
      sig: canon.sig,
    });
  }

  // ---------- 9. derive official line station order from the trips themselves ----------
  function sameArray(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  const derivedOrder = new Map();
  const orderReport = {};
  for (const def of LINE_DEFS) {
    const candidates = trips
      .filter(
        (t) =>
          t.stops.length >= 2 &&
          t.stops.every((s) => def.stationSet.has(s.slug)),
      )
      .sort(
        (a, b) =>
          b.stops.length - a.stops.length ||
          a.svc.localeCompare(b.svc) ||
          a.times[0] - b.times[0] ||
          a.sig.localeCompare(b.sig),
      );
    const segments = [];
    const covered = new Set();
    for (const t of candidates) {
      const seq = t.stops.map((s) => s.slug);
      if (!seq.some((s) => !covered.has(s))) continue;
      segments.push(seq);
      for (const s of seq) covered.add(s);
      if (covered.size === def.stationSet.size) break;
    }
    // Orient each segment so the line's start station comes first.
    const oriented = segments.map((seg) => {
      const si = seg.indexOf(def.startSlug);
      if (si === seg.length - 1) return seg.slice().reverse();
      if (si === 0) return seg;
      // For branches the start station may be in the middle/first; prefer reverse if start is later.
      return seg.slice();
    });
    // Deduplicate segments (in case two branches were the same) and sort branch segments by length desc.
    const uniqueSegs = [];
    const seenSeg = new Set();
    for (const seg of oriented) {
      const k = seg.join('>');
      if (seenSeg.has(k)) continue;
      seenSeg.add(k);
      uniqueSegs.push(seg);
    }
    uniqueSegs.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
    const coveredAll = new Set(uniqueSegs.flat()).size === def.stationSet.size;
    derivedOrder.set(def.key, {segments: uniqueSegs, coveredAll});
    const officialMatch = uniqueSegs.length === 1 && sameArray(uniqueSegs[0], def.officialOrder);
    orderReport[def.routeId] = {
      line: def.name,
      officialOrder: def.officialOrder.map((s) => stationBySlug.get(s).name),
      derivedSegments: uniqueSegs.map((seg) => seg.map((s) => stationBySlug.get(s).name)),
      matchesOfficialOrder: officialMatch,
      coveredAllStations: coveredAll,
    };
  }

  // Valid corridors: derived line segments plus known through-running concatenations.
  // A trip is valid if its stop sequence is an order-preserving subsequence of one corridor
  // (or of a corridor reversed). This permits express skips without allowing fake edges.
  const corridors = [];
  const corridorAdd = (name, slugs) => {
    const clean = slugs.filter((s, i) => i === 0 || s !== slugs[i - 1]);
    if (clean.length >= 2) corridors.push({name, slugs: clean});
  };
  for (const def of LINE_DEFS) {
    const {segments} = derivedOrder.get(def.key);
    for (let si = 0; si < segments.length; si++) corridorAdd(`${def.name}#${si + 1}`, segments[si]);
  }
  {
    const kySeg = derivedOrder.get('kyoto').segments[0];
    const seSeg = derivedOrder.get('senri').segments[0];
    if (kySeg && seSeg) {
      const kyAwaji = kySeg.indexOf('awaji');
      const seAwaji = seSeg.indexOf('awaji');
      if (kyAwaji >= 0 && seAwaji >= 0) {
        const kyToAwaji = kySeg.slice(0, kyAwaji + 1);
        const kyFromAwaji = kySeg.slice(kyAwaji);
        const seToAwaji = seSeg.slice(0, seAwaji + 1);
        const seFromAwaji = seSeg.slice(seAwaji);
        corridorAdd('京都本線→千里線 北千里方面', [...kyToAwaji, ...seFromAwaji.slice(1)]);
        corridorAdd(
          '京都本線→千里線 天下茶屋方面',
          [...kyFromAwaji.slice().reverse(), ...seToAwaji.slice().reverse().slice(1)],
        );
        corridorAdd(
          '千里線→京都本線 京都河原町方面',
          [...seToAwaji.slice().reverse(), ...kyFromAwaji.slice(1)],
        );
      }
    }
    const kobeSeg = derivedOrder.get('kobe').segments[0];
    const imPlain = derivedOrder.get('imazu').segments.find((s) => s.includes('mondoyakujin'));
    if (kobeSeg && imPlain) {
      const kIdx = kobeSeg.indexOf('nishinomiya_kitaguchi');
      if (kIdx >= 0) {
        corridorAdd(
          '今津線（宝塚方面）→神戸本線 大阪梅田方面',
          [...imPlain.slice().reverse(), ...kobeSeg.slice(0, kIdx + 1).reverse().slice(1)],
        );
      }
    }
  }
  function isSubsequence(seq, full) {
    let i = 0;
    for (const x of full) {
      if (i < seq.length && seq[i] === x) i++;
    }
    return i === seq.length;
  }
  function tripCorridorMatchSlugs(seq) {
    for (const c of corridors) {
      if (seq.length > c.slugs.length) continue;
      if (isSubsequence(seq, c.slugs)) return c.name;
      if (isSubsequence(seq, c.slugs.slice().reverse())) return c.name;
    }
    return null;
  }
  const edgeViolations = [];
  const corridorUsage = {};
  for (const t of trips) {
    const seq = t.stops.map((s) => s.slug);
    const match = tripCorridorMatchSlugs(seq);
    if (!match) {
      if (edgeViolations.length < 30) {
        edgeViolations.push({
          svc: t.svc,
          type: t.canon.type,
          title: t.canon.title,
          stops: t.stops.map((s) => s.name),
        });
      }
    } else {
      corridorUsage[match] = (corridorUsage[match] || 0) + 1;
    }
  }

  // ---------- 10. assign each trip to a route + direction ----------
  const linePos = new Map(); // line key -> Map(slug -> [{seg, idx}])
  for (const def of LINE_DEFS) {
    const {segments} = derivedOrder.get(def.key);
    const m = new Map();
    segments.forEach((seg, segIdx) => {
      seg.forEach((slug, idx) => {
        if (!m.has(slug)) m.set(slug, []);
        m.get(slug).push({seg: segIdx, idx});
      });
    });
    linePos.set(def.key, m);
  }
  const routeAssignFailures = [];
  const throughStats = {};
  const sourceGroupCountForRoute = (t, def) => {
    let n = 0;
    for (const gk of t.canon.sourceGroups) {
      const lc = gk.split('|')[0];
      if (def.codes.includes(lc)) n++;
    }
    return n;
  };
  function chooseRoute(t) {
    let best = null;
    for (const def of LINE_DEFS) {
      let prefix = 0;
      for (const s of t.stops) {
        if (def.stationSet.has(s.slug)) prefix++;
        else break;
      }
      if (prefix < 1) continue;
      let inLine = 0;
      for (const s of t.stops) if (def.stationSet.has(s.slug)) inLine++;
      const src = sourceGroupCountForRoute(t, def);
      const score = prefix * 1000000 + inLine * 1000 + src * 10 - LINE_DEFS.indexOf(def) * 0.001;
      if (!best || score > best.score) best = {def, score, prefix, inLine, src};
    }
    return best;
  }
  function directionFor(t, def) {
    const pos = linePos.get(def.key);
    // find the segment carrying most of the trip's stops belonging to this line
    const segVotes = new Map();
    for (const s of t.stops) {
      const entries = pos.get(s.slug);
      if (!entries) continue;
      for (const e of entries) segVotes.set(e.seg, (segVotes.get(e.seg) || 0) + 1);
    }
    let segIdx = null;
    let bestVotes = -1;
    for (const [k, v] of segVotes) {
      if (v > bestVotes) {
        bestVotes = v;
        segIdx = k;
      }
    }
    if (segIdx === null) return {directionId: 0, label: null};
    const seg = derivedOrder.get(def.key).segments[segIdx];
    const idxs = [];
    for (const s of t.stops) {
      const i = seg.indexOf(s.slug);
      if (i >= 0) idxs.push(i);
    }
    let dir = 0;
    for (let i = 1; i < idxs.length; i++) {
      if (idxs[i] !== idxs[i - 1]) {
        dir = idxs[i] > idxs[i - 1] ? 1 : 0;
        break;
      }
    }
    return {directionId: dir, label: def.directionLabels[dir]};
  }
  for (const t of trips) {
    const best = chooseRoute(t);
    if (!best) {
      routeAssignFailures.push({svc: t.svc, title: t.canon.title, stops: t.stops.map((s) => s.name)});
      continue;
    }
    t.routeDef = best.def;
    t.routeScore = best;
    const dirInfo = directionFor(t, best.def);
    t.directionId = dirInfo.directionId;
    t.directionLabel = dirInfo.label;
    t.headsign = t.stops[t.stops.length - 1].name;
    const outside = t.stops.filter((s) => !best.def.stationSet.has(s.slug));
    t.throughStops = outside.map((s) => s.name);
    if (outside.length) {
      throughStats[best.def.routeId] = (throughStats[best.def.routeId] || 0) + 1;
    }
  }
  const validTrips = trips.filter((t) => t.routeDef);

  // ---------- 11. resolve station coordinates via tokai-rail coord-utils ----------
  const osm = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
  const coordIndex = new Map();
  for (const o of osm) {
    const k = norm(o.name);
    if (!coordIndex.has(k)) coordIndex.set(k, []);
    coordIndex.get(k).push({
      lat: Number(o.lat),
      lon: Number(o.lon),
      operator: o.operator || '',
      network: o.network || '',
    });
  }
  const HANKYU_RE = /阪急電鉄|阪急/;
  const ALIASES = {
    大阪梅田: ['大阪梅田', '梅田'],
  };
  function candidatesFor(name) {
    const keys = [norm(name), ...(ALIASES[name] || []).map(norm)];
    const all = [];
    const seen = new Set();
    for (const k of keys) {
      for (const c of coordIndex.get(k) || []) {
        const sig = `${c.lat},${c.lon}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        all.push(c);
      }
    }
    const hk = all.filter((c) => HANKYU_RE.test(`${c.operator} ${c.network}`));
    return hk.length ? hk : all;
  }
  const sharedCoords = new Map();
  const coordPicks = [];
  const coordErrors = [];
  // Resolve in the order of the derived line segments so shared stations stay consistent.
  const resolveOrder = [];
  const seenResolve = new Set();
  for (const def of LINE_DEFS) {
    for (const seg of derivedOrder.get(def.key).segments) {
      for (const slug of seg) if (!seenResolve.has(slug)) {
        seenResolve.add(slug);
        resolveOrder.push(slug);
      }
    }
  }
  for (const slug of allSlugs) if (!seenResolve.has(slug)) resolveOrder.push(slug);
  // Note: resolveStationSequence expects names, and shared cache is keyed by name (normalized).
  // We resolve each connected resolution group separately, seeding shared with already-known coords.
  const allNames = resolveOrder.map((slug) => stationBySlug.get(slug).name);
  const anchors = new Map();
  let cursorAnchor = [34.705419, 135.498372];
  // We resolve line by line from each line's anchor, letting shared cache carry resolved stations.
  for (const def of LINE_DEFS) {
    const {segments} = derivedOrder.get(def.key);
    // Resolve shorter branches first (今津線) and keep shared start stations so distance checks
    // are measured from the junction rather than from the end of the other branch.
    const segsForCoord = segments.slice().sort((a, b) => a.length - b.length);
    const flatSlugs = [];
    for (const seg of segsForCoord) for (const slug of seg) flatSlugs.push(slug);
    if (!flatSlugs.length) continue;
    const names = flatSlugs.map((s) => stationBySlug.get(s).name);
    try {
      const res = resolveStationSequence(names, candidatesFor, {
        anchor: {lat: def.anchor[0], lon: def.anchor[1]},
        maxJumpKm: 15,
        shared: sharedCoords,
        keyOf: norm,
      });
      for (const p of res.picks) {
        coordPicks.push({...p, line: def.name, candidateCount: p.candidates});
      }
    } catch (e) {
      coordErrors.push({line: def.name, error: String(e && e.message ? e.message : e)});
    }
  }
  for (const slug of allSlugs) {
    const st = stationBySlug.get(slug);
    const c = sharedCoords.get(norm(st.name));
    if (!c) {
      coordErrors.push({station: st.name, error: 'coordinate not resolved'});
      continue;
    }
    st.lat = c.lat;
    st.lon = c.lon;
  }
  const unresolved = allSlugs.filter((s) => !Number.isFinite(stationBySlug.get(s).lat));
  if (unresolved.length) throw new Error(`unresolved coordinates: ${unresolved.join(',')}`);

  const coordOutliers = [];
  for (const def of LINE_DEFS) {
    for (const seg of derivedOrder.get(def.key).segments) {
      for (let i = 1; i < seg.length; i++) {
        const a = stationBySlug.get(seg[i - 1]);
        const b = stationBySlug.get(seg[i]);
        const km = distanceKm({lat: a.lat, lon: a.lon}, {lat: b.lat, lon: b.lon});
        if (km > 5) {
          coordOutliers.push({line: def.name, from: a.name, to: b.name, km: Math.round(km * 10) / 10});
        }
      }
    }
  }
  const KANSAI_BOUNDS = {minLat: 33.4, maxLat: 35.9, minLon: 133.9, maxLon: 136.6};
  const coordOutOfBounds = allSlugs
    .map((s) => stationBySlug.get(s))
    .filter(
      (s) =>
        !(s.lat >= KANSAI_BOUNDS.minLat && s.lat <= KANSAI_BOUNDS.maxLat && s.lon >= KANSAI_BOUNDS.minLon && s.lon <= KANSAI_BOUNDS.maxLon),
    )
    .map((s) => ({name: s.name, lat: s.lat, lon: s.lon}));

  // ---------- 12. build GTFS rows & stats ----------
  const stopsList = [];
  const seenStop = new Set();
  for (const def of LINE_DEFS) {
    for (const seg of derivedOrder.get(def.key).segments) {
      for (const slug of seg) {
        if (seenStop.has(slug)) continue;
        seenStop.add(slug);
        const st = stationBySlug.get(slug);
        stopsList.push({id: st.code, name: st.name, lat: st.lat, lon: st.lon});
      }
    }
  }
  for (const slug of allSlugs) {
    if (seenStop.has(slug)) continue;
    seenStop.add(slug);
    const st = stationBySlug.get(slug);
    stopsList.push({id: st.code, name: st.name, lat: st.lat, lon: st.lon});
  }

  // deterministic trip ordering and IDs
  const lineIndex = new Map(LINE_DEFS.map((d, i) => [d.key, i]));
  validTrips.sort(
    (a, b) =>
      lineIndex.get(a.routeDef.key) - lineIndex.get(b.routeDef.key) ||
      (a.svc === b.svc ? 0 : a.svc === 'w' ? -1 : 1) ||
      a.directionId - b.directionId ||
      a.times[0] - b.times[0] ||
      a.sig.localeCompare(b.sig),
  );
  const tripSeqByRouteSvc = new Map();
  const outTrips = [];
  const routeStats = {};
  for (const def of LINE_DEFS) {
    routeStats[def.routeId] = {
      line: def.name,
      routeId: def.routeId,
      stations: def.stationSlugs.length,
      stationOrder: derivedOrder.get(def.key).segments.map((seg) => seg.map((s) => stationBySlug.get(s).name)),
      directions: {
        '0': {label: def.directionLabels[0], weekday: 0, holiday: 0},
        '1': {label: def.directionLabels[1], weekday: 0, holiday: 0},
      },
      trips: 0,
      weekday: 0,
      holiday: 0,
      throughTrips: 0,
      truncatedTrips: 0,
      skippedStopsOverridden: 0,
    };
  }
  const serviceIdFor = (svc) => (svc === 'w' ? 'hankyu_weekday' : 'hankyu_holiday');
  const svcChar = (svc) => (svc === 'w' ? 'w' : 'h');
  for (const t of validTrips) {
    const def = t.routeDef;
    const k = `${def.key}|${t.svc}`;
    const seq = (tripSeqByRouteSvc.get(k) || 0) + 1;
    tripSeqByRouteSvc.set(k, seq);
    const tripId = `HANKYU_${def.key}_${svcChar(t.svc)}_${String(seq).padStart(5, '0')}`;
    t.tripId = tripId;
    outTrips.push({
      routeId: def.routeId,
      serviceId: serviceIdFor(t.svc),
      id: tripId,
      directionId: String(t.directionId),
      headsign: t.headsign,
      stops: t.stops.map((s, i) => ({stopId: s.code, minutes: t.times[i]})),
    });
    const rs = routeStats[def.routeId];
    rs.trips++;
    rs[t.svc === 'w' ? 'weekday' : 'holiday']++;
    rs.directions[String(t.directionId)][t.svc === 'w' ? 'weekday' : 'holiday']++;
    if (t.throughStops.length) {
      rs.throughTrips++;
      if (!throughStats[def.routeId]) throughStats[def.routeId] = 0;
    }
    if (t.droppedPrefix.length || t.droppedSuffix.length) rs.truncatedTrips++;
  }
  for (const [routeId, n] of Object.entries(throughStats)) {
    if (routeStats[routeId]) routeStats[routeId].throughTrips = n;
  }

  // ---------- 13. write feed with shared writeFeed ----------
  const routes = LINE_DEFS.map((def) => ({
    id: def.routeId,
    agencyId: 'hankyu',
    agencyName: '阪急電鉄',
    agencyUrl: 'https://www.hankyu.co.jp/',
    shortName: def.name,
    longName: def.longName,
    routeType: 2,
  }));
  const calendar = [
    {id: 'hankyu_weekday', days: [1, 1, 1, 1, 1, 0, 0], start: START_DATE, end: END_DATE},
    {id: 'hankyu_holiday', days: [0, 0, 0, 0, 0, 1, 1], start: START_DATE, end: END_DATE},
  ];
  const attribution = [
    '阪急電鉄GTFS（非公式変換）',
    '出典: 阪急電鉄 公式サイト「路線・駅」駅時刻表 https://www.hankyu.co.jp/station/umeda.html ほか各駅ページ https://www.hankyu.co.jp/station/{slug}.html',
    '出典: 阪急電鉄 公式サイト 駅別時刻表 https://www.hankyu.co.jp/station/html/ （例: https://www.hankyu.co.jp/station/html/HK-01_ta_2_w.html）',
    '出典: 阪急電鉄 公式サイト 列車別時刻表 https://www.hankyu.co.jp/station/timetable.php',
    `取得日: ${RETRIEVAL_DATE}（web 取得・キャッシュ）`,
    '時刻・路線・駅情報の権利は阪急電鉄株式会社に帰属します。',
    '本ファイルは公式GTFSではありません。阪急電鉄および他社が提供する公式GTFSでもありません。',
    '京都本線・千里線の直通列車は公式の停車駅順をそのまま収録しています。',
    '大阪メトロ堺筋線（天下茶屋方面）・神戸高速線（高速神戸・新開地以遠）・山陽電鉄・能勢電鉄へ直通する区間は、阪急線内の駅で打ち切っています。',
    '神戸高速線の花隈は、阪急の駅として神戸本線ルートに含めています。',
    '今津線は土曜専用時刻表（休日と一部異なる）を省略し、休日時刻表を hankyu_holiday に使用しています。',
  ];
  writeFeed({
    dirName: 'hankyu',
    stopList: stopsList,
    routes,
    calendar,
    trips: outTrips,
    attribution,
    feedVersion: FEED_VERSION,
    startDate: START_DATE,
    endDate: END_DATE,
  });

  // ---------- 14. validate generated feed from disk ----------
  const outDir = path.join(ROOT, 'transit', 'gtfs', 'hankyu');
  const readCsvFile = (name) => parseCsv(fs.readFileSync(path.join(outDir, name), 'utf8'));
  const fStops = readCsvFile('stops.txt');
  const fRoutes = readCsvFile('routes.txt');
  const fTrips = readCsvFile('trips.txt');
  const fStopTimes = readCsvFile('stop_times.txt');
  const fCalendar = readCsvFile('calendar.txt');
  const stopIds = new Set(fStops.map((s) => s.stop_id));
  const stopNames = new Map(fStops.map((s) => [s.stop_id, s.stop_name]));
  const byTrip = new Map();
  for (const st of fStopTimes) {
    if (!byTrip.has(st.trip_id)) byTrip.set(st.trip_id, []);
    byTrip.get(st.trip_id).push(st);
  }
  for (const arr of byTrip.values()) arr.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
  const parseGtfsTime = (v) => {
    const m = /^(\d+):(\d{2}):(\d{2})$/.exec(v);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60;
  };
  const tripErrors = {
    missingStop: 0,
    tooFewStops: 0,
    nonMonotonic: 0,
    badSequence: 0,
    edgeViolation: 0,
    duplicateStop: 0,
    coordinateOutOfBounds: 0,
    samples: [],
  };
  for (const t of fTrips) {
    const rows = byTrip.get(t.trip_id) || [];
    if (rows.length < 2) {
      tripErrors.tooFewStops++;
      continue;
    }
    const slugs = [];
    for (let i = 0; i < rows.length; i++) {
      if (Number(rows[i].stop_sequence) !== i + 1) tripErrors.badSequence++;
      if (!stopIds.has(rows[i].stop_id)) tripErrors.missingStop++;
      slugs.push(rows[i].stop_id);
    }
    if (new Set(slugs).size !== slugs.length) tripErrors.duplicateStop++;
    let prev = null;
    for (const r of rows) {
      const a = parseGtfsTime(r.arrival_time);
      const d = parseGtfsTime(r.departure_time);
      if (a === null || d === null || (prev !== null && (a <= prev || d <= prev))) {
        tripErrors.nonMonotonic++;
        if (tripErrors.samples.length < 15) tripErrors.samples.push({trip: t.trip_id, reason: 'time', stop: r.stop_id, at: r.arrival_time});
        break;
      }
      prev = Math.max(a, d);
    }
    const slugSeq = slugs.map((id) => stationByCode.get(id)?.slug).filter(Boolean);
    const corridor = tripCorridorMatchSlugs(slugSeq);
    if (!corridor) {
      tripErrors.edgeViolation++;
      if (tripErrors.samples.length < 15) {
        tripErrors.samples.push({trip: t.trip_id, reason: 'corridor', stops: slugSeq.map((s) => stationBySlug.get(s)?.name || s)});
      }
    }
  }
  for (const s of fStops) {
    const lat = Number(s.stop_lat);
    const lon = Number(s.stop_lon);
    if (!(lat >= KANSAI_BOUNDS.minLat && lat <= KANSAI_BOUNDS.maxLat && lon >= KANSAI_BOUNDS.minLon && lon <= KANSAI_BOUNDS.maxLon)) {
      tripErrors.coordinateOutOfBounds++;
    }
  }
  const tripsByRouteService = {};
  for (const t of fTrips) {
    if (!tripsByRouteService[t.route_id]) tripsByRouteService[t.route_id] = {};
    tripsByRouteService[t.route_id][t.service_id] = (tripsByRouteService[t.route_id][t.service_id] || 0) + 1;
  }
  const tripsByDirection = {};
  for (const t of fTrips) {
    const k = `${t.route_id}|${t.service_id}|${t.direction_id}`;
    tripsByDirection[k] = (tripsByDirection[k] || 0) + 1;
  }
  const usedStops = new Set(fStopTimes.map((r) => r.stop_id));
  const unusedStops = fStops.filter((s) => !usedStops.has(s.stop_id)).map((s) => s.stop_name);

  // ---------- 15. samples ----------
  const sampleTrips = [];
  const pickSamples = [
    {
      routeId: 'HANKYU_神戸本線',
      svc: 'w',
      desc: '神戸本線 平日・新開地方面（花隈で打ち切り）',
      predicate: (t) => t.droppedSuffix.length > 0 && t.directionId === 1,
    },
    {
      routeId: 'HANKYU_京都本線',
      svc: 'w',
      desc: '京都本線 平日・北千里直通（千里線内も実停車順）',
      predicate: (t) => t.canon.destination === '北千里',
    },
    {
      routeId: 'HANKYU_京都本線',
      svc: 'w',
      desc: '京都本線 平日・天下茶屋方面（天神橋筋六丁目で打ち切り）',
      predicate: (t) => t.canon.destination === '天下茶屋',
    },
    {
      routeId: 'HANKYU_千里線',
      svc: 'w',
      desc: '千里線 平日・京都河原町直通',
      predicate: (t) => t.stops.some((s) => s.slug === 'kawaramachi'),
    },
    {
      routeId: 'HANKYU_今津線',
      svc: 'w',
      desc: '今津線 平日・宝塚方面',
      predicate: (t) => t.canon.destination === '宝塚',
    },
    {
      routeId: 'HANKYU_今津線',
      svc: 'w',
      desc: '今津線 平日・今津方面',
      predicate: (t) => t.canon.destination === '今津',
    },
    {routeId: 'HANKYU_嵐山線', svc: 'w', desc: '嵐山線 平日'},
    {routeId: 'HANKYU_宝塚本線', svc: 'w', desc: '宝塚本線 平日'},
    {routeId: 'HANKYU_箕面線', svc: 'w', desc: '箕面線 平日'},
    {routeId: 'HANKYU_伊丹線', svc: 'w', desc: '伊丹線 平日'},
    {routeId: 'HANKYU_甲陽線', svc: 'w', desc: '甲陽線 平日'},
  ];
  for (const spec of pickSamples) {
    const cand = validTrips.find(
      (t) =>
        t.routeDef.routeId === spec.routeId &&
        t.svc === spec.svc &&
        (!spec.predicate || spec.predicate(t)),
    );
    if (!cand) continue;
    sampleTrips.push({
      description: spec.desc,
      routeId: spec.routeId,
      serviceId: serviceIdFor(cand.svc),
      tripId: cand.tripId,
      directionId: cand.directionId,
      headsign: cand.headsign,
      trainType: cand.canon.type,
      sourceTitle: cand.canon.title,
      stops: cand.stops.map((s, i) => ({
        stopId: s.code,
        name: s.name,
        arrivalMin: i === cand.stops.length - 1 ? cand.times[i] : undefined,
        departureMin: i === cand.stops.length - 1 ? undefined : cand.times[i],
      })),
      droppedPrefixStops: cand.droppedPrefix,
      droppedSuffixStops: [...new Set(cand.droppedSuffix)],
    });
  }

  // ---------- 16. report ----------
  const routeTripSummary = {};
  for (const def of LINE_DEFS) {
    const rs = routeStats[def.routeId];
    routeTripSummary[def.routeId] = {
      line: def.name,
      stations: rs.stations,
      stationOrderSegments: rs.stationOrder,
      directions: rs.directions,
      trips: rs.trips,
      weekday: rs.weekday,
      holiday: rs.holiday,
      throughTrips: rs.throughTrips,
      truncatedTrips: rs.truncatedTrips,
    };
  }
  const report = {
    generatedAt: new Date().toISOString(),
    retrievalDate: RETRIEVAL_DATE,
    feedVersion: FEED_VERSION,
    source: {
      baseUrl: BASE,
      robotsTxt: 'allowed: /station/{slug}.html, /station/html/, /station/timetable.php; disallowed /station/include/ etc. was not requested',
      cacheDir: 'transit/kansai/raw/hankyu',
      linePages: LINE_PAGES.length,
      stationPages: allSlugs.length,
      timetablePages: ttList.length,
      saTimetablePagesSkipped: saFiles.size,
      txDetailPages: fetchTasks.length,
      txFetch: {fetched: txFetched, cached: txCached, failures: txFailures.length},
      fetchStats: {fetchedPages, cachedPages},
    },
    output: {
      dir: 'transit/gtfs/hankyu',
      zip: 'transit/gtfs/hankyu.zip',
      feedVersion: FEED_VERSION,
      startDate: START_DATE,
      endDate: END_DATE,
      agencyId: 'hankyu',
      agencyName: '阪急電鉄',
      routeType: 2,
      attribution,
    },
    summary: {
      routes: routes.length,
      stations: stopsList.length,
      trips: fTrips.length,
      stopTimes: fStopTimes.length,
      services: ['hankyu_weekday', 'hankyu_holiday'],
      tripsByService: {
        hankyu_weekday: fTrips.filter((t) => t.service_id === 'hankyu_weekday').length,
        hankyu_holiday: fTrips.filter((t) => t.service_id === 'hankyu_holiday').length,
      },
      tripsByRouteService,
      tripsByDirection,
      unusedStops,
      uniqueStationCodes: new Set(stopsList.map((s) => s.id)).size,
    },
    routes: routeTripSummary,
    lineStationOrder: orderReport,
    txGrouping: {
      timetableDepartureRows: departures.length,
      feedDepartureRows: matchStats.totalDepartureRows,
      trainGroups: groups.size,
      groupsWithCanonicalTrip: matchStats.groupsWithCanonical,
      groupsWithoutCanonicalTrip: matchStats.groupsWithoutCanonical,
      canonicalFullTrips: canonicalBySig.size,
      truncatedTripsKept: trips.length,
      matchedDeparturesExact: matchStats.matchedExact,
      matchedDeparturesWithin1Min: matchStats.matchedWithin1Min,
      unmatchedDepartures: matchStats.unmatched,
      monotoneGroups: matchStats.monotoneGroups,
      monotoneGroupRate: matchStats.monotoneGroupRate,
      groupingSuccessRate: matchStats.groupingSuccessRate,
      fallbackModeUsed: false,
      fallbackCount: matchStats.groupsWithoutCanonical + matchStats.unmatched,
      mismatchSamples: matchStats.mismatchSamples,
      unmatchedSamples: matchStats.unmatchedSamples,
      txParseFailures,
      skippedGroups,
    },
    truncation: {
      ...truncationStats,
      droppedPrefixStops: truncationStats.droppedPrefixStops,
      droppedSuffixStops: truncationStats.droppedSuffixStops,
      truncatedByDestination: truncationStats.truncatedByDestination,
      throughTripsByRoute: throughStats,
    },
    coordinatePicks: coordPicks,
    coordinateErrors: coordErrors,
    coordinateOutliers: coordOutliers,
    coordinateOutOfBounds: coordOutOfBounds,
    validation: {
      tripsWithTooFewStops: tripErrors.tooFewStops,
      nonMonotonicTrips: tripErrors.nonMonotonic,
      badStopSequence: tripErrors.badSequence,
      missingStopIds: tripErrors.missingStop,
      duplicateStopsInTrip: tripErrors.duplicateStop,
      edgeViolations: tripErrors.edgeViolation,
      edgeViolationSamplesInMemory: edgeViolations,
      coordinateOutOfBounds: tripErrors.coordinateOutOfBounds,
      sampleErrors: tripErrors.samples,
      corridors: corridors.map((c) => ({name: c.name, stations: c.slugs.length})),
      corridorUsage,
      allTripsTwoPlusStops: tripErrors.tooFewStops === 0,
      allTimesStrictlyIncreasing: tripErrors.nonMonotonic === 0,
      allConsecutiveStopsMatchLineOrder: tripErrors.edgeViolation === 0,
      coordinatesWithinKansaiBounds: coordOutOfBounds.length === 0 && tripErrors.coordinateOutOfBounds === 0,
    },
    skipped: {
      osakaMetroSakajaniPages: {files: saFiles.size, note: '大阪メトロ堺筋線の時刻表（天神橋筋六丁目）は対象外。乗換は stop_id K-11 で可能。'},
      imazuSaturdayTimetables: {
        files: skippedSaturday.files,
        departureRows: skippedSaturday.departureRows,
        uniqueTrainCodes: skippedSaturday.uniqueCodes,
        note: '今津線のみ土曜専用時刻表がある。hankyu_holiday には休日時刻表を使用し、土曜の朝の追加列車は含めていない。',
      },
      routeAssignFailures,
    },
    limitations: [
      '公式GTFSではなく、阪急電鉄公式の駅時刻表・列車別時刻表からの非公式変換。',
      '大阪メトロ堺筋線へ直通する列車は天神橋筋六丁目で打ち切り、神戸高速線の高速神戸・新開地以遠と山陽電鉄・能勢電鉄への直通区間も阪急線内の駅（花隈・川西能勢口）で打ち切っている。',
      '神戸高速線の阪急駅は花隈のみのため、独立路線ではなく神戸本線の終端駅として収録。',
      '千里線は公式ページの駅一覧順（淡路・天神橋筋六丁目・柴島…）が実際の運行順と異なるため、列車の停車順から復元した「天神橋筋六丁目・柴島・淡路・下新庄…」を採用。',
      '今津線は西宮北口から今津方面（阪神国道・今津）と宝塚方面（門戸厄神…宝塚）の2枝に分かれ、どちらの列車も2駅以上あり、停車順は公式列車別時刻表どおり。',
      '今津線の土曜専用時刻表（休日ダイヤとの差は早朝の宝塚方面中心）は省略。',
      '列車種別はGTFSの標準項目にないため trip_headsign は終着駅名、種別はレポートと検証にのみ保持。',
      '駅時刻表の時0時台は日付跨ぎの24時台として扱い、GTFSの24:xx表記に変換している。',
      '終着駅の到着時刻は列車別時刻表の到着時刻を使用（欠損なし）。',
    ],
    notes: [
      'TX grouping: 各駅時刻表のリンクから TX 列車ID（末尾の列車コード）で列車を同定し、代表リンクの列車別時刻表（/station/timetable.php）から停車駅・発着時刻を取得した。',
      'TX IDs are station-prefixed; the suffix after the last hyphen is the stable train code within a line/service. Same physical through train can have different suffixes across lines, so canonical trips were deduplicated by full stop/time signature.',
      'Every timetable departure row was verified against the canonical TX trip stop time (groupingSuccessRate).',
      'Route assignment: through trips are assigned to the line of their origin stop (longest leading station prefix); their full actual Hankyu stop sequence is preserved.',
    ],
    sampleTrips,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(RAW, 'parsed-summary.json'),
    JSON.stringify(
      {
        generatedAt: report.generatedAt,
        routes: routeTripSummary,
        lineStationOrder: orderReport,
        txGrouping: {
          trainGroups: report.txGrouping.trainGroups,
          canonicalFullTrips: report.txGrouping.canonicalFullTrips,
          groupingSuccessRate: report.txGrouping.groupingSuccessRate,
          unmatchedDepartures: report.txGrouping.unmatchedDepartures,
        },
      },
      null,
      2,
    ),
  );

  const consoleSummary = {
    routes: Object.fromEntries(
      Object.entries(routeTripSummary).map(([k, v]) => [
        k,
        {stations: v.stations, weekday: v.weekday, holiday: v.holiday, through: v.throughTrips, truncated: v.truncatedTrips},
      ]),
    ),
    stations: stopsList.length,
    trips: fTrips.length,
    stopTimes: fStopTimes.length,
    txPages: fetchTasks.length,
    txGroupingSuccessRate: matchStats.groupingSuccessRate,
    unmatchedDepartures: matchStats.unmatched,
    truncatedTrips: truncationStats.tripsWithDroppedStops,
    coordinateOutliers: coordOutliers,
    coordinateErrors: coordErrors,
    validation: report.validation,
    skipped: {
      osakaMetroPages: saFiles.size,
      imazuSaturdayFiles: skippedSaturday.files,
      imazuSaturdayRows: skippedSaturday.departureRows,
    },
  };
  console.log(JSON.stringify(consoleSummary, null, 2));
  if (
    tripErrors.tooFewStops ||
    tripErrors.nonMonotonic ||
    tripErrors.edgeViolation ||
    tripErrors.missingStop ||
    tripErrors.badSequence ||
    tripErrors.coordinateOutOfBounds ||
    coordOutOfBounds.length
  ) {
    throw new Error('validation failed; see report');
  }
  if (matchStats.groupingSuccessRate < 0.98) {
    throw new Error(`TX grouping success rate too low: ${matchStats.groupingSuccessRate}`);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e) => {
    console.error(e.stack || e);
    process.exit(1);
  });
}
