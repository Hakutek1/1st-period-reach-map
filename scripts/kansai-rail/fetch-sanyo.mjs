import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';

// Sanyo Electric Railway official timetable search results (server-generated PDFs).
// GET https://www.sanyo-railway.co.jp/tt/index.php?code_station_from=...&code_direction=...&weekend=0|1&version=20200315
// robots.txt is absent (redirects to index.html), so no restriction.
// Requests are sequential with a polite delay (about 200 PDFs).

const SITE = 'https://www.sanyo-railway.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'sanyo');
const PDF_DIR = path.join(RAW, 'pdf');
const MANIFEST = path.join(RAW, 'manifest.json');
const SLEEP_MS = 700;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) map-site/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HONSEN = [
  ['西代', '334-0'], ['板宿', '334-1'], ['東須磨', '334-2'], ['月見山', '334-3'], ['須磨寺', '334-4'],
  ['山陽須磨', '334-5'], ['須磨浦公園', '334-6'], ['山陽塩屋', '334-7'], ['滝の茶屋', '334-8'],
  ['東垂水', '334-9'], ['山陽垂水', '334-10'], ['霞ヶ丘', '334-11'], ['舞子公園', '334-12'],
  ['西舞子', '334-13'], ['大蔵谷', '334-14'], ['人丸前', '334-15'], ['山陽明石', '334-16'],
  ['西新町', '334-17'], ['林崎松江海岸', '334-18'], ['藤江', '334-19'], ['中八木', '334-20'],
  ['江井ヶ島', '334-21'], ['西江井ヶ島', '334-22'], ['山陽魚住', '334-23'], ['東二見', '334-24'],
  ['西二見', '334-42'], ['播磨町', '334-25'], ['別府', '334-26'], ['浜の宮', '334-27'],
  ['尾上の松', '334-28'], ['高砂', '334-29'], ['荒井', '334-30'], ['伊保', '334-31'],
  ['山陽曽根', '334-32'], ['大塩', '334-33'], ['的形', '334-34'], ['八家', '334-35'],
  ['白浜の宮', '334-36'], ['妻鹿', '334-37'], ['飾磨', '334-38'], ['亀山', '334-39'],
  ['手柄', '334-40'], ['山陽姫路', '334-41'],
];
const ABOSHI = [
  ['飾磨', '374-0'], ['西飾磨', '374-1'], ['夢前川', '374-2'], ['広畑', '374-3'],
  ['山陽天満', '374-4'], ['平松', '374-5'], ['山陽網干', '374-6'],
];

let lastRequestAt = 0;
async function politeGet(url) {
  const wait = SLEEP_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {headers: {'User-Agent': UA}, redirect: 'follow', signal: AbortSignal.timeout(45000)});
      if (res.status === 404 || res.status === 500 || res.status === 502) return {status: res.status};
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return {status: 200, buf, contentType: res.headers.get('content-type') || ''};
      }
      if (attempt === 1) return {status: res.status};
    } catch (e) {
      if (attempt === 1) return {status: 0, error: String(e)};
    }
    await sleep(2000);
  }
  return {status: 0};
}

const candidates = [];
for (const [line, list] of [['honsen', HONSEN], ['aboshi', ABOSHI]]) {
  for (const [name, code] of list) {
    for (const dir of ['1', '2']) {
      if (line === 'honsen' && code === '334-41' && dir === '2') continue; // 山陽姫路: 姫路方面なし
      if (line === 'aboshi' && code === '374-0' && dir === '1') continue; // 飾磨(網干線): 飾磨方面なし
      if (line === 'aboshi' && code === '374-6' && dir === '2') continue; // 山陽網干: 網干方面なし
      for (const weekend of ['0', '1']) {
        candidates.push({line, station: name, code, dir, weekend});
      }
    }
  }
}
console.log('candidate PDFs', candidates.length);

fs.mkdirSync(PDF_DIR, {recursive: true});
const results = [];
const errors = [];
let requests = 0;
for (const c of candidates) {
  const base = `${c.code}_d${c.dir}_w${c.weekend}`;
  const pdfPath = path.join(PDF_DIR, `${base}.pdf`);
  const htmlPath = path.join(PDF_DIR, `${base}.html`);
  if (fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 1000) {
    results.push({...c, file: `${base}.pdf`, kind: 'pdf', cached: true});
    continue;
  }
  const url = `${SITE}/tt/index.php?code_station_from=${c.code}&code_direction=${c.dir}&weekend=${c.weekend}&version=20200315`;
  const r = await politeGet(url);
  requests++;
  if (r.status === 200 && r.buf.length > 500) {
    const isPdf = r.buf.slice(0, 5).toString('latin1') === '%PDF-';
    if (isPdf) {
      fs.writeFileSync(pdfPath, r.buf);
      results.push({...c, file: `${base}.pdf`, kind: 'pdf', url});
    } else {
      fs.writeFileSync(htmlPath, r.buf);
      results.push({...c, file: `${base}.html`, kind: 'html', url});
    }
    if (requests % 20 === 0) console.log('fetched', requests, '/', candidates.length);
  } else {
    errors.push({...c, status: r.status});
  }
}
fs.writeFileSync(MANIFEST, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${SITE}/railway/search/timetable/form.html`,
  lineStations: {honsen: HONSEN, aboshi: ABOSHI},
  candidates: candidates.length,
  results,
  errors,
}, null, 2));
console.log('done', results.length, 'errors', errors.length, 'requests', requests);
