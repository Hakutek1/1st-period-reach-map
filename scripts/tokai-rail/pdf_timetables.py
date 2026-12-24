#!/usr/bin/env python3
"""公式PDFの全駅時刻表（養老鉄道・長良川鉄道）をPyMuPDFの座標情報で解析しJSONを出力する。"""
import argparse, json, re, sys
import fitz

def iter_lines(page, ytol=2.5):
    words = []
    seen = set()
    for w in page.get_text("words"):
        x0, y0, x1, y1, text = w[0], w[1], w[2], w[3], w[4]
        key = (round((y0 + y1) / 2, 1), round(x0, 1), text)
        if key in seen:
            continue
        seen.add(key)
        words.append({"x0": x0, "x1": x1, "y": (y0 + y1) / 2, "text": text})
    words.sort(key=lambda w: (w["y"], w["x0"]))
    lines = []
    for w in words:
        placed = False
        for line in lines:
            if abs(line["y"] - w["y"]) <= ytol:
                line["words"].append(w)
                line["y"] = sum(x["y"] for x in line["words"]) / len(line["words"])
                placed = True
                break
        if not placed:
            lines.append({"y": w["y"], "words": [w]})
    for line in lines:
        line["words"].sort(key=lambda w: w["x0"])
    lines.sort(key=lambda l: l["y"])
    return lines

def expand_words(words):
    out = []
    for w in words:
        t = w["text"]
        if len(t) > 1 and t[-1] in ("発", "着", "〃"):
            base = t[:-1]
            out.append({**w, "text": base})
            out.append({**w, "text": t[-1], "x0": max(w["x0"], w["x1"] - 8.0), "x1": w["x1"]})
        else:
            out.append(w)
    out.sort(key=lambda x: x["x0"])
    return out

def is_jp_text(s):
    return bool(re.search(r"[一-龯ぁ-ゟ゠-ヿ]", s))

def parse_hm_24(s):
    m = re.match(r"^(\d{1,2}):(\d{2})$", s)
    if not m: return None
    h, mi = int(m.group(1)), int(m.group(2))
    if mi >= 60: return None
    return h * 60 + mi

def parse_hmm(s):
    if not re.fullmatch(r"\d{3,4}", s): return None
    if len(s) == 3: h, mi = int(s[0]), int(s[1:])
    else: h, mi = int(s[:2]), int(s[2:])
    if mi >= 60 or h > 29: return None
    return h * 60 + mi

def nearest_col(xc, centers, max_dist=9.0):
    best, bd = None, 1e9
    for i, c in enumerate(centers):
        d = abs(xc - c)
        if d < bd: best, bd = i, d
    return best if bd <= max_dist else None

def make_trips(rows, centers, time_parser):
    cols = [[] for _ in centers]
    for row in rows:
        used = set()
        for w in row["words"]:
            t = w["text"]
            if w["x0"] < row.get("time_x_min", 0): continue
            v = time_parser(t)
            if v is None: continue
            xc = (w["x0"] + w["x1"]) / 2
            ci = nearest_col(xc, centers, 10.0)
            if ci is None or ci in used: continue
            used.add(ci)
            cols[ci].append((row["station"], row["kind"], v))
    trips = []
    for stops in cols:
        if len(stops) < 2: continue
        # 着/発 が同じ駅で分かれる場合は 発 を優先し、終点の着を残す
        merged = []
        for st, kind, v in stops:
            if merged and merged[-1]["station"] == st:
                if kind == "dep":
                    merged[-1]["minutes"] = v
                continue
            merged.append({"station": st, "kind": kind, "minutes": v})
        if len(merged) < 2: continue
        times = [m["minutes"] for m in merged]
        if any(times[i] > times[i+1] for i in range(len(times)-1)): continue
        if len(set(times)) < 2: continue
        trips.append({"stops": [{"station": m["station"], "minutes": m["minutes"]} for m in merged]})
    return trips

