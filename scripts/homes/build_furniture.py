"""Furniture for the houses: public/city/v1/homes/<model>.glb, one small file each.

~/RocklinData/tools/geo/venv/bin/python -I scripts/homes/build_furniture.py

Source: Poly Haven models (CC0: free for any use, no credit needed), the 1k glTF of each, downloaded into
~/RocklinData/models/polyhaven/<model>/. gltfpack compresses the meshes; the pictures become WebP (1024 at most).
A new look needs a new file name (the game caches them for a year).
"""
import io, json, pathlib, struct, subprocess, sys
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
SRC = pathlib.Path.home() / 'RocklinData/models/polyhaven'
OUT = ROOT / 'public/city/v1/homes'; OUT.mkdir(parents=True, exist_ok=True)
MODELS = ('mid_century_lounge_chair modern_coffee_table_01 modern_wooden_cabinet throw_pillows_01 potted_plant_02 potted_plant_04 '
          'hanging_picture_frame_01 hanging_picture_frame_02 dining_chair_02 metal_office_desk modern_arm_chair_01 side_table_01 '
          'ceiling_fan wall_clock steel_frame_shelves_01 cardboard_box_01 metal_tool_chest').split()

def webp(f, most=1024):
    b = f.read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
    pics = {i['bufferView']: i for i in j.get('images', [])}
    out = bytearray()
    for k, v in enumerate(j['bufferViews']):
        h = v.get('extensions', {}).get('EXT_meshopt_compression') or v
        if h.get('buffer', 0) != 0: continue
        d = body[h.get('byteOffset', 0):][:h['byteLength']]
        if k in pics:
            im = Image.open(io.BytesIO(d)); s = min(1, most / max(im.size))
            if s < 1: im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
            g = io.BytesIO(); im.save(g, 'WEBP', quality=84, method=6); d = g.getvalue(); pics[k]['mimeType'] = 'image/webp'
        while len(out) % 4: out.append(0)
        h['byteOffset'] = len(out); h['byteLength'] = len(d); out += d
    while len(out) % 4: out.append(0)
    j['buffers'][0]['byteLength'] = len(out)
    t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
    f.write_bytes(b'glTF' + struct.pack('<III', 2, 28 + len(t) + len(out), len(t)) + b'JSON' + t + struct.pack('<I', len(out)) + b'BIN\0' + out)

tot = 0
for m in (sys.argv[1:] or MODELS):
    src = next((SRC / m).glob('*.gltf'))
    dst = OUT / f'{m}.glb'
    r = subprocess.run(['npx', '-y', 'gltfpack@0.25.0', '-i', str(src), '-o', str(dst), '-cc', '-kn', '-km'], capture_output=True, text=True)
    if r.returncode: sys.exit(m + ': ' + r.stderr[-2000:])
    webp(dst)
    tot += dst.stat().st_size
    print(f'{m}: {dst.stat().st_size / 1e6:.2f} MB')
print(f'all: {tot / 1e6:.1f} MB')
