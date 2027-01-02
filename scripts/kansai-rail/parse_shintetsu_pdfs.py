#!/usr/bin/env python3
"""Parse Shintetsu (Kobe Electric Railway) official "列車別時刻表" PDFs.

Each PDF contains one or more timetable grids:
  columns = trains (up to ~20 per page), rows = stations.
  Header rows: 始発駅 (origin), 種別 (train type).
  Each station block is either a single row (arrival == departure / origin dep /
  terminal arr) or a 着 row + label row + 発 row.
  Pass-through cells contain '|' (express trains skipping the station).
  The bottom row 終着駅 lists destinations.

Output: transit/kansai/raw/shintetsu/parsed.json
"""
import json
import os
import re
import sys
import unicodedata

import pymupdf

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
RAW = os.path.join(ROOT, 'transit', 'kansai', 'raw', 'shintetsu')
PDF_DIR = os.path.join(RAW, 'pdf')
MANIFEST = os.path.join(RAW, 'manifest.json')
OUT = os.path.join(RAW, 'parsed.json')

STATIONS = [
    '新開地', '湊川', '長田', '丸山', '鵯越', '鈴蘭台', '北鈴蘭台', '山の街', '箕谷', '谷上', '花山', '大池',
    '神鉄六甲', '唐櫃台', '有馬口', '有馬温泉', '五社', '岡場', '田尾寺', '二郎', '道場南口', '神鉄道場',
    '横山', '三田本町', '三田', 'フラワータウン', '南ウッディタウン', 'ウッディタウン中央',
    '鈴蘭台西口', '西鈴蘭台', '藍那', '木津', '木幡', '栄', '押部谷', '緑が丘', '広野ゴルフ場前', '志染',
    '恵比須', '三木上の丸', '三木', '大村', '樫山', '市場', '小野', '葉多', '粟生',
]
STATION_SET = set(STATIONS)
LABEL_ALIAS = {'六甲': '神鉄六甲'}


def norm_name(s):
    s = unicodedata.normalize('NFKC', str(s))
    s = re.sub(r'[\s\u3000]+', '', s)
    s = s.replace('⾧', '長')  # CJK compatibility radical
    s = s.replace('髙', '高')
    return s


def norm_type(s):
    s = unicodedata.normalize('NFKC', str(s))
    s = re.sub(r'[\s\u3000]+', '', s)
    return s


TIME_RE = re.compile(r'^(\d{1,2}):(\d{2})$')


