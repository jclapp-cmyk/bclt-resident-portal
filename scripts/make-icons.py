# Draws the HomeBase app icons in the same style as the BCLT Expenses icon:
# white tile, one bold glyph, a coloured band with "BCLT".
import sys
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
S = 2048                       # draw large, shrink for smooth edges
GREEN, BAND, WHITE = (30, 107, 86), (78, 140, 122), (255, 255, 255)

def font(size):
    for path, idx in (("/System/Library/Fonts/Helvetica.ttc", 1), ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 0)):
        try: return ImageFont.truetype(path, size, index=idx)
        except Exception: pass
    return ImageFont.load_default()

def art(scale=1.0):
    """The glyph and band on a white square. scale < 1 shrinks the glyph toward the centre (maskable safe zone)."""
    im = Image.new("RGB", (S, S), WHITE)
    d = ImageDraw.Draw(im)
    u = S / 512
    band_top = 372
    # band: a shallow dome across the bottom
    d.ellipse([-120 * u, 340 * u, 632 * u, 760 * u], fill=BAND)
    f = font(int(104 * u * (0.92 if scale < 1 else 1)))
    w = d.textlength("BCLT", font=f)
    d.text(((S - w) / 2, (392 if scale == 1 else 380) * u), "BCLT", font=f, fill=WHITE)
    # house, centred in the space above the band
    cx, cy = 256, 190
    k = scale
    P = lambda x, y: ((cx + (x - cx) * k) * u, (cy + (y - cy) * k) * u)
    R = lambda x0, y0, x1, y1, r, fill: d.rounded_rectangle([*P(x0, y0), *P(x1, y1)], radius=r * u * k, fill=fill)
    # roof: thick rounded chevron
    roof = [P(112, 196), P(256, 70), P(400, 196)]
    d.line(roof, fill=GREEN, width=int(40 * u * k), joint="curve")
    for p in (roof[0], roof[2]):
        r = 20 * u * k
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=GREEN)
    # chimney
    R(330, 84, 366, 150, 6, GREEN)
    # body
    R(150, 176, 362, 322, 18, GREEN)
    d.polygon([P(150, 200), P(256, 106), P(362, 200)], fill=GREEN)
    # door and window
    R(232, 236, 280, 322, 8, WHITE)
    d.rectangle([*P(232, 300), *P(280, 322)], fill=WHITE)
    return im

def rounded(im, radius_frac):
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, im.size[0] - 1, im.size[1] - 1], radius=int(im.size[0] * radius_frac), fill=255)
    rgba = im.convert("RGBA"); rgba.putalpha(mask); return rgba

full = art()
tile = rounded(full, 0.18)                                   # transparent corners, like the Expenses icon
tile.resize((512, 512), Image.LANCZOS).save(f"{out}/icon-512.png")
tile.resize((192, 192), Image.LANCZOS).save(f"{out}/icon-192.png")
art(0.78).resize((512, 512), Image.LANCZOS).save(f"{out}/icon-maskable-512.png")   # full bleed; Android crops it
full.resize((180, 180), Image.LANCZOS).save(f"{out}/apple-touch-icon.png")          # opaque; iOS rounds it itself
# tiny sizes: glyph only, no lettering
small = Image.new("RGB", (S, S), GREEN); d = ImageDraw.Draw(small); u = S / 512
d.line([(96 * u, 268 * u), (256 * u, 120 * u), (416 * u, 268 * u)], fill=WHITE, width=int(52 * u), joint="curve")
d.rounded_rectangle([150 * u, 250 * u, 362 * u, 410 * u], radius=16 * u, fill=WHITE)
d.polygon([(150 * u, 270 * u), (256 * u, 172 * u), (362 * u, 270 * u)], fill=WHITE)
d.rounded_rectangle([226 * u, 318 * u, 286 * u, 410 * u], radius=8 * u, fill=GREEN)
fav = rounded(small, 0.2)
fav.resize((32, 32), Image.LANCZOS).save(f"{out}/favicon-32x32.png")
fav.resize((16, 16), Image.LANCZOS).save(f"{out}/favicon-16x16.png")
fav.resize((48, 48), Image.LANCZOS).save(f"{out}/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
print("ok")
