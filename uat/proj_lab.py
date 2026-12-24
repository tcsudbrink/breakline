"""Breakline projection lab (v390): how close do projected temp breaks and color (chlorophyll) breaks land to where the real
ones show up?

Tyler, 2026-12-19: "make a model behind the scenes that compares the future hourly projections to what actually comes so we
can recursively get better ... accurate at the very specific level for the temperature breaks ... correctly identify where
the hardest temperature and color breaks will be. Ideally within .25 miles of location."

What it does, per study box (OBX, Ocean City, east Florida, Costa Rica Pacific):
  1. Reads the hourly GOES-19 water temps (archive branch goes/ at 4 km since Nov 24, lab/ at 2 km since Dec 19) and the
     daily chlorophyll passes (VIIRS NOAA-20/21, OLCI 3A/3B) and daily Copernicus currents (lab/).
  2. For each base hour and lead (3-24 h), projects the temp field with every candidate method:
       persist        the base pass as it is
       cur<k>         moved with the Copernicus surface currents at k x their speed (k = 0.1 ... 1)
       flow<a>        moved with the motion the satellite itself saw over the previous 6 h (optical flow between the
                      cloud-filled passes), at a x that speed
       mix<k>         half currents, half seen motion
     The base is a cloud-filled stack of the last 3 hours, so one noisy pass does not throw the lines.
  3. Finds the break LINES in the projection and in the pass that really came: ridges of the temp gradient (non-max
     suppressed, so a front is a line, not a band), placed to a fraction of a pixel along the gradient, only where both
     fields are clear and away from cloud edges. "Hardest" = the strongest 10% of break points in the box.
  4. Scores each method: miss distance in miles from each projected hard-break point to the nearest real break line (and the
     other way), median, and the share within 0.25 / 0.5 / 1 / 2 miles.
  Colour: the same with log10(chlorophyll), merged per day across the four sensors, projected 24 h.

Results go to <out>/lab-rows.jsonl (one row per base x lead x method) and <out>/lab-summary.md. With --state it also folds the
scores into a running record (newer runs count more) keyed by box, month and lead, so the season is part of the key as the
record grows. Usage:
  python uat/proj_lab.py --arch <archive checkout> --out <dir> [--boxes obx,oc,ecfl,cr] [--days 30] [--state state.json]
"""
import argparse
import datetime as dt
import glob
import io
import json
import math
import os
import sys
import time

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

BOXES = {   # s, n, w, e, zone
    "obx": (34.0, 37.0, -76.5, -73.5, "east"),
    "oc": (37.0, 39.5, -75.5, -72.5, "east"),
    "ecfl": (25.5, 30.0, -81.0, -79.0, "east"),
    "cr": (8.0, 11.5, -87.5, -84.5, "cr"),
    # v430 (Tyler, Dec 24: "can you please do that for Bermuda, California, the DR, Isla Mujeres, Guatemala as well?")
    "bda": (30.8, 33.8, -66.2, -63.2, "east"),
    "cal": (31.5, 34.5, -120.5, -117.0, "cal"),
    "dr": (17.5, 20.3, -70.5, -67.5, "puntacana"),
    "imu": (20.0, 23.0, -87.5, -85.0, "cancun"),
    "gua": (11.8, 14.6, -93.0, -90.0, "chiapas"),
}
ENC = {"sst": (-2.0, 34.0, False), "chl": (0.01, 50.0, True), "cur": (-2.5, 2.5, False)}
LEADS = [1, 3, 6, 9, 12, 18, 24]
OPT = {"base": "single", "truth": "single", "fw": 6, "ens": False, "src": "all", "hard": 90, "mixw": 0.5, "pts": False}   # experiment switches (--opt key=val)
KS = [0.1, 0.25, 0.4, 0.6, 1.0]
AS = [0.5, 1.0]
MI_PER_DEG = 69.05


def png(path):
    return np.asarray(Image.open(path).convert("L"))


def decode(a, enc):
    lo, hi, lg = ENC[enc]
    if lg:
        lo, hi = math.log10(lo), math.log10(hi)
    v = lo + (a.astype(np.float32) - 1) / 254 * (hi - lo)
    v[a <= 1] = np.nan
    if enc == "sst":
        v[a >= 255] = np.nan      # pinned at the 34 C ceiling: bad retrievals (seen off Costa Rica on hot afternoons), not water
    return v          # sst in C; chl stays log10


