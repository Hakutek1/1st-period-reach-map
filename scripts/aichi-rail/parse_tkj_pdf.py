#!/usr/bin/env python3
"""Parse a Johoku Line (JR Tokai Transportation) station timetable PDF into JSON.

Usage: python3 parse_tkj_pdf.py <pdf>...
Output: JSON array of {file, station, directions:[{to, weekday:[minutes], holiday:[minutes]}]}
"""
import json
import re
import sys

import pypdf


def parse_pdf(path):
    reader = pypdf.PdfReader(path)
    text = reader.pages[0].extract_text(extraction_mode='layout') or ''
    lines = text.splitlines()
    station = ''
    for line in lines[:3]:
        m = re.search(r'時刻表（(.+?)駅）', line)
        if m:
            station = m.group(1).strip()
            break

    header_idx = None
    weekday_starts = []
    holiday_starts = []
    for i, line in enumerate(lines[:20]):
        wd = [m.start() for m in re.finditer(r'平[\u3000\s]*日', line)]
        hd = [m.start() for m in re.finditer(r'土曜', line)]
        if wd and hd:
            header_idx = i
            weekday_starts = wd
            holiday_starts = hd
            break
    if header_idx is None:
        raise ValueError(f'{path}: header row not found')

    n_dirs = len(weekday_starts)
    if n_dirs not in (1, 2) or len(holiday_starts) != n_dirs:
        raise ValueError(
            f'{path}: unexpected direction count wd={len(weekday_starts)} hd={len(holiday_starts)}'
        )

    direction_names = []
    for line in lines[:header_idx]:
        matches = [(m.start(), m.group(1)) for m in re.finditer(r'([^\s\u3000]+?)行', line)]
        jp = [(pos, name) for pos, name in matches if re.search(r'[^\x00-\x7f]', name)]
        if len(jp) >= n_dirs:
            direction_names = [name for _, name in jp[:n_dirs]]
            break
    if len(direction_names) != n_dirs:
        raise ValueError(f'{path}: direction names not found (n_dirs={n_dirs})')

    dir_boundary = (holiday_starts[0] + weekday_starts[1]) / 2.0 if n_dirs == 2 else 10**9
    weekday = [[] for _ in range(n_dirs)]
    holiday = [[] for _ in range(n_dirs)]

    for line in lines[header_idx + 1:]:
        if not line.strip():
            continue
        if any(k in line for k in ('城北線は', '連絡先', '改正', '運転です', 'Weekdays')):
            continue
        tokens = [(m.start(), m.group()) for m in re.finditer(r'\d+', line)]
        if not tokens:
            continue
        for di in range(n_dirs):
            if n_dirs == 2:
                in_block = [
                    t for t in tokens
                    if (t[0] < dir_boundary if di == 0 else t[0] >= dir_boundary)
                ]
            else:
                in_block = tokens
            if not in_block:
                continue
            ws = weekday_starts[di]
            hs = holiday_starts[di]
            hour_tokens = [t for t in in_block if t[0] < ws - 1]
            if not hour_tokens:
                continue
            hour_text = hour_tokens[0][1]
            if len(hour_text) > 2:
                continue
            hour = int(hour_text)
            if hour > 23:
                continue
            rest = [t for t in in_block if t is not hour_tokens[0]]
            wd_mins = []
            hd_mins = []
            if n_dirs == 1:
                # Single-direction layout prints a separate holiday hour column at ~hs-4.
                for t in rest:
                    val = int(t[1])
                    if abs(t[0] - (hs - 4)) <= 2 and val == hour:
                        continue  # holiday hour token
                    if t[0] < hs - 4:
                        wd_mins.append(val)
                    elif t[0] > hs - 1:
                        hd_mins.append(val)
            else:
                for t in rest:
                    val = int(t[1])
                    if t[0] < hs - 1:
                        wd_mins.append(val)
                    else:
                        hd_mins.append(val)
            base_h = hour + 24 if hour < 4 else hour
            for m in wd_mins:
                if m < 60:
                    weekday[di].append(base_h * 60 + m)
            for m in hd_mins:
                if m < 60:
                    holiday[di].append(base_h * 60 + m)

    directions = []
    for di in range(n_dirs):
        directions.append({
            'to': direction_names[di],
            'weekday': sorted(set(weekday[di])),
            'holiday': sorted(set(holiday[di])),
        })
    return {'file': path.split('/')[-1], 'station': station, 'directions': directions}


if __name__ == '__main__':
    out = [parse_pdf(p) for p in sys.argv[1:]]
    json.dump(out, sys.stdout, ensure_ascii=False)
