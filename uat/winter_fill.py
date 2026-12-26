"""Past winters of hourly water temperature for the break mover (Tyler, 2026-12-21: "Pull last winter").

The live charts use NOAA AOML's hourly GOES-19 temps, which only go back five days. NASA's PO.DAAC keeps the same NOAA product
(ACSPO hourly 2 km, ABI_G19-STAR-L3C-v3.0, from April 2025). Only the parts of each file that cover the four study boxes are
read. The satellite's own Level-2 file was tried first: its "good" flag drops most of the East Coast water in winter (Dec 17
2026 06Z: 4% clear off OBX where AOML has 32%).

  python uat/winter_fill.py --arch <archive checkout> --probe                  compare recent hours with the saved live crops
  python uat/winter_fill.py --arch <archive checkout> --month 2025-12          -> hist/<box>_<YYYY-MM>.npz
Needs EARTHDATA_TOKEN. hist files: v (hour, row, col) uint8 in the live "sst" encoding, hours, lat0, dlat, lon0, dlon.
"""
import argparse
import datetime as dt
import io
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import proj_lab as PL  # noqa: E402

COL = "ABI_G19-STAR-L3C-v3.0"
URL = "https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/" + COL + "/{:%Y%m%d%H}0000-NOAA-L3C_GHRSST-SSTsubskin-ABI_G19-ACSPO_V3.00-v02.1-fv01.0.nc"
OLD = "https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/ABI_G16-STAR-L3C-v2.70/{:%Y%m%d%H}0000-STAR-L3C_GHRSST-SSTsubskin-ABI_G16-ACSPO_V2.70-v02.0-fv01.0.nc"      # GOES-16, up to 2025-04-07
UA = "Breakline-archive/1.0"
# v416 (Tyler, 2026-12-22: "add another 10 years of test data to the break mover"): before GOES-16 the only hourly record is
# EUMETSAT OSI SAF's GOES-13 L3C (Jan 2010 - Dec 2017, 0.05 deg, night only: GOES-13 has no 12 um channel, so no daytime temps).
# Its folders are not named by the file's own day, so the file list comes from NASA's public search (CMR) instead of a pattern.
G13 = "GOES13-OSISAF-L3C-v1.0"
# v430 (Tyler, Dec 24: Bermuda, California, the DR, Isla Mujeres, Guatemala too): Southern California is GOES-West's. GOES-17
# from its first full winter (Dec 2019) to Nov 2022, GOES-18 after (on NASA from June 2022; GOES-17 ends Jan 2023).
G17 = "https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/ABI_G17-STAR-L3C-v2.71/{:%Y%m%d%H}0000-STAR-L3C_GHRSST-SSTsubskin-ABI_G17-ACSPO_V2.71-v02.0-fv01.0.nc"
G18 = "https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/G18-ABI-L3C-ACSPO-v2.90/{:%Y%m%d%H}0000-STAR-L3C_GHRSST-SSTsubskin-ABI_G18-ACSPO_V2.90-v02.0-fv01.0.nc"


def g13_urls(m):
    """{hour: https address} for one month of GOES-13 files, from NASA's public granule search (no login needed)."""
    t0 = dt.datetime.fromisoformat(m + "-01T00:00:00+00:00"); t1 = (t0 + dt.timedelta(days=32)).replace(day=1)
    out = {}; page = 1
    while True:
        q = (f"https://cmr.earthdata.nasa.gov/search/granules.json?short_name={G13}&provider=POCLOUD&page_size=2000&page_num={page}"
             f"&temporal={t0:%Y-%m-%dT%H:%M:%SZ},{t1:%Y-%m-%dT%H:%M:%SZ}")
        import json
        with urllib.request.urlopen(urllib.request.Request(q, headers={"User-Agent": UA}), timeout=90) as r:
            ent = json.load(r)["feed"]["entry"]
        for e in ent:
            h = dt.datetime.strptime(e["title"][:10], "%Y%m%d%H").replace(tzinfo=dt.timezone.utc)
            u = [l["href"] for l in e["links"] if l["href"].startswith("https://") and l["href"].endswith(".nc")]
            if u and h.strftime("%Y-%m") == m:
                out[h] = u[0]
        if len(ent) < 2000:
            return out
        page += 1


