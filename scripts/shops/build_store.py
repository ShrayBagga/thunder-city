"""The shop interior for robberies: public/city/v1/shops/<name>.glb and <name>.json (where you can walk).

~/RocklinData/tools/geo/venv/bin/python -I scripts/shops/build_store.py [name]

Source: "Convenience store 2" by Pasha (Sketchfab, CC-BY-4.0), unpacked in ~/RocklinData/shops/convenience2/source.
Steps: retex.py (our own pictures for the branded ones) → prep_store.py in Blender (crop, thin, game units) →
gltfpack (compressed) → pictures as WebP → the walking map from the flattened knee-to-head triangles.
Needs Blender on the PATH and npx (gltfpack comes from npm). A new look needs a new file name (cached for a year).
"""
import io, json, pathlib, struct, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw

NAME = sys.argv[1] if len(sys.argv) > 1 else 'store1'
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = pathlib.Path.home() / 'RocklinData/shops/convenience2'
WORK = SRC / 'out'; WORK.mkdir(exist_ok=True)
OUT = ROOT / 'public/city/v1/shops'; OUT.mkdir(parents=True, exist_ok=True)
CELL = 2.0                                   # walking map: 20 cm squares
U0, U1, V0, V1 = -124.0, 4.0, -60.0, 76.0    # its edges (game units, door at 0,0)

subprocess.run([sys.executable, '-I', str(HERE / 'retex.py'), str(SRC / 'source/textures'), str(SRC / 'retex')], check=True)
raw, tris = WORK / f'{NAME}_raw.glb', WORK / f'{NAME}_tris.bin'
r = subprocess.run(['blender', '-b', '--python', str(HERE / 'prep_store.py'), '--', str(SRC / 'source/scene.gltf'), str(SRC / 'retex'), str(raw), str(tris)],
                   capture_output=True, text=True)
print('\n'.join(l for l in r.stdout.splitlines() if l.split(' ')[0] in ('SWAPPED', 'KEPT', 'SLAB')))
if r.returncode or not raw.exists(): sys.exit(r.stdout[-3000:] + r.stderr[-3000:])

dst = OUT / f'{NAME}.glb'
subprocess.run(['npx', '-y', 'gltfpack@0.25.0', '-i', str(raw), '-o', str(dst), '-cc', '-km'], check=True, capture_output=True)

def webp(f):  # gltfpack copies pictures as they are: squeeze them afterwards (as scripts/vehicles/light_cars.py)
    b = f.read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
    pics = {i['bufferView']: i for i in j.get('images', [])}
    out = bytearray()
    for k, v in enumerate(j['bufferViews']):
        h = v.get('extensions', {}).get('EXT_meshopt_compression') or v
        if h.get('buffer', 0) != 0: continue
        d = body[h.get('byteOffset', 0):][:h['byteLength']]
        if k in pics:
            im = Image.open(io.BytesIO(d)); s = min(1, 1024 / max(im.size))
            if s < 1: im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
            g = io.BytesIO(); im.save(g, 'WEBP', quality=82, method=6); d = g.getvalue(); pics[k]['mimeType'] = 'image/webp'
        while len(out) % 4: out.append(0)
        h['byteOffset'] = len(out); h['byteLength'] = len(d); out += d
    while len(out) % 4: out.append(0)
    j['buffers'][0]['byteLength'] = len(out)
    t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
    f.write_bytes(b'glTF' + struct.pack('<III', 2, 28 + len(t) + len(out), len(t)) + b'JSON' + t + struct.pack('<I', len(out)) + b'BIN\0' + out)
webp(dst)

# Walking map: a square is blocked when anything between knee and head height covers it.
t = np.fromfile(tris, np.float32).reshape(-1, 3, 2)
W, H = int((U1 - U0) / CELL), int((V1 - V0) / CELL)
im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im)
for tri in t:
    d.polygon([((x - U0) / CELL, (y - V0) / CELL) for x, y in tri], fill=255, outline=255)
g = np.array(im) > 0
rows = [''.join('1' if c else '0' for c in row) for row in g]
(OUT / f'{NAME}.json').write_text(json.dumps({'cell': CELL, 'x0': U0, 'y0': V0, 'w': W, 'h': H, 'rows': rows}, separators=(',', ':')))
im.resize((W * 6, H * 6), Image.NEAREST).save(WORK / f'{NAME}_walk.png')
print(dst, dst.stat().st_size // 1000, 'kB;', f'walking map {W}x{H}, {g.mean():.0%} blocked →', WORK / f'{NAME}_walk.png')
