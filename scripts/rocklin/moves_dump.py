"""
Reads Rocketbox motion clips (FBX) in Blender and writes every body bone's world rotation, frame by frame, plus where
the pelvis is, for moves_bake.py. No avatar is needed: the clips use the same skeleton as the game's people.

  blender -b --python scripts/rocklin/moves_dump.py -- OUT_DIR CLIP.fbx [CLIP.fbx ...]
"""
import bpy, sys, os, json
args = sys.argv[sys.argv.index('--') + 1:]
out, files = args[0], args[1:]
os.makedirs(out, exist_ok=True)
for f in files:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=f)
    arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
    act = arm.animation_data.action
    s, e = (int(round(x)) for x in act.frame_range)
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    names = [b.name for b in arm.pose.bones if b.name.startswith('Bip01')]
    rot, pos = [], []
    for k in range(s, e + 1):
        bpy.context.scene.frame_set(k)
        M = arm.matrix_world
        row = []
        for n in names:
            q = (M @ arm.pose.bones[n].matrix).to_quaternion()
            row.append([round(v, 6) for v in (q.x, q.y, q.z, q.w)])
        rot.append(row)
        pos.append([round(v, 5) for v in (M @ arm.pose.bones['Bip01 Pelvis'].matrix).to_translation()])
    name = os.path.basename(f).replace('.max.fbx', '')
    json.dump({'name': name, 'fps': fps, 'bones': names, 'rot': rot, 'pelvis': pos}, open(os.path.join(out, name + '.json'), 'w'))
    print('DUMPED', name, 'frames', e - s + 1, 'fps', fps, 'pelvis', pos[0], pos[-1])
