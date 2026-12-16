/**
 * A trained street splat (Brush .ply, COLMAP frame) → a compressed .spz for Thunder City, plus its entry in
 * scripts/rocklin/raw/splats/index.json (dev; the live list is public/splats/index.json, see streetSplats.ts).
 *
 *   node scripts/rocklin/splat_to_game.mjs <pilot dir> <input.ply> <name> [radius_m=110]
 *
 * The scene stays in its own (COLMAP) frame and the index entry carries the pilot's alignment matrix (column-major
 * 4×4, COLMAP world → game: x east, y up, z south, 10 units per metre), which the game applies to the mesh. Rotating the
 * points into game coordinates here, as this script did until 2026-11-30, scrambled the scene's view-dependent colour
 * (the colours that change with viewing angle were not turned with it): buildings vanished, pines turned to ghosts,
 * kerbs smeared. Nothing is cropped either: the trees, poles and hills past the street are the scene's backdrop.
 *
 * radius: where the scene replaces Google's map (and gets its floor), around the centre of the photos.
 */
import fs from 'node:fs';
import path from 'node:path';
import { transcodeSpz } from '@sparkjsdev/spark';

const [dir, input, name, radiusArg] = process.argv.slice(2);
const radius = Number(radiusArg || 110) * 10;
// align_game.json = align.json tilted onto the lidar ground (the first alignment left the boulevard 2.2° off level:
// the scene's road floated up to 2.9 m over where the game's people and cars stand), when present
const alignFile = fs.existsSync(path.join(dir, 'align_game.json')) ? 'align_game.json' : 'align.json';
const matrix = JSON.parse(fs.readFileSync(path.join(dir, alignFile), 'utf8')).matrix; // column-major

// the captured street: centre = mean of the photo positions (game coords)
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
const LAT0 = 38.802, LON0 = -121.2565, KX = 111320 * Math.cos((LAT0 * Math.PI) / 180) * 10, KY = 110574 * 10;
let cx = 0, cz = 0, n = 0;
for (const v of Object.values(meta)) { const [lon, lat] = v.computed_geometry.coordinates; cx += (lon - LON0) * KX; cz += -(lat - LAT0) * KY; n++; }
cx = Math.round(cx / n); cz = Math.round(cz / n);

// SPZ positions are 24-bit fixed point: with f fractional bits they reach ±2^(23-f). Use the finest that fits.
const fileBytes = new Uint8Array(fs.readFileSync(input));
const head = new TextDecoder().decode(fileBytes.subarray(0, 4096));
const hdrEnd = head.indexOf('end_header\n') + 'end_header\n'.length;
const props = [...head.slice(0, hdrEnd).matchAll(/^property (\w+) (\w+)$/gm)].map((p) => p[2]);
if (!/^property float/m.test(head) || /^property (?!float)/m.test(head.slice(0, hdrEnd))) throw new Error('expected an all-float .ply');
const count = Number(/element vertex (\d+)/.exec(head)[1]);
const dv = new DataView(fileBytes.buffer, fileBytes.byteOffset + hdrEnd);
const [ix, iy, iz] = ['x', 'y', 'z'].map((k) => props.indexOf(k));
let ext = 0;
for (let i = 0; i < count; i++) for (const k of [ix, iy, iz]) ext = Math.max(ext, Math.abs(dv.getFloat32((i * props.length + k) * 4, true)));
const fractionalBits = Math.min(16, Math.floor(23 - Math.log2(ext * 1.05)));

const out = await transcodeSpz({
  inputs: [{ fileBytes, fileType: 'ply', pathOrUrl: input }],
  maxSh: Number(process.env.SPZ_SH ?? 3), // light versions use less view-dependent colour
  version: 3, // finer rotations than v2
  fractionalBits,
  opacityThreshold: 0, // faint points add up (tree crowns are made of them)
});
const outDir = path.join(path.dirname(new URL(import.meta.url).pathname), 'raw', 'splats');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `${name}.spz`), out.fileBytes);
const indexPath = path.join(outDir, 'index.json');
const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : [];
const entry = { url: `${name}.spz`, centre: [cx, cz], radius, matrix };
fs.writeFileSync(indexPath, JSON.stringify([...index.filter((e) => e.url !== entry.url), entry]));
console.log(`${name}.spz: ${(out.fileBytes.length / 1e6).toFixed(1)} MB, ${count} points within ±${ext.toFixed(1)} (${fractionalBits} fractional bits); centre`, entry.centre);
