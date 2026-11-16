import { describe, expect, it } from 'vitest';
import { capsuleBottom, ceilingField, pressFromAbove } from './contactsAbove.ts';
import { capsuleTop, FIELD_INFLATE, type FieldCapsule, Heightfield } from './heightfield.ts';
import { bedSupport } from './model.ts';

const support = bedSupport('furniture.bed_double');
const top = support.top;
/** A body lying on its back along the bed (bed space: head at −Z), centered at x. */
const lying = (x: number, y: number, radius = 0.12): FieldCapsule => ({ a: [x, y, -0.5], b: [x, y, 0.6], radius });

describe('blanket contacts from above (CLIP2, SPEC §41)', () => {
  it('finds the lowest point of a capsule on a vertical line', () => {
    const c = lying(0, top + 0.3);
    expect(capsuleBottom(c, 0, 0)).toBeCloseTo(top + 0.3 - 0.12, 6);
    expect(capsuleTop(c, 0, 0)).toBeCloseTo(top + 0.3 + 0.12, 6);
    expect(capsuleBottom(c, 0.5, 0)).toBeNull();
  });

  it('presses the cloth onto the body below, never into it', () => {
    const lower = lying(0, top + 0.12);
    const field = new Heightfield(support);
    field.build([lower]);
    // Someone lying on top, slightly above the lower body: bottom 3 cm above the lower body's top.
    const upper = lying(0, top + 0.12 + 0.12 + 0.03 + 0.14, 0.14);
    const ix = Math.floor((0 - field.x0) / field.dx);
    const iz = Math.floor((0 - field.z0) / field.dz);
    const i = iz * field.nx + ix;
    const before = field.data[i]!;
    const changed = pressFromAbove(field, [upper]);
    const ceiling = (capsuleBottom(upper, field.x0 + (ix + 0.5) * field.dx, field.z0 + (iz + 0.5) * field.dz) ?? 0) - top - FIELD_INFLATE;
    expect(field.data[i]!).toBeLessThanOrEqual(Math.max(field.raw[i]!, ceiling) + 1e-6);
    expect(field.data[i]!).toBeGreaterThanOrEqual(field.raw[i]! - 1e-6);
    expect(before).toBeGreaterThanOrEqual(field.data[i]!);
    expect(typeof changed).toBe('boolean');
  });

  it('lowers the skirt between two bodies under a presser', () => {
    const field = new Heightfield(support);
    field.build([lying(-0.25, top + 0.12), lying(0.25, top + 0.12)]);
    const ix = Math.floor((0 - field.x0) / field.dx);
    const iz = Math.floor((0 - field.z0) / field.dz);
    const i = iz * field.nx + ix;
    const skirt = field.data[i]!;
    expect(skirt).toBeGreaterThan(0);
    // A presser lying across the middle, low (bottom below the skirt there).
    const presser: FieldCapsule = { a: [-0.6, top + 0.16, 0], b: [0.6, top + 0.16, 0], radius: 0.1 };
    expect(pressFromAbove(field, [presser])).toBe(true);
    expect(field.data[i]!).toBeLessThan(skirt);
    expect(field.data[i]!).toBeGreaterThanOrEqual(field.raw[i]!);
  });

  it('has no ceiling without bodies on top over the field', () => {
    const field = new Heightfield(support);
    field.build([lying(0, top + 0.12)]);
    expect(ceilingField(field, [])).toBeNull();
    expect(ceilingField(field, [{ a: [5, 1, 5], b: [6, 1, 5], radius: 0.1 }])).toBeNull();
  });
});
