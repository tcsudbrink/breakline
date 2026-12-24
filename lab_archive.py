"""v390: full-detail study archive for the temp-break / color-break projection lab (Tyler: "really long, in depth testing of
projecting the hourly chlorophyll and temperature ... obx, ocean city, east coast of Florida, Costa Rica ... compare the future
hourly projections to what actually comes so we can recursively get better").

The main archive (archive.py) keeps hourly temps at 4 km to stay small. This keeps the study boxes at the detail the live copy
has (2 km hourly temps), plus every chlorophyll pass (VIIRS NOAA-20/21, OLCI Sentinel-3A/B), the polar-orbiter SST passes and
the daily satellite currents, cropped to each box, so the lab has a growing history to test against:

    lab/<YYYY-MM-DD>/<box>_<kind>_<stamp>.png      8-bit, same encodings as live/
    lab/<YYYY-MM-DD>/index.json                    {"items": {"<box>/<kind>/<time>": entry}, "enc": ...}
    lab/days.json

Run inside a checkout of the archive branch:  python lab_archive.py <archive checkout dir>
"""
import datetime as dt
import io
import json
import os
import sys
import urllib.request

LIVE = "https://tcsudbrink.github.io/breakline/live/"
UA = {"User-Agent": "Breakline-archive/1.0"}
BOXES = {   # s, n, w, e and the saved zone they come from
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
KINDS = {"goes": None, "chl/n20": None, "chl/n21": None, "chl/s3a": None, "chl/s3b": None,
         "sst/pmday": None, "sst/amday": None, "sst/pmnight": None, "sst/amnight": None, "sst/mur": None, "cur/cmu": None, "cur/cmv": None}


def get(url, timeout=60):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def crop(e, data, box):
    import numpy as np
    from PIL import Image
    a = np.asarray(Image.open(io.BytesIO(data)).convert("L"))
    s, n, w, ee = box[:4]
    lat_top, dlat, lon0, dlon = e["lat0"], abs(e["dlat"]), e["lon0"], e["dlon"]   # PNG row 0 = north (lat0)
    j0, j1 = max(0, int((lat_top - n) / dlat)), min(a.shape[0], int((lat_top - s) / dlat) + 2)
    i0, i1 = max(0, int((w - lon0) / dlon)), min(a.shape[1], int((ee - lon0) / dlon) + 2)
    if j1 - j0 < 4 or i1 - i0 < 4:
        return None, None
    c = np.ascontiguousarray(a[j0:j1, i0:i1])
    if int((c > 1).sum()) == 0:
        return None, None                                  # all cloud / land: nothing to keep
    buf = io.BytesIO(); Image.fromarray(c, "L").save(buf, format="PNG", optimize=True)
    ent = {k: v for k, v in e.items() if k not in ("file", "url")}
    ent.update(lat0=round(lat_top - j0 * dlat, 6), lon0=round(lon0 + i0 * dlon, 6), nx=int(c.shape[1]), ny=int(c.shape[0]))
    return ent, buf.getvalue()


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    base = os.path.join(root, "lab"); os.makedirs(base, exist_ok=True)
    man = json.loads(get(LIVE + "manifest.json?nc=" + dt.datetime.now(dt.timezone.utc).strftime("%H%M%S")))
    items, n_new = man["items"], 0
    idx = {}
    for k, e in items.items():
        p = k.split("/")
        if not e.get("file") or len(p) < 3:
            continue
        kind = "/".join(p[1:-1]); stamp = p[-1]
        if kind not in KINDS or stamp == "latest":
            continue
        for bid, box in BOXES.items():
            if p[0] != box[4]:
                continue
            day = (e.get("time") or stamp)[:10]
            if day not in idx:
                ip = os.path.join(base, day, "index.json")
                idx[day] = json.load(open(ip))["items"] if os.path.exists(ip) else {}
            key = f"{bid}/{kind}/{e.get('time') or stamp}"
            if key in idx[day]:
                continue
            try:
                ent, png = crop(e, get(LIVE + e["file"]), box)
            except Exception as ex:  # noqa: BLE001
                print("skip", key, str(ex)[:60]); continue
            if not ent:
                idx[day][key] = {"none": True}; continue
            fn = key.replace("/", "_").replace(":", "") + ".png"
            os.makedirs(os.path.join(base, day), exist_ok=True)
            open(os.path.join(base, day, fn), "wb").write(png)
            ent["file"] = fn; idx[day][key] = ent; n_new += 1
    for day, it in idx.items():
        os.makedirs(os.path.join(base, day), exist_ok=True)
        json.dump({"items": it, "enc": man.get("enc"), "boxes": BOXES}, open(os.path.join(base, day, "index.json"), "w"), separators=(",", ":"))
    days = sorted(d for d in os.listdir(base) if os.path.exists(os.path.join(base, d, "index.json")))
    json.dump(days, open(os.path.join(base, "days.json"), "w"))
    print(f"lab: {n_new} new crops | {len(days)} days")


if __name__ == "__main__":
    main()
