import fs from 'node:fs';
import path from 'node:path';
import {ROOT, fetchCached} from '../tokai-rail/lib.mjs';
const BASE = 'https://timetable.jr-odekake.net/line-timetable';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'jrwest');
const HTML_DIR = path.join(RAW, 'html');
const PAGES = [2234,2235,2274,2275,2280,2283,2298,2299,2300,2301,2310,2311,2393,2396,2861,2863];
const DATES = {weekday: {year: 2026, month: 12, day: 22}, holiday: {year: 2026, month: 12, day: 27}};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const manifest = {fetchedAt: new Date().toISOString(), source: `${BASE}/`, robots: 'Allow: /', pages: []};
let n = 0;
for (const id of PAGES) {
  for (const [dayType, d] of Object.entries(DATES)) {
    const url = `${BASE}/${id}?year=${d.year}&month=${d.month}&day=${d.day}`;
    const file = path.join(HTML_DIR, `${id}_${dayType}.html`);
    const existed = fs.existsSync(file) && fs.statSync(file).size > 20000;
    await fetchCached(url, file);
    if (!existed) await sleep(250);
    manifest.pages.push({id, dayType, date: `${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')}`, url, file: path.basename(file)});
    n++;
    if (n % 8 === 0) console.log('fetched', n, '/', PAGES.length * 2);
  }
}
fs.writeFileSync(path.join(RAW, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('manifest pages', manifest.pages.length);
