/**
 * The inside of the shops (shops.ts): one room model, a copy under each shop someone is in, drawn far beneath the
 * street there so the city above never shows through and nobody outside sees in. Lit like a shop (soft even indoor
 * light, glowing ceiling lights, daylight in the front windows), not by the sky.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { heightAt, type World } from './rocklin';
import { buildPlace, type PlaceRoom } from './place3d';
import { corners, cornersAt } from './corners';
import { windowGlass } from './windowView';
import { LAYOUT, isPlace, type PlaceKind } from './placeData';
import { ROOM, fromRoom, isMart, tillOf, toRoom, type Shop } from './shops';
import type { City } from './sim';

/** How far under the street (game units) the rooms are drawn. */
const DEPTH = 1500;

/** The bag of cash: a crumpled brown paper sack, squeezed shut and folded over at the top (26 × 30 × 17 cm). */
function paperBag() {
  const g = new THREE.BoxGeometry(2.6, 3.0, 1.7, 6, 8, 4), pos = g.attributes.position, col: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = (y + 1.5) / 3, n = Math.sin(x * 7.1 + y * 3.3) * Math.cos(z * 5.7 - y * 4.1), m = Math.sin(x * 13.7 - z * 9.1 + y * 11.3);
    x *= 1 - 0.1 * t; z *= 1 - 0.45 * t * t;
    x += (n * 0.05 + m * 0.025) * (0.25 + t); z += (n * 0.08 + m * 0.03) * (0.25 + t); // creases, more toward the top
    if (t > 0.85) y -= Math.abs(x) * 0.18 - m * 0.05;
    pos.setXYZ(i, x, y + 1.5, z);
    const k = 0.82 + 0.1 * n + 0.08 * m; // kraft paper, unevenly
    col.push(0.4 * k, 0.23 * k, 0.095 * k);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** A Thunder Mart's lamps, under its ceiling panels: warm over the counter, cool by the fridges (u, height, v, strength, colour). */
const MART_LAMPS: PlaceRoom['lamps'] = [[-2.8, 2.7, -2.8, 8, '#fff3df'], [-2.8, 2.7, 1.2, 8, '#fff3df'], [-3.4, 2.5, 4.9, 10, '#ffd9a6'], [-7.4, 2.5, 4.9, 10, '#ffd9a6'], [-6.4, 2.8, 1.8, 8, '#fff3df'],
  [-5, 2.7, -4.4, 8, '#e3f0ff'], [-8.4, 2.7, -4.4, 8, '#e3f0ff'], [-10.3, 2.7, -1.6, 8, '#fff3df'], [-10.3, 2.7, 2.6, 8, '#fff3df'], [-7, 2.8, -1.6, 7, '#fff3df']];
const NOWHERE: [number, number, number] = [1e6, 1e6, 1e6];

export class ShopRooms {
  readonly group = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private loading = false;
  private rooms = new Map<number, THREE.Object3D>();
  private windows: THREE.MeshStandardMaterial[] = [];
  private bag: THREE.Mesh;
  private pm: THREE.PMREMGenerator;
  private envTex: THREE.Texture | null = null;
  private lit: THREE.WebGLRenderTarget | null = null;
  /** The other places' rooms (place3d.ts), by shop; their light, by kind; and the lamps of the one the first player inside is in. */
  private places = new Map<number, PlaceRoom & { kind: PlaceKind }>();
  private lits = new Map<PlaceKind, THREE.Texture>();
  private lamps = Array.from({ length: 10 }, () => new THREE.PointLight('#fff', 0, 0, 2)); // (as many as in the houses: the same shaders do)
  private lampsOn = new THREE.Group();
  private last = performance.now();
  /** How high each room's floor is drawn. */
  private at = new Map<number, number>();

  constructor(private gl: THREE.WebGLRenderer) {
    this.pm = new THREE.PMREMGenerator(gl);
    this.bag = new THREE.Mesh(paperBag(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true }));
    this.bag.visible = false;
    this.lampsOn.add(...this.lamps); this.lampsOn.visible = false;
    this.group.add(this.bag, this.lampsOn);
  }

  /** The shop's own light for whoever is inside: the room seen from its middle (ceiling lights, fridges, windows),
   *  so the shiny floor shows the real lights in it. Made once, the room lighting itself twice over. */
  get env(): THREE.Texture {
    if (this.lit) return this.lit.texture;
    const base = (this.envTex ??= this.pm.fromScene(new RoomEnvironment(), 0.04).texture);
    if (!this.model) return base;
    const sc = new THREE.Scene(), rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }), cube = new THREE.CubeCamera(1, 600, rt);
    sc.add(this.model.clone(), cube);
    sc.background = new THREE.Color(0);
    sc.environmentIntensity = 0.5;
    cube.position.set(ROOM.mid.x, 16, ROOM.mid.y); // room u, height, v
    let env = base, last: THREE.WebGLRenderTarget | null = null;
    for (let pass = 0; pass < 2; pass++) {
      sc.environment = env;
      cube.update(this.gl, sc);
      const next = this.pm.fromCubemap(rt.texture);
      last?.dispose();
      last = next; env = next.texture;
    }
    rt.dispose();
    this.lit = last;
    return env;
  }

  /** The light in this one, and how strong. */
  envOf(s: Shop): { map: THREE.Texture; k: number } {
    cornersAt(0, 0, 0, 0, NOWHERE.map((n) => -n) as [number, number, number], NOWHERE); // (the light is caught without)
    const out = this.lightOf(s), Q = isPlace(s.kind) ? LAYOUT[s.kind] : null, b = Q ? { x0: -Q.d * 10, x1: 0, y0: -Q.w * 5, y1: Q.w * 5 } : ROOM.box;
    cornersAt(s.x, this.at.get(s.id) ?? 0, s.y, -s.a, [b.x0, 0, b.y0], [b.x1, Q ? Q.h * 10 : 32, b.y1]);
    return out;
  }
  private lightOf(s: Shop): { map: THREE.Texture; k: number } {
    if (!isPlace(s.kind)) return { map: this.env, k: 0.95 };
    const base = (this.envTex ??= this.pm.fromScene(new RoomEnvironment(), 0.04).texture), p = this.places.get(s.id);
    if (!p) return { map: base, k: 1 };
    let map = this.lits.get(s.kind);
    if (!map) {
      const L = LAYOUT[s.kind], sc = new THREE.Scene(), rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }), cube = new THREE.CubeCamera(0.05, 80, rt), copy = p.g.clone();
      copy.position.set(0, 0, 0); copy.rotation.set(0, 0, 0); copy.scale.setScalar(1);
      sc.add(copy, cube); sc.background = new THREE.Color(0); sc.environmentIntensity = 0.55;
      for (const [u, y, v, n, color] of p.lamps) { const l = new THREE.PointLight(color, n * 0.2, 0, 2); l.position.set(u, y, v); sc.add(l); }
      cube.position.set(-L.d * 0.42, 1.7, 0.2);
      let env = base, was: THREE.WebGLRenderTarget | null = null;
      for (let pass = 0; pass < 2; pass++) { sc.environment = env; cube.update(this.gl, sc); const next = this.pm.fromCubemap(rt.texture); was?.dispose(); was = next; env = next.texture; }
      rt.dispose();
      this.lits.set(s.kind, (map = env));
    }
    return { map, k: p.glow };
  }

  /** The floor of a shop's room (three.js y). */
  floor(w: World, s: Shop) { return heightAt(w, s.x, s.y) - DEPTH; }

  private load() {
    this.loading = true;
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(ROOM.model).then((g) => {
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false;
        for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
          if (mat.name === 'luzluz') { mat.emissive.set(0xfff6e8); mat.emissiveIntensity = 2.2; } // the ceiling lights
          if (mat.name === 'thunder_mart_sign') mat.emissiveIntensity = 1.6;
          if (mat.name === 'storefront_glass') { // daylight (or the night) beyond the front windows
            mat.transparent = false; mat.opacity = 1; mat.color.set(0x0c1214); mat.roughness = 0.05; mat.metalness = 0;
            mat.emissive.set(0xdfeaf0); mat.emissiveIntensity = 1;
            this.windows.push(mat);
          }
        }
      });
      corners(this.model = g.scene);
    }).catch((e) => console.warn('Shop inside unavailable', e)).finally(() => { this.loading = false; });
  }

  /** Every frame: a room under each shop someone is in, and the bag of cash on its counter during a robbery. */
  update(c: City, day: number) {
    const want = new Map<number, Shop>();
    let close = false;
    for (const q of c.seats) {
      const pl = q.player;
      if (pl.shop !== undefined) { const s = c.shops.find((k) => k.id === pl.shop); if (s && isMart(s)) want.set(s.id, s); } // houses: home3d.ts
      else if (!close) close = c.shops.some((s) => isMart(s) && Math.abs(s.x - pl.x) < 400 && Math.abs(s.y - pl.y) < 400);
    }
    if (!this.model && !this.loading && (want.size || close)) this.load(); // a shop door nearby: get it ready
    this.updatePlaces(c, day);
    for (const [id, r] of this.rooms) if (!want.has(id)) { this.group.remove(r); this.rooms.delete(id); }
    if (!this.model) { this.showBag(c); return; }
    for (const [id, s] of want) {
      let r = this.rooms.get(id);
      if (!r) { r = this.model.clone(); r.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !Array.isArray(m.material) && m.material.name === 'storefront_glass') m.material = windowGlass(); }); this.rooms.set(id, r); this.group.add(r); }
      r.position.set(s.x, this.floor(c.world, s), s.y); this.at.set(id, r.position.y);
      r.rotation.set(0, -s.a, 0);
    }
    for (const m of this.windows) m.emissiveIntensity = 0.12 + 1.1 * day;
    this.showBag(c);
  }
  private showBag(c: City) {
    const h = c.heist, s = h && h.phase === 'bag' ? c.shops.find((q) => q.id === h.shop) : undefined;
    this.bag.visible = !!s;
    if (s) {
      const till = tillOf(s), p = fromRoom(s, till.x, till.y);
      this.bag.position.set(p.x, this.floor(c.world, s) + till.h, p.y);
      this.bag.rotation.set(0, -s.a + 0.4, 0);
    }
  }

  /** The other places: a room for each one someone's in, or at the door of. */
  private updatePlaces(c: City, day: number) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const want = new Map<number, Shop>();
    for (const q of c.seats) { const pl = q.player; for (const s of c.shops) if (isPlace(s.kind) && (pl.shop === s.id || (pl.shop === undefined && pl.car < 0 && Math.abs(s.x - pl.x) < 200 && Math.abs(s.y - pl.y) < 200))) want.set(s.id, s); }
    for (const [id, p] of this.places) if (!want.has(id)) { this.group.remove(p.g); p.g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.places.delete(id); }
    for (const [id, s] of want) {
      const inside = c.seats.some((q) => q.player.shop === id);
      let p = this.places.get(id);
      if (!p) { p = { ...buildPlace(s.kind as PlaceKind), kind: s.kind as PlaceKind }; p.g.scale.setScalar(10); corners(p.g); this.places.set(id, p); this.group.add(p.g); }
      p.g.position.set(s.x, this.floor(c.world, s), s.y); this.at.set(id, p.g.position.y); p.g.rotation.set(0, -s.a, 0); p.g.visible = inside;
      if (inside) p.tick(c, s, now / 1000, dt, day);
    }
    const s = c.seats.map((q) => c.shops.find((k) => k.id === q.player.shop && k.kind !== 'home')).find(Boolean), lamps = s && (isMart(s) ? MART_LAMPS : this.places.get(s.id)?.lamps);
    this.lampsOn.visible = !!lamps;
    if (s && lamps) this.lamps.forEach((l, i) => {
      const q = lamps[i]; l.intensity = q ? q[3] * 20 : 0; if (!q) return;
      const at = fromRoom(s, q[0] * 10, q[2] * 10); l.position.set(at.x, this.floor(c.world, s) + q[1] * 10, at.y); l.color.set(q[4]);
    });
  }

  /** Where the camera may go in a shop's room, kept off the walls (sim x, y). */
  keepInside(s: Shop, x: number, y: number, fx: number, fy: number) { // from (fx, fy) towards (x, y), short of the wall
    const r = toRoom(s, x, y), f = toRoom(s, fx, fy), L = isPlace(s.kind) ? LAYOUT[s.kind] : null, b = L ? { x0: -L.d * 10, x1: -1, y0: -L.w * 5, y1: L.w * 5 } : ROOM.box;
    const part = (a: number, to: number, lo: number, hi: number) => (to > hi ? Math.max(0, hi - a) / (to - a) : to < lo ? Math.max(0, a - lo) / (a - to) : 1);
    const k = Math.min(part(f.x, r.x, b.x0 + 4, b.x1 - 2), part(f.y, r.y, b.y0 + 4, b.y1 - 4));
    return { ...fromRoom(s, f.x + (r.x - f.x) * k, f.y + (r.y - f.y) * k), k };
  }

  dispose() { this.pm.dispose(); this.envTex?.dispose(); this.lit?.dispose(); for (const t of this.lits.values()) t.dispose(); }
}
