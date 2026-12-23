#!/usr/bin/env python3
"""Extract Meitetsu official timetable PDFs into structured JSON tables.

Usage:
  python3 scripts/meitetsu-pdf-extract.py <pdf> [<pdf> ...]  -> JSON on stdout

The PDFs are print-layout tables: a page holds one or two side-by-side tables
(left/right half), each made of "blocks" of 20-ish train columns.  This module
reconstructs the grid from glyph (x, y) coordinates (pypdf content stream) and
returns tables as {title, cols[], rows[{label, kind, cells[]}]} so that the
Node builder can turn them into GTFS.

Requires pypdf (>=7) only.
"""
import sys
import json
import re

from pypdf import PdfReader
from pypdf.generic import ContentStream, TextStringObject, ByteStringObject
from pypdf.generic._font import Font

CLEAN_RE = re.compile(r'[\s\u3000\ufffe\ufeff\u200b]')


def clean(s: str) -> str:
    return CLEAN_RE.sub('', s)


def mul(A, B):
    """Column-vector matrix product A x B (B applied first, then A)."""
    a1, b1, c1, d1, e1, f1 = A
    a2, b2, c2, d2, e2, f2 = B
    return [a1 * a2 + b1 * c2, a1 * b2 + b1 * d2,
            c1 * a2 + d1 * c2, c1 * b2 + d1 * d2,
            a1 * e2 + b1 * f2 + e1, c1 * e2 + d1 * f2 + f1]


def T(tx, ty):
    return [1.0, 0.0, 0.0, 1.0, tx, ty]


def extract_glyphs(page, reader):
    """Return list of (x, y, char, advance_width) for a page."""
    cs = ContentStream(page.get_contents(), reader)
    ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    stack = []
    tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    tlm = tm[:]
    fsize = 1.0
    th = 1.0
    tc = 0.0
    tw = 0.0
    leading = 0.0
    rise = 0.0
    font = None
    out = []
    fonts = {}

    def show(text_operand, ctm_now, tm_now):
        nonlocal tm
        if font is None:
            return
        if isinstance(text_operand, TextStringObject):
            data = text_operand.get_original_bytes()
        elif isinstance(text_operand, ByteStringObject):
            data = bytes(text_operand)
        else:
            data = str(text_operand).encode('latin-1', 'replace')
        codes = font.decode(data)
        chars = font.get_unicode_characters(codes)
        cw = font.character_widths
        dw = cw.get('default', 1000.0)
        for code, ch in zip(codes, chars):
            M = mul(ctm_now, tm_now)
            if ch is None:
                ch = ''
            x, y = M[4], M[5]
            w = cw.get(code, dw)
            adv = (w * fsize + tc * 1000.0 + (tw * 1000.0 if code == ' ' else 0.0)) * th / 1000.0
            gw = adv * abs(M[0])
            if ch not in ('', ' ', '\u3000', '\u3000', '\n'):
                out.append((round(x, 2), round(y, 2), ch, round(gw, 2), round(fsize * abs(M[0]), 2)))
            tm_now = mul(tm_now, T(adv, 0.0))
            tm = tm_now
        return tm_now

    for operands, op in cs.operations:
        if op == b'q':
            stack.append((ctm[:], fsize, th, tc, tw, font, leading, rise))
        elif op == b'Q':
            if stack:
                ctm, fsize, th, tc, tw, font, leading, rise = stack.pop()
        elif op == b'cm':
            ctm = mul(ctm, [float(v) for v in operands])
        elif op == b'BT':
            tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
            tlm = tm[:]
        elif op == b'Tm':
            tm = [float(v) for v in operands]
            tlm = tm[:]
        elif op == b'Td':
            tlm = mul(tlm, T(float(operands[0]), float(operands[1])))
            tm = tlm[:]
        elif op == b'TD':
            leading = -float(operands[1])
            tlm = mul(tlm, T(float(operands[0]), float(operands[1])))
            tm = tlm[:]
        elif op == b'T*':
            tlm = mul(tlm, T(0.0, -leading))
            tm = tlm[:]
        elif op == b'TL':
            leading = float(operands[0])
        elif op == b'Tf':
            fname = operands[0]
            fsize = float(operands[1])
            font = fonts.get(fname)
            if font is None:
                res = page['/Resources'].get('/Font', {}) if hasattr(page['/Resources'], 'get') else {}
                fd = res.get(fname) if hasattr(res, 'get') else None
                if fd is not None:
                    try:
                        font = Font(fd.get_object())
                    except Exception:
                        try:
                            font = Font.from_font_resource(fd.get_object())
                        except Exception:
                            font = None
                fonts[fname] = font
        elif op == b'Tc':
            tc = float(operands[0])
        elif op == b'Tw':
            tw = float(operands[0])
        elif op == b'Tz':
            th = float(operands[0]) / 100.0
        elif op == b'Ts':
            rise = float(operands[0])
        elif op == b'Tj':
            show(operands[0], ctm[:], tm)
        elif op == b'TJ':
            for item in operands[0]:
                if isinstance(item, (int, float)):
                    tm = mul(tm, T(-float(item) * fsize * th / 1000.0, 0.0))
                else:
                    tm = show(item, ctm[:], tm)
        elif op == b"'":
            tlm = mul(tlm, T(0.0, -leading))
            tm = tlm[:]
            show(operands[0], ctm[:], tm)
        elif op == b'"':
            tw = float(operands[0]); tc = float(operands[1])
            tlm = mul(tlm, T(0.0, -leading))
            tm = tlm[:]
            show(operands[2], ctm[:], tm)
    return out


