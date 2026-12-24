"""Breakline projected-breaks email (v391). Tyler, 2026-12-19: "detail the projected breaks via an email to me every morning
and night".

Runs in .github/workflows/breaks.yml (started by prefetch.yml about 5 AM and 7 PM Eastern), right after lab_archive.py has
saved the newest full-detail passes. For each study box (OBX, Ocean City, east Florida, Costa Rica Pacific; from v430 also Bermuda,
Southern California, the DR, Isla Mujeres and Guatemala) it:
  - finds the hardest temp breaks in the newest clear hours (2 km hourly GOES-19, cloud-filled from the last 3 hours),
  - projects them to four times of day (morning edition: 9 AM, noon, 3 PM, 6 PM ET; evening: midnight, 3 AM, 6 AM, 9 AM)
    with the trained break mover (uat/break_model.py, retrained by break_train.py) in the areas and leads where it has been
    beating "held in place" on days it had not seen, and held in place everywhere else,
  - finds the hardest colour (chlorophyll) breaks in the newest day of passes,
  - describes each: position, nm and bearing from the nearest inlet, nearest named spot, how hard (F per mile), the water
    on each side, how long, and where it is projected to go,
  - draws one map per box (temps, hardest breaks now in black, projected at the last time in magenta, colour breaks green).
Writes <arch>/breaks/latest.json ({id, subject, html, text}) and the maps; api/daily-recap.js?breaks=1 emails it.
"""
import argparse
import datetime as dt
import json
import math
import os
import re
import sys
from zoneinfo import ZoneInfo

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

sys.path.insert(0, os.path.dirname(__file__))
import proj_lab as PL  # noqa: E402
import break_check as BC  # noqa: E402
import break_model as BM  # noqa: E402

ET = ZoneInfo("America/New_York")
NAMES = {"obx": "OBX (Oregon and Hatteras inlets)", "oc": "Ocean City and the canyons", "ecfl": "East Florida (Miami to Ponce)", "cr": "Costa Rica Pacific",
         "bda": "Bermuda", "cal": "Southern California (San Diego to the Channel Islands)", "dr": "Dominican Republic (Punta Cana and Cap Cana)",
         "imu": "Isla Mujeres and Cancun", "gua": "Guatemala Pacific"}
RAW = "https://raw.githubusercontent.com/tcsudbrink/breakline/archive/breaks/"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def ports():
    s = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    i = s.index("const PORTS")
    blk = s[i:i + 40000]
    # names in single or double quotes ("St. George's" is the only port off Bermuda)
    return [(n1 or n2, float(a), float(b)) for n1, n2, a, b in re.findall(r"""\[(?:'([^']+)'|"([^"]+)"), (-?\d+\.\d+), (-?\d+\.\d+)""", blk)]


def spots():
    try:
        d = json.load(open(os.path.join(REPO, "data", "spots.json"), encoding="utf-8"))
        return [(r[2], r[0], r[1]) for r in d["rows"]]
    except Exception:  # noqa: BLE001
        return []


_BATHY = {}
BATHY = {"cr": "cr", "cal": "cal", "dr": "puntacana", "imu": "cancun", "gua": "chiapas"}   # the rest are on the East Coast file


def depth_grid(bid, g):
    """Depth in metres (negative = water) on g, from the app's own ETOPO files (data/bathy_2m = East Coast, bathy_cr)."""
    n = BATHY.get(bid, "2m")
    if n not in _BATHY:
        m = json.load(open(os.path.join(REPO, "data", f"bathy_{n}.json")))
        z = np.fromfile(os.path.join(REPO, "data", f"bathy_{n}.bin"), dtype="<i2").reshape(m["ny"], m["nx"])
        _BATHY[n] = (m, z)
    m, z = _BATHY[n]
    jj = np.clip(((g.lat - m["lat0"]) / m["dlat"]).round().astype(int), 0, m["ny"] - 1)
    ii = np.clip(((g.lon - m["lon0"]) / m["dlon"]).round().astype(int), 0, m["nx"] - 1)
    return z[np.ix_(jj, ii)].astype(np.float32)


def nm_brg(la1, lo1, la2, lo2):
    y = la2 - la1; x = (lo2 - lo1) * math.cos(math.radians((la1 + la2) / 2))
    d = math.hypot(x, y) * 60
    b = (math.degrees(math.atan2(x, y)) + 360) % 360
    return d, b


