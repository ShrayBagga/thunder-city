"""
What each pass's camera rig puts in its own panoramas — a car roof, a truck and its logo cap, the person walking with
the camera, a bicycle — found as the part of the frame that stays the same while the street moves past, grown up
from the bottom of the frame (rigs always hang below the camera). Masked rather than cropped away, so the views can
stay level and still see the road.

  python3 scripts/rocklin/rig_masks.py <pilot dir>

Writes <pilot dir>/rigmask/<sequence>.png (512×256 equirectangular, white = rig) and a contact sheet
<pilot dir>/rigmask/sheet.jpg (each pass's median frame with its mask in magenta). pano_to_colmap.py and recrop_hd.py
use these when present.
"""
import json, math, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

D = sys.argv[1]
meta = json.load(open(os.path.join(D, 'meta.json')))
OUT = os.path.join(D, 'rigmask'); os.makedirs(OUT, exist_ok=True)
SW, SH = 512, 256
lat = (0.5 - (np.arange(SH) + 0.5) / SH) * 180
LAT = np.repeat(lat[:, None], SW, 1)
seqs = {}
for pid, m in meta.items(): seqs.setdefault(m['sequence'], []).append(pid)
sheet = []
found = {}  # sequence → (creator, frames, rig mask, median frame)
for sq, ids in sorted(seqs.items(), key=lambda kv: -len(kv[1])):
    ids = sorted(ids, key=lambda i: meta[i]['captured_at'])[:60]
    st = np.stack([np.asarray(Image.open(os.path.join(D, 'pano', f'{i}.jpg')).convert('RGB').resize((SW, SH), Image.BILINEAR), np.float32) for i in ids])
    med = np.median(st, 0)
    if len(ids) >= 6:
        dev = np.abs(st - med).mean(-1)                     # how far each frame strays from the pass's median
        still = np.percentile(dev, 75, 0) < 14               # stays put in most frames
        still = ndimage.binary_opening(still, iterations=1) & (LAT < 5)
        # grow up from the bottom rows through still pixels
        seed = np.zeros_like(still); seed[-3:] = True
        lab, _ = ndimage.label(still | seed)
        rig = np.isin(lab, np.unique(lab[-3:]))
        rig = ndimage.binary_closing(rig, iterations=3)
        rig = ndimage.binary_fill_holes(rig)
    else:
        rig = LAT < -25                                       # too few frames to tell: the usual rig zone
    rig = ndimage.binary_dilation(rig, iterations=3) | (LAT < -62)   # a margin, and always the bottom cap
    found[sq] = (meta[ids[0]].get('creator'), len(ids), rig, med)

# A shiny car roof mirrors the street going by, so it never looks still: such a pass borrows its rig's mask from the
# same contributor's passes where it was found (same mount → same place in the frame). Rigs with nothing found (a
# person walking with the camera) get everything 40° below the horizon; tiny passes with neither are dropped.
GOOD = 0.20
drop = []
templates = {}
# only the contributor's long passes count: in a short one the street itself hardly changes, so it looks like rig too
# (a 6-frame pass once hid 90% of the road in a whole block)
longest = {}
for who, n, rig, med in found.values():
    if n >= 6 and rig.mean() >= GOOD: longest[who] = max(longest.get(who, 0), n)
for sq, (who, n, rig, med) in found.items():
    if n >= 6 and rig.mean() >= GOOD and n * 2 >= longest[who]: templates.setdefault(who, []).append(rig)
for sq, (who, n, rig, med) in found.items():
    tmpl = templates.get(who)
    # every pass of a rig gets all of that rig's found mask; a short pass gets only that
    if tmpl: rig = np.logical_or.reduce(tmpl + ([rig] if n * 2 >= longest[who] else []))
    elif n >= 6: rig = rig | (LAT < -40)
    else: drop.append(sq); continue
    found[sq] = (who, n, rig, med)
for sq, (who, n, rig, med) in found.items():
    if sq in drop: continue
    Image.fromarray((rig * 255).astype(np.uint8)).save(os.path.join(OUT, f'{sq}.png'))
    show = med.copy(); show[rig] = show[rig] * 0.4 + np.array([255, 0, 255]) * 0.6
    sheet.append((Image.fromarray(show.clip(0, 255).astype(np.uint8)).resize((384, 192)), f"{who} x{n} {rig.mean() * 100:.0f}%"))
    print(f"{sq}: {who}, {n} frames, rig = {rig.mean() * 100:.0f}% of the frame")
json.dump(drop, open(os.path.join(OUT, 'dropped.json'), 'w'))
print('dropped passes (too few frames to find their rig):', drop)
cols = 3; rows = math.ceil(len(sheet) / cols)
S = Image.new('RGB', (384 * cols, 208 * rows), (0, 0, 0))
from PIL import ImageDraw
d = ImageDraw.Draw(S)
for n, (im, label) in enumerate(sheet):
    x, y = (n % cols) * 384, (n // cols) * 208
    S.paste(im, (x, y + 16)); d.text((x + 4, y + 2), label, fill=(255, 255, 255))
S.save(os.path.join(OUT, 'sheet.jpg'), quality=85)
