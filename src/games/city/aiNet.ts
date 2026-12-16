/** The building blocks of the AI city look (aiCity.ts): convolutions as WebGPU compute shaders, with no libraries. */
export interface Layer { n: string; o: number; i: number; k: number; w: number; b: number }

/** One convolution. `relu`: rectify its input. `add`: a buffer added to its result. `rect`: rectify the result. */
const each = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join(' ');
/** How many groups of four outputs one thread works out: more threads side by side, less waiting in a row. */
export const groups = (O: number) => { for (const g of [7, 4, 3, 2]) if (O % g === 0) return g; return 1; };
export const conv = (l: Layer, W: number, H: number, relu: boolean, add: boolean, rect: boolean) => {
  const I = l.i / 4, O = l.o / 4, K = l.k, s2 = K === 2, w = s2 ? W * 2 : W, h = s2 ? H * 2 : H, G = groups(O);
  return `enable f16;
@group(0) @binding(0) var<storage, read> x: array<vec4<f16>>;
@group(0) @binding(1) var<storage, read> wt: array<mat4x4<f16>>;
@group(0) @binding(2) var<storage, read> bias: array<vec4<f16>>;
@group(0) @binding(3) var<storage, read_write> y: array<vec4<f16>>;
${add ? '@group(0) @binding(4) var<storage, read> sk: array<vec4<f16>>;' : ''}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= ${W}u || g.y >= ${H}u) { return; }
  let z = i32(g.z) * ${G};
  ${each(G, (o) => `var a${o} = bias[z + ${o}]${add ? ` + sk[(g.y * ${W}u + g.x) * ${O}u + u32(z) + ${o}u]` : ''};`)}
  for (var t = 0; t < ${K * K}; t++) {
    let p = vec2<i32>(g.xy)${s2 ? ' * 2' : ''} + vec2(t % ${K}, t / ${K})${K === 3 ? ' - 1' : ''};
    if (p.x < 0 || p.y < 0 || p.x >= ${w} || p.y >= ${h}) { continue; }
    let at = (p.y * ${w} + p.x) * ${I};
    ${each(G, (o) => `let w${o} = ((z + ${o}) * ${K * K} + t) * ${I};`)}
    for (var i = 0; i < ${I}; i++) {
      let v = ${relu ? 'max(x[at + i], vec4<f16>())' : 'x[at + i]'};
      ${each(G, (o) => `a${o} += wt[w${o} + i] * v;`)}
    }
  }
  let q = (g.y * ${W}u + g.x) * ${O}u + u32(z);
  ${each(G, (o) => `y[q + ${o}u] = ${rect ? `max(a${o}, vec4<f16>())` : `a${o}`};`)}
}`;
};

/** A triangle over the whole picture. */
export const FULL = `struct V { @builtin(position) p: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let q = vec2(f32((i << 1u) & 2u), f32(i & 2u)); return V(vec4(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0), q); }`;
