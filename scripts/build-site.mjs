import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const FILES = ['index.html', 'styles.css', 'app.js', 'data.js', 'docs/data-sources.html'];
const DIRECTORIES = ['data'];

function directoryStats(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = directoryStats(full);
      files += nested.files;
      bytes += nested.bytes;
    } else if (entry.isFile()) {
      files++;
      bytes += fs.statSync(full).size;
    }
  }
  return {files, bytes};
}

fs.rmSync(DIST, {recursive: true, force: true});
fs.mkdirSync(DIST, {recursive: true});

for (const relative of FILES) {
  const source = path.join(ROOT, relative);
  if (!fs.existsSync(source)) {
    throw new Error(`Missing site file: ${relative}`);
  }
  const destination = path.join(DIST, relative);
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.copyFileSync(source, destination);
}

for (const relative of DIRECTORIES) {
  const source = path.join(ROOT, relative);
  if (!fs.existsSync(source)) {
    throw new Error(`Missing site directory: ${relative}`);
  }
  fs.cpSync(source, path.join(DIST, relative), {recursive: true});
}

fs.writeFileSync(path.join(DIST, '.nojekyll'), '');

const stats = directoryStats(DIST);
console.log(
  `Built site dist/: ${stats.files} files, ${(stats.bytes / 1024 / 1024).toFixed(1)} MB`,
);
