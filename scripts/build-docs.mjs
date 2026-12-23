import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'docs', 'data-sources.md');
const OUT = path.join(ROOT, 'docs', 'data-sources.html');

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function inline(text) {
  const parts = String(text).split(/(`[^`]+`)/g);
  let out = '';
  for (const part of parts) {
    if (part.length > 1 && part.startsWith('`') && part.endsWith('`')) {
      out += '<code>' + escapeHtml(part.slice(1, -1)) + '</code>';
      continue;
    }
    let s = escapeHtml(part);
    s = s.replace(
      /&lt;(https?:\/\/[^\s&]+?)&gt;/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
    );
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    out += s;
  }
  return out;
}

function parseList(lines, start, baseIndent) {
  let html = '<ul>\n';
  let openLi = false;
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const m = line.match(/^(\s*)- (.*)$/);
    if (!m) break;
    const ind = m[1].length;
    if (ind < baseIndent) break;
    if (ind > baseIndent) {
      const sub = parseList(lines, i, ind);
      if (openLi) html += sub.html;
      i = sub.next;
      continue;
    }
    if (openLi) html += '</li>\n';
    html += '<li>' + inline(m[2]);
    openLi = true;
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim() || /^\s*[-*] /.test(next) || /^#{1,6} /.test(next)) break;
      if (/^\s*```/.test(next)) break;
      const cont = next.match(/^(\s+)(.*)$/);
      if (!cont) break;
      if (cont[1].length <= baseIndent) break;
      html += ' ' + inline(cont[2].trim());
      i++;
    }
  }
  if (openLi) html += '</li>\n';
  html += '</ul>\n';
  return {html, next: i};
}

function parseOrderedList(lines, start, baseIndent) {
  let html = '<ol>\n';
  let openLi = false;
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^(\s*)(\d+)\. (.*)$/);
    if (!m || m[1].length !== baseIndent) break;
    if (openLi) html += '</li>\n';
    html += '<li>' + inline(m[3]);
    openLi = true;
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim() || /^\s*\d+\. /.test(next)) break;
      const fence = next.match(/^(\s*)```(\w*)\s*$/);
      if (fence) {
        const indent = fence[1].length;
        const lang = fence[2];
        i++;
        const code = [];
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          code.push(lines[i].slice(Math.min(indent, lines[i].length)));
          i++;
        }
        if (i < lines.length) i++;
        html +=
          '\n<pre><code' +
          (lang ? ` class="language-${escapeHtml(lang)}"` : '') +
          '>' +
          escapeHtml(code.join('\n')) +
          '</code></pre>\n';
        continue;
      }
      if (/^\s+/.test(next)) {
        html += ' ' + inline(next.trim());
        i++;
        continue;
      }
      break;
    }
  }
  if (openLi) html += '</li>\n';
  html += '</ol>\n';
  return {html, next: i};
}

function convert(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level}>${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const lang = fence[1];
      i++;
      const code = [];
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        '<pre><code' +
          (lang ? ` class="language-${escapeHtml(lang)}"` : '') +
          '>' +
          escapeHtml(code.join('\n')) +
          '</code></pre>',
      );
      continue;
    }
    if (/^\s*- /.test(line)) {
      const indent = line.match(/^(\s*)/)[1].length;
      const res = parseList(lines, i, indent);
      out.push(res.html.trimEnd());
      i = res.next;
      continue;
    }
    if (/^\s*\d+\. /.test(line)) {
      const indent = line.match(/^(\s*)/)[1].length;
      const res = parseOrderedList(lines, i, indent);
      out.push(res.html.trimEnd());
      i = res.next;
      continue;
    }
    const para = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^#{1,3} /.test(lines[i]) && !/^\s*[-*] /.test(lines[i]) && !/^\s*\d+\. /.test(lines[i]) && !/^```/.test(lines[i])) {
      para.push(lines[i].trim());
      i++;
    }
    out.push('<p>' + inline(para.join(' ')) + '</p>');
  }
  return out.join('\n');
}

const md = fs.readFileSync(SRC, 'utf8');
const body = convert(md);

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>データ出典・ライセンス・再生成手順 | 1限リーチマップ</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 16px 48px;
    background: #f8fafc;
    color: #1e293b;
    font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif;
    line-height: 1.8;
    font-size: 15px;
  }
  main {
    max-width: 920px;
    margin: 0 auto;
    background: #fff;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 24px 28px 32px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
  }
  .back {
    display: inline-block;
    margin-bottom: 16px;
    color: #2563eb;
    text-decoration: none;
    font-size: 14px;
  }
  .back:hover { text-decoration: underline; }
  h1 { font-size: 1.6rem; margin: 0 0 16px; padding-bottom: 8px; border-bottom: 2px solid #e2e8f0; }
  h2 { font-size: 1.25rem; margin: 32px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; }
  h3 { font-size: 1.05rem; margin: 24px 0 8px; }
  p { margin: 8px 0; overflow-wrap: anywhere; }
  ul, ol { margin: 8px 0; padding-left: 1.5em; }
  li { margin: 4px 0; overflow-wrap: anywhere; }
  li > ul { margin: 4px 0; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.9em;
    background: #f1f5f9;
    padding: 1px 5px;
    border-radius: 4px;
    overflow-wrap: anywhere;
  }
  pre {
    margin: 10px 0;
    padding: 12px 14px;
    background: #0f172a;
    color: #e2e8f0;
    border-radius: 8px;
    overflow-x: auto;
    line-height: 1.6;
    font-size: 13px;
  }
  pre code { background: transparent; padding: 0; color: inherit; white-space: pre; overflow-wrap: normal; }
  a { color: #2563eb; overflow-wrap: anywhere; }
  strong { font-weight: 700; }
  @media (max-width: 480px) {
    body { padding: 12px 8px 32px; font-size: 14px; }
    main { padding: 16px 14px 24px; border-radius: 8px; }
  }
</style>
</head>
<body>
<main>
<a class="back" href="../index.html">← 地図に戻る</a>
${body}
</main>
</body>
</html>
`;

const CHECK_ONLY = process.argv.includes('--check');
if (CHECK_ONLY) {
  const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (existing !== html) {
    console.error('docs/data-sources.html is out of date. Run: npm run build:docs');
    process.exit(1);
  }
  console.log('docs OK:', path.relative(ROOT, OUT), html.length + ' bytes');
} else {
  fs.writeFileSync(OUT, html, 'utf8');
  console.log('Wrote', OUT, html.length + ' bytes');
}