class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def signed(url):
    """The short-lived storage address NASA hands out for a file; the login goes to NASA only, never on to the storage."""
    for _ in range(4):
        rq = urllib.request.Request(url, headers={"User-Agent": UA})
        if ".earthdata.nasa.gov/" in url:
            rq.add_unredirected_header("Authorization", "Bearer " + os.environ["EARTHDATA_TOKEN"])
        rq.add_header("Range", "bytes=0-0")
        try:
            with urllib.request.build_opener(Stay).open(rq, timeout=60) as r:
                return url, int(r.headers["Content-Range"].split("/")[-1])
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                url = e.headers["Location"]; continue
            raise
    raise RuntimeError("too many redirects")


class Ranged(io.RawIOBase):
    B = 1 << 17

    def __init__(self, url):
        self.u, self.size = signed(url); self.p = 0; self.c = {}; self.got = 0

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.p

    def seek(self, o, w=0):
        self.p = o if w == 0 else self.p + o if w == 1 else self.size + o
        return self.p

    def readinto(self, b):
        n = min(len(b), self.size - self.p)
        if n <= 0:
            return 0
        a, z = self.p // self.B, (self.p + n - 1) // self.B
        miss = [i for i in range(a, z + 1) if i not in self.c]
        if miss:
            lo, hi = miss[0] * self.B, min((miss[-1] + 1) * self.B, self.size) - 1
            rq = urllib.request.Request(self.u, headers={"User-Agent": UA, "Range": f"bytes={lo}-{hi}"})
            for k in range(4):
                try:
                    with urllib.request.urlopen(rq, timeout=90) as r:
                        d = r.read()
                    if r.status != 206 or len(d) != hi - lo + 1:
                        raise OSError("short read")
                    break
                except Exception:  # noqa: BLE001
                    if k == 3:
                        raise
                    time.sleep(2 * (k + 1))
            self.got += len(d)
            for i in range(miss[0], miss[-1] + 1):
                self.c[i] = d[(i - miss[0]) * self.B:(i - miss[0] + 1) * self.B]
        b[:n] = b"".join(self.c[i] for i in range(a, z + 1))[self.p - a * self.B:][:n]
        self.p += n
        return n


def boxes(hour, names=("sea_surface_temperature", "quality_level"), url=None):
    """{box: (lat, lon, {name: values})}, north row first, and the bytes it took."""
    import h5py
    r = Ranged((url or (URL if hour.year * 100 + hour.month >= 202504 else OLD)).format(hour)); out = {}
    with h5py.File(r, "r") as f:
        lat, lon = f["lat"][:], f["lon"][:]
        for b, (s, n, w, e, _) in PL.BOXES.items():
            j = np.where((lat >= s - 0.021) & (lat <= n + 0.021))[0]; i = np.where((lon >= w - 0.021) & (lon <= e + 0.021))[0]
            v = {}
            for k in names:
                d = f[k]; x = d[0, j[0]:j[-1] + 1, i[0]:i[-1] + 1] if d.ndim == 3 else d[j[0]:j[-1] + 1, i[0]:i[-1] + 1]
                g = lambda a, q: float(np.ravel(d.attrs[a])[0]) if a in d.attrs else q  # noqa: B023,E731
                y = x.astype(np.float32) * g("scale_factor", 1) + g("add_offset", 0)
                if "_FillValue" in d.attrs:
                    y[x == np.ravel(d.attrs["_FillValue"])[0]] = np.nan
                v[k] = y
            la, lo = lat[j], lon[i]
            if la[0] < la[-1]:
                la = la[::-1]; v = {k: y[::-1] for k, y in v.items()}
            v["sea_surface_temperature"] = v["sea_surface_temperature"] - 273.15
            out[b] = (la, lo, v)
        info = {k: (f[k].shape, f[k].chunks) for k in f if hasattr(f[k], "chunks")}
    return out, r.got, info


