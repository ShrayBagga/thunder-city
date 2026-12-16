/**
 * Music (scripts/music/compose.py): soft instrumentals on foot, pop on the car radio, a little louder. The songs stream, so
 * they take no memory to speak of; each side keeps its place and fades in and out as you get in and out.
 */
import { CITY } from './assets';

const SIDES = { foot: { songs: ['walk1', 'walk2'], level: 0.133 }, car: { songs: ['drive1', 'drive2'], level: 0.5 } };
type Side = keyof typeof SIDES;

export class Music {
  private players = new Map<Side, { el: HTMLAudioElement; i: number; v: number }>();
  volume = 0.7;
  private hidden = () => { if (document.hidden) for (const p of this.players.values()) p.el.pause(); };

  constructor() { document.addEventListener('visibilitychange', this.hidden); }

  private player(side: Side) {
    let p = this.players.get(side);
    if (!p) {
      const el = new Audio(), songs = SIDES[side].songs, made = { el, i: Math.floor(Math.random() * songs.length), v: 0 };
      const next = () => { made.i = (made.i + 1) % songs.length; el.src = `${CITY}music/${songs[made.i]}.mp3`; };
      next();
      el.addEventListener('ended', () => { next(); void el.play().catch(() => {}); });
      this.players.set(side, (p = made));
    }
    return p;
  }

  /** Every frame, once a click or key has allowed sound. */
  update(driving: boolean, master: number, dt: number) {
    for (const side of ['foot', 'car'] as const) {
      const on = (side === 'car') === driving && master * this.volume > 0;
      if (!on && !this.players.has(side)) continue;
      const p = this.player(side);
      p.v += Math.max(-dt / 0.8, Math.min(dt / 1.6, (on ? 1 : 0) - p.v));
      p.el.volume = Math.max(0, Math.min(1, p.v * p.v * SIDES[side].level * this.volume * master));
      if (on && p.el.paused) void p.el.play().catch(() => {});
      else if (!on && p.v <= 0.01 && !p.el.paused) p.el.pause();
    }
  }

  stop() {
    document.removeEventListener('visibilitychange', this.hidden);
    for (const p of this.players.values()) { p.el.pause(); p.el.removeAttribute('src'); }
    this.players.clear();
  }
}
