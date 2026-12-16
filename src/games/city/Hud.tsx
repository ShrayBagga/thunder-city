/**
 * Everything written on the screen while you play, one per player (split-screen: each in their own part). It shows what
 * matters right now and nothing else: your health when you're hurt, your money when it changes, the gun in your hand.
 * Sizes are in steps of --u (minimap.ts), the same on any screen. The map is drawn by minimap.ts.
 */
import type { CSSProperties, Ref } from 'react';
import { ITEM, type Bag, type Item } from './body';
import { Art } from './hudArt';
import { ICON, type Icon } from './hudIcons';
import { mapBox, hudUnit } from './minimap';
import { RING, cardsOf, type Tab } from './wheel';
import { GUN, type Gun } from './weapons';
import './Hud.css';

/** One player's own HUD. */
export interface SeatHud {
  health: number; armor: number;
  /** 0 … 1 (body.ts); the world slowed down for them. */
  breath: number; focus: number; slow: boolean;
  /** Rounds in all in the gun in hand (−1: fists), in its magazine (−1: changing it), and for every gun. */
  ammo: number; mag: number; gun: Gun; guns: Record<Gun, number>; mags: Record<Gun, number>;
  bag: Bag;
  aiming: boolean;
  /** Aiming, with the crosshair on a person. */
  onTarget: boolean;
  hurt: boolean; inCar: boolean;
  /** In a plane: metres above the ground, and km/h. */
  up: number | null; speed: number;
  status: 'play' | 'wasted' | 'busted';
  /** What the buttons do here (`BUTTON — what · BUTTON — what`), and whether the first is written beside the thing itself. */
  hint: string | null; beside: boolean;
  /** What the police know: clothes, face, car, gun (body.ts). */
  known: [number, number, number, number];
  /** What's worth showing now. */
  show: { health: boolean; breath: boolean; focus: boolean; gun: boolean; money: boolean };
  /** Being arrested (arrest.ts): how far the cuffs are on, how near to breaking free; and what to say about the police. */
  arrest: { phase: string; cuff: number; fight: number } | null; warn: string | null;
  /** Too far from player 1: they're about to be brought back. */
  far: boolean;
  /** Their weapon wheel: which page, which card. */
  wheel: { tab: Tab; sel: number } | null;
  /** What to call the wheel's buttons. */
  keys: { tab: string; pills: string; stim: string };
}
/** What all of them share. */
export interface SharedHud {
  money: number; stash: number; bagged: number;
  stars: number; searching: boolean;
  objective: string | null; line: { who: string; text: string } | null;
  job: { label: string; time: number; step: string } | null;
}

const Sign = ({ icon, className }: { icon: Icon; className?: string }) => <svg className={className} viewBox="0 0 24 24" aria-hidden><path d={ICON[icon]} fillRule="evenodd" fill="currentColor" /></svg>;

const SHAPES: Record<string, React.ReactNode> = {
  '△': <path d="M12 5.200 19 17.600H5z" />, '□': <path d="M6.200 6.200h11.600v11.600H6.200z" />, '○': <circle cx="12" cy="12" r="6.400" />, '✕': <path d="M6.500 6.500l11 11M17.500 6.500l-11 11" />,
};
/** A button: a controller's as a white disc, a key as a white cap. */
export function Button({ of }: { of: string }) {
  if (SHAPES[of]) return <i className="hud-btn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinejoin="round" strokeLinecap="round">{SHAPES[of]}</svg></i>;
  const pad = /^D-pad (.)/.exec(of);
  if (pad) return <i className="hud-btn"><svg viewBox="0 0 24 24" aria-label={of}><path fill="currentColor" opacity=".35" d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" /><path fill="currentColor" d={({ '→': 'M15 9h6v6h-6l-3-3z', '←': 'M9 9H3v6h6l3-3z', '↑': 'M9 9V3h6v6l-3 3z', '↓': 'M9 15v6h6v-6l-3-3z' } as Record<string, string>)[pad[1]]} /></svg></i>;
  return <i className={`hud-btn${of.length > 2 ? ' is-long' : ''}`}>{of}</i>;
}
/** `BUTTON — what · what's going on` in pieces. */
export const promptsOf = (hint: string | null) => (hint ?? '').split(' · ').filter(Boolean).map((p) => { const [k, ...t] = p.split(' — '); return t.length ? { key: k, text: t.join(' — ') } : { key: null, text: k }; });
const Prompt = ({ p }: { p: { key: string | null; text: string } }) => <div className="hud-prompt"><span>{p.text}</span>{p.key && <Button of={p.key} />}</div>;

