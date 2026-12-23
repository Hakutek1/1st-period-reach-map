import path from 'node:path';
import {
  RAW_DIR,
  fetchCached,
  resolveSequenceCoords,
  reconstructTrips,
  writeSimpleFeed,
} from './common.mjs';

const STATIONS = [
  {slug: 'an01-nagoya', name: '名古屋'},
  {slug: 'an02-sasashima-raibu', name: 'ささしまライブ'},
  {slug: 'an03-komoto', name: '小本'},
  {slug: 'an04-arako', name: '荒子'},
  {slug: 'an05-minami-arako', name: '南荒子'},
  {slug: 'an06-nakajima', name: '中島'},
  {slug: 'an07-kohoku', name: '港北'},
  {slug: 'an08-arakogawa-koen', name: '荒子川公園'},
  {slug: 'an09-inaei', name: '稲永'},
  {slug: 'an10-noseki', name: '野跡'},
  {slug: 'an11-kinjo-futo', name: '金城ふ頭'},
];

const CACHE = path.join(RAW_DIR, 'aonami');

const stripTags = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

function parseHour(text) {
  const m = /(\d{1,2})/.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  if (h < 4) h += 24;
  return h;
}

function parseMinutes(text) {
  return stripTags(text)
    .split(/\s+/)
    .map((s) => /^(\d{1,2})$/.exec(s))
    .filter(Boolean)
    .map((m) => Number(m[1]))
    .filter((m) => m >= 0 && m < 60);
}

function parseTimetable(tableHtml) {
  const weekday = [];
  const holiday = [];
  const rows = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
  for (const rm of rows) {
    const row = rm[1];
    if (/class="timetable-tt"/.test(row)) continue;
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length < 4) continue;
    const hw = parseHour(stripTags(cells[0]));
    const hh = parseHour(stripTags(cells[2]));
    if (hw !== null) {
      for (const m of parseMinutes(cells[1])) weekday.push(hw * 60 + m);
    }
    if (hh !== null) {
      for (const m of parseMinutes(cells[3])) holiday.push(hh * 60 + m);
    }
  }
  const uniq = (arr) => [...new Set(arr)].sort((a, b) => a - b);
  return {weekday: uniq(weekday), holiday: uniq(holiday)};
}

async function main() {
  const data = {};
  for (const st of STATIONS) {
    const url = `https://www.aonamiline.co.jp/train/${st.slug}/${st.slug.split('-')[0]}-timetable`;
    const html = await fetchCached(url, path.join(CACHE, `${st.slug}.html`));
    const parsed = {down: null, up: null};
    const re =
      /<h3[^>]*>([\s\S]*?)<\/h3>|<table[^>]*id="(timetable-(?:up|down))"[^>]*>([\s\S]*?)<\/table>/g;
    let currentDir = null;
    let m;
    while ((m = re.exec(html))) {
      if (m[1] !== undefined) {
        const t = stripTags(m[1]);
        if (t.includes('上り')) currentDir = 'up';
        else if (t.includes('下り')) currentDir = 'down';
        else if (!t.includes('時刻表')) currentDir = null;
        continue;
      }
      const dir = (m[2] || '').endsWith('-up') ? 'up' : 'down';
      if (parsed[dir] === null) parsed[dir] = parseTimetable(m[3]);
    }
    data[st.name] = parsed;
    const s = (d) =>
      parsed[d]
        ? `weekday=${parsed[d].weekday.length} holiday=${parsed[d].holiday.length}`
        : 'none';
    console.log(`${st.name}: down(${s('down')}) up(${s('up')})`);
  }

  const names = STATIONS.map((s) => s.name);
  const directions = [
    {key: 'down', directionId: '0', order: names, headsign: '金城ふ頭'},
    {key: 'up', directionId: '1', order: names.slice().reverse(), headsign: '名古屋'},
  ];
  const trips = [];
  for (const day of ['weekday', 'holiday']) {
    const serviceId = day === 'weekday' ? 'AONAMI_WEEKDAY' : 'AONAMI_HOLIDAY';
    for (const dir of directions) {
      const deps = dir.order.map((name) => (data[name][dir.key] ? data[name][dir.key][day] : []));
      const res = reconstructTrips(dir.order, deps);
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
          routeId: 'AONAMI',
          serviceId,
          directionId: dir.directionId,
          headsign: trip.stops[trip.stops.length - 1].name,
          stops: trip.stops,
        });
      }
    }
  }

  const coords = resolveSequenceCoords([names], {
    operatorPattern: /名古屋臨海高速|あおなみ/,
  });
  writeSimpleFeed({
    dirName: 'aonami',
    prefix: 'AONAMI',
    agencyId: 'AONAMI',
    agencyName: '名古屋臨海高速鉄道',
    agencyUrl: 'https://www.aonamiline.co.jp/',
    routes: [
      {route_id: 'AONAMI', shortName: 'あおなみ線', longName: '名古屋臨海高速鉄道あおなみ線', routeType: '2'},
    ],
    stopsOrdered: names,
    coords,
    trips,
    feedVersion: 'あおなみ線 公式時刻表（2026-12-18取得）を元に生成',
    attributionLines: [
      '本GTFSデータは、あおなみ線公式サイトの駅時刻表ページ',
      'https://www.aonamiline.co.jp/train',
      'を解析・変換して作成した非公式データです（取得日: 2026-12-18）。',
      '名古屋臨海高速鉄道および関係機関とは提携・承認関係はありません。',
      '時刻表情報の権利は各権利者に帰属します。再配布・公開時は出典元の利用条件をご確認ください。',
      '駅座標: © OpenStreetMap contributors (ODbL, https://www.openstreetmap.org/copyright)',
    ],
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
