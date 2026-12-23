"""Past winters for the break mover. Works out the same training cases break_train.py makes from the live passes, on the past
passes winter_fill.py pulled, and folds them into weekly sums the 6-hourly retrain can add up in a moment (a ridge fit needs only
the sums, so 27 days and three winters cost the same to train on, and the raw passes never leave the "hist" branch).

  python uat/break_hist.py --raw <dir with <box>_<YYYY-MM>.npz> --rows <cache dir> --out <arch>/hist/moments.npz
"""
import argparse
import collections
import datetime as dt
import glob
import os
import pickle
import sys
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import break_check as BC  # noqa: E402
import break_model as BM  # noqa: E402
import break_report as BR  # noqa: E402
import break_train as BT  # noqa: E402
import proj_lab as PL  # noqa: E402

EVERY = 3          # a projection from every third hour


class Past:
    """Stands in for PL.Store over one box and month (with the days either side)."""
    def __init__(self, raw, bid, months):
        self.v, self.cache = {}, {}
        for m in months:
            p = os.path.join(raw, f"{bid}_{m}.npz")
            if os.path.exists(p):
                f = np.load(p); lat0, dlat, lon0, dlon = f["geo"]; a = f["v"]
                self.ent = dict(lat0=lat0 + abs(dlat) / 2, dlat=dlat, lon0=lon0 - dlon / 2, dlon=dlon)      # cell edges, so sample() lands on the nearest cell
                self.v.update({str(h): a[i] for i, h in enumerate(f["hours"])})

    def temp(self, bid, hour, g):
        if hour not in self.cache:
            a = self.v.get(hour)
            self.cache[hour] = None if a is None else g.sample(PL.decode(a, "sst"), self.ent)
        return self.cache[hour]

    def currents(self, *a):
        return None


def shift(m, k):
    y, n = int(m[:4]), int(m[5:]) - 1 + k
    return f"{y + n // 12}-{n % 12 + 1:02d}"


def work(a):
    raw, bid, day, path = a
    m = day[:7]; st = Past(raw, bid, [shift(m, -1), m, shift(m, 1)]) if day[8:] < "05" or day[8:] > "27" else Past(raw, bid, [m])
    g = PL.Grid(PL.BOXES[bid], 0.02); z = BR.depth_grid(bid, g); H = BM.Hist(st, bid, g, z); out = []
    for h in range(0, 24, EVERY):
        t = PL.P(f"{day}T{h:02d}:00:00Z")
        for L in BT.LEADS:
            r = BT.case(st, H, bid, g, z, t, L, 0.02)
            if r:
                out.append(r)
    pickle.dump(out, open(path + ".tmp", "wb")); os.replace(path + ".tmp", path)
    return len(out)


def rows(raw, cache, procs):
    jobs = []; os.makedirs(cache, exist_ok=True); names = []
    for p in sorted(glob.glob(os.path.join(raw, "*_????-??.npz"))):
        b, m = os.path.basename(p)[:-4].split("_")
        d = dt.date(int(m[:4]), int(m[5:]), 1)
        while d.isoformat()[:7] == m:
            q = os.path.join(cache, f"{b}_{d}.pkl"); names.append(q)
            if not os.path.exists(q):
                jobs.append((raw, b, d.isoformat(), q))
            d += dt.timedelta(days=1)
    with Pool(procs) as pool:
        for i, _ in enumerate(pool.imap_unordered(work, jobs)):
            if i % 40 == 0:
                print(i, "of", len(jobs), "days", flush=True)
    return [r for q in names for r in pickle.load(open(q, "rb"))]


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--raw", required=True); ap.add_argument("--rows", required=True); ap.add_argument("--out"); ap.add_argument("--procs", type=int, default=os.cpu_count())
    a = ap.parse_args(); D = BT.dated(rows(a.raw, a.rows, a.procs)); print(len(D), "cases")
    if a.out:
        by = collections.defaultdict(list)
        for k, m in BT.moments(D).items():             # weekly blocks
            by[(k[0], k[1], k[2] // 7 * 7 + 3)].append(m)
        S = {k: BT.add(v) for k, v in by.items()}; K = sorted(S)
        iu = np.triu_indices(len(BM.FEATS))
        np.savez_compressed(a.out, feats=np.array(BM.FEATS), tcap=np.float32(BM.TCAP), key=np.array(K, dtype="U10"), xx=np.stack([S[k][0][iu] for k in K]).astype(np.float32), xy=np.stack([S[k][1] for k in K]).astype(np.float32), n=np.array([S[k][2:] for k in K], np.float32))
        print("moments", len(K), os.path.getsize(a.out) // 1024, "KB")
