"""How close did the projected breaks land to the breaks the satellite really saw 6 and 12 hours later? (Tyler, 2026-12-21)

grade(): one projected break (its line of points) against the pass that came. Distances are across the water in nautical miles,
from each point of the projected line to the nearest real break, median over the line. Only points where the real pass (with
the hour either side filling cloud holes) was clear count, and at least half the line has to be clear or the break is "cloudy".
  hard  nearest of the hardest 10 % of breaks that really showed up (what the email promises)
  any   nearest break line of any strength the finder keeps (is there still an edge there at all?)
"""
import datetime as dt
import math

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

import proj_lab as PL

NM = 1.15078
GRADE_LEADS = (6, 12)


def actual(st, bid, g, T, z):
    """What really came at T: that hour, holes filled from the hour after, then the hour before."""
    if st.temp(bid, PL.iso(T), g) is None:
        return None
    f = PL.stack_fill([st.temp(bid, PL.iso(T + dt.timedelta(hours=i)), g) for i in (0, 1, -1)])
    if f is None:
        return None
    P, s = PL.break_points(f, g)
    if len(P) < 15:
        return None
    cx = g.step * PL.MI_PER_DEG * math.cos(math.radians((g.s + g.n) / 2))
    ii = np.clip((P[:, 0] / cx).round().astype(int), 0, g.nx - 1); jj = np.clip((P[:, 1] / g.mi_y).round().astype(int), 0, g.ny - 1)
    off = z[jj, ii] < -10
    hard = P[off & (s >= np.percentile(s, 90))]
    if len(hard) < 5:
        return None
    clear = ndimage.binary_erosion(np.isfinite(f), iterations=2)
    return {"f": f, "hard": hard, "any": P[off], "clear": clear, "cx": cx}


def to_mi(pts, g, cx):
    a = np.asarray(pts, float)
    return np.column_stack([(a[:, 1] - g.lon[0]) / g.step * cx, (g.lat[0] - a[:, 0]) / g.step * g.mi_y])


def grade(pts, act, g, shift=(0, 0)):
    """{'hard': nm, 'any': nm} or None when the real pass was cloudy over it."""
    if act is None:
        return None
    xy = to_mi(pts, g, act["cx"]) + np.asarray(shift, float)
    ii = (xy[:, 0] / act["cx"]).round().astype(int); jj = (xy[:, 1] / g.mi_y).round().astype(int)
    ok = (ii >= 0) & (ii < g.nx) & (jj >= 0) & (jj < g.ny)
    ok[ok] = act["clear"][jj[ok], ii[ok]]
    if ok.mean() < 0.5:
        return None
    return {k: float(np.median(cKDTree(act[k]).query(xy[ok])[0])) / NM for k in ("hard", "any")}


# ---------------------------------------------------------------- the record: every edition's projections, graded once the passes come
def record_path(outdir):
    import os
    return os.path.join(outdir, "proj.json")


def load(outdir):
    import json
    import os
    p = record_path(outdir)
    return json.load(open(p)) if os.path.exists(p) else {"v": 1, "runs": []}


def save(outdir, rec, keep_days=30):
    import json
    cut = PL.iso(dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=keep_days))
    rec["runs"] = [r for r in rec["runs"] if r["t0"] >= cut]
    json.dump(rec, open(record_path(outdir), "w"), separators=(",", ":"))


def add(rec, rid, bid, t0, method, by_lead, alt=None):
    """by_lead {6: segments, 12: segments}: what the edition said. One entry per box and base pass. method {6: name, 12: name}.
    alt: the same from the way that was NOT used, graded alongside so the two are always compared on the same passes."""
    t = PL.iso(t0)
    if any(r["bid"] == bid and r["t0"] == t for r in rec["runs"]):
        return
    pack = lambda x: {str(L): [{"lat": round(s["lat"], 4), "lon": round(s["lon"], 4), "pts": [[round(a, 3), round(b, 3)] for a, b in s["pts"]]} for s in segs]
                      for L, segs in x.items() if segs is not None}
    rec["runs"].append({"id": rid, "bid": bid, "t0": t, "m": {str(k): v for k, v in method.items()}, "p": pack(by_lead), "q": pack(alt or {})})


def grade_all(rec, st, grids, now):
    """Fill in r['g'][lead] = one {'hard','any'} or None (cloudy) per projected break, wherever the real pass is in."""
    for r in rec["runs"]:
        g, z = grids(r["bid"])
        for key, L, segs in [("g", L, s) for L, s in r["p"].items()] + [("h", L, s) for L, s in r.get("q", {}).items()]:
            if not segs or L in r.setdefault(key, {}):
                continue
            T = PL.P(r["t0"]) + dt.timedelta(hours=int(L))
            if T + dt.timedelta(hours=2) > now:
                continue
            act = actual(st, r["bid"], g, T, z)
            if act is None and (now - T).total_seconds() < 30 * 3600:
                continue                                   # the pass may still come in with the next archive run
            r[key][L] = [grade(s["pts"], act, g) for s in segs]


def newest(rec, bid, L):
    """The latest edition for this box whose break was clear to check at this lead."""
    c = [r for r in rec["runs"] if r["bid"] == bid and any(r.get("g", {}).get(str(L)) or [])]
    return max(c, key=lambda r: r["t0"]) if c else None


