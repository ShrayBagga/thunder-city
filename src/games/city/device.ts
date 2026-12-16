/**
 * Light mode, for Chromebooks and other weak machines: lighter street scenes (fewer points, simpler colour), road
 * tiles at half resolution, drawing at the page's own pixel size, and low graphics from the start.
 *
 * On when Graphics is set to Low, or (on Auto) on ChromeOS or a device reporting 4 GB of memory or less.
 * Graphics High turns it off. Dev: localStorage tc-light = '1' / '0' forces it.
 */
export function isLightDevice(): boolean {
  if (isLite()) return true;
  try {
    const force = localStorage.getItem('tc-light');
    if (force === '1') return true;
    if (force === '0') return false;
    const gfx = (JSON.parse(localStorage.getItem('sc.settings') || '{}') as { gfx?: string }).gfx;
    if (gfx === 'low') return true;
    if (gfx === 'high') return false;
  } catch { /* storage blocked: decide from the device */ }
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return /\bCrOS\b/.test(navigator.userAgent) || (mem !== undefined && mem <= 4);
}

/**
 * The light version (Chromebooks with little memory, and the copy that runs from a drive): Google's real city with a tight
 * limit on its memory, small pictures, simpler cars, fewer people. Picked on the start screen or with ?lite in the address, and
 * by itself on devices with 4 GB of memory or less.
 */
export function isLite(): boolean {
  if (import.meta.env.VITE_OFFLINE) return true;
  try { const v = localStorage.getItem('tc-lite'); if (v) return v === '1'; } catch { /* storage blocked: decide from the device */ }
  if (/PlayStation/i.test(navigator.userAgent)) return true; // a console's browser gets a small share of its memory
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return mem !== undefined && mem <= 4;
}
/** The drive copy: it carries no key for Google's city (anyone could take it out of the file), so it draws its own. */
export const isOffline = () => !!import.meta.env.VITE_OFFLINE;
export function setLite(on: boolean) { try { localStorage.setItem('tc-lite', on ? '1' : '0'); } catch { /* not remembered */ } }

/** The AI look (aiCity.ts) was picked in the pause menu (off unless it is), and this machine may be able to run it. */
export function wantsAi(): boolean {
  if (isOffline() || isLightDevice() || !('gpu' in navigator)) return false;
  try { return (JSON.parse(localStorage.getItem('sc.settings') || '{}') as { ai?: boolean }).ai === true; } catch { return false; }
}
/** With the photorealistic city switched off as well: the whole map in our own drawn city, redrawn by the AI. (With it on, the AI only touches the parts that are ours.) */
export function isAiCity(): boolean {
  if (!wantsAi()) return false;
  try { return (JSON.parse(localStorage.getItem('sc.settings') || '{}') as { photo?: boolean }).photo === false; } catch { return false; }
}
