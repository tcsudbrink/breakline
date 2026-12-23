"""Past GOES-West (GOES-18) hourly water temps over Costa Rica, to test filling GOES-East's cloud holes there
(Tyler, 2026-12-23: "Try GOES-West for Costa Rica").

GOES-East sits over 75 W and GOES-West over 137 W; Costa Rica's Pacific side (about 85 W) is seen by both, from different
angles, so a cloud edge or a glint that hides water from one can leave it open to the other. NOAA STAR's ACSPO hourly 0.02-degree
L3C for GOES-18 is on NASA PO.DAAC from June 2022. Same ranged reader, quality cut and encoding as winter_fill.py.

  python uat/west_fill.py --arch <out dir> --month 2025-06     -> hist/west_cr_<YYYY-MM>.npz (v, hours, geo; as hist/cr_*.npz)
Needs EARTHDATA_TOKEN.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import proj_lab as PL  # noqa: E402
import winter_fill as WF  # noqa: E402

G18 = "https://archive.podaac.earthdata.nasa.gov/podaac-ops-cumulus-protected/G18-ABI-L3C-ACSPO-v2.90/{:%Y%m%d%H}0000-STAR-L3C_GHRSST-SSTsubskin-ABI_G18-ACSPO_V2.90-v02.0-fv01.0.nc"

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--arch", required=True); ap.add_argument("--month", required=True)
    ap.add_argument("--q", type=int, default=5); ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    WF.URL = WF.OLD = G18                                    # every hour from the GOES-18 file
    PL.BOXES = {"cr": PL.BOXES["cr"]}                         # the east-coast boxes are at the far edge of its view
    WF.month(a.arch, a.month, a.q, a.workers, False)
    p = os.path.join(a.arch, "hist", f"cr_{a.month}.npz")
    if os.path.exists(p):
        os.replace(p, os.path.join(a.arch, "hist", f"west_cr_{a.month}.npz"))
