"""
Famous places everywhere in the US, from Wikidata (CC0) → public/city/v1/sights/<lat>_<lon>.json, one per 4° cell:
[[name, lat, lon, fame], …], the most famous first. Fame: in how many languages' Wikipedias it has an article.
Every spot keeps its best ones: at least five within 40 km wherever five exist.
The table comes from QLever (see QUERY below):
  curl -H 'Accept: text/tab-separated-values' --data-urlencode query@q.rq https://qlever.dev/api/wikidata -o ~/RocklinData/wikidata-us-places.tsv
"""
import collections, json, math, pathlib, re, shutil
QUERY = """SELECT ?item ?label ?coord ?links (GROUP_CONCAT(DISTINCT ?t; separator="|") AS ?types) (SAMPLE(?end) AS ?gone) (SAMPLE(?d) AS ?desc) WHERE {
  ?item wdt:P17 wd:Q30 ; wdt:P625 ?coord ; wikibase:sitelinks ?links ; rdfs:label ?label ; wdt:P31 ?type . ?type rdfs:label ?t .
  OPTIONAL { ?item wdt:P576|wdt:P582|wdt:P3999 ?end } OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
  FILTER(LANG(?label) = "en") FILTER(LANG(?t) = "en") FILTER(?links >= 1) } GROUP BY ?item ?label ?coord ?links"""
YES = re.compile(r'\b(arena|stadium|museum|tower|skyscraper|bridge|park|landmark|monument|memorial|theat(re|er)|opera house|concert hall|venue|casino|resort|hotel|building|plaza|square|pier|garden|zoo|aquarium|observatory|cathedral|basilica|church building|mosque|synagogue|temple|university|college|railway station|union station|terminal|airport|dam|lake|beach|mountain|volcano|waterfall|canyon|shopping (mall|center)|house|mansion|palace|castle|fort|public library|market|ballpark|race track|speedway|amusement|roller coaster|theme park|statue|sculpture|lighthouse|ship museum|museum ship|battlefield|national (historic|park|monument|memorial|seashore|forest)|tourist attraction|ski area|boardwalk|capitol|courthouse|city hall|high school|island|cave|desert|hot spring|geyser|natural arch|butte|space center|spaceport|film studio|ferris wheel|fountain|cemetery|town square|wall street|street|avenue)\b', re.I)
NO = re.compile(r'\b(city|cities|town|village|human settlement|county|municipality|borough|census|neighbou?rhood|unincorporated|township|state of|territory|event|murder|shooting|attack|attacks|accident|disaster|company|business|enterprise|organi[sz]ation|newspaper|television|radio|team|club|band|airline|brand|ship class|shipwreck|aircraft|locomotive|river|stream|creek|bay|strait|reservoir of|school district|metropolitan|region|congressional|prison|jail|concentration|internment|fire|earthquake|explosion|protest|riot|battle$|war|demolished|destroyed|former (?!church|factory)|proposed|cancelled|unfinished|nuclear|landfill|military unit|air force base|naval|army|metro station|subway station|street intersection of|freeway|highway|interstate|road$|state highway|railway line|tunnel|residential|gated|film|crossing)\b', re.I)
NAME_NO = re.compile(r'\b(shooting|attack|murder|riot|fire of|Inc\.|LLC|Historic District|County|Residential|Murders?|Crash|Center for|School of|Department|Office|Bank of|Bombing|U\.?S\.? Post Office|Route \d|Interstate|Agency|Association|Council|Senate|House of Representatives|Academy of|Institution|University of .* System|Street Fair|Erotic|Sex|Adult|Strip Club|Cannabis|Dispensary|Brothel|Ranch Brothel|Gentlemen|Headquarters$|Society|Circuit)\b|\d{3,} |System$')
rows = []
for line in (pathlib.Path.home() / 'RocklinData/wikidata-us-places.tsv').open(encoding='utf8'):
    p = line.rstrip('\n').split('\t')
    if len(p) < 7 or p[5]: continue
    m = re.match(r'POINT\((-?[\d.]+) (-?[\d.]+)\)', p[2])
    if not m: continue
    lon, lat = float(m[1]), float(m[2]); name = re.sub(r' \([^)]*\)$', '', re.match(r'"(.*)"@', p[1])[1].replace('\\"', '"')); types = p[4].strip('"')
    kinds = types.split('|'); links = int(p[3])
    desc = p[6].lower()
    if re.search(r'\b(sex|erotic|adult|brothel|strip club|cannabis|leather|cemetery for)\b', desc + types, re.I) or name.startswith('http') or len(name) > 46 or NAME_NO.search(name) or re.search(r'\b(former|demolished|defunct|destroyed|razed|proposed)\b', desc): continue
    good = [k for k in kinds if YES.search(k) and not NO.search(k)]
    if not good: continue
    if any(re.search(r'\b(city|town|census|charter city|human settlement|county|neighbou?rhood|borough|village)\b', k, re.I) for k in kinds) and not any(re.search('square|plaza|landmark|attraction|street', k, re.I) for k in kinds): continue
    score = links * (0.55 if all(re.search(r'univers|college|school|librar|campus', k, re.I) for k in good) else 0.6 if all(re.search(r'airport|station|island|lake|mountain', k, re.I) for k in good) else 1)
    if any(re.search(r'(city|town|borough|village) (in|of) the United States|county seat|big city|census-designated', k) for k in kinds): continue
    rows.append((score, name, round(lat, 5), round(lon, 5)))
