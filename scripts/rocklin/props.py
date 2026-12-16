"""Game versions of Poly Haven (CC0) props: joined, decimated to a triangle budget, textures down to 512 px.

  blender -b --python scripts/rocklin/props.py -- <model.gltf> <out.glb> <max_tris>
"""
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, MAXT = argv[0], argv[1], int(argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
if tris > MAXT:
    m = ob.modifiers.new('dec', 'DECIMATE'); m.ratio = MAXT / tris
    bpy.ops.object.modifier_apply(modifier='dec')
for img in bpy.data.images:
    if img.size[0] > 512: img.scale(512, max(1, int(512 * img.size[1] / img.size[0])))
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_image_format='JPEG', export_yup=True, use_selection=False)
print('PROP_DONE', OUT, tris, '->', sum(len(p.vertices) - 2 for p in ob.data.polygons))
