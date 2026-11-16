// Procedural puff atlas (SPEC §22.1): 2 × 2 variants of a soft radial falloff broken up by fBm value noise, generated
// at startup. No asset, no license. White RGB with the shape in alpha; every edge pixel is fully transparent, so a
// particle never shows a hard square.

export const ATLAS_TILES = 2;

export function valueNoise(seed: number) {
  const lattice = (x: number, y: number): number => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const fade = (t: number): number => t * t * (3 - 2 * t);
  return (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = fade(x - x0);
    const fy = fade(y - y0);
    const a = lattice(x0, y0);
    const b = lattice(x0 + 1, y0);
    const c = lattice(x0, y0 + 1);
    const d = lattice(x0 + 1, y0 + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

export function fbm(noise: (x: number, y: number) => number, x: number, y: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < 4; o++) {
    sum += amp * noise(x * f, y * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return sum / 0.9375;
}

/** Alpha of one variant at (u, v) in [0, 1]². */
function puffAlpha(noise: (x: number, y: number) => number, u: number, v: number, variant: number): number {
  const dx = u * 2 - 1;
  const dy = v * 2 - 1;
  const r = Math.hypot(dx, dy);
  const n = fbm(noise, u * 3.2 + variant * 7.1, v * 3.2 + variant * 3.7);
  const edge = r + (n - 0.5) * 0.45;
  const falloff = 1 - Math.min(1, Math.max(0, (edge - 0.15) / 0.75));
  const shaped = falloff * falloff * (3 - 2 * falloff);
  const density = 0.55 + 0.45 * fbm(noise, u * 6.5 + variant * 11.3, v * 6.5 - variant * 5.9);
  // Hard zero near the tile border (no square sprites even with heavy noise).
  const border = 1 - Math.min(1, Math.max(0, (r - 0.88) / 0.1));
  return Math.min(1, shaped * density * border * 1.15);
}

/** RGBA pixels of the atlas (`tile` px per variant): deterministic for a seed. */
export function puffAtlasPixels(tile = 128, seed = 7): Uint8Array {
  const size = tile * ATLAS_TILES;
  const out = new Uint8Array(size * size * 4);
  const noise = valueNoise(seed);
  for (let variant = 0; variant < ATLAS_TILES * ATLAS_TILES; variant++) {
    const ox = (variant % ATLAS_TILES) * tile;
    const oy = Math.floor(variant / ATLAS_TILES) * tile;
    for (let y = 0; y < tile; y++) {
      for (let x = 0; x < tile; x++) {
        const a = puffAlpha(noise, (x + 0.5) / tile, (y + 0.5) / tile, variant);
        const i = ((oy + y) * size + ox + x) * 4;
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
        out[i + 3] = Math.round(a * 255);
      }
    }
  }
  return out;
}

/** Alpha profile across a stink line (u in [0, 1] across the width): a soft core, transparent edges. */
export function lineAlpha(u: number): number {
  const d = Math.abs(u * 2 - 1);
  return Math.max(0, 1 - d * d) ** 1.5;
}
