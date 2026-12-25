"""Breakline break mover (Tyler, 2026-12-21: "create a different model for how you move the breaks ... compare and recursively
improve your model over time ... use historical data").

The old way took the newest hardest breaks and slid the whole picture. This one makes many candidates and has learned from
history which to believe:
  1. candidates(): break lines from several versions of the future: the newest picture held, slid with the currents at three
     strengths, with the motion the satellite saw (two windows), half and half, the last day's and 3 days' median picture (breaks
     hidden by cloud right now), and yesterday's pass at the target's own hour.
  2. Each line gets features known at base time: how hard, how long, how often a hard break sat there in the last day and three
     days, how hard it was at this hour of day before, whether the other versions agree, depth, bottom slope, currents, cloud.
  3. A ridge regression (one per lead; box offsets and slopes shrunk to the shared fit) predicts how far the line will be from
     the nearest really-hardest break. The three best that are not the same line are the projection.
Training only ever uses pairs whose real pass came in before the projection was made.
"""
import datetime as dt
import math

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

import break_check as BC
import proj_lab as PL

LEADS = (6, 12)
CAP = 10.0          # nm: a miss is a miss, 40 off is no worse than 10
TCAP = 3.0          # Dec 23 (Tyler: predict "still there"): the fit learns misses capped at 3 nm, so it ranks lines by whether a real
                    # break is still on them, not by average distance. 2024-26 unseen days: within 1 nm 6 h 19.4 -> 20.8%, 12 h 11.7 -> 13.6%
BOX = ("obx", "oc", "ecfl", "cr", "bda", "cal", "dr", "imu", "gua")
OLD = ("obx", "oc", "ecfl", "cr")         # the first four: their own pool in break_train.fit
SRC = ("hold", "cur.1", "cur.25", "flow12", "flow24", "mix", "med12", "med24", "med72", "yday")
FEATS = ["one", "str", "str2", "len", "f6", "f24", "f72", "tod", "gnow", "g24", "g72", "clear", "agree", "agreeH", "depth", "shelf", "slope",
         "spd", "moved", "age", "diff", "gtod", "rank", "nclr"] + ["s_" + s for s in SRC] + ["str*f24", "f24*f72", "agree*f24", "tod*f24", "depth*f24",
         "trend", "fmin", "endf24", "n_hard", "night", "tdiff", "straight"]


def grad(f, g):
    fs = PL.gapfill(f)
    if fs is None:
        return None
    gy, gx = np.gradient(ndimage.gaussian_filter(fs, 1.0))
    m = np.hypot(gx / g.mi_x, gy / g.mi_y).astype(np.float32)
    m[~ndimage.binary_erosion(np.isfinite(f), iterations=2)] = np.nan
    return m


class Hist:
    """Per box and grid: the gradient picture and the hardest-break mask of every pass, worked out once."""
    def __init__(self, st, bid, g, z):
        self.st, self.bid, self.g, self.z, self.c = st, bid, g, z, {}
        gy, gx = np.gradient(ndimage.gaussian_filter(np.clip(z, -4000, 0).astype(np.float32), 1.0))
        self.slope = np.hypot(gx / g.mi_x, gy / g.mi_y)

    def f(self, t):
        return self.st.temp(self.bid, PL.iso(t), self.g)

    def one(self, t):
        k = PL.iso(t)
        if k not in self.c:
            f = self.f(t); out = None
            if f is not None and np.isfinite(f).mean() > 0.05:
                m = grad(f, self.g)
                if m is not None and np.isfinite(m).sum() > 200:
                    P, s = PL.break_points(f, self.g)
                    h = np.zeros(f.shape, np.float32)
                    if len(P) >= 15:
                        q = P[s >= np.percentile(s, 90)]
                        jj = np.clip((q[:, 1] / self.g.mi_y).round().astype(int), 0, self.g.ny - 1); ii = np.clip((q[:, 0] / self.g.mi_x).round().astype(int), 0, self.g.nx - 1)
                        h[jj, ii] = 1
                        h = ndimage.maximum_filter(h, 3)
                        sc = np.percentile(s, 90)
                        h[~np.isfinite(m)] = np.nan
                        out = (m / sc, h)
            self.c[k] = out
        return self.c[k]

    def mean(self, ts):
        a = [x for x in (self.one(t) for t in ts) if x is not None]
        if not a:
            n = np.full((self.g.ny, self.g.nx), np.nan, np.float32); return n, n, np.zeros_like(n)
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                M = np.stack([x[0] for x in a]); H = np.stack([x[1] for x in a])
                return np.nanmean(M, 0), np.nanmean(H, 0), np.isfinite(M).sum(0).astype(np.float32)


