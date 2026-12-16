"""
Download Thunder City's traffic cars from Sketchfab (all CC-BY: free to use with credit to the creator).

  python3 scripts/vehicles/fetch_sketchfab.py [slot ...]

Needs SKETCHFAB_TOKEN in .env.local (Sketchfab → Settings → Password & API). Each model lands in its own folder,
~/RocklinData/cars/<slot>/source/, outside the project (downloads are large and untrusted). Credits for the
in-game attribution go to src/games/city/carCredits.json (shown in the pause menu).
"""
import json, os, pathlib, sys, urllib.request, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = pathlib.Path.home() / 'RocklinData' / 'cars'
CARS = {  # slot → Sketchfab model id
    'sedan': '236a5a6e2fa6420fbdf641f4800cd544',   # Toyota Camry 2020, ItsDiyor
    'hatch': 'ad0d925cb51040798d96f166db8c7f80',   # Toyota Prius 2020, ItsDiyor
    'suv': 'de74fe4e98004c92b1103947597d1b53',     # 2021 Toyota RAV4 Hybrid, tonielpro520
    'sports': '0eaa7a16796540f29461ddae05ecdeb3',  # Ford Mustang Shelby GT500, saitoyang
    'pickup': '096aa1ba46984eeeb196b75f4d213a0a',  # 2018 Ford F-150 Raptor, adrianaflak09 (the Tacoma shattered when simplified)
    'van': 'd7c438d0d2d64ce092e396fa802d7830',     # 2022 Kia Carnival, tonielpro520 (the Sienna was 80+ materials and fell apart)
    'taxi': '2429a825ff1646568e8e6e1453f9c501',    # 2001 Crown Victoria Taxi, haoliu95
    'police': '9166b13b6ae341f4bfc093edb71d74f4',  # Police car, jeandiz
    'plane': 'd1b15841c29c43d0862667300bad55a4',   # Cessna172, ioai25312
    'selva': 'e426a6e57b364b3fa6c29775c72cac05',   # Selva Hypercar concept, maxhordin (his own design)
    'goblin': '0a20e49ad5774d778567cb5c3f345786',  # Fictional supercar V12 Goblin, ollitei (his own design)
}

def token():
    for line in (ROOT / '.env.local').read_text().splitlines():
        if line.startswith('SKETCHFAB_TOKEN='): return line.split('=', 1)[1].strip()
    sys.exit('SKETCHFAB_TOKEN missing from .env.local')

def get(url, auth=None):
    h = {'User-Agent': 'model-fetch'}
    if auth: h['Authorization'] = f'Token {auth}'
    return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120)

def unzip_safely(zpath, dest):
    with zipfile.ZipFile(zpath) as z:
        for info in z.infolist():
            target = (dest / info.filename).resolve()
            if not str(target).startswith(str(dest.resolve())): raise ValueError(f'unsafe path in zip: {info.filename}')
        z.extractall(dest)

def main():
    tok = token()
    credits_path = ROOT / 'src' / 'games' / 'city' / 'carCredits.json'
    credits = json.loads(credits_path.read_text()) if credits_path.exists() else {}
    for slot in sys.argv[1:] or CARS:
        uid = CARS[slot]
        meta = json.load(get(f'https://api.sketchfab.com/v3/models/{uid}'))
        lic = meta.get('license') or {}
        if lic.get('slug') not in ('by', 'cc0'): sys.exit(f'{slot}: licence is {lic.get("label")}, not CC-BY/CC0; stopping')
        credits[slot] = {'title': meta['name'], 'author': meta['user']['displayName'] or meta['user']['username'],
                         'author_url': meta['user']['profileUrl'], 'url': meta['viewerUrl'], 'license': lic.get('label'),
                         'license_url': lic.get('url')}
        dl = json.load(get(f'https://api.sketchfab.com/v3/models/{uid}/download', tok))
        kind = 'glb' if 'glb' in dl else 'gltf'
        dest = OUT / slot / 'source'; dest.mkdir(parents=True, exist_ok=True)
        f = dest / ('model.glb' if kind == 'glb' else 'model.zip')
        with get(dl[kind]['url']) as r, open(f, 'wb') as fh:
            while chunk := r.read(1 << 20): fh.write(chunk)
        if kind == 'gltf': unzip_safely(f, dest); f.unlink()
        size = sum(p.stat().st_size for p in dest.rglob('*') if p.is_file())
        print(f'{slot}: {meta["name"]} by {credits[slot]["author"]} ({lic.get("label")}), {kind}, {size / 1e6:.1f} MB', flush=True)
    credits_path.write_text(json.dumps(credits, indent=1) + '\n')

main()
