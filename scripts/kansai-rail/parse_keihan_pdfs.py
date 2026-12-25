#!/usr/bin/env python3
"""Parse official Keihan timetable PDFs for the GTFS builder.

Two PDF families are handled:
  * full-train matrix PDFs (京阪本線・鴨東線・中之島線 / 交野線 / 宇治線):
    train columns x station rows, with 着 / 発 rows, レ (pass) and ***** cells.
  * per-station 大津線 PDFs (京津線 / 石山坂本線):
    one page = one station × direction × service; departure minutes plus small
    connection / short-turn symbols. Weekday PDFs carry a text layer for the
    minute values, holiday PDFs are vector outlines. Outlined digits and all
    symbols are decoded with small bitmap templates (no OCR).
"""

import base64
import collections
import json
import os
import re
import statistics
import sys
import unicodedata

import pymupdf

SCALE = 4
GW = 24
GH = 24

STATION_NAMES = [
    '淀屋橋', '北浜', '天満橋', '京橋', '野江', '関目', '森小路', '千林', '滝井', '土居',
    '守口市', '西三荘', '門真市', '古川橋', '大和田', '萱島', '寝屋川市', '香里園', '光善寺',
    '枚方公園', '枚方市', '御殿山', '牧野', '樟葉', '橋本', '石清水八幡宮', '淀', '中書島',
    '伏見桃山', '丹波橋', '墨染', '藤森', '龍谷大前深草', '伏見稲荷', '鳥羽街道', '東福寺',
    '七条', '清水五条', '祇園四条', '三条', '神宮丸太町', '出町柳',
    '中之島', '渡辺橋', '大江橋', 'なにわ橋',
    '宮之阪', '星ケ丘', '村野', '郡津', '交野市', '河内森', '私市',
    '観月橋', '桃山南口', '六地蔵', '木幡', '黄檗', '三室戸', '宇治',
    '京阪山科', '四宮', '追分', '大谷', '上栄町', 'びわ湖浜大津',
    '坂本比叡山口', '松ノ馬場', '穴太', '滋賀里', '南滋賀', '近江神宮前', '京阪大津京',
    '大津市役所前', '三井寺', '島ノ関', '石場', '京阪膳所', '錦', '膳所本町', '中ノ庄',
    '瓦ヶ浜', '粟津', '京阪石山', '唐橋前', '石山寺',
]


def norm_name(s):
    s = unicodedata.normalize('NFKC', str(s))
    s = re.sub(r'[\uFE00-\uFE0F\U000E0100-\U000E01EF]', '', s)
    s = re.sub(r'[\s　]', '', s).replace('ヶ', 'ケ').replace('衹', '祇')
    return s


NAME_BY_NORM = {}
for _n in STATION_NAMES:
    NAME_BY_NORM[norm_name(_n)] = _n

TIME_RE = re.compile(r'^(\d{1,2}):(\d{2})$')

TRAIN_TYPES = sorted(
    ['通勤快急', '通勤準急', '快速特急', '快速急行', '区間急行', 'ライナー', '普通', '準急', '急行', '特急'],
    key=len, reverse=True)


def split_train_types(txt):
    t = txt.strip()
    out = []
    while t:
        for ty in TRAIN_TYPES:
            if t.startswith(ty):
                out.append(ty)
                t = t[len(ty):]
                break
        else:
            return [txt.strip()]
    return out


# --------------------------------------------------------------------------
# Bitmap helpers for the 大津線 vector-outline PDFs
# --------------------------------------------------------------------------

