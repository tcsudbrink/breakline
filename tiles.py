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
  chl  Copernicus gap-free L4 chlorophyll, 4 km           COPERNICUSMARINE_SERVICE_USERNAME / _PASSWORD
  zsd  Copernicus gap-free L4 clarity (Secchi depth), 4 km
  sla, ugos, vgos  Copernicus DUACS altimetry: sea level anomaly + geostrophic currents, 1/8 deg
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
import urllib.request

import numpy as np

BASE, N, NONE = 0.01, 128, 32767
KEEP_DAYS = 7

# zmax: finest zoom built (matches the source's own resolution); scale: stored unit; log: stored as log10
LAYERS = {
    "sst": dict(zmax=7, scale=0.01, log=False, lo=-2.5, hi=40.0, unit="degC"),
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
}
UA = {"User-Agent": "Breakline-tiles/1.0"}


def cell(z):
    return BASE * 2 ** (7 - z)


def span(z):
    return N * cell(z)


def grid_dims(z):
    return math.ceil(360 / span(z) - 1e-9), math.ceil(180 / span(z) - 1e-9)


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


# ---------- tiles
def encode(key, v):
    L = LAYERS[key]
    with np.errstate(invalid="ignore", divide="ignore"):
        x = np.log10(v) if L["log"] else v
        q = np.where(np.isfinite(x), np.clip(np.round(x / L["scale"]), -32766, 32766), NONE).astype(np.int32)
    d = np.concatenate([q[:, :1], np.diff(q, axis=1)], axis=1)
    return gzip.compress(((d + 32768) % 65536 - 32768).astype("<i2").tobytes(), 6)


def tile_range(z, box):
    nx, ny = grid_dims(z)
    if not box:
        return range(nx), range(ny)
    s, n, w, e = box
    S = span(z)
    return (range(max(0, int((w + 180) // S)), min(nx, int((e + 180) // S) + 1)),
            range(max(0, int((s + 90) // S)), min(ny, int((n + 90) // S) + 1)))


def build(key, day, src, out, box=None):
    L = LAYERS[key]
    tag = day.replace("-", "")
    root = os.path.join(out, key, tag)
    meta = dict(layer=key, date=day, time=src.time, stamp=src.stamp, n=N, base=BASE, zmax=L["zmax"], scale=L["scale"],
                log=L["log"], unit=L["unit"], none=NONE, zooms={}, built=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    count, size, t0 = 0, 0, time.time()
    for z in range(L["zmax"] + 1):
        nx, ny = grid_dims(z)
        bits = np.zeros(nx * ny, np.uint8)
        c, S = cell(z), span(z)
        xs, ys = tile_range(z, box)
        for y in ys:
            lats = -90 + y * S + (np.arange(N) + 0.5) * c
            okl = lats < 90
            for x in xs:
                lons = -180 + x * S + (np.arange(N) + 0.5) * c
                r, cc = src.index(lats, lons)
                r[~okl] = -1
                if (r < 0).all() or (cc < 0).all():
                    continue
                v = src.get(r, cc)
                if not np.isfinite(v).any():
                    continue                               # all land / no data: ocean-only
                b = encode(key, v)
                d = os.path.join(root, str(z), str(x))
                os.makedirs(d, exist_ok=True)
                open(os.path.join(d, f"{y}.gz"), "wb").write(b)
                bits[y * nx + x] = 1
                count += 1; size += len(b)
        meta["zooms"][str(z)] = dict(nx=nx, ny=ny, have=base64.b64encode(np.packbits(bits).tobytes()).decode(), count=int(bits.sum()))
    os.makedirs(root, exist_ok=True)
    json.dump(meta, open(os.path.join(root, "meta.json"), "w"), separators=(",", ":"))
    print(f"{key} {day}: {count} tiles, {size / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)
    return dict(tiles=count, bytes=size)


def load_index(out):
    p = os.path.join(out, "index.json")
    if os.path.exists(p):
        return json.load(open(p))
    url = os.environ.get("GT_PUBLIC")                     # the published index, so a fresh runner knows what's built
    if url:
        try:
            return json.loads(_get(url.rstrip("/") + "/index.json", timeout=30))
        except Exception as ex:  # noqa: BLE001
            print("no published index yet:", str(ex)[:80])
    return {"v": 1, "layers": {}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--layers", default="sst,chl,zsd,sla,ugos,vgos")
    ap.add_argument("--date")
    ap.add_argument("--box")
    ap.add_argument("--test-src")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    box = tuple(float(x) for x in a.box.split(",")) if a.box else None
    idx = load_index(a.out)
    today = dt.datetime.now(dt.timezone.utc).date()
    built, failed = [], []
    for key in a.layers.split(","):
        lay = idx["layers"].setdefault(key, {"days": {}})
        # newest first: MUR runs ~1 day behind, ocean color ~1 day, altimetry same day
        cands = [a.date] if a.date else [(today - dt.timedelta(days=d)).isoformat() for d in range(0, 4)]
        for day in cands:
            if day in lay["days"] and not a.force:
                break                                      # newest available day already built: nothing changed
            try:
                src = (src_saved(key, day, box) if a.test_src == "saved" else src_mur(day) if key == "sst" else src_cmems(key, day))
            except Exception as ex:  # noqa: BLE001
                print(f"{key} {day}: not available ({str(ex)[:120]})", flush=True)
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
            lay["days"][day] = dict(time=src.time, stamp=src.stamp, **info)
            built.append(f"{key}/{day}")
            break
        # keep the newest KEEP_DAYS
        for d in sorted(lay["days"])[:-KEEP_DAYS]:
            lay.setdefault("expired", []).append(d); lay["days"].pop(d)
    idx["built"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    os.makedirs(a.out, exist_ok=True)
    json.dump(idx, open(os.path.join(a.out, "index.json"), "w"), separators=(",", ":"))
    # stale alarm: a layer whose newest day is more than 2 days old
    stale = []
    for key, lay in idx["layers"].items():
        newest = max(lay["days"]) if lay["days"] else None
        if not newest or (today - dt.date.fromisoformat(newest)).days > 2:
            stale.append(f"{key} (newest {newest or 'none'})")
    if stale:
        print(f"::error::global tiles stale more than 2 days: {', '.join(stale)}", flush=True)
    gh = os.environ.get("GITHUB_OUTPUT")
    if gh:
        open(gh, "a").write(f"built={'true' if built else 'false'}\nstale={'true' if stale else 'false'}\n")
    print("built:", built or "nothing new", "| failed:", failed or "none")


if __name__ == "__main__":
    sys.exit(main())
