import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const INPUT_JSON = path.join(ROOT, 'data/universities.json');
const REPORT_JSON = path.join(ROOT, 'scripts/qa-report.json');
const MAX_ITEMS = 200;

const WATCHLIST = ['青森公立大学', '茨城県立医療大学', 'SBI大学院大学'];

const PREF_REGION = {};
const assign = (region, prefs) => prefs.forEach((p) => (PREF_REGION[p] = region));
assign('北海道・東北', ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県']);
assign('関東', ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県']);
assign('中部', ['新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県']);
assign('近畿', ['三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県']);
assign('中国・四国', ['鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県']);
assign('九州・沖縄', ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県']);

const LAT_RANGE = [20, 46];
const LNG_RANGE = [122, 154];
const DUPLICATE_DISTANCE_METERS = 100;
const GENERIC_CAMPUS_NAME = 'メインキャンパス';

function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/學/g, '学')
    .trim();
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

function makeCollector() {
  const items = [];
  let total = 0;
  return {
    add(item) {
      total++;
      if (items.length < MAX_ITEMS) items.push(item);
    },
    finalize() {
      return {total, returned: items.length, items};
    },
  };
}

function runQa(data) {
  const universities = Array.isArray(data?.universities) ? data.universities : [];

  const collectors = {
    missingWatchlist: makeCollector(),
    nameEnMissing: makeCollector(),
    nameKanaMissing: makeCollector(),
    nameKanaInvalid: makeCollector(),
    genericMainCampus: makeCollector(),
    genericCampusNames: makeCollector(),
    isMainMissing: makeCollector(),
    isMainMultiple: makeCollector(),
    singleCampusNotMain: makeCollector(),
    duplicateCampuses: makeCollector(),
    prefectureNotInCampuses: makeCollector(),
    regionMismatch: makeCollector(),
    abnormalCoordinates: makeCollector(),
    noCampuses: makeCollector(),
    singleCampus: makeCollector(),
  };

  const normalizedNames = new Set(
    universities.map((u) => normalizeName(u?.name)).filter((name) => Boolean(name)),
  );

  let universityCount = 0;
  let campusCount = 0;

  for (const watchName of WATCHLIST) {
    if (!normalizedNames.has(normalizeName(watchName))) {
      collectors.missingWatchlist.add({name: watchName});
    }
  }

  for (const uni of universities) {
    universityCount++;
    const id = uni?.id ?? '';
    const name = uni?.name ?? '';
    const campuses = Array.isArray(uni?.campuses) ? uni.campuses : [];
    const campusPrefectures = [...new Set(campuses.map((c) => c?.prefecture).filter(Boolean))];

    if (!String(uni?.name_en ?? '').trim()) {
      collectors.nameEnMissing.add({id, name, prefecture: uni?.prefecture ?? ''});
    }

    const nameKana = String(uni?.name_kana ?? '').trim();
    if (!nameKana) {
      collectors.nameKanaMissing.add({id, name});
    } else if (!/^[ぁ-ゖー]+$/.test(nameKana)) {
      collectors.nameKanaInvalid.add({id, name, name_kana: nameKana});
    }

    if (campuses.length === 0) {
      collectors.noCampuses.add({id, name});
    }

    if (campuses.length === 1) {
      collectors.singleCampus.add({id, name});
    }

    if (campuses.length >= 2) {
      const genericCount = campuses.filter(
        (c) => String(c?.name ?? '').trim() === GENERIC_CAMPUS_NAME,
      ).length;
      if (genericCount >= 2 && genericCount / campuses.length >= 0.5) {
        collectors.genericMainCampus.add({
          id,
          name,
          campuses: campuses.length,
          genericCampuses: genericCount,
        });
      }
    }

    const mainCampuses = campuses.filter((c) => c?.isMain === true);
    if (campuses.length > 0 && mainCampuses.length === 0) {
      collectors.isMainMissing.add({
        id,
        name,
        campuses: campuses.length,
        campusIds: campuses.map((c) => c?.campusId ?? ''),
      });
    }
    if (mainCampuses.length > 1) {
      collectors.isMainMultiple.add({
        id,
        name,
        mainCampusIds: mainCampuses.map((c) => c?.campusId ?? ''),
        mainCampusNames: mainCampuses.map((c) => c?.name ?? ''),
      });
    }
    if (campuses.length === 1 && campuses[0]?.isMain !== true) {
      collectors.singleCampusNotMain.add({
        id,
        name,
        campusId: campuses[0]?.campusId ?? '',
        campusName: campuses[0]?.name ?? '',
      });
    }

    const prefecture = String(uni?.prefecture ?? '').trim();
    if (prefecture && !campusPrefectures.includes(prefecture)) {
      collectors.prefectureNotInCampuses.add({
        id,
        name,
        prefecture,
        campusPrefectures,
      });
    }

    const region = String(uni?.region ?? '').trim();
    const expectedRegion = PREF_REGION[prefecture];
    if (prefecture && expectedRegion && region !== expectedRegion) {
      collectors.regionMismatch.add({
        id,
        name,
        prefecture,
        region,
        expectedRegion,
      });
    }

    // near-duplicate / duplicate campuses within the same university
    for (let i = 0; i < campuses.length; i++) {
      for (let j = i + 1; j < campuses.length; j++) {
        const a = campuses[i];
        const b = campuses[j];
        const aLat = Number(a?.lat);
        const aLng = Number(a?.lng);
        const bLat = Number(b?.lat);
        const bLng = Number(b?.lng);
        if (
          !Number.isFinite(aLat) ||
          !Number.isFinite(aLng) ||
          !Number.isFinite(bLat) ||
          !Number.isFinite(bLng)
        ) {
          continue;
        }
        const meters = distanceKm([aLat, aLng], [bLat, bLng]) * 1000;
        if (meters < DUPLICATE_DISTANCE_METERS) {
          collectors.duplicateCampuses.add({
            universityId: id,
            universityName: name,
            distanceMeters: Number(meters.toFixed(1)),
            campusA: {campusId: a?.campusId ?? '', name: a?.name ?? ''},
            campusB: {campusId: b?.campusId ?? '', name: b?.name ?? ''},
          });
        }
      }
    }

    for (const campus of campuses) {
      campusCount++;
      if (String(campus?.name ?? '').trim() === GENERIC_CAMPUS_NAME) {
        collectors.genericCampusNames.add({
          universityId: id,
          universityName: name,
          campusId: campus?.campusId ?? '',
          campusName: campus?.name ?? '',
        });
      }
      const lat = Number(campus?.lat);
      const lng = Number(campus?.lng);
      let reason = '';
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        reason = 'non-finite coordinate';
      } else if (
        lat < LAT_RANGE[0] ||
        lat > LAT_RANGE[1] ||
        lng < LNG_RANGE[0] ||
        lng > LNG_RANGE[1]
      ) {
        reason = 'out of Japan bounds';
      }
      if (reason) {
        collectors.abnormalCoordinates.add({
          universityId: id,
          universityName: name,
          campusId: campus?.campusId ?? '',
          campusName: campus?.name ?? '',
          lat: campus?.lat ?? null,
          lng: campus?.lng ?? null,
          reason,
        });
      }
    }
  }

  const findings = {};
  for (const [key, collector] of Object.entries(collectors)) {
    findings[key] = collector.finalize();
  }

  return {
    generatedAt: new Date().toISOString(),
    input: 'data/universities.json',
    watchlist: WATCHLIST,
    summary: {
      universities: universityCount,
      campuses: campusCount,
      watchlistExpected: WATCHLIST.length,
      missingWatchlist: findings.missingWatchlist.total,
      nameEnMissing: findings.nameEnMissing.total,
      nameKanaMissing: findings.nameKanaMissing.total,
      nameKanaInvalid: findings.nameKanaInvalid.total,
      genericMainCampusNames: findings.genericMainCampus.total,
      genericCampusNames: findings.genericCampusNames.total,
      isMainMissing: findings.isMainMissing.total,
      isMainMultiple: findings.isMainMultiple.total,
      singleCampusNotMain: findings.singleCampusNotMain.total,
      nearDuplicateCampusPairs: findings.duplicateCampuses.total,
      prefectureNotInCampuses: findings.prefectureNotInCampuses.total,
      regionMismatch: findings.regionMismatch.total,
      abnormalCoordinates: findings.abnormalCoordinates.total,
      universitiesWithoutCampuses: findings.noCampuses.total,
      singleCampusUniversities: findings.singleCampus.total,
    },
    findings,
  };
}

function main() {
  let data;
  try {
    const raw = fs.readFileSync(INPUT_JSON, 'utf8');
    data = JSON.parse(raw);
  } catch (error) {
    console.error(`Failed to read/parse ${INPUT_JSON}: ${error.message}`);
    process.exit(1);
  }

  const report = runQa(data);

  try {
    fs.writeFileSync(REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    console.error(`Failed to write ${REPORT_JSON}: ${error.message}`);
    process.exit(1);
  }

  const s = report.summary;
  console.log(
    `QA universities: ${s.universities} universities, ${s.campuses} campuses -> ${path.relative(
      ROOT,
      REPORT_JSON,
    )}`,
  );
  console.log(`  missing watchlist: ${s.missingWatchlist}/${s.watchlistExpected}`);
  if (s.missingWatchlist > 0) {
    console.log(
      `    ${report.findings.missingWatchlist.items.map((i) => i.name).join(', ')}`,
    );
  }
  console.log(`  name_en missing: ${s.nameEnMissing}`);
  console.log(`  name_kana missing: ${s.nameKanaMissing}`);
  console.log(`  name_kana invalid: ${s.nameKanaInvalid}`);
  console.log(`  generic '${GENERIC_CAMPUS_NAME}' remaining: ${s.genericCampusNames}`);
  console.log(`  generic '${GENERIC_CAMPUS_NAME}' concentration: ${s.genericMainCampusNames}`);
  console.log(`  isMain missing: ${s.isMainMissing}`);
  console.log(`  isMain multiple: ${s.isMainMultiple}`);
  console.log(`  single-campus not main: ${s.singleCampusNotMain}`);
  console.log(`  near-duplicate campus pairs (<100m): ${s.nearDuplicateCampusPairs}`);
  console.log(`  prefecture not in campuses: ${s.prefectureNotInCampuses}`);
  console.log(`  region mismatch vs prefecture mapping: ${s.regionMismatch}`);
  console.log(`  abnormal coordinates: ${s.abnormalCoordinates}`);
  console.log(`  universities without campuses: ${s.universitiesWithoutCampuses}`);
  console.log(`  single-campus universities: ${s.singleCampusUniversities}`);
  if (s.nearDuplicateCampusPairs > 0) {
    console.log('  top duplicate pairs:');
    for (const item of report.findings.duplicateCampuses.items.slice(0, 5)) {
      console.log(
        `    - ${item.universityName}: ${item.campusA.name} <> ${item.campusB.name} (${item.distanceMeters}m)`,
      );
    }
  }
  if (s.regionMismatch > 0) {
    console.log('  sample region mismatches:');
    for (const item of report.findings.regionMismatch.items.slice(0, 5)) {
      console.log(
        `    - ${item.name}: ${item.prefecture} => ${item.region || '(empty)'} (expected ${item.expectedRegion})`,
      );
    }
  }
  if (s.abnormalCoordinates > 0) {
    console.log('  sample abnormal coordinates:');
    for (const item of report.findings.abnormalCoordinates.items.slice(0, 5)) {
      console.log(
        `    - ${item.universityName} / ${item.campusName}: lat=${item.lat}, lng=${item.lng} (${item.reason})`,
      );
    }
  }
}

main();
