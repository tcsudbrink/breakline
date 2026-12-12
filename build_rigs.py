"""Build data/rigs.json: the oil and gas platforms standing in the Gulf of Mexico today, with name, block and water depth.

Source: BOEM/BSEE platform structures table (public, updated as rigs come and go; about 30 new or gone a month):
  https://www.data.boem.gov/Platform/Files/PlatStrucRawData.zip   (mv_platstruc_structures.txt)
Kept: installed, no removal date. Seafloor gear isn't in this table. Deepwater rigs with nobody aboard are left out: on
December 11, 2026 those were Hoover (Exxon hired decommissioning crews in 2025) and Gunnison, and neither is on BOEM's
list of permanent deepwater structures (PermDeepStruc) any more. The other 57 over 1,000 ft match that list.
One row per complex (a production complex can be several bridged platforms):
  [lat, lon, name, water depth in meters, area and block], deepest first. The depth is the government's.
  name   the platform's own name where the table gives one ("A (Mars)" -> Mars), else ''. The table cuts names at 15
         letters, so the few that were cut short are spelled out in FIX.
Positions are NAD27 in the table; moved to WGS84 here.

    python build_rigs.py [PlatStrucRawData.zip]        (downloads it when no file is given)
"""
import csv
import io
import json
import math
import re
import sys
import urllib.request
import zipfile

URL = "https://www.data.boem.gov/Platform/Files/PlatStrucRawData.zip"
# complex id -> name, for the ones the file cuts off or spells its own way
FIX = {1101: "Thunder Horse", 876: "Horn Mountain", 2440: "Jack/St. Malo", 251: "Allegheny", 1088: "Matterhorn", 70029: "Seahorse",
       2503: "Stones (Turritella)", 2229: "Cascade/Chinook (BW Pioneer)", 2498: "Gulfstar (Tubular Bells)", 2710: "King's Quay",
       2133: "Helix Producer", 113: "Virgo", 90014: "Salsa", 24130: "Pompano"}




def nad27(lo, la):
    """NAD27 -> WGS84, Molodensky with the continental US shift (good to ~10 m)."""
    a, f = 6378206.4, 1 / 294.9786982
    da, df, dx, dy, dz = 6378137 - a, 1 / 298.257223563 - f, -8, 160, 176
    p, l, e2, b = math.radians(la), math.radians(lo), 2 * f - f * f, a * (1 - f)
    sp, cp = math.sin(p), math.cos(p)
    n, m = a / math.sqrt(1 - e2 * sp * sp), a * (1 - e2) / (1 - e2 * sp * sp) ** 1.5
    dp = (-dx * sp * math.cos(l) - dy * sp * math.sin(l) + dz * cp + da * n * e2 * sp * cp / a + df * (m * a / b + n * b / a) * sp * cp) / m
    return lo + math.degrees((-dx * math.sin(l) + dy * math.cos(l)) / (n * cp)), la + math.degrees(dp)


def name(cid, s):
    if cid in FIX:
        return FIX[cid]
    m = re.search(r"\(([A-Za-z][A-Za-z .'/]{2,})\)?$", s)
    if not m or re.match(r"SL\b|T$|M$|TSB|AQUA", m[1], re.I):
        return ""
    v = m[1].strip()
    return v.title() if v.isupper() else v


def main():
    raw = open(sys.argv[1], "rb").read() if len(sys.argv) > 1 else urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "Breakline-build/1.0"}), timeout=180).read()
    z = zipfile.ZipFile(io.BytesIO(raw))
    tab = z.read(next(n for n in z.namelist() if n.endswith("platstruc_structures.txt"))).decode("latin1")
    C = {}
    for r in csv.DictReader(io.StringIO(tab)):
        ft = float(r["WATER_DEPTH"] or 0)
        if r["REMOVAL_DATE"] or not r["INSTALL_DATE"] or not r["LATITUDE"]:   # v301: unmanned deep spars (Hoover, Gunnison) still stand and still hold fish
            continue
        cid, lo, la = int(r["COMPLEX_ID_NUM"]), float(r["LONGITUDE"]), float(r["LATITUDE"])
        if r["NAD_YEAR_CD"] != "83":
            lo, la = nad27(lo, la)
        c = C.setdefault(cid, {"xy": [], "n": "", "m": 0, "b": f"{r['AREA_CODE'].strip()} {r['BLOCK_NUMBER'].strip()}"})
        c["xy"].append((la, lo)); c["n"] = c["n"] or name(cid, r["STRUCTURE_NAME"].strip()); c["m"] = max(c["m"], round(ft * 0.3048))
    rows = []
    for c in C.values():
        la, lo = (sum(v) / len(c["xy"]) for v in zip(*c["xy"]))
        rows.append([round(la, 4), round(lo, 4), c["n"], c["m"], c["b"]])
    rows.sort(key=lambda r: -r[3])             # deepest first: those get their name on the chart first
    deep = [r for r in rows if r[3] >= 300]
    assert 700 < len(rows) < 1500 and 35 < len(deep) < 80 and all(r[2] for r in deep), (len(rows), [r for r in deep if not r[2]])
    json.dump({"src": "BOEM/BSEE platform structures, Gulf", "rows": rows}, open("data/rigs.json", "w", encoding="utf8"), separators=(",", ":"), ensure_ascii=False)
    print(len(rows), "platforms,", len(deep), "in 1,000+ ft,", sum(bool(r[2]) for r in rows), "named")


if __name__ == "__main__":
    main()
