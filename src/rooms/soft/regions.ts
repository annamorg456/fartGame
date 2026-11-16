// Soft regions of furniture (SPEC §43.8, QR8): which parts of a piece give way under a body, and how much. Seat
// cushions, back cushions, the padded arms of the couch, the mattress and the duvet on it, pillows and the bean bag
// are soft; frames, legs, bases and every rigid prop stay rigid. The pipeline joins each piece's meshes per material
// (the couch's fabric is one mesh), so a region is a material plus an asset-space box (Y up, front +Z, from the
// builders in asset-pipeline/blender/furniture and props) with a soft border and a rise band that keeps a cushion's
// bottom on its base. Computed at load time per vertex (deviation, like FLESH1's regions: no soft_furniture.py bake).
// Pure: no three.js.

export type Vec3 = [number, number, number];

export type SoftKind = 'cushion' | 'backCushion' | 'upholstery' | 'mattress' | 'duvet' | 'pillow' | 'beanbag';

export interface SoftRegion {
  kind: SoftKind;
  /** GLB material names the region applies to; absent = every material. */
  materials?: readonly string[];
  /** Box in asset space; absent = the whole mesh. */
  min?: Vec3;
  max?: Vec3;
  /** Soft border inside the box (m): the mask ramps from 0 at the box face to 1 this far in. */
  border?: number;
  /** Height band (asset y): rigid below the first value, fully soft above the second. */
  rise?: [number, number];
  /** 0–1: how much the region gives way. */
  softness: number;
  /** Longest triangle edge after tessellation (m); absent = the kind's default. 0 = no tessellation. */
  edge?: number;
}

export interface SoftProfile {
  regions: readonly SoftRegion[];
}

/** Deepest dent of each kind at softness 1 (m). */
export const KIND_DEPTH: Readonly<Record<SoftKind, number>> = {
  cushion: 0.11, backCushion: 0.07, upholstery: 0.03, mattress: 0.08, duvet: 0.08, pillow: 0.1, beanbag: 0.18,
};

/** How far a seated (or lying) neutral body sinks at softness 1 (m), before its weight factor. */
export const KIND_SINK: Readonly<Record<SoftKind, number>> = {
  cushion: 0.045, backCushion: 0.02, upholstery: 0.012, mattress: 0.03, duvet: 0.03, pillow: 0.035, beanbag: 0.09,
};

/** Recovery speed after the body leaves (1 = the default 4 s window; a bean bag keeps its hollow longer). */
export const KIND_RECOVERY: Readonly<Record<SoftKind, number>> = {
  cushion: 1, backCushion: 1.2, upholstery: 1.5, mattress: 0.9, duvet: 0.9, pillow: 0.7, beanbag: 0.35,
};

/**
 * Default tessellation edge per kind (m). QR12: coarser than QR8's first values (cushion 0.035, back cushion 0.045,
 * upholstery 0.05) where the dent is shallow or wide: the couch went from 2.4k to 41.6k vertices; seat cushions keep a
 * fine grid for the glute and thigh dents, back cushions and arms (1–2 cm sinks) need less.
 */
const KIND_EDGE: Readonly<Record<SoftKind, number>> = {
  cushion: 0.04, backCushion: 0.06, upholstery: 0.07, mattress: 0.055, duvet: 0.055, pillow: 0.035, beanbag: 0.04,
};

/**
 * Couch (pieces.py `couch`, 2.1 × 0.92 m): three seat cushions 0.30–0.45 m high from z −0.245 to 0.455, three back
 * cushions tilted 9° around z −0.17, arms 0.17 m wide with tops at 0.62 m.
 */
