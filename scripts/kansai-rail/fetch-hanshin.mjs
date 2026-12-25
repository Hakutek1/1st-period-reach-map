import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT, fetchCached} from '../tokai-rail/lib.mjs';

const SITE = 'https://www.hanshin.co.jp';
const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'hanshin');
const PAGE_DIR = path.join(RAW, 'pages');
const PDF_DIR = path.join(RAW, 'pdf');
const MANIFEST = path.join(RAW, 'manifest.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function polite(url, file, opts) {
  const existed = fs.existsSync(file) && fs.statSync(file).size > 20;
  const data = await fetchCached(url, file, opts);
  if (!existed) await sleep(180);
  return data;
}
function decodeEntities(s) {
  return String(s ?? '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
const metaJs = await polite(`${SITE}/system/js/front/timetable.json.js`, path.join(RAW, 'timetable.json.js'));
try {
  const j = JSON.parse(String(metaJs).replace(/^var\s+line\s*=\s*/, '').replace(/;\s*$/, ''));
  fs.writeFileSync(path.join(RAW, 'timetable.json'), JSON.stringify(j, null, 2));
} catch {}
const listHtml = await polite(`${SITE}/station/list.html`, path.join(PAGE_DIR, 'list.html'));
const stationPages = [...new Set([...listHtml.matchAll(/href="\/station\/([a-z0-9-]+)\.html"/g)].map((m) => m[1]))].filter((s) => s !== 'list' && s !== 'service');
console.log('station pages', stationPages.length, stationPages.join(','));
const links = [];
const pages = [];
for (const st of stationPages) {
  const html = await polite(`${SITE}/station/${st}.html`, path.join(PAGE_DIR, `${st}.html`));
  const re = /<a\s+href="([^"]+)"[^>]*aria-label="([^"]*時刻表[^"]*)"/g;
  let found = 0;
  for (const m of html.matchAll(re)) {
    const href = decodeEntities(m[1]);
    const label = decodeEntities(m[2]);
    if (!/\.pdf(\?|$)/i.test(href)) continue;
    const u = new URL(href, `${SITE}/station/`);
    const base = path.basename(u.pathname);
    const mm = /^(.+)_([a-z])([12])\.pdf$/i.exec(base);
    if (!mm) continue;
    links.push({station: st, stationSlug: mm[1], dirCode: mm[2], day: mm[3] === '1' ? 'weekday' : 'holiday', label, url: u.href, file: base});
    found++;
  }
  pages.push({station: st, pdfLinks: found, kintetsuLinks: [...html.matchAll(/href="(https:\/\/eki\.kintetsu\.co\.jp[^"]+)"/g)].length});
}
const uniq = [...new Map(links.map((l) => [l.url, l])).values()].sort((a, b) => a.station.localeCompare(b.station) || a.file.localeCompare(b.file));
console.log('pdf links', uniq.length, 'pages no pdf', pages.filter((p) => p.pdfLinks === 0).map((p) => p.station));
fs.mkdirSync(PDF_DIR, {recursive: true});
let done = 0;
for (const l of uniq) {
  const fp = path.join(PDF_DIR, l.file);
  await polite(l.url, fp, {binary: true});
  done++;
  if (done % 25 === 0) console.log('downloaded', done, '/', uniq.length);
}
fs.writeFileSync(MANIFEST, JSON.stringify({fetchedAt: new Date().toISOString(), source: `${SITE}/station/`, pages, pdfs: uniq}, null, 2));
console.log('manifest', MANIFEST, 'pdfs', uniq.length);