def dedupe(glyphs):
    """Drop exact duplicate glyphs (duplicated text draw in some PDFs)."""
    seen = set()
    out = []
    for g in glyphs:
        k = (round(g[0] * 2), round(g[1] * 2), g[2])
        if k in seen:
            continue
        seen.add(k)
        out.append(g)
    return out


def cluster_rows(glyphs, tol=1.8):
    """Group glyphs into text rows (by y), sorted top to bottom."""
    gl = sorted(glyphs, key=lambda g: -g[1])
    rows = []
    cur = []
    for g in gl:
        if cur and abs(cur[-1][1] - g[1]) > tol:
            rows.append((sum(x[1] for x in cur) / len(cur), sorted(cur, key=lambda z: z[0])))
            cur = []
        cur.append(g)
    if cur:
        rows.append((sum(x[1] for x in cur) / len(cur), sorted(cur, key=lambda z: z[0])))
    return rows


def split_halves(glyphs):
    """Split a page into side-by-side table halves (biggest horizontal gap)."""
    xs = sorted(set(round(g[0]) for g in glyphs))
    best = None
    for a, b in zip(xs, xs[1:]):
        if 200 < a and b < 800 and (b - a) > 25:
            if best is None or (b - a) > (best[1] - best[0]):
                best = (a, b)
    if best is None:
        return [glyphs]
    mid = (best[0] + best[1]) / 2
    left = [g for g in glyphs if g[0] < mid]
    right = [g for g in glyphs if g[0] >= mid]
    return [h for h in (left, right) if h]


def row_text(glyphs):
    return clean(''.join(g[2] for g in glyphs))


def find_header_row(rows):
    """Index of the 列車番号 row (chars may be interleaved with vertical labels)."""
    for i, (y, gl) in enumerate(rows):
        t = row_text(gl)
        if all(c in t for c in ('列', '車', '番', '号')) and sum(c.isdigit() for c in t) >= 4:
            return i
    return None


