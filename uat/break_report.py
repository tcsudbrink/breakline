"""Breakline projected-breaks email (v391). Tyler, 2026-12-19: "detail the projected breaks via an email to me every morning
and night".

Runs in .github/workflows/breaks.yml (started by prefetch.yml about 5 AM and 7 PM Eastern), right after lab_archive.py has
saved the newest full-detail passes. For each study box (OBX, Ocean City, east Florida, Costa Rica Pacific) it:
  - finds the hardest temp breaks in the newest clear hours (2 km hourly GOES-19, cloud-filled from the last 3 hours),
  - projects them to four times of day (morning edition: 9 AM, noon, 3 PM, 6 PM ET; evening: midnight, 3 AM, 6 AM, 9 AM)
    with whichever method the break-line lab (uat/proj_lab.py, sstproj/lab.json) has scored best for that box and lead,
  - finds the hardest colour (chlorophyll) breaks in the newest day of passes,
  - describes each: position, nm and bearing from the nearest inlet, nearest named spot, how hard (F per mile), the water
    on each side, how long, and where it is projected to go,
  - draws one map per box (temps, hardest breaks now in black, projected at the last time in magenta, colour breaks green).
Writes <arch>/breaks/latest.json ({id, subject, html, text}) and the maps; api/daily-recap.js?breaks=1 emails it.
"""
import argparse
import datetime as dt
import io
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

ET = ZoneInfo("America/New_York")
NAMES = {"obx": "OBX (Oregon and Hatteras inlets)", "oc": "Ocean City and the canyons", "ecfl": "East Florida (Miami to Ponce)", "cr": "Costa Rica Pacific"}
RAW = "https://raw.githubusercontent.com/tcsudbrink/breakline/archive/breaks/"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def ports():
    s = open(os.path.join(REPO, "app.js"), encoding="utf-8").read()
    i = s.index("const PORTS")
    blk = s[i:i + 40000]
    return [(n, float(a), float(b)) for n, a, b in re.findall(r"\['([^']+)', (-?\d+\.\d+), (-?\d+\.\d+)", blk)]


def spots():
    try:
        d = json.load(open(os.path.join(REPO, "data", "spots.json"), encoding="utf-8"))
        return [(r[2], r[0], r[1]) for r in d["rows"]]
    except Exception:  # noqa: BLE001
        return []


_BATHY = {}


def depth_grid(bid, g):
    """Depth in metres (negative = water) on g, from the app's own ETOPO files (data/bathy_2m = East Coast, bathy_cr)."""
    n = "cr" if bid == "cr" else "2m"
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


# ---------------------------------------------------------------- projection
def method_for(lab, box, L):
    mon = dt.datetime.now(dt.timezone.utc).strftime("%m")
    best = (lab or {}).get("best", {})
    Ls = sorted({int(k.split("|")[3]) for k in best if k.startswith(f"temp|{box}|{mon}|")} or {0})
    if Ls == [0]:
        return "persist", None
    Ln = min(Ls, key=lambda x: abs(x - L))
    b = best.get(f"temp|{box}|{mon}|{Ln}")
    if not b or not b["m"].startswith(("cur", "flow", "mix")):      # yesterday's pass / the luck baseline are not ways to move a break
        return "persist", None
    return b["m"], b


