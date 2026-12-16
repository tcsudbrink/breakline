"""Breakline global daily tiles (feature flag breakline.globalTiles; see app.js GT).

One set of value tiles per layer per day, covering the whole ocean, so any spot on earth loads the same way the
home waters do. Hourly layers (GOES, HF radar, NEXRAD, the 12 h model currents) are NOT built here; they stay as they are.

Grid: geographic, power-of-two. At zoom z a cell is 0.01 * 2^(7 - z) degrees and a tile is 128 x 128 cells:
  z7 0.01 deg (MUR's own grid)  z6 0.02  z5 0.04 (~4 km color)  z4 0.08 (~1/12 deg currents)  z3 0.16 ... z0 1.28
Tile (x, y) at zoom z covers lon -180 + x*S .. +S, lat -90 + y*S .. +S, where S = 1.28 * 2^(7 - z) degrees.
Cell (i, j) of a tile is centred at lon0 + (i + 0.5) * cell, lat0 + (j + 0.5) * cell; rows run south -> north.

Files (dated paths, so a tile never changes once written and can be cached for a year):
  <layer>/<YYYYMMDD>/<z>/<x>/<y>.gz   int16 LE, value / scale (log10 first for log layers), 32767 = no data
                                       (land, ice, outside the product); each row delta-coded (wrapping int16); gzip
  <layer>/<YYYYMMDD>/meta.json        what exists: per zoom a bitmap of tiles (row-major y * nx + x, base64)
  index.json                          newest days per layer, built time, source stamp
Tiles that are all land are not written ("ocean only"). Coarser zooms are nearest-cell samples of the source at that
zoom's cell size, the same thinning the app already does when zoomed out.

Sources (credentials come from the environment; the Action passes them as secrets):
  sst  MUR v4.1 global netCDF from NASA PO.DAAC          EARTHDATA_TOKEN
  ssta NOAA Coral Reef Watch 5 km daily SST anomaly (public netCDF, no credentials)
  chl  Copernicus gap-free L4 chlorophyll, 4 km           COPERNICUSMARINE_SERVICE_USERNAME / _PASSWORD
  zsd  Copernicus gap-free L4 clarity (Secchi depth), 4 km
  sla, ugos, vgos  Copernicus DUACS altimetry: sea level anomaly + geostrophic currents, 1/8 deg
  ftle  Fronts: app.js computeFtle run here (numba) on the published ugos/vgos tiles, 6 days, whole ocean at 0.02 deg
  depth NOAA ETOPO 2022 (60 and 15 arc-second netCDF from NCEI), base 1/240 deg, built once: --layers depth
  --test-src saved  builds from Breakline's own published copies (no credentials) for a small --box, to test the
                    pipeline and the app end to end.

Usage: python tiles.py OUT [--layers sst,chl] [--date YYYY-MM-DD] [--box s,n,w,e] [--test-src saved]
"""
import argparse
import base64
import datetime as dt
import gzip
import io
import json
import math
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request

import numpy as np

BASE, N, NONE = 0.01, 128, 32767
KEEP_DAYS = 7

# zmax: finest zoom built (matches the source's own resolution); scale: stored unit; log: stored as log10
LAYERS = {
    "sst": dict(zmax=7, scale=0.01, log=False, lo=-2.5, hi=40.0, unit="degC"),
    # v307: NOAA Coral Reef Watch's own daily SST anomaly (5 km), for "water X F warmer than usual". Our quarter-degree
    # normal read about 2 F too warm on the shelf (Oregon Inlet, Venice, Dec 10 2026); this is the map anglers check.
    "ssta": dict(zmax=5, scale=0.01, log=False, lo=-15.0, hi=15.0, unit="degC"),
    "chl": dict(zmax=5, scale=0.001, log=True, lo=0.01, hi=100.0, unit="mg/m3",
                cm=("cmems_obs-oc_glo_bgc-plankton_nrt_l4-gapfree-multi-4km_P1D", "CHL")),
    "zsd": dict(zmax=5, scale=0.001, log=True, lo=0.1, hi=100.0, unit="m",
                cm=("cmems_obs-oc_glo_bgc-transp_nrt_l4-gapfree-multi-4km_P1D", "ZSD")),
    "sla": dict(zmax=4, scale=0.001, log=False, lo=-3.0, hi=3.0, unit="m",
                cm=("cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D", "sla")),
    "ugos": dict(zmax=4, scale=0.001, log=False, lo=-5.0, hi=5.0, unit="m/s",
                 cm=("cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D", "ugos")),
    "vgos": dict(zmax=4, scale=0.001, log=False, lo=-5.0, hi=5.0, unit="m/s",
                 cm=("cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D", "vgos")),
    # Fronts: the app's own FSLE-style calculation (app.js computeFtle), run here on the published ugos/vgos tiles for
    # the whole ocean at 0.02 deg. Coarser zooms keep each block's strongest value, so the ridges stay visible.
    "ftle": dict(zmax=6, scale=0.002, log=False, lo=-5.0, hi=5.0, unit="1/day", pool="max", derived=True),
    # Depth: NOAA ETOPO 2022, a fixed dataset (built once, by hand: --layers depth). Base 1/240 deg, so z7 is ETOPO's own
    # 15 arc-second grid, z5 its 60 arc-second grid. Land heights are kept in tiles with water (coastline + hillshade).
    # z6-z7 only where there's water shallower than 3,800 m (past the deepest contour the app draws); deeper water and
    # all-land tiles come from the coarser zooms, which keep every tile with any water.
    "depth": dict(zmax=7, base=1 / 240, scale=1.0, log=False, lo=-11500.0, hi=9000.0, unit="m", static="2022-01-01"),
}
STATIC = {k for k, L in LAYERS.items() if L.get("static")}
UA = {"User-Agent": "Breakline-tiles/1.0"}


