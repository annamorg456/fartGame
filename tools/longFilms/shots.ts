// Follow-up #62 (asked for in chat: "too few angles ... the best angle is a close-up at 90 degrees to the guy's face"):
// the shot vocabulary of a station and the helpers that DERIVE its cameras from geometry, so a film no longer hand
// places four cameras per seat. A station is one place a man takes farts: lying on the floor or a bed under a rider
// (faceSeatShots), lying with his head in a prank box (boxShots), or any "his face point + the way he faces" case
// (uprightShots: sitting on the floor of a closet, on a couch, standing). Every helper returns named ShotSpecs (eye,
// target, lens); makeShots turns them into the film's cameras.
//
// The roles: wide, front (her, three-quarter), face (his, three-quarter), feet (his legs: the kicks), profileL and
// profileR (the side profile close-ups: the lens on the line through his face at 90° to his body axis, at face height,
// 0.55–0.75 m away, 50–65 mm), profileTight (the tighter one on the freer side), top (from above), herFace, low (floor
// level from beyond his crown, or up at a sitting man), twoShot (side on, both of them), overShoulder (hers), watcher
// (a bystander, when `watcher` gives her head) and inserts (his hands, the seat).
//
// What is checked: every eye stays inside `bounds` and under `ceiling`, and clear of the `standing` people by the rules
// of tools/cameraCheck.ts (not inside one, none right in front of the lens); a candidate that fails is mirrored to the
// other side or pulled in, a role with no candidate left is dropped and listed in `dropped`. What is NOT checked:
// furniture and walls inside the bounds (run checkShots on the built film, and look at a frame).
import type { CameraEntity, Vec3 } from '../../src/document/types.ts';
import { BOX_SHOTS, boxPlacer } from './kit.ts';

export interface ShotSpec { name: string; eye: Vec3; target: Vec3; mm: number }
export const SHOT_ROLES = [
  'wide', 'front', 'face', 'feet', 'profileL', 'profileR', 'profileTight', 'top', 'herFace', 'low', 'twoShot', 'overShoulder', 'watcher',
] as const;
export type ShotRole = (typeof SHOT_ROLES)[number];
/** A station's shots: `wide` and `face` always, the rest where the geometry allows (the old `Shots` fits as it is). */
export type ShotSetOf<C> = { wide: C; face: C; inserts?: C[] } & Partial<Record<Exclude<ShotRole, 'wide' | 'face'>, C>>;
export type ShotSet = ShotSetOf<CameraEntity>;
export type ShotSpecs = ShotSetOf<ShotSpec> & { dropped: string[] };

export interface Around {
  /** The names' prefix ("Marcus" → "Marcus · side profile"). */
  label?: string;
  /** The room the lenses must stay in (floor rectangle), and its ceiling (default 2.35 m). */
  bounds?: { x: readonly [number, number]; z: readonly [number, number] };
  ceiling?: number;
  /** Floor points of the people standing about during this station. */
  standing?: readonly Vec3[];
  /** Which profile sides are open (a wall or a headboard on one side): default both. */
  sides?: 'both' | 'left' | 'right';
  /** The profile distance (m, 0.55–0.75; default 0.68). */
  distance?: number;
  /** A watcher's head point: a camera in front of her, between her and him. */
  watcher?: Vec3;
  /** Upright case: her head point (and the way she faces, default toward him) for herFace, twoShot and overShoulder. */
  her?: Vec3;
  herFacing?: Vec3;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const up = (a: Vec3, y: number): Vec3 => [a[0], a[1] + y, a[2]];
const atY = (a: Vec3, y: number): Vec3 => [a[0], y, a[2]];
const flatDist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** A floor direction, unit length. */
export function flat(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[2]);
  if (n < 1e-6) throw new Error('a direction with no floor component');
  return [v[0] / n, 0, v[2] / n];
}
/** The floor direction 90° to the left of `a` (up × a). */
export const leftOf = (a: Vec3): Vec3 => [a[2], 0, -a[0]];

