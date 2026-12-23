import path from 'node:path';
import {
  RAW_DIR,
  fetchCached,
  resolveSequenceCoords,
  reconstructTrips,
  writeSimpleFeed,
} from './common.mjs';

const STATIONS = [
  {code: 'L01', name: '藤が丘', page: '2018030611485318'},
  {code: 'L02', name: 'はなみずき通', page: '2018030614050137'},
  {code: 'L03', name: '杁ヶ池公園', page: '2018030614142550'},
  {code: 'L04', name: '長久手古戦場', page: '2018030614204396'},
  {code: 'L05', name: '芸大通', page: '2018030614265795'},
  {code: 'L06', name: '公園西', page: '2018030614330679'},
  {code: 'L07', name: '愛・地球博記念公園', page: '2018020517154892'},
  {code: 'L08', name: '陶磁資料館南', page: '2018030614392599'},
  {code: 'L09', name: '八草', page: '2018030614442117'},
];
const CACHE = path.join(RAW_DIR, 'linimo');

const stripTags = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

function parseLinimoTable(tableHtml) {
  const baseByHour = new Map();
  const orangeByHour = new Map();
  let lastHour = null;
  const add = (map, hour, mins) => {
    if (!map.has(hour)) map.set(hour, []);
    map.get(hour).push(...mins);
  };
  for (const rm of tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = rm[1];
    const thM = /<th[^>]*>([\s\S]*?)<\/th>/.exec(row);
    if (!thM) continue;
    const thText = stripTags(thM[1]);
    let hour = lastHour;
    if (/\d{1,2}/.test(thText)) {
      hour = Number(/(\d{1,2})/.exec(thText)[1]);
      lastHour = hour;
    }
    if (hour === null) continue;
    const key = hour < 4 ? hour + 24 : hour;
    const isOrange = /<em>/.test(row);
    const mins = [];
    for (const cm of row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)) {
      const text = stripTags(cm[1]);
      const m = /^(\d{1,2})/.exec(text);
      if (!m) continue;
      const v = Number(m[1]);
      if (v >= 0 && v < 60) mins.push(v);
    }
    if (!mins.length) continue;
    add(isOrange ? orangeByHour : baseByHour, key, mins);
  }
  const norm = (arr) => [...new Set(arr)].sort((a, b) => a - b);
  const hours = new Set([...baseByHour.keys(), ...orangeByHour.keys()]);
  const weekday = [];
  const holiday = [];
  for (const h of hours) {
    const base = baseByHour.get(h) || [];
    const orange = orangeByHour.get(h) || [];
    for (const m of base) weekday.push(h * 60 + m);
    for (const m of orange.length ? orange : base) holiday.push(h * 60 + m);
  }
  return {weekday: norm(weekday), holiday: norm(holiday), orangeHours: [...orangeByHour.keys()].sort((a, b) => a - b)};
}

async function main() {
  const data = {};
  for (const st of STATIONS) {
    const url = `http://www.linimo.jp/station/${st.page}.html`;
    const html = await fetchCached(url, path.join(CACHE, `${st.code}.html`), {sleepMs: 400});
    const parsed = {down: null, up: null};
    const re = /<h6[^>]*>([\s\S]*?)<\/h6>|<table[^>]*>([\s\S]*?)<\/table>/g;
    let currentDir = null;
    let m;
    while ((m = re.exec(html))) {
      if (m[1] !== undefined) {
        const t = stripTags(m[1]);
        if (t.includes('発車時刻表')) {
          if (t.includes('八草方面')) currentDir = 'down';
          else if (t.includes('藤が丘方面')) currentDir = 'up';
          else currentDir = null;
        }
        continue;
      }
      if (!currentDir) continue;
      const table = m[2] || '';
      if (!/<th[^>]*>\s*\d{1,2}\s*<\/th>/.test(table)) continue;
      parsed[currentDir] = parseLinimoTable(table);
      currentDir = null;
    }
    data[st.name] = parsed;
    const s = (d) =>
      parsed[d] ? `weekday=${parsed[d].weekday.length} holiday=${parsed[d].holiday.length} orange=${JSON.stringify(parsed[d].orangeHours)}` : 'none';
    console.log(`${st.code} ${st.name}: down(${s('down')}) up(${s('up')})`);
  }

  const names = STATIONS.map((s) => s.name);
  const directions = [
    {key: 'down', directionId: '0', order: names},
    {key: 'up', directionId: '1', order: names.slice().reverse()},
  ];
  const trips = [];
  for (const day of ['weekday', 'holiday']) {
    const serviceId = day === 'weekday' ? 'LINIMO_WEEKDAY' : 'LINIMO_HOLIDAY';
    for (const dir of directions) {
      const deps = dir.order.map((name) => (data[name][dir.key] ? data[name][dir.key][day] : []));
      const res = reconstructTrips(dir.order, deps, {maxGap: 20});
      const endCounts = {};
      for (const t of res.trips) {
        const k = t.stops[0].name + '→' + t.stops[t.stops.length - 1].name;
        endCounts[k] = (endCounts[k] || 0) + 1;
      }
      console.log(
        `${dir.key} ${day}: counts=${JSON.stringify(res.counts)} gaps=${JSON.stringify(
          res.segGap.map((g) => Math.round(g * 10) / 10),
        )} trips=${res.trips.length} ends=${JSON.stringify(endCounts)}`,
      );
      for (const trip of res.trips) {
        trips.push({
          routeId: 'LINIMO',
          serviceId,
          directionId: dir.directionId,
          headsign: trip.stops[trip.stops.length - 1].name,
          stops: trip.stops,
        });
      }
    }
  }

  const coords = resolveSequenceCoords([names], {
    operatorPattern: /愛知高速|リニモ/,
  });
  writeSimpleFeed({
    dirName: 'linimo',
    prefix: 'LINIMO',
    agencyId: 'LINIMO',
    agencyName: '愛知高速交通',
    agencyUrl: 'http://www.linimo.jp/',
    routes: [
      {
        route_id: 'LINIMO',
        shortName: 'リニモ',
        longName: '愛知高速交通東部丘陵線（リニモ）',
        routeType: '2',
      },
    ],
    stopsOrdered: names,
    coords,
    trips,
    feedVersion: 'リニモ 公式駅時刻表（2026-12-18取得）を元に生成',
    attributionLines: [
      '本GTFSデータは、リニモ（愛知高速交通）公式サイトの駅時刻表ページ',
      'http://www.linimo.jp/',
      'を解析・変換して作成した非公式データです（取得日: 2026-12-18）。',
      '土休日・学校休業期間の「オレンジ時刻」は休日ダイヤとして収録しています。',
      '愛知高速交通および関係機関とは提携・承認関係はありません。',
      '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
      '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    ],
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