def candidates(H, t0, L, seg, top=8):
    """[(source, segment)], plus the shared maps the features come from. seg = break_report.segments."""
    st, g, bid = H.st, H.g, H.bid
    hr = lambda n: t0 - dt.timedelta(hours=n)
    base = PL.stack_fill([H.f(hr(i)) for i in range(3)])
    if base is None or np.isfinite(base).mean() < 0.05:
        return None
    cur = st.currents(bid, t0, g)
    cosl = math.cos(math.radians((g.s + g.n) / 2)); k0 = 3600 * L / 1852 / 60 / g.step
    mv = {"hold": (0, 0)}
    if cur is not None:
        u, v = cur[0] * k0 / cosl, cur[1] * k0
        for k in (0.1, 0.25):
            mv[f"cur{str(k)[1:]}"] = (k * u, k * v)
    fl = {}
    for w in (6, 12, 24):
        old = PL.stack_fill([H.f(hr(w + i)) for i in range(3)])
        if old is not None and np.isfinite(old).mean() > 0.1:
            x = PL.flow_px(old, base, 5, 32)
            if x is not None:
                fl[w] = x
                if w > 6:                  # the last 6 hours' motion on its own predicts nothing (r about 0); a day's motion a little, at about a third
                    mv[f"flow{w}"] = (0.3 * x[0] * L / w, 0.3 * x[1] * L / w)
    if cur is not None and 6 in fl:
        mv["mix"] = (0.5 * (0.25 * u + fl[6][0] * L / 6), 0.5 * (0.25 * v + fl[6][1] * L / 6))
    fields = {k: base if k == "hold" else PL.advect(base, *m) for k, m in mv.items()}
    fields["med12"] = PL.stack_med([H.f(hr(i)) for i in range(0, 12)])
    fields["med24"] = PL.stack_med([H.f(hr(i)) for i in range(0, 24, 2)])
    fields["med72"] = PL.stack_med([H.f(hr(i)) for i in range(0, 72, 4)])
    fields["yday"] = PL.stack_fill([H.f(hr(24 - L + i)) for i in (0, -1, 1)])
    out = []
    for s, f in fields.items():
        if f is None:
            continue
        for r, q in enumerate(seg(f, g, "temp", top=top, z=H.z)):
            if q["len_nm"] >= 4:
                out.append((s, r, q))
    if not out:
        return None
    n6, h6, _ = H.mean([hr(i) for i in range(0, 6)]); n24, h24, c24 = H.mean([hr(i) for i in range(0, 24, 2)]); n72, h72, _ = H.mean([hr(i) for i in range(0, 72, 3)])
    gt, ht, _ = H.mean([hr(24 * d - L + i) for d in (1, 2, 3) for i in (-1, 0, 1)])
    maps = {"n6": n6, "h6": h6, "n24": n24, "h24": h24, "n72": n72, "h72": h72, "gt": gt, "ht": ht, "c24": c24,
            "clear": np.isfinite(base).astype(np.float32), "cur": cur, "mv": mv,
            "night": float(((t0 + dt.timedelta(hours=L + (g.w + g.e) / 30)).hour + 6) % 24 < 12)}      # is the target hour dark (no skin warming)
    return base, out, maps


