// PERF6: the incremental parametric blanket gives exactly the full fill's grid; the pooled signature and the masked
// fold occlusion match what they replace.
import { describe, expect, it } from 'vitest';
import type { BufferAttribute } from 'three';
import { foldOcclusion } from './blanketExtras.ts';
import { BlanketMesh, type BlanketBump } from './blanketMesh.ts';
import type { FieldCapsule } from './heightfield.ts';
import { BodySignature, dilateGrid } from './incremental.ts';
import { bedSupport } from './model.ts';
import { fillGrid, GRID_ACROSS, GRID_ALONG, gridNormals, prepareShape, type ShapeInput } from './shape.ts';

const support = bedSupport('furniture.bed_double');
const params: ShapeInput = { cover: 1, fold: 0.4, sideLiftL: 0, sideLiftR: 0, wrinkle: 0.6, seed: 3 };
const y = support.top + 0.12;

function body(dx: number, arm: number): FieldCapsule[] {
  const z0 = support.centerZ - support.length / 2;
  return [
    { a: [dx, y, z0 + 0.4], b: [dx, y, z0 + 1.0], radius: 0.16 },
    { a: [dx, y, z0 + 1.0], b: [dx + 0.1, y, z0 + 1.8], radius: 0.08 },
    { a: [dx + 0.25, y + arm, z0 + 0.5], b: [dx + 0.3, y + arm, z0 + 0.9], radius: 0.05 },
  ];
}

const array = (mesh: BlanketMesh, name: string): Float32Array => (mesh.geometry.getAttribute(name) as BufferAttribute).array as Float32Array;

describe('incremental parametric blanket (PERF6)', () => {
  it('a field-only change refills to exactly the full fill', () => {
    const bumps: BlanketBump[] = [{ x: 0.1, z: support.centerZ, sigma: 0.1, height: 0.03 }];
    const moving = new BlanketMesh(support);
    moving.update(params, body(0, 0), bumps);
    expect(moving.update(params, body(0, 0.06), bumps)).toBe(true);
    expect(moving.update(params, body(0.02, 0.1), [])).toBe(true);
    const fresh = new BlanketMesh(support);
    fresh.update(params, body(0.02, 0.1), []);
    for (const name of ['position', 'normal', 'color']) expect(array(moving, name)).toEqual(array(fresh, name));
  });

  it('an unchanged body does not refill; the editor tolerance ignores sub-2 mm drift', () => {
    const mesh = new BlanketMesh(support);
    mesh.update(params, body(0, 0));
    expect(mesh.update(params, body(0, 0))).toBe(false);
    mesh.tolerance = 0.002;
    expect(mesh.update(params, body(0.001, 0))).toBe(false);
    expect(mesh.update(params, body(0.0015, 0))).toBe(false);
    expect(mesh.update(params, body(0.003, 0))).toBe(true);
  });

  it('the pooled signature compares like the arrays it replaces', () => {
    const a = new BodySignature();
    const b = new BodySignature();
    a.write(body(0, 0), [], 2, []);
    b.write(body(0, 0), [], 2, []);
    expect(a.same(b, 1e-5)).toBe(true);
    b.write(body(0, 0), [], 0, []);
    expect(a.same(b, 1e-5)).toBe(false);
    b.write(body(0.01, 0), [], 2, []);
    expect(a.same(b, 1e-5)).toBe(false);
    expect(a.same(b, 0.02)).toBe(true);
    const copy = new BodySignature();
    copy.copyFrom(a);
    expect(copy.same(a, 0)).toBe(true);
  });

  it('masked fold occlusion writes only the marked vertices, the same values as the whole pass', () => {
    const c = prepareShape(params, support);
    const count = (GRID_ALONG + 1) * (GRID_ACROSS + 1);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    fillGrid(c, null, positions);
    gridNormals(positions, normals);
    const whole = new Float32Array(count * 3);
    foldOcclusion(positions, normals, GRID_ALONG, GRID_ACROSS, 0.5, whole);
    const mask = new Uint8Array(count);
    mask[500] = 1;
    const grown = new Uint8Array(count);
    const range = dilateGrid(mask, GRID_ALONG, GRID_ACROSS, grown);
    expect(range.count).toBe(5);
    const masked = new Float32Array(count * 3).fill(-1);
    foldOcclusion(positions, normals, GRID_ALONG, GRID_ACROSS, 0.5, masked, grown);
    for (let v = 0; v < count; v++) {
      if (grown[v]) expect(masked[v * 3]).toBe(whole[v * 3]);
      else expect(masked[v * 3]).toBe(-1);
    }
  });
});
