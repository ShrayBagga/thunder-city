"""
Turn a downloaded car model (fetch_sketchfab.py) into a game-ready one for Thunder City's traffic.

  blender -b --python scripts/vehicles/prep_car.py -- <in.glb> <out.glb> [--tris 0] [--turn 90] [--tex 1024]
                                                     [--length 4.6] [--paint MATNAME,...|none] [--glass MATNAME,...]
                                                     [--drop OBJNAME,...] [--dropmat MATNAME,...] [--plate MATNAME,...]
                                                     [--render out.png]

The game's car frame: 10 units per metre, x forward (front at +x), y up, z across; tyres on y = 0, centred.
In Blender that is +X forward, +Z up. `--turn` spins the car about the vertical (degrees) when its front ends up
somewhere else; check with `--render` (a side and a front-three-quarter view). Models come in metres, inches or
anything else, so `--length` (metres, bumper to bumper) sets the real size; without it, a car over 20 units long
is taken to be in inches.

Materials are renamed by role so the game knows what to do with them: `paint` (tinted per car, so it should be
white or light grey), `glass` (see-through), anything else keeps its own textures. Roles come from names
(paint/body, glass/window) unless given with --paint / --glass. Liveried cars (taxi, police) take `--paint none`
so their own colours stay. `--plate` swaps a material's texture for the generic plate.png (some models carry their
maker's name or a foreign plate there); `--plateflip` turns it upside down for models whose plate UVs are flipped. Plain-coloured materials (no textures, opaque) are merged into a few shared ones by
shininess, their colours moved into vertex colours, so the game draws each car in a handful of calls.

Triangle counts are best cut afterwards by gltfpack's simplifier (build_cars.sh); `--tris` uses Blender's
collapse decimation instead, which shatters models made of many small separate parts.
"""
import argparse, math, re, sys
import bpy, bmesh
import numpy as np
from mathutils import Matrix, Vector

a = sys.argv[sys.argv.index('--') + 1:]
p = argparse.ArgumentParser()
p.add_argument('src'); p.add_argument('out')
p.add_argument('--tris', type=int, default=0); p.add_argument('--turn', type=float, default=None)
p.add_argument('--tex', type=int, default=1024); p.add_argument('--length', type=float, default=0)
p.add_argument('--paint', default=''); p.add_argument('--glass', default=''); p.add_argument('--drop', default='')
p.add_argument('--plate', default=''); p.add_argument('--plateflip', action='store_true'); p.add_argument('--dropmat', default=''); p.add_argument('--matte', default=''); p.add_argument('--unbadge', default=''); p.add_argument('--render', default='')
o = p.parse_args(a)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=o.src)
drop = [d for d in o.drop.split(',') if d]
for ob in list(bpy.context.scene.objects):
    if ob.type == 'MESH' and any(d.lower() in ob.name.lower() for d in drop): bpy.data.objects.remove(ob)

# one object, transforms applied, no parents or empties
meshes = [ob for ob in bpy.context.scene.objects if ob.type == 'MESH']
for ob in meshes:
    mw = ob.matrix_world.copy(); ob.parent = None; ob.matrix_world = mw
for ob in list(bpy.context.scene.objects):
    if ob.type != 'MESH': bpy.data.objects.remove(ob)
bpy.ops.object.select_all(action='DESELECT')
for ob in meshes: ob.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.make_single_user(object=True, obdata=True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.join()
car = bpy.context.active_object; car.name = 'car'

# parts that don't belong on a street car (bike racks, roof boxes, showroom stands), by material name
dropmat = [d.lower() for d in o.dropmat.split(',') if d]
if dropmat:
    bm = bmesh.new(); bm.from_mesh(car.data)
    gone = {i for i, m in enumerate(car.data.materials) if m and any(d in m.name.lower() for d in dropmat)}
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in gone], context='FACES')
    bm.to_mesh(car.data); bm.free()

