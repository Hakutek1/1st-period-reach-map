#!/usr/bin/env python3
"""JR東海の駅別発車時刻表PDF（公式・静止PDF）をPyMuPDFの座標情報で解析する。"""
import argparse, json, re, sys
import pymupdf

JP_RE = re.compile(r"[一-龯ぁ-ゟ゠-ヿ]")
GARBLE_MAP = {
    "᥉ㅢ": "普通", "ᔟㅦ": "快速", "․\u0cceᔟㅦ": "特別快速",
    "ᵿ᧻": "浜松", "㕒ጟ": "静岡", "⥝ᵤ": "興津", "ដᎹ": "掛川", "ਃፉ": "三島",
}
def decode_text(s):
    return GARBLE_MAP.get(s, s)

def has_jp(s):
    return bool(JP_RE.search(s))

def clean_words(page):
    raw = page.get_text("words")
    kept = []
    kept.sort(key=lambda w: (w[1], w[0]))
    for w in sorted(raw, key=lambda w: (w[1], w[0])):
        text = w[4].strip()
        if not text:
            continue
        x0, y0, x1, y1 = w[0], w[1], w[2], w[3]
        h = y1 - y0
        yc = (y0 + y1) / 2
        dup = False
        for k in kept:
            if k["text"] == text and abs(k["x0"] - x0) < 1.6 and abs(k["yc"] - yc) < 1.6 and abs(k["h"] - h) < 1.2:
                dup = True; break
        if dup:
            continue
        kept.append({"text": text, "x0": x0, "x1": x1, "y0": y0, "y1": y1, "h": h, "yc": yc, "xc": (x0 + x1) / 2})
    return kept

def unique_words(words, pred, x_tol=4.0):
    out = []
    for w in sorted(words, key=lambda w: (w["yc"], w["x0"])):
        if not pred(w): continue
        if any(abs(w["x0"] - o["x0"]) < x_tol and abs(w["yc"] - o["yc"]) < 4 for o in out): continue
        out.append(w)
    return out

def merge_fragments(words):
    chars = []
    for w in words:
        t = w["text"]
        if not t:
            continue
        cw = (w["x1"] - w["x0"]) / len(t)
        for i, ch in enumerate(t):
            if ch.isspace():
                continue
            chars.append((w["x0"] + (i + 0.5) * cw, ch))
    chars.sort(key=lambda x: x[0])
    out = []
    last = None
    for cx, ch in chars:
        if last is not None and abs(cx - last) < 2.2:
            continue
        out.append(ch); last = cx
    return "".join(out)

