/** Bends the dented cars' metal (crumple.ts) off the main thread, so a crash never holds the picture up. wrecks3d.ts talks to it. */
import { Bender, type Bend } from './crumple';

const to = self as unknown as { postMessage(m: unknown, t: Transferable[]): void; onmessage: ((e: MessageEvent<Bend | { drop: string }>) => void) | null };
const bender = new Bender();
to.onmessage = (e) => {
  if ('drop' in e.data) { bender.drop(e.data.drop); return; }
  const bent = bender.bend(e.data);
  to.postMessage(bent, bent.parts.flatMap((p) => [p.pos, p.nor, p.uv, p.col, p.hurt, p.ix].flatMap((a) => (a ? [a.buffer as ArrayBuffer] : []))));
};
