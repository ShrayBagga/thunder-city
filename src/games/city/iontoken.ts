import { isAiCity, isOffline } from './device';

/** Cesium ion token: the player's own (pause menu) or the site's build-time one; '' when photo mode is off. */
export function ionToken(): string {
  if (isOffline() || isAiCity()) return '';
  const env = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined) ?? '';
  try {
    const st = JSON.parse(localStorage.getItem('sc.settings') || '{}') as { photo?: boolean };
    if (st.photo === false) return '';
    return localStorage.getItem('sc.ionToken') || env;
  } catch { return env; }
}