def parse_pdf(path):
    import os, re as _re
    base = os.path.basename(path)
    vm = _re.search(r"_([A-Za-z])_(w|h|wh|e)_(u|d|ud)\.pdf$", base)
    file_day = None
    if vm:
        tok = vm.group(2)
        file_day = "weekday" if tok == "w" else "holiday" if tok == "h" else "daily"
    doc = pymupdf.open(path)
    if len(doc) < 1:
        return {"pages": 0, "sections": []}
    out_sections = []
    for pi, page in enumerate(doc):
        ws = clean_words(page)
        # direction headers around y 105-140 containing 方面
        dhs = unique_words(ws, lambda w: 102 <= w["yc"] <= 142 and w["x0"] < 455 and "方面" in w["text"], 6.0)
        if not dhs:
            dhs = unique_words(ws, lambda w: 102 <= w["yc"] <= 142 and w["x0"] < 455 and has_jp(w["text"]), 6.0)
        dirs = [{"x": w["x0"], "text": w["text"]} for w in sorted(dhs, key=lambda w: w["x0"])]
        garbled_mode = False
        # day headers around y 145-190
        days = []
        seen_day = []
        for w in sorted(ws, key=lambda w: w["x0"]):
            if not (145 <= w["yc"] <= 190 and w["x0"] < 455): continue
            t = w["text"]
            if "平日" in t: d = "weekday"
            elif "休日" in t or "土曜" in t: d = "holiday"
            elif "毎日" in t: d = "daily"
            else: continue
            if any(abs(w["x0"] - d0["x"]) < 6 for d0 in seen_day): continue
            seen_day.append({"x": w["x0"], "day": d})
        seen_day.sort(key=lambda d: d["x"])
        if (not dirs or not seen_day) and vm and vm.group(2) == "wh" and vm.group(3) in ("u", "d"):
            # 文字化けPDF（B_wh）用の座標フォールバック
            garbled_mode = True
            if not dirs:
                dirs = [{"x": 75.0, "text": "garbled"}]
            if not seen_day:
                seen_day = [{"x": 74.4, "day": "weekday"}, {"x": 278.2, "day": "holiday"}]
        if not dirs:
            continue
        # hours per direction: tall numeric labels whose right edge is near dir.x - 8
        dir_info = []
        for di, d in enumerate(dirs):
            hours = []
            for w in ws:
                if not re.fullmatch(r"\d{1,2}", w["text"]): continue
                if not (17 <= w["h"] <= 27): continue
                if not (d["x"] - 30 <= w["x0"] <= d["x"] - 5 and abs(w["x1"] - (d["x"] - 7.5)) <= 5): continue
                if any(h["text"] == w["text"] and abs(h["yc"] - w["yc"]) < 2.5 for h in hours): continue
                hours.append({"text": w["text"], "yc": w["yc"], "x0": w["x0"], "x1": w["x1"]})
            hours.sort(key=lambda h: h["yc"])
            next_x = dirs[di + 1]["x"] if di + 1 < len(dirs) else 10**6
            dh = [d0 for d0 in seen_day if d["x"] - 8 <= d0["x"] < next_x - 8]
            if not dh:
                dh = [{"x": d["x"], "day": file_day or "daily"}]
            dir_info.append({"x": d["x"], "text": d["text"], "hours": hours, "days": dh})
        # build sections in x order
        sections = []
        for d in dir_info:
            for j, dh in enumerate(d["days"]):
                sections.append({"dir": d, "x": dh["x"], "day": dh["day"]})
        sections.sort(key=lambda s: s["x"])
        def detect_hours(sx):
            hs = []
            for w in ws:
                if not re.fullmatch(r"\d{1,2}", w["text"]): continue
                if not (17 <= w["h"] <= 27): continue
                if not (sx - 30 <= w["x0"] <= sx - 5 and abs(w["x1"] - (sx - 7.5)) <= 5.5): continue
                if any(h["text"] == w["text"] and abs(h["yc"] - w["yc"]) < 2.5 for h in hs): continue
                hs.append({"text": w["text"], "yc": w["yc"], "x0": w["x0"], "x1": w["x1"]})
            hs.sort(key=lambda h: h["yc"])
            return hs
        for sec in sections:
            sec["hours"] = detect_hours(sec["x"]) or sec["dir"]["hours"]
        all_hours = [h for sec in sections for h in sec["hours"]]
        y_min = min((h["yc"] for h in all_hours), default=-1e9) - 20
        y_max = max((h["yc"] for h in all_hours), default=1e9) + 20
        for si, sec in enumerate(sections):
            sx = sec["x"]
            x_max = (sections[si + 1]["x"] - 1) if si + 1 < len(sections) else 455
            hours = sec["hours"]
            if not hours:
                out_sections.append({"page": pi, "startX": sx, "day": sec["day"], "directionText": sec["dir"]["text"], "records": []})
                continue
            # minute tokens within section, grouped into row lines first
            mins = []
            for w in ws:
                if not re.fullmatch(r"\d{1,2}", w["text"]): continue
                if not (9.5 <= w["h"] <= 22.5): continue
                if w["x0"] < sx - 2 or w["x1"] > x_max: continue
                if w["yc"] < y_min or w["yc"] > y_max: continue
                if any(abs(w["x0"] - h["x0"]) < 2.5 and abs(w["yc"] - h["yc"]) < 2.5 for h in all_hours): continue
                v = int(w["text"])
                if v >= 60: continue
                mins.append({"minute": v, "xc": w["xc"], "yc": w["yc"], "x0": w["x0"], "x1": w["x1"]})
            # dedupe near-identical tokens
            mins2 = []
            for m in sorted(mins, key=lambda m: (m["yc"], m["x0"])):
                if any(abs(m["xc"] - o["xc"]) < 2.5 and abs(m["yc"] - o["yc"]) < 2.5 and m["minute"] == o["minute"] for o in mins2): continue
                mins2.append(m)
            # group into row lines by y
            lines = []
            for m in mins2:
                if lines and abs(m["yc"] - lines[-1]["yc"]) <= 3.5:
                    lines[-1]["tokens"].append(m)
                    lines[-1]["yc"] = sum(t["yc"] for t in lines[-1]["tokens"]) / len(lines[-1]["tokens"])
                else:
                    lines.append({"yc": m["yc"], "tokens": [m]})
            records = []
            for li, line in enumerate(lines):
                hh = min(hours, key=lambda h: abs(h["yc"] - line["yc"]))
                row_min = sorted(line["tokens"], key=lambda m: m["x0"])
                lo = (line["yc"] + lines[li-1]["yc"]) / 2 if li > 0 else line["yc"] - 11
                hi = (line["yc"] + lines[li+1]["yc"]) / 2 if li + 1 < len(lines) else line["yc"] + 11
                cand = []
                for w in ws:
                    if not (lo <= w["yc"] <= hi): continue
                    if w["x0"] < sx - 2 or w["x1"] > x_max: continue
                    if re.fullmatch(r"[\d０-９()（）]+", w["text"]): continue
                    if not has_jp(w["text"]) and not garbled_mode: continue
                    if w["text"] in ("※", "◆", "●", "○", "△", "□", "■"): continue
                    cand.append(w)
                by_min = {id(m): {"dest": [], "type": []} for m in row_min}
                for w in cand:
                    m = min(row_min, key=lambda m: abs(w["xc"] - m["xc"]))
                    if abs(w["xc"] - m["xc"]) > 30: continue
                    if w["yc"] < m["yc"] - 0.4: by_min[id(m)]["dest"].append(w)
                    elif w["yc"] > m["yc"] + 0.4: by_min[id(m)]["type"].append(w)
                for m in row_min:
                    dest = decode_text(merge_fragments(by_min[id(m)]["dest"]))
                    typ = decode_text(merge_fragments(by_min[id(m)]["type"]))
                    hour = int(hh["text"])
                    if hour < 5: hour += 24
                    records.append({"hour": hour, "minute": m["minute"], "type": typ, "dest": dest, "x": round(m["x0"], 1)})
            rec2 = []
            for r in sorted(records, key=lambda r: (r["hour"], r["minute"], r["x"])):
                if any(r["hour"] == o["hour"] and r["minute"] == o["minute"] and r["type"] == o["type"] and r["dest"] == o["dest"] for o in rec2): continue
                rec2.append(r)
            out_sections.append({"page": pi, "startX": round(sx, 1), "day": sec["day"], "directionText": sec["dir"]["text"], "records": rec2})
    return {"pages": len(doc), "sections": out_sections}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    res = []
    for f in args.files:
        try:
            r = parse_pdf(f)
            res.append({"file": f, **r})
        except Exception as e:
            res.append({"file": f, "error": str(e)})
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False)

if __name__ == "__main__":
    main()
