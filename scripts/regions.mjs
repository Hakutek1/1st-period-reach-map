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
    heap: '6g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/kansai_all.rail-stops.json'),
    description: '関西圏（近鉄・大阪メトロ・京阪・阪急・阪神・JR西日本近畿8路線グループ・京都市営地下鉄・神戸市営地下鉄・南海・泉北高速・関西圏オープンGTFS）',
    sources: [
      {name: '近鉄（鉄道線20路線）', license: '公式時刻表をGTFS化（非公式）'},
      {name: '大阪メトロ・北大阪急行（9路線）', license: '公式サイト時刻表をGTFS化（非公式）'},
      {name: '京阪電車（6路線）', license: '公式サイト時刻表PDFをGTFS化（非公式）'},
      {name: '阪急電鉄（9路線）', license: '公式サイト時刻表をGTFS化（非公式）'},
      {name: '阪神電気鉄道（本線・神戸高速線・なんば線・武庫川線）', license: '公式駅別時刻表PDFをGTFS化（非公式）'},
      {name: '西日本旅客鉄道（近畿8路線グループ）', license: '公式区間時刻表HTMLをGTFS化（非公式）'},
      {name: '京都市営地下鉄（烏丸線・東西線）', license: '公式サイト時刻表をGTFS化（非公式）'},
      {name: '神戸市営地下鉄（西神・山手線・北神線・海岸線）', license: '公式サイト時刻表をGTFS化（非公式）'},
      {name: '南海電気鉄道（南海本線・空港線・高野線・汐見橋線・加太線・多奈川線・高師浜線・和歌山港線）', license: '公式駅別標準時刻表PDFをGTFS化（非公式）'},
      {name: '泉北高速鉄道（泉北線）', license: '公式駅別標準時刻表PDFをGTFS化（非公式）'},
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
    description: '中部・東海圏（名古屋圏・近鉄・岐阜・三重・静岡・長野・山梨のオープンGTFS＋JR東海在来線普通・静鉄・遠鉄・樽見・岳南・養老・長良川鉄道・TokyoGTFS一部）',
    sources: [
      {name: '名古屋圏19フィード（地下鉄・名鉄・近鉄・市バス・愛知県内交通）', license: '各フィードの条件に従う'},
      {name: '中部・東海圏オープンGTFS 117フィード', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
      {name: 'JR東海在来線13路線（公式静止PDF・普通/ワンマン列車）・静岡鉄道・遠州鉄道・樽見鉄道・岳南電車・養老鉄道・長良川鉄道（各社公式時刻表の非公式変換）／TokyoGTFS一部（JR東海東海道・御殿場、JR東日本中央本線・中央線快速・伊東線、伊豆箱根、伊豆急、富士急）', license: '各社公式時刻表（非公式変換）／TokyoGTFS GPL-3.0-or-later'},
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
  tohoku: {
    id: 'tohoku',
    label: '東北圏',
    status: 'active',
    prefectures: ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/tohoku_all.zip')],
    otpDir: path.join(ROOT, 'transit/tohoku-otpdata'),
    port: envPort('TOHOKU_OTP_PORT', 8085),
    heap: '8g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/tohoku_all.rail-stops.json'),
    description: '東北圏（弘南鉄道・山形鉄道・地域バス等のオープンGTFS）',
    sources: [
      {name: '東北圏オープンGTFS 61フィード（弘南鉄道・山形鉄道・地域バス等）', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
    ],
  },
  shikoku: {
    id: 'shikoku',
    label: '四国圏',
    status: 'active',
    prefectures: ['徳島県', '香川県', '愛媛県', '高知県'],
    gtfsZips: [path.join(ROOT, 'transit/gtfs/shikoku_all.zip')],
    otpDir: path.join(ROOT, 'transit/shikoku-otpdata'),
    port: envPort('SHIKOKU_OTP_PORT', 8086),
    heap: '8g',
    railStopsFile: path.join(ROOT, 'transit/gtfs/shikoku_all.rail-stops.json'),
    description: '四国圏（とさでん路面電車・阿佐海岸鉄道・地域バス等のオープンGTFS）',
    sources: [
      {name: '四国圏オープンGTFS 64フィード（とさでん路面電車・阿佐海岸鉄道・地域バス等）', license: 'CC BY 4.0 / CC BY 2.1 JP / CC0 1.0'},
    ],
  },
};

export const CROSS_REGION = {
  id: 'japan',
  label: '全国横断',
  status: 'active',
  prefectures: [
    '北海道',
    '青森県',
    '岩手県',
    '宮城県',
    '秋田県',
    '山形県',
    '福島県',
    '茨城県',
    '栃木県',
    '群馬県',
    '埼玉県',
    '千葉県',
    '東京都',
    '神奈川県',
    '新潟県',
    '富山県',
    '石川県',
    '福井県',
    '山梨県',
    '長野県',
    '岐阜県',
    '静岡県',
    '愛知県',
    '三重県',
    '滋賀県',
    '京都府',
    '大阪府',
    '兵庫県',
    '奈良県',
    '和歌山県',
    '鳥取県',
    '島根県',
    '岡山県',
    '広島県',
    '山口県',
    '徳島県',
    '香川県',
    '愛媛県',
    '高知県',
    '福岡県',
    '佐賀県',
    '長崎県',
    '熊本県',
    '大分県',
    '宮崎県',
    '鹿児島県',
    '沖縄県',
  ],
  gtfsZips: [path.join(ROOT, 'transit/gtfs/japan_all.zip')],
  otpDir: path.join(ROOT, 'transit/japan-otpdata'),
  port: envPort('JAPAN_OTP_PORT', 8087),
  heap: '14g',
  maxThreads: 32,
  railStopsFile: path.join(ROOT, 'transit/gtfs/japan_all.rail-stops.json'),
  description:
    '全国統合GTFS（関東・関西・中部・九州・東北・四国の各地域統合GTFSを重複除外・停留所統合して生成）',
  sources: [
    {name: '全国統合GTFS（複数地域の公式時刻表・オープンGTFS・TokyoGTFSの統合）', license: '各元フィードの条件に従う'},
  ],
};

export const REGION_IDS = Object.keys(REGIONS);

export function regionIdForUniversity(university) {
  return university?.region || DEFAULT_REGION;
}
