// Confinement under a blanket (SPEC §38.2, BL3): the particles of a trapped fart stay below the blanket surface and
// inside the covered area. The blanket's capsule heightfield goes to the puff vertex shader as a data texture; each
// particle's analytic position is taken into bed space, clamped inside the covered box and below the cloth's underside
// (its size shrinks to the room left there), and taken back. A `leak` share of the particles (0–1, default 0.1) become
// faint wisps at the nearest hem instead. After the gas is released the trapped particles are gone (the release burst
// replaces them). `confinePoint` is the CPU mirror of `ssConfine` (keep in sync). Stateless: a pure function of the
// particle, the field and t, like every particle effect (§22.1).
// Containers (SPEC §37.3, a fart inside a hollow box): no field but a flat `ceiling` (the lid's underside), and the
// wisps leak out through up to two openings (`leaks`) instead of at a hem. Follow-up #42 (`fill`, the prank boxes):
// every puff drifts from where the gas goes to its own spot spread through the whole box (FILL_TIME), with a slow swirl,
// and stays there for its life; its quad is at most FILL_SIZE of the box, and the fragment shader cuts what lies past
// the walls (`BOX_CLIP_GLSL`), so the cloud fills the box and never shows outside it.
// §49.2 (follow-up #45): under a blanket, the leak above its default (blanket.leak > 0.1: the wisps whose hash lies in
// [0.1, leak)) leaves at the cover edge instead, the fold near the heads (`foldPoint`); at the default leak, or in a
// container, every wisp leaves as before.
import { DEFAULT_LEAK } from '../blanket/model.ts';
import type { Vec3 } from './params.ts';

/** A heightfield over the mattress (bed space): heights above the mattress top, row-major data[iz * nx + ix]. */
export interface ConfineField {
  data: Float32Array;
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  dx: number;
  dz: number;
}

export interface ConfineVolume {
  field: ConfineField | null;
  /** Mattress top (bed space y). */
  top: number;
  /** Cloth thickness: the underside sits this much below the cloth's mid-surface... */
  thickness: number;
  /** The covered area: across [minX, maxX], along [minZ (cover edge), maxZ (foot)]. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** 0–1: the share of particles that leak out at the hems as faint wisps. */
  leak: number;
  /** Containers: the free height above `top` when there is no field (the lid's underside). */
  ceiling?: number;
  /** Containers: where the wisps leak out (bed space; up to two openings), instead of the nearest hem. */
  leaks?: readonly Vec3[];
  /** Follow-up #42: the gas fills the whole box (prank boxes; the gas mask hose's mouth keeps the squeeze). */
  fill?: boolean;
}

/** Room kept below the cloth's underside and inside the covered box (m). */
export const CONFINE_GAP = 0.02;
/** Wisps: opacity and size factors, and how much of the puff's own motion they keep. */
export const WISP_ALPHA = 0.45;
export const WISP_SIZE = 0.5;
export const WISP_MOTION = 0.5;
/** Seconds the trapped particles take to vanish once the gas is released. */
export const RELEASE_FADE = 0.25;

/** Bilinear field height at bed-space (x, z), clamped into the field (the mirror of `ssField`). */
export function fieldHeight(f: ConfineField | null, x: number, z: number): number {
  if (!f) return 0;
  let fx = (x - f.x0) / f.dx - 0.5;
  let fz = (z - f.z0) / f.dz - 0.5;
  fx = Math.min(f.nx - 1, Math.max(0, fx));
  fz = Math.min(f.nz - 1, Math.max(0, fz));
  const ix = Math.min(f.nx - 2, Math.floor(fx));
  const iz = Math.min(f.nz - 2, Math.floor(fz));
  const tx = fx - ix;
  const tz = fz - iz;
  const i = iz * f.nx + ix;
  const d = f.data;
  const a = d[i]! + (d[i + 1]! - d[i]!) * tx;
  const b = d[i + f.nx]! + (d[i + f.nx + 1]! - d[i + f.nx]!) * tx;
  return a + (b - a) * tz;
}

/** Share of a container's half-size left as it is; the rest is a soft edge (follow-up #35). */
export const SQUEEZE_KNEE = 0.3;
/** Overshoot (m past the knee) that fills about three quarters of the soft edge. */
export const SQUEEZE_REACH = 1.2;

