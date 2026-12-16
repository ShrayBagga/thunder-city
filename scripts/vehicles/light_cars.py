"""
The same realistic cars for the light version (Chromebooks, little memory): from build_cars.py's prepared models, with
colour textures only (256 px) and few triangles, into public/city/v1/cars5/<kind>.glb (~14k) and <kind>_far.glb (~3k).

  ~/RocklinData/tools/geo/venv/bin/python scripts/vehicles/light_cars.py [kind ...]
"""
import io, json, pathlib, struct, subprocess, sys
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
CARS = pathlib.Path.home() / 'RocklinData' / 'cars'
OUT = ROOT / 'public' / 'city' / 'v1' / 'cars5'
KINDS = ['sedan', 'hatch', 'suv', 'sports', 'pickup', 'van', 'taxi', 'police', 'selva', 'goblin']
NEAR, FAR, PX = 14000, 3000, 256
MORE = {'selva': 2.6}  # half its triangles are a honeycomb grille: the bodywork needs a bigger share

def strip(src, dst):
    b = src.read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
    for m in j['materials']:
        for k in ('normalTexture', 'occlusionTexture'): m.pop(k, None)
        m.get('pbrMetallicRoughness', {}).pop('metallicRoughnessTexture', None)
        e = m.get('extensions', {})
        for k in [k for k in e if k not in ('KHR_texture_transform', 'KHR_materials_emissive_strength')]:  # no see-through glass pass, no clear coat
            if k == 'KHR_materials_transmission': m['alphaMode'] = 'BLEND'; m.setdefault('pbrMetallicRoughness', {}).setdefault('baseColorFactor', [0.1, 0.1, 0.1, 0.5])
            del e[k]
    out, at = bytearray(), []  # rewrite the buffer with smaller pictures
    pics = {i['bufferView']: i for i in j.get('images', [])}
    for k, v in enumerate(j['bufferViews']):
        d = body[v.get('byteOffset', 0):][:v['byteLength']]
        if k in pics:
            im = Image.open(io.BytesIO(d)); s = min(1, PX / max(im.size)); f = io.BytesIO()
            im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
            im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB'); im.save(f, 'PNG'); d = f.getvalue(); pics[k]['mimeType'] = 'image/png'
        while len(out) % 4: out.append(0)
        v['byteOffset'] = len(out); v['byteLength'] = len(d); out += d
    for t in j.get('textures', []):  # PNG now
        w = t.get('extensions', {}).pop('EXT_texture_webp', None)
        if w: t['source'] = w['source']
        if not t.get('extensions', True): del t['extensions']
    for k in ('extensionsUsed', 'extensionsRequired'):
        if k in j: j[k] = [x for x in j[k] if x in ('KHR_texture_transform', 'KHR_materials_emissive_strength')] or j.pop(k) and None
        if k in j and not j[k]: del j[k]
    while len(out) % 4: out.append(0)
    j['buffers'][0]['byteLength'] = len(out)
    t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
    dst.write_bytes(b'glTF' + struct.pack('<III', 2, 28 + len(t) + len(out), len(t)) + b'JSON' + t + struct.pack('<I', len(out)) + b'BIN\0' + out)
    return sum(j['accessors'][p['indices']]['count'] // 3 for m in j['meshes'] for p in m['primitives'] if 'indices' in p)

def webp(f):  # gltfpack copies pictures as they are: squeeze them afterwards
    b = f.read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
    pics = {i['bufferView']: i for i in j.get('images', [])}
    if not pics: return
    out = bytearray()
    for k, v in enumerate(j['bufferViews']):
        h = v.get('extensions', {}).get('EXT_meshopt_compression') or v  # the compressed copy, where there is one
        if h.get('buffer', 0) != 0: continue
        d = body[h.get('byteOffset', 0):][:h['byteLength']]
        if k in pics: g = io.BytesIO(); Image.open(io.BytesIO(d)).save(g, 'WEBP', quality=80, method=6); d = g.getvalue(); pics[k]['mimeType'] = 'image/webp'
        while len(out) % 4: out.append(0)
        h['byteOffset'] = len(out); h['byteLength'] = len(d); out += d
    while len(out) % 4: out.append(0)
    j['buffers'][0]['byteLength'] = len(out)
    t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
    f.write_bytes(b'glTF' + struct.pack('<III', 2, 28 + len(t) + len(out), len(t)) + b'JSON' + t + struct.pack('<I', len(out)) + b'BIN\0' + out)

OUT.mkdir(parents=True, exist_ok=True)
for kind in sys.argv[1:] or KINDS:
    d = CARS / kind / 'out'; slim = d / f'{kind}_slim.glb'
    tris = strip(d / f'{kind}.glb', slim)
    for name, target in ((f'{kind}.glb', NEAR * MORE.get(kind, 1)), (f'{kind}_far.glb', FAR * MORE.get(kind, 1))):
        subprocess.run(['npx', '-y', 'gltfpack@0.25.0', '-i', str(slim), '-o', str(OUT / name), '-cc', '-km', '-si', f'{min(1, target / tris):.4f}', '-sa'], check=True, capture_output=True)
        webp(OUT / name)
    print(kind, tris, [(OUT / n).stat().st_size // 1000 for n in (f'{kind}.glb', f'{kind}_far.glb')], flush=True)
