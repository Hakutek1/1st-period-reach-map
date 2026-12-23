import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'transit', 'nagoya', 'raw', 'meitetsu');
const INDEX_URL = 'https://www.meitetsu.co.jp/train/timetable/';
const BASE = 'https://www.meitetsu.co.jp';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(DIR, {recursive: true});
  let html = '';
  const indexFile = path.join(DIR, 'index.html');
  if (fs.existsSync(indexFile) && fs.statSync(indexFile).size > 1000) {
    html = fs.readFileSync(indexFile, 'utf8');
  } else {
    const res = await fetch(INDEX_URL, {
      headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) NagoyaReachabilityPilot/1.0'},
    });
    if (!res.ok) throw new Error('index fetch ' + res.status);
    html = await res.text();
    fs.writeFileSync(indexFile, html, 'utf8');
  }

  // Sequential token parse over line headings, direction headings, and PDF anchors.
  const entries = [];
  let line = '';
  let direction = '';
  const tokenRe =
    /<h3>([\s\S]*?)<\/h3>|<h4>([\s\S]*?)<\/h4>|<a\s+href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = tokenRe.exec(html))) {
    if (m[1] !== undefined) {
      line = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    } else if (m[2] !== undefined) {
      direction = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    } else {
      const href = m[3];
      if (!href.includes('icsFiles')) continue;
      const label = m[4].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const dayType = label.includes('平日')
        ? 'weekday'
        : label.includes('土') || label.includes('休日')
          ? 'holiday'
          : 'other';
      entries.push({
        line,
        direction,
        dayType,
        label,
        url: href.startsWith('http') ? href : BASE + href,
      });
    }
  }
  console.log('parsed entries:', entries.length);

  let downloaded = 0;
  let skipped = 0;
  const concurrency = 4;
  let i = 0;
  async function worker() {
    while (i < entries.length) {
      const idx = i++;
      const e = entries[idx];
      const file = path.join(DIR, path.basename(new URL(e.url).pathname));
      e.file = file;
      if (fs.existsSync(file) && fs.statSync(file).size > 5000) {
        skipped++;
        continue;
      }
      const res = await fetch(e.url, {
        headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) NagoyaReachabilityPilot/1.0'},
      });
      if (!res.ok) {
        console.warn('failed', res.status, e.url);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(file, buf);
      downloaded++;
      console.log(`  [${idx + 1}/${entries.length}] ${path.basename(file)} ${buf.length} bytes`);
      await sleep(150);
    }
  }
  await Promise.all(Array.from({length: concurrency}, worker));
  const manifest = entries.map((e) => ({
    line: e.line,
    direction: e.direction,
    dayType: e.dayType,
    label: e.label,
    url: e.url,
    file: path.basename(e.file || new URL(e.url).pathname),
  }));
  fs.writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(manifest, null, 1));
  console.log('downloaded:', downloaded, 'skipped:', skipped, 'total:', entries.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
