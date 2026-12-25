#!/usr/bin/env python3
"""Parse Hanshin official station timetable PDFs (ordinary trains only)."""
import sys, json, re, os
import pymupdf

BLACK = 0x231f20

def parse_legend(page):
    spans = []
    d = page.get_text('dict')
    for b in d['blocks']:
        for l in b.get('lines', []):
            for s in l.get('spans', []):
                if 4.5 <= s['size'] <= 5.5 and s['bbox'][0] > 150 and s['color'] == BLACK:
                    spans.append((s['bbox'][1], s['bbox'][0], s['text']))
    spans.sort()
    txt = ''.join(x[2] for x in spans).replace('\u3000', ' ').replace('　', ' ')
    out = {'default': '', 'codes': {}}
    tail = txt.split('【行先】', 1)[1] if '【行先】' in txt else (txt if 'ゆき' in txt and len(txt) < 500 and '【行先】' in txt else '')
    if '【行先】' in txt:
        tail = txt.split('【行先】', 1)[1]
    for m in re.finditer(r'([^\s＝=]+)\s*[＝=]\s*([^＝=]*?)ゆき', tail):
        k = m.group(1).strip()
        if not k or k in ('【行先】', '行先'):
            continue
        val = re.sub(r'\s+', '', m.group(2))
        val = re.sub(r'^(阪神|阪急)', '', val)
        if k in ('無印', '無'):
            out['default'] = val
        else:
            out['codes'][k] = val
    if not out['default'] and not out['codes']:
        # 武庫川線などの狭幅PDF: タイトル内の「…ゆき」を行先にする
        page_txt = page.get_text('text')
        m = re.search(r'([^\s（）()]+?)ゆき', page_txt)
        if m:
            out['default'] = m.group(1).strip()
    return out, txt[:400]

def parse_pdf(path):
    doc = pymupdf.open(path)
    page = doc[0]
    legend, ltxt = parse_legend(page)
    hours = []
    d = page.get_text('rawdict')
    for b in d['blocks']:
        for l in b.get('lines', []):
            for s in l.get('spans', []):
                if s['color'] != BLACK:
                    continue
                sz = s['size']
                x0, y0, x1, y1 = s['bbox']
                if 6.3 <= sz <= 7.8 and x1 < 15:
                    t = ''.join(c['c'] for c in s['chars']).strip()
                    if re.fullmatch(r'\d{1,2}', t):
                        hours.append({'hour': int(t), 'yc': (y0+y1)/2})
    # dedupe hours
    hours.sort(key=lambda h: h['yc'])
    h2 = []
    for h in hours:
        if not h2 or abs(h['yc'] - h2[-1]['yc']) > 1.5 or h['hour'] != h2[-1]['hour']:
            h2.append(h)
    hours = h2

    minute_tokens = []
    dest_tokens = []
    for b in d['blocks']:
        for l in b.get('lines', []):
            for s in l.get('spans', []):
                if s['color'] != BLACK:
                    continue
                sz = s['size']
                x0, y0, x1, y1 = s['bbox']
                if y0 < 14 or x0 > 175:
                    continue
                if 5.5 <= sz <= 7.2 and x0 >= 13.5:
                    # split digit runs; ignore symbol glyphs (non-digits)
                    cur = []
                    chars = s['chars']
                    def flush():
                        if cur:
                            t = ''.join(c['c'] for c in cur)
                            if re.fullmatch(r'\d{1,2}', t):
                                cx0 = min(c['bbox'][0] for c in cur)
                                cx1 = max(c['bbox'][2] for c in cur)
                                cy0 = min(c['bbox'][1] for c in cur)
                                cy1 = max(c['bbox'][3] for c in cur)
                                minute_tokens.append({'minute': int(t), 'x0': cx0, 'x1': cx1, 'y0': cy0, 'y1': cy1, 'yc': (cy0+cy1)/2, 'xc': (cx0+cx1)/2, 'size': sz})
                            cur.clear()
                    for c in chars:
                        if c['c'].isdigit():
                            if cur:
                                prev = cur[-1]
                                gap = c['bbox'][0] - prev['bbox'][2]
                                if gap > 1.0:
                                    flush()
                            cur.append(c)
                        else:
                            flush()
                    flush()
                elif 2.7 <= sz <= 4.2 and y0 > 15:
                    txt = ''.join(c['c'] for c in s['chars']).strip()
                    if txt:
                        dest_tokens.append({'text': txt, 'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 'xc': (x0+x1)/2, 'yc': (y0+y1)/2})
    # dedupe minute tokens
    mt = []
    for m in sorted(minute_tokens, key=lambda m: (m['yc'], m['x0'])):
        if any(abs(m['xc']-o['xc']) < 1.5 and abs(m['yc']-o['yc']) < 1.5 and m['minute'] == o['minute'] for o in mt):
            continue
        mt.append(m)
    minute_tokens = mt
    records = []
    if not hours:
        return {'legend': legend, 'legendText': ltxt, 'records': [], 'hours': []}
    for m in minute_tokens:
        hh = min(hours, key=lambda h: abs(h['yc'] - m['yc']))
        if abs(hh['yc'] - m['yc']) > 5:
            continue
        # find dest code under token
        cands = [t for t in dest_tokens if abs(t['xc'] - m['xc']) <= 4.8 and -1 <= (t['yc'] - m['yc']) <= 9]
        cands.sort(key=lambda t: abs(t['xc']-m['xc'])+abs(t['yc']-m['yc']))
        raw = cands[0]['text'] if cands else ''
        code = re.sub(r'[★●◆◎◇○□■\s]', '', raw)
        dest = legend['codes'].get(code) if code else legend.get('default', '')
        if not dest:
            dest = legend.get('default', '')
        hour = hh['hour']
        if hour < 4:
            hour += 24
        records.append({'hour': hour, 'minute': m['minute'], 'dest': dest, 'code': code, 'rawCode': raw})
    # dedupe
    rec2 = []
    for r in sorted(records, key=lambda r: (r['hour'], r['minute'], r['dest'])):
        if any(r['hour']==o['hour'] and r['minute']==o['minute'] and r['dest']==o['dest'] for o in rec2):
            continue
        rec2.append(r)
    return {'legend': legend, 'legendText': ltxt, 'hours': [h['hour'] for h in hours], 'records': rec2}

if __name__ == '__main__':
    out = []
    for p in sys.argv[2:]:
        try:
            r = parse_pdf(p)
            r['file'] = os.path.basename(p)
            out.append(r)
        except Exception as e:
            out.append({'file': os.path.basename(p), 'error': str(e)})
    with open(sys.argv[1], 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False)
