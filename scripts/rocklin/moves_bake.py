"""
Fits motion clips from two free sets onto the game's people and packs them into one small file,
public/city/v1/people/moves.bin, read by src/games/city/moves.ts:

  - Microsoft Rocketbox (MIT): motion capture on the same skeleton (dumped from FBX by moves_dump.py)
  - Quaternius Universal Animation Library, Standard (CC0): game moves on another skeleton, carried over bone by bone

  python -I scripts/rocklin/moves_bake.py PLAYER.glb DUMP_DIR UAL1_Standard.glb OUT.bin

File: u32 header length, JSON header, then int16s. Each frame is the hips' offset from standing (3, 0.01 cm)
and one local rotation (4, /32767) for each bone in the clip's set ('body' or 'all', with the fingers).
"""
import json, struct, sys, os
import numpy as np

FPS = 20
BODY = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'L_Clavicle', 'L_UpperArm', 'L_Forearm', 'L_Hand',
        'R_Clavicle', 'R_UpperArm', 'R_Forearm', 'R_Hand', 'L_Thigh', 'L_Calf', 'L_Foot', 'L_Toe0', 'R_Thigh', 'R_Calf', 'R_Foot', 'R_Toe0']
FINGERS = [f'{s}_Finger{f}{k}' for s in 'LR' for f in range(5) for k in ('', '1', '2')]
ALL = BODY + FINGERS

# name: (source clip, from s, to s, loops, bones)
MS = { # _m and _f: men's and women's own recordings
    'run_m': ('m_run_fast_01', 0, None, True, 'body'), 'run_f': ('f_run_fast_01', 0, None, True, 'body'),
    'limp': ('m_run_injured', 0, None, True, 'body'),
    'sitDown': ('m_sit_down_chair_01', 0.3, 2.5, False, 'body'), 'standUp': ('m_sit_stand_up_chair_01', 0.2, 2.0, False, 'body'),
    'call_m': ('m_cell_phone_talk_01', 3.5, 9.5, True, 'all'), 'call_f': ('f_cell_phone_talk_01', 4.8, 10.5, True, 'all'),
    'look_m': ('m_idle_look_around_01', 0, None, False, 'body'), 'look_f': ('f_idle_look_around_01', 0, None, False, 'body'),
    'scratch_m': ('m_idle_scratch_head_01', 0, None, False, 'body'), 'scratch_f': ('f_idle_scratch_head_01', 0, None, False, 'body'),
    'stretch_m': ('m_idle_stretch_arms_01', 0, None, False, 'body'), 'stretch_f': ('f_idle_stretch_arms_01', 0, None, False, 'body'),
    'film_m': ('m_take_picture', 2.3, 4.0, True, 'all'), 'film_f': ('f_take_picture', 2.4, 4.6, True, 'all'),
    'listen_m': ('m_gestic_listen_neutral_02', 2, 8, True, 'body'), 'listen_f': ('f_gestic_listen_neutral_02', 2, 8, True, 'body'),
    'laugh_m': ('m_gestic_laugh_loud', 0.5, 5.5, False, 'body'), 'laugh_f': ('f_gestic_laugh_loud', 0.5, 5.5, False, 'body'),
    'work': ('m_work_table', 1, 8, True, 'body'), 'drink': ('m_drink_drinking', 3.2, 9.8, False, 'all'),
    'dance_m': ('m_dancing_neutral', 0, None, True, 'body'), 'dance_f': ('f_dancing_neutral', 0, None, True, 'body'),
}
UAL = {
    'jab': ('Punch_Jab', False, 'all'), 'cross': ('Punch_Cross', False, 'all'), 'reload': ('Pistol_Reload', False, 'all'),
    'aim': ('Pistol_Idle_Loop', True, 'all'), 'shoot': ('Pistol_Shoot', False, 'all'),
    'swim': ('Swim_Fwd_Loop', True, 'body'), 'tread': ('Swim_Idle_Loop', True, 'body'), 'drive': ('Driving_Loop', True, 'all'),
    'jump': ('Jump_Start', False, 'body'), 'land': ('Jump_Land', False, 'body'), 'hit': ('Hit_Chest', False, 'body'),
    'use': ('Interact', False, 'all'), 'grab': ('PickUp_Table', False, 'all'), 'dive': ('Roll', False, 'body'),
    'kneel': ('Fixing_Kneeling', False, 'all'), 'sprint': ('Sprint_Loop', True, 'body'), 'dance_x': ('Dance_Loop', True, 'body'),
}

