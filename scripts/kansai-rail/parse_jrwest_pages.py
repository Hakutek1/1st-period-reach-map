#!/usr/bin/env python3
"""Parse JR West official line-timetable matrix HTML pages into train records."""
import sys, re, json, html, os, collections

def clean(s):
    return html.unescape(re.sub(r'<[^>]+>', ' ', s)).replace('\u3000', ' ').replace('　', ' ')
def celltext(s):
    return re.sub(r'\s+', '', clean(s)).strip()

def parse_page(path):
    t = open(path, encoding='utf-8', errors='ignore').read()
    i = t.find('<tbody id="data-table">')
    j = t.find('</tbody>', i)
    if i < 0 or j < 0:
        return {'error': 'no data-table'}
    body = t[i:j]
    rows = []
    for r in re.findall(r'<tr[^>]*>(.*?)</tr>', body, re.S):
        cells = [celltext(c) for c in re.findall(r'<td[^>]*>(.*?)</td>', r, re.S)]
        rows.append(cells)
    if not rows:
        return {'error': 'no rows'}
    widths = collections.Counter(len(c) for c in rows)
    ncols = max(widths)
    ntrain = ncols - 2
    meta_rows = {}
    for cells in rows:
        if len(cells) >= 2 and cells[0] in ('列車番号', '列車種別', '列車名', '運転日注意', '列車詳細'):
            meta_rows[cells[0]] = cells
    meta_type = meta_rows.get('列車種別', [])
    meta_name = meta_rows.get('列車名', [])
    meta_no = meta_rows.get('列車番号', [])
    meta_notice = meta_rows.get('運転日注意', [])
    trains = []
    unknown = collections.Counter()
    for col in range(2, ncols):
        stops = []
        cur_station = ''
        prev_time = None
        for cells in rows:
            if len(cells) <= col:
                continue
            st = cells[0] if len(cells) > 0 else ''
            kind = cells[1] if len(cells) > 1 else ''
            if not st or not kind:
                if st.endswith('のりば'):
                    continue
                continue
            if st.endswith('のりば'):
                continue
            if kind not in ('着', '発'):
                continue
            cur_station = st
            v = cells[col]
            if v == '' or v in ('レ', '||', '・', '┐'):
                continue
            if v == '＝':
                if stops and stops[-1]['station'] == cur_station:
                    s = stops[-1]
                    tval = s.get('arr') or s.get('dep') or prev_time
                    if not tval:
                        continue
                    v = tval
                else:
                    # 異なる駅で「＝」は前駅で運転終了（別セクションの起点等）
                    break
            elif not re.fullmatch(r'\d{1,2}:\d{2}', v):
                unknown[v] += 1
                continue
            prev_time = v
            if stops and stops[-1]['station'] == cur_station:
                s = stops[-1]
                if kind == '着': s['arr'] = v
                else: s['dep'] = v
            else:
                stops.append({'station': cur_station, 'arr': v if kind == '着' else None, 'dep': v if kind == '発' else None})
        out_stops = []
        prev_min = None
        for s in stops:
            raw = s['dep'] or s['arr']
            if not raw or not re.fullmatch(r'\d{1,2}:\d{2}', raw):
                continue
            hh, mm = map(int, raw.split(':'))
            m = hh * 60 + mm
            if prev_min is not None:
                while m < prev_min:
                    m += 1440
            out_stops.append({'station': s['station'], 'minutes': m, 'rawArr': s['arr'], 'rawDep': s['dep']})
            prev_min = m
        trains.append({
            'col': col, 'no': meta_no[col] if col < len(meta_no) else '',
            'type': meta_type[col] if col < len(meta_type) else '',
            'name': meta_name[col] if col < len(meta_name) else '',
            'notice': meta_notice[col] if col < len(meta_notice) else '',
            'stops': out_stops,
        })
    return {
        'file': os.path.basename(path), 'trainCount': ntrain,
        'unknownValues': dict(unknown),
        'trains': trains,
    }

if __name__ == '__main__':
    out = [parse_page(p) for p in sys.argv[2:]]
    with open(sys.argv[1], 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False)