def features(H, cand, L):
    base, cs, M = cand
    g = H.g; X = []
    cx = g.step * PL.MI_PER_DEG * math.cos(math.radians((g.s + g.n) / 2))
    xy = [BC.to_mi(q["pts"], g, cx) for _, _, q in cs]
    trees = [cKDTree(p) for p in xy]
    sc = np.median([q["str"] for _, _, q in cs])
    for n, (s, r, q) in enumerate(cs):
        ii = np.clip((xy[n][:, 0] / cx).round().astype(int), 0, g.nx - 1); jj = np.clip((xy[n][:, 1] / g.mi_y).round().astype(int), 0, g.ny - 1)
        def at(k, d=0.0):
            v = M[k][jj, ii]; v = v[np.isfinite(v)]
            return float(v.mean()) if len(v) else d
        near = {}
        for m, (s2, _, _) in enumerate(cs):
            if m != n:
                near[s2] = min(near.get(s2, 99), float(np.median(trees[m].query(xy[n])[0])))
        ag = np.mean([near.get(x, 99) <= 2 for x in SRC if x != s])
        mv = M["mv"].get(s); moved = 0.0
        if mv is not None and np.ndim(mv[0]):
            moved = float(np.hypot(mv[0][jj, ii] * g.mi_x, mv[1][jj, ii] * g.mi_y).mean())
        spd = float(np.hypot(M["cur"][0][jj, ii], M["cur"][1][jj, ii]).mean()) if M["cur"] is not None else 0.3
        dep = float(np.clip(-H.z[jj, ii], 5, 4000).mean())
        d = dict(one=1, str=min(q["str"] / sc, 3), str2=min(q["str"] * 1.8, 3), len=math.log(q["len_nm"]), f6=at("h6"), f24=at("h24"), f72=at("h72"), tod=at("ht"),
                 gnow=at("n6"), g24=at("n24"), g72=at("n72"), gtod=at("gt"), clear=at("clear"), agree=ag, agreeH=float(near.get("hold", 0 if s == "hold" else 99) <= 2),
                 depth=math.log10(dep), shelf=float(40 < dep < 400), slope=min(float(H.slope[jj, ii].mean()) / 50, 3), spd=spd, moved=min(moved, 15) / 5,
                 age=0.0, diff=min(abs(q["hi"] - q["lo"]) if math.isfinite(q["hi"]) and math.isfinite(q["lo"]) else 1, 5), rank=r / 8, nclr=at("c24") / 12)
        h24 = M["h24"][jj, ii]; h24 = h24[np.isfinite(h24)]
        e = np.linalg.eigvalsh(np.cov(xy[n].T)) if len(xy[n]) > 3 else np.array([0, 1.0])
        d.update(trend=d["f6"] - d["f24"], fmin=min(d["f6"], d["f24"], d["f72"]), endf24=float(np.percentile(h24, 20)) if len(h24) else 0.0, n_hard=len(cs) / 60,
                 night=M["night"], tdiff=d["gtod"] - d["g24"], straight=float(1 - math.sqrt(max(e[0], 0) / max(e[1], 1e-6))))
        for x in SRC:
            d["s_" + x] = float(x == s)
        d["str*f24"] = d["str"] * d["f24"]; d["f24*f72"] = d["f24"] * d["f72"]; d["agree*f24"] = ag * d["f24"]; d["tod*f24"] = d["tod"] * d["f24"]; d["depth*f24"] = d["depth"] * d["f24"]
        X.append([d[k] for k in FEATS])
    return np.array(X, np.float32)



# ---------------------------------------------------------------- using a trained model (weights come from break_train.py)
def pick(xy, score, k=3, sep=3.0):
    """Lowest predicted miss first, skipping any line that is the same break as one already picked (median within sep nm)."""
    o = []
    for i in np.argsort(score):
        if not np.isfinite(score[i]):
            continue
        if all(np.median(cKDTree(xy[j]).query(xy[i])[0]) / BC.NM > sep for j in o):
            o.append(int(i))
        if len(o) == k:
            break
    return o


def held(src, rank, xy, k=3):
    return pick(xy, np.array([r if s == "hold" else np.inf for s, r in zip(src, rank)], float), k)


def choose(src, rank, xy, score, margin, k=3):
    """The model's lines, unless it expects to beat the breaks held in place by less than margin nm."""
    o = pick(xy, score, k); h = held(src, rank, xy, k)
    if h and score[h].mean() - score[o[:len(h)]].mean() < margin:
        return h + [i for i in o if all(np.median(cKDTree(xy[j]).query(xy[i])[0]) / BC.NM > 3 for j in h)][:k - len(h)]
    return o


def predict(M, bid, L, X):
    m = M["w"][str(min((int(x) for x in M["w"]), key=lambda x: abs(x - L)))]
    return ((X - np.array(m["mu"])) / np.array(m["sd"])) @ np.array(m["b"][bid])


def gate(M, bid, L):
    """True where the model has been beating 'held in place' on days it had not seen. Never past 15 h: it was not trained there."""
    if not M or M.get("feats") != FEATS or L < 2 or L > 15.5:
        return False
    return bool(M["gate"].get(bid, {}).get("6" if L <= 9 else "12", {}).get("on"))


def lines(M, H, t0, L, seg):
    c = candidates(H, t0, L, seg)
    if c is None:
        return None
    X = features(H, c, L); src = [s for s, _, _ in c[1]]; rank = [r for _, r, _ in c[1]]
    cx = H.g.step * PL.MI_PER_DEG * math.cos(math.radians((H.g.s + H.g.n) / 2))
    xy = [BC.to_mi(q["pts"], H.g, cx) for _, _, q in c[1]]
    return [c[1][i][2] for i in choose(src, rank, xy, predict(M, H.bid, L, X), M["set"]["margin"])]