# ------------------------------------------------------------------ rotations (x, y, z, w)
def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(np.asarray(a, float), -1, 0); bx, by, bz, bw = np.moveaxis(np.asarray(b, float), -1, 0)
    return np.stack([aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx, aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz], -1)
def qinv(q): return np.asarray(q, float) * np.array([-1, -1, -1, 1.0])
def qrot(q, v):
    q = np.asarray(q, float); v = np.asarray(v, float); u = q[..., :3]; w = q[..., 3:4]
    t = 2 * np.cross(u, v); return v + w * t + np.cross(u, t)
def unit(v): return v / np.linalg.norm(v)
def mat_q(m):
    w, x, y, z = 1 + m[0,0] + m[1,1] + m[2,2], 1 + m[0,0] - m[1,1] - m[2,2], 1 - m[0,0] + m[1,1] - m[2,2], 1 - m[0,0] - m[1,1] + m[2,2]
    k = int(np.argmax([w, x, y, z]))
    if k == 0: q = [m[2,1]-m[1,2], m[0,2]-m[2,0], m[1,0]-m[0,1], w]
    elif k == 1: q = [x, m[0,1]+m[1,0], m[0,2]+m[2,0], m[2,1]-m[1,2]]
    elif k == 2: q = [m[0,1]+m[1,0], y, m[1,2]+m[2,1], m[0,2]-m[2,0]]
    else: q = [m[0,2]+m[2,0], m[1,2]+m[2,1], z, m[1,0]-m[0,1]]
    q = np.array(q, float); return q / np.linalg.norm(q)
def slerp(a, b, t):
    d = np.sum(a * b, -1, keepdims=True); b = np.where(d < 0, -b, b); d = np.abs(d)
    q = a * (1 - t) + b * t # frames are close together: normalised lerp is exact enough
    return q / np.linalg.norm(q, axis=-1, keepdims=True)

