/** Famous places all over the US (scripts/usa/sights.py: Wikidata, CC0), in files of 4° by 4°. */
import { CITY } from './assets';

export interface Sight { name: string; lat: number; lon: number }
type Row = [name: string, lat: number, lon: number, fame: number];

const cells = new Map<string, Promise<Row[]>>();
function cell(a: number, b: number) {
  const k = `${a * 4}_${b * 4}`;
  let p = cells.get(k);
  if (!p) cells.set(k, (p = fetch(`${CITY}sights/${k}.json`).then((r) => (r.ok ? (r.json() as Promise<Row[]>) : [])).catch(() => { cells.delete(k); return []; })));
  return p;
}

/** The most famous places round (lat, lon), best first: those within walking or driving distance, at least five if five can be found. */
export async function sightsNear(lat: number, lon: number, most = 14): Promise<Sight[]> {
  const kx = 111.3 * Math.cos((lat * Math.PI) / 180), R = 45, ids = new Set<string>();
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) ids.add(`${Math.floor((lat + (i * R) / 110.6) / 4)},${Math.floor((lon + (j * R) / kx) / 4)}`);
  const rows = (await Promise.all([...ids].map((s) => { const [a, b] = s.split(','); return cell(+a, +b); }))).flat().sort((p, q) => q[3] - p[3]);
  let out: Row[] = [];
  for (const km of [5, 12, 25, R]) {
    out = rows.filter((r) => Math.hypot((r[1] - lat) * 110.6, (r[2] - lon) * kx) < km);
    if (out.length >= 5) break;
  }
  return out.slice(0, most).map(([name, la, lo]) => ({ name, lat: la, lon: lo }));
}