/**
 * Follow-up #35: a container squeezes a coordinate into [lo, hi] instead of clamping it: inside the knee it is left
 * alone, beyond it the overshoot is eased in (tanh over SQUEEZE_REACH metres), so how far a puff would have flown
 * becomes how deep it sits in the soft edge: a cloud that would fly out (a fart into the box through a hole) fills the
 * box instead of being pressed flat onto the far wall. Blankets keep the clamp.
 */
export function squeeze(v: number, lo: number, hi: number): number {
  const c = 0.5 * (lo + hi);
  const h = Math.max(1e-4, 0.5 * (hi - lo));
  const d = v - c;
  const a = Math.abs(d);
  const k = SQUEEZE_KNEE * h;
  if (a <= k) return v;
  return c + Math.sign(d) * (k + (h - k) * Math.tanh((a - k) / SQUEEZE_REACH));
}

/** Follow-up #42: seconds a puff in a filled box takes to drift (two thirds of the way) to its own spot. */
export const FILL_TIME = 0.6;
/** Follow-up #42: a puff in a filled box is at most this share of the box's smallest inner size. */
export const FILL_SIZE = 0.9;
/** Follow-up #42: the slow swirl round each puff's spot, as a share of the box's size. */
export const FILL_SWIRL = 0.06;
/** Follow-up #42: the soft edge at the walls of a filled box over which the cloud fades out (m). */
export const BOX_EDGE = 0.025;

/** The age and the two other uniform randoms of a particle (with `hash`), for a filled box (follow-up #42). */
export interface FillInput {
  age: number;
  ry: number;
  rz: number;
  /** Follow-up #64: this fart's spread time (absent or 0 = FILL_TIME). */
  time?: number;
}

