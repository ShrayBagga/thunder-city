"""
Build Thunder City's realistic traffic cars: downloaded models (fetch_sketchfab.py) → prep_car.py in Blender →
gltfpack, into public/city/v1/cars4/<kind>.glb (near, ~60k triangles) and <kind>_far.glb (~6k, for distant cars).

  python3 scripts/vehicles/build_cars.py [kind ...]

Needs Blender on the PATH and npx (gltfpack comes from npm). Check renders land next to each prepared model in
~/RocklinData/cars/<kind>/out/.
"""
import json, pathlib, re, struct, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
CARS = pathlib.Path.home() / 'RocklinData' / 'cars'
OUT = ROOT / 'public' / 'city' / 'v1' / 'cars4'
NEAR, FAR = 60000, 6000
CLOSE = {'selva': 110000}  # seen from a metre away in its garage, and only ever one or two at once
SIMPLE = {'selva': 24000}  # half of it is that honeycomb: at 6,000 nothing's left for the bodywork
SPEC_GLOSS = {'goblin': ['--paint', '60,128,26', '--solid', 'car_glass', '--cover', 'car_body:0.0391,0.1406,0.0674,0.1973=3a3a3c;0.1514,0.1406,0.2295,0.2383=0a0a0a;0.1543,0.1484,0.2256,0.2305=plate;0.1836,0.4922,0.2051,0.5234=0a0a0a']}  # older materials, converted first
SETTINGS = {  # per-model fixes: which material is the paint, real length (m), parts to drop
    'sedan': ['--plate', 'metal_white'],  # its plate read "ItsDiyor"
    'hatch': ['--plate', 'metal_white'],
    'suv': ['--paint', 'silver_sky_metallic', '--plate', 'philippine_license_plate_recovered', '--plateflip'],
    'sports': [],
    'pickup': ['--turn', '-90'],  # its front pointed backwards
    'van': ['--paint', 'carro_pintura', '--glass', 'carro_vidros', '--length', '5.16', '--dropmat', 'carro_interno'],
    'taxi': ['--paint', 'none', '--length', '5.39'],
    'police': ['--paint', 'none', '--length', '5.3'],
    'selva': ['--length', '4.6', '--dropmat', 'LicensePlate', '--matte', 'plastic_black', '--unbadge', '14.3,15.2,0.4,6.4,7;-23.1,-22.8,0.4,6.6,7.6'],  # its engine grille: half a million triangles of honeycomb
    'goblin': ['--turn', '-90', '--length', '4.65', '--paint', 'paint', '--glass', 'none', '--dropmat', 'car_shadow,clearcoat', '--unbadge', '21.3,21.5,0.45,3,3.9;-22.4,-21.9,0.6,6.8,7.8'],  # a floor shadow, and a shine shell (our paint has its own)
}

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode: sys.exit(f'failed: {" ".join(map(str, cmd))}\n{r.stdout[-2000:]}\n{r.stderr[-2000:]}')
    return r.stdout

def triangles(glb):
    b = glb.read_bytes(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n])
    return sum(j['accessors'][p['indices']]['count'] // 3 for m in j['meshes'] for p in m['primitives'] if 'indices' in p)

OUT.mkdir(parents=True, exist_ok=True)
for kind in sys.argv[1:] or SETTINGS:
    d = CARS / kind / 'out'; d.mkdir(parents=True, exist_ok=True)
    prepared = d / f'{kind}.glb'
    src = CARS / kind / 'source/model.glb'
    if kind in SPEC_GLOSS:
        run([str(pathlib.Path.home() / 'RocklinData/tools/geo/venv/bin/python'), '-I', str(ROOT / 'scripts/vehicles/spec_gloss.py'), str(src), str(d / 'metal.glb'), *SPEC_GLOSS[kind]])
        src = d / 'metal.glb'
    log = run(['blender', '-b', '--python', str(ROOT / 'scripts/vehicles/prep_car.py'), '--', str(src),
               str(prepared), '--render', str(d / 'check.png'), *SETTINGS[kind]])
    line = next(l for l in log.splitlines() if l.startswith('PREP'))
    tris = int(re.search(r'→ ([\d,]+) tris', line).group(1).replace(',', ''))
    pack = lambda name, target, extra: run(['npx', '-y', 'gltfpack@0.25.0', '-i', str(prepared), '-o', str(OUT / name), '-cc', '-km',
                                            '-si', f'{min(1.0, target / tris):.4f}', *extra])
    near = CLOSE.get(kind, NEAR)
    # near: the careful simplifier, unless it stalls far over budget (fragmented models); aggressive mode can shatter
    # bodywork, so it's the fallback, not the default
    pack(f'{kind}.glb', near, [])
    if triangles(OUT / f'{kind}.glb') > 2 * near: pack(f'{kind}.glb', near, ['-sa'])
    pack(f'{kind}_far.glb', SIMPLE.get(kind, FAR), ['-sa'])
    sizes = ', '.join(f'{p.name} {p.stat().st_size / 1e6:.1f} MB' for p in (OUT / f'{kind}.glb', OUT / f'{kind}_far.glb'))
    print(f'{line[:140]} | {sizes}', flush=True)
