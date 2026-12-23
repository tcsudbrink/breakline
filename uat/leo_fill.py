"""Past polar-orbiter water temps for the break predictor (Tyler, 2026-12-23: "Let's add the satellites too").

GOES gives a 2 km picture every hour, but clouds hide much of it. The polar orbiters (VIIRS on NOAA-20/21 and S-NPP, AVHRR on
MetOp) pass about four times a day with sharper eyes (750 m to 1 km, gridded at 0.02 deg) and often see water GOES missed.
NOAA STAR's ACSPO L3S files on NASA PO.DAAC stitch each pass family into one 0.02-degree picture per day, and every pixel keeps
the minute it was seen (sst_dtime), so it can be put into the hourly record at the right hour. Only the bytes over the four
study boxes are read (same ranged reader as winter_fill.py).

  python uat/leo_fill.py --arch <out dir> --month 2025-06     -> hist/leo_<box>_<YYYY-MM>.npz
Each file: v (pass, row, col) uint8 in the live "sst" encoding, mins (pass, row, col) int16 minutes after ref (-32768 none),
ref (pass) ISO time the file's dtime counts from, kind (pass) e.g. PM_D, geo. Needs EARTHDATA_TOKEN.
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import proj_lab as PL  # noqa: E402
import winter_fill as WF  # noqa: E402

COLS = {"L3S_LEO_PM-STAR-v2.81": ("PM_D", "PM_N"), "L3S_LEO_AM-STAR-v2.80": ("AM_D", "AM_N")}
NAMES = ("sea_surface_temperature", "quality_level", "sst_dtime")


def urls(m):
    """[(kind, ref time, https address)] for one month, from NASA's public granule search."""
    t0 = dt.datetime.fromisoformat(m + "-01T00:00:00+00:00"); t1 = (t0 + dt.timedelta(days=32)).replace(day=1); out = []
    for col in COLS:
        page = 1
        while True:
            q = (f"https://cmr.earthdata.nasa.gov/search/granules.json?short_name={col}&provider=POCLOUD&page_size=2000&page_num={page}"
                 f"&temporal={t0:%Y-%m-%dT%H:%M:%SZ},{t1:%Y-%m-%dT%H:%M:%SZ}")
            with urllib.request.urlopen(urllib.request.Request(q, headers={"User-Agent": WF.UA}), timeout=90) as r:
                ent = json.load(r)["feed"]["entry"]
            for e in ent:
                kind = next((k for k in COLS[col] if f"LEO_{k}-" in e["title"]), None)
                u = [l["href"] for l in e["links"] if l["href"].startswith("https://") and l["href"].endswith(".nc")]
                ref = dt.datetime.strptime(e["title"][:14], "%Y%m%d%H%M%S").replace(tzinfo=dt.timezone.utc)
                if kind and u and ref.strftime("%Y-%m") == m:
                    out.append((kind, ref, u[0]))
            if len(ent) < 2000:
                break
            page += 1
    return sorted(out, key=lambda x: (x[1], x[0]))


def month(arch, m, q=4, workers=6):
    U = urls(m); print(m, len(U), "pass files", flush=True)
    if not U:
        print("::notice::no files this month"); return
    WF.welcome(U[0][1], U[0][2])

    def one(a):
        kind, ref, u = a
        for k in range(3):
            try:
                return a, WF.boxes(ref, NAMES, url=u)
            except urllib.error.HTTPError as ex:
                if ex.code == 404:
                    return a, None
                err = ex
            except Exception as ex:  # noqa: BLE001
                err = ex
            time.sleep(5 * (k + 1))
        print("FAIL", kind, PL.iso(ref), str(err)[:120], flush=True)
        return a, None
    keep = {b: ([], [], [], []) for b in PL.BOXES}; geo = {}; got = n = 0
    with ThreadPoolExecutor(workers) as ex:
        for (kind, ref, _), r in ex.map(one, U):
            if r is None:
                continue
            n += 1; got += r[1]
            for b, (la, lo, v) in r[0].items():
                x = v["sea_surface_temperature"]
                ok = (v["quality_level"] >= q) & (x > -2.5) & (x < 40)
                x = np.where(ok, x, np.nan)
                mins = np.where(ok & np.isfinite(v["sst_dtime"]), np.round(v["sst_dtime"] / 60), -32768).astype(np.int16)
                geo[b] = (la[0], (la[-1] - la[0]) / (len(la) - 1), lo[0], (lo[-1] - lo[0]) / (len(lo) - 1))
                if np.isfinite(x).mean() > 0.002:
                    keep[b][0].append(kind); keep[b][1].append(PL.iso(ref)); keep[b][2].append(WF.encode(x)); keep[b][3].append(mins)
            if n % 20 == 0:
                print(m, kind, PL.iso(ref), n, "files", f"{got / 1e9:.2f} GB", flush=True)
    os.makedirs(os.path.join(arch, "hist"), exist_ok=True)
    for b, (kk, rr, vv, mm) in keep.items():
        if kk:
            np.savez_compressed(os.path.join(arch, "hist", f"leo_{b}_{m}.npz"), v=np.stack(vv), mins=np.stack(mm), ref=np.array(rr), kind=np.array(kk), geo=np.array(geo[b], float))
    print(m, "done:", n, "of", len(U), "files,", {b: len(k[0]) for b, k in keep.items()}, f"{got / 1e9:.2f} GB")
    if n < 0.7 * len(U):
        sys.exit("too many files missing")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--arch", required=True); ap.add_argument("--month", required=True)
    ap.add_argument("--q", type=int, default=4); ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args(); month(a.arch, a.month, a.q, a.workers)
