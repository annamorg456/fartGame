// Toon shading math (ANIME3, SPEC §46.3, §46.4): the CPU side of the shared toon uniforms. The highlight is a
// hard-edged spot of the key light (N·H above a threshold set by its size), cast shadows go through the ramp with
// their own edge (the shadow softness), glossy props get the highlight, the key's shadow bias follows its texel size,
// and "Match background" takes the ambient from the room's lighting preset. Pure, React-free.

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/**
 * Pure: the N·H range [lo, hi] of the toon highlight's edge. The spot's half-angle grows with its size (size 1 = 90°,
 * the whole lit side); the edge widens with the ramp's edge softness (0 = a crisp spot).
 */
export function highlightEdges(size: number, edgeSoftness: number): [number, number] {
  const threshold = Math.cos(clamp01(size) * Math.PI / 2);
  const width = Math.max(1e-4, (1 - threshold) * (0.08 + 0.5 * clamp01(edgeSoftness)));
  return [Math.max(0, threshold - width), Math.min(1, threshold + width)];
}

/** Pure: whether a point with this N·H shows the highlight (above the edge's midpoint). */
export function inHighlight(nDotH: number, size: number, edgeSoftness: number): boolean {
  const [lo, hi] = highlightEdges(size, edgeSoftness);
  return nDotH >= (lo + hi) / 2;
}

/**
 * Pure: the shadow-factor range [lo, hi] that a cast shadow is thresholded with (§46.4 "shadow softness"): 0 = a hard
 * shadow edge, 1 = the shadow map's own soft edge.
 */
export function shadowEdge(softness: number): [number, number] {
  const w = 0.02 + 0.48 * clamp01(softness);
  return [0.5 - w, 0.5 + w];
}

/**
 * Pure: how much of the toon highlight a prop or furniture material gets (§46.3: glossy = roughness < 0.4; a short
 * fade around it so a slider does not pop). Lambert materials have no roughness (null): no highlight.
 */
export function glossOf(roughness: number | null, shininess: number | null = null): number {
  if (roughness !== null && Number.isFinite(roughness)) return clamp01((0.45 - roughness) / 0.1);
  if (shininess !== null && Number.isFinite(shininess)) return clamp01((shininess - 20) / 20);
  return 0;
}

/**
 * Pure: the key light's shadow bias for toon bands (no acne on the hard edges): a normal bias of about two shadow
 * texels (world size of the fitted shadow camera over the map size) and a small constant depth bias.
 */
export function toonShadowBias(halfExtent: number, mapSize: number): { bias: number; normalBias: number } {
  const texel = (2 * Math.max(0.1, Number.isFinite(halfExtent) ? halfExtent : 4)) / Math.max(256, mapSize);
  return { bias: -0.0002, normalBias: Math.min(0.08, Math.max(0.006, texel * 2)) };
}

export interface AmbientColors {
  sky: string;
  ground: string;
  /** Multiplies the ambient strength setting. */
  strength: number;
}

function parseHex(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return Number.isFinite(n) && /^#[0-9a-fA-F]{6}$/.test(hex) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255];
}

function toHex(rgb: readonly number[]): string {
  return `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(a: string, b: string, t: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex(x.map((v, i) => v + ((y[i] ?? v) - v) * t));
}

/**
 * Pure: the ambient's sky and ground (§46.4 "Match background"). With a lighting backdrop (the room preset's tint and
 * brightness) the sky leans to its tint and the ambient dims with it (Night is a dim blue fill); without one, or with
 * Match off, the settings' own colours at full strength.
 */
export function matchedAmbient(match: boolean, sky: string, ground: string,
  backdrop: { tint: string; brightness: number } | null): AmbientColors {
  if (!match || !backdrop) return { sky, ground, strength: 1 };
  const brightness = Number.isFinite(backdrop.brightness) ? backdrop.brightness : 1;
  const tinted = mixHex(sky, backdrop.tint, 0.65);
  return { sky: tinted, ground: mixHex(ground, tinted, 0.3), strength: Math.min(1.2, Math.max(0.3, brightness)) };
}
