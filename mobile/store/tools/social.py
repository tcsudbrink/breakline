"""Social post images (1080x1350, IG/FB portrait) from the store raw captures. No prices or trial wording."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import compose
from PIL import Image, ImageDraw, ImageFont

OUT = r"C:\Users\TylerSudbrink\OneDrive - DMW\Claude\breakline\marketing\social\posts-2026-12"
POSTS = [
    ("weed", "New: weedlines", "Satellite sargassum lines past 30 fathoms, right on your chart"),
    ("ana", "New: the Analysis", "Temp bands, isotherms and green water, drawn like a hand-made chart"),
    ("shear", "New: current shear", "See where fast water meets slow and the bait gets pinned"),
    ("bottom", "New: bottom fish", "Snapper, grouper, tilefish, triggers and sea bass, scored for you"),
    ("wx", "7-day wind and seas", "NOAA wind and wave forecasts across your whole run, a week out"),
    ("fish", "Know where to start", "Every spot inside your run, scored for your species"),
]

def main():
    os.makedirs(OUT, exist_ok=True)
    for i, (raw, head, sub) in enumerate(POSTS, 1):
        im = Image.new("RGB", (1080, 1350), compose.BG_BOT)
        im.paste(compose.frame(1080, 1290, raw, head, sub, 64, 30, 70, 230, 34), (0, 0))
        d = ImageDraw.Draw(im)
        f = ImageFont.truetype(compose.FONT_B, 26)
        t = "breaklinefishing.com"
        d.text(((1080 - d.textlength(t, font=f)) / 2, 1290), t, font=f, fill=compose.ACCENT)
        im.save(os.path.join(OUT, f"{i:02d}-{raw}.jpg"), quality=90)
    print("done")



def cover():
    """Facebook cover 1640x624 on the Analysis chart (raw_cover_ana.png, 2x)."""
    from PIL import Image
    w, h = 1640, 624
    chart = Image.open(os.path.join(compose.HERE, "raw_cover_ana.png")).convert("RGB").resize((w, h), Image.LANCZOS)
    band = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(band).rectangle([0, 170, w, 455], fill=(7, 17, 27, 190))
    im = Image.alpha_composite(chart.convert("RGBA"), band)
    icon = Image.open(compose.ICON).convert("RGBA").resize((130, 130), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    fb, fs = ImageFont.truetype(compose.FONT_B, 92), ImageFont.truetype(compose.FONT_R, 36)
    tw = d.textlength("Breakline", font=fb); x = int((w - (130 + 30 + tw)) / 2)
    im.alpha_composite(icon, (x, 205))
    d.text((x + 160, 205), "Breakline", font=fb, fill=(255, 255, 255))
    t = "Temp breaks  ·  Weedlines  ·  Analysis  ·  7-day wind and seas"
    d.text(((w - d.textlength(t, font=fs)) / 2, 375), t, font=fs, fill=compose.ACCENT)
    im.convert("RGB").save(os.path.join(os.path.dirname(OUT), "facebook-cover-1640x624.jpg"), quality=90)


if __name__ == "__main__":
    main()
    if os.path.exists(os.path.join(compose.HERE, "raw_cover_ana.png")):
        cover()
