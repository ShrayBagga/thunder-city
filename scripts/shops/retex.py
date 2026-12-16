"""Our own pictures for the store model's branded ones: made-up packs, ads and the shop's sign.

python -I scripts/shops/retex.py <source textures dir> <out dir>
Writes a replacement for each branded picture under the same file name. The model's pictures are stored mirrored
(the model flips them back), so everything with writing is drawn, then mirrored.
"""
import random, sys, pathlib
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
FONTS = pathlib.Path('/System/Library/Fonts/Supplemental')
def font(size, name='Arial Black.ttf'): return ImageFont.truetype(str(FONTS / name), size)
files = sorted(p for p in src.iterdir() if p.suffix.lower() in ('.png', '.jpg', '.jpeg'))
by_i = dict(enumerate(files))
rnd = random.Random(7)

def save(i, im):
    p = by_i[i]
    im = im.convert('RGBA' if p.suffix.lower() == '.png' else 'RGB')
    im.save(out / p.name, quality=92)

def smear(im, k):  # keep the colours, lose the writing
    w, h = im.size
    return im.resize((max(1, w // k), max(1, h // k)), Image.BILINEAR).resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(max(1, k / 4)))

def fit(d, text, box, f0, name='Arial Black.ttf'):
    x0, y0, x1, y1 = box; s = f0
    while s > 6:
        f = font(s, name); l, t, r, b = d.textbbox((0, 0), text, font=f)
        if r - l <= x1 - x0 and b - t <= y1 - y0: return f, (x0 + (x1 - x0 - (r - l)) / 2 - l, y0 + (y1 - y0 - (b - t)) / 2 - t)
        s -= 2
    return font(6, name), (x0, y0)

def label(d, text, box, fill, f0, name='Arial Black.ttf', stroke=None):
    f, xy = fit(d, text, box, f0, name)
    d.text(xy, text, font=f, fill=fill, stroke_width=2 if stroke else 0, stroke_fill=stroke)

# Packs on the shelves (3-30): the pack's own colours, smeared, with a made-up name on a band.
WORDS = ['COCOA 85%', 'NOUGAT', 'WAFER', 'CARAMEL', 'CRISPY', 'TOFFEE', 'NUTTY', 'DARK', 'MILK', 'TRUFFLE', 'HAZEL', 'MINT',
         'CHOCO', 'CRUNCH', 'BISCUIT', 'COCONUT', 'PRALINE', 'FUDGE', 'COOKIE', 'SWIRL', 'MALT', 'BITES', 'CREAMY', 'DUO',
         'PEANUT', 'ORANGE', 'ALMOND', 'TWIST']
for n, i in enumerate(range(3, 31)):
    im = Image.open(by_i[i]).convert('RGB'); w, h = im.size
    base = ImageOps.mirror(smear(im, 14))
    d = ImageDraw.Draw(base)
    small = im.resize((1, 1), Image.BOX).getpixel((0, 0)); dark = sum(small) < 330
    band = (255, 255, 255) if dark else (30, 22, 18)
    y = int(h * (0.38 + 0.2 * rnd.random()))
    d.rounded_rectangle((w * 0.08, y, w * 0.92, y + h * 0.2), radius=int(h * 0.05), fill=band)
    label(d, WORDS[n], (w * 0.12, y + h * 0.02, w * 0.88, y + h * 0.18), (40, 26, 20) if dark else (255, 240, 220), int(h * 0.16))
    label(d, 'THUNDER TREATS', (w * 0.15, h * 0.08, w * 0.85, h * 0.18), band, int(h * 0.08), 'Arial Bold.ttf')
    save(i, ImageOps.mirror(base))

def bolt(d, cx, cy, s, fill):
    pts = [(0.1, -1), (-0.45, 0.1), (-0.02, 0.1), (-0.22, 1), (0.45, -0.18), (0.04, -0.18), (0.28, -1)]
    d.polygon([(cx + x * s, cy + y * s) for x, y in pts], fill=fill)

def gradient(w, h, top, bottom):
    g = Image.new('RGB', (w, h)); d = ImageDraw.Draw(g)
    for y in range(h):
        k = y / max(1, h - 1); d.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * k) for a, b in zip(top, bottom)))
    return g

def bubbles(im, n, col):
    d = ImageDraw.Draw(im, 'RGBA'); w, h = im.size
    for _ in range(n):
        r = rnd.uniform(0.006, 0.03) * w; x, y = rnd.uniform(0, w), rnd.uniform(0, h)
        d.ellipse((x - r, y - r, x + r, y + r), outline=col + (150,), width=max(1, int(r / 5)))