def project(st, bid, g, t0, base, L, m):
    if m == "persist" or L <= 0:
        return base
    cur = st.currents(bid, t0, g)
    cosl = math.cos(math.radians((g.s + g.n) / 2))
    u_px = v_px = None
    if cur is not None:
        u_px = cur[0] * 3600 * L / 1852 / 60 / (g.step * cosl); v_px = cur[1] * 3600 * L / 1852 / 60 / g.step
    fl = None
    if m.startswith(("flow", "mix")):
        old = PL.stack_fill([st.temp(bid, PL.iso(t0 - dt.timedelta(hours=6 + i)), g) for i in range(3)])
        prev = PL.stack_fill([st.temp(bid, PL.iso(t0 - dt.timedelta(hours=i)), g) for i in range(3)])
        fl = PL.flow_px(old, prev, 5, 32) if old is not None and prev is not None else None
    if m.startswith("cur") and u_px is not None:
        k = float(m[3:]); return PL.advect(base, k * u_px, k * v_px)
    if m.startswith("flow") and fl is not None:
        a = float(m[4:]); return PL.advect(base, a * fl[0] * L / 6, a * fl[1] * L / 6)
    if m.startswith("mix") and fl is not None and u_px is not None:
        k = float(m[3:]); return PL.advect(base, 0.5 * (k * u_px + fl[0] * L / 6), 0.5 * (k * v_px + fl[1] * L / 6))
    return base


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
    for bid in ("obx", "oc", "ecfl", "cr"):
        cells = []
        for L in BC.GRADE_LEADS:
            r = BC.newest(rec, bid, L); t = BC.tally(rec, bid, L)
            if not r:
                cells.append("<span style='color:#777'>nothing clear to check yet</span>"); text.append(f"{NAMES[bid]}, {L} h later: nothing clear to check yet"); continue
            T = (PL.P(r["t0"]) + dt.timedelta(hours=L)).astimezone(ET)
            v = [BC.verdict(q) for q in r["g"][str(L)]]
            sofar = f"Of {t['n']} checked in the last 30 days: {t['w1']} within 1 nm, {t['w3']} within 3 nm, typical miss {t['med']:.1f} nm"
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
    lab = None
    lp = os.path.join(a.arch, "sstproj", "lab.json")
    if os.path.exists(lp):
        lab = json.load(open(lp))
    P_, SP = ports(), spots()
    outdir = os.path.join(a.arch, "breaks"); os.makedirs(outdir, exist_ok=True)
    rid = f"{net:%Y-%m-%d}-{ed}"
    html = [f"<div style='font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:760px'>",
            f"<h2 style='margin:0 0 4px'>Projected breaks, {'morning' if ed == 'am' else 'evening'} {net:%a %b} {net.day}</h2>",
            "<p style='color:#555;margin:0 0 14px'>The hardest temp breaks in the newest clear satellite hours, where they are projected to be "
            "at each time below, and the hardest colour breaks. Strength is degrees F per mile across the break. The track record "
            "line says how often, over the last week or so, the hardest break landed within a mile of where it was projected.</p>"]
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
    for bid in ("obx", "oc", "ecfl", "cr"):
        g = PL.Grid(PL.BOXES[bid], 0.02)
        hours = st.hours(bid)
        # water = anywhere a pass saw in the last 2 days (so land does not count as cloud); newest hour with a quarter of
        # the water clear, else the clearest of the last 24 hours
        seen = [st.temp(bid, h, g) for h in hours[-48:]]
        water = np.zeros((g.ny, g.nx), bool)
        for x in seen:
            if x is not None:
                water |= np.isfinite(x)
        t0 = None; base = None; best = (0, None, None)
        recent = [h for h in hours if (now - PL.P(h)).total_seconds() <= 24 * 3600]
        for h in reversed(recent):
            t = PL.P(h)
            fill = PL.stack_fill([st.temp(bid, PL.iso(t - dt.timedelta(hours=i)), g) for i in range(3)])
            if fill is None or not water.any():
                continue
            c = (np.isfinite(fill) & water).sum() / water.sum()
            if c >= 0.25:
                best = (c, t, fill); break
            if c > best[0]:
                best = (c, t, fill)
        if best[0] >= 0.08:
            _, t0, base = best
        html.append(f"<h3 style='margin:18px 0 4px;border-top:1px solid #ccc;padding-top:10px'>{NAMES[bid]}</h3>")
        text += ["", NAMES[bid].upper()]
        if base is None:
            html.append("<p>Too cloudy in the last 24 hours to see the breaks.</p>"); text.append("Too cloudy in the last 24 hours to see the breaks."); continue
        clear = (np.isfinite(base) & water).sum() / max(water.sum(), 1)
        Z2 = depth_grid(bid, g)
        now_segs = segments(base, g, "temp", z=Z2)
        t0s = f"{t0.astimezone(ET):%I %p}".lstrip("0")
        age = (now - t0).total_seconds() / 3600
        if age > 6:
            msg = f"Clouds since {t0s} ET {'yesterday' if t0.astimezone(ET).date() < net.date() else 'today'} ({age:.0f} h ago), so these are the last hard breaks the satellite saw; projections this far out have a weak track record."
            html.append(f"<p style='color:#a15c00;margin:0 0 6px'><b>{msg}</b></p>"); text.append(msg)
        html.append(f"<p style='color:#555;margin:0 0 6px'>Temps from {t0s} ET (2 km hourly satellite, the last 3 hours filled together; {clear:.0%} of the water clear).</p>")
        # one row per hard break now, with where it is projected to be at each time; breaks that only show up in a
        # projection (two lines merging, a new edge forming) are listed after
        proj = []       # (label, L, method text, track, segs)
        # one method for the whole edition (the lab's pick for the middle of it), so a break's path doesn't jump about
        # because a different method won at the next lead
        Lmid = (targets[len(targets) // 2].astimezone(dt.timezone.utc) - t0).total_seconds() / 3600
        m, _ = method_for(lab, bid, Lmid)
        for T in targets:
            Lh = (T.astimezone(dt.timezone.utc) - t0).total_seconds() / 3600
            rec = (lab or {}).get("rec", {}).get(f"temp|{bid}|{dt.datetime.now(dt.timezone.utc):%m}|{min(PL.LEADS, key=lambda x: abs(x - Lh))}|{m}")
            segs = segments(project(st, bid, g, t0, base, Lh, m), g, "temp", z=Z2)
            how = "held in place" if m == "persist" else f"moved with the forecast currents at {m[3:]}x" if m.startswith("cur") else \
                "moved the way the satellite saw it moving" if m.startswith("flow") else "moved half with currents, half with the motion the satellite saw"
            proj.append((f"{T:%I %p}".lstrip("0"), Lh, how, f"{rec['w1']:.0%} within 1 mile" if rec else "no track record yet", segs))
        last_proj = proj[-1][4] if proj else []
        BC.add(hist, rid, bid, t0, m, {L: segments(project(st, bid, g, t0, base, L, m), g, "temp", z=Z2) for L in BC.GRADE_LEADS})
        rows, extra = [], []
        used = [set() for _ in proj]
        for n, s in enumerate(now_segs):
            ds = describe(s, P_, SP)
            path = []
            for pi, (lbl, Lh, how, trk, segs) in enumerate(proj):
                cand = [(nm_brg(s["lat"], s["lon"], q["lat"], q["lon"]), qi, q) for qi, q in enumerate(segs)]
                cand = [c for c in cand if c[0][0] <= 8]
                if not cand:
                    path.append(f"{lbl}: fades"); continue
                (dd, bb), qi, q = min(cand, key=lambda c: c[0][0]); used[pi].add(qi)
                ch = "" if abs(q["str"] - s["str"]) < 0.15 * s["str"] else (", stronger" if q["str"] > s["str"] else ", weaker")
                path.append(f"{lbl}: {'same spot' if dd < 0.3 else f'{dd:.1f} nm {compass(bb)}'}{ch}")
            rows.append(f"<tr><td valign=top><b>{n + 1}</b></td><td valign=top>{ds['pos']}<br><span style='color:#555'>{ds['from']}{'<br>' + ds['near'] if ds['near'] else ''}</span></td>"
                        f"<td valign=top>{depth_txt(s, bid)}</td><td valign=top>{' / '.join(sides(s['lo'], s['hi'], f_of, '.1f'))}F</td><td valign=top>{s['str'] * 1.8:.1f}F/mi</td><td valign=top>{s['len_nm']:.1f} nm</td>"
                        f"<td valign=top style='font-size:12px'>{'<br>'.join(path)}</td></tr>")
            text.append(f"{n + 1}. {ds['pos']} ({ds['from']}{'; ' + ds['near'] if ds['near'] else ''}) {depth_txt(s, bid)}, {'/'.join(sides(s['lo'], s['hi'], f_of, '.1f'))}F, "
                        f"{s['str'] * 1.8:.1f}F/mi, {s['len_nm']:.1f} nm. Projected: {'; '.join(path)}")
        for pi, (lbl, Lh, how, trk, segs) in enumerate(proj):
            for qi, q in enumerate(segs):
                if qi in used[pi]:
                    continue
                ds = describe(q, P_, SP)
                extra.append(f"<li>{lbl}: a new hard break at {ds['pos']} ({ds['from']}), {' / '.join(sides(q['lo'], q['hi'], f_of, '.1f'))}F, {q['str'] * 1.8:.1f}F/mi</li>")
                text.append(f"   new by {lbl}: {ds['pos']} ({ds['from']}) {'/'.join(sides(q['lo'], q['hi'], f_of, '.1f'))}F")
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
                "so a quarter-mile position is finer than it can confirm. Methods and scores come from the break-line lab, which re-scores "
                "every projection against the pass that really came, every 6 hours.</p></div>")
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
