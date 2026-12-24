import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {GTFS_DIR, RAW_ROOT, ROOT, fetchCached, makeCoordResolver, writeFeed} from './lib.mjs';

const URL_PDF = 'https://www.yororailway.co.jp/wp-content/uploads/2025/02/station-data01.pdf';
const coords = makeCoordResolver({}, [35.3, 136.6]);

async function main() {
  const pdfPath = path.join(RAW_ROOT, 'yoro', 'station-data01.pdf');
  await fetchCached(URL_PDF, pdfPath, {binary: true});
  const out = JSON.parse(execFileSync('python3', [path.join(ROOT, 'scripts', 'tokai-rail', 'pdf_timetables.py'), '--kind', 'yoro', pdfPath], {encoding: 'utf8', maxBuffer: 50e6}));
  const blocks = out[0].blocks;
  const downSegs = blocks.filter((b) => b.page === 0 && b.block === 0 || b.page === 1 && b.block === 0);
  if (downSegs.length !== 2) throw new Error(`unexpected Yoro blocks: ${blocks.length}`);
  const full = [...new Set([...downSegs[0].stations, ...downSegs[1].stations])];
  const idx = new Map(full.map((n, i) => [n, i]));
  for (const s of full) if (!idx.has(s)) throw new Error(`station order error ${s}`);
  const stopList = full.map((name, i) => {
    const c = coords(name);
    return {id: `YORO_S${String(i + 1).padStart(2, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  const trips = [];
  let n = 0;
  for (const b of blocks) {
    const seqIdx = b.stations.map((s) => idx.get(s));
    if (seqIdx.some((x) => x === undefined)) throw new Error(`unknown Yoro station in block ${b.page}/${b.block}`);
    const down = seqIdx[0] < seqIdx[seqIdx.length - 1];
    for (const t of b.trips) {
      const stops = t.stops.map((s) => ({name: s.station, minutes: s.minutes}));
      if (stops.some((s) => !idx.has(s.name))) throw new Error(`unknown trip station ${stops.find((s) => !idx.has(s.name))?.name}`);
      let ok = true;
      for (let i = 1; i < stops.length; i++) if (stops[i].minutes <= stops[i - 1].minutes) ok = false;
      if (!ok) continue;
      n++;
      trips.push({
        id: `YORO_T${String(n).padStart(4, '0')}`, routeId: 'YORO', serviceId: 'YORO_DAILY', directionId: down ? '0' : '1',
        headsign: stops[stops.length - 1].name,
        stops: stops.map((s) => ({stopId: stopList[idx.get(s.name)].id, minutes: s.minutes})),
      });
    }
  }
  console.log('full stations', full.length, 'stations', full.join(','));
  writeFeed({
    dirName: 'yoro',
    feedVersion: '20261224_養老鉄道',
    stopList,
    routes: [{id: 'YORO', agencyId: 'YOR', agencyName: '養老鉄道', agencyUrl: 'https://www.yororailway.co.jp/', shortName: '養老線', longName: '養老鉄道 養老線 桑名↔揖斐', routeType: 2}],
    calendar: [{id: 'YORO_DAILY', days: ['1', '1', '1', '1', '1', '1', '1']}],
    trips,
    attribution: [
      '養老鉄道 養老線 時刻表（全列車普通・平日土休日共通）',
      '出典: 養老鉄道公式「駅情報・時刻表」全体時刻表PDF https://www.yororailway.co.jp/station/stationall/',
      '取得日: 2026-12-24 / 非公式・非提携。時刻表の権利は養老鉄道株式会社に帰属します。',
    ],
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
