#!/usr/bin/env python3
"""Turn a Strava bulk export (the .zip, or the unzipped folder) into the heatmap data file
used by the "Personal Heatmap for onX" extension.

    tools/.venv/bin/python tools/build_heatmap.py ~/Downloads/export_XXXX.zip

Reads activities.csv plus every GPX / FIT / TCX activity file, drops bad points, splits
tracks at GPS jumps, simplifies them, and writes heatmap-extension/data/heatmap.geojson.
Nothing leaves this computer.
"""
import argparse
import collections
import csv
import glob
import gzip
import io
import json
import math
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

try:
    import fitdecode
except ImportError:  # FIT files are skipped with a warning
    fitdecode = None

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.join(HERE, "..", "heatmap-extension", "data", "heatmap.geojson")
SEMI = 180.0 / 2**31


class Source:
    """A Strava export, either zipped or unzipped."""

    def __init__(self, path):
        self.zip = zipfile.ZipFile(path) if os.path.isfile(path) else None
        self.dir = None if self.zip else path
        self.names = set(self.zip.namelist()) if self.zip else None

    def read(self, name):
        if self.zip:
            return self.zip.read(name) if name in self.names else None
        p = os.path.join(self.dir, name)
        if not os.path.isfile(p):
            return None
        with open(p, "rb") as f:
            return f.read()


def ok(lat, lon):
    return (
        lat is not None
        and lon is not None
        and -90 <= lat <= 90
        and -180 <= lon <= 180
        and not (abs(lat) < 1e-6 and abs(lon) < 1e-6)
    )


def parse_gpx(data):
    segs, cur = [], []
    for ev, el in ET.iterparse(io.BytesIO(data), events=("start", "end")):
        tag = el.tag.rsplit("}", 1)[-1]
        if ev == "start":
            if tag in ("trkseg", "rte"):
                cur = []
                segs.append(cur)
            continue
        if tag in ("trkpt", "rtept"):
            try:
                lat, lon = float(el.get("lat")), float(el.get("lon"))
            except (TypeError, ValueError):
                lat = lon = None
            if ok(lat, lon):
                if not segs:
                    segs.append(cur)
                cur.append((lon, lat))
            el.clear()
    return segs


def parse_tcx(data):
    data = data.lstrip()  # Strava's TCX files often start with stray whitespace
    segs, cur = [], []
    lat = lon = None
    for ev, el in ET.iterparse(io.BytesIO(data), events=("start", "end")):
        tag = el.tag.rsplit("}", 1)[-1]
        if ev == "start":
            if tag == "Track":
                cur = []
                segs.append(cur)
            continue
        if tag == "LatitudeDegrees":
            lat = float(el.text)
        elif tag == "LongitudeDegrees":
            lon = float(el.text)
        elif tag == "Trackpoint":
            if ok(lat, lon):
                if not segs:
                    segs.append(cur)
                cur.append((lon, lat))
            lat = lon = None
            el.clear()
    return segs


def parse_fit(data):
    if fitdecode is None:
        raise RuntimeError("fitdecode not installed")
    pts = []
    try:
        with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.DISABLED) as fit:
            for frame in fit:
                if frame.frame_type != fitdecode.FIT_FRAME_DATA or frame.name != "record":
                    continue
                lat = frame.get_value("position_lat", fallback=None)
                lon = frame.get_value("position_long", fallback=None)
                if lat is None or lon is None:
                    continue
                lat, lon = lat * SEMI, lon * SEMI
                if ok(lat, lon):
                    pts.append((lon, lat))
    except Exception:
        if not pts:  # a truncated file still gives usable points
            raise
    return [pts]


def metres(a, b):
    kx = 111320.0 * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540.0)


def split_gaps(seg, gap_m):
    out, cur = [], []
    for p in seg:
        if cur and metres(cur[-1], p) > gap_m:
            out.append(cur)
            cur = []
        cur.append(p)
    out.append(cur)
    return out


