import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { airportsNear } from './planes';
import { sightsNear } from './sights';
import { toLL } from './place';
import type { World } from './rocklin';
import { BTN, PadReader, glyphs, padFocus, padFocused, padKind, padMove, padPress, type PadKind } from './pad';

export interface Mark { lat: number; lon: number; color: string; label: string }
const US: [string, number, number][] = [
  ['Rocklin', 38.802, -121.2565], ['San Francisco', 37.7936, -122.3965], ['Los Angeles', 34.0485, -118.2555], ['Las Vegas', 36.1126, -115.1728],
  ['Seattle', 47.6085, -122.3375], ['Denver', 39.7475, -104.994], ['Chicago', 41.8835, -87.6275], ['New Orleans', 29.9565, -90.066],
  ['Miami', 25.782, -80.1315], ['Washington', 38.8936, -77.0215], ['New York', 40.7565, -73.9865], ['Boston', 42.3555, -71.062], ['Honolulu', 21.2785, -157.829],
];
const WORLD: [string, number, number][] = [
  ['London', 51.5007, -0.1268], ['Paris', 48.8738, 2.295], ['Rome', 41.8925, 12.4853], ['Barcelona', 41.4036, 2.1744], ['Berlin', 52.5163, 13.3777], ['Istanbul', 41.0082, 28.9784],
  ['Cairo', 30.0444, 31.2357], ['Cape Town', -33.9249, 18.4241], ['Dubai', 25.1972, 55.2744], ['Mumbai', 18.9388, 72.8354], ['Delhi', 28.6315, 77.2167], ['Singapore', 1.2868, 103.8545],
  ['Tokyo', 35.6595, 139.7005], ['Sydney', -33.8688, 151.2093], ['Rio', -22.9711, -43.1822], ['Mexico City', 19.4326, -99.1332], ['Toronto', 43.6532, -79.3832],
];

/** Without internet: the streets and water this piece of the map already knows. */
function ownMap(w: World): maplibregl.StyleSpecification {
  const ll = (q: ArrayLike<number>, step: number) => { const o: number[][] = []; for (let i = 0; i < q.length; i += step) { const p = toLL(w.frame, q[i], q[i + 1]); o.push([p.lon, p.lat]); } return o; };
  const src = (features: GeoJSON.Feature[]) => ({ type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features } });
  return {
    version: 8,
    sources: {
      water: src(w.water.map((r) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ll(r, 2)] } }))),
      streets: src(w.edges.map((e) => ({ type: 'Feature', properties: { big: e.cls <= 3 ? 1 : 0 }, geometry: { type: 'LineString', coordinates: ll(e.pts, 3) } }))),
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#eef0e6' } },
      { id: 'water', type: 'fill', source: 'water', paint: { 'fill-color': '#9cc3e8' } },
      { id: 'edge', type: 'line', source: 'streets', paint: { 'line-color': '#b9b6a8', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 11, ['case', ['==', ['get', 'big'], 1], 2.2, 0.8], 17, ['case', ['==', ['get', 'big'], 1], 26, 14]] } },
      { id: 'streets', type: 'line', source: 'streets', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'big'], 1], '#ffd58a', '#ffffff'], 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 11, ['case', ['==', ['get', 'big'], 1], 1.5, 0.5], 17, ['case', ['==', ['get', 'big'], 1], 22, 11]] } },
    ],
  };
}