function Bar({ icon, color, v, tick, over }: { icon: Icon; color: string; v: number; tick?: number; over?: number }) {
  return (
    <div className="hud-bar" style={{ ['--c' as string]: color }}>
      <Sign icon={icon} />
      <b><u style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%` }} />{tick !== undefined && <s style={{ left: `${tick * 100}%` }} />}{!!over && <em style={{ width: `${over * 100}%` }} />}</b>
    </div>
  );
}
const Cash = ({ n, icon, color }: { n: number; icon: Icon; color: string }) => <div className="hud-cash"><span>${Math.round(n).toLocaleString('en-US')}</span><i style={{ ['--c' as string]: color }}><Sign icon={icon} /></i></div>;
const Rounds = ({ mag, all }: { mag: number; all: number }) => <>{mag < 0 ? '–' : mag}<small>{Math.max(0, all - Math.max(0, mag))}</small></>;

/** Hold L1 / Tab: the world goes out of focus, what you carry is round a ring; let go to take what's lit. */
function Wheel({ h, s }: { h: SeatHud; s: SharedHud }) {
  const { tab, sel } = h.wheel!, cards = cardsOf(tab), at = cards[sel], gun = !tab && at ? GUN[at as Gun] : null, item = tab && at ? ITEM[at as Item] : null;
  const rows: [string, string][] = gun && gun.id !== 'fists'
    ? [['Mag size', `${gun.mag}`], ['Held ammo', `${h.guns[gun.id]}`], ['Fire style', gun.auto ? 'Full-auto' : gun.id === 'shotgun' ? 'Pump action' : 'Semi-auto'], ['Range', `${Math.round(gun.range * 0.3281 / 5) * 5} ft`], ['Caliber', gun.calibre]]
    : gun ? [['Fire style', 'One, two'], ['Range', `${Math.round(gun.range * 0.3281 / 5) * 5} ft`]]
      : item ? [['Carrying', `${h.bag[item.id]} of ${item.max}`], ['Does', item.does]] : [];
  const quick = (id: 'pills' | 'stim', c: string) => (
    <div className={`hud-quick${h.bag[id] ? '' : ' is-none'}`}><div><Art of={id} /></div><p>{h.bag[id]}<Sign icon="heart" className={c} /></p><Button of={h.keys[id]} /></div>
  );
  return (
    <div className="hud-wheel">
      <div className="hud-tabs"><Button of={h.keys.tab} /><div><span className={tab ? '' : 'is-on'}>Weapons</span><span className={tab ? 'is-on' : ''}>Items</span></div></div>
      <div className="hud-ring">
        <svg viewBox="-300 -280 600 560" aria-hidden><ellipse rx="295" ry="276" fill="none" stroke="#14141a" strokeOpacity="0.4" strokeWidth="1.500" /></svg>
        {RING.map(([x, y], k) => {
          const id = cards[k], n = !id ? 0 : tab ? h.bag[id as Item] : id === 'fists' ? 1 : h.guns[id as Gun], held = !tab && id === h.gun;
          return (
            <div key={k} className={`hud-card${id ? '' : ' is-blank'}${id && !n ? ' is-none' : ''}${k === sel ? ' is-sel' : ''}${held ? ' is-held' : ''}${id === 'fists' ? ' is-fist' : ''}`} style={{ left: `calc(var(--w) * ${x})`, top: `calc(var(--w) * ${y})` }}>
              {id && <div><Art of={id} className={`is-${id}`} /></div>}
              {id && id !== 'fists' && <p>{tab ? n : <Rounds mag={h.mags[id as Gun]} all={n} />}</p>}
            </div>
          );
        })}
        <div className="hud-pick"><b>{gun?.name ?? item?.name}</b><span>{gun?.sort ?? item?.what}</span></div>
      </div>
      <div className="hud-quicks">{quick('pills', 'is-pink')}{quick('stim', 'is-gold')}</div>
      {rows.length > 0 && (
        <div className="hud-spec">
          <header><div><b>{gun?.name ?? item?.name}</b><span>{gun?.sort ?? item?.what}</span></div><Sign icon="bolt2" /></header>
          {rows.map(([a, b]) => <p key={a}><span>{a}</span><span>{b}</span></p>)}
        </div>
      )}
      <div className="hud-tr"><Cash n={s.money} icon="wallet" color="#9be58b" />{s.stash > 0 && <Cash n={s.stash} icon="house" color="#8fe3ee" />}</div>
    </div>
  );
}

/** The police have their hands on you: what to do about it, and how it's going. */
function ArrestNote({ h }: { h: SeatHud }) {
  if (!h.warn) return null;
  const on = h.arrest?.phase === 'grab' || h.arrest?.phase === 'pull' ? h.arrest : null;
  return (
    <div className="hud-warn" role="status">
      {h.warn}
      {on && <div className="hud-cuffs"><label>Handcuffs<i><b style={{ width: `${on.cuff * 100}%` }} /></i></label><label>Breaking free<i className="is-me"><b style={{ width: `${on.fight * 100}%` }} /></i></label></div>}
    </div>
  );
}

const KNOWN: [Icon, string][] = [['hanger', 'your clothes'], ['face', 'your face'], ['car', 'your car'], ['gun', 'your gun']];

/**
 * One player's screen. `w` × `h`: its size (px). `cross`, `by`: where the crosshair and the prompt beside a thing are
 * kept (moved every frame). `children`: what only a player alone has.
 */
export function PlayerHud({ p, s, w, h, tag, cross, by, split, children }: { p: SeatHud; s: SharedHud; w: number; h: number; tag?: { text: string; color: string }; cross: Ref<HTMLDivElement>; by: Ref<HTMLDivElement>; split: boolean; children?: React.ReactNode }) {
  const u = hudUnit(w, h), small = w < 900 || h < 620, box = mapBox(w, h), prompts = promptsOf(p.hint), open = p.wheel && p.status === 'play';
  const vars = { '--u': `${u}px`, '--w': `${small ? Math.min(w / 900, h / 800) : Math.min(w / 1920, h / 1072) < 0.5 ? Math.min(w / 1000, h / 900) : Math.min(w / 1500, h / 1072)}px`, '--map': `${box.h + 17 * u}px` } as CSSProperties;
  const { show } = p;
  return (
    <div className={`hud${small ? ' is-small' : ''}${open ? ' is-open' : ''}`} style={vars}>
      {p.slow && <div className="hud-slow" />}
      {p.hurt && <div className="hud-hurt" />}
      {!p.inCar && p.status === 'play' && !open && <div ref={cross} className={`hud-cross${p.aiming ? ' is-aim' : ''}${p.onTarget ? ' is-on' : ''}`}><i /><i /><i /></div>}
      {open && <div className="hud-blur" />}
      <div className="hud-tl">
        {tag && <span className="hud-tag" style={{ background: tag.color }}>{tag.text}</span>}
        {(show.health || open) && <Bar icon="heart" color="#eec3d8" v={p.health / 100} tick={0.3} over={p.armor / 100} />}
        {(show.breath || open) && <Bar icon="bolt" color="#8ee3cf" v={p.breath} tick={0.2} />}
        {(show.focus || (open && !split)) && <Bar icon="eye" color="#b9adfc" v={p.focus} />}
      </div>
      {!open && (
        <div className="hud-tr">
          {s.stars > 0 && <div className={`hud-stars${s.searching ? ' is-search' : ''}`}>{[5, 4, 3, 2, 1].map((n) => <Sign key={n} icon="star" className={n <= s.stars ? 'is-on' : ''} />)}</div>}
          {s.stars > 0 && p.known.some(Boolean) && <div className="hud-known">{KNOWN.map(([icon, what], i) => (p.known[i] ? <i key={icon} title={`The police know ${what}`} className={p.known[i] === 1 ? 'is-old' : ''}><Sign icon={icon} /></i> : null))}</div>}
          {show.gun && <div className="hud-gun">{p.ammo >= 0 && <p><Rounds mag={p.mag} all={p.ammo} /></p>}<Art of={p.gun} flip className={`is-${p.gun}`} /></div>}
          {show.money && <Cash n={s.money} icon="wallet" color="#9be58b" />}
          {s.bagged > 0 && <Cash n={s.bagged} icon="bag" color="#8fe3ee" />}
        </div>
      )}
      <div ref={by} className="hud-by" style={{ display: p.beside && !open && !p.arrest ? undefined : 'none' }}>{prompts[0] && <>{prompts[0].key && <Button of={prompts[0].key} />}<span>{prompts[0].text}</span></>}</div>
      {!open && (
        <div className="hud-br">
          {s.job && <div className="hud-job"><p><span>{s.job.label}</span></p><p><span>{s.job.step}</span></p><p className={s.job.time < 10 ? 'is-low' : ''}><span>Time</span><b>{Math.floor(s.job.time / 60)}:{String(s.job.time % 60).padStart(2, '0')}</b></p></div>}
          {p.up !== null && <div className="hud-job"><p><span>Speed</span><b>{Math.round(p.speed * 0.6214)} mph</b></p><p><span>Height</span><b>{Math.round(p.up * 3.281).toLocaleString('en-US')} ft</b></p></div>}
          {!p.arrest && !p.far && prompts.slice(p.beside ? 1 : 0).reverse().map((q) => <Prompt key={q.text} p={q} />)}
        </div>
      )}
      {open && <Wheel h={p} s={s} />}
      {p.far && <div className="hud-warn">{p.hint}</div>}
      <ArrestNote h={p} />
      {!p.warn && !p.far && !(open && small) && (s.line ? <div className="hud-say"><b>{s.line.who}:</b> {s.line.text}</div> : s.objective ? <div className="hud-say">{s.objective}</div> : null)}
      {children}
      {p.status !== 'play' && <div className={`hud-banner ${p.status}`}>{p.status === 'wasted' ? 'WASTED' : 'BUSTED'}</div>}
    </div>
  );
}
