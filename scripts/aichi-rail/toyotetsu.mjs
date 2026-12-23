import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {RAW_DIR, GTFS_DIR, fetchCached} from './common.mjs';

const FEED_URL = 'https://loc.bus-vision.jp/gtfs_v2/toyohashitetsudo/gtfsFeed';
const SOURCE_PAGE = 'https://bus-viewer.jp/toyotetsu/view/opendataToyotetsu.html';
const ZIP_PATH = path.join(GTFS_DIR, 'toyotetsu.zip');
const OUT_DIR = path.join(GTFS_DIR, 'toyotetsu');
const CACHE = path.join(RAW_DIR, 'toyotetsu');

const readText = (p) => fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const countRows = (text) => Math.max(0, text.trim().split('\n').length - 1);

async function main() {
  const buf = await fetchCached(FEED_URL, path.join(CACHE, 'toyohashitetsudo.zip'), {
    binary: true,
    sleepMs: 300,
  });
  fs.writeFileSync(ZIP_PATH, buf);
  fs.rmSync(OUT_DIR, {recursive: true, force: true});
  fs.mkdirSync(OUT_DIR, {recursive: true});
  execFileSync('unzip', ['-q', ZIP_PATH, '-d', OUT_DIR]);
  const required = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt'];
  const missing = required.filter((f) => !fs.existsSync(path.join(OUT_DIR, f)));
  if (missing.length) throw new Error('missing required files: ' + missing.join(', '));
  const routes = readText(path.join(OUT_DIR, 'routes.txt'));
  const stopTimes = readText(path.join(OUT_DIR, 'stop_times.txt'));
  const stops = readText(path.join(OUT_DIR, 'stops.txt'));
  const trips = readText(path.join(OUT_DIR, 'trips.txt'));
  const feedInfo = readText(path.join(OUT_DIR, 'feed_info.txt')).trim().split('\n');
  console.log('feed_info:', feedInfo[1]);
  console.log(
    `Toyotetsu feed: stops=${countRows(stops)} routes=${countRows(routes)} trips=${countRows(trips)} stop_times=${countRows(stopTimes)}`,
  );
  console.log('routes sample:\n' + routes.trim().split('\n').slice(0, 4).join('\n'));

  const source = {
    fetchedAt: new Date().toISOString(),
    sourcePage: SOURCE_PAGE,
    feedUrl: FEED_URL,
    license: 'CC BY 4.0 (Creative Commons Attribution 4.0 International)',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/deed.ja',
    provider: '豊橋鉄道',
    feedInfo: feedInfo[1],
    routes: countRows(routes),
    stops: countRows(stops),
    trips: countRows(trips),
    stopTimes: countRows(stopTimes),
  };
  fs.mkdirSync(CACHE, {recursive: true});
  fs.writeFileSync(path.join(CACHE, 'SOURCE.json'), JSON.stringify(source, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(OUT_DIR, 'ATTRIBUTION.txt'),
    [
      '本GTFSデータは、豊鉄Bus-Vision「データダウンロード」で公開されている豊橋鉄道のGTFSデータです',
      `公開ページ: ${SOURCE_PAGE}`,
      `データURL: ${FEED_URL}`,
      'ライセンス: クリエイティブ・コモンズ 表示 4.0 国際（CC BY 4.0）',
      'https://creativecommons.org/licenses/by/4.0/deed.ja',
      '提供: 豊橋鉄道（https://www.toyotetsu.com/）',
      '収録路線: 渥美線・市内線（改正日は feed_info.txt を参照）',
      '',
    ].join('\n'),
    'utf8',
  );
  console.log('Wrote', ZIP_PATH, 'and', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
