"""Weekly Breakline "water report" posts: real charts from the live app plus a ready-to-paste caption.

python water_report.py                 # this season's areas (see SEASON)
python water_report.py ocmd venice     # specific areas

For each area writes <OUT>/<date>/<area>/:
  1-today.jpg     1080x1350 (Instagram/Facebook portrait): today's water temp with the breaks drawn
  2-tomorrow.jpg  1080x1350: the Analysis "Tomorrow" view (purple dashed = tomorrow's breaks)
  caption.txt     post text built from the app's own "Where I'd go tomorrow" read
Post the two images as one carousel. Uses mobile/store/tools/cdp.mjs (headless Chrome; usage logging blocked).
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CDP = os.path.join(HERE, "..", "mobile", "store", "tools", "cdp.mjs")
NODE = os.path.expandvars(r"%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\node-v26.13.1-win-x64\node.exe")
OUT = os.path.join(HERE, "water-reports")
FONT_B, FONT_R = r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\segoeui.ttf"
ACCENT, BG = (53, 194, 255), (6, 18, 33)

AREAS = {  # key: (name for the post, home inlet in the app, species, map center, zoom, hashtags)
    "ocmd": ("Ocean City, MD", "Ocean City Inlet", "yellowfin", [37.95, -74.35], 8.2, "#oceancitymd #ocmdfishing #canyonfishing #tunafishing"),
    "vb": ("Virginia Beach", "Rudee Inlet", "yellowfin", [36.85, -74.75], 8.2, "#virginiabeachfishing #norfolkcanyon #tunafishing"),
    "obx": ("Oregon Inlet / Hatteras", "Oregon Inlet", "yellowfin", [35.55, -74.95], 8.2, "#outerbanks #oregoninlet #hatteras #gulfstream"),
    "jupiter": ("Jupiter / Palm Beach", "Jupiter Inlet", "mahi", [26.85, -79.85], 8.6, "#jupiterfishing #palmbeachfishing #sailfish #mahi"),
    "keys": ("Islamorada / Marathon", "Islamorada (Whale Harbor)", "mahi", [24.65, -80.55], 8.4, "#floridakeys #islamorada #keysfishing #mahi"),
    "venice": ("Venice, LA", "Venice, LA", "yellowfin", [28.55, -89.25], 7.9, "#venicela #louisianafishing #yellowfin #gulfofmexico"),
    "portA": ("Port Aransas, TX", "Port Aransas", "yellowfin", [27.25, -96.55], 7.9, "#portaransas #texasoffshore #gulfofmexico"),
    "cabo": ("Cabo San Lucas", "Cabo San Lucas", "striped", [22.75, -110.05], 8.0, "#cabosanlucas #stripedmarlin #cabofishing"),
}
SEASON = {"winter": ["jupiter", "venice"], "summer": ["ocmd", "obx"]}   # Dec-Apr vs May-Nov
BASE_TAGS = "#breakline #offshorefishing #seasurfacetemperature #sstcharts #sportfishing"

HIDE_UI = ("document.getElementById('gate').hidden=true;document.body.classList.remove('gated');"
           "if(!document.getElementById('wrcss')){const st=document.createElement('style');st.id='wrcss';"
           "st.textContent='#rail,#topLeft,#datebar,#status,#readout,.leaflet-control-container,#fishPanel,#anaPanel,#fwPanel,.panel,#foot{display:none!important}"
           " #map{inset:0!important}';document.head.appendChild(st)};1")


def capture(areas, work):
    shots = []
    for k in areas:
        name, inlet, sp, view, z, _ = AREAS[k]
        st = {"breakline.home": inlet, "breakline.species": sp, "breakline.view": view, "breakline.zoom": z}
        shots.append({"name": f"{k}-today", "storage": {**st, "breakline.prod": "sst"},
                      "steps": [{"wait": 2500}, {"js": HIDE_UI}, {"wait": 14000}, {"js": HIDE_UI}, {"wait": 800}, {"shot": f"{k}-today.png"},
                                {"js": "document.getElementById('dLabel')?.textContent || ''", "save": f"{k}-date"}]})
        shots.append({"name": f"{k}-tom", "storage": {**st, "breakline.prod": "ana"},
                      "steps": [{"wait": 2500}, {"js": HIDE_UI}, {"wait": 12000},
                                {"js": "document.querySelector('#anaSeg [data-v=tom]').click();1"}, {"wait": 12000},
                                {"js": "document.getElementById('anaTom')?.innerText || ''", "save": f"{k}-tomtext"},
                                {"js": HIDE_UI}, {"wait": 800}, {"shot": f"{k}-tom.png"}]})
    plan = {"w": 432, "h": 540, "scale": 2.5, "mobile": True, "url": "https://www.breaklinefishing.com/app", "storage": {}, "shots": shots}
    p = os.path.join(work, "plan.json")
    json.dump(plan, open(p, "w"), indent=1)
    subprocess.run([NODE, CDP, p], check=True)
    return json.load(open(os.path.join(work, "results.json"), encoding="utf-8"))


def frame(src, dst, title, sub):
    w, h, top, bot = 1080, 1350, 150, 70
    im = Image.new("RGB", (w, h), BG)
    chart = Image.open(src).convert("RGB")
    chart = chart.resize((w, round(chart.height * w / chart.width)), Image.LANCZOS).crop((0, 0, w, h - top - bot))
    im.paste(chart, (0, top))
    d = ImageDraw.Draw(im)
    d.text((40, 26), title, font=ImageFont.truetype(FONT_B, 46), fill=(255, 255, 255))
    d.text((40, 88), sub, font=ImageFont.truetype(FONT_R, 30), fill=ACCENT)
    f = ImageFont.truetype(FONT_B, 30)
    t = "breaklinefishing.com"
    d.text((w - 40 - d.textlength(t, font=f), h - bot + 16), t, font=f, fill=(255, 255, 255))
    d.text((40, h - bot + 20), "Satellite fishing charts", font=ImageFont.truetype(FONT_R, 26), fill=(170, 190, 210))
    im.save(dst, quality=92)


def caption(k, tomtext, day):
    name, inlet, sp, *_ , tags = AREAS[k]
    t = re.sub(r"\s+", " ", tomtext or "").strip()
    m = re.search(r"The water at today's #1.+?(?=#1 tomorrow|Breaks tomorrow|BREAKS TOMORROW|Current tomorrow|$)", t, re.I)
    read = (m.group(0) if m else "").strip()
    read = re.sub(r"\s*#(\d)", r" #\1", read)[:420]
    lines = [f"{name} water report, {day}.", ""]
    if read:
        lines += [f"Where the water is headed for {SPECIES_LABEL.get(sp, sp)}: {read}", ""]
    lines += ["Slide 1: today's water temp with the temp breaks drawn on.",
              "Slide 2: tomorrow. The purple dashed lines are where those breaks will be by morning, moved by the current forecast.",
              "", "Check your own run at breaklinefishing.com", "", f"{tags} {BASE_TAGS}"]
    return "\n".join(lines)


SPECIES_LABEL = {"yellowfin": "yellowfin", "mahi": "mahi", "striped": "striped marlin"}


def main():
    today = dt.date.today()
    areas = sys.argv[1:] or SEASON["winter" if today.month in (12, 1, 2, 3, 4) else "summer"]
    day = today.strftime("%a %b %-d") if os.name != "nt" else today.strftime("%a %b %#d")
    out = os.path.join(OUT, today.isoformat())
    work = os.path.join(out, "_raw"); os.makedirs(work, exist_ok=True)
    res = capture(areas, work)
    for k in areas:
        d = os.path.join(out, k); os.makedirs(d, exist_ok=True)
        name = AREAS[k][0]
        frame(os.path.join(work, f"{k}-today.png"), os.path.join(d, "1-today.jpg"), f"{name} water report", f"{day} · water temp with the breaks drawn")
        frame(os.path.join(work, f"{k}-tom.png"), os.path.join(d, "2-tomorrow.jpg"), f"{name}: tomorrow", "Purple dashed = where the breaks will be by morning")
        open(os.path.join(d, "caption.txt"), "w", encoding="utf-8").write(caption(k, res.get(f"{k}-tomtext"), day))
        print("wrote", d)
    return out


if __name__ == "__main__":
    print(main())