def cell(z, base=BASE):
    return base * 2 ** (7 - z)


def span(z, base=BASE):
    return N * cell(z, base)


def grid_dims(z, base=BASE):
    return math.ceil(360 / span(z, base) - 1e-9), math.ceil(180 / span(z, base) - 1e-9)


# ---------- sources: each returns an object with .lat (ascending), .lon (ascending), .sample(rows, cols) -> float32
# values in the layer's unit (NaN where there is none), .time (ISO), .stamp (changes when the source changes)
class Grid:
    def __init__(self, lat, lon, getter, time_iso, stamp):
        self.lat, self.lon, self.get, self.time, self.stamp = np.asarray(lat, float), np.asarray(lon, float), getter, time_iso, stamp
        self.dlat, self.dlon = (self.lat[-1] - self.lat[0]) / (len(self.lat) - 1), (self.lon[-1] - self.lon[0]) / (len(self.lon) - 1)

    def index(self, lats, lons):
        """Nearest source row / column for each target centre (-1 where outside)."""
        r = np.round((lats - self.lat[0]) / self.dlat).astype(np.int64)
        c = np.round((((lons - self.lon[0]) % 360)) / self.dlon).astype(np.int64)   # wraps the dateline
        r[(r < 0) | (r >= len(self.lat))] = -1
        c[c >= len(self.lon)] = -1
        return r, c


def _get(url, headers=None, timeout=600):
    with urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(headers or {})}), timeout=timeout) as r:
        return r.read()


def _h5(path_or_bytes):
    import h5py
    return h5py.File(io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes, "r")


def _unpack(ds, a):
    a = a.astype(np.float32)
    fill = ds.attrs.get("_FillValue")
    if fill is not None:
        a[a == np.asarray(fill).ravel()[0]] = np.nan
    sf, ao = ds.attrs.get("scale_factor"), ds.attrs.get("add_offset")
    if sf is not None:
        a *= float(np.asarray(sf).ravel()[0])
    if ao is not None:
        a += float(np.asarray(ao).ravel()[0])
    return a


def src_mur(day):
    """NASA JPL MUR v4.1, the whole globe at 0.01 deg (one ~400 MB netCDF a day)."""
    tok = os.environ.get("EARTHDATA_TOKEN")
    if not tok:
        raise RuntimeError("EARTHDATA_TOKEN is not set")
    tag = day.replace("-", "")
    url = ("https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/MUR-JPL-L4-GLOB-v4.1/"
           f"{tag}090000-JPL-L4_GHRSST-SSTfnd-MUR-GLOB-v02.0-fv04.1.nc")
    tmp = os.path.join(tempfile.gettempdir(), f"mur_{tag}.nc")
    if not os.path.exists(tmp):
        data = _get(url, {"Authorization": f"Bearer {tok}"}, timeout=1800)
        open(tmp, "wb").write(data)
    f = _h5(tmp)
    ds = f["analysed_sst"]
    raw = ds[0]                                            # int16, (lat, lon), lat ascending
    lat, lon = f["lat"][:], f["lon"][:]
    sf, ao = float(ds.attrs["scale_factor"][0]), float(ds.attrs["add_offset"][0])
    fill = int(np.asarray(ds.attrs["_FillValue"]).ravel()[0])

    def get(r, c):
        a = raw[np.ix_(np.maximum(r, 0), np.maximum(c, 0))].astype(np.float32)
        bad = (a == fill) | (r[:, None] < 0) | (c[None, :] < 0)
        a = a * sf + ao - 273.15
        a[bad | (a < -2.5)] = np.nan                       # MUR fills land and ice with ~-7.8 C
        return a
    return Grid(lat, lon, get, f"{day}T09:00:00Z", f"mur:{tag}")


def src_crw(day):
    """NOAA Coral Reef Watch 5 km daily SST anomaly (one ~11 MB netCDF a day, public, no credentials)."""
    tag = day.replace("-", "")
    url = f"https://www.star.nesdis.noaa.gov/pub/sod/mecb/crw/data/5km/v3.1_op/nc/v1.0/daily/ssta/{tag[:4]}/ct5km_ssta_v3.1_{tag}.nc"
    f = _h5(_get(url, timeout=300))
    ds = f["sea_surface_temperature_anomaly"]
    a = _unpack(ds, ds[0])
    lat, lon = f["lat"][:], f["lon"][:]
    if lat[0] > lat[-1]:
        lat, a = lat[::-1], a[::-1]
    a[(a < -15) | (a > 15)] = np.nan

    def get(r, c):
        v = a[np.ix_(np.maximum(r, 0), np.maximum(c, 0))].copy()
        v[(r[:, None] < 0) | (c[None, :] < 0)] = np.nan
        return v
    return Grid(lat, lon, get, f"{day}T12:00:00Z", f"crw:{tag}")


def src_cmems(key, day):
    """One day of a Copernicus Marine product, whole globe, through the official toolbox."""
    import copernicusmarine
    dsid, var = LAYERS[key]["cm"]
    tmpd = tempfile.mkdtemp()
    out = copernicusmarine.subset(dataset_id=dsid, variables=[var], start_datetime=f"{day}T00:00:00", end_datetime=f"{day}T23:59:59",
                                  output_directory=tmpd, output_filename=f"{key}.nc", disable_progress_bar=True)
    path = getattr(out, "file_path", None) or os.path.join(tmpd, f"{key}.nc")
    f = _h5(str(path))
    ds = f[var]
    a = _unpack(ds, ds[0] if ds.ndim == 3 else ds[0, 0])
    lat = f["latitude"][:] if "latitude" in f else f["lat"][:]
    lon = f["longitude"][:] if "longitude" in f else f["lon"][:]
    if lat[0] > lat[-1]:
        lat, a = lat[::-1], a[::-1]
    lo, hi = LAYERS[key]["lo"], LAYERS[key]["hi"]
    a[(a < lo) | (a > hi)] = np.nan

    def get(r, c):
        v = a[np.ix_(np.maximum(r, 0), np.maximum(c, 0))]
        v = v.copy(); v[(r[:, None] < 0) | (c[None, :] < 0)] = np.nan
        return v
    return Grid(lat, lon, get, f"{day}T12:00:00Z", f"cm:{dsid}:{day}")


