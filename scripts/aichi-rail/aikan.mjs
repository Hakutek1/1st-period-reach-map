import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
  RAW_DIR,
  fetchCached,
  resolveSequenceCoords,
  writeSimpleFeed,
} from './common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PDF_URL = 'https://www.aikanrailway.co.jp/pdf/timetable/timetable_UD260314.pdf';
const STATIONS = [
  '岡崎', '六名', '中岡崎', '北岡崎', '大門', '北野桝塚', '三河上郷', '永覚', '末野原',
  '三河豊田', '新上挙母', '新豊田', '愛環梅坪', '四郷', '貝津', '保見', '篠原', '八草',
  '山口', '瀬戸口', '瀬戸市', '中水野', '高蔵寺',
];

async function main() {
  const pdfPath = path.join(RAW_DIR, 'aikan', 'aikan_UD260314.pdf');
  await fetchCached(PDF_URL, pdfPath, {binary: true, sleepMs: 300});
  const parsed = JSON.parse(
    execFileSync('python3', [path.join(HERE, 'parse_aikan_pdf.py'), pdfPath], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    }),
  );
  console.log(`Aikan parsed trains=${parsed.trains.length} warnings=${JSON.stringify(parsed.warnings)}`);
  const trips = [];
  for (const tr of parsed.trains) {
    if (!tr.weekday && !tr.holiday) {
      console.warn('train with no service days:', tr.train);
      continue;
    }
    const stops = tr.stops.map((s) => ({name: s.name, minutes: s.minutes}));
    const headsign = stops[stops.length - 1].name;
    if (tr.weekday) {
      trips.push({
        routeId: 'AIKAN',
        serviceId: 'AIKAN_WEEKDAY',
        directionId: String(tr.direction),
        headsign,
        stops,
      });
    }
    if (tr.holiday) {
      trips.push({
        routeId: 'AIKAN',
        serviceId: 'AIKAN_HOLIDAY',
        directionId: String(tr.direction),
        headsign,
        stops,
      });
    }
  }
  console.log(
    `Aikan trips weekday=${trips.filter((t) => t.serviceId === 'AIKAN_WEEKDAY').length} holiday=${
      trips.filter((t) => t.serviceId === 'AIKAN_HOLIDAY').length
    }`,
  );
  const coords = resolveSequenceCoords([STATIONS], {operatorPattern: /愛知環状/});
  writeSimpleFeed({
    dirName: 'aikan',
    prefix: 'AIKAN',
    agencyId: 'AIKAN',
    agencyName: '愛知環状鉄道',
    agencyUrl: 'https://www.aikanrailway.co.jp/',
    routes: [
      {
        route_id: 'AIKAN',
        shortName: '愛知環状鉄道線',
        longName: '愛知環状鉄道愛知環状鉄道線',
        routeType: '2',
      },
    ],
    stopsOrdered: STATIONS,
    coords,
    trips,
    feedVersion: '愛知環状鉄道 公式時刻表PDF（令和8年3月14日改正・2026-12-18取得）を元に生成',
    attributionLines: [
      '本GTFSデータは、愛知環状鉄道公式サイトの時刻表PDF',
      `https://www.aikanrailway.co.jp/pdf/timetable/timetable_UD260314.pdf`,
      '（令和8年3月14日改正）を解析・変換して作成した非公式データです（取得日: 2026-12-18）。',
      '土曜・日曜の運転区分は各列車の両数欄から判定しています。',
      '愛知環状鉄道および関係機関とは提携・承認関係はありません。',
      '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
      '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    ],
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