class Grid:
    """A box on a regular lat/lon grid, rows north->south (as the PNGs are)."""
    def __init__(self, box, step):
        s, n, w, e = box[:4]
        self.s, self.n, self.w, self.e, self.step = s, n, w, e, step
        self.ny, self.nx = int(round((n - s) / step)), int(round((e - w) / step))
        self.lat = n - (np.arange(self.ny) + 0.5) * step
        self.lon = w + (np.arange(self.nx) + 0.5) * step
        self.mi_x = step * MI_PER_DEG * math.cos(math.radians((s + n) / 2))
        self.mi_y = step * MI_PER_DEG

    def sample(self, arr, ent):
        """Nearest/bilinear-free resample of a source PNG grid onto this grid (sources are 0.02-0.06 deg)."""
        lat0, dlat, lon0, dlon = ent["lat0"], abs(ent["dlat"]), ent["lon0"], ent["dlon"]
        jj = ((lat0 - self.lat) / dlat).astype(int)
        ii = ((self.lon - lon0) / dlon).astype(int)
        ok_j = (jj >= 0) & (jj < arr.shape[0]); ok_i = (ii >= 0) & (ii < arr.shape[1])
        out = np.full((self.ny, self.nx), np.nan, np.float32)
        sub = arr[np.clip(jj, 0, arr.shape[0] - 1)][:, np.clip(ii, 0, arr.shape[1] - 1)]
        out[np.ix_(ok_j, ok_i)] = sub[np.ix_(ok_j, ok_i)]
        return out


# ---------------------------------------------------------------- data
class Store:
    def __init__(self, arch):
        self.arch, self.cache = arch, {}
        self.goes, self.lab = {}, {}
        for ip in glob.glob(os.path.join(arch, "goes", "*", "index.json")):
            d = os.path.dirname(ip)
            for k, e in json.load(open(ip))["items"].items():
                if e.get("file"):
                    self.goes[k] = (os.path.join(d, e["file"]), e)
        for ip in glob.glob(os.path.join(arch, "lab", "*", "index.json")):
            d = os.path.dirname(ip)
            for k, e in json.load(open(ip))["items"].items():
                if e.get("file"):
                    self.lab[k] = (os.path.join(d, e["file"]), e)

    def hours(self, bid):
        z = BOXES[bid][4]
        hs = set() if OPT["src"] == "lab" else {k.split("/")[-1] for k in self.goes if k.startswith(f"{z}/goes/")}
        hs |= {k.split("/")[-1] for k in self.lab if k.startswith(f"{bid}/goes/")}
        return sorted(hs)

    def temp(self, bid, hour, g):
        key = ("t", bid, hour, g.step)
        if key in self.cache:
            return self.cache[key]
        src = self.lab.get(f"{bid}/goes/{hour}") or (None if OPT["src"] == "lab" else self.goes.get(f"{BOXES[bid][4]}/goes/{hour}"))
        v = None
        if src:
            try:
                v = g.sample(decode(png(src[0]), "sst"), src[1])
            except Exception:  # noqa: BLE001
                v = None
        self.cache[key] = v
        return v

    def chl_day(self, bid, day, g):
        key = ("c", bid, day, g.step)
        if key in self.cache:
            return self.cache[key]
        vs = []
        for sat in ("n20", "n21", "s3a", "s3b"):
            for k, (p, e) in self.lab.items():
                if k.startswith(f"{bid}/chl/{sat}/") and (e.get("time") or "")[:10] == day:
                    vs.append(g.sample(decode(png(p), "chl"), e))
        v = None
        if vs:
            with np.errstate(all="ignore"):
                v = np.nanmean(np.stack(vs), 0)
            if not np.isfinite(v).any():
                v = None
        self.cache[key] = v
        return v

    def currents(self, bid, t, g):
        """Daily Copernicus u, v (m/s) nearest in time to t (datetime), on g. None if we have no day within 36 h."""
        best = None
        for k, (p, e) in self.lab.items():
            if k.startswith(f"{bid}/cur/cmu/"):
                tt = dt.datetime.fromisoformat(e["time"].replace("Z", "+00:00"))
                d = abs((tt - t).total_seconds())
                if d < 36 * 3600 and (best is None or d < best[0]):
                    best = (d, k)
        if not best:
            return None
        key = ("u", best[1], g.step)
        if key not in self.cache:
            ku = best[1]; kv = ku.replace("/cmu/", "/cmv/")
            if kv not in self.lab:
                self.cache[key] = None
            else:
                u = g.sample(decode(png(self.lab[ku][0]), "cur"), self.lab[ku][1])
                v = g.sample(decode(png(self.lab[kv][0]), "cur"), self.lab[kv][1])
                self.cache[key] = (np.nan_to_num(u), np.nan_to_num(v))
        return self.cache[key]


