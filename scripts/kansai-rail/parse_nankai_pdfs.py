#!/usr/bin/env python3
"""Parse Nankai Electric Railway official "標準時刻表" PDFs into departure lists.

The official station timetable PDFs on www.nankai.co.jp are raster images (no text
layer). We render each page, use macOS Vision OCR only for layout anchors (hour
column, section headers, direction title), and read the timetable grid pixels
directly: digit glyphs are segmented as connected components, classified by
template matching against the hour-column digits on the same page, and filtered
to the black (普通/各停) colour class. Times of other train types
(特急/急行/準急/区急/快速急行 etc.) are excluded, consistent with the Hanshin feed.

Output: transit/kansai/raw/nankai/parsed.json
"""
import json
import os
import re
import subprocess
import sys

import pymupdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
RAW = os.path.join(ROOT, 'transit', 'kansai', 'raw', 'nankai')
PDF_DIR = os.path.join(RAW, 'pdf')
MANIFEST = os.path.join(RAW, 'manifest.json')
OUT = os.path.join(RAW, 'parsed.json')
BIN_DIR = os.path.join(RAW, 'bin')
TMP_DIR = os.path.join(RAW, 'tmp')
SWIFT_SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ocr_vision.swift')
OCR_BIN = os.path.join(BIN_DIR, 'ocr_vision')

GW, GH = 16, 24
TBL_DARK = bytes(1 if i < 200 else 0 for i in range(256))
TBL_WHITE = bytes(1 if i > 165 else 0 for i in range(256))


def ensure_ocr_bin():
    if os.path.exists(OCR_BIN):
        return OCR_BIN
    os.makedirs(BIN_DIR, exist_ok=True)
    subprocess.run(['swiftc', '-O', SWIFT_SRC, '-o', OCR_BIN], check=True)
    return OCR_BIN


def render(pdf, tmp_png, target_w=2400):
    d = pymupdf.open(pdf)
    pg = d[0]
    m = target_w / pg.rect.width
    pix = pg.get_pixmap(matrix=pymupdf.Matrix(m, m))
    os.makedirs(os.path.dirname(tmp_png), exist_ok=True)
    pix.save(tmp_png)
    return pix


def run_ocr(png):
    res = subprocess.run([OCR_BIN, png, 'ja-JP,en-US'], capture_output=True, text=True)
    toks = []
    for line in res.stdout.splitlines():
        parts = line.split('\t')
        if len(parts) < 2:
            continue
        xs = parts[0].split()
        if len(xs) < 4:
            continue
        x, y, w, h = map(float, xs[:4])
        toks.append({'x': x, 'y': y, 'w': w, 'h': h, 'text': parts[1]})
    return toks


def find_header_bands(pix):
    """Detect blue (weekday) / orange (holiday) full-width section header bars."""
    W, H, n, s, st = pix.width, pix.height, pix.n, pix.samples, pix.stride
    cols = [int(f * W) for f in (0.3, 0.5, 0.7)]

    def kind(r, g, b):
        if b > 150 and r < 70 and 70 < g < 170:
            return 'weekday'
        if r > 200 and 40 < g < 140 and b < 100:
            return 'holiday'
        return None

    bands = []
    start = None
    cur_kind = None
    for y in range(H):
        k = None
        ok = 0
        for cx in cols:
            i = y * st + cx * n
            kk = kind(s[i], s[i + 1], s[i + 2])
            if kk:
                ok += 1
                k = kk
        if ok == len(cols):
            if start is None:
                start = y
                cur_kind = k
            elif k != cur_kind:
                if y - start > 10:
                    bands.append({'top': start, 'bottom': y - 1, 'kind': cur_kind})
                start = y
                cur_kind = k
        else:
            if start is not None:
                if y - start > 10:
                    bands.append({'top': start, 'bottom': y - 1, 'kind': cur_kind})
                start = None
                cur_kind = None
    return bands


