#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const DEFAULT_PAGE_KEY = /(授業時間|時限|時間割|履修|学生便覧|学生生活|在学生|キャンパスライフ|学年暦|学事|カリキュラム|シラバス|講義|学び|教務|student|current|academics|campuslife|guide|curriculum|schedule|timetable)/i;
const DEFAULT_PDF_KEY = /(授業|時間割|履修|便覧|要領|手引|学則|ガイド|guide|curriculum|schedule|timetable|シラバス|教務)/i;
const DEFAULT_IMAGE_KEY = /(授業|時限|時間割|timetable|schedule|jikan|jugyo|koma|time)/i;
const HIT_PATTERNS = [
  /[ⅠI1１]\s*(?:時限|限|講時|コマ)[^。\n]{0,140}/g,
  /(?:[89]\s*(?:時|[:：])\s*[0-5]\d)[^。\n]{0,30}(?:10|11)\s*(?:時|[:：])\s*[0-5]\d/g,
];

const DEFAULTS = {
  maxPages: 20,
  maxPdfs: 10,
  maxImages: 20,
  depth: 2,
  concurrency: 4,
  timeout: 12000,
  retries: 1,
  cacheDir: path.join(ROOT, '.cache', 'crawl-official'),
  cacheTtlHours: 24,
  maxPdfBytes: 25 * 1024 * 1024,
  maxPdfPages: 120,
  maxPdfChars: 1000000,
  skipPdfText: false,
  noCache: false,
  pageKey: DEFAULT_PAGE_KEY,
  pdfKey: DEFAULT_PDF_KEY,
  imageKey: DEFAULT_IMAGE_KEY,
};

function usage() {
  return `Usage:
  node scripts/research/crawl-official.mjs --url <official-url> [options]
  node scripts/research/crawl-official.mjs --input <targets.json> [options]

Options:
  --url <url>            対象の公式URL（複数指定可）
  --name <label>         --url で指定した場合のラベル
  --input <file>         JSON配列。各要素は {university, campus?, website|url}
  --out <file>           結果JSONの保存先（単一・バッチまとめて）
  --out-dir <dir>        --input 使用時に1対象1JSONで保存
  --max-pages <n>        巡回する最大HTMLページ数（既定 ${DEFAULTS.maxPages}）
  --max-pdfs <n>         PDF本文抽出の最大件数（既定 ${DEFAULTS.maxPdfs}）
  --max-images <n>       収集する最大画像数（既定 ${DEFAULTS.maxImages}）
  --depth <n>            内部リンク追跡の深さ（既定 ${DEFAULTS.depth}）
  --concurrency <n>      並列取得数（既定 ${DEFAULTS.concurrency}）
  --timeout <ms>         1リクエストのタイムアウト（既定 ${DEFAULTS.timeout}）
  --retries <n>          失敗時のリトライ回数（既定 ${DEFAULTS.retries}）
  --cache-dir <dir>      キャッシュディレクトリ（既定 ${path.relative(process.cwd(), DEFAULTS.cacheDir) || DEFAULTS.cacheDir}）
  --cache-ttl-hours <h>  キャッシュ有効時間（既定 ${DEFAULTS.cacheTtlHours}）
  --no-cache             キャッシュを使わない
  --skip-pdf-text        PDFリンク収集のみで本文抽出しない
  --max-pdf-bytes <n>    本文抽出するPDFの最大バイト数（既定 ${DEFAULTS.maxPdfBytes}）
  --page-keywords <re>   ページ追跡キーワードの正規表現
  --pdf-keywords <re>    PDFリンクの関連度判定キーワードの正規表現
  --image-keywords <re>  画像（時限表）判定キーワードの正規表現
  --help                 この使い方を表示
`;
}

