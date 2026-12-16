/**
 * The whole-map AI look: a small neural network that redraws the drawn city (drawn.ts: our own, from open map data) to look like
 * a street photo, live, on the player's graphics chip. It was trained on pairs of the drawn city and the real photo from the same
 * spot (Mapillary contributors, CC BY-SA). With Google's city about, a second network is a live filter over the finished picture: it sharpens the scan and our
 * rebuilt blocks (realWalls.ts). It was taught on those blocks and on blurred Mapillary photos. Nothing of Google's is saved, and none of it ever goes into
 * the training (their terms, section 3.2.3(c)); their credit line stays on top.
 *
 * It may touch what has alpha 1 in the game's picture: the city itself. The sky has 0, people and cars 0.4 (AlphaMarks), and they come
 * out exactly as the game drew them. People and cars are also hidden from the network (filled in from around them): it never saw any.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three';
import { conv, FULL, groups, type Layer } from './aiNet';
/** The alpha of people, cars and the like (the sky has 0, the city 1). */
const SOLID = 0.4;
/** The alpha of house walls, garages and shop fronts: they keep their own surface and only take on the look's brightness (it paints walls badly). */
const WALL = 0.7;
/** Next to Google's city: people, cars, trees and the like. */
const OTHER = 0.6;
/** Next to Google's city: our walls, fences and roofs, a hair under our ground's 1: gently sharpened, with half of the colour change. */
const UPRIGHT = 254 / 255;
/** Google's city, a hair under that: sharpened, in its own colours. */
const SCAN = 253 / 255;
const COPY = 0x8 | 0x4, STORE = 0x80, UNIFORM = 0x40, TEX = 0x1 | 0x2 | 0x4 | 0x10;

/** While on: the city writes alpha 1, everything else in the scene 0.4, the sky 0. */
export class AlphaMarks {
  on = false;
  private was = new Map<THREE.Material, Record<string, unknown>>();
  private clear = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.ZeroFactor }));
  constructor(private scene: THREE.Scene) { this.clear.frustumCulled = false; this.clear.renderOrder = -1e9; this.clear.visible = false; scene.add(this.clear); } // right after the sky, before the rest
  /**
   * Every frame, with Google's city about: our ground gets alpha 1, our walls, fences and roofs 254/255, Google's city 253/255, the rest (people, cars, trees) 0.6 and the sky 0.
   * See-through things (shadows, glass, glows, smoke) leave the alpha as it is behind them.
   */
  over(on: boolean, blocks: (THREE.Object3D | null | undefined)[], scan: (THREE.Object3D | null | undefined)[] = []) {
    this.clear.visible = on;
    if (!on) { this.off(); return; }
    this.on = true;
    const ours = new Set<unknown>(blocks), theirs = new Set<unknown>(scan);
    for (const o of this.scene.children) if (o !== this.clear && o.visible) {
      const alpha = theirs.has(o) ? SCAN : ours.has(o) ? UPRIGHT : OTHER;
      o.traverse((q) => { const m = (q as THREE.Mesh).material; if (m) for (const a of Array.isArray(m) ? m : [m]) this.strict(a, alpha); });
    }
  }
  private strict(a: THREE.Material, alpha: number) {
    if (this.was.has(a)) return;
    this.save(a);
    const B = a.blending, see = a.transparent || (B !== THREE.NormalBlending && B !== THREE.NoBlending);
    if (alpha === UPRIGHT && B === THREE.NormalBlending && a.transparent) { Object.assign(a, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }); return; } // our ground: 1
    const [src, dst] = B === THREE.CustomBlending ? [a.blendSrc, a.blendDst] : B === THREE.AdditiveBlending ? [a.premultipliedAlpha ? THREE.OneFactor : THREE.SrcAlphaFactor, THREE.OneFactor]
      : B === THREE.MultiplyBlending ? [THREE.ZeroFactor, THREE.SrcColorFactor] : see ? [a.premultipliedAlpha ? THREE.OneFactor : THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor] : [THREE.OneFactor, THREE.ZeroFactor];
    Object.assign(a, { blending: THREE.CustomBlending, blendSrc: src, blendDst: dst, blendAlpha: alpha, blendSrcAlpha: see ? THREE.ZeroFactor : THREE.ConstantAlphaFactor, blendDstAlpha: see ? THREE.OneFactor : THREE.ZeroFactor });
  }
  private save(a: THREE.Material) { this.was.set(a, { blending: a.blending, blendSrc: a.blendSrc, blendDst: a.blendDst, blendSrcAlpha: a.blendSrcAlpha, blendDstAlpha: a.blendDstAlpha, blendAlpha: a.blendAlpha }); }
  private off() { if (this.on) { for (const [m, q] of this.was) Object.assign(m, q); this.was.clear(); } this.on = false; }
  /** Every frame. `city`: the parts of the scene that are the city (or lie on it, like shadows). */
  set(on: boolean, city: Set<unknown>, walls: THREE.Material[] = [], fronts: (THREE.Object3D | undefined)[] = []) {
    this.clear.visible = on;
    if (!on) { this.off(); return; }
    this.on = true;
    const mark = (a: THREE.Material, alpha: number) => {
      if (this.was.has(a) || a.blending !== THREE.NormalBlending) return;
      this.save(a);
      Object.assign(a, { blending: THREE.CustomBlending, blendSrc: a.transparent ? THREE.SrcAlphaFactor : THREE.OneFactor, blendDst: a.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor, blendSrcAlpha: THREE.ConstantAlphaFactor, blendAlpha: alpha, blendDstAlpha: a.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor });
    };
    const all = (o: THREE.Object3D, alpha: number) => o.traverse((q) => { const m = (q as THREE.Mesh).material; if (m) for (const a of Array.isArray(m) ? m : [m]) mark(a, alpha); });
    for (const m of walls) mark(m, WALL);
    for (const o of fronts) if (o?.visible) all(o, WALL);
    for (const o of this.scene.children) if (o !== this.clear && !city.has(o) && o.visible) all(o, SOLID);
  }
}