/** His face lying on his back on the floor (floorLayBack(pelvis, feet)): 0.53 m behind the pelvis, 0.26 m up. */
export const floorFace = (pelvis: Vec3, feet: Vec3): Vec3 => atY(add(pelvis, flat(feet), -0.53), 0.26);

/**
 * tools/cameraCheck.ts's rules on one camera, a little stricter: 'inside' a standing person (the lens within 0.36 m of
 * their floor point, below 1.8 m) or 'blocked' by one (within 0.28 m of the sight line, 0.3–1.2 m from the lens, not
 * the one it looks at).
 */
export function clearance(eye: Vec3, target: Vec3, standing: readonly Vec3[]): 'inside' | 'blocked' | null {
  const dir: Vec3 = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const dist = Math.hypot(dir[0], dir[1], dir[2]);
  for (const p of standing) {
    if (flatDist(p, eye) < 0.36 && eye[1] < 1.8) return 'inside';
    const u = Math.max(0, Math.min(1, ((p[0] - eye[0]) * dir[0] + (p[2] - eye[2]) * dir[2]) / (dir[0] ** 2 + dir[2] ** 2 || 1)));
    const q: Vec3 = [eye[0] + dir[0] * u, eye[1] + dir[1] * u, eye[2] + dir[2] * u];
    if (flatDist(p, target) >= 0.7 && u < 0.92 && flatDist(p, q) < 0.28 && q[1] > 0.1 && q[1] < 1.7 && u * dist > 0.3 && u * dist < 1.2) return 'blocked';
  }
  return null;
}

/** How far a camera is from the perfect side profile: degrees between its line to the face and the perpendicular to `axis` (floor plane). */
export function profileError(spec: Pick<ShotSpec, 'eye'>, face: Vec3, axis: Vec3): number {
  const a = flat(axis);
  const d: Vec3 = [spec.eye[0] - face[0], 0, spec.eye[2] - face[2]];
  const n = Math.hypot(d[0], d[2]) || 1;
  const along = Math.abs((d[0] * a[0] + d[2] * a[2]) / n);
  return (Math.asin(Math.min(1, along)) * 180) / Math.PI;
}

type Cand = readonly [eye: Vec3, target: Vec3, mm: number];

class Deriver {
  readonly out: Partial<Record<ShotRole, ShotSpec>> = {};
  readonly inserts: ShotSpec[] = [];
  readonly dropped: string[] = [];
  private readonly o: Around;

  constructor(o: Around) {
    this.o = o;
  }

  private ok([eye, target]: Cand): boolean {
    const b = this.o.bounds;
    const m = 0.1;
    if (eye[1] < 0.08 || eye[1] > (this.o.ceiling ?? 2.35)) return false;
    if (b && (eye[0] < b.x[0] + m || eye[0] > b.x[1] - m || eye[2] < b.z[0] + m || eye[2] > b.z[1] - m)) return false;
    return clearance(eye, target, this.o.standing ?? []) === null;
  }

  /** The first candidate that passes (each also tried pulled in to 82 % and 68 % of its distance on a wider lens when `pull`). */
  private first(cands: readonly Cand[], pull: boolean): Cand | null {
    for (const c of cands) {
      if (this.ok(c)) return c;
      if (!pull) continue;
      for (const k of [0.82, 0.68]) {
        const near: Cand = [add(c[1], [c[0][0] - c[1][0], c[0][1] - c[1][1], c[0][2] - c[1][2]], k), c[1], Math.round(c[2] * (k + 0.06))];
        if (this.ok(near)) return near;
      }
    }
    return null;
  }

  private spec(name: string, c: Cand): ShotSpec {
    const label = this.o.label ? `${this.o.label} · ${name}` : name;
    return { name: label, eye: c[0].map(r3) as Vec3, target: c[1].map(r3) as Vec3, mm: c[2] };
  }

  set(role: ShotRole, name: string, cands: readonly Cand[], o: { pull?: boolean; must?: boolean } = {}): void {
    const c = this.first(cands, o.pull ?? true) ?? (o.must ? cands[0]! : null);
    if (c) this.out[role] = this.spec(name, c);
    else this.dropped.push(role);
  }