# ------------------------------------------------------------------ glTF
def glb(path):
    b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]; j = json.loads(b[20:20+n]); B = b[28+n:]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; assert a['componentType'] == 5126 and 'byteStride' not in v
        k = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[a['type']]
        return np.frombuffer(B, np.float32, a['count']*k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(a['count'], k).astype(float)
    parent = {c: i for i, x in enumerate(j['nodes']) for c in x.get('children', [])}
    return j, acc, parent
def worlds(j, parent, T, R, S):
    """World rotation and position of every node, given local arrays (nodes, …)."""
    Q, P, K = {}, {}, {}
    def go(i):
        if i in Q: return
        if i not in parent: Q[i], P[i], K[i] = R[i], T[i], S[i]; return
        p = parent[i]; go(p)
        Q[i] = qmul(Q[p], R[i]); P[i] = P[p] + qrot(Q[p], T[i] * K[p]); K[i] = K[p] * S[i]
    for i in range(len(j['nodes'])): go(i)
    return Q, P
def rest(j):
    g = lambda k, d: [np.array(x.get(k, d), float) for x in j['nodes']]
    return g('translation', [0, 0, 0]), g('rotation', [0, 0, 0, 1]), g('scale', [1, 1, 1])

player, dump, ual, out = sys.argv[1:5]
PJ, _, PP = glb(player); Pid = {x.get('name', '').replace('Bip01 ', '').replace(' ', '_'): i for i, x in enumerate(PJ['nodes'])}
PQ, PW = worlds(PJ, PP, *rest(PJ))
par = {b: PJ['nodes'][PP[Pid[b]]]['name'].replace('Bip01 ', '').replace(' ', '_') for b in ALL} # local rotations are relative to these
BIP = PQ[Pid['Bip01']]

def pack(world, hips):
    """Local rotations (frames, bones, 4) and hip offsets in Bip01's own axes (cm)."""
    loc = np.stack([qmul(qinv(BIP if par[b] == 'Bip01' else world[par[b]]), world[b]) for b in ALL], 1)
    for k in range(1, len(loc)): loc[k] *= np.where(np.sum(loc[k] * loc[k-1], -1, keepdims=True) < 0, -1, 1)
    return loc, qrot(qinv(BIP), hips) * 100
def resample(world, hips, fps, t0, t1):
    n = len(hips); t1 = (n - 1) / fps if t1 is None else min(t1, (n - 1) / fps); m = max(2, int(round((t1 - t0) * FPS)) + 1)
    at = np.linspace(t0 * fps, t1 * fps, m); i = np.minimum(at.astype(int), n - 2); f = (at - i)[:, None]
    return {b: slerp(q[i], q[i+1], f) for b, q in world.items()}, hips[i] * (1 - f) + hips[i+1] * f, (t1 - t0)

clips, data, off = {}, [], 0
def add(name, world, hips, dur, loop, bones, src):
    global off
    loc, hp = pack(world, hips)
    if loop: # ease the last stretch into the first frame, so the loop has no jump
        gap = max(np.abs(hp[-1] - hp[0]).max() / 3, np.degrees(2 * np.arccos(np.clip(np.abs(np.sum(loc[-1] * loc[0], -1)), 0, 1))).max() / 6)
        if gap > 1:
            m = min(len(loc) // 3, 12)
            for k in range(m):
                w = ((k + 1) / m) ** 2 * (3 - 2 * (k + 1) / m); r = len(loc) - m + k
                loc[r] = slerp(loc[r], loc[0], w); hp[r] = hp[r] * (1 - w) + hp[0] * w
    n = len(ALL) if bones == 'all' else len(BODY)
    fr = np.concatenate([np.clip(np.round(hp * 100), -32767, 32767), np.round(loc[:, :n].reshape(len(loc), -1) * 32767)], 1).astype('<i2')
    clips[name] = {'o': off, 'n': len(fr), 'd': round(float(dur), 3), 'b': n, 'loop': loop}
    off += fr.size; data.append(fr.tobytes())
    print(f'{name:11s} {src:28s} {dur:5.2f}s {len(fr):4d} frames {fr.nbytes/1024:6.1f} KB')

# ------------------------------------------------------------------ Rocketbox: the same skeleton, so the same world rotations
YUP = np.array([-np.sin(np.pi/4), 0, 0, np.cos(np.pi/4)]) # Blender's z-up to glTF's y-up
for name, (src, t0, t1, loop, bones) in MS.items():
    d = json.load(open(os.path.join(dump, src + '.json'))); rot = np.array(d['rot']); at = {n.replace('Bip01 ', '').replace(' ', '_'): k for k, n in enumerate(d['bones'])}
    W = {b: qmul(YUP, rot[:, at[b]]) for b in ALL if b in at}
    for b in ALL:
        if b not in W: W[b] = qmul(W[par[b]], np.broadcast_to(rest(PJ)[1][Pid[b]], (len(rot), 4)))
    hips = qrot(YUP, np.array(d['pelvis'])); stand = 0.91945 if src[0] == 'f' else 0.89518
    hips = hips - np.array([0, stand, 0])
    if loop: hips[:, [0, 2]] -= np.linspace(0, 1, len(hips))[:, None] * (hips[-1] - hips[0])[[0, 2]] # running on the spot
    W, hips, dur = resample(W, hips, d['fps'], t0, t1)
    if name == 'sitDown': hips[:, [0, 2]] -= hips[-1, [0, 2]] # where the chair is: both are drawn at the seat
    if name == 'standUp': hips[:, [0, 2]] -= hips[0, [0, 2]]
    add(name, W, hips, dur, loop, bones, src)

# ------------------------------------------------------------------ Quaternius: another skeleton
UJ, uacc, UP = glb(ual); Uid = {x.get('name', ''): i for i, x in enumerate(UJ['nodes'])}
UT, UR, US = rest(UJ); UQ, UW = worlds(UJ, UP, UT, UR, US)
NAME = {'Pelvis': 'pelvis', 'Spine': 'spine_01', 'Spine1': 'spine_02', 'Spine2': 'spine_03', 'Neck': 'neck_01', 'Head': 'Head'}
for s in 'LR':
    e = '_' + s.lower()
    NAME.update({f'{s}_Clavicle': 'clavicle'+e, f'{s}_UpperArm': 'upperarm'+e, f'{s}_Forearm': 'lowerarm'+e, f'{s}_Hand': 'hand'+e,
                 f'{s}_Thigh': 'thigh'+e, f'{s}_Calf': 'calf'+e, f'{s}_Foot': 'foot'+e, f'{s}_Toe0': 'ball'+e})
    for f, nm in enumerate(['thumb', 'index', 'middle', 'ring', 'pinky']):
        for k in range(3): NAME[f'{s}_Finger{f}{["", "1", "2"][k]}'] = f'{nm}_0{k+1}{e}'
NEXT = {} # limbs are matched by where they point (the two sets were modelled with their arms at different heights)
for s in 'LR':
    NEXT.update({f'{s}_UpperArm': f'{s}_Forearm', f'{s}_Forearm': f'{s}_Hand', f'{s}_Hand': f'{s}_Finger2', f'{s}_Thigh': f'{s}_Calf', f'{s}_Calf': f'{s}_Foot'})
    for f in range(5): NEXT.update({f'{s}_Finger{f}': f'{s}_Finger{f}1', f'{s}_Finger{f}1': f'{s}_Finger{f}2', f'{s}_Finger{f}2': f'{s}_Finger{f}2'})
def basis(pos, b):
    s = b[0]; a, c = (b, NEXT[b]) if NEXT[b] != b else (b[:-1] + '1', b)
    p = unit(pos(c) - pos(a)); fwd = np.array([0, 0, 1.0])
    hint = fwd
    if 'Finger' in b: # fingers turn about the line across the knuckles
        hint = unit(pos(f'{s}_Finger1') - pos(f'{s}_Finger4'))
    h = unit(hint - p * np.dot(hint, p)); return np.stack([p, h, np.cross(p, h)], 1)
FIX = {}
for b in ALL:
    if b in NEXT:
        A = basis(lambda n: UW[Uid[NAME[n]]], b) @ basis(lambda n: PW[Pid[n]], b).T
        FIX[b] = qmul(qmul(qinv(UQ[Uid[NAME[b]]]), mat_q(A)), PQ[Pid[b]])
    else: FIX[b] = qmul(qinv(UQ[Uid[NAME[b]]]), PQ[Pid[b]])
leg = lambda W, I, n: np.linalg.norm(W[I[n('L_Thigh')]] - W[I[n('L_Calf')]]) + np.linalg.norm(W[I[n('L_Calf')]] - W[I[n('L_Foot')]])
K = leg(PW, Pid, lambda n: n) / leg(UW, Uid, lambda n: NAME[n])
print('leg length ratio', round(K, 3))
idle0 = None
for name, (src, loop, bones) in [('_idle', ('Idle_Loop', True, 'body'))] + list(UAL.items()):
    an = next(a for a in UJ['animations'] if a['name'] == src)
    dur = max(uacc(s['input'])[-1, 0] for s in an['samplers']); n = int(round(dur * 30)) + 1; tt = np.linspace(0, dur, n)
    T = [np.broadcast_to(v, (n, 3)).copy() for v in UT]; R = [np.broadcast_to(v, (n, 4)).copy() for v in UR]
    for c in an['channels']:
        s = an['samplers'][c['sampler']]; x = uacc(s['input'])[:, 0]; v = uacc(s['output']); k = c['target']['node']; path = c['target']['path']
        if path == 'scale': continue
        if len(x) == 1: val = np.repeat(v, n, 0)
        else:
            i = np.clip(np.searchsorted(x, tt, 'right') - 1, 0, len(x) - 2); f = np.clip((tt - x[i]) / (x[i+1] - x[i]), 0, 1)[:, None]
            if s.get('interpolation') == 'STEP': f = np.zeros_like(f)
            val = slerp(v[i], v[i+1], f) if path == 'rotation' else v[i] * (1 - f) + v[i+1] * f
        (R if path == 'rotation' else T)[k] = val
    Q, P = worlds(UJ, UP, T, R, US)
    W = {b: qmul(np.broadcast_to(Q[Uid[NAME[b]]], (n, 4)), FIX[b]) for b in ALL}
    hips = P[Uid['pelvis']] * K
    if idle0 is None: idle0 = hips.mean(0); continue
    hips = hips - idle0
    W, hips, dur = resample(W, hips, 30, 0, None)
    add(name, W, hips, dur, loop, bones, src)

head = json.dumps({'fps': FPS, 'bones': ALL, 'clips': clips}, separators=(',', ':')).encode(); head += b' ' * (-(len(head) + 4) % 4)
open(out, 'wb').write(struct.pack('<I', len(head)) + head + b''.join(data))
print('TOTAL', round(os.path.getsize(out) / 1024), 'KB')