SAVED = "https://tcsudbrink.github.io/breakline/live/"


def src_saved(key, day, box):
    """Test source: Breakline's own published copies (1 km MUR tiles, the zone charts) for a small box."""
    if key == "sst":
        idx = json.loads(_get(SAVED + "mur/index.json"))
        days = sorted(d for d, r in idx["days"].items() if r.get("complete"))
        day = day if day in days else days[-1]
        tag, have = day.replace("-", ""), set(idx["days"][day]["tiles"])
        s, n, w, e = box
        lat = np.arange(math.floor(s) * 100, math.ceil(n) * 100) / 100.0
        lon = np.arange(math.floor(w) * 100, math.ceil(e) * 100) / 100.0
        a = np.full((len(lat), len(lon)), np.nan, np.float32)
        for la in range(math.floor(s), math.ceil(n)):
            for lo in range(math.floor(w), math.ceil(e)):
                if f"{la}_{lo}" not in have:
                    continue
                d = np.frombuffer(gzip.decompress(_get(f"{SAVED}mur/{tag}/{la}_{lo}.gz")), "<i2").reshape(100, 100).astype(np.int32)
                q = (np.cumsum(d, axis=1) + 32768) % 65536 - 32768
                t = np.where(q == NONE, np.nan, q / 100.0).astype(np.float32)
                j0, i0 = (la - math.floor(s)) * 100, (lo - math.floor(w)) * 100
                a[j0:j0 + 100, i0:i0 + 100] = t
        stamp = f"saved-mur:{tag}"
        when = f"{day}T09:00:00Z"
    else:
        from PIL import Image
        man = json.loads(_get(SAVED + "manifest.json"))
        sk = {"chl": "chl/cm_l4", "zsd": "zsd/cm", "sla": "ssh/blend"}.get(key)
        if not sk:
            raise RuntimeError(f"no saved copy for {key}")
        s, n, w, e = box
        ents = [v for k, v in man["items"].items() if k.endswith(f"/{sk}/latest") and v.get("file")
                and v["lat0"] + (v["ny"] - 1) * v["dlat"] <= s and v["lat0"] >= n and v["lon0"] <= w and v["lon0"] + (v["nx"] - 1) * v["dlon"] >= e]
        if not ents:
            raise RuntimeError(f"no saved {key} zone covers {box}")
        ent = min(ents, key=lambda v: v["nx"] * v["ny"])
        q = np.asarray(Image.open(io.BytesIO(_get(SAVED + ent["file"]))), np.float32)
        lo_, hi_ = {"chl": (0.01, 50.0), "zsd": (0.5, 60.0), "sla": (-1.5, 1.5)}[key]
        logk = key in ("chl", "zsd")
        L0, L1 = (math.log10(lo_), math.log10(hi_)) if logk else (lo_, hi_)
        v = L0 + (q - 1) / 254 * (L1 - L0)
        v = np.where(q == 0, np.nan, 10 ** v if logk else v).astype(np.float32)
        lat = ent["lat0"] + np.arange(ent["ny"]) * ent["dlat"]
        lon = ent["lon0"] + np.arange(ent["nx"]) * ent["dlon"]
        a = v[::-1]; lat = lat[::-1]                       # saved charts are north row first
        stamp, when = f"saved-{key}:{ent['file']}", ent["time"]

    def get(r, c):
        v = a[np.ix_(np.maximum(r, 0), np.maximum(c, 0))].copy()
        v[(r[:, None] < 0) | (c[None, :] < 0)] = np.nan
        return v
    return Grid(lat, lon, get, when, stamp)


# ---------- Fronts (FSLE-style FTLE), the same calculation as app.js computeFtle, on the same input: the published
# ugos/vgos tiles at z4 (0.08 deg), the grid the app itself reads (gtCurrents)
def _gt_read(out, rel, timeout=60):
    p = os.path.join(out, *rel.split("/"))
    if os.path.exists(p):
        return open(p, "rb").read()
    base = os.environ.get("GT_PUBLIC")
    if not base:
        raise RuntimeError(f"{rel} not built here and GT_PUBLIC is not set")
    return _get(base.rstrip("/") + "/" + rel, timeout=timeout)


def _decode(b, m):
    d = np.frombuffer(gzip.decompress(b), "<i2").reshape(m["n"], m["n"]).astype(np.int32)
    q = (np.cumsum(d, axis=1) + 32768) % 65536 - 32768
    return np.where(q == m["none"], np.nan, q * m["scale"]).astype(np.float32)