/** Follow-up #42: a filled box's position for a squeezed point (bed space, in place) and its quad size limit. */
function fillBox(q: Vec3, lo: Vec3, hi: Vec3, hash: number, f: FillInput): number {
  const r: Vec3 = [f.ry, f.rz, hash];
  const w = 1 - Math.exp(-f.age / (f.time && f.time > 0 ? f.time : FILL_TIME));
  const phase = (k: number): number => r[k]! * 2 * Math.PI;
  const swirl: Vec3 = [Math.sin(f.age * 0.9 + phase(2)), 0.6 * Math.sin(f.age * 0.7 + phase(0)), Math.cos(f.age * 0.8 + phase(1))];
  for (let k = 0; k < 3; k++) {
    const span = hi[k]! - lo[k]!;
    const home = lo[k]! + span * r[k]! + FILL_SWIRL * span * swirl[k]! * w;
    q[k] = Math.min(hi[k]!, Math.max(lo[k]!, q[k]! + (home - q[k]!) * w));
  }
  return FILL_SIZE * Math.min(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
}

/** The opening a container wisp leaks out of: the second one for half of the particles (the mirror of the GLSL pick). */
export function leakFor(leaks: readonly Vec3[], hash: number): Vec3 | undefined {
  return leaks.length > 1 && (hash * 13) % 1 >= 0.5 ? leaks[1] : leaks[0];
}

/** True when a particle (its uniform hash in [0, 1)) is one of the leaking wisps. */
export const isWisp = (hash: number, leak: number): boolean => hash < Math.min(1, Math.max(0, leak));

/** The hem point nearest to a bed-space origin (sides and foot), just outside the cloth at mattress height. */
export function hemPoint(v: ConfineVolume, origin: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
  const dl = v.maxX - origin[0];
  const dr = origin[0] - v.minX;
  const df = v.maxZ - origin[2];
  const out0 = v.thickness + 0.04;
  out[1] = v.top + 0.02;
  if (df < dl && df < dr) {
    out[0] = Math.min(v.maxX, Math.max(v.minX, origin[0]));
    out[2] = v.maxZ + out0;
  } else {
    out[0] = dl <= dr ? v.maxX + out0 : v.minX - out0;
    out[2] = Math.min(v.maxZ, Math.max(v.minZ, origin[2]));
  }
  return out;
}

/** §49.2: true when a blanket wisp (hash < leak) leaves at the cover edge: the share of the leak above its default. */
export const leaksAtFold = (v: ConfineVolume, hash: number): boolean =>
  hash >= DEFAULT_LEAK && !v.leaks && !(!v.field && (v.ceiling ?? 0) > 0);

/** §49.2: the cover edge point (the fold) nearest a bed-space origin, just past the hem, at the cloth's underside. */
export function foldPoint(v: ConfineVolume, origin: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
  out[0] = Math.min(v.maxX, Math.max(v.minX, origin[0]));
  out[1] = v.top + fieldHeight(v.field, out[0], v.minZ);
  out[2] = v.minZ - (v.thickness + 0.04);
  return out;
}

export interface Confined {
  position: Vec3;
  size: number;
  /** Opacity factor (wisps are faint; 0 once released). */
  alpha: number;
}

/**
 * A particle under the blanket, in bed space: `p` its free position, `origin` its spawn point, `size` its free size,
 * `hash` its uniform random. `released`: seconds since the gas was released (negative = still trapped).
 */
export function confinePoint(
  v: ConfineVolume, p: Vec3, origin: Vec3, size: number, hash: number, released = -1, out?: Confined, fill: FillInput = { age: 0, ry: 0.5, rz: 0.5 },
): Confined {
  const r = out ?? { position: [0, 0, 0], size: 0, alpha: 1 };
  const gone = released >= 0 ? Math.max(0, 1 - released / RELEASE_FADE) : 1;
  if (isWisp(hash, v.leak)) {
    const leak = v.leaks ? leakFor(v.leaks, hash) : undefined;
    if (leak) {
      for (let k = 0; k < 3; k++) r.position[k] = leak[k]! + (p[k]! - origin[k]!) * WISP_MOTION;
      r.position[1] = Math.max(leak[1]! - 0.02, r.position[1]!);
    } else {
      if (leaksAtFold(v, hash)) foldPoint(v, origin, r.position);
      else hemPoint(v, origin, r.position);
      for (let k = 0; k < 3; k++) r.position[k] = r.position[k]! + (p[k]! - origin[k]!) * WISP_MOTION;
      r.position[1] = Math.max(v.top, r.position[1]!);
    }
    r.size = size * WISP_SIZE;
    r.alpha = WISP_ALPHA * gone;
    return r;
  }
  const floor = v.top + 0.005;
  let x: number;
  let y: number;
  let z: number;
  let under: number;
  if (!v.field && (v.ceiling ?? 0) > 0) {
    // Containers: squeezed in (a soft edge), so the cloud fills the box.
    x = squeeze(p[0], v.minX + CONFINE_GAP, v.maxX - CONFINE_GAP);
    z = squeeze(p[2], v.minZ + CONFINE_GAP, v.maxZ - CONFINE_GAP);
    under = v.top + (v.ceiling ?? 0) + Math.max(0, v.thickness * 0.5 - CONFINE_GAP);
    y = squeeze(p[1], floor, under - CONFINE_GAP);
    if (v.fill) {
      const q: Vec3 = [x, y, z];
      const most = fillBox(q, [v.minX + CONFINE_GAP, floor, v.minZ + CONFINE_GAP], [v.maxX - CONFINE_GAP, under - CONFINE_GAP, v.maxZ - CONFINE_GAP], hash, fill);
      r.position[0] = q[0];
      r.position[1] = q[1];
      r.position[2] = q[2];
      r.size = Math.min(size, most);
      r.alpha = gone;
      return r;
    }
  } else {
    x = Math.min(v.maxX - CONFINE_GAP, Math.max(v.minX + CONFINE_GAP, p[0]));
    z = Math.min(v.maxZ - CONFINE_GAP, Math.max(v.minZ + CONFINE_GAP, p[2]));
    const room = v.field ? fieldHeight(v.field, x, z) : v.ceiling ?? 0;
    under = v.top + room + Math.max(0, v.thickness * 0.5 - CONFINE_GAP);
    y = Math.max(floor, Math.min(under - CONFINE_GAP, p[1]));
  }
  r.position[0] = x;
  r.position[1] = y;
  r.position[2] = z;
  // The quad must fit under the cloth: no corner pokes through it.
  r.size = Math.min(size, Math.max(0.02, 2 * (under - y)));
  r.alpha = gone;
  return r;
}

/** GLSL mirror of `confinePoint` (uniforms filled by `setConfineUniforms` in systems.ts). */
export const CONFINE_GLSL = /* glsl */ `
  uniform float uConfine;
  uniform float uConfineReleased;
  uniform mat4 uBedFromWorld;
  uniform mat4 uWorldFromBed;
  uniform sampler2D uField;
  uniform vec4 uFieldRect;   // x0, z0, dx, dz
  uniform vec2 uFieldSize;   // nx, nz
  uniform float uFieldOn;
  uniform vec4 uCoverBox;    // minX, maxX, minZ, maxZ
  uniform vec3 uCoverInfo;   // top, thickness, leak
  uniform float uFieldConst; // containers: the lid's underside above top (no field)
  uniform vec4 uLeakA;       // containers: openings the wisps leak out of (xyz bed space, w = on)
  uniform vec4 uLeakB;
  uniform float uConfineFill; // follow-up #42: the gas fills the whole box
  uniform float uFillTime;    // follow-up #64: this fart's spread time (0 = FILL_TIME)
  float ssFieldAt(float ix, float iz) {
    return texture2D(uField, vec2((ix + 0.5) / uFieldSize.x, (iz + 0.5) / uFieldSize.y)).r;
  }
  float ssSqueeze(float v, float lo, float hi) {
    float c = 0.5 * (lo + hi);
    float h = max(1e-4, 0.5 * (hi - lo));
    float d = v - c;
    float a = abs(d);
    float k = ${SQUEEZE_KNEE.toFixed(3)} * h;
    if (a <= k) return v;
    return c + sign(d) * (k + (h - k) * tanh((a - k) / ${SQUEEZE_REACH.toFixed(3)}));
  }
  float ssField(float x, float z) {
    if (uFieldOn < 0.5) return uFieldConst;
    float fx = clamp((x - uFieldRect.x) / uFieldRect.z - 0.5, 0.0, uFieldSize.x - 1.0);
    float fz = clamp((z - uFieldRect.y) / uFieldRect.w - 0.5, 0.0, uFieldSize.y - 1.0);
    float ix = min(uFieldSize.x - 2.0, floor(fx));
    float iz = min(uFieldSize.y - 2.0, floor(fz));
    float tx = fx - ix;
    float tz = fz - iz;
    float a = mix(ssFieldAt(ix, iz), ssFieldAt(ix + 1.0, iz), tx);
    float b = mix(ssFieldAt(ix, iz + 1.0), ssFieldAt(ix + 1.0, iz + 1.0), tx);
    return mix(a, b, tz);
  }
  // p, origin: world; rnd: the particle's three uniform randoms (x = its hash); age: seconds since it spawned. Returns
  // the confined world position; writes the size and an opacity factor.
  vec3 ssConfine(vec3 p, vec3 origin, vec3 rnd, float age, inout float size, out float vis) {
    vis = 1.0;
    if (uConfine < 0.5) return p;
    float hash = rnd.x;
    float gone = uConfineReleased >= 0.0 ? max(0.0, 1.0 - uConfineReleased / ${RELEASE_FADE.toFixed(3)}) : 1.0;
    vec3 q = (uBedFromWorld * vec4(p, 1.0)).xyz;
    vec3 o = (uBedFromWorld * vec4(origin, 1.0)).xyz;
    float top = uCoverInfo.x;
    float thick = uCoverInfo.y;
    if (hash < clamp(uCoverInfo.z, 0.0, 1.0)) {
      if (uLeakA.w > 0.5) {
        vec3 leak = (uLeakB.w > 0.5 && fract(hash * 13.0) >= 0.5) ? uLeakB.xyz : uLeakA.xyz;
        vec3 lw = leak + (q - o) * ${WISP_MOTION.toFixed(3)};
        lw.y = max(leak.y - 0.02, lw.y);
        size *= ${WISP_SIZE.toFixed(3)};
        vis = ${WISP_ALPHA.toFixed(3)} * gone;
        return (uWorldFromBed * vec4(lw, 1.0)).xyz;
      }
      float dl = uCoverBox.y - o.x;
      float dr = o.x - uCoverBox.x;
      float df = uCoverBox.w - o.z;
      float out0 = thick + 0.04;
      vec3 hem = vec3(0.0, top + 0.02, 0.0);
      if (hash >= ${DEFAULT_LEAK.toFixed(3)} && !(uFieldOn < 0.5 && uFieldConst > 0.0)) {
        // §49.2: the leak above its default leaves at the cover edge (the fold), at the cloth's underside there.
        hem.x = clamp(o.x, uCoverBox.x, uCoverBox.y);
        hem.y = top + ssField(hem.x, uCoverBox.z);
        hem.z = uCoverBox.z - out0;
      } else if (df < dl && df < dr) {
        hem.x = clamp(o.x, uCoverBox.x, uCoverBox.y);
        hem.z = uCoverBox.w + out0;
      } else {
        hem.x = dl <= dr ? uCoverBox.y + out0 : uCoverBox.x - out0;
        hem.z = clamp(o.z, uCoverBox.z, uCoverBox.w);
      }
      vec3 w = hem + (q - o) * ${WISP_MOTION.toFixed(3)};
      w.y = max(top, w.y);
      size *= ${WISP_SIZE.toFixed(3)};
      vis = ${WISP_ALPHA.toFixed(3)} * gone;
      return (uWorldFromBed * vec4(w, 1.0)).xyz;
    }
    float gap = ${CONFINE_GAP.toFixed(3)};
    float x;
    float y;
    float z;
    float under;
    if (uFieldOn < 0.5 && uFieldConst > 0.0) {
      // Containers: squeezed in (a soft edge), so the cloud fills the box.
      x = ssSqueeze(q.x, uCoverBox.x + gap, uCoverBox.y - gap);
      z = ssSqueeze(q.z, uCoverBox.z + gap, uCoverBox.w - gap);
      under = top + uFieldConst + max(0.0, thick * 0.5 - gap);
      y = ssSqueeze(q.y, top + 0.005, under - gap);
      if (uConfineFill > 0.5) {
        // Follow-up #42 (the mirror of fillBox): drift to its own spot through the whole box, with a slow swirl.
        vec3 lo = vec3(uCoverBox.x + gap, top + 0.005, uCoverBox.z + gap);
        vec3 hi = vec3(uCoverBox.y - gap, under - gap, uCoverBox.w - gap);
        vec3 r = rnd.yzx;
        // Follow-up #64: a fart's own spread time; without one the constant, exactly as before (renders unchanged).
        float w = uFillTime > 0.0 ? 1.0 - exp(-age / uFillTime) : 1.0 - exp(-age / ${FILL_TIME.toFixed(3)});
        vec3 swirl = vec3(sin(age * 0.9 + r.z * 6.2831853), 0.6 * sin(age * 0.7 + r.x * 6.2831853), cos(age * 0.8 + r.y * 6.2831853));
        vec3 span = hi - lo;
        vec3 home = lo + span * r + ${FILL_SWIRL.toFixed(3)} * span * swirl * w;
        vec3 f = clamp(vec3(x, y, z) + (home - vec3(x, y, z)) * w, lo, hi);
        size = min(size, ${FILL_SIZE.toFixed(3)} * min(min(span.x, span.y), span.z));
        vis = gone;
        return (uWorldFromBed * vec4(f, 1.0)).xyz;
      }
    } else {
      x = clamp(q.x, uCoverBox.x + gap, uCoverBox.y - gap);
      z = clamp(q.z, uCoverBox.z + gap, uCoverBox.w - gap);
      under = top + ssField(x, z) + max(0.0, thick * 0.5 - gap);
      y = max(top + 0.005, min(under - gap, q.y));
    }
    size = min(size, max(0.02, 2.0 * (under - y)));
    vis = gone;
    return (uWorldFromBed * vec4(x, y, z, 1.0)).xyz;
  }
`;

/**
 * Follow-up #42: the fragment side of a filled box: the opacity factor of a quad's fragment at world `w` (the inner box
 * fades out over BOX_EDGE at its walls, floor and lid; 1 when the system is not in a filled box), so no puff shows
 * outside the box however big its quad is. Shares the confinement uniforms with the vertex shader.
 */
export const BOX_CLIP_GLSL = /* glsl */ `
  uniform float uConfine;
  uniform float uConfineFill;
  uniform mat4 uBedFromWorld;
  uniform vec4 uCoverBox;
  uniform vec3 uCoverInfo;
  uniform float uFieldConst;
  float ssBoxClip(vec3 w) {
    if (uConfine < 0.5 || uConfineFill < 0.5) return 1.0;
    vec3 q = (uBedFromWorld * vec4(w, 1.0)).xyz;
    float top = uCoverInfo.x;
    float under = top + uFieldConst;
    float d = min(min(q.x - uCoverBox.x, uCoverBox.y - q.x), min(q.z - uCoverBox.z, uCoverBox.w - q.z));
    d = min(d, min(q.y - top, under - q.y));
    return clamp(d / ${BOX_EDGE.toFixed(3)}, 0.0, 1.0);
  }
`;
