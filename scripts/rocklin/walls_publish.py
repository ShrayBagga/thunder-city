"""
Walls, last step — copies the rebuilt blocks the live game needs into public/: only the files the blocks name, in a new
folder per release (they are cached for a year), and the list of them in public/walls/index.json (never cached).

  python3 scripts/rocklin/walls_publish.py <release, e.g. 2026-12-03>      then build and deploy hosting
"""
import json, os, re, shutil, sys
REL = sys.argv[1]; assert re.fullmatch(r'[\w-]+', REL)
PUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public'); SRC = os.path.expanduser('~/RocklinData/walls/game'); ALL = os.path.join(PUB, 'city', 'v1', 'walls'); OUT = os.path.join(ALL, REL)
shutil.rmtree(ALL, ignore_errors=True); os.makedirs(OUT); os.makedirs(os.path.join(PUB, 'walls'), exist_ok=True)
refs = [r for r in json.load(open(os.path.join(SRC, 'index.json'))) if 'order' in json.load(open(os.path.join(SRC, r['url'])))['ground']]      # blocks in today's format
files = {f'grain_{g}.webp' for g in ('stucco', 'tile', 'soil', 'grit', 'fence')}
for r in refs:
    D = json.load(open(os.path.join(SRC, r['url']))); n = len(D['ground']['tiles'])
    files |= {r['url'], *D['pages'], *D['lite'], *([D['roofs']['map']] if D['roofs'] else []), *(f"{D['name']}{v}_g{k}.webp" for v in ('', '_lite') for k in range(n))}
for f in files: shutil.copyfile(os.path.join(SRC, f), os.path.join(OUT, f))
json.dump([{**r, 'url': f"{REL}/{r['url']}"} for r in sorted(refs, key=lambda r: r['url'])], open(os.path.join(PUB, 'walls', 'index.json'), 'w'), separators=(',', ':'))
print(len(refs), 'blocks,', len(files), 'files,', round(sum(os.path.getsize(os.path.join(OUT, f)) for f in files) / 1e6), 'MB')