def encode(v):
    lo, hi, _ = PL.ENC["sst"]
    q = np.round(1 + (np.clip(v, lo, hi) - lo) / (hi - lo) * 254)
    q[~np.isfinite(v)] = 0
    return q.astype(np.uint8)


def probe(arch):
    st = PL.Store(arch); PL.OPT["src"] = "lab"; say = []
    hrs = sorted({k.split("/")[-1] for k, (_, e) in st.lab.items() if "/goes/" in k and e.get("src") == "aoml"})[::9]
    for h in hrs[:16]:
        try:
            t0 = time.time(); B, got, info = boxes(PL.P(h), ("sea_surface_temperature", "quality_level", "sses_bias"))
        except Exception as ex:  # noqa: BLE001
            say.append(f"{h} FAIL {str(ex)[:120]}"); continue
        if len(say) < 1:
            say.append(str(info))
        say.append(f"{h} {got / 1e6:.1f} MB {time.time() - t0:.1f} s")
        for b, (la, lo, v) in B.items():
            src = st.lab.get(f"{b}/goes/{h}")
            if not src or src[1].get("src") != "aoml":
                continue
            a = PL.decode(PL.png(src[0]), "sst"); e = src[1]
            jj = np.rint((la - e["lat0"]) / e["dlat"]).astype(int); ii = np.rint((lo - e["lon0"]) / e["dlon"]).astype(int)
            mj, mi = (jj >= 0) & (jj < a.shape[0]), (ii >= 0) & (ii < a.shape[1])
            a = a[jj[mj]][:, ii[mi]]; x = {k: y[mj][:, mi] for k, y in v.items()}; A = np.isfinite(a); line = f"   {b:5s} live {A.mean():.2f}"
            for q in (5, 4, 3, 2):
                m = (x["quality_level"] >= q) & np.isfinite(x["sea_surface_temperature"]); c = m & A
                if c.sum() > 30:
                    d = x["sea_surface_temperature"][c] - a[c]; d2 = d - x["sses_bias"][c]
                    line += f" | q>={q} {m.mean():.2f} same {(m == A).mean():.1%} diff {np.median(d):+.2f}/{np.abs(d - np.median(d)).mean():.2f} debiased {np.nanmedian(d2):+.2f}/{np.nanmean(np.abs(d2 - np.nanmedian(d2))):.2f}"
            say.append(line)
    os.makedirs(os.path.join(arch, "hist"), exist_ok=True)
    open(os.path.join(arch, "hist", "probe.txt"), "w").write("\n".join(say) + "\n"); print("\n".join(say))


def welcome(hour, url=None):
    """NASA answers 403 to everything from some of GitHub's machines. Leave quietly; winter.yml gives the month to another one."""
    for k in range(3):
        try:
            signed(url or (URL if hour.year * 100 + hour.month >= 202504 else OLD).format(hour)); return
        except urllib.error.HTTPError as ex:
            if ex.code != 403:
                return
        except Exception:  # noqa: BLE001
            return
        time.sleep(5)
    print("::notice::NASA refuses this machine; leaving the month for another one"); sys.exit(0)