function parseArgs(argv) {
  const opts = {...DEFAULTS, urls: [], name: '', input: '', out: '', outDir: ''};
  const arg = (i) => {
    if (i + 1 >= argv.length) throw new Error(`Missing value for ${argv[i]}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      opts.help = true;
    } else if (a === '--url') {
      opts.urls.push(arg(i)); i++;
    } else if (a === '--name') {
      opts.name = arg(i); i++;
    } else if (a === '--input') {
      opts.input = arg(i); i++;
    } else if (a === '--out') {
      opts.out = arg(i); i++;
    } else if (a === '--out-dir') {
      opts.outDir = arg(i); i++;
    } else if (a === '--max-pages') {
      opts.maxPages = Number(arg(i)); i++;
    } else if (a === '--max-pdfs') {
      opts.maxPdfs = Number(arg(i)); i++;
    } else if (a === '--max-images') {
      opts.maxImages = Number(arg(i)); i++;
    } else if (a === '--depth') {
      opts.depth = Number(arg(i)); i++;
    } else if (a === '--concurrency') {
      opts.concurrency = Number(arg(i)); i++;
    } else if (a === '--timeout') {
      opts.timeout = Number(arg(i)); i++;
    } else if (a === '--retries') {
      opts.retries = Number(arg(i)); i++;
    } else if (a === '--cache-dir') {
      opts.cacheDir = path.resolve(arg(i)); i++;
    } else if (a === '--cache-ttl-hours') {
      opts.cacheTtlHours = Number(arg(i)); i++;
    } else if (a === '--no-cache') {
      opts.noCache = true;
    } else if (a === '--skip-pdf-text') {
      opts.skipPdfText = true;
    } else if (a === '--max-pdf-bytes') {
      opts.maxPdfBytes = Number(arg(i)); i++;
    } else if (a === '--page-keywords') {
      opts.pageKey = new RegExp(arg(i)); i++;
    } else if (a === '--pdf-keywords') {
      opts.pdfKey = new RegExp(arg(i)); i++;
    } else if (a === '--image-keywords') {
      opts.imageKey = new RegExp(arg(i)); i++;
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function loadTargets(opts) {
  const targets = [];
  if (opts.input) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(opts.input), 'utf8'));
    const arr = Array.isArray(raw) ? raw : raw.targets || raw.candidates || [];
    for (const t of arr) {
      const url = t.website || t.url || t.sourceUrl;
      if (!url) continue;
      const label = t.name || [t.university, t.campus].filter(Boolean).join(' / ') || url;
      targets.push({name: label, url});
    }
  }
  for (const url of opts.urls) {
    targets.push({name: opts.name || url, url});
  }
  return targets;
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function cacheFileFor(url, ext, opts) {
  if (opts.noCache || !opts.cacheDir) return null;
  return path.join(opts.cacheDir, `${sha256(url)}${ext}`);
}

function readFreshCache(file, ttlHours) {
  if (!file || !fs.existsSync(file)) return null;
  const ageMs = Date.now() - fs.statSync(file).mtimeMs;
  if (ttlHours >= 0 && ageMs > ttlHours * 3600 * 1000) return null;
  return fs.readFileSync(file);
}

function writeCache(file, buf) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, buf);
}

function decodeHtml(buf) {
  const head = buf.subarray(0, 4096).toString('latin1');
  const m = head.match(/charset\s*=\s*["']?([a-zA-Z0-9_\-]+)/i);
  const charset = m ? m[1].toLowerCase() : 'utf-8';
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

async function fetchBuffer(url, opts, {cacheExt = '.bin', timeout = opts.timeout} = {}) {
  const cacheFile = cacheFileFor(url, cacheExt, opts);
  const cached = readFreshCache(cacheFile, opts.cacheTtlHours);
  if (cached) return {buffer: cached, fromCache: true, contentType: '', finalUrl: url};
  let lastErr = null;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeout),
        headers: {'user-agent': 'map-site-crawl-official/1.0'},
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      writeCache(cacheFile, buffer);
      return {
        buffer,
        fromCache: false,
        contentType: res.headers.get('content-type') || '',
        finalUrl: res.url || url,
      };
    } catch (e) {
      lastErr = e;
      const retryable = !e.status || e.status >= 500 || e.status === 429;
      if (!retryable || attempt >= opts.retries) break;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function stripHtml(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function isPdfLink(u) {
  return /\.pdf(\?|$)/i.test(u.pathname + u.search);
}

function isImageLink(u) {
  return /\.(jpg|jpeg|png|webp|gif|bmp)(\?|$)/i.test(u.pathname + u.search);
}

function isSameSite(hostname, rootHost) {
  const h = hostname.replace(/^www\./i, '').toLowerCase();
  return h === rootHost || h.endsWith(`.${rootHost}`);
}

function findHits(text, max = 6) {
  const hits = [];
  const seen = new Set();
  for (const re of HIT_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) && hits.length < max) {
      const snip = m[0].replace(/\s+/g, ' ').trim().slice(0, 220);
      if (!snip || seen.has(snip)) continue;
      seen.add(snip);
      hits.push(snip);
    }
  }
  return hits;
}

function parseAttrs(tag) {
  const attrs = {};
  for (const m of tag.matchAll(/([a-zA-Z0-9_\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        out[i] = {error: e};
      }
    }
  });
  await Promise.all(workers);
  return out;
}

async function extractPdfText(pdfPath, opts) {
  const py = `
import sys
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
limit_pages = int(sys.argv[2])
limit_chars = int(sys.argv[3])
out = []
total = 0
for pg in r.pages[:limit_pages]:
    t = pg.extract_text() or ''
    out.append(t)
    total += len(t)
    if total >= limit_chars:
        break
sys.stdout.write('\\n'.join(out)[:limit_chars])
`;
  const {stdout} = await execFileAsync('python3', ['-c', py, pdfPath, String(opts.maxPdfPages), String(opts.maxPdfChars)], {
    maxBuffer: Math.max(16 * 1024 * 1024, opts.maxPdfChars + 1024 * 1024),
    timeout: Math.max(opts.timeout * 3, 30000),
  });
  return stdout || '';
}

async function crawlOne(target, opts) {
  let base;
  try {
    base = new URL(target.url);
  } catch {
    return {name: target.name, url: target.url, errors: [{url: target.url, error: 'Invalid URL'}], pages: [], pdfs: [], images: [], timeHits: []};
  }
  const rootHost = base.hostname.replace(/^www\./i, '').toLowerCase();
  const visited = new Set();
  const queued = new Set();
  const queue = [];
  const rootUrl = normalizeUrl(base.href);
  queue.push({url: rootUrl, depth: 0});
  queued.add(rootUrl);

  const pages = [];
  const errors = [];
  const timeHits = [];
  const pdfMap = new Map();
  const imageMap = new Map();
  let fetched = 0;

  while (queue.length && fetched < opts.maxPages) {
    const batch = queue.splice(0, Math.min(opts.concurrency, opts.maxPages - fetched));
    const results = await mapLimit(batch, opts.concurrency, async (item) => {
      const res = await fetchBuffer(item.url, opts, {cacheExt: '.html'});
      const html = decodeHtml(res.buffer);
      return {item, html, finalUrl: res.finalUrl};
    });
    for (const r of results) {
      if (!r || r.error) {
        const item = batch[results.indexOf(r)] || {url: 'unknown'};
        errors.push({url: item.url, error: String(r?.error?.message || r?.error)});
        continue;
      }
      fetched++;
      const {item, html, finalUrl} = r;
      if (visited.has(item.url)) continue;
      visited.add(item.url);
      pages.push({url: item.url, finalUrl, depth: item.depth});
      const text = stripHtml(html);
      const hits = findHits(text);
      if (hits.length) {
        timeHits.push({kind: 'html', url: item.url, hits});
      }

      for (const am of html.matchAll(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]{0,600}?)<\/a>/gi)) {
        const href = decodeEntities(am[1] ?? am[2] ?? am[3] ?? '');
        const anchorText = stripHtml(am[4] || '').slice(0, 160);
        if (!href || /^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
        let u;
        try { u = normalizeUrl(new URL(href, finalUrl).href); } catch { continue; }
        if (!u) continue;
        let parsed;
        try { parsed = new URL(u); } catch { continue; }
        if (!/^https?:/i.test(parsed.protocol) || !isSameSite(parsed.hostname, rootHost)) continue;
        if (isPdfLink(parsed)) {
          if (!pdfMap.has(u)) {
            pdfMap.set(u, {
              url: u,
              anchorText,
              sourcePage: item.url,
              matched: opts.pdfKey.test(anchorText) || opts.pdfKey.test(u),
            });
          }
          continue;
        }
        if (isImageLink(parsed)) continue;
        if (item.depth < opts.depth && !visited.has(u) && !queued.has(u)) {
          if (opts.pageKey.test(anchorText) || opts.pageKey.test(u)) {
            queued.add(u);
            queue.push({url: u, depth: item.depth + 1});
          }
        }
      }

      for (const im of html.matchAll(/<img\b[^>]*>/gi)) {
        const attrs = parseAttrs(im[0]);
        const src = attrs.src || attrs['data-src'] || attrs['data-original'];
        if (!src) continue;
        let u;
        try { u = normalizeUrl(new URL(decodeEntities(src), finalUrl).href); } catch { continue; }
        let parsed;
        try { parsed = new URL(u); } catch { continue; }
        if (!/^https?:/i.test(parsed.protocol) || !isImageLink(parsed)) continue;
        const alt = decodeEntities(attrs.alt || attrs.title || '');
        if (!imageMap.has(u)) {
          imageMap.set(u, {url: u, alt: alt.slice(0, 160), sourcePage: item.url});
        }
      }
    }
  }

  const allPdfs = [...pdfMap.values()];
  const allImages = [...imageMap.values()];
  const rankedImages = allImages
    .map((img) => ({...img, matched: opts.imageKey.test(`${img.alt} ${img.url}`)}))
    .sort((a, b) => Number(b.matched) - Number(a.matched))
    .slice(0, opts.maxImages)
    .map(({matched, ...rest}) => rest);

  const pdfs = [];
  if (!opts.skipPdfText && opts.maxPdfs > 0) {
    const picked = [...allPdfs]
      .sort((a, b) => Number(b.matched) - Number(a.matched))
      .slice(0, opts.maxPdfs);
    for (const pdf of picked) {
      const item = {url: pdf.url, anchorText: pdf.anchorText, sourcePage: pdf.sourcePage, matched: pdf.matched, textExtracted: false};
      try {
        const res = await fetchBuffer(pdf.url, opts, {cacheExt: '.pdf', timeout: Math.max(opts.timeout, 30000)});
        item.bytes = res.buffer.length;
        if (res.buffer.length > opts.maxPdfBytes) {
          item.skipped = `PDF exceeds max-pdf-bytes (${res.buffer.length} > ${opts.maxPdfBytes})`;
        } else {
          const pdfPath = cacheFileFor(pdf.url, '.pdf', opts) || path.join(process.cwd(), `.tmp-${sha256(pdf.url)}.pdf`);
          if (!fs.existsSync(pdfPath)) {
            fs.mkdirSync(path.dirname(pdfPath), {recursive: true});
            fs.writeFileSync(pdfPath, res.buffer);
          }
          const text = await extractPdfText(pdfPath, opts);
          item.textExtracted = true;
          item.textLength = text.length;
          const hits = findHits(text);
          item.hits = hits;
          if (hits.length) timeHits.push({kind: 'pdf', url: pdf.url, hits});
          if (!cacheFileFor(pdf.url, '.pdf', opts)) {
            try { fs.unlinkSync(pdfPath); } catch {}
          }
        }
      } catch (e) {
        item.error = e.message.split('\n')[0];
        errors.push({url: pdf.url, error: String(e.message.split('\n')[0])});
      }
      pdfs.push(item);
    }
  }

  return {
    name: target.name,
    url: target.url,
    fetchedPages: pages.length,
    pages,
    pdfLinks: allPdfs,
    pdfs,
    images: rankedImages,
    timeHits,
    errors,
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    console.error(usage());
    process.exit(1);
  }
  if (opts.help) {
    console.log(usage());
    return;
  }
  const targets = loadTargets(opts);
  if (!targets.length) {
    console.error('No target URL. Use --url or --input.');
    console.error(usage());
    process.exit(1);
  }
  if (opts.outDir) fs.mkdirSync(path.resolve(opts.outDir), {recursive: true});

  const results = [];
  for (const target of targets) {
    const result = await crawlOne(target, opts);
    results.push(result);
    if (opts.outDir) {
      const safe = target.name.replace(/[^\p{L}\p{N}_\-]+/gu, '_').slice(0, 80) || sha256(target.url).slice(0, 12);
      const file = path.join(path.resolve(opts.outDir), `${safe}.json`);
      fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
    }
    if (opts.out || opts.outDir) {
      console.log(`[crawl-official] ${target.name}: pages=${result.fetchedPages} pdfLinks=${result.pdfLinks.length} pdfsChecked=${result.pdfs.length} images=${result.images.length} timeHits=${result.timeHits.length} errors=${result.errors.length}`);
    }
  }

  const payload = targets.length === 1 && opts.urls.length === 1 && !opts.input ? results[0] : results;
  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
    console.log(`[crawl-official] wrote ${outPath}`);
  } else if (!opts.outDir) {
    console.log(JSON.stringify(payload, null, 2));
  }
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