def bounds():
    vs = [car.matrix_world @ v.co for v in car.data.vertices]
    return Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs))), Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))

lo, hi = bounds()
turn = o.turn if o.turn is not None else (90.0 if hi.y - lo.y > hi.x - lo.x else 0.0)  # long side along x
car.data.transform(Matrix.Rotation(math.radians(turn), 4, 'Z'))
lo, hi = bounds()
size = hi.x - lo.x
to_m = o.length / size if o.length else (0.0254 if size > 20 else 1.0)  # inches when absurdly long
length_m = size * to_m
centre = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
car.data.transform(Matrix.Scale(10 * to_m, 4) @ Matrix.Translation(-centre))  # → game units, tyres on the ground

# fewer triangles: collapse decimation keeps UV seams and material borders
car.data.calc_loop_triangles(); tris = len(car.data.loop_triangles)
if 0 < o.tris < tris:
    m = car.modifiers.new('dec', 'DECIMATE'); m.decimate_type = 'COLLAPSE'; m.ratio = o.tris / tris
    m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=m.name)
car.data.calc_loop_triangles()

# licence plates → the generic Rocklin plate
plates = [x.lower() for x in o.plate.split(',') if x]
if plates:
    import os
    pimg = bpy.data.images.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'plate.png'))
    if o.plateflip:
        pw, ph = pimg.size; px = np.empty(pw * ph * 4, np.float32); pimg.pixels.foreach_get(px)
        pimg.pixels.foreach_set(px.reshape(ph, pw, 4)[::-1].ravel()); pimg.pack()
    for m in bpy.data.materials:
        b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m.use_nodes else None
        if m.name.lower() in plates and b:
            for lk in b.inputs['Base Color'].links:
                if lk.from_node.type == 'TEX_IMAGE': lk.from_node.image = pimg

# smaller textures
for img in bpy.data.images:
    if img.size[0] > o.tex or img.size[1] > o.tex:
        s = o.tex / max(img.size); img.scale(max(1, round(img.size[0] * s)), max(1, round(img.size[1] * s)))
# every image re-made as plain RGBA pixels: the WebP export silently drops grey-scale PNGs and some packed images,
# leaving textures that point at nothing (the game's loader then fails the whole car)
for img in list(bpy.data.images):
    if not img.has_data or not img.size[0]: continue
    w, h = img.size
    px = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(px)
    new = bpy.data.images.new(img.name + '_rgba', w, h, alpha=True)
    new.colorspace_settings.name = img.colorspace_settings.name
    new.pixels.foreach_set(px); new.pack()
    img.user_remap(new)

# roles
force_paint = [s.lower() for s in o.paint.split(',') if s]; force_glass = [s.lower() for s in o.glass.split(',') if s]
plan = []
for mat in list(bpy.data.materials):  # decide first: renaming re-sorts bpy.data.materials
    n = mat.name.lower()
    if force_paint != ['none'] and (n in force_paint or (not force_paint and re.search(r'paint|carpaint|body', n))): role = 'paint'
    elif n in force_glass or (not force_glass and re.search(r'glass|window|windshield', n)): role = 'glass'
    else: role = ''
    plan.append((mat, role))
for mat, role in plan:  # other names out of the way first, then the roles
    if not role and re.fullmatch(r'(paint|glass)\d*', mat.name): mat.name = 'own_' + mat.name
k = {}
for mat, role in plan:
    if role: k[role] = k.get(role, 0) + 1; mat.name = role if k[role] == 1 else f'{role}{k[role]}'

def render():  # side view (from -Y, front to the right) and a front three-quarter view, textured
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'TEXTURE'
    sc.render.resolution_x, sc.render.resolution_y = 800, 400
    w = bpy.data.worlds.new('w'); sc.world = w
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 60
    cam.location = (0, -100, 8); cam.rotation_euler = (math.radians(90), 0, 0)
    sc.render.filepath = o.render.replace('.png', '_side.png'); bpy.ops.render.render(write_still=True)
    cam.data.type = 'PERSP'; cam.data.lens = 35
    cam.location = (60, -45, 22); d = Vector((0, 0, 6)) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = o.render.replace('.png', '_front.png'); bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)

