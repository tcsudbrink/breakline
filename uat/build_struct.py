"""Inshore structure from NOAA's electronic nautical charts (ENC Direct, encdirect.noaa.gov).

Jetties and breakwaters, bridges and their supports, docks and piers, rip rap and seawalls, for the US Atlantic and Gulf
coasts, one file per 1 degree tile in data/struct/<lat>_<lon>.json (lat/lon = the tile's south-west corner).
The harbour band has the most detail; the approach band fills in where there is no harbour chart.
Gentle on NOAA: one request at a time, 0.4 s apart, tiles with nothing in them are skipped after one count query.

  python uat/build_struct.py            # every tile (about 20 minutes)
  python uat/build_struct.py 27 -81     # one tile
"""
import json, math, os, sys, time, urllib.parse, urllib.request

BASE = 'https://encdirect.noaa.gov/arcgis/rest/services/encdirect'
BANDS = {   # band: (shoreline construction line, bridge line, bridge support point, bridge area)
    'enc_harbour': (85, 87, 28, 141),
    'enc_approach': (89, 91, 30, 146),
}
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'struct')
UA = {'User-Agent': 'breakline-chart-builder/1.0'}


def get(url, tries=4):
    for i in range(tries):
        try:
            time.sleep(0.4)
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                print('   failed', url[:120], e)
                return {}
            time.sleep(3 * (i + 1))


def query(band, layer, env, count=False):
    q = {'where': '1=1', 'geometry': env, 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
         'spatialRel': 'esriSpatialRelIntersects', 'f': 'json'}
    if count:
        q['returnCountOnly'] = 'true'
        return get(f'{BASE}/{band}/MapServer/{layer}/query?' + urllib.parse.urlencode(q)).get('count', 0)
    q.update({'outFields': '*', 'returnGeometry': 'true', 'geometryPrecision': 5})
    n = query(band, layer, env, True)
    if not n:
        return []
    if n > 900:                      # no paging on this server: split the box into four
        w, s_, e, n_ = map(float, env.split(','))
        mx, my = (w + e) / 2, (s_ + n_) / 2
        out = []
        for b in ((w, s_, mx, my), (mx, s_, e, my), (w, my, mx, n_), (mx, my, e, n_)):
            out += query(band, layer, ','.join(f'{x:.5f}' for x in b))
        seen, uniq = set(), []          # a feature crossing a split comes back twice
        for f in out:
            k = json.dumps(f.get('geometry'), sort_keys=True)[:200]
            if k not in seen:
                seen.add(k); uniq.append(f)
        return uniq
    return get(f'{BASE}/{band}/MapServer/{layer}/query?' + urllib.parse.urlencode(q)).get('features', [])


def nm(a, b):
    return math.hypot((a[0] - b[0]) * 60, (a[1] - b[1]) * 60 * math.cos(math.radians(a[0])))


def lines(f):
    g = f.get('geometry') or {}
    return [[[round(p[1], 5), round(p[0], 5)] for p in path] for path in g.get('paths', [])]


def length(L):
    return sum(nm(a, b) for a, b in zip(L, L[1:]))


def thin(L, step=0.03):
    """keep a vertex every ~55 m, and both ends"""
    out = [L[0]]
    for p in L[1:-1]:
        if nm(out[-1], p) >= step:
            out.append(p)
    if len(L) > 1:
        out.append(L[-1])
    return out


def near_any(pts, p, r):
    return any(nm(p, q) < r for q in pts)


SLC = {'breakwater': 'j', 'groyne': 'j', 'mole': 'j', 'training wall': 'j', 'pier': 'd', 'fender': 'f',
       'rip rap': 'r', 'seawall': 'w', 'wharf': 'w', 'revetment': 'r', 'bulkhead': 'w'}