def tile_fill(data, W, H, rect, fill_rgb):
    if isinstance(fill_rgb, (tuple, list)):
        fill_rgb = fill_rgb[0]
    rw = rect.width
    rh = rect.height
    if rw <= 0 or rh <= 0:
        return None
    s = min(GW / rw, GH / rh) * 0.92
    tw = rw * s
    th = rh * s
    ox = (GW - tw) / 2
    oy = (GH - th) / 2
    x0 = int(rect.x0 * SCALE)
    y0 = int(rect.y0 * SCALE)
    x1 = int(rect.x1 * SCALE)
    y1 = int(rect.y1 * SCALE)
    pad = max(1, int(1.2 * SCALE))
    ring = []
    for gx in range(max(0, x0 - pad), min(W, x1 + pad), 2):
        for yy in (y0 - pad, y1 + pad):
            if 0 <= yy < H:
                ring.append(data[yy * W + gx])
    for gy in range(max(0, y0 - pad), min(H, y1 + pad), 2):
        for xx in (x0 - pad, x1 + pad):
            if 0 <= xx < W:
                ring.append(data[gy * W + xx])
    ring.sort()
    bg = ring[len(ring) // 2] if ring else 255
    fg = max(0, min(255, int(round(fill_rgb * 255))))
    span = fg - bg
    if abs(span) < 10:
        span = 1 if span == 0 else (10 if span > 0 else -10)
    out = []
    for gy in range(GH):
        for gx in range(GW):
            fx = (gx + 0.5 - ox) / tw
            fy = (gy + 0.5 - oy) / th
            if fx < 0 or fx >= 1 or fy < 0 or fy >= 1:
                out.append(0.0)
                continue
            sx = min(W - 1, max(0, int(x0 + fx * (x1 - x0))))
            sy = min(H - 1, max(0, int(y0 + fy * (y1 - y0))))
            out.append(max(0.0, min(1.0, (data[sy * W + sx] - bg) / span)))
    return out


def bitmap_dist(a, b):
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


def load_symbol_templates(path):
    raw = json.load(open(path))
    labels = raw['labels']
    out = {}
    for key, b64 in raw['templates'].items():
        buf = base64.b64decode(b64)
        out[labels.get(key, key)] = [v / 255.0 for v in buf]
    return out


# --------------------------------------------------------------------------
# Matrix PDFs (full-train timetables)
# --------------------------------------------------------------------------

def parse_matrix_page(page):
    words = page.get_text('words')
    # Left-most 列車種別 label per distinct y is the band anchor; the right
    # side of an empty template band repeats the label but has no columns.
    band_ys = []
    for w in sorted(words, key=lambda z: (z[1], z[0])):
        if w[4].startswith('列車種別') and w[0] < 120:
            if not band_ys or abs(w[1] - band_ys[-1]) > 2:
                band_ys.append(w[1])
    bands = []
    for bi, by in enumerate(band_ys):
        yend = band_ys[bi + 1] - 8 if bi + 1 < len(band_ys) else page.rect.height
        # ---- header type tokens (may be merged into one word) ----
        type_words = [
            w for w in words
            if abs(w[1] - by) < 3 and w[0] > 105 and w[0] < page.rect.width - 20
            and w[4].strip() and not w[4].startswith('列車')
        ]
        type_words.sort(key=lambda z: z[0])
        cols = []
        for w in type_words:
            tokens = split_train_types(w[4])
            n = len(tokens)
            tot = sum(len(x) for x in tokens) or 1
            cur = w[0]
            wid = w[2] - w[0]
            for tk in tokens:
                seg = wid * len(tk) / tot
                cols.append({'type': tk, 'center': cur + seg / 2, 'x0': cur, 'x1': cur + seg})
                cur += seg
        # ---- destination row ----
        dest_rows = [w for w in words if w[4].startswith('行先駅') and by < w[1] < by + 35]
        if not dest_rows:
            raise RuntimeError('行先駅 row not found after y=%.1f' % by)
        dy = dest_rows[0][1]
        dest_words = [
            w for w in words
            if abs(w[1] - dy) < 3 and w[0] > 80 and w[0] < page.rect.width - 20
            and not w[4].startswith('行先')
        ]
        dest_words.sort(key=lambda z: z[0])
        for c in cols:
            c['dest'] = ''
        for w in dest_words:
            if not cols:
                break
            ctr = (w[0] + w[2]) / 2
            c = min(cols, key=lambda cc: abs(cc['center'] - ctr))
            if abs(c['center'] - ctr) < 15 and not c['dest']:
                c['dest'] = w[4].strip()
        # ---- station label rows ----
        rows = []
        for w in words:
            if not (dy + 5 < w[1] < yend and w[0] < 100):
                continue
            nm = NAME_BY_NORM.get(norm_name(w[4]))
            if not nm or (w[3] - w[1]) < 5:
                continue
            rows.append({'name': nm, 'y0': w[1], 'y1': w[3], 'yc': (w[1] + w[3]) / 2})
        markers = [
            w for w in words
            if dy - 3 < w[1] < yend and 70 <= w[0] <= 118 and w[4].strip() in ('着', '発')
        ]
        station_rows = []
        for r in rows:
            ass = []
            for m in markers:
                mc = (m[1] + m[3]) / 2
                if abs(mc - r['yc']) <= 8.5:
                    ass.append((mc, m))
            if not ass:
                near = min(markers, key=lambda m: abs((m[1] + m[3]) / 2 - r['yc']), default=None)
                if near is not None and abs((near[1] + near[3]) / 2 - r['yc']) < 8.5:
                    ass = [((near[1] + near[3]) / 2, near)]
            seen = set()
            rr = []
            for mc, m in sorted(ass, key=lambda x: x[0]):
                k = (round(mc, 1), m[4].strip())
                if k in seen:
                    continue
                seen.add(k)
                rr.append({'marker': m[4].strip(), 'yc': mc, 'y0': m[1], 'y1': m[3]})
            station_rows.append({'name': r['name'], 'rows': rr, 'label_y': r['yc']})
        station_rows.sort(key=lambda sr: sr.get('label_y', 0))
        # Fallback when a band has no printed type header: derive columns from
        # the first station row's time tokens.
        if not cols and station_rows:
            for sr in station_rows:
                if not sr['rows']:
                    continue
                ryc = sr['rows'][0]['yc']
                tks = sorted([
                    w for w in words
                    if abs((w[1] + w[3]) / 2 - ryc) < 3.5 and w[0] > 110
                    and w[0] < page.rect.width - 60 and TIME_RE.match(w[4].strip())
                ], key=lambda z: z[0])
                for w in tks:
                    cols.append({'type': '', 'dest': '', 'center': (w[0] + w[2]) / 2, 'x0': w[0], 'x1': w[2]})
                break
        if not cols:
            bands.append({'y': by, 'columns': [], 'anomalies': []})
            continue
        # ---- row tokens ----
        anomalies = []
        records = []
        lo = cols[0]['center'] - 18
        hi = cols[-1]['center'] + 18
        for sr in station_rows:
            for rr in sr['rows']:
                toks = {}
                yc = rr['yc']
                for w in words:
                    wyc = (w[1] + w[3]) / 2
                    if abs(wyc - yc) >= 3.5 or w[0] < lo or w[0] > hi:
                        continue
                    t = w[4].strip()
                    if t == 'レ' or t == '*****' or TIME_RE.match(t):
                        ctr = (w[0] + w[2]) / 2
                        ci = min(range(len(cols)), key=lambda i: abs(cols[i]['center'] - ctr))
                        if abs(cols[ci]['center'] - ctr) < 16:
                            toks[ci] = t
                        else:
                            anomalies.append('far:%s@%.0f' % (t, ctr))
                    elif t not in ('↴', '↓', '↑'):
                        anomalies.append(t)
                records.append({'name': sr['name'], 'marker': rr['marker'], 'yc': yc, 'tokens': toks})
        # ---- collapse each column into a stop sequence ----
        columns = []
        for ci, c in enumerate(cols):
            per_station = collections.OrderedDict()
            for rec in records:
                if ci in rec['tokens']:
                    per_station.setdefault(rec['name'], {})[rec['marker']] = rec['tokens'][ci]
            stops = []
            for nm, vals in per_station.items():
                dep = vals.get('発')
                arr = vals.get('着')
                dep_t = dep if dep and TIME_RE.match(dep) else None
                arr_t = arr if arr and TIME_RE.match(arr) else None
                if dep_t:
                    stops.append({'name': nm, 'time': dep_t, 'marker': '発'})
                elif arr_t:
                    stops.append({'name': nm, 'time': arr_t, 'marker': '着'})
            columns.append({
                'type': c['type'],
                'dest': c['dest'],
                'stops': stops,
            })
        bands.append({'y': by, 'columns': columns, 'anomalies': anomalies[:50]})
    return bands


def parse_matrix_file(path):
    doc = pymupdf.open(path)
    title = ''
    rev = None
    cols = []
    anomalies = []
    for pno, page in enumerate(doc):
        txt = page.get_text()
        if pno == 0:
            title = txt.split('\n')[0].strip()
            m = re.search(r'（(\d{4})年(\d{1,2})月(\d{1,2})日変更）', title)
            if m:
                rev = '%04d-%02d-%02d' % (int(m.group(1)), int(m.group(2)), int(m.group(3)))
        for band in parse_matrix_page(page):
            for ci, c in enumerate(band['columns']):
                cols.append({
                    'page': pno,
                    'bandIndex': ci,
                    'type': c['type'],
                    'dest': c['dest'],
                    'stops': c['stops'],
                })
            for a in band['anomalies']:
                anomalies.append('p%d:%s' % (pno, a))
    return {'title': title, 'revision': rev, 'columns': cols, 'anomalies': anomalies[:80]}


# --------------------------------------------------------------------------
# 大津線 single-station PDFs
# --------------------------------------------------------------------------

def extract_otsu(path, symbol_templates):
    doc = pymupdf.open(path)
    page = doc[0]
    dr = page.get_drawings()
    hboxes = sorted(
        [x for x in dr if abs(x['rect'].width - 61.4) < 0.8 and abs(x['rect'].height - 48.1) < 0.8],
        key=lambda z: z['rect'].y0)
    if len(hboxes) != 20:
        raise RuntimeError('%s: expected 20 hour boxes, got %d' % (os.path.basename(path), len(hboxes)))
    rows = []
    for i, b in enumerate(hboxes):
        r = b['rect']
        rows.append({'hour': 5 + i, 'y0': r.y0, 'y1': r.y1, 'yc': (r.y0 + r.y1) / 2})
    pix = page.get_pixmap(matrix=pymupdf.Matrix(SCALE, SCALE), colorspace=pymupdf.csGRAY, alpha=False)
    W, H = pix.width, pix.height
    data = pix.samples
    # Hour digits 5..24 are known and serve as digit templates.
    htpl = []
    for hi, b in enumerate(hboxes):
        r = b['rect']
        gs = sorted(
            [x for x in dr if x['rect'].x0 > r.x0 and x['rect'].x1 < r.x1
             and x['rect'].y0 > r.y0 and x['rect'].y1 < r.y1 and x['rect'].height > 20],
            key=lambda z: z['rect'].x0)
        if len(gs) != len(str(5 + hi)):
            raise RuntimeError('%s: hour %d glyph count %d' % (os.path.basename(path), 5 + hi, len(gs)))
        for g, ch in zip(gs, str(5 + hi)):
            htpl.append((ch, tile_fill(data, W, H, g['rect'], g['fill'])))
    text_words = [
        w for w in page.get_text('words')
        if w[4].strip().isdigit() and (w[3] - w[1]) > 25
    ]
    nums = []
    if len(text_words) >= 3:
        mode = 'text'
        for w in text_words:
            x0, y0, x1, y1, t = w[:5]
            yc = (y0 + y1) / 2
            ri = min(range(len(rows)), key=lambda i: abs(rows[i]['yc'] - yc))
            if abs(rows[ri]['yc'] - yc) > 35:
                continue
            if x0 > 950:
                continue
            val = int(t.strip())
            if not (0 <= val <= 59):
                continue
            nums.append({'ri': ri, 'x0': x0, 'x1': x1, 'min': val, 'd': 0.0})
    else:
        mode = 'glyph'
        glyphs = []
        for x in dr:
            r = x['rect']
            if not (25 < r.height < 36 and 3 < r.width < 30 and x.get('fill') and x['fill'][0] < 0.5):
                continue
            if r.x0 < 120:
                continue
            yc = (r.y0 + r.y1) / 2
            ri = min(range(len(rows)), key=lambda i: abs(rows[i]['yc'] - yc))
            if abs(rows[ri]['yc'] - yc) > 32:
                continue
            t = tile_fill(data, W, H, r, x['fill'])
            best = min((bitmap_dist(t, tt), ch) for ch, tt in htpl)
            glyphs.append({'ri': ri, 'x0': r.x0, 'x1': r.x1, 'ch': best[1], 'd': best[0]})
        byrow = collections.defaultdict(list)
        for g in glyphs:
            byrow[g['ri']].append(g)
        for ri, gs in byrow.items():
            gs.sort(key=lambda z: z['x0'])
            cur = []

            def flush(cur):
                if not cur:
                    return
                nums.append({
                    'ri': ri, 'x0': cur[0]['x0'], 'x1': cur[-1]['x1'],
                    'min': int(''.join(q['ch'] for q in cur)),
                    'd': max(q['d'] for q in cur),
                })

            for g in gs:
                if cur and g['x0'] - cur[-1]['x1'] > 10:
                    flush(cur)
                    cur = []
                cur.append(g)
            flush(cur)
    # ---- small connection / short-turn symbols ----
    ytop = rows[0]['y0'] - 2
    ybot = rows[-1]['y1'] + 2
    xleft = min(b['rect'].x0 for b in hboxes) + 60
    syms = []
    for x in dr:
        r = x['rect']
        if not (r.y0 > ytop and r.y1 < ybot and r.x0 >= xleft - 2):
            continue
        if not x.get('fill') or x['fill'][0] > 0.5:
            continue
        if not (3 < r.width < 30 and 3 < r.height < 24):
            continue
        if r.width > 20 and r.height < 4:
            continue
        yc = (r.y0 + r.y1) / 2
        ri = min(range(len(rows)), key=lambda i: abs(rows[i]['yc'] - yc))
        if abs(rows[ri]['yc'] - yc) > 32:
            continue
        t = tile_fill(data, W, H, r, x['fill'])
        best = min((bitmap_dist(t, tt), k) for k, tt in symbol_templates.items())
        syms.append({'ri': ri, 'x0': r.x0, 'x1': r.x1, 'xc': (r.x0 + r.x1) / 2,
                     'sym': best[1], 'd': best[0]})
    byrow_num = collections.defaultdict(list)
    for n in nums:
        byrow_num[n['ri']].append(n)
    for ri in byrow_num:
        byrow_num[ri].sort(key=lambda z: z['x0'])
    unpaired = 0
    for s in syms:
        cands = [n for n in byrow_num.get(s['ri'], []) if n['x0'] < s['xc']]
        if not cands:
            unpaired += 1
            continue
        n = max(cands, key=lambda z: z['x0'])
        if s['x0'] - n['x1'] > 60:
            unpaired += 1
            continue
        n.setdefault('syms', []).append(s['sym'])
    deps = []
    max_d = 0.0
    for n in sorted(nums, key=lambda z: (rows[z['ri']]['hour'], z['min'])):
        deps.append({
            'hour': rows[n['ri']]['hour'],
            'min': n['min'],
            'minute': rows[n['ri']]['hour'] * 60 + n['min'],
            'syms': n.get('syms', []),
            'd': round(n.get('d', 0.0), 3),
        })
        max_d = max(max_d, n.get('d', 0.0))
    return {'mode': mode, 'departures': deps, 'unpairedSyms': unpaired,
            'maxDigitDist': round(max_d, 3)}


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def main():
    if len(sys.argv) < 3:
        print('usage: parse_keihan_pdfs.py matrix <manifest.json> <out.json>', file=sys.stderr)
        print('       parse_keihan_pdfs.py otsu <manifest.json> <symbols.json> <out.json>', file=sys.stderr)
        sys.exit(1)
    mode = sys.argv[1]
    if mode == 'matrix':
        manifest = json.load(open(sys.argv[2]))
        out = {}
        for item in manifest:
            res = parse_matrix_file(item['path'])
            out[item['name']] = res
        json.dump(out, open(sys.argv[3], 'w'), ensure_ascii=False)
        print('parsed matrix files:', len(out))
    elif mode == 'otsu':
        manifest = json.load(open(sys.argv[2]))
        templates = load_symbol_templates(sys.argv[3])
        out = {}
        for name, meta in sorted(manifest.items()):
            res = extract_otsu(meta['path'], templates)
            out[name] = {'meta': meta, **res}
        json.dump(out, open(sys.argv[4], 'w'), ensure_ascii=False)
        print('parsed otsu files:', len(out))
    else:
        raise SystemExit('unknown mode: ' + mode)


if __name__ == '__main__':
    main()
