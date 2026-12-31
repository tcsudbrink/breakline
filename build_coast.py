"""Real shoreline for the chart (v476): data/coast/<lat>_<lon>.bin, 5-degree cells, from GSHHG 2.3.7 full resolution
(Wessel & Smith, LGPL). The chart used to trace land from the depth grid, which had no San Diego Bay.

    python build_coast.py <gshhg-shp folder or zip>

Cell file: uint32 number of rings, uint32 points in each ring, then uint16 x,y pairs across the cell plus a margin
(x = lon, y = lat; 0..65535 = cell - M .. cell + 5 + M). index.json lists the cells; one not listed is all water.
"""
import json, math, os, struct, sys
import numpy as np
import shapefile
from shapely.geometry import shape, box, Polygon
from shapely.strtree import STRtree
from shapely import make_valid, set_precision

C, M, TOL, OUT = 5, 0.02, 0.0004, 'data/coast'
src = sys.argv[1]
r = shapefile.Reader(src + '/GSHHS_shp/f/GSHHS_f_L1.shp')
polys = []
for s in r.iterShapes():
    p = Polygon(s.points)
    if p.area < 2e-7 or p.bounds[1] > 72: continue          # a rock under ~45 m, or the high Arctic
    if not p.is_valid: p = make_valid(p)
    polys.append(p)
print(len(polys), 'polygons')
# cut the continents down first (a clip against all of Eurasia is slow): split big shapes in quarters until small
work = []
def split(p, x0, y0, x1, y1):
    if x1 - x0 <= C and y1 - y0 <= C: work.append(((x0, y0), p)); return
    mx = x0 + C * max(1, round((x1 - x0) / C / 2)) if x1 - x0 > C else x1
    my = y0 + C * max(1, round((y1 - y0) / C / 2)) if y1 - y0 > C else y1
    for a, b in ((x0, mx), (mx, x1)):
        if a >= b: continue
        for c, d in ((y0, my), (my, y1)):
            if c >= d: continue
            q = p.intersection(box(a - M, c - M, b + M, d + M))
            if not q.is_empty: split(q, a, c, b, d)
for p in polys:
    a, b, c, d = p.bounds
    split(p, math.floor((a - M) / C) * C, math.floor((b - M) / C) * C, math.ceil((c + M) / C) * C, math.ceil((d + M) / C) * C)
cells = {}
for (x, y), p in work: cells.setdefault((x, y), []).append(p)
# GSHHG runs a little past 180 / -180 in places: the same water, so fold it in
fold = {}
for (x, y), ps in cells.items():
    fx = (x + 180) % 360 - 180
    from shapely.affinity import translate
    fold.setdefault((fx, y), []).extend(ps if fx == x else [translate(p, fx - x) for p in ps])
os.makedirs(OUT, exist_ok=True); tot = pts = 0; names = []
for (x, y), ps in sorted(fold.items()):
    if y >= 72 or y < -60: continue
    rings = []
    for p in ps:
        q = p.simplify(TOL)
        for g in getattr(q, 'geoms', [q]):
            if g.geom_type != 'Polygon': continue
            a = np.array(g.exterior.coords)[:-1]
            u = np.clip(np.round((a - [x - M, y - M]) / (C + 2 * M) * 65535), 0, 65535).astype('<u2')
            if len(u) >= 3: rings.append(u)
    if not rings: continue
    rings.sort(key=len, reverse=True)
    b = struct.pack('<I', len(rings)) + np.array([len(u) for u in rings], '<u4').tobytes() + b''.join(u.tobytes() for u in rings)
    n = f'{y}_{x}'; open(f'{OUT}/{n}.bin', 'wb').write(b); names.append(n); tot += len(b); pts += sum(map(len, rings))
json.dump({'cell': C, 'm': M, 'source': 'GSHHG 2.3.7 (Wessel & Smith 1996), LGPL', 'cells': names}, open(f'{OUT}/index.json', 'w'), separators=(',', ':'))
print(len(names), 'cells', pts, 'points', round(tot / 1e6, 1), 'MB')
