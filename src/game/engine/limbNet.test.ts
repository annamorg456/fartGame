import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { deepest, inCapsule, outOfSolid, SOLIDS } from './limbNet.ts';
import type { Capsule } from './bodyContact.ts';
import { bendTwoBone } from './twoBone.ts';

const cap = (part: Capsule['part']): Capsule => ({ part, a: new Vector3(0, 0, 0), b: new Vector3(1, 0, 0), ra: 0.1, rb: 0.1 });

describe('limb net', () => {
  it('finds how deep a ball is in a limb, and the way out', () => {
    const way = new Vector3();
    expect(inCapsule(new Vector3(0.5, 0.08, 0), 0.05, cap('thigh'), way)).toBeCloseTo(0.07, 6);
    expect(way.y).toBeCloseTo(1, 6);
    expect(inCapsule(new Vector3(0.5, 0.3, 0), 0.05, cap('thigh'), way)).toBe(0);
  });
  it('only counts the parts asked for', () => {
    const balls = [{ p: new Vector3(0.5, 0, 0), r: 0.02 }];
    expect(deepest(balls, [cap('thigh')], new Set(['thigh']))).toBeGreaterThan(0.1);
    expect(deepest(balls, [cap('thigh')], new Set(['chest']))).toBe(0);
  });
  it('bends a limb to its goal with its bones as long as they were', () => {
    const pose = { root: new Vector3(0, 1, 0), mid: new Vector3(0, 0.6, 0.1), end: new Vector3(0, 0.2, 0) };
    const to = bendTwoBone(pose, new Vector3(0.1, 0.3, 0.05))!;
    expect(to.end.distanceTo(new Vector3(0.1, 0.3, 0.05))).toBeLessThan(1e-3);
    expect(to.mid.distanceTo(to.root)).toBeCloseTo(pose.mid.distanceTo(pose.root), 5);
    expect(to.end.distanceTo(to.mid)).toBeCloseTo(pose.end.distanceTo(pose.mid), 5);
    // The knee stays on its side, or goes where it is pulled.
    expect(to.mid.z).toBeGreaterThan(0);
    expect(bendTwoBone(pose, pose.end, new Vector3(0.3, 0, 0))!.mid.x).toBeGreaterThan(0.02);
  });
  it('takes an arm out of a table by the shorter way', () => {
    const table = SOLIDS[0]!;
    const [x0, z0, x1, z1] = table.rect;
    const inside = new Vector3((x0 + x1) / 2, table.y1 - 0.01, (z0 + z1) / 2);
    expect(outOfSolid(inside, 0.03, table)!.y).toBeCloseTo(0.04, 6);
    expect(outOfSolid(new Vector3(x1 + 0.01, table.y1 - 0.03, inside.z), 0.03, table)!.x).toBeCloseTo(0.02, 6);
    expect(outOfSolid(new Vector3(inside.x, table.y1 + 0.05, inside.z), 0.03, table)).toBeNull();
    expect(outOfSolid(new Vector3(inside.x, table.y0 - 0.2, inside.z), 0.03, table)).toBeNull();
  });
});
