"""
An older kind of car material (specular / glossiness: the paint's colour sits in the shine, not the base colour) into
the kind Blender and the game read (metal / roughness). Faces whose shine is the paint's colour become a `paint`
material of their own, so the game can tint them.

  ~/RocklinData/tools/geo/venv/bin/python -I scripts/vehicles/spec_gloss.py <in.glb> <out.glb> [--paint r,g,b] [--solid MATNAME]

`--paint`: the paint's colour in the shine texture (0–255). `--solid`: glass with nothing modelled behind it, made
opaque (near-black and glossy, like dark tinted windows). `--cover MATNAME:x0,y0,x1,y1=rrggbb;…`: paint over parts of its
picture (fractions of it): badges, or `=plate` for the generic plate, upside down as these models have theirs.
"""
import argparse, io, json, pathlib, struct
import numpy as np
from PIL import Image

p = argparse.ArgumentParser(); p.add_argument('src'); p.add_argument('out'); p.add_argument('--paint', default=''); p.add_argument('--solid', default=''); p.add_argument('--cover', default='')
o = p.parse_args()
b = pathlib.Path(o.src).read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)
views = [body[v.get('byteOffset', 0):][:v['byteLength']] for v in j['bufferViews']]
def picture(ti): return Image.open(io.BytesIO(views[j['images'][j['textures'][ti]['source']]['bufferView']]))
def add_view(d, **k): views.append(d); j['bufferViews'].append({'buffer': 0, 'byteLength': len(d), **k}); return len(views) - 1
def add_tex(a):
    f = io.BytesIO(); Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f, 'PNG')
    j['images'].append({'bufferView': add_view(f.getvalue()), 'mimeType': 'image/png'}); j['textures'].append({'sampler': 0, 'source': len(j['images']) - 1}); return len(j['textures']) - 1