const COUCH: SoftProfile = {
  regions: [
    { kind: 'cushion', materials: ['fabric'], min: [-0.885, 0.28, -0.26], max: [0.885, 0.5, 0.47], border: 0.015, rise: [0.32, 0.42], softness: 1 },
    { kind: 'backCushion', materials: ['fabric'], min: [-0.885, 0.44, -0.36], max: [0.885, 0.9, -0.02], border: 0.015, softness: 0.8 },
    { kind: 'upholstery', materials: ['fabric'], min: [0.87, 0.5, -0.47], max: [1.06, 0.66, 0.47], border: 0.02, rise: [0.52, 0.6], softness: 0.6 },
    { kind: 'upholstery', materials: ['fabric'], min: [-1.06, 0.5, -0.47], max: [-0.87, 0.66, 0.47], border: 0.02, rise: [0.52, 0.6], softness: 0.6 },
  ],
};

/**
 * Double bed (bedroom.py `bed`): mattress 1.6 × 2.0 m from 0.32 to 0.54 m (sheet), the baked duvet on it, two pillows
 * 0.68 × 0.46 m around z −0.71 (head at −z), 0.55–0.76 m high.
 */
const BED: SoftProfile = {
  regions: [
    { kind: 'mattress', materials: ['sheet'], min: [-0.81, 0.3, -1.01], max: [0.81, 0.6, 1.01], border: 0.03, rise: [0.4, 0.52], softness: 0.85 },
    { kind: 'duvet', materials: ['duvet'], min: [-0.84, 0.48, -1.01], max: [0.84, 0.8, 1.05], border: 0.03, rise: [0.5, 0.56], softness: 0.85 },
    { kind: 'pillow', materials: ['pillows'], min: [-0.78, 0.5, -1.0], max: [0.78, 0.85, -0.42], rise: [0.58, 0.68], softness: 1 },
  ],
};

/** Bean bag (seats.py `bean_bag`): one soft sphere-ish sack, rigid only where it rests on the floor. */
const BEAN_BAG: SoftProfile = {
  regions: [{ kind: 'beanbag', rise: [0.03, 0.2], softness: 1 }],
};

/** Throw pillows (Poly Haven, CC0): two loose pillows. */
const THROW_PILLOWS: SoftProfile = {
  regions: [{ kind: 'pillow', rise: [0, 0.06], softness: 1, edge: 0 }],
};

/** Padded parts of other seats: the shoe bench's cushion, the gaming chair's and office chair's upholstery. */
const PADDED = (material: string, softness: number): SoftProfile => ({
  regions: [{ kind: 'upholstery', materials: [material], softness, edge: 0.04 }],
});

const PROFILES: Readonly<Record<string, SoftProfile>> = {
  'furniture.couch_3seat': COUCH,
  'furniture.bed_double': BED,
  'prop.bean_bag': BEAN_BAG,
  'furniture.throw_pillows_01': THROW_PILLOWS,
  'prop.shoe_bench': PADDED('cushion', 0.7),
  'prop.gaming_chair': PADDED('upholstery', 0.6),
  'prop.office_chair': PADDED('fabric', 0.5),
};

/** The soft profile of an asset, or null for rigid pieces (everything not listed). */
export function softProfileFor(assetId: string): SoftProfile | null {
  return PROFILES[assetId] ?? null;
}

/** Asset ids with soft parts (tests, the Test scene). */
export const SOFT_ASSETS: readonly string[] = Object.keys(PROFILES);