def simplify(pts, tol_m):
    """Douglas-Peucker, iterative, in local metres."""
    n = len(pts)
    if n < 3:
        return pts
    kx = 111320.0 * math.cos(math.radians(pts[0][1]))
    xy = [(p[0] * kx, p[1] * 110540.0) for p in pts]
    keep = bytearray(n)
    keep[0] = keep[-1] = 1
    stack = [(0, n - 1)]
    tol2 = tol_m * tol_m
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = xy[a]
        dx, dy = xy[b][0] - ax, xy[b][1] - ay
        L = dx * dx + dy * dy
        md, mi = -1.0, -1
        for i in range(a + 1, b):
            px, py = xy[i][0] - ax, xy[i][1] - ay
            if L:
                t = (px * dx + py * dy) / L
                t = 0.0 if t < 0 else 1.0 if t > 1 else t
                px -= t * dx
                py -= t * dy
            d = px * px + py * py
            if d > md:
                md, mi = d, i
        if md > tol2:
            keep[mi] = 1
            stack.append((a, mi))
            stack.append((mi, b))
    return [p for p, k in zip(pts, keep) if k]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export", help="Strava export .zip or unzipped folder")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--tolerance", type=float, default=3.0, help="simplification tolerance in metres")
    ap.add_argument("--gap", type=float, default=400.0, help="split a track where points jump more than this many metres")
    a = ap.parse_args()

    src = Source(os.path.expanduser(a.export))
    raw = src.read("activities.csv")
    if raw is None:
        sys.exit("activities.csv not found in " + a.export)
    rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
    head = rows[0]
    col = {name: head.index(name) for name in ("Activity ID", "Activity Date", "Activity Name", "Activity Type", "Filename")}

    feats, problems = [], []
    by_sport = collections.Counter()
    pts_in = pts_out = no_file = no_gps = 0
    for n, row in enumerate(rows[1:], 1):
        if n % 100 == 0:
            print(f"  {n}/{len(rows) - 1}", file=sys.stderr)
        fn = row[col["Filename"]].strip()
        if not fn:
            no_file += 1
            continue
        data = src.read(fn)
        if data is None:
            problems.append((fn, "file missing from export"))
            continue
        try:
            low = fn.lower()
            if low.endswith(".gz"):
                data = gzip.decompress(data)
                low = low[:-3]
            if low.endswith(".gpx"):
                segs = parse_gpx(data)
            elif low.endswith(".tcx"):
                segs = parse_tcx(data)
            elif low.endswith(".fit"):
                segs = parse_fit(data)
            else:
                problems.append((fn, "unknown file type"))
                continue
        except Exception as e:  # keep going; report at the end
            problems.append((fn, f"{type(e).__name__}: {e}"))
            continue

        lines = []
        for seg in segs:
            pts_in += len(seg)
            for part in split_gaps(seg, a.gap):
                part = simplify(part, a.tolerance)
                if len(part) >= 2:
                    pts_out += len(part)
                    lines.append([[round(x, 5), round(y, 5)] for x, y in part])
        if not lines:
            no_gps += 1
            continue
        sport = row[col["Activity Type"]].strip() or "Other"
        date = row[col["Activity Date"]].strip()
        year = re.search(r"\b(19|20)\d\d\b", date)
        by_sport[sport] += 1
        feats.append(
            {
                "type": "Feature",
                "properties": {
                    "id": row[col["Activity ID"]],
                    "name": row[col["Activity Name"]],
                    "sport": sport,
                    "date": date,
                    "year": int(year.group(0)) if year else None,
                },
                "geometry": {"type": "LineString", "coordinates": lines[0]}
                if len(lines) == 1
                else {"type": "MultiLineString", "coordinates": lines},
            }
        )

    # keep activities added by the weekly sync that this export does not contain yet
    have = {f["properties"]["id"] for f in feats}
    kept = 0
    for p in sorted(glob.glob(os.path.join(HERE, "..", "strava-sync", "activities", "*.json"))):
        with open(p) as f:
            feat = json.load(f)
        if feat["properties"].get("id") not in have:
            feats.insert(0, feat)
            kept += 1
    print(f"kept from weekly sync:  {kept}")

    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))

    print(f"activities in export:   {len(rows) - 1}")
    print(f"on the heatmap:         {len(feats)}")
    print(f"no file (manual entry): {no_file}")
    print(f"no GPS (indoor etc.):   {no_gps}")
    print(f"could not be read:      {len(problems)}")
    for fn, why in problems[:20]:
        print(f"    {fn}: {why}")
    print(f"points: {pts_in:,} -> {pts_out:,} after simplifying")
    print("by type: " + ", ".join(f"{k} {v}" for k, v in by_sport.most_common()))
    print(f"wrote {out} ({os.path.getsize(out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
