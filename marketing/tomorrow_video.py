"""15-second vertical "tomorrow's water" videos (1080x1920, 30 fps) for Reels / Shorts / Facebook.

python tomorrow_video.py venice ocmd     # areas from water_report.AREAS
Writes marketing/videos/<date>-<area>.mp4: today's breaks -> crossfade -> tomorrow's (purple dashed), slow zoom,
captions, end card. Charts are real captures of the live app (headless Chrome via cdp.mjs).
"""
import datetime as dt
import json
import os
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import water_report as wr

HERE = os.path.dirname(os.path.abspath(__file__))
FFMPEG = os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin\ffmpeg.exe")
W, H, FPS = 1080, 1920, 30
ICON = os.path.join(HERE, "..", "icon-512.png")
VIDEO_VIEW = {"venice": ([28.45, -89.05], 9.1), "ocmd": ([37.62, -74.45], 9.1), "obx": ([35.45, -74.85], 9.0), "jupiter": ([26.85, -79.75], 9.2)}


def capture(areas, work):
    shots = []
    for k in areas:
        name, inlet, sp, view, z, _ = wr.AREAS[k]
        view, z = VIDEO_VIEW.get(k, (view, z + 0.2))   # tighter on the spots so the overnight shift shows
        st = {"breakline.home": inlet, "breakline.species": sp, "breakline.view": view, "breakline.zoom": z}
        for kind, prod in (("today", "ana"), ("tom", "ana")):
            steps = [{"wait": 2500}, {"js": wr.HIDE_UI}, {"wait": 14000}]
            if kind == "tom":
                steps += [{"js": "document.querySelector('#anaSeg [data-v=tom]').click();1"}, {"wait": 12000}]
            steps += [{"js": wr.HIDE_UI}, {"wait": 800}, {"shot": f"{k}-{kind}.png"}]
            shots.append({"name": f"{k}-{kind}", "storage": {**st, "breakline.prod": prod}, "steps": steps})
    plan = {"w": 432, "h": 768, "scale": 2.5, "mobile": True, "url": "https://www.breaklinefishing.com/app", "storage": {}, "shots": shots}
    p = os.path.join(work, "plan.json"); json.dump(plan, open(p, "w"), indent=1)
    subprocess.run([wr.NODE, wr.CDP, p], check=True)


def fonts():
    return {s: ImageFont.truetype(wr.FONT_B, s) for s in (88, 64, 54, 46)} | {"r44": ImageFont.truetype(wr.FONT_R, 44), "r38": ImageFont.truetype(wr.FONT_R, 38)}


def zoomed(im, t):  # t 0..1 -> scale 1.0..1.10 around the center
    s = 1 + 0.10 * t
    w, h = round(W / s), round(H / s)
    x, y = (W - w) // 2, (H - h) // 2
    return im.crop((x, y, x + w, y + h)).resize((W, H), Image.BILINEAR)


def caption(frame, lines, top=True):
    """lines: [(text, font, color)]; dark rounded panel at top (or bottom)."""
    ov = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    hts = [f.size * 1.25 for _, f, _ in lines]
    h = sum(hts) + 60
    y0 = 150 if top else H - 260 - h
    d.rounded_rectangle([50, y0, W - 50, y0 + h], 28, fill=(6, 18, 33, 215))
    y = y0 + 30
    for (t, f, c), lh in zip(lines, hts):
        tw = d.textlength(t, font=f)
        d.text(((W - tw) / 2, y), t, font=f, fill=c); y += lh
    return Image.alpha_composite(frame.convert("RGBA"), ov).convert("RGB")


def end_card(F, name):
    im = Image.new("RGB", (W, H), wr.BG)
    icon = Image.open(ICON).convert("RGBA").resize((260, 260), Image.LANCZOS)
    im.paste(icon, ((W - 260) // 2, 520), icon)
    d = ImageDraw.Draw(im)
    for y, t, f, c in ((840, "Breakline", F[88], (255, 255, 255)), (960, "Satellite fishing charts", F[54], (255, 255, 255)),
                       (1040, "See where the water will be tomorrow", F["r44"], wr.ACCENT), (1240, "breaklinefishing.com", F[64], (255, 255, 255)),
                       (1330, "5 days free", F["r44"], (190, 205, 220))):
        d.text(((W - d.textlength(t, font=f)) / 2, y), t, font=f, fill=c)
    return im


def render(k, work, out):
    name = wr.AREAS[k][0]
    F = fonts()
    today = Image.open(os.path.join(work, f"{k}-today.png")).convert("RGB").resize((W, H), Image.LANCZOS)
    tom = Image.open(os.path.join(work, f"{k}-tom.png")).convert("RGB").resize((W, H), Image.LANCZOS)
    card = end_card(F, name)
    white, acc, purple = (255, 255, 255), wr.ACCENT, (196, 160, 255)
    total = 15 * FPS
    p = subprocess.Popen([FFMPEG, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "medium", "-movflags", "+faststart", out], stdin=subprocess.PIPE)
    for i in range(total):
        t = i / FPS
        z = zoomed  # slow push-in across the chart section (0-12 s)
        if t < 5.5:
            fr = z(today, t / 12)
            fr = caption(fr, [(f"{name}", F[64], white), ("Today's temp breaks", F["r44"], acc)]) if t >= 0.6 else caption(fr, [("Where will the water", F[64], white), ("be tomorrow?", F[64], white)])
        elif t < 7.0:
            a = (t - 5.5) / 1.5
            fr = Image.blend(z(today, t / 12), z(tom, t / 12), a)
            fr = caption(fr, [("Pushing it 24 hours", F[64], white), ("with the current forecast", F["r44"], acc)])
        elif t < 12.0:
            fr = caption(z(tom, t / 12), [("Tomorrow", F[64], white), ("Purple dashed = where the breaks will be", F["r38"], purple)])
        else:
            a = min(1, (t - 12.0) / 0.6)
            fr = Image.blend(z(tom, 1.0), card, a)
        p.stdin.write(fr.tobytes())
    p.stdin.close(); p.wait()
    return out


def main():
    areas = sys.argv[1:] or ["venice"]
    day = dt.date.today().isoformat()
    outdir = os.path.join(HERE, "videos"); work = os.path.join(outdir, "_raw-" + day)
    os.makedirs(work, exist_ok=True)
    need = [k for k in areas if not all(os.path.exists(os.path.join(work, f'{k}-{x}.png')) for x in ('today', 'tom'))]
    if need: capture(need, work)
    for k in areas:
        print("wrote", render(k, work, os.path.join(outdir, f"{day}-{k}.mp4")))


if __name__ == "__main__":
    main()