# Rocklin's own, known better here than on Wikipedia
ROCKLIN = [('Rocklin High School', 38.81353, -121.25226), ('Quarry Park Adventures', 38.78841, -121.23571), ('Sierra College', 38.79444, -121.21056), ('Jessup University', 38.82009, -121.29249),
           ('Whitney High School', 38.8356, -121.28653), ('Johnson-Springview Park', 38.79131, -121.24648), ('Rocklin Commons', 38.80254, -121.20843), ('Rocklin History Museum', 38.79052, -121.2348),
           ('Whitney Oaks Golf Club', 38.82792, -121.24037), ('Twin Oaks Park', 38.80985, -121.26213)]
rows = [r for r in rows if not (38.76 < r[2] < 38.845 and -121.32 < r[3] < -121.19 and re.search('Sierra College|Jessup|Rocklin High', r[1]))] + [(40 - i, *r) for i, r in enumerate(ROCKLIN)]
rows.sort(key=lambda r: -r[0])
seen, uniq = set(), []
for r in rows:
    k = (r[1].lower(), round(r[2], 1), round(r[3], 1))
    if k not in seen: seen.add(k); uniq.append(r)
# keep one if few better ones are close: 14 within 2 km, or 6 within 25 km
grid = collections.defaultdict(list); keep = []
for s, n, la, lo in uniq:
    g = (int(la // .25), int(lo // .25)); kx = 111.3 * math.cos(math.radians(la)); d2 = d25 = same = 0
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            for a, b in grid[(g[0] + i, g[1] + j)]:
                d = math.hypot((a - la) * 110.6, (b - lo) * kx); d2 += d < 2; d25 += d < 25; same += d < 0.04
    if same or (d2 >= 14 or s < 4) and d25 >= 8: continue
    grid[g].append((la, lo)); keep.append((s, n, la, lo))
out = pathlib.Path(__file__).resolve().parents[2] / 'public/city/v1/sights'; shutil.rmtree(out, ignore_errors=True); out.mkdir()
cells = collections.defaultdict(list)
for s, n, la, lo in keep: cells[(math.floor(la / 4) * 4, math.floor(lo / 4) * 4)].append([n, la, lo, round(s)])
for (a, b), l in cells.items(): (out / f'{a}_{b}.json').write_text(json.dumps(l, separators=(',', ':'), ensure_ascii=False))
print(len(uniq), 'places,', len(keep), 'kept,', len(cells), 'cells,', sum(f.stat().st_size for f in out.iterdir()) // 1000, 'KB, biggest', max(f.stat().st_size for f in out.iterdir()) // 1000)
P = dict(TimesSq=(40.758, -73.985), SF=(37.7936, -122.3965), LA=(34.0485, -118.2555), Vegas=(36.1126, -115.1728), Chicago=(41.8835, -87.6275), DC=(38.8936, -77.0215), Boston=(42.3555, -71.062), Seattle=(47.6085, -122.3375), Miami=(25.782, -80.1315), NewOrleans=(29.9565, -90.066), Honolulu=(21.2785, -157.829), Denver=(39.7475, -104.994), Nebraska=(41.5, -99.9), Sacramento=(38.5766, -121.4934), Rocklin=(38.802, -121.2565), Nevada=(40.5, -117.0))
for k, (la, lo) in P.items():
    for km in (4, 12, 40, 100):
        l = [(s, n) for s, n, a, b in keep if math.hypot((a - la) * 110.6, (b - lo) * 111.3 * math.cos(math.radians(la))) < km]
        if len(l) >= 6: break
    print(f'{k} <{km} km:', ' · '.join(n for s, n in l[:14]))
