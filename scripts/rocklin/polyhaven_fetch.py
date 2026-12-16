"""Fetch Poly Haven (CC0) models as glTF 1k into scripts/rocklin/raw/polyhaven/<asset>/ (never shipped as-is)."""
import json, os, sys, urllib.request
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'raw', 'polyhaven')
UA = {'User-Agent': 'thunder-city-asset-fetch'}
def get(url): return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()
for a in sys.argv[1:]:
    d = json.loads(get(f'https://api.polyhaven.com/files/{a}'))['gltf']['1k']['gltf']
    base = os.path.join(OUT, a); os.makedirs(base, exist_ok=True)
    files = [(os.path.basename(d['url']), d['url'])] + [(k, v['url']) for k, v in d.get('include', {}).items()]
    for rel, url in files:
        p = os.path.normpath(os.path.join(base, rel))
        assert p.startswith(base)
        if os.path.exists(p): continue
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, 'wb').write(get(url))
    print(a, 'ok')