  insert(name: string, cands: readonly Cand[]): void {
    const c = this.first(cands, true);
    if (c) this.inserts.push(this.spec(name, c));
    else this.dropped.push(`insert ${name}`);
  }

  /** The side profiles of a face `f`, `p` to its left: L, R and the tighter one on the freer side. */
  profiles(f: Vec3, p: Vec3): void {
    const d = Math.min(0.75, Math.max(0.55, this.o.distance ?? 0.68));
    const sides = this.o.sides ?? 'both';
    const side = (k: number, y: number, mm: number): Cand[] => [[up(add(f, p, k), y), up(f, 0.03), mm], [up(add(f, p, k * 0.85), y), up(f, 0.03), mm - 5]];
    if (sides !== 'right') this.set('profileL', 'side profile', side(d, 0.07, 55), { pull: false });
    if (sides !== 'left') this.set('profileR', 'side profile, other side', side(-d * 0.97, 0.06, 58), { pull: false });
    const tight = [1, -1].filter((s) => (s > 0 ? sides !== 'right' : sides !== 'left')).map((s): Cand => [up(add(f, p, s * Math.max(0.55, d - 0.1)), 0.04), up(f, 0.02), 65]);
    this.set('profileTight', 'side profile, tight', tight, { pull: false });
  }

  watcher(f: Vec3): void {
    const w = this.o.watcher;
    if (!w) return;
    const to = flat([f[0] - w[0], 0, f[2] - w[2]]);
    this.set('watcher', 'the one watching', [[up(add(w, to, 0.6), -0.05), w, 45], [up(add(add(w, to, 0.5), leftOf(to), 0.35), -0.05), w, 45]], { pull: false });
  }

  done(): ShotSpecs {
    const { wide, face, ...rest } = this.out;
    if (!wide || !face) throw new Error('a station needs a wide and a face shot');
    return { wide, face, ...rest, ...(this.inserts.length ? { inserts: this.inserts } : {}), dropped: this.dropped };
  }
}

/** A candidate and its mirror image across the body axis (`p` is the side direction). */
const both = (make: (s: number) => Cand): Cand[] => [make(1), make(-1)];

/**
 * A man lying on his back (the floor, a bed) with a rider on his face. `face` is his face point, `feet` the floor
 * direction his feet point in, `rider` the way she faces ('crown': toward his head, the floor seat; 'feet': the bed
 * seat; null: nobody on him).
 */
export function faceSeatShots(face: Vec3, feet: Vec3, rider: 'crown' | 'feet' | null, o: Around = {}): ShotSpecs {
  const f = face;
  const a = flat(feet);
  const p = leftOf(a);
  const h: Vec3 = rider === 'crown' ? [-a[0], 0, -a[2]] : a;
  const head = up(add(f, h, 0.06), 0.74);
  const d = new Deriver(o);
  const lift = (v: Vec3, y: number): Vec3 => atY(v, f[1] + y);
  d.profiles(f, p);
  d.set('face', 'his face', both((s) => [lift(add(add(f, p, 0.72 * s), a, -0.5), 0.32), f, 40]), { must: true });
  // The wide: side on past his legs, else from further down his legs, else from beyond his head.
  const wideAt = (side: number, along: number): Cand[] => both((s) => [atY(add(add(f, p, side * s), a, along), 1.5), up(add(f, a, 0.45), 0.35), 20]);
  d.set('wide', 'the two of them, wide', [...wideAt(2.5, 1.3), ...wideAt(1.6, 2.2), ...wideAt(1.3, -1.3)], { must: true });
  d.set('front', rider ? 'her on his face' : 'along his body', both((s) => [lift(add(add(f, h, rider ? 1.35 : 1.5), p, 0.75 * s), rider ? 0.8 : 0.9), up(f, rider ? 0.42 : 0.1), 30]));
  d.set('feet', 'his legs', both((s) => [lift(add(add(f, a, 2.05), p, 0.45 * s), 0.42), atY(add(f, a, 1.15), Math.max(0.1, f[1] - 0.1)), 35]));
  d.set('top', 'from above', [[atY(add(f, a, 0.38), Math.min(f[1] + 1.85, (o.ceiling ?? 2.35) - 0.08)), add(f, a, 0.3), 22]], { pull: false });
  d.set('low', 'low, past his head', both((s) => [atY(add(add(f, a, -0.95), p, 0.22 * s), Math.max(0.12, f[1] - 0.08)), up(add(f, a, 0.1), 0.22), 28]));
  d.set('twoShot', 'side on', both((s) => [lift(add(add(f, p, 1.85 * s), a, 0.35), 0.5), up(add(f, a, 0.3), 0.3), 28]));
  if (rider) {
    d.set('herFace', 'her face', both((s) => [up(add(add(head, h, 0.95), p, 0.12 * s), 0.03), head, 50]));
    d.set('overShoulder', 'over her shoulder', both((s) => [up(add(add(head, h, -0.5), p, 0.26 * s), 0.16), up(add(f, h, 0.3), 0.02), 26]), { pull: false });
    d.insert('the seat', both((s) => [lift(add(add(f, h, -0.85), p, 0.3 * s), 0.38), up(f, 0.16), 50]));
  }
  d.insert('his hands', both((s) => [lift(add(add(f, a, 0.72), p, 0.95 * s), 0.3), atY(add(add(f, a, 0.72), p, 0.2 * s), Math.max(0.08, f[1] - 0.1)), 60]));
  d.watcher(f);
  return d.done();
}

