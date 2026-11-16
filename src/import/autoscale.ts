// Auto-scale and floor placement of imported models (SPEC §12, B16). Pure (unit-tested).
// "Auto-scale to a sensible size" (on by default) fits the model's longest side into a size guessed from its name
// ("chair" → 0.9 m, "mug" → 0.1 m) or else into 0.5–2 m. Files often use centimeters or millimeters (FBX, OBJ
// exports), so the raw size is first read in the unit that gives a plausible object; glTF is meters by spec, so a
// glTF whose size is already plausible keeps its real size. The model lands on the floor in front of the camera.
import type { ImportedModelFormat, Vec3 } from '../document/types.ts';

/** Longest side in meters by keyword (whole words, singular or plural), most specific first. */
const SIZE_GUESSES: ReadonlyArray<readonly [RegExp, number]> = [
  [/\b(ring|coin|key|dice|die|button|earring)s?\b/, 0.03],
  [/\b(mug|cup|glass|egg|apple|orange|banana|donut|doughnut|muffin|cupcake|lemon|ball|remote|phone|smartphone|mouse)s?\b/, 0.12],
  [/\b(bottle|can|vase|candle|book|shoe|sneaker|boot|hat|cap|teapot|kettle|toaster|plate|bowl|duck|rubber ?duck|toy|figurine|statue)s?\b/, 0.3],
  [/\b(laptop|keyboard|pillow|cushion|basket|bag|backpack|box|crate|helmet|guitar ?case|speaker|plant|pot|cat|dog|lamp ?shade)s?\b/, 0.5],
  [/\b(chair|stool|nightstand|side ?table|armchair|monitor|television|tv|trash ?can|bin|suitcase|guitar)s?\b/, 0.9],
  [/\b(table|desk|cabinet|dresser|bench|floor ?lamp|lamp|plant ?pot|tree|bike|bicycle|shelf|bookshelf|bookcase|fridge|refrigerator|door|mirror)s?\b/, 1.4],
  [/\b(sofa|couch|bed|wardrobe|piano|car|boat|canoe|kayak|horse)s?\b/, 2.1],
];

/** The longest side a model's name suggests, or null. */
export function guessSizeFromName(name: string): number | null {
  const lower = name.toLowerCase().replace(/[_\-.]+/g, ' ');
  for (const [pattern, size] of SIZE_GUESSES) if (pattern.test(lower)) return size;
  return null;
}

/** Plausible longest side of a real object in meters. */
const PLAUSIBLE: readonly [number, number] = [0.02, 4];
/** Candidate file units (meters per unit): meters, centimeters, millimeters, inches, decimeters. */
const UNITS = [1, 0.01, 0.001, 0.0254, 0.1] as const;
export const FALLBACK_RANGE: readonly [number, number] = [0.5, 2];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Rounds to 4 significant digits (stable, readable transforms). */
function round4(v: number): number {
  if (v === 0) return 0;
  const digits = 3 - Math.floor(Math.log10(Math.abs(v)));
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * The uniform scale that gives a model of `size` (file units at scale 1) a sensible size. Returns 1 when the size
 * is degenerate.
 */
export function autoScaleFor(size: Vec3, name: string, format: ImportedModelFormat): number {
  const longest = Math.max(...size.map((v) => Math.abs(v)));
  if (!Number.isFinite(longest) || longest <= 1e-9) return 1;
  const guess = guessSizeFromName(name);
  if (guess !== null) return round4(guess / longest);
  const inRange = (meters: number): boolean => meters >= PLAUSIBLE[0] && meters <= PLAUSIBLE[1];
  // glTF is in meters by spec: keep a plausible real size.
  if ((format === 'glb' || format === 'gltf') && inRange(longest)) return 1;
  const unit = UNITS.find((u) => inRange(longest * u)) ?? 1;
  const target = clamp(longest * unit, FALLBACK_RANGE[0], FALLBACK_RANGE[1]);
  return round4(target / longest);
}

/** B17: plausible standing heights of an imported character (meters; cartoon characters can be small). */
const HUMAN_RANGE: readonly [number, number] = [0.5, 2.6];
const HUMAN_DEFAULT = 1.7;

/**
 * B17 (SPEC §12): the uniform scale of an imported humanoid: its height (Y) read in the first file unit that gives a
 * plausible person (meters, centimeters, millimeters, inches, decimeters), else scaled to 1.7 m.
 */
export function humanoidScaleFor(size: Vec3): number {
  const height = Math.abs(size[1]);
  if (!Number.isFinite(height) || height <= 1e-9) return 1;
  const unit = UNITS.find((u) => height * u >= HUMAN_RANGE[0] && height * u <= HUMAN_RANGE[1]);
  return round4(unit !== undefined ? unit : HUMAN_DEFAULT / height);
}

/** Room bounds on the floor plane (centred on the origin): new imports stay this far inside the walls. */
export interface FloorBounds {
  width: number;
  depth: number;
}

const WALL_MARGIN = 0.35;
const MIN_DISTANCE = 1.2;
const MAX_DISTANCE = 6;
const DEFAULT_DISTANCE = 2.5;

/**
 * A floor spot in front of the camera: where its view ray meets the floor (between 1.2 and 6 m away), else 2.5 m
 * ahead along the floor. Clamped inside the room when there is one. Y is 0 (the floor).
 */
export function floorSpotInFront(camera: Vec3, forward: Vec3, room: FloorBounds | null): Vec3 {
  const [cx, cy, cz] = camera;
  const [fx, fy, fz] = forward;
  const flat = Math.hypot(fx, fz);
  let x: number;
  let z: number;
  const t = fy < -1e-3 ? -cy / fy : Number.POSITIVE_INFINITY;
  const along = Number.isFinite(t) ? t * flat : Number.POSITIVE_INFINITY;
  if (flat < 1e-6) {
    // Looking straight down: right below the camera.
    x = cx;
    z = cz;
  } else if (along >= MIN_DISTANCE && along <= MAX_DISTANCE) {
    x = cx + fx * t;
    z = cz + fz * t;
  } else {
    const d = clamp(Number.isFinite(along) ? along : DEFAULT_DISTANCE, MIN_DISTANCE, DEFAULT_DISTANCE);
    x = cx + (fx / flat) * d;
    z = cz + (fz / flat) * d;
  }
  if (room) {
    const hx = Math.max(0, room.width / 2 - WALL_MARGIN);
    const hz = Math.max(0, room.depth / 2 - WALL_MARGIN);
    x = clamp(x, -hx, hx);
    z = clamp(z, -hz, hz);
  }
  return [Math.round(x * 100) / 100, 0, Math.round(z * 100) / 100];
}