def tile(la, lo):
    env = f'{lo},{la},{lo + 1},{la + 1}'
    res = {'j': [], 'd': [], 'b': [], 'f': [], 'r': [], 'w': [], 'p': []}
    seen = {k: [] for k in res}       # representative points, to drop the approach copy of a harbour feature
    for band, (slc, brg, pyl, bra) in BANDS.items():
        if not query(band, slc, env, True) and not query(band, bra, env, True):
            continue
        for f in query(band, slc, env):
            k = SLC.get((f['attributes'].get('CATSLC') or '').lower())
            if not k:
                continue
            for L in lines(f):
                if len(L) < 2:
                    continue
                n = length(L)
                if k == 'd':
                    if n < 0.022:            # docks under ~40 m: the backyard ones
                        continue
                    mid = L[len(L) // 2]
                    if near_any(seen['d'], mid, 0.01):
                        continue
                    seen['d'].append(mid)
                    res['d'].append([L[0], L[-1], round(n * 1852)])
                    continue
                if k in 'rw' and n < 0.03:
                    continue
                mid = L[len(L) // 2]
                if near_any(seen[k], mid, 0.02):
                    continue
                seen[k].append(mid)
                nm_ = f['attributes'].get('OBJNAM')
                res[k].append({'L': thin(L, 0.03 if k in 'jf' else 0.06), **({'n': nm_} if nm_ else {})})
        brs = []
        for f in query(band, brg, env):
            if 'foot' in (f['attributes'].get('CATBRG') or ''):
                continue
            brs += [(f, L) for L in lines(f)]
        for f in query(band, bra, env):       # most bridges are charted as areas: their long axis is the span
            if 'foot' in (f['attributes'].get('CATBRG') or ''):
                continue
            for R in (f.get('geometry') or {}).get('rings', []):
                P = [[round(p[1], 5), round(p[0], 5)] for p in R]
                if len(P) < 3:
                    continue
                a, c = max(((x, y) for i, x in enumerate(P) for y in P[i + 1:]), key=lambda t: nm(*t))
                n = max(2, int(nm(a, c) / 0.02) + 1)
                brs.append((f, [[round(a[0] + (c[0] - a[0]) * i / (n - 1), 5), round(a[1] + (c[1] - a[1]) * i / (n - 1), 5)] for i in range(n)]))
        for f, L in brs:
            for L in [L]:
                if len(L) < 2 or length(L) < 0.03:
                    continue
                mid = L[len(L) // 2]
                if near_any(seen['b'], mid, 0.03):
                    continue
                seen['b'].append(mid)
                nm_ = f['attributes'].get('OBJNAM')
                res['b'].append({'L': thin(L, 0.04), **({'n': nm_} if nm_ else {})})
        for f in query(band, pyl, env):
            g = f.get('geometry') or {}
            if 'x' in g:
                p = [round(g['y'], 5), round(g['x'], 5)]
                if not near_any(res['p'], p, 0.005):
                    res['p'].append(p)
    if res['p'] and len(res['p']) > 4000:
        res['p'] = res['p'][:4000]
    n = sum(len(v) for v in res.values())
    if n:
        with open(os.path.join(OUT, f'{la}_{lo}.json'), 'w') as fh:
            json.dump({k: v for k, v in res.items() if v}, fh, separators=(',', ':'))
    return n


def main():
    os.makedirs(OUT, exist_ok=True)
    if len(sys.argv) == 3:
        la, lo = int(sys.argv[1]), int(sys.argv[2])
        print(la, lo, tile(la, lo))
        return
    # the US Atlantic (Maine to the Keys) and the Gulf: the 1 degree tiles with a charted inshore spot, reef or place in them
    here = os.path.join(os.path.dirname(__file__), '..', 'data')
    pts = [(r[0], r[1]) for r in json.load(open(os.path.join(here, 'spots.json'), encoding='utf-8'))['rows']]
    pts += [(r[0], r[1]) for r in json.load(open(os.path.join(here, 'places.json'), encoding='utf-8'))['rows']]
    tiles = sorted({(math.floor(a), math.floor(b)) for a, b in pts if 24 <= a < 45.5 and -98 <= b < -66.5})
    if os.environ.get('SKIP_DONE'):
        tiles = [t for t in tiles if not os.path.exists(os.path.join(OUT, f'{t[0]}_{t[1]}.json'))]
    print(len(tiles), 'tiles', flush=True)
    idx = {}
    for la, lo in tiles:
        n = tile(la, lo)
        if n:
            idx[f'{la}_{lo}'] = n
            print(la, lo, n, flush=True)
    for f in os.listdir(OUT):                  # the index lists every tile file, including ones from earlier runs
        if f.endswith('.json') and f != 'index.json':
            idx.setdefault(f[:-5], 1)
    with open(os.path.join(OUT, 'index.json'), 'w') as fh:
        json.dump({'built': time.strftime('%Y-%m-%d'), 'src': 'NOAA ENC Direct', 'tiles': idx}, fh, separators=(',', ':'))


if __name__ == '__main__':
    main()
