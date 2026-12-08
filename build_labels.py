"""Fill chart place labels (data/places.json) outside the U.S. East/Gulf coasts, where the NOAA ENC names don't reach.

Two sources, both open:
  - IHO-IOC GEBCO Gazetteer of Undersea Feature Names (banks, canyons, seamounts, reefs, shoals...) -> kind "sea"
  - OpenStreetMap via Overpass (ODbL): coastal cities/towns/villages, marinas, capes, bays, straits, islands, reefs

    python build_labels.py            (all zones below)
    python build_labels.py haw nsw    (just these)

Rows are [lat, lon, name, kind, rank] like the rest of places.json (rank 1 = shows when zoomed out further).
A new name within 3 km of an existing one with the same name is skipped, so re-running is safe.
"""
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request

UA = {"User-Agent": "Breakline-build/1.0 (chart labels)"}
# Jump-to views from app.js ZONES, padded a little; the U.S. East/Gulf views already have NOAA ENC names
ZONES = {
    "bda": (31.4, -65.6, 33.2, -63.8), "tci": (20.9, -72.9, 22.3, -71.0), "pr": (17.4, -67.6, 19.2, -64.2),
    "cr": (7.6, -87.6, 11.2, -83.4), "crs": (3.0, -90.5, 10.5, -82.5), "cabo": (22.3, -113.2, 25.4, -108.9),
    "chiapas": (13.0, -95.0, 15.8, -91.6), "guat": (12.6, -92.4, 14.4, -89.8), "pan": (6.4, -80.9, 8.8, -77.8),
    "cancun": (19.9, -87.6, 22.3, -85.4), "puntacana": (17.5, -69.8, 19.4, -67.4), "stlucia": (13.3, -61.6, 14.5, -60.4), "cv": (14.6, -25.6, 17.4, -22.4), "azo": (36.8, -31.5, 39.9, -24.8), "can": (27.4, -18.4, 29.6, -13.2),
    "gib": (35.6, -7.5, 37.4, -3.8), "bal": (38.4, 0.8, 40.3, 4.6), "cant": (43.1, -6.2, 44.6, -1.5), "sey": (-6.0, 54.2, -3.0, 57.0),
    "haw": (18.5, -160.5, 22.6, -154.5), "cal": (31.4, -121.0, 34.6, -116.8), "zaf": (-35.6, 17.0, -28.0, 33.0),
    "ken": (-7.5, 38.8, -2.2, 41.8), "moz": (-27.0, 32.6, -20.5, 36.5), "qld": (-19.5, 144.8, -14.2, 148.5),
    "nsw": (-37.8, 149.2, -31.8, 154.5), "vic": (-44.0, 140.0, -37.6, 149.8), "wa": (-24.0, 111.8, -20.6, 115.0),
    "mxp": (16.4, -106.8, 21.4, -99.4), "lee": (16.6, -63.4, 18.4, -61.2), "bba": (-17.0, -39.6, -12.6, -37.2), "mad": (32.3, -17.6, 33.2, -16.0), "mus": (-21.5, 55.1, -19.7, 58.0), "nz": (-37.4, 173.4, -34.6, 176.6),
    "pnw": (42.0, -128.5, 48.6, -123.8), "ncal": (35.6, -124.4, 38.8, -121.6),
    # U.S. coasts: only the undersea names (banks, canyons, seamounts), the ENC already has the shore names
    "ne": (39.0, -74.5, 41.6, -68.5), "ma": (35.6, -76.4, 39.6, -71.8), "se": (31.0, -81.5, 36.0, -74.5),
    "fl": (23.6, -83.2, 27.6, -76.0), "gulf": (27.0, -91.0, 30.6, -85.2), "tx": (25.8, -97.6, 29.6, -93.2),
}
US = {"ne", "ma", "se", "fl", "gulf", "tx"}
PAD = 1.0
GEBCO = "https://services2.arcgis.com/C8EMgrsFcRFL6LrL/ArcGIS/rest/services/Undersea_Features/FeatureServer"
G_RANK1 = {"Bank", "Banks", "Canyon", "Canyons", "Seamount", "Seamounts", "Guyot", "Guyots", "Tablemount", "Ridge", "Plateau", "Reef", "Reefs", "Ground", "Shoal", "Shoals"}
G_SKIP = {"Abyssal Plain", "Basin", "Fracture Zone", "Trench", "Plain", "Rise", "Seamount Province", "Salt Dome Province", "Discordance",
          "Continental Slope", "Slope", "Borderland", "Fan", "Deep", "Deeps", "Sill", "Saddle", "Gap", "Pingos", "Mounds", "Mud Volcano"}
OVERPASS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter"]


