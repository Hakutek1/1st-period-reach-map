import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';

// Nankai Electric Railway / Semboku Rapid Railway timetable PDFs.
// Official static "標準時刻表" PDFs published on www.nankai.co.jp (robots.txt allows
// general paths; we only access static pages/PDFs, never kensaku.nankai.co.jp which
// disallows ClaudeBot). Requests are sequential with a 1.1s delay to avoid the
// site's rate limiter.

const SITE = 'https://www.nankai.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'nankai');
const PAGE_DIR = path.join(RAW, 'pages');
const PDF_DIR = path.join(RAW, 'pdf');
const MANIFEST = path.join(RAW, 'manifest.json');
const STATIONS_PATH = path.join(RAW, 'stations.json');

const LIST_PAGES = ['jikoku', 'jikoku-ka', 'jikoku-sa', 'jikoku-ta', 'jikoku-na', 'jikoku-ha', 'jikoku-ma', 'jikoku-ya', 'jikoku-ra', 'jikoku-wa'];
const SLEEP_MS = 1100;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) map-site/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stripTags(s) {
  return String(s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let lastRequestAt = 0;
async function politeGet(url) {
  const wait = SLEEP_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {headers: {'User-Agent': UA}, redirect: 'follow'});
    if (res.status === 404) return {status: 404};
    if (res.status === 403) return {status: 403};
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      return {status: 200, buf};
    }
    if (attempt === 1) return {status: res.status};
    await sleep(2500);
  }
  return {status: 0};
}

async function fetchPage(page) {
  const file = path.join(PAGE_DIR, `${page}.html`);
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return fs.readFileSync(file, 'utf8');
  const url = `${SITE}/traffic/${page}.html`;
  const r = await politeGet(url);
  if (r.status !== 200) throw new Error(`station list page failed: ${url} (${r.status})`);
  fs.mkdirSync(PAGE_DIR, {recursive: true});
  fs.writeFileSync(file, r.buf);
  return r.buf.toString('utf8');
}

function prefixForCode(code) {
  const fam = String(code).split('-')[0];
  if (['306', '307', '310', '312', '657'].includes(fam)) return 'n';
  if (['308', '309', '683'].includes(fam)) return 'k';
  if (fam === '323') return 's';
  if (fam === '311') return 'a';
  return null;
}

const htmls = {};
for (const page of LIST_PAGES) {
  htmls[page] = await fetchPage(page);
  console.log('page', page, htmls[page].length);
}

// name -> slug from station page links in the list pages
const slugByName = new Map();
for (const html of Object.values(htmls)) {
  for (const m of html.matchAll(/<a\b[^>]*href="\/community\/station\/([a-z0-9_-]+)\.html"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const raw = stripTags(m[2]);
    if (!raw) continue;
    const base = raw.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
    if (!slugByName.has(base)) slugByName.set(base, m[1]);
    if (!slugByName.has(raw)) slugByName.set(raw, m[1]);
  }
}

const stationMap = new Map();
for (const html of Object.values(htmls)) {
  for (const body of html.split('<div class="el-station-list__item"').slice(1)) {
    const name = (body.match(/el-station-list__heading__inner">([^<]+)/) || [])[1];
    if (!name) continue;
    const line = (body.match(/el-station-list__train__inner">([^<]+)/) || [])[1] || '';
    const codes = [...new Set([...body.matchAll(/slCode=([0-9]+-[0-9]+)/g)].map((m) => m[1]))];
    const entry = stationMap.get(name) || {name, slug: slugByName.get(name) || slugByName.get(name.replace(/[（(][^）)]*[）)]\s*$/, '').trim()), lines: new Set(), codes: new Set()};
    if (line) entry.lines.add(line);
    for (const c of codes) entry.codes.add(c);
    stationMap.set(name, entry);
  }
}

const stations = [...stationMap.values()].map((s) => ({
  name: s.name,
  slug: s.slug,
  lines: [...s.lines],
  codes: [...s.codes].sort(),
  prefixes: [...new Set([...s.codes].map(prefixForCode).filter(Boolean))],
}));
fs.mkdirSync(RAW, {recursive: true});
fs.writeFileSync(STATIONS_PATH, JSON.stringify(stations, null, 2));
console.log('stations', stations.length, 'noSlug', stations.filter((s) => !s.slug).map((s) => s.name));

fs.mkdirSync(PDF_DIR, {recursive: true});
const pdfs = [];
const missing = [];
const errors = [];
let requests = 0;
const candidates = [];
for (const st of stations) {
  if (!st.slug) continue;
  for (const prefix of st.prefixes) {
    for (const dir of ['01', '02', '03', '04', '05']) candidates.push({station: st.name, slug: st.slug, prefix, dir});
  }
}
console.log('candidate PDFs', candidates.length);
for (const c of candidates) {
  const file = `${c.slug}_${c.prefix}_${c.dir}.pdf`;
  const fp = path.join(PDF_DIR, file);
  const url = `${SITE}/traffic/jikoku/pdf/${c.slug}/${c.prefix}_${c.dir}.pdf`;
  if (fs.existsSync(fp) && fs.statSync(fp).size > 1000) {
    pdfs.push({...c, file, url, cached: true});
    continue;
  }
  const r = await politeGet(url);
  requests++;
  if (r.status === 200 && r.buf.length > 1000) {
    fs.writeFileSync(fp, r.buf);
    pdfs.push({...c, file, url});
    if (requests % 20 === 0) console.log('fetched', requests, 'pdfs', pdfs.length);
  } else if (r.status === 404) {
    missing.push({...c, url});
  } else if (r.status === 403) {
    errors.push({...c, url, status: 403});
    console.error('BLOCKED 403 - stopping to respect rate limit');
    break;
  } else {
    errors.push({...c, url, status: r.status});
  }
}

fs.writeFileSync(MANIFEST, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${SITE}/traffic/jikoku.html`,
  stations: stations.length,
  candidatePdfs: candidates.length,
  pdfs,
  missing,
  errors,
}, null, 2));
console.log('done pdfs', pdfs.length, 'missing', missing.length, 'errors', errors.length, 'requests', requests);
