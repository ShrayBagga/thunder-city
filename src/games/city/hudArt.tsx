/** The pictures on the weapon wheel and beside your money: guns, a fist, pills. Drawn here, of no real make. */
import type { Item } from './body';
import type { Gun } from './weapons';

/** The colours they share: put once on the page. */
export function ArtDefs() {
  const G = (id: string, ...c: string[]) => <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{c.map((k, i) => <stop key={i} offset={i / (c.length - 1)} stopColor={k} />)}</linearGradient>;
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        {G('ha-steel', '#8b90a6', '#5b5f76', '#3a3c50')}{G('ha-dark', '#5c5f74', '#393b4e', '#262736')}{G('ha-wood', '#e7a06c', '#c5713f', '#8d4a2a')}
        {G('ha-skin', '#f6c3ab', '#e79f88', '#c9776a')}{G('ha-red', '#ff8a78', '#ef4a3f', '#b52a30')}{G('ha-vest', '#6f7a5c', '#4d573f', '#343b2b')}
        {/* the world behind the wheel: out of focus, its colours pulled apart */}
        <filter id="sc-split" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation="13" edgeMode="duplicate" result="b" />
          <feOffset in="b" dx="-9" result="l" /><feColorMatrix in="l" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feOffset in="b" dx="9" result="k" /><feColorMatrix in="k" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gb" />
          <feBlend in="r" in2="gb" mode="screen" />
        </filter>
      </defs>
    </svg>
  );
}

const INK = '#15141d';
const steel = { fill: 'url(#ha-steel)' }, dark = { fill: 'url(#ha-dark)' }, wood = { fill: 'url(#ha-wood)' };
const shine = { fill: 'none', stroke: '#c6cbe0', strokeOpacity: 0.75, strokeWidth: 1.1, strokeLinecap: 'round' as const }, groove = { fill: 'none', stroke: INK, strokeOpacity: 0.65, strokeWidth: 1.1, strokeLinecap: 'round' as const };

