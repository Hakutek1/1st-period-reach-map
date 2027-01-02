import fs from 'node:fs';
import path from 'node:path';
import {ROOT, writeFeed} from '../tokai-rail/lib.mjs';
import {
  chainDirection, makeCandidatesFor, resolveRouteCoords,
} from './nankai-lib.mjs';

const RAW = path.join(ROOT, 'transit', 'kansai', 'raw', 'hankai');
const PAGE_DIR = path.join(RAW, 'pages');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));

const stripTags = (s) =>
  String(s ?? '')
    .replace(/<br[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function cleanDest(raw) {
  let s = String(raw ?? '').normalize('NFKC').replace(/\s+/g, '');
  s = s.replace(/^※/, '').replace(/\([^)]*\)|（[^）]*）/g, '').replace(/最終|接続|ノンステップ車両/g, '');
  s = s.replace(/行$/, '');
  return s;
}

function parsePage(html) {
  const out = {weekdays1: [], holidays1: [], weekdays2: [], holidays2: []};
  for (const id of Object.keys(out)) {
    const m = html.match(new RegExp(`id="${id}"[^>]*>[\\s\\S]*?<dl class="timetable">([\\s\\S]*?)<\\/dl>`));
    if (!m) continue;
    const dl = m[1];
    for (const div of dl.matchAll(/<div>\s*<dt>(\d{1,2})時<\/dt>([\s\S]*?)<\/div>/g)) {
      const hour = Number(div[1]);
      for (const dd of div[2].matchAll(/<dd>([\s\S]*?)<\/dd>/g)) {
        const block = dd[1];
        const tm = block.match(/(\d{1,2}):(\d{2})/);
        if (!tm) continue;
        const spans = [...block.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) => stripTags(x[1])).filter(Boolean);
        let dest = '';
        for (const sp of spans) {
          if (sp.startsWith('※') || /ノンステップ/.test(sp)) continue;
          if (/行/.test(sp)) { dest = cleanDest(sp); break; }
        }
        if (!dest) {
          for (const sp of spans) {
            if (/行/.test(sp)) { dest = cleanDest(sp); break; }
          }
        }
        out[id].push({minutes: hour * 60 + Number(tm[2]), dest});
      }
    }
  }
  return out;
}

// Parse all pages by stop name (from manifest).
const pagesByName = new Map();
for (const st of MANIFEST.stops) {
  const fp = path.join(PAGE_DIR, `${st.code}.html`);
  if (!fs.existsSync(fp)) continue;
  pagesByName.set(st.name, {code: st.code, sections: parsePage(fs.readFileSync(fp, 'utf8'))});
}
console.log('parsed pages', pagesByName.size);

const ROUTES = [
  {
    id: 'HK_HANKAI',
    key: 'hankai',
    names: [
      '恵美須町', '新今宮駅前', '今池', '今船', '松田町', '北天下茶屋', '聖天坂', '天神ノ森', '東玉出', '塚西', '東粉浜',
      '住吉', '住吉鳥居前', '細井川', '安立町', '我孫子道', '大和川', '高須神社', '綾ノ町', '神明町', '妙国寺前', '花田口',
      '大小路', '宿院', '寺地町', '御陵前', '東湊', '石津北', '石津', '船尾', '浜寺駅前',
    ],
    shortName: '阪堺線',
    longName: '阪堺電気軌道 阪堺線（路面電車）',
    anchor: [34.6556, 135.5057],
    outExtras: {},
    inExtras: {天王寺駅前: '住吉'},
  },
  {
    id: 'HK_UEMACHI',
    key: 'uemachi',
    names: [
      '天王寺駅前', '阿倍野', '松虫', '東天下茶屋', '北畠', '姫松', '帝塚山三丁目', '帝塚山四丁目', '神ノ木', '住吉',
    ],
    shortName: '上町線',
    longName: '阪堺電気軌道 上町線（路面電車）',
    anchor: [34.6459, 135.5128],
    outExtras: {浜寺駅前: '住吉', 我孫子道: '住吉'},
    inExtras: {},
  },
];

const candidatesFor = makeCandidatesFor();
const sharedCoords = new Map();
const warnings = [];
const coordPicks = [];

const routeStops = {};
for (const route of ROUTES) {
  const {byName, picks} = resolveRouteCoords(route.names, route.anchor, sharedCoords, candidatesFor);
  routeStops[route.key] = route.names.map((name, i) => {
    const c = byName.get(name);
    return {id: `${route.id}_S${String(i + 1).padStart(3, '0')}`, name, lat: c.lat, lon: c.lon};
  });
  for (const p of picks) {
    if (p.candidates > 1) coordPicks.push({routeId: route.id, ...p});
    if (p.kmFromPrevious > 3.5) warnings.push({routeId: route.id, to: p.name, km: p.kmFromPrevious});
  }
}

const unknownDests = new Map();
const stats = {parseMissing: [], departures: {}};

function buildDeps(route, svc, dir) {
  const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
  const posOf = new Map(order.map((n, i) => [n, i]));
  const extras = dir === 'out' ? route.outExtras : route.inExtras;
  const destPos = new Map();
  for (const [name, i] of posOf) destPos.set(name, i);
  for (const [dest, target] of Object.entries(extras || {})) {
    if (posOf.has(target)) destPos.set(dest, posOf.get(target));
  }
  const secId = dir === 'out'
    ? (svc === 'weekday' ? 'weekdays2' : 'holidays2')
    : (svc === 'weekday' ? 'weekdays1' : 'holidays1');
  return order.map((name, pos) => {
    const page = pagesByName.get(name);
    if (!page) { stats.parseMissing.push(name); return []; }
    const out = new Set();
    for (const d of page.sections[secId]) {
      const dp = destPos.get(d.dest);
      if (dp === undefined) {
        const key = `${route.id}|${dir}|${svc}|${d.dest}`;
        unknownDests.set(key, (unknownDests.get(key) || 0) + 1);
        continue;
      }
      if (dp > pos) out.add(d.minutes);
    }
    return [...out].sort((a, b) => a - b);
  });
}