def overlap(arch):
    """The two satellites and versions side by side for the days both ran, so older winters can be trusted (or not)."""
    say = []; welcome(dt.datetime(2025, 4, 3, 9, tzinfo=dt.timezone.utc))
    for d in range(2, 7):
        for h in (2, 9, 16, 21):
            t = dt.datetime(2025, 4, d, h, tzinfo=dt.timezone.utc)
            try:
                a, b = boxes(t, url=URL)[0], boxes(t, url=OLD)[0]
            except Exception as ex:  # noqa: BLE001
                say.append(f"{t} FAIL {str(ex)[:100]}"); continue
            for k in a:
                x, y = [np.where(q[k][2]["quality_level"] >= 5, q[k][2]["sea_surface_temperature"], np.nan) for q in (a, b)]
                A, B = np.isfinite(x), np.isfinite(y); c = A & B; line = f"{t:%m-%d %H} {k:5s} clear G19 {A.mean():.2f} G16 {B.mean():.2f} both {c.mean():.2f}"
                if c.sum() > 200:
                    dd = x[c] - y[c]
                    g = PL.Grid(PL.BOXES[k], 0.02); w = {}
                    for nm, q, src in (("19", x, a), ("16", y, b)):
                        la, lo = src[k][0], src[k][1]; f = g.sample(np.where(c, q, np.nan), dict(lat0=la[0], dlat=0.02, lon0=lo[0], dlon=0.02)); w[nm] = PL.break_points(f, g)
                    line += f" | diff {np.median(dd):+.2f} spread {np.abs(dd - np.median(dd)).mean():.2f}"
                    if min(len(w["19"][0]), len(w["16"][0])) >= 15:
                        from scipy.spatial import cKDTree
                        hard = {q: P[s >= np.percentile(s, 90)] for q, (P, s) in w.items()}
                        line += f" | hardest breaks {np.median(cKDTree(hard['19']).query(hard['16'])[0]) / 1.15078:.2f} nm apart, strength {np.percentile(w['16'][1], 90) / np.percentile(w['19'][1], 90):.2f}x"
                say.append(line)
    open(os.path.join(arch, "hist", "overlap.txt"), "w").write("\n".join(say) + "\n"); print("\n".join(say))