# ---------------------------------------------------------------- fields
def stack_med(fields):
    """Median of the clear values across passes (noise down, but a moving front smears a little)."""
    fs = [f for f in fields if f is not None]
    if not fs:
        return None
    with np.errstate(all="ignore"):
        v = np.nanmedian(np.stack(fs), 0)
    return v if np.isfinite(v).any() else None


def stack_fill(fields):
    """Newest-first stack of passes -> one field: newest clear value per cell (a cloud-filled base)."""
    out = None
    for f in fields:
        if f is None:
            continue
        if out is None:
            out = f.copy()
        else:
            m = np.isnan(out) & ~np.isnan(f); out[m] = f[m]
    return out


def gapfill(f):
    """Fill NaN by nearest valid value (for motion estimation only, never scored)."""
    m = np.isnan(f)
    if m.all():
        return None
    idx = ndimage.distance_transform_edt(m, return_distances=False, return_indices=True)
    return f[tuple(idx)]


def edge_weight(t, g, km=6.0):
    """0..1: 1 on and near the hardest tenth of the temp breaks, fading to 0 about km away (where colour is held)."""
    if t is None or np.isfinite(t).mean() < 0.15:
        return None
    fs = gapfill(t)
    if fs is None:
        return None
    gy, gx = np.gradient(ndimage.gaussian_filter(fs, 1.0)); m = np.hypot(gx / g.mi_x, gy / g.mi_y)
    m[~np.isfinite(t)] = np.nan
    if not np.isfinite(m).any():
        return None
    hard = (m >= np.nanpercentile(m, 90)).astype(np.float32)
    r = km / 1.609 / g.mi_y
    return np.clip(ndimage.gaussian_filter(ndimage.maximum_filter(hard, max(1, int(round(r)))), max(0.5, r / 2)) * 2, 0, 1)


def blend(a, b, w):
    """w*a + (1-w)*b where both are clear, else whichever is."""
    out = np.where(np.isfinite(a) & np.isfinite(b), w * a + (1 - w) * b, np.where(np.isfinite(b), b, a))
    return out.astype(np.float32)


def advect(f, u_px, v_px):
    """Semi-Lagrangian: value at x comes from x - (u, v) (pixels; u east, v north). Rows run north->south."""
    ny, nx = f.shape
    X, Y = np.meshgrid(np.arange(nx, dtype=np.float32), np.arange(ny, dtype=np.float32))
    mx = (X - u_px).astype(np.float32); my = (Y + v_px).astype(np.float32)
    src = np.nan_to_num(f, nan=-999).astype(np.float32)
    out = cv2.remap(src, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=-999)
    nanm = cv2.remap(np.isnan(f).astype(np.float32), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=1)
    out[(nanm > 1e-6) | (out < -900)] = np.nan       # any share of a cloud/land cell taints it (0.01 let -999 leak in on tiny moves)
    return out