const smoothstep = (a: number, b: number, x: number): number => {
  if (b <= a) return x >= b ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** True when the region covers this material (and, with a box, when `p` lies in it: no border, no rise). */
export function regionApplies(region: SoftRegion, material: string): boolean {
  return !region.materials || region.materials.includes(material);
}

/** True when an asset-space box [lo, hi] overlaps the region's box (or the region has none). */
export function regionOverlaps(region: SoftRegion, lo: Vec3, hi: Vec3): boolean {
  if (!region.min || !region.max) return true;
  for (let k = 0; k < 3; k++) if (hi[k]! < region.min[k]! || lo[k]! > region.max[k]!) return false;
  return true;
}

/** The region's mask at an asset-space point (0–1, before softness): box border fade × rise band. */
export function regionMask(region: SoftRegion, p: Vec3): number {
  let w = 1;
  if (region.min && region.max) {
    const border = region.border ?? 0;
    for (let k = 0; k < 3; k++) {
      const lo = region.min[k]!;
      const hi = region.max[k]!;
      const x = p[k]!;
      if (x < lo || x > hi) return 0;
      if (border > 0) w *= smoothstep(lo, lo + border, x) * (1 - smoothstep(hi - border, hi, x));
    }
  }
  if (region.rise) w *= smoothstep(region.rise[0], region.rise[1], p[1]);
  return w;
}

/** Tessellation edge of a region (m; 0 = none). */
export const regionEdge = (region: SoftRegion): number => region.edge ?? KIND_EDGE[region.kind];

export interface VertexSoftness {
  /** Deepest dent at this vertex (m, at amount 1): mask × softness × the kind's depth, the strongest region. */
  limit: number;
  /** 0–1: mask × softness of that region (the bulge scale). */
  soft: number;
  kind: SoftKind | null;
}

/** Softness of one vertex of a mesh with material `material` at asset-space point `p`. */
export function vertexSoftness(profile: SoftProfile, material: string, p: Vec3): VertexSoftness {
  let limit = 0;
  let soft = 0;
  let kind: SoftKind | null = null;
  for (const region of profile.regions) {
    if (!regionApplies(region, material)) continue;
    const m = regionMask(region, p) * region.softness;
    if (m <= 0) continue;
    const l = m * KIND_DEPTH[region.kind];
    if (l > limit) {
      limit = l;
      soft = m;
      kind = region.kind;
    }
  }
  return { limit, soft, kind };
}

/**
 * What supports a body at an asset-space point (the surface point of an anchor): the softest region whose box holds
 * it (searched 3 cm below the point so the top of a cushion counts), with its softness. Null on rigid spots.
 */
export function supportAt(profile: SoftProfile, p: Vec3): { kind: SoftKind; softness: number } | null {
  let best: { kind: SoftKind; softness: number } | null = null;
  const probe: Vec3 = [p[0], p[1] - 0.03, p[2]];
  for (const region of profile.regions) {
    // The duvet rides on the mattress: the mattress decides how deep a body sinks.
    if (region.kind === 'duvet' || region.kind === 'pillow') continue;
    const inBox = !region.min || !region.max || [0, 1, 2].every((k) => probe[k]! >= region.min![k]! - 0.02 && probe[k]! <= region.max![k]! + 0.04);
    if (!inBox) continue;
    const s = region.softness * (region.rise ? Math.max(0.5, smoothstep(region.rise[0], region.rise[1], probe[1])) : 1);
    if (!best || s * KIND_SINK[region.kind] > best.softness * KIND_SINK[best.kind]) best = { kind: region.kind, softness: s };
  }
  return best;
}

/** The pillow region of a profile (heads sink into it), or null. */
export function pillowRegion(profile: SoftProfile): SoftRegion | null {
  return profile.regions.find((r) => r.kind === 'pillow' && r.min && r.max) ?? null;
}

/** Per-prop settings (`PropEntity.soft`): on/off and an amount 0–2 (absent = on, 1). */
export interface SoftSettings {
  enabled: boolean;
  amount: number;
}

export const DEFAULT_SOFT: Readonly<SoftSettings> = { enabled: true, amount: 1 };
export const SOFT_AMOUNT_MAX = 2;

/** The effective settings of a prop (defaults filled in, amount clamped). */
export function softSettingsOf(prop: { soft?: Partial<SoftSettings> | undefined }): SoftSettings {
  const raw = prop.soft;
  const amount = Number.isFinite(raw?.amount) ? Math.min(SOFT_AMOUNT_MAX, Math.max(0, raw!.amount!)) : DEFAULT_SOFT.amount;
  return { enabled: raw?.enabled ?? DEFAULT_SOFT.enabled, amount };
}

/** The amount a prop gives way with (0 when off). */
export const softAmountOf = (prop: { soft?: Partial<SoftSettings> | undefined }): number => {
  const s = softSettingsOf(prop);
  return s.enabled ? s.amount : 0;
};
