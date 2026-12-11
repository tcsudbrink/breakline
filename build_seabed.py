"""Build data/seabed.bin: what the bottom is made of, from real samples (not a model).

Sources (both US government, public domain):
  - USGS usSEABED (Data Series 118 Atlantic, 146 Gulf and Caribbean, 182 Pacific): grabs, cores, probes and camera views.
  - NOAA nautical charts (ENC Direct to GIS): the "nature of surface" notes printed on the charts.

Keeps the surface sample only, one per ~0.01 degree cell (USGS lab results beat USGS descriptions, which beat chart notes).
Format: uint32 n, then n x int16 lat cells from 0 (0.01 deg), n x uint16 lon cells from -180, n x uint8 (class | source << 4),
sorted by lat so the app can jump to the rows it needs.

    python build_seabed.py <folder with the unzipped *_ext/*_prs text files and enc_*.json>
"""
import collections
import csv
import glob
import json
import os
import sys

import numpy as np

MUD, SANDY_MUD, MUDDY_SAND, SAND, GRAVEL, SHELL, CORAL, ROCK = range(1, 9)
NAMES = ["", "mud", "sandy mud", "muddy sand", "sand", "gravel", "shell", "coral", "rock"]
EXT, PRS, ENC = 1, 2, 3          # lab analysis, description, chart note
src = sys.argv[1]
cells = {}


def put(lat, lon, cls, s):
    if not (10 < lat < 75 and -180 <= lon < -60):
        return
    k = (int(round(lat * 100)), int(round((lon + 180) * 100)))
    cells.setdefault(k, {}).setdefault(s, collections.Counter())[cls] += 1


def num(r, k):
    try:
        v = float(r.get(k) or -99)
    except ValueError:
        return None
    return None if v <= -9 else v


def texture(g, s, m):
    if None in (g, s, m) or not 90 <= g + s + m <= 110:
        return None
    if g >= 30:
        return GRAVEL
    f = m / (s + m)
    return MUD if f >= 0.8 else SANDY_MUD if f >= 0.5 else MUDDY_SAND if f >= 0.2 else SAND


for f in glob.glob(os.path.join(src, "**", "*_[eEpP][xXrR][tTsS].[tT][xX][tT]"), recursive=True):
    kind = EXT if "ext" in os.path.basename(f).lower() else PRS
    n = 0
    with open(f, encoding="latin1", newline="") as fh:
        rd = csv.reader(fh, skipinitialspace=True)
        head = [h.strip().lower() for h in next(rd)]
        for row in rd:
            r = dict(zip(head, row))
            if (num(r, "sampletop") or 0) > 0.1:
                continue
            lat, lon = num(r, "latitude"), r.get("longitude")
            if lat is None:
                continue
            lon = float(lon)
            fc = (r.get("seabedcls") or "").strip()
            rock = num(r, "rockmshp") or 0
            if rock >= 50 or (r.get("folkcode") or r.get("folkcde") or "").strip() == "H":
                cls = ROCK
            elif fc in ("Coral", "Shell") and (num(r, "clsmshp") or 0) >= 50:
                cls = CORAL if fc == "Coral" else SHELL
            else:
                cls = texture(num(r, "gravel"), num(r, "sand"), num(r, "mud"))
            if cls:
                put(lat, lon, cls, kind)
                n += 1
    print(os.path.basename(f), n)

WORD = {"mud": MUD, "clay": MUD, "silt": MUD, "sand": SAND, "gravel": GRAVEL, "pebbles": GRAVEL, "cobbles": GRAVEL, "stone": GRAVEL,
        "shells": SHELL, "coral": CORAL, "rock": ROCK, "boulder": ROCK, "lava": ROCK}
for f in glob.glob(os.path.join(src, "**", "enc_*.json"), recursive=True):
    n = 0
    for lat, lon, what, _ in json.load(open(f)):
        w = [WORD[x] for x in what.replace("/", ",").split(",") if x.strip() in WORD] if what else []
        if not w:
            continue
        cls = w[0]                                       # the chart lists the main material first
        if len(w) > 1 and {w[0], w[1]} == {MUD, SAND}:
            cls = SANDY_MUD if w[0] == MUD else MUDDY_SAND
        put(lat, lon, cls, ENC)
        n += 1
    print(os.path.basename(f), n)

rows = []
for (la, lo), by in cells.items():
    s = min(by)
    rows.append((la, lo, by[s].most_common(1)[0][0] | s << 4))
rows.sort()
a = np.array(rows)
os.makedirs("data", exist_ok=True)
with open("data/seabed.bin", "wb") as fh:
    fh.write(np.uint32(len(a)).tobytes() + a[:, 0].astype("<i2").tobytes() + a[:, 1].astype("<u2").tobytes() + a[:, 2].astype("u1").tobytes())
print(len(a), "cells", os.path.getsize("data/seabed.bin"), "bytes", collections.Counter(NAMES[c & 15] for c in a[:, 2].tolist()))
