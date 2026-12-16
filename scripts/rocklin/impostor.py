"""
Tree impostors for Thunder City: render a (CC0, Poly Haven) tree model from YAW x PITCH directions into two
atlases — colour + coverage (RGBA) and object-space normals (RGB) — so the game can draw each tree as one
camera-facing quad that shows the right view, lit by the sun with the stored normals.

  blender -b --python scripts/rocklin/impostor.py -- <model.gltf> <out_prefix> [mesh-name-substring]

Writes <out_prefix>-color.png, <out_prefix>-normal.png and <out_prefix>.json (frame layout, size, centre).
Frames: column = yaw step (0..YAW-1, camera at angle 2*pi*i/YAW around +Z, looking at the centre),
row = pitch (PITCHES, degrees above the horizon). Orthographic, square, sized to the bounding sphere.
"""
import bpy, sys, os, json, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = argv[0], argv[1]
ONLY = argv[2] if len(argv) > 2 else ''
YAW, PITCHES, PX = 12, [6, 32, 62], int(os.environ.get("PX", 256))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if ONLY:
    keep = [o for o in meshes if ONLY in o.name]
    for o in meshes:
        if o not in keep: bpy.data.objects.remove(o, do_unlink=True)
    meshes = keep
# bounds (world)
lo = Vector((1e9, 1e9, 1e9)); hi = Vector((-1e9, -1e9, -1e9))
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
# centre on the trunk: x,y at the base's middle, z mid-height; radius of the bounding sphere around it
base = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
centre = Vector((base.x, base.y, (lo.z + hi.z) / 2))
R = max((Vector((x, y, z)) - centre).length for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)) * 1.02

def rewire(mode):
    """Every material → emission of its base colour (or of its world normal), cut out by its own alpha."""
    for o in meshes:
        for slot in o.material_slots:
            m = slot.material
            if not m or not m.use_nodes: continue
            nt = m.node_tree
            bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
            if not bsdf or not out: continue
            em = nt.nodes.get('IMP_em') or nt.nodes.new('ShaderNodeEmission'); em.name = 'IMP_em'
            tr = nt.nodes.get('IMP_tr') or nt.nodes.new('ShaderNodeBsdfTransparent'); tr.name = 'IMP_tr'
            mix = nt.nodes.get('IMP_mix') or nt.nodes.new('ShaderNodeMixShader'); mix.name = 'IMP_mix'
            for l in list(em.inputs['Color'].links): nt.links.remove(l)
            if mode == 'color':
                bc = bsdf.inputs['Base Color']
                if bc.links: nt.links.new(bc.links[0].from_socket, em.inputs['Color'])
                else: em.inputs['Color'].default_value = bc.default_value
            else:
                geo = nt.nodes.get('IMP_geo') or nt.nodes.new('ShaderNodeNewGeometry'); geo.name = 'IMP_geo'
                vm = nt.nodes.get('IMP_vm') or nt.nodes.new('ShaderNodeVectorMath'); vm.name = 'IMP_vm'
                vm.operation = 'MULTIPLY_ADD'
                vm.inputs[1].default_value = (0.5, 0.5, 0.5); vm.inputs[2].default_value = (0.5, 0.5, 0.5)
                nt.links.new(geo.outputs['Normal'], vm.inputs[0])
                nt.links.new(vm.outputs[0], em.inputs['Color'])
            a = bsdf.inputs['Alpha']
            for l in list(mix.inputs[0].links): nt.links.remove(l)
            if a.links: nt.links.new(a.links[0].from_socket, mix.inputs[0])
            else: mix.inputs[0].default_value = 1.0
            nt.links.new(tr.outputs[0], mix.inputs[1]); nt.links.new(em.outputs[0], mix.inputs[2])
            nt.links.new(mix.outputs[0], out.inputs['Surface'])
            if hasattr(m, 'surface_render_method'): m.surface_render_method = 'DITHERED'
            if hasattr(m, 'blend_method'):
                try: m.blend_method = 'HASHED'
                except Exception: pass

sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x = sc.render.resolution_y = PX
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'
try: sc.eevee.taa_render_samples = 32
except Exception: pass
world = bpy.data.worlds.new('w'); world.use_nodes = True; sc.world = world
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.0
cam_d = bpy.data.cameras.new('cam'); cam_d.type = 'ORTHO'; cam_d.ortho_scale = 2 * R
cam = bpy.data.objects.new('cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
cam_d.clip_start = 0.01; cam_d.clip_end = 4 * R + 10

tmp = OUT + '-tmp'
os.makedirs(tmp, exist_ok=True)
for mode in ('color', 'normal'):
    rewire(mode)
    sc.view_settings.view_transform = 'Standard' if mode == 'color' else 'Raw'
    sc.display_settings.display_device = 'sRGB'
    for pi, p in enumerate(PITCHES):
        for yi in range(YAW):
            th, ph = 2 * math.pi * yi / YAW, math.radians(p)
            d = Vector((math.sin(th) * math.cos(ph), -math.cos(th) * math.cos(ph), math.sin(ph)))  # yaw 0 = camera on -Y (glTF +Z, the model's front)
            cam.location = centre + d * (2 * R + 2)
            cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
            sc.render.filepath = os.path.join(tmp, f'{mode}_{pi}_{yi}.png')
            bpy.ops.render.render(write_still=True)

json.dump({'yaw': YAW, 'pitches': PITCHES, 'px': PX, 'radius': R, 'centre_h': centre.z - base.z, 'height': hi.z - lo.z,
           'width': max(hi.x - lo.x, hi.y - lo.y)}, open(OUT + '.json', 'w'))
print('IMPOSTOR_DONE', OUT, R)