def parse_half(glyphs, page_no, half_no):
    rows = cluster_rows(glyphs)
    # title: topmost row containing an arrow
    title = ''
    for y, gl in rows[:3]:
        t = clean(''.join(g[2] for g in gl))
        if '→' in t:
            title = t
            break
    hi = find_header_row(rows)
    if hi is None:
        return [], title
    blocks = []
    # any row carrying the 列車番号 label closes the current block
    boundaries = [i for i, (y, gl) in enumerate(rows)
                  if all(c in row_text(gl) for c in ('列', '車', '番', '号'))]
    for n, h in enumerate(boundaries):
        y_end = rows[boundaries[n + 1]][0] if n + 1 < len(boundaries) else -1e9
        block_rows = [rows[k] for k in range(h, len(rows))
                      if rows[k][0] <= rows[h][0] + 1.0 and rows[k][0] > y_end]
        tbl = parse_block(block_rows)
        if tbl is None or not tbl['cols'] or not any(any(c for c in r['cells']) for r in tbl['rows']):
            continue
        for ci, col in enumerate(tbl['cols']):
            if str(col).startswith('AUTO:'):
                tbl['cols'][ci] = f"AUTO:{page_no}:{half_no}:{n}:{ci}"
        tbl['page'] = page_no
        tbl['half'] = half_no
        tbl['title'] = title
        blocks.append(tbl)
    return blocks, title


def parse_block(rows):
    if not rows:
        return None
    hy, hgl = rows[0]
    small = [g for g in hgl if g[4] <= 8.0]
    # locate the 列車番号 label run in the header row (x order, allows interleaved big labels)
    seq = None
    for i, g in enumerate(small):
        if g[2] != '列':
            continue
        want = '列車番号'
        got = []
        j = i
        while j < len(small) and len(got) < 4:
            if small[j][2] == want[len(got)]:
                got.append(small[j])
            j += 1
        if len(got) == 4:
            seq = got
            break
    if seq is None:
        for i, g in enumerate(small):
            if g[2] == '号':
                seq = [g, g, g, g]
                break
    if seq is None:
        return None
    x_start = seq[0][0]
    x_end = seq[-1][0] + seq[-1][3]
    digits_left = sum(1 for g in small if g[2].isdigit() and g[0] < x_start)
    digits_right = sum(1 for g in small if g[2].isdigit() and g[0] > x_end)
    orient = 'L' if digits_right >= digits_left else 'R'
    if orient == 'L':
        cutoff = x_end + 4.0
        is_data = lambda g: g[0] >= cutoff
        is_label = lambda g: g[0] < cutoff - 2
    else:
        cutoff = x_start - 4.0
        is_data = lambda g: g[0] <= cutoff
        is_label = lambda g: g[0] > cutoff + 2
    hdr = [g for g in hgl if is_data(g)]
    # cluster header glyphs into cells (train numbers)
    cells = []
    cur = []
    for g in sorted(hdr, key=lambda z: z[0]):
        if cur and g[0] - cur[-1][0] > 6.0:
            cells.append(cur)
            cur = []
        cur.append(g)
    if cur:
        cells.append(cur)
    if not cells:
        return None
    cols = [''.join(g[2] for g in c) for c in cells]
    centers = []
    for c in cells:
        x0 = c[0][0]
        x1 = c[-1][0] + c[-1][3]
        centers.append((x0 + x1) / 2.0)

    # Continuation tables (short summary blocks, e.g. 知多新線 富貴→内海) can
    # have several time columns even when their train-number header is missing
    # or partially printed. Recover columns from the x positions of digit runs.
    if len(rows) <= 12:
        run_centers = []
        for (y, gl) in rows[1:]:
            cur = []
            for g in sorted((g for g in gl if is_data(g) and g[2].isdigit()), key=lambda z: z[0]):
                if cur and g[0] - (cur[-1][0] + cur[-1][3]) > 2.0:
                    if len(cur) >= 3:
                        run_centers.append((cur[0][0] + cur[-1][0] + cur[-1][3]) / 2.0)
                    cur = []
                cur.append(g)
            if len(cur) >= 3:
                run_centers.append((cur[0][0] + cur[-1][0] + cur[-1][3]) / 2.0)
        run_centers.sort()
        data_clusters = []
        for x in run_centers:
            if data_clusters and x - data_clusters[-1][-1] <= 6.0:
                data_clusters[-1].append(x)
            else:
                data_clusters.append([x])
        data_centers = [sum(c) / len(c) for c in data_clusters if len(c) >= 2]
        if len(data_centers) > len(centers):
            used_header = set()
            new_cols = []
            for ci, dc in enumerate(data_centers):
                train = ''
                if centers:
                    best = min(range(len(centers)), key=lambda i: abs(centers[i] - dc))
                    if abs(centers[best] - dc) <= 8.0 and best not in used_header:
                        cand = cols[best].strip()
                        if re.fullmatch(r'[0-9]{2,4}[A-Za-z]?', cand):
                            train = cand
                            used_header.add(best)
                if not train:
                    train = f'AUTO:{ci}'
                new_cols.append(train)
            cols = new_cols
            centers = data_centers

    # label anchors: row clusters of label glyphs
    below = [g for (y, gl) in rows[1:] for g in gl if is_label(g)]
    # ignore large-font decorative labels (（平日 / 下り ...)
    below = [g for g in below if g[4] <= 8.0]
    anchors = cluster_rows(below, tol=1.8) if below else []
    if not anchors:
        return None
    buckets = [dict() for _ in anchors]  # anchor idx -> column idx -> glyphs
    out_rows = []
    for (y, gl) in rows[1:]:
        for g in gl:
            if not is_data(g):
                continue
            best = min(range(len(anchors)), key=lambda i: abs(anchors[i][0] - y))
            if abs(anchors[best][0] - y) > 6.0:
                continue
            col = min(range(len(centers)), key=lambda i: abs(centers[i] - (g[0] + g[3] / 2)))
            buckets[best].setdefault(col, []).append(g)
    for i, (ay, agl) in enumerate(anchors):
        label = row_text(agl)
        # drop pure vertical/large-font annotations (e.g. （平日 / 下り)
        cells_out = []
        for ci in range(len(cols)):
            gs = buckets[i].get(ci, [])
            gs = sorted(gs, key=lambda z: (-z[1], z[0]))
            cells_out.append(clean(''.join(g[2] for g in gs)))
        out_rows.append({'label': label, 'cells': cells_out, 'y': round(ay, 1)})
    return {'cols': cols, 'centers': [round(c, 1) for c in centers], 'orient': orient, 'rows': out_rows}


