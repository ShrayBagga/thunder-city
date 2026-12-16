"""Blender half of build_store.py: the shop room from "Convenience store 2", ready for the game.

blender -b --python scripts/shops/prep_store.py -- <scene.gltf> <retex dir> <out.glb> <out tris.bin>

- keeps only the shop room (the source scene has a mirror and odds and ends far outside it)
- swaps the branded pictures for retex.py's
- thins the heaviest meshes (the packs on the shelves are modelled in great detail)
- moves it into game units (10 = 1 m) with the middle of the glass doors at the origin, outward along +x
  (after glTF's y-up turn: game x = model x, game y = -model y)
- writes every triangle between knee and head height, flattened, for the walls-and-shelves map
"""
import sys, pathlib, bpy, bmesh
import numpy as np
from mathutils import Matrix, Vector

a = sys.argv[sys.argv.index('--') + 1:]
src, retex, out_glb, out_tris = a[0], pathlib.Path(a[1]), a[2], a[3]
IN = 0.254                                  # game units per inch
BOX = (180, 662, 1630, 2145, -15, 135)      # the shop room in the model (inches)
DOOR = (657.0, 1925.0)                      # middle of the glass doors
SLAB = (1.6, 17.0)                          # knee to head (game units): what you bump into
# Real names in the model, removed: the chain's lettering and badge over the fridges, the stand's brand name.
SCRUB = [(('Plastic_02', 'Plastic_03', 'Merged_materials', 'IMG_0272', 'luzluz'), (395, 485, 2130, 2145, 88, 112)),
         (('Merged_materials',), (612, 618, 1845, 1890, 70, 78))]
SIGN = (400, 480, 2136, 92, 108)            # our own name board goes where the lettering was: x0 x1 y z0 z1

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

# Our own pictures in place of the branded ones.
swapped = 0
for im in bpy.data.images:
    name = pathlib.Path(bpy.path.abspath(im.filepath) or im.name).name
    if (retex / name).exists():
        if im.packed_file: im.unpack(method='REMOVE')
        im.filepath = str(retex / name); im.reload(); swapped += 1
print('SWAPPED', swapped)

# Our name board: lit lettering on a flat panel facing into the shop.
x0s, x1s, ys, z0s, z1s = SIGN
me = bpy.data.meshes.new('sign'); me.from_pydata([(x0s, ys, z0s), (x1s, ys, z0s), (x1s, ys, z1s), (x0s, ys, z1s)], [], [(0, 1, 2, 3)])
uv = me.uv_layers.new(name='UVMap')
for li, (u, v) in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): uv.data[li].uv = (u, v)
mat = bpy.data.materials.new('thunder_mart_sign'); mat.use_nodes = True
bsdf = mat.node_tree.nodes['Principled BSDF']; tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
tex.image = bpy.data.images.load(str(retex / 'thunder_mart_sign.png'))
mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color']); bsdf.inputs['Emission Strength'].default_value = 1.5
bsdf.inputs['Roughness'].default_value = 0.4
me.materials.append(mat)
sign = bpy.data.objects.new('sign', me); bpy.context.scene.collection.objects.link(sign)

# Everything into world space, one user per mesh.
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.make_single_user(object=True, obdata=True)
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in [o for o in bpy.context.scene.objects if o.type != 'MESH']: bpy.data.objects.remove(o)

x0, x1, y0, y1, z0, z1 = BOX
to_game = Matrix.Scale(IN, 4) @ Matrix.Translation((-DOOR[0], -DOOR[1], 0))
tris_total = 0
for o in list(meshes):
    bm = bmesh.new(); bm.from_mesh(o.data)
    names = [s.material.name if s.material else '' for s in o.material_slots]
    def scrub(f, c):
        m = names[f.material_index] if f.material_index < len(names) else ''
        return any(m.startswith(pre) and b[0] < c.x < b[1] and b[2] < c.y < b[3] and b[4] < c.z < b[5] for pres, b in SCRUB for pre in pres)
    gone = [f for f in bm.faces if not (x0 < (c := f.calc_center_median()).x < x1 and y0 < c.y < y1 and z0 < c.z < z1) or scrub(f, c)]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    # The shop front's glass gets a material of its own: the game shows daylight (or night) through it.
    glass = [i for i, m in enumerate(names) if m.startswith('Translucent_Glass')]
    front = [f for f in bm.faces if f.material_index in glass and f.calc_center_median().x > 650]
    if front:
        if 'storefront_glass' not in bpy.data.materials: bpy.data.materials[names[glass[0]]].copy().name = 'storefront_glass'
        o.data.materials.append(bpy.data.materials['storefront_glass'])
        for f in front: f.material_index = len(o.data.materials) - 1
    bm.to_mesh(o.data); bm.free()
    if not o.data.polygons: bpy.data.objects.remove(o); meshes.remove(o); continue
    o.data.transform(to_game); o.data.update()
    o.data.calc_loop_triangles(); n = len(o.data.loop_triangles)
    mats = [s.material.name for s in o.material_slots if s.material]
    packs = any(m.startswith('260x260') for m in mats)
    if n > 3000:  # the heaviest: thinned (packs most of all, nobody looks that close)
        d = o.modifiers.new('thin', 'DECIMATE'); d.decimate_type = 'COLLAPSE'
        d.ratio = max(0.15, 1200 / n) if packs else max(0.3, 5000 / n)
        d.use_collapse_triangulate = True
    tris_total += n
print('KEPT', len(meshes), 'meshes', tris_total, 'triangles before thinning')

# Walls and shelves: every triangle that reaches between knee and head height, flattened (game x, game y).
dg = bpy.context.evaluated_depsgraph_get()
flat = []
for o in meshes:
    e = o.evaluated_get(dg); m = e.to_mesh(); m.calc_loop_triangles()
    v = np.empty(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
    t = np.empty(len(m.loop_triangles) * 3, np.int32); m.loop_triangles.foreach_get('vertices', t); t = t.reshape(-1, 3)
    p = v[t]                                   # (n, 3 corners, xyz)
    lo, hi = p[:, :, 2].min(1), p[:, :, 2].max(1)
    keep = (hi > SLAB[0]) & (lo < SLAB[1])
    q = p[keep][:, :, :2].copy(); q[:, :, 1] *= -1  # model y → game y
    flat.append(q)
    e.to_mesh_clear()
flat = np.concatenate(flat).astype(np.float32)
flat.tofile(out_tris)
print('SLAB', len(flat), 'triangles')

bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', export_apply=True, export_texcoords=True, export_normals=True,
                          export_tangents=False, export_yup=True, export_cameras=False, export_lights=False, export_image_format='AUTO')
