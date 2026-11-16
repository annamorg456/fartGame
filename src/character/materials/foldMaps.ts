// Static drape folds (CLOTH3, SPEC §40.6): the fold layer under QR9's dynamic wrinkles. Per garment geometry a fold
// field is baked once at load (deterministic, cached per shared geometry, carried by SMOOTH1 like every attribute):
// per vertex a fold phase (in cycles: the ridges are the integer lines of it) and a weight (0–1). The shader draws the
// height per pixel from the phase with the fabric's profile (foldShader.ts), so folds stay sharp at any distance and
// never depend on the garment's UV layout. Sources, placed from the body's rest joints and the garment's own geometry:
// - compression folds: rings around the waist (stronger at the sides and the small of the back), inner elbows, and
//   behind the knees (wavy rows: a honeycomb on denim);
// - fans: radial folds from the armpits and from the crotch, pull lines from the bust apex toward the armpit, drape
//   lines hanging from the shoulders, jeans whiskers from the fly across the upper thighs, vertical drape below the hips
//   on skirts, dresses and coats.
// Each source's weight fades to zero at its edges; where two sources compete the weaker one wins nothing and the
// winner fades (no interpolation of unrelated phases across a triangle). The weight follows the fabric's slack: the
// rest gap to the body (CLOTH2's ease), so a tight piece barely folds and a loose one folds fully. Fabric strength and
// sharpness come from the look (FOLD_FABRICS). Pure.
import type { FabricId } from './garmentLook.ts';

type Vec3 = [number, number, number];

export type FoldSource = 'waist' | 'armpit' | 'elbow' | 'crotch' | 'knee' | 'bust' | 'shoulder' | 'whiskers' | 'drape';

export interface FoldSpec {
  sources: readonly FoldSource[];
  /** Wavy rows behind the knees (denim's honeycomb). */
  honeycomb?: boolean;
  /** Scales every weight (0–1.5). */
  strength?: number;
}

/** Fold sources per garment id (manifest id without `garment.`); others by category. */
const SPECS: Readonly<Record<string, FoldSpec>> = {
  tshirt: { sources: ['waist', 'armpit', 'bust'] },
  polo: { sources: ['waist', 'armpit', 'bust'] },
  tank: { sources: ['waist', 'bust'], strength: 0.8 },
  crop_top: { sources: ['armpit', 'bust'], strength: 0.8 },
  shirt: { sources: ['waist', 'armpit', 'elbow', 'bust', 'shoulder'] },
  blouse: { sources: ['waist', 'armpit', 'elbow', 'bust', 'shoulder'] },
  hoodie: { sources: ['waist', 'armpit', 'elbow', 'bust', 'shoulder'] },
  sweater: { sources: ['waist', 'armpit', 'elbow', 'bust'] },
  cardigan: { sources: ['waist', 'armpit', 'elbow', 'shoulder'] },
  jacket: { sources: ['armpit', 'elbow', 'waist'], strength: 0.85 },
  coat: { sources: ['armpit', 'elbow', 'waist', 'drape'], strength: 0.9 },
  jeans: { sources: ['crotch', 'knee', 'whiskers'], honeycomb: true },
  trousers: { sources: ['crotch', 'knee'] },
  sweatpants: { sources: ['crotch', 'knee'], strength: 1.1 },
  shorts: { sources: ['crotch'] },
  skirt: { sources: ['drape'] },
  dress: { sources: ['waist', 'armpit', 'bust', 'drape'] },
  sundress: { sources: ['bust', 'drape'] },
  jumpsuit: { sources: ['waist', 'armpit', 'crotch', 'knee', 'bust'] },
  overalls: { sources: ['crotch', 'knee'] },
};

const BY_CATEGORY: Readonly<Record<string, FoldSpec>> = {
  top: { sources: ['waist', 'armpit', 'elbow', 'bust'] },
  bottom: { sources: ['crotch', 'knee'] },
  full: { sources: ['waist', 'armpit', 'bust', 'drape'] },
  outer: { sources: ['armpit', 'elbow', 'waist', 'shoulder'] },
};

const NO_FOLDS: FoldSpec = { sources: [] };