/** The whole world: click anywhere to go there. `world`: draw this instead when there is no internet. */
export default function WorldMap({ at, heading, marks, world, pad, onGo, onClose }: { world: World | null; at: { lat: number; lon: number }; heading: number; marks: Mark[]; pad: PadKind | null; onGo: (lat: number, lon: number, fly?: boolean) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<maplibregl.Map | null>(null), root = useRef<HTMLDivElement>(null);
  const [padOn, setPadOn] = useState<PadKind | null>(pad);
  const close = useRef(onClose); close.current = onClose;
  const [failed, setFailed] = useState(false);
  const [abroad, setAbroad] = useState(at.lon > -50 || at.lon < -170 || at.lat < 18); // which cities the buttons offer
  const go = useRef(onGo); go.current = onGo;
  const own = useRef(world && !navigator.onLine ? world : null).current;
  const first = useRef({ at, heading, marks });
  useEffect(() => {
    const { at: me, heading: way, marks: spots } = first.current;
    const m = new maplibregl.Map({
      container: box.current!, style: own ? ownMap(own) : 'https://tiles.openfreemap.org/styles/liberty', center: [me.lon, me.lat], zoom: 12,
      minZoom: 1, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: false, ...(own && { customAttribution: '© OpenStreetMap contributors' }) },
    });
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.getCanvas().style.cursor = 'crosshair';
    m.on('click', (e) => { const p = e.lngLat.wrap(); go.current(p.lat, p.lng); }); // (the map goes round and round)
    m.on('error', (e) => { console.warn('map:', e.error?.message); if (!m.isStyleLoaded()) setFailed(true); });
    m.on('load', () => setFailed(false));
    const pin = document.createElement('div');
    pin.className = 'sc__me';
    new maplibregl.Marker({ element: pin, rotation: (way * 180) / Math.PI + 90 }).setLngLat([me.lon, me.lat]).addTo(m);
    for (const s of spots) {
      const dot = document.createElement('div');
      dot.className = 'sc__mark'; dot.style.background = s.color; dot.title = s.label;
      new maplibregl.Marker({ element: dot }).setLngLat([s.lon, s.lat]).addTo(m);
    }
    // famous places and airports wherever you look
    let shown: maplibregl.Marker[] = [], taken: [number, number, number][] = [];
    const place = (lat: number, lon: number, name: string, fly: boolean) => {
      const p = m.project([lon, lat]), w = 34 + name.length * 7.2; // no tag over another: the more famous one stays
      if (taken.some(([x, y, v]) => Math.abs(x - p.x) < (w + v) / 2 && Math.abs(y - p.y) < 30)) return;
      taken.push([p.x, p.y, w]);
      const el = document.createElement('button');
      el.className = `sc__sight${fly ? ' sc__sight--fly' : ''}`; el.textContent = `${fly ? '✈' : '★'} ${name}`;
      el.title = fly ? `Fly from ${name}` : `Go to ${name}`;
      el.addEventListener('click', (e) => { e.stopPropagation(); go.current(lat, lon, fly); });
      shown.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(m));
    };
    let turn = 0;
    const look = async () => {
      const z = m.getZoom(), c = m.getCenter().wrap(), my = ++turn;
      const list = z < 8.5 ? [] : await sightsNear(c.lat, c.lng, 60);
      if (my !== turn) return;
      for (const q of shown) q.remove();
      shown = []; taken = [];
      if (z < 8.5) return;
      for (const s of list.slice(0, 8)) place(s.lat, s.lon, s.name, false); // then the airports, so that planes are never hidden by lesser places
      for (const a of airportsNear(c.lat, c.lng, z < 10.5 ? 60 : 30)) place(a.lat, a.lon, a.name, true);
      for (const s of list.slice(8)) place(s.lat, s.lon, s.name, false);
    };
    let lookT = 0; // a controller moves the map every frame: look once it rests
    m.on('moveend', () => { clearTimeout(lookT); lookT = window.setTimeout(() => void look(), 120); }); void look();

    // Controller: left stick moves the map, R2 / L2 (or the right stick) zoom, ✕ goes to the middle (or to the ★ / ✈ under
    // it), the D-pad picks a button at the top, ○ closes.
    const rd = new PadReader();
    let raf = 0, last = performance.now();
    const dz = (v = 0) => (Math.abs(v) < 0.15 ? 0 : v);
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      const d = rd.read(t), p = rd.pad, el = root.current;
      if (!p || !el) return;
      if (rd.active()) setPadOn((k) => k ?? padKind(p));
      const b = rd.now;
      if (d && (b[BTN.up] || b[BTN.down] || b[BTN.left] || b[BTN.right])) padMove(el, d);
      const ax = dz(p.axes[0]), ay = dz(p.axes[1]);
      if (ax || ay) { padFocus(null, el); m.panBy([ax * Math.abs(ax) * 1100 * dt, ay * Math.abs(ay) * 1100 * dt], { duration: 0 }); }
      const zoom = (p.buttons[BTN.r2]?.value ?? 0) - (p.buttons[BTN.l2]?.value ?? 0) - dz(p.axes[3]);
      if (Math.abs(zoom) > 0.05) m.setZoom(m.getZoom() + zoom * dt * 2.2);
      if (rd.hit(BTN.cross)) {
        if (padFocused(el)) padPress(el);
        else {
          const mid = m.project(m.getCenter());
          let best: maplibregl.Marker | null = null, bd = 40;
          for (const q of shown) { const s = m.project(q.getLngLat()), e = Math.hypot(s.x - mid.x, s.y - mid.y); if (e < bd) { bd = e; best = q; } }
          if (best) best.getElement().click();
          else { const c = m.getCenter().wrap(); go.current(c.lat, c.lng); }
        }
      }
      if (rd.hit(BTN.circle)) close.current();
    };
    raf = requestAnimationFrame(tick);
    return () => { turn++; cancelAnimationFrame(raf); clearTimeout(lookT); m.remove(); };
  }, [own]);
  return (
    <div className="sc__map" ref={root}>
      <div ref={box} className="sc__map-box" />
      {padOn && <div className="sc__map-cross" />}
      <div className="sc__map-top">
        <b>{padOn
          ? `Left stick: move · ${glyphs(padOn).gas} / ${glyphs(padOn).brake}: zoom · ${glyphs(padOn).ok}: go to the middle (or the ★ place / ✈ plane under it) · D-pad: buttons · ${glyphs(padOn).back}: close`
          : own ? 'Click anywhere to go there · ★ places · ✈ planes · the rest of the world needs internet' : 'Click anywhere in the world to go there · ★ famous places · ✈ planes to fly'}</b>
        <div className="sc__map-cities">
          {!own && <button onClick={() => setAbroad((v) => !v)} aria-pressed={abroad}>{abroad ? '🇺🇸 US cities' : '🌍 World cities'}</button>}
          {!own && (abroad ? WORLD : US).map(([n, lat, lon]) => <button key={n} onClick={() => onGo(lat, lon)}>{n}</button>)}
          {!own && <button onClick={() => map.current?.flyTo({ center: abroad ? [20, 22] : [-96, 38.5], zoom: abroad ? 1.6 : 3.6 })}>{abroad ? 'Show the whole world' : 'Show the whole US'}</button>}
          <button className="sc__map-close" onClick={onClose}>Close map</button>
        </div>
        {failed && <p>The map picture did not load. The city buttons still work.</p>}
      </div>
    </div>
  );
}