def _gt_global(out, layer, day, z, box=None):
    """One layer-day at zoom z as a global array (rows south -> north), from this run's files or the published ones."""
    from concurrent.futures import ThreadPoolExecutor
    tag = day.replace("-", "")
    m = json.loads(_gt_read(out, f"{layer}/{tag}/meta.json"))
    q, n, c = m["zooms"][str(z)], m["n"], m["base"] * 2 ** (7 - z)
    bits = np.unpackbits(np.frombuffer(base64.b64decode(q["have"]), np.uint8))[: q["nx"] * q["ny"]]
    want = [(k % q["nx"], k // q["nx"]) for k in np.nonzero(bits)[0]]
    if box:
        S = n * c
        want = [(x, y) for x, y in want if -90 + (y + 1) * S > box[0] and -90 + y * S < box[1] and -180 + (x + 1) * S > box[2] and -180 + x * S < box[3]]
    a = np.full((q["ny"] * n, q["nx"] * n), np.nan, np.float32)

    def one(xy):
        x, y = xy
        a[y * n:(y + 1) * n, x * n:(x + 1) * n] = _decode(_gt_read(out, f"{layer}/{tag}/{z}/{x}/{y}.gz"), m)
    with ThreadPoolExecutor(32) as ex:
        list(ex.map(one, want))
    ny, nx = round(180 / c), round(360 / c)
    return a[:ny, :nx], m


_FTLE = None


def _ftle_kernel():
    """numba-compiled advection, a line-for-line port of computeFtle's loop (RK4, 3 h steps, backward over the days;
    a particle stops where the currents run out, as the app's `break` does). Longitude wraps around the globe."""
    global _FTLE
    if _FTLE:
        return _FTLE
    from numba import njit, prange

    @njit(cache=True, inline="always")
    def samp(A, k, lat0, dlat, lon0, dlon, ny, nx, la, lo):
        fy = (la - lat0) / dlat
        fx = ((lo - lon0) % 360.0) / dlon
        if fy < -0.5 or fy > ny - 0.5:
            return np.nan
        y0 = min(max(int(math.floor(fy)), 0), ny - 1)
        x0 = int(math.floor(fx)) % nx
        y1 = min(y0 + 1, ny - 1)
        x1 = (x0 + 1) % nx
        ty = min(max(fy - y0, 0.0), 1.0)
        tx = fx - math.floor(fx)
        s = 0.0
        w = 0.0
        a = A[k, y0, x0]
        if a == a:
            wt = (1 - tx) * (1 - ty); s += a * wt; w += wt
        b = A[k, y0, x1]
        if b == b:
            wt = tx * (1 - ty); s += b * wt; w += wt
        c = A[k, y1, x0]
        if c == c:
            wt = (1 - tx) * ty; s += c * wt; w += wt
        d = A[k, y1, x1]
        if d == d:
            wt = tx * ty; s += d * wt; w += wt
        return s / w if w > 0.25 else np.nan

    @njit(cache=True, parallel=True)
    def advect(U, V, lat0, dlat, lon0, dlon, LA, LO, OY, OX, OK):
        days, ny, nx = U.shape
        T = (days - 1) * 86400.0
        dt = -3 * 3600.0
        steps = int(round(T / -dt))
        for p in prange(LA.size):
            la = LA[p]
            lo = LO[p]
            u0 = samp(U, days - 1, lat0, dlat, lon0, dlon, ny, nx, la, lo)
            OK[p] = u0 == u0
            tt = T
            if u0 == u0:
                kla = np.empty(4)
                klo = np.empty(4)
                for _ in range(steps):
                    stop = False
                    for st in range(4):
                        if st == 0:
                            y = la; x = lo; t = tt
                        elif st == 3:
                            y = la + kla[2] * dt; x = lo + klo[2] * dt; t = tt + dt
                        else:
                            y = la + kla[st - 1] * dt / 2; x = lo + klo[st - 1] * dt / 2; t = tt + dt / 2
                        f = min(max(t / 86400.0, 0.0), days - 1.0)
                        k = min(days - 2, int(math.floor(f)))
                        a = f - k
                        ua = samp(U, k, lat0, dlat, lon0, dlon, ny, nx, y, x)
                        ub = samp(U, k + 1, lat0, dlat, lon0, dlon, ny, nx, y, x)
                        va = samp(V, k, lat0, dlat, lon0, dlon, ny, nx, y, x)
                        vb = samp(V, k + 1, lat0, dlat, lon0, dlon, ny, nx, y, x)
                        u = ua + (ub - ua) * a
                        v = va + (vb - va) * a
                        if u != u or v != v:
                            stop = True
                            break
                        kla[st] = v / 111320.0
                        klo[st] = u / (111320.0 * math.cos(y * math.pi / 180))
                    if stop:
                        break
                    la += dt / 6 * (kla[0] + 2 * kla[1] + 2 * kla[2] + kla[3])
                    lo += dt / 6 * (klo[0] + 2 * klo[1] + 2 * klo[2] + klo[3])
                    tt += dt
            OY[p] = la
            OX[p] = lo
    _FTLE = advect
    return advect


def ftle_rows(U, V, g, lats, lons, wrap):
    """FTLE for rows lats[1:-1] (lats carries one extra row each side), in 1/day, as computeFtle's last loop."""
    advect = _ftle_kernel()
    LA, LO = np.meshgrid(lats, lons, indexing="ij")
    Y, X, OK = np.empty(LA.size), np.empty(LA.size), np.empty(LA.size, np.bool_)
    advect(U, V, *g, LA.ravel().copy(), LO.ravel().copy(), Y, X, OK)
    Y, X, OK = Y.reshape(LA.shape), X.reshape(LA.shape), OK.reshape(LA.shape)
    step = lats[1] - lats[0]
    d0, Td = 2 * step, U.shape[0] - 1
    cl = np.cos(np.radians(lats[1:-1]))[:, None]
    a = (np.roll(X, -1, 1) - np.roll(X, 1, 1))[1:-1] / d0
    bb = (X[2:] - X[:-2]) * cl / d0
    cc = (np.roll(Y, -1, 1) - np.roll(Y, 1, 1))[1:-1] / d0 / cl
    dd = (Y[2:] - Y[:-2]) / d0
    c11, c12, c22 = a * a + cc * cc, a * bb + cc * dd, bb * bb + dd * dd
    tr, det = c11 + c22, c11 * c22 - c12 * c12
    lmax = tr / 2 + np.sqrt(np.maximum(0, tr * tr / 4 - det))
    with np.errstate(divide="ignore", invalid="ignore"):
        out = np.where(lmax > 0, np.log(np.sqrt(lmax)) / Td, np.nan).astype(np.float32)
    out[~OK[1:-1]] = np.nan
    if not wrap:
        out[:, 0] = out[:, -1] = np.nan                    # the app leaves its grid's edge cells empty too
    return out


def _pool(a, f, how):
    """Combine f x f blocks (NaN-aware): 'max' keeps the strongest value (Fronts ridges), 'mean' averages (depth)."""
    if f == 1:
        return a
    ny, nx = -(-a.shape[0] // f) * f, -(-a.shape[1] // f) * f
    p = np.full((ny, nx), np.nan, np.float32)
    p[:a.shape[0], :a.shape[1]] = a
    b = p.reshape(ny // f, f, nx // f, f)
    with np.errstate(invalid="ignore"), __import__("warnings").catch_warnings():
        __import__("warnings").simplefilter("ignore")
        return (np.nanmax(b, axis=(1, 3)) if how == "max" else np.nanmean(b, axis=(1, 3))).astype(np.float32)


class Pyramid:
    """A source given as one global array at the layer's finest zoom; coarser zooms pool it (no nearest-cell thinning)."""
    def __init__(self, a, zmax, base, how, time_iso, stamp):
        self.a, self.zmax, self.base, self.how, self.time, self.stamp = a, zmax, base, how, time_iso, stamp
        self.cache = {}

    def for_zoom(self, z):
        if z not in self.cache:
            a = _pool(self.a, 2 ** (self.zmax - z), self.how)
            c = cell(z, self.base)
            lat, lon = -90 + (np.arange(a.shape[0]) + 0.5) * c, -180 + (np.arange(a.shape[1]) + 0.5) * c

            def get(r, cc, a=a):
                v = a[np.ix_(np.maximum(r, 0), np.maximum(cc, 0))].copy()
                v[(r[:, None] < 0) | (cc[None, :] < 0)] = np.nan
                return v
            self.cache = {z: Grid(lat, lon, get, self.time, self.stamp)}     # one zoom at a time (memory)
        return self.cache[z]


def src_ftle(idx, out, box=None):
    """Fronts for the newest day both current layers have, from the 6 days ending there (gaps borrow the nearest day,
    as gtCurrents does; the newest must be real)."""
    have = lambda k: set(idx["layers"].get(k, {}).get("days", {}))
    common = sorted(have("ugos") & have("vgos"))
    if not common:
        raise RuntimeError("no ugos/vgos days published yet")
    end = common[-1]
    days = 6
    dates = [(dt.date.fromisoformat(end) - dt.timedelta(days=days - 1 - k)).isoformat() for k in range(days)]
    good = [k for k, d in enumerate(dates) if d in common]
    if len(good) < min(math.ceil(days / 2), int(os.environ.get("BL_FTLE_MIN_DAYS", "9"))):   # env: local tests only
        raise RuntimeError(f"only {len(good)} of {days} current days published")
    pick = [k if k in good else min(good, key=lambda g: abs(g - k)) for k in range(days)]
    pad = None if not box else (box[0] - 15, box[1] + 15, box[2] - 15, box[3] + 15)
    grids = {}
    for k in sorted(set(pick)):
        for lay in ("ugos", "vgos"):
            a, m = _gt_global(out, lay, dates[k], 4, pad)
            a[~(np.abs(a) < 3)] = np.nan                   # gtCurrents' ok()
            grids[(lay, k)] = a
    U = np.stack([grids[("ugos", k)] for k in pick])
    V = np.stack([grids[("vgos", k)] for k in pick])
    c4 = cell(4)
    g = (-90 + c4 / 2, c4, -180 + c4 / 2, c4)
    L = LAYERS["ftle"]
    c = cell(L["zmax"])
    ny, nx = round(180 / c), round(360 / c)
    res = np.full((ny, nx), np.nan, np.float32)
    if box:
        j0, j1 = max(1, int((box[0] + 90) / c)), min(ny - 1, int((box[1] + 90) / c) + 1)
        i0, i1 = max(0, int((box[2] + 180) / c)), min(nx, int((box[3] + 180) / c) + 1)
    else:
        j0, j1, i0, i1 = 1, ny - 1, 0, nx
    lons = -180 + (np.arange(i0, i1) + 0.5) * c
    t0, band = time.time(), 200
    for j in range(j0, j1, band):
        je = min(j1, j + band)
        lats = -90 + (np.arange(j - 1, je + 1) + 0.5) * c
        res[j:je, i0:i1] = ftle_rows(U, V, g, lats, lons, wrap=not box)
    # one current day with nothing in it stops every particle where it starts, and the whole ocean comes out 0 (Dec 10 2026)
    if not np.nanmax(np.abs(res)) > 0.02:
        raise RuntimeError(f"Fronts for {end} came out flat")
    print(f"ftle {end}: computed {(j1 - j0) * (i1 - i0) / 1e6:.0f} M cells in {time.time() - t0:.0f} s", flush=True)
    # a currents day built again keeps its source stamp, so its revision counts too (else Fronts made from the blank copy stays)
    cur = lambda lay, k: idx["layers"][lay]["days"][dates[k]]
    stamp = "ftle:" + ",".join(f"{dates[k]}" for k in pick) + ":" + ",".join(
        str(cur("ugos", k).get("stamp", "")) + "".join(f"@{lay[0]}{cur(lay, k)['rev']}" for lay in ("ugos", "vgos") if cur(lay, k).get("rev"))
        for k in sorted(set(pick)))
    return Pyramid(res, L["zmax"], BASE, "max", f"{end}T12:00:00Z", stamp)


# ---------- Depth: NOAA ETOPO 2022 (surface elevation, meters; negative = below sea level)
ETOPO = "https://www.ngdc.noaa.gov/thredds/fileServer/global/ETOPO2022/"


def _etopo_file(res, name):
    tmp = os.path.join(tempfile.gettempdir(), "etopo")
    os.makedirs(tmp, exist_ok=True)
    p = os.path.join(tmp, f"{res}_{name}.nc")
    if not os.path.exists(p):
        url = f"{ETOPO}{res}/{res}_surface_elev_netcdf/ETOPO_2022_v1_{res}_{name}_surface.nc"
        for k in range(4):
            try:
                open(p + ".part", "wb").write(_get(url, timeout=1800))
                os.replace(p + ".part", p)
                break
            except Exception as ex:  # noqa: BLE001
                print("  retry", name, str(ex)[:80], flush=True)
                time.sleep(10 * (k + 1))
        else:
            raise RuntimeError(f"ETOPO {res} {name} failed")
    return p


def _etopo_read(p):
    f = _h5(p)
    z, lat = f["z"][:], f["lat"][:]
    if lat[0] > lat[-1]:
        z = z[::-1]
    return np.clip(np.round(np.nan_to_num(z, nan=0.0)), -32000, 32000).astype(np.int16)


class Etopo:
    """ETOPO 2022: the 60 arc-second global grid for z0-z5 (z5 is that grid; coarser zooms average it), the 15 arc-second
    15 x 15 degree blocks for z6 (2 x 2 average) and z7 (as is). Blocks with no water are never downloaded."""
    def __init__(self, box=None):
        from collections import OrderedDict
        self.time, self.stamp, self.box = "2022-01-01T00:00:00Z", "etopo2022:v1:surface", box
        print("depth: reading ETOPO 2022 60 arc-second grid", flush=True)
        self.g60 = _etopo_read(_etopo_file("60s", "N90W180"))            # (10800, 21600), rows south -> north
        w = (self.g60 < 0).reshape(12, 900, 24, 900).any(axis=(1, 3))     # 15-degree blocks holding any water
        self.water = {(br, bc) for br, bc in zip(*np.nonzero(w))}
        if box:
            self.water = {(br, bc) for br, bc in self.water if -90 + (br + 1) * 15 > box[0] and -90 + br * 15 < box[1] and -180 + (bc + 1) * 15 > box[2] and -180 + bc * 15 < box[3]}
        self.blocks, self.cache = OrderedDict(), {}

    @staticmethod
    def _name(br, bc):
        top, left = -90 + (br + 1) * 15, -180 + bc * 15
        return f"{'N' if top >= 0 else 'S'}{abs(top):02d}{'E' if left >= 0 else 'W'}{abs(left):03d}"

    def prefetch(self):
        from concurrent.futures import ThreadPoolExecutor
        t0 = time.time()
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(lambda b: _etopo_file("15s", self._name(*b)), sorted(self.water)))
        print(f"depth: {len(self.water)} ETOPO 15 arc-second blocks with water ready in {time.time() - t0:.0f} s", flush=True)

    def _block(self, br, bc):
        k = (br, bc)
        if k in self.blocks:
            self.blocks.move_to_end(k)
            return self.blocks[k]
        b = _etopo_read(_etopo_file("15s", self._name(br, bc))) if k in self.water else None
        self.blocks[k] = b
        if len(self.blocks) > 60:
            self.blocks.popitem(last=False)
        return b

    def get15(self, r, c):
        """15 arc-second rows r / cols c (global indices, -1 = outside) -> meters."""
        out = np.full((len(r), len(c)), np.nan, np.float32)
        rv, cv = r >= 0, c >= 0
        for br in np.unique(r[rv] // 3600):
            rm = rv & (r // 3600 == br)
            for bc in np.unique(c[cv] // 3600):
                cm = cv & (c // 3600 == bc)
                b = self._block(int(br), int(bc))
                if b is None:                                # no water in this block: the 60 arc-second grid will do
                    out[np.ix_(rm, cm)] = self.g60[np.ix_(r[rm] // 4, c[cm] // 4)]
                else:
                    out[np.ix_(rm, cm)] = b[np.ix_(r[rm] % 3600, c[cm] % 3600)]
        return out

    def for_zoom(self, z):
        if z not in self.cache:
            c = cell(z, LAYERS["depth"]["base"])
            ny, nx = round(180 / c), round(360 / c)
            lat, lon = -90 + (np.arange(ny) + 0.5) * c, -180 + (np.arange(nx) + 0.5) * c
            if z == 7:
                get = self.get15
            elif z == 6:
                def get(r, cc):
                    R = np.where(r[:, None] >= 0, r[:, None] * 2 + np.arange(2), -1).ravel()
                    C = np.where(cc[:, None] >= 0, cc[:, None] * 2 + np.arange(2), -1).ravel()
                    return self.get15(R, C).reshape(len(r), 2, len(cc), 2).mean(axis=(1, 3))
            else:
                a = _pool(self.g60.astype(np.float32), 2 ** (5 - z), "mean")

                def get(r, cc, a=a):
                    v = a[np.ix_(np.maximum(r, 0), np.maximum(cc, 0))].copy()
                    v[(r[:, None] < 0) | (cc[None, :] < 0)] = np.nan
                    return v
            self.cache = {z: Grid(lat, lon, get, self.time, self.stamp)}
        return self.cache[z]

    @staticmethod
    def keep(z, v):
        wet = v < 0
        if z <= 5:
            return bool(wet.any())
        return bool((wet & (v > -3800)).any() and wet.mean() > 0.002)


# ---------- tiles
def encode(key, v):
    L = LAYERS[key]
    with np.errstate(invalid="ignore", divide="ignore"):
        x = np.log10(v) if L["log"] else v
        q = np.where(np.isfinite(x), np.clip(np.round(x / L["scale"]), -32766, 32766), NONE).astype(np.int32)
    d = np.concatenate([q[:, :1], np.diff(q, axis=1)], axis=1)
    return gzip.compress(((d + 32768) % 65536 - 32768).astype("<i2").tobytes(), 6)


def tile_range(z, box, base=BASE):
    nx, ny = grid_dims(z, base)
    if not box:
        return range(nx), range(ny)
    s, n, w, e = box
    S = span(z, base)
    return (range(max(0, int((w + 180) // S)), min(nx, int((e + 180) // S) + 1)),
            range(max(0, int((s + 90) // S)), min(ny, int((n + 90) // S) + 1)))


def build(key, day, src, out, box=None):
    L = LAYERS[key]
    base = L.get("base", BASE)
    tag = day.replace("-", "")
    root = os.path.join(out, key, tag)
    meta = dict(layer=key, date=day, time=src.time, stamp=src.stamp, n=N, base=base, zmax=L["zmax"], scale=L["scale"],
                log=L["log"], unit=L["unit"], none=NONE, zooms={}, built=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    count, size, t0 = 0, 0, time.time()
    keep = getattr(src, "keep", None)
    for z in range(L["zmax"] + 1):
        nx, ny = grid_dims(z, base)
        bits = np.zeros(nx * ny, np.uint8)
        c, S = cell(z, base), span(z, base)
        xs, ys = tile_range(z, box, base)
        g = src.for_zoom(z) if hasattr(src, "for_zoom") else src   # pooled sources: each zoom has its own grid
        for y in ys:
            lats = -90 + y * S + (np.arange(N) + 0.5) * c
            okl = lats < 90
            for x in xs:
                lons = -180 + x * S + (np.arange(N) + 0.5) * c
                r, cc = g.index(lats, lons)
                r[~okl] = -1
                if (r < 0).all() or (cc < 0).all():
                    continue
                v = g.get(r, cc)
                if not np.isfinite(v).any():
                    continue                               # all land / no data: ocean-only
                if keep and not keep(z, v):
                    continue
                b = encode(key, v)
                d = os.path.join(root, str(z), str(x))
                os.makedirs(d, exist_ok=True)
                open(os.path.join(d, f"{y}.gz"), "wb").write(b)
                bits[y * nx + x] = 1
                count += 1; size += len(b)
        meta["zooms"][str(z)] = dict(nx=nx, ny=ny, have=base64.b64encode(np.packbits(bits).tobytes()).decode(), count=int(bits.sum()))
        print(f"  {key} z{z}: {int(bits.sum())} tiles ({time.time() - t0:.0f} s)", flush=True)
    if not count:
        return dict(tiles=0, bytes=0)                      # nothing written: no meta.json for an empty day
    os.makedirs(root, exist_ok=True)
    json.dump(meta, open(os.path.join(root, "meta.json"), "w"), separators=(",", ":"))
    print(f"{key} {day}: {count} tiles, {size / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)
    return dict(tiles=count, bytes=size)


def load_index(out):
    p = os.path.join(out, "index.json")
    if os.path.exists(p):
        return json.load(open(p))
    url = os.environ.get("GT_PUBLIC")                     # the published index, so a fresh runner knows what's built
    if not url:
        return {"v": 1, "layers": {}}
    url = url.rstrip("/")
    # 2026-12-11: the Worker hit Cloudflare's free daily request limit, this read failed, and the run published an index
    # built from nothing: water temp and depth vanished from it for everyone. Now only a real 404 means "no index yet";
    # any other failure stops the run, and the old index stays up.
    idx = None
    for k in range(4):
        try:
            idx = json.loads(_get(url + "/index.json?t=%d" % time.time(), timeout=30))
            break
        except urllib.error.HTTPError as ex:
            if ex.code == 404:
                print("no published index yet")
                idx = {"v": 1, "layers": {}}
                break
            err = ex
        except Exception as ex:  # noqa: BLE001
            err = ex
        time.sleep(20 * (k + 1))
    if idx is None:
        print(f"::error::could not read the published index ({str(err)[:120]}); stopping so a blank index is never published", flush=True)
        sys.exit(1)
    repair_index(idx, url)
    return idx


REPAIRED = []   # days put back in the index this run: the index has to be uploaded even when nothing new was built


def repair_index(idx, url):
    """Put back any day whose tiles are still in the bucket but missing from the index (the Dec 11 2026 blank index).
    A day's meta.json goes up with its tiles, so if it is there the day is whole."""
    today = dt.datetime.now(dt.timezone.utc).date()
    for key, L in LAYERS.items():
        lay = idx["layers"].setdefault(key, {"days": {}})
        days = [L["static"]] if L.get("static") else [(today - dt.timedelta(days=k)).isoformat() for k in range(KEEP_DAYS + 2)]
        for day in days:
            if day in lay["days"]:
                continue
            try:
                m = json.loads(_get(f"{url}/{key}/{day.replace('-', '')}/meta.json", timeout=30))
            except Exception:  # noqa: BLE001
                continue
            n = sum(int(z.get("count", 0)) for z in m.get("zooms", {}).values())
            if n:
                lay["days"][day] = dict(time=m.get("time", f"{day}T12:00:00Z"), stamp=m.get("stamp", "repaired"), tiles=n, bytes=0)
                print(f"repaired the index: {key} {day} ({n} tiles)", flush=True)
                REPAIRED.append(f"{key}/{day}")


def put_day(lay, day, src, info):
    """List a built day. Tiles cache for a year at their dated path, so a day built again gets a revision the app adds to
    the address; otherwise anyone who saw the first copy would keep it."""
    old = lay["days"].get(day)
    if old or day in lay.get("blank", []):
        info = dict(info, rev=(old or {}).get("rev", 0) + 1)
    lay["blank"] = [d for d in lay.get("blank", []) if d != day]
    lay["days"][day] = dict(time=src.time, stamp=src.stamp, **info)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--layers", default="sst,ssta,chl,zsd,sla,ugos,vgos,ftle")
    ap.add_argument("--date")
    ap.add_argument("--box")
    ap.add_argument("--test-src")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    box = tuple(float(x) for x in a.box.split(",")) if a.box else None
    idx = load_index(a.out)
    today = dt.datetime.now(dt.timezone.utc).date()
    built, failed = [f"index:{d}" for d in REPAIRED], []
    for key in a.layers.split(","):
        lay = idx["layers"].setdefault(key, {"days": {}})
        # Copernicus sometimes serves a day with nothing in it (altimetry, Dec 9 2026). Never publish that as a day: list it
        # as blank (the app then shows the day before) and look again on every run.
        blank = set(lay.get("blank", [])) | {d for d, r in lay["days"].items() if not r.get("tiles")}
        lay["days"] = {d: r for d, r in lay["days"].items() if r.get("tiles")}
        lay["blank"] = sorted(d for d in blank if d >= (today - dt.timedelta(days=10)).isoformat())
        if key in STATIC or key == "ftle":
            # depth: a fixed dataset, built once. Fronts: follows the newest published currents day (built above in
            # this same run, or earlier), so it is rebuilt only when that day (or one of the 5 before it) changes
            try:
                if key in STATIC:
                    day = LAYERS[key]["static"]
                    if day in lay["days"] and not a.force:
                        continue
                    src = Etopo(box)
                    src.prefetch()
                else:
                    src = src_ftle(idx, a.out, box)
                    day = src.time[:10]
                    if any(d.get("stamp") == src.stamp for d in lay["days"].values()) and not a.force:
                        print(f"{key} {day}: currents unchanged, skipped", flush=True)
                        continue
                info = build(key, day, src, a.out, box)
                if not info["tiles"]:
                    raise RuntimeError(f"{day} came out empty")
            except Exception as ex:  # noqa: BLE001
                failed.append(key); print(f"::warning::{key} build failed: {str(ex)[:200]}", flush=True)
                continue
            put_day(lay, day, src, info)
            built.append(f"{key}/{day}")
            for d in sorted(lay["days"])[:-KEEP_DAYS]:
                lay.setdefault("expired", []).append(d); lay["days"].pop(d)
            continue
        # newest first: MUR runs ~1 day behind, ocean color ~1 day, altimetry same day
        cands = [a.date] if a.date else [(today - dt.timedelta(days=d)).isoformat() for d in range(0, 4)]
        for day in cands:
            if day in lay["days"] and not a.force:
                break                                      # newest available day already built: nothing changed
            try:
                src = (src_saved(key, day, box) if a.test_src == "saved" else src_mur(day) if key == "sst" else src_crw(day) if key == "ssta" else src_cmems(key, day))
            except Exception as ex:  # noqa: BLE001
                # a day newer than what we have that should be out by now (sst: yesterday) is a warning, so it shows on the run page
                late = key == "sst" and day == (today - dt.timedelta(days=1)).isoformat() and dt.datetime.now(dt.timezone.utc).hour >= 12
                print(f"{'::warning::' if late else ''}{key} {day}: not available ({str(ex)[:120]})", flush=True)
                continue
            day = src.time[:10]                            # the data's own date (a source can answer with an older day)
            if any(d.get("stamp") == src.stamp for d in lay["days"].values()) and not a.force:
                print(f"{key} {day}: source unchanged ({src.stamp}), skipped", flush=True)
                break
            try:
                info = build(key, day, src, a.out, box)
            except Exception as ex:  # noqa: BLE001
                failed.append(key); print(f"::warning::{key} {day} build failed: {ex}", flush=True)
                break
            if not info["tiles"]:
                print(f"{key} {day}: blank at the source, trying the day before", flush=True)
                lay["blank"] = sorted(set(lay["blank"]) | {day})
                continue
            put_day(lay, day, src, info)
            built.append(f"{key}/{day}")
            break
        # Fronts reads 6 days of currents: fill in any of the 5 days before the newest that aren't built (the first run,
        # or a day Copernicus skipped and later filled in). Old days are final in Copernicus' NRT product.
        if key in ("ugos", "vgos") and lay["days"] and not a.date and a.test_src != "saved":
            newest = dt.date.fromisoformat(max(lay["days"]))
            for k in range(1, 6):
                day = (newest - dt.timedelta(days=k)).isoformat()
                if day in lay["days"]:
                    continue
                try:
                    src = src_cmems(key, day)
                    info = build(key, day, src, a.out, box)
                    if not info["tiles"]:
                        lay["blank"] = sorted(set(lay["blank"]) | {day})
                        continue
                    put_day(lay, day, src, info)
                    built.append(f"{key}/{day}")
                except Exception as ex:  # noqa: BLE001
                    print(f"{key} {day}: backfill not available ({str(ex)[:120]})", flush=True)
        # keep the newest KEEP_DAYS
        for d in sorted(lay["days"])[:-KEEP_DAYS]:
            lay.setdefault("expired", []).append(d); lay["days"].pop(d)
    idx["built"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    os.makedirs(a.out, exist_ok=True)
    json.dump(idx, open(os.path.join(a.out, "index.json"), "w"), separators=(",", ":"))
    # stale alarm: a layer whose newest day is more than 3 days old (2 was the sources' normal lag: chlorophyll tripped it
    # every evening when the UTC date turned over, Dec 15-16)
    stale = []
    for key, lay in idx["layers"].items():
        if key in STATIC:
            continue
        newest = max(lay["days"]) if lay["days"] else None
        if not newest or (today - dt.date.fromisoformat(newest)).days > 3:
            stale.append(f"{key} (newest {newest or 'none'})")
    if stale:
        print(f"::error::global tiles stale more than 3 days: {', '.join(stale)}", flush=True)
    gh = os.environ.get("GITHUB_OUTPUT")
    if gh:
        open(gh, "a").write(f"built={'true' if built else 'false'}\nstale={'true' if stale else 'false'}\n")
    print("built:", built or "nothing new", "| failed:", failed or "none")


if __name__ == "__main__":
    sys.exit(main())
