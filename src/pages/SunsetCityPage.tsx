import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { DT, MODELS, addSeat, asSeat, bringBack, createCity, inMag, playerCar, removeSeat, seatPos, step, streetName, type City, type Input, lockTarget } from '../games/city/sim';
import { loadRocklin } from '../games/city/rocklin';
import { City3D, SEAT_COLORS } from '../games/city/render3d';
import { CityAudio } from '../games/city/audio';
import { isLightDevice, isLite, setLite } from '../games/city/device';
import { Pace } from '../games/city/pace';
import { LAYER, look } from '../games/city/film';
import { Travel } from '../games/city/travel';
import { toLL } from '../games/city/place';
import { availableMissions } from '../games/city/missions';
import { arrestHint } from '../games/city/arrest';
import { loadFonts } from '../games/city/gameFonts';
import { planeNear, playerPlane } from '../games/city/planes';
import { isPlace } from '../games/city/placeData';
import { FILL, doorNear, isShop, markOf, outside, shopHint } from '../games/city/shops';
import { GARAGES, GARAGE_COLOR, canReach, garageHint } from '../games/city/garages';
import { CONTROLS, keyOn, modeOf, padHit, padLabel, padOn, padValue, type Mode } from '../games/city/controls';
import { GUN, GUNS, type Gun } from '../games/city/weapons';
import { SLOW, bagOf, breathOf, focusOf, knownOf, startBag, type Bag, type Item } from '../games/city/body';
import { GUN_CARDS, ITEM_CARDS, cardAt, type Tab } from '../games/city/wheel';
import { PlayerHud, type SeatHud, type SharedHud } from '../games/city/Hud';
import { ArtDefs } from '../games/city/hudArt';
import { ICON, type Icon } from '../games/city/hudIcons';
import { BTN, PadReader, allPads, glyphs, onPlayStation, padAt, padFocus, padFocused, padKind, padMove, padPress, rumble, type PadKind } from '../games/city/pad';
import type { Mark } from '../games/city/WorldMap';
import carCredits from '../games/city/carCredits.json';
import './SunsetCityPage.css';

const WorldMap = lazy(() => import('../games/city/WorldMap'));

const OFFLINE = !!import.meta.env.VITE_OFFLINE; // the copy that runs from a drive (scripts/offline)

const SAVE_KEY = 'sunsetcity_save_v1';

/** How far a player may wander from player 1 in split-screen (game units: 450 m), and where the warning starts. */
const LEASH = 4500, LEASH_WARN = 3500;

interface Hud extends SharedHud {
  /** Split-screen: every player's own HUD and their part of the screen (fractions from the top left). */
  seats: SeatHud[];
  rects: { x: number; y: number; w: number; h: number }[];
  /** A controller is plugged in that nobody is playing with. */
  joinable: boolean;
  photo: string;
  credits: string;
  clock: string;
  toasts: string[];
  /** The street's name, for a few seconds after turning into it. */
  street: string;
}