/**
 * A man upright (sitting on the floor or a seat, standing): `face` his face point, `facing` the floor direction he
 * faces. With `o.her` (her head) also herFace, twoShot and overShoulder.
 */
export function uprightShots(face: Vec3, facing: Vec3, o: Around = {}): ShotSpecs {
  const f = face;
  const a = flat(facing);
  const p = leftOf(a);
  const d = new Deriver(o);
  d.profiles(f, p);
  d.set('face', 'his face', both((s) => [up(add(add(f, a, 0.75), p, 0.6 * s), 0.08), f, 40]), { must: true });
  d.set('wide', 'wide', both((s) => [atY(add(add(f, a, 2.5), p, 1.2 * s), 1.45), up(f, -0.2), 20]), { must: true });
  d.set('front', 'from the front', both((s) => [up(add(add(f, a, 1.5), p, 0.3 * s), 0.1), up(f, -0.15), 30]));
  d.set('feet', 'his body', both((s) => [atY(add(add(f, a, 1.9), p, -0.5 * s), 0.75), up(f, -0.5), 30]));
  d.set('top', 'from above', [[up(add(f, a, 0.45), Math.min(1.1, (o.ceiling ?? 2.35) - 0.08 - f[1])), f, 28]], { pull: false });
  d.set('low', 'low, up at him', both((s) => [atY(add(add(f, a, 0.8), p, 0.2 * s), Math.max(0.15, f[1] - 0.5)), f, 28]));
  if (o.her) {
    const her = o.her;
    const toHim = flat([f[0] - her[0], 0, f[2] - her[2]]);
    const hf = o.herFacing ? flat(o.herFacing) : toHim;
    const side = leftOf(toHim);
    const mid: Vec3 = [(f[0] + her[0]) / 2, (f[1] + her[1]) / 2, (f[2] + her[2]) / 2];
    d.set('herFace', 'her face', both((s) => [up(add(add(her, hf, 0.9), leftOf(hf), 0.15 * s), 0.02), her, 50]));
    d.set('twoShot', 'side on', both((s) => [up(add(mid, side, 1.7 * s), 0.1), mid, 28]));
    d.set('overShoulder', 'over her shoulder', both((s) => [up(add(add(her, toHim, -0.5), side, 0.25 * s), 0.12), f, 40]), { pull: false });
  }
  d.insert('his hands', both((s) => [atY(add(add(f, a, 0.9), p, 0.4 * s), Math.max(0.15, f[1] - 0.35)), up(add(f, a, 0.25), -0.45), 60]));
  d.watcher(f);
  return d.done();
}

/**
 * A man lying with his head in a prank box at `at`, the box turned `yawDeg` (box-local: front +Z where her legs hang,
 * his body along −X; kit.ts BOX_SHOTS). The profiles look through the glass from behind her (−Z); `frontClear` (nobody
 * sitting on the lid) adds the one from the front.
 */
