import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const GTFS = path.join(ROOT, 'transit', 'gtfs');
const OUT_JSON = path.join(__dirname, 'qa-reports', 'expansion', 'missing-campuses-of-added-universities.json');
const OUT_MD = path.join(__dirname, 'qa-reports', 'expansion', 'missing-campuses-of-added-universities.md');

const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　]/g, '').replace(/ヶ/g, 'ケ').trim();
const ALIAS = new Map([
  ['学習院大学|学習院大学', '目白キャンパス'],
  ['慶應義塾大学|慶應義塾大学', '日吉キャンパス'],
  ['奈良女子大学|奈良女子大学（奈良県）', '奈良女子大学'],
]);

function parseCsvLine(line) {
  const out = [];
  let v = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { v += '"'; i++; }
      else if (ch === '"') q = false;
      else v += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(v); v = ''; }
    else v += ch;
  }
  out.push(v);
  return out;
}

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n').filter((l) => l.length > 0);
  const header = parseCsvLine(lines.shift());
  return lines.map((l) => {
    const vals = parseCsvLine(l);
    return Object.fromEntries(header.map((h, i) => [h, vals[i] ?? '']));
  });
}

function distKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}

function loadRailStops() {
  const all = [];
  const dirs = fs.readdirSync(GTFS);
  for (const name of dirs) {
    const sidecar = path.join(GTFS, name, '..', `${name}.rail-stops.json`);
    if (!fs.existsSync(sidecar)) continue;
    const stopsFile = path.join(GTFS, name, 'stops.txt');
    if (!fs.existsSync(stopsFile)) continue;
    const ids = new Set(JSON.parse(fs.readFileSync(sidecar, 'utf8')).railStopIds || []);
    for (const s of parseCsv(fs.readFileSync(stopsFile, 'utf8'))) {
      if (!ids.has(s.stop_id)) continue;
      const lat = Number(s.stop_lat), lon = Number(s.stop_lon);
      if (!(lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154)) continue;
      all.push({region: name.replace(/_all$/, ''), id: s.stop_id, name: s.stop_name, lat, lon});
    }
  }
  const tokyoZip = path.join(GTFS, 'tokyo_rail.zip');
  if (fs.existsSync(tokyoZip)) {
    for (const s of parseCsv(execFileSync('unzip', ['-p', tokyoZip, 'stops.txt'], {maxBuffer: 64 * 1024 * 1024}).toString('utf8'))) {
      const lat = Number(s.stop_lat), lon = Number(s.stop_lon);
      if (!(lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154)) continue;
      all.push({region: 'kanto', id: s.stop_id, name: s.stop_name, lat, lon});
    }
  }
  const seen = new Set();
  return all.filter((s) => {
    const k = `${s.region}|${s.name}|${s.lat.toFixed(5)}|${s.lon.toFixed(5)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function main() {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'universities.json'), 'utf8')).universities;
  const {UNIVERSITIES} = await import('./station-times.mjs');
  const added = new Map();
  for (const e of UNIVERSITIES) {
    if (!added.has(e.name)) added.set(e.name, []);
    added.get(e.name).push(e);
  }
  const railStops = loadRailStops();

  const missing = [];
  const skippedDuplicates = [];
  const seenCampus = new Set();
  for (const u of catalog) {
    const entries = added.get(u.name);
    if (!entries) continue;
    const covered = new Set(entries.map((e) => norm(e.campus)));
    for (const c of u.campuses || []) {
      const aliasTarget = ALIAS.get(`${u.name}|${c.name}`);
      if (aliasTarget && entries.some((e) => norm(e.campus) === norm(aliasTarget))) continue;
      if (covered.has(norm(c.name))) continue;
      const key = `${u.name}|${norm(c.name)}`;
      if (seenCampus.has(key)) {
        skippedDuplicates.push({university: u.name, campus: c.name, campusId: c.campusId});
        continue;
      }
      seenCampus.add(key);
      let best = null;
      for (const s of railStops) {
        const d = distKm({lat: c.lat, lon: c.lng}, s);
        if (!best || d < best.km) best = {km: d, ...s};
      }
      missing.push({
        university: u.name,
        campus: c.name,
        name_ja: c.name_ja,
        prefecture: c.prefecture || u.prefecture,
        region: c.region || u.region,
        lat: c.lat,
        lng: c.lng,
        website: c.website || '',
        sourceUrl: c.sourceUrl || u.sourceUrl || '',
        existingCampuses: entries.map((e) => e.campus),
        existingEntryIds: entries.map((e) => e.id),
        existingFirstPeriod: entries.map((e) => ({campus: e.campus, firstPeriod: e.firstPeriod})),
        distanceMeters: best ? Math.round(best.km * 1000) : null,
        nearestStation: best ? best.name : null,
        nearestRegion: best ? best.region : null,
        within1500m: best ? best.km <= 1.5 : false,
      });
    }
  }
  missing.sort((a, b) => {
    const da = a.distanceMeters ?? Infinity, db = b.distanceMeters ?? Infinity;
    if (da !== db) return da - db;
    return a.university.localeCompare(b.university, 'ja') || a.campus.localeCompare(b.campus, 'ja');
  });
  const within = missing.filter((m) => m.within1500m);
  const byRegion = {};
  const byPref = {};
  for (const m of missing) {
    const r = m.region || '不明';
    byRegion[r] = byRegion[r] || {total: 0, within1500m: 0};
    byRegion[r].total++;
    if (m.within1500m) byRegion[r].within1500m++;
    byPref[m.prefecture] = (byPref[m.prefecture] || 0) + 1;
  }
  const report = {
    generatedAt: new Date().toISOString(),
    addedUniversities: added.size,
    addedEntries: UNIVERSITIES.length,
    railStopsLoaded: railStops.length,
    totalMissingCampuses: missing.length,
    within1500m: within.length,
    byRegion,
    byPrefecture: byPref,
    skippedDuplicateCampusRecords: skippedDuplicates.length,
    candidates: missing,
  };
  fs.mkdirSync(path.dirname(OUT_JSON), {recursive: true});
  fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));
  let md = `# 追加済み大学の未実装キャンパス候補\n\n生成: ${report.generatedAt}\n\n`;
  md += `- 登録済み大学: ${report.addedUniversities} / エントリ: ${report.addedEntries}\n`;
  md += `- 未登録キャンパス（重複除外）: ${report.totalMissingCampuses}\n`;
  md += `- 最寄り鉄道駅 1.5km以内: ${report.within1500m}\n\n`;
  md += `## 1.5km以内の候補（距離順）\n\n|距離(m)|大学|キャンパス|都道府県|最寄駅|最寄ネットワーク|\n|---:|---|---|---|---|---|\n`;
  for (const m of within) {
    md += `|${m.distanceMeters}|${m.university}|${m.campus}|${m.prefecture}|${m.nearestStation}|${m.nearestRegion}|\n`;
  }
  md += `\n## 1.5km超の候補\n\n|距離(m)|大学|キャンパス|都道府県|最寄駅|\n|---:|---|---|---|---|\n`;
  for (const m of missing.filter((x) => !x.within1500m)) {
    md += `|${m.distanceMeters ?? ''}|${m.university}|${m.campus}|${m.prefecture}|${m.nearestStation ?? ''}|\n`;
  }
  fs.writeFileSync(OUT_MD, md);
  console.log(JSON.stringify({totalMissing: report.totalMissingCampuses, within1500m: within.length, byRegion, railStops: railStops.length}, null, 2));
  console.log('within1500m:', within.map((m) => `${m.university}/${m.campus} (${m.distanceMeters}m ${m.nearestStation}/${m.nearestRegion})`).slice(0, 80));
}

await main();
