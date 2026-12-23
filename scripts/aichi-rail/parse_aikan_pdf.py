#!/usr/bin/env python3
"""Parse Aichi Loop Railway official timetable PDF (down/up pages) via glyph coordinates.

Usage: python3 parse_aikan_pdf.py <pdf>
Output: JSON {trains:[{train, direction, weekday, holiday, stops:[{name, minutes}]}], warnings:[]}
"""
import importlib.util
import json
import os
import re
import sys

import pypdf

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('mte', os.path.join(HERE, '..', 'meitetsu-pdf-extract.py'))
mte = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mte)

STATION_NAMES = {
    1: '岡崎', 2: '六名', 3: '中岡崎', 4: '北岡崎', 5: '大門', 6: '北野桝塚',
    7: '三河上郷', 8: '永覚', 9: '末野原', 10: '三河豊田', 11: '新上挙母',
    12: '新豊田', 13: '愛環梅坪', 14: '四郷', 15: '貝津', 16: '保見',
    17: '篠原', 18: '八草', 19: '山口', 20: '瀬戸口', 21: '瀬戸市',
    22: '中水野', 23: '高蔵寺',
}
TRAIN_RE = re.compile(r'(?:シ\d+|\d{2,4})[A-Z]?H')


def row_chars(gls):
    return [(g[2], g[0] + g[3] / 2.0) for g in sorted(gls, key=lambda g: g[0])]


def cell_for_col(gls, center, half_window):
    sel = [g for g in gls if abs((g[0] + g[3] / 2.0) - center) <= half_window]
    return ''.join(g[2] for g in sorted(sel, key=lambda g: g[0]))


def parse_pdf(path):
    reader = pypdf.PdfReader(path)
    trains = []
    warnings = []
    for page_index, page in enumerate(reader.pages):
        glyphs = mte.extract_glyphs(page, reader)
        rows = mte.cluster_rows(glyphs)
        header_rows = []
        for ri, (y, gls) in enumerate(rows):
            text = ''.join(c for c, _ in row_chars(gls))
            if '列車番号' in text:
                tokens = list(TRAIN_RE.finditer(text))
                if len(tokens) >= 3:
                    header_rows.append(ri)
        if not header_rows:
            warnings.append({'page': page_index, 'reason': 'no header rows'})
            continue
        for hi, hri in enumerate(header_rows):
            next_hri = header_rows[hi + 1] if hi + 1 < len(header_rows) else len(rows)
            y, gls = rows[hri]
            chars = row_chars(gls)
            text = ''.join(c for c, _ in chars)
            cols = []
            for m in TRAIN_RE.finditer(text):
                xs = [chars[i][1] for i in range(m.start(), m.end())]
                cols.append((m.group(), (min(xs) + max(xs)) / 2.0))
            ncols = len(cols)
            centers = [c for _, c in cols]
            spacings = [centers[i + 1] - centers[i] for i in range(ncols - 1)]
            half_window = (min(spacings) / 2.0) if spacings else 12.0
            first_center = centers[0]

            flags_wd = [False] * ncols
            flags_sat = [False] * ncols
            flags_sun = [False] * ncols
            per_col = [dict() for _ in range(ncols)]

            # Map row index -> station number for station-label rows.
            row_station = {}
            row_left = {}
            for ri in range(hri + 1, next_hri):
                gls2 = rows[ri][1]
                left = ''.join(
                    g[2]
                    for g in sorted([g for g in gls2 if (g[0] + g[3] / 2.0) < first_center - half_window],
                                    key=lambda g: g[0])
                )
                lc = re.sub(r'\s+', '', left)
                row_left[ri] = lc
                mm = re.match(r'^(\d{1,2})', lc)
                if mm:
                    num = int(mm.group(1))
                    if 1 <= num <= 23:
                        row_station[ri] = num

            for ri in range(hri + 1, next_hri):
                gls2 = rows[ri][1]
                left_clean = row_left.get(ri, '')
                if not left_clean:
                    continue
                day_key = None
                if '平日' in left_clean:
                    day_key = 'wd'
                elif '土曜' in left_clean:
                    day_key = 'sat'
                elif '日曜' in left_clean:
                    day_key = 'sun'
                if day_key:
                    for ci, c in enumerate(centers):
                        cell = cell_for_col(gls2, c, half_window).strip()
                        if re.search(r'\d.*両', cell):
                            if day_key == 'wd':
                                flags_wd[ci] = True
                            elif day_key == 'sat':
                                flags_sat[ci] = True
                            else:
                                flags_sun[ci] = True
                    continue

                if ri in row_station:
                    target_station = row_station[ri]
                    label = left_clean
                    if '発' in label:
                        marker = '発'
                    elif '着' in label:
                        marker = '着'
                    else:
                        marker = 'single'
                elif left_clean.startswith('着'):
                    # Arrival row appears immediately above the station-label row.
                    target_station = row_station.get(ri + 1)
                    if target_station is None:
                        target_station = row_station.get(ri - 1)
                    marker = '着'
                elif left_clean.startswith('発'):
                    # Departure row appears immediately below the station-label row.
                    target_station = row_station.get(ri - 1)
                    if target_station is None:
                        target_station = row_station.get(ri + 1)
                    marker = '発'
                else:
                    continue
                if target_station is None:
                    continue
                for ci, c in enumerate(centers):
                    cell = cell_for_col(gls2, c, half_window)
                    tm = re.search(r'(\d{1,2}):(\d{2})', cell)
                    if not tm:
                        continue
                    h = int(tm.group(1))
                    mm = int(tm.group(2))
                    if mm >= 60:
                        continue
                    t = h * 60 + mm
                    d = per_col[ci].setdefault(target_station, {})
                    d[marker] = min(t, d.get(marker, t))

            order = list(range(1, 24)) if page_index == 0 else list(range(23, 0, -1))
            for ci, (train_id, _) in enumerate(cols):
                data = per_col[ci]
                present = [n for n in order if n in data]
                if len(present) < 2:
                    continue
                stops = []
                for idx, n in enumerate(present):
                    rec = data[n]
                    is_last = idx == len(present) - 1
                    if is_last and '着' in rec:
                        t = rec['着']
                    elif '発' in rec:
                        t = rec['発']
                    elif '着' in rec:
                        t = rec['着']
                    else:
                        t = rec.get('single')
                    if t is None:
                        continue
                    if t < 240:
                        t += 1440
                    stops.append({'name': STATION_NAMES[n], 'minutes': t})
                if len(stops) < 2:
                    continue
                bad = False
                for k in range(1, len(stops)):
                    if stops[k]['minutes'] < stops[k - 1]['minutes']:
                        bad = True
                        break
                if bad:
                    warnings.append({
                        'page': page_index, 'train': train_id,
                        'stops': [f"{s['name']}:{s['minutes']}" for s in stops],
                    })
                    continue
                trains.append({
                    'train': train_id,
                    'direction': page_index,
                    'weekday': flags_wd[ci],
                    'holiday': flags_sat[ci] or flags_sun[ci],
                    'stops': stops,
                })
            warnings.append({
                'page': page_index, 'band': hi, 'columns': ncols,
                'weekdayActive': sum(flags_wd), 'satActive': sum(flags_sat),
                'sunActive': sum(flags_sun),
                'parsedTrips': len([t for t in trains if t['direction'] == page_index]),
            })
    return {'trains': trains, 'warnings': warnings}


if __name__ == '__main__':
    print(json.dumps(parse_pdf(sys.argv[1]), ensure_ascii=False))
