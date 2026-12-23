import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const CLEAN_DIR = path.join(ROOT, 'data/osm-clean');
const OVERRIDES_PATH = path.join(ROOT, 'data/university-overrides.json');
const UNIVERSITY_NAME_OVERRIDES_PATH = path.join(ROOT, 'data/university-name-overrides.json');
const CAMPUS_OVERRIDES_PATH = path.join(ROOT, 'data/campus-name-overrides.json');
const CAMPUS_DROP_OVERRIDES_PATH = path.join(ROOT, 'data/campus-drop-overrides.json');
const OUT_JSON = path.join(ROOT, 'data/universities.json');
const OUT_JS = path.join(ROOT, 'data/universities.js');
const KANA_PATH = path.join(ROOT, 'data/university-kana.json');
const GENERIC_CAMPUS_NAME = 'メインキャンパス';
const KANA_DATA = JSON.parse(fs.readFileSync(KANA_PATH, 'utf8'));
const KANA_READINGS = KANA_DATA.readings ?? KANA_DATA;

const REGION_FILES = [
  'hokkaido-tohoku.json',
  'kanto-tokyo-kanagawa.json',
  'kanto-north-east.json',
  'chubu.json',
  'kinki-osaka-hyogo.json',
  'kinki-kyoto-others.json',
  'chugoku-shikoku.json',
  'kyushu-okinawa.json',
];

const RAW_FILES = [
  'hokkaido-tohoku.json',
  'kanto.json',
  'chubu.json',
  'kinki.json',
  'chugoku-shikoku.json',
  'kyushu-okinawa.json',
];

