/**
 * Keeps the right piece of the map under the player: Rocklin's own map at home, and pieces of the world (usa.ts) everywhere
 * else. The next piece loads while you drive and takes over without stopping; after a jump (the map, a respawn) the game
 * waits until the new place is there.
 */
import { insideHome, leftMiddle, loadPlace } from './usa';
import { reframe, ROCKLIN, toLL, toXY } from './place';
import { loadAirports, playerPlane } from './planes';
import { sightsNear } from './sights';
import { ShopFinder } from './shops';
import type { World } from './rocklin';
import type { City3D } from './render3d';
import { enterWorld, playerCar, randomRoad, teleport, toast, type City } from './sim';

/** Wait at most this long for the 3D city to load after a jump, ms. */
const PATIENCE = 25000;
/** ...and for the real city when the game opens: until then there are only drawn stand-ins for the buildings. */
const OPENING = 20000;

export class Travel {
  /** Why the game is on hold, or ''. */
  wait = '';
  private home: World;
  private busy = false;
  private loading: Promise<unknown> = Promise.resolve();
  private retryAt = 0;
  private arriveAt = 0;
  private calm = 0;
  private opening = false;
  private last = { x: 0, y: 0 };

  private told = new Set<string>();
  private shops = new ShopFinder();

  constructor(private city: City, private r: City3D) {
    this.home = city.world; Object.assign(this.last, this.at());
    void loadAirports(city); this.findSights();
    if (r.photoStatus === 'loading' || !r.canTravel) { this.opening = true; this.arriveAt = performance.now(); this.wait = 'Loading the real city…'; }
  }

  /** The famous places round here. */
  private findSights() {
    const w = this.city.world, { lat, lon } = this.place;
    void sightsNear(lat, lon).then((l) => { if (this.city.world === w) this.city.sights = l.map((s) => ({ name: s.name, ...toXY(w.frame, s.lat, s.lon) })); });
  }

  private at() { const o = playerCar(this.city) ?? this.city.player; return { x: o.x, y: o.y }; }
  /** Where the player is on the real map. */
  get place() { const p = this.at(); return toLL(this.city.world.frame, p.x, p.y); }

  /** Every frame. While `wait` says something, the game should stand still. */
  update() {
    const w = this.city.world, p = this.at(), now = performance.now();
    this.shops.update(this.city, p.x, p.y);
    if (Math.hypot(p.x - this.last.x, p.y - this.last.y) > 600 && !this.arriveAt) this.arrive(); // a respawn
    this.last = p;
    const here = this.city.sights.find((s) => Math.abs(s.x - p.x) < 900 && Math.abs(s.y - p.y) < 900);
    const plane = playerPlane(this.city);
    if (here && !plane && !this.told.has(here.name)) { this.told.add(here.name); toast(this.city, `★ ${here.name}`); }
    if (!this.busy && this.r.canTravel && now > this.retryAt) {
      // from a plane, the piece it will be over in a few seconds
      const q = plane && !plane.ground ? { x: p.x + Math.cos(plane.a) * plane.v * 9, y: p.y + Math.sin(plane.a) * plane.v * 9 } : p;
      const { lat, lon } = toLL(w.frame, q.x, q.y), h = toXY(ROCKLIN, lat, lon);
      if (w.frame.home ? !insideHome(w, q.x, q.y, true) : leftMiddle(w, q.x, q.y)) this.loading = this.load(lat, lon);
      else if (!w.frame.home && insideHome(this.home, h.x, h.y, false)) this.enter(this.home, false);
    }
    if (!this.arriveAt || this.busy) return;
    if (this.opening) {
      if (!this.r.standing && now - this.arriveAt < OPENING) return;
      this.opening = false; this.arriveAt = 0; this.wait = ''; return;
    }
    this.calm = this.r.settled ? this.calm + 1 : 0; // nothing left to load for half a second
    if (this.calm > 30 || now - this.arriveAt > PATIENCE) { this.arriveAt = 0; this.wait = ''; }
  }