/** The fold sources of a garment; swimwear, footwear and accessories get none. */
export function foldSpec(assetId: string, category?: string): FoldSpec {
  const id = assetId.startsWith('garment.') ? assetId.slice('garment.'.length) : assetId;
  if (id.startsWith('swim') || id.startsWith('bikini')) return NO_FOLDS;
  return SPECS[id] ?? (category ? BY_CATEGORY[category] : undefined) ?? NO_FOLDS;
}

/** How a fabric folds (CLOTH3 step 2/3/6): crisp cotton, soft knit, stiff denim, liquid satin. */
export interface FoldFabric {
  /** Fold height at weight 1 (m); a fold of 4–5 cm wants 8–14 mm to slope visibly (≈ 25–35° at weight 0.5). */
  height: number;
  /** Ridge profile exponent: 1 = soft sine, > 2 = crisp narrow ridges with broad valleys, < 1 = liquid round folds. */
  sharp: number;
  /** Darkening of fold valleys (cavity from the height, 0–0.3). */
  cavity: number;
  /** Denim wear: lighter fold ridges, hems and seams (0–0.3). */
  wear: number;
  /** Satin: anisotropic sheen along the folds (three's anisotropy, 0–1). */
  aniso: number;
  /** Scale of QR9's dynamic wrinkle height on this fabric. */
  wrinkle: number;
  /** How much the static folds deepen while the nearby joint bends (× QR9's joint amount). */
  deepen: number;
  /** Rib relief in hem bands (rib cuffs, collars and waistbands; 0 = none). */
  rib: number;
}

const LYCRA: FoldFabric = { height: 0.0027, sharp: 1, cavity: 0.04, wear: 0, aniso: 0, wrinkle: 0.45, deepen: 0.5, rib: 0.3 };

export const FOLD_FABRICS: Readonly<Record<FabricId, FoldFabric>> = {
  cotton: { height: 0.0102, sharp: 2.2, cavity: 0.16, wear: 0, aniso: 0, wrinkle: 1, deepen: 0.9, rib: 0.7 },
  jersey: { height: 0.009, sharp: 1.2, cavity: 0.12, wear: 0, aniso: 0, wrinkle: 0.9, deepen: 0.8, rib: 1 },
  denim: { height: 0.0126, sharp: 2.8, cavity: 0.18, wear: 0.22, aniso: 0, wrinkle: 1.15, deepen: 0.7, rib: 0 },
  leather: { height: 0.0108, sharp: 1.8, cavity: 0.2, wear: 0, aniso: 0, wrinkle: 0.8, deepen: 0.6, rib: 0 },
  satin: { height: 0.0114, sharp: 0.75, cavity: 0.08, wear: 0, aniso: 0.6, wrinkle: 1, deepen: 1, rib: 0 },
  wool: { height: 0.0114, sharp: 1, cavity: 0.14, wear: 0, aniso: 0, wrinkle: 0.7, deepen: 0.8, rib: 1.4 },
  lycra: LYCRA,
  lycra_shiny: LYCRA,
  wet_look: LYCRA,
  metallic: LYCRA,
  ribbed: { ...LYCRA, height: 0.0033, rib: 1.2 },
  velvet: { height: 0.009, sharp: 1, cavity: 0.18, wear: 0, aniso: 0, wrinkle: 0.8, deepen: 0.8, rib: 0 },
  crinkle: { height: 0.0045, sharp: 1.5, cavity: 0.08, wear: 0, aniso: 0, wrinkle: 0.6, deepen: 0.6, rib: 0 },
};

/** The fold height (relative, 0 valley … 1 ridge) of a phase for a profile exponent (mirrors the GLSL). */
export function foldProfile(phase: number, sharp: number): number {
  const c = 0.5 + 0.5 * Math.cos(2 * Math.PI * phase);
  return Math.pow(c, Math.max(0.3, sharp));
}

export interface FoldInput {
  /** Bind-space positions (3 floats per vertex; Y up, +Z front, +X the body's left). */
  positions: ArrayLike<number>;
  /** Rest joint heads in the same space. */
  joints: Readonly<Record<string, Vec3>>;
  /** Rest gap of each vertex to the body (m), or null (full slack everywhere). */
  gaps: ArrayLike<number> | null;
  spec: FoldSpec;
  /** Pull lines from the bust apex need a bust. */
  female: boolean;
}

