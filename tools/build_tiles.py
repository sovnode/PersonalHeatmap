#!/usr/bin/env python3
"""Render the heatmap data file as transparent map tiles, packed in one OsmAnd overlay file.

    tools/.venv/bin/python tools/build_tiles.py

Reads heatmap-extension/data/heatmap.geojson (made by build_heatmap.py) and writes
mobile/personal-heatmap.sqlitedb. Copy that file to a phone and open it with OsmAnd, then
choose it as the overlay map. Nothing leaves this computer.

Unlike the browser overlay, this is a true density map: the colour of each pixel depends on
how many activities passed through it.
"""
import argparse
import collections
import io
import json
import math
import os
import sqlite3
import sys
import time

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_IN = os.path.join(HERE, "..", "heatmap-extension", "data", "heatmap.geojson")
DEFAULT_OUT = os.path.join(HERE, "..", "mobile", "personal-heatmap.sqlitedb")
T = 256  # tile size in pixels
SS = 2  # supersampling, for smooth edges
PAD = 4  # pixels of line allowed to spill in from a neighbouring tile

# colour by number of activities through a pixel: 1 -> red-orange ... many -> pale yellow
RAMP = np.array(
    [(0.00, 255, 60, 0), (0.35, 255, 120, 0), (0.70, 255, 200, 40), (1.00, 255, 255, 210)],
    dtype=np.float32,
)


def project(lon, lat, zoom):
    n = T * (1 << zoom)
    x = (lon + 180.0) / 360.0 * n
    s = math.sin(math.radians(max(-85.0511, min(85.0511, lat))))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


def lines_of(feature):
    g = feature.get("geometry") or {}
    if g.get("type") == "LineString":
        return [g["coordinates"]]
    if g.get("type") == "MultiLineString":
        return g["coordinates"]
    return []


def bucket(features, zoom):
    """tile (x, y) -> {activity index: [segments in global pixels]}"""
    tiles = collections.defaultdict(lambda: collections.defaultdict(list))
    for idx, f in enumerate(features):
        for line in lines_of(f):
            last = None
            for lon, lat in line:
                p = project(lon, lat, zoom)
                if last is None:
                    last = p
                    continue
                if abs(p[0] - last[0]) < 0.7 and abs(p[1] - last[1]) < 0.7:
                    continue  # too small to see at this zoom
                x0, x1 = sorted((last[0], p[0]))
                y0, y1 = sorted((last[1], p[1]))
                for tx in range(int((x0 - PAD) // T), int((x1 + PAD) // T) + 1):
                    for ty in range(int((y0 - PAD) // T), int((y1 + PAD) // T) + 1):
                        tiles[(tx, ty)][idx].append((last[0], last[1], p[0], p[1]))
                last = p
    return tiles


def render(tx, ty, acts, width, cap, alpha):
    size = T * SS
    ox, oy = tx * T, ty * T
    count = np.zeros((size, size), dtype=np.float32)
    w = max(1, int(round(width * SS)))
    for segs in acts.values():
        mask = Image.new("L", (size, size), 0)
        d = ImageDraw.Draw(mask)
        for x0, y0, x1, y1 in segs:
            d.line(((x0 - ox) * SS, (y0 - oy) * SS, (x1 - ox) * SS, (y1 - oy) * SS), fill=255, width=w)
            r = w / 2.0
            cx, cy = (x1 - ox) * SS, (y1 - oy) * SS
            d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)  # round the joins
        count += np.asarray(mask, dtype=np.float32) / 255.0
    count = count.reshape(T, SS, T, SS).mean(axis=(1, 3))  # back down to tile size
    if not count.any():
        return None
    cover = np.clip(count, 0, 1)
    heat = np.clip(np.log(np.maximum(count, 1.0)) / math.log(cap), 0, 1)
    rgba = np.empty((T, T, 4), dtype=np.uint8)
    for c in range(3):
        rgba[..., c] = np.interp(heat, RAMP[:, 0], RAMP[:, c + 1]).astype(np.uint8)
    rgba[..., 3] = (cover * 255 * alpha).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True)
    return buf.getvalue()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default=DEFAULT_IN, help="heatmap GeoJSON made by build_heatmap.py")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--min-zoom", type=int, default=5)
    ap.add_argument("--max-zoom", type=int, default=15)
    ap.add_argument("--width", type=float, default=2.2, help="line width in pixels at the highest zoom")
    ap.add_argument("--cap", type=float, default=25.0, help="activities through a pixel that count as the hottest colour")
    ap.add_argument("--alpha", type=float, default=0.85, help="opacity of the lines, 0 to 1")
    a = ap.parse_args()

    with open(a.data) as f:
        features = json.load(f)["features"]
    out = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    tmp = out + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    db = sqlite3.connect(tmp)
    # OsmAnd's "BigPlanet" layout: zoom is stored as 17 - zoom
    db.execute("CREATE TABLE tiles (x int, y int, z int, s int, image blob, PRIMARY KEY (x,y,z,s))")
    db.execute("CREATE TABLE info (minzoom int, maxzoom int, tilenumbering text, ellipsoid int, timecolumn text)")
    db.execute("INSERT INTO info VALUES (?,?,?,?,?)", (17 - a.max_zoom, 17 - a.min_zoom, "BigPlanet", 0, "no"))
    db.execute("CREATE TABLE android_metadata (locale TEXT)")
    db.execute("INSERT INTO android_metadata VALUES ('en_US')")

    total = 0
    for zoom in range(a.min_zoom, a.max_zoom + 1):
        t0 = time.time()
        tiles = bucket(features, zoom)
        # thinner lines when zoomed out, so busy areas do not turn into a blob
        width = max(1.2, a.width - 0.15 * (a.max_zoom - zoom))
        n = 0
        for (tx, ty), acts in tiles.items():
            png = render(tx, ty, acts, width, a.cap, a.alpha)
            if png:
                db.execute("INSERT INTO tiles VALUES (?,?,?,0,?)", (tx, ty, 17 - zoom, png))
                n += 1
        db.commit()
        total += n
        print(f"zoom {zoom}: {n} tiles in {time.time() - t0:.0f}s", file=sys.stderr)
    db.close()
    os.replace(tmp, out)
    print(f"{len(features)} activities -> {total} tiles")
    print(f"wrote {out} ({os.path.getsize(out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
