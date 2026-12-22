"""Breakline prefetch: our own copy of NOAA's charts.

Checks NOAA every 10 minutes for new charts in each zone and saves each one as a small 8-bit
grayscale PNG (value-encoded) plus live/manifest.json, so the app and the chart picker load them
from the Netlify CDN in about a second instead of waiting on NOAA.

    python prefetch.py [out_dir]          (default: live/)

Only fetches what isn't already in out_dir, and prunes anything older than the keep windows.
Runs on GitHub Actions every 10 minutes (.github/workflows/prefetch.yml); also works locally.
If NOAA is down, the app falls back to these copies, and Find your water searches them.
Sets changed=true|false in $GITHUB_OUTPUT so the workflow only republishes when something is new.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import io
import json
import math
import os
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image

OUT = sys.argv[1] if len(sys.argv) > 1 else "live"
# Zones prefetched every hour (keep in sync with ZONES in app.js)
ZONES = {
    "east": dict(s=23.0, n=46.0, w=-98.0, e=-60.0),   # Texas to Nova Scotia
    "fl": dict(s=20.0, n=28.5, w=-85.0, e=-72.0),     # Florida Keys, Straits, Bahamas
    "cr": dict(s=-1.0, n=13.0, w=-96.0, e=-78.0),     # Pacific Costa Rica + Panama, out past Cocos
    "cabo": dict(s=21.0, n=27.5, w=-117.0, e=-106.5), # Cabo San Lucas, East Cape, Mag Bay
    "chiapas": dict(s=11.5, n=17.5, w=-98.0, e=-90.0),
    "cancun": dict(s=18.5, n=23.5, w=-89.0, e=-84.0),
    "puntacana": dict(s=16.5, n=23.5, w=-73.5, e=-66.0),   # v243: up to Turks & Caicos, which no hourly box covered
    "stlucia": dict(s=11.5, n=16.0, w=-63.0, e=-59.0),
    "cv": dict(s=13.5, n=18.0, w=-26.5, e=-21.5),     # Cape Verde (GOES-19 still sees it, low on the horizon)
    "azo": dict(s=35.5, n=41.0, w=-32.5, e=-24.0),
    "can": dict(s=26.5, n=30.5, w=-19.0, e=-12.5),
    "esp": dict(s=35.0, n=44.5, w=-10.0, e=5.0),
    "sey": dict(s=-8.0, n=-2.0, w=52.0, e=58.0),
    "pr": dict(s=16.5, n=20.0, w=-68.5, e=-63.5),      # Puerto Rico, USVI, BVI
    # v52: Hawaii, Southern California, South & East Africa, Australia (keep in sync with build_bathy.py)
    "haw": dict(s=17.5, n=23.5, w=-161.5, e=-153.5),
    "cal": dict(s=29.5, n=35.0, w=-122.0, e=-116.0),
    "zaf": dict(s=-36.5, n=-27.0, w=16.0, e=33.5),
    "ken": dict(s=-11.0, n=-1.5, w=38.5, e=45.0),
    "moz": dict(s=-27.0, n=-18.5, w=32.5, e=38.5),
    "qld": dict(s=-28.5, n=-14.0, w=144.5, e=156.0),
    "nsw": dict(s=-38.5, n=-28.0, w=148.5, e=155.5),
    "vic": dict(s=-44.5, n=-37.0, w=137.0, e=150.5),
    "wa": dict(s=-33.0, n=-20.0, w=111.0, e=116.5),
    # v94: El Salvador/Nicaragua, Panama, Honduras/Belize/Jamaica/Cayman, Venezuela/ABC/Colombia, Ecuador/Galapagos, Brazil NE + SE
    "cam": dict(s=10.5, n=15.0, w=-91.5, e=-85.5),
    "pan": dict(s=4.5, n=10.0, w=-83.0, e=-77.0),
    "hon": dict(s=15.0, n=19.5, w=-89.0, e=-76.0),
    "ven": dict(s=9.5, n=13.5, w=-76.5, e=-60.5),
    "ecu": dict(s=-4.0, n=2.0, w=-92.5, e=-79.5),
    "brn": dict(s=-9.5, n=1.5, w=-41.0, e=-28.5),
    "brs": dict(s=-25.5, n=-18.5, w=-48.5, e=-37.5),
    "per": dict(s=-14.0, n=-3.0, w=-82.5, e=-76.0),
    "chi": dict(s=-24.5, n=-17.5, w=-73.5, e=-69.5),
    "col": dict(s=1.0, n=7.5, w=-81.0, e=-76.5),
    # v101: Mexico Pacific, Leeward Islands, Bahia, Madeira, Mauritius & Reunion, New Zealand
    "mxp": dict(s=15.5, n=23.8, w=-107.5, e=-98.5),
    "lee": dict(s=15.5, n=19.0, w=-64.0, e=-60.5),
    "bba": dict(s=-18.8, n=-9.2, w=-40.5, e=-34.8),
    "mad": dict(s=31.5, n=34.0, w=-18.5, e=-15.5),
    "mus": dict(s=-22.0, n=-19.0, w=54.8, e=58.3),
    "nz": dict(s=-38.5, n=-34.0, w=172.0, e=179.0),
    # v165: Oregon-Washington albacore grounds, Central & Northern California (Monterey to Bodega and out past the Farallones)
    "pnw": dict(s=41.5, n=49.0, w=-130.0, e=-123.5),
    "ncal": dict(s=34.5, n=40.0, w=-126.0, e=-120.5),
}
# Which GOES satellite sees each zone hourly (none: outside the Americas, no hourly SST)
GOES_SAT = {z: 19 for z in ZONES}
GOES_SAT.update(haw=18, cal=18, pnw=18, ncal=18)
for z in ("zaf", "ken", "moz", "qld", "nsw", "vic", "wa", "azo", "can", "esp", "sey", "mad", "mus", "nz"):
    GOES_SAT.pop(z)
CELL = 0.04                                           # ~4 km: plenty for overview + thumbnails
# (GOES-19 hourly covers every zone; NOAA-21's US sector reaches 142W-52W, 0-60N, so it covers them too)
HOSTS = {
    "pfeg": "https://coastwatch.pfeg.noaa.gov/erddap/",
    "cw": "https://coastwatch.noaa.gov/erddap/",
    "aoml": "https://cwcgom.aoml.noaa.gov/erddap/",
}
# key: (family, host, dataset, variable, native res, lat ascending, has altitude dim, time-of-day)
SOURCES = {
    "sst/mur": ("sst", "pfeg", "jplMURSST41", "analysed_sst", 0.01, True, False, "09:00:00Z"),
    "sst/geopolar": ("sst", "pfeg", "nesdisBLENDEDsstDNDaily", "analysed_sst", 0.05, True, False, "12:00:00Z"),
    "sst/pmday": ("sst", "cw", "noaacwLEOACSPOSSTL3SnrtPMDay", "sea_surface_temperature", 0.02, False, False, "12:00:00Z"),
    "sst/amday": ("sst", "cw", "noaacwLEOACSPOSSTL3SnrtAMDay", "sea_surface_temperature", 0.02, False, False, "12:00:00Z"),
    "sst/pmnight": ("sst", "cw", "noaacwLEOACSPOSSTL3SnrtPMNight", "sea_surface_temperature", 0.02, False, False, "12:00:00Z"),
    "sst/amnight": ("sst", "cw", "noaacwLEOACSPOSSTL3SnrtAMNight", "sea_surface_temperature", 0.02, False, False, "12:00:00Z"),
    "chl/dineof": ("chl", "pfeg", "noaacwNPPN20S3ASCIDINEOF2kmDaily", "chlor_a", 0.02083, False, True, "12:00:00Z"),
    "chl/s3a": ("chl", "cw", "noaacwS3AOLCIchlaDaily", "chlor_a", 0.0375, False, True, "12:00:00Z"),
    "chl/s3b": ("chl", "cw", "noaacwS3BOLCIchlaDaily", "chlor_a", 0.0375, False, True, "12:00:00Z"),
    # chl/n21 (noaacwN21VIIRSchlaSectorUSDaily) moved to NASA Dec 2026: NOAA stopped updating it on Dec 5. run_nasa_chl()
    # chl/n20 (noaacwN20VIIRSchlaDaily) dropped Nov 2026: NOAA stopped updating it on Nov 18, so every ask 404'd
    "goes": ("sst", "aoml", "goes19SSThourly", "sst", 0.02, True, False, None),
    # Daily products kept as "latest" only (refreshed when older than LATEST_MAX_AGE_H)
    "ssh/blend": ("sla", "cw", "noaacwBLENDEDsshDaily", "sla", 0.25, True, False, None),
    "mld/ohc": ("mld", "cw", "noaacwOHC14na", "omld", 0.25, True, False, None),
    "sss/smap": ("sss", "cw", "noaacwSMAPsssDaily", "sss", 0.25, True, True, None),
    "cur/u": ("cur", "cw", "noaacwBLENDEDNRTcurrentsDaily", "u_current", 0.25, True, False, None),
    "cur/v": ("cur", "cw", "noaacwBLENDEDNRTcurrentsDaily", "v_current", 0.25, True, False, None),
}
LATEST = {"chl/dineof", "ssh/blend", "mld/ohc", "sss/smap", "cur/u", "cur/v"}
LATEST_MAX_AGE_H = 3
_FAR = {"haw", "cal", "pnw", "ncal", "zaf", "ken", "moz", "qld", "nsw", "vic", "wa", "azo", "can", "esp", "sey"}
NOT_IN = {"mld/ohc": {"cr", "cabo", "cv", "cam", "ecu", "brn", "brs", "per", "chi", "col"} | _FAR,          # NOAA's mixed-layer product is North Atlantic + Gulf only
          }
MODELS = ("hycom", "rtofs")                           # ocean-model currents, see models.py
MODEL_MAX_AGE_H = 3
DAYS = {"sst": 4, "chl": 7}
GOES_CELL = 0.02                                      # v331: the satellite's own ~2 km (0.04 threw away 70% of the detail)
GOES_HOURS = 72                                       # 3 days of hourly scans: feeds the 3-day composite and the offshore pack
# 8-bit encodings (0 = no data): SST in deg C, chlorophyll as log10(mg/m3). Mirrored in app.js (PRE_ENC).
ENC = {"sst": (-2.0, 34.0, False), "chl": (0.01, 50.0, True),
       "sla": (-1.5, 1.5, False), "mld": (1.0, 1000.0, True), "sss": (20.0, 42.0, False), "cur": (-2.5, 2.5, False),
       "zsd": (0.5, 60.0, True), "afai": (-0.002, 0.004, False),
       # v219: NOAA clips the index at -0.002, so clear blue water sat on the floor, read as cloud, and hid ~25% of the weed next to it
       "afai2": (-0.0021, 0.004, False)}


def get(url, timeout=150):
    req = urllib.request.Request(url, headers={"User-Agent": "Breakline-prefetch/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def parse_asc(text, var):
    sec, key = {}, None
    for line in text.split("\n"):
        m = re.match(r"^(\w+\.\w+)((?:\[\d+\])+)\s*$", line)
        if m:
            key = m.group(1); sec[key] = []; continue
        if not key:
            continue
        if not line.strip():
            key = None; continue
        sec[key].append(re.sub(r"^(\[\d+\])+,\s*", "", line))
    nums = lambda k: [x.strip() for x in ",".join(sec[k]).split(",")]  # noqa: E731
    lat = np.array([float(x) for x in nums(f"{var}.latitude")])
    lon = np.array([float(x) for x in nums(f"{var}.longitude")])
    t = float(nums(f"{var}.time")[-1])
    v = np.array([float(x) if x not in ("", "NaN") else np.nan for x in nums(f"{var}.{var}")], dtype=np.float32)
    v = v[-len(lat) * len(lon):].reshape(len(lat), len(lon))
    if lat[0] < lat[-1]:                 # store north row first (image top)
        lat, v = lat[::-1], v[::-1]
    return lat, lon, v, dt.datetime.fromtimestamp(t, dt.timezone.utc)


def encode(enc, v):
    lo, hi, log = ENC[enc]
    with np.errstate(invalid="ignore", divide="ignore"):
        if log:
            v = np.log10(np.clip(v, lo, hi)); lo, hi = math.log10(lo), math.log10(hi)
        q = np.round(1 + (np.clip(v, lo, hi) - lo) / (hi - lo) * 254)
    q[~np.isfinite(v)] = 0
    return q.astype(np.uint8)


def fetch(zone, key, when, time_str):
    """One chart for one zone. Returns a manifest entry, or {'none': True} when there was no pass."""
    fam, host, ds, var, res, asc, alt, _ = SOURCES[key]
    box = ZONES[zone]
    stride = max(1, round(CELL / res))
    la = f"({box['s']}):{stride}:({box['n']})" if asc else f"({box['n']}):{stride}:({box['s']})"
    q = f"{var}[({time_str})]{'[(0.0)]' if alt else ''}[{la}][({box['w']}):{stride}:({box['e']})]"
    lat, lon, v, t = parse_asc(get(f"{HOSTS[host]}griddap/{ds}.asc?{urllib.parse.quote(q, safe='')}"), var)
    if key == "goes":
        if t.strftime("%Y-%m-%dT%H:00:00Z") != when:
            return {"none": True}
    elif when != "latest" and t.date().isoformat() != when:   # ERDDAP snapped to another day: no pass that day
        return {"none": True}
    if not np.isfinite(v).any():
        return {"none": True, "cloud": True}
    # "latest" files carry the data date, so a refreshed copy never hides behind a cached old one
    tag = t.strftime("%Y%m%d") + "L" if when == "latest" else when.replace(':', '').replace('-', '')
    fn = f"{zone}_{key.replace('/', '_')}_{tag}.png"
    Image.fromarray(encode(fam, v), "L").save(os.path.join(OUT, fn), optimize=True)
    return {
        "file": fn, "enc": fam, "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lat0": round(float(lat[0]), 5), "dlat": round(float(lat[1] - lat[0]), 6),
        "lon0": round(float(lon[0]), 5), "dlon": round(float(lon[1] - lon[0]), 6),
        "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso(),
    }


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def age_h(e):
    """Hours since we last asked NOAA for this entry (old entries without a stamp count as old)."""
    try:
        return (dt.datetime.now(dt.timezone.utc) - dt.datetime.strptime(e["got"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)).total_seconds() / 3600
    except Exception:  # noqa: BLE001
        return 99.0


def _fits(e, box):
    """False when this saved hour was cut to an older, different box for the zone."""
    return not e.get("file") or (abs(e["lat0"] - box["n"]) < 0.1 and abs(e["lon0"] - box["w"]) < 0.1)


def run_goes(items, now, deadline, per_run=30):
    """Cut each missing hour of the last GOES_HOURS into every zone that satellite sees. GOES-19 (East) first, then
    GOES-18 (West: Hawaii, California). Newest hours first; a slow run picks up the rest."""
    import goes
    changed = False
    for sat in (19, 18):
        zs = {z: ZONES[z] for z, s in GOES_SAT.items() if s == sat}
        if not zs:
            continue
        n = 0
        for h in range(1, GOES_HOURS + 2):                   # the files land about an hour after the scan
            hour = (now - dt.timedelta(hours=h)).replace(minute=0, second=0, microsecond=0)
            hs = hour.strftime("%Y-%m-%dT%H:00:00Z")
            ents = [items.get(f"{z}/goes/{hs}") for z in zs]
            # done when every zone has it; an hour NOAA hadn't posted yet is asked again after 20 minutes
            if all(e and _fits(e, zs[z]) and (not e.get("none") or e.get("cloud") or age_h(e) < 0.33 or h > 8) for z, e in zip(zs, ents)):
                continue
            if n >= per_run or time.time() > deadline:
                print(f"GOES-{sat}: more hours left for the next run", flush=True); break
            n += 1
            try:
                key = goes.file_for(hour, sat)
                if not key:
                    for z in zs:
                        if not (items.get(f"{z}/goes/{hs}") or {}).get("file"):
                            items[f"{z}/goes/{hs}"] = {"none": True, "got": now_iso()}
                    changed = True; print("none", f"goes{sat}", hs, flush=True); continue
                sc = goes.Scene(key, sat)
                for z, box in zs.items():
                    lat, lon, v = sc.cut(box, GOES_CELL)
                    if not np.isfinite(v).any():
                        items[f"{z}/goes/{hs}"] = {"none": True, "cloud": True, "got": now_iso()}; continue
                    old = items.get(f"{z}/goes/{hs}") or {}
                    if old.get("file") and _fits(old, box):
                        continue
                    # a box that was resized gets a new file name, so no phone reads the old picture with the new corners
                    fn = f"{z}_goes_{hs.replace(':', '').replace('-', '')}{'b' if old.get('file') else ''}.png"
                    if old.get("file"):
                        retire(old["file"])
                    Image.fromarray(encode("sst", v), "L").save(os.path.join(OUT, fn), optimize=True)
                    items[f"{z}/goes/{hs}"] = {"file": fn, "enc": "sst", "time": sc.hour.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                               "lat0": round(float(lat[0]), 5), "dlat": round(float(lat[1] - lat[0]), 6),
                                               "lon0": round(float(lon[0]), 5), "dlon": round(float(lon[1] - lon[0]), 6),
                                               "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso()}
                changed = True; print("OK  ", f"goes{sat}", hs, flush=True)
            except Exception as ex:  # noqa: BLE001
                print("FAIL", f"goes{sat}", hs, str(ex)[:100], flush=True)
    return changed


AOML_GOES = "https://cwcgom.aoml.noaa.gov/erddap/griddap/goes19SSThourly"


def run_goes_aoml(items, now, deadline, per_run=12, hours_back=48):
    """v334: NOAA AOML's hourly GOES-19 water temps (0.02 deg) use a much better cloud screen than the satellite's own
    Level-2 product (Dec 11 4 PM off Florida: 46% of the water clear vs 18%; RipCharts' tiles match AOML). AOML posts each
    hour about 4-5 h late, so the newest hours stay on the Level-2 cut from run_goes() and are swapped for AOML's when it
    has them. Newest first, a few zone-hours per run, so NOAA sees a gentle client."""
    import io
    try:
        from scipy.io import netcdf_file
        lines = get(f"{AOML_GOES}.csv?time", 60).splitlines()[2:]
    except Exception as ex:  # noqa: BLE001
        print("AOML hourly: no time list:", str(ex)[:100], flush=True); return False
    cut = (now - dt.timedelta(hours=min(GOES_HOURS, hours_back))).strftime("%Y-%m-%dT%H:00:00Z")
    hours = sorted({ln.strip() for ln in lines if ln.strip() >= cut}, reverse=True)
    zs = {z: ZONES[z] for z, s in GOES_SAT.items() if s == 19 and ZONES[z]["w"] >= -134 and ZONES[z]["e"] <= -16 and abs(ZONES[z]["s"]) <= 60 and abs(ZONES[z]["n"]) <= 60}
    changed, n, fails = False, 0, 0
    for hs in hours:
        for z, box in zs.items():
            k = f"{z}/goes/{hs}"; e = items.get(k) or {}
            if e.get("src") == "aoml" and _fits(e, box):
                continue
            if e.get("aomlNone") == hs:                  # AOML had nothing here for this hour: keep the Level-2 cut
                continue
            if n >= per_run or time.time() > deadline or fails >= 3:
                return changed
            n += 1
            q = f"sst[({hs})][({box['s']}):1:({box['n']})][({box['w']}):1:({box['e']})]"
            try:
                raw = urllib.request.urlopen(urllib.request.Request(f"{AOML_GOES}.nc?{urllib.parse.quote(q, safe='():[],')}", headers={"User-Agent": "Breakline-prefetch/1.0"}), timeout=120).read()
                f = netcdf_file(io.BytesIO(raw), "r", mmap=False); s = f.variables["sst"]
                v = s.data[0].astype(np.float32)
                fv = getattr(s, "_FillValue", None)
                if fv is not None:
                    v[v == fv] = np.nan
                v = v * float(getattr(s, "scale_factor", 1.0)) + float(getattr(s, "add_offset", 0.0))
                lat = np.asarray(f.variables["latitude"].data, float); lon = np.asarray(f.variables["longitude"].data, float)
                if lat[0] < lat[-1]:
                    lat = lat[::-1]; v = v[::-1]
                v[(v < -2.5) | (v > 40)] = np.nan
            except Exception as ex:  # noqa: BLE001
                fails += 1; print("FAIL", "aoml", z, hs, str(ex)[:90], flush=True); continue
            if not np.isfinite(v).any():
                items[k] = {**e, "aomlNone": hs}; changed = True; continue
            fn = f"{z}_goes_{hs.replace(':', '').replace('-', '')}a.png"
            if e.get("file") and e["file"] != fn:
                retire(e["file"])
            Image.fromarray(encode("sst", v), "L").save(os.path.join(OUT, fn), optimize=True)
            items[k] = {"file": fn, "enc": "sst", "time": hs, "src": "aoml", "lat0": round(float(lat[0]), 5), "dlat": round(float(lat[1] - lat[0]), 6),
                        "lon0": round(float(lon[0]), 5), "dlon": round(float(lon[1] - lon[0]), 6), "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso()}
            changed = True; print("OK  ", "aoml", z, hs, flush=True)
    return changed


# v334 Classic tiles (Tyler: "revise our tiles to look more like theirs with the Florida coast in the tile / Carolina
# coast"): fixed boxes framed on a stretch of coast, a small preview of every saved hour for the tile browser. Keep the
# list in sync with CLASSIC_REGIONS in app.js. src = the saved zone the hour is cut from.
CLASSIC_REGIONS = {
    "fla":  dict(s=23.0, n=31.0, w=-84.0, e=-74.0, src="east"),      # Florida and the Bahamas
    "ganc": dict(s=30.5, n=36.5, w=-81.5, e=-73.0, src="east"),      # Georgia to Cape Hatteras
    "vany": dict(s=34.0, n=41.0, w=-78.0, e=-66.0, src="east"),      # Virginia to New York
    "njme": dict(s=40.0, n=45.0, w=-74.0, e=-65.0, src="east"),      # New Jersey to Maine
    "cnyn": dict(s=39.0, n=42.0, w=-75.0, e=-65.25, src="east"),     # Northeast canyons
    "egulf": dict(s=24.0, n=31.0, w=-90.0, e=-80.5, src="east"),     # eastern Gulf: Panhandle to the Keys
    "wgulf": dict(s=25.5, n=30.5, w=-98.0, e=-88.0, src="east"),     # western Gulf: Texas and Louisiana
    "keys": dict(s=22.5, n=26.5, w=-83.5, e=-78.5, src="fl"),        # Keys, Straits and Bimini
    "dr":   dict(s=16.5, n=21.5, w=-72.5, e=-66.0, src="puntacana"), # Punta Cana and the Mona Passage
    "pr":   dict(s=16.5, n=20.0, w=-68.5, e=-63.5, src="pr"),        # Puerto Rico and the Virgin Islands
    "cr":   dict(s=7.0,  n=11.5, w=-88.0, e=-83.0, src="cr"),        # Costa Rica, Pacific side
    "cancun": dict(s=18.5, n=23.5, w=-89.0, e=-84.0, src="cancun"),  # Cancun and Cozumel
    "cabo": dict(s=21.0, n=25.5, w=-113.0, e=-108.0, src="cabo"),    # Cabo San Lucas
}
THUMB_CELL = 0.04


def build_classic_thumbs(items):
    """One small water-temp grid per Classic region per saved hour, cut from the zone's hour file (8-bit codes, nearest
    pixel, 0.04 deg). Re-cut when the source hour is replaced (AOML's better cloud screen arriving)."""
    changed = False
    cache = {}
    for r, box in CLASSIC_REGIONS.items():
        z = box["src"]
        for k in sorted(k for k, e in items.items() if k.startswith(f"{z}/goes/") and e.get("file")):
            hs, src = k.split("/")[2], items[k]
            tk = f"{r}/goest/{hs}"; old = items.get(tk) or {}
            if old.get("srcFile") == src["file"] and old.get("file") and os.path.exists(os.path.join(OUT, old["file"])):
                continue
            try:
                if src["file"] not in cache:
                    cache.clear(); cache[src["file"]] = np.asarray(Image.open(os.path.join(OUT, src["file"])).convert("L"))
                a = cache[src["file"]]
            except Exception as ex:  # noqa: BLE001
                print("thumb", tk, "no source:", str(ex)[:60], flush=True); continue
            lat = np.arange(box["n"] - THUMB_CELL / 2, box["s"], -THUMB_CELL); lon = np.arange(box["w"] + THUMB_CELL / 2, box["e"], THUMB_CELL)
            jj = np.rint((lat - src["lat0"]) / src["dlat"]).astype(int); ii = np.rint((lon - src["lon0"]) / src["dlon"]).astype(int)
            okj = (jj >= 0) & (jj < a.shape[0]); oki = (ii >= 0) & (ii < a.shape[1])
            q = np.zeros((len(lat), len(lon)), np.uint8)
            q[np.ix_(okj, oki)] = a[np.ix_(jj[okj], ii[oki])]
            fn = f"{r}_goest_{hs.replace(':', '').replace('-', '')}{'a' if src.get('src') == 'aoml' else ''}.png"
            if old.get("file") and old["file"] != fn:
                retire(old["file"])
            Image.fromarray(q, "L").save(os.path.join(OUT, fn), optimize=True)
            items[tk] = {"file": fn, "enc": "sst", "time": src.get("time", hs), "src": src.get("src", "l2"), "srcFile": src["file"],
                         "lat0": round(float(lat[0]), 5), "dlat": -THUMB_CELL, "lon0": round(float(lon[0]), 5), "dlon": THUMB_CELL,
                         "nx": int(len(lon)), "ny": int(len(lat)), "clearPct": round(100 * int((q > 1).sum()) / q.size), "got": now_iso()}
            changed = True
    return changed


def build_goes_fill(items):
    """One ready-made "latest" hourly chart per zone: the newest hour with its cloud gaps filled from the 23 before it
    (newest clear look wins, same as the app does). The app's hourly layer then loads ONE file instead of 24
    (~1.8 MB and 24 decodes on a phone: 5+ s). Works on the 8-bit codes, so it is lossless against the hour files."""
    changed = False
    for z in {z for z, s in GOES_SAT.items()}:
        keys = sorted(k for k, e in items.items() if k.startswith(f"{z}/goes/") and e.get("file"))[-24:]
        if not keys:
            continue
        hours = [k.split("/")[2] for k in keys]
        ident, old = f"{z}/goesfill/latest", items.get(f"{z}/goesfill/latest") or {}
        if old.get("hours") == hours and old.get("file") and os.path.exists(os.path.join(OUT, old["file"])):
            continue
        try:
            arrs = [np.asarray(Image.open(os.path.join(OUT, items[k]["file"])).convert("L")) for k in keys]
        except Exception as ex:  # noqa: BLE001
            print("goes fill", z, "missing an hour file:", str(ex)[:80], flush=True); continue
        new = items[keys[-1]]
        if any(a.shape != arrs[-1].shape for a in arrs):
            arrs = [a for a in arrs if a.shape == arrs[-1].shape]
        q = arrs[-1].copy()
        for a in reversed(arrs[:-1]):
            gap = q <= 1
            if not gap.any():
                break
            q[gap] = a[gap]
        fn = f"{z}_goesfill_{hours[-1].replace(':', '').replace('-', '')}.png"
        Image.fromarray(q, "L").save(os.path.join(OUT, fn), optimize=True)
        if old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
            retire(old["file"])
        n = q.size
        items[ident] = {**{k: new[k] for k in ("enc", "time", "lat0", "dlat", "lon0", "dlon", "nx", "ny")}, "file": fn, "hours": hours,
                        "clearPct": round(100 * int((arrs[-1] > 1).sum()) / n), "anyPct": round(100 * int((q > 1).sum()) / n), "got": now_iso()}
        changed = True
        print("OK  ", ident, hours[-1], flush=True)
    return changed


def build_goes_med(items):
    """Dec 22 (Tyler: "use composites when it's cloudy on the break predictor"): per zone, the median of every clear look in
    the last 24 hours. The app projects from it instead of the newest-clear fill when the newest hour is mostly cloud: on
    4,436 cloudy hours (Dec 2024-Nov 2026) the median put breaks 5.7 nm from where they really were 6 h later, the
    newest-clear fill 6.3, the old last-clear-hour way 8.3. Codes 0-1 (cloud) and 255 (pinned at 34 C, bad) are left out."""
    changed = False
    for z in {z for z, s in GOES_SAT.items()}:
        keys = sorted(k for k, e in items.items() if k.startswith(f"{z}/goes/") and e.get("file"))[-24:]
        if not keys:
            continue
        hours = [k.split("/")[2] for k in keys]
        ident, old = f"{z}/goesmed/latest", items.get(f"{z}/goesmed/latest") or {}
        if old.get("hours") == hours and old.get("file") and os.path.exists(os.path.join(OUT, old["file"])):
            continue
        try:
            arrs = [np.asarray(Image.open(os.path.join(OUT, items[k]["file"])).convert("L")) for k in keys]
        except Exception as ex:  # noqa: BLE001
            print("goes med", z, "missing an hour file:", str(ex)[:80], flush=True); continue
        arrs = [a for a in arrs if a.shape == arrs[-1].shape]
        st = np.stack(arrs).astype(np.float32); st[(st <= 1) | (st >= 255)] = np.nan
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore"); m = np.nanmedian(st, 0)
        q = np.where(np.isfinite(m), np.clip(np.round(m), 2, 254), 0).astype(np.uint8)
        fn = f"{z}_goesmed_{hours[-1].replace(':', '').replace('-', '')}.png"
        Image.fromarray(q, "L").save(os.path.join(OUT, fn), optimize=True)
        if old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
            retire(old["file"])
        new = items[keys[-1]]; n = q.size
        items[ident] = {**{k: new[k] for k in ("enc", "time", "lat0", "dlat", "lon0", "dlon", "nx", "ny")}, "file": fn, "hours": hours, "looks": len(arrs),
                        "anyPct": round(100 * int((q > 1).sum()) / n), "got": now_iso()}
        changed = True
        print("OK  ", ident, hours[-1], flush=True)
    return changed


COMP_PARTS = {"sst": ["pmday", "amday", "pmnight", "amnight"], "chl": ["n21", "n20", "s3a", "s3b"]}   # keep in sync with app.js


def _decode(enc, q):
    lo, hi, log = ENC[enc]
    if log:
        lo, hi = math.log10(lo), math.log10(hi)
    x = lo + (q.astype(np.float32) - 1) / 254 * (hi - lo)
    v = 10 ** x if log else x
    v[q <= 1] = np.nan
    return v


def _bilinear(v, e, lat, lon):
    """Sample grid v (manifest entry e, north row first) at lat/lon arrays; NaN-aware like app.js sample()."""
    fy = (lat - e["lat0"]) / e["dlat"]; fx = (lon - e["lon0"]) / e["dlon"]
    ny, nx = v.shape
    out_ = (fx < -0.5) | (fy < -0.5) | (fx > nx - 0.5) | (fy > ny - 0.5)
    x0 = np.clip(np.floor(fx).astype(int), 0, nx - 1); y0 = np.clip(np.floor(fy).astype(int), 0, ny - 1)
    x1 = np.minimum(x0 + 1, nx - 1); y1 = np.minimum(y0 + 1, ny - 1)
    tx = np.clip(fx - x0, 0, 1); ty = np.clip(fy - y0, 0, 1)
    s = np.zeros(lat.shape, np.float32); w = np.zeros(lat.shape, np.float32)
    for yy, xx, wt in ((y0, x0, (1 - tx) * (1 - ty)), (y0, x1, tx * (1 - ty)), (y1, x0, (1 - tx) * ty), (y1, x1, tx * ty)):
        c = v[yy, xx]; ok = np.isfinite(c)
        s += np.where(ok, c * wt, 0); w += np.where(ok, wt, 0)
    r = np.where(w > 0.25, s / np.maximum(w, 1e-9), np.nan)
    r[out_] = np.nan
    return r


def build_composites(items):
    """Ready-made 1-, 3- and 7-day composites per zone (same recipe as stackComposite() in app.js: hourly GOES + polar
    passes for temp, the passes for color). The app stacked up to ~100 saved images itself (~5 MB on a phone)."""
    changed = False
    for z in ZONES:
        keys = [k for k, e in items.items() if k.startswith(f"{z}/") and e.get("file")]
        for fam in ("sst", "chl"):
            for days in (1, 3, 7):                      # 7-day: the polar passes of the last week only, so it rebuilds once a
                pick, hour_last = [], None              # day (with the 72 hourly scans it would redo ~100 images every hour)
                if fam == "sst" and days < 7:
                    hrs = sorted(k for k in keys if k.split("/")[1] == "goes")
                    if hrs:
                        hour_last = hrs[-1].split("/")[2]
                        frm = (dt.datetime.strptime(hour_last, "%Y-%m-%dT%H:%M:%SZ") - dt.timedelta(hours=24 * days - 1)).strftime("%Y-%m-%dT%H:%M:%SZ")
                        pick = [k for k in hrs if k.split("/")[2] >= frm]
                passes = sorted(k for k in keys if len(k.split("/")) == 4 and k.split("/")[1] == fam and k.split("/")[2] in COMP_PARTS[fam])
                day_last = max((k.split("/")[3] for k in passes), default=None)
                if day_last:
                    cut = (dt.date.fromisoformat(day_last) - dt.timedelta(days=days)).isoformat()
                    pick += [k for k in passes if k.split("/")[3] > cut]
                ident = f"{z}/comp/{fam}{days}/latest"
                if not pick:
                    continue
                sig = {"hourLast": hour_last, "dayLast": day_last, "n": len(pick)}
                old = items.get(ident) or {}
                if old.get("sig") == sig and old.get("file") and os.path.exists(os.path.join(OUT, old["file"])):
                    continue
                try:
                    grids = [(items[k], _decode(fam, np.asarray(Image.open(os.path.join(OUT, items[k]["file"])).convert("L")))) for k in pick]
                except Exception as ex:  # noqa: BLE001
                    print("comp", ident, "missing a file:", str(ex)[:80], flush=True); continue
                be = grids[0][0]
                lat = be["lat0"] + np.arange(be["ny"]) * be["dlat"]; lon = be["lon0"] + np.arange(be["nx"]) * be["dlon"]
                LA, LO = np.meshgrid(lat, lon, indexing="ij")
                n = LA.size
                cnt = np.zeros(LA.shape, np.int32); A = np.full(LA.shape, -np.inf, np.float32); B = np.full(LA.shape, -np.inf, np.float32)
                S_ = np.zeros(LA.shape, np.float32); looks, polar = 0, 0
                for e, v in grids:
                    same = e["nx"] == be["nx"] and e["ny"] == be["ny"] and abs(e["lat0"] - be["lat0"]) < 1e-6 and abs(e["lon0"] - be["lon0"]) < 1e-6 and abs(e["dlat"] - be["dlat"]) < 1e-9
                    x = v if same else _bilinear(v, e, LA, LO)
                    ok = np.isfinite(x)
                    if not ok.any():
                        continue
                    looks += 1; polar += "_goes_" not in e["file"]
                    cnt += ok
                    if fam == "sst":
                        xv = np.where(ok, x, -np.inf)
                        up = xv > A
                        B = np.where(up, A, np.maximum(B, xv)); A = np.where(up, xv, A)
                    else:
                        S_ += np.where(ok, np.log10(np.maximum(np.where(ok, x, 1), 0.001)), 0)
                with np.errstate(invalid="ignore", divide="ignore"):
                    out = np.where(cnt >= 3, B, A) if fam == "sst" else 10 ** (S_ / np.maximum(cnt, 1))
                out = np.where(cnt > 0, out, np.nan).astype(np.float32)
                t1 = max(e["time"] for e, _ in grids)
                fn = f"{z}_comp_{fam}{days}_{t1.replace(':', '').replace('-', '')}_{len(pick)}.png"
                Image.fromarray(encode(fam, out), "L").save(os.path.join(OUT, fn), optimize=True)
                if old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
                    retire(old["file"])
                items[ident] = {"file": fn, "enc": fam, "time": t1, "lat0": be["lat0"], "dlat": be["dlat"], "lon0": be["lon0"], "dlon": be["dlon"],
                                "nx": be["nx"], "ny": be["ny"], "looks": looks, "coverPct": round(100 * int((cnt > 0).sum()) / n), "noPolar": polar == 0,
                                "sig": sig, "got": now_iso()}
                changed = True
                print("OK  ", ident, looks, "looks", flush=True)
    return changed


def run_models(items, deadline):
    import models
    due = [(z, m) for z in ZONES for m in MODELS if age_h(items.get(f"{z}/cur/{m}_u/latest") or {}) >= MODEL_MAX_AGE_H]
    if not due:
        return False
    changed, rt = False, None
    for zone, m in due:
        if time.time() > deadline:
            print("time budget reached before all model currents", flush=True); break
        try:
            if m == "rtofs":
                rt = rt or models.Rtofs()
                lat, lon, u, v, t = rt.cut(ZONES[zone])
            else:
                lat, lon, u, v, t = models.hycom(ZONES[zone])
            if not np.isfinite(u).any():
                raise RuntimeError("all empty")
            for part, a in (("_u", u), ("_v", v)):
                ident = f"{zone}/cur/{m}{part}/latest"
                old = items.get(ident)
                e = models.entry(OUT, zone, m, part, lat, lon, a, t, encode, now_iso)
                if old and old.get("file") and old["file"] != e["file"] and os.path.exists(os.path.join(OUT, old["file"])):
                    retire(old["file"])
                items[ident] = e
            changed = True
            print("OK  ", f"{zone}/cur/{m}", t.isoformat(), flush=True)
        except Exception as ex:  # noqa: BLE001
            print("FAIL", f"{zone}/cur/{m}", str(ex)[:100], flush=True)
    return changed


# ---------- Copernicus Marine: our own copy of the gap-free color and the water clarity (Tyler 2026-12-04) ----------
# The app reads these straight from Copernicus' map server, which publishes a new day zoomed-out first and answers
# 500 (or a blank tile) for the zoomed-in tiles for hours. Breakline keeps its own decoded copy per zone, so the app
# always has something to draw. Licence: Copernicus Marine Service licence (free, redistribution allowed with credit:
# "Generated using E.U. Copernicus Marine Service Information").
CMEMS = "https://wmts.marine.copernicus.eu/teroWmts"
CM_SRC = {   # item key: (layer, min, max, log, ENC)  - same layers and ranges as CM in app.js
    "chl/cm_l4": ("OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-plankton_nrt_l4-gapfree-multi-4km_P1D_202311/CHL", 0.01, 50.0, True, "chl"),
    "zsd/cm": ("OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-transp_nrt_l4-gapfree-multi-4km_P1D_202311/ZSD", 0.5, 60.0, True, "zsd"),
    # v161 (UAT R7): the "Daily pass (Copernicus)" chlorophyll too, so no Copernicus pick asks Copernicus from a phone
    "chl/cm_l3": ("OCEANCOLOUR_GLO_BGC_L3_NRT_009_101/cmems_obs-oc_glo_bgc-plankton_nrt_l3-multi-4km_P1D_202411/CHL", 0.01, 50.0, True, "chl"),
}
CM_NO_PREV = {"chl/cm_l3"}                             # a single day's pass: never patch its cloud holes with yesterday
CM_Z = 5                                               # ~0.044 deg pixels: the products are 4 km
_CM_INV = None


def _cm_style(lo, hi, log):
    return f"cmap:gray,range:{lo}/{hi}" + (",logScale" if log else "")


def _cm_get(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": "Breakline-prefetch/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _cm_inverse():
    """gray level -> position 0..1 along the color table (the gray map isn't linear in gray)"""
    global _CM_INV
    if _CM_INV is None:
        lay = CM_SRC["chl/cm_l4"][0]
        q = urllib.parse.urlencode({"SERVICE": "WMTS", "REQUEST": "GetLegend", "LAYER": lay, "STYLE": _cm_style(-1.5, 1.5, False), "FORMAT": "application/json"})
        lut = json.loads(_cm_get(f"{CMEMS}?{q}"))["continuous"]["cmap"]["colorMap"]
        g = np.array([c[0] for c in lut], dtype=float)
        _CM_INV = np.array([np.argmin(np.abs(g - k)) / (len(lut) - 1) for k in range(256)], dtype=np.float32)
    return _CM_INV


def _cm_tile(layer, style, z, x, y, day):
    q = urllib.parse.urlencode({"SERVICE": "WMTS", "REQUEST": "GetTile", "VERSION": "1.0.0", "LAYER": layer, "STYLE": style,
                                "TILEMATRIXSET": "EPSG:3857", "TILEMATRIX": z, "TILEROW": y, "TILECOL": x, "FORMAT": "image/png", "TIME": f"{day}T00:00:00Z"})
    px = np.array(Image.open(io.BytesIO(_cm_get(f"{CMEMS}?{q}"))).convert("RGBA"))
    if not (px[..., 3] >= 128).any():
        raise RuntimeError("empty tile")
    return px


def _merc(lat):
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def cm_newest_day(key):
    """Newest day Copernicus has for a layer (one small tile per day tried). Same answer for every zone."""
    layer, lo, hi, log, _ = CM_SRC[key]
    style, today = _cm_style(lo, hi, log), dt.datetime.now(dt.timezone.utc).date()
    for d in range(0, 7):
        cand = (today - dt.timedelta(days=d)).isoformat()
        try:
            _cm_tile(layer, style, 3, 2, 3, cand); return cand
        except Exception:  # noqa: BLE001
            continue
    raise RuntimeError("Copernicus has no recent day")


def cm_fetch(zone, key, day=None):
    layer, lo, hi, log, enc = CM_SRC[key]
    style, inv, box, z = _cm_style(lo, hi, log), _cm_inverse(), ZONES[zone], CM_Z
    n = 2 ** z
    tx = lambda lon: int((lon + 180) / 360 * n)                                     # noqa: E731
    ty = lambda lat: int((1 - _merc(lat) / math.pi) / 2 * n)                        # noqa: E731
    x0, x1, y0, y1 = tx(box["w"]), tx(box["e"] - 1e-9), ty(box["n"]), ty(box["s"] + 1e-9)
    # newest day with a zoomed-out tile, then fill any zoomed-in holes from the day before
    day = day or cm_newest_day(key)
    W, H = (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256
    mos = np.full((H, W), np.nan, dtype=np.float32)
    lo_, hi_ = (math.log10(lo), math.log10(hi)) if log else (lo, hi)
    ok, used_prev = 0, 0
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            px = None
            days = (day,) if key in CM_NO_PREV else (day, (dt.date.fromisoformat(day) - dt.timedelta(days=1)).isoformat())
            for k, dd in enumerate(days):
                try:
                    px = _cm_tile(layer, style, z, x, y, dd); used_prev += k; break
                except Exception:  # noqa: BLE001
                    continue
            if px is None:
                continue
            v = lo_ + inv[px[..., 0]] * (hi_ - lo_)
            if log:
                v = 10 ** v
            v[px[..., 3] < 128] = np.nan
            mos[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = v
            ok += 1
    if not ok:
        raise RuntimeError("all tiles failed")
    # Mercator mosaic -> the zone's regular grid (north row first, like fetch())
    lat = np.arange(box["n"] - CELL / 2, box["s"], -CELL); lon = np.arange(box["w"] + CELL / 2, box["e"], CELL)
    col = np.clip(((lon + 180) / 360 * n - x0) * 256, 0, W - 1).astype(int)
    row = np.clip((np.array([(1 - _merc(a) / math.pi) / 2 * n for a in lat]) - y0) * 256, 0, H - 1).astype(int)
    v = mos[row][:, col]
    if not np.isfinite(v).any():
        raise RuntimeError("no data in zone")
    fn = f"{zone}_{key.replace('/', '_')}_{day.replace('-', '')}L.png"
    Image.fromarray(encode(enc, v), "L").save(os.path.join(OUT, fn), optimize=True)
    return {"file": fn, "enc": enc, "time": f"{day}T00:00:00Z", "lat0": round(float(lat[0]), 5), "dlat": -CELL,
            "lon0": round(float(lon[0]), 5), "dlon": CELL, "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso(),
            "src": "Copernicus Marine", **({"prevFill": used_prev} if used_prev else {})}


def run_cmems(items, deadline):
    """Breakline's own copies of the Copernicus color/clarity layers, every zone, at the products' own 4 km.
    v161 (UAT R7): these layers publish once a day, so each run asks Copernicus once per layer for its newest day and
    only downloads a zone whose copy is older than that (or patched with yesterday's tiles); the rest just get a new
    "got" stamp. Missing copies go first, and the layers take turns so one never waits behind another's rebuild."""
    due = [(z, k) for k in CM_SRC for z in ZONES if age_h(items.get(f"{z}/{k}/latest") or {}) >= LATEST_MAX_AGE_H]
    order = list(PRIORITY_ZONES) + [z for z in ZONES if z not in PRIORITY_ZONES]   # where the testers are, first
    rank = {(z, k): order.index(z) for z, k in due}
    due.sort(key=lambda d: (-min(age_h(items.get(f"{d[0]}/{d[1]}/latest") or {}), 99.0) // 3, rank[d]))
    newest, pulls, changed = {}, 0, False
    for zone, key in due:
        if time.time() > deadline or pulls >= 40:
            print("Copernicus copies: rest waits for the next run", flush=True); break
        ident, old = f"{zone}/{key}/latest", items.get(f"{zone}/{key}/latest") or {}
        try:
            if key not in newest:
                newest[key] = cm_newest_day(key)
            day = newest[key]
            if old.get("file") and old.get("time", "")[:10] == day and not old.get("prevFill"):
                items[ident] = {**old, "got": now_iso()}; changed = True          # Copernicus has nothing newer
                print("same", ident, day, flush=True); continue
            pulls += 1
            e = cm_fetch(zone, key, day)
            if old.get("file") and old["file"] != e["file"] and os.path.exists(os.path.join(OUT, old["file"])):
                retire(old["file"])
            items[ident] = e; changed = True
            print("OK  ", ident, e["time"][:10], f"prev-day tiles {e.get('prevFill', 0)}", flush=True)
        except Exception as ex:  # noqa: BLE001
            print("FAIL", ident, str(ex)[:100], flush=True)
            if not old.get("file"):
                items[ident] = {"none": True, "got": now_iso()}; changed = True   # look again in 3 h, don't hog every run
    return changed


# ---------- v157: our own 7-day copy of the Copernicus satellite currents (Fronts + Currents) ----------
# Round 6 UAT: Fronts and Currents sat on "2 days old" because the app's live Copernicus read hit a not-ready newest
# day plus a burst of 500s, then fell back to NOAA's blended currents (which run ~2 days behind). Each day is kept as
# its own file per zone, so the app's 6-day Fronts read is ~12 small PNGs from Pages and never waits on Copernicus.
#   <zone>/cur/cmu/<day>, <zone>/cur/cmv/<day>   ENC "cur", CMCUR_CELL grid, plus:
#     err    tiles that failed (500 / timeout)          blank  tiles that came back empty (land, or a day not finished)
#     inc    true when the day looks unfinished (any err, or more blank tiles than the zone's best stored day)
CMCUR = {
    "cmu": "SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506/ugos",
    "cmv": "SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506/vgos",
}
CMCUR_DAYS = 7
CMCUR_CELL = 0.0625                                    # the product is 1/8 degree
CMCUR_RANGE = (-3.0, 3.0)                              # same gray range as CM.ugos in app.js


def _cm_grid(layer, style, box, z, day, lo, hi, cell):
    """One day of one Copernicus layer over a zone, decoded onto a regular grid (north row first)."""
    inv, n = _cm_inverse(), 2 ** z
    tx = lambda lon: int((lon + 180) / 360 * n)                                     # noqa: E731
    ty = lambda lat: int((1 - _merc(lat) / math.pi) / 2 * n)                        # noqa: E731
    x0, x1, y0, y1 = tx(box["w"]), tx(box["e"] - 1e-9), ty(box["n"]), ty(box["s"] + 1e-9)
    W, H = (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256
    mos = np.full((H, W), np.nan, dtype=np.float32)
    tiles = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]

    def one(xy):
        for k in range(2):
            try:
                return xy, _cm_tile(layer, style, z, xy[0], xy[1], day), None
            except Exception as ex:  # noqa: BLE001
                if "empty tile" in str(ex):
                    return xy, None, "blank"
                if k:
                    return xy, None, "err"
                time.sleep(1)
    err = blank = 0
    with cf.ThreadPoolExecutor(6) as ex:
        for (x, y), px, why in ex.map(one, tiles):
            if px is None:
                err += why == "err"; blank += why == "blank"; continue
            v = lo + inv[px[..., 0]] * (hi - lo)
            v[px[..., 3] < 128] = np.nan
            mos[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = v
    lat = np.arange(box["n"] - cell / 2, box["s"], -cell); lon = np.arange(box["w"] + cell / 2, box["e"], cell)
    col = np.clip(((lon + 180) / 360 * n - x0) * 256, 0, W - 1).astype(int)
    row = np.clip((np.array([(1 - _merc(a) / math.pi) / 2 * n for a in lat]) - y0) * 256, 0, H - 1).astype(int)
    return lat, lon, mos[row][:, col], err, blank


def _cm_newest(layer, style):
    today = dt.datetime.now(dt.timezone.utc).date()
    for d in range(0, 7):
        cand = (today - dt.timedelta(days=d)).isoformat()
        try:
            _cm_tile(layer, style, 3, 2, 3, cand); return cand
        except Exception:  # noqa: BLE001
            continue
    raise RuntimeError("Copernicus has no recent day")


def run_cmcur(items, deadline):
    style = _cm_style(*CMCUR_RANGE, False)
    try:
        newest = dt.date.fromisoformat(_cm_newest(CMCUR["cmu"], style))
    except Exception as ex:  # noqa: BLE001
        print("FAIL cmcur newest day:", str(ex)[:80], flush=True); return False
    days = [(newest - dt.timedelta(days=k)).isoformat() for k in range(CMCUR_DAYS)]
    due = []
    for k, day in enumerate(days):                     # newest first, every zone before anyone's older days
        for zone in ZONES:
            e = items.get(f"{zone}/cur/cmu/{day}")
            # the newest 3 days get looked at again (every 30 min) while they're missing or look unfinished
            if e and not ((e.get("none") or e.get("inc")) and k <= 2 and age_h(e) >= 0.5):
                continue
            due.append((zone, day))
    changed = False
    for zone, day in due:
        if time.time() > deadline:
            print("time budget reached before all Copernicus currents", flush=True); break
        idu, idv = f"{zone}/cur/cmu/{day}", f"{zone}/cur/cmv/{day}"
        try:
            got = {}
            for part, layer in CMCUR.items():
                lat, lon, v, err, blank = _cm_grid(layer, style, ZONES[zone], CM_Z, day, *CMCUR_RANGE, CMCUR_CELL)
                if not np.isfinite(v).any():
                    raise RuntimeError(f"no data ({err} failed, {blank} blank)")
                got[part] = (lat, lon, v, err, blank)
            err = max(g[3] for g in got.values()); blank = max(g[4] for g in got.values())
            others = [items[i].get("blank", 0) for i in items if i.startswith(f"{zone}/cur/cmu/") and i != idu and items[i].get("file")]
            inc = bool(err) or (bool(others) and blank > min(others))
            stamp = dt.datetime.now(dt.timezone.utc).strftime("%H%M")    # a re-fetched day gets a new name (no stale CDN copy)
            for part, (lat, lon, v, _, _) in got.items():
                ident = f"{zone}/cur/{part}/{day}"
                fn = f"{zone}_cur_{part}_{day.replace('-', '')}_{stamp}.png"
                Image.fromarray(encode("cur", v), "L").save(os.path.join(OUT, fn), optimize=True)
                old = items.get(ident)
                if old and old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
                    retire(old["file"])
                items[ident] = {"file": fn, "enc": "cur", "time": f"{day}T00:00:00Z", "lat0": round(float(lat[0]), 5), "dlat": -CMCUR_CELL,
                                "lon0": round(float(lon[0]), 5), "dlon": CMCUR_CELL, "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso(),
                                "src": "Copernicus Marine", "err": err, "blank": blank, **({"inc": True} if inc else {})}
            changed = True
            print("OK  ", f"{zone}/cur/cm {day}", f"err {err} blank {blank}{' (unfinished)' if inc else ''}", flush=True)
        except Exception as ex:  # noqa: BLE001
            print("FAIL", f"{zone}/cur/cm {day}", str(ex)[:100], flush=True)
            for ident in (idu, idv):
                if not (items.get(ident) or {}).get("file"):
                    items[ident] = {"none": True, "got": now_iso()}; changed = True
    return changed


# ---------- v157: our own copy of the HF radar surface currents (East Coast + Gulf), refreshed hourly ----------
# Round 6 UAT: NOAA's West Coast ERDDAP answered Breakline's server with its blacklist page again (403), so HF radar
# never loaded. GitHub can still reach it (MUR comes from the same server), so the job asks once an hour, for the
# whole zone, and every browser reads the copy instead of asking NOAA. Newest of the last 3 hourly maps per cell.
#   <zone>/hf/u/latest, <zone>/hf/v/latest   ENC "cur", ~0.054 degree grid (the old 6 km product's spacing)
HF_BOX = dict(s=21.74, n=46.49, w=-97.88, e=-57.2)    # the East + Gulf coverage (same as HF in app.js)
HF_IDS = (("ucsdHfrE2", 0.018), ("ucsdHfrE1", 0.009))  # 2 km, then 1 km thinned (the 6 km sets are gone, Dec 2026)
HF_CELL = 0.054
HF_ZONES = ("fl", "east")                              # the small one first
HF_EAST_LIMIT = -64.0                                  # nothing past here: HF radar reaches ~200 km off the coast
HF_BAND = 4.0                                          # one request per 4 degrees of latitude (round 6: the one ~15 MB
                                                       # East Coast ask timed out from GitHub; 11 s from a desk)
HF_MAX_AGE_H = 0.9


def _asc_all(text, var):
    """Every time slice of one variable from an ERDDAP .asc answer: lat (north first), lon, times, (nt, ny, nx)."""
    sec, key = {}, None
    for line in text.split("\n"):
        m = re.match(r"^(\w+\.\w+)((?:\[\d+\])+)\s*$", line)
        if m:
            key = m.group(1); sec[key] = []; continue
        if not key:
            continue
        if not line.strip():
            key = None; continue
        sec[key].append(re.sub(r"^(\[\d+\])+,\s*", "", line))
    nums = lambda k: [x.strip() for x in ",".join(sec[k]).split(",")]  # noqa: E731
    lat = np.array([float(x) for x in nums(f"{var}.latitude")])
    lon = np.array([float(x) for x in nums(f"{var}.longitude")])
    times = [float(x) for x in nums(f"{var}.time")]
    v = np.array([float(x) if x not in ("", "NaN") else np.nan for x in nums(f"{var}.{var}")], dtype=np.float32)
    v = v.reshape(len(times), len(lat), len(lon))
    if lat[0] < lat[-1]:
        lat, v = lat[::-1], v[:, ::-1]
    return lat, lon, times, v



def _hf_pull(ds, res, s, n, w, e):
    """The newest-of-3-hours HF map over a box, asked for in 4-degree latitude bands, 3 at a time (NOAA asks for <= 4).
    A band that fails is left empty; returns lat (north first, regular), lon, newest time, u, v, failed band count."""
    st = max(1, round(HF_CELL / res)); e = min(e, HF_EAST_LIMIT)
    bands, b = [], s
    while b < n - 1e-9:
        bands.append((b, min(n, b + HF_BAND))); b += HF_BAND

    def one(bd):
        box = f"[({bd[0]}):{st}:({bd[1]})][({w}):{st}:({e})]"
        q = f"water_u[last-2:1:last]{box},water_v[last-2:1:last]{box}"
        try:
            text = get(f"{HOSTS['pfeg']}griddap/{ds}.asc?{urllib.parse.quote(q, safe='')}", 90)
            la, lo, times, u = _asc_all(text, "water_u")
            _, _, _, v = _asc_all(text, "water_v")
        except Exception as ex:  # noqa: BLE001
            return str(ex)[:80]
        uu, vv = u[-1].copy(), v[-1].copy()            # newest hour wins, older hours fill the cells it missed
        for k in range(len(times) - 2, -1, -1):
            hole = ~np.isfinite(uu)
            uu[hole], vv[hole] = u[k][hole], v[k][hole]
        return la, lo, times[-1], uu, vv
    with cf.ThreadPoolExecutor(3) as ex:
        got = list(ex.map(one, bands))
    good = [g for g in got if not isinstance(g, str)]
    if not good:
        raise RuntimeError(got[0] if got else "no bands")
    lon = good[0][1]
    dlat = -abs(float(good[0][0][1] - good[0][0][0])) if len(good[0][0]) > 1 else -res * st
    top = max(float(g[0][0]) for g in good); bot = min(float(g[0][-1]) for g in good)
    ny = int(round((bot - top) / dlat)) + 1
    lat = top + dlat * np.arange(ny)
    U = np.full((ny, len(lon)), np.nan, dtype=np.float32); V = U.copy()
    for la, lo, _, uu, vv in good:
        rows = np.clip(np.round((la - top) / dlat).astype(int), 0, ny - 1)
        U[rows], V[rows] = uu, vv
    if not np.isfinite(U).any():
        raise RuntimeError("all empty")
    t = dt.datetime.fromtimestamp(max(g[2] for g in good), dt.timezone.utc)
    return lat, lon, t, U, V, len(got) - len(good)


def run_hf(items, deadline):
    changed = False
    for zone in HF_ZONES:
        cur = items.get(f"{zone}/hf/u/latest") or {}
        both = cur.get("file") and (items.get(f"{zone}/hf/v/latest") or {}).get("file")
        if age_h(cur) < (HF_MAX_AGE_H if both else 0.25):              # no (whole) copy yet: try again in 15 min
            continue
        if time.time() > deadline:
            print("time budget reached before HF radar", flush=True); break
        b = ZONES[zone]
        s, n, w, e = max(b["s"], HF_BOX["s"]), min(b["n"], HF_BOX["n"]), max(b["w"], HF_BOX["w"]), min(b["e"], HF_BOX["e"])
        last, have = None, (items.get(f"{zone}/hf/u/latest") or {})
        # UAT R8: a seed that failed to download one half dropped east/hf/v, and "same hour" then re-stamped only the
        # u half forever, so every browser fell back to NOAA. Only call it unchanged when both halves are on disk.
        whole = all((items.get(f"{zone}/hf/{p}/latest") or {}).get("file") and os.path.exists(os.path.join(OUT, items[f"{zone}/hf/{p}/latest"]["file"])) for p in ("u", "v"))
        if not whole:
            have = {}
        for ds, res in HF_IDS:
            # NOAA's HF maps run hours behind and the zone pull is ~10 MB: ask for the newest hour first, and only pull
            # the maps when it's newer than the copy we have
            if have.get("file") and have.get("src") == ds:
                try:
                    newest = get(f"{HOSTS['pfeg']}griddap/{ds}.csv?{urllib.parse.quote('time[(last)]', safe='')}", 60).strip().splitlines()[-1].strip()
                    if newest == have.get("time"):
                        for part in ("u", "v"):
                            items[f"{zone}/hf/{part}/latest"]["got"] = now_iso()
                        changed = True; last = None
                        print("same", f"{zone}/hf", ds, newest, flush=True)
                        break
                except Exception as ex:  # noqa: BLE001
                    last = f"{ds}: {str(ex)[:80]}"; continue
            try:
                lat, lon, t, uu, vv, bad = _hf_pull(ds, res, s, n, w, e)
            except Exception as ex:  # noqa: BLE001
                last = f"{ds}: {str(ex)[:80]}"; continue
            if not np.isfinite(uu).any():
                last = f"{ds}: all empty"; continue
            for part, a in (("u", uu), ("v", vv)):
                ident = f"{zone}/hf/{part}/latest"
                fn = f"{zone}_hf_{part}_{t.strftime('%Y%m%d%H')}L.png"
                Image.fromarray(encode("cur", a), "L").save(os.path.join(OUT, fn), optimize=True)
                old = items.get(ident)
                if old and old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
                    retire(old["file"])
                items[ident] = {"file": fn, "enc": "cur", "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "lat0": round(float(lat[0]), 5),
                                "dlat": round(float(lat[1] - lat[0]), 6), "lon0": round(float(lon[0]), 5), "dlon": round(float(lon[1] - lon[0]), 6),
                                "nx": int(len(lon)), "ny": int(len(lat)), "got": now_iso(), "src": ds}
            changed = True; last = None
            print("OK  ", f"{zone}/hf", ds, t.isoformat(), f"{bad} band(s) failed" if bad else "", flush=True)
            break
        if last:
            print("FAIL", f"{zone}/hf", last, flush=True)
            old = items.get(f"{zone}/hf/u/latest") or {}
            for part in ("u", "v"):                     # keep the copy we have; just note when we last tried
                ident = f"{zone}/hf/{part}/latest"
                items[ident] = {**(items.get(ident) or {"none": True}), "got": now_iso()} if old.get("file") else {"none": True, "got": now_iso()}
            changed = True
    return changed


# ---------- v164: our own copy of the weedlines (floating algae index, NOAA AOML), so the overlay never asks NOAA ----------
# UAT R9: with weedlines on, every pan asked AOML's ERDDAP for 4 maps (the 7-day stack + each of the last 3 days).
# The index is 0-38N, 98-38W at 0.015 degrees (~1.5 km), one new map a day. Kept at full resolution as 5-degree tiles:
#   weed/7d/<tile>/latest          the 7-day stack (time = its end day)
#   weed/1d/<tile>/<YYYY-MM-DD>    each of the newest 3 days
# tile = "<lat band>_<lon band>", bands counted from 0N / 98W in 5-degree steps. A tile with no data (land, all cloud)
# has no entry. Each run asks AOML for the newest day first and pulls 5-degree latitude bands only when it's new.
WEED_DS = {"7d": "noaa_aoml_atlantic_oceanwatch_AFAI_7D", "1d": "noaa_aoml_atlantic_oceanwatch_AFAI_1D"}
WEED_BOX = dict(s=0.0, n=38.0, w=-98.0, e=-38.0)
WEED_TILE = 5.0


def _get_gz(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": "Breakline-prefetch/1.0", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            b = gzip.decompress(b)
    return b.decode("utf-8", "replace")


def _weed_times(ds):
    t = _get_gz(f"{HOSTS['aoml']}griddap/{ds}.csv?{urllib.parse.quote('time[last-2:1:last]', safe='')}", 60)
    return [x.strip() for x in t.strip().splitlines()[2:] if x.strip()]


def _weed_band(ds, when, b):
    s = b * WEED_TILE; n = min(WEED_BOX["n"], s + WEED_TILE - 0.001)
    q = f"AFAI[({when})][({s}):1:({n})][({WEED_BOX['w']}):1:({WEED_BOX['e']})]"
    lat, lon, _, v = _asc_all(_get_gz(f"{HOSTS['aoml']}griddap/{ds}.asc?{urllib.parse.quote(q, safe='')}", 180), "AFAI")
    return lat, lon, v[0]


def _weed_save(items, ident, lat, lon, v, when):
    if not np.isfinite(v).any():
        if ident in items:
            del items[ident]
        return
    fn = f"{ident.replace('/', '_').replace('-', '')}_{when[:10].replace('-', '')}.png"   # a new day gets a new name (no stale CDN copy)
    Image.fromarray(encode("afai2", v), "L").save(os.path.join(OUT, fn), optimize=True)
    old = items.get(ident)
    if old and old.get("file") and old["file"] != fn and os.path.exists(os.path.join(OUT, old["file"])):
        retire(old["file"])
    items[ident] = {"file": fn, "enc": "afai2", "time": when, "lat0": round(float(lat[0]), 5), "dlat": round(float(lat[1] - lat[0]), 7),
                    "lon0": round(float(lon[0]), 5), "dlon": round(float(lon[1] - lon[0]), 7), "nx": int(len(lon)), "ny": int(len(lat)),
                    "got": now_iso(), "src": "NOAA AOML / USF"}


def run_weed(items, deadline):
    """Pull whatever bands are missing for the newest 7-day stack and the newest 3 single days. One band = 5 degrees of
    latitude across the whole area (~1.3 M cells, a few MB gzipped); 8 bands per map."""
    changed, nb = False, int(math.ceil((WEED_BOX["n"] - WEED_BOX["s"]) / WEED_TILE))
    try:
        t7 = _weed_times(WEED_DS["7d"])[-1:]
        t1 = _weed_times(WEED_DS["1d"])
    except Exception as ex:  # noqa: BLE001
        print("FAIL weed times", str(ex)[:100], flush=True); return False
    st = items.setdefault("weed/state/all/latest", {"none": True})
    jobs = [("7d", t) for t in t7] + [("1d", t) for t in reversed(t1)]
    for kind, when in jobs:
        tag = f"{kind}:{when}"
        # v219: a band only counts as done while its files are still published. On 2026-12-10 the files were lost between
        # runs, the list still said "done", and the weedlines stayed blank with nothing pulling them again.
        has = st.setdefault("has", {}).setdefault(tag, {})
        def there(b, kind=kind, when=when):
            pre = f"weed/{kind}/{b}_"
            return sum(1 for i, e in items.items() if i.startswith(pre) and e.get("time") == when and e.get("file"))
        done = {b for b in st.get("done", {}).get(tag, []) if has.get(str(b)) == there(b)}
        for b in range(nb):
            if b in done:
                continue
            if time.time() > deadline:
                print("weed: rest waits for the next run", flush=True); return changed
            try:
                lat, lon, v = _weed_band(WEED_DS[kind], when, b)
            except Exception as ex:  # noqa: BLE001
                print("FAIL weed", kind, when[:10], "band", b, str(ex)[:80], flush=True); continue
            for tj in range(int((WEED_BOX["e"] - WEED_BOX["w"]) / WEED_TILE)):
                w0 = WEED_BOX["w"] + tj * WEED_TILE
                cols = np.where((lon >= w0 - 1e-6) & (lon < w0 + WEED_TILE - 1e-6))[0]
                if not len(cols):
                    continue
                tile = f"{b}_{tj}"
                ident = f"weed/7d/{tile}/latest" if kind == "7d" else f"weed/1d/{tile}/{when[:10]}"
                _weed_save(items, ident, lat, lon[cols], v[:, cols], when)
            done.add(b); has[str(b)] = there(b); changed = True
            st.setdefault("done", {})[tag] = sorted(done)
            print("OK   weed", kind, when[:10], "band", b, flush=True)
    keep = {f"{k}:{t}" for k, t in jobs}
    st["done"] = {k: v for k, v in st.get("done", {}).items() if k in keep}   # forget days that rolled off
    st["has"] = {k: v for k, v in st.get("has", {}).items() if k in keep}
    st["got"] = now_iso()
    # single days older than the newest 3 go (the daily prune also drops anything over a week old)
    newest = {t[:10] for t in t1}
    for ident in [i for i in items if i.startswith("weed/1d/")]:
        if ident.split("/")[-1] not in newest:
            fn = items[ident].get("file")
            if fn:
                retire(fn)
            del items[ident]; changed = True
    return changed


def seed(base):
    """Start from what's already published (each GitHub run starts empty)."""
    try:
        man = json.loads(get(base.rstrip("/") + "/manifest.json", 60))
    except Exception as ex:  # noqa: BLE001
        print("no published manifest to seed from:", str(ex)[:60]); man = None
    # v219: GitHub Pages turns some of these ~5,500 downloads away (HTTP 429) and every file it refuses is gone from the next
    # publish: that's how the weedlines went blank and ~450 hourly temps went missing on 2026-12-10. The previous run's
    # Pages upload is the same files in one archive (prefetch.yml unpacks it to LAST_COPY), so take them from there and only
    # ask Pages for what it doesn't have.
    last = os.environ.get("LAST_COPY")
    try:
        prev = json.load(open(os.path.join(last, "manifest.json"))) if last else None
    except Exception as ex:  # noqa: BLE001
        print("no last copy:", str(ex)[:80]); prev = None
    if prev and prev.get("items") and (not man or prev.get("updated", "") >= man.get("updated", "")):
        man = prev
    if not man:
        return
    files = [e["file"] for e in man.get("items", {}).values() if e.get("file")]
    # v168 (UAT: Florida fl_cur_cmu_*_0142.png 404 while _0202 existed): files replaced in the last RETIRE_S still have
    # to be published, for browsers holding an older manifest. Each run starts empty and only fetched the listed files,
    # so a replaced file vanished at the very next publish and the 3-hour grace never happened. Carry them too.
    files += [r["file"] for r in man.get("retired", []) if r.get("file") and r["file"] not in files]

    why, t0, near = {}, time.time(), [0]

    def dl(fn):
        if last and os.path.isfile(os.path.join(last, fn)):
            shutil.copyfile(os.path.join(last, fn), os.path.join(OUT, fn)); near[0] += 1
            return True
        try:
            req = urllib.request.Request(base.rstrip("/") + "/" + fn, headers={"User-Agent": "Breakline-prefetch/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                b = r.read()
            open(os.path.join(OUT, fn), "wb").write(b)
            return True
        except urllib.error.HTTPError as ex:
            why[ex.code] = why.get(ex.code, 0) + 1
            return None if ex.code == 404 else False
        except Exception as ex:  # noqa: BLE001
            why[type(ex).__name__] = why.get(type(ex).__name__, 0) + 1
            return False
    with cf.ThreadPoolExecutor(16) as ex:
        ok = dict(zip(files, ex.map(dl, files)))
        # v219: a file that fails here drops out of the next publish. One more try for those (not the 404s), and never past
        # 90 s in all: retrying each file on the spot ran a whole fetch step out of time on 2026-12-10.
        again = [f for f in files if ok[f] is False]
        if again and time.time() - t0 < 60:
            time.sleep(10)                                     # mostly 429s: GitHub Pages asking us to slow down
            ok.update(zip(again, ex.map(lambda f: dl(f) if time.time() - t0 < 90 else False, again)))
    man["items"] = {k: e for k, e in man["items"].items() if not e.get("file") or ok.get(e["file"])}
    json.dump(man, open(os.path.join(OUT, "manifest.json"), "w"), separators=(",", ":"))
    lost = [f for f in files if not ok.get(f)]
    print(f"seeded {sum(1 for v in ok.values() if v)} files ({near[0]} from the last run's archive) from {base} in {time.time() - t0:.0f} s; lost {len(lost)} {why}: {', '.join(lost[:12])}")


# Replaced files are not deleted right away: browsers can hold a manifest up to ~20 minutes old (the app's 10-minute
# cache bucket plus GitHub Pages' own cache), and it still names the old file. Deleting it at once gave those
# browsers a 404 and a greyed-out layer. Retired files stay ~45 minutes, then go.
RETIRED = []
RETIRE_S = 3 * 3600                                    # v163 (UAT R9: Florida fl_cur_cmu_*_0142 404s): 45 min was too short for
                                                       # phones that held an older manifest; the files are small


def retire(fn):
    RETIRED.append({"file": fn, "at": int(time.time())})


def sweep_retired(man):
    now_s, keep = int(time.time()), []
    live = {e.get("file") for e in man.get("items", {}).values() if isinstance(e, dict)}
    for r in man.get("retired", []) + RETIRED:
        if r["file"] in live:
            continue                                  # back in use (same name rebuilt)
        if now_s - r["at"] >= RETIRE_S:
            if os.path.exists(os.path.join(OUT, r["file"])):
                os.remove(os.path.join(OUT, r["file"]))
        elif r["file"] not in {k["file"] for k in keep}:
            keep.append(r)
    man["retired"] = keep



# ---------- v151: full-resolution MUR (1 km) as our own files, so zoomed-in water temp never waits on NOAA ----------
# NOAA's ERDDAP blocked Breakline's Vercel server in Dec 2026 (the app used to pull MUR tiles through it on every
# zoomed-in view). GitHub can still reach it, so once a day we pull MUR for the East Coast, Gulf and Florida here,
# gently (one 4 x 4 degree block at a time), and publish it next to the saved charts:
#   mur/<YYYYMMDD>/<lat>_<lon>.gz   1 x 1 degree, 100 x 100 cells (centers at lat + k/100), int16 hundredths of a
#                                   degree C (32767 = no data / land), rows south -> north, each row delta-coded
#                                   (wrapping int16), gzipped
#   mur/index.json                  {"n": 100, "boxes": [...], "days": {"2026-12-05": {"tiles": [...], "blocks": [...], "complete": true}}}
# The folder rides between runs in the Actions cache (prefetch.yml), not re-downloaded from Pages every 10 minutes.
MUR_BOXES = [dict(s=23, n=46, w=-98, e=-60), dict(s=19, n=29, w=-86, e=-71),
             # v165: deep-zoom MUR for the Pacific zones too, so no view calls NOAA's jplMURSST41 live
             dict(s=17, n=25, w=-162, e=-154),       # Hawaii
             dict(s=29, n=41, w=-126, e=-116),       # SoCal + Central/Northern California
             dict(s=41, n=49, w=-130, e=-122)]       # Oregon-Washington
MUR_BLOCKS = sorted({(s, w) for b in MUR_BOXES for s in range(b["s"], b["n"], 4) for w in range(b["w"], b["e"], 4)})
MUR_DAYS = 3


def _mur_encode(t):
    # MUR's land fill unpacks to -7.768 C; anything below -2.5 C is not seawater
    with np.errstate(invalid="ignore"):
        q = np.where(np.isfinite(t) & (t > -2.5) & (t < 40), np.round(t * 100), 32767).astype(np.int32)
    d = np.concatenate([q[:, :1], np.diff(q, axis=1)], axis=1)
    return gzip.compress(((d + 32768) % 65536 - 32768).astype("<i2").tobytes(), 9)


# ---------- v281: NOAA-20 and NOAA-21 VIIRS chlorophyll from NASA's Ocean Biology DAAC ----------
# Tyler: "why is the chlorophyll shot so old". NOAA's ERDDAP stopped publishing both VIIRS chlorophyll passes (NOAA-20 on
# Nov 24, NOAA-21 on Dec 5 2026). NASA still makes the same passes: a daily 4 km global map (L3m DAY, ~16 MB, posted about
# 12 UTC the next day), and each 5-minute swath (L2, 30-110 MB, posted ~7 h after the pass). Days with a daily map use it;
# today and yesterday, until that map is out, are binned from the swaths at 0.02 deg. Saved as {zone}/chl/n20|n21/{day},
# the same keys and file format the app already reads. Needs EARTHDATA_TOKEN (the same token as tiles.py's MUR).
NASA_SATS = {"n20": ("VIIRSJ1", "JPSS1_VIIRS"), "n21": ("VIIRSJ2", "JPSS2_VIIRS")}
NASA_DATA = "https://obdaac-tea.earthdatacloud.nasa.gov/ob-cumulus-prod-public/"
NASA_L2_RES = 0.02
NASA_MAX_GRANULES = 14                                  # per run; the rest come in the next runs


def _cmr(params):
    q = urllib.parse.urlencode(params)
    return json.loads(get(f"https://cmr.earthdata.nasa.gov/search/granules.json?{q}", timeout=60))["feed"]["entry"]


def _gbox(g):
    """A granule's lat/lon box from CMR (None: can't tell, treat as anywhere)."""
    pts = []
    for p in g.get("polygons") or []:
        nums = [float(x) for x in " ".join(p).split()]
        pts += list(zip(nums[0::2], nums[1::2]))
    for b in g.get("boxes") or []:
        s, w, n, e = (float(x) for x in b.split())
        pts += [(s, w), (n, e)]
    if not pts:
        return None
    la = [p[0] for p in pts]; lo = [p[1] for p in pts]
    if max(lo) - min(lo) <= 180:
        return min(la), max(la), min(lo), max(lo), False
    l3 = [x % 360 for x in lo]
    if max(l3) - min(l3) <= 180:
        return min(la), max(la), min(l3), max(l3), True    # crosses the dateline: compare in 0-360
    return min(la), max(la), -180.0, 180.0, False           # circles a pole: only the latitudes say anything


def _hits(x, b):
    if x is None:
        return True
    w, e = (b["w"] % 360, b["e"] % 360) if x[4] else (b["w"], b["e"])
    return x[0] < b["n"] and x[1] > b["s"] and x[2] < e and x[3] > w


def _nasa_get(name, cache):
    tok = os.environ.get("EARTHDATA_TOKEN")
    if not tok:
        raise RuntimeError("EARTHDATA_TOKEN is not set")
    path = os.path.join(cache, name)
    if os.path.exists(path):
        return path, False
    if True:
        req = urllib.request.Request(NASA_DATA + name, headers={"User-Agent": "Breakline-prefetch/1.0"})
        req.add_unredirected_header("Authorization", f"Bearer {tok}")   # not on the redirect to S3 (it refuses two logins)
        with urllib.request.urlopen(req, timeout=300) as r, open(path + ".part", "wb") as fh:
            shutil.copyfileobj(r, fh)
        os.replace(path + ".part", path)
    return path, True


def _nasa_save(zone, sat, day, v, lat0, dlat, lon0, dlon, t, extra):
    if not np.isfinite(v).any():
        return {"none": True, "cloud": True, "got": now_iso(), **extra}
    fn = f"{zone}_chl_{sat}_{day.replace('-', '')}{extra.get('src', '')}{len(extra.get('grans', []))}.png"
    Image.fromarray(encode("chl", v), "L").save(os.path.join(OUT, fn), optimize=True)
    return {"file": fn, "enc": "chl", "time": t, "lat0": round(lat0, 5), "dlat": round(dlat, 6), "lon0": round(lon0, 5),
            "dlon": round(dlon, 6), "nx": int(v.shape[1]), "ny": int(v.shape[0]), "got": now_iso(), **extra}


def run_nasa_chl(items, deadline):
    import h5py
    cache = os.path.join(os.environ.get("RUNNER_TEMP") or "/tmp", "nasa_chl")
    os.makedirs(cache, exist_ok=True)
    today = dt.datetime.now(dt.timezone.utc).date()
    changed, ngran = False, 0

    def put(ident, e):
        nonlocal changed
        old = items.get(ident)
        if old and old.get("file") and old["file"] != e.get("file") and os.path.exists(os.path.join(OUT, old["file"])):
            if not e.get("file"):
                return                                 # keep the copy we have
            retire(old["file"])
        items[ident] = e; changed = True

    for sat, (short, pre) in NASA_SATS.items():
        for d in range(0, DAYS["chl"] + 1):
            if time.time() > deadline:
                return changed
            day = (today - dt.timedelta(days=d)).isoformat(); tag = day.replace("-", "")
            todo = [z for z in ZONES if items.get(f"{z}/chl/{sat}/{day}", {}).get("src") != "l3"]
            if not todo:
                continue
            # 1) the daily map, once it's out
            l3 = f"{pre}.{tag}.L3m.DAY.CHL.chlor_a.4km.NRT.nc"
            have = _cmr({"short_name": f"{short}_L3m_CHL_NRT", "provider": "OB_CLOUD", "readable_granule_name": l3})
            if have:
                try:
                    f = h5py.File(_nasa_get(l3, cache)[0], "r")
                    ds = f["chlor_a"]; lat = f["lat"][:]; lon = f["lon"][:]
                    fill = float(np.asarray(ds.attrs.get("_FillValue", -32767.0)).ravel()[0])
                    for z in todo:
                        b = ZONES[z]
                        r = np.where((lat <= b["n"]) & (lat >= b["s"]))[0]; c = np.where((lon >= b["w"]) & (lon <= b["e"]))[0]
                        if not len(r) or not len(c):
                            continue
                        v = ds[r[0]:r[-1] + 1, c[0]:c[-1] + 1].astype(np.float32)
                        v[(v == fill) | (v <= 0)] = np.nan
                        put(f"{z}/chl/{sat}/{day}", _nasa_save(z, sat, day, v, float(lat[r[0]]), float(lat[1] - lat[0]), float(lon[c[0]]),
                                                             float(lon[1] - lon[0]), f"{day}T12:00:00Z", {"src": "l3"}))
                    f.close(); os.remove(os.path.join(cache, l3))
                    print(f"nasa OK  {sat} {day} daily map, {len(todo)} zones", flush=True)
                except Exception as ex:  # noqa: BLE001
                    print(f"nasa FAIL {sat} {day} daily map: {str(ex)[:120]}", flush=True)
                continue
            if d > 1:
                continue                               # older days without a daily map: nothing more to try
            # 2) no daily map yet (today, or yesterday before ~12 UTC): bin the day's swaths
            grans = _cmr({"short_name": f"{short}_L2_OC_NRT", "provider": "OB_CLOUD", "day_night_flag": "day", "page_size": 500,
                          "temporal": f"{day}T00:00:00Z,{day}T23:59:59Z"})
            boxes = [(g["title"], _gbox(g)) for g in grans]
            for z in todo:
                if time.time() > deadline:
                    return changed
                b = ZONES[z]
                mine = sorted(t for t, x in boxes if _hits(x, b))
                ident = f"{z}/chl/{sat}/{day}"
                if not mine or items.get(ident, {}).get("grans") == mine:
                    continue
                if ngran + len(mine) > NASA_MAX_GRANULES and ngran:
                    continue
                nx = int(round((b["e"] - b["w"]) / NASA_L2_RES)) + 1; ny = int(round((b["n"] - b["s"]) / NASA_L2_RES)) + 1
                s = np.zeros(nx * ny, np.float64); n = np.zeros(nx * ny, np.int32); last = None
                try:
                    for t in mine:
                        p, fresh = _nasa_get(t, cache); ngran += fresh
                        with h5py.File(p, "r") as f:
                            la = f["navigation_data/latitude"][:]; lo = f["navigation_data/longitude"][:]
                            ds = f["geophysical_data/chlor_a"]; v = ds[:].astype(np.float32)
                            fill = float(np.asarray(ds.attrs.get("_FillValue", -32767.0)).ravel()[0])
                        ok = np.isfinite(v) & (v != fill) & (v > 0) & (la <= b["n"]) & (la >= b["s"]) & (lo >= b["w"]) & (lo <= b["e"])
                        if not ok.any():
                            continue
                        j = np.round((b["n"] - la[ok]) / NASA_L2_RES).astype(np.int64); i = np.round((lo[ok] - b["w"]) / NASA_L2_RES).astype(np.int64)
                        k = j * nx + i
                        np.add.at(s, k, np.log10(v[ok])); np.add.at(n, k, 1)
                        last = t
                    with np.errstate(invalid="ignore", divide="ignore"):
                        out = np.where(n > 0, 10 ** (s / np.maximum(n, 1)), np.nan).astype(np.float32).reshape(ny, nx)
                    hhmm = re.search(r"T(\d{2})(\d{2})", last or "")
                    t_iso = f"{day}T{hhmm.group(1)}:{hhmm.group(2)}:00Z" if hhmm else f"{day}T18:00:00Z"
                    put(ident, _nasa_save(z, sat, day, out, float(b["n"]), -NASA_L2_RES, float(b["w"]), NASA_L2_RES, t_iso, {"src": "l2", "grans": mine}))
                    print(f"nasa OK  {ident} from {len(mine)} swaths", flush=True)
                except Exception as ex:  # noqa: BLE001
                    print(f"nasa FAIL {ident}: {str(ex)[:120]}", flush=True)
    for fn in os.listdir(cache):
        if fn.endswith(".nc"):
            os.remove(os.path.join(cache, fn))
    return changed


def run_mur1k(deadline):
    root = os.path.join(OUT, "mur")
    os.makedirs(root, exist_ok=True)
    ipath = os.path.join(root, "index.json")
    idx = json.load(open(ipath)) if os.path.exists(ipath) else {}
    days = idx.get("days", {})
    today = dt.datetime.now(dt.timezone.utc).date()
    want = [(today - dt.timedelta(days=d)).isoformat() for d in range(1, MUR_DAYS + 2)]
    changed, stop = False, False
    for day in want:
        if stop or (days.get(day, {}).get("complete") and len(days[day].get("blocks", [])) >= len(MUR_BLOCKS)) or time.time() > deadline:
            continue
        rec = days.setdefault(day, {"tiles": [], "blocks": [], "complete": False})
        tag = day.replace("-", "")
        os.makedirs(os.path.join(root, tag), exist_ok=True)
        for s0, w0 in MUR_BLOCKS:
            key = f"{s0}_{w0}"
            if key in rec["blocks"]:
                continue
            if time.time() > deadline:
                break
            q = f"analysed_sst[({day}T09:00:00Z)][({s0}):1:({s0 + 3.99})][({w0}):1:({w0 + 3.99})]"
            try:
                lat, lon, v, t = parse_asc(get(f"{HOSTS['pfeg']}griddap/jplMURSST41.asc?{urllib.parse.quote(q, safe='')}", 120), "analysed_sst")
            except Exception as ex:  # noqa: BLE001
                print("mur1k", day, key, str(ex)[:80], flush=True)
                if not rec["blocks"]:
                    days.pop(day, None)          # nothing for that day yet (404) or NOAA down: ask next run
                stop = "404" not in str(ex)      # be gentle: NOAA trouble ends MUR for this run
                break
            if t.date().isoformat() != day:
                days.pop(day, None); break       # ERDDAP snapped to another day: not published yet
            v = v[::-1]                          # parse_asc stores north first; tiles are south -> north
            for a in range(4):
                for c in range(4):
                    tile = v[a * 100:(a + 1) * 100, c * 100:(c + 1) * 100]
                    if tile.shape != (100, 100) or not (tile > -2.5).any():
                        continue
                    name = f"{s0 + a}_{w0 + c}"
                    open(os.path.join(root, tag, name + ".gz"), "wb").write(_mur_encode(tile))
                    rec["tiles"].append(name)
            rec["blocks"].append(key)
            changed = True
        if day in days and len(rec["blocks"]) >= len(MUR_BLOCKS) and not rec.get("complete"):
            rec["complete"] = True
            print(f"mur1k {day}: complete, {len(rec['tiles'])} tiles", flush=True)
    # keep the newest MUR_DAYS complete days (plus one being filled)
    done = sorted((d for d, r in days.items() if r.get("complete")), reverse=True)
    for d in list(days):
        if (days[d].get("complete") and d not in done[:MUR_DAYS]) or d < want[-1]:
            shutil.rmtree(os.path.join(root, d.replace("-", "")), ignore_errors=True)
            days.pop(d); changed = True
    idx.update(n=100, boxes=MUR_BOXES, days=days, format="1x1 deg, 100x100 int16 LE hundredths C (32767 none), rows S->N, row deltas, gzip")
    json.dump(idx, open(ipath, "w"), separators=(",", ":"))
    return changed


STALE_DAYS = 3
# v168: the regions with active testers. Every layer they use must be no more than 2 days old (hourly GOES: 6 hours).
# 2026-12-08: + cancun (Isla Mujeres), at Tyler's ask; Costa Rica (cr) was already here
PRIORITY_ZONES = ("east", "fl", "puntacana", "cr", "cancun", "brn", "bba", "brs")
PRIORITY_LAYERS = {"sst/mur": 2, "chl/cm_l4": 2, "zsd/cm": 2, "cur/cmu": 2, "cur/cmv": 2, "ssh/blend": 2, "goes": 0.25}


def stale_report(items, now):
    """v165: shout in the job log (GitHub ::error:: annotations, shown on the run's summary page) for every saved
    layer whose newest copy is more than STALE_DAYS old, per layer with the zones it hits. Doesn't fail the run:
    publishing the rest matters more. Also writes live/stale.json for the admin report."""
    newest = {}
    for ident, e in items.items():
        if not e.get("file"):
            continue
        parts = ident.split("/")
        layer, zone = "/".join(parts[1:-1]), parts[0]
        t = e.get("time") or (parts[-1] if parts[-1] != "latest" else e.get("got", ""))
        k = (layer, zone)
        if t and t > newest.get(k, ""):
            newest[k] = t
    cut = (now - dt.timedelta(days=STALE_DAYS)).strftime("%Y-%m-%dT%H:%M")
    bad, zones_of = {}, {}
    for (layer, zone), t in newest.items():
        zones_of[layer] = zones_of.get(layer, 0) + 1
        if t[:16] < cut:
            bad.setdefault(layer, []).append(f"{zone} {t[:10]}")
    # stale in every zone it covers = the source itself stalled (error); in some zones = cloud or swath gaps (warning)
    for layer, zs in sorted(bad.items()):
        lvl = "error" if len(zs) == zones_of[layer] else "warning"
        print(f"::{lvl} title=Stale layer {layer}::newest copy older than {STALE_DAYS} days in {len(zs)} of {zones_of[layer]} zone(s): {', '.join(sorted(zs))[:600]}", flush=True)
    if not bad:
        print(f"stale check: every saved layer is within {STALE_DAYS} days", flush=True)
    prio = []
    for zone in PRIORITY_ZONES:
        for layer, max_d in PRIORITY_LAYERS.items():
            t = newest.get((layer, zone), "")
            if not t or t[:16] < (now - dt.timedelta(days=max_d)).strftime("%Y-%m-%dT%H:%M"):
                prio.append(f"{zone} {layer} {t[:13] or 'missing'}")
    if prio:
        print(f"::error title=Priority region stale::{len(prio)} layer(s) older than allowed in tester regions: {', '.join(prio)[:900]}", flush=True)
    else:
        print("priority check: every tester-region layer is fresh", flush=True)
    json.dump({"checked": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "days": STALE_DAYS, "stale": bad, "priority": prio},
              open(os.path.join(OUT, "stale.json"), "w"), separators=(",", ":"))


def main():
    os.makedirs(OUT, exist_ok=True)
    mpath = os.path.join(OUT, "manifest.json")
    if not os.path.exists(mpath) and os.environ.get("LIVE_SEED"):
        seed(os.environ["LIVE_SEED"])
    man = json.load(open(mpath)) if os.path.exists(mpath) else {"items": {}}
    items = man["items"]
    now = dt.datetime.now(dt.timezone.utc)
    today = now.date()

    jobs = []
    for zone in ZONES:
        for key, s in SOURCES.items():
            fam = s[0]
            if key == "goes":
                continue                                 # hourly GOES comes from NOAA's AWS bucket now: run_goes()
            if zone in NOT_IN.get(key, ()):
                continue
            if key in LATEST:                            # newest copy only, refreshed every few hours
                e = items.get(f"{zone}/{key}/latest")
                if not e or age_h(e) >= LATEST_MAX_AGE_H:
                    jobs.append((zone, key, "latest", "last"))
                continue
            for d in range(1, DAYS[fam] + 1):
                day = (today - dt.timedelta(days=d)).isoformat()
                e = items.get(f"{zone}/{key}/{day}")
                # re-check the last 2 days while missing or empty (late passes arrive)
                if e and not (d <= 2 and e.get("none") and age_h(e) >= 1):
                    continue
                jobs.append((zone, key, day, f"{day}T{s[7]}"))

    # Newest first, every zone before any zone's older days: the "latest" products, then yesterday for every zone,
    # then the day before... A run that hits its time budget has still covered every region's freshest charts
    # (zone order alone meant Australia, last in the list, never got reached).
    zi = {z: i for i, z in enumerate(ZONES)}
    jobs.sort(key=lambda j: (0 if j[2] == "latest" else (today - dt.date.fromisoformat(j[2])).days, zi[j[0]]))

    # Fail fast: after 4 failures in a row on one NOAA server, skip it for the rest of this run
    # (it gets retried next hour) instead of waiting ~20 s on every request to a server that's down.
    fails = {h: 0 for h in HOSTS}

    def run(job):
        zone, key, when, tstr = job
        host = SOURCES[key][1]
        if fails[host] >= 4:
            return f"{zone}/{key}/{when}", None, f"skipped: {host} down this run"
        t0, err = time.time(), ""
        for _ in range(2):
            try:
                e = fetch(zone, key, when, tstr)
                e.setdefault("got", now_iso())
                fails[host] = 0
                return f"{zone}/{key}/{when}", e, round(time.time() - t0, 1)
            except Exception as ex:  # noqa: BLE001
                err = str(ex)[:90]
                if "404" in err:                  # ERDDAP's "nothing for that day (yet)": note it, ask again in an hour
                    fails[host] = 0
                    return f"{zone}/{key}/{when}", {"none": True, "got": now_iso()}, "404"
                if any(x in err for x in ("502", "503", "504", "timed out", "urlopen error", "Connection", "10060", "refused", "reset")):
                    fails[host] += 1
                    if fails[host] >= 4:
                        break
                time.sleep(3)
        return f"{zone}/{key}/{when}", None, err

    only = os.environ.get("PREFETCH_ONLY")                # testing: e.g. PREFETCH_ONLY=ssh,cur
    if only:
        jobs = [j for j in jobs if any(j[1].startswith(o) for o in only.split(","))]
    print(f"{len(jobs)} charts to fetch", flush=True)
    changed = False
    # Hourly GOES first, on its own clock: it comes from NOAA's AWS bucket, which stays up when ERDDAP doesn't
    if not only or "goes" in only:
        changed |= run_goes(items, now, time.time() + 200)
        changed |= run_goes_aoml(items, now, time.time() + 150)
    changed |= build_goes_fill(items)
    changed |= build_goes_med(items)
    try:
        changed |= build_classic_thumbs(items)
    except Exception as ex:  # noqa: BLE001
        print("classic thumbs failed:", str(ex)[:120], flush=True)
    deadline = time.time() + float(os.environ.get("PREFETCH_BUDGET_S", "2400"))
    # NOAA asks for gentle clients: 4 at a time, and stop at the time budget (the rest waits for next hour)
    with cf.ThreadPoolExecutor(4) as ex:
        futs = [ex.submit(run, j) for j in jobs]
        for f in cf.as_completed(futs):
            ident, e, info = f.result()
            if e is not None:
                old = items.get(ident)
                if old and old.get("file") and e.get("file") and old["file"] != e["file"] and os.path.exists(os.path.join(OUT, old["file"])):
                    retire(old["file"])      # replaced "latest" copy
                if old and old.get("file") and not e.get("file"):
                    continue                                       # NOAA came back empty: keep the copy we have
                items[ident] = e
                changed = True
            print(("OK  " if e and not e.get("none") else "none" if e else "FAIL"), ident, info, flush=True)
            if time.time() > deadline:
                print("time budget reached; the rest waits for the next run", flush=True)
                for g in futs:
                    g.cancel()
                break

    # (hourly GOES ran first, above)
    # Ocean-model currents (HYCOM, RTOFS): every few hours, straight from the modelling centres
    if not only or "model" in only:
        changed |= run_models(items, deadline + 180)
    if not only or "cmems" in only:
        # v168: its own few minutes, like the steps below. It used to get whatever was left after the NOAA and model
        # steps (deadline + 360), which was usually nothing past the first few zones, so 33 of 42 zones (Hawaii,
        # California, all of Brazil) never got a gap-free chlorophyll or clarity copy and fell back to NOAA's DINEOF,
        # which stopped on Nov 5.
        changed |= run_cmems(items, time.time() + 300)
    if not only or "hf" in only:
        changed |= run_hf(items, time.time() + 240)
    if not only or "weed" in only:
        changed |= run_weed(items, time.time() + 150)
    if not only or "nasa" in only:
        try:
            changed |= run_nasa_chl(items, time.time() + 200)
        except Exception as ex:  # noqa: BLE001
            print("nasa chl failed:", str(ex)[:200], flush=True)
    if not only or "cmcur" in only:
        changed |= run_cmcur(items, time.time() + 150)
    if not only or "mur1k" in only:
        try:
            mur = run_mur1k(time.time() + 150)
            changed |= mur
            if mur and os.environ.get("GITHUB_OUTPUT"):
                with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
                    fh.write("mur=true" + chr(10))
        except Exception as ex:  # noqa: BLE001
            print("mur1k failed:", ex, flush=True)

    changed |= build_composites(items)
    keep_day = (today - dt.timedelta(days=max(DAYS.values()) + 1)).isoformat()
    keep_hr = (now - dt.timedelta(hours=GOES_HOURS + 6)).strftime("%Y-%m-%dT%H")
    for ident in list(items):
        parts = ident.split("/"); when = parts[-1]
        hourly = parts[1] in ("goes", "goest")
        old = (hourly and when[:13] < keep_hr) or (not hourly and when != "latest" and when < keep_day)
        if old:
            fn = items[ident].get("file")
            if fn and os.path.exists(os.path.join(OUT, fn)):
                os.remove(os.path.join(OUT, fn))
            del items[ident]
            changed = True
    sweep_retired(man)
    man.update(updated=now.strftime("%Y-%m-%dT%H:%M:%SZ"), zones=ZONES, enc=ENC)
    json.dump(man, open(mpath, "w"), separators=(",", ":"))
    ok = sum(1 for e in items.values() if not e.get("none"))
    print(f"manifest: {len(items)} entries, {ok} with data; changed={changed}", flush=True)
    stale_report(items, now)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
            fh.write("changed=" + ("true" if changed else "false") + chr(10))


if __name__ == "__main__":
    main()
