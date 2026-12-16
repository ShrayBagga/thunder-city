import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AlphaMarks } from './aiCity';
import { isAiCity, wantsAi } from './device';
import { ionToken } from './iontoken';

const browser = (settings: object, nav: object = { gpu: {}, userAgent: 'Mac', deviceMemory: 8 }) => {
  const kept: Record<string, string> = { 'sc.settings': JSON.stringify(settings), 'sc.ionToken': 'mine' };
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: () => {} });
  vi.stubGlobal('navigator', nav);
};
afterEach(() => { vi.unstubAllGlobals(); });

describe('AI city look', () => {
  it('is off unless it was picked', () => {
    browser({ photo: true }); expect(isAiCity()).toBe(false); expect(ionToken()).toBe('mine');
  });
  it("keeps Google's city away while it redraws the whole map", () => {
    browser({ photo: false, ai: true }); expect(isAiCity()).toBe(true); expect(ionToken()).toBe('');
  });
  it('leaves the photorealistic city on when that is picked too', () => {
    browser({ photo: true, ai: true }); expect(wantsAi()).toBe(true); expect(isAiCity()).toBe(false); expect(ionToken()).toBe('mine');
  });
  it("marks the whole city next to Google's, and not people or cars", () => {
    const scene = new THREE.Scene(), mesh = (o: THREE.MeshBasicMaterialParameters = {}) => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(o));
    const wall = mesh(), scan = mesh(), car = mesh(), shadow = mesh({ transparent: true }), glow = mesh({ transparent: true, blending: THREE.AdditiveBlending }), all = [wall, scan, car, shadow, glow]; scene.add(...all);
    const marks = new AlphaMarks(scene), M = (m: THREE.Mesh) => m.material as THREE.Material, before = all.map((m) => M(m).blending);
    marks.over(true, [wall], [scan]);
    for (const [m, a] of [[wall, 254 / 255], [scan, 253 / 255], [car, 0.6]] as const) { expect(M(m).blendAlpha).toBe(a); expect(M(m).blendSrcAlpha).toBe(THREE.ConstantAlphaFactor); expect(M(m).blendDstAlpha).toBe(THREE.ZeroFactor); }
    for (const m of [shadow, glow]) { expect(M(m).blendSrcAlpha).toBe(THREE.ZeroFactor); expect(M(m).blendDstAlpha).toBe(THREE.OneFactor); } // what is behind keeps its mark
    marks.over(false, []);
    expect(all.map((m) => M(m).blending)).toEqual(before);
  });
  it('stays off on light devices and without WebGPU', () => {
    browser({ ai: true, photo: false }, { gpu: {}, userAgent: 'X11; CrOS x86_64', deviceMemory: 8 }); expect(wantsAi()).toBe(false);
    browser({ ai: true, photo: false, gfx: 'low' }); expect(wantsAi()).toBe(false);
    browser({ ai: true, photo: false }, { userAgent: 'Mac', deviceMemory: 8 }); expect(isAiCity()).toBe(false);
  });
  it('marks the city, its walls and everyone in it, and puts every material back', () => {
    const scene = new THREE.Scene(), mesh = () => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const city = mesh(), wall = mesh(), person = mesh(); scene.add(city, wall, person);
    const marks = new AlphaMarks(scene), alpha = (m: THREE.Mesh) => (m.material as THREE.Material).blendAlpha, was = (m: THREE.Mesh) => (m.material as THREE.Material).blending;
    marks.set(true, new Set<unknown>([city, wall]), [wall.material as THREE.Material]);
    expect(was(city)).toBe(THREE.NormalBlending); expect(alpha(wall)).toBe(0.7); expect(alpha(person)).toBe(0.4);
    marks.set(false, new Set());
    for (const m of [city, wall, person]) { expect(was(m)).toBe(THREE.NormalBlending); expect(alpha(m)).toBe(0); }
  });
});
