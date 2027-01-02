import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../tokai-rail/lib.mjs';

// Shintetsu (Kobe Electric Railway) official "列車別時刻表" PDFs.
// robots.txt allows all except /cms/wp-admin/.
const SITE = 'https://www.shintetsu.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'shintetsu');
const PDF_DIR = path.join(RAW, 'pdf');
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

fs.mkdirSync(PDF_DIR, {recursive: true});
// Fetch the schedule page to confirm the official PDF links.
const schedPath = path.join(RAW, 'schedule.html');
let schedHtml;
if (fs.existsSync(schedPath) && fs.statSync(schedPath).size > 1000) {
  schedHtml = fs.readFileSync(schedPath, 'utf8');
} else {
  const r = await politeGet(`${SITE}/railway/schedule/`);
  if (r.status !== 200) throw new Error('schedule page failed: ' + r.status);
  fs.writeFileSync(schedPath, r.buf);
  schedHtml = r.buf.toString('utf8');
}
const links = [...new Set([...schedHtml.matchAll(/https:\/\/www\.shintetsu\.co\.jp\/railway\/timetbl\/table\/\d+\/[a-z_]+\.pdf/g)].map((m) => m[0]))];
console.log('official PDF links', links.length, links);
const expected = [
  'hei_ari_up', 'hei_ari_down', 'kyu_ari_up', 'kyu_ari_down',
  'hei_ao_up', 'hei_ao_down', 'kyu_ao_up', 'kyu_ao_down',
  'hei_kou', 'kyu_kou',
];
const fetched = [];
const errors = [];
for (const name of expected) {
  const url = links.find((u) => u.endsWith(`/${name}.pdf`));
  if (!url) { errors.push({name, error: 'link not found on schedule page'}); continue; }
  const file = path.join(PDF_DIR, `${name}.pdf`);
  if (fs.existsSync(file) && fs.statSync(file).size > 50000) {
    fetched.push({name, url, file: `${name}.pdf`, bytes: fs.statSync(file).size, cached: true});
    continue;
  }
  const r = await politeGet(url);
  if (r.status === 200 && r.buf.length > 50000 && r.buf.slice(0, 5).toString('latin1') === '%PDF-') {
    fs.writeFileSync(file, r.buf);
    fetched.push({name, url, file: `${name}.pdf`, bytes: r.buf.length});
  } else {
    errors.push({name, url, status: r.status, bytes: r.buf?.length ?? 0});
  }
}
fs.writeFileSync(MANIFEST, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: `${SITE}/railway/schedule/`,
  revision: '2025-03-15',
  links,
  files: fetched,
  errors,
}, null, 2));
console.log('done', fetched.length, 'errors', errors.length, fetched.map((f) => `${f.name}:${f.bytes}`).join(' '));
