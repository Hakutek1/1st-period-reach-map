import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';

// Hankai Tramway official station timetable pages (HTML).
// robots.txt is 404 (no restriction). Requests are sequential with a polite delay.

const SITE = 'https://www.hankai.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'hankai');
const PAGE_DIR = path.join(RAW, 'pages');
const MANIFEST = path.join(RAW, 'manifest.json');
const ROUTE_HTML = path.join(RAW, 'route.html');
const SLEEP_MS = 800;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) map-site/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    await sleep(2000);
  }
  return {status: 0};
}

fs.mkdirSync(RAW, {recursive: true});
let routeHtml;
if (fs.existsSync(ROUTE_HTML) && fs.statSync(ROUTE_HTML).size > 1000) {
  routeHtml = fs.readFileSync(ROUTE_HTML, 'utf8');
} else {
  const r = await politeGet(`${SITE}/route/`);
  if (r.status !== 200) throw new Error(`route page failed: ${r.status}`);
  fs.writeFileSync(ROUTE_HTML, r.buf);
  routeHtml = r.buf.toString('utf8');
}

// Extract stop codes and names from the route page.
// Link pattern: /route/hnNN ; the visible stop name is the anchor text.
const stops = [];
const seen = new Set();
for (const m of routeHtml.matchAll(/<a[^>]+href="\/route\/(hn\d+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
  const code = m[1];
  if (seen.has(code)) continue;
  const name = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  if (!name) continue;
  seen.add(code);
  stops.push({code, name});
}
console.log('stops found', stops.length, stops.map((s) => `${s.code}:${s.name}`).join(' '));
if (stops.length < 30) throw new Error('unexpected stop count');

fs.mkdirSync(PAGE_DIR, {recursive: true});
const fetched = [];
const errors = [];
let requests = 0;
for (const st of stops) {
  const file = path.join(PAGE_DIR, `${st.code}.html`);
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
    fetched.push({...st, file: `${st.code}.html`, cached: true});
    continue;
  }
  const url = `${SITE}/route/${st.code}`;
  const r = await politeGet(url);
  requests++;
  if (r.status === 200 && r.buf.length > 1000) {
    fs.writeFileSync(file, r.buf);
    fetched.push({...st, file: `${st.code}.html`, url});
    if (requests % 10 === 0) console.log('fetched', requests, '/', stops.length);
  } else {
    errors.push({...st, status: r.status});
  }
}
fs.writeFileSync(MANIFEST, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${SITE}/route/`,
  stops,
  pages: fetched,
  errors,
}, null, 2));
console.log('done', fetched.length, 'errors', errors.length, 'requests', requests);
