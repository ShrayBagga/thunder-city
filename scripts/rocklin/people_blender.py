import bpy,sys,os,glob
args=sys.argv[sys.argv.index('--')+1:]
mode=args[0]
def reset(): bpy.ops.wm.read_factory_settings(use_empty=True)
if mode=='avatar':
    src,out,ratio,tex=args[1],args[2],float(args[3]),int(args[4])
    reset()
    bpy.ops.import_scene.fbx(filepath=src)
    texdir=os.path.join(os.path.dirname(os.path.dirname(src)),'Textures')
    for o in list(bpy.data.objects):
        if o.type=='EMPTY': bpy.data.objects.remove(o)
    mesh=[o for o in bpy.data.objects if o.type=='MESH']
    for o in mesh:
        for i,m in enumerate(o.data.materials):
            key=m.name.split('_',1)[1] if '_' in m.name else m.name   # body/head/opacity
            pref=m.name.split('_',1)[0]
            cands=glob.glob(os.path.join(texdir,f'{pref}_{key}_color.tga')) or glob.glob(os.path.join(texdir,f'*_{key}_color.tga'))
            nm=bpy.data.materials.new(m.name); nm.use_nodes=True
            nt=nm.node_tree; bs=nt.nodes['Principled BSDF']
            bs.inputs['Roughness'].default_value=0.75
            if cands:
                img=bpy.data.images.load(cands[0])
                s=tex if key!='opacity' else tex//2
                img.scale(s,s)
                t=nt.nodes.new('ShaderNodeTexImage'); t.image=img
                nt.links.new(t.outputs['Color'],bs.inputs['Base Color'])
                if key=='opacity':
                    nt.links.new(t.outputs['Alpha'],bs.inputs['Alpha'])
                    nm.blend_method='CLIP' if hasattr(nm,'blend_method') else None
            else: print('NO TEX',m.name)
            o.data.materials[i]=nm
        if ratio<1:
            bpy.context.view_layer.objects.active=o
            md=o.modifiers.new('dec','DECIMATE'); md.ratio=ratio
            # decimate must come before the armature modifier
            while o.modifiers.find('dec')>0: bpy.ops.object.modifier_move_up(modifier='dec')
            bpy.ops.object.modifier_apply(modifier='dec')
        print('MESH',o.name,len(o.data.polygons))
    for a in list(bpy.data.actions): bpy.data.actions.remove(a)
    bpy.ops.export_scene.gltf(filepath=out,export_format='GLB',export_animations=False,export_image_format='WEBP',export_image_quality=80,export_normals=True,export_tangents=False,export_morph=False)
elif mode=='anims':
    out=args[1]; files=args[2:]
    reset()
    keep=None
    for f in files:
        before=set(bpy.data.objects)
        bpy.ops.import_scene.fbx(filepath=f)
        new=[o for o in bpy.data.objects if o not in before]
        arm=[o for o in new if o.type=='ARMATURE'][0]
        act=arm.animation_data.action
        name=os.path.basename(f).replace('.max.fbx','')
        act.name=name; act.use_fake_user=True
        print('ACT',name,act.frame_range)
        if keep is None:
            keep=arm
            for o in new:
                if o is not arm: bpy.data.objects.remove(o)
        else:
            for o in new: bpy.data.objects.remove(o)
    for a in list(bpy.data.actions):
        if '|' in a.name: bpy.data.actions.remove(a)
    keep.animation_data.action=None
    tr=keep.animation_data.nla_tracks
    for a in bpy.data.actions:
        t=tr.new(); t.name=a.name; t.strips.new(a.name,int(a.frame_range[0]),a)
    bpy.ops.export_scene.gltf(filepath=out,export_format='GLB',export_animations=True,export_animation_mode='NLA_TRACKS',export_force_sampling=True,export_frame_step=1,export_optimize_animation_size=True)
