"""v478: capes, points, islands and towns named around every port in app.js, so the chart reads the same everywhere
(data/places.json). OpenStreetMap (ODbL) through build_labels.py's helpers. Ports with no names get everything; ports that
only lack main names get capes and islands. The capes and
islands with the most Wikipedia articles (3 or more) are the main names (rank 1), up to 4 an area.

    python build_names.py
"""
import collections, json, math, re, sys, time, unicodedata, urllib.parse
import build_labels as B

s = open('app.js', encoding='utf-8').read(); i = s.index('const PORTS'); blk = s[i:s.index('];', i)]
PORTS = [(m[0] or m[1], float(m[2]), float(m[3])) for m in re.findall(r"\[(?:'((?:[^'\\]|\\.)*)'|\"([^\"]*)\"),\s*(-?[\d.]+),\s*(-?[\d.]+)\]", blk)]
P = 'data/places.json'; d = json.load(open(P, encoding='utf-8')); rows = d['rows']
HOSTS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
def near(la, lo, r=.8):
    k = math.cos(math.radians(la)); return [x for x in rows if abs(x[0] - la) < r and abs(x[1] - lo) < r / k]
def ask(q):
    for t in range(2):
        for u in HOSTS:
            try: return B.get_json(u, urllib.parse.urlencode({'data': q}).encode(), timeout=120)['elements']
            except Exception as e: last = e; time.sleep(6)
    raise last
latin = lambda t: all(ord(c) < 0x250 or 0x1E00 <= ord(c) < 0x2100 or not c.isalpha() for c in t)
fail = []; LINKS = {}
def sitelinks(ids):
    ids = [i for i in ids if i not in LINKS]
    for a in range(0, len(ids), 50):
        j = B.get_json('https://www.wikidata.org/w/api.php?' + urllib.parse.urlencode({'action': 'wbgetentities', 'ids': '|'.join(ids[a:a + 50]), 'props': 'sitelinks', 'format': 'json'}), timeout=60)
        for i, e in j.get('entities', {}).items(): LINKS[i] = sum(1 for x in e.get('sitelinks', {}) if x.endswith('wiki') and x != 'commonswiki')
        time.sleep(.3)
for n, la, lo in PORTS:
    if -130 < lo < -64 and la > 24.4 and not near(la, lo): pass
    N = [x for x in near(la, lo) if x[3] in ('land', 'island')]
    full = len(N) < 3
    if not full and any(x[4] == 1 for x in N): continue
    k = math.cos(math.radians(la)); bb = f'{la-.8},{lo-.8/k},{la+.8},{lo+.8/k}'
    if lo - .8 / k < -180 or lo + .8 / k > 180: bb = f'{la-.8},{max(-180, lo-.8/k)},{la+.8},{min(180, lo+.8/k)}'
    q = f'''[out:json][timeout:90];(node[natural~"^(cape|peninsula)$"][name]({bb});nwr[place~"^(island|archipelago)$"][name]({bb});'''
    if full: q += f'''node[place~"^(city|town|village)$"][name]({bb});nwr[leisure=marina][name]({bb});nwr[place=islet][name][wikidata]({bb});nwr[natural~"^(bay|strait|reef|shoal)$"][name][wikidata]({bb});'''
    try: E = ask(q + ');out center tags;')
    except Exception as e: print('FAIL', n, e, flush=True); fail.append(n); continue
    wiki = {}
    for e in E:
        t = e.get('tags', {})
        if not t.get('wikidata') or not (t.get('natural') in ('cape', 'peninsula') or t.get('place') in ('island', 'archipelago', 'islet')): continue   # not a town of the same name
        for nm in (t.get('name'), t.get('name:en')):
            if nm: wiki[nm] = t['wikidata'].split(';')[0].strip()
    new = [r for r in B.osm_rows(E) if latin(r[2])]; add = 0
    for r in new:
        ex = [o for o in rows if o[2].lower() == r[2].lower() and B.km(r, o) < 5]
        if ex: continue
        if r[3] in ('land', 'island') and r[4] == 1 : r[4] = 2       # main names are picked below, by the same rule everywhere
        rows.append(r); add += 1
    cand = [x for x in near(la, lo) if x[3] in ('land', 'island') and re.fullmatch(r'Q\d+', wiki.get(x[2], ''))]
    try: sitelinks({wiki[x[2]] for x in cand} and list({wiki[x[2]] for x in cand}))
    except Exception as e: print('wikidata', n, e, flush=True)
    main_ = sorted([x for x in cand if LINKS.get(wiki[x[2]], 0) >= 3], key=lambda x: -LINKS[wiki[x[2]]])
    got = []
    for x in main_:
        if len(got) >= 4: break
        if all(B.km(x, g) > 12 for g in got): x[4] = 1; got.append(x)
    if not got:      # nothing famous here: the nearest proper points and islands, spread out
        for x in sorted([x for x in near(la, lo) if x[3] in ('land', 'island') and re.match(r'(Cabo|Punta|Ponta|Pointe?|Cape|Cap|Isla|Ilha|Île|Head) |.* (Point|Head|Island|Cay|Key)$', x[2])], key=lambda x: (LINKS.get(wiki.get(x[2]), 0) == 0, B.km(x, (la, lo)))):
            if len(got) >= 3: break
            if all(B.km(x, g) > 15 for g in got): x[4] = 1; got.append(x)
    print(n, 'added', add, 'main', [g[2] for g in got], flush=True)
    json.dump(d, open(P, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); time.sleep(1.5)
print('done', len(rows), 'failed', fail)
