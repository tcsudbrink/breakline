"""Compose Breakline store images from raw captures.
Outputs (into OUT): ios-6.9/ 1320x2868, ios-ipad-13/ 2064x2752, play-phone/ 1080x1920, play-feature-graphic.png 1024x500.
No prices or trial wording (Apple 3.1.1)."""
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "raw")  # raw captures from cdp.mjs (not committed)
OUT = r"C:\Users\TylerSudbrink\OneDrive - DMW\Claude\breakline\mobile\store"
FONT_B = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_R = r"C:\Windows\Fonts\segoeui.ttf"
ICON = r"C:\Users\TylerSudbrink\OneDrive - DMW\Claude\breakline\icon-512.png"
BG_TOP, BG_BOT, ACCENT = (6, 18, 33), (12, 44, 74), (53, 194, 255)

PHONE = [  # raw capture, headline, subline (App Store takes 10, Google Play the first 8)
    ("sst", "Find the water before\nyou burn the fuel", "Satellite water temp with the breaks drawn for you"),
    ("fish", "Know where\nto start", "Every spot inside your run, scored for your species"),
    ("weed", "Find the\nweedlines", "Satellite sargassum lines, past 30 fathoms"),
    ("ana", "The water,\nanalyzed for you", "Temp bands, isotherms and green water, hand-drawn style"),
    ("tomorrow", "See where the water\nwill be tomorrow", "Today's edges carried 24 hours forward by the currents"),
    ("shear", "Fish the\ncurrent edges", "Shear shows where fast water meets slow"),
    ("bottom", "Snapper, grouper\nand tilefish too", "Bottom fish scored on bottom temp, depth and wrecks"),
    ("wx", "7-day wind\nand seas", "NOAA wind and wave forecasts across your run"),
    ("tap", "Tap anywhere for\nevery reading", "Temp, depth, current, wind and seas, plus Loran TDs"),
    ("chl", "Blue water or\ngreen water", "Chlorophyll color from every satellite pass"),
]
IPAD = [("ipad_sst", 0), ("ipad_tomorrow", 4), ("ipad_fish", 1), ("ipad_tap", 8)]


def bg(w, h):
    im = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / (h - 1)
        d.line([(0, y), (w, y)], fill=tuple(round(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3)))
    return im


def rounded(im, r):
    m = Image.new("L", im.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, im.size[0] - 1, im.size[1] - 1], r, fill=255)
    out = im.convert("RGBA"); out.putalpha(m)
    return out


def text_block(d, w, y, head, sub, hs, ss):
    fh, fs = ImageFont.truetype(FONT_B, hs), ImageFont.truetype(FONT_R, ss)
    for line in head.split("\n"):
        tw = d.textlength(line, font=fh)
        d.text(((w - tw) / 2, y), line, font=fh, fill=(255, 255, 255)); y += int(hs * 1.18)
    y += int(ss * 0.5)
    tw = d.textlength(sub, font=fs)
    d.text(((w - tw) / 2, y), sub, font=fs, fill=ACCENT)
    return y + int(ss * 1.4)


def frame(canvas_w, canvas_h, raw, head, sub, hs, ss, top, side, radius):
    im = bg(canvas_w, canvas_h)
    d = ImageDraw.Draw(im)
    y = text_block(d, canvas_w, top, head, sub, hs, ss) + int(canvas_h * 0.02)
    shot = Image.open(os.path.join(HERE, f"raw_{raw}.png")).convert("RGB")
    maxw, maxh = canvas_w - 2 * side, canvas_h - y - int(canvas_h * 0.03)
    k = min(maxw / shot.width, maxh / shot.height)
    shot = shot.resize((round(shot.width * k), round(shot.height * k)), Image.LANCZOS)
    x = (canvas_w - shot.width) // 2
    # soft shadow + thin border
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([x - 4, y + 10, x + shot.width + 4, y + shot.height + 18], radius, fill=(0, 0, 0, 150))
    im = Image.alpha_composite(im.convert("RGBA"), sh.filter(ImageFilter.GaussianBlur(18)))
    ImageDraw.Draw(im).rounded_rectangle([x - 3, y - 3, x + shot.width + 2, y + shot.height + 2], radius + 3, outline=(70, 100, 130), width=3)
    im.alpha_composite(rounded(shot, radius), (x, y))
    return im.convert("RGB")


def feature_graphic():
    w, h = 1024, 500
    chart = Image.open(os.path.join(HERE, "raw_fg_sst.png")).convert("RGB").resize((w, h), Image.LANCZOS)
    shade = Image.new("L", (w, h))
    for x in range(w):  # dark on the left for the text, clear on the right
        a = 242 if x < 430 else max(0, round(242 - (x - 430) * 0.7))
        ImageDraw.Draw(shade).line([(x, 0), (x, h)], fill=a)
    im = Image.composite(Image.new("RGB", (w, h), BG_TOP), chart, shade)
    icon = Image.open(ICON).convert("RGBA").resize((92, 92), Image.LANCZOS)
    im.paste(icon, (56, 92), icon)
    d = ImageDraw.Draw(im)
    d.text((164, 100), "Breakline", font=ImageFont.truetype(FONT_B, 64), fill=(255, 255, 255))
    d.text((58, 214), "Satellite fishing charts", font=ImageFont.truetype(FONT_B, 38), fill=(255, 255, 255))
    d.text((58, 266), "See where the water will be tomorrow", font=ImageFont.truetype(FONT_R, 29), fill=ACCENT)
    d.text((58, 330), "Temp breaks  ·  Weedlines  ·  Color  ·  Currents", font=ImageFont.truetype(FONT_R, 23), fill=(190, 205, 220))
    return im


def main():
    for sub in ("ios-6.9", "ios-ipad-13", "play-phone"):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)
    for sub in ("ios-6.9", "play-phone"):
        for f in os.listdir(os.path.join(OUT, sub)):
            os.remove(os.path.join(OUT, sub, f))
    for i, (raw, head, sub) in enumerate(PHONE, 1):
        frame(1320, 2868, raw, head, sub, 112, 50, 210, 110, 56).save(os.path.join(OUT, "ios-6.9", f"{i:02d}-{raw}.png"))
        if i <= 8:
            frame(1080, 1920, raw, head, sub, 76, 34, 120, 150, 40).save(os.path.join(OUT, "play-phone", f"{i:02d}-{raw}.png"))
    for i, (raw, k) in enumerate(IPAD, 1):
        _, head, sub = PHONE[k]
        frame(2064, 2752, raw, head, sub, 120, 54, 170, 150, 40).save(os.path.join(OUT, "ios-ipad-13", f"{i:02d}-{raw[5:]}.png"))
    feature_graphic().save(os.path.join(OUT, "play-feature-graphic.png"))
    Image.open(ICON).convert("RGBA").resize((512, 512)).save(os.path.join(OUT, "play-icon-512.png"))
    print("done")


if __name__ == "__main__":
    main()