export interface FoldField {
  /** Fold phase per vertex (cycles). */
  phase: Float32Array;
  /** Fold weight per vertex (0–1). */
  weight: Float32Array;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 1 inside |x| ≤ a, 0 beyond b. */
const env = (x: number, a: number, b: number): number => 1 - smoothstep(a, b, Math.abs(x));
const TAU = Math.PI * 2;

/** A candidate fold at a point: phase (cycles) and weight. */
interface Candidate {
  phase: number;
  weight: number;
}

/** Slack from the rest gap: a tight piece keeps a quarter of its folds, a loose one all of them. */
export const foldSlack = (gap: number): number => 0.25 + 0.75 * smoothstep(0.002, 0.014, gap);

interface Frame {
  j: (name: string) => Vec3 | null;
  apex: [Vec3 | null, Vec3 | null];
}

const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec3, q: Vec3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const unit = (p: Vec3): Vec3 => {
  const l = Math.hypot(p[0], p[1], p[2]);
  return l > 1e-9 ? [p[0] / l, p[1] / l, p[2] / l] : [0, -1, 0];
};
const cross = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const SIDES = [1, -1] as const;
const side = (s: number): string => (s > 0 ? 'l' : 'r');

/** Rings around a limb joint: the axial coordinate (m) on the flexion side, with a wave around the limb. */
function limbRings(p: Vec3, a: Vec3, b: Vec3, c: Vec3, flex: Vec3 | null, o: {
  reach: number; radius: number; wavelength: number; wave: number; waves: number; minSide: number;
}): Candidate | null {
  const up = unit(sub(b, a));
  const down = unit(sub(c, b));
  const axis = unit([up[0] + down[0], up[1] + down[1], up[2] + down[2]]);
  const rel = sub(p, b);
  const axial = dot(rel, axis);
  if (Math.abs(axial) > o.reach) return null;
  const radial: Vec3 = [rel[0] - axis[0] * axial, rel[1] - axis[1] * axial, rel[2] - axis[2] * axial];
  const r = Math.hypot(radial[0], radial[1], radial[2]);
  if (r > o.radius || r < 1e-6) return null;
  const f = unit(flex ?? [down[0] - axis[0] * dot(down, axis), down[1] - axis[1] * dot(down, axis), down[2] - axis[2] * dot(down, axis)]);
  const s = dot(radial, f) / r;
  const weight = env(axial, o.reach * 0.45, o.reach) * smoothstep(o.minSide, o.minSide + 0.6, s);
  if (weight <= 0) return null;
  const ref = unit(cross(axis, f));
  const around = Math.atan2(dot(radial, ref), dot(radial, f));
  return { phase: (axial + o.wave * Math.sin(o.waves * around)) / o.wavelength, weight };
}

/**
 * A fan of straight folds radiating from `focus` in the plane of the unit axes (`u`, `v`): the phase is the angle
 * from `u` toward `v` × `count` / 2π, kept inside a sector (`center` ± `half` rad) and a radius window.
 */
function fan(p: Vec3, focus: Vec3, u: Vec3, v: Vec3, o: {
  count: number; center: number; half: number; r0: number; r1: number; r2: number; r3: number;
}): Candidate | null {
  const rel = sub(p, focus);
  const x = dot(rel, u);
  const y = dot(rel, v);
  const r = Math.hypot(x, y);
  if (r < o.r0 || r > o.r3) return null;
  const angle = Math.atan2(y, x);
  let d = angle - o.center;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  if (Math.abs(d) > o.half) return null;
  const weight = smoothstep(o.r0, o.r1, r) * (1 - smoothstep(o.r2, o.r3, r)) * env(d, o.half * 0.55, o.half);
  if (weight <= 0) return null;
  // Unwrapped around the sector's centre: continuous inside the sector (it never spans ±π).
  return { phase: (o.center + d) * o.count / TAU, weight };
}

const Y: Vec3 = [0, 1, 0];
const Z: Vec3 = [0, 0, 1];
const NEG_Y: Vec3 = [0, -1, 0];

function candidates(source: FoldSource, p: Vec3, f: Frame, honeycomb: boolean, out: Candidate[]): void {
  const push = (c: Candidate | null, k: number): void => {
    if (c && c.weight > 0) out.push({ phase: c.phase, weight: c.weight * k });
  };
  switch (source) {
    case 'waist': {
      const s1 = f.j('spine_01');
      if (!s1) return;
      const dy = p[1] - s1[1];
      const rx = p[0];
      const rz = p[2] - s1[2];
      if (Math.abs(dy) > 0.1 || Math.hypot(rx, rz) > 0.22) return;
      const theta = Math.atan2(rx, rz);
      const sides = Math.abs(Math.sin(theta));
      const back = Math.max(0, -Math.cos(theta));
      const weight = env(dy, 0.04, 0.09) * env(Math.hypot(rx, rz), 0.17, 0.22) * (0.4 + 0.45 * sides + 0.15 * back);
      const wobble = 0.008 * Math.sin(3 * theta + 0.7) + 0.005 * Math.sin(7 * theta + 1.9);
      push({ phase: (dy + wobble) / 0.045, weight }, 0.8);
      return;
    }
    case 'elbow':
      for (const s of SIDES) {
        const a = f.j(`upperarm_${side(s)}`), b = f.j(`lowerarm_${side(s)}`), c = f.j(`hand_${side(s)}`);
        if (a && b && c) push(limbRings(p, a, b, c, null, { reach: 0.07, radius: 0.09, wavelength: 0.026, wave: 0.004, waves: 2, minSide: 0 }), 0.6);
      }
      return;
    case 'knee':
      for (const s of SIDES) {
        const a = f.j(`thigh_${side(s)}`), b = f.j(`calf_${side(s)}`), c = f.j(`foot_${side(s)}`);
        if (a && b && c) {
          push(limbRings(p, a, b, c, [0, 0, -1], {
            reach: 0.08, radius: 0.12, wavelength: honeycomb ? 0.03 : 0.034, wave: honeycomb ? 0.008 : 0.003, waves: honeycomb ? 7 : 3, minSide: 0.1,
          }), 0.8);
        }
      }
      return;
    case 'armpit':
      for (const s of SIDES) {
        const arm = f.j(`upperarm_${side(s)}`);
        if (!arm) continue;
        const focus: Vec3 = [arm[0] - s * 0.035, arm[1] - 0.075, arm[2]];
        // Lateral view: from straight down (angle 0) toward the front (+) and the back (−).
        const c = fan(p, focus, NEG_Y, Z, { count: 16, center: 0, half: 1.9, r0: 0.015, r1: 0.035, r2: 0.07, r3: 0.13 });
        if (c) push({ phase: c.phase, weight: c.weight * env(p[0] - focus[0] - s * 0.015, 0.05, 0.09) }, 0.7);
      }
      return;
    case 'crotch': {
      const tl = f.j('thigh_l'), tr = f.j('thigh_r');
      if (!tl || !tr) return;
      const focus: Vec3 = [0, (tl[1] + tr[1]) / 2 - 0.075, (tl[2] + tr[2]) / 2];
      if (Math.abs(p[2] - focus[2]) > 0.16) return;
      // Front view: angle from up (0) toward the body's left (+); folds fan sideways, not up the fly or down the inseam.
      for (const s of SIDES) {
        push(fan(p, focus, Y, [s, 0, 0], { count: 14, center: Math.PI / 2, half: 0.9, r0: 0.02, r1: 0.045, r2: 0.1, r3: 0.17 }), 0.75);
      }
      return;
    }
    case 'whiskers': {
      const tl = f.j('thigh_l'), tr = f.j('thigh_r');
      if (!tl || !tr) return;
      const focus: Vec3 = [0, (tl[1] + tr[1]) / 2 - 0.03, (tl[2] + tr[2]) / 2];
      if (p[2] < focus[2] + 0.01) return;
      for (const s of SIDES) {
        // From the fly outward and a little down across the upper thigh.
        push(fan(p, focus, [s, 0, 0], Y, { count: 30, center: -0.3, half: 0.5, r0: 0.04, r1: 0.07, r2: 0.15, r3: 0.21 }), 0.9);
      }
      return;
    }
    case 'bust':
      for (const s of SIDES) {
        const apex = f.apex[s > 0 ? 0 : 1];
        const arm = f.j(`upperarm_${side(s)}`);
        if (!apex || !arm || p[2] < apex[2] - 0.07) continue;
        const target: Vec3 = [arm[0] - s * 0.035, arm[1] - 0.075, arm[2]];
        const dir = Math.atan2(target[1] - apex[1], s * (target[0] - apex[0]));
        push(fan(p, apex, [s, 0, 0], Y, { count: 22, center: dir, half: 0.55, r0: 0.025, r1: 0.05, r2: 0.09, r3: 0.14 }), 0.6);
      }
      return;
    case 'shoulder':
      for (const s of SIDES) {
        const cl = f.j(`clavicle_${side(s)}`), arm = f.j(`upperarm_${side(s)}`);
        if (!cl || !arm) continue;
        const focus: Vec3 = [(cl[0] + arm[0]) / 2 + s * 0.02, arm[1] + 0.04, arm[2]];
        // Drape lines hanging down the chest and the back (front view; the sector keeps the sleeve out).
        push(fan(p, focus, NEG_Y, [s, 0, 0], { count: 10, center: 0, half: 0.6, r0: 0.05, r1: 0.1, r2: 0.2, r3: 0.28 }), 0.5);
      }
      return;
    case 'drape': {
      const pelvis = f.j('pelvis');
      if (!pelvis) return;
      const below = pelvis[1] - 0.05 - p[1];
      if (below <= 0) return;
      const theta = Math.atan2(p[0], p[2] - pelvis[2]);
      // Integer count: the phase is continuous around the body except across the back centre, where the weight fades.
      const weight = smoothstep(0, 0.14, below) * smoothstep(0.05, 0.18, Math.PI - Math.abs(theta));
      push({ phase: (theta * 18) / TAU, weight }, 0.7);
      return;
    }
  }
}

/** The bust apex per side: the garment vertex furthest forward at chest height (female tops). */
function bustApex(positions: ArrayLike<number>, joints: Readonly<Record<string, Vec3>>): [Vec3 | null, Vec3 | null] {
  const s3 = joints.spine_03;
  if (!s3) return [null, null];
  const best: [Vec3 | null, Vec3 | null] = [null, null];
  const n = Math.floor(positions.length / 3);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    if (Math.abs(y - s3[1]) > 0.08 || Math.abs(x) < 0.03 || Math.abs(x) > 0.15) continue;
    const k = x > 0 ? 0 : 1;
    const cur = best[k];
    if (!cur || z > cur[2] + 1e-7 || (Math.abs(z - cur[2]) <= 1e-7 && (y < cur[1] || (y === cur[1] && x < cur[0])))) best[k] = [x, y, z];
  }
  return best;
}