def flow_px(a, b, lo, hi):
    """Motion (pixels, u east / v north) from field a to field b via DIS optical flow on the gap-filled fields."""
    fa, fb = gapfill(a), gapfill(b)
    if fa is None or fb is None:
        return None
    q = lambda f: np.clip((f - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    fl = dis.calc(q(fa), q(fb), None)
    fl = cv2.GaussianBlur(fl, (0, 0), 3)           # smooth: one cloud edge should not drive the field
    return fl[..., 0], -fl[..., 1]


# ---------------------------------------------------------------- break lines
def break_points(f, g, smooth=1.0, valid_erode=2):
    """Ridge points of |grad f| (non-max suppressed along the gradient), sub-pixel. Returns (xy_miles Nx2, strength N)."""
    if f is None:
        return np.zeros((0, 2)), np.zeros(0)
    valid = ~np.isnan(f)
    valid = ndimage.binary_erosion(valid, iterations=valid_erode)
    fs = gapfill(f)
    if fs is None:
        return np.zeros((0, 2)), np.zeros(0)
    fs = ndimage.gaussian_filter(fs, smooth)
    gy, gx = np.gradient(fs)               # per pixel; gy along rows (south-ward)
    gx = gx / g.mi_x; gy = gy / g.mi_y      # per mile
    mag = np.hypot(gx, gy)
    ny, nx = f.shape
    # direction of the gradient in pixel units
    ux = np.divide(gx * g.mi_x, mag * g.mi_x, out=np.zeros_like(mag), where=mag > 0)
    uy = np.divide(gy * g.mi_y, mag * g.mi_y, out=np.zeros_like(mag), where=mag > 0)
    X, Y = np.meshgrid(np.arange(nx, dtype=np.float32), np.arange(ny, dtype=np.float32))
    m32 = mag.astype(np.float32)
    ahead = cv2.remap(m32, (X + ux).astype(np.float32), (Y + uy).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    behind = cv2.remap(m32, (X - ux).astype(np.float32), (Y - uy).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    ridge = valid & (mag >= ahead) & (mag > behind)
    vals = mag[ridge]
    if vals.size < 20:
        return np.zeros((0, 2)), np.zeros(0)
    floor = np.nanpercentile(mag[valid], 75)       # ridge must be a real break, not noise
    keep = ridge & (mag >= floor)
    jj, ii = np.nonzero(keep)
    a, b, c = behind[jj, ii], mag[jj, ii], ahead[jj, ii]
    den = a - 2 * b + c
    off = np.where(np.abs(den) > 1e-12, 0.5 * (a - c) / den, 0.0).clip(-0.5, 0.5)   # parabola peak along the gradient
    xs = (ii + off * ux[jj, ii]) * g.step * MI_PER_DEG * math.cos(math.radians((g.s + g.n) / 2))
    ys = (jj + off * uy[jj, ii]) * g.mi_y
    return np.column_stack([xs, ys]), mag[jj, ii]


def hard_pts(f, g, valid=None):
    P_, ps = break_points(f if valid is None else np.where(valid, f, np.nan), g)
    if len(P_) < 15:
        return np.zeros((0, 2))
    return P_[ps >= np.percentile(ps, OPT["hard"])]


def score_pts(ph, truth, g, valid_pred):
    """Like score(), for projected break POINTS: keep the ones that land where the real pass is clear."""
    T, ts = break_points(np.where(valid_pred, truth, np.nan), g)
    if len(T) < 15 or len(ph) < 5:
        return None
    th = T[ts >= np.percentile(ts, OPT["hard"])]
    cx = g.step * MI_PER_DEG * math.cos(math.radians((g.s + g.n) / 2))
    ii = np.clip((ph[:, 0] / cx).astype(int), 0, g.nx - 1); jj = np.clip((ph[:, 1] / g.mi_y).astype(int), 0, g.ny - 1)
    ph = ph[valid_pred[jj, ii]]
    if len(ph) < 5 or len(th) < 5:
        return None
    d = np.concatenate([cKDTree(th).query(ph)[0], cKDTree(ph).query(th)[0]])
    return {"n": int(len(d)), "med": float(np.median(d)), "mean": float(np.mean(d)),
            "w025": float((d <= 0.25).mean()), "w05": float((d <= 0.5).mean()), "w1": float((d <= 1).mean()), "w2": float((d <= 2).mean())}


def move_pts(pts, u_px, v_px, g):
    """Move break points by a displacement field (pixels, u east / v north)."""
    cx = g.step * MI_PER_DEG * math.cos(math.radians((g.s + g.n) / 2))
    ii = np.clip((pts[:, 0] / cx).astype(int), 0, g.nx - 1); jj = np.clip((pts[:, 1] / g.mi_y).astype(int), 0, g.ny - 1)
    u = u_px[jj, ii] if np.ndim(u_px) else np.full(len(pts), u_px); v = v_px[jj, ii] if np.ndim(v_px) else np.full(len(pts), v_px)
    return np.column_stack([pts[:, 0] + u * cx, pts[:, 1] - v * g.mi_y])


def score(pred, truth, g, both_valid):
    """Miss distance of projected hard-break points to the real break lines, within the area both fields cover."""
    P, ps = break_points(np.where(both_valid, pred, np.nan), g)
    T, ts = break_points(np.where(both_valid, truth, np.nan), g)
    if len(P) < 15 or len(T) < 15:
        return None
    ph = P[ps >= np.percentile(ps, OPT["hard"])]
    th = T[ts >= np.percentile(ts, OPT["hard"])]
    if len(ph) < 5 or len(th) < 5:
        return None
    d1, _ = cKDTree(th).query(ph)         # projected hardest breaks -> nearest real hardest break
    d2, _ = cKDTree(ph).query(th)         # and the other way, so a projection can't win by drawing breaks everywhere
    d = np.concatenate([d1, d2])
    da, _ = cKDTree(T).query(ph)          # softer question: is there still A real break line where we said the hard one is?
    return {"n": int(len(d)), "med": float(np.median(d)), "mean": float(np.mean(d)),
            "w025": float((d <= 0.25).mean()), "w05": float((d <= 0.5).mean()), "w1": float((d <= 1).mean()), "w2": float((d <= 2).mean()),
            "a_med": float(np.median(da)), "a_w05": float((da <= 0.5).mean()), "a_w1": float((da <= 1).mean())}


# ---------------------------------------------------------------- the run
def iso(t):
    return t.strftime("%Y-%m-%dT%H:00:00Z")


def P(h):
    return dt.datetime.fromisoformat(h.replace("Z", "+00:00"))


def run_temp(st, bid, g, hours, base_every, rows, max_bases):
    hs = set(hours)
    bases = [h for h in hours if P(h).hour % base_every == 0]
    if max_bases:
        bases = bases[-max_bases:]
    secs = 3600.0
    for b in bases:
        t0 = P(b)
        prev = [st.temp(bid, iso(t0 - dt.timedelta(hours=i)), g) for i in range(3)]
        base = {"fill": stack_fill, "med": stack_med, "single": lambda f: f[0]}[OPT["base"]](prev)
        if base is None or np.isfinite(base).mean() < 0.15:
            continue
        # seen motion: last 6 h (cloud-filled 3-h stacks at t0-6 and t0)
        FW = int(OPT["fw"])
        old = stack_fill([st.temp(bid, iso(t0 - dt.timedelta(hours=FW + i)), g) for i in range(3)])
        fl = flow_px(old, stack_fill(prev), 5, 32) if old is not None and np.isfinite(old).mean() > 0.15 else None
        cur = st.currents(bid, t0, g)
        hp = None
        if prev[0] is not None:
            h0 = hard_pts(prev[0], g)
            others = [hard_pts(x, g) for x in prev[1:] if x is not None]
            others = [o for o in others if len(o)]
            if len(h0) and others:
                near = np.zeros(len(h0), bool)
                for o in others:
                    near |= cKDTree(o).query(h0)[0] <= 1.0
                hp = h0[near]
        for L in LEADS:
            th = iso(t0 + dt.timedelta(hours=L))
            if th not in hs:
                continue
            truth = st.temp(bid, th, g)
            if OPT["truth"] == "med3" and truth is not None:     # what really came, as the median of the hour either side
                truth = stack_med([truth, st.temp(bid, iso(t0 + dt.timedelta(hours=L - 1)), g), st.temp(bid, iso(t0 + dt.timedelta(hours=L + 1)), g)])
            if truth is None or np.isfinite(truth).mean() < 0.1:
                continue
            preds = {"persist": base}
            stale = stack_fill([st.temp(bid, iso(t0 + dt.timedelta(hours=L - 96 - i)), g) for i in range(3)])
            if stale is not None:
                preds["chance"] = stale       # 4 days stale: the score a projection gets by luck
            if cur is not None:
                u_px = cur[0] * secs * L / 1852 / 60 / (g.step * math.cos(math.radians((g.s + g.n) / 2)))   # m -> deg -> px
                v_px = cur[1] * secs * L / 1852 / 60 / g.step
                for k in KS:
                    preds[f"cur{k}"] = advect(base, k * u_px, k * v_px)
            if fl is not None:
                for a in AS:
                    preds[f"flow{a}"] = advect(base, a * fl[0] * L / FW, a * fl[1] * L / FW)
                if cur is not None:
                    for k in (0.25, 0.4):
                        preds[f"mix{k}"] = advect(base, 0.5 * (k * u_px + fl[0] * L / FW), 0.5 * (k * v_px + fl[1] * L / FW))
            # same hour yesterday: the afternoon warm-up makes and erases skin breaks, so the pass 24 h before the target
            # may match its time of day better than the newest pass does
            if L < 24:
                yd = st.temp(bid, iso(t0 + dt.timedelta(hours=L - 24)), g)
                if yd is not None and np.isfinite(yd).mean() > 0.1:
                    preds["yday"] = yd
                    if cur is not None:
                        f24 = 24 / L
                        preds["yday_cur0.25"] = advect(yd, 0.25 * u_px * f24, 0.25 * v_px * f24)
            if OPT["ens"]:      # ensemble: average the fields of the plain methods, then find the breaks in that
                parts = [preds.get(m) for m in ("persist", "cur0.25", "flow0.5")]
                parts = [x for x in parts if x is not None]
                if len(parts) >= 2:
                    with np.errstate(all="ignore"):
                        preds["ens"] = np.nanmean(np.stack(parts), 0)
            valid = np.isfinite(truth)
            for name, p in preds.items():
                bv = valid & np.isfinite(p)
                if bv.mean() < 0.08:
                    continue
                s = score(p, truth, g, bv)
                if s:
                    rows.append({"var": "temp", "box": bid, "base": b, "lead": L, "m": name, "step": g.step, "paired": cur is not None, **s})
            # Lagrangian: the base's hardest break points that also showed in one of the 2 passes before (so a one-pass
            # blip is not projected), each moved on its own
            if OPT["pts"] and hp is not None and len(hp) >= 5:
                bvp = valid & np.isfinite(base)
                if bvp.mean() >= 0.08:
                    disp = {"pts_persist": (0, 0)}
                    if cur is not None:
                        disp["pts_cur0.25"] = (0.25 * u_px, 0.25 * v_px)
                        if fl is not None:
                            w = OPT["mixw"]
                            disp["pts_mix"] = ((1 - w) * 0.25 * u_px + w * fl[0] * L / FW, (1 - w) * 0.25 * v_px + w * fl[1] * L / FW)
                    for name, (du, dv) in disp.items():
                        s = score_pts(move_pts(hp, du, dv, g), truth, g, bvp)
                        if s:
                            rows.append({"var": "temp", "box": bid, "base": b, "lead": L, "m": name, "step": g.step, **s})


CHL_GROUPS = {"olci": (("s3a", "s3b"), 15.5), "viirs": (("n20", "n21"), 18.5)}   # sensors and the rough UTC pass hour off the US East Coast


def pic(pred, truth, bv):
    """The picture itself: how well projected colour (log10 chl) matches what came, where both are clear."""
    a, b = pred[bv], truth[bv]
    if a.size < 200:
        return {}
    c = float(np.corrcoef(a - a.mean(), b - b.mean())[0, 1]) if a.std() > 0 and b.std() > 0 else 0.0
    # anomalies (minus each picture's own smooth field) say whether the small features, not just the big gradient, line up
    return {"pc": c, "pm": float(np.mean(np.abs(a - b)))}


def chl_group(st, bid, day, grp, g):
    sats, _ = CHL_GROUPS[grp]
    vs = []
    for k, (p, e) in st.lab.items():
        if k.split("/")[1:3] in (["chl", s_] for s_ in sats) and (e.get("time") or "")[:10] == day and k.startswith(f"{bid}/chl/"):
            vs.append(PL_sample(st, p, e, g))
    if not vs:
        return None
    with np.errstate(all="ignore"):
        v = np.nanmean(np.stack(vs), 0)
    return v if np.isfinite(v).mean() > 0.05 else None


def PL_sample(st, p, e, g):
    key = ("cs", p, g.step)
    if key not in st.cache:
        st.cache[key] = g.sample(decode(png(p), "chl"), e)
    return st.cache[key]


def run_chl(st, bid, g, rows):
    """Colour projections scored against the next colour pass: OLCI morning -> VIIRS afternoon the same day (~3 h),
    and each sensor group day to day (24 h). Methods: hold, currents at k, the motion the hourly temps saw, and half/half."""
    days = sorted({(e.get("time") or "")[:10] for k, (p, e) in st.lab.items() if k.startswith(f"{bid}/chl/")})
    pairs = []
    for d in days:
        pairs.append((d, "olci", d, "viirs"))
        nd = (P(d + "T00:00:00Z") + dt.timedelta(days=1)).strftime("%Y-%m-%d")
        if nd in days:
            pairs += [(d, "viirs", nd, "viirs"), (d, "olci", nd, "olci")]
    cosl = math.cos(math.radians((g.s + g.n) / 2))
    for d0, g0, d1, g1 in pairs:
        base, truth = chl_group(st, bid, d0, g0, g), chl_group(st, bid, d1, g1, g)
        if base is None or truth is None:
            continue
        t0 = P(d0 + "T00:00:00Z") + dt.timedelta(hours=CHL_GROUPS[g0][1]); t1 = P(d1 + "T00:00:00Z") + dt.timedelta(hours=CHL_GROUPS[g1][1])
        L = (t1 - t0).total_seconds() / 3600; Lr = 3 if L < 12 else 24
        preds = {"persist": base}
        cur = st.currents(bid, t0, g)
        u_px = v_px = None
        if cur is not None:
            sc = L * 3600 / 1852 / 60
            u_px = cur[0] * sc / (g.step * cosl); v_px = cur[1] * sc / g.step
            for k in KS:
                preds[f"cur{k}"] = advect(base, k * u_px, k * v_px)
        th = t0.replace(minute=0)
        a6 = stack_fill([st.temp(bid, iso(th - dt.timedelta(hours=i)), g) for i in range(3)])
        b6 = stack_fill([st.temp(bid, iso(th - dt.timedelta(hours=6 + i)), g) for i in range(3)])
        if a6 is not None and b6 is not None and np.isfinite(a6).mean() > .15 and np.isfinite(b6).mean() > .15:
            fl = flow_px(b6, a6, 5, 32)
            if fl is not None:
                for a in AS:
                    preds[f"flow{a}"] = advect(base, a * fl[0] * L / 6, a * fl[1] * L / 6)
                if u_px is not None:
                    preds["mix0.25"] = advect(base, 0.5 * (0.25 * u_px + fl[0] * L / 6), 0.5 * (0.25 * v_px + fl[1] * L / 6))
                # v426 (Tyler, Dec 23: "do the chlorophyll change"): colour edges that sit on a temp break ride with the water the
                # temps saw moving; colour away from temp breaks is held still (whole-picture motion does worst at 24 h).
                w = edge_weight(a6, g)
                if w is not None:
                    for a in AS:
                        preds[f"edge{a}"] = blend(advect(base, a * fl[0] * L / 6, a * fl[1] * L / 6), base, w)
                    if u_px is not None:
                        preds["edgecur"] = blend(advect(base, 0.25 * u_px, 0.25 * v_px), advect(base, 0.1 * u_px, 0.1 * v_px), w)
        valid = np.isfinite(truth)
        for name, p_ in preds.items():
            bv = valid & np.isfinite(p_)
            if bv.mean() < 0.03:
                continue
            s_ = score(p_, truth, g, bv) or {}
            q = pic(p_, truth, bv)
            if s_ or q:
                rows.append({"var": "chl", "box": bid, "base": f"{d0}{g0[0]}{g1[0]}", "lead": Lr, "m": name, "step": g.step, "paired": cur is not None,
                             "n": s_.get("n", 0), **{k: s_.get(k, float("nan")) for k in ("med", "mean", "w025", "w05", "w1", "w2")}, **q})


def summarize(rows):
    from collections import defaultdict
    agg = defaultdict(list)
    for r in rows:
        agg[(r["var"], r["box"], r["lead"], r["m"])].append(r)
    out = {}
    for (v, b, L, m), rs in agg.items():
        rs = [r for r in rs if r["n"] > 0]
        if not rs:
            continue
        w = np.array([r["n"] for r in rs], float)
        out[(v, b, L, m)] = {"bases": len(rs), "med": float(np.average([r["med"] for r in rs], weights=w)),
                             "w025": float(np.average([r["w025"] for r in rs], weights=w)), "w05": float(np.average([r["w05"] for r in rs], weights=w)),
                             "w1": float(np.average([r["w1"] for r in rs], weights=w)), "w2": float(np.average([r["w2"] for r in rs], weights=w))}
    return out


def fold_state(path, rows):
    """Running record per var/box/month/lead/method; each new base counts at least 1/200, so the record keeps moving but does not chase noise."""
    stt = json.load(open(path)) if path and os.path.exists(path) else {"v": 2, "rec": {}, "done": {}}
    done = stt.setdefault("done", {})
    newdone = {}
    for r in rows:
        if not r.get("paired"):          # only bases every method could run on, so the methods are compared on the same water
            continue
        dk = f'{r["var"][0]}|{r["box"]}|{r["base"]}'
        if r["lead"] in done.get(dk, []):
            continue
        newdone.setdefault(dk, set()).add(r["lead"])
        mon = r["base"][5:7]
        key = f'{r["var"]}|{r["box"]}|{mon}|{r["lead"]}|{r["m"]}'
        cur = stt["rec"].get(key, {"n": 0})
        n = cur["n"]; a = max(0.005, 1 / (n + 1))     # slow: ~200 hourly bases (~8 days). Chasing the last day or two made it worse (lab, Dec 2026)
        for f in ("med", "w025", "w05", "w1", "w2", "pc", "pm"):
            x = r.get(f)
            if x is None or x != x:
                continue
            cur[f] = x if f not in cur else (1 - a) * cur[f] + a * x
        cur["n"] = n + 1
        stt["rec"][key] = cur
    for dk, ls in newdone.items():
        done[dk] = sorted(set(done.get(dk, [])) | ls)
    cut = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=10)).strftime("%Y-%m-%d")   # inputs older than this are gone from live anyway
    stt["done"] = {k: v for k, v in done.items() if k.split("|")[2][:10] >= cut}
    # best method per var/box/month/lead: most points within 1 mile, ties to the simpler one
    best = {}
    for key, rec in stt["rec"].items():
        v, b, mon, L, m = key.split("|")
        if rec["n"] < 3 or "w1" not in rec:
            continue
        k2 = f"{v}|{b}|{mon}|{L}"
        if k2 not in best or rec["w1"] > best[k2][1] + 0.005:
            best[k2] = (m, rec["w1"], rec["med"])
    stt["best"] = {k: {"m": m, "w1": round(w, 3), "med": round(md, 2)} for k, (m, w, md) in best.items()}
    # What the app can use (it moves water with the currents only): per box and lead, the current strength whose hardest
    # breaks landed closest, this month if there are 10+ comparisons, else all months together. Colour pools all boxes.
    mon = dt.datetime.now(dt.timezone.utc).strftime("%m")
    def kof(m):
        return 0.0 if m == "persist" else float(m[3:]) if m.startswith("cur") else None
    pick = {}
    for var in ("temp", "chl"):
        for b in list(BOXES) + ["all"]:
            for L in LEADS:
                agg = {}
                for key, rec in stt["rec"].items():
                    v, bb, mm, LL, m = key.split("|")
                    if v != var or int(LL) != L or kof(m) is None or (b != "all" and bb != b):
                        continue
                    for scope in ("mon", "any"):
                        if scope == "mon" and mm != mon:
                            continue
                        val = (rec.get("pc", 0) + rec.get("w1", 0)) / 2 if var == "chl" else rec.get("w1")
                        if val is None:
                            continue
                        q = agg.setdefault((scope, m), [0.0, 0])
                        q[0] += val * rec["n"]; q[1] += rec["n"]
                for scope in ("mon", "any"):
                    c = {m: q[0] / q[1] for (sc, m), q in agg.items() if sc == scope and q[1] >= 10}
                    if len(c) >= 2:
                        top = max(c.values())
                        k = min(kof(m) for m, w in c.items() if w >= top - 0.01)     # within a point of the best: the gentler one
                        nn = min(q[1] for (sc, m), q in agg.items() if sc == scope and q[1] >= 10)
                        pick.setdefault(var, {}).setdefault(b, {})[str(L)] = {"k": k, "w1": round(top, 3), "scope": scope, "n": nn}
                        break
    stt["app"] = pick
    stt["boxes"] = {b: v[:4] for b, v in BOXES.items()}
    stt["at"] = dt.datetime.now(dt.timezone.utc).isoformat()
    if path:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        json.dump(stt, open(path, "w"), separators=(",", ":"))
    return stt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--boxes", default="obx,oc,ecfl,cr"); ap.add_argument("--every", type=int, default=3)
    ap.add_argument("--max-bases", type=int, default=0); ap.add_argument("--state", default="")
    ap.add_argument("--step", type=float, default=0.04)
    ap.add_argument("--opt", action="append", default=[])
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()
    for kv in a.opt:
        k, v = kv.split("="); OPT[k] = type(OPT[k])(v) if not isinstance(OPT[k], bool) else v in ("1", "true")
    os.makedirs(a.out, exist_ok=True)
    st = Store(a.arch)
    rows = []
    for bid in a.boxes.split(","):
        t = time.time(); g = Grid(BOXES[bid], a.step); n0 = len(rows)
        run_temp(st, bid, g, st.hours(bid), a.every, rows, a.max_bases)
        run_chl(st, bid, Grid(BOXES[bid], max(a.step, 0.04)), rows)
        print(f"{bid}: {len(rows) - n0} scored  {time.time() - t:.0f}s", flush=True)
        st.cache.clear()
    with open(os.path.join(a.out, "lab-rows.jsonl"), "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    S = summarize(rows)
    lines = ["## Break projection lab: miss distance of the hardest breaks (miles), and share within 1/4, 1/2, 1, 2 mi", ""]
    for v in ("temp", "chl"):
        for b in a.boxes.split(","):
            for L in sorted({k[2] for k in S if k[0] == v and k[1] == b}):
                ms = sorted(((k[3], s) for k, s in S.items() if k[:3] == (v, b, L)), key=lambda x: -x[1]["w1"])
                if not ms:
                    continue
                lines.append(f"{v} {b} +{L}h  " + "  ".join(f'{m}: med {s["med"]:.2f} | {s["w025"]:.0%}/{s["w05"]:.0%}/{s["w1"]:.0%}/{s["w2"]:.0%} (n{s["bases"]})' for m, s in ms[:4]))
    open(os.path.join(a.out, "lab-summary.md"), "w", encoding="utf-8").write("\n".join(lines))
    if not a.quiet:
        print("\n".join(lines))
    if a.state:
        stt = fold_state(a.state, rows); print("state:", len(stt["rec"]), "records,", len(stt["best"]), "bests")


if __name__ == "__main__":
    main()
