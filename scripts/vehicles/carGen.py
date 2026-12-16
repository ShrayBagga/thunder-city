"""
Procedural car generator for Sunset City (Blender, headless).

  blender -b --python scripts/vehicles/carGen.py -- public/city/v1/cars

Builds every car kind from parameters: a smooth lofted body (subdivision
surface) with real wheel-arch cut-outs, a tapered glass cabin with pillars and a
painted roof, wheels with rims, and the details (lights, grille, bumpers, plates,
mirrors, handles, exhaust, police bar / taxi sign). Units are game units
(10 = 1 m); +X is the front, origin at ground centre. Materials are named by the
part groups the renderer instances: paint glass trim chrome tyre head tail plate
amber extra. All shapes and the invented looks are original.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'cars'
os.makedirs(OUT, exist_ok=True)

# kind: length, width, body height, roof height, cabin start/end (fraction of length from rear),
# rear/front rake (fraction of cabin), wheel radius, wheelbase fraction, clearance, extra
# Real-world proportions (metres ×10) of common US vehicle types; no makes, badges or exact designs.
# prof: body-top height along the car (t: 0 = rear bumper … 1 = front bumper) as a fraction of hb.
SEDAN_P = [(0, .74), (.05, .95), (.2, 1.0), (.3, 1.0), (.62, .99), (.8, .93), (.94, .82), (1, .66)]
HATCH_P = [(0, .8), (.04, .97), (.2, 1.0), (.62, .99), (.8, .93), (.94, .82), (1, .66)]
SUV_P = [(0, .86), (.04, .98), (.2, 1.0), (.64, 1.0), (.82, .96), (.95, .86), (1, .74)]
TRUCK_P = [(0, .95), (.03, 1.0), (.62, 1.0), (.8, .99), (.95, .93), (1, .82)]
SPORT_P = [(0, .76), (.05, .96), (.24, 1.0), (.6, .97), (.8, .86), (.94, .7), (1, .55)]
VAN_P = [(0, .9), (.04, .99), (.7, 1.0), (.86, .95), (.96, .84), (1, .72)]
KINDS = {
    'sedan':  dict(L=48.8, W=18.4, hb=9.4, roof=14.4, c0=0.21, c1=0.66, rr=0.32, rf=0.36, R=3.4, wb=0.58, cl=2.4, prof=SEDAN_P),
    'taxi':   dict(L=48.8, W=18.4, hb=9.4, roof=14.4, c0=0.21, c1=0.66, rr=0.32, rf=0.36, R=3.4, wb=0.58, cl=2.4, prof=SEDAN_P, sign=True),
    'hatch':  dict(L=42.8, W=17.9, hb=9.4, roof=14.6, c0=0.05, c1=0.66, rr=0.15, rf=0.32, R=3.2, wb=0.61, cl=2.4, prof=HATCH_P),
    'suv':    dict(L=46.0, W=18.6, hb=10.8, roof=17.0, c0=0.05, c1=0.68, rr=0.08, rf=0.27, R=3.6, wb=0.585, cl=3.2, prof=SUV_P, rails=True),
    'police': dict(L=50.5, W=20.0, hb=11.4, roof=17.8, c0=0.05, c1=0.67, rr=0.07, rf=0.26, R=3.8, wb=0.60, cl=3.3, prof=SUV_P, bar=True),
    'sports': dict(L=47.9, W=19.2, hb=9.0, roof=13.8, c0=0.27, c1=0.62, rr=0.45, rf=0.42, R=3.5, wb=0.57, cl=2.0, prof=SPORT_P, spoiler=True),
    'pickup': dict(L=58.9, W=20.3, hb=12.6, roof=19.6, c0=0.36, c1=0.69, rr=0.05, rf=0.24, R=4.0, wb=0.625, cl=3.6, prof=TRUCK_P, bed=True),
    'van':    dict(L=51.6, W=19.9, hb=10.4, roof=17.8, c0=0.03, c1=0.74, rr=0.05, rf=0.24, R=3.5, wb=0.59, cl=2.6, prof=VAN_P),
}

def interp(pts, t):
    for (t0, v0), (t1, v1) in zip(pts, pts[1:]):
        if t <= t1: return v0 + (v1 - v0) * (t - t0) / max(1e-6, t1 - t0)
    return pts[-1][1]

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for n, col, rough, metal in [
        ('paint', (0.8, 0.8, 0.8, 1), 0.3, 0.5), ('glass', (0.03, 0.05, 0.07, 1), 0.05, 0.9),
        ('trim', (0.03, 0.03, 0.035, 1), 0.7, 0.0), ('chrome', (0.75, 0.77, 0.8, 1), 0.15, 1.0),
        ('tyre', (0.02, 0.02, 0.022, 1), 0.95, 0.0), ('head', (1, 1, 1, 1), 0.2, 0.0),
        ('tail', (0.6, 0.02, 0.02, 1), 0.3, 0.0), ('plate', (0.92, 0.93, 0.95, 1), 0.5, 0.0),
        ('amber', (0.9, 0.5, 0.05, 1), 0.3, 0.0), ('extra', (1, 1, 1, 1), 0.4, 0.0)]:
        m = bpy.data.materials.new(n); m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = col; b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal

def mat(o, name):
    o.data.materials.clear(); o.data.materials.append(bpy.data.materials[name])
    return o

def obj_from_bm(bm, name):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
    return o

def apply_mods(o):
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)

def box(name, m, cx, cy, cz, sx, sy, sz, bevel=0.0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(cx, cy, cz), rotation=rot)
    o = bpy.context.active_object; o.name = name; o.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 2; b.limit_method = 'NONE'
        apply_mods(o)
    return mat(o, m)

def cyl(name, m, x, y, z, r, depth, verts=16, axis='Y'):
    rot = (math.pi / 2, 0, 0) if axis == 'Y' else (0, math.pi / 2, 0) if axis == 'X' else (0, 0, 0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=(x, y, z), rotation=rot)
    o = bpy.context.active_object; o.name = name
    return mat(o, m)

def build(kind, P):
    reset()
    L, W, hb, R, cl = P['L'], P['W'], P['hb'], P['R'], P['cl']
    hx, hw = L / 2, W / 2
    wx = L * P['wb'] / 2  # wheel x offset from centre
    # ---------------------------------------------------------- body loft
    bm = bmesh.new()
    N = 22
    rings = []
    for i in range(N + 1):
        t = i / N
        x = -hx + t * L
        e = abs(2 * t - 1)  # 0 middle, 1 ends
        w = hw * (1 - 0.10 * e ** 6) - 0.4
        top = hb * interp(P['prof'], t)  # real side profile: sloping hood, flat deck
        bot = cl + 1.4 * e ** 5
        # half ring from bottom centre around to top centre, then mirrored
        half = [(0.0, bot), (w * 0.86, bot), (w, bot + (top - bot) * 0.32), (w * 1.0, top - 2.0), (w * 0.93, top - 0.4), (w * 0.55, top), (0.0, top + 0.15)]
        pts = half + [(-z, y) for z, y in reversed(half[1:-1])]
        rings.append([bm.verts.new((x, z, y)) for z, y in pts])
    for i in range(N):
        a, b = rings[i], rings[i + 1]
        n = len(a)
        for k in range(n):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    bm.faces.new(list(reversed(rings[0]))); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = mat(obj_from_bm(bm, 'body'), 'paint')
    s = body.modifiers.new('s', 'SUBSURF'); s.levels = 1; s.render_levels = 1
    apply_mods(body)
    # wheel arches (and a pickup bed) cut out of the smooth shell
    cutters = []
    for sx in (-1, 1):
        ar = max(R + 0.8, min(R + 1.3, hb - 1.6 - (R + 0.2)))  # never cut through the top of a low body
        c = cyl('arch', 'paint', sx * wx, 0, R + 0.2, ar, W + 4, verts=28)
        cutters.append(c)
    if P.get('bed'):
        bx0 = -hx + 1.6; bx1 = -hx + L * (1 - (1 - P['c0'])) - 0.6
        cutters.append(box('bedcut', 'paint', (bx0 + bx1) / 2, 0, hb + 2.1, bx1 - bx0, W - 2.4, 7.0))  # floor at hb-1.4, above the arches
    for c in cutters:
        m = body.modifiers.new('bool', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = c
        try: m.solver = 'EXACT'
        except Exception: pass
        apply_mods(body)
        bpy.data.objects.remove(c)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.shade_smooth()

    # ---------------------------------------------------------- cabin
    c0 = -hx + L * P['c0']; c1 = -hx + L * P['c1']
    span = c1 - c0
    r0 = c0 + span * P['rr']; r1 = c1 - span * P['rf']
    belt = hb - 0.35; roof = P['roof']
    wb_, wt = hw - 1.0, hw - 2.8  # tumblehome: narrower at the roof
    prof = [(c0, belt), (r0, roof), (r1, roof), (c1, belt)]
    bm = bmesh.new()
    L_ = [bm.verts.new((x, -(wb_ if y == belt else wt), y)) for x, y in prof]
    R_ = [bm.verts.new((x, (wb_ if y == belt else wt), y)) for x, y in prof]
    side_l = bm.faces.new(list(reversed(L_))); side_r = bm.faces.new(R_)
    rear = bm.faces.new((L_[0], L_[1], R_[1], R_[0]))
    roof_f = bm.faces.new((L_[1], L_[2], R_[2], R_[1]))
    front = bm.faces.new((L_[2], L_[3], R_[3], R_[2]))
    bm.faces.new((L_[3], L_[0], R_[0], R_[3]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces: f.material_index = 1
    roof_f.material_index = 0
    cab = obj_from_bm(bm, 'cabin')
    cab.data.materials.append(bpy.data.materials['paint']); cab.data.materials.append(bpy.data.materials['glass'])
    bv = cab.modifiers.new('b', 'BEVEL'); bv.width = 1.1; bv.segments = 3; bv.limit_method = 'ANGLE'
    apply_mods(cab)
    bpy.context.view_layer.objects.active = cab; bpy.ops.object.shade_smooth()
    # painted roof skin and pillars over the glass
    box('roofskin', 'paint', (r0 + r1) / 2, 0, roof + 0.05, (r1 - r0) + 1.2, 2 * wt + 0.6, 0.5, bevel=0.25)
    for side in (-1, 1):
        def pillar(xa, ya, xb, yb_, wid):
            mx, my = (xa + xb) / 2, (ya + yb_) / 2
            ln = math.hypot(xb - xa, yb_ - ya); ang = math.atan2(yb_ - ya, xb - xa)
            zz = side * ((wb_ + wt) / 2 + 0.15)
            box('pillar', 'paint', mx, zz, my, ln, 0.5, wid, bevel=0.15, rot=(0, -ang, 0))
        pillar(c1, belt, r1, roof, 1.1)          # A pillar
        pillar(c0, belt, r0, roof, 1.6)          # C pillar
        bxm = (r0 + r1) / 2 + span * 0.04
        pillar(bxm, belt, bxm, roof, 0.9)        # B pillar
        # mirrors, handles
        box('mirror', 'paint', c1 - 1.0, side * (hw + 0.9), belt + 0.9, 1.6, 1.4, 1.1, bevel=0.3)
        box('mirrorglass', 'chrome', c1 - 1.85, side * (hw + 1.0), belt + 0.9, 0.12, 1.1, 0.8)
        for hxp in (bxm + span * 0.18, bxm - span * 0.2):
            box('handle', 'chrome', hxp, side * (hw - 0.05), belt - 1.6, 1.4, 0.3, 0.35, bevel=0.1)
        # side skirt and window trim
        box('skirt', 'trim', 0, side * (hw - 0.9), cl + 1.0, wx * 2 - 2 * R - 2.0, 0.9, 1.0, bevel=0.2)
        box('belttrim', 'chrome', (c0 + c1) / 2, side * (wb_ + 0.12), belt + 0.1, span * 0.92, 0.2, 0.25)
        # amber side markers
        box('marker', 'amber', hx - 3.0, side * (hw - 0.1), hb - 2.4, 1.0, 0.2, 0.5)
    # ---------------------------------------------------------- front & back
    fz = hb - 2.6
    for side in (-1, 1):
        box('headlamp', 'head', hx - 1.3, side * (hw - 3.3), fz, 1.6, 4.4, 1.6, bevel=0.4)
        box('headbezel', 'chrome', hx - 1.6, side * (hw - 3.3), fz, 1.4, 4.8, 2.0, bevel=0.3)
        box('taillamp', 'tail', -hx + 1.2, side * (hw - 2.6), hb - 2.2, 1.4, 3.6, 1.8, bevel=0.35)
        box('fog', 'head', hx - 0.9, side * (hw - 3.0), cl + 2.0, 0.8, 1.6, 0.7, bevel=0.2)
        box('reverse', 'plate', -hx + 0.95, side * (hw - 5.0), hb - 2.3, 0.8, 1.0, 0.9)
    box('grille', 'trim', hx - 0.8, 0, fz - 0.8, 1.4, W * 0.42, 2.4, bevel=0.4)
    for k in range(4):
        box('slat', 'chrome', hx - 0.2, 0, fz - 1.7 + k * 0.6, 0.3, W * 0.40, 0.14)
    box('badge', 'chrome', hx - 0.05, 0, fz + 0.6, 0.3, 1.4, 0.7)
    box('fbumper', 'trim', hx - 0.6, 0, cl + 1.0, 1.6, W - 1.0, 1.6, bevel=0.5)
    box('rbumper', 'trim', -hx + 0.6, 0, cl + 1.0, 1.6, W - 1.0, 1.6, bevel=0.5)
    box('fplate', 'plate', hx + 0.15, 0, cl + 2.2, 0.2, 5.0, 1.6)
    box('rplate', 'plate', -hx - 0.05, 0, hb - 4.2, 0.2, 5.0, 1.6)
    cyl('exhaust', 'chrome', -hx + 0.2, -hw + 4, cl + 0.8, 0.45, 1.6, verts=10, axis='X')
    box('wiper', 'trim', c1 - 0.6, 0, belt + 0.5, 0.25, W * 0.5, 0.15)
    # ---------------------------------------------------------- wheels
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = sx * wx, sy * (hw - 1.4)
            t = cyl('tyre', 'tyre', x, y, R, R, 2.5, verts=22)
            bv = t.modifiers.new('b', 'BEVEL'); bv.width = 0.55; bv.segments = 2; apply_mods(t)
            cyl('rim', 'chrome', x, y + sy * 0.15, R, R * 0.66, 2.4, verts=20)
            cyl('hub', 'trim', x, y + sy * 0.3, R, R * 0.22, 2.3, verts=10)
            for k in range(5):
                a = k / 5 * math.pi * 2
                box('spoke', 'trim', x + math.cos(a) * R * 0.38, y + sy * 0.95, R + math.sin(a) * R * 0.38, 0.55, 0.3, R * 0.62, rot=(0, -a + math.pi / 2, 0))
    # ---------------------------------------------------------- interior (seen through the tinted glass)
    for side in (-1, 1):
        sx0 = (r0 + r1) / 2 + span * 0.05
        box('seat', 'trim', sx0, side * hw * 0.42, belt - 2.4, 3.2, W * 0.3, 1.2, bevel=0.3)
        box('seatback', 'trim', sx0 - 1.9, side * hw * 0.42, belt + 0.6, 0.9, W * 0.3, 4.6, bevel=0.3, rot=(0, -0.18, 0))
        box('headrest', 'trim', sx0 - 2.2, side * hw * 0.42, belt + 3.6, 0.7, W * 0.18, 1.4, bevel=0.25)
    box('rearbench', 'trim', (r0 + r1) / 2 - span * 0.22, 0, belt - 1.6, 3.0, W * 0.78, 3.0, bevel=0.3)
    box('dash', 'trim', c1 - 2.6, 0, belt + 0.2, 3.0, W - 3.4, 2.2, bevel=0.4)
    cyl('wheelrim', 'trim', c1 - 4.2, -hw * 0.42, belt + 1.4, 1.5, 0.3, verts=16, axis='X')
    # ---------------------------------------------------------- extras
    if P.get('bar'):
        box('lightbar', 'extra', (r0 + r1) / 2, 0, roof + 0.85, 2.0, W * 0.62, 1.0, bevel=0.3)
        box('pushbar', 'trim', hx + 0.9, 0, cl + 2.6, 0.6, W * 0.5, 3.6, bevel=0.2)
    if P.get('sign'):
        box('taxisign', 'extra', (r0 + r1) / 2, 0, roof + 1.3, 1.8, 6.0, 1.8, bevel=0.3)
    if P.get('rails'):
        for side in (-1, 1): box('rail', 'chrome', (r0 + r1) / 2, side * (wt - 0.8), roof + 0.7, (r1 - r0) * 0.9, 0.4, 0.4)
    if P.get('spoiler'):
        box('spoiler', 'trim', -hx + 2.0, 0, hb + 1.4, 2.4, W * 0.8, 0.35)
        for side in (-1, 1): box('spoilerleg', 'trim', -hx + 2.2, side * W * 0.3, hb + 0.7, 0.8, 0.4, 1.4)
    if P.get('bed'):
        box('bedfloor', 'trim', (-hx + 1.6 + c0 - 0.6) / 2, 0, hb - 1.3, (c0 - 0.6) - (-hx + 1.6), W - 2.6, 0.3)
    # ---------------------------------------------------------- export
    tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
    path = os.path.join(OUT, f'{kind}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_texcoords=False,
                              export_normals=True, export_materials='EXPORT', export_animations=False)
    print('CAR', kind, 'faces', tris, os.path.getsize(path))

for k, P in KINDS.items():
    build(k, P)
