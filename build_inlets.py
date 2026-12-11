# Builds data/inlets.json: for every home port in app.js PORTS, which way the open sea is (from ETOPO depths around it)
# and the nearest NOAA tide station. Used by the inlet go/no-go (outlook.js) in the app and in the outlook emails.
#   python build_inlets.py            (only ports not already in data/inlets.json)
#   python build_inlets.py --all
import json, math, re, sys, time, urllib.request, urllib.parse, os

ROOT = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(ROOT, 'app.js'), encoding='utf8').read()
block = src[src.index('const PORTS = ['):src.index('\n];', src.index('const PORTS = ['))]
ports = [(m.group(2), float(m.group(3)), float(m.group(4))) for m in re.finditer(r"\[(['\"])(.+?)\1, (-?[\d.]+), (-?[\d.]+)\]", block)]
out_path = os.path.join(ROOT, 'data', 'inlets.json')
old = json.load(open(out_path, encoding='utf8')) if os.path.exists(out_path) and '--all' not in sys.argv else {}
stations = json.load(open(os.path.join(ROOT, 'data', 'tide_stations.json'), encoding='utf8'))['rows']

import glob, struct, array
GRIDS = []
for jf in glob.glob(os.path.join(ROOT, 'data', 'bathy_*.json')):
    m = json.load(open(jf, encoding='utf8'))
    z = array.array('h'); z.frombytes(open(jf[:-5] + '.bin', 'rb').read())
    GRIDS.append((m, z))
GRIDS.sort(key=lambda g: g[0]['nx'] * g[0]['ny'])   # smallest (most local) first

def grid_for(la, lo):
    for m, z in GRIDS:
        if m['lat0'] + 0.2 <= la <= m['lat0'] + (m['ny'] - 1) * m['dlat'] - 0.2 and m['lon0'] + 0.2 <= lo <= m['lon0'] + (m['nx'] - 1) * m['dlon'] - 0.2:
            return (m, z)
    return None

def depth_at(g, la, lo):
    m, z = g
    j = round((la - m['lat0']) / m['dlat']); i = round((lo - m['lon0']) / m['dlon'])
    if not (0 <= j < m['ny'] and 0 <= i < m['nx']): return None
    return z[j * m['nx'] + i]

def step(la, lo, brg, nm):
    d = nm / 60
    return la + d * math.cos(math.radians(brg)), lo + d * math.sin(math.radians(brg)) / math.cos(math.radians(la))

def near_station(la, lo):
    best, bd = None, 1e9
    for s in stations:
        d = math.hypot(s[1] - la, (s[2] - lo) * math.cos(math.radians(la))) * 60
        if d < bd: bd, best = d, s
    return (best[0], best[3], round(bd, 1)) if best and bd <= 25 else None

# set by hand from the chart: harbours whose way out isn't toward the most deep water (the west side of Cat Island, Eleuthera and
# Acklins, where the sum above points across the island), and ports with no local depth grid. Without a direction, outlook.js
# looks due east, which from Denarau or Grand Cayman is land or the wrong side of the island.
HAND = {'New Bight (Cat Island)': 225, 'Rock Sound (Eleuthera)': 220, "Governor's Harbour (Eleuthera)": 230, 'Spring Point (Acklins)': 250,
        'Clarence Town (Long Island)': 60, 'Maputo': 60, 'Ponta do Ouro': 90, 'George Town (Grand Cayman)': 270, 'Buenaventura': 240,
        'Port Denarau': 250, 'Lautoka': 275, 'Pacific Harbour (Beqa)': 180, 'Suva (Royal Suva Yacht Club)': 180, 'Savusavu': 210,
        'Taveuni (Matei)': 45, "Nuku'alofa (Faua)": 0, "Pangai (Ha'apai)": 270, "Neiafu (Vava'u)": 250, 'Apia': 0, 'Pago Pago': 170}
for name, la, lo in ports:
    if name in HAND and old.get(name, {}).get('sea') != HAND[name]:
        st = near_station(la, lo)
        old[name] = {**old.get(name, {}), 'sea': HAND[name], **({'tide': st[0], 'tideName': st[1], 'tideNm': st[2]} if st else {})}
res = dict(old)
for name, la, lo in ports:
    if name in res: continue
    rows = grid_for(la, lo)
    if not rows: print('skip (no depth grid)', name); continue
    # the middle of the open-water sector: unit vectors of every water point 2-8 nm out, summed (a straight beach -> straight out)
    sx = sy = 0; deep = []
    for b in range(0, 360, 5):
        for nm in (2, 4, 6, 8):
            z = depth_at(rows, *step(la, lo, b, nm))
            if z is not None and z < -5:   # skip shallow sounds and lagoons behind the inlet
                sx += math.sin(math.radians(b)); sy += math.cos(math.radians(b)); deep.append(z)
    if not deep: print('  no sea found near', name); continue
    sea = round(math.degrees(math.atan2(sx, sy)) % 360 / 5) * 5 % 360
    open_frac = len(deep) / (72 * 4)
    st = near_station(la, lo)
    res[name] = {'sea': sea, 'open': round(open_frac, 2), **({'tide': st[0], 'tideName': st[1], 'tideNm': st[2]} if st else {})}
    print(name, res[name], flush=True)
    json.dump(res, open(out_path, 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
json.dump(res, open(out_path, 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print('done', len(res))