const stopList = [];
const seenStop = new Set();
const routesOut = [];
for (const route of ROUTES) {
  for (const s of routeStops[route.key]) {
    if (!seenStop.has(s.id)) { seenStop.add(s.id); stopList.push(s); }
  }
  routesOut.push({
    id: route.id, agencyId: 'HK', agencyName: '阪堺電気軌道', agencyUrl: 'https://www.hankai.co.jp/',
    shortName: route.shortName, longName: route.longName, routeType: 0,
  });
}

const trips = [];
let seq = 0;
const report = {generatedAt: new Date().toISOString(), source: 'https://www.hankai.co.jp/route/ (official station timetable HTML, revised 2026-10-10)', routes: {}, coverageMissing: {}, coordinatePicks: coordPicks, warnings, unknownDests: {}};
for (const route of ROUTES) {
  const stops = routeStops[route.key];
  const stopByName = new Map(stops.map((s) => [s.name, s]));
  const coverageUsed = {};
  for (const svc of ['weekday', 'holiday']) {
    for (const dir of ['out', 'in']) {
      const order = dir === 'out' ? route.names.slice() : route.names.slice().reverse();
      const deps = buildDeps(route, svc, dir);
      const r = chainDirection(order, deps);
      let kept = 0, stopTimes = 0;
      const key = `${route.id}|${svc}|${dir}`;
      coverageUsed[key] = new Set();
      for (const c of r.trips) {
        const tripStops = c.stops.map((s) => ({stopId: stopByName.get(order[s.pos]).id, minutes: s.minutes}));
        const headsign = order[c.stops[c.stops.length - 1].pos];
        seq++; kept++; stopTimes += tripStops.length;
        trips.push({
          id: `HK_T${String(seq).padStart(5, '0')}`,
          routeId: route.id,
          serviceId: svc === 'weekday' ? 'HK_WEEKDAY' : 'HK_HOLIDAY',
          directionId: dir === 'out' ? '0' : '1',
          headsign,
          stops: tripStops,
        });
        for (const s of tripStops) coverageUsed[key].add(s.stopId);
      }
      report.routes[key] = {
        trips: kept, stopTimes, depTotal: r.stats.depTotal, matched: r.stats.matched,
        startedMid: r.stats.startedMid, closedByEstimate: r.stats.closedEst, dropped: r.stats.dropped,
        gaps: r.gaps.map((g) => Math.round(g * 10) / 10),
      };
      console.log(route.id, svc, dir, 'trips', kept, 'dep', r.stats.depTotal, 'matched', r.stats.matched, 'mid', r.stats.startedMid, 'est', r.stats.closedEst, 'dropped', r.stats.dropped, 'gaps', r.gaps.map((x) => Math.round(x * 10) / 10));
    }
  }
  for (const svc of ['weekday', 'holiday']) for (const dir of ['out', 'in']) {
    const key = `${route.id}|${svc}|${dir}`;
    const missing = stops.map((s) => s.id).filter((id) => !coverageUsed[key]?.has(id));
    if (missing.length) report.coverageMissing[key] = missing.map((id) => stops.find((s) => s.id === id).name);
  }
}
for (const [k, v] of unknownDests) report.unknownDests[k] = v;
report.totalTrips = trips.length;
report.totalStopTimes = trips.reduce((a, t) => a + t.stops.length, 0);

writeFeed({
  dirName: 'hankai',
  feedVersion: '20270102_HANKAI',
  stopList,
  routes: routesOut,
  calendar: [
    {id: 'HK_WEEKDAY', days: ['1', '1', '1', '1', '1', '0', '0']},
    {id: 'HK_HOLIDAY', days: ['0', '0', '0', '0', '0', '1', '1']},
  ],
  trips,
  attribution: [
    '阪堺電気軌道（阪堺線・上町線）の公式停留場別時刻表（HTML・2026年10月10日改正）',
    '出典: 阪堺電車 公式サイト https://www.hankai.co.jp/route/ の各停留場ページ（https://www.hankai.co.jp/route/{停留場コード}、2027-01-02取得）。robots.txtは存在せず（404）制限なし',
    '時刻表ページの方向別（天王寺駅前・恵美須町方面／浜寺駅前・我孫子道方面）・平日／休日の表から、発車時刻と行先（浜寺駅前・我孫子道・天王寺駅前・恵美須町）を取得し、行先に応じて駅順に列車を再構成。終着駅到着は区間所要時間の中央値から推定。',
    '阪堺線と上町線の直通（天王寺駅前〜浜寺駅前など）は、阪堺線（恵美須町〜浜寺駅前）と上町線（天王寺駅前〜住吉）の2路線に分け、住吉での乗換として表現。',
    '非公式・非提携。時刻表の権利は阪堺電気軌道株式会社に帰属します。',
  ],
});
fs.mkdirSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion'), {recursive: true});
fs.writeFileSync(path.join(ROOT, 'scripts', 'qa-reports', 'expansion', 'hankai-build.json'), JSON.stringify(report, null, 2));
console.log('TOTAL', {trips: report.totalTrips, stopTimes: report.totalStopTimes, stops: stopList.length, routes: routesOut.length, coverageMissing: report.coverageMissing, unknownDests: Object.keys(report.unknownDests).length, warnings});
