"""
Every US runway a small plane can use, from OurAirports (public domain) → public/city/v1/airports.json:
[[name, big?, [lat, lon, lat, lon of the two ends, …]], …]
  curl -O https://davidmegginson.github.io/ourairports-data/{airports,runways}.csv && python3 scripts/usa/airports.py <folder>
"""
import csv, json, math, pathlib, sys
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(__file__).resolve().parents[2] / 'public/city/v1/airports.json'
HARD = ('ASP', 'CON', 'PEM', 'BIT', 'PAV', 'MAC', 'TAR')
A = {r['id']: r for r in csv.DictReader(open(src / 'airports.csv')) if r['iso_country'] == 'US' and r['type'] in ('small_airport', 'medium_airport', 'large_airport')}
runs = {}
for r in csv.DictReader(open(src / 'runways.csv')):
    if r['airport_ref'] not in A or r['closed'] == '1' or not r['surface'].upper().startswith(HARD): continue
    ft = float(r['length_ft'] or 0)
    if ft < 1800: continue
    try: e = [float(r[k]) for k in ('le_latitude_deg', 'le_longitude_deg', 'he_latitude_deg', 'he_longitude_deg')]
    except ValueError: continue
    m = math.hypot((e[2] - e[0]) * 110600, (e[3] - e[1]) * 111320 * math.cos(math.radians(e[0])))
    if abs(m - ft * 0.3048) > 250: continue  # ends in the wrong place
    runs.setdefault(r['airport_ref'], []).append((ft, e))
rows = []
for i, l in runs.items():
    l.sort(reverse=True); big = A[i]['type'] != 'small_airport'
    rows.append([A[i]['name'], int(big), [round(v, 5) for _, e in l[:3 if big else 1] for v in e]])
out.write_text(json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
print(len(rows), 'airports', out.stat().st_size // 1000, 'KB')
