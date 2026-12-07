"""Build the full-resolution (15 arc-second) depth tiles the app uses when zoomed in: data/depth15/<lat>_<lon>.gz

Before v149 the app fetched this from NOAA's ERDDAP (ETOPO_2022_v1_15s) on every zoomed-in view, and that server
often times out. The seafloor never changes, so we keep our own copy next to the app.

Each tile is 1 x 1 degree, 240 x 240 cell centers (lat0 = <lat> + 1/480, lon0 = <lon> + 1/480, step 1/240),
int16 little-endian meters, rows south -> north, each row delta-encoded (first value, then differences), gzipped.
Only tiles with some water shallower than 3,800 m are kept (deeper is past the 2,000 fm contour; the 2-minute
file covers it). data/depth15/index.json lists the tiles and the boxes they cover.
Source: NOAA NCEI DEM global mosaic ImageServer (ETOPO 2022 plus higher-res coastal DEMs), same as build_bathy.py.

    python build_depth15.py            (skips blocks already built; safe to re-run after a failure)
"""
import gzip
import io
import json
import os
import sys
import time
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image

SVC = "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_global_mosaic/ImageServer/exportImage"
N = 240
BLOCK = 4
OUT = "data/depth15"
BOXES = [   # the 2-minute '2m' (East Coast + Gulf) and 'fl' (Florida/Bahamas) zones
    dict(s=23, n=46, w=-98, e=-60),
    dict(s=19, n=29, w=-86, e=-71),
]
# v151: every other saved-chart zone too (prefetch.py ZONES), widened to whole degrees, so no zoomed-in depth
# view has to ask NOAA's ERDDAP (it blocked Breakline's server in Dec 2026)
def _zones():
    import math, re
    src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "prefetch.py")).read()
    for k, s, n, w, e in re.findall(r'"(\w+)": dict\(s=([-\d.]+), n=([-\d.]+), w=([-\d.]+), e=([-\d.]+)\)', src):
        if k not in ("east", "fl"):
            yield dict(s=math.floor(float(s)), n=math.ceil(float(n)), w=math.floor(float(w)), e=math.ceil(float(e)))
BOXES += list(_zones())
UA = {"User-Agent": "Breakline-build/1.0"}


def fetch(w, s, e, n):
    W, H = (e - w) * N, (n - s) * N
    q = {"bbox": f"{w},{s},{e},{n}", "bboxSR": 4326, "imageSR": 4326, "size": f"{W},{H}", "format": "tiff",
         "pixelType": "F32", "interpolation": "RSP_BilinearInterpolation", "f": "json"}
    for k in range(4):
        try:
            info = json.loads(urllib.request.urlopen(urllib.request.Request(SVC + "?" + urllib.parse.urlencode(q), headers=UA), timeout=300).read())
            raw = urllib.request.urlopen(urllib.request.Request(info["href"], headers=UA), timeout=300).read()
            z = np.array(Image.open(io.BytesIO(raw)), dtype=np.float32)
            assert z.shape == (H, W), (z.shape, W, H, info.get("extent"))
            return z[::-1]          # north -> south  becomes  south -> north
        except Exception as ex:
            print("  retry", w, s, ex, flush=True)
            time.sleep(5 * (k + 1))
    raise RuntimeError(f"block {w},{s} failed")


def encode(t):
    t = t.astype(np.int32)
    d = np.concatenate([t[:, :1], np.diff(t, axis=1)], axis=1)
    return gzip.compress(np.clip(d, -32768, 32767).astype("<i2").tobytes(), 9)


def main():
    os.makedirs(OUT, exist_ok=True)
    done = set(json.load(open(f"{OUT}/blocks.json"))) if os.path.exists(f"{OUT}/blocks.json") else set()
    blocks = sorted({(s, w) for b in BOXES for s in range(b["s"], b["n"], BLOCK) for w in range(b["w"], b["e"], BLOCK)})
    total = 0
    for i, (s, w) in enumerate(blocks):
        key = f"{s}_{w}"
        if key in done:
            continue
        z = fetch(w, s, w + BLOCK, s + BLOCK)
        z = np.where(np.isfinite(z) & (np.abs(z) < 12000), z, 0).round()
        kept = 0
        for a in range(BLOCK):
            for c in range(BLOCK):
                t = z[a * N:(a + 1) * N, c * N:(c + 1) * N]
                if not ((t < 0).any() and (t > -3800).any() and (t < 0).mean() > 0.002):
                    continue
                open(f"{OUT}/{s + a}_{w + c}.gz", "wb").write(encode(t))
                kept += 1
        done.add(key)
        json.dump(sorted(done), open(f"{OUT}/blocks.json", "w"))
        print(f"{i + 1}/{len(blocks)} block {key}: {kept} tiles", flush=True)
    tiles = sorted(f[:-3] for f in os.listdir(OUT) if f.endswith(".gz"))
    for f in tiles:
        total += os.path.getsize(f"{OUT}/{f}.gz")
    json.dump({"n": N, "boxes": BOXES, "tiles": tiles, "format": "1x1 deg, 240x240 int16 LE m, rows S->N, row deltas, gzip"},
              open(f"{OUT}/index.json", "w"), separators=(",", ":"))
    print(len(tiles), "tiles,", total // 1024 // 1024, "MB", flush=True)


if __name__ == "__main__":
    main()
