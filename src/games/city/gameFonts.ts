/**
 * The game's lettering, from Google's free font library like the rest of the site's (Open Font License). Signs painted in
 * the city wait for them too (`ready`).
 */
export const BIG = "'Bowlby One', 'Arial Black', system-ui, sans-serif", HEAD = "'Righteous', system-ui, sans-serif", TEXT = "'Oswald', 'Arial Narrow', system-ui, sans-serif";
/** On the screen while you play: labels and buttons; money and rounds; what's said and what to do. */
export const LABEL = "'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif", NUM = "'Sarpanch', 'Arial Black', system-ui, sans-serif", SAY = "'Urbanist', system-ui, sans-serif";
const URL = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Bowlby+One&family=Sarpanch:wght@900&family=Urbanist:wght@700;800&family=Oswald:wght@400;500;600;700&family=Righteous&display=swap';
let ready: Promise<void> | null = null;
/** Loads them once; settles either way (offline, the system's own letters are used). */
export function loadFonts(): Promise<void> {
  return (ready ??= new Promise<void>((done) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = URL;
    l.onerror = () => done();
    l.onload = () => { void Promise.allSettled(["400 20px 'Bowlby One'", "600 20px 'Oswald'", "400 20px 'Righteous'", "600 20px 'Barlow Condensed'", "900 20px 'Sarpanch'", "800 20px 'Urbanist'"].map((f) => document.fonts.load(f))).then(() => done()); };
    document.head.append(l);
    setTimeout(done, 4000);
  }));
}
