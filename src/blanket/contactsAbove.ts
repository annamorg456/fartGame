// Blankets between bodies (CLIP2, SPEC §41): someone sitting or lying on top of a blanket that covers someone else
// presses the blanket onto the lower body. The BL heightfield (heightfield.ts) holds the bodies under the cloth (their
// tops, smoothed into a skirt); the bodies on top give a ceiling: on each vertical line the lowest point of their proxy
// capsules, minus the clearance. The cloth is lowered to the ceiling where it would rise above it; the lowering is
// spread a little around the presser (box blur of the press, maxed with the press itself) so the cloth slopes down to
// it instead of stepping, and it never goes below the raw tops of the bodies underneath. So the blanket passes through
// neither body: when the two bodies themselves overlap, the lower body wins (the upper one hides the cloth there).
// Pure: no three.js.
import { capsuleTop, FIELD_INFLATE, type FieldCapsule, type Heightfield } from './heightfield.ts';

/** How far (m) above its usual bottom a capsule at the field border (weight 0) presses: it fades in like the field. */
const FADE_LIFT = 0.5;

/** Lowest point of a capsule on the vertical line through (x, z), or null when the line misses it (exact). */
export function capsuleBottom(c: FieldCapsule, x: number, z: number): number | null {
  const top = capsuleTop({ a: [c.a[0], -c.a[1], c.a[2]], b: [c.b[0], -c.b[1], c.b[2]], radius: c.radius }, x, z);
  return top === null ? null : -top;
}

/**
 * The ceiling the bodies on top set (height above the mattress top, per field cell, row-major like the field), or
 * null when none of them is over the field. Cells no capsule covers are +Infinity.
 */
export function ceilingField(field: Heightfield, above: readonly FieldCapsule[], inflate = FIELD_INFLATE): Float32Array | null {
  const { nx, nz } = field;
  const out = new Float32Array(nx * nz).fill(Infinity);
  let any = false;
  for (const src of above) {
    const weight = src.weight ?? 1;
    if (!(weight > 0)) continue;
    const c: FieldCapsule = { a: src.a, b: src.b, radius: src.radius + inflate };
    const ix0 = Math.max(0, Math.floor((Math.min(c.a[0], c.b[0]) - c.radius - field.x0) / field.dx));
    const ix1 = Math.min(nx - 1, Math.floor((Math.max(c.a[0], c.b[0]) + c.radius - field.x0) / field.dx));
    const iz0 = Math.max(0, Math.floor((Math.min(c.a[2], c.b[2]) - c.radius - field.z0) / field.dz));
    const iz1 = Math.min(nz - 1, Math.floor((Math.max(c.a[2], c.b[2]) + c.radius - field.z0) / field.dz));
    for (let iz = iz0; iz <= iz1; iz++) {
      const z = field.z0 + (iz + 0.5) * field.dz;
      for (let ix = ix0; ix <= ix1; ix++) {
        const y = capsuleBottom(c, field.x0 + (ix + 0.5) * field.dx, z);
        if (y === null) continue;
        const h = y - field.top + (1 - weight) * FADE_LIFT;
        const i = iz * nx + ix;
        if (h < out[i]!) {
          out[i] = h;
          any = true;
        }
      }
    }
  }
  return any ? out : null;
}

/**
 * Presses the field down under the bodies on top (after build() and the fart bumps). Returns true when anything
 * changed (the field's version is bumped then).
 */
export function pressFromAbove(field: Heightfield, above: readonly FieldCapsule[], inflate = FIELD_INFLATE): boolean {
  // PERF6: nobody on top (the usual case) needs no ceiling field.
  if (above.length === 0) return false;
  const ceiling = ceilingField(field, above, inflate);
  if (!ceiling) return false;
  const { nx, nz, data, raw } = field;
  const press = new Float32Array(nx * nz);
  let any = false;
  for (let i = 0; i < press.length; i++) {
    const p = data[i]! - ceiling[i]!;
    if (p > 0) {
      press[i] = p;
      any = true;
    }
  }
  if (!any) return false;
  const soft = blur(press, nx, nz, 2);
  for (let i = 0; i < data.length; i++) {
    const p = Math.max(press[i]!, soft[i]!);
    if (p > 0) data[i] = Math.max(raw[i]!, data[i]! - p);
  }
  field.version++;
  return true;
}

/** Box blur of radius r, rows then columns (outside cells count as 0). */
function blur(src: Float32Array, nx: number, nz: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const w = 2 * r + 1;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      let acc = 0;
      for (let k = Math.max(0, ix - r); k <= Math.min(nx - 1, ix + r); k++) acc += src[iz * nx + k]!;
      tmp[iz * nx + ix] = acc / w;
    }
  }
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      let acc = 0;
      for (let k = Math.max(0, iz - r); k <= Math.min(nz - 1, iz + r); k++) acc += tmp[k * nx + ix]!;
      out[iz * nx + ix] = acc / w;
    }
  }
  return out;
}