  private arrive() {
    this.arriveAt = performance.now(); this.calm = 0; this.wait = 'Loading the streets…';
    this.r.snapCamera((playerCar(this.city) ?? this.city.player).a);
  }

  private enter(w: World, jump: boolean, at = reframe(this.city.world.frame, w.frame)) {
    enterWorld(this.city, w, at, jump);
    this.r.setWorld(w, at);
    this.last = this.at();
    this.findSights();
  }

  private async load(lat: number, lon: number) {
    this.busy = true;
    try {
      const w = await loadPlace(lat, lon, (k) => { if (this.arriveAt) this.wait = `Building the streets… ${Math.round(k * 100)}%`; }, (t) => { if (this.city.world === t) this.r.treesChanged(); });
      this.enter(w, false);
    } catch (e) {
      console.warn('The next part of the map did not load', e);
      this.retryAt = performance.now() + 8000;
    } finally {
      this.busy = false;
      if (this.arriveAt) { this.arriveAt = performance.now(); this.wait = 'Loading the streets…'; }
    }
  }

  /** Go anywhere in the world: onto the nearest street (or, at an airport, to its plane). Resolves to a message if that did not work. */
  async go(lat: number, lon: number, fly = false): Promise<string | null> {
    this.opening = false;
    if (this.busy) { this.wait = 'Building the streets…'; await this.loading; }
    const h = toXY(ROCKLIN, lat, lon);
    if (!insideHome(this.home, h.x, h.y, true) && !this.r.canTravel) { // just started: the real city is still on its way
      this.wait = 'Loading the streets…';
      for (let k = 0; k < 100 && !this.r.canTravel; k++) await new Promise((q) => setTimeout(q, 200));
      this.wait = '';
      if (this.busy) await this.loading;
    }
    const from = this.city.world;
    const land = (w: World) => { // at the kerb of the nearest street
      const to = toXY(w.frame, lat, lon);
      for (const far of [400, 1500, 5000, 20000]) { const s = randomRoad(w, to.x, to.y, far, Math.random); if (s) return s; }
      return null;
    };
    let w: World;
    if (insideHome(this.home, h.x, h.y, true)) w = this.home;
    else if (!this.r.canTravel) return 'The rest of the world needs the photorealistic city, which has not loaded.';
    else {
      this.busy = true; this.arriveAt = performance.now(); this.wait = 'Building the streets…';
      try {
        w = await loadPlace(lat, lon, (k) => { this.wait = `Building the streets… ${Math.round(k * 100)}%`; }, (t) => { if (this.city.world === t) this.r.treesChanged(); });
      } catch (e) {
        console.warn(e); this.arriveAt = 0; this.wait = '';
        return 'That place did not load. Check your connection and try again.';
      } finally { this.busy = false; }
    }
    const spot = land(w);
    if (!spot) { this.arriveAt = 0; this.wait = ''; return 'There are no streets near there.'; }
    if (w !== from) this.enter(w, true, () => [spot.x, spot.y]);
    teleport(this.city, spot.x, spot.y);
    const pc = playerCar(this.city);
    if (pc) pc.a = spot.a; else this.city.player.a = spot.a;
    if (fly) { // beside the plane at that end of the runway
      const to = toXY(w.frame, lat, lon), p = [...this.city.planes].sort((a, b) => Math.hypot(a.x - to.x, a.y - to.y) - Math.hypot(b.x - to.x, b.y - to.y))[0];
      if (p) {
        if (pc) { pc.driver = 'none'; this.city.player.car = -1; }
        Object.assign(this.city.player, { x: p.x - Math.cos(p.a) * 40 - Math.sin(p.a) * 45, y: p.y - Math.sin(p.a) * 40 + Math.cos(p.a) * 45, a: p.a });
      }
    }
    this.last = this.at(); this.findSights();
    this.arrive();
    return null;
  }
}
