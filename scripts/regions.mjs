import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(__dirname, '..');
export const DEFAULT_REGION = 'kanto';

function envPort(name, fallback) {
  return Number(process.env[name] || fallback);
}

export const REGIONS = {
  kanto: {
    id: 'kanto',
    label: '関東圏',
    status: 'active',
    prefectures: ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/tokyo_rail.zip')],
    otpDir: path.join(ROOT, 'transit/otpdata'),
    port: envPort('KANTO_OTP_PORT', 8080),
    heap: '3g',
    description: 'TokyoGTFS',
    sources: [
      {
        name: 'TokyoGTFS',
        url: 'https://github.com/MKuranowski/TokyoGTFS',
        license: 'TokyoGTFS: GPL-3.0-or-later / mini-tokyo-3d: MIT',
      },
    ],
  },
  nagoya: {
    id: 'nagoya',
    label: '名古屋圏',
    status: 'active',
    prefectures: ['愛知県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/nagoya_all.zip')],
    otpDir: path.join(ROOT, 'transit/nagoya-otpdata'),
    port: envPort('NAGOYA_OTP_PORT', 8081),
    heap: '5g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/nagoya_all.rail-stops.json'),
    description:
      '名古屋市営地下鉄・名鉄・近鉄・名古屋市営バス・愛知県内鉄道・市町村バス/豊鉄バス（各社公式時刻表・オープンデータ、JR東海は未収録）',
    sources: [
      {name: '名古屋市営地下鉄・市バス', license: 'CC BY 4.0'},
      {name: '名鉄・近鉄・愛知県内鉄道', license: '公式時刻表をGTFS化（非公式）'},
      {name: '愛知県内バスGTFS', license: 'CC BY 4.0 / CC0 1.0'},
    ],
  },
  kansai: {
    id: 'kansai',
    label: '関西圏',
    status: 'active',
    prefectures: ['滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/kansai_all.zip')],
    otpDir: path.join(ROOT, 'transit/kansai-otpdata'),
    port: envPort('KANSAI_OTP_PORT', 8082),
    heap: '5g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/kansai_all.rail-stops.json'),
    description: '関西圏（近鉄・関西圏オープンGTFS）',
    sources: [
      {name: '近鉄（鉄道線20路線）', license: '公式時刻表をGTFS化（非公式）'},
      {name: '関西圏オープンGTFS 52フィード', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
    ],
  },
  chubu: {
    id: 'chubu',
    label: '中部・東海圏',
    status: 'active',
    prefectures: ['岐阜県', '静岡県', '三重県', '長野県', '山梨県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/chubu_all.zip')],
    otpDir: path.join(ROOT, 'transit/chubu-otpdata'),
    port: envPort('CHUBU_OTP_PORT', 8083),
    heap: '8g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/chubu_all.rail-stops.json'),
    description: '中部・東海圏（名古屋圏・近鉄・岐阜・三重・静岡・長野・山梨のオープンGTFS）',
    sources: [
      {name: '名古屋圏19フィード（地下鉄・名鉄・近鉄・市バス・愛知県内交通）', license: '各フィードの条件に従う'},
      {name: '中部・東海圏オープンGTFS 117フィード', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
    ],
  },
  kyushu: {
    id: 'kyushu',
    label: '九州・沖縄圏',
    status: 'active',
    prefectures: ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/kyushu_all.zip')],
    otpDir: path.join(ROOT, 'transit/kyushu-otpdata'),
    port: envPort('KYUSHU_OTP_PORT', 8084),
    heap: '8g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/kyushu_all.rail-stops.json'),
    description: '九州・沖縄圏（熊本市電・熊本電鉄・熊本/九州各地のオープンGTFS）',
    sources: [
      {name: '九州・沖縄圏オープンGTFS 57フィード（熊本市電・熊本電鉄・地域バス等）', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
    ],
  },
};

export const REGION_IDS = Object.keys(REGIONS);

export function regionIdForUniversity(university) {
  return university?.region || DEFAULT_REGION;
}