if o.render: render()  # before the merge below: the check render shows material colours, not vertex colours

# lamps: the game lights `tail…` (brakes, night) and `head…` (night) per car, so find their faces. Colour comes from
# the material and, when textured, the base-colour texture under the face's UV centre (light clusters are usually
# painted into a shared texture sheet). Tail: red, in the back 22%. Head: front 18%, outer corners, facing forward,
# and either on a lamp-named material or bright and colourless.
me = car.data
lo, hi = bounds()
L, W = hi.x - lo.x, hi.y - lo.y
uvl = me.uv_layers.active
texcache = {}
def basecol(m):
    if not m or not m.use_nodes: return (0.8, 0.8, 0.8), None
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b: return (0.8, 0.8, 0.8), None
    col = tuple(b.inputs['Base Color'].default_value[:3]); tex = None
    for lk in b.inputs['Base Color'].links:
        if lk.from_node.type == 'TEX_IMAGE' and lk.from_node.image: tex = lk.from_node.image
    if tex is not None and tex.name not in texcache:
        w, h = tex.size; px = np.empty(w * h * 4, np.float32); tex.pixels.foreach_get(px); texcache[tex.name] = px.reshape(h, w, 4)
    return col, (texcache[tex.name] if tex is not None else None)
mats = [basecol(m) for m in me.materials]
lampname = re.compile(r'light|lamp|farol|head|lens|lantern|reflet', re.I)
picked = {'tail': {}, 'head': {}}
for poly in me.polygons:
    m = me.materials[poly.material_index] if poly.material_index < len(me.materials) else None
    if m and re.fullmatch(r'paint\d*', m.name): continue
    c = poly.center
    rear, front = c.x < lo.x + 0.22 * L, c.x > hi.x - 0.18 * L
    if not (rear or front) or c.z < 3.5: continue
    col, img = mats[poly.material_index]
    if img is not None and uvl:
        u = sum(uvl.data[li].uv.x for li in poly.loop_indices) / poly.loop_total
        v = sum(uvl.data[li].uv.y for li in poly.loop_indices) / poly.loop_total
        h, w = img.shape[:2]; t = img[int((v % 1) * h) % h, int((u % 1) * w) % w]
        col = (col[0] * t[0], col[1] * t[1], col[2] * t[2])
    r, g, b = col
    if rear and r > 0.2 and r > 2.2 * g and r > 2.2 * b:
        picked['tail'].setdefault(poly.material_index, []).append(poly.index)
    elif front and 4.5 < c.z < 11 and poly.normal.x > 0.3 and abs(c.y) > 0.22 * W and \
            ((m and lampname.search(m.name)) or (min(r, g, b) > 0.45 and max(r, g, b) - min(r, g, b) < 0.15)):
        picked['head'].setdefault(poly.material_index, []).append(poly.index)
for role, bysrc in picked.items():
    for n, (src, faces) in enumerate(sorted(bysrc.items())):
        lm = me.materials[src].copy() if me.materials[src] else bpy.data.materials.new(role)
        lm.name = role if n == 0 else f'{role}{n + 1}'
        me.materials.append(lm); idx = len(me.materials) - 1
        for f in faces: me.polygons[f].material_index = idx
lamps = {r: sum(len(f) for f in b.values()) for r, b in picked.items()}