def get_json(url, data=None, timeout=240):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def gebco(box):
    s, w, n, e = box[0] - PAD, box[1] - PAD, box[2] + PAD, box[3] + PAD
    out = []
    for layer in (0, 1, 2):
        q = {"where": "1=1", "geometry": f"{w},{s},{e},{n}", "geometryType": "esriGeometryEnvelope", "inSR": 4326, "outSR": 4326,
             "spatialRel": "esriSpatialRelIntersects", "outFields": "NAME,TYPE", "returnGeometry": "true", "f": "json"}
        d = get_json(f"{GEBCO}/{layer}/query?" + urllib.parse.urlencode(q))
        for f in d.get("features", []):
            a, g = f["attributes"], f.get("geometry") or {}
            name, typ = (a.get("NAME") or "").strip(), (a.get("TYPE") or "").strip()
            if not name or typ in G_SKIP:
                continue
            pts = g.get("points") or [p for path in g.get("paths", []) for p in path] or [p for ring in g.get("rings", [])[:1] for p in ring]
            if not pts:
                continue
            if layer == 1:
                lo, la = pts[len(pts) // 2]                       # a line: label at its middle
            else:
                lo, la = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
            if not (s <= la <= n and w <= lo <= e):
                continue
            label = name if typ.lower().rstrip("s") in name.lower() else f"{name} {typ}"
            out.append([round(la, 4), round(lo, 4), label, "sea", 1 if typ in G_RANK1 else 2])
    return out


def overpass(box):
    s, w, n, e = box[0] - 0.3, box[1] - 0.3, box[2] + 0.3, box[3] + 0.3
    bb = f"{s},{w},{n},{e}"
    q = f"""[out:json][timeout:120];
(
  node[place~"^(city|town|village)$"][name]({bb});
  node[leisure=marina][name]({bb});
  way[leisure=marina][name]({bb});
  node[place~"^(island|islet|archipelago)$"][name]({bb});
  way[place~"^(island|islet)$"][name]({bb});
  relation[place~"^(island|archipelago)$"][name]({bb});
  node[natural~"^(cape|bay|strait|reef|shoal|peninsula)$"][name]({bb});
  way[natural~"^(bay|strait|reef|shoal)$"][name]({bb});
  relation[natural~"^(bay|strait|reef)$"][name]({bb});
);
out center tags;"""
    last = None
    for url in OVERPASS:
        try:
            return get_json(url, urllib.parse.urlencode({"data": q}).encode(), timeout=150)["elements"]
        except Exception as ex:  # noqa: BLE001
            last = ex; time.sleep(10)
    raise RuntimeError(f"overpass failed: {last}")


# "On the coast" from the app's own 2-arc-minute depth files: ocean (5 m+ deep) within ~6 km
import glob, os
import numpy as np
BATHY = []
for jf in glob.glob("data/bathy_*.json"):
    m = json.load(open(jf)); b = np.fromfile(jf[:-5] + ".bin", dtype="<i2").reshape(m["ny"], m["nx"]); BATHY.append((m, b))


def coastal(la, lo, cells=3):
    for m, b in BATHY:
        j, i = round((la - m["lat0"]) / m["dlat"]), round((lo - m["lon0"]) / m["dlon"])
        if 0 <= j < m["ny"] and 0 <= i < m["nx"]:
            w = b[max(0, j - cells):j + cells + 1, max(0, i - cells):i + cells + 1]
            return bool((w <= -5).any())
    return None                                            # no depth file here: unknown


def osm_rows(els):
    out = []
    for el in els:
        t = el.get("tags", {})
        name = t.get("name:en") or t.get("name")
        if not name or len(name) > 40:
            continue
        la, lo = (el["lat"], el["lon"]) if "lat" in el else (el.get("center", {}).get("lat"), el.get("center", {}).get("lon"))
        if la is None:
            continue
        place, nat = t.get("place"), t.get("natural")
        if place in ("city", "town", "village"):
            c = coastal(la, lo)
            if c is False or (c is None and place == "village"):
                continue                                   # inland
            kind, rank = "town", {"city": 1, "town": 2, "village": 3}[place]
        elif t.get("leisure") == "marina":
            kind, rank = "town", 3
            if "marina" not in name.lower() and "harbo" not in name.lower():
                name = f"{name} Marina"
        elif place in ("island", "archipelago"):
            kind, rank = "island", 1 if place == "archipelago" or el["type"] == "relation" else 2
        elif place == "islet":
            kind, rank = "island", 3
        elif nat in ("cape", "peninsula"):
            kind, rank = "land", 2
        elif nat in ("bay", "strait"):
            kind, rank = "sea", 1 if el["type"] == "relation" else 2
        elif nat in ("reef", "shoal"):
            kind, rank = "sea", 2
        else:
            continue
        out.append([round(la, 4), round(lo, 4), name, kind, rank])
    return out


def km(a, b):
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0]))) * 111.2


def main():
    p = "data/places.json"
    d = json.load(open(p, encoding="utf-8"))
    rows = d["rows"]
    by_name = {}
    for r in rows:
        by_name.setdefault(r[2].lower(), []).append(r)
    names = sys.argv[1:] or list(ZONES)
    added = {}
    for z in names:
        box = ZONES[z]
        new = gebco(box)
        if z not in US:
            try:
                new += osm_rows(overpass(box))
            except Exception as ex:  # noqa: BLE001
                print("OSM FAIL", z, ex, flush=True)
            time.sleep(5)
        n = 0
        for r in new:
            key = r[2].lower()
            if any(km(r, o) < 3 for o in by_name.get(key, [])):
                continue
            rows.append(r); by_name.setdefault(key, []).append(r); n += 1
        added[z] = n
        json.dump(d, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))   # save as we go
        print(z, "added", n, flush=True)
    src = d.get("source", "")
    if "GEBCO" not in src:
        d["source"] = src + " + IHO-IOC GEBCO Gazetteer of Undersea Feature Names"
    json.dump(d, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("total rows", len(rows), added)


if __name__ == "__main__":
    main()