def parse_time(t):
    m = TIME_RE.match(t.strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 24 or mi >= 60:
        return None
    return h * 60 + mi


def fmt_time(minutes):
    h = minutes // 60
    m = minutes % 60
    return f'{h}:{m:02d}'


def cluster_rows(spans, tol=3.0):
    """Group spans into row clusters by y0."""
    ordered = sorted(spans, key=lambda s: (s['y0'], s['x0']))
    rows = []
    for s in ordered:
        if rows and abs(s['y0'] - rows[-1]['y']) <= tol:
            rows[-1]['spans'].append(s)
        else:
            rows.append({'y': s['y0'], 'spans': [s]})
    for r in rows:
        r['spans'].sort(key=lambda s: s['x0'])
    return rows


def parse_page(page):
    spans = []
    for b in page.get_text('dict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                t = s['text'].strip()
                if not t:
                    continue
                x0, y0, x1, y1 = s['bbox']
                spans.append({'x0': x0, 'x1': x1, 'y0': y0, 'x0c': (x0 + x1) / 2, 'text': t, 'size': s['size']})
    rows = cluster_rows(spans)
    for r in rows:
        # 着/発 row labels: x<145 in some PDFs, x~155 in the park-city PDF.
        arrdep = [s for s in r['spans'] if s['text'].strip() in ('着', '発') and s['x0'] >= 100 and s['x1'] < 190]
        if len(arrdep) == 1 and len(r['spans']) > 1:
            r['left'] = arrdep[0]['text'].strip()
            r['cells'] = [s for s in r['spans'] if s is not arrdep[0] and s['x0'] >= 140]
            continue
        # left label row text = spans fully left of table columns
        left = ''.join(s['text'] for s in r['spans'] if s['x0'] < 140)
        r['left'] = re.sub(r'[\s\u3000]+', '', left)
        r['cells'] = [s for s in r['spans'] if s['x0'] >= 140]

    # locate table header rows (始発駅)
    headers = [i for i, r in enumerate(rows) if r['left'] == '始発駅']
    tables = []
    for hi, start in enumerate(headers):
        end = headers[hi + 1] if hi + 1 < len(headers) else len(rows)
        tables.append((start, end))
    results = []
    warnings = []
    for (start, end) in tables:
        tbl_rows = rows[start:end]
        # header rows: 始発駅 row then 種別 row
        origin_row = tbl_rows[0]
        type_row = None
        for r in tbl_rows[1:4]:
            if r['left'] == '種別':
                type_row = r
                break
        if type_row is None:
            warnings.append('type row not found')
            continue
        # train columns: prefer 種別 row (one span per column; origin/destination rows can merge repeated text)
        base_spans = type_row['cells'] if len(type_row['cells']) >= 2 else origin_row['cells']
        col_specs = []
        basis = 'type' if base_spans is type_row['cells'] else 'origin'
        for s in base_spans:
            col_specs.append({'center': s['x0c'], 'origin_raw': '', 'type_raw': s['text'] if basis == 'type' else '', 'dest_raw': ''})
        if not col_specs:
            warnings.append('no columns in origin/type row')
            continue
        col_specs.sort(key=lambda c: c['center'])
        centers = [c['center'] for c in col_specs]
        pitch = (centers[-1] - centers[0]) / (len(centers) - 1) if len(centers) > 1 else 60
        tol = pitch * 0.45
        max_span_w = pitch * 1.45

        def col_index_for(xc):
            best = None
            bd = None
            for idx, c in enumerate(centers):
                d = abs(xc - c)
                if bd is None or d < bd:
                    bd = d
                    best = idx
            if bd is not None and bd <= tol:
                return best
            return None

        # assign origin / type texts to columns (skip merged spans covering multiple columns)
        if basis == 'type':
            for s in origin_row['cells']:
                if (s['x1'] - s['x0']) <= max_span_w:
                    ci = col_index_for(s['x0c'])
                    if ci is not None:
                        col_specs[ci]['origin_raw'] += s['text']
        else:
            for s in type_row['cells']:
                if (s['x1'] - s['x0']) <= max_span_w:
                    ci = col_index_for(s['x0c'])
                    if ci is not None:
                        col_specs[ci]['type_raw'] += s['text']
                else:
                    # split repeated type text across columns not attempted; infer later
                    pass
        # find terminal (終着駅) row
        terminal_row = None
        for r in tbl_rows:
            if '終着駅' in r['left']:
                terminal_row = r
                break
        if terminal_row is not None:
            for s in terminal_row['cells']:
                if (s['x1'] - s['x0']) <= max_span_w:
                    ci = col_index_for(s['x0c'])
                    if ci is not None:
                        col_specs[ci]['dest_raw'] += s['text']
        # identify station label rows and 着/発 rows
        station_rows = []
        arr_rows = []
        dep_rows = []
        for ri, r in enumerate(tbl_rows):
            lab = r['left']
            lab = LABEL_ALIAS.get(lab, lab)
            if lab in STATION_SET:
                station_rows.append((ri, r['y'], lab))
            elif lab == '着':
                arr_rows.append((ri, r['y']))
            elif lab == '発':
                dep_rows.append((ri, r['y']))
            elif lab and lab not in ('種別', '始発駅', '終着駅', '車両数') and not lab.startswith('終着'):
                nn = norm_name(lab)
                if nn in STATION_SET and nn != lab:
                    station_rows.append((ri, r['y'], nn))
                else:
                    # header/title/unknown left text
                    pass
        # assign 着/発 rows to nearest station row
        station_by_ri = {ri: {'ri': ri, 'y': y, 'name': name, 'arr_row': None, 'dep_row': None} for ri, y, name in station_rows}

        def nearest_station(y):
            best = None
            bd = None
            for ri, y_s, name in station_rows:
                d = abs(y - y_s)
                if bd is None or d < bd:
                    bd = d
                    best = ri
            return best, bd

        for ri, y in arr_rows:
            # 着 row sits above its station label
            cand, dist = nearest_station(y)
            if cand is not None and dist <= 22 and rows[station_by_ri[cand]['ri'] + 0] is not None:
                st = station_by_ri[cand]
                if st['y'] >= y - 1 and st['dep_row'] is None and st['arr_row'] is None:
                    st['arr_row'] = ri
                else:
                    # maybe station below (label below 着? no) try below
                    pass
            else:
                warnings.append(f'unassigned 着 row at y={y:.1f}')
        for ri, y in dep_rows:
            cand, dist = nearest_station(y)
            if cand is not None and dist <= 22:
                st = station_by_ri[cand]
                if st['y'] <= y + 1 and st['arr_row'] is None and st['dep_row'] is None:
                    st['dep_row'] = ri
                elif st['arr_row'] is not None and st['dep_row'] is None and st['y'] < y:
                    st['dep_row'] = ri
                else:
                    # allow pair when arr assigned above: label between arr/dep
                    if st['dep_row'] is None and st['arr_row'] is not None:
                        st['dep_row'] = ri
                    else:
                        warnings.append(f'unassigned 発 row at y={y:.1f}')
            else:
                warnings.append(f'unassigned 発 row at y={y:.1f}')
        # For 着 rows assigned: ensure the arr row is above station label and dep below
        stations_order = [station_by_ri[ri] for ri, _, _ in station_rows]
        # fix mis-assignment: if arr_row below station or dep_row above, swap/clear
        for st in stations_order:
            if st['arr_row'] is not None and tbl_rows[st['arr_row']]['y'] > st['y']:
                st['arr_row'] = None
            if st['dep_row'] is not None and tbl_rows[st['dep_row']]['y'] < st['y']:
                st['dep_row'] = None
        # build per-train stops
        for ci, spec in enumerate(col_specs):
            stops = []
            for st in stations_order:
                single_val = None
                for s in tbl_rows[st['ri']]['cells']:
                    if col_index_for(s['x0c']) == ci:
                        v = parse_time(s['text'])
                        if v is not None:
                            single_val = v
                arr_val = None
                dep_val = None
                if st['arr_row'] is not None:
                    for s in tbl_rows[st['arr_row']]['cells']:
                        if col_index_for(s['x0c']) == ci:
                            v = parse_time(s['text'])
                            if v is not None:
                                arr_val = v
                if st['dep_row'] is not None:
                    for s in tbl_rows[st['dep_row']]['cells']:
                        if col_index_for(s['x0c']) == ci:
                            v = parse_time(s['text'])
                            if v is not None:
                                dep_val = v
                if arr_val is None and dep_val is None and single_val is None:
                    continue
                if arr_val is None and dep_val is None:
                    arr_val = dep_val = single_val
                elif arr_val is None:
                    arr_val = dep_val
                elif dep_val is None:
                    dep_val = arr_val
                if single_val is not None and (arr_val is None or dep_val is None):
                    pass
                stops.append({'station': st['name'], 'arr': arr_val, 'dep': dep_val})
            if len(stops) < 2:
                continue
            # midnight rollover: if time jumps backwards by > 12h, add 24h to subsequent
            prev = stops[0]['dep']
            for i in range(1, len(stops)):
                st = stops[i]
                for k in ('arr', 'dep'):
                    v = st[k]
                    if v < prev - 12 * 60:
                        v += 24 * 60
                    st[k] = v
                if st['arr'] < prev:
                    warnings.append(f'col{ci} backward arr at {st["station"]}: {st["arr"]} < {prev}')
                if st['dep'] < st['arr']:
                    warnings.append(f'col{ci} dep<arr at {st["station"]}: {st["dep"]}<{st["arr"]}')
                prev = st['dep']
            origin = stops[0]['station']
            dest = stops[-1]['station']
            # header checks
            head_origin = norm_name(spec['origin_raw'])
            head_dest = norm_name(spec['dest_raw'])
            if head_origin and head_origin in STATION_SET and head_origin != origin:
                warnings.append(f'col{ci} origin mismatch header={head_origin} stops={origin}')
            if head_dest and head_dest in STATION_SET and head_dest != dest:
                warnings.append(f'col{ci} dest mismatch header={head_dest} stops={dest}')
            typ = norm_type(spec['type_raw'])
            if not typ:
                warnings.append(f'col{ci} no type')
            results.append({
                'type': typ,
                'origin': origin,
                'destination': dest,
                'header_origin': head_origin,
                'header_destination': head_dest,
                'stops': stops,
            })
    return results, warnings


def main():
    manifest = json.load(open(MANIFEST, encoding='utf-8'))
    files = manifest.get('files', [])
    only = sys.argv[1:]
    parsed = []
    file_reports = []
    for f in files:
        name = f['name']
        if only and name not in only:
            continue
        day = 'weekday' if name.startswith('hei_') else 'holiday'
        rest = name.split('_', 1)[1]
        if rest == 'kou':
            line_group = 'kou'
        else:
            line_group, direction = rest.split('_')
            # direction up/down stored separately
        fp = os.path.join(PDF_DIR, f'{name}.pdf')
        doc = pymupdf.open(fp)
        trains = []
        all_warnings = []
        page_headers = []
        for pi, page in enumerate(doc):
            res, warns = parse_page(page)
            # read title text for kou up/down split
            title_text = page.get_text()[:400]
            titles = re.findall(r'(公園都市線|有馬・三田線|粟生線)[^\n]*', title_text)
            up_present = '上り列車別時刻表' in title_text
            down_present = '下り列車別時刻表' in title_text
            page_headers.append({'page': pi + 1, 'up': up_present, 'down': down_present, 'trains': len(res)})
            if line_group == 'kou':
                # top table (三田→ウッディタウン中央) is 上り; bottom table (ウッディタウン中央→三田) is 下り
                # determine by first stop order
                for tr in res:
                    st_names = [s['station'] for s in tr['stops']]
                    if '三田' in st_names and 'ウッディタウン中央' in st_names and st_names.index('三田') < st_names.index('ウッディタウン中央'):
                        tr['direction'] = 'up'
                    else:
                        tr['direction'] = 'down'
                    tr['day'] = day
                    tr['line_group'] = line_group
                trains.extend(res)
            else:
                for tr in res:
                    tr['direction'] = direction
                    tr['day'] = day
                    tr['line_group'] = line_group
                trains.extend(res)
            for w in warns:
                all_warnings.append(f'p{pi + 1}: {w}')
        for tr in trains:
            tr['file'] = name
        parsed.extend(trains)
        import collections
        tc = collections.Counter(tr['type'] for tr in trains)
        dc = collections.Counter(tr.get('direction') for tr in trains)
        file_reports.append({
            'name': name, 'pages': len(doc), 'trains': len(trains), 'types': dict(tc),
            'directions': dict(dc), 'warnings': len(all_warnings), 'sampleWarnings': all_warnings[:8],
            'pageHeaders': page_headers,
        })
        print(f"[{name}] pages={len(doc)} trains={len(trains)} types={dict(tc)} dirs={dict(dc)} warnings={len(all_warnings)} {all_warnings[:3]}", flush=True)
    json.dump({'files': file_reports, 'trains': parsed}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', OUT, 'trains', len(parsed))


if __name__ == '__main__':
    main()
