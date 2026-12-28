"""v322: draw a day's reported catches onto its morning forecast picture (4 AM ET; 1 AM before Dec 15) (Tyler: one picture per day, picks then results).
usage: python uat/compare_catches.py qa/compare/2026-12-14.json
The json's "catches" list: {"lat": 9.0167, "lon": -84.60, "label": "5 of 5 sails", "by": "who reported it"}. Writes qa/compare/<date>.png."""
import json, math, sys
from PIL import Image, ImageDraw, ImageFont
p = sys.argv[1]; C = json.load(open(p, encoding='utf-8')); V = C['view']
img = Image.open(p.replace('.json', '-am.png')).convert('RGB'); d = ImageDraw.Draw(img)
F = ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf', 14)
my = lambda la: math.log(math.tan(math.pi / 4 + math.radians(la) / 2))
def px(la, lo):
    x = V['x'] + (lo - V['w']) / (V['e'] - V['w']) * V['w_px']
    y = V['y'] + (my(V['n']) - my(la)) / (my(V['n']) - my(V['s'])) * V['h_px']
    return x, y
dots = []; placed = []
for q in C['picks']:                     # the forecast's own tags, about this size on the picture
    X, Y = px(q['lat'], q['lon']); Y += 9 if q['fish'] != 'Sailfish' else 0
    placed.append((X - 40, Y - 12, X + 40, Y + 12))
for q in C.get('trained') or []:          # the trained-model T tags (qa/lschat/trained_picks.py), above or below their dot
    X, Y = px(q['lat'], q['lon']); placed.append((X - 45, Y - 34, X + 45, Y + 34))
for c in C['catches']:
    if c.get('path'):                       # a boat's run with bites along it: a dashed red line
        P = [px(a, b) for a, b in c['path']]
        for (x0, y0), (x1, y1) in zip(P, P[1:]):
            n = max(1, int(math.hypot(x1 - x0, y1 - y0) / 10))
            for i in range(0, n, 2): d.line([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, x0 + (x1 - x0) * (i + 1) / n, y0 + (y1 - y0) * (i + 1) / n], fill='#e8272f', width=5)
    x, y = px(c['lat'], c['lon']); r = 8
    d.ellipse([x - r, y - r, x + r, y + r], fill='#e8272f', outline='white', width=3)
    dots.append((x, y))
# labels: try right, left, below, above (and further out) and keep each one clear of the others, the pick tags, the dots
# and the edges of the map
W, H = img.size; key_top = V['y'] + V['h_px'] - 170
def hit(b, boxes): return any(not (b[2] < o[0] or b[0] > o[2] or b[3] < o[1] or b[1] > o[3]) for o in boxes)
for (x, y), c in zip(dots, C['catches']):
    who = c.get('name') or (c['by'] if str(c.get('by') or '').startswith('Boat ') else '')   # the private results picture: saved contact name, else Boat N
    t = c['label'] + (f" ({who})" if who else ''); w = d.textlength(t, font=F) + 14; h = 22
    best = None
    for dx, dy in [(13, -11), (-13 - w, -11), (-w / 2, 13), (-w / 2, -13 - h), (13, 14), (13, -36), (-13 - w, 14), (-13 - w, -36), (-w / 2, 40), (-w / 2, -40 - h),
                   (13, 40), (-13 - w, 40), (13, -62), (-13 - w, -62), (-w / 2, 66), (-w / 2, -66 - h), (40, 66), (40, -88), (-40 - w, 66), (-40 - w, -88)]:   # farther out, with a leader line
        b = (x + dx, y + dy, x + dx + w, y + dy + h)
        if b[0] < V['x'] + 4 or b[2] > W - 60 or b[1] < 60 or b[3] > key_top: continue
        if not hit(b, placed) and not any(b[0] - 9 < X < b[2] + 9 and b[1] - 9 < Y < b[3] + 9 for X, Y in dots): best = b; break
        best = best or b
    best = best or (x + 13, y - 11, x + 13 + w, y + 11)
    placed.append(best); bx, by = best[0], best[1]
    cx, cy = min(max(x, best[0]), best[2]), min(max(y, best[1]), best[3])
    if abs(cx - x) + abs(cy - y) > 16: d.line([x, y, cx, cy], fill='white', width=2)   # far from its dot: a line back to it
    d.rounded_rectangle([bx, by, bx + w, by + h], radius=11, fill='#e8272f', outline='white', width=2)
    d.text((bx + 7, by + 2), t, font=F, fill='white')
out = p.replace('.json', '.png'); img.save(out); print('saved', out, len(C['catches']), 'catches')