def month(arch, m, q, workers, debias, g13=False):
    t = dt.datetime.fromisoformat(m + "-01T00:00:00+00:00"); hrs = []
    while t.strftime("%Y-%m") == m and t < dt.datetime.now(dt.timezone.utc):
        hrs.append(t); t += dt.timedelta(hours=1)
    U = g13_urls(m) if g13 else {}
    if g13:
        print(m, len(U), "GOES-13 files of", len(hrs), "hours", flush=True)
        hrs = [h for h in hrs if h in U and (h.hour <= 12 or h.hour >= 22)]   # night only: daytime files hold no water temps
        if not hrs:
            print("::notice::no GOES-13 files this month"); return
    welcome(hrs[len(hrs) // 2], U.get(hrs[len(hrs) // 2])); shut = []          # shut: refusals in a row, in case it turns us away part way
    names = ("sea_surface_temperature", "quality_level") + (("sses_bias",) if debias else ())

    def one(h):
        if len(shut) > 40:
            return h, None
        for k in range(3):
            try:
                x = boxes(h, names, url=U.get(h)); shut.clear()
                return h, x
            except urllib.error.HTTPError as ex:
                if ex.code == 404:
                    return h, None
                err = ex
                if ex.code == 403:
                    shut.append(h)
            except Exception as ex:  # noqa: BLE001
                err = ex
            time.sleep(5 * (k + 1))
        print("FAIL", PL.iso(h), str(err)[:100], flush=True)
        return h, None
    keep = {b: ([], []) for b in PL.BOXES}; geo = {}; got = n = 0
    with ThreadPoolExecutor(workers) as ex:
        for h, r in ex.map(one, hrs):
            if r is None:
                continue
            n += 1; got += r[1]
            for b, (la, lo, v) in r[0].items():
                x = v["sea_surface_temperature"] - (np.nan_to_num(v["sses_bias"]) if debias else 0)
                x = np.where((v["quality_level"] >= q) & (x > -2.5) & (x < 40), x, np.nan)
                geo[b] = (la[0], (la[-1] - la[0]) / (len(la) - 1), lo[0], (lo[-1] - lo[0]) / (len(lo) - 1))
                if np.isfinite(x).mean() > 0.002:
                    keep[b][0].append(PL.iso(h)); keep[b][1].append(encode(x))
            if n % 48 == 0:
                print(m, PL.iso(h), n, "hours", f"{got / 1e9:.2f} GB", flush=True)
    if len(shut) > 40:
        print("::notice::NASA turned this machine away part way; leaving the month for another one"); return
    os.makedirs(os.path.join(arch, "hist"), exist_ok=True)
    for b, (hh, vv) in keep.items():
        if hh:
            np.savez_compressed(os.path.join(arch, "hist", f"{b}_{m}.npz"), v=np.stack(vv), hours=np.array(hh), geo=np.array(geo[b], float))
    print(m, "done:", n, "of", len(hrs), "hours,", {b: len(k[0]) for b, k in keep.items()}, f"{got / 1e9:.2f} GB")
    if n < 0.7 * len(hrs):          # the archive itself is short some months (Feb 2025 has 79% of its hours)
        sys.exit("too many hours missing")


def probe13(arch):
    """One GOES-13 night and day hour: what is in the file and how much water each quality level keeps, before pulling 8 years."""
    import h5py
    say = []
    for m, hs in (("2014-07", (6, 18)), ("2015-01", (8, 17)), ("2011-10", (4,))):
        U = g13_urls(m); say.append(f"{m}: {len(U)} files")
        for d in (3, 17):
            for hh in hs:
                h = dt.datetime(int(m[:4]), int(m[5:]), d, hh, tzinfo=dt.timezone.utc)
                if h not in U:
                    say.append(f"  {h:%m-%d %H}Z missing"); continue
                if len(say) < 3:
                    r = Ranged(U[h])
                    with h5py.File(r, "r") as f:
                        say.append("  vars " + ", ".join(f"{k}{f[k].shape}" for k in f if hasattr(f[k], "shape")))
                        say.append("  sst attrs " + str({a: np.ravel(f["sea_surface_temperature"].attrs[a])[:3].tolist() for a in f["sea_surface_temperature"].attrs if a in ("scale_factor", "add_offset", "_FillValue", "units")}))
                B, got, _ = boxes(h, url=U[h]); line = f"  {h:%m-%d %H}Z {got / 1e6:.1f} MB"
                for b, (la, lo, v) in B.items():
                    x, ql = v["sea_surface_temperature"], v["quality_level"]; ok = np.isfinite(x)
                    line += f" | {b} {len(la)}x{len(lo)} d{abs(la[1] - la[0]):.3f} any {ok.mean():.2f} q3 {(ok & (ql >= 3)).mean():.2f} q4 {(ok & (ql >= 4)).mean():.2f} q5 {(ok & (ql >= 5)).mean():.2f} med {np.nanmedian(x) if ok.any() else float('nan'):.1f}C"
                say.append(line)
    os.makedirs(os.path.join(arch, "hist"), exist_ok=True)
    open(os.path.join(arch, "hist", "probe13.txt"), "w").write("\n".join(say) + "\n"); print("\n".join(say))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--arch", required=True); ap.add_argument("--probe", action="store_true"); ap.add_argument("--month"); ap.add_argument("--overlap", action="store_true")
    ap.add_argument("--q", type=int, default=5); ap.add_argument("--workers", type=int, default=4); ap.add_argument("--debias", action="store_true")
    ap.add_argument("--g13", action="store_true"); ap.add_argument("--probe13", action="store_true")
    ap.add_argument("--boxes", help="only these study boxes, e.g. bda,dr,imu,gua"); ap.add_argument("--west", action="store_true", help="GOES-West (17, then 18) for every hour")
    ap.add_argument("--extra", help="add a box for this run only, name:s,n,w,e (e.g. the Quepos side of Costa Rica for the hindcast)")
    a = ap.parse_args()
    if a.extra:
        nm, c = a.extra.split(":"); s0, n0, w0, e0 = map(float, c.split(",")); PL.BOXES[nm] = (s0, n0, w0, e0, "cr")
    if a.boxes:
        PL.BOXES = {b: PL.BOXES[b] for b in a.boxes.split(",")}
    if a.west:
        WURL = G18 if a.month and a.month >= "2022-12" else G17
        URL = OLD = WURL
    probe13(a.arch) if a.probe13 else probe(a.arch) if a.probe else overlap(a.arch) if a.overlap else month(a.arch, a.month, a.q, a.workers, a.debias, a.g13)