const fmtClock = (h: number) => {
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  const ap = hh >= 12 ? 'PM' : 'AM';
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${ap}`;
};

/**
 * Thunder City (was Sunset City): an original open-world driving game. Third-person 3D (three.js)
 * buildings, built to run smoothly on a Chromebook.
 */
interface Settings { volume: number; music: number; muted: boolean; sens: number; invertY: boolean; gfx: 'auto' | 'high' | 'low'; photo: boolean; ai: boolean }

const Sign = ({ icon }: { icon: Icon }) => <span className="sc__sign"><svg viewBox="0 0 24 24" aria-hidden><path d={ICON[icon]} fillRule="evenodd" fill="currentColor" /></svg></span>;
const MODES: [Mode, string][] = [['foot', 'On foot'], ['car', 'In a car'], ['plane', 'In a plane'], ['any', 'Any time']];
/** Every control, controller and keyboard side by side (from controls.ts). */
function ControlsList({ kind }: { kind: PadKind | null }) {
  const k = kind ?? 'ps';
  return (
    <div className="sc__controls">
      {MODES.map(([m, title]) => (
        <table key={m}>
          <caption>{title}</caption>
          <thead><tr><th /><th>{k === 'ps' ? 'PlayStation' : 'Controller'}</th><th>Keyboard</th></tr></thead>
          <tbody>
            {CONTROLS.filter((c) => c.ready && c.mode === m).map((c) => (
              <tr key={c.id}><td>{c.what}</td><td><b>{padLabel(c, k)}</b>{c.hold ? ' (hold)' : ''}</td><td><b>{c.key}</b></td></tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

export default function SunsetCityPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [lite, pickLite] = useState(() => { const m = /[?&]lite(=0)?\b/.exec(location.search); if (m) setLite(!m[1]); return isLite(); });
  const [hud, setHud] = useState<Hud | null>(null);
  useEffect(() => { void loadFonts(); }, []);
  const [game, setGame] = useState<{ city: City; r: City3D; travel: Travel } | null>(null);
  const [map, setMap] = useState<{ at: { lat: number; lon: number }; heading: number; marks: Mark[] } | null>(null);
  const mapOpen = useRef(false);
  mapOpen.current = !!map;
  const [wait, setWait] = useState('');
  const [loading, setLoading] = useState('');
  const debugRef = useRef<HTMLPreElement>(null);
  const audioRef = useRef<CityAudio | null>(null);
  const [settings, setSettings] = useState<Settings>(() => {
    const d: Settings = { volume: 0.8, music: 0.7, muted: false, sens: 1, invertY: false, gfx: 'auto', photo: true, ai: false };
    try { return { ...d, ...JSON.parse(localStorage.getItem('sc.settings') || '{}') }; } catch { return d; }
  });
  const [aiNo, setAiNo] = useState(false); // this machine can't run the AI city look
  const pickAi = async (on: boolean) => {
    const ok = !on || await import('../games/city/aiCity').then((m) => m.AiCity.can()).catch(() => false);
    setAiNo(!ok);
    if (ok) setSettings((q) => ({ ...q, ai: on }));
  };
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
    try { localStorage.setItem('sc.settings', JSON.stringify(settings)); } catch { /* ignore */ }
    audioRef.current?.setVolume(settings.volume, settings.muted);
    if (audioRef.current) audioRef.current.music.volume = settings.music;
    const r = game?.r;
    if (r && settings.gfx !== 'auto') r.setLowQuality(settings.gfx === 'low');
  }, [settings, game]);
  const keys = useRef(new Set<string>());
  const edge = useRef({ enter: false, map: false, pause: false, fire: false });
  const hits = useRef(new Set<string>()); // keys pressed since player 1's input was last read
  const touch = useRef({ sx: 0, sy: 0, active: false, id: -1, ox: 0, oy: 0, gas: false, brake: false, horn: false, fire: false });
  const [stick, setStick] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [wheelSel, setWheelSel] = useState<SeatHud['wheel'][]>([]); // each player's weapon wheel (null: closed)
  const crossRefs = useRef<(HTMLDivElement | null)[]>([]); // each player's crosshair (moved onto a locked-on person every frame)
  const byRefs = useRef<(HTMLDivElement | null)[]>([]); // …and what the button does, written beside the thing itself
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  // The controller: which button names to show (null = keyboard and mouse), and whether one is plugged in.
  const [pad, setPad] = useState<PadKind | null>(null);
  const padRef = useRef<PadKind | null>(null);
  padRef.current = pad;
  const [padHere, setPadHere] = useState(false);
  /** The controller that pressed Play (player 1's), -1 = whichever comes first. */
  const startPad = useRef(-1);
  const [seatCount, setSeatCount] = useState(1);
  const dropSeat = useRef<(i: number) => void>(() => {});
  // Behind the weapon wheel the world goes out of focus, its colours pulled apart where the browser can (Chrome, Edge).
  const looks = `sc__hud${lite ? ' is-plain' : 'chrome' in window ? ' is-split' : ''}`;
  const [gl2] = useState(() => { try { const g = document.createElement('canvas').getContext('webgl2'); g?.getExtension('WEBGL_lose_context')?.loseContext(); return !!g; } catch { return false; } });
  const play = (fromPad: boolean) => {
    if (fromPad || onPlayStation()) { try { void document.documentElement.requestFullscreen?.()?.catch(() => {}); } catch { /* not here */ } }
    setStarted(true);
  };

  // Menus with the controller: D-pad or left stick moves the highlight, ✕ presses, ○ goes back. Runs all the time; the
  // game itself reads the pad in its own loop, and the map has its own controls (WorldMap).
  useEffect(() => {
    const rd = new PadReader();
    let raf = 0, lastRoot: HTMLElement | null = null;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const d = rd.read(t);
      if (!rd.pad) return;
      setPadHere(true);
      if (rd.active() && padRef.current === null) setPad(padKind(rd.pad));
      if (document.querySelector('.sc__map')) return;
      const root = document.querySelector<HTMLElement>('.sc__pause') ?? document.querySelector<HTMLElement>('.sc--menu .sc__menu');
      if (root !== lastRoot) { lastRoot = root; if (root && padRef.current) padFocus(root.querySelector<HTMLElement>('[data-pad-default]'), root); }
      if (!root) return;
      if (d) padMove(root, d);
      if (rd.hit(BTN.cross)) {
        if (!padFocused(root) && root.classList.contains('sc__menu')) { startPad.current = rd.hitBy(BTN.cross); play(true); }
        else padPress(root);
      }
      if (rd.hit(BTN.circle) && root.classList.contains('sc__pause')) setPaused(false);
    };
    raf = requestAnimationFrame(tick);
    const keyb = () => setPad(null);
    window.addEventListener('keydown', keyb);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', keyb); };
  }, []);
  useEffect(() => { if (paused && document.pointerLockElement) document.exitPointerLock(); }, [paused]);

  // Load the Rocklin map and build the 3D world.
  useEffect(() => {
    if (!started) return;
    let dead = false;
    (async () => {
      setLoading('Loading Rocklin…');
      const [world] = await Promise.all([loadRocklin(), loadFonts()]); // (the signs in the city are painted with them)
      if (dead) return;
      const city = createCity(world, 1337);
      const made = await City3D.create(canvasRef.current!, city, (m) => { if (!dead) setLoading(m); });
      if (dead) { made.dispose(); return; }
      setLoading('');
      setGame({ city, r: made, travel: new Travel(city, made) });
    })().catch((e: Error) => setLoading(`Couldn't load the map (${e.message}). Refresh to try again.`));
    return () => { dead = true; };
  }, [started]);

  useEffect(() => {
    if (!game) return;
    const canvas = canvasRef.current!;
    const { city, r, travel } = game;
    if (import.meta.env.DEV || import.meta.env.VITE_TEST) {
      (window as unknown as { __sc: unknown }).__sc = { city, r, travel }; // dev-only hook for testing
      void import('../games/city/devtools').then((m) => m.installDevTools(city, r));
    }
    try { const saved = JSON.parse(localStorage.getItem('sc.done') || '[]'); if (Array.isArray(saved)) city.done = saved.filter((x) => typeof x === 'string'); } catch { /* private mode */ }
    let savedDone = city.done.length;
    const audio = new CityAudio();
    audio.setVolume(settingsRef.current.volume, settingsRef.current.muted);
    audio.music.volume = settingsRef.current.music;
    audioRef.current = audio;
    const wake = () => audio.start();
    window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake);
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (s && typeof s.money === 'number') city.money = s.money;
      if (s && typeof s.stash === 'number') city.stash = s.stash;
      if (s?.bag) { const b = startBag(); for (const k of Object.keys(b) as Item[]) if (typeof s.bag[k] === 'number') b[k] = s.bag[k]; city.player.bag = b satisfies Bag; }
    } catch { /* fresh start */ }
    if (import.meta.env.DEV) Object.assign(window as unknown as Record<string, unknown>, { __city: city, __r: r });
    // Start at up to 1.25× and climb towards the screen's own resolution (2× on Retina) while frames stay quick;
    // a level that once ran slow becomes the ceiling. (Capped at 1.25 before 2026-11-30, which drew Retina screens
    // at 62% and left the street scenes soft.)
    // Light mode (Chromebooks, low-memory devices; device.ts): the page's own pixel size at most, low graphics from the
    // start.
    const light = isLightDevice();
    // The AI look over the whole map: about 1100 lines at most, as the network's own detail is coarser than that.
    const dots = window.devicePixelRatio || 1, most = r.ai ? Math.min(1.25, Math.max(0.6, 1100 / window.innerHeight)) : 2;
    const pace = new Pace(Math.min(dots, light ? 1 : 1.25, most), Math.min(dots, light ? 1 : most), light, light);
    if (light && settingsRef.current.gfx !== 'high') r.setLowQuality(true);
    const resize = () => r.resize(Math.round(window.innerWidth * pace.scale), Math.round(window.innerHeight * pace.scale));
    resize();
    window.addEventListener('resize', resize);

    let debugOn = false, fpsN = 0, fpsT = 0, cpuMs = 0;
    let fireAt: { x: number; y: number } | null = null; // screen point of the last shooting click (null = crosshair)
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'tab'].includes(k)) e.preventDefault();
      if (!keys.current.has(k)) {
        hits.current.add(k); // a new press: read (and cleared) with the rest of player 1's input
        if (keyOn(hits.current, 'map', 'any')) edge.current.map = true;
        if (keyOn(hits.current, 'pause', 'any')) edge.current.pause = true;
        if (k === 'f3') { e.preventDefault(); debugOn = !debugOn; if (debugRef.current) debugRef.current.style.display = debugOn ? 'block' : 'none'; }
      }
      keys.current.add(k);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);

    // Split-screen: which controller drives each player (Gamepad.index). Player 1 also has the keyboard, mouse and touch,
    // and until they press something on one, whichever controller nobody else has.
    const seatPads: number[] = [startPad.current];
    const prevPads = new Map<number, boolean[]>();
    const padOf = (i: number): Gamepad | null => {
      if (seatPads[i] >= 0) return padAt(seatPads[i]);
      if (i !== 0) return null;
      return allPads().find((p) => !seatPads.includes(p.index)) ?? null;
    };
    // Keys and buttons come from the one table in controls.ts (the same for every player's controller).
    const NONE = new Set<string>();
    // Weapons: each player's wheel (open while L1 / Tab is held: the slot pointed at, and the mouse's pointing), the
    // person a controller's aim is locked on, and player 1's mouse buttons and mouse wheel.
    const wheels: { open: boolean; tab: Tab; sel: number; vx: number; vy: number }[] = [];
    const locks: number[] = [];
    let mouseL = false, mouseR = false, scroll = 0, wheelShown = '[]';
    const readInput = (i = 0): Input => asSeat(city, i, () => {
      const me = i === 0, k = me ? keys.current : NONE, hit = me ? hits.current : NONE;
      const inPlane = city.player.plane >= 0, inCar = city.player.car >= 0 || inPlane;
      const mode = modeOf(inCar && !inPlane, inPlane), held = (id: string) => keyOn(k, id, mode), pressed = (id: string) => keyOn(hit, id, mode);
      let pull = inPlane ? (k.has('arrowdown') ? 1 : 0) - (k.has('arrowup') ? 1 : 0) : 0;
      let x = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
      let y = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
      let gas = held('gas') ? 1 : 0;
      let brake = held('brake') ? 1 : 0;
      let handbrake = held('handbrake');
      let sprint = held('sprint');
      let horn = held('horn');
      let fire = me && edge.current.fire;
      if (me) edge.current.fire = false;
      let enter = pressed('enter') || (me && edge.current.enter); // (edge.enter: the touch screen's button)
      if (me) edge.current.enter = false;
      let use = pressed('use');
      let jump = pressed('jump'), melee = pressed('melee'), focus = pressed('focus');
      let flip = pressed('tab'), pills = pressed('pills'), stim = pressed('stim'), take: Item | undefined; // (in the wheel)
      let trigger = me && mouseL, aiming = me && mouseR && mode === 'foot', wheelHeld = held('wheel'), cycle = me ? Math.sign(scroll) : 0;
      let pick: Gun | undefined;
      if (me) { GUNS.forEach((g, n) => { if (hit.has(String(n + 1))) pick = g.id; }); scroll = 0; hits.current.clear(); }
      let stick: [number, number] | null = null;
      // Controller.
      const pad = padOf(i);
      if (pad) {
        const prevPad = prevPads.get(pad.index) ?? [];
        const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
        const ax = dz(pad.axes[0] ?? 0), ay = dz(pad.axes[1] ?? 0);
        if (ax || ay) { x = ax; y = ay; if (inPlane) pull = ay; }
        const b = pad.buttons.map((bt) => bt.pressed);
        if (me && seatPads[0] < 0 && (b.some(Boolean) || ax || ay)) seatPads[0] = pad.index; // now it's player 1's
        const on = (id: string) => padOn(b, id, mode), hitP = (id: string) => padHit(b, prevPad, id, mode);
        gas = Math.max(gas, padValue(pad, 'gas', mode));
        brake = Math.max(brake, padValue(pad, 'brake', mode));
        handbrake ||= on('handbrake');
        sprint ||= on('sprint');
        horn ||= on('horn');
        if (hitP('fire')) { fire = true; rumble(0.1, 0.45, 60, pad.index); }
        enter ||= hitP('enter');
        use ||= hitP('use');
        jump ||= hitP('jump');
        melee ||= hitP('melee'); focus ||= hitP('focus');
        flip ||= hitP('tab'); pills ||= hitP('pills'); stim ||= hitP('stim');
        if (hitP('map')) edge.current.map = true;
        if (hitP('pause')) edge.current.pause = true;
        trigger ||= on('fire');
        aiming ||= on('aim');
        wheelHeld ||= on('wheel');
        if (hitP('weapon')) cycle = 1;
        const rx = dz(pad.axes[2] ?? 0), ry = dz(pad.axes[3] ?? 0);
        if (rx || ry) stick = [rx, ry];
        if (hitP('aim')) locks[i] = -2; // a controller's aim snaps to the nearest person ahead (−2: looking for one)
        prevPads.set(pad.index, b);
      }
      // Touch (player 1).
      const t = touch.current;
      if (me) {
        if (t.active) {
          const tx = Math.max(-1, Math.min(1, t.ox / 50)), ty = Math.max(-1, Math.min(1, t.oy / 50));
          x = tx;
          y = inCar ? y : ty;
          if (inPlane) pull = ty;
          if (!inCar && Math.hypot(t.ox, t.oy) > 40) sprint = true;
        }
        if (t.gas) gas = 1;
        if (t.brake) brake = 1;
        if (t.horn) horn = true;
        if (t.fire) { fire = true; t.fire = false; }
      }
      // The weapon wheel (on foot): point with the right stick or the mouse, let go to take what's lit.
      const wh = (wheels[i] ??= { open: false, tab: 0, sel: 0, vx: 0, vy: 0 });
      if (mode !== 'foot' || city.status !== 'play') wh.open = false;
      else if (wheelHeld) {
        const start = () => { wh.sel = wh.tab ? ITEM_CARDS.findIndex(Boolean) : Math.max(0, GUN_CARDS.indexOf(city.gun)); wh.vx = wh.vy = 0; };
        if (!wh.open) { wh.open = true; wh.tab = 0; start(); }
        if (flip) { wh.tab = wh.tab ? 0 : 1; start(); }
        if (stick && Math.hypot(stick[0], stick[1]) > 0.5) wh.sel = cardAt(wh.tab, stick[0], stick[1]);
        else if (Math.hypot(wh.vx, wh.vy) > 30) wh.sel = cardAt(wh.tab, wh.vx, wh.vy);
        if (pills) take = 'pills'; else if (stim) take = 'stim';
      } else if (wh.open) { wh.open = false; if (wh.tab) take = ITEM_CARDS[wh.sel] ?? undefined; else pick = GUN_CARDS[wh.sel] ?? undefined; }
      if (wh.open) { fire = trigger = enter = use = jump = melee = focus = false; } // (the buttons are the wheel's now)
      if (inCar) return { x, y: 0, gas, brake, handbrake, enter, sprint, horn, pull };
      // Third person: forward walks where this player's camera looks.
      const yaw = r.camYawOf(i), fx = Math.cos(yaw), fy = Math.sin(yaw);
      const wx = -fy * x + fx * -y, wy = fx * x + fy * -y;
      // Aim at whatever is under the crosshair (or the click): from the player toward that point, not just the camera's
      // facing. Locked on (a controller): at that person, the camera swinging round to them, until the right stick moves.
      if (!aiming || (stick && Math.hypot(stick[0], stick[1]) > 0.35) || wh.open) locks[i] = -1;
      if (locks[i] === -2) locks[i] = lockTarget(city, r.camYawOf(i)) ?? -2; // (until someone comes into view, or the stick takes over)
      const tgt = (locks[i] ?? -1) >= 0 ? city.peds.find((p) => p.id === locks[i] && p.state !== 'down') : undefined;
      if (!tgt && locks[i] !== -2) locks[i] = -1;
      let aim = yaw;
      if (tgt) {
        aim = Math.atan2(tgt.y - city.player.y, tgt.x - city.player.x);
        r.lockOn(i, tgt); // (the crosshair goes red on them)
        r.orbit(Math.atan2(Math.sin(aim - yaw), Math.cos(aim - yaw)) * 0.2, 0, i);
      } else if (fire || trigger || aiming) aim = r.aimAt(me ? fireAt : null, i);
      if (me) fireAt = null;
      return { x: wx, y: wy, gas: 0, brake: 0, handbrake: false, enter, use, sprint: sprint && !aiming, horn: false, fire, trigger, aiming, pick, cycle, aim, jump, melee, focus, take };
    });
    const joinPrev = new Map<number, boolean>();
    const goneT: number[] = [];
    const say = (text: string) => city.toasts.push({ text, t: city.t });
    dropSeat.current = (i: number) => {
      if (i <= 0 || i >= city.seats.length) return;
      removeSeat(city, i); seatPads.splice(i, 1); goneT.splice(i, 1);
      say(`P${i + 1} left`);
      setSeatCount(city.seats.length);
    };

    let freeing = false;
    const beside: ({ x: number; y: number; up: number } | null)[] = []; // each player: the thing their button works on
    // What's changed lately is worth showing (seconds it stays).
    const last_ = new Map<string, [unknown, number]>();
    const fresh = (key: string, v: unknown, secs: number) => {
      const was = last_.get(key), now = performance.now() / 1000;
      if (!was || was[0] !== v) last_.set(key, [v, was ? now + secs : 0]);
      return last_.get(key)![1] > now;
    };
    const felt = new WeakSet<object>(city.crashes);
    const hurtWas: number[] = [];
    let raf = 0;
    let looked = '';
    let last = performance.now();
    let acc = 0;
    let hudT = 0;
    let saveT = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const gap = (now - last) / 1000, dt = Math.min(0.1, gap);
      last = now;
      if (edge.current.pause) { edge.current.pause = false; setPaused((p) => !p); }
      if (edge.current.map) {
        edge.current.map = false;
        if (mapOpen.current) setMap(null);
        else {
          if (document.pointerLockElement) { freeing = true; document.exitPointerLock(); } // the map needs a free pointer
          const spot = (p: { x: number; y: number }, color: string, label: string): Mark => ({ ...toLL(city.world.frame, p.x, p.y), color, label });
          const job = city.job?.points[city.job.idx], to = city.mission?.target, me = playerCar(city) ?? city.player;
          const boards = [...city.boards].sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y)).slice(0, 20);
          setMap({ at: travel.place, heading: me.a, marks: [
            ...(to ? [spot(to, '#ffd23c', 'Objective')] : availableMissions(city).map(({ m, at }) => spot(at, '#ff8a1e', m.title))),
            ...(job ? [spot(job, '#ffd23c', 'Your job')] : boards.map((b) => spot(b, b.kind === 'race' ? '#3cf0ff' : '#7dff5a', b.kind === 'race' ? 'Street race' : 'Delivery'))),
            ...city.shops.filter(isShop).sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y)).slice(0, 34).map((s) => spot(s, markOf(s).color, isPlace(s.kind) ? s.name.replace('the p', 'P') : `$ ${s.name}`)),
            ...(city.world.frame.home ? GARAGES.map((q) => spot({ x: (q.a[0] + q.c[0]) / 2, y: (q.a[1] + q.c[1]) / 2 }, GARAGE_COLOR, 'Garage')) : []),
          ] });
        }
      }
      travel.update();
      setWait(travel.wait);
      if (!pausedRef.current && !mapOpen.current && !travel.wait) {
        acc += dt * (city.seats.length > 1 ? 1 : wheels[0]?.open ? 0.3 : city.player.slow ? SLOW : 1); // choosing a weapon, or taking careful aim: the world slows down
        let steps = 0;
        while (acc >= DT && steps < 5) {
          const ins = city.seats.map((_, i) => readInput(i));
          step(city, steps === 0 ? ins : ins.map((q) => ({ ...q, enter: false, use: false, jump: false, melee: false, cycle: 0, focus: false, take: undefined })));
          acc -= DT;
          steps++;
        }
        if (steps === 5) acc = 0;
        const wv = city.seats.map((_, i) => (wheels[i]?.open ? { tab: wheels[i].tab, sel: wheels[i].sel } : null)), ws = JSON.stringify(wv);
        if (ws !== wheelShown) { wheelShown = ws; setWheelSel(wv); r.wheelOpen = wv.map(Boolean); }
        // Right sticks look around (once a frame, whatever the frame rate)
        city.seats.forEach((_, i) => {
          const gp = padOf(i);
          if (!gp) return;
          const rx = Math.abs(gp.axes[2] ?? 0) > 0.15 ? gp.axes[2] : 0, ry = Math.abs(gp.axes[3] ?? 0) > 0.15 ? gp.axes[3] : 0;
          const st = settingsRef.current;
          if ((rx || ry) && !wheels[i]?.open) r.orbit(rx * Math.abs(rx) * 3.4 * dt * st.sens, ry * Math.abs(ry) * 1.4 * dt * st.sens * (st.invertY ? -1 : 1), i);
        });
        // Drop-in: a controller nobody is using presses ✕, and a new player joins beside player 1.
        for (const p of allPads()) {
          const on = !!p.buttons[BTN.cross]?.pressed, was = joinPrev.get(p.index);
          joinPrev.set(p.index, on);
          if (!on || was || seatPads.includes(p.index) || padOf(0) === p) continue;
          const n = addSeat(city);
          if (n < 0) { say('Four players already'); continue; }
          seatPads[n] = p.index; prevPads.set(p.index, p.buttons.map((b) => b.pressed));
          say(`P${n + 1} joined: welcome!`);
          rumble(0.3, 0.5, 200, p.index);
          setSeatCount(city.seats.length);
        }
        for (let i = city.seats.length - 1; i > 0; i--) {
          // a controller unplugged for 8 s: that player leaves
          if (padAt(seatPads[i])) goneT[i] = 0;
          else if ((goneT[i] = (goneT[i] ?? 0) + dt) > 8) { dropSeat.current(i); continue; }
          // too far from player 1 (only their piece of the map is loaded): brought back
          const a = seatPos(city, 0), b = seatPos(city, i);
          if (Math.hypot(a.x - b.x, a.y - b.y) > LEASH) { bringBack(city, i); say(`P${i + 1} was too far away: back with P1`); }
        }
      } else city.seats.forEach((_, i) => readInput(i)); // (read and dropped: a button pressed in a menu doesn't act afterwards)
      // Each player's controller shakes for crashes near them and for hits they take.
      for (const k of city.crashes) {
        if (felt.has(k)) continue;
        felt.add(k);
        city.seats.forEach((_, i) => {
          const me = seatPos(city, i), pad = padOf(i);
          if (pad && Math.hypot(k.x - me.x, k.y - me.y) < 250) rumble(0.25 + k.power * 0.75, 0.35, 90 + k.power * 240, pad.index);
        });
      }
      city.seats.forEach((_, i) => asSeat(city, i, () => {
        const pad = padOf(i);
        if (pad && city.hurtT > (hurtWas[i] ?? 0) + 0.1) rumble(0.65, 0.3, 170, pad.index);
        hurtWas[i] = city.hurtT;
      }));
      r.sprint = keys.current.has('shift');
      const t0 = performance.now();
      r.render(dt);
      { const v = look(r.sunIn), cv = canvasRef.current, l = layerRef.current; if (cv && l && v.filter !== looked) { looked = v.filter; cv.style.filter = v.filter; l.style.opacity = `${v.layer}`; } }
      // a controller locked on: the crosshair sits on that person (otherwise its place in the middle)
      city.seats.forEach((_, i) => {
        const el = crossRefs.current[i]; if (!el) return;
        const tgt = (locks[i] ?? -1) >= 0 ? city.peds.find((p) => p.id === locks[i]) : undefined, at = tgt && r.screenOf(i, tgt);
        el.style.left = at ? `${at.x * 100}%` : ''; el.style.top = at ? `${at.y * 100}%` : '';
      });
      city.seats.forEach((_, i) => {
        const el = byRefs.current[i], b = beside[i], at = el && b && r.screenAt(i, b.x, b.y, b.up); if (!el) return;
        el.style.visibility = at ? '' : 'hidden'; if (!at) return;
        const y = Math.min(0.86, Math.max(0.12, at.y)); // clear of the map, and on the screen
        el.style.left = `${Math.min(0.9, Math.max(y > 0.68 ? 0.27 : 0.08, at.x)) * 100}%`; el.style.top = `${y * 100}%`;
      });
      { const pc = playerCar(city), lx = pc ? pc.x : city.player.x, ly = pc ? pc.y : city.player.y; audio.update(city, lx, ly, r.camYaw, dt); }
      if (debugOn) {
        fpsN++; fpsT += dt; cpuMs += performance.now() - t0;
        if (fpsT >= 0.5 && debugRef.current) {
          const st = r.stats();
          const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
          debugRef.current.textContent =
            `${Math.round(fpsN / fpsT)} fps · ${(fpsT * 1000 / fpsN).toFixed(1)} ms frame · ${(cpuMs / fpsN).toFixed(1)} ms render CPU\n` +
            `${st.calls} draw calls · ${(st.tris / 1000).toFixed(0)}k tris · res ${Math.round(pace.scale * 100)}% · ${st.low ? 'LOW' : 'HIGH'} quality\n` +
            `${st.cars} cars · ${st.peds} peds · ${st.people} skinned` + (mem ? ` · heap ${Math.round(mem.usedJSHeapSize / 1048576)} MB` : '');
          fpsN = 0; fpsT = 0; cpuMs = 0;
        }
      }

      // Less detail, then a smaller picture, if the machine is struggling; back up once it has room (pace.ts).
      // (The AI look runs at 30–40 frames a second on a good machine, whatever the detail: there, only less than about 20 is struggling.)
      if (pace.frame((r.ai || r.lookNow) && gap < 0.9 ? gap * 0.55 : gap, r.arriving, settingsRef.current.gfx === 'auto')) {
        if (settingsRef.current.gfx === 'auto' && !light && r.lowQuality !== pace.low) r.setLowQuality(pace.low);
        resize();
      }

      if (city.done.length !== savedDone) { savedDone = city.done.length; try { localStorage.setItem('sc.done', JSON.stringify(city.done)); } catch { /* ignore */ } }
      hudT -= dt;
      if (hudT <= 0) {
        hudT = 0.1;
        const many = city.seats.length > 1, lead = seatPos(city, 0);
        const seats = city.seats.map((_, i): SeatHud => asSeat(city, i, () => {
          const pc = playerCar(city), plane = playerPlane(city);
          let hint: string | null = null;
          const gp = padOf(i), g = glyphs(i === 0 ? padRef.current : gp ? padKind(gp) : 'ps');
          const pl = city.player, play = city.status === 'play', sh = !pc && !plane && play ? shopHint(city, g) : null;
          const atCar = !pc && !plane && pl.shop === undefined && play ? city.cars.find((k) => !k.wet && k.driver !== 'player' && Math.hypot(k.x - pl.x, k.y - pl.y) < MODELS[k.kind].l / 2 + 20 && canReach(city, k)) : undefined;
          beside[i] = null;
          if (sh || pl.shop !== undefined) {
            const gar = garageHint(city), door = gar ? null : doorNear(city);
            hint = sh && atCar && gar ? `${g.enter} — get in · ${sh}` : sh; // at a garage's door with a car beside you: both
            if (door) beside[i] = { ...outside(door), up: 13 };
          } else if (!pc && !plane && planeNear(city)) hint = `${g.enter} — fly this plane`;
          else if (atCar) {
            hint = `${g.enter} — ${atCar.driver === 'none' ? 'get in' : atCar.driver === 'police' ? 'steal the police car' : 'carjack'}`;
            beside[i] = { x: atCar.x, y: atCar.y, up: 10 };
          }
          const me = seatPos(city, i), far = i > 0 && Math.hypot(me.x - lead.x, me.y - lead.y) > LEASH_WARN;
          if (far) { hint = 'Too far from P1: head back'; beside[i] = null; }
          const b = beside[i], health = Math.max(0, Math.round(pl.health)), armor = Math.round(pl.armor), aiming = !!pl.aiming && !pc && !plane, focus = focusOf(pl), w = i === 0 && !padRef.current;
          const hurt = fresh(`health${i}`, health, 4), shield = fresh(`armor${i}`, armor, 4), paid = fresh('money', city.money, 6);
          return {
            health, armor, breath: breathOf(pl), focus, slow: !!pl.slow, bag: { ...bagOf(pl) }, known: knownOf(city),
            speed: plane ? Math.round(plane.v * 0.36) : 0,
            ammo: city.gun === 'fists' ? -1 : city.ammo[city.gun],
            mag: pl.reload ? -1 : inMag(city),
            gun: city.gun,
            guns: { ...city.ammo },
            mags: Object.fromEntries(GUNS.map((q) => [q.id, Math.max(0, Math.min(GUN[q.id].mag - (pl.used?.[q.id] ?? 0), city.ammo[q.id]))])) as Record<Gun, number>,
            aiming,
            onTarget: !!pl.aiming && !!r.aimOn[i],
            hurt: city.hurtT > 0,
            inCar: !!pc || !!plane,
            up: plane ? Math.round(plane.up / 10) : null,
            status: city.status,
            hint, beside: !!b && !!r.screenAt(i, b.x, b.y, b.up),
            show: { health: health < 100 || hurt || shield, breath: breathOf(pl) < 0.99, focus: !many && (pl.slow || (aiming && city.gun !== 'fists')), gun: !pc && !plane && !pl.swim && city.gun !== 'fists', money: paid || (pl.shop !== undefined && pl.shop !== null && !!city.shops.find((q) => q.id === pl.shop && isShop(q))) },
            arrest: pl.nab ? { phase: pl.nab.phase, cuff: pl.nab.cuff, fight: pl.nab.fight } : null,
            warn: play ? arrestHint(city, w ? 'Space' : g.ok) : null,
            far, wheel: null,
            keys: w ? { tab: 'R', pills: 'Q', stim: 'E' } : g.ok === 'A' ? { tab: 'RB', pills: 'X', stim: 'Y' } : { tab: 'R1', pills: '□', stim: '△' },
          };
        }));
        const job = city.job, h = city.heist, street = streetName(city);
        setHud({
          seats,
          rects: many ? r.viewRects : [{ x: 0, y: 0, w: 1, h: 1 }],
          joinable: city.seats.length < 4 && allPads().some((p) => !seatPads.includes(p.index) && padOf(0) !== p),
          money: city.money, stash: city.stash ?? 0, bagged: h ? Math.round(h.phase === 'bag' ? h.cash : h.cash * Math.min(1, h.t / FILL)) : 0,
          stars: city.stars,
          searching: city.stars > 0 && city.seenT > 2.5,
          objective: city.mission?.objective || null,
          line: city.mission?.line ?? null,
          photo: r.photoStatus,
          credits: r.photoCredits,
          clock: fmtClock(city.clock),
          job: job ? { label: job.label, time: Math.ceil(job.timeLeft), step: job.kind === 'race' ? `Checkpoint ${job.idx + 1}/${job.points.length}` : 'Drop-off' } : null,
          toasts: city.toasts.filter((t) => city.t - t.t < 4).map((t) => t.text),
          street: fresh('street', street, 4) ? street : '',
        });
      }
      saveT -= dt;
      if (saveT <= 0) {
        saveT = 5;
        try { localStorage.setItem(SAVE_KEY, JSON.stringify({ money: city.money, stash: city.stash ?? 0, bag: bagOf(city.player) })); } catch { /* storage blocked */ }
      }
    };
    raf = requestAnimationFrame(loop);
    // Mouse look: click the game to capture the mouse (then just move it to look, click to shoot).
    // If the browser won't capture it, click-and-drag anywhere looks around and a quick click shoots.
    let drag = false, moved = 0;
    const locked = () => document.pointerLockElement === canvas;
    let held = false; // Esc lets go of the mouse, and pauses
    const lockChange = () => { if (held && !locked() && !freeing && !mapOpen.current) setPaused(true); held = locked(); freeing = false; };
    document.addEventListener('pointerlockchange', lockChange);
    const isUI = (t: EventTarget | null) => t instanceof Element && !!t.closest('button, a, input, select, .sc__menu, .sc__pause, .sc__map');
    const md = (e: MouseEvent) => {
      if (isUI(e.target)) return;
      if (e.button === 2) mouseR = true; // aim (held)
      if (locked()) { if (e.button === 0) { edge.current.fire = true; mouseL = true; fireAt = null; } return; } // captured mouse: the crosshair
      drag = true; moved = 0;
      try { void (canvas.requestPointerLock?.() as unknown as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* not allowed here */ }
    };
    const mu = (e: MouseEvent) => {
      if (drag && !locked() && moved < 6 && e.button === 0 && !isUI(e.target)) { edge.current.fire = true; fireAt = { x: e.clientX, y: e.clientY }; } // where you clicked
      if (e.button === 0) mouseL = false;
      if (e.button === 2) mouseR = false;
      drag = false;
    };
    const mm = (e: MouseEvent) => {
      const wh = wheels[0];
      if (wh?.open) { // choosing a weapon: the mouse points at one instead of turning the camera
        if (locked()) { wh.vx += e.movementX; wh.vy += e.movementY; const l = Math.hypot(wh.vx, wh.vy); if (l > 100) { wh.vx *= 100 / l; wh.vy *= 100 / l; } }
        else { const rc = r.viewRects[0]; wh.vx = e.clientX - (rc.x + rc.w / 2) * window.innerWidth; wh.vy = e.clientY - (rc.y + rc.h / 2) * window.innerHeight; }
        return;
      }
      if (!drag && !locked()) return;
      moved += Math.abs(e.movementX) + Math.abs(e.movementY);
      { const st = settingsRef.current; r.orbit(e.movementX * 0.005 * st.sens, e.movementY * 0.004 * st.sens * (st.invertY ? -1 : 1)); }
    };
    const wl = (e: WheelEvent) => { if (!isUI(e.target) && !pausedRef.current && !mapOpen.current) scroll += Math.sign(e.deltaY); }; // the mouse wheel: next / previous weapon
    const lost = () => { mouseL = false; mouseR = false; }; // (a button let go outside the window)
    window.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    window.addEventListener('mousemove', mm);
    window.addEventListener('wheel', wl, { passive: true });
    window.addEventListener('blur', lost);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    return () => {
      window.removeEventListener('mousedown', md);
      window.removeEventListener('mouseup', mu);
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('wheel', wl);
      window.removeEventListener('blur', lost);
      document.removeEventListener('pointerlockchange', lockChange);
      r.dispose();
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', down);
      window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake);
      audio.stop();
      window.removeEventListener('keyup', up);
    };
  }, [game]);

  const onStickDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const t = touch.current;
    if (t.active) return;
    t.active = true; t.id = e.pointerId; t.sx = e.clientX; t.sy = e.clientY; t.ox = 0; t.oy = 0;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setStick({ x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
  };
  const onStickMove = (e: React.PointerEvent) => {
    const t = touch.current;
    if (!t.active || e.pointerId !== t.id) return;
    t.ox = e.clientX - t.sx; t.oy = e.clientY - t.sy;
    const l = Math.hypot(t.ox, t.oy), k = l > 50 ? 50 / l : 1;
    setStick({ x: t.sx, y: t.sy, dx: t.ox * k, dy: t.oy * k });
  };
  const onStickUp = (e: React.PointerEvent) => {
    const t = touch.current;
    if (e.pointerId !== t.id) return;
    t.active = false; t.ox = 0; t.oy = 0;
    setStick(null);
  };
  const hold = (key: 'gas' | 'brake' | 'horn' | 'fire') => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); touch.current[key] = true; },
    onPointerUp: () => { touch.current[key] = false; },
    onPointerCancel: () => { touch.current[key] = false; },
    onPointerLeave: () => { touch.current[key] = false; },
  });

  if (!started) {
    return (
      <div className="sc sc--menu">
        <div className="sc__menu">
          <p className="sc__eyebrow">Open world</p>
          <h1 className="sc__title">Thunder City</h1>
          <p className="sc__lede">
            {OFFLINE ? 'Rocklin, street by street, no internet needed (with internet, the rest of the world too).' : 'The whole world to drive: real streets and real buildings, with garages to open, banks to rob, hospitals, gun shops and clubs to walk into, wherever you go.'}
            {' '}Traffic that stops at lights, people walking everywhere, and a day–night cycle. Take any car. Run jobs for cash. Try not to get the cops on you.
          </p>
          {gl2 ? (
            <button className="sc__play" data-pad-default autoFocus onClick={() => play(false)}>Play</button>
          ) : (
            <p className="sc__warn">
              This browser can't draw 3D (it has no WebGL 2), so the game can't start here.{' '}
              {onPlayStation() ? 'The PlayStation\'s built-in browser is too old for it: connect your controller to a computer or Chromebook instead (see below).' : 'Try a recent Chrome, Edge, Firefox or Safari.'}
            </p>
          )}
          {padHere && gl2 && <p className="sc__padnote">🎮 Controller ready: press <b>{glyphs(pad ?? 'ps').ok}</b> to play</p>}
          {!OFFLINE && (
            <label className="sc__lite">
              <input type="checkbox" checked={lite} onChange={(e) => { setLite(e.target.checked); pickLite(e.target.checked); }} />
              <span><b>Light version</b> for Chromebooks: the same real city, far less memory</span>
            </label>
          )}
          <div className="sc__help">
            <ControlsList kind={pad} />
            <div>Click the game to grab the mouse (Esc frees it). Plug a controller in with a USB cable or pair it by Bluetooth, then press any button; menus use the D-pad, <b>✕</b> and <b>○</b> to go back.</div>
            <div><b>Up to 4 players</b> on one screen: plug in more controllers and press <b>✕</b> (A) on each one during the game. The screen splits; money and the wanted level are shared, everyone has their own health and camera. Player 1 also has the keyboard.</div>
            <div><b>Planes</b> go to any airport (✈ on the map) and press <b>F</b> (△) at a plane. Pull up past 60 mph.</div>
            <div>On the map in the corner: <Sign icon="star" /> famous places, <Sign icon="flag" /> story missions, green dots start deliveries and blue ones street races. <Sign icon="cart" /><Sign icon="pump" /><Sign icon="bottle" /> are Thunder Marts: walk in at the door, aim at the clerk to rob the till, then get out before the police arrive.</div>
            <div>More places to walk into: <Sign icon="badge" /> police, <Sign icon="cross" /> hospital, <Sign icon="gun" /> guns and vests, <Sign icon="wrench" /> repairs and paint (drive in to lose the police), <Sign icon="bank" /> bank with a vault, <Sign icon="gem" /> jewellery, <Sign icon="burger" /> burgers, <Sign icon="shirt" /> clothes, <Sign icon="note" /> nightclub.</div>
            <div>With the police after you, the red signs under the stars are what they know: your clothes, your face, your car, your gun. Out of their sight, change clothes or cars and they have a hard time picking you out.</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sc">
      <canvas ref={canvasRef} className="sc__canvas" />
      <div ref={layerRef} className="sc__layer" style={{ background: LAYER }} />
      {(loading || wait) && <div className="sc__loading"><div className="sc__spin" />{loading || wait}</div>}
      {map && game && (
        <Suspense fallback={<div className="sc__loading"><div className="sc__spin" />Opening the map…</div>}>
          <WorldMap {...map} pad={pad} world={OFFLINE ? game.city.world : null} onClose={() => setMap(null)} onGo={(lat, lon, fly) => {
            setMap(null);
            void game.travel.go(lat, lon, fly).then((problem) => { if (problem) game.city.toasts.push({ text: problem, t: game.city.t }); });
          }} />
        </Suspense>
      )}
      <pre ref={debugRef} className="sc__debug" style={{ display: 'none' }} />
      {hud && (
        <>
          <ArtDefs />
          <div className={looks}>
            {hud.seats.map((p, i) => {
              const rc = hud.rects[i];
              if (!rc) return null;
              const many = hud.seats.length > 1;
              return (
                <div key={i} className="sc__seat" style={{ left: `${rc.x * 100}%`, top: `${rc.y * 100}%`, width: `${rc.w * 100}%`, height: `${rc.h * 100}%` }}>
                  <PlayerHud p={{ ...p, wheel: wheelSel[i] ?? null }} s={i && hud.line ? { ...hud, line: null, objective: null } : hud} w={window.innerWidth * rc.w} h={window.innerHeight * rc.h} split={many}
                    tag={many ? { text: `P${i + 1}`, color: SEAT_COLORS[i] } : undefined} cross={(el) => { crossRefs.current[i] = el; }} by={(el) => { byRefs.current[i] = el; }}>
                    {!many && !wheelSel[0] && <div className="hud-toasts">{hud.toasts.map((t, n) => <div key={n + t}>{t}</div>)}{hud.street && <div className="hud-where">{hud.street}</div>}</div>}
                  </PlayerHud>
                </div>
              );
            })}
          </div>
          {hud.seats.length > 1 && <div className="sc__toasts">{hud.toasts.map((t, i) => <div key={i + t}>{t}</div>)}</div>}
          {hud.seats.length === 3 && (
            <div className="sc__seat sc__seat--empty" style={{ left: '50%', top: '50%', width: '50%', height: '50%', ['--seat' as string]: SEAT_COLORS[3] }}>
              <div><b>P4</b><br />Press <b>✕</b> on another controller to join</div>
            </div>
          )}
          {hud.joinable && hud.seats.length !== 3 && <div className="sc__join">Another controller? Press <b>✕</b> on it to join (up to 4 players)</div>}
          {hud.photo === 'loading' && <div className="sc__photo-note">Loading the photorealistic city…</div>}
          {hud.photo === 'on' && <div className="sc__credits"><b>Google</b>{hud.credits ? ` · ${hud.credits}` : ''} · via Cesium ion</div>}
          {paused && (
            <div className="sc__pause" onPointerDown={(e) => e.stopPropagation()}>
              <h2>Paused <small>{hud.clock}</small></h2>
              {seatCount > 1 && (
                <div className="sc__players">
                  <span>Players</span>
                  {Array.from({ length: seatCount }, (_, i) => i === 0
                    ? <b key={i} style={{ color: SEAT_COLORS[0] }}>P1</b>
                    : <button key={i} className="sc__drop" style={{ borderColor: SEAT_COLORS[i] }} onClick={() => dropSeat.current(i)}>P{i + 1} · leave</button>)}
                </div>
              )}
              <label>Volume <input type="range" min={0} max={1} step={0.05} value={settings.volume} onChange={(e) => setSettings({ ...settings, volume: +e.target.value })} /></label>
              <label>Music <input type="range" min={0} max={1} step={0.05} value={settings.music} onChange={(e) => setSettings({ ...settings, music: +e.target.value })} /></label>
              <label><input type="checkbox" checked={settings.muted} onChange={(e) => setSettings({ ...settings, muted: e.target.checked })} /> Mute</label>
              <label>Look sensitivity <input type="range" min={0.3} max={2.5} step={0.1} value={settings.sens} onChange={(e) => setSettings({ ...settings, sens: +e.target.value })} /></label>
              <label><input type="checkbox" checked={settings.invertY} onChange={(e) => setSettings({ ...settings, invertY: e.target.checked })} /> Invert look up/down</label>
              <label>Graphics <select value={settings.gfx} onChange={(e) => setSettings({ ...settings, gfx: e.target.value as Settings['gfx'] })}>
                <option value="auto">Auto</option><option value="high">High</option><option value="low">Low (Chromebook)</option>
              </select></label>
              {!lite && <>
                <label><input type="checkbox" checked={settings.photo} onChange={(e) => setSettings({ ...settings, photo: e.target.checked })} /> Photorealistic city (reload to apply)</label>
                <label>Cesium ion token <input type="password" placeholder="paste token" defaultValue={(() => { try { return localStorage.getItem('sc.ionToken') ?? ''; } catch { return ''; } })()}
                  onChange={(e) => { try { localStorage.setItem('sc.ionToken', e.target.value.trim()); } catch { /* ignore */ } }} /></label>
                <label><input type="checkbox" checked={settings.ai} onChange={(e) => void pickAi(e.target.checked)} /> AI look, beta: our own AI sharpens the city live, as you play (reload to apply)</label>
                {aiNo && <p className="sc__pause-help">This browser or graphics chip can't run the AI look. Try Chrome on a newer computer.</p>}
                {settings.ai && settings.gfx === 'low' && <p className="sc__pause-help">The AI look needs Graphics on Auto or High.</p>}
                {settings.ai && seatCount > 1 && <p className="sc__pause-help">The AI look rests while more than one player is in.</p>}
                {game?.r.lookState === 'unavailable' && <p className="sc__pause-help">The AI look couldn't start here.{game.r.ai && ' Untick it and reload for the usual city.'}</p>}
                {hud?.photo && hud.photo !== 'on' && hud.photo !== 'loading' && hud.photo !== 'off' && <p className="sc__pause-help">3D city error: {hud.photo}</p>}
                <button className="sc__btn sc__btn--resume sc__btn--quiet" onClick={() => location.reload()}>Reload to apply 3D city</button>
              </>}
              <p className="sc__pause-help">Story missions start at the orange markers · yellow is your objective · {pad ? `${glyphs(pad).pause} or ${glyphs(pad).back}` : 'P'} resumes</p>
              <details className="sc__pause-help sc__credits-list">
                <summary>Controls</summary>
                <ControlsList kind={pad} />
              </details>
              <details className="sc__pause-help sc__credits-list">
                <summary>Credits</summary>
                Car and plane models from Sketchfab, licensed{' '}
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
                {' '}and simplified and recoloured for the game:{' '}
                {Object.values(carCredits).map((c, i) => (
                  <span key={c.url}>{i ? ' · ' : ''}<a href={c.url} target="_blank" rel="noreferrer">{c.title}</a> by{' '}
                    <a href={c.author_url} target="_blank" rel="noreferrer">{c.author}</a></span>
                ))}.
                {' '}Inside the shops: <a href="https://sketchfab.com/3d-models/convenience-store-2-3e9ccca610614bcb84cb3b8390c8a9a0" target="_blank" rel="noreferrer">Convenience store 2</a> by{' '}
                <a href="https://sketchfab.com/Pasha-" target="_blank" rel="noreferrer">Pasha</a> (CC BY 4.0), with our own signs, ads and packets.
                {' '}The AI look learned from street photos by{' '}
                <a href="https://www.mapillary.com/" target="_blank" rel="noreferrer">Mapillary</a> contributors, also CC BY-SA 4.0, and is shared under the same licence. House shapes, fences and ground heights: USGS lidar; yards and roofs: USDA aerial photos.
                {' '}Streets, buildings and shop locations across the world: <a href="https://overturemaps.org/" target="_blank" rel="noreferrer">Overture Maps Foundation</a> and{' '}
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> (ODbL), with data from TomTom, Esri Community Maps,
                Google Open Buildings, Microsoft ML Buildings, USGS 3DEP, ESA WorldCover and Daylight. Ground heights: Mapzen / AWS Terrain Tiles (USGS 3DEP, SRTM, GMTED2010, ETOPO1). Trees found in USDA NAIP photos. Ground photos in the light version: USGS.
                Runways: <a href="https://ourairports.com/" target="_blank" rel="noreferrer">OurAirports</a>. Famous places: <a href="https://www.wikidata.org/" target="_blank" rel="noreferrer">Wikidata</a>.
                Map picture: <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a> © OpenMapTiles.
              </details>
              <button className="sc__btn sc__btn--resume" data-pad-default onClick={() => setPaused(false)}>Resume</button>
              <a href="/" className="sc__btn sc__btn--resume sc__btn--quiet sc__leave">Leave the game</a>
            </div>
          )}
        </>
      )}
      <div className="sc__touch">
        <div className="sc__stickzone" onPointerDown={onStickDown} onPointerMove={onStickMove} onPointerUp={onStickUp} onPointerCancel={onStickUp}>
          {stick && (
            <div className="sc__stick" style={{ left: stick.x - 50, top: stick.y - 50 }}>
              <div className="sc__nub" style={{ transform: `translate(${stick.dx}px, ${stick.dy}px)` }} />
            </div>
          )}
        </div>
        <button className="sc__btn sc__btn--pause" aria-label="Pause" onPointerDown={(e) => { e.preventDefault(); edge.current.pause = true; }}>II</button>
        <div className="sc__buttons">
          <button className="sc__btn sc__btn--enter" onPointerDown={(e) => { e.preventDefault(); edge.current.enter = true; }}>USE</button>
          <button className="sc__btn sc__btn--map" onPointerDown={(e) => { e.preventDefault(); edge.current.map = true; }}>MAP</button>
          {hud && !hud.seats[0].inCar && <button className="sc__btn sc__btn--fire" {...hold('fire')}>FIRE</button>}
          {hud?.seats[0].inCar && <button className="sc__btn sc__btn--brake" {...hold('brake')}>BRAKE</button>}
          {hud?.seats[0].inCar && <button className="sc__btn sc__btn--gas" {...hold('gas')}>GAS</button>}
          {hud?.seats[0].inCar && <button className="sc__btn sc__btn--horn" {...hold('horn')}>HORN</button>}
        </div>
      </div>
    </div>
  );
}