def cc_bits(bit_rows, min_area=15):
    """Connected components of 0/1 byte rows; destroys the input copy."""
    h = len(bit_rows)
    w = len(bit_rows[0]) if h else 0
    bufs = [bytearray(r) for r in bit_rows]
    comps = []
    for i in range(h):
        row = bufs[i]
        pos = row.find(1)
        while pos != -1:
            stack = [(i, pos)]
            row[pos] = 0
            minx = maxx = pos
            miny = maxy = i
            area = 0
            while stack:
                a, b = stack.pop()
                area += 1
                if b < minx: minx = b
                if b > maxx: maxx = b
                if a < miny: miny = a
                if a > maxy: maxy = a
                for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    na, nb = a + da, b + db
                    if 0 <= na < h and 0 <= nb < w and bufs[na][nb]:
                        bufs[na][nb] = 0
                        stack.append((na, nb))
            if area >= min_area:
                comps.append({'x0': minx, 'x1': maxx, 'y0': miny, 'y1': maxy, 'area': area})
            pos = row.find(1, pos + 1)
    comps.sort(key=lambda c: c['x0'])
    return comps


def stretch(rows):
    h = len(rows)
    w = len(rows[0])
    return [[rows[min(h - 1, int(i * h / GH))][min(w - 1, int(j * w / GW))] for j in range(GW)] for i in range(GH)]


def bitmap_sim(a, b, dx=0, dy=0):
    inter = 0
    uni = 0
    for i in range(GH):
        oi = i + dy
        br = b[oi] if 0 <= oi < GH else None
        ar = a[i]
        for j in range(GW):
            av = ar[j]
            oj = j + dx
            bv = (br[oj] if 0 <= oj < GW else 0) if br is not None else 0
            inter += av & bv
            uni += av | bv
    return inter / uni if uni else 0.0


def bitmap_best(a, b):
    return max(bitmap_sim(a, b, dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1))


def count_holes(rows):
    h = len(rows)
    w = len(rows[0])
    seen = [[0] * w for _ in range(h)]
    holes = 0
    for i in range(h):
        for j in range(w):
            if not rows[i][j] and not seen[i][j]:
                stack = [(i, j)]
                seen[i][j] = 1
                area = 0
                touches = False
                while stack:
                    a, b = stack.pop()
                    area += 1
                    if a == 0 or b == 0 or a == h - 1 or b == w - 1:
                        touches = True
                    for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        na, nb = a + da, b + db
                        if 0 <= na < h and 0 <= nb < w and not rows[na][nb] and not seen[na][nb]:
                            seen[na][nb] = 1
                            stack.append((na, nb))
                if not touches and area >= 4:
                    holes += 1
    return holes


class Page:
    def __init__(self, pdf, tmp_png):
        self.pdf = pdf
        self.pix = render(pdf, tmp_png)
        self.W = self.pix.width
        self.H = self.pix.height
        self.n = self.pix.n
        self.s = self.pix.samples
        self.st = self.pix.stride
        self.toks = run_ocr(tmp_png)

    def rgb(self, x, y):
        i = y * self.st + x * self.n
        return self.s[i], self.s[i + 1], self.s[i + 2]

    def dark_row(self, y, x0, x1):
        """Green-channel thresholded (dark ink) bytes for x0..x1-1 of row y."""
        seg = self.s[y * self.st + x0 * self.n + 1 : y * self.st + x1 * self.n : 3]
        return seg.translate(TBL_DARK)

    def white_row(self, y, x0, x1):
        seg = self.s[y * self.st + x0 * self.n : y * self.st + x1 * self.n : 3]
        return seg.translate(TBL_WHITE)


def fit_rows(anchors):
    pts = {}
    for h, y in anchors:
        if h not in pts:
            pts[h] = y
    pts = sorted(pts.items())
    if len(pts) < 4:
        return None
    n = len(pts)
    mh = sum(p[0] for p in pts) / n
    my = sum(p[1] for p in pts) / n
    den = sum((p[0] - mh) ** 2 for p in pts)
    if den == 0:
        return None
    slope = sum((p[0] - mh) * (p[1] - my) for p in pts) / den
    if slope >= 0:
        return None
    a = my - slope * mh
    resid = max(abs(a + slope * p[0] - p[1]) for p in pts)
    if resid > abs(slope) * 1.2:
        return None
    return a, slope