# badges off: loose pieces lying wholly inside a box (x0,x1,half width,z0,z1; tenths of a metre, the finished car's own frame)
if o.unbadge:
    import bmesh
    boxes = [tuple(float(q) for q in b.split(',')) for b in o.unbadge.split(';')]
    V = [tuple(v.co) for v in me.vertices]; key = {}
    at = [key.setdefault(tuple(round(q, 3) for q in v), len(key)) for v in V]; par = list(range(len(key)))
    def root(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    for poly in me.polygons:
        a0 = root(at[poly.vertices[0]])
        for i in poly.vertices[1:]: par[root(at[i])] = a0
    parts = {}
    for i, v in enumerate(V): parts.setdefault(root(at[i]), []).append(i)
    off = {i for vs in parts.values() for b in boxes if all(b[0] <= V[i][0] <= b[1] and abs(V[i][1]) <= b[2] and b[3] <= V[i][2] <= b[4] for i in vs) for i in vs}
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in off], context='VERTS'); bm.to_mesh(me); bm.free()
    print(f'UNBADGE {len(off)} vertices off')

# plain materials → a few shared ones; their colour goes into a vertex colour (white everywhere else)
matte = {s.lower() for s in o.matte.split(',') if s}  # fine grilles: simplified, anything shiny sparkles
def plain(m):
    if not m or not m.use_nodes or re.fullmatch(r'(paint|glass|tail|head)\d*', m.name): return None
    if any(n.type == 'TEX_IMAGE' and n.image for n in m.node_tree.nodes): return None
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if b and m.name.lower() in matte: return tuple(c * 0.5 for c in b.inputs['Base Color'].default_value[:3]) + (1,), 0.0, 1.0
    if not b or b.inputs['Alpha'].default_value < 0.99 or m.blend_method == 'BLEND': return None
    if b.inputs['Base Color'].is_linked or any(i.is_linked for i in (b.inputs['Metallic'], b.inputs['Roughness'])): return None
    emit = b.inputs['Emission Strength'].default_value if 'Emission Strength' in b.inputs else 0
    if emit > 0.01 and any(c > 0.01 for c in b.inputs['Emission Color'].default_value[:3]): return None  # lamps keep their glow
    return tuple(b.inputs['Base Color'].default_value), round(b.inputs['Metallic'].default_value * 2) / 2, round(b.inputs['Roughness'].default_value * 4) / 4
me = car.data
info = [plain(m) for m in me.materials]
shared = {}
for inf in info:
    if inf and (inf[1], inf[2]) not in shared:
        mm = bpy.data.materials.new(f'flat_m{inf[1]:g}_r{inf[2]:g}'); mm.use_nodes = True
        b = mm.node_tree.nodes['Principled BSDF']; b.inputs['Metallic'].default_value = inf[1]; b.inputs['Roughness'].default_value = inf[2]
        me.materials.append(mm); shared[(inf[1], inf[2])] = len(me.materials) - 1
merged = sum(1 for i in info if i)
if merged:
    col = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    for poly in me.polygons:
        inf = info[poly.material_index] if poly.material_index < len(info) else None
        c = inf[0] if inf else (1, 1, 1, 1)
        for li in poly.loop_indices: col.data[li].color = c
        if inf: poly.material_index = shared[(inf[1], inf[2])]
    me.color_attributes.active_color = col
    bpy.context.view_layer.objects.active = car
    bpy.ops.object.material_slot_remove_unused()
me.calc_loop_triangles()

print(f'PREP {o.src.split("/")[-3]}: turned {turn:.0f}°, {length_m:.2f} m long, {tris:,} → {len(me.loop_triangles):,} tris; '
      f'{merged} plain materials merged; lamp faces {lamps}; materials {[m.name for m in me.materials]}', flush=True)

bpy.ops.export_scene.gltf(filepath=o.out, export_format='GLB', export_apply=True, export_texcoords=True, export_normals=True,
                          export_tangents=False, export_image_format='WEBP', export_image_quality=85, export_yup=True,
                          export_vertex_color='ACTIVE' if merged else 'NONE',
                          export_animations=False, export_cameras=False, export_lights=False)
