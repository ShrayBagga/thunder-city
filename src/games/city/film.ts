/**
 * How everything lit in the game is printed: the film curve it always had, then a little more between dark and light,
 * warm light and cool shade, as the photos of the streets are (GRADE in sunlight.ts), so that cars, people and rooms
 * stand in the same picture as the street.
 */
import * as THREE from 'three';

const PLAIN = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const PRINT = `vec3 CustomToneMapping( vec3 color ) {
  vec3 k = sqrt( clamp( ACESFilmicToneMapping( color ), 0.0, 1.0 ) );
  float l = dot( k, vec3( 0.3, 0.59, 0.11 ) );
  k = mix( vec3( l ), k, 1.1 ) * mix( vec3( 0.975, 1.0, 1.02 ), vec3( 1.025, 1.0, 0.955 ), smoothstep( 0.3, 0.8, l ) );
  k = clamp( k, 0.0, 1.0 );
  k = mix( k, k * k * ( 3.0 - 2.0 * k ), 0.25 );
  return k * k;
}`;

/** Prints what this renderer draws that way. (Before its first picture: the shaders are made with it.) */
export function film(gl: THREE.WebGLRenderer) {
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  if (C.tonemapping_pars_fragment.includes(PLAIN)) C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(PLAIN, PRINT);
  gl.toneMapping = C.tonemapping_pars_fragment.includes(PRINT) ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
}

/**
 * The picture's colours, over everything in it (the photos of the streets too): in daylight a little darker, with more
 * between dark and light, and a thin orange layer that turns the middle tones golden and leaves black and white be.
 * Indoors and at night the light has its own colour, so only a touch of it. `sun`: 0 (night, indoors) to 1 (daylight).
 */
export const LAYER = 'rgb(255, 120, 0)';
export function look(sun: number): { filter: string; layer: number } {
  const k = Math.round(Math.min(1, Math.max(0, sun)) * 20) / 20, at = (a: number, b: number) => (a + (b - a) * k).toFixed(3);
  return { filter: `brightness(${at(1, 0.91)}) contrast(${at(1.06, 1.14)}) saturate(${at(1.1, 0.87)})`, layer: +at(0.1, 0.32) };
}