export function boxShots(at: Vec3, yawDeg: number, o: Around & { frontClear?: boolean } = {}): ShotSpecs {
  const w = boxPlacer(at, yawDeg);
  const d = new Deriver(o);
  const one = (s: { eye: Vec3; target: Vec3; mm: number }): Cand[] => [[w(s.eye), w(s.target), s.mm]];
  const flip = (s: { eye: Vec3; target: Vec3; mm: number }): Cand[] => [...one(s), [w([s.eye[0], s.eye[1], -s.eye[2]]), w([s.target[0], s.target[1], -s.target[2]]), s.mm]];
  d.set('face', 'through the glass', one(BOX_SHOTS.face), { must: true });
  d.set('wide', 'the box, wide', [...flip({ eye: [-0.9, 1.45, 2.3], target: [-0.3, 0.5, 0], mm: 20 }), ...flip({ eye: [0.9, 1.45, 2.1], target: [-0.3, 0.5, 0], mm: 20 })], { must: true });
  d.set('front', 'her on the box', [...one({ eye: [0.55, 1.05, 1.5], target: [-0.05, 0.75, 0.05], mm: 30 }), ...one({ eye: [-0.6, 1.05, 1.5], target: [-0.05, 0.75, 0.05], mm: 30 })]);
  d.set('feet', 'his legs', flip(BOX_SHOTS.feet));
  d.set('profileL', 'side profile', one(BOX_SHOTS.profile), { pull: false });
  if (o.frontClear) d.set('profileR', 'side profile, other side', one({ eye: [-0.05, 0.3, 0.68], target: BOX_SHOTS.profile.target, mm: 58 }), { pull: false });
  d.set('profileTight', 'side profile, tight', one(BOX_SHOTS.profileTight), { pull: false });
  d.set('top', 'from above', one(BOX_SHOTS.top), { pull: false });
  d.set('herFace', 'her face', flip(BOX_SHOTS.herFace));
  d.set('low', 'low, along him', flip(BOX_SHOTS.low));
  d.set('twoShot', 'side on', flip({ eye: [-0.45, 0.75, -1.7], target: [-0.2, 0.55, 0], mm: 28 }));
  d.set('overShoulder', 'behind her', one(BOX_SHOTS.behind), { pull: false });
  d.insert('across his chest', one(BOX_SHOTS.push));
  d.watcher(w(BOX_SHOTS.face.target));
  return d.done();
}

interface CameraMaker { shotCamera(name: string, eye: Vec3, target: Vec3, focalLengthMm: number): CameraEntity }

/** The film's cameras of a station's specs. */
export function makeShots(t: CameraMaker, specs: ShotSpecs): ShotSet {
  const cam = (s: ShotSpec): CameraEntity => t.shotCamera(s.name, s.eye, s.target, s.mm);
  const set: ShotSet = { wide: cam(specs.wide), face: cam(specs.face) };
  for (const role of SHOT_ROLES) {
    const s = specs[role];
    if (s && role !== 'wide' && role !== 'face') set[role] = cam(s);
  }
  if (specs.inserts?.length) set.inserts = specs.inserts.map(cam);
  return set;
}

/** A camera's eye and target (the look direction from its rotation, the focus distance), as tools/cameraCheck.ts reads it. */
export function viewOf(cam: CameraEntity): { eye: Vec3; target: Vec3 } {
  const [x, y] = [(cam.transform.rotationDeg[0] * Math.PI) / 180, (cam.transform.rotationDeg[1] * Math.PI) / 180];
  const f: Vec3 = [-Math.sin(y), Math.cos(y) * Math.sin(x), -Math.cos(y) * Math.cos(x)];
  const d = cam.dof.focus.type === 'distance' ? cam.dof.focus.distance : 2.5;
  const eye = cam.transform.position;
  return { eye: [...eye], target: [r3(eye[0] + f[0] * d), r3(eye[1] + f[1] * d), r3(eye[2] + f[2] * d)] };
}
