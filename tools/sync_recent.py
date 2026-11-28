#!/usr/bin/env python3
"""Add recent Strava activities (fetched with the Claude Strava connector) to the heatmap.

    sync_recent.py --since            print the date to ask Strava for activities from
    sync_recent.py <response.json>    merge a saved list_activities response into the heatmap

<response.json> is the raw JSON returned by the connector's list_activities tool, called with
include_polyline=true. Every track is checked before it is accepted (a mistyped polyline
decodes to nonsense), kept in strava-sync/activities/<id>.json, and added to
heatmap-extension/data/heatmap.geojson. Activities already on the heatmap are skipped.
"""
import datetime as dt
import glob
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
HEATMAP = os.path.join(ROOT, "heatmap-extension", "data", "heatmap.geojson")
KEEP = os.path.join(ROOT, "strava-sync", "activities")

SPORT_NAMES = {"EBikeRide": "E-Bike Ride", "EMountainBikeRide": "E-Mountain Bike Ride"}


def sport_name(s):
    """Connector names (EBikeRide) -> the names the Strava export uses (E-Bike Ride)."""
    return SPORT_NAMES.get(s) or re.sub(r"(?<=[a-z])(?=[A-Z])", " ", s or "Other")


def parse_date(s):
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%b %d, %Y, %I:%M:%S %p"):
        try:
            return dt.datetime.strptime(s, fmt)
        except (ValueError, TypeError):
            pass
    return None


def decode(poly):
    pts, i, lat, lon = [], 0, 0, 0
    while i < len(poly):
        for which in (0, 1):
            shift = result = 0
            while True:
                b = ord(poly[i]) - 63
                i += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            d = ~(result >> 1) if result & 1 else result >> 1
            if which == 0:
                lat += d
            else:
                lon += d
        pts.append([round(lon / 1e5, 5), round(lat / 1e5, 5)])
    return pts


def metres(a, b):
    kx = 111320.0 * math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540.0)


def check(pts, distance_m):
    """Return None if the track is believable, else the reason it is not."""
    if len(pts) < 2:
        return "fewer than 2 points"
    if any(not (-90 <= y <= 90 and -180 <= x <= 180) for x, y in pts):
        return "coordinates out of range"
    hops = [metres(a, b) for a, b in zip(pts, pts[1:])]
    if max(hops) > 3000:
        return f"a {max(hops) / 1000:.1f} km jump between points"
    if distance_m and distance_m > 200:
        ratio = sum(hops) / distance_m
        if not 0.5 <= ratio <= 1.15:
            return f"track length is {ratio:.0%} of the recorded distance"
    return None


def load_heatmap():
    with open(HEATMAP) as f:
        return json.load(f)


def kept_features():
    out = []
    for p in sorted(glob.glob(os.path.join(KEEP, "*.json"))):
        with open(p) as f:
            out.append(json.load(f))
    return out


def since():
    newest = None
    for f in load_heatmap()["features"]:
        d = parse_date(f["properties"].get("date"))
        if d and (newest is None or d > newest):
            newest = d
    # 3 days of overlap covers time-zone differences and late uploads; duplicates are skipped
    start = (newest - dt.timedelta(days=3)) if newest else dt.datetime(2000, 1, 1)
    print(start.strftime("%Y-%m-%dT00:00:00"))


def merge(path):
    with open(path) as f:
        resp = json.load(f)
    acts = resp["activities"] if isinstance(resp, dict) else resp
    heat = load_heatmap()
    have = {f["properties"].get("id") for f in heat["features"]}
    added, rejected, no_gps, already = [], [], 0, 0
    os.makedirs(KEEP, exist_ok=True)
    for a in acts:
        aid = str(a.get("id"))
        if aid in have:
            already += 1
            continue
        poly = a.get("reduced_polyline")
        if not poly:
            no_gps += 1
            continue
        try:
            pts = decode(poly)
            why = check(pts, (a.get("summary") or {}).get("distance"))
        except Exception as e:
            why = f"polyline could not be decoded ({type(e).__name__})"
        if why:
            rejected.append((aid, a.get("name"), why))
            continue
        d = parse_date(a.get("start_local"))
        feat = {
            "type": "Feature",
            "properties": {
                "id": aid,
                "name": a.get("name"),
                "sport": sport_name(a.get("sport_type")),
                "date": a.get("start_local"),
                "year": d.year if d else None,
                "source": "connector",
            },
            "geometry": {"type": "LineString", "coordinates": pts},
        }
        with open(os.path.join(KEEP, aid + ".json"), "w") as f:
            json.dump(feat, f, separators=(",", ":"))
        heat["features"].insert(0, feat)
        have.add(aid)
        added.append((aid, a.get("name"), feat["properties"]["sport"], a.get("start_local")))
    if added:
        tmp = HEATMAP + ".tmp"
        with open(tmp, "w") as f:
            json.dump(heat, f, separators=(",", ":"))
        os.replace(tmp, HEATMAP)
    print(f"in response: {len(acts)}  already on heatmap: {already}  no GPS: {no_gps}")
    print(f"added: {len(added)}")
    for aid, name, sport, when in added:
        print(f"    {when}  {sport}: {name}")
    print(f"rejected: {len(rejected)}")
    for aid, name, why in rejected:
        print(f"    {aid} {name}: {why}")
    print(f"heatmap now has {len(heat['features'])} activities")
    if resp.get("has_next_page") if isinstance(resp, dict) else False:
        print("MORE PAGES: call list_activities again with after=" + str(resp.get("end_cursor")))
    return 1 if rejected else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    if sys.argv[1] == "--since":
        since()
    else:
        sys.exit(merge(sys.argv[1]))
