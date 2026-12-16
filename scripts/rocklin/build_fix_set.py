"""
Training set for the Difix3D-style retrain: the real photo views of <base> (minus every Nth, held back to score
checkpoints against photos the scene never saw) plus the NVIDIA-cleaned eye-level views from novel_views.py.

  python3 scripts/rocklin/build_fix_set.py <pilot dir> <base set, e.g. hd> <out set, e.g. hd_fix> [holdout every=20]

Writes <out>/images (links), <out>/sparse/0/{cameras,images,points3D}.txt and <out>/eval_poses.json (the held-back
views, in splat_render.html's format at 1024×768).
"""
import json, os, sys

D, BASE, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
EVERY = int(sys.argv[4]) if len(sys.argv) > 4 else 20
B, O = f'{D}/{BASE}', f'{D}/{OUT}'
os.makedirs(f'{O}/images', exist_ok=True); os.makedirs(f'{O}/sparse/0', exist_ok=True)

cam = open(f'{B}/sparse/0/cameras.txt').read().split('\n')[0].split()   # 1 PINHOLE W H fx fy cx cy
W, H, F = int(cam[2]), int(cam[3]), float(cam[4])
poses = json.load(open(f'{B}/novel/poses.json'))
nw, nh, nf = poses[0]['w'], poses[0]['h'], poses[0]['f']
# (cleaned views may be smaller than the renders, e.g. 768×576: same lens angle, and the trainer works from the
# angle — it scales photos with --max-resolution too — so the render camera is the right one to record)
open(f'{O}/sparse/0/cameras.txt', 'w').write(f'1 PINHOLE {W} {H} {F} {F} {W / 2} {H / 2}\n2 PINHOLE {nw} {nh} {nf} {nf} {nw / 2} {nh / 2}\n')

lines = [l.rstrip('\n') for l in open(f'{B}/sparse/0/images.txt') if not l.startswith('#')]
entries = [(h, p) for h, p in zip(lines[0::2], lines[1::2]) if len(h.split()) >= 10]
entries.sort(key=lambda e: e[0].split()[9])
keep, held, held_ids = [], [], set()
for n, (h, p) in enumerate(entries):
    a = h.split()
    if n % EVERY == EVERY // 2 and int(a[9][:-4].rsplit('_', 1)[1]) < 8:   # hold back level views only, spread out
        held.append(a); held_ids.add(a[0])
    else: keep.append((h, p))

def link(src, dst):
    if not os.path.lexists(dst): os.symlink(os.path.relpath(src, os.path.dirname(dst)), dst)

out = []
for h, p in keep:
    link(f'{B}/images/{h.split()[9]}', f'{O}/images/{h.split()[9]}')
    out.append(h + '\n' + p + '\n')
next_id = max(int(h.split()[0]) for h, _ in entries) + 1
cleaned = 0
for v in poses:
    src = f'{B}/novel/clean/{v["name"]}'
    if not os.path.exists(src): continue
    link(src, f'{O}/images/{v["name"]}')
    q, t = v['qvec'], v['tvec']
    out.append(f'{next_id} {q[0]:.9f} {q[1]:.9f} {q[2]:.9f} {q[3]:.9f} {t[0]:.9f} {t[1]:.9f} {t[2]:.9f} 2 {v["name"]}\n\n')
    next_id += 1; cleaned += 1
open(f'{O}/sparse/0/images.txt', 'w').writelines(out)

with open(f'{O}/sparse/0/points3D.txt', 'w') as fh:  # same start points, minus observations from held-back views
    for l in open(f'{B}/sparse/0/points3D.txt'):
        if l.startswith('#'): continue
        a = l.split(); tr = [(a[i], a[i + 1]) for i in range(8, len(a), 2) if a[i] not in held_ids]
        fh.write(' '.join(a[:8] + [x for pr in tr for x in pr]) + '\n')

s = 1024 / W
json.dump([dict(name=f'eval_{a[9][:-4]}.png', photo=os.path.abspath(f'{B}/images/{a[9]}'), qvec=list(map(float, a[1:5])), tvec=list(map(float, a[5:8])),
                w=1024, h=round(H * s), f=F * s) for a in held], open(f'{O}/eval_poses.json', 'w'))
print(f'{len(keep)} real views + {cleaned} cleaned eye-level views; {len(held)} real views held back for scoring')
