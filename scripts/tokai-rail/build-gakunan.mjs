import path from 'node:path';
import {RAW_ROOT, fetchCached, makeCoordResolver, writeFeed} from './lib.mjs';

const URL_PAGE = 'https://www.gakutetsu.jp/timetable/index.html';
const coords = makeCoordResolver({}, [35.16, 138.68]);
const DOWN = ['吉原', 'ジヤトコ前', '吉原本町', '本吉原', '岳南原田', '比奈', '岳南富士岡', '須津', '神谷', '岳南江尾'];
const UP = DOWN.slice().reverse();

function parseTime(s) {
  const m = /(\d{1,2}):(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
const norm = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/\s+/g, '').replace(/(発|着)$/, '');

async function main() {
  const html = await fetchCached(URL_PAGE, path.join(RAW_ROOT, 'gakunan', 'index.html'));
  const tables = [...html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((m) =>
    [...m[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) =>
      [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()),
    ),
  );
  if (tables.length !== 4) throw new Error(`expected 4 tables, got ${tables.length}`);
  const stopList = DOWN.map((name, i) => {
    const c = coords(name);
    return {id: `GAKUNAN_S${String(i + 1).padStart(2, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  const stopId = new Map(DOWN.map((name, i) => [name, `GAKUNAN_S${String(i + 1).padStart(2, '0')}`]));
  const trips = [];
  let n = 0;
  const specs = [
    [0, 'up', 'GAKUNAN_WEEKDAY'],
    [1, 'down', 'GAKUNAN_WEEKDAY'],
    [2, 'up', 'GAKUNAN_HOLIDAY'],
    [3, 'down', 'GAKUNAN_HOLIDAY'],
  ];
  for (const [ti, dir, serviceId] of specs) {
    const rows = tables[ti];
    const header = rows[1] || [];
    const colFor = new Map();
    for (const name of DOWN) {
      const idx = header.findIndex((h) => norm(h) === name);
      if (idx < 0) throw new Error(`table ${ti}: missing column ${name}; headers=${header.join('|')}`);
      colFor.set(name, idx);
    }
    const order = dir === 'up' ? UP : DOWN;
    let kept = 0;
    for (const row of rows.slice(2)) {
      const stops = [];
      for (const name of order) {
        const mins = parseTime(row[colFor.get(name)]);
        if (mins !== null) stops.push({stopId: stopId.get(name), minutes: mins});
      }
      if (stops.length < 2) continue;
      let ok = true;
      for (let i = 1; i < stops.length; i++) if (stops[i].minutes <= stops[i - 1].minutes) ok = false;
      if (!ok) continue;
      n++;
      kept++;
      trips.push({id: `GAKUNAN_T${String(n).padStart(4, '0')}`, routeId: 'GAKUNAN', serviceId, directionId: dir === 'up' ? '1' : '0', headsign: order[order.length - 1], stops});
    }
    console.log(`table ${ti} ${dir} ${serviceId}: kept=${kept}`);
  }
  writeFeed({
    dirName: 'gakunan',
    feedVersion: '20261224_岳南電車',
    stopList,
    routes: [{id: 'GAKUNAN', agencyId: 'GKN', agencyName: '岳南電車', agencyUrl: 'https://www.gakutetsu.jp/', shortName: '岳南電車', longName: '岳南電車 吉原↔岳南江尾', routeType: 2}],
    calendar: [
      {id: 'GAKUNAN_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
      {id: 'GAKUNAN_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
    ],
    trips,
    attribution: [
      '岳南電車 時刻表',
      '出典: 岳南電車公式「時刻表」 https://www.gakutetsu.jp/timetable/index.html（2026年3月14日改定）',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は岳南電車株式会社に帰属します。',
    ],
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
