/**
 * Sunset City sound, all synthesised with Web Audio (no sample files to download or license; the music is in music.ts):
 * engine by speed/gear, tyre squeal when sliding, gunshots muffled by distance, crashes, explosions, sirens, footsteps,
 * city hum, day birds / night crickets, rain, and spoken mission lines via speechSynthesis.
 */
import { nightness } from './parts3d';
import { Music } from './music';
import { playerPlane } from './planes';
import { HYPER, playerCar, type City } from './sim';
import { garagesOf } from './garages';
import { shopOf } from './shops';

export class CityAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private eng!: { o1: OscillatorNode; o2: OscillatorNode; f: BiquadFilterNode; g: GainNode };
  private hum!: GainNode;
  private rain!: GainNode;
  private siren!: { o: OscillatorNode; g: GainNode; p: StereoPannerNode };
  private horn!: GainNode;
  private squeal!: { f: BiquadFilterNode; g: GainNode };
  private lastShotT = -1;
  private lastCrash: object | null = null;
  private lastBlast = -1;
  private lastStep = 0;
  private lastLine = '';
  private birdT = 0;
  private rollT = 0;
  private doorsWere = new Map<number, number>();
  private beat = -1;
  private bellT = 0;
  private lastTook = new Map<number, number>();
  private lastVault = new Map<number, number>();
  volume = 0.8;
  muted = false;
  readonly music = new Music();

  /** Must be called from a user gesture (browsers block audio until then). */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // engine: saw + square through a lowpass that opens with revs
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 600; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); o1.start(); o2.start();
    this.eng = { o1, o2, f, g };
    this.hum = this.loopNoise('lowpass', 320, 0.0);
    this.rain = this.loopNoise('highpass', 1400, 0.0);
    const so = ctx.createOscillator(), sg = ctx.createGain(), sp = ctx.createStereoPanner();
    so.type = 'triangle'; sg.gain.value = 0; so.connect(sg); sg.connect(sp); sp.connect(this.master); so.start();
    this.siren = { o: so, g: sg, p: sp };
    const h1 = ctx.createOscillator(), h2 = ctx.createOscillator(), hg = ctx.createGain();
    h1.type = h2.type = 'square'; h1.frequency.value = 392; h2.frequency.value = 494; hg.gain.value = 0;
    h1.connect(hg); h2.connect(hg); hg.connect(this.master); h1.start(); h2.start();
    this.horn = hg;
    // tyre squeal: noise through a narrow band, loud only while the tyres slide
    { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 1250; f.Q.value = 9; g.gain.value = 0;
      s.connect(f); f.connect(g); g.connect(this.master); s.start();
      this.squeal = { f, g }; }
  }

  setVolume(v: number, muted = this.muted) {
    this.volume = v; this.muted = muted;
    if (this.ctx) this.master.gain.value = muted ? 0 : v;
    if (muted) speechSynthesis?.cancel();
  }

  /** The game is over: silence. */
  stop() { this.setVolume(0, true); this.music.stop(); void this.ctx?.close(); }

  private loopNoise(type: BiquadFilterType, freq: number, gain: number) {
    const ctx = this.ctx!, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.value = freq; g.gain.value = gain;
    s.connect(f); f.connect(g); g.connect(this.master); s.start();
    return g;
  }

  /** One-shot filtered noise burst (+ optional low thump), panned and attenuated by distance. */
  private burst(dist: number, pan: number, vol: number, dur: number, freq: number, thump = 0) {
    const ctx = this.ctx!, t = ctx.currentTime;
    const att = vol / (1 + dist / 250);
    if (att < 0.004) return;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = 'lowpass'; f.frequency.value = freq / (1 + dist / 600); // far away = muffled
    g.gain.setValueAtTime(att, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    p.pan.value = Math.max(-1, Math.min(1, pan));
    s.connect(f); f.connect(g); g.connect(p); p.connect(this.master);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
    if (thump) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.frequency.setValueAtTime(thump, t); o.frequency.exponentialRampToValueAtTime(thump * 0.4, t + dur);
      og.gain.setValueAtTime(att * 1.4, t); og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(og); og.connect(p); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  private chirp(f0: number, f1: number, dur: number, vol: number, pan: number) {
    const ctx = this.ctx!, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner();
    o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    p.pan.value = pan; o.connect(g); g.connect(p); p.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }

  /** One note of the club's music (or its thump through the wall): a tone that falls, a tone that holds, a hiss. */
  private note(kind: 'kick' | 'bass' | 'hat' | 'stab', vol: number, f = 60, muffled = false) {
    const ctx = this.ctx!, t = ctx.currentTime, g = ctx.createGain(), lp = ctx.createBiquadFilter(), len = kind === 'kick' ? 0.26 : kind === 'bass' ? 0.2 : kind === 'stab' ? 0.3 : 0.05;
    lp.type = kind === 'hat' ? 'highpass' : 'lowpass'; lp.frequency.value = muffled ? 130 : kind === 'hat' ? 7000 : kind === 'bass' ? 520 : kind === 'stab' ? 1900 : 1200;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len); lp.connect(g); g.connect(this.master);
    if (kind === 'hat') { const n = ctx.createBufferSource(); n.buffer = this.noise; n.connect(lp); n.start(t, Math.random()); n.stop(t + len); return; }
    for (const k of kind === 'stab' ? [1, 1.189, 1.498] : [1]) { const o = ctx.createOscillator(); o.type = kind === 'kick' ? 'sine' : 'sawtooth'; o.frequency.setValueAtTime(kind === 'kick' ? 150 : f * k, t); if (kind === 'kick') o.frequency.exponentialRampToValueAtTime(44, t + 0.09); o.connect(lp); o.start(t); o.stop(t + len + 0.02); }
  }
  /** The places' own sounds (places.ts): the club's beat, in time with its lights; an alarm; glass breaking; the vault. */
  private places(c: City, camX: number, camZ: number, dt: number) {
    const here = shopOf(c, c.player.shop);
    const club = here?.kind === 'club' ? here : c.player.shop === undefined ? c.shops.find((s) => s.kind === 'club' && Math.hypot(s.x - camX, s.y - camZ) < 420) : undefined;
    const half = Math.floor((performance.now() / 1000) * 4.14); // (half-beats: place3d.ts's floor changes every other one)
    if (half !== this.beat) {
      this.beat = half;
      if (club) {
        const out = club !== here, v = out ? 0.35 / (1 + Math.hypot(club.x - camX, club.y - camZ) / 90) : 0.5, on = half % 2 === 0, bar = Math.floor(half / 16) % 4, root = [55, 55, 43.65, 49][bar];
        if (on) this.note('kick', v, 60, out); else if (!out) this.note('hat', 0.09);
        this.note('bass', v * (on ? 0.2 : 0.42), root * (half % 8 === 7 ? 1.498 : 1), out);
        if (!out && [3, 6, 11, 14].includes(half % 16)) this.note('stab', 0.07, root * 4);
      }
    }
    // an alarm: for as long as a robbery's on, or glass has just been broken
    this.bellT -= dt;
    for (const s of c.shops) {
      const d = Math.hypot(s.x - camX, s.y - camZ); if (d > 900) continue;
      const took = s.smashT ?? -1, was = this.lastTook.get(s.id) ?? took; this.lastTook.set(s.id, took);
      if (took > was && s.took && Object.keys(s.took).some((k) => k.startsWith('case') && c.t - s.took![k] < 0.5)) { this.burst(8, 0, 0.5, 0.3, 9000); for (let i = 0; i < 9; i++) setTimeout(() => this.ctx && this.chirp(2600 + Math.random() * 4200, 2200 + Math.random() * 3000, 0.07 + Math.random() * 0.12, 0.05, Math.random() - 0.5), i * 26 + Math.random() * 30); }
      if (s.vaultT !== undefined && s.vaultT !== this.lastVault.get(s.id)) { this.lastVault.set(s.id, s.vaultT); if (c.t - s.vaultT < 1) this.burst(10, 0, 0.6, 1.8, 420, 38); }
      if (this.bellT <= 0 && s.kind !== 'home' && (c.heist?.shop === s.id || c.t - took < 25) && c.stars > 0) { this.bellT = 0.24; const v = 0.17 / (1 + (s === here ? 0 : d) / 160); this.chirp(1320, 1300, 0.11, v, 0); setTimeout(() => this.ctx && this.chirp(990, 980, 0.11, v, 0), 120); }
    }
  }

  update(c: City, camX: number, camZ: number, camYaw: number, dt: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const plane = playerPlane(c);
    const here = shopOf(c, c.player.shop);
    this.music.update(!!playerCar(c) || !!plane, this.muted || here?.kind === 'club' ? 0 : this.volume, dt); // (the club plays its own)
    const t = ctx.currentTime;
    const rel = (x: number, y: number) => {
      const dx = x - camX, dy = y - camZ, d = Math.hypot(dx, dy);
      return { d, pan: d < 1 ? 0 : Math.sin(Math.atan2(dy, dx) - camYaw) * 0.9 };
    };
    // engine
    const pc = playerCar(c);
    if (pc) {
      const hot = HYPER.has(pc.kind), w = hot ? 150 : 130; // a hypercar: longer gears, revving twice as high
      const sp = Math.hypot(pc.vx, pc.vy), gear = Math.min(5, Math.floor(sp / w)), r = (sp - gear * w) / w;
      const f = (42 + 95 * r + gear * 9 + Math.abs(pc.throttle) * 8) * (hot ? 1.7 : 1);
      this.eng.o1.frequency.setTargetAtTime(f, t, 0.05); this.eng.o2.frequency.setTargetAtTime(f / 2, t, 0.05);
      this.eng.f.frequency.setTargetAtTime(350 + (hot ? 1700 : 900) * Math.max(0, pc.throttle) + sp, t, 0.08);
      this.eng.g.gain.setTargetAtTime(pc.health > 0 ? 0.05 + 0.05 * Math.abs(pc.throttle) : 0, t, 0.1);
      this.horn.gain.setTargetAtTime(pc.horn > 0 ? 0.05 : 0, t, 0.02);
      const slide = sp < 40 ? 0 : Math.max(0, Math.min(1, (pc.slip - 45) / 110)) + (pc.braking && sp > 160 && pc.throttle < -0.5 ? 0.25 : 0);
      this.squeal.g.gain.setTargetAtTime(Math.min(1, slide) * 0.6, t, 0.06); // the narrow band passes little of the noise: ~half the engine
      this.squeal.f.frequency.setTargetAtTime(1050 + Math.min(500, pc.slip * 2) + Math.sin(t * 23) * 60, t, 0.05);
    } else if (plane) {
      const f = 48 + 46 * plane.thr + plane.v * 0.02;
      this.eng.o1.frequency.setTargetAtTime(f, t, 0.12); this.eng.o2.frequency.setTargetAtTime(f * 1.504, t, 0.12);
      this.eng.f.frequency.setTargetAtTime(420 + 700 * plane.thr, t, 0.12);
      this.eng.g.gain.setTargetAtTime(0.05 + 0.07 * plane.thr, t, 0.15);
      this.horn.gain.setTargetAtTime(0, t, 0.05); this.squeal.g.gain.setTargetAtTime(0, t, 0.05);
    } else { this.eng.g.gain.setTargetAtTime(0, t, 0.15); this.horn.gain.setTargetAtTime(0, t, 0.05); this.squeal.g.gain.setTargetAtTime(0, t, 0.05); }
    // city hum grows with nearby traffic; rain hiss
    let near = 0;
    for (const k of c.cars) if (Math.abs(k.x - camX) < 600 && Math.abs(k.y - camZ) < 600 && Math.hypot(k.vx, k.vy) > 30) near++;
    this.hum.gain.setTargetAtTime(0.015 + Math.min(0.06, near * 0.006), t, 0.5);
    this.rain.gain.setTargetAtTime(0.09 * c.rain, t, 0.5);
    // gunshots (new entries since last frame)
    for (const s of c.shots) {
      if (s.t <= this.lastShotT || s.quiet) continue;
      const { d, pan } = rel(s.x1, s.y1);
      // each gun its own crack: a shotgun's deep boom, a submachine gun's short snap
      const [g, len, f, q] = s.gun === 'shotgun' ? [0.85, 0.5, 2600, 65] : s.gun === 'smg' ? [0.42, 0.16, 6000, 105] : s.gun === 'rifle' ? [0.62, 0.3, 4200, 80] : [0.55, 0.28, 5000, 90];
      this.burst(d, pan, g, len, f, q);
    }
    if (c.shots.length) this.lastShotT = Math.max(this.lastShotT, ...c.shots.map((s) => s.t));
    // crashes
    for (let i = c.crashes.length - 1, n = 0; i >= 0 && c.crashes[i] !== this.lastCrash && n < 4; i--, n++) {
      const k = c.crashes[i], { d, pan } = rel(k.x, k.y);
      this.burst(d, pan, 0.25 + 0.4 * k.power, 0.35, 1800, 70);
    }
    this.lastCrash = c.crashes[c.crashes.length - 1] ?? null;
    // explosions
    for (const b of c.blasts) {
      if (b.t <= this.lastBlast) continue;
      this.lastBlast = b.t;
      const { d, pan } = rel(b.x, b.y);
      this.burst(d, pan, 1.1, 1.6, 900, 45);
    }
    // garage doors: the motor and the rollers while one moves, a knock at either end
    this.rollT -= dt;
    const roll = this.rollT <= 0;
    if (roll) this.rollT = 0.085;
    for (const g of garagesOf(c.world)) {
      if (Math.abs(g.spec.a[0] - camX) > 700 || Math.abs(g.spec.a[1] - camZ) > 700) continue;
      g.doors.forEach((d, i) => {
        const key = g.id * 4 + i, was = this.doorsWere.get(key) ?? d.open;
        this.doorsWere.set(key, d.open);
        if (d.open === was) return;
        const m = g.at(0, g.mid(i)), { d: far, pan } = rel(m.x, m.y);
        if (d.open === 0 || d.open === 1) this.burst(far, pan, 0.3, 0.25, 700, 60);
        else if (roll) this.burst(far, pan, 0.11 + Math.random() * 0.05, 0.1, 1500, 98);
      });
    }
    this.places(c, camX, camZ, dt);
    // nearest siren while wanted: two-tone wail
    let sd = Infinity, sx = 0, sy = 0;
    if (c.stars > 0) for (const k of c.cars) if (k.driver === 'police') { const dd = Math.hypot(k.x - camX, k.y - camZ); if (dd < sd) { sd = dd; sx = k.x; sy = k.y; } }
    if (sd < 2500) {
      const { pan } = rel(sx, sy);
      this.siren.o.frequency.setTargetAtTime(Math.floor(t * 1.6) % 2 ? 960 : 700, t, 0.08);
      this.siren.g.gain.setTargetAtTime(0.06 / (1 + sd / 300), t, 0.1);
      this.siren.p.pan.setTargetAtTime(pan, t, 0.1);
    } else this.siren.g.gain.setTargetAtTime(0, t, 0.3);
    // footsteps
    const pl = c.player;
    if (!pc && pl.moving && pl.z <= 0) {
      const step = Math.floor(pl.anim * 2);
      if (step !== this.lastStep) { this.lastStep = step; this.burst(20, 0, 0.12, 0.06, 1400); }
    }
    // birds by day, crickets at night (fewer in the rain)
    const night = nightness(c.clock);
    this.birdT -= dt;
    if (this.birdT <= 0) {
      this.birdT = 0.4 + Math.random() * 2.5;
      const quiet = 1 - c.rain;
      if (night < 0.5 && Math.random() < quiet) { const f = 2400 + Math.random() * 2200; this.chirp(f, f * (0.7 + Math.random() * 0.6), 0.09 + Math.random() * 0.1, 0.02, Math.random() * 1.6 - 0.8); }
      else if (night >= 0.5 && Math.random() < quiet) for (let i = 0; i < 3; i++) setTimeout(() => this.chirp(4600, 4500, 0.04, 0.012, 0), i * 70);
    }
    // spoken mission lines
    const line = c.mission?.line;
    const key = line ? `${line.who}:${line.text}` : '';
    if (key && key !== this.lastLine && !this.muted && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(line!.text);
      let h = 0; for (const ch of line!.who) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      u.pitch = 0.8 + (h % 5) * 0.12; u.rate = 1.02; u.volume = Math.min(1, this.volume + 0.1);
      const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
      if (voices.length) u.voice = voices[h % voices.length];
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    }
    this.lastLine = key;
  }
}
