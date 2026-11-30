import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { headRadii, headRadius, HEAD_COLS, HEAD_ROWS } from './headMap.ts';
import { FLESH_MAX, pressed, pressPoint, type PressState } from './press.ts';

/** A ball's triangles (three points each), radius `r` round the origin. */
function ball(r: number, n = 24): Float32Array {
  const at = (u: number, v: number): number[] => {
    const a = (u / n) * 2 * Math.PI;
    const b = (v / n) * Math.PI;
    return [r * Math.sin(b) * Math.sin(a), r * Math.cos(b), r * Math.sin(b) * Math.cos(a)];
  };
  const out: number[] = [];
  for (let u = 0; u < n; u++) for (let v = 0; v < n; v++) out.push(...at(u, v), ...at(u + 1, v), ...at(u, v + 1), ...at(u + 1, v), ...at(u + 1, v + 1), ...at(u, v + 1));
  return new Float32Array(out);
}

describe('pressed', () => {
  it('puts what is inside just outside and leaves what is far', () => {
    expect(pressed(-0.05, 0.012)).toBeGreaterThan(0);
    expect(pressed(-0.05, 0.012)).toBeLessThan(0.002);
    expect(pressed(0.1, 0.012)).toBeCloseTo(0.1, 3);
  });
  it('keeps the order of points (nothing folds)', () => {
    let last = -1;
    for (let d = -0.08; d < 0.08; d += 0.002) {
      const p = pressed(d, 0.012);
      expect(p).toBeGreaterThan(last);
      last = p;
    }
  });
});

describe('the head outline', () => {
  const radii = headRadii(ball(0.1), new Float32Array(0), new Vector3());
  it('has a radius in every direction', () => {
    expect(radii).toHaveLength(HEAD_COLS * HEAD_ROWS);
    expect(Math.min(...radii)).toBeGreaterThan(0.098);
    expect(headRadius(radii, 0, 0, 1)).toBeCloseTo(0.1, 2);
    expect(headRadius(radii, 0.3, 1, -0.2)).toBeCloseTo(0.1, 2);
  });
  it('counts the hair close to it, not what hangs away', () => {
    const haired = headRadii(ball(0.1), new Float32Array([0, 0.109, 0, 0, 0, -0.18]), new Vector3());
    expect(headRadius(haired, 0, 1, 0)).toBeGreaterThan(0.1);
    // (A strand 8 cm off the skin counts as hair to 1.6 cm.)
    expect(Math.max(...haired)).toBeLessThanOrEqual(0.1162);
  });
});

describe('pressPoint', () => {
  const head: PressState = { caps: [], head: { radii: headRadii(ball(0.1), new Float32Array(0), new Vector3()), matrix: new Matrix4(), centre: new Vector3() } };
  const caps: PressState = { head: null, caps: [{ a: new Vector3(0, 0, 0), b: new Vector3(0, 0, 0.3), ra: 0.05, rb: 0.05 }] };
  it('moves soft skin out of a head, hard skin not at all', () => {
    expect(pressPoint(new Vector3(0, 0, 0.06), 1, head).length()).toBeGreaterThan(0.1);
    expect(pressPoint(new Vector3(0, 0, 0.06), 0, head).z).toBe(0.06);
    expect(pressPoint(new Vector3(0, 0, 0.06), 0.5, head).z).toBeLessThan(0.1);
  });
  it('moves no further than flesh gives', () => {
    const p = pressPoint(new Vector3(0, 0, 0.002), 1, head);
    expect(p.z).toBeLessThanOrEqual(0.002 + FLESH_MAX + 1e-6);
  });
  it('moves skin out of a limb sideways', () => {
    const p = pressPoint(new Vector3(0.03, 0, 0.15), 1, caps);
    expect(p.x).toBeGreaterThan(0.05);
    expect(p.z).toBeCloseTo(0.15, 5);
    expect(pressPoint(new Vector3(0.2, 0, 0.15), 1, caps).x).toBeCloseTo(0.2, 5);
  });
});
