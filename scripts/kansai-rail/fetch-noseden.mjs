import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';

// Nose Electric Railway official station pages link to ekitan-provided station timetables.
// noseden.hankyu.co.jp/robots.txt: Allow: /
// noseden.ekitan.com/robots.txt: User-agent: * / Disallow: (empty) => allowed
const SITE = 'https://noseden.hankyu.co.jp';
const STATION_CODES = ['ns01', 'ns02', 'ns03', 'ns04', 'ns05', 'ns06', 'ns07', 'ns08', 'ns09', 'ns10', 'ns11', 'ns12', 'ns13', 'ns14', 'ns21'];
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'noseden');
const STATION_DIR = path.join(RAW, 'station');
const PAGE_DIR = path.join(RAW, 'pages');
const MANIFEST = path.join(RAW, 'manifest.json');
const SLEEP_MS = 800;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) map-site/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let lastRequestAt = 0;
async function politeGet(url) {
  const wait = SLEEP_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA}, redirect: 'follow', signal: AbortSignal.timeout(45000)});
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return {status: 200, buf};
      }
      if (res.status === 404) return {status: 404};
      if (attempt === 1) return {status: res.status};
    } catch (e) {
      if (attempt === 1) return {status: 0, error: String(e)};
    }
    await sleep(1500);
  }
  return {status: 0};
}

fs.mkdirSync(STATION_DIR, {recursive: true});
fs.mkdirSync(PAGE_DIR, {recursive: true});
const stations = [];
const errors = [];
for (const ns of STATION_CODES) {
  const file = path.join(STATION_DIR, `${ns}.html`);
  let html;
  if (fs.existsSync(file) && fs.statSync(file).size > 5000) {
    html = fs.readFileSync(file, 'utf8');
  } else {
    const r = await politeGet(`${SITE}/railway/${ns}.html`);
    if (r.status === 200 && r.buf.length > 5000) {
      fs.writeFileSync(file, r.buf);
      html = r.buf.toString('utf8');
    } else {
      errors.push({ns, status: r.status});
      continue;
    }
  }
  const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
  const name = title.split('駅｜')[0].split('の時刻表')[0].replace(/駅$/, '').replace(/のせでん【能勢電鉄】/, '').trim();
  const links = [...new Set([...html.matchAll(/https:\/\/noseden\.ekitan\.com\/norikae\/timetable\/station\/([0-9-]+)\/(d\d)\?dw=([01])/g)].map((m) => ({url: m[0], code: m[1], dir: m[2], dw: m[3]})))];
  stations.push({ns, name: name.replace(/駅$/, ''), page: `${SITE}/railway/${ns}.html`, links});
}
console.log('stations', stations.length, stations.map((s) => `${s.ns}:${s.name}(${s.links.length})`).join(' '));

const fetched = [];
let requests = 0;
for (const st of stations) {
  for (const l of st.links) {
    const base = `${l.code}_${l.dir}_w${l.dw}`;
    const file = path.join(PAGE_DIR, `${base}.html`);
    if (fs.existsSync(file) && fs.statSync(file).size > 10000) {
      fetched.push({...l, station: st.name, ns: st.ns, file: `${base}.html`, cached: true});
      continue;
    }
    const r = await politeGet(l.url);
    requests++;
    if (r.status === 200 && r.buf.length > 10000) {
      fs.writeFileSync(file, r.buf);
      fetched.push({...l, station: st.name, ns: st.ns, file: `${base}.html`});
      if (requests % 10 === 0) console.log('fetched', requests);
    } else {
      errors.push({...l, ns: st.ns, status: r.status});
    }
  }
}
fs.writeFileSync(MANIFEST, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${SITE}/railway/station.html`,
  timetableProvider: 'https://noseden.ekitan.com/norikae/timetable/station/ (linked from official station pages)',
  revision: '2025-02-22',
  stations: stations.map((s) => ({ns: s.ns, name: s.name, page: s.page})),
  pages: fetched,
  errors,
}, null, 2));
console.log('done pages', fetched.length, 'errors', errors.length);