# 32: the shop's own sign.
w, h = Image.open(by_i[32]).size
im = Image.new('RGB', (w, h), 'white'); d = ImageDraw.Draw(im)
d.rectangle((w * 0.02, h * 0.2, w * 0.98, h * 0.62), fill=(200, 24, 32))
label(d, 'THUNDER MART', (w * 0.2, h * 0.24, w * 0.96, h * 0.58), 'white', int(h * 0.3))
bolt(d, w * 0.11, h * 0.41, h * 0.17, (255, 205, 40))
label(d, 'convenience store · open late', (w * 0.05, h * 0.68, w * 0.95, h * 0.88), (40, 40, 40), int(h * 0.12), 'Arial Bold.ttf')
save(32, ImageOps.mirror(im))

# 44: the big cola ad.
w, h = Image.open(by_i[44]).size
im = gradient(w, h, (12, 40, 120), (30, 110, 210)); bubbles(im, 140, (200, 230, 255)); d = ImageDraw.Draw(im)
d.ellipse((w * 0.18, h * 0.2, w * 0.82, h * 0.8), fill=(235, 240, 248)); d.pieslice((w * 0.18, h * 0.2, w * 0.82, h * 0.8), 200, 340, fill=(205, 30, 45))
bolt(d, w * 0.5, h * 0.5, h * 0.24, (20, 60, 160))
label(d, 'BOLT COLA', (w * 0.05, h * 0.03, w * 0.95, h * 0.18), 'white', int(h * 0.14))
label(d, 'ice cold · every day', (w * 0.1, h * 0.84, w * 0.9, h * 0.96), (255, 230, 120), int(h * 0.07), 'Arial Bold.ttf')
save(44, ImageOps.mirror(im))

# 73: the drinks machine's front (the model shows it turned on its side: no writing, just the bolt).
w, h = Image.open(by_i[73]).size
im = gradient(w, h, (12, 40, 120), (30, 110, 210)); d = ImageDraw.Draw(im)
bolt(d, w * 0.5, h * 0.5, h * 0.4, (255, 215, 60))
save(73, im)

# The shop's name over the fridges (a new board: the model's own lettering is removed in prep_store.py).
im = Image.new('RGB', (1280, 256), (196, 22, 30)); d = ImageDraw.Draw(im)
bolt(d, 120, 128, 100, (255, 210, 40))
label(d, 'THUNDER MART', (230, 30, 1240, 175), 'white', 150)
label(d, 'convenience store · open late', (420, 180, 1060, 240), (255, 225, 200), 46, 'Arial Bold.ttf')
im.save(out / 'thunder_mart_sign.png')

# 60, 61: the red can ads.
for i in (60, 61):
    w, h = Image.open(by_i[i]).size
    im = gradient(w, h, (90, 5, 10), (190, 20, 30)); bubbles(im, 120, (255, 220, 220)); d = ImageDraw.Draw(im)
    label(d, 'SPARK', (w * 0.12, h * 0.3, w * 0.88, h * 0.6), 'white', int(h * 0.3), stroke=(120, 0, 0))
    label(d, 'cherry cola', (w * 0.25, h * 0.62, w * 0.75, h * 0.72), (255, 230, 230), int(h * 0.08), 'Arial Bold.ttf')
    save(i, ImageOps.mirror(im))

# 62: juice ad.
w, h = Image.open(by_i[62]).size
im = gradient(w, h, (255, 210, 60), (250, 140, 20)); d = ImageDraw.Draw(im)
for k in range(5):
    r = w * rnd.uniform(0.1, 0.18); x, y = w * rnd.uniform(0.2, 0.8), h * rnd.uniform(0.45, 0.85)
    d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 150, 10), outline=(255, 235, 160), width=4)
label(d, 'FRESH', (w * 0.1, h * 0.06, w * 0.9, h * 0.2), (30, 120, 40), int(h * 0.13))
label(d, '100% JUICE', (w * 0.1, h * 0.22, w * 0.9, h * 0.32), 'white', int(h * 0.08), stroke=(30, 120, 40))
save(62, ImageOps.mirror(im))

# 63: orange soda ad.
w, h = Image.open(by_i[63]).size
im = gradient(w, h, (255, 150, 20), (230, 80, 0)); bubbles(im, 160, (255, 240, 200)); d = ImageDraw.Draw(im)
label(d, 'ORANGE', (w * 0.12, h * 0.25, w * 0.88, h * 0.42), 'white', int(h * 0.16), stroke=(160, 50, 0))
label(d, 'FIZZ', (w * 0.2, h * 0.44, w * 0.8, h * 0.64), (255, 240, 120), int(h * 0.2), stroke=(160, 50, 0))
save(63, ImageOps.mirror(im))

# Small logos and photos with names on them: smeared.
for i, k in ((53, 6), (74, 6), (64, 10), (65, 6), (66, 6), (69, 6), (70, 5), (56, 14), (37, 4), (55, 3), (57, 3)):
    im = Image.open(by_i[i]); mode = im.mode
    save(i, smear(im.convert('RGBA' if mode in ('RGBA', 'LA', 'P') else 'RGB'), k))
print(len(list(out.iterdir())), 'pictures in', out)
