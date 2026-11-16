// Procedural wisp texture (P5, SPEC §22.4d): one elongated, soft strand of smoke at close-up resolution (128 × 256),
// generated at startup like the puff atlas (no asset, no license). White RGB with the shape in alpha: a soft core
// across the width, tapering ends along the length, broken into fine lengthwise streaks by stretched fBm noise. Every
// border pixel is fully transparent, so a strand never shows a hard edge.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat } from 'three';
import { fbm, valueNoise } from '../puffTexture.ts';

export const WISP_TEX_WIDTH = 128;
export const WISP_TEX_HEIGHT = 256;

/** Alpha at (u across, v along) in [0, 1]². */
export function wispAlpha(noise: (x: number, y: number) => number, u: number, v: number): number {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  // Streaks run along the strand: the noise is stretched 6× along v.
  const streak = fbm(noise, u * 7.5, v * 1.25);
  const wobble = (fbm(noise, v * 2.2 + 3.1, 0.5) - 0.5) * 0.35;
  const across = Math.abs(x + wobble * (1 - Math.abs(y)));
  const core = Math.max(0, 1 - across * across) ** 1.6;
  const ends = Math.max(0, 1 - y * y) ** 1.2;
  const density = 0.45 + 0.55 * streak;
  const border = Math.min(1, Math.max(0, (1 - Math.max(Math.abs(x), Math.abs(y))) / 0.06));
  return Math.min(1, core * ends * density * border * 1.25);
}

/** RGBA pixels of the wisp texture (deterministic for a seed). */
export function wispPixels(width = WISP_TEX_WIDTH, height = WISP_TEX_HEIGHT, seed = 11): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const noise = valueNoise(seed);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = Math.round(wispAlpha(noise, (x + 0.5) / width, (y + 0.5) / height) * 255);
    }
  }
  return out;
}

let texture: DataTexture | null = null;

/** The shared wisp texture (created once). */
export function wispTexture(): DataTexture {
  if (texture) return texture;
  texture = new DataTexture(wispPixels(), WISP_TEX_WIDTH, WISP_TEX_HEIGHT, RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