/** Each one's shape, barrel to the right, in its own box. */
const GUN_ART: Record<Gun, { w: number; h: number; el: React.ReactNode }> = {
  pistol: { w: 84, h: 60, el: <>
    <path {...dark} d="M12 22h58l-1 6H44c-2 0-3.500 1-4 3l-1 4c-.5 2-2 3-4 3h-8l-5 17c-.6 2-2 3-4 3H6.500c-2 0-3-1.500-2.400-3.400L10 34c1-3.500.5-7-2-9z" />
    <path d="M39 29.500h9.500c1.800 0 2.800 1.500 2.300 3.200l-1 3.500c-.5 1.800-2 2.800-3.800 2.800h-9" fill="none" stroke={INK} strokeWidth="5" /><path d="M39 29.500h9.500c1.800 0 2.800 1.500 2.300 3.200l-1 3.500c-.5 1.800-2 2.800-3.800 2.800h-9" fill="none" stroke="#55586c" strokeWidth="2.400" />
    <path {...dark} d="M43 29.500c.8 3-.2 5.500-2.600 7.500l1.800.6c2.600-2 3.800-5 3.200-8.100z" />
    <path {...steel} d="M7 9.500C7 8 8 7 9.500 7H76c1.500 0 2.500 1 2.500 2.500V20c0 1.200-.8 2-2 2H8c-2 0-3-1.200-3-3z" /><path {...dark} d="M8 7l1-3h5l.8 3zM72.500 7l1-2.600h3L77 7z" />
    <path {...shine} d="M11 9.300h64M14 37 8.500 55M24 25.500h40" /><path {...groove} d="M11 12v7M14 12v7M17 12v7M20 12v7M43 9.800h14v5H43zM8 19.500h69M13 33l9 2M12 38l9 2M10.700 43l9 2M9.300 48l9 2" />
  </> },
  smg: { w: 150, h: 78, el: <>
    <path {...dark} d="M4 22h4l3-3h29v4.500H14V40c0 1.500-1 2.500-2.500 2.500H7C5 42.500 4 41 4 39z" />
    <path {...steel} d="M118 22h24c1.400 0 2.200.9 2.200 2v3c0 1.200-.8 2-2.200 2h-24z" />
    <path {...dark} d="M60 38h14l-5 26c-.4 1.900-1.600 3-3.500 3h-9c-2 0-3-1.600-2.500-3.500z" /><path {...steel} d="M85 38h14l4 32c.2 1.800-.8 3-2.600 3H91c-1.600 0-2.600-.9-2.800-2.500z" />
    <path d="M74 39v4c0 2.500 1.500 4 4 4h8" fill="none" stroke={INK} strokeWidth="5" /><path d="M74 39v4c0 2.500 1.500 4 4 4h8" fill="none" stroke="#55586c" strokeWidth="2.400" />
    <path {...steel} d="M38 17c0-1.800 1.200-3 3-3h76c1.800 0 3 1.200 3 3v19c0 2-1.200 3.200-3 3.200H41c-1.800 0-3-1.200-3-3.200z" />
    <path {...dark} d="M50 8.500h52V14H50zM106 10h5v4h-5zM100 27h21v12.200h-21z" />
    <path {...shine} d="M42 16.300h74M62 42l-4 22M89 42l3.500 28M120 23.800h22" /><path {...groove} d="M66 20h22v7H66zM41 31h56M55 11.200h44M104 30v7M108 30v7M112 30v7M116 30v7M88 50h11M89 57h11M90 64h11" />
  </> },
  shotgun: { w: 196, h: 48, el: <>
    <path {...wood} d="M4 17c0-1.600 1-2.600 2.600-2.800L50 8.500l18 1.500v13.500l-8 2-4.500 8c-.8 1.500-2.500 2-4 1.400l-3.500-1.600c-1.500-.7-2-2.200-1.400-3.700l1-2.600L9 42.500c-2 .8-3.700-.2-3.900-2.300z" />
    <path {...dark} d="M112 15.500h66v5h-66z" /><path {...steel} d="M96 8h92c1.500 0 2.300.9 2.300 2.200v3c0 1.300-.8 2.100-2.300 2.100H96z" /><path {...dark} d="M183 5h3.500v3H183zM176 15.300h5v6h-5z" />
    <path d="M72 24c0 5 2 7.500 6 7.500h3c3.500 0 5-2 5-7.500" fill="none" stroke={INK} strokeWidth="4.800" /><path d="M72 24c0 5 2 7.500 6 7.500h3c3.500 0 5-2 5-7.500" fill="none" stroke="#55586c" strokeWidth="2.300" />
    <path {...steel} d="M62 8.500C62 7 63 6 64.500 6H96c2 0 3 1 3 3v12.500c0 1.800-1.200 3-3 3H68c-3.500 0-6-2-6-5.500z" />
    <path {...wood} d="M116 13.500c0-1.200.8-2 2-2h39c1.200 0 2 .8 2 2v8.800c0 1.600-1 2.600-2.600 2.600h-38c-1.600 0-2.400-1-2.400-2.600z" />
    <path {...shine} d="M66 8h30M100 9.700h87" /><path fill="none" stroke="#ffd3a8" strokeOpacity=".8" strokeWidth="1.200" strokeLinecap="round" d="M9 17.500 48 12M119 14.200h37" /><path {...groove} d="M76 11h14v5.500H76zM121 17h34M121 20h34M121 23h34M62 20l-5 2M6.500 19l1.600 20" />
  </> },
  rifle: { w: 196, h: 78, el: <>
    <path {...dark} d="M4 26c0-1.600 1-2.600 2.500-2.600H40l6 2v8.500l-12 3-21.500 14C10.500 52.500 8 51.500 8 49z" />
    <path {...dark} d="M62 38h14l-6.500 23c-.6 2-1.800 3-3.800 3h-8c-2 0-3-1.500-2.400-3.400z" /><path {...steel} d="M84 39h16c0 11 2.500 20 8 29.500 1 1.800.3 3.300-1.600 3.900l-9 2.600c-1.700.5-3 0-3.800-1.600C87.500 63 84.500 52 84 39z" />
    <path d="M74 39v3.500c0 3 1.500 4.500 4.500 4.500H85" fill="none" stroke={INK} strokeWidth="5" /><path d="M74 39v3.500c0 3 1.500 4.500 4.500 4.500H85" fill="none" stroke="#55586c" strokeWidth="2.400" />
    <path {...steel} d="M146 26h32v4.500h-32z" /><path {...dark} d="M177 24h14c1 0 1.600.6 1.600 1.600V31c0 1-.6 1.600-1.600 1.600h-14zM150 14.500h4V26h-4z" />
    <path {...steel} d="M42 21.500c0-1.600 1-2.600 2.600-2.600H106c1.500 0 2.400 1 2.400 2.500V37c0 1.800-1 2.800-2.800 2.800H50c-5 0-8-3-8-8z" />
    <path {...dark} d="M106 20h42c1.500 0 2.400 1 2.400 2.500V34c0 1.600-1 2.600-2.600 2.600H106z" /><path {...dark} d="M50 13.500h52v5.400H50zM62 6c0-1.500 1-2.500 2.500-2.500h17c1.500 0 2.500 1 2.500 2.500v7.500H62z" />
    <path {...shine} d="M46 21.300h58M8 26h32M110 22h37M65 43l-6 19M88 43c.6 11 3.600 20.500 8.500 30M148 27.500h28M65 5.500h16" /><path {...groove} d="M70 24h22v7H70zM46 34.500h58M111 26h6v4h-6zM121 26h6v4h-6zM131 26h6v4h-6zM141 26h6v4h-6zM55 16.200h43M87.500 50l13-1.500M89.500 57l13-2.500M92.500 64l12.500-3.500M180 25v7M184 25v7M188 25v7" />
  </> },
  fists: { w: 72, h: 56, el: <>
    <path fill="url(#ha-skin)" d="M46 14h21v31H46c-6 5.500-14 8-23 7.500C13 52 6 47 5.500 39L4.500 17C4.300 12.500 7.500 9.500 11 10c.6-3.500 4-5.500 7.500-4.500C21 2.500 26 2.500 28.500 5.500c5.500-1.800 10 1 13 5z" />
    <path fill="none" stroke="#8f4a4c" strokeOpacity=".8" strokeWidth="1.500" strokeLinecap="round" d="M11 10c4 1 6.500 3 7 6.500M18.500 5.500c4 1.500 6 4 6.500 7M28.500 5.500c3 2 4.500 4.500 5 7.500M5 20c5-3 10-3.500 14.500-2 3 1 3.500 4.500 1 6.500-4 2.800-9.500 3.500-15 2M5.500 29c5-2 10-2.500 14-1 3 1.200 3 4.500.5 6.200C16 36.700 10.500 37.500 6 36M8 43c4 1.500 9 1 12.500-1.500 2.500-1.800 2.200-5-.5-6M20.500 20c6-3 14-3.500 18 1 3 3.500 2 8-2 9.500-4.500 1.800-9 .5-13-1.500" />
    <path fill="none" stroke="#ffe3d4" strokeOpacity=".85" strokeWidth="1.400" strokeLinecap="round" d="M30 8c3.500-.6 6.500 1 9 4M49 17h15" />
  </> },
};
const ITEM_ART: Record<Item, { w: number; h: number; el: React.ReactNode }> = {
  pills: { w: 40, h: 72, el: <>
    <path fill="url(#ha-red)" d="M4 26c0-3 1-5 3.500-6.500L10 18h20l2.500 1.500C35 21 36 23 36 26v37c0 3-1.800 5-5 5H9c-3.200 0-5-2-5-5z" /><path fill="#e9ecee" d="M6 34h28v24H6z" /><path fill="#ff7466" d="M8.500 5c0-1.600.9-2.500 2.500-2.500h18c1.600 0 2.500.9 2.500 2.500v10c0 1.600-.9 2.500-2.500 2.500H11c-1.600 0-2.500-.9-2.500-2.500z" />
    <path fill="none" stroke="#a9b3ba" strokeWidth="1.600" d="M9 40h18M9 44.500h22M9 49h14" /><path fill="#ef4a3f" d="M26 48h3v2.500h2.500v3H29V56h-3v-2.500h-2.500v-3H26z" /><path fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.800" strokeLinecap="round" d="M8 24.500v6M12.500 5.500v9" /><path fill="none" stroke="#7c1c26" strokeOpacity=".6" strokeWidth="1.200" d="M17 5v10M21 5v10M25 5v10M28.500 5v10" />
  </> },
  stim: { w: 24, h: 76, el: <>
    <path fill="#f2934a" d="M6.500 4.500C6.500 3 7.400 2 9 2h6c1.600 0 2.500 1 2.500 2.500V16h-11z" /><path fill="#d8f2f0" d="M4.500 16h15v46h-15z" /><path fill="#6d3fb3" d="M4.500 62h15v5.500c0 1.600-.9 2.500-2.500 2.500h-1v3H8v-3H7c-1.600 0-2.500-.9-2.500-2.500z" />
    <path fill="#f2934a" d="M8 24h8v30H8z" /><path fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="1.600" strokeLinecap="round" d="M9 5v8M6.700 19v40" /><path fill="none" stroke="#a95a1e" strokeWidth="1.200" d="M12.500 30H16M12.500 36H16M12.500 42H16M12.500 48H16" />
  </> },
  vest: { w: 64, h: 70, el: <>
    <path fill="url(#ha-vest)" d="M13 3h9c1 6 4.500 9 10 9s9-3 10-9h9c1 11 4 18 10 22v37c0 3-2 5-5 5H8c-3 0-5-2-5-5V25C9 21 12 14 13 3z" /><path fill="#3b432f" d="M11 32h18v13H11zM35 32h18v13H35zM11 50h42v11H11z" />
    <path fill="none" stroke="#b9c3a0" strokeOpacity=".7" strokeWidth="1.300" strokeLinecap="round" d="M16 6c-.6 9-3 16-8.500 21M48 6c.6 9 3 16 8.500 21M13 34h14M37 34h14M13 52h38" /><path fill="none" stroke={INK} strokeOpacity=".5" strokeWidth="1.200" d="M4 47.500h56M20 32v13M44 32v13" />
  </> },
};

/** `flip`: pointing left (beside your money). */
export function Art({ of, className, flip }: { of: Gun | Item; className?: string; flip?: boolean }) {
  const a = of in GUN_ART ? GUN_ART[of as Gun] : ITEM_ART[of as Item];
  return (
    <svg className={className} viewBox={`-3 -3 ${a.w + 6} ${a.h + 6}`} style={{ aspectRatio: `${a.w + 6} / ${a.h + 6}`, transform: flip ? 'scaleX(-1)' : undefined }} aria-hidden>
      {/* the same shapes first, thick and dark: one outline round all of it */}
      <g className="ha-edge" stroke={INK} strokeWidth="4.500" strokeLinejoin="round">{a.el}</g>{a.el}
    </svg>
  );
}