/**
 * The fold field of a garment (deterministic: the same input gives the same output, vertex by vertex, independent of
 * the vertex order apart from the bust apex search, which breaks ties by position).
 */
export function bakeFoldField(input: FoldInput): FoldField {
  const n = Math.floor(input.positions.length / 3);
  const phase = new Float32Array(n);
  const weight = new Float32Array(n);
  const sources = input.spec.sources.filter((s) => s !== 'bust' || input.female);
  if (!sources.length) return { phase, weight };
  const joints = input.joints;
  const frame: Frame = {
    j: (name) => joints[name] ?? null,
    apex: sources.includes('bust') ? bustApex(input.positions, joints) : [null, null],
  };
  const strength = Math.min(1.5, Math.max(0, input.spec.strength ?? 1));
  const honeycomb = input.spec.honeycomb === true;
  const list: Candidate[] = [];
  for (let i = 0; i < n; i++) {
    const p: Vec3 = [input.positions[i * 3]!, input.positions[i * 3 + 1]!, input.positions[i * 3 + 2]!];
    list.length = 0;
    for (const source of sources) candidates(source, p, frame, honeycomb, list);
    if (!list.length) continue;
    let best = list[0]!;
    let second = 0;
    for (let k = 1; k < list.length; k++) {
      const c = list[k]!;
      if (c.weight > best.weight) {
        second = best.weight;
        best = c;
      } else if (c.weight > second) second = c.weight;
    }
    const dominance = smoothstep(0.15, 0.6, (best.weight - second) / Math.max(best.weight, 1e-6));
    const slack = input.gaps ? foldSlack(input.gaps[i] ?? 0) : 1;
    const w = Math.min(1, best.weight * dominance * slack * strength);
    if (w < 0.01) continue;
    phase[i] = best.phase;
    weight[i] = w;
  }
  return { phase, weight };
}