const PREF_REGION = {};
const assign = (region, prefs) => prefs.forEach((p) => (PREF_REGION[p] = region));
assign('北海道・東北', ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県']);
assign('関東', ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県']);
assign('中部', ['新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県']);
assign('近畿', ['三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県']);
assign('中国・四国', ['鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県']);
assign('九州・沖縄', ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県']);

function normalizeName(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/學/g, '学')
    .trim();
}

function displayNameKey(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .trim();
}

const UNIVERSITY_ALIASES = new Map(
  [
    ['駒沢大学', '駒澤大学'],
    ['東京芸術大学', '東京藝術大学'],
    ['慶応義塾大学', '慶應義塾大学'],
    ['沖繩大学', '沖縄大学'],
    ['沖繩国際大学', '沖縄国際大学'],
    ['沖繩キリスト教短期大学', '沖縄キリスト教短期大学'],
    ['沖繩女子短期大学', '沖縄女子短期大学'],
    ['文化女子大学', '文化学園大学'],
    ['京都学園大学', '京都先端科学大学'],
    ['東海女子大学', '東海学院大学'],
    ['常葉学園大学', '常葉大学'],
    ['富山医科薬科大学', '富山大学'],
    ['萩国際大学', '至誠館大学'],
    ['長野県看護大学', '長野県立大学'],
    ['四天王寺短期大学部', '四天王寺短期大学'],
    ['北里研究所・北里大学', '北里大学'],
  ].map(([from, to]) => [normalizeName(from), to]),
);

const UNIVERSITY_PREFECTURE_OVERRIDES = new Map([
  ['近畿大学', '大阪府'],
  ['東海大学', '神奈川県'],
  ['東京農業大学', '東京都'],
  ['慶應義塾大学', '東京都'],
  ['北里大学', '東京都'],
]);

const BANNED_UNIVERSITY_NAMES = new Set(
  [
    '国立大学',
    '公立大学',
    '私立大学',
    '税務大学',
    '静岡県立農業大学',
    '和歌山県農林大学',
    '中小企業基盤整備機構中小企業大学',
    '熊本国立大学',
    'ミシガン州立大学',
    '上海中医薬大学',
    '深圳大学',
  ].map(normalizeName),
);

function stripOrganizationPrefix(rawName) {
  let name = String(rawName ?? '').normalize('NFKC').trim();
  let previous;
  do {
    previous = name;
    name = name.replace(
      /^(?:国立大学法人|公立大学法人|大学共同利用機関法人|独立行政法人|地方独立行政法人|学校法人)\s*/,
      '',
    );
  } while (name !== previous);
  return name.trim();
}

function isCompoundUniversityName(name) {
  const normalized = String(name ?? '').normalize('NFKC');
  if (/[・·/／]/.test(normalized)) {
    const universityMentions = (normalized.match(/大学/g) ?? []).length;
    if (universityMentions >= 2) return true;
  }
  return false;
}

function extractBaseUniversityName(rawName) {
  const s = String(rawName ?? '').normalize('NFKC').trim();
  if (!s) return '';
  if (/(専門学校|各種学校|高等専門学校|高等学校)/.test(s)) return '';
  if (/大学校(?:$|\s|[（(])/.test(s)) return '';
  const match = s.match(/^(.+?(?:大学院大学|大学))/);
  if (!match) return '';
  let base = match[1].replace(/^(?:国立大学法人|公立大学法人|学校法人)/, '').trim();
  if (base === '大学' || base === '短期大学') return '';
  return base;
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function mostCommon(values, fallback = '') {
  const counts = new Map();
  for (const v of values) {
    if (!v) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best = fallback;
  let bestCount = -1;
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

const regionStats = {};
const mergedByName = new Map();
const seenIds = new Set();
const genericCampusHints = new WeakSet();
const MAIN_CAMPUS_NAME_PATTERN = /メイン|本キャンパス|本部/;
const CAMPUS_NAME_PATTERN = /キャンパス/;

for (const file of REGION_FILES) {
  const full = path.join(CLEAN_DIR, file);
  if (!fs.existsSync(full)) throw new Error(`Missing cleaned region file: ${full}`);
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  regionStats[data.region] = {
    universities: data.universities.length,
    campuses: data.universities.reduce((s, u) => s + u.campuses.length, 0),
    stats: data.stats ?? null,
  };

  for (const uni of data.universities) {
    const baseName = String(uni.name ?? '').trim();
    if (!baseName) continue;
    const key = normalizeName(baseName);
    if (!key) continue;

    let target = mergedByName.get(key);
    if (!target) {
      target = {
        id: uni.id,
        name: baseName,
        name_en: '',
        kind: uni.kind === 'junior_college' ? 'junior_college' : 'university',
        source: 'OpenStreetMap',
        campuses: [],
      };
      mergedByName.set(key, target);
    }
    if (uni.name_en && !target.name_en) target.name_en = uni.name_en;
    if (uni.kind === 'university') target.kind = 'university';

    for (const campus of uni.campuses ?? []) {
      const lat = Number(campus.lat);
      const lng = Number(campus.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const prefecture = campus.prefecture || uni.prefecture || '';
      const normalizedCampus = {
        campusId: campus.campusId || '',
        name: String(campus.name ?? '').trim(),
        name_ja: campus.name_ja || '',
        lat,
        lng,
        prefecture,
        city: campus.city || '',
        website: campus.website || '',
        wikidata: campus.wikidata || '',
        osm_type: campus.osm_type || '',
        osm_id: campus.osm_id ?? null,
        amenity: campus.amenity || '',
      };
      const dup = target.campuses.find((c) => {
        if (
          normalizedCampus.osm_type &&
          normalizedCampus.osm_id &&
          c.osm_type === normalizedCampus.osm_type &&
          c.osm_id === normalizedCampus.osm_id
        ) {
          return true;
        }
        return distanceKm([c.lat, c.lng], [lat, lng]) < 0.1;
      });
      if (dup) {
        if (!dup.website && normalizedCampus.website) dup.website = normalizedCampus.website;
        if (!dup.wikidata && normalizedCampus.wikidata) dup.wikidata = normalizedCampus.wikidata;
        if (!dup.name_en && normalizedCampus.name_en) dup.name_en = normalizedCampus.name_en;
        continue;
      }
      target.campuses.push(normalizedCampus);
    }
  }
}

const cleanKeys = new Set(mergedByName.keys());
const rescueCandidates = new Map();

for (const file of RAW_FILES) {
  const full = path.join(ROOT, 'data/osm-regions', file);
  if (!fs.existsSync(full)) continue;
  const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
  for (const record of raw.universities ?? []) {
    const rawName = record.name_ja || record.name || '';
    const base = extractBaseUniversityName(rawName);
    if (!base) continue;
    const key = normalizeName(base);
    if (!key || cleanKeys.has(key)) continue;
    if (!rescueCandidates.has(key)) {
      rescueCandidates.set(key, {base, records: []});
    }
    rescueCandidates.get(key).records.push(record);
  }
}

let rescuedUniversityCount = 0;
for (const {base, records} of rescueCandidates.values()) {
  const valid = records.filter(
    (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)),
  );
  if (valid.length === 0) continue;

  const clusters = [];
  for (const record of valid) {
    const point = {lat: Number(record.lat), lng: Number(record.lng)};
    let cluster = clusters.find((c) =>
      c.points.some((p) => distanceKm([p.lat, p.lng], [point.lat, point.lng]) < 0.25),
    );
    if (!cluster) {
      cluster = {points: [], records: []};
      clusters.push(cluster);
    }
    cluster.points.push(point);
    cluster.records.push(record);
  }
  clusters.sort((a, b) => b.records.length - a.records.length);
  const cluster = clusters[0];
  const selected =
    cluster.records.find((r) => /キャンパス|校舎/.test(r.name_ja || '')) ||
    cluster.records.find((r) => (r.name_ja || '').normalize('NFKC').trim() === base) ||
    cluster.records[0];
  const lat = cluster.points.reduce((s, p) => s + p.lat, 0) / cluster.points.length;
  const lng = cluster.points.reduce((s, p) => s + p.lng, 0) / cluster.points.length;
  const prefecture = selected.prefecture || '';
  let id = `osm-${selected.osm_type || 'node'}-${selected.osm_id ?? rescuedUniversityCount}`;
  if (seenIds.has(id)) {
    let n = 2;
    while (seenIds.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
  }
  seenIds.add(id);
  mergedByName.set(normalizeName(base), {
    id,
    name: base,
    name_en: selected.name_en || '',
    kind: base.includes('短期大学') ? 'junior_college' : 'university',
    source: 'OpenStreetMap',
    rescued: true,
    campuses: [
      {
        campusId: `${id}-c1`,
        name: base,
        name_ja: selected.name_ja || base,
        lat,
        lng,
        prefecture,
        city: selected.city || '',
        website: selected.website || '',
        wikidata: selected.wikidata || '',
        osm_type: selected.osm_type || '',
        osm_id: selected.osm_id ?? null,
        amenity: selected.amenity || '',
      },
    ],
  });
  rescuedUniversityCount++;
}

const existingNames = new Set();
for (const uni of mergedByName.values()) {
  const stripped = stripOrganizationPrefix(uni.name);
  existingNames.add(normalizeName(stripped));
  const alias = UNIVERSITY_ALIASES.get(normalizeName(stripped));
  if (alias) existingNames.add(normalizeName(alias));
}
for (const alias of UNIVERSITY_ALIASES.values()) existingNames.add(normalizeName(alias));

function resolveCanonicalUniversityName(rawName) {
  let name = stripOrganizationPrefix(rawName);
  if (!name || !name.includes('大学')) return '';
  if (BANNED_UNIVERSITY_NAMES.has(normalizeName(name))) return '';
  if (isCompoundUniversityName(name)) return '';

  const alias = UNIVERSITY_ALIASES.get(normalizeName(name));
  if (alias) name = alias;

  for (const prefix of ['国立', '公立', '私立']) {
    if (name.startsWith(prefix)) {
      const suffix = name.slice(prefix.length);
      if (existingNames.has(normalizeName(suffix))) {
        name = suffix;
        break;
      }
    }
  }

  const parts = name.split(/\s+/);
  if (parts.length > 1) {
    const prefixText = parts.slice(0, -1).join(' ');
    const suffix = parts[parts.length - 1];
    if (
      existingNames.has(normalizeName(suffix)) &&
      /(学園|学院|学校|法人|研究所|大学院|Graduate|School|Institute|Center)/i.test(prefixText)
    ) {
      name = suffix;
    }
  }

  const latinPrefix = name.match(/^(.+?)([^\s]*大学)$/);
  if (
    latinPrefix &&
    /[A-Za-z]/.test(latinPrefix[1]) &&
    existingNames.has(normalizeName(latinPrefix[2]))
  ) {
    name = latinPrefix[2];
  }

  const concatenated = name.match(/^(.+大学)(.+短期大学(?:部)?)$/);
  if (concatenated && existingNames.has(normalizeName(concatenated[1]))) {
    return '';
  }

  return name.includes('大学') ? name : '';
}

function mergeCampusLists(targetCampuses, incomingCampuses) {
  for (const campus of incomingCampuses ?? []) {
    const duplicate = targetCampuses.find((c) => {
      if (
        campus.osm_type &&
        campus.osm_id &&
        c.osm_type === campus.osm_type &&
        c.osm_id === campus.osm_id
      ) {
        return true;
      }
      return distanceKm([c.lat, c.lng], [campus.lat, campus.lng]) < 0.1;
    });
    if (duplicate) {
      if (!duplicate.website && campus.website) duplicate.website = campus.website;
      if (!duplicate.wikidata && campus.wikidata) duplicate.wikidata = campus.wikidata;
      if (!duplicate.name_ja && campus.name_ja) duplicate.name_ja = campus.name_ja;
      continue;
    }
    targetCampuses.push({...campus});
  }
}

const consolidated = new Map();
for (const uni of mergedByName.values()) {
  const canonicalName = resolveCanonicalUniversityName(uni.name);
  if (!canonicalName) continue;
  const key = normalizeName(canonicalName);
  let target = consolidated.get(key);
  if (!target) {
    target = {
      ...uni,
      name: canonicalName,
      campuses: [],
    };
    consolidated.set(key, target);
  }
  if (uni.kind === 'university') target.kind = 'university';
  if (!target.name_en && uni.name_en) target.name_en = uni.name_en;
  if (uni.rescued) target.rescued = true;
  mergeCampusLists(target.campuses, uni.campuses);
}

// ---------------------------------------------------------------------------
// Manual overrides (data/university-overrides.json)
// Schema: {updatedAt, overrides: [{name, name_en?, kind?, prefecture?, region?,
//   campuses: [{name, name_ja?, lat, lng, prefecture?, city?, website?,
//               sourceLabel?, sourceUrl?, checkedAt?}]}]}
// Applied after the consolidated map is built and before campusId assignment /
// final prefecture + region computation.
// ---------------------------------------------------------------------------

function loadOverrides() {
  if (!fs.existsSync(OVERRIDES_PATH)) return [];
  const parsed = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'));
  const list = Array.isArray(parsed?.overrides) ? parsed.overrides : [];
  return list.filter((o) => o && typeof o === 'object' && String(o.name ?? '').trim());
}

function loadUniversityNameOverrides() {
  if (!fs.existsSync(UNIVERSITY_NAME_OVERRIDES_PATH)) return [];
  const parsed = JSON.parse(fs.readFileSync(UNIVERSITY_NAME_OVERRIDES_PATH, 'utf8'));
  const list = Array.isArray(parsed?.renames) ? parsed.renames : [];
  return list.filter((o) => o && typeof o === 'object' && String(o.from ?? '').trim() && String(o.to ?? '').trim());
}

function reindexConsolidatedEntry(entry) {
  for (const [key, value] of [...consolidated.entries()]) {
    if (value === entry) consolidated.delete(key);
  }
  const key = normalizeName(entry.name);
  if (key) consolidated.set(key, entry);
}

function applyUniversityNameOverrides() {
  const renames = loadUniversityNameOverrides();
  let applied = 0;
  let merged = 0;
  for (const rename of renames) {
    const source = findConsolidatedByName(rename.from);
    if (!source) {
      console.warn(`Skipping university rename "${rename.from}" -> "${rename.to}": source not found`);
      continue;
    }
    const destination = findConsolidatedByName(rename.to);
    const targetName = String(rename.to).trim();
    if (destination && destination !== source) {
      for (const campus of source.campuses ?? []) campus.isMain = false;
      mergeCampusLists(destination.campuses, source.campuses);
      if (!String(destination.name_en ?? '').trim() && rename.name_en) {
        destination.name_en = String(rename.name_en).trim();
      }
      if (rename.kind) destination.kind = String(rename.kind).trim();
      destination.name = targetName;
      for (const [key, value] of [...consolidated.entries()]) {
        if (value === source) consolidated.delete(key);
      }
      reindexConsolidatedEntry(destination);
      applied++;
      merged++;
      continue;
    }
    source.name = targetName;
    if (rename.name_en) source.name_en = String(rename.name_en).trim();
    if (rename.kind) source.kind = String(rename.kind).trim();
    reindexConsolidatedEntry(source);
    applied++;
  }
  return {applied, merged};
}

function shortStableHash(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 8);
}

function sameCampus(existing, incoming) {
  if (
    incoming.osm_type &&
    incoming.osm_id !== null &&
    incoming.osm_id !== undefined &&
    existing.osm_type === incoming.osm_type &&
    existing.osm_id === incoming.osm_id
  ) {
    return true;
  }
  return distanceKm([existing.lat, existing.lng], [incoming.lat, incoming.lng]) < 0.1;
}

function findConsolidatedByName(name) {
  const key = normalizeName(name);
  if (!key) return null;
  const direct = consolidated.get(key);
  if (direct) return direct;
  for (const uni of consolidated.values()) {
    if (normalizeName(uni.name) === key) return uni;
  }
  return null;
}

function normalizeOverrideCampus(raw, fallbackPrefecture) {
  const lat = Number(raw?.lat);
  const lng = Number(raw?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const trim = (v) => String(v ?? '').trim();
  const campus = {
    campusId: '',
    name: trim(raw.name),
    name_ja: trim(raw.name_ja),
    lat,
    lng,
    prefecture: trim(raw.prefecture) || fallbackPrefecture || '',
    city: trim(raw.city),
    website: trim(raw.website),
    wikidata: '',
    osm_type: trim(raw.osm_type),
    osm_id: raw.osm_id ?? null,
    amenity: '',
  };
  const sourceLabel = trim(raw.sourceLabel);
  const sourceUrl = trim(raw.sourceUrl);
  const checkedAt = trim(raw.checkedAt);
  if (sourceLabel) campus.sourceLabel = sourceLabel;
  if (sourceUrl) campus.sourceUrl = sourceUrl;
  if (checkedAt) campus.checkedAt = checkedAt;
  if (typeof raw.isMain === 'boolean') campus.isMain = raw.isMain;
  return campus;
}

function applyManualOverrides() {
  const overrides = loadOverrides();
  let applied = 0;
  let added = 0;
  let updated = 0;

  const occupiedIds = new Set(seenIds);
  for (const uni of consolidated.values()) {
    if (uni.id) occupiedIds.add(uni.id);
  }

  for (const override of overrides) {
    const overrideName = String(override.name ?? '').trim();
    if (!overrideName) continue;
    const overridePrefecture = String(override.prefecture ?? '').trim();
    const overrideRegion = String(override.region ?? '').trim();
    const overrideCampuses = (Array.isArray(override.campuses) ? override.campuses : [])
      .map((c) => normalizeOverrideCampus(c, overridePrefecture))
      .filter(Boolean);

    const target = findConsolidatedByName(overrideName);
    if (target) {
      let changed = false;
      if (!String(target.name_en ?? '').trim() && override.name_en) {
        target.name_en = String(override.name_en).trim();
        changed = true;
      }
      if (!target.kind && override.kind) {
        target.kind = String(override.kind);
        changed = true;
      }
      if (overridePrefecture && target.prefecture !== overridePrefecture) {
        target.prefecture = overridePrefecture;
        changed = true;
      }
      if (overrideRegion && target.region !== overrideRegion) {
        target.region = overrideRegion;
        changed = true;
      }

      for (const incoming of overrideCampuses) {
        const match = target.campuses.find((c) => sameCampus(c, incoming));
        if (match) {
          if (incoming.name && match.name !== incoming.name) {
            match.name = incoming.name;
            changed = true;
          }
          if (incoming.name_ja && match.name_ja !== incoming.name_ja) {
            match.name_ja = incoming.name_ja;
            changed = true;
          }
          if (incoming.website && match.website !== incoming.website) {
            match.website = incoming.website;
            changed = true;
          }
          if (incoming.prefecture && !match.prefecture) {
            match.prefecture = incoming.prefecture;
            changed = true;
          }
          if (incoming.city && !match.city) {
            match.city = incoming.city;
            changed = true;
          }
          if (typeof incoming.isMain === 'boolean' && match.isMain !== incoming.isMain) {
            match.isMain = incoming.isMain;
            changed = true;
          }
          for (const field of ['sourceLabel', 'sourceUrl', 'checkedAt']) {
            if (incoming[field] && match[field] !== incoming[field]) {
              match[field] = incoming[field];
              changed = true;
            }
          }
          if (!match.wikidata && incoming.wikidata) match.wikidata = incoming.wikidata;
          continue;
        }
        target.campuses.push({
          ...incoming,
          name: incoming.name,
        });
        changed = true;
      }

      applied++;
      if (changed) updated++;
      continue;
    }

    if (overrideCampuses.length === 0) {
      console.warn(`Skipping manual override for "${overrideName}": no valid campuses`);
      continue;
    }

    const key = normalizeName(overrideName);
    const baseHashInput = key;
    let id = `manual-${shortStableHash(baseHashInput)}`;
    let n = 1;
    while (occupiedIds.has(id) || consolidated.has(key)) {
      n++;
      id = `manual-${shortStableHash(`${baseHashInput}#${n}`)}`;
    }

    const kind = String(override.kind ?? '').trim() || 'university';
    const region = overrideRegion || PREF_REGION[overridePrefecture] || '';
    const entry = {
      id,
      name: overrideName,
      name_en: String(override.name_en ?? '').trim(),
      kind,
      prefecture: overridePrefecture,
      region,
      source: 'manual-override',
      manual: true,
      campuses: overrideCampuses.map((campus) => ({
        ...campus,
        name: campus.name,
        prefecture: campus.prefecture || overridePrefecture,
      })),
    };
    consolidated.set(key, entry);
    occupiedIds.add(id);
    applied++;
    added++;
  }

  return {applied, added, updated, fileExists: fs.existsSync(OVERRIDES_PATH)};
}

const universityRenameStats = applyUniversityNameOverrides();
const manualOverrideStats = applyManualOverrides();

function loadCampusNameOverrides() {
  if (!fs.existsSync(CAMPUS_OVERRIDES_PATH)) {
    return {fileExists: false, entries: []};
  }
  const parsed = JSON.parse(fs.readFileSync(CAMPUS_OVERRIDES_PATH, 'utf8'));
  const entries = Array.isArray(parsed?.campuses) ? parsed.campuses : [];
  return {
    fileExists: true,
    entries: entries.filter((entry) => entry && typeof entry === 'object'),
  };
}

function loadCampusDropOverrides() {
  if (!fs.existsSync(CAMPUS_DROP_OVERRIDES_PATH)) {
    return {fileExists: false, entries: []};
  }
  const parsed = JSON.parse(fs.readFileSync(CAMPUS_DROP_OVERRIDES_PATH, 'utf8'));
  const entries = Array.isArray(parsed?.drops)
    ? parsed.drops
    : Array.isArray(parsed?.campuses)
      ? parsed.campuses
      : [];
  return {
    fileExists: true,
    entries: entries.filter((entry) => entry && typeof entry === 'object'),
  };
}

function findCampusNameOverrideTarget(university, override) {
  const campusId = String(override.campusId ?? '').trim();
  if (campusId) {
    return (
      university.campuses.find((campus) => String(campus.campusId ?? '').trim() === campusId) ||
      null
    );
  }
  const osmType = String(override.osm_type ?? '').trim();
  const osmId =
    override.osm_id === null || override.osm_id === undefined
      ? ''
      : String(override.osm_id).trim();
  if (osmType && osmId) {
    return (
      university.campuses.find(
        (campus) =>
          String(campus.osm_type ?? '').trim() === osmType &&
          campus.osm_id !== null &&
          campus.osm_id !== undefined &&
          String(campus.osm_id).trim() === osmId,
      ) || null
    );
  }
  if (osmType || osmId) return null;
  const currentName = String(
    override.currentName ?? override.matchName ?? override.name ?? '',
  ).trim();
  if (!currentName) return null;
  const matches = university.campuses.filter(
    (campus) => String(campus.name ?? '').trim() === currentName,
  );
  return matches.length === 1 ? matches[0] : null;
}

function applyCampusNameOverrides() {
  const {fileExists, entries} = loadCampusNameOverrides();
  let applied = 0;

  for (const override of entries) {
    const universityName = String(override.university ?? '').trim();
    if (!universityName) continue;
    const target = findConsolidatedByName(universityName);
    if (!target) {
      console.warn(`Skipping campus name override for "${universityName}": university not found`);
      continue;
    }
    if (override.action === 'name_en') {
      const nameEn = String(override.name ?? override.name_en ?? '').trim();
      if (nameEn) {
        target.name_en = nameEn;
        applied++;
      }
      continue;
    }
    const campus = findCampusNameOverrideTarget(target, override);
    if (!campus) {
      console.warn(
        `Skipping campus name override for "${universityName}": no unique campus match (${
          override.osm_type ?? ''
        }/${override.osm_id ?? ''}, name=${String(override.name ?? '').trim()})`,
      );
      continue;
    }
    const name = String(override.name ?? '').trim();
    if (name) campus.name = name;
    if (typeof override.isMain === 'boolean') campus.isMain = override.isMain;
    for (const field of ['sourceLabel', 'sourceUrl', 'checkedAt']) {
      const value = String(override[field] ?? '').trim();
      if (value) campus[field] = value;
    }
    applied++;
  }

  return {applied, fileExists};
}

function applyCampusDropOverrides() {
  const {fileExists, entries} = loadCampusDropOverrides();
  let dropped = 0;

  for (const override of entries) {
    const universityName = String(override.university ?? '').trim();
    if (!universityName) continue;
    const target = findConsolidatedByName(universityName);
    if (!target) {
      console.warn(`Skipping campus drop for "${universityName}": university not found`);
      continue;
    }
    const campus = findCampusNameOverrideTarget(target, override);
    if (!campus) {
      console.warn(
        `Skipping campus drop for "${universityName}": no unique campus match (${
          override.osm_type ?? ''
        }/${override.osm_id ?? ''}, name=${String(override.name ?? override.currentName ?? '').trim()})`,
      );
      continue;
    }
    const index = target.campuses.indexOf(campus);
    if (index >= 0) {
      target.campuses.splice(index, 1);
      dropped++;
    }
  }

  return {dropped, fileExists};
}

function resolveGenericCampusNames() {
  for (const university of consolidated.values()) {
    const universityName = String(university.name ?? '').trim();
    const generic = university.campuses.filter((campus) => {
      const name = String(campus.name ?? '').trim();
      return !name || name === GENERIC_CAMPUS_NAME;
    });
    if (generic.length === 0) continue;

    if (university.campuses.length === 1) {
      const campus = generic[0];
      campus.name = universityName || '第1キャンパス';
      genericCampusHints.add(campus);
      continue;
    }

    const taken = new Set(
      university.campuses
        .filter((campus) => !generic.includes(campus))
        .map((campus) => displayNameKey(campus.name))
        .filter(Boolean),
    );
    generic.forEach((campus, index) => {
      const ordinal = university.campuses.indexOf(campus) + 1;
      let name;
      if (index === 0 && universityName) {
        name = universityName;
      } else {
        const suffix =
          String(campus.city ?? '').trim() ||
          String(campus.prefecture ?? '').trim() ||
          `第${ordinal}キャンパス`;
        name = universityName ? `${universityName}（${suffix}）` : `第${ordinal}キャンパス`;
        if (taken.has(displayNameKey(name)) || name === universityName) {
          name = universityName ? `${universityName}（第${ordinal}キャンパス）` : `第${ordinal}キャンパス`;
        }
      }
      campus.name = name;
      taken.add(displayNameKey(name));
      genericCampusHints.add(campus);
    });
  }
}

function isCampusMainNameHint(campus) {
  return MAIN_CAMPUS_NAME_PATTERN.test(String(campus.name ?? ''));
}

function normalizeMainCampusFlags(list) {
  let assigned = 0;
  for (const university of list) {
    const campuses = university.campuses;
    if (campuses.length === 0) continue;

    let chosen;
    if (campuses.length === 1) {
      chosen = campuses[0];
    } else {
      const flagged = campuses.filter((campus) => campus.isMain === true);
      const pool = flagged.length > 0 ? flagged : campuses;
      const inPrefecture = pool.filter(
        (campus) => campus.prefecture && campus.prefecture === university.prefecture,
      );
      const preferred = inPrefecture.length > 0 ? inPrefecture : pool;
      chosen =
        preferred.find(isCampusMainNameHint) ||
        preferred.find((campus) => genericCampusHints.has(campus)) ||
        preferred.find((campus) => CAMPUS_NAME_PATTERN.test(String(campus.name ?? ''))) ||
        preferred[0];
    }

    for (const campus of campuses) campus.isMain = campus === chosen;
    assigned++;
  }
  return assigned;
}

const campusNameOverrideStats = applyCampusNameOverrides();
const campusDropOverrideStats = applyCampusDropOverrides();
resolveGenericCampusNames();

const universities = [];
const finalIds = new Set();
for (const uni of consolidated.values()) {
  if (uni.campuses.length === 0) continue;
  let id = uni.id || `uni-${universities.length + 1}`;
  if (finalIds.has(id)) {
    let n = 2;
    while (finalIds.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
  }
  finalIds.add(id);

  const usedCampusIds = new Set();
  uni.campuses.forEach((campus, i) => {
    let cid = campus.campusId || `${id}-c${i + 1}`;
    if (usedCampusIds.has(cid)) {
      let n = 2;
      while (usedCampusIds.has(`${cid}-${n}`)) n++;
      cid = `${cid}-${n}`;
    }
    usedCampusIds.add(cid);
    campus.campusId = cid;
    const region = PREF_REGION[campus.prefecture] || '';
    if (region && !campus.region) campus.region = region;
  });

  const prefectures = [...new Set(uni.campuses.map((c) => c.prefecture).filter(Boolean))];
  const regions = [...new Set(uni.campuses.map((c) => c.region).filter(Boolean))];
  const mainCampus =
    uni.campuses.find((c) => c.isMain === true) ||
    uni.campuses.find(isCampusMainNameHint) ||
    uni.campuses.find((c) => genericCampusHints.has(c)) ||
    uni.campuses.find((c) => CAMPUS_NAME_PATTERN.test(String(c.name ?? ''))) ||
    uni.campuses[0];
  const prefecture =
    uni.prefecture ||
    UNIVERSITY_PREFECTURE_OVERRIDES.get(uni.name) ||
    mainCampus?.prefecture ||
    mostCommon(uni.campuses.map((c) => c.prefecture), prefectures[0] ?? '');
  const region = uni.region || PREF_REGION[prefecture] || regions[0] || '';
  const nameEn = uni.name_en || uni.campuses.find((c) => c.name_en)?.name_en || '';

  universities.push({
    id,
    name: uni.name,
    name_kana: String(KANA_READINGS[uni.name] ?? '').trim(),
    name_en: nameEn,
    kind: uni.kind,
    prefecture,
    prefectures,
    region,
    regions,
    source: uni.source || 'OpenStreetMap',
    campuses: uni.campuses,
  });
}

const missingKana = universities.filter((u) => !u.name_kana);
if (missingKana.length > 0) {
  throw new Error(
    `Missing kana readings for ${missingKana.length} universities: ${missingKana
      .slice(0, 10)
      .map((u) => u.name)
      .join(', ')}`,
  );
}
const invalidKana = universities.filter((u) => !/^[ぁ-ゖー]+$/.test(u.name_kana));
if (invalidKana.length > 0) {
  throw new Error(
    `Invalid kana readings: ${invalidKana
      .slice(0, 10)
      .map((u) => `${u.name} => ${u.name_kana}`)
      .join(', ')}`,
  );
}
universities.sort(
  (a, b) =>
    a.name_kana.localeCompare(b.name_kana, 'ja') || a.name.localeCompare(b.name, 'ja'),
);

for (const university of universities) {
  university.campuses.forEach((campus, index) => {
    campus.campusId = `${university.id}-c${index + 1}`;
  });
}

const mainCampusStats = normalizeMainCampusFlags(universities);

for (const university of universities) {
  university.campuses.forEach((campus, index) => {
    if (String(campus.name ?? '').trim() === GENERIC_CAMPUS_NAME) {
      campus.name =
        university.campuses.length === 1
          ? university.name
          : `${university.name}（第${index + 1}キャンパス）`;
    }
  });
}

const byRegion = {};
const byPrefecture = {};
for (const university of universities) {
  byRegion[university.region] = (byRegion[university.region] ?? 0) + 1;
  byPrefecture[university.prefecture] = (byPrefecture[university.prefecture] ?? 0) + 1;
}

const payload = {
  generatedAt: new Date().toISOString(),
  source: 'OpenStreetMap via Overpass API (ODbL)',
  license: 'ODbL',
  kanaSource: KANA_DATA.source ?? '',
  stats: {
    universities: universities.length,
    campuses: universities.reduce((s, u) => s + u.campuses.length, 0),
    byKind: {
      university: universities.filter((u) => u.kind === 'university').length,
      junior_college: universities.filter((u) => u.kind === 'junior_college').length,
    },
    rescuedUniversities: rescuedUniversityCount,
    nameKanaCovered: universities.filter((u) => Boolean(u.name_kana)).length,
    manualOverridesApplied: manualOverrideStats.applied,
    manualOverridesAdded: manualOverrideStats.added,
    manualOverridesUpdated: manualOverrideStats.updated,
    universityRenamesApplied: universityRenameStats.applied,
    universityRenamesMerged: universityRenameStats.merged,
    campusNameOverridesApplied: campusNameOverrideStats.applied,
    campusDropped: campusDropOverrideStats.dropped,
    mainCampusAssigned: mainCampusStats,
    regionInputs: regionStats,
    byRegion,
    byPrefecture,
  },
  universities,
};

fs.writeFileSync(OUT_JSON, JSON.stringify(payload, null, 2));
fs.writeFileSync(OUT_JS, `window.UNIVERSITIES_DATA = ${JSON.stringify(payload)};\n`);
console.log(
  `Wrote ${OUT_JSON} and ${OUT_JS}: ${payload.stats.universities} universities, ${payload.stats.campuses} campuses (${payload.stats.byKind.university} universities, ${payload.stats.byKind.junior_college} junior colleges, ${rescuedUniversityCount} rescued)`,
);
console.log(
  `University renames: ${universityRenameStats.applied} applied, ${universityRenameStats.merged} merged into existing records`,
);
console.log(
  `Manual overrides (${
    manualOverrideStats.fileExists ? 'data/university-overrides.json' : 'no overrides file'
  }): ${manualOverrideStats.applied} applied, ${manualOverrideStats.updated} updated, ${manualOverrideStats.added} added`,
);
console.log(
  `Campus name overrides (${
    campusNameOverrideStats.fileExists
      ? 'data/campus-name-overrides.json'
      : 'no campus overrides file'
  }): ${campusNameOverrideStats.applied} applied; main campuses assigned: ${mainCampusStats}`,
);
for (const [region, s] of Object.entries(regionStats)) {
  console.log(`  ${region}: ${s.universities} universities, ${s.campuses} campuses`);
}
