/**
 * Sunset City — 3D third-person renderer for the real Rocklin map (three.js).
 *
 * Sim (x, y) → three (x, z); heights from the USGS terrain (+y up). 10 units = 1 m.
 * Realism comes from photo-scanned Poly Haven materials (asphalt, concrete, stucco,
 * brick, grass), image-based lighting from a real sky HDRI, and the real street /
 * building / terrain data. Static geometry is merged per chunk; buildings stream in
 * around the camera; cars and people are instanced.
 */
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Sunlight, Surroundings } from './sunlight';
import { frontsOf, garageAt, garagesOf, type Garage } from './garages';
import { GarageFronts, type Probe } from './garageFronts';
import { cuttable } from './holes';
import { ShopFronts } from './shopFronts';
import { Garages3D } from './garage3d';
import { Infill } from './infill';
import { KINDS, glowTex, golden, hash, inst, nightness } from './parts3d';
import { CITY } from './assets';
import { People, type PersonPose } from './people';
import { loadCars, loadRealCars, REAL_KINDS, type RealCar, type RealCarPart } from './cars';
import { availableMissions } from './missions';
import { scanLot } from './lotscan';
import { Particles } from './particles';
import type { PhotoReal } from './photoreal';
import type { NearCity, NearImages } from './nearcity';
import { Forest, type Species } from './impostors';
import { ionToken } from './iontoken';
import { J, OUTFIT_ATTRS, SEGS, buildCar, buildHuman, humanMaterial, type Seg } from './models';
import { Wrecks, wears } from './wrecks3d';
import { Trunks, TRUNKS } from './trunks';
import { FINE, buildingsNear, coverAt, edgePoint, isFlat, fineHeightAt, loadFine, heightAt, inPoly, insideAnyBuilding, nearestNode, route, signalState, surfaceAt, roadAt, type Bld, type World } from './rocklin';
import { isAiCity, isLightDevice, isLite, isOffline, wantsAi } from './device';
import { WindowView } from './windowView';
import { playerPlane, type Plane } from './planes';
import { Planes3D } from './planes3d';
import { ShopRooms } from './shop3d';
import { HomeRooms } from './home3d';
import { FH, bedOf, homeSight, levelAt } from './homes';
import { LAYOUT, isPlace } from './placeData';
import { isShop, markOf, outside, shopOf, toRoom, fromRoom, tillOf, type Shop } from './shops';
import { sunk } from './water';
import { DrawnScan, DrawnCity, nodeR, type DrawnMats, type Facade } from './drawn';
import { gaveUp } from './arrest';
import { LABEL } from './gameFonts';
import { MiniMap } from './minimap';
import { film } from './film';
import { houseMats } from './houses';
import { HYPER, MODELS, asSeat, nearestSeat, playerCar, seatPos, setLotLayout, useSeat, type CarKind, type City, type Ped } from './sim';

/** How far under a seat's surface the sitting pose's root goes (game units). */
export const SIT_DROP = 3.6;

export { nightness };
const TEX = `${CITY}tex/`;
const SUN_R = 900, SUN_D = 1500; // real shadows within 90 m; how far off the shadow camera stands
const POSTS = 900; // street lights, and signals, drawn at once at most
const DENTS = 1600; // how far off a dented car still shows its dents
const CAR_NEAR = 500; // realistic cars switch to their light version beyond 50 m
const tmpB: Bld[] = [];
const P = { x: 0, y: 0, a: 0, h: 0 };

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
}
function texFrom(img: HTMLImageElement | HTMLCanvasElement, srgb = true, repeat = true) {
  const t = img instanceof HTMLCanvasElement ? new THREE.CanvasTexture(img) : new THREE.Texture(img);
  t.needsUpdate = true;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function mkCanvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function frame() { return new Promise<void>((r) => setTimeout(r, 0)); }

/* ------------------------------------------------------------------ facade textures from photo materials */
/** One tile = 4 window bays × 1 storey. Base is a photo-scanned surface; windows drawn on top. */
function facade(kind: Facade, base: HTMLImageElement, lit: boolean): HTMLCanvasElement {
  const W = 512, H = 128;
  const c = mkCanvas(W, H), g = c.getContext('2d')!;
  if (!lit) {
    for (let x = 0; x < W; x += 128) g.drawImage(base, 0, 0, base.width, base.width, x, 0, 128, 128);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, 0, W, H);
  } else { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); }
  let r = kind.length * 977 + (lit ? 13 : 0);
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const bay = W / 4;
  for (let i = 0; i < 4; i++) {
    const X = i * bay;
    if (kind === 'ind') {
      if (!lit) {
        for (let x = X; x < X + bay; x += 8) { g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(x, 0, 3, H); }
        if (i === 1) { g.fillStyle = '#5d6166'; g.fillRect(X + 20, 40, bay - 40, 88); for (let y = 44; y < 128; y += 9) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(X + 20, y, bay - 40, 2); } }
      }
      continue;
    }
    if (kind === 'house' && (i === 1 || i === 3)) continue; // stucco between windows
    if (kind === 'tower') { // narrow windows in pairs, dark sills
      for (const wx of [X + 12, X + 70]) {
        if (lit) { if (rnd() < 0.4) { g.fillStyle = rnd() < 0.7 ? '#ffd79a' : '#fff3d6'; g.fillRect(wx, 30, 46, 66); } continue; }
        g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(wx - 3, 26, 52, 76);
        const gr = g.createLinearGradient(0, 30, 0, 96); gr.addColorStop(0, '#7d93a3'); gr.addColorStop(0.5, rnd() < 0.3 ? '#a9a493' : '#4a5d6c'); gr.addColorStop(1, '#2a3742');
        g.fillStyle = gr; g.fillRect(wx, 30, 46, 66);
        g.fillStyle = 'rgba(235,235,230,0.8)'; g.fillRect(wx, 61, 46, 3); g.fillRect(wx - 4, 98, 54, 5);
      }
      continue;
    }
    const shop = kind === 'shop';
    const wx = X + (shop ? 8 : bay * 0.22), ww = shop ? bay - 16 : bay * 0.56;
    const wy = shop ? 22 : kind === 'house' ? 34 : 26, wh = shop ? 96 : kind === 'house' ? 56 : 62;
    if (lit) {
      if (rnd() < (shop ? 0.75 : 0.45)) { g.fillStyle = rnd() < 0.7 ? '#ffd79a' : '#fff3d6'; g.fillRect(wx + 3, wy + 3, ww - 6, wh - 6); }
      continue;
    }
    g.fillStyle = kind === 'civic' ? '#e9e4da' : '#f1efe9';
    g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
    const gr = g.createLinearGradient(wx, wy, wx + ww * 0.6, wy + wh);
    gr.addColorStop(0, '#8fa6b8'); gr.addColorStop(0.45, '#40566a'); gr.addColorStop(1, '#1f2b36');
    g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath(); g.moveTo(wx, wy + wh * 0.7); g.lineTo(wx + ww * 0.45, wy); g.lineTo(wx + ww * 0.6, wy); g.lineTo(wx, wy + wh * 0.95); g.fill();
    g.fillStyle = '#e8e6e0';
    if (!shop) { g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh); g.fillRect(wx, wy + wh / 2 - 1.5, ww, 3); }
    else { g.fillRect(wx, wy, ww, 4); g.fillStyle = '#2c3036'; g.fillRect(wx, 0, ww, 18); }
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(wx - 4, wy + wh + 4, ww + 8, 3);
  }
  return c;
}
function roofTiles(): HTMLCanvasElement {
  const c = mkCanvas(256), g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    const off = (y / 16) % 2 ? 8 : 0;
    for (let x = -16; x < 272; x += 16) {
      const v = 200 + Math.floor(Math.random() * 40);
      const gr = g.createLinearGradient(0, y, 0, y + 16);
      gr.addColorStop(0, `rgb(${v},${v},${v})`); gr.addColorStop(1, `rgb(${v - 70},${v - 70},${v - 70})`);
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(x + off + 8, y + 8, 8, 9, 0, 0, Math.PI * 2); g.fill();
    }
  }
  return c;
}
function leafTex(kind: 0 | 1): HTMLCanvasElement {
  const c = mkCanvas(256), g = c.getContext('2d')!;
  const N = kind === 1 ? 1400 : 1700;
  for (let i = 0; i < N; i++) {
    let x: number, y: number;
    if (kind === 1) {
      y = 12 + Math.random() * 236;
      x = 128 + (Math.random() * 2 - 1) * (y / 256) * 105;
    } else {
      const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random());
      x = 128 + Math.cos(a) * rr * 118; y = 112 + Math.sin(a) * rr * 100;
      if (y > 210) continue;
    }
    const shade = (y / 256) * 0.55 + Math.random() * 0.3;
    const L = 30 - shade * 18 + (kind ? -4 : 0);
    g.fillStyle = `hsl(${kind ? 115 : 85 + Math.random() * 25}, ${kind ? 28 : 38}%, ${L}%)`;
    g.beginPath(); g.ellipse(x, y, 4 + Math.random() * 5, 3 + Math.random() * 4, Math.random() * 3, 0, Math.PI * 2); g.fill();
  }
  return c;
}

/* ------------------------------------------------------------------ renderer */
/** A pool of light on the road; `post`: with a street light of ours standing there. */
interface Lamp { x: number; y: number; h: number; a: number; post?: boolean }

/** Our own rebuilt city where the lidar survey is (nearcity.ts). Off: Google's photo scan everywhere, the owner's pick (2026-11-22). */
const NEAR_CITY = false;
/** Real-street scenes: test-only until the owner approves the pilot (dev + localStorage tc-splats = '1'). */
/** Real street scenes (streetSplats.ts): on for everyone since 2026-11-30; localStorage tc-splats = '0' turns them off. */
const STREET_SPLATS = () => { try { return localStorage.getItem('tc-splats') !== '0'; } catch { return true; } };
/** Real house walls from street photos (realWalls.ts); dev: localStorage tc-walls = '0' turns them off. */
const REAL_WALLS = () => { try { return localStorage.getItem('tc-walls') !== '0'; } catch { return true; } };

/** Split-screen: one player's camera, and their part of the screen (fractions, from the top left). */
interface View {
  cam: THREE.PerspectiveCamera; camPos: THREE.Vector3; camLook: THREE.Vector3; camH: number; yaw: number; orbitYaw: number; pitch: number;
  first: boolean; camYaw: number; view: number; fovK: number; /** 0 … 1: pulled in over the shoulder to aim. */ aimW: number; rect: { x: number; y: number; w: number; h: number };
}
/** Each player's colour (name tags, map arrows, HUD). */
export const SEAT_COLORS = ['#ff8a3d', '#3cb4ff', '#7dff5a', '#ff5ad2'];
/** Where each player's picture goes for 1–4 players: halves one above the other for two, quarters for three or four. */
export function seatRects(n: number): View['rect'][] {
  if (n <= 1) return [{ x: 0, y: 0, w: 1, h: 1 }];
  if (n === 2) return [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }];
  return [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }].slice(0, n);
}

export class City3D {
  camYaw = 0;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam: THREE.PerspectiveCamera;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  /** The sun's shadows on the photo world, and the street's own light on cars and people (not in light mode). */
  private sunlight = new Sunlight();
  private around: Surroundings | null = null;
  private mats!: DrawnMats;
  private w: World;
  private cars = new Map<string, Record<string, THREE.InstancedMesh>>();
  private ped = {} as Record<Seg, THREE.InstancedMesh>;
  private outfit = {} as Record<string, THREE.InstancedBufferAttribute>;
  private beams!: THREE.InstancedMesh;
  private glows!: THREE.InstancedMesh;
  private lampHeads!: THREE.InstancedMesh;
  private lamps: Lamp[] = [];
  private tl!: THREE.InstancedMesh;
  private headSpot: THREE.SpotLight;
  private skids: THREE.LineSegments;
  private skidCount = -1;
  private tracers!: THREE.LineSegments;
  private pick!: THREE.InstancedMesh;
  private pickCross!: THREE.InstancedMesh;
  private gun!: THREE.InstancedMesh;
  private people: People | null = null;
  private carGeos: Awaited<ReturnType<typeof loadCars>> | null = null;
  private realCars: Map<CarKind, RealCar> | null = null;
  private lampAttrs = new Map<string, THREE.InstancedBufferAttribute>();
  /** Cars that have been in a crash, each with its own bent body. */
  private wrecks = new Wrecks(this.scene, this.cars, (key) => this.garages.forgetMirror(key));
  /** Instance sets drawn from realistic models: their lamps glow by attribute instead of being tinted. */
  private realKeys = new Set<string>();
  private fx = new Particles(420);
  private debrisMesh!: THREE.InstancedMesh;
  private blastLight = new THREE.PointLight(0xffa040, 0, 900, 1.6);
  private lastBlast = -1;
  /** Everything procedural that the photorealistic tiles replace (terrain, roads, buildings, trees, furniture). */
  private world = new THREE.Group();
  private photo: PhotoReal | null = null;
  /** Our own rebuilt city where the lidar survey is (replaces the photo scan there). */
  private near: NearCity | null = null;
  private nearImgs: NearImages | null = null;
  /** Photoreal impostor trees (scanned models); the card trees are the fallback. */
  private forest: Forest | null = null;
  /** Real streets as Gaussian splats from real street photos (streetSplats.ts). */
  private homeSplats: import('./streetSplats').StreetSplats | null = null;
  private homeWalls: import('./realWalls').RealWalls | null = null;
  /** The AI look (aiCity.ts) over our own drawn city, the whole map, if that was picked when the game started. Otherwise the look is a live filter over the realistic city. */
  readonly ai = isAiCity();
  private look: import('./aiCity').AiCity | null = null;
  private marks: import('./aiCity').AlphaMarks | null = null;
  /** Whether it is there yet, or can't run here. */
  lookState: 'off' | 'loading' | 'on' | 'unavailable' = 'off';
  /** Dev: the same city without the network. */
  lookHide = false;
  private loadLook() {
    this.lookState = 'loading';
    import('./aiCity').then(async ({ AiCity, AlphaMarks }) => {
      const l = await AiCity.create(this.ai ? 'city' : 'blocks');
      if (!l) { this.lookState = 'unavailable'; return; }
      if (this.gone) { l.dispose(); return; }
      this.marks = new AlphaMarks(this.scene); this.look = l; l.canvas.style.display = 'none'; this.gl.domElement.after(l.canvas); this.lookState = 'on';
      void l.dev.lost.then(() => { if (this.look === l) { l.canvas.remove(); this.look = null; this.lookState = 'unavailable'; } }); // the graphics chip gave up: the drawn city as it is
    }).catch((err) => { console.warn('AI city look unavailable', err); this.lookState = 'unavailable'; });
  }
  private gone = false;
  /** In the street, with one player: not in shops and houses, and not split between players. With Google's city: not over a splat scene, which can't be marked. */
  get lookNow() { return !!this.look && !this.lookHide && this.c.seats.length === 1 && this.c.player.shop === undefined && (this.ai ? !this.photo : this.photoOn && !this.splats?.showing); }
  private markLook() {
    if (!this.ai) { this.marks?.over(this.lookNow, [this.realWalls?.group, this.photo?.extras], [this.photo?.holder, this.infill.group]); return; }
    const M = this.mats, G = [this.garages.group, this.fronts.group, this.shopFronts.group];
    this.marks?.set(this.lookNow, new Set<unknown>([this.world, this.forest?.group, this.trees?.trunk, ...(this.trees?.crown ?? []), ...G, ...this.posts, this.lampHeads, this.tl, this.blobs, this.feetBlobs, this.skids]), [...Object.values(M.walls), ...(M.home ? [M.home.stucco, M.home.parts] : [])], G);
  }
  private drawLook() { if (!this.look) return; const on = this.lookNow; this.look.canvas.style.display = on ? 'block' : 'none'; if (on) this.look.draw(this.gl.domElement, this.ai ? 0 : 2); }
  /** Without internet: what the rebuilt blocks stand in. */
  private scan: DrawnScan | null = null;
  private get splats() { return this.w.frame.home ? this.homeSplats : null; } // these two exist in Rocklin only
  private get realWalls() { return this.w.frame.home ? this.homeWalls : null; }
  private splatAt = new THREE.Vector2(1e9, 1e9);
  private photoOn = false;
  private photoComing = false;
  private planes = new Planes3D();
  /** The insides of shops (drawn far under the street). */
  private rooms: ShopRooms;
  private homes: HomeRooms;
  /** The garages that open, on the rebuilt blocks. */
  private garages: Garages3D;
  /** The doors of those found on the map. */
  private fronts = new GarageFronts();
  private shopFronts = new ShopFronts();
  private drives = new Set<number>(); private drivesN = 0; private drivesT = 0;
  /** Houses that Google's city has only as a picture on the ground. */
  private infill!: Infill;
  /** How much further you see than from the ground: 1, up to 12 high up. */
  private view = 1;
  private blobs!: THREE.InstancedMesh;
  private feetBlobs!: THREE.InstancedMesh;
  private photoErr = '';
  private lotsScanned = new Set<number>();
  private lotScanT = 0;
  private rainLines!: THREE.LineSegments;
  private rainPos = new Float32Array(2400 * 6);
  private fogFar = 8500;
  /** GPS: street-following route to the current objective (x, y pairs), refreshed every second. */
  private gps: number[] = [];
  private gpsT = 0;
  private frameDt = 0;
  private trees!: { trunk: THREE.InstancedMesh; crown: THREE.InstancedMesh[] };
  private treeAt = new THREE.Vector2(1e9, 1e9); private grownN = -1; private grownT = 0;
  private overlay: HTMLCanvasElement;
  private ov: CanvasRenderingContext2D;
  private ovK = 1; // its pixels to the page's
  private minis: MiniMap[] = [];
  /** Players busy with their weapon wheel: no map under it. */
  wheelOpen: boolean[] = [];
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camH = 0;
  private yaw = 0;
  private orbitYaw = 0;
  private pitch = 0.32;
  private first = true;
  private t = 0;
  private m4 = new THREE.Matrix4();
  private m4b = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();
  private cc = new THREE.Color();
  private cc2 = new THREE.Color();
  private carH = new Map<number, number>();
  private carSmooth = new Map<number, { h: number; p: number; r: number }>();
  private posts: THREE.InstancedMesh[] = [];
  private masts: { x: number; y: number; h: number; a: number; n: number; reach: number }[] = [];
  private signals: typeof this.masts = [];
  private furnAt = new THREE.Vector2(1e9, 1e9);
  private furnT = 0; private furnScan = false;
  /** The light each signal shows, as last drawn. */
  private lit: string[] = [];
  private lowQ = false;
  private treeR = 6500;
  private drawn!: DrawnCity;
  /** Split-screen cameras (views[0] is player 1's). The active one's state lives in the camera fields above: useView swaps. */
  private views: View[] = [];
  private vi = 0;
  /** Field of view scale: the wide half-height views of two players see a little less height. */
  private fovK = 1;
  private aimW = 0;
  /** Each player's crosshair is on a person (set by aimAt). */
  readonly aimOn: boolean[] = [];
  /** Each player's last aim point in 3D (under the crosshair, or the person locked on): their tracers go through it. */
  readonly aimPt: (THREE.Vector3 | null)[] = [];
  private size = new THREE.Vector2();