def compass(b):
    return ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][int((b + 11.25) // 22.5) % 16]


def dm(v, pos, neg):
    a = abs(v); d = int(a); m = (a - d) * 60
    return f"{d}°{m:05.2f}'{pos if v >= 0 else neg}"


def f_of(c):
    return c * 9 / 5 + 32


def sides(lo, hi, conv, fmt):
    """The two sides of a break as text, low first; a side the satellite could not see says cloud, not nan."""
    if math.isfinite(lo) and math.isfinite(hi) and lo > hi:
        lo, hi = hi, lo
    return tuple(format(conv(v), fmt) if math.isfinite(v) else "cloud" for v in (lo, hi))


# ---------------------------------------------------------------- break segments
def segments(f, g, var, top=3, z=None):
    """The hardest break lines in field f: ridge points in the top 10 %, grouped into connected lines, ranked by
    length x strength. Returns dicts with lat, lon, strength (per mile), length (nm), the two sides, and the points."""
    if f is None or np.isfinite(f).mean() < 0.05:
        return []
    valid = ndimage.binary_erosion(np.isfinite(f), iterations=2)
    fs = PL.gapfill(f)
    fs = ndimage.gaussian_filter(fs, 1.0)
    gy, gx = np.gradient(fs)
    gxm, gym = gx / g.mi_x, gy / g.mi_y
    mag = np.hypot(gxm, gym)
    P, ps = PL.break_points(f, g)
    if len(P) < 15:
        return []
    thr = np.percentile(ps, 90)
    mask = np.zeros(f.shape, bool)
    cx = g.mi_x
    ii = np.clip((P[:, 0] / cx).round().astype(int), 0, g.nx - 1); jj = np.clip((P[:, 1] / g.mi_y).round().astype(int), 0, g.ny - 1)
    hard = ps >= thr
    mask[jj[hard], ii[hard]] = True
    mask &= valid
    if z is not None:
        mask &= z < -10            # sounds, bays and the surf line are left out: the offshore edges are what this is for
    lab, n = ndimage.label(ndimage.binary_dilation(mask, iterations=1))
    out = []
    for k in range(1, n + 1):
        sel = (lab == k) & mask
        cnt = int(sel.sum())
        if cnt < 3:
            continue
        js, is_ = np.nonzero(sel)
        w = mag[js, is_]
        j0, i0 = np.average(js, weights=w), np.average(is_, weights=w)
        jc, ic = int(round(j0)), int(round(i0))
        ux, uy = gx[jc, ic], gy[jc, ic]; nrm = math.hypot(ux, uy) or 1
        ux, uy = ux / nrm, uy / nrm
        def side(sgn):
            jj2 = int(round(jc + sgn * 3 * uy)); ii2 = int(round(ic + sgn * 3 * ux))
            if 0 <= jj2 < g.ny and 0 <= ii2 < g.nx and np.isfinite(f[jj2, ii2]):
                return float(f[jj2, ii2])
            return float("nan")
        hi, lo = side(+1), side(-1)          # gradient points toward the higher value
        length_mi = cnt * (g.mi_x + g.mi_y) / 2
        out.append({"z": float(z[jc, ic]) if z is not None else None, "lat": float(g.lat[0] - j0 * g.step), "lon": float(g.lon[0] + i0 * g.step), "str": float(np.mean(w)),
                    "len_nm": length_mi / 1.15078, "hi": hi, "lo": lo, "score": float(np.sum(w)),
                    "pts": [(float(g.lat[0] - a * g.step), float(g.lon[0] + b * g.step)) for a, b in zip(js, is_)], "var": var})
    out.sort(key=lambda s: -s["score"])
    return out[:top]


def depth_txt(s, bid):
    z = s.get("z")
    if z is None or z >= 0:
        return ""
    ft = -z * 3.281
    return f"{ft:,.0f} ft" if bid == "ecfl" or ft < 300 else f"{ft / 6:,.0f} fm"


def describe(s, P_, SP):
    best = min(P_, key=lambda p: nm_brg(p[1], p[2], s["lat"], s["lon"])[0])
    d, b = nm_brg(best[1], best[2], s["lat"], s["lon"])
    near = ""
    if SP:
        sp = min(SP, key=lambda p: nm_brg(p[1], p[2], s["lat"], s["lon"])[0])
        d2, b2 = nm_brg(sp[1], sp[2], s["lat"], s["lon"])
        near = f"{sp[0]} (on it)" if d2 < 0.6 else f"{d2:.1f} nm {compass(b2)} of {sp[0]}" if d2 < 15 else ""
    return {"pos": f"{dm(s['lat'], 'N', 'S')} {dm(s['lon'], 'E', 'W')}", "from": f"{d:.0f} nm {compass(b)} of {best[0]}", "near": near}


# ---------------------------------------------------------------- map
def ramp(v, lo, hi):
    x = np.clip((v - lo) / max(hi - lo, 1e-6), 0, 1)
    stops = np.array([[30, 40, 140], [40, 110, 200], [60, 190, 200], [170, 220, 90], [250, 200, 50], [230, 90, 40], [160, 20, 40]], float)
    p = x * (len(stops) - 1); i = np.clip(p.astype(int), 0, len(stops) - 2); t = (p - i)[..., None]
    return (stops[i] * (1 - t) + stops[i + 1] * t).astype(np.uint8)


def draw_map(g, field, now_segs, proj_segs, chl_segs, P_, path):
    S = 3
    fin = np.isfinite(field)
    lo, hi = (np.nanpercentile(field, 2), np.nanpercentile(field, 98)) if fin.any() else (0, 1)
    rgb = ramp(np.nan_to_num(field, nan=lo), lo, hi)
    rgb[~fin] = (70, 70, 74)
    im = Image.fromarray(rgb, "RGB").resize((g.nx * S, g.ny * S), Image.NEAREST)
    d = ImageDraw.Draw(im)
    xy = lambda la, lo_: ((lo_ - g.w) / g.step * S, (g.n - la) / g.step * S)
    for segs, col, r in ((chl_segs, (40, 230, 90), 2), (proj_segs, (255, 0, 200), 2), (now_segs, (0, 0, 0), 2)):
        for n, s in enumerate(segs):
            for la, lo_ in s["pts"]:
                x, y = xy(la, lo_); d.ellipse([x - r, y - r, x + r, y + r], fill=col)
            x, y = xy(s["lat"], s["lon"])
            d.text((x + 6, y - 6), str(n + 1), fill=col)
    for n, la, lo_ in P_:
        if g.s <= la <= g.n and g.w <= lo_ <= g.e:
            x, y = xy(la, lo_); d.rectangle([x - 3, y - 3, x + 3, y + 3], fill=(255, 255, 255)); d.text((x + 5, y - 5), n, fill=(255, 255, 255))
    d.rectangle([0, 0, 360, 44], fill=(0, 0, 0))
    d.text((6, 4), f"{f_of(lo):.0f}F", fill=tuple(int(c) for c in ramp(np.array([lo]), lo, hi)[0]))
    d.text((60, 4), f"{f_of(hi):.0f}F", fill=tuple(int(c) for c in ramp(np.array([hi]), lo, hi)[0]))
    d.text((110, 4), "black = hardest temp breaks now", fill=(255, 255, 255))
    d.text((6, 24), "magenta = projected (last time below)   green = colour breaks", fill=(255, 255, 255))
    im.save(path, optimize=True)


# ---------------------------------------------------------------- how the last projections did
def check_section(rec):
    hr = lambda t: f"{t:%a} {t:%I %p}".replace(" 0", " ")
    rows, text = [], ["", "HOW THE LAST PROJECTIONS DID"]
    for bid in NAMES:
        cells = []
        for L in BC.GRADE_LEADS:
            r = BC.newest(rec, bid, L); t = BC.tally(rec, bid, L)
            if not r:
                cells.append("<span style='color:#777'>nothing clear to check yet</span>"); text.append(f"{NAMES[bid]}, {L} h later: nothing clear to check yet"); continue
            T = (PL.P(r["t0"]) + dt.timedelta(hours=L)).astimezone(ET)
            v = [BC.verdict(q) for q in r["g"][str(L)]]
            sofar = f"Of {t['n']} checked in the last 30 days: {t['w1']} within 1 nm, {t['w3']} within 3 nm, typical miss {t['med']:.1f} nm"
            vs = BC.versus(rec, bid, L)
            if vs and vs[0] >= 3:
                sofar += f". Head to head on {vs[0]} emails: new model {vs[1]:.1f} nm, held in place {vs[2]:.1f} nm"
            cells.append(f"<span style='color:#555'>{hr(T)} ET</span><br>" + "<br>".join(f"#{n + 1}: <b style='color:{c}'>{x}</b>" for n, (x, c) in enumerate(v)) + f"<br><span style='color:#777;font-size:12px'>{sofar}</span>")
            text.append(f"{NAMES[bid]}, {L} h later ({hr(T)} ET): " + "; ".join(f"#{n + 1} {x}" for n, (x, _) in enumerate(v)) + f". {sofar}.")
        rows.append(f"<tr style='border-top:1px solid #ddd'><td valign=top><b>{NAMES[bid]}</b></td>" + "".join(f"<td valign=top>{c}</td>" for c in cells) + "</tr>")
    return ("<h3 style='margin:14px 0 4px'>How the last projections did</h3><p style='color:#555;margin:0 0 6px'>The newest projections we could check, 6 and 12 hours after the satellite pass "
            "they came from. The miss is the distance from the projected line to the nearest of the hardest breaks that really showed up. Hit is within 1 nm, about one satellite square.</p>"
            "<table cellpadding=6 style='border-collapse:collapse;font-size:13px'><tr style='text-align:left;color:#555'><th>Area</th><th>6 hours later</th><th>12 hours later</th></tr>"
            + "".join(rows) + "</table>"), text


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch", required=True); ap.add_argument("--edition", default="")
    a = ap.parse_args()
    now = dt.datetime.now(dt.timezone.utc); net = now.astimezone(ET)
    ed = a.edition or ("am" if net.hour < 12 else "pm")
    day0 = net.replace(minute=0, second=0, microsecond=0)
    if ed == "am":
        targets = [day0.replace(hour=h) for h in (9, 12, 15, 18)]
    else:
        base = day0.replace(hour=0) + dt.timedelta(days=1)      # tonight and tomorrow morning's trip: midnight, 3, 6, 9 AM
        targets = [base + dt.timedelta(hours=h) for h in (0, 3, 6, 9)]
    st = PL.Store(a.arch)
    mp = os.path.join(a.arch, "sstproj", "breakmodel.json")
    M = json.load(open(mp)) if os.path.exists(mp) else None
    P_, SP = ports(), spots()
    outdir = os.path.join(a.arch, "breaks"); os.makedirs(outdir, exist_ok=True)
    rid = f"{net:%Y-%m-%d}-{ed}"
    html = [f"<div style='font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:760px'>",
            f"<h2 style='margin:0 0 4px'>Projected breaks, {'morning' if ed == 'am' else 'evening'} {net:%a %b} {net.day}</h2>",
            "<p style='color:#555;margin:0 0 14px'>The hardest temp breaks in the newest clear satellite hours, where they are projected to be "
            "at each time below, and the hardest colour breaks. Strength is degrees F per mile across the break. The track record "
            "line says how often a projected break landed within 3 nautical miles of one of the real hardest breaks, on days the model had not seen.</p>"]
    text = [f"Projected breaks, {'morning' if ed == 'am' else 'evening'} {net:%a %b} {net.day}", ""]
    # how the last projections did: every edition's breaks 6 and 12 h ahead are kept, then measured against the pass that came
    grids = {}
    def grid_of(b):
        if b not in grids:
            gg = PL.Grid(PL.BOXES[b], 0.02); grids[b] = (gg, depth_grid(b, gg))
        return grids[b]
    hist = BC.load(outdir)
    try:
        BC.grade_all(hist, st, grid_of, now)
        ch, ct = check_section(hist)
        html.append(ch); text += ct
    except Exception as e:  # noqa: BLE001
        print("check failed:", e)
    for bid in NAMES:
        g = PL.Grid(PL.BOXES[bid], 0.02)
        hours = st.hours(bid)
        # water = anywhere a pass saw in the last 2 days (so land does not count as cloud); newest hour with a quarter of
        # the water clear, else the clearest of the last 24 hours
        seen = [st.temp(bid, h, g) for h in hours[-48:]]
        water = np.zeros((g.ny, g.nx), bool)
        for x in seen:
            if x is not None:
                water |= np.isfinite(x)
        # Dec 22 (Tyler: "use composites when it's cloudy"): if the newest 3-hour fill sees under a quarter of the water, the
        # 'now' field is a composite: the median of every clear look in the last 24 h, else (still too thin) the newest clear
        # reading of the last 48 h. On 4,436 cloudy hours, Dec 2024-Nov 2026 (scratchpad comp_test.py), 6 h misses fell from
        # 8.3 nm (the old fallback: the newest hour that was clear) to 5.9, 12 h from 9.3 to 6.9, and breaks show on 97% of
        # cloudy runs instead of 83%. Costa Rica was a wash; the East Coast gained most (winter 5.1 -> 3.5 nm at 6 h).
        t0 = None; base = None; mode = "clear"; clear = 0.0; nlooks = 0
        recent = [h for h in hours if (now - PL.P(h)).total_seconds() <= 48 * 3600]
        if recent and water.any():
            t = PL.P(recent[-1])
            back = [st.temp(bid, PL.iso(t - dt.timedelta(hours=i)), g) for i in range(48)]
            fill = PL.stack_fill(back[:3])
            c = 0 if fill is None else (np.isfinite(fill) & water).sum() / water.sum()
            if c >= 0.25:
                t0, base = t, fill
            else:
                looks = [x for x in back[:24] if x is not None and np.isfinite(x).any()]
                if looks:
                    with np.errstate(all="ignore"):
                        import warnings
                        with warnings.catch_warnings():
                            warnings.simplefilter("ignore"); cm = np.nanmedian(np.stack(looks), 0)
                    if (np.isfinite(cm) & water).sum() / water.sum() >= 0.08 and segments(cm, g, "temp", z=depth_grid(bid, g)):
                        t0, base, mode, nlooks = t, cm, "comp24", len(looks)
                if base is None:
                    f48 = PL.stack_fill(back)
                    if f48 is not None and (np.isfinite(f48) & water).sum() / water.sum() >= 0.08:
                        t0, base, mode = t, f48, "new48"
        html.append(f"<h3 style='margin:18px 0 4px;border-top:1px solid #ccc;padding-top:10px'>{NAMES[bid]}</h3>")
        text += ["", NAMES[bid].upper()]
        if base is None:
            html.append("<p>Too cloudy in the last 48 hours to see the breaks.</p>"); text.append("Too cloudy in the last 48 hours to see the breaks."); continue
        clear = (np.isfinite(base) & water).sum() / max(water.sum(), 1)
        t0s = f"{t0.astimezone(ET):%I %p}".lstrip("0")
        age = (now - t0).total_seconds() / 3600
        if age > 6:      # the satellite feed itself is behind, not just cloudy
            msg = f"The newest satellite hour is {age:.0f} h old ({t0s} ET {'yesterday' if t0.astimezone(ET).date() < net.date() else 'today'}); projections this far out have a weak track record."
            html.append(f"<p style='color:#a15c00;margin:0 0 6px'><b>{msg}</b></p>"); text.append(msg)
        if mode == "clear":
            html.append(f"<p style='color:#555;margin:0 0 6px'>Temps from {t0s} ET (2 km hourly satellite, the last 3 hours filled together; {clear:.0%} of the water clear).</p>")
        else:
            what = (f"a 24-hour composite (at each spot, the middle reading of the clear looks in the last {nlooks} satellite hours)" if mode == "comp24"
                    else "the newest clear reading at each spot from the last 48 hours")
            msg = f"Cloudy now, so these breaks come from {what}, up to {t0s} ET." + ("" if bid not in ("obx", "oc", "ecfl") else " In past cloudy spells here this put breaks about a quarter closer than the last clear hour did.")
            html.append(f"<p style='color:#a15c00;margin:0 0 6px'><b>{msg}</b> {clear:.0%} of the water covered.</p>"); text.append(msg)
        Z2 = depth_grid(bid, g)
        now_segs = segments(base, g, "temp", z=Z2)
        # one row per hard break now, with where it is projected to be at each time; breaks that only show up in a
        # projection (two lines merging, a new edge forming) are listed after
        proj = []       # (label, L, method text, track, segs)
        # the trained mover where it has earned it, else held in place (sliding the picture with the currents or the last
        # hours' motion has not beaten holding still: Dec 2026, break_train.py)
        H = BM.Hist(st, bid, g, Z2); memo = {}
        def moved(L):
            if L not in memo:
                try:
                    memo[L] = BM.lines(M, H, t0, L, segments) if M and M.get("feats") == BM.FEATS and L <= 15.5 and bid in BM.BOX else None
                except Exception as e:  # noqa: BLE001
                    print("model failed:", bid, L, e); memo[L] = None
            return memo[L]
        for T in targets:
            Lh = (T.astimezone(dt.timezone.utc) - t0).total_seconds() / 3600
            gs = ((M or {}).get("gate", {}).get(bid, {}).get("6" if Lh <= 9 else "12") or {}) if Lh <= 15.5 else {}
            segs = moved(Lh) if BM.gate(M, bid, Lh) else None
            how = "held in place" if segs is None else "new model"
            w3 = gs.get("w3_held" if segs is None else "w3")
            proj.append((f"{T:%I %p}".lstrip("0"), Lh, how, f"{w3:.0%} within 3 nm" if w3 is not None else "too far ahead for a track record", now_segs if segs is None else segs))
        last_proj = proj[-1][4] if proj else []
        use = {L: BM.gate(M, bid, L) and moved(L) is not None for L in BC.GRADE_LEADS}
        BC.add(hist, rid, bid, t0, {L: "model" if u else "persist" for L, u in use.items()}, {L: moved(L) if u else now_segs for L, u in use.items()},
               {L: now_segs if u else moved(L) for L, u in use.items()})
        rows, extra = [], []
        used = [set() for _ in proj]
        for n, s in enumerate(now_segs):
            ds = describe(s, P_, SP)
            path = []
            for pi, (lbl, Lh, how, trk, segs) in enumerate(proj):
                cand = [(nm_brg(s["lat"], s["lon"], q["lat"], q["lon"]), qi, q) for qi, q in enumerate(segs)]
                cand = [c for c in cand if c[0][0] <= 8]
                if not cand:
                    path.append(f"{lbl}: not expected to stay among the hardest"); continue
                (dd, bb), qi, q = min(cand, key=lambda c: c[0][0]); used[pi].add(qi)
                ch = "" if abs(q["str"] - s["str"]) < 0.15 * s["str"] else (", stronger" if q["str"] > s["str"] else ", weaker")
                path.append(f"{lbl}: {'same spot' if dd < 0.3 else f'{dd:.1f} nm {compass(bb)}'}{ch}")
            rows.append(f"<tr><td valign=top><b>{n + 1}</b></td><td valign=top>{ds['pos']}<br><span style='color:#555'>{ds['from']}{'<br>' + ds['near'] if ds['near'] else ''}</span></td>"
                        f"<td valign=top>{depth_txt(s, bid)}</td><td valign=top>{' / '.join(sides(s['lo'], s['hi'], f_of, '.1f'))}F</td><td valign=top>{s['str'] * 1.8:.1f}F/mi</td><td valign=top>{s['len_nm']:.1f} nm</td>"
                        f"<td valign=top style='font-size:12px'>{'<br>'.join(path)}</td></tr>")
            text.append(f"{n + 1}. {ds['pos']} ({ds['from']}{'; ' + ds['near'] if ds['near'] else ''}) {depth_txt(s, bid)}, {'/'.join(sides(s['lo'], s['hi'], f_of, '.1f'))}F, "
                        f"{s['str'] * 1.8:.1f}F/mi, {s['len_nm']:.1f} nm. Projected: {'; '.join(path)}")
        fresh = []                     # [times, segment]: the same new break at several times is one line
        for pi, (lbl, Lh, how, trk, segs) in enumerate(proj):
            for qi, q in enumerate(segs):
                if qi in used[pi]:
                    continue
                same = next((x for x in fresh if nm_brg(x[1]["lat"], x[1]["lon"], q["lat"], q["lon"])[0] < 4), None)
                if same:
                    if lbl not in same[0]:
                        same[0].append(lbl)
                else:
                    fresh.append([[lbl], q])
        for lbls, q in fresh:
                lbl = ", ".join(lbls)
                ds = describe(q, P_, SP)
                extra.append(f"<li>{lbl}: also expected among the hardest at {ds['pos']} ({ds['from']}), {' / '.join(sides(q['lo'], q['hi'], f_of, '.1f'))}F, {q['str'] * 1.8:.1f}F/mi</li>")
                text.append(f"   also {lbl}: {ds['pos']} ({ds['from']}) {'/'.join(sides(q['lo'], q['hi'], f_of, '.1f'))}F")
        html.append("<table cellpadding=4 style='border-collapse:collapse;font-size:13px'><tr style='text-align:left;color:#555'><th>#</th><th>Where now</th>"
                    "<th>Depth</th><th>Cold / warm</th><th>Hard</th><th>Long</th><th>Projected</th></tr>" + "".join(rows) + "</table>")
        if extra:
            html.append("<ul style='margin:6px 0 0;font-size:13px'>" + "".join(extra) + "</ul>")
        hows = "; ".join(f"{lbl} ({Lh:.0f} h ahead) {how}, {trk}" for lbl, Lh, how, trk, _ in proj)
        html.append(f"<p style='color:#777;font-size:12px;margin:4px 0'>How: {hows}.</p>")
        text.append("   How: " + hows)
        # colour
        days = sorted({(e.get("time") or "")[:10] for k, (p, e) in st.lab.items() if k.startswith(f"{bid}/chl/")})
        gc = PL.Grid(PL.BOXES[bid], 0.04)
        chl, cday = None, None
        for d0 in reversed(days[-3:]):
            c = st.chl_day(bid, d0, gc)
            if c is not None and np.isfinite(c).mean() > 0.05:
                chl, cday = c, d0; break
        csegs = segments(chl, gc, "chl", top=2, z=depth_grid(bid, gc)) if chl is not None else []
        if csegs:
            crow = []
            for n, s in enumerate(csegs):
                ds = describe(s, P_, SP)
                crow.append(f"<li>{ds['pos']} ({ds['from']}{'; ' + ds['near'] if ds['near'] else ''}; {depth_txt(s, bid)}): {' to '.join(sides(s['lo'], s['hi'], lambda v: 10 ** v, '.2f'))} mg/m³ (blue to greener), {s['len_nm']:.0f} nm long</li>")
                text.append(f"   colour #{n + 1}: {ds['pos']} ({ds['from']}) {'-'.join(sides(s['lo'], s['hi'], lambda v: 10 ** v, '.2f'))} mg/m3")
            html.append(f"<p style='margin:8px 0 2px'><b>Colour breaks</b> (passes of {cday}; held in place: moving them has not beaten that yet):</p><ul style='margin:0'>" + "".join(crow) + "</ul>")
        else:
            html.append("<p style='margin:8px 0 2px;color:#555'>Colour: no clear pass in the last 3 days.</p>")
        # map: scale the colour breaks onto the 2 km grid
        png = f"{rid}-{bid}.png"
        draw_map(g, base, now_segs, last_proj, csegs, P_, os.path.join(outdir, png))
        html.append(f"<p><img src='{RAW}{png}' width='560' style='max-width:100%;border:1px solid #ccc' alt='{NAMES[bid]} map'></p>")
        try:
            if BC.draw(st, bid, g, Z2, [(L, BC.newest(hist, bid, L)) for L in BC.GRADE_LEADS], os.path.join(outdir, f"{rid}-{bid}-check.png"), ramp, f_of, ET):
                html.append(f"<p style='margin:8px 0 2px'><b>Last projection against what really came</b></p><p style='margin:0'><img src='{RAW}{rid}-{bid}-check.png' width='740' "
                            f"style='max-width:100%;border:1px solid #ccc' alt='{NAMES[bid]}: projected and real breaks'></p>")
        except Exception as e:  # noqa: BLE001
            print("check map failed:", bid, e)
    html.append("<p style='color:#777;font-size:12px;margin-top:18px'>Projections, not readings. The satellite sees 2 km squares (about 1.2 miles), "
                "so a quarter-mile position is finer than it can confirm. The model is measured against the passes that really came "
                "and retrained about every 6 hours. An area only uses it while it is beating breaks held in place.</p></div>")
    subj = f"Breakline Projected Breaks: {'Morning' if ed == 'am' else 'Evening'} {net:%b} {net.day}"
    json.dump({"id": rid, "subject": subj, "html": "".join(html), "text": "\n".join(text), "at": now.isoformat()},
              open(os.path.join(outdir, "latest.json"), "w"), separators=(",", ":"))
    BC.save(outdir, hist)
    # keep two weeks of maps
    cut = (net - dt.timedelta(days=14)).strftime("%Y-%m-%d")
    for f in os.listdir(outdir):
        if f.endswith(".png") and f[:10] < cut:
            os.remove(os.path.join(outdir, f))
    print(subj, "->", rid)


if __name__ == "__main__":
    main()