def accessor(i):
    a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = {5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a['componentType']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    st = v.get('byteStride', 0) or k * t().itemsize; d = views[a['bufferView']][a.get('byteOffset', 0):]
    return np.stack([np.frombuffer(d, t, k, r * st) for r in range(a['count'])]) if st != k * t().itemsize else np.frombuffer(d, t, a['count'] * k).reshape(-1, k)
shine = {}
for mi, m in enumerate(j['materials']):
    s = m.get('extensions', {}).pop('KHR_materials_pbrSpecularGlossiness', None)
    if not s: continue
    if not m['extensions']: del m['extensions']
    dt, st = s.get('diffuseTexture'), s.get('specularGlossinessTexture')
    size = next((picture(t['index']).size for t in (dt, st) if t), (4, 4))
    D = np.asarray(picture(dt['index']).convert('RGBA').resize(size), np.float32) / 255 if dt else np.ones((size[1], size[0], 4), np.float32)
    S = np.asarray(picture(st['index']).convert('RGBA').resize(size), np.float32) / 255 if st else np.ones((size[1], size[0], 4), np.float32)
    shine[mi] = S[..., :3] * 255
    d = lin(D[..., :3]) * np.array(s.get('diffuseFactor', [1] * 4)[:3]); sp = lin(S[..., :3]) * np.array(s.get('specularFactor', [1] * 3)); g = S[..., 3] * s.get('glossinessFactor', 1)
    e = 0.04; lum = lambda c: np.sqrt(c @ np.array([0.299, 0.587, 0.114])); one = 1 - sp.max(-1); db, sb = lum(d), lum(sp)
    q = db * one / (1 - e) + sb - 2 * e; metal = np.where(sb < e, 0, np.clip((-q + np.sqrt(np.maximum(q * q - 4 * e * (e - sb), 0))) / (2 * e), 0, 1))
    k = metal[..., None]; base = np.clip(d * (one[..., None] / (1 - e) / np.maximum(1 - k, 1e-4)) * (1 - k * k) + (sp - e * (1 - k)) / np.maximum(k, 1e-4) * k * k, 0, 1)
    plain = float(np.ptp(base)) + float(np.ptp(metal)) + float(np.ptp(g)) < 0.02
    alpha = s.get('diffuseFactor', [1] * 4)[3]
    if m['name'] == o.solid: m.pop('alphaMode', None); alpha = 1
    r = m['pbrMetallicRoughness'] = {'baseColorFactor': [*([float(x) for x in base[0, 0]] if plain else [1, 1, 1]), alpha], 'metallicFactor': float(metal[0, 0]) if plain else 1, 'roughnessFactor': float(1 - g[0, 0]) if plain else 1}
    if not plain:
        pic = srgb(base); on, _, boxes = o.cover.partition(':')
        for box in boxes.split(';') if on == m['name'] else []:
            where, _, what = box.partition('='); x0, y0, x1, y1 = (round(float(q) * size[i % 2]) for i, q in enumerate(where.split(',')))
            if what == 'plate': pic[y0:y1, x0:x1] = np.asarray(Image.open(pathlib.Path(__file__).with_name('plate.png')).convert('RGB').resize((x1 - x0, y1 - y0), Image.LANCZOS).transpose(Image.FLIP_TOP_BOTTOM), np.float32) / 255
            else: pic[y0:y1, x0:x1] = [int(what[i:i + 2], 16) / 255 for i in (0, 2, 4)]
            metal[y0:y1, x0:x1] = 0; g[y0:y1, x0:x1] = 0.5
        r['baseColorTexture'] = {'index': add_tex(pic)}; r['metallicRoughnessTexture'] = {'index': add_tex(np.dstack([np.ones_like(g), 1 - g, metal]))}
if o.paint:
    want = np.array([float(x) for x in o.paint.split(',')]); j['materials'].append({'name': 'paint', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0.45, 'roughnessFactor': 0.3}}); paint = len(j['materials']) - 1; moved = 0
    for me in j['meshes']:
        for pr in list(me['primitives']):
            S = shine.get(pr.get('material'))
            if S is None or 'TEXCOORD_0' not in pr['attributes']: continue
            ix = accessor(pr['indices']).reshape(-1, 3).astype(np.uint32); uv = accessor(pr['attributes']['TEXCOORD_0'])[ix].mean(1) % 1
            hit = np.abs(S[(uv[:, 1] * S.shape[0]).astype(int) % S.shape[0], (uv[:, 0] * S.shape[1]).astype(int) % S.shape[1]] - want).max(-1) < 40
            if not hit.any(): continue
            for faces, mat, new in ((ix[~hit], pr['material'], False), (ix[hit], paint, True)):
                if not len(faces): continue
                j['accessors'].append({'bufferView': add_view(faces.astype('<u4').tobytes(), target=34963), 'componentType': 5125, 'count': faces.size, 'type': 'SCALAR'})
                if new and (~hit).any(): me['primitives'].append({**pr, 'indices': len(j['accessors']) - 1, 'material': mat})
                else: pr.update(indices=len(j['accessors']) - 1, material=mat)
            moved += int(hit.sum())
            if (~hit).any(): j['materials'][paint].setdefault('occlusionTexture', j['materials'][pr['material']].get('occlusionTexture', {'index': 0}))
    print(f'{moved:,} paint faces')
for k in ('extensionsUsed', 'extensionsRequired'):
    if k in j: j[k] = [x for x in j[k] if 'SpecularGlossiness' not in x]
    if k in j and not j[k]: del j[k]
out = bytearray()
for v, d in zip(j['bufferViews'], views):
    while len(out) % 4: out.append(0)
    v['byteOffset'] = len(out); v['byteLength'] = len(d); out += d
while len(out) % 4: out.append(0)
j['buffers'] = [{'byteLength': len(out)}]; t = json.dumps(j).encode(); t += b' ' * (-len(t) % 4)
pathlib.Path(o.out).write_bytes(b'glTF' + struct.pack('<III', 2, 28 + len(t) + len(out), len(t)) + b'JSON' + t + struct.pack('<I', len(out)) + b'BIN\0' + out)