  static async create(canvas: HTMLCanvasElement, c: City, onProgress?: (msg: string) => void): Promise<City3D> {
    const r = new City3D(canvas, c);
    await r.init(onProgress);
    return r;
  }

  private constructor(canvas: HTMLCanvasElement, private c: City) {
    this.w = c.world;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(1);
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    if (this.ai) this.gl.toneMapping = THREE.ACESFilmicToneMapping; else film(this.gl); // (the network learned from pictures without the print)
    this.gl.toneMappingExposure = 0.95;
    this.cam = new THREE.PerspectiveCamera(58, 16 / 9, 3, 16000);
    this.scene.fog = new THREE.Fog(0xb9c7d2, 1600, 8500);
    c.viewR = 2200;

    this.hemi = new THREE.HemisphereLight(0xdfe9f5, 0x6b6a52, 0.35);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(isLightDevice() ? 2048 : 4096);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SUN_R; sc.right = sc.top = SUN_R; sc.near = 10; sc.far = 2 * SUN_D;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.radius = 2;
    this.scene.add(this.sun, this.sun.target);
    this.headSpot = new THREE.SpotLight(0xfff1d0, 0, 700, 0.5, 0.6, 1.2);
    this.scene.add(this.headSpot, this.headSpot.target);

    this.rooms = new ShopRooms(this.gl);
    this.garages = new Garages3D(this.gl, () => this.w, isLightDevice());
    this.garages.floor = (x, y) => this.probe.floor(x, y);
    this.scene.add(this.garages.group, this.fronts.group, this.shopFronts.group);
    this.scene.add(this.rooms.group);
    this.homes = new HomeRooms(this.gl);
    this.scene.add(this.homes.group);
    this.skids = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x151515, transparent: true, opacity: 0.6 }));
    this.skids.frustumCulled = false;
    this.scene.add(this.skids);

    this.overlay = document.createElement('canvas');
    Object.assign(this.overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    canvas.parentElement?.appendChild(this.overlay);
    this.ov = this.overlay.getContext('2d')!;
  }

  private async init(onProgress?: (msg: string) => void) {
    onProgress?.('Loading materials…');
    const lite = isLite(), names = ['asphalt_02', 'concrete_pavement', 'aerial_grass_rock', 'plastered_wall', 'red_brick_03', 'rough_concrete'];
    const imgs = await Promise.all(names.flatMap((n) => [loadImage(`${TEX}${n}_diff.jpg`), lite ? null : loadImage(`${TEX}${n}_nor_gl.jpg`)]));
    const D = (n: string) => imgs[names.indexOf(n) * 2]!, N = (n: string) => imgs[names.indexOf(n) * 2 + 1]!;
    const [hdr, ground] = await Promise.all([new HDRLoader().loadAsync(`${TEX}sky.hdr`), lite ? null : loadImage(`${CITY}rocklin-ground.jpg`)]);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pm = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pm.fromEquirectangular(hdr).texture;
    this.scene.background = hdr;
    pm.dispose();

    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
    const nrm = (n: string, s = 1) => lite ? {} : ({ normalMap: texFrom(N(n), false), normalScale: new THREE.Vector2(s, s) });
    const wall = (kind: Facade, base: HTMLImageElement, normal: string, ns = 0.6) => std({
      map: texFrom(facade(kind, base, false)), emissiveMap: texFrom(facade(kind, base, true)), emissive: 0xffffff, emissiveIntensity: 0,
      vertexColors: true, roughness: 0.85, ...nrm(normal, ns),
    });
    if (!lite) this.nearImgs = { asphalt: D('asphalt_02'), concrete: D('concrete_pavement'), grass: D('aerial_grass_rock'), plaster: D('plastered_wall'), plasterN: N('plastered_wall'), rough: D('rough_concrete') };
    const grass = texFrom(D('aerial_grass_rock'));
    const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 };
    this.mats = {
      ground: std({ ...(ground ? { map: texFrom(ground, true, false) } : { color: 0x8d8a6a }), roughness: 1, ...nrm('aerial_grass_rock', 0.8) }),
      road: std({ map: texFrom(D('asphalt_02')), roughness: 0.92, ...nrm('asphalt_02', 0.8), ...decal }),
      walk: std({ map: texFrom(D('concrete_pavement')), roughness: 0.9, ...nrm('concrete_pavement', 0.7), ...decal }),
      marks: std({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -12 }),
      concrete: std({ map: texFrom(D('rough_concrete')), roughness: 0.95, ...nrm('rough_concrete', 0.6), side: THREE.DoubleSide }),
      water: std({ color: 0x24434a, roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.92 }),
      rail: std({ vertexColors: true, roughness: 0.8, metalness: 0.3 }), grass, paved: texFrom(D('concrete_pavement')),
      walls: {
        house: wall('house', D('plastered_wall'), 'plastered_wall'),
        apt: wall('apt', D('plastered_wall'), 'plastered_wall'),
        shop: wall('shop', D('rough_concrete'), 'rough_concrete', 0.2),
        civic: wall('civic', D('red_brick_03'), 'red_brick_03'),
        ind: wall('ind', D('rough_concrete'), 'rough_concrete'),
        tower: wall('tower', D('rough_concrete'), 'rough_concrete', 0.2),
      },
      roof: std({ map: texFrom(roofTiles()), vertexColors: true, roughness: 0.8 }),
      flat: std({ map: texFrom(D('rough_concrete')), vertexColors: true, roughness: 0.95 }),
    };
    if (this.ai) { this.mats.home = houseMats(texFrom(D('plastered_wall')), lite ? null : texFrom(N('plastered_wall'), false), texFrom(D('rough_concrete'))); }
    if (wantsAi()) this.loadLook();
    // Terrain: land-use colour map × tiling photo detail at two scales.
    this.mats.ground.onBeforeCompile = (sh) => {
      sh.uniforms.detail = { value: grass };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D detail; varying vec3 vWp;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nvec3 dA = texture2D(detail, vWp.xz / 110.0).rgb; vec3 dB = texture2D(detail, vWp.xz / 900.0).rgb;\ndiffuseColor.rgb *= mix(vec3(1.0), (dA * 0.6 + dB * 0.4) / 0.36, 0.7);');
    };

    onProgress?.('Planting oaks…');
    await frame();
    this.buildTrees(leafTex(0), leafTex(1));
    Forest.load(isLightDevice() || this.gl.capabilities.maxTextureSize < 8192, this.sunlight.dir).then((f) => { this.forest = f; this.scene.add(f.group); this.treeAt.set(1e9, 1e9); })
      .catch((err) => console.warn('Impostor trees unavailable; card trees instead', err));
    this.buildStreetFurniture();
    onProgress?.('Loading cars…');
    this.realCars = await loadRealCars(REAL_KINDS).catch(() => null);
    this.carGeos = await loadCars(KINDS.filter((k) => !this.realCars?.has(k) && !HYPER.has(k))).catch((err) => { console.warn('Car models failed; using built-in shapes', err); return null; });
    this.buildCars();
    this.buildPeople();
    this.buildFx();
    onProgress?.('Loading people…');
    try {
      this.people = await People.load();
      this.scene.add(this.people.group);
      this.people.group.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) for (const q of Array.isArray(m) ? m : [m]) this.garages.light(q); });
    } catch (err) {
      console.warn('Realistic people failed to load; using simple figures', err);
    }
    onProgress?.('Building the streets…');
    await frame();
    const sp = this.w.spawn;
    this.camLook.set(sp.x, 0, sp.y);
    if (isOffline() && REAL_WALLS()) {
      this.scan = new DrawnScan((x, z) => surfaceAt(this.w, x, z, 0) + 1.2, (m, form) => this.sunlight.shade(m, form));
      const M = this.mats;
      for (const m of new Set([M.ground, M.road, M.walk, M.marks, M.concrete, M.rail, M.roof, M.flat, ...Object.values(M.walls)])) this.scan.mask(m);
      const home = this.w;
      void Promise.all([import('./realWalls'), loadFine(CITY)]).then(([{ RealWalls }, fine]) => {
        const lidar = { ...home, fine }; // the blocks were measured on the lidar's ground; the drawn streets lie on the coarse one
        return RealWalls.create(this.gl, true, (x, z) => fineHeightAt(lidar, x, z), (x, z) => roadAt(home, x, z, 0, 20) !== null);
      }).then((rw) => { if (rw) { this.homeWalls = rw; rw.dress = this.garages; rw.onCars = (name, cars) => (home.spotCars ??= new Map()).set(name, cars); home.rebuilt = (x, y) => rw.inZone(x, y) || !!this.near?.inside(x, y); this.scene.add(rw.group); } }).catch((err) => console.warn('Rebuilt walls unavailable', err));
    }
    this.drawn = new DrawnCity(this.w, this.mats, this.scan);
    for (const m of [...Object.values(this.mats.walls), this.mats.roof, this.mats.flat, ...Object.values(this.mats.home ?? {})]) cuttable(m);
    this.infill = new Infill(this.mats, isLightDevice() ? 2500 : 5000); this.scene.add(this.infill.group);
    this.world.add(this.drawn.group);
    this.drawn.update(sp.x, sp.y, 0, 3000, 1500, true);
  }

  /* ---------------------------------------------------------------- static world */
  private buildTrees(oakImg: HTMLCanvasElement, pineImg: HTMLCanvasElement) {
    // Crossed-plane canopies with a painted leaf texture: reads as real foliage at a distance.
    // Leafy clumps: overlapping leaf cards scattered over a rounded crown (no flat caps, so no lollipop look).
    const crossed = (tall: number) => {
      const parts: THREE.BufferGeometry[] = [];
      let seed = 7;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const up = new THREE.Vector3(0, 1, 0), c = new THREE.Vector3(0, tall * 0.52, 0);
      // a solid leafy core (no see-through gaps) wrapped in many small leaf cards (a soft, clumpy outline)
      const core = new THREE.IcosahedronGeometry(0.4, 1).scale(1, tall * 0.33 / 0.4 * 0.95, 1).translate(0, tall * 0.52, 0);
      { const pn = core.attributes.position, nn = core.attributes.normal, uv = new Float32Array(pn.count * 2);
        for (let i = 0; i < pn.count; i++) { uv[i * 2] = 0.3 + 0.4 * ((pn.getX(i) / 0.4 + 1) / 2); uv[i * 2 + 1] = 0.3 + 0.35 * ((pn.getY(i) - tall * 0.2) / (tall * 0.65)); const d = new THREE.Vector3(pn.getX(i), (pn.getY(i) - tall * 0.52) / tall, pn.getZ(i)).normalize().multiplyScalar(0.7).add(up.clone().multiplyScalar(0.5)).normalize(); nn.setXYZ(i, d.x, d.y, d.z); }
        core.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); parts.push(core); }
      for (let k = 0; k < 40; k++) {
        const u = rnd() * 1.7 - 0.75, th = rnd() * Math.PI * 2, r = Math.sqrt(Math.max(0, 1 - u * u));
        const dir = new THREE.Vector3(r * Math.cos(th), u, r * Math.sin(th)).normalize();
        const at = new THREE.Vector3(dir.x * 0.5, dir.y * tall * 0.36, dir.z * 0.5).multiplyScalar(0.7 + rnd() * 0.35).add(c);
        const s = 0.42 + rnd() * 0.3;
        const q = new THREE.PlaneGeometry(s, s * 0.9);
        q.rotateZ(rnd() * 6.28); q.lookAt(dir); // cards face outward (front side only: avoids dark back faces)
        q.translate(at.x, at.y, at.z);
        const n = q.attributes.normal;
        const nn = dir.clone().multiplyScalar(0.7).add(up.clone().multiplyScalar(0.5)).normalize();
        for (let i = 0; i < n.count; i++) n.setXYZ(i, nn.x, nn.y, nn.z);
        parts.push(q);
      }
      return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
    };
    const leafMat = (img: HTMLCanvasElement) => new THREE.MeshStandardMaterial({ map: texFrom(img, true, false), alphaTest: 0.5, roughness: 0.9 });
    const N = 7000;
    this.trees = {
      trunk: inst(new THREE.CylinderGeometry(0.75, 1.25, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x4f4034, roughness: 1 }), N, true),
      crown: [inst(crossed(1.75), leafMat(oakImg), N, true), inst(crossed(2.6), leafMat(pineImg), N, true)],
    };
    this.scene.add(this.trees.trunk, ...this.trees.crown); // kept in photo mode too: they replace the scan's tree blobs
  }

  /** Street lights and signals near the camera, on whatever piece of the map this is. What's drawn is solid (trunks.ts). */
  private updateFurniture() {
    const cx = this.camLook.x, cz = this.camLook.z, scan = this.photoOn;
    if (Math.hypot(cx - this.furnAt.x, cz - this.furnAt.y) < 200 && this.furnScan === scan && !(scan && this.t - this.furnT > 3)) return; // (Google's ground is still settling)
    this.furnAt.set(cx, cz); this.furnT = this.t; this.furnScan = scan;
    const R = this.lowQ ? 2600 : 4200, [pole, mast, arm, housing] = this.posts;
    // not where real ones are drawn already, nor in a house, on a crossing road or across a drive
    const fits = (o: { x: number; y: number }) => Math.hypot(o.x - cx, o.y - cz) < R && !(scan && (this.near?.inside(o.x, o.y) || this.splats?.covers(o.x, o.y)))
      && !insideAnyBuilding(this.w, o.x, o.y) && !this.drives.has(Math.round(o.x / 10) * 1e6 + Math.round(o.y / 10)) && !roadAt(this.w, o.x, o.y, 0, -4);
    const base = (o: { x: number; y: number; h: number }) => (scan ? this.ground(o.x, o.y, 0) - 1 : o.h + 1);
    const put = (m: THREE.InstancedMesh, i: number, x: number, h: number, y: number, long = 1) => m.setMatrixAt(i, this.m4.compose(this.v.set(x, h, y), this.q, this.s.set(1, 1, long)));
    const lamps = this.lamps.filter((l) => l.post && fits(l)).slice(0, POSTS);
    lamps.forEach((l, i) => { const h = base(l); this.q.setFromEuler(this.e.set(0, -l.a, 0)); put(pole, i, l.x, h, l.y); put(this.lampHeads, i, l.x, h, l.y); });
    this.signals = this.masts.filter(fits).slice(0, POSTS).map((m) => ({ ...m, h: base(m) }));
    this.signals.forEach((m, i) => {
      const hx = m.x + Math.sin(m.a) * m.reach * 0.8, hy = m.y - Math.cos(m.a) * m.reach * 0.8; // left of travel = toward the lanes
      this.q.setFromEuler(this.e.set(0, -m.a, 0));
      put(mast, i, m.x, m.h, m.y); put(arm, i, m.x, m.h, m.y, m.reach * 0.85); put(housing, i, hx, m.h, hy);
    });
    this.lit = [];
    for (const [l, all] of [[lamps, [pole, this.lampHeads]], [this.signals, [mast, arm, housing, this.tl]]] as [unknown[], THREE.InstancedMesh[]][]) for (const m of all) { m.count = l.length; m.instanceMatrix.needsUpdate = true; }
    (this.w.trunks ??= new Trunks()).poles([...lamps.map((l) => ({ x: l.x, y: l.y, r: 1, h: 85 })), ...this.signals.map((m) => ({ x: m.x, y: m.y, r: 1.25, h: 62 })), ...(scan ? this.near?.poles ?? [] : [])]);
  }

  /** Cheaper settings for slow machines (Chromebooks): no shadows, shorter draw distance. */
  setLowQuality(on: boolean) {
    if (this.lowQ === on) return;
    this.lowQ = on;
    this.photo?.setQuality(on);
    this.near?.setLowQuality(on);
    this.gl.shadowMap.enabled = !on;
    this.sun.castShadow = !on;
    this.people?.setShadows(!on);
    this.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => (x.needsUpdate = true)); });
    this.treeR = on ? 3800 : 6500;
    this.fogFar = on ? 6000 : 8500;
    this.cam.far = (on ? 7000 : 16000) * this.view;
    this.cam.updateProjectionMatrix();
    this.treeAt.set(1e9, 1e9); this.furnAt.set(1e9, 1e9);
  }
  get lowQuality() { return this.lowQ; }
  /** The real city is still on its way here: pieces of it waiting to be put together. */
  get arriving() { return !!this.photo && !this.photo.error && (!this.photo.ready || this.photo.waiting > 12); }
  /** Numbers for the F3 debug overlay. */
  stats() {
    const i = this.gl.info.render;
    return { calls: i.calls, tris: i.triangles, people: this.people?.active ?? 0, cars: this.c.cars.length, peds: this.c.peds.length, low: this.lowQ };
  }

  /** For measuring where a garage's front goes: against Google's city, or the drawn one's own walls. */
  private probe: Probe = {
    ready: (g) => {
      if (!this.photoOn || !this.photo) return 'flat';
      const b = this.w.buildings[g.spec.own!.bld], k = this.w.seen3D?.get(b.id);
      if (b.mart || (isFlat(this.w, b) && !this.w.frame.home)) return 'flat';
      return !k || k.size > FINE ? 'wait' : 'scan';
    },
    floor: (x, y) => {
      if (!this.photoOn || !this.photo) return heightAt(this.w, x, y) + 1.5;
      const est = this.ground(x, y, 0, true);
      return this.photo.floorBelow(x, est + 25, y, 120) ?? est;
    },
    bare: (x, y) => (this.photoOn ? this.ground(x, y, 0, true) : heightAt(this.w, x, y) + 1.5),
    mart: (bld) => this.shopFronts.floorOf(bld),
    wall: (x, h, y, nx, ny, reach) => this.photo?.wallAhead(x, h, y, nx, ny, reach) ?? null,
  };

  private updateTrees() {
    const cx = this.camLook.x, cz = this.camLook.z;
    const list = frontsOf(this.w);
    const marts = this.c.shops.filter(isShop), fresh = list.length + marts.length * 9;
    if (Math.abs(fresh - this.drivesN) > 8 || (fresh && !this.drivesN) || (fresh !== this.drivesN && this.t - this.drivesT > 4)) { // no trees in front of a garage or a mart
      this.drivesN = fresh; this.drivesT = this.t; this.drives.clear(); this.treeAt.set(1e9, 0);
      const bar = (x: number, y: number) => this.drives.add(Math.round(x / 10) * 1e6 + Math.round(y / 10));
      for (const s of marts) {
        const ux = Math.cos(s.a), uy = Math.sin(s.a), b = this.w.buildings[s.bld];
        for (let u = 0; u <= Math.min(110, s.street + 10); u += 7) for (let v = -Math.min(52, s.lo + 6); v <= Math.min(52, s.hi + 6); v += 7) bar(s.x + ux * u - uy * v, s.y + uy * u + ux * v);
        if (b?.mart) for (let x = b.minx - 12; x <= b.maxx + 12; x += 7) for (let y = b.miny - 12; y <= b.maxy + 12; y += 7) bar(x, y);
      }
      for (const g of list) for (const d of g.doors) for (let u = 0; u <= (g.spec.own ? Math.max(70, Math.min(165, g.spec.own.street + 5)) : 70); u += 7) for (let v = d.v0 - 8; v <= d.v1 + 8; v += 7) { const p = g.at(u, v); this.drives.add(Math.round(p.x / 10) * 1e6 + Math.round(p.y / 10)); }
    }
    const grown = this.photoOn ? this.w.scanTrees : undefined;
    if (Math.hypot(cx - this.treeAt.x, cz - this.treeAt.y) < 250 && !(grown && grown.version !== this.grownN && this.t - this.grownT > 0.7)) return;
    this.treeAt.set(cx, cz); this.grownN = grown?.version ?? -1; this.grownT = this.t;
    const T = this.w.trees, R = this.treeR;
    const { trunk, crown } = this.trees;
    trunk.count = 0; crown[0].count = 0; crown[1].count = 0;
    const F = this.forest, solid = (this.w.trunks ??= new Trunks()), far = Math.min(R, TRUNKS); // what stands there is solid
    solid.clear();
    if (F) { // real scanned trees, at their measured height; the crown's shape picks the species
      F.begin();
      let close = true; // (the nearest first: there's room for only so many)
      const plant = (x: number, y: number, i: number, kind: number, rad: number, mh: number) => {
        const dx = x - cx, dy = y - cz, d2 = dx * dx + dy * dy;
        if (d2 > R * R || d2 < R * R * 0.15 !== close) return;
        if (this.photoOn && this.near?.vegOn && this.near.inside(x, y)) { if (mh >= 30) solid.add(x, y, 1 + mh * 0.011, mh); return; } // drawn there from the lidar's own points
        if (this.photoOn && this.splats?.covers(x, y)) return; // the real street scene has the real trees
        if (this.drives.has(Math.round(x / 10) * 1e6 + Math.round(y / 10))) return;
        const h = hash(i), h2 = hash(i + 1);
        const gh = this.photoOn && this.near?.inside(x, y) ? this.near.groundAt(x, y) : heightAt(this.w, x, y);
        const H = mh > 0 ? mh : kind === 1 ? 110 + h * 70 : kind === 2 ? 35 + h * 20 : 55 + h * 55;
        const aspect = rad > 0 ? (2 * rad) / H : 0.6 + h * 0.6;
        // the thick-trunked models are 3–5 m trees: only for small ones, or the trunk ends up two metres thick
        const sp: Species = kind === 1 ? 'conifer' : H < 50 && aspect > 1.05 ? 'broad' : H < (h < 0.6 ? 120 : 65) && aspect > 0.72 ? 'oak' : 'street';
        const wide = sp === 'street' ? Math.min(1.6, Math.max(0.85, aspect / 0.94)) : 1, at = F.trunk(sp, H, h2 * 6.283, wide);
        F.add(sp, x - at.x, gh - 3, y - at.z, H, h2 * 6.283, 0.82 + hash(i + 7) * 0.3, wide); // the trunk itself stands on the spot: some lean metres off their middle
        if (d2 < far * far) solid.add(x, y, at.r, H);
      };
      for (close of [true, false]) {
        for (let i = 0; i < T.length; i += 3) plant(T[i], T[i + 1], i, Math.floor(T[i + 2] / 1000), T[i + 2] % 1000, this.w.treeH[i / 3] ?? 0);
        grown?.each((t) => plant(t.x, t.y, Math.round(t.x) * 7 + Math.round(t.y) * 13, t.h > 140 && t.h / t.r > 5 ? 1 : 0, t.r, t.h)); // those Google's city has and our lists don't
      }
      const sh = this.photoOn ? this.near?.shrubs : undefined; // the lidar's shrubs and hedges in the rebuilt area
      if (sh) for (let i = 0; i < sh.length; i += 3) {
        const x = sh[i], y = sh[i + 1], dx = x - cx, dy = y - cz;
        if (dx * dx + dy * dy > R * R * 0.5) continue;
        F.add('shrub', x, this.near!.groundAt(x, y) - 2, y, sh[i + 2] * 1.1, hash(i + 3) * 6.283, 0.8 + hash(i + 5) * 0.35);
      }
      F.end();
      for (const m of [trunk, ...crown]) m.instanceMatrix.needsUpdate = true;
      return;
    }
    for (let i = 0; i < T.length; i += 3) {
      const x = T[i], y = T[i + 1];
      const dx = x - cx, dy = y - cz;
      if (dx * dx + dy * dy > R * R || trunk.count >= trunk.instanceMatrix.count) continue;
      if (this.photoOn && this.near?.vegOn && this.near.inside(x, y)) continue;
      if (this.photoOn && this.splats?.covers(x, y)) continue;
      const kind = Math.floor(T[i + 2] / 1000), rad = T[i + 2] % 1000;
      const h = hash(i), h2 = hash(i + 1);
      const gh = this.photoOn && this.near?.inside(x, y) ? this.near.groundAt(x, y) : heightAt(this.w, x, y);
      let size = rad > 0 ? rad * 1.15 : kind === 1 ? 60 + h * 40 : kind === 2 ? 30 + h * 18 : 45 + h * 55;
      let trunkH = kind === 1 ? size * 0.5 : size * 0.55;
      const mh = this.w.treeH[i / 3] ?? 0, tall = kind === 1 ? 2.6 : 1.75;
      let crownY = Math.max(26, kind === 1 ? trunkH * 0.25 : trunkH * 0.55);
      if (mh > 0) { // measured by the lidar: crown top at the real height, crown as wide as it really is
        size = Math.max(12, Math.min(rad * 1.25, (mh - 26) / (tall * 0.95)));
        crownY = Math.max(26, mh - size * tall * 0.95);
        trunkH = crownY + size * tall * 0.3;
      }
      this.m4.compose(this.v.set(x, gh - 6, y), this.q.identity(), this.s.set(size * 0.022, trunkH + 6, size * 0.022)); // thin trunk, sunk a little
      trunk.setMatrixAt(trunk.count++, this.m4);
      if (dx * dx + dy * dy < far * far) solid.add(x, y, Math.max(1.2, size * 0.022), crownY + size);
      const cm = crown[kind === 1 ? 1 : 0];
      this.q.setFromEuler(this.e.set(0, h2 * 6.28, 0));
      this.m4.compose(this.v.set(x, gh + crownY, y), this.q, this.s.set(size, size, size)); // canopy starts above head height
      cm.setMatrixAt(cm.count, this.m4);
      cm.setColorAt(cm.count++, this.cc.setHSL(0.08 + h2 * 0.08, 0.15 + h * 0.2, 0.75 + h2 * 0.25));
    }
    for (const m of [trunk, ...crown]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  /** Where this piece of the map has street lights and signals. */
  private placeLamps() {
    this.lamps = [];
    for (const e of this.w.edges) {
      if (e.cls < 2 || e.cls > 4 || e.bridge) continue;
      let side = 1;
      // (clear of the turn lanes at a junction with signals)
      for (let s = this.w.nodes[e.a].signal ? 420 : 140, end = e.len - (this.w.nodes[e.b].signal ? 420 : 80); s < end; s += 480) {
        const kerb = side > 0 ? e.hl : e.hr; // (measured from the air in Rocklin)
        edgePoint(e, s, side * (kerb !== undefined ? Math.max(kerb, e.w / 2) + 7 : e.w / 2 + 12), P);
        // arm points back over the road
        this.lamps.push({ x: P.x, y: P.y, h: P.h, a: P.a + (side > 0 ? -Math.PI / 2 : Math.PI / 2), post: true });
        side = -side;
      }
    }
    // traffic signals: a pole on the right of each approach, head hanging over the lanes
    this.masts = []; this.signals = [];
    this.w.nodes.forEach((node, ni) => {
      if (!node.signal) return;
      const r = nodeR(this.w, ni);
      for (const ei of node.edges) {
        const e = this.w.edges[ei];
        if (e.cls === 6) continue;
        const dir = e.b === ni ? 1 : -1;
        if ((dir === 1 ? e.lf : e.lb) === 0) continue;
        const at = dir * (this.w.left ? -1 : 1), half = Math.max((at > 0 ? e.hl : e.hr) ?? 0, e.w / 2); // (on the left, in a country that keeps left)
        // behind the corner's curve and the turn lane; closer in where a building stands there
        for (const [back, out] of [[45, 40], [34, 28], [24, 18]]) {
          const s = dir === 1 ? e.len - r - back : r + back;
          if (s < 0 || s > e.len) continue;
          edgePoint(e, s, at * (half + out), P);
          if (insideAnyBuilding(this.w, P.x, P.y) || roadAt(this.w, P.x, P.y, 0, 8)) continue;
          this.masts.push({ x: P.x, y: P.y, h: P.h, a: dir === 1 ? P.a : P.a + Math.PI, n: ni, reach: (this.w.left ? -1 : 1) * (Math.min(half, 70) + out - 8) });
          break;
        }
      }
    });
  }
  private buildStreetFurniture() {
    const mat = (color: number, roughness: number, metalness: number) => new THREE.MeshStandardMaterial({ color, roughness, metalness }), steel = mat(0x3b3f44, 0.5, 0.6);
    const poleG = mergeGeometries([
      new THREE.CylinderGeometry(0.6, 1.0, 85, 12).translate(0, 42.5, 0), new THREE.CylinderGeometry(1.7, 1.9, 2.6, 12).translate(0, 1.3, 0),
      new THREE.CylinderGeometry(0.4, 0.45, 26, 8).rotateZ(Math.PI / 2 + 0.06).translate(13, 84.4, 0), new THREE.BoxGeometry(9.4, 1.3, 4.9).translate(26, 85.6, 0),
    ])!;
    // a signal: its box and back plate, three lenses with their hoods
    const head = mergeGeometries([new THREE.BoxGeometry(3.4, 11.4, 3.8).translate(0, 54, 0), new THREE.BoxGeometry(0.3, 14, 6.6).translate(0.4, 54, 0),
      ...[3.6, 0, -3.6].flatMap((y) => [new THREE.CylinderGeometry(1.75, 1.75, 2.2, 12, 1, true, Math.PI * 0.5, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(-2.7, 54 + y, 0)])])!;
    this.posts = [
      inst(poleG, mat(0x55595e, 0.6, 0.5), POSTS, true),
      inst(mergeGeometries([new THREE.CylinderGeometry(0.95, 1.3, 62, 12).translate(0, 31, 0), new THREE.CylinderGeometry(2.1, 2.3, 2.4, 12).translate(0, 1.2, 0)])!, steel, POSTS, true),
      inst(new THREE.CylinderGeometry(0.6, 0.6, 1, 5).rotateX(Math.PI / 2).translate(0, 60, -0.5), steel, POSTS),
      inst(head, Object.assign(mat(0x1d1f22, 0.6, 0), { side: THREE.DoubleSide }), POSTS),
    ];
    this.lampHeads = inst(new THREE.BoxGeometry(6.5, 0.5, 3.6).translate(26.6, 84.8, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), POSTS);
    this.tl = inst(new THREE.SphereGeometry(1.45, 12, 8).scale(0.4, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), POSTS);
    this.scene.add(...this.posts, this.lampHeads, this.tl); // in Google's city too: it has none to speak of
    this.placeLamps();
  }

  private buildCars() {
    const M = {
      paint: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.06 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.04, metalness: 0.9, transparent: true, opacity: 0.74, depthWrite: false }), // tinted: driver and seats show through
      trim: new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.7 }),
      chrome: new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.18, metalness: 1 }),
      tyre: new THREE.MeshStandardMaterial({ color: 0x141516, roughness: 0.95 }),
      head: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      tail: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      plate: new THREE.MeshStandardMaterial({ color: 0xeef0f2, roughness: 0.5 }),
      amber: new THREE.MeshBasicMaterial({ color: 0xd98a1c }),
      extra: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    };
    for (const [name, m] of Object.entries(M)) { wears(m, name); if (name !== 'tyre') this.garages.light(m); }
    // Realistic cars' lamps glow per car: iLamp = (headlights, tail level), set in updateCars.
    const lampShader = (head: boolean) => (sh: THREE.WebGLProgramParametersWithUniforms) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 iLamp; varying float vLamp;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLamp = ${head ? 'iLamp.x' : 'iLamp.y'};`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLamp;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(${head ? '1.0, 0.94, 0.84) * 1.6' : '1.0, 0.03, 0.015) * 1.8'} * vLamp * (vHurt > 1.5 ? 0.0 : 1.0);`);
    };
    // Realistic cars keep their own textured materials; paint goes white (tinted per car) under a clear coat.
    const realMat = (k: CarKind, name: string, src: THREE.Material) => {
      const s = src as THREE.MeshStandardMaterial;
      let m: THREE.Material;
      if (name.startsWith('paint')) m = isLite() ? new THREE.MeshStandardMaterial({ color: 0xffffff, side: s.side, map: s.map, roughness: 0.3, metalness: 0.45 }) : new THREE.MeshPhysicalMaterial({ color: 0xffffff, side: s.side, map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap,
        metalnessMap: s.metalnessMap, aoMap: s.aoMap, roughness: Math.min(s.roughness ?? 0.4, 0.35), metalness: Math.max(0.45, Math.min(0.75, s.metalness ?? 0)), clearcoat: 1, clearcoatRoughness: 0.06 });
      else if (name.startsWith('glass')) { const g = s.clone(); g.transparent = true; g.opacity = Math.min(g.opacity, 0.75); g.depthWrite = false; m = g; }
      else m = s.clone();
      const lamp = /^(head|tail)\d*$/.test(name) ? lampShader(name.startsWith('head')) : null;
      if (lamp) m.onBeforeCompile = lamp;
      m.customProgramCacheKey = () => `car-real-${k}-${name}`;
      wears(m, name);
      this.garages.light(m);
      return m;
    };
    for (const k of KINDS) {
      const n = 90;
      const set: Record<string, THREE.InstancedMesh> = {};
      const asNew = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); // no scrapes on these: a dented car has a body of its own (wrecks3d.ts)
      const real = this.realCars?.get(k);
      if (real) {
        // full detail up close (key `kind`), the light version further out (`kind|far`), each with its own instances
        const build = (key: string, parts: RealCarPart[], shadows: boolean) => {
          const s: Record<string, THREE.InstancedMesh> = {}, lamps = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
          lamps.setUsage(THREE.DynamicDrawUsage);
          for (const p of parts) {
            p.geo.setAttribute('aHurt', asNew); p.geo.setAttribute('iLamp', lamps);
            s[p.name] = inst(p.geo, realMat(k, p.name, p.mat), n, shadows && !p.name.startsWith('glass'));
            s[p.name].receiveShadow = true;
            this.scene.add(s[p.name]);
          }
          this.cars.set(key, s);
          this.lampAttrs.set(key, lamps);
          this.realKeys.add(key);
        };
        build(k, real.near, true);
        if (real.far) build(`${k}|far`, real.far, false);
        continue;
      }
      const g = this.carGeos?.get(k) ?? buildCar(k);
      for (const geo of Object.values(g)) {
        if (!(geo instanceof THREE.BufferGeometry)) continue;
        geo.setAttribute('aHurt', asNew);
      }
      for (const part of ['paint', 'glass', 'trim', 'chrome', 'tyre', 'head', 'tail', 'plate', 'amber', 'extra'] as const) {
        const geo = g[part];
        if (!geo) continue;
        set[part] = inst(geo, M[part], n, part === 'paint' || part === 'tyre');
        this.scene.add(set[part]);
      }
      this.cars.set(k, set);
    }
  }

  private buildPeople() {
    const { geos } = buildHuman();
    const n = 160;
    const mat = humanMaterial();
    for (const a of OUTFIT_ATTRS) {
      this.outfit[a] = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      this.outfit[a].setUsage(THREE.DynamicDrawUsage);
    }
    for (const sname of SEGS) {
      const g = geos[sname];
      for (const a of OUTFIT_ATTRS) g.setAttribute(a, this.outfit[a]);
      this.ped[sname] = inst(g, mat, n, sname === 'torso' || sname === 'pelvis' || sname === 'thighL' || sname === 'thighR' || sname === 'head');
      this.scene.add(this.ped[sname]);
    }
  }

  /** Ground height for anything dynamic: our terrain, or the photo ground when the 3D tiles are showing. */
  private ground(x: number, y: number, layer = 0, bare = false) {
    const gar = layer === 0 && !bare ? this.garages.floorAt(x, y) ?? this.fronts.driveAt(x, y) : null;
    if (gar !== null) return this.photoOn ? gar : gar - 2.3;
    // a street scene's sharp road, or a rebuilt block's own ground: stand on it
    const road = this.photoOn ? this.splats?.roadHeightAt(x, y) ?? (layer === 0 ? this.realWalls?.groundAt(x, y) : null) : null;
    if (road != null) return road;
    const block = this.scan && layer === 0 ? this.realWalls?.groundAt(x, y) : null;
    if (block != null) return block - 2.3; // everyone in the drawn city stands that much over its ground
    if (this.photoOn && this.near?.inside(x, y)) return this.near.groundAt(x, y);
    const s = surfaceAt(this.w, x, y, layer);
    if (!this.photoOn || !this.photo) return s;
    // past the ring sampled round the player, the scan's streets lie on the lidar patches (the 16 m terrain is metres
    // off on newer, regraded ones)
    return s + this.photo.groundFix(x, y, layer === 0 ? fineHeightAt(this.w, x, y) - s : 0);
  }

  private feetCache = new Map<number, { y: number; t: number }>();
  /**
   * Where feet (or tyres) actually touch: in the photo city, a short ray straight down from just above the
   * estimated ground onto the visible scan, so nobody floats or sinks. `id` caches it (people: ~4×/s).
   */
  private feet(x: number, y: number, layer: number, id: number, every = 0) {
    const est = this.ground(x, y, layer);
    if (!this.photoOn || !this.photo || this.near?.inside(x, y) || this.splats?.roadHeightAt(x, y) != null || (layer === 0 && this.realWalls?.groundAt(x, y) != null) || (layer === 0 && (this.garages.floorAt(x, y) ?? this.fronts.driveAt(x, y)) !== null)) return est;
    const hit = this.feetCache.get(id);
    if (every > 0 && hit && this.t - hit.t < every) return hit.y; // recent enough
    // on a bridge elsewhere in the country the estimate can be metres off: follow the deck we were on
    const f = layer === 1 && !this.w.frame.home ? this.photo.floorNear(x, hit ? hit.y : est, y, hit ? 60 : 250)
      : this.photo.floorBelow(x, est + 40, y, 160); // from 4 m above the estimate: below any bridge deck, above any bump
    const v = f === null ? est : f;
    this.feetCache.set(id, { y: v, t: this.t });
    if (this.feetCache.size > 400) for (const k of this.feetCache.keys()) { this.feetCache.delete(k); if (this.feetCache.size < 300) break; }
    return v;
  }

  /**
   * Shooting direction (sim angle from the player) for a screen point (client px), or the crosshair (screen
   * centre) when null: a ray from the camera through that point, onto the first person, car, or the ground.
   */
  aimAt(screen: { x: number; y: number } | null, seat = 0): number {
    if (seat !== this.vi || seat !== this.c.seat) {
      const was = this.vi;
      this.useView(seat);
      try { return asSeat(this.c, seat, () => this.aimAt(screen, seat)); } finally { this.useView(was); }
    }
    const c = this.c, pl = c.player;
    const full = this.gl.domElement.getBoundingClientRect(), f = this.views[seat]?.rect ?? seatRects(1)[0];
    const rect = { left: full.left + f.x * full.width, top: full.top + f.y * full.height, width: f.w * full.width, height: f.h * full.height };
    const nx = screen ? ((screen.x - rect.left) / rect.width) * 2 - 1 : 0, ny = screen ? -(((screen.y - rect.top) / rect.height) * 2 - 1) : 0.12; // (the crosshair: 44% down)
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.cam);
    const o = ray.ray.origin, d = ray.ray.direction;
    // nearest person or car the ray passes through (sim bodies as upright cylinders)
    let bestT = Infinity, onPerson = false;
    const test = (x: number, z: number, r: number, h: number, base: number, person = true) => {
      const ox = o.x - x, oz = o.z - z, a = d.x * d.x + d.z * d.z, b = 2 * (ox * d.x + oz * d.z), cc = ox * ox + oz * oz - r * r;
      const disc = b * b - 4 * a * cc; if (disc < 0 || a < 1e-9) return;
      const t = (-b - Math.sqrt(disc)) / (2 * a); if (t <= 0 || t >= bestT) return;
      const y = o.y + d.y * t; if (y < base - 2 || y > base + h) return;
      bestT = t; onPerson = person;
    };
    const room = shopOf(c, pl.shop), floor = room ? this.roomFloor(room) + (pl.up ?? 0) : null; // in a shop: its floor, far under the street
    if (room && floor !== null) { for (const p of c.peds) if (p.clerk === room.id && p.state !== 'down') test(p.x, p.y, 5, 19, floor); }
    else {
      for (const p of c.peds) if (p.state !== 'down' && p.clerk === undefined && Math.hypot(p.x - pl.x, p.y - pl.y) < 900) test(p.x, p.y, 5, 19, this.ground(p.x, p.y, 0));
      for (const k of c.cars) if (k.driver !== 'player' && Math.hypot(k.x - pl.x, k.y - pl.y) < 900) test(k.x, k.y, MODELS[k.kind].w / 2 + 4, 16, this.ground(k.x, k.y, k.layer), false);
    }
    this.aimOn[seat] = onPerson;
    let tx: number, tz: number, ty: number;
    if (bestT < Infinity) { tx = o.x + d.x * bestT; tz = o.z + d.z * bestT; ty = o.y + d.y * bestT; }
    else {
      // else where it meets the ground near the player (aiming above the horizon: keep the ray's heading)
      const gy = (floor ?? this.ground(pl.x, pl.y, pl.layer)) + 10;
      const t = d.y < -1e-3 ? (gy - o.y) / d.y : Infinity;
      if (t < 8000) { tx = o.x + d.x * t; tz = o.z + d.z * t; ty = gy; }
      else { tx = o.x + d.x * 3000; tz = o.z + d.z * 3000; ty = o.y + d.y * 3000; }
    }
    this.aimPt[seat] = new THREE.Vector3(tx, ty, tz);
    if (Math.hypot(tx - pl.x, tz - pl.y) < 8) return this.camYaw; // clicked on yourself
    return Math.atan2(tz - pl.y, tx - pl.x);
  }

  /** 'off' | 'loading' | 'on' | an error message — for the HUD. */
  get photoStatus() { return !this.photo ? (this.photoErr || 'off') : this.photo.error ? this.photo.error : this.photoOn ? 'on' : 'loading'; }
  get photoCredits() { return this.photoOn && this.photo ? this.photo.attributions() : ''; }

  private buildFxExtras() {
    this.scene.add(this.world);
    const token = ionToken(), home = this.w;
    if (token) {
      this.photoComing = true;
      // loaded on demand: players without a token never download the 3D tiles library
      import('./photoreal').then(({ PhotoReal }) => {
        this.photoComing = false;
        this.photo = new PhotoReal(token, this.cam, this.gl, (x, z) => surfaceAt(this.w, x, z, 0), this.w, (x, z) => surfaceAt(this.w, x, z, 1), this.sunlight);
        this.photo.setQuality(this.lowQ);
        this.scene.add(this.photo.holder);
        this.scene.add(this.photo.extras); // our own clean walls for reshaped buildings
        if (this.near) this.photo.setNear(this.near);
        if (this.splats) this.photo.setHoles(this.splats.holes());
      }).catch((err) => { console.warn('Photoreal tiles unavailable', err); this.photoErr = String(err); this.photoComing = false; });
      if (STREET_SPLATS() && !isLite()) {
        import('./streetSplats').then(({ StreetSplats }) => StreetSplats.create(this.gl, isLightDevice())).then((sp) => {
          if (!sp) return;
          this.homeSplats = sp; sp.sunlight = this.sunlight;
          sp.ground = (x, z) => fineHeightAt(this.w, x, z); sp.cover = (x, z) => coverAt(this.w, x, z); // the floor under it
          this.scene.add(sp.group);
          sp.onChange = () => { this.photo?.setHoles(this.splats ? sp.holes() : []); this.treeAt.set(1e9, 1e9); }; // a scene replaces the scan there, and our stand-in trees
          this.splatAt.set(1e9, 1e9);
        }).catch((err) => console.warn('Street scenes unavailable', err));
      }
      if (REAL_WALLS()) {
        import('./realWalls').then(({ RealWalls }) => RealWalls.create(this.gl, isLightDevice(), (x, z) => fineHeightAt(this.w, x, z), (x, z) => roadAt(this.w, x, z, 0, 20) !== null)).then((rw) => {
          if (!rw) return;
          this.homeWalls = rw; rw.dress = this.garages;
          rw.onCars = (name, cars) => (home.spotCars ??= new Map()).set(name, cars);
          home.rebuilt = (x, y) => rw.inZone(x, y) || !!this.near?.inside(x, y);
          this.scene.add(rw.group);
        }).catch((err) => console.warn('Rebuilt walls unavailable', err));
      }
      if (NEAR_CITY && this.nearImgs) {
        const imgs = this.nearImgs;
        import('./nearcity').then(({ NearCity }) => NearCity.create(this.w, imgs)).then((nc) => {
          if (!nc) return;
          this.near = nc;
          this.lamps.push(...nc.lamps); // their pools of light at night
          nc.setLowQuality(this.lowQ);
          nc.group.visible = false;
          this.scene.add(nc.group);
          this.photo?.setNear(nc);
          this.treeAt.set(1e9, 1e9); // re-plant on the rebuilt ground
        }).catch((err) => console.warn('Near city unavailable', err));
      }
    }
    // the dark under cars, where no light gets in; in light mode it is all the shadow there is
    const soft = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
    const spots = (alpha: (u: number, v: number) => number, n: number) => {
      const sc = document.createElement('canvas'); sc.width = sc.height = 64;
      const sg = sc.getContext('2d')!, si = sg.createImageData(64, 64);
      for (let k = 0; k < 4096; k++) si.data[k * 4 + 3] = 205 * alpha((k % 64) / 31.5 - 1, (k >> 6) / 31.5 - 1);
      sg.putImageData(si, 0, 0);
      const dark = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 });
      dark.onBeforeCompile = (sh) => { // each one's strength is its height (they are flat)
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vDark;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDark = length(instanceMatrix[1].xyz);');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDark;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vDark;');
      };
      const m = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), dark, n);
      m.count = 0; m.renderOrder = 1;
      this.scene.add(m);
      return m;
    };
    this.blobs = spots((u, v) => soft((1 - Math.abs(u)) / 0.34) * soft((1 - Math.abs(v)) / 0.34), 400); // a soft-edged box, darkest under the car
    this.feetBlobs = spots((u, v) => soft(1 - Math.hypot(u, v)), 300); // round, fading out from the feet
    this.scene.add(this.fx.group, this.blastLight, this.planes.group);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < this.rainPos.length / 6; i++) {
      const x = (Math.random() - 0.5) * 900, y = Math.random() * 500, z = (Math.random() - 0.5) * 900;
      this.rainPos.set([x, y, z, x + 1.5, y + 10, z + 0.8], i * 6);
    }
    this.rainLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xb4bec8, transparent: true, opacity: 0, depthWrite: false }));
    this.rainLines.frustumCulled = false; this.rainLines.visible = false;
    this.scene.add(this.rainLines);
    this.debrisMesh = inst(new THREE.CylinderGeometry(0.62, 0.5, 0.14, 3).translate(0, 0.07, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.2, flatShading: true }), 160, true);
    this.scene.add(this.debrisMesh);
  }

  private updateGps() {
    const c = this.c, pc = playerCar(c);
    const px = pc ? pc.x : c.player.x, py = pc ? pc.y : c.player.y;
    const target = c.mission?.target ?? (c.job ? c.job.points[c.job.idx] : null);
    this.gpsT -= this.frameDt;
    if (!target || Math.hypot(target.x - px, target.y - py) < 80) { this.gps = []; return; }
    if (this.gpsT <= 0) {
      this.gpsT = 1;
      const w = this.w, path = route(w, nearestNode(w, px, py), nearestNode(w, target.x, target.y), 3000) ?? []; // too far to search: straight line
      const pts: number[] = [px, py];
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const ei = w.nodes[a].edges.find((e) => (w.edges[e].a === a && w.edges[e].b === b) || (w.edges[e].b === a && w.edges[e].a === b));
        if (ei === undefined) { pts.push(w.nodes[b].x, w.nodes[b].y); continue; }
        const e = w.edges[ei], fwd = e.a === a, n = e.pts.length / 3;
        for (let k = 0; k < n; k++) { const j = (fwd ? k : n - 1 - k) * 3; pts.push(e.pts[j], e.pts[j + 1]); }
      }
      pts.push(target.x, target.y);
      this.gps = pts;
    }
  }

  /** Once per ~1.5 s, read the painted stall lines of the nearest unscanned lot and park cars on them. */
  private scanNearbyLot(dt: number) {
    if (!this.photoOn || !this.photo || !this.w.frame.home) return;
    this.lotScanT -= dt;
    if (this.lotScanT > 0) return;
    this.lotScanT = 1.5;
    const c = this.c, pc = playerCar(c), px = pc ? pc.x : c.player.x, pz = pc ? pc.y : c.player.y;
    let best: { id: number; pts: number[] } | null = null, bd = 1500;
    for (const l of this.w.lots) {
      if (this.lotsScanned.has(l.id) || this.w.lotStalls.has(l.id)) continue; // the detailed map already has its stalls
      let d = Infinity;
      for (let i = 0; i < l.pts.length; i += 2) d = Math.min(d, Math.hypot(l.pts[i] - px, l.pts[i + 1] - pz));
      if (d < bd) { bd = d; best = l; }
    }
    if (!best) return;
    this.lotsScanned.add(best.id);
    let gx = 0, gz = 0; for (let i = 0; i < best.pts.length; i += 2) { gx += best.pts[i]; gz += best.pts[i + 1]; }
    gx /= best.pts.length / 2; gz /= best.pts.length / 2;
    try {
      const stalls = scanLot(this.gl, this.photo.holder, best.pts, px, pz, this.ground(gx, gz, 0));
      if (stalls) setLotLayout(c, best.id, stalls);
    } catch (err) { console.warn('lot scan failed', err); }
  }

  /** The dark under cars and at people's feet, on the photo ground. Wider and stronger in light mode, which has no shadows. */
  private updateBlobs() {
    const c = this.c, P = this.feetBlobs;
    let B = this.blobs;
    B.count = P.count = 0;
    if (!this.photoOn && !this.lowQ) return; // the drawn city on a fast machine has real shadows
    const cx = this.camPos.x, cz = this.camPos.z, wide = this.lowQ, L = wide ? 1.15 : 1.12, W = wide ? 1.35 : 1.2;
    const put = (x: number, y: number, a: number, sx: number, sz: number, layer: number, k: number, on?: { h: number; p: number; r: number }) => {
      if (B.count >= B.instanceMatrix.count || Math.abs(x - cx) > 1400 || Math.abs(y - cz) > 1400) return;
      this.q.setFromEuler(this.e.set(on?.r ?? 0, -a, on?.p ?? 0, 'YZX'));
      this.m4.compose(this.v.set(x, (on?.h ?? this.ground(x, y, layer)) + 0.6, y), this.q, this.s.set(sx, k, sz));
      B.setMatrixAt(B.count++, this.m4);
    };
    for (const k of c.cars) if (!k.wet) { const m = MODELS[k.kind]; put(k.x, k.y, k.a, m.l * L, m.w * W, k.layer, wide ? 1 : 0.72, this.carSmooth.get(k.id)); } // (along the slope the car stands on: laid flat, it sank at one end and the car seemed to float)
    const foot = wide ? 14 : 10, weak = wide ? 0.95 : 0.5; // people's own shadows do the rest
    B = P;
    for (const p of c.peds) if (p.state !== 'down' && p.clerk === undefined) put(p.x, p.y, 0, foot, foot, 0, weak);
    if (c.player.car < 0 && c.player.plane < 0 && !c.player.swim && c.player.shop === undefined && c.player.exitT <= 0.15 && !(c.player.board?.phase === 1 && c.player.board.t > 0.35)) put(c.player.x, c.player.y, 0, foot, foot, c.player.layer, weak);
    B = this.blobs;
    for (const p of c.planes) if (p.up < 5) put(p.x, p.y, p.a, 85, 22, 0, 0.6);
    B.instanceMatrix.needsUpdate = P.instanceMatrix.needsUpdate = true;
  }

  /** Explosions, flying bumpers, and the particle pass. */
  private updateWrecks(dt: number) {
    const c = this.c;
    for (const b of c.blasts) {
      if (b.t <= this.lastBlast) continue;
      this.lastBlast = b.t;
      const h = this.ground(b.x, b.y, 0) + (b.up ?? 0);
      this.blastLight.position.set(b.x, h + 25, b.y); this.blastLight.intensity = 6e4;
      const r = Math.random;
      for (let k = 0; k < 45; k++) {
        const a = r() * Math.PI * 2, up = r();
        this.fx.emit('fire', b.x, h + 6 + r() * 8, b.y, Math.cos(a) * (40 + r() * 70), 30 + up * 90, Math.sin(a) * (40 + r() * 70), 0.6 + r() * 0.7, 14 + r() * 10, 30, r() < 0.5 ? 0xff8a20 : 0xffd060);
      }
      for (let k = 0; k < 30; k++) {
        const a = r() * Math.PI * 2;
        this.fx.emit('smoke', b.x, h + 10, b.y, Math.cos(a) * 30 * r(), 25 + r() * 40, Math.sin(a) * 30 * r(), 4 + r() * 3, 18, 60 + r() * 30, 0x242220);
      }
    }
    this.blastLight.intensity *= Math.exp(-dt * 7);
    // Rain: streaks fall in a box that follows the camera (positions are camera-relative).
    const rain = c.rain;
    this.rainLines.visible = rain > 0.02;
    if (this.rainLines.visible) {
      const P = this.rainPos, fall = 520 * dt, n = Math.floor((P.length / 6) * Math.min(1, rain * 1.2));
      for (let i = 0; i < P.length / 6; i++) {
        const o = i * 6;
        P[o + 1] -= fall; P[o + 4] -= fall; P[o] -= fall * 0.15; P[o + 3] -= fall * 0.15;
        if (P[o + 1] < -60) { const x = (Math.random() - 0.5) * 900, z = (Math.random() - 0.5) * 900, y = 380 + Math.random() * 120; P.set([x, y, z, x + 1.5, y + 10, z + 0.8], o); }
      }
      (this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.rainLines.geometry.setDrawRange(0, n * 2);
      this.rainLines.position.copy(this.camPos);
      (this.rainLines.material as THREE.LineBasicMaterial).opacity = 0.6 * rain;
    }
    const D = this.debrisMesh;
    D.count = 0;
    for (const d of c.debris) {
      if (D.count >= D.instanceMatrix.count) break;
      this.q.setFromEuler(this.e.set(d.z > 0 ? d.t * 3 : 0, -d.a, 0, 'YXZ'));
      this.m4.compose(this.v.set(d.x, this.ground(d.x, d.y, 0) + d.z, d.y), this.q, this.s.set(0.5 + d.len * 0.45, 1, d.len));
      D.setColorAt(D.count, this.cc.set(d.color));
      D.setMatrixAt(D.count++, this.m4);
    }
    D.instanceMatrix.needsUpdate = true; if (D.instanceColor) D.instanceColor.needsUpdate = true;
    this.fx.update(dt, this.cam);
  }

  private buildFx() {
    this.buildFxExtras();
    this.beams = inst(new THREE.CylinderGeometry(9, 9, 220, 16, 1, true).translate(0, 110, 0), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, fog: false }), 32);
    this.glows = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff }), 700);
    this.tracers = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tracers.frustumCulled = false;
    this.pick = inst(new THREE.BoxGeometry(8, 8, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x222222, roughness: 0.5 }), Math.max(1, this.c.pickups.length), true);
    this.pickCross = inst(new THREE.BoxGeometry(8.4, 2.2, 2.2), new THREE.MeshBasicMaterial({ color: 0xffffff }), Math.max(1, this.c.pickups.length * 4));
    this.gun = inst(new THREE.BoxGeometry(4.2, 1.4, 1).translate(1.6, 0, 0), new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.3, metalness: 0.8 }), 1);
    this.scene.add(this.beams, this.glows, this.tracers, this.pick, this.pickCross, this.gun);
  }

  resize(w: number, h: number) {
    this.gl.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.photo?.tiles.setResolutionFromRenderer(this.cam, this.gl);
    this.ovK = Math.min(2, window.devicePixelRatio || 1);
    this.overlay.width = Math.round(window.innerWidth * this.ovK); this.overlay.height = Math.round(window.innerHeight * this.ovK);
    if (this.views.length) this.layout(this.views.length, true);
  }
  /** Turn player `i`'s camera (split-screen; player 1 by default). */
  orbit(dx: number, dy = 0, i = 0) {
    const was = this.vi;
    this.useView(i);
    this.orbitYaw += dx;
    this.pitch = Math.max(0.08, Math.min(0.9, this.pitch + dy));
    this.useView(was);
  }
  /** Which way player `i`'s camera faces. */
  private chest(p: Ped, out = new THREE.Vector3()) {
    const room = p.clerk !== undefined ? shopOf(this.c, p.clerk) : undefined;
    return out.set(p.x, (room ? this.roomFloor(room) : this.ground(p.x, p.y, 0)) + 13, p.y);
  }

  /** A controller's aim locked on a person: the crosshair turns red and the tracers go to their chest. */
  lockOn(seat: number, p: Ped) { this.aimOn[seat] = true; this.aimPt[seat] = this.chest(p); }

  /** Where a person's chest shows in a player's view, as fractions of it (null: behind the camera). */
  screenOf(seat: number, p: Ped): { x: number; y: number } | null {
    if (seat !== this.vi) { const was = this.vi; this.useView(seat); try { return this.screenOf(seat, p); } finally { this.useView(was); } }
    const v = this.chest(p, this.v).project(this.cam);
    return v.z > 1 ? null : { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }
  /** Where a spot `up` above the ground is on player `seat`'s part of the screen (0 … 1), if it's in front of them. */
  screenAt(seat: number, x: number, y: number, up: number): { x: number; y: number } | null {
    if (seat !== this.vi) { const was = this.vi; this.useView(seat); try { return this.screenAt(seat, x, y, up); } finally { this.useView(was); } }
    const v = this.v.set(x, this.ground(x, y, 0) + up, y).project(this.cam);
    return v.z > 1 || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.9 ? null : { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }
  camYawOf(i: number) { return i === this.vi ? this.camYaw : this.views[i]?.camYaw ?? this.camYaw; }
  /** Each player's part of the screen (fractions from the top left). */
  get viewRects() { return this.views.length ? this.views.map((v) => v.rect) : seatRects(1); }

  private useView(i: number) {
    if (i === this.vi || !this.views[i]) return;
    const o = this.views[this.vi], n = this.views[i];
    o.cam = this.cam; o.camPos = this.camPos; o.camLook = this.camLook; o.camH = this.camH; o.yaw = this.yaw; o.orbitYaw = this.orbitYaw;
    o.pitch = this.pitch; o.first = this.first; o.camYaw = this.camYaw; o.view = this.view; o.fovK = this.fovK; o.aimW = this.aimW;
    this.cam = n.cam; this.camPos = n.camPos; this.camLook = n.camLook; this.camH = n.camH; this.yaw = n.yaw; this.orbitYaw = n.orbitYaw;
    this.pitch = n.pitch; this.first = n.first; this.camYaw = n.camYaw; this.view = n.view; this.fovK = n.fovK; this.aimW = n.aimW;
    this.vi = i;
  }
  /** One camera per player, each with its part of the screen; Google's city streams for all of them. */
  private layout(n: number, force = false) {
    if (n === this.views.length && !force) return;
    this.useView(0);
    if (!this.views.length) this.views.push({ cam: this.cam, camPos: this.camPos, camLook: this.camLook, camH: this.camH, yaw: this.yaw, orbitYaw: this.orbitYaw, pitch: this.pitch, first: this.first, camYaw: this.camYaw, view: this.view, fovK: this.fovK, aimW: this.aimW, rect: seatRects(1)[0] });
    while (this.views.length > n) { const v = this.views.pop()!; this.photo?.tiles.deleteCamera(v.cam); }
    while (this.views.length < n) {
      const cam = new THREE.PerspectiveCamera(58, 1, this.cam.near, this.cam.far);
      const pl = this.c.seats[this.views.length]?.player;
      this.views.push({ cam, camPos: new THREE.Vector3(), camLook: new THREE.Vector3(), camH: this.camH, yaw: pl?.a ?? this.yaw, orbitYaw: 0, pitch: 0.32, first: true, camYaw: pl?.a ?? this.yaw, view: 1, fovK: 1, aimW: 0, rect: seatRects(1)[0] });
    }
    this.gl.getSize(this.size);
    const rects = seatRects(n);
    this.views.forEach((v, i) => {
      v.rect = rects[i];
      const cam = i === this.vi ? this.cam : v.cam, w = Math.max(1, v.rect.w * this.size.x), h = Math.max(1, v.rect.h * this.size.y);
      cam.aspect = w / h; cam.updateProjectionMatrix();
      if (i === this.vi) this.fovK = n === 2 ? 0.78 : 1; else v.fovK = n === 2 ? 0.78 : 1;
      if (this.photo) { this.photo.tiles.setCamera(cam); this.photo.tiles.setResolution(cam, w, h); }
    });
    if (n === 1) this.views = []; // back to one player: plain full screen
  }
  dispose() {
    this.overlay.remove(); this.gone = true; const look = this.look; this.look = null; look?.dispose();
    this.wrecks.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
    });
    this.around?.dispose();
    this.rooms.dispose();
    this.homes.dispose();
    this.garages.dispose(); this.fronts.dispose(); this.shopFronts.dispose();
    this.gl.dispose();
  }

  render(dt: number) {
    this.frameDt = dt;
    const c = this.c;
    this.t += dt;
    const night = nightness(c.clock), gold = Math.min(1, golden(c.clock));
    const n = c.seats.length;
    if (n > 1 || this.views.length) this.layout(n);
    if (n > 1) {
      // split-screen: every player's camera first (Google's city then streams for all of them at once)
      for (let i = n - 1; i >= 0; i--) { useSeat(c, i); this.useView(i); this.updateCamera(dt); }
      if (this.photo) for (const v of this.views) {
        const cam = v === this.views[this.vi] ? this.cam : v.cam;
        this.photo.tiles.setCamera(cam); this.photo.tiles.setResolution(cam, Math.max(1, v.rect.w * this.size.x), Math.max(1, v.rect.h * this.size.y));
      }
    } else {
      this.updateCamera(dt);
      this.updateEnv(night, gold);
    }
    // Photorealistic Rocklin (Google 3D tiles) replaces the procedural world once it's loaded and aligned.
    if (this.photo) {
      if (this.photo.error) {
        console.warn('Photoreal city off:', this.photo.error);
        this.scene.remove(this.photo.holder); this.scene.remove(this.photo.extras); this.photo.dispose(); this.photoOn = false;
        this.photoErr = this.photo.error; this.photo = null;
      } else {
        const pc = playerCar(c), px = pc ? pc.x : c.player.x, pz = pc ? pc.y : c.player.y;
        const out = this.lookOut(); // in a shop: the street outside its windows
        if (n > 1 || c.player.shop === undefined || out) this.photo.update(out ?? this.cam, px, pz, night, gold, c.rain); // (in a house: it keeps what it had)
        this.photoOn = this.photo.ready;
        this.photo.holder.visible = this.photo.extras.visible = this.photoOn; // while it loads, the drawn city alone
      }
    }
    const wasDrawn = this.world.visible;
    this.world.visible = !this.photoOn;
    if (this.realWalls) {
      this.realWalls.group.visible = this.photoOn || !!this.scan;
      if (this.photoOn && this.photo) this.realWalls.update(this.camLook.x, this.camLook.z, this.photo);
      else if (this.scan) { this.realWalls.update(this.camLook.x, this.camLook.z, this.scan); this.scan.light(night, gold); }
    }
    if (this.splats) {
      this.splats.group.visible = this.photoOn;
      if (this.photoOn && Math.hypot(this.camLook.x - this.splatAt.x, this.camLook.z - this.splatAt.y) > 200) {
        this.splatAt.set(this.camLook.x, this.camLook.z);
        void this.splats.update(this.camLook.x, this.camLook.z);
      }
    }
    if (this.near) {
      const was = this.near.group.visible;
      this.near.group.visible = this.photoOn;
      if (was !== this.near.group.visible) this.treeAt.set(1e9, 1e9);
    }
    this.sun.castShadow = !this.lowQ;
    this.updateTrees();
    this.updateFurniture();
    if (this.world.visible) {
      this.drawn.update(this.camLook.x, this.camLook.z, dt, this.fogFar * this.view, 4, this.lowQ);
    } else if (wasDrawn) this.drawn.clear(); // Google's city has taken over
    this.infill.group.visible = this.photoOn;
    if (this.photoOn && !this.w.frame.home) this.infill.update(this.w, this.camLook.x, this.camLook.z, dt, this.photo!.tint);
    else if (this.photoOn) this.infill.sheet(this.w, this.camLook.x, this.camLook.z, dt, this.photo!.tint, (x, y) => !!this.near?.inside(x, y) || coverAt(this.w, x, y) === 'water');
    const at = playerCar(c) ?? c.player;
    const mode = this.photoOn ? 'scan' : 'drawn';
    this.shopFronts.update(this.w, c.shops, this.probe, at.x, at.y, dt, night, mode, (s) => c.seats.some((q) => q.player.shop === s.id));
    this.fronts.update(frontsOf(this.w), this.probe, at.x, at.y, dt, night, (g) => this.garages.moving(g), mode, { pads: this.shopFronts.pads, v: this.shopFronts.version });
    this.garages.update(c, 1 - night, this.scene.environmentIntensity, !!this.realWalls?.group.visible);
    this.updateCars(night);
    this.planes.update(c.planes, playerPlane(c), this.camPos, dt, (p) => this.planeY(p));
    this.updatePeople();
    this.updateWrecks(dt);
    this.updateBlobs();
    this.scanNearbyLot(dt);
    this.updateMarkers(night);
    this.updateCombat();
    this.updateSkids();
    this.rooms.update(c, 1 - night);
    this.homes.update(c, 1 - night);
    this.updateAround(dt);
    this.markLook();
    if (n === 1) { this.windowsOut(0, night, gold); const undo = this.roomLight(); this.gl.render(this.scene, this.cam); undo?.(); this.drawLook(); this.drawOverlay(); return; }
    this.drawLook(); // (out of the way)
    // each player's picture in their part of the screen, the sun's shadows round each of them
    this.gl.getSize(this.size);
    const W = this.size.x, H = this.size.y;
    this.gl.setScissorTest(true);
    for (let i = 0; i < n; i++) {
      useSeat(c, i); this.useView(i);
      this.updateEnv(night, gold);
      const r = this.views[i].rect, x = Math.round(r.x * W), y = Math.round((1 - r.y - r.h) * H), w = Math.round(r.w * W), h = Math.round(r.h * H);
      this.gl.setViewport(x, y, w, h); this.gl.setScissor(x, y, w, h);
      this.windowsOut(i, night, gold);
      const undo = this.roomLight();
      this.gl.render(this.scene, this.cam);
      undo?.();
    }
    this.gl.setScissorTest(false);
    this.gl.setViewport(0, 0, W, H);
    this.ov.clearRect(0, 0, this.overlay.width, this.overlay.height);
    const OW = this.overlay.width / this.ovK, OH = this.overlay.height / this.ovK;
    for (let i = 0; i < n; i++) {
      useSeat(c, i); this.useView(i);
      const r = this.views[i].rect;
      this.drawOverlay({ x: r.x * OW, y: r.y * OH, w: r.w * OW, h: r.h * OH });
    }
    useSeat(c, 0); this.useView(0);
  }

  /** Everything up in the street that no room has in it (the real city's pieces are drawn wherever the camera looks, so they must be told). `all`: its traffic and garages too. */
  private outdoors(all: boolean) {
    const l: (THREE.Object3D | null | undefined)[] = [this.photo?.holder, this.photo?.extras, this.realWalls?.group, this.near?.group, this.splats?.group, this.forest?.group, this.infill.group, this.world, this.shopFronts.group, this.trees?.trunk, ...(this.trees?.crown ?? []), ...this.posts, this.lampHeads, this.tl];
    if (all) { l.push(this.garages.group, this.fronts.group, this.planes.group); for (const set of this.cars.values()) l.push(...Object.values(set)); }
    return l.filter((o): o is THREE.Object3D => !!o);
  }
  private outs: WindowView[] = [];
  /** The street at a shop's door, where its front stands. */
  private streetAt(s: Shop) { const o = outside(s); return this.shopFronts.front(s.id)?.y ?? this.ground(o.x, o.y, 0) + 2.5; }
  /** Players in a shop: have the city load for the street outside it, not for a camera far under the ground. The first such eye. */
  private lookOut(): THREE.PerspectiveCamera | null {
    const T = this.photo!.tiles, c = this.c; let first: THREE.PerspectiveCamera | null = null;
    c.seats.forEach((q, i) => {
      const s = shopOf(c, q.player.shop), own = i === this.vi ? this.cam : this.views[i]?.cam ?? this.cam, shop = s && s.kind !== 'home' ? s : null, o = this.outs[i];
      if (shop) {
        const v = (this.outs[i] ??= new WindowView());
        v.stand(shop, this.streetAt(shop)); T.setCamera(v.eye); T.setResolution(v.eye, 1600, 800); T.deleteCamera(own); first ??= v.eye;
      } else if (o && T.hasCamera(o.eye)) { T.deleteCamera(o.eye); o.drop(); if (!T.hasCamera(own)) { T.setCamera(own); T.setResolutionFromRenderer(own, this.gl); } }
    });
    for (let i = c.seats.length; i < this.outs.length; i++) if (T.hasCamera(this.outs[i].eye)) { T.deleteCamera(this.outs[i].eye); this.outs[i].drop(); }
    return first;
  }
  /** The picture in the shop windows (windowView.ts) for the swapped-in player, if they're in a shop and can see them. */
  private windowsOut(i: number, night: number, gold: number) {
    const s = shopOf(this.c, this.c.player.shop);
    if (!s || s.kind === 'home') return;
    const v = (this.outs[i] ??= new WindowView()), floor = this.rooms.floor(this.w, s), street = this.streetAt(s);
    if (v.seen(this.cam, s)) {
      const size = this.gl.getDrawingBufferSize(new THREE.Vector2()), r = this.views[i]?.rect, k = this.lowQ ? 0.6 : 1;
      const w = Math.max(2, Math.round(size.x * (r?.w ?? 1) * k)), h = Math.max(2, Math.round(size.y * (r?.h ?? 1) * k));
      const front = this.shopFronts.front(s.id)?.root, camH = this.camH, hide = ([this.rooms.group, front, this.rainLines, this.pick, this.pickCross] as (THREE.Object3D | undefined)[]).filter((o) => o?.visible) as THREE.Object3D[];
      v.take(this.gl, this.cam, s, floor, street, w, h, this.lowQ ? 4 : 2, (cam) => {
        for (const o of hide) o.visible = false;
        this.camH = street; this.updateEnv(night, gold); // the sun over the street, not over the room
        this.gl.render(this.scene, cam);
        this.camH = camH;
        for (const o of hide) o.visible = true;
      });
    }
    v.show(s, floor, street);
  }

  /** Inside a shop (the swapped-in player): the room's own light instead of the sky's, until `undo`. */
  private roomLight(): (() => void) | null {
    const s = shopOf(this.c, this.c.player.shop);
    if (!s) return null;
    const sc = this.scene, env = sc.environment, ei = sc.environmentIntensity, sun = this.sun.intensity, hemi = this.hemi.intensity, exp = this.gl.toneMappingExposure;
    if (s.kind === 'home') { sc.environment = this.homes.env(this.c, s, (this.c.player.up ?? 0) > FH * 5 ? 1 : 0); sc.environmentIntensity = 0.9 * this.homes.envScale(this.c, s, 1 - nightness(this.c.clock)); }
    else { const q = this.rooms.envOf(s); sc.environment = q.map; sc.environmentIntensity = q.k; }
    this.sun.intensity = 0; this.hemi.intensity = 0.05; this.gl.toneMappingExposure = 1;
    // the city far overhead isn't worth going through, nor are the sun's shadows
    const far = this.cam.far, sh = this.gl.shadowMap.autoUpdate; this.cam.far = 1300; this.cam.updateProjectionMatrix(); this.gl.shadowMap.autoUpdate = false;
    const away = this.outdoors(s.kind !== 'home').filter((o) => o.visible);
    for (const o of away) o.visible = false;
    return () => { for (const o of away) o.visible = true; this.cam.far = far; this.cam.updateProjectionMatrix(); this.gl.shadowMap.autoUpdate = sh; sc.environment = env; sc.environmentIntensity = ei; this.sun.intensity = sun; this.hemi.intensity = hemi; this.gl.toneMappingExposure = exp; };
  }

  /** Cars and people take their reflections and soft light from the street they are in. */
  private updateAround(dt: number) {
    if (this.lowQ || !this.photoOn || !this.photo || this.c.player.shop !== undefined) return;
    this.around ??= new Surroundings(this.gl, this.scene);
    const pl = playerCar(this.c) ?? this.c.player, room = garageAt(this.w, pl.x, pl.y), { x, y: z } = room ? room.at(50, (room.left + room.right) / 2) : pl; // (in a garage: from its drive)
    const hide: THREE.Object3D[] = [this.blobs, this.feetBlobs, this.glows, this.beams, this.fx.group, this.rainLines, this.skids, this.pick, this.pickCross, this.gun];
    for (const set of this.cars.values()) hide.push(...Object.values(set));
    hide.push(this.planes.group, ...Object.values(this.ped)); if (this.people) hide.push(this.people.group);
    this.around.update(dt, x, this.camH, z, this.photo.tint, hide);
  }

  private updateEnv(night: number, gold: number) {
    const c = this.c;
    const ang = ((c.clock - 6) / 12) * Math.PI;
    const elev = Math.sin(ang);
    const day = Math.max(0, Math.min(1, elev * 3 + 0.2)) * (1 - night);
    const dir = night > 0.5 ? this.v.set(-0.4, 0.8, 0.35) : this.v.set(Math.cos(ang) * 0.9, Math.max(0.16, elev), 0.45);
    dir.normalize();
    if (this.photoOn && night <= 0.5) { // 36° to 50° up: no shadows across the whole street, none hidden under whoever casts them
      const flat = Math.hypot(dir.x, dir.z); dir.y = Math.min(flat * 1.19, Math.max(flat * 0.73, dir.y)); dir.normalize();
    }
    const L = SUN_D, snap = (2 * SUN_R) / this.sun.shadow.mapSize.x;
    const tx = Math.round(this.camLook.x / snap) * snap, tz = Math.round(this.camLook.z / snap) * snap;
    this.sun.position.set(tx + dir.x * L, this.camH + dir.y * L, tz + dir.z * L);
    this.sun.target.position.set(tx, this.camH, tz);
    this.sunlight.update(this.sun, dir, (night > 0.5 ? 0.35 : 1 - night) * (1 - 0.85 * c.rain), gold);
    this.sun.color.setRGB(1, 1 - gold * 0.3, 1 - gold * 0.58).lerp(this.cc.set(0x8fa6ff), night);
    this.sun.intensity = 0.25 + 2.6 * day + 0.2 * night;
    this.hemi.intensity = 0.15 + 0.25 * (1 - night);
    const lit = !!this.around?.on; // the captured street is already as dark, warm or grey as the time and weather make it (the film curve crushes a dim one)
    this.scene.environmentIntensity = lit ? 1 + 3 * night : 0.12 + 0.88 * (1 - night) * (1 - gold * 0.35);
    this.scene.backgroundIntensity = 0.03 + 0.97 * (1 - night) * (1 - gold * 0.3);
    (this.scene.fog as THREE.Fog).color.set(0xbccad6).lerp(this.cc.set(0xe7b48a), gold * 0.55).lerp(this.cc.set(0x0b1022), night);
    this.gl.toneMappingExposure = 0.95 + night * 0.35;
    // Weather: overcast light, nearer grey fog, darker shinier (wet) roads.
    const rain = c.rain;
    if (rain > 0.001) {
      this.sun.intensity *= 1 - 0.75 * rain;
      if (!lit) this.scene.environmentIntensity *= 1 - 0.55 * rain;
      this.gl.toneMappingExposure *= 1 - 0.28 * rain;
      this.hemi.intensity *= 1 - 0.4 * rain;
      this.scene.backgroundIntensity *= 1 - 0.55 * rain;
      (this.scene.fog as THREE.Fog).color.lerp(this.cc.set(0x6f7882), rain * (1 - night) * 0.9);
    }
    // High up the horizon is in plain sight: far things must fade into the sky behind them, not stand out pale against it.
    if (this.view > 1) (this.scene.fog as THREE.Fog).color.lerp(this.cc.set(0x9394a0).multiplyScalar(this.scene.backgroundIntensity ** 1.19), Math.min(1, (this.view - 1) * 1.5));
    (this.scene.fog as THREE.Fog).near = 1600 * this.view; (this.scene.fog as THREE.Fog).far = this.fogFar * this.view * (1 - 0.5 * rain);
    this.mats.road.roughness = 0.92 - 0.62 * rain;
    this.mats.road.color.setScalar(1 - 0.38 * rain);
    const e = Math.min(1, night * 1.15);
    for (const m of Object.values(this.mats.walls)) m.emissiveIntensity = e * 0.7;
    if (this.mats.home) this.mats.home.parts.emissiveIntensity = e * 0.7;
    this.near?.setNight(e);
    const lh = this.lampHeads;
    this.cc.set(0x8a8f96).lerp(this.cc2.set(0xfff0c0), night);
    for (let i = 0; i < lh.count; i++) lh.setColorAt(i, this.cc);
    if (lh.instanceColor) lh.instanceColor.needsUpdate = true;
    this.signals.forEach((s, k) => {
      const st = signalState(this.w, s.n, s.a, c.t);
      if (this.lit[k] === st) return;
      this.lit[k] = st;
      const hx = s.x + Math.sin(s.a) * s.reach * 0.8, hy = s.y - Math.cos(s.a) * s.reach * 0.8;
      this.tl.setMatrixAt(k, this.m4.compose(this.v.set(hx - Math.cos(s.a) * 1.9, s.h + 54 + (st === 'r' ? 3.6 : st === 'y' ? 0 : -3.6), hy - Math.sin(s.a) * 1.9), this.q.setFromEuler(this.e.set(0, -s.a, 0)), this.s.set(1, 1, 1)));
      this.tl.setColorAt(k, this.cc.set(st === 'g' ? 0x35ff9a : st === 'y' ? 0xffc93a : 0xff3b30));
      this.tl.instanceMatrix.needsUpdate = true; this.tl.instanceColor!.needsUpdate = true;
    });
  }

  private updateCamera(dt: number) {
    const c = this.c;
    const plane = playerPlane(c);
    this.seeFrom(plane ? plane.up : 0, dt);
    this.aimW += ((c.player.aiming && !plane && c.player.car < 0 ? 1 : 0) - this.aimW) * Math.min(1, dt * 9);
    if (plane) { this.flyCamera(plane, dt); return; }
    const room = shopOf(c, c.player.shop);
    if (room) { if (room.kind === 'home') this.homeCamera(room, dt); else this.roomCamera(room, dt); return; }
    const pc = playerCar(c);
    const px = pc ? pc.x : c.player.x, pz = pc ? pc.y : c.player.y;
    const gar = garagesOf(this.w).find((g) => { const q = g.local(px, pz); return q.u > -g.deep && q.u < 160 && q.v > g.left - 80 && q.v < g.right + 80 && (!g.found || g.ajar || g.inside(px, pz)); }) ?? null, inGar = !!gar?.inside(px, pz);
    if (gar && inGar && !pc) { this.garageCamera(gar, dt); return; }
    const ground = this.photoOn ? this.feet(px, pz, pc ? pc.layer : c.player.layer, pc ? -1000 - pc.id : -1 - c.seat * 7) : this.ground(px, pz, pc ? pc.layer : c.player.layer);
    this.camH += (ground - this.camH) * (this.first || Math.abs(ground - this.camH) > 300 ? 1 : Math.min(1, dt * 6)); // (out of a shop: straight up to the street)
    let want: number, dist: number, height: number, lookH: number, ahead: number;
    if (pc) {
      // look where the car is going, not just where it points: a drift swings the car, the camera follows the slide
      const fwd = pc.vx * Math.cos(pc.a) + pc.vy * Math.sin(pc.a);
      const slide = fwd > 30 ? Math.atan2(Math.sin(Math.atan2(pc.vy, pc.vx) - pc.a), Math.cos(Math.atan2(pc.vy, pc.vx) - pc.a)) : 0;
      want = pc.a + Math.max(-1.2, Math.min(1.2, slide)) * 0.6;
      dist = 44 + MODELS[pc.kind].l * 0.45 + Math.min(10, Math.hypot(pc.vx, pc.vy) * 0.014); height = 24; lookH = 15; ahead = 60; // low and close behind it
    } else {
      want = this.yaw; // on foot the camera only turns with the mouse
      dist = 46; height = 25; lookH = 17; ahead = 90; // close over the right shoulder
      const aw = this.aimW; // aiming: in close over the right shoulder, looking out past the crosshair
      dist += (24 - dist) * aw; height += (9 - height) * aw; lookH += (16 - lookH) * aw; ahead += (160 - ahead) * aw;
    }
    if (this.first) { this.yaw = want; this.first = false; }
    const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += d * Math.min(1, (pc ? 3.2 : 0) * dt);
    if (pc && Math.hypot(pc.vx, pc.vy) > 60) this.orbitYaw *= Math.max(0, 1 - dt * 1.5);
    const yaw = this.yaw + this.orbitYaw;
    this.camYaw = yaw;
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    const pitchH = height + (this.pitch - 0.32) * dist * 1.5;
    let k = 1;
    outer: for (let s = 0.25; s <= 1.0001; s += 0.125) {
      const x = px - fx * dist * s, z = pz - fz * dist * s, y = this.camH + pitchH * s + lookH * (1 - s);
      for (const b of buildingsNear(this.w, x, z, 4, tmpB)) {
        if (gar?.bld === b.id && (inGar || gar.covers(x, z))) continue; // an open garage isn't solid house
        if (y < b.base + b.z + 6 && inPoly(b.pts, x, z)) { k = Math.max(0.2, s - 0.125); break outer; }
      }
    }
    const side = pc ? 0 : 10.5 - 1.5 * this.aimW;
    const rx = -fz * side, rz = fx * side;
    let wide = 0;
    let cx = px - fx * dist * k + rx, cz = pz - fz * dist * k + rz;
    let cy = this.camH + Math.max(6, pitchH * k + lookH * (1 - k) * 0.3);
    if (!inGar) cy = Math.max(cy, heightAt(this.w, cx, cz) + 8);
    if (gar && (inGar || gar.covers(cx, cz))) { // in a garage, or looking out of one: inside its walls, under its ceiling and its doors
      const q = gar.sight(px, pz, cx, cz); cx = px + (cx - px) * q; cz = pz + (cz - pz) * q;
      if (gar.inside(cx, cz)) { cy = Math.min(cy, (this.garages.floorAt(cx, cz) ?? this.camH) + this.garages.headroom(gar)); wide = 16; }
    }
    if (gar?.eaves(cx, cz)) cy = Math.min(cy, this.garages.eaves(gar)); // back to its wall
    // Photo city: pull the camera in front of scanned walls and trees between it and the player.
    if (this.photoOn && this.photo && !wide) { // (in a garage the scan is hidden, but still there)
      const ox = px, oy = this.camH + lookH, oz = pz;
      const dx = cx - ox, dy = cy - oy, dz = cz - oz, len = Math.hypot(dx, dy, dz);
      const hit = this.photo.rayHit(ox, oy, oz, dx / len, dy / len, dz / len, len);
      if (hit !== null) { const k2 = Math.max(0.12, (hit - 5) / len); cx = ox + dx * k2; cy = oy + dy * k2; cz = oz + dz * k2; }
    }
    const lx = px + fx * ahead + rx, lz = pz + fz * ahead + rz;
    if (this.camPos.lengthSq() === 0 || this.camPos.distanceToSquared(this.v.set(cx, cy, cz)) > 300 * 300) { this.camPos.set(cx, cy, cz); this.camLook.set(lx, this.camH + lookH, lz); }
    this.camPos.lerp(this.v.set(cx, cy, cz), Math.min(1, dt * 9));
    this.camLook.lerp(this.v.set(lx, this.camH + lookH, lz), Math.min(1, dt * 12));
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
    const sp = pc ? Math.hypot(pc.vx, pc.vy) : 0;
    const fov = (58 + wide + Math.min(7, sp * 0.01)) * this.fovK * (1 - 0.16 * this.aimW);
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 3); this.cam.updateProjectionMatrix(); }
  }

  /** Where a shop's or house's inside is drawn (three.js y of its ground floor). */
  private roomFloor(s: Shop) { return s.kind === 'home' ? this.homes.floor(this.w, s) : this.rooms.floor(this.w, s); }

  /** In a house: over the shoulder, pulled in short of any wall between the camera and the player. */
  private homeCamera(s: Shop, dt: number) {
    const pl = this.c.player, up = pl.up ?? 0, floor = this.homes.floor(this.w, s) + up;
    this.camH = floor;
    if (this.first) { this.yaw = pl.a; this.first = false; }
    const yaw = this.yaw + this.orbitYaw, fx = Math.cos(yaw), fz = Math.sin(yaw), side = 4.5;
    this.camYaw = yaw;
    const dist = 30 - 11 * this.aimW + (this.pitch - 0.32) * 10, rx = -fz * side, rz = fx * side;
    const p = toRoom(s, pl.x, pl.y), want = toRoom(s, pl.x - fx * dist + rx, pl.y - fz * dist + rz), plan = this.homes.plan(this.c, s);
    const lvl = levelAt(plan, p.x / 10, p.y / 10, up / 10), k = homeSight(plan, lvl, p.x / 10, p.y / 10, want.x / 10, want.y / 10);
    const at = fromRoom(s, p.x + (want.x - p.x) * k, p.y + (want.y - p.y) * k), close = 1 - k; // short of a wall: higher, looking down more
    const cy = floor + 19 + close * 4 + (this.pitch - 0.32) * 12, lx = pl.x + fx * 40 + rx * 0.4, lz = pl.y + fz * 40 + rz * 0.4;
    this.v.set(at.x, cy, at.y);
    if (this.camPos.distanceToSquared(this.v) > 300 * 300) { this.camPos.copy(this.v); this.camLook.set(lx, floor + 11, lz); } // just came in
    this.camPos.lerp(this.v, Math.min(1, dt * 12));
    this.camLook.lerp(this.v.set(lx, floor + 11 - close * 5, lz), Math.min(1, dt * 12));
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
    const fov = 70 * this.fovK * (1 - 0.15 * this.aimW);
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
  }

  /** In a garage, on foot: over the shoulder, kept inside its walls (or out through an open door). */
  private garageCamera(g: Garage, dt: number) {
    const pl = this.c.player, floor = this.ground(pl.x, pl.y), top = floor + this.garages.headroom(g);
    this.camH = floor;
    if (this.first) { this.yaw = pl.a; this.first = false; }
    const yaw = this.yaw + this.orbitYaw, fx = Math.cos(yaw), fz = Math.sin(yaw), side = 4.5, rx = -fz * side, rz = fx * side;
    this.camYaw = yaw;
    const dist = 34 - 14 * this.aimW + (this.pitch - 0.32) * 10, wx = pl.x - fx * dist + rx, wz = pl.y - fz * dist + rz, k = g.sight(pl.x, pl.y, wx, wz), close = 1 - k;
    const cy = Math.min(top, floor + 18 + close * 3 + (this.pitch - 0.32) * 12), lx = pl.x + fx * 40 + rx * 0.4, lz = pl.y + fz * 40 + rz * 0.4;
    this.v.set(pl.x + (wx - pl.x) * k, cy, pl.y + (wz - pl.y) * k);
    if (this.camPos.distanceToSquared(this.v) > 300 * 300) { this.camPos.copy(this.v); this.camLook.set(lx, floor + 11, lz); }
    this.camPos.lerp(this.v, Math.min(1, dt * 12));
    this.camLook.lerp(this.v.set(lx, floor + 11 - close * 5, lz), Math.min(1, dt * 12));
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
    const fov = 70 * this.fovK * (1 - 0.15 * this.aimW);
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 6); this.cam.updateProjectionMatrix(); }
  }

  /** In a shop: close over the shoulder, kept inside the room. */
  private roomCamera(s: Shop, dt: number) {
    const pl = this.c.player, floor = this.rooms.floor(this.w, s);
    this.camH = floor;
    if (this.first || Math.abs(this.camPos.y - floor) > 300) { this.yaw = pl.a; this.orbitYaw = 0; this.first = false; } // (just came in, or came round in here: look the way they face)
    const yaw = this.yaw + this.orbitYaw, fx = Math.cos(yaw), fz = Math.sin(yaw), side = 8;
    this.camYaw = yaw;
    const dist = 27 - 10 * this.aimW + (this.pitch - 0.32) * 12, rx = -fz * side, rz = fx * side; // over the right shoulder, high enough to see over the counter
    const at = this.rooms.keepInside(s, pl.x - fx * dist + rx, pl.y - fz * dist + rz, pl.x, pl.y);
    const cy = floor + 20 - 2 * this.aimW + (this.pitch - 0.32) * 14, lx = pl.x + fx * 40 + rx * at.k, lz = pl.y + fz * 40 + rz * at.k;
    this.v.set(at.x, cy, at.y);
    if (this.camPos.distanceToSquared(this.v) > 300 * 300) { this.camPos.copy(this.v); this.camLook.set(lx, floor + 12, lz); } // just came in
    this.camPos.lerp(this.v, Math.min(1, dt * 10));
    this.camLook.lerp(this.v.set(lx, floor + 12, lz), Math.min(1, dt * 12));
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
    const fov = (56 + 12 * (1 - at.k)) * this.fovK * (1 - 0.12 * this.aimW);
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
  }

  /** The higher, the further: the far edge of the picture, the haze, and (with Google's city) how much detail is worth loading. */
  private seeFrom(up: number, dt: number) {
    const most = this.photoOn ? (this.lowQ ? 5 : 9) : 2.2, want = 1 + (most - 1) * Math.min(1, Math.max(0, up - 80) / 2500);
    const was = this.view;
    this.view += (want - this.view) * Math.min(1, dt * 1.5);
    if (Math.abs(this.view - 1) < 0.004) this.view = 1;
    if (this.view === was) return;
    this.cam.near = this.view > 1.2 ? 8 : 3; this.cam.far = (this.lowQ ? 7000 : 16000) * this.view;
    this.cam.updateProjectionMatrix();
    this.photo?.setHeight(this.view);
  }

  /** The height to draw a plane's wheels at: on the visible ground when low, the flight's own height above. */
  private planeY(p: Plane) {
    const k = Math.max(0, 1 - p.up / 120);
    if (!k || Math.hypot(p.x - this.camPos.x, p.y - this.camPos.z) > 3000) return p.h;
    return p.h + (this.feet(p.x, p.y, 0, -900000 - p.id, p.ground && p.v < 2 ? 1 : 0.1) - heightAt(this.w, p.x, p.y)) * k;
  }

  private flyCamera(p: Plane, dt: number) {
    const y = this.planeY(p) + 18;
    if (this.first) { this.yaw = p.a; this.first = false; this.camPos.set(0, 0, 0); }
    this.yaw += Math.atan2(Math.sin(p.a - this.yaw), Math.cos(p.a - this.yaw)) * Math.min(1, dt * 2.6);
    if (p.v > 80) this.orbitYaw *= Math.max(0, 1 - dt * 0.8);
    const yaw = this.yaw + this.orbitYaw, fx = Math.cos(yaw), fz = Math.sin(yaw), dist = 170 + p.v * 0.05;
    this.camYaw = yaw;
    const up = 38 + (this.pitch - 0.32) * dist * 1.5 - Math.sin(p.pitch) * 70;
    const cx = p.x - fx * dist, cz = p.y - fz * dist, cy = Math.max(y + up, heightAt(this.w, cx, cz) + 12);
    if (this.camPos.lengthSq() === 0) { this.camPos.set(cx, cy, cz); this.camLook.set(p.x, y, p.y); }
    // keep up exactly along the way (no rubber band at speed), glide a little up and down and round
    const k = Math.min(1, dt * 14);
    this.camPos.x += p.v * Math.cos(p.a) * Math.cos(p.pitch) * dt; this.camPos.z += p.v * Math.sin(p.a) * Math.cos(p.pitch) * dt; this.camPos.y += p.vz * dt;
    this.camPos.lerp(this.v.set(cx, cy, cz), k * 0.5);
    this.camLook.set(p.x + fx * 60, y + 12, p.y + fz * 60);
    this.camH = y - 18;
    this.cam.position.copy(this.camPos);
    this.cam.up.set(0, 1, 0); this.cam.lookAt(this.camLook);
    this.cam.rotateZ(-p.roll * 0.25);
    const fov = (58 + Math.min(12, p.v * 0.014)) * this.fovK;
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 3); this.cam.updateProjectionMatrix(); }
  }

  /** Ground-following pose: height + pitch + roll from the surface under the wheels. */
  private carPose(id: number, x: number, y: number, a: number, layer: number, l: number, wd: number) {
    const fx = Math.cos(a), fy = Math.sin(a);
    // photo city, near the camera: tyres on the visible scan (rays at the axles); elsewhere the estimate
    const close = this.photoOn && Math.hypot(x - this.camPos.x, y - this.camPos.z) < 700;
    const mine = id === this.c.player.car, every = mine ? 0 : 0.15;
    const hf = close ? this.feet(x + fx * l * 0.3, y + fy * l * 0.3, layer, -2000000 - id * 2, every) : this.ground(x + fx * l * 0.4, y + fy * l * 0.4, layer);
    const hb = close ? this.feet(x - fx * l * 0.3, y - fy * l * 0.3, layer, -2000001 - id * 2, every) : this.ground(x - fx * l * 0.4, y - fy * l * 0.4, layer);
    const hl = this.ground(x + fy * wd * 0.5, y - fx * wd * 0.5, layer), hr = this.ground(x - fy * wd * 0.5, y + fx * wd * 0.5, layer);
    let h = (hf + hb) / 2;
    let pitch = Math.atan2(hf - hb, l * (close ? 0.6 : 0.8)), roll = Math.atan2(hl - hr, wd);
    const prev = this.carH.get(id);
    if (prev !== undefined && prev > h + 2) h = Math.max(h, prev - 10); // dropping off a deck, not teleporting
    // Suspension-like smoothing: follow the road, not every crumb in the scan.
    const sm = this.carSmooth.get(id), k = Math.min(1, this.frameDt * 10);
    if (sm && Math.abs(sm.h - h) < 30) { h = sm.h + (h - sm.h) * k; pitch = sm.p + (pitch - sm.p) * k; roll = sm.r + (roll - sm.r) * k; }
    this.carSmooth.set(id, { h, p: pitch, r: roll });
    this.carH.set(id, h);
    return { h, pitch, roll };
  }

  private updateCars(night: number) {
    const c = this.c, cx = this.camPos.x, cz = this.camPos.z;
    for (const set of this.cars.values()) for (const m of Object.values(set)) m.count = 0;
    this.wrecks.begin();
    const glows = this.glows;
    glows.count = 0;
    const flash = Math.floor(this.t * 6) % 2 === 0;
    const pc = playerCar(c);
    const alive = new Set<number>();
    // the cars in the garage you're at come first: its floor mirrors those
    const gar = this.garages.at, own = gar ? c.cars.filter((k) => gar.inside(k.x, k.y)) : [], mirrored = new Map<string, number>();
    for (const k of own.length ? [...own, ...c.cars.filter((q) => !own.includes(q))] : c.cars) {
      const dx = k.x - cx, dz = k.y - cz;
      if (dx * dx + dz * dz > 4500 * 4500) continue;
      const d2 = dx * dx + dz * dz, far = d2 > CAR_NEAR * CAR_NEAR && this.cars.has(`${k.kind}|far`), bent = d2 < DENTS * DENTS ? this.wrecks.of(k, far) : null;
      const key = bent ? bent.key : far ? `${k.kind}|far` : k.kind;
      const set = this.cars.get(key)!;
      const lead = set.paint ?? Object.values(set)[0]; // liveried cars (taxi, police) have no tinted paint
      const i = lead.count;
      if (i >= lead.instanceMatrix.count) continue;
      alive.add(k.id);
      const md = MODELS[k.kind];
      const pose = this.carPose(k.id, k.x, k.y, k.a, k.layer, md.l, md.w), deep = sunk(k.wet);
      const sp = Math.hypot(k.vx, k.vy);
      // body leans out of turns and dips under braking (from the physics' real accelerations; lane-following AI has none)
      const bodyRoll = k.lat !== undefined ? Math.max(-0.07, Math.min(0.07, -k.lat * 0.00045)) : Math.max(-0.05, Math.min(0.05, -k.steer * sp * 0.0001));
      const bodyPitch = k.lon !== undefined ? Math.max(-0.035, Math.min(0.035, k.lon * 0.00025)) : 0;
      this.q.setFromEuler(this.e.set(pose.roll + bodyRoll, -k.a, pose.pitch + bodyPitch - Math.min(0.3, deep * 0.012), 'YZX')); // the heavy end goes under first
      this.m4.compose(this.v.set(k.x, pose.h + 0.5 - deep, k.y), this.q, this.s.set(1, 1, 1));
      for (const m of Object.values(set)) { m.setMatrixAt(i, this.m4); m.count = i + 1; }
      if (own.includes(k)) mirrored.set(key, i + 1);
      this.cc.set(k.color);
      if (k.burnt) this.cc.set(0x171513);
      // Smoke from a hurt engine, fire once it's dead, smouldering after it blows.
      if (dx * dx + dz * dz < 1100 * 1100 && (k.health < 40 || k.burnt)) {
        const fx = Math.cos(k.a), fz = Math.sin(k.a), hx = k.x + fx * md.l * 0.32, hz = k.y + fz * md.l * 0.32, hy = pose.h + 9;
        const r = Math.random;
        const burning = k.health <= 0 && !k.burnt;
        const rate = k.burnt ? 3 : burning ? 26 : (1 - k.health / 40) * 14;
        if (r() < rate * this.frameDt) this.fx.emit('smoke', hx + (r() - 0.5) * 4, hy, hz + (r() - 0.5) * 4, (r() - 0.5) * 6, 14 + r() * 8, (r() - 0.5) * 6,
          3 + r() * 2, 5, 22 + r() * 10, burning || k.burnt ? 0x2a2826 : k.health < 20 ? 0x55524e : 0x9a9894);
        if (burning) for (let f = 0; f < 2; f++) if (r() < 30 * this.frameDt) this.fx.emit('fire', hx + (r() - 0.5) * 8, hy - 2, hz + (r() - 0.5) * 8, (r() - 0.5) * 4, 18 + r() * 10, (r() - 0.5) * 4,
          0.6 + r() * 0.4, 7, 2, r() < 0.5 ? 0xff7a1a : 0xffb030);
      }
      for (const name in set) if (name.startsWith('paint')) set[name].setColorAt(i, this.cc);
      const on = night > 0.3 || (k.driver === 'player' && night > 0.1);
      const driven = k.driver !== 'none';
      if (bent || this.realKeys.has(key)) (bent?.lamps ?? this.lampAttrs.get(key)!).setXY(i, on && driven ? 1 : 0, k.braking && driven ? 1 : on && driven ? 0.3 : 0);
      if (!this.realKeys.has(k.kind)) {
        set.head?.setColorAt(i, this.cc.set(on && driven ? 0xfff6dc : 0xc9ccd0));
        set.tail?.setColorAt(i, this.cc.set(k.braking && driven ? 0xff2a1a : on && driven ? 0xb0140c : 0x6a1410));
      }
      if (set.extra) {
        if (k.kind === 'police') set.extra.setColorAt(i, this.cc.set(k.driver === 'police' && c.stars > 0 ? (flash ? 0xff2030 : 0x2050ff) : 0x5a6070));
        else set.extra.setColorAt(i, this.cc.set(0xfff2a0));
      }
      if (night > 0.3 && driven && glows.count < glows.instanceMatrix.count && dx * dx + dz * dz < 1500 * 1500) {
        const fx = Math.cos(k.a), fz = Math.sin(k.a);
        this.m4.compose(this.v.set(k.x + fx * 55, this.ground(k.x + fx * 55, k.y + fz * 55, k.layer) + 2, k.y + fz * 55), this.q.setFromEuler(this.e.set(0, -k.a, 0)), this.s.set(75, 1, 42));
        glows.setColorAt(glows.count, this.cc.set(0xffe2a8));
        glows.setMatrixAt(glows.count++, this.m4);
      }
      if (k.kind === 'police' && k.driver === 'police' && c.stars > 0 && glows.count < glows.instanceMatrix.count) {
        this.m4.compose(this.v.set(k.x, pose.h + 2, k.y), this.q.identity(), this.s.set(100, 1, 100));
        glows.setColorAt(glows.count, this.cc.set(flash ? 0xff2030 : 0x2050ff));
        glows.setMatrixAt(glows.count++, this.m4);
      }
    }
    this.wrecks.end();
    this.garages.reflect(this.cars, mirrored);
    for (const id of this.carH.keys()) if (!alive.has(id)) { this.carH.delete(id); this.carSmooth.delete(id); }
    this.updateGps();
    if (night > 0.05) for (const l of this.lamps) {
      const dx = l.x - cx, dz = l.y - cz;
      if (dx * dx + dz * dz > 1800 * 1800 || glows.count >= glows.instanceMatrix.count) continue;
      this.m4.compose(this.v.set(l.x + Math.cos(l.a) * 26, l.h + 2.5, l.y + Math.sin(l.a) * 26), this.q.identity(), this.s.set(150, 1, 150));
      glows.setColorAt(glows.count, this.cc.set(0xa8824a));
      glows.setMatrixAt(glows.count++, this.m4);
    }
    for (const set of this.cars.values()) for (const m of Object.values(set)) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    for (const l of this.lampAttrs.values()) l.needsUpdate = true;
    this.wrecks.lit();
    glows.instanceMatrix.needsUpdate = true;
    if (glows.instanceColor) glows.instanceColor.needsUpdate = true;
    (glows.material as THREE.MeshBasicMaterial).opacity = Math.min(1, night * 1.4);
    glows.visible = night > 0.05 || c.stars > 0;
    if (pc && night > 0.2) {
      const fx = Math.cos(pc.a), fz = Math.sin(pc.a);
      const h = this.carH.get(pc.id) ?? 0;
      this.headSpot.intensity = 3500 * night;
      this.headSpot.position.set(pc.x + fx * 22, h + 9, pc.y + fz * 22);
      this.headSpot.target.position.set(pc.x + fx * 260, this.ground(pc.x + fx * 260, pc.y + fz * 260, pc.layer), pc.y + fz * 260);
    } else this.headSpot.intensity = 0;
  }

  private static SHIRTS = ['#c0392b', '#2e86c1', '#f4f1ea', '#27ae60', '#1c1e22', '#f1c40f', '#8e44ad', '#e67e22', '#5d6d7e', '#d35400', '#16a085', '#e8a0b4'];
  private static PANTS = ['#2c3e50', '#1b1f24', '#5d4e37', '#34495e', '#7f8c8d', '#22313f', '#c8b89a'];
  private static SKINS = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a86b3c'];
  private static HAIR = ['#1c1410', '#3b2a1e', '#6b4e2e', '#c9a35b', '#2a2a2a', '#8a8a8a', '#a3381f'];

  private updatePeople() {
    const c = this.c, cx = this.camPos.x, cz = this.camPos.z;
    const P_ = this.ped;
    for (const m of Object.values(P_)) m.count = 0;
    this.gun.count = 0;
    const base = new THREE.Matrix4(), tmp = new THREE.Matrix4(), joint = new THREE.Matrix4();
    const put = (id: number, x: number, z: number, a: number, anim: number, moving: boolean, down: boolean, run: number, isPlayer: boolean, layer: number, floor?: number) => {
      const i = P_.torso.count;
      if (i >= P_.torso.instanceMatrix.count) return;
      const gh = floor ?? (this.photoOn ? this.feet(x, z, layer, id, 0.4) : this.ground(x, z, layer) + (layer === 0 ? 2.5 : 0));
      if (down) {
        this.q.setFromEuler(this.e.set(0, -a, Math.PI / 2, 'YXZ'));
        base.compose(this.v.set(x, gh + 2, z), this.q, this.s.set(1, 1, 1));
        base.multiply(tmp.makeTranslation(-9, 0, 0));
      } else {
        const ph = anim * Math.PI;
        const bob = moving ? Math.abs(Math.cos(ph)) * (0.35 + run * 0.4) : 0;
        this.q.setFromEuler(this.e.set(0, -a, 0, 'YXZ'));
        base.compose(this.v.set(x, gh + bob - (moving ? 0.2 : 0), z), this.q, this.s.set(1, 1, 1));
      }
      const ph = anim * Math.PI;
      const amp = moving && !down ? 0.42 + run * 0.35 : 0;
      const sw = Math.sin(ph) * amp;
      const lean = moving && !down ? -0.05 - run * 0.12 : 0;
      const breathe = Math.sin(this.t * 2 + id) * 0.012;
      // world matrix of a joint: parent * translate(offset) * rotZ(angle)
      const at = (parent: THREE.Matrix4, ox: number, oy: number, oz: number, rz: number, out: THREE.Matrix4) =>
        out.copy(parent).multiply(tmp.makeTranslation(ox, oy, oz)).multiply(joint.makeRotationZ(rz));
      const pelvis = at(base, 0, J.hip, 0, 0, new THREE.Matrix4());
      const torso = at(pelvis, 0, J.waist - J.hip, 0, lean + breathe, new THREE.Matrix4());
      const head = at(torso, 0, J.neck - J.waist, 0, -lean * 0.6 + Math.sin(this.t * 0.7 + id) * 0.04, new THREE.Matrix4());
      P_.pelvis.setMatrixAt(i, pelvis); P_.torso.setMatrixAt(i, torso); P_.head.setMatrixAt(i, head);
      for (const [side, sgn] of [['L', 1], ['R', -1]] as const) {
        const legSw = sw * sgn;
        const knee = Math.max(0, -Math.sin(ph * 1 + (sgn > 0 ? 0 : Math.PI) + 0.9)) * amp * 1.7;
        const thigh = at(pelvis, 0, 0, sgn * -J.hipZ, legSw, new THREE.Matrix4());
        const shin = at(thigh, 0, -(J.hip - J.knee), 0, -knee, new THREE.Matrix4());
        const foot = at(shin, 0, -(J.knee - J.ankle), 0, knee * 0.5 - legSw * 0.3, new THREE.Matrix4());
        P_[`thigh${side}` as Seg].setMatrixAt(i, thigh); P_[`shin${side}` as Seg].setMatrixAt(i, shin); P_[`foot${side}` as Seg].setMatrixAt(i, foot);
        const aiming = isPlayer && side === 'R' && this.c.aimT > 0 && !down;
        const armSw = -legSw * 0.85;
        const upper = at(torso, 0, J.shoulder - J.waist, sgn * -J.shoulderZ, aiming ? Math.PI / 2 : armSw, new THREE.Matrix4());
        upper.multiply(joint.makeRotationX(sgn * -0.08));
        const fore = at(upper, 0, -J.elbow, 0, aiming ? 0 : 0.25 + Math.max(0, armSw) * 0.9 + run * 0.6, new THREE.Matrix4());
        const hand = at(fore, 0, -J.wrist, 0, aiming ? 0 : 0.1, new THREE.Matrix4());
        P_[`upper${side}` as Seg].setMatrixAt(i, upper); P_[`fore${side}` as Seg].setMatrixAt(i, fore); P_[`hand${side}` as Seg].setMatrixAt(i, hand);
        if (aiming) {
          const gun = new THREE.Matrix4().copy(hand).multiply(tmp.makeTranslation(0.3, -0.9, 0)).multiply(joint.makeRotationZ(-Math.PI / 2));
          this.gun.setMatrixAt(0, gun); this.gun.count = 1;
        }
      }
      const h = (n: number) => hash(id * 31 + n);
      const pick = (arr: string[], n: number) => arr[Math.floor(h(n) * arr.length)];
      const set = (attr: string, hex: string) => { this.cc.set(hex); this.outfit[attr].setXYZ(i, this.cc.r, this.cc.g, this.cc.b); };
      set('iSkin', isPlayer ? '#c99572' : pick(City3D.SKINS, 3));
      set('iShirt', isPlayer ? '#e8e2d0' : pick(City3D.SHIRTS, 1));
      set('iPants', isPlayer ? '#2b3a55' : pick(City3D.PANTS, 2));
      set('iHair', isPlayer ? '#1c1410' : pick(City3D.HAIR, 4));
      set('iShoe', isPlayer ? '#1d1d20' : pick(['#f2f2f0', '#1d1d20', '#6b4a32', '#3a4b6b', '#b0b0b0'], 6));
      for (const m of Object.values(P_)) m.count = i + 1;
    };
    // Nearest people get full skinned, motion-captured models.
    let real = new Set<number>();
    const playerReal = !!this.people;
    if (this.people) {
      const near: (PersonPose & { d: number })[] = [], calling = new Set(c.calls.map((q) => q.w));
      for (const p of c.peds) {
        const d = Math.hypot(p.x - cx, p.y - cz);
        if (d > 1600 || (c.player.shop !== undefined && p.clerk === undefined && c.seats.length === 1)) continue; // (nobody on the street while you're indoors)
        const sp = p.state === 'walk' || p.cop !== undefined ? p.speed : p.state === 'flee' ? 55 : 0;
        const cop = p.cop !== undefined;
        const tgt = c.seats.length > 1 ? c.seats[nearestSeat(c, p.x, p.y)].player : c.player; // officers face whoever is nearest
        const pd = Math.hypot(tgt.x - p.x, tgt.y - p.y);
        const mine = cop ? c.seats.find((q) => q.player.nab?.cop === p.id)?.player : undefined, busy = cop && (!!mine || c.t < (p.stun ?? 0) || (pd < 70 && tgt.after === p.id) || (!!tgt.nab && tgt.nab.phase !== 'grab' && tgt.nab.phase !== 'pull')); // (both hands needed, or it's over)
        const aim = cop && !busy && c.stars > 0 && pd < 420 && c.status === 'play' ? Math.atan2(tgt.y - p.y, tgt.x - p.x) : undefined;
        const room = shopOf(c, p.clerk);
        const seat = room && p.sit && p.act !== 'cower' && p.state !== 'down' ? { x: p.x, y: this.roomFloor(room) + p.sit * 10 - SIT_DROP, z: p.y, a: p.a, kind: 'chair' as const } : undefined;
        const act = calling.has(p.id) ? 'call' : p.state === 'idle' ? p.act : undefined; // (a witness on the phone to the police)
        near.push({ id: p.id, x: p.x, y: room ? this.rooms.floor(this.w, room) : (this.photoOn ? this.feet(p.x, p.y, 0, p.id, d < 500 ? 0.12 : 0.4) : this.ground(p.x, p.y, 0) + 2.5), z: p.y, a: p.a, speed: sp, down: p.state === 'down', act, vx: p.vx, vy: p.vy, d: room && room.id === c.player.shop ? -1 : d, cop: cop || (!!room && isPlace(room.kind) && !!LAYOUT[room.kind].crew[p.crew ?? 0]?.cop), seat, aim, shot: p.shotT !== undefined ? c.t - p.shotT : undefined, move: p.move && { k: p.move.k, at: p.move.t, age: c.t - p.move.t },
          hurt: p.stun !== undefined && p.stun - c.t > 1.7 ? (p.stun - c.t - 1.7) / 0.5 : undefined,
          holds: mine && Math.hypot(mine.x - p.x, mine.y - p.y) < 9 && (mine.nab!.phase === 'grab' || mine.nab!.phase === 'walk') ? { id: -c.seats.findIndex((q) => q.player === mine), walk: mine.nab!.phase === 'walk' } : undefined });
      }
      const far = (p: { id: number; d: number }) => (p.d > 0 && this.people!.has(p.id) ? p.d * 0.92 : p.d); // (who has a body keeps it a little longer: no flicker at the edge)
      near.sort((a, b) => far(a) - far(b));
      // Seat of a car: driver's side, sitting low behind the wheel.
      const seatOf = (id: number, back?: 1 | -1) => { // (`back`: one of the back seats, 1 behind the driver)
        const k = c.cars.find((q) => q.id === id);
        if (!k) return undefined;
        const md = MODELS[k.kind], fx = Math.cos(k.a), fy = Math.sin(k.a);
        const u = md.l * 0.02 - (back ? 9 : 0), v = md.w * 0.21 * (back ?? 1), x = k.x + fx * u + fy * v, z = k.y + fy * u - fx * v;
        // the realistic cars' roofs over the driver, measured: seat so the head clears them by ~15 cm
        const roof = { sedan: 14.3, taxi: 14.7, police: 13.7, hatch: 14.6, suv: 16.2, sports: 13.2, pickup: 19.7, van: 17.1, selva: 11.5, goblin: 11.3 }[k.kind];
        return { x, y: (this.carH.get(k.id) ?? this.ground(k.x, k.y, k.layer)) + roof - 13.1 - sunk(k.wet), z, a: k.a, kind: 'car' as const };
      };
      // every player (split-screen: up to four), each as themselves
      const mes = c.seats.map((_, i) => asSeat(c, i, (): PersonPose | null => {
        const pl = c.player, b = pl.board;
        const room = shopOf(c, pl.shop);
        // sitting on furniture in a house: the sitting pose's feet sit ~3.6 under the seat (as in a car)
        const bed = pl.sit && pl.lie && room ? bedOf(c, room, pl) : null, lev = room ? this.roomFloor(room) + (pl.up ?? 0) : 0;
        const sat = pl.sit && room ? { x: pl.sit[0], y: lev + pl.sit[2] * 10 - SIT_DROP, z: pl.sit[1], a: pl.sit[3], kind: bed ? 'bed' as const : 'chair' as const, lie: bed ? { x: bed.x, y: lev + bed.y, z: bed.z, a: bed.a } : undefined } : undefined;
        const nab = pl.nab, cuffed = nab ? (nab.phase === 'grab' ? nab.cuff : nab.phase === 'pull' ? undefined : 1) : undefined, away = !!nab && nab.car >= 0 && (nab.phase === 'ride' || (nab.phase === 'in' && nab.t > 0.75)); // being arrested
        const into = !!b && b.phase === 1 && b.t > 0.35, seat = away ? seatOf(nab.car, nab.side) : pl.car >= 0 ? seatOf(pl.car) : into ? seatOf(b!.car) : sat, car = pl.car >= 0 ? c.cars.find((q) => q.id === pl.car) : undefined;
        const fists = c.gun === 'fists', aiming = c.status !== 'wasted' && !seat && !nab && !gaveUp(pl) && (c.aimT > 0 || !!pl.aiming);
        return playerReal && pl.plane < 0 ? {
          id: -i, x: pl.x, y: (room ? this.roomFloor(room) + (pl.up ?? 0) : this.photoOn ? this.feet(pl.x, pl.y, pl.layer, -1 - i * 7) : this.ground(pl.x, pl.y, pl.layer) + (pl.layer === 0 ? 2.5 : 0)) + pl.z, z: pl.y, a: pl.a,
          speed: pl.moving ? (b ? 38 : pl.pace ?? 50) : 0, down: c.status === 'wasted', look: pl.look, act: nab ? 'held' : pl.dance ? 'dance' : c.status === 'busted' || (gaveUp(pl) && pl.car < 0) ? 'hands' : c.stars > 0 ? 'alert' : undefined, cuff: cuffed, tug: nab?.phase === 'grab' && nab.fight > 0.12,
          aim: aiming && !pl.swim && c.status !== 'busted' ? pl.a : undefined, gun: c.gun, carry: pl.car < 0 && !b && !pl.dance && !pl.sit && (!room || (isShop(room) && !!tillOf(room))), // (put away at home, in the club, at the hospital)
          vz: pl.z > 0 && !pl.swim ? pl.vz : undefined, swim: pl.swim, low: pl.health < 25, hurt: c.hurtT > 0 && !pl.swim ? Math.min(1, c.hurtT / 0.35) : undefined,
          guard: fists && (aiming || c.t - (pl.punchT ?? -9) < 2.5), shot: pl.shotT !== undefined ? c.t - pl.shotT : undefined,
          reload: pl.reload && !seat ? pl.reload.t / pl.reload.dur : undefined, move: pl.move && { k: pl.move.k, at: pl.move.t, age: c.t - pl.move.t },
          seat, steer: car ? car.steer * 1.4 : 0, doorT: b && b.phase === 1 && !seat ? b.t : undefined,
        } : null;
      }));
      real = this.people.update(this.frameDt, near, mes, this.camPos);
    }
    for (const p of c.peds) {
      if (real.has(p.id)) continue;
      const dx = p.x - cx, dz = p.y - cz;
      if (dx * dx + dz * dz > 2000 * 2000) continue;
      const room = shopOf(c, p.clerk);
      put(p.id, p.x, p.y, p.a, p.anim, p.state === 'walk' || p.state === 'flee', p.state === 'down', p.state === 'flee' ? 1 : 0, false, 0, room ? this.rooms.floor(this.w, room) : undefined);
    }
    if (!playerReal) c.seats.forEach((_, i) => asSeat(c, i, () => {
      const room = shopOf(c, c.player.shop);
      if (c.player.car < 0 && c.player.plane < 0) put(-i, c.player.x, c.player.y, c.player.a, c.player.anim, c.player.moving, c.status === 'wasted', c.player.moving && this.sprint ? 1 : 0.2, true, c.player.layer, room ? this.roomFloor(room) + (c.player.up ?? 0) : undefined);
    }));
    this.gun.instanceMatrix.needsUpdate = true;
    for (const m of Object.values(P_)) m.instanceMatrix.needsUpdate = true;
    for (const a of OUTFIT_ATTRS) this.outfit[a].needsUpdate = true;
  }

  /** Set by the page each frame so the player's run animation matches Shift. */
  sprint = false;

  private updateMarkers(night: number) {
    const c = this.c, b = this.beams;
    b.count = 0;
    const pulse = 1 + Math.sin(this.t * 4) * 0.08;
    const put = (x: number, y: number, sx: number, sy: number, color: number) => {
      this.m4.compose(this.v.set(x, heightAt(this.w, x, y), y), this.q.identity(), this.s.set(sx, sy, sx));
      b.setMatrixAt(b.count, this.m4); b.setColorAt(b.count++, this.cc.set(color));
    };
    if (c.mission?.target) put(c.mission.target.x, c.mission.target.y, pulse * 2.5, 1, 0xffd23c);
    else if (!c.job) for (const { at } of availableMissions(c)) put(at.x, at.y, pulse * 1.6, 0.8, 0xff8a1e);
    if (c.job) {
      const p = c.job.points[c.job.idx];
      if (p) put(p.x, p.y, pulse * 2.5, 1, c.job.kind === 'race' ? 0x3cf0ff : 0xffd23c);
    } else for (const bd of c.boards) if (b.count < 15 && Math.hypot(bd.x - this.camLook.x, bd.y - this.camLook.z) < 6000) put(bd.x, bd.y, pulse, 0.6, bd.kind === 'race' ? 0x3cf0ff : 0x7dff5a);
    if (c.player.shop === undefined) for (const sh of c.shops) { // shop doors (pink); a house's, white
      if (b.count >= 30 || Math.hypot(sh.x - this.camLook.x, sh.y - this.camLook.z) > 1500) continue;
      const o = outside(sh);
      put(o.x, o.y, 0.7, this.shopFronts.has(sh) ? 0.035 : 0.45, isShop(sh) ? new THREE.Color(markOf(sh).color).getHex() : 0xe8f4ff); // (with its front standing, only a ring on the ground)
    }
    b.instanceMatrix.needsUpdate = true;
    if (b.instanceColor) b.instanceColor.needsUpdate = true;
    (b.material as THREE.MeshBasicMaterial).opacity = 0.28 + night * 0.2;
  }

  private updateCombat() {
    const c = this.c;
    const n = c.shots.length;
    const pos = new Float32Array(n * 6), colr = new Float32Array(n * 6);
    c.shots.forEach((s, i) => {
      // a player's shot leaves the end of their barrel; anyone else's, from chest height
      let from: THREE.Vector3 | null = null, k = 0;
      if (s.gun && !s.cop) for (; k < c.seats.length; k++) { const at = seatPos(c, k); if (Math.hypot(at.x - s.x1, at.y - s.y1) < 12) { from = this.people?.muzzle(k) ?? null; break; } }
      let y2 = heightAt(this.w, s.x2, s.y2) + 13;
      const A = from && this.aimPt[k]; // (along the line from the barrel through the aim point)
      if (from && A) { const dA = Math.hypot(A.x - from.x, A.z - from.z); if (dA > 1) y2 = from.y + ((A.y - from.y) * Math.hypot(s.x2 - from.x, s.y2 - from.z)) / dA; }
      pos.set([from?.x ?? s.x1, from?.y ?? heightAt(this.w, s.x1, s.y1) + 15, from?.z ?? s.y1, s.x2, y2, s.y2], i * 6);
      const cl = s.cop ? [1, 0.45, 0.3] : [1, 0.9, 0.55];
      colr.set([...cl, ...cl.map((v) => v * 0.4)], i * 6);
    });
    this.tracers.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    this.tracers.geometry = g;
    const p = this.pick, x = this.pickCross;
    p.count = 0; x.count = 0;
    const cx = this.camPos.x, cz = this.camPos.z;
    for (const pk of c.pickups) {
      if (pk.t > 0) continue;
      const dx = pk.x - cx, dz = pk.y - cz;
      if (dx * dx + dz * dz > 2500 * 2500) continue;
      const y = heightAt(this.w, pk.x, pk.y) + 12 + Math.sin(this.t * 2.5 + pk.x) * 1.5;
      this.q.setFromEuler(this.e.set(0, this.t * 1.6 + pk.y, 0));
      this.m4.compose(this.v.set(pk.x, y, pk.y), this.q, this.s.set(1, 1, 1));
      p.setMatrixAt(p.count, this.m4);
      p.setColorAt(p.count++, this.cc.set(pk.kind === 'health' ? 0xf4f4f4 : pk.kind === 'armor' ? 0x2f6fe0 : 0xe6b422));
      if (pk.kind === 'health') {
        for (const rot of [0, Math.PI / 2]) {
          this.m4b.makeRotationX(rot).premultiply(this.m4);
          x.setMatrixAt(x.count, this.m4b); x.setColorAt(x.count++, this.cc.set(0xe02424));
          this.m4b.makeRotationZ(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(rot)).premultiply(this.m4);
          x.setMatrixAt(x.count, this.m4b); x.setColorAt(x.count++, this.cc.set(0xe02424));
        }
      }
    }
    for (const m of [p, x]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  private updateSkids() {
    const sk = this.c.skids;
    if (sk.length === this.skidCount) return;
    this.skidCount = sk.length;
    const n = sk.length / 8;
    const pos = new Float32Array(n * 12);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        const x = sk[i * 8 + k * 2], y = sk[i * 8 + k * 2 + 1];
        pos.set([x, heightAt(this.w, x, y) + 1.6, y], i * 12 + k * 3);
      }
    }
    this.skids.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.skids.geometry = g;
  }

  /**
   * Another piece of the map (usa.ts): `at` turns points on the old one into points on this one. Everything keeps its place
   * on screen; only the plane under it changes.
   */
  setWorld(w: World, at: (x: number, y: number) => [number, number]) {
    const was = this.w.frame.home;
    this.w = w;
    for (const v of [this.camPos, this.camLook]) [v.x, v.z] = at(v.x, v.z);
    if (was && !w.frame.home) { // Rocklin's own streets make room
      if (this.homeSplats) { this.homeSplats.group.visible = false; void this.homeSplats.update(1e8, 1e8); }
      const round = this.photo ?? this.scan;
      if (this.homeWalls && round) { this.homeWalls.group.visible = false; this.homeWalls.update(1e8, 1e8, round); this.scan?.setCut(null); }
      this.photo?.setCut(null); this.photo?.setHoles([]);
    }
    const pc = playerCar(this.c);
    this.photo?.setWorld(w, pc ? pc.x : this.c.player.x, pc ? pc.y : this.c.player.y);
    this.treeAt.set(1e9, 1e9); this.splatAt.set(1e9, 1e9); this.furnAt.set(1e9, 1e9);
    this.minis = []; this.gps = []; this.gpsT = 0; this.skidCount = -1;
    this.placeLamps();
    this.drawn.dispose(); // the next piece is drawn from its own data
    this.drawn = new DrawnCity(w, this.mats, this.scan);
    this.world.add(this.drawn.group);
  }
  /** More trees have been found on this piece of the map. */
  treesChanged() { this.photo?.treesChanged(); this.treeAt.set(1e9, 1e9); }
  /** The 3D city round the player has loaded (or there is none to wait for). */
  get settled() { return this.photo ? this.photo.settled : this.drawn.settled; }
  /** How much daylight is in the picture (film.ts): none indoors. */
  get sunIn() { return this.c.player.shop !== undefined ? 0 : 1 - nightness(this.c.clock); }
  /** The rest of the country looks best as Google's 3D city: wait until it has loaded, or turned out not to be there. */
  get canTravel() { return this.photoOn || (!this.photo && !this.photoComing); }
  /** The real buildings stand round here (or won't come at all). */
  get standing() {
    if (this.photoComing) return false;
    if (!this.photo || this.photo.error) return true;
    return this.photoOn && (!REAL_WALLS() || !this.homeWalls || !this.homeWalls.coming);
  }

  /** After a teleport: put the camera straight behind the player instead of gliding across town. */
  snapCamera(facing = this.yaw) {
    for (let i = Math.max(0, this.views.length - 1); i >= 0; i--) {
      this.useView(i);
      this.first = true; this.yaw = facing; this.orbitYaw = 0; this.camPos.set(0, 0, 0);
    }
    this.treeAt.set(1e9, 1e9); this.furnAt.set(1e9, 1e9);
  }

  /* ---------------------------------------------------------------- 2D overlay */
  /** Minimap, place labels and (split-screen) the others' name tags, in `area` (one player's part of the screen). */
  private drawOverlay(area?: { x: number; y: number; w: number; h: number }) {
    const g = this.ov, c = this.c;
    if (!area) g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    const k = this.ovK, A = area ?? { x: 0, y: 0, w: this.overlay.width / k, h: this.overlay.height / k }, W_ = A.w, H_ = A.h;
    g.save(); g.scale(k, k);
    if (area) { g.beginPath(); g.rect(A.x, A.y, A.w, A.h); g.clip(); g.translate(A.x, A.y); }
    this.drawOverlayIn(g, c, W_, H_);
    if (area) this.drawMates(g, W_, H_);
    if (area) { g.setTransform(k, 0, 0, k, 0, 0); g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 3; g.strokeRect(A.x, A.y, A.w, A.h); }
    g.restore();
  }
  /** The other players' name tags over their heads (at the edge when off to the side). */
  private drawMates(g: CanvasRenderingContext2D, W_: number, H_: number) {
    const c = this.c;
    c.seats.forEach((q, j) => {
      if (j === c.seat) return;
      const p = seatPos(c, j), y = this.ground(p.x, p.y, q.player.layer) + (q.player.car >= 0 ? 30 : 26);
      const v = this.v.set(p.x, y, p.y).project(this.cam);
      const behind = v.z > 1;
      let sx = ((v.x + 1) / 2) * W_, sy = ((1 - v.y) / 2) * H_;
      if (behind) { sx = W_ - sx < W_ / 2 ? 0 : W_; sy = H_ * 0.45; } // behind you: at the side they're on, clear of the minimap
      const m = 26, off = behind || sx < m || sx > W_ - m || sy < m || sy > H_ - m;
      sx = Math.max(m, Math.min(W_ - m, sx)); sy = Math.max(m, Math.min(H_ - m, sy));
      const col = SEAT_COLORS[j], d = Math.hypot(p.x - seatPos(c, c.seat).x, p.y - seatPos(c, c.seat).y);
      g.font = `700 15px ${LABEL}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const label = off ? `P${j + 1} · ${Math.round(d / 10)} m` : `P${j + 1}`, w = g.measureText(label).width + 14;
      g.fillStyle = col; g.beginPath(); g.roundRect(sx - w / 2, sy - 11, w, 22, 11); g.fill();
      g.fillStyle = '#111'; g.fillText(label, sx, sy + 0.5);
      if (!off) { g.fillStyle = col; g.beginPath(); g.moveTo(sx - 6, sy + 11); g.lineTo(sx + 6, sy + 11); g.lineTo(sx, sy + 18); g.closePath(); g.fill(); }
      g.textBaseline = 'alphabetic';
    });
  }
  private drawOverlayIn(g: CanvasRenderingContext2D, c: City, W_: number, H_: number) {
    if (this.wheelOpen[c.seat]) return;
    const plane = playerPlane(c);
    if (plane) this.drawPins(g, W_, H_, plane.x, plane.y, plane.up);
    (this.minis[c.seat] ??= new MiniMap()).draw(g, c, this.w, this.camYaw, W_, H_, this.gps, SEAT_COLORS);
  }
  private star(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
    g.beginPath();
    for (let k = 0; k < 10; k++) { const a = (k * Math.PI) / 5 - Math.PI / 2, q = k % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    g.closePath(); g.fillStyle = '#ffcf40'; g.fill();
  }
  /** From the air: famous places marked where they stand, with a name, how far, and a thin line down to the spot. */
  private drawPins(g: CanvasRenderingContext2D, W_: number, H_: number, px: number, py: number, up: number) {
    const far = up > 300 ? 120000 : 32000, k = Math.max(0.85, Math.min(1.5, H_ / 800));
    const pins = this.c.sights.map((s) => ({ ...s, d: Math.hypot(s.x - px, s.y - py) })).filter((s) => s.d < far && s.d > 250).sort((a, b) => a.d - b.d);
    const boxes: [number, number, number, number][] = [];
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineWidth = 1.5;
    for (const p of pins) {
      if (boxes.length >= (up > 300 ? 12 : 6)) break;
      const h = heightAt(this.w, p.x, p.y), b = insideAnyBuilding(this.w, p.x, p.y), top = Math.max(h + 150, b ? b.base + b.z + 30 : 0);
      const tall = Math.max(h + 60, Math.min(top, Math.max(this.camPos.y, h) + p.d * 0.38)); // beside a skyscraper: within view, not up on its roof
      const v = this.v.set(p.x, tall, p.y).project(this.cam);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1) continue;
      const mi = p.d / 16093, text = mi < 0.1 ? `${Math.round((p.d / 3.048) / 10) * 10} ft` : `${mi.toFixed(1)} mi`, sx = ((v.x + 1) / 2) * W_, sy = ((1 - v.y) / 2) * H_;
      const size = Math.round((p.d < 8000 ? 16 : 14) * k), name = p.name.toUpperCase();
      g.font = `700 ${size}px ${LABEL}`; const w1 = g.measureText(name).width;
      g.font = `600 ${size - 2}px ${LABEL}`; const w2 = g.measureText(text).width;
      const w = w1 + w2 + size * 2.6, x0 = sx - w / 2, y0 = sy - size * 2.2, hh = size * 1.6;
      if (y0 < 4 || boxes.some((q) => x0 < q[0] + q[2] + 6 && x0 + w + 6 > q[0] && y0 < q[1] + q[3] + 4 && y0 + hh + 4 > q[1])) continue;
      boxes.push([x0, y0, w, hh]);
      const seen = this.v.set(p.x, h + 5, p.y).project(this.cam), by = Math.min(H_, ((1 - seen.y) / 2) * H_), end = Math.max(y0 + hh, Math.min(by, y0 + hh + 130 * k));
      const shade = g.createLinearGradient(0, y0 + hh, 0, end + 1);
      shade.addColorStop(0, 'rgba(255,255,255,0.85)'); shade.addColorStop(1, 'rgba(255,255,255,0)');
      g.strokeStyle = shade; g.beginPath(); g.moveTo(sx, y0 + hh); g.lineTo(sx, end); g.stroke();
      g.fillStyle = 'rgba(43,46,68,0.82)'; g.beginPath(); g.roundRect(x0, y0, w, hh, 4); g.fill();
      const m = y0 + hh / 2 + 0.5;
      this.star(g, x0 + size * 0.95, m, size * 0.5);
      g.font = `700 ${size}px ${LABEL}`; g.fillStyle = '#fff'; g.fillText(name, x0 + size * 1.7, m);
      g.font = `600 ${size - 2}px ${LABEL}`; g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillText(text, x0 + size * 2.1 + w1, m);
    }
    g.textBaseline = 'alphabetic';
  }
}