def verdict(q):
    if q is None:
        return "cloudy, can't check", "#777"
    h = q["hard"]
    if h <= 1:
        return f"hit, {h:.1f} nm off", "#0a7a2f"
    if h <= 3:
        return f"close, {h:.1f} nm off", "#a15c00"
    return f"missed, {h:.1f} nm off" + (" (a weaker edge was still there)" if q["any"] <= 1 else ""), "#b00020"


def tally(rec, bid, L):
    q = [x for r in rec["runs"] if r["bid"] == bid for x in r.get("g", {}).get(str(L), []) if x]
    if not q:
        return None
    h = np.array([x["hard"] for x in q])
    return {"n": len(h), "med": float(np.median(h)), "w1": int((h <= 1).sum()), "w3": int((h <= 3).sum())}


def versus(rec, bid, L):
    """New model against held in place, only on editions where both were graded: (editions, typical miss new, held)."""
    a, b, n = [], [], 0
    for r in rec["runs"]:
        g, h = r.get("g", {}).get(str(L)), r.get("h", {}).get(str(L))
        if r["bid"] != bid or not g or not h:
            continue
        x, y = [q["hard"] for q in g if q], [q["hard"] for q in h if q]
        if x and y:
            m = isinstance(r["m"], dict) and r["m"].get(str(L)) == "model"
            a += x if m else y; b += y if m else x; n += 1
    return (n, float(np.median(a)), float(np.median(b))) if n else None


def draw(st, bid, g, z, runs, path, ramp, f_of, tz):
    """Side by side, one panel per lead: the real temps, the hardest real breaks in black, what we projected in magenta."""
    from PIL import Image, ImageDraw, ImageFont
    S = 4; top = 58
    font = ImageFont.load_default(size=17); small = ImageFont.load_default(size=14)
    acts = [(L, r, actual(st, bid, g, PL.P(r["t0"]) + dt.timedelta(hours=L), z)) for L, r in runs if r]
    acts = [a for a in acts if a[2]]
    if not acts:
        return False
    W, H = g.nx * S, g.ny * S
    im = Image.new("RGB", (len(acts) * W + (len(acts) - 1) * 12, H + top), (255, 255, 255))
    d = ImageDraw.Draw(im)
    allv = np.concatenate([a[2]["f"][np.isfinite(a[2]["f"])] for a in acts]); lo, hi = np.percentile(allv, 2), np.percentile(allv, 98)
    for k, (L, r, act) in enumerate(acts):
        x0 = k * (W + 12)
        rgb = ramp(np.nan_to_num(act["f"], nan=lo), lo, hi)
        rgb[~np.isfinite(act["f"])] = (120, 120, 126)
        rgb[(z >= 0)] = (60, 60, 64)
        im.paste(Image.fromarray(rgb, "RGB").resize((W, H), Image.NEAREST), (x0, top))
        T = (PL.P(r["t0"]) + dt.timedelta(hours=L)).astimezone(tz); t0 = PL.P(r["t0"]).astimezone(tz)
        hr = lambda t: f"{t:%a} {t:%I %p}".replace(" 0", " ")
        d.text((x0 + 6, 6), f"{L} hours later: {hr(T)} ET (from the {hr(t0)} pass)", fill=(0, 0, 0), font=font)
        d.text((x0 + 6, 32), f"temps {f_of(lo):.0f}-{f_of(hi):.0f}F   black = real hardest breaks", fill=(0, 0, 0), font=small)
        d.text((x0 + 330, 32), "magenta = projected", fill=(200, 0, 160), font=small)
        d.text((x0 + 480, 32), "grey = cloud", fill=(100, 100, 106), font=small)
        for x, y in act["hard"]:
            px, py = x0 + (x / act["cx"] + 0.5) * S, top + (y / g.mi_y + 0.5) * S
            d.ellipse([px - 3, py - 3, px + 3, py + 3], fill=(0, 0, 0))
        taken = []
        for n, s in enumerate(r["p"][str(L)]):
            for a, b in s["pts"]:
                px, py = x0 + (b - g.w) / g.step * S, top + (g.n - a) / g.step * S
                d.ellipse([px - 2, py - 2, px + 2, py + 2], fill=(255, 0, 200))
            q = r["g"][str(L)][n]
            px, py = x0 + (s["lon"] - g.w) / g.step * S, top + (g.n - s["lat"]) / g.step * S
            t = f"{n + 1}: " + ("cloudy" if q is None else f"{q['hard']:.1f} nm off")
            w = d.textlength(t, font=font); px = min(max(px + 12, x0 + 4), x0 + W - w - 8); py = min(max(py - 40, top + 4), top + H - 26)
            step = 24 if py + 100 < top + H else -24
            for _ in range(4):
                if any(abs(py - y) < 24 and px < x + v + 8 and x < px + w + 8 for x, y, v in taken):
                    py += step
            taken.append((px, py, w))
            d.rectangle([px - 4, py - 2, px + w + 4, py + 20], fill=(255, 255, 255)); d.text((px, py), t, fill=(170, 0, 130), font=font)
    im.quantize(128).save(path, optimize=True)
    return True