def detect_hour_rows(page):
    """Locate 42 hour boxes (21 weekday + 21 holiday) from the grey hour column."""
    W, H = page.W, page.H
    col = int(0.13 * W)
    runs = []
    start = None
    for y in range(H):
        r, g, b = page.rgb(col, y)
        mx, mn = max(r, g, b), min(r, g, b)
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        isbox = 55 < lum < 190 and mx - mn < 25
        if isbox and start is None:
            start = y
        elif not isbox and start is not None:
            if y - start > 18:
                runs.append((start, y - 1))
            start = None
    if len(runs) < 30:
        return None
    # estimate pitch from consecutive run centers
    centers = [(r[0] + r[1]) / 2 for r in runs]
    diffs = [b - a for a, b in zip(centers, centers[1:]) if 30 <= b - a <= 70]
    if not diffs:
        return None
    diffs.sort()
    pitch = diffs[len(diffs) // 2]
    heights = sorted(r[1] - r[0] + 1 for r in runs if (r[1] - r[0] + 1) <= pitch * 1.3)
    if not heights:
        return None
    box_h = heights[len(heights) // 2]
    boxes = []
    for y0, y1 in runs:
        h = y1 - y0 + 1
        k = max(1, round(h / pitch)) if h > pitch * 1.35 else 1
        span = box_h + (k - 1) * pitch
        first = (y0 + y1) / 2 - (span - box_h) / 2
        for i in range(k):
            boxes.append(first + i * pitch)
    if len(boxes) < 40 or len(boxes) > 44:
        return None
    if len(boxes) != 42:
        return None
    fits = {}
    for name, part in (('weekday', boxes[0:21]), ('holiday', boxes[21:42])):
        ys = [1 - c / H for c in part]
        slope = (ys[20] - ys[0]) / 20
        a = ys[0] - slope * 4
        fits[name] = (a, slope)
    return fits


def parse_page(pdf, tmp_png):
    page = Page(pdf, tmp_png)
    W, H = page.W, page.H
    bands = find_header_bands(page.pix)
    if not any(b['kind'] == 'weekday' for b in bands) or not any(b['kind'] == 'holiday' for b in bands):
        return {'error': 'header bands not found', 'bands': [(b['top'], b['bottom'], b['kind']) for b in bands]}

    fits = detect_hour_rows(page)
    if fits is None:
        anchors = []
        for t in page.toks:
            txt = t['text'].strip().strip('.')
            if t['x'] < 0.175 and re.fullmatch(r'\d{1,2}\.?', t['text'].strip()) and txt.isdigit():
                v = int(txt)
                if 4 <= v <= 24 and 0.15 < t['y'] < 0.95:
                    anchors.append((v, t['y']))
        hol_band = next(b for b in bands if b['kind'] == 'holiday')
        hol_top_v = 1 - hol_band['bottom'] / H
        wk_anch = [p for p in anchors if p[1] > hol_top_v]
        hol_anch = [p for p in anchors if p[1] <= hol_top_v]
        fits = {}
        for key, anch in (('weekday', wk_anch), ('holiday', hol_anch)):
            f = fit_rows(anch)
            if f is None:
                return {'error': f'row fit failed for {key}', 'anchors': len(anch)}
            fits[key] = f

    top_toks = [t for t in page.toks if t['y'] > 0.90]
    top_txt = ' '.join(t['text'] for t in top_toks)
    dir_title = ''
    for t in sorted(top_toks, key=lambda t: -t['y']):
        m = re.search(r'([^\s]{1,20}?)(?:方面|ヵ面|万面|力面|ゆき|行き)', t['text'])
        if m:
            dir_title = m.group(1) + '方面'
            break
    for_m = re.search(r'for\s+(.+)', top_txt)
    for_line = for_m.group(1).strip() if for_m else ''
    rev_m = re.search(r'20\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}', top_txt)
    revision = rev_m.group(0) if rev_m else ''

    # digit templates from hour boxes on this page
    tg = {}
    for svc, (a, slope) in fits.items():
        pitch_px = abs(slope) * H
        for hour in range(4, 25):
            cy = int((1 - (a + slope * hour)) * H)
            y0 = max(0, int(cy - pitch_px * 0.48))
            y1 = min(H - 1, int(cy + pitch_px * 0.48))
            gxs = []
            gys = []
            xlo = int(0.10 * W)
            xhi = int(0.17 * W)
            for yy in range(y0, y1 + 1):
                for xx in range(xlo, xhi):
                    r, g, b = page.rgb(xx, yy)
                    mx, mn = max(r, g, b), min(r, g, b)
                    lum = 0.299 * r + 0.587 * g + 0.114 * b
                    if 55 < lum < 190 and mx - mn < 25:
                        gxs.append(xx)
                        gys.append(yy)
            if not gxs:
                continue
            bx0 = min(gxs) + 2
            bx1 = max(gxs) - 2
            by0 = min(gys) + 2
            by1 = max(gys) - 2
            if bx1 - bx0 < 8:
                continue
            rows = [page.white_row(yy, bx0, bx1 + 1) for yy in range(by0, by1 + 1)]
            comps = [c for c in cc_bits(rows, 25) if (c['y1'] - c['y0'] + 1) > pitch_px * 0.25 and c['area'] > 100]
            comps.sort(key=lambda c: c['x0'])
            ds = list(str(hour))
            if len(comps) != len(ds):
                continue
            for d, c in zip(ds, comps):
                g = [list(r[c['x0']:c['x1'] + 1]) for r in rows[c['y0']:c['y1'] + 1]]
                tg.setdefault(d, []).append(stretch(g))

    stats = {'templates': {k: len(v) for k, v in sorted(tg.items())}, 'rejected_low_score': 0, 'rejected_color': 0, 'rejected_size': 0, 'odd_groups': 0}
    if len(tg) < 8:
        return {'error': 'templates incomplete', 'templates': stats['templates'], 'dirTitle': dir_title}

    def classify(g):
        bm = stretch(g)
        scored = sorted(((max(bitmap_best(bm, t) for t in arr), d) for d, arr in tg.items()), reverse=True)
        top = scored[0]
        second = scored[1]
        holes = count_holes(g)
        lab = top[1]
        if lab == '8' and holes == 1:
            lab = '0'
        elif lab == '0' and holes >= 2:
            lab = '8'
        return lab, top[0], top[0] - second[0]

    result = {'weekday': {}, 'holiday': {}}
    for svc, (a, slope) in fits.items():
        pitch_px = abs(slope) * H
        for hour in range(4, 25):
            cy = (1 - (a + slope * hour)) * H
            y0 = max(0, int(cy - pitch_px * 0.46))
            y1 = min(H - 1, int(cy + pitch_px * 0.46))
            x0 = int(0.165 * W)
            x1 = int(0.955 * W)
            rows = [page.dark_row(yy, x0, x1) for yy in range(y0, y1 + 1)]
            comps = cc_bits(rows, 20)
            digits = []

            def try_glyph(gx0, gx1, gy0, gy1, g, min_sc=0.63):
                hh = gy1 - gy0 + 1
                ww = gx1 - gx0 + 1
                if hh < pitch_px * 0.45 or hh > pitch_px * 1.0 or ww > pitch_px * 0.52 or ww < pitch_px * 0.08:
                    stats['rejected_size'] += 1
                    return
                vals = []
                for yy in range(gy0, gy1 + 1):
                    rrow = rows[yy]
                    for xx in range(gx0, gx1 + 1):
                        if rrow[xx]:
                            vals.append(page.rgb(x0 + xx, y0 + yy))
                if not vals:
                    return
                mr = sum(v[0] for v in vals) / len(vals)
                mg = sum(v[1] for v in vals) / len(vals)
                mb = sum(v[2] for v in vals) / len(vals)
                if max(mr, mg, mb) > 135 or (max(mr, mg, mb) - min(mr, mg, mb)) > 40:
                    stats['rejected_color'] += 1
                    return
                lab, sc, margin = classify(g)
                if sc < min_sc:
                    stats['rejected_low_score'] += 1
                    return
                digits.append({'x0': gx0, 'x1': gx1, 'lab': lab, 'sc': round(sc, 2), 'm': round(margin, 2)})

            def unbox(c):
                """If c is a rectangular frame (boxed minute, e.g. 高野線南部), return inner glyph components."""
                x0c, x1c, y0c, y1c = c['x0'], c['x1'], c['y0'], c['y1']
                ww = x1c - x0c + 1
                hh = y1c - y0c + 1
                # boxed minutes (高野線南部 etc.) are drawn in a fixed-width frame ~37-39px,
                # while unboxed digit glyphs are at most ~27px wide (pitch is ~54px).
                if ww > pitch_px * 0.85 or hh < pitch_px * 0.5 or ww < pitch_px * 0.62:
                    return None
                iy0, iy1 = y0c + 2, y1c - 3
                ix0, ix1 = x0c + 3, x1c - 3
                if iy1 - iy0 < 8 or ix1 - ix0 < 4:
                    return None
                sub = [rows[yy][ix0:ix1 + 1] for yy in range(iy0, iy1 + 1)]
                inner = cc_bits(sub, 12)
                return (ix0, iy0, inner)

            for c in comps:
                hh = c['y1'] - c['y0'] + 1
                ww = c['x1'] - c['x0'] + 1
                boxed = None
                if hh >= pitch_px * 0.45 and ww >= pitch_px * 0.28 and ww <= pitch_px * 0.85:
                    boxed = unbox(c)
                if boxed is not None:
                    ox, oy, inner = boxed
                    if not inner:
                        stats['rejected_size'] += 1
                        continue
                    for ic in inner:
                        gy = oy + ic['y0']
                        gx = ox + ic['x0']
                        g = [list(rows[oy + ic['y0'] + k][ox + ic['x0']:ox + ic['x1'] + 1]) for k in range(ic['y1'] - ic['y0'] + 1)]
                        try_glyph(gx, ox + ic['x1'], gy, oy + ic['y1'], g, min_sc=0.58)
                    continue
                if hh < pitch_px * 0.60 or hh > pitch_px * 1.0 or ww > pitch_px * 0.52 or ww < pitch_px * 0.10:
                    stats['rejected_size'] += 1
                    continue
                g = [list(r[c['x0']:c['x1'] + 1]) for r in rows[c['y0']:c['y1'] + 1]]
                try_glyph(c['x0'], c['x1'], c['y0'], c['y1'], g)
            digits.sort(key=lambda d: d['x0'])
            gap_thr = pitch_px * 0.24
            groups = []
            for d in digits:
                if groups and d['x0'] - groups[-1][-1]['x1'] <= gap_thr:
                    groups[-1].append(d)
                else:
                    groups.append([d])
            minutes = []
            for g in groups:
                if len(g) > 2:
                    stats['odd_groups'] += 1
                    continue
                val = int(''.join(x['lab'] for x in g))
                if len(g) == 1 and val > 9:
                    continue
                if val >= 60:
                    continue
                minutes.append(hour * 60 + val)
            result[svc][hour] = sorted(minutes)

    flat = {}
    for svc in ('weekday', 'holiday'):
        mins = []
        for hour in range(4, 25):
            mins.extend(result[svc].get(hour, []))
        flat[svc] = sorted(set(mins))
    return {
        'dirTitle': dir_title,
        'forLine': for_line,
        'revision': revision,
        'weekday': flat['weekday'],
        'holiday': flat['holiday'],
        'weekdayByHour': {str(h): result['weekday'].get(h, []) for h in range(4, 25)},
        'holidayByHour': {str(h): result['holiday'].get(h, []) for h in range(4, 25)},
        'stats': stats,
    }


def _worker(args):
    p, tmp_png = args
    try:
        res = parse_page(p, tmp_png)
    except Exception as e:
        res = {'error': str(e)}
    return {'file': os.path.basename(p), **res}


def main():
    from concurrent.futures import ProcessPoolExecutor
    ensure_ocr_bin()
    os.makedirs(TMP_DIR, exist_ok=True)
    manifest = json.load(open(MANIFEST, encoding='utf-8'))
    only = sys.argv[1:] if len(sys.argv) > 1 else None
    pdfs = manifest['pdfs']
    if only:
        pdfs = [p for p in pdfs if p['file'] in only or p['slug'] in only]
    out_path = OUT if not only else os.path.join(TMP_DIR, 'parsed_test.json')
    jobs = []
    meta = {}
    for p in pdfs:
        fp = os.path.join(PDF_DIR, p['file'])
        if not os.path.exists(fp):
            continue
        tmp_png = os.path.join(TMP_DIR, p['file'].replace('.pdf', '.png'))
        jobs.append((fp, tmp_png))
        meta[p['file']] = p
    parsed = []
    workers = 6 if len(jobs) > 6 else max(1, len(jobs))
    with ProcessPoolExecutor(max_workers=workers) as ex:
        for i, res in enumerate(ex.map(_worker, jobs)):
            p = meta[res['file']]
            rec = {'file': p['file'], 'station': p['station'], 'slug': p['slug'], 'prefix': p['prefix'], 'dirNum': p['dir'], **res}
            parsed.append(rec)
            print(f"[{i + 1}/{len(jobs)}] {p['file']} dir={rec.get('dirTitle')} wd={len(rec.get('weekday', []))} hol={len(rec.get('holiday', []))} err={rec.get('error', '')}", flush=True)
    json.dump(parsed, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', out_path, len(parsed))


if __name__ == '__main__':
    main()
