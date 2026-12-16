"""
Bakes Rocketbox mocap clips onto an avatar's own skeleton, so the exported
rotations are exactly what Blender shows (the plain FBX -> glTF path broke the
right knee). Horizontal travel is removed, vertical bob is kept.

  blender -b --python scripts/rocklin/anims_blender.py -- AVATAR.fbx OUT.glb CLIP.fbx [CLIP.fbx ...]
"""
import bpy, sys, os
args = sys.argv[sys.argv.index('--') + 1:]
avatar, out, clips = args[0], args[1], args[2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=avatar)
av = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
for o in list(bpy.data.objects):
    if o is not av: bpy.data.objects.remove(o)
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
for f in clips:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=f)
    new = [o for o in bpy.data.objects if o not in before]
    src = [o for o in new if o.type == 'ARMATURE'][0]
    s, e = (int(x) for x in src.animation_data.action.frame_range)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = av
    av.select_set(True)
    bpy.ops.object.mode_set(mode='POSE')
    for pb in av.pose.bones:
        if pb.name not in src.pose.bones: continue
        c = pb.constraints.new('COPY_ROTATION'); c.target = src; c.subtarget = pb.name
        if pb.parent is None:
            l = pb.constraints.new('COPY_LOCATION'); l.target = src; l.subtarget = pb.name
            l.use_x = False; l.use_y = False  # Blender is Z-up: drop horizontal travel, keep the bob
    bpy.ops.pose.select_all(action='SELECT')
    bpy.ops.nla.bake(frame_start=s, frame_end=e, only_selected=True, visual_keying=True,
                     clear_constraints=True, use_current_action=False, bake_types={'POSE'})
    act = av.animation_data.action
    act.name = os.path.basename(f).replace('.max.fbx', '')
    act.use_fake_user = True
    av.animation_data.action = None
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in new: bpy.data.objects.remove(o)
    print('BAKED', act.name, s, e)
for a in list(bpy.data.actions):
    if '|' in a.name: bpy.data.actions.remove(a)
bpy.ops.object.select_all(action='DESELECT'); av.select_set(True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_animations=True,
                          export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_step=2, export_optimize_animation_size=True)