def parse_yoro(doc):
    blocks = []
    for pi, page in enumerate(doc):
        lines = iter_lines(page)
        header_idx = [i for i, l in enumerate(lines) if any(w["text"] == "列車番号" for w in l["words"])]
        for hi, idx in enumerate(header_idx):
            next_idx = header_idx[hi+1] if hi+1 < len(header_idx) else len(lines)
            hl = lines[idx]
            nums = [w for w in hl["words"] if re.fullmatch(r"\d{2,4}", w["text"]) and w["x0"] > 100]
            if len(nums) < 2: continue
            centers = [(w["x0"] + w["x1"]) / 2 for w in nums]
            rows = []
            current_station = None
            for l in lines[idx+1:next_idx]:
                words = l["words"]
                label = None
                label_idx = None
                for wi, w in enumerate(words):
                    if w["text"] in ("発", "着"):
                        label = w["text"]; label_idx = wi; break
                if not label:
                    jp = [w["text"] for w in words if is_jp_text(w["text"])]
                    has_time = any(re.match(r"^\d{1,2}:\d{2}$", w["text"]) for w in words)
                    if jp and not has_time:
                        current_station = "".join(jp).replace("　", "").replace(" ", "").replace("ヶ", "ケ")
                    continue
                label_x = words[label_idx]["x0"]
                jp = [w["text"] for w in words[:label_idx] if is_jp_text(w["text"])]
                if jp:
                    current_station = "".join(jp).replace("　", "").replace(" ", "").replace("ヶ", "ケ")
                if not current_station: continue
                rows.append({"station": current_station, "kind": "dep" if label == "発" else "arr", "words": words, "time_x_min": label_x + 10})
            trips = make_trips(rows, centers, parse_hm_24)
            blocks.append({"page": pi, "block": hi, "stations": [r["station"] for r in rows], "trips": trips})
    return blocks

def parse_nagaragawa(doc):
    blocks = []
    for pi, page in enumerate(doc):
        lines = iter_lines(page)
        headers = []
        for i, l in enumerate(lines):
            if any(w["text"] == "列車番号" for w in l["words"]):
                direction = None
                for l2 in reversed(lines[:i]):
                    txt = "".join(w["text"] for w in l2["words"])
                    if "（下り）" in txt: direction = "down"; break
                    if "（上り）" in txt: direction = "up"; break
                headers.append((i, direction))
        for hi, (idx, direction) in enumerate(headers):
            next_idx = headers[hi+1][0] if hi+1 < len(headers) else len(lines)
            hl = lines[idx]
            nums = [w for w in hl["words"] if re.fullmatch(r"\d{2,4}", w["text"]) and w["x0"] > 120]
            if len(nums) < 2: continue
            centers = [(w["x0"] + w["x1"]) / 2 for w in nums]
            rows = []
            current_station = None
            pending_arr = None
            def station_name(ws):
                return "".join(w["text"] for w in ws).replace("　", "").replace(" ", "").replace("ヶ", "ケ")
            for l in lines[idx+1:next_idx]:
                words = expand_words(l["words"])
                label = None; label_idx = None
                for wi, w in enumerate(words):
                    if w["text"] in ("発", "着", "〃"):
                        label = w["text"]; label_idx = wi; break
                jp_words = [w for w in words[:label_idx] if is_jp_text(w["text"]) and w["x0"] < 200] if label else [w for w in words if is_jp_text(w["text"]) and w["x0"] < 200]
                if jp_words:
                    current_station = station_name(jp_words)
                    if pending_arr is not None:
                        rows.append({**pending_arr, "station": current_station})
                        pending_arr = None
                if not label:
                    continue
                if not current_station: continue
                if label == "着":
                    row = {"station": current_station, "kind": "arr", "words": words, "time_x_min": words[label_idx]["x1"] + 4}
                    if jp_words:
                        rows.append(row)
                    else:
                        pending_arr = row
                    continue
                rows.append({"station": current_station, "kind": "dep", "words": words, "time_x_min": words[label_idx]["x1"] + 4})
            if pending_arr is not None:
                rows.append(pending_arr)
            trips = make_trips(rows, centers, parse_hmm)
            blocks.append({"page": pi, "direction": direction, "stations": [r["station"] for r in rows], "trips": trips})
    return blocks

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kind", choices=["yoro", "nagaragawa"], required=True)
    ap.add_argument("pdf", nargs="+")
    args = ap.parse_args()
    out = []
    for path in args.pdf:
        doc = fitz.open(path)
        if args.kind == "yoro": out.append({"file": path, "blocks": parse_yoro(doc)})
        else: out.append({"file": path, "pages": [{"page": i, "blocks": parse_nagaragawa(doc[i:i+1])} for i in range(len(doc))]})
    json.dump(out, sys.stdout, ensure_ascii=False)

if __name__ == "__main__":
    main()
