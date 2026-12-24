import path from 'node:path';
import {RAW_ROOT, fetchCached, makeCoordResolver, norm, writeFeed} from './lib.mjs';

const BASE = 'https://train.shizutetsu.co.jp';
const coords = makeCoordResolver({}, [34.99, 138.44]);
const parseTime = (s) => {
  const m = /(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

function parseModals(html, direction, serviceId) {
  const out = [];
  const re = /<div style="display:none" id="([^"]+)">([\s\S]*?)<\/table>\s*<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const rows = [];
    for (const rm of m[2].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...rm[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].replace(/<[^>]+>/g, '').trim());
      if (cells.length < 4) continue;
      const minutes = parseTime(cells[3]);
      if (minutes === null) continue;
      rows.push({code: cells[0], name: cells[1], minutes});
    }
    if (rows.length >= 2) {
      rows.sort((a, b) => a.minutes - b.minutes);
      out.push({id: m[1], direction, serviceId, rows});
    }
  }
  return out;
}

async function main() {
  const pages = [
    ['down-weekdays', 'down', 'SHIZUTETSU_WEEKDAY'],
    ['down-satholidays', 'down', 'SHIZUTETSU_HOLIDAY'],
    ['up-weekdays', 'up', 'SHIZUTETSU_WEEKDAY'],
    ['up-satholidays', 'up', 'SHIZUTETSU_HOLIDAY'],
  ];
  const allTrips = [];
  const stopMeta = new Map();
  for (const [suffix, dir, serviceId] of pages) {
    const url = `${BASE}/timetables/shin-${dir === 'down' ? 'shizuoka' : 'shimizu'}/${suffix}`;
    const html = await fetchCached(url, path.join(RAW_ROOT, 'shizutetsu', `${dir === 'down' ? 'shin-shizuoka' : 'shin-shimizu'}-${suffix}.html`));
    const modals = parseModals(html, dir, serviceId);
    console.log(suffix, 'modals', modals.length);
    for (const md of modals) {
      const stops = [];
      for (const row of md.rows) {
        if (!stopMeta.has(row.code)) stopMeta.set(row.code, row.name);
        stops.push({stopCode: row.code, name: row.name, minutes: row.minutes});
      }
      allTrips.push({modalId: md.id, direction: md.direction, serviceId: md.serviceId, stops});
    }
  }
  const codes = [...stopMeta.keys()].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const stopList = codes.map((code) => {
    const name = stopMeta.get(code);
    const c = coords(name);
    return {id: code, name, lat: c.lat, lon: c.lon};
  });
  const trips = allTrips.map((t, i) => ({
    id: `SHIZUTETSU_T${String(i + 1).padStart(4, '0')}`,
    routeId: 'SHIZUTETSU',
    serviceId: t.serviceId,
    directionId: t.direction === 'down' ? '0' : '1',
    headsign: t.stops[t.stops.length - 1].name,
    stops: t.stops.map((s) => ({stopId: s.stopCode, minutes: s.minutes})),
  }));
  writeFeed({
    dirName: 'shizutetsu',
    feedVersion: '20261224_静岡鉄道',
    stopList,
    routes: [{id: 'SHIZUTETSU', agencyId: 'SZT', agencyName: '静岡鉄道', agencyUrl: 'https://train.shizutetsu.co.jp/', shortName: '静岡清水線', longName: '静岡鉄道 静岡清水線 新静岡↔新清水', routeType: 2}],
    calendar: [
      {id: 'SHIZUTETSU_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
      {id: 'SHIZUTETSU_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
    ],
    trips,
    attribution: [
      '静岡鉄道 静岡清水線 時刻表',
      '出典: 静鉄電車公式サイト 各駅時刻表 https://train.shizutetsu.co.jp/timetable/timetable-station',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は静岡鉄道株式会社に帰属します。',
    ],
  });
  console.log('trips', trips.length, 'stops', stopList.length);
}

main().catch((e) => { console.error(e); process.exit(1); });