def classify(label):
    l = clean(label)
    if l in ('種別',):
        return ('type', '')
    if l == '行先':
        return ('dest', '')
    if l in ('記事', '記事欄'):
        return ('note', '')
    if l == '前のページ':
        return ('prevpage', '')
    if l == '次のページ':
        return ('nextpage', '')
    if l == '始発':
        return ('origin', '')
    if l == '終着':
        return ('terminal', '')
    if l and l[-1] in ('発', '着', '〃'):
        return ('station', l[-1])
    return ('other', '')


def clip_to_box(glyphs, page):
    """Drop glyphs drawn outside the visible page box (2-up spreads draw the
    neighbouring printed page outside the MediaBox)."""
    box = page.cropbox if page.get('/CropBox') is not None else page.mediabox
    x0, y0, x1, y1 = (float(v) for v in box)
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    eps = 1.5
    return [g for g in glyphs if x0 - eps <= g[0] <= x1 + eps and y0 - eps <= g[1] <= y1 + eps]


def parse_pdf(path):
    r = PdfReader(path)
    pages = []
    for i, p in enumerate(r.pages):
        glyphs = clip_to_box(dedupe(extract_glyphs(p, r)), p)
        tables = []
        for hi, half in enumerate(split_halves(glyphs)):
            blocks, title = parse_half(half, i, hi)
            for b in blocks:
                for row in b['rows']:
                    row['kind'], row['marker'] = classify(row['label'])
                tables.append(b)
        pages.append({'page': i, 'tables': tables})
    return {'file': path.split('/')[-1], 'pages': pages}


if __name__ == '__main__':
    docs = [parse_pdf(p) for p in sys.argv[1:]]
    json.dump(docs, sys.stdout, ensure_ascii=False)