export class AiCity {
  readonly canvas = document.createElement('canvas');
  ms = 0;
  /** The network's height in pixels (a multiple of 32): lower is faster. */
  lines = 544;
  private ctx: any; private H = 0; private fw = 0; private fh = 0; private old: any[] = [];
  private steps: { pipe: any; bind: any; x: number; y: number; z: number }[] = [];
  private frame: any; private small: any; private tiny: any; private tiny2: any; private fill: any; private blur: any; private now: any; private shrink: any; private out: any; private show: any; private uni: any; private busy = 0;
  private constructor(readonly dev: any, private layers: Layer[], private data: ArrayBuffer, private fmt: string) {
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    this.ctx = this.canvas.getContext('webgpu' as any); this.ctx.configure({ device: dev, format: fmt, alphaMode: 'opaque' });
    this.uni = dev.createBuffer({ size: 16, usage: UNIFORM | COPY });
  }
  /** Can this browser and graphics chip run it? */
  static async can(): Promise<boolean> {
    try { return !!(await (navigator as any).gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.features.has('shader-f16'); } catch { return false; }
  }
  /** Null where the browser or graphics chip can't run it. */
  static async create(name: 'city' | 'blocks' = 'city', base = '/look/'): Promise<AiCity | null> {
    const gpu = (navigator as any).gpu; if (!gpu) return null;
    const ad = await gpu.requestAdapter({ powerPreference: 'high-performance' }); if (!ad?.features.has('shader-f16')) return null;
    const dev = await ad.requestDevice({ requiredFeatures: ['shader-f16'] });
    const get = async (f: string) => { const r = await fetch(base + f, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r; };
    const [layers, bin] = await Promise.all([get(`${name}.json`).then((r) => r.json()), get(`${name}.bin`).then((r) => r.arrayBuffer())]);
    return new AiCity(dev, layers, bin, gpu.getPreferredCanvasFormat());
  }
  private buf(n: number) { const b = this.dev.createBuffer({ size: Math.ceil(n * 2 / 16) * 16, usage: STORE | COPY }); this.old.push(b); return b; }
  private compute(code: string, bufs: any[], x: number, y: number, z = 1) {
    const pipe = this.dev.createComputePipeline({ layout: 'auto', compute: { module: this.dev.createShaderModule({ code }), entryPoint: 'main' } });
    this.steps.push({ pipe, x: Math.ceil(x / 8), y: Math.ceil(y / 8), z, bind: this.dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: bufs.map((b, i) => ({ binding: i, resource: b.createView ? b.createView() : b.label === 'smp' ? b : { buffer: b } })) }) });
  }
  private size(fw: number, fh: number) {
    const H = Math.max(32, Math.round(Math.min(this.lines, fh) / 32) * 32); if (fw === this.fw && fh === this.fh && H === this.H) return;
    this.old.forEach((o) => o.destroy()); this.old = []; this.steps = []; this.fw = fw; this.fh = fh; this.H = H; this.canvas.width = fw; this.canvas.height = fh;
    const d = this.dev, W = Math.max(32, Math.round(H * fw / fh / 32) * 32), w = W / 4, h = H / 4;
    const tex = (a: number, b: number, format: string) => { const t = d.createTexture({ size: [a, b], format, usage: TEX }); this.old.push(t); return t; };
    this.frame = tex(fw, fh, 'rgba8unorm'); this.small = tex(W, H, 'rgba16float'); this.now = tex(W, H, 'rgba16float');
    const smp = d.createSampler({ label: 'smp', magFilter: 'linear', minFilter: 'linear' }), n = Math.max(1, Math.ceil(fh / H - 0.01));
    const pass = (frag: string, target: string, res: any[]) => {
      const m = d.createShaderModule({ code: frag }), pipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: target }] }, primitive: { topology: 'triangle-list' } });
      return { pipe, bind: d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: res.map((r, i) => ({ binding: i, resource: r.createView ? r.createView() : r === smp ? r : { buffer: r } })) }) };
    };
    // colour x how much of it isn't a person or a car, at the network's size
    this.shrink = pass(`${FULL}
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var<uniform> u: vec4<f32>;
@fragment fn fs(v: V) -> @location(0) vec4<f32> { var a = vec4(0.0); let top = vec2<i32>(${fw - 1}, ${fh - 1});
  for (var j = 0; j < ${n}; j++) { for (var i = 0; i < ${n}; i++) { let p = vec2<i32>((v.p.xy - 0.5 + (vec2(f32(i), f32(j)) + 0.5) / ${n}.0) * vec2(${fw}.0 / ${W}.0, ${fh}.0 / ${H}.0));
    var k = 1.0; for (var y = -2; y <= 2; y += 2) { for (var x = -2; x <= 2; x += 2) { let q = textureLoad(t, clamp(p + vec2(x, y), vec2(0), top), 0).a; if (abs(q - ${SOLID}) < 0.03 || (u.w > 0.5 && q > 0.02 && q < 0.990)) { k = 0.0; } } }
    a += vec4(textureLoad(t, clamp(p, vec2(0), top), 0).rgb * k, k); } } return a / ${n * n}.0; }`, 'rgba16float', [this.frame, this.uni]);
    this.tiny = tex(W / 16, H / 16, 'rgba16float'); this.tiny2 = tex(W / 16, H / 16, 'rgba16float');
    this.fill = pass(`${FULL}
@group(0) @binding(0) var t: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4<f32> { var a = vec4(0.0); let p = vec2<i32>(v.p.xy) * 16; for (var j = 0; j < 16; j += 2) { for (var i = 0; i < 16; i += 2) { a += textureLoad(t, p + vec2(i, j), 0); } } return a / 64.0; }`, 'rgba16float', [this.small]);
    this.blur = pass(`${FULL}
@group(0) @binding(0) var t: texture_2d<f32>;
@fragment fn fs(v: V) -> @location(0) vec4<f32> { var a = vec4(0.0); for (var j = -2; j <= 2; j++) { for (var i = -9; i <= 9; i++) { let p = vec2<i32>(v.p.xy) + vec2(i, j); if (p.x < 0 || p.y < 0 || p.x >= ${W / 16} || p.y >= ${H / 16}) { continue; } a += textureLoad(t, p, 0) * exp(-f32(i * i) * 0.35 - f32(j * j) * 1.6); } } return a; }`, 'rgba16float', [this.tiny]);
    const smooth = `fn scene(p: vec2<i32>) -> vec3<f32> { let c = textureLoad(t, p, 0); if (c.a > 0.999) { return c.rgb; } let f = textureSampleLevel(lo, s, (vec2<f32>(p) + 0.5) / vec2(${W}.0, ${H}.0), 0.0); return c.rgb + select(vec3(0.4), f.rgb / max(f.a, 1e-3), f.a > 1e-3) * (1.0 - c.a); }`;
    const x = this.buf(48 * w * h);
    this.compute(`enable f16;
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var<storage, read_write> y: array<vec4<f16>>; @group(0) @binding(2) var lo: texture_2d<f32>; @group(0) @binding(3) var s: sampler;
${smooth}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3<u32>) { if (g.x >= ${w}u || g.y >= ${h}u) { return; } let q = (g.y * ${w}u + g.x) * 12u;
  for (var j = 0u; j < 4u; j++) { var c: array<vec3<f32>, 4>; for (var i = 0u; i < 4u; i++) { c[i] = scene(vec2<i32>(g.xy * 4u + vec2(i, j))); }
    for (var k = 0u; k < 3u; k++) { y[q + k * 4u + j] = vec4<f16>(vec4(c[0][k], c[1][k], c[2][k], c[3][k])); } } }`, [this.small, x, this.tiny2, smp], w, h);
    const fine = this.network(x, w, h), l = this.layers.find((q) => q.n === 'out')!, F16 = (globalThis as any).Float16Array, last = new Float32Array(new F16(this.data, l.w * 2, l.b - l.w + 3)), lw = d.createBuffer({ size: last.length * 4, usage: STORE | COPY });
    this.old.push(lw); d.queue.writeBuffer(lw, 0, last); // [out 3][in 11][3 × 3], then 3 biases
    this.out = pass(`enable f16; ${FULL}
@group(0) @binding(0) var<storage, read> r: array<vec4<f16>>; @group(0) @binding(1) var t: texture_2d<f32>; @group(0) @binding(2) var<storage, read> w: array<f32>; @group(0) @binding(3) var lo: texture_2d<f32>; @group(0) @binding(4) var s: sampler;
${smooth}
@fragment fn fs(v: V) -> @location(0) vec4<f32> { var o = vec3(w[297], w[298], w[299]);
  for (var k = 0; k < 9; k++) { let p = vec2<i32>(v.p.xy) + vec2(k % 3, k / 3) - 1; if (p.x < 0 || p.y < 0 || p.x >= ${W} || p.y >= ${H}) { continue; }
    let b = (p.y / 4 * ${w} + p.x / 4) * 32 + (p.y & 3); let i = p.x & 3; let c = scene(p);
    for (var q = 0; q < 11; q++) { var a = 0.0; if (q < 8) { a = max(0.0, f32(r[b + q * 4][i])); } else { a = c[q - 8]; } let at = q * 9 + k; o += a * vec3(w[at], w[99 + at], w[198 + at]); } }
  return vec4(o, 1.0); }`, 'rgba16float', [fine, this.small, lw, this.tiny2, smp]);
    this.show = pass(`${FULL}
@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var r: texture_2d<f32>; @group(0) @binding(2) var<uniform> u: vec4<f32>; @group(0) @binding(3) var s: sampler;
@fragment fn fs(v: V) -> @location(0) vec4<f32> { let c = textureLoad(t, vec2<i32>(v.p.xy), 0); var k = smoothstep(0.45, 1.0, c.a) * u.x * step(v.uv.x, u.y);
  if (u.w > 0.5) { k = select(0.0, k, c.a > 0.990); } // the city only
  if (u.z > 0.5) { return vec4(mix(c.rgb, vec3(1.0, 0.1, 0.6), 0.55 * c.a), 1.0); }
  var add = textureSampleLevel(r, s, v.uv, 0.0).rgb; var on = k;
  if (abs(c.a - ${WALL}) < 0.03) { var m = vec3(0.0); for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { m += textureSampleLevel(r, s, v.uv + vec2(f32(i), f32(j)) * 14.0 / vec2(${W}.0, ${H}.0), 0.0).rgb / 25.0; } }
    add = vec3(dot(m, vec3(0.3, 0.59, 0.11))); on = u.x * step(v.uv.x, u.y); }
  if (u.w > 0.5 && u.w < 1.5) { var m = vec3(0.0); for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { m += textureSampleLevel(r, s, v.uv + vec2(f32(i), f32(j)) * 12.0 / vec2(${W}.0, ${H}.0), 0.0).rgb / 25.0; } } add -= m; }
  if (u.w > 1.5 && k > 0.0) { let S = vec2(${W}.0, ${H}.0); let q = v.uv * S; let rim = min(min(q.x, q.y), min(S.x - q.x, S.y - q.y)); // at the very rim of the picture it draws specks: only its colour there
    var m = vec3(0.0); var n = 0.0; let up = c.a < 0.998; let scan = c.a < 0.9941; let d = select(5.0, 11.0, up);
    for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) { let at = clamp(q + vec2(f32(i), f32(j)) * d, vec2(36.0), S - 36.0) / S; let a = textureLoad(t, vec2<i32>(at * vec2(${fw}.0, ${fh}.0)), 0).a;
      let w = select(0.0001, 1.0, a > 0.990 && (a < 0.998) == up && (a < 0.9941) == scan); m += textureSampleLevel(r, s, at, 0.0).rgb * w; n += w; } } m /= n;
    let grey = vec3(dot(m, vec3(0.3, 0.59, 0.11))); let fine = (add - m) * smoothstep(28.0, 44.0, rim);
    if (scan) { add = grey * 0.5 + clamp(fine * 1.35, vec3(-1.0), vec3(0.9)); } else if (up) { add = mix(grey, m, 0.5) + clamp(fine, vec3(-0.6), vec3(0.6)); } else { add = m + clamp(fine * 0.15, vec3(-0.2), vec3(0.1)); } } // (our ground: its colour; the street photos have their own grain, and the network's shows as a weave)
  // (+ 0.35: a little more exposure than the photos it learned from)
  let x = clamp(c.rgb, vec3(0.02), vec3(0.98)); let y = 1.0 / (1.0 + exp(-(log(x / (1.0 - x)) + add + select(0.35, 0.0, u.w > 0.5))));
  return vec4(mix(c.rgb, y, on), 1.0); }`, this.fmt, [this.frame, this.now, this.uni, smp]);
  }
  private network(x: any, w: number, h: number) {
    const L = new Map(this.layers.map((l) => [l.n, l])), up = (at: number, n: number) => { const b = this.buf(n); this.dev.queue.writeBuffer(b, 0, this.data, at * 2, n * 2); return b; };
    const run = (n: string, x: any, W: number, H: number, o: { relu?: boolean; add?: any; rect?: boolean } = {}) => { const l = L.get(n)!, y = this.buf(l.o * W * H); this.compute(conv(l, W, H, !!o.relu, !!o.add, !!o.rect), [x, up(l.w, l.o * l.i * l.k * l.k), up(l.b, l.o), y, ...(o.add ? [o.add] : [])], W, H, l.o / 4 / groups(l.o / 4)); return y; };
    const blocks = (n: string, x: any, W: number, H: number) => { for (let i = 0; L.has(`${n}.${i}.a`); i++) x = run(`${n}.${i}.b`, run(`${n}.${i}.a`, x, W, H, { rect: true }), W, H, { add: x }); return x; };
    const join = (n: string, x: any, skip: any, W: number, H: number) => { const C = L.get(n)!.o / 4, y = this.buf(C * 4 * W * H); this.compute(`enable f16;
@group(0) @binding(0) var<storage, read> x: array<vec4<f16>>; @group(0) @binding(1) var<storage, read> sk: array<vec4<f16>>; @group(0) @binding(2) var<storage, read_write> y: array<vec4<f16>>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3<u32>) { if (g.x >= ${W}u || g.y >= ${H}u) { return; } let a = ((g.y / 2u) * ${W / 2}u + g.x / 2u) * ${C}u; let q = (g.y * ${W}u + g.x) * ${C}u;
  for (var o = 0u; o < ${C}u; o++) { y[q + o] = sk[q + o] + x[a + o]; } }`, [run(n, x, W / 2, H / 2, { relu: true }), skip, y], W, H); return y; };
    const h0 = blocks('e0', run('inp', x, w, h, { rect: true }), w, h), h1 = blocks('e1', run('d1', h0, w / 2, h / 2, { rect: true }), w / 2, h / 2), h2 = blocks('e2', run('d2', h1, w / 4, h / 4, { rect: true }), w / 4, h / 4);
    let t = blocks('mid', run('d3', h2, w / 8, h / 8, { rect: true }), w / 8, h / 8);
    t = blocks('f2', join('u2', t, h2, w / 4, h / 4), w / 4, h / 4); t = blocks('f1', join('u1', t, h1, w / 2, h / 2), w / 2, h / 2); t = blocks('f0', join('u0', t, h0, w, h), w, h);
    return run('fine', t, w, h, { relu: true });
  }
  /** Draw the game's picture with the look. `ours`: next to Google's city, only what has alpha 1: 1 = fine detail only, 2 = colour as well. `amount` 0–1; `split`: only left of this fraction (compare); `mask`: show what it may touch. */
  draw(game: HTMLCanvasElement, ours: 0 | 1 | 2 = 0, amount = 1, split = 1, mask = false) {
    this.size(game.width, game.height); const d = this.dev; d.queue.writeBuffer(this.uni, 0, new Float32Array([amount, split, mask ? 1 : 0, ours]));
    d.queue.copyExternalImageToTexture({ source: game }, { texture: this.frame, premultipliedAlpha: true }, [this.fw, this.fh]);
    const e = d.createCommandEncoder(), pass = (p: any, view: any) => { const r = e.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] }); r.setPipeline(p.pipe); r.setBindGroup(0, p.bind); r.draw(3); r.end(); };
    pass(this.shrink, this.small.createView()); pass(this.fill, this.tiny.createView()); pass(this.blur, this.tiny2.createView()); const c = e.beginComputePass(); for (const s of this.steps) { c.setPipeline(s.pipe); c.setBindGroup(0, s.bind); c.dispatchWorkgroups(s.x, s.y, s.z); } c.end();
    pass(this.out, this.now.createView()); pass(this.show, this.ctx.getCurrentTexture().createView()); d.queue.submit([e.finish()]);
    if (!this.busy) { this.busy = 1; const t = performance.now(); void d.queue.onSubmittedWorkDone().then(() => { this.ms += (performance.now() - t - this.ms) * (this.ms ? 0.1 : 1); this.busy = 0; }); }
  }
  dispose() { this.old.forEach((o) => o.destroy()); this.canvas.remove(); this.dev.destroy(); }
}
