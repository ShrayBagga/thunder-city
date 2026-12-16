"""
The Cessna 172 (fetch_sketchfab.py plane) made ready for the game: nose +X, wheels on the ground, 10 units per metre, the
moving parts on their own hinges, the cockpit thinned out.
  blender -b --python scripts/vehicles/prep_plane.py   → public/city/v1/plane/cessna.glb
"""
import bpy, math, os, pathlib, subprocess
from mathutils import Matrix, Vector

SRC = os.path.expanduser('~/RocklinData/cars/plane/source/model.glb')
ROOT = pathlib.Path(__file__).resolve().parents[2]
TMP = os.path.expanduser('~/RocklinData/cars/plane/plane.glb')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
E = 'Cessna_Exterior_Body_MAT_0'
num = lambda o: int(o.name.split(E + '.')[1][:3]) if E + '.' in o.name else -1
PARTS = {'prop': [1, 24], 'rudder': [8, 9], 'elevR': [12], 'elevL': [13], 'ailL': [14], 'ailR': [15]}
INSIDE = {'Cessna_Interior_Interior_Body': 0.12, 'Cessna_Interior_Seats': 0.1, 'Cessna_Interior_Steering': 0.4}
groups = {'body': [], **{k: [] for k in PARTS}}
for o in objs:
    part = next((k for k, v in PARTS.items() if num(o) in v), None)
    if part: groups[part].append(o)
    elif 'Exterior' in o.name: groups['body'].append(o)
    else:
        k = next((v for n, v in INSIDE.items() if o.name.startswith(n)), None)
        if k is None: bpy.data.objects.remove(o); continue
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = k; groups['body'].append(o)
turn = Matrix.Rotation(math.radians(90), 4, 'Z')
lift = Matrix.Translation((0, 0, 0.005))
made = []
for name, list_ in groups.items():
    bpy.ops.object.select_all(action='DESELECT')
    for o in list_:
        w = o.matrix_world.copy(); o.parent = None; o.matrix_world = Matrix.Scale(10, 4) @ lift @ turn @ w; o.select_set(True)
    bpy.context.view_layer.objects.active = list_[0]
    bpy.ops.object.convert(target='MESH')
    if len(list_) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name; o.data.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    c = [Vector(v) for v in o.bound_box]; lo = Vector(min(v[i] for v in c) for i in range(3)); hi = Vector(max(v[i] for v in c) for i in range(3))
    # hinges: the propeller about its middle, the surfaces about their front edge
    at = (lo + hi) / 2 if name == 'prop' else Vector((hi.x, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2))
    if name != 'body':
        bpy.context.scene.cursor.location = at; bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    made.append(o); print('PART', name, len(o.data.polygons), [round(x, 1) for x in lo], [round(x, 1) for x in hi])
# The model comes unpainted. Paint it: every texel of the body finds out where on the plane it is, and gets its colour from that.
import numpy as np
mat = next(m for m in bpy.data.materials if m.name.startswith('Body_MAT'))
img = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and any(l.to_socket.name == 'Base Color' for l in n.outputs['Color'].links))
W, H = img.size; px = np.array(img.pixels[:], np.float32).reshape(H, W, 4); tint = np.ones((H, W, 3), np.float32)
RED, NAVY = np.array([0.62, 0.035, 0.045]), np.array([0.03, 0.06, 0.17])
def livery(x, y, z, part):
    ay = np.abs(y); c = np.ones(x.shape + (3,), np.float32)
    mid = 11.0 + 2.6 * (np.maximum(0, -x) / 55) ** 1.5  # the band climbs towards the tail
    side = (ay < 9) & (x > -60) & (z < 17)
    c[side & (np.abs(z - mid) < 1.5)] = RED
    c[side & (np.abs(z - mid + 2.35) < 0.35)] = NAVY
    c[(x > 21.5) & (ay < 9) & (z > 9)] = RED                       # the nose
    fin = (x < -42) & (ay < 1.6) & (z > 17.2)
    c[fin & (z > 19.2 + (x + 55) * 0.05)] = RED
    c[fin & (np.abs(z - 18.5 - (x + 55) * 0.05) < 0.3)] = NAVY
    c[(ay > 56.5)] = RED; c[(np.abs(ay - 55.4) < 0.4)] = NAVY      # wing tips
    return c
for o in made:
    if o.name == 'prop': continue
    me = o.data; me.calc_loop_triangles(); uv = me.uv_layers[0].data; M = o.matrix_world; idx = [i for i, m in enumerate(me.materials) if m == mat]
    for t in me.loop_triangles:
        if t.material_index not in idx: continue
        P = np.array([M @ me.vertices[v].co for v in t.vertices]); U = np.array([[uv[l].uv[0] * W, uv[l].uv[1] * H] for l in t.loops])
        x0, y0 = np.floor(U.min(0) - 1.5).astype(int); x1, y1 = np.ceil(U.max(0) + 1.5).astype(int)
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W - 1, x1), min(H - 1, y1)
        if x1 < x0 or y1 < y0: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        a, b, c = U; d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-6: continue
        u = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / d; v = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / d; w = 1 - u - v
        e = 1.2 / max(1.0, np.sqrt(abs(d))); inside = (u > -e) & (v > -e) & (w > -e)  # a texel over the edge, so seams close
        if not inside.any(): continue
        q = u[..., None] * P[0] + v[..., None] * P[1] + w[..., None] * P[2]
        tint[y0:y1 + 1, x0:x1 + 1][inside] = livery(q[..., 0], q[..., 1], q[..., 2], o.name)[inside]
light = np.clip((px[..., :3].mean(2) - 0.35) / 0.25, 0, 1)[..., None]  # dark details stay
px[..., :3] = px[..., :3] * (1 - light) + px[..., :3] * tint * light * np.where(tint.min(2, keepdims=True) < 1, 1.15, 1)
img.pixels[:] = np.clip(px, 0, 1).ravel().tolist(); img.update(); img.pack()
for o in list(bpy.context.scene.objects):
    if o not in made: bpy.data.objects.remove(o)
# the cockpit keeps its colours only, small
for m in bpy.data.materials:
    if not m.node_tree or m.name.startswith('Body_MAT'): continue
    for n in [n for n in m.node_tree.nodes if n.type == 'TEX_IMAGE']:
        if any(l.to_socket.name == 'Base Color' for l in n.outputs['Color'].links): n.image.scale(256, 256)
        else: m.node_tree.nodes.remove(n)
bpy.ops.export_scene.gltf(filepath=TMP, export_format='GLB', export_image_format='JPEG', export_image_quality=80, export_jpeg_quality=80)
OUT = ROOT / 'public/city/v1/plane'; OUT.mkdir(parents=True, exist_ok=True)
subprocess.run(['npx', '-y', 'gltfpack@0.25.0', '-i', TMP, '-o', str(OUT / 'cessna.glb'), '-cc', '-kn', '-km'], check=True)
