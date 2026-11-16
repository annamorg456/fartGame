// Follow-up #62: gravity that respects the body. A synthetic torso leaned forward under a chain of hair lying on its
// back: the old solve hangs the chain through the back, the supported solve keeps it where the skinned hair lies;
// upright and leaning back the obstacle list and the pulls are the ones from before, exactly.
import { afterEach, describe, expect, it } from 'vitest';
import type { Capsule } from '../proxy/capsules.ts';
import { BODY_SINK, bodySupport, hairObstacles, hangOf, LEAN_FROM, LEAN_FULL, SUPPORT_REACH, supportAt, supportedPulls, torsoLean } from './bodySupport.ts';
import { type HairObstacle, obstacleDistance, solveChain } from './collide.ts';
import { add, scale, sub, type Vec3 } from './vec.ts';

const RAD = Math.PI / 180;
const P: Vec3 = [0, 1, 0];

/** A torso facing +z, leaning forward by `deg` about the pelvis, the head level above the neck. */
function torso(deg: number): { capsules: Capsule[]; up: Vec3; back: Vec3 } {
  const up: Vec3 = [0, Math.cos(deg * RAD), Math.sin(deg * RAD)];
  const back: Vec3 = [0, Math.sin(deg * RAD), -Math.cos(deg * RAD)];
  const at = (s: number, x = 0): Vec3 => add(add(P, scale(up, s)), [x, 0, 0]);
  const neck = at(0.5);
  return {
    up, back,
    capsules: [
      { id: 'pelvis', a: [-0.08, 1, 0], b: [0.08, 1, 0], radius: 0.1 },
      { id: 'spine', a: at(0), b: at(0.2), radius: 0.1 },
      { id: 'chest', a: at(0.2), b: at(0.45), radius: 0.1 },
      { id: 'head', a: add(neck, [0, 0.06, 0]), b: add(neck, [0, 0.18, 0]), radius: 0.09 },
      { id: 'upperarm_l', a: at(0.42, 0.17), b: add(at(0.42, 0.17), [0, -0.25, 0]), radius: 0.035 },
      { id: 'upperarm_r', a: at(0.42, -0.17), b: add(at(0.42, -0.17), [0, -0.25, 0]), radius: 0.035 },
    ],
  };
}

/** A chain as skinned: down the back, `off` metres above the proxies (the body is thicker than they are). */
const chainOn = (t: ReturnType<typeof torso>, off: number): Vec3[] =>
  Array.from({ length: 5 }, (_, k) => add(add(P, scale(t.up, 0.56 - 0.11 * k)), scale(t.back, 0.1 + off)));

const torsoOnly = (o: HairObstacle): boolean => o.kind === 'capsule' && o.own && o.radius > 0.095;
const clearance = (p: Vec3, obstacles: readonly HairObstacle[]): number => Math.min(...obstacles.filter(torsoOnly).map((o) => obstacleDistance(p, o).s));

/** The solve of HairMotion.write for one chain with gravity only (strength 0.6, as the long style has). */
function solve(deg: number, off: number): { rigid: Vec3[]; solved: Vec3[]; obstacles: HairObstacle[]; hold: number } {
  const t = torso(deg);
  const rigid = chainOn(t, off);
  const { obstacles, supports, hold } = hairObstacles(t.capsules, []);
  const hang = hangOf(rigid, [-Math.PI / 2, -Math.PI / 2, -Math.PI / 2, -Math.PI / 2], [0, 0, 1]);
  let pulls = [rigid.map((r, k) => scale(sub(hang.eq[k]!, r), 0.6))];
  if (hold > 0) pulls = supportedPulls(pulls, [rigid], [4], 8, supports, hold);
  return { rigid, solved: solveChain(rigid, rigid.map((r, k) => add(r, pulls[0]![k]!)), obstacles), obstacles, hold };
}

afterEach(() => {
  bodySupport.on = true;
});

describe('torso lean and support (follow-up #62)', () => {
  it('measures the forward lean of the torso from its capsules', () => {
    const lean = (deg: number): number => torsoLean(new Map(torso(deg).capsules.map((c) => [c.id, c])));
    expect(lean(0)).toBeCloseTo(0, 6);
    expect(lean(20)).toBeCloseTo(20, 6);
    expect(lean(87)).toBeCloseTo(87, 6);
    expect(lean(-30)).toBeCloseTo(-30, 6);
    expect(torsoLean(new Map())).toBe(0);
  });

  it('fades in between the two lean angles and is off upright, leaning back and when switched off', () => {
    expect(supportAt(LEAN_FROM)).toBe(0);
    expect(supportAt(3)).toBe(0);
    expect(supportAt(-40)).toBe(0);
    expect(supportAt(LEAN_FULL)).toBe(1);
    expect(supportAt(90)).toBe(1);
    const mid = supportAt((LEAN_FROM + LEAN_FULL) / 2);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
    bodySupport.on = false;
    expect(supportAt(45)).toBe(0);
  });

  it('upright, the obstacles are the ones from before follow-up #62', () => {
    const { capsules } = torso(2);
    const by = new Map(capsules.map((c) => [c.id, c]));
    const legacy: HairObstacle[] = [
      { kind: 'capsule', a: by.get('head')!.a, b: by.get('head')!.b, radius: 0.09, own: true },
      { kind: 'capsule', a: by.get('chest')!.b, b: by.get('head')!.a, radius: 0.09 * 0.55, own: true },
      ...['chest', 'spine', 'upperarm_l', 'upperarm_r'].map((id): HairObstacle => ({ kind: 'capsule', a: by.get(id)!.a, b: by.get(id)!.b, radius: by.get(id)!.radius, own: true, sink: BODY_SINK })),
      { kind: 'sphere', center: [1, 1, 1], radius: 0.2, own: false },
    ];
    const got = hairObstacles(capsules, [{ kind: 'sphere', point: [1, 1, 1], normal: [0, 1, 0], radius: 0.2, extent: 0 }]);
    expect(got.hold).toBe(0);
    expect(got.supports).toEqual([]);
    expect(got.obstacles).toEqual(legacy);
  });

  it('leaning, the chest and spine hold the hair and the pelvis and the shoulder girdle join them', () => {
    const got = hairObstacles(torso(20).capsules, []);
    expect(got.hold).toBe(1);
    expect(got.supports.length).toBe(4);
    expect(got.obstacles.filter((o) => o.kind === 'capsule' && o.reach === SUPPORT_REACH).length).toBe(4);
    expect(got.obstacles.filter((o) => o.kind === 'capsule' && o.loose).length).toBe(2);
  });
});

describe('hair on a back that leans forward under it (follow-up #62)', () => {
  it('the solve before follow-up #62 hangs the chain into the back', () => {
    bodySupport.on = false;
    const { rigid, solved, obstacles } = solve(20, 0.05);
    const sunk = Math.max(...rigid.map((r, k) => clearance(r, obstacles) - clearance(solved[k]!, obstacles)));
    expect(sunk).toBeGreaterThan(0.025);
  });

  it('the supported solve keeps every node where the skinned hair lies, at any lean', () => {
    for (const deg of [10, 15, 20, 30, 45, 60, 87]) {
      for (const off of [0.01, 0.03, 0.05]) {
        const { rigid, solved, obstacles } = solve(deg, off);
        for (let k = 1; k < rigid.length; k++) {
          expect(clearance(solved[k]!, obstacles), `${deg} deg, ${off} m, node ${k}`).toBeGreaterThan(clearance(rigid[k]!, obstacles) - 0.002);
          expect(solved[k]!.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });

  it('upright and leaning back the pull is untouched (the hair hangs free)', () => {
    for (const deg of [0, 4, -20, -60]) expect(solve(deg, 0.03).hold).toBe(0);
    // Leaning, hair further from the torso than the reach hangs as before.
    const t = torso(30);
    const far = chainOn(t, SUPPORT_REACH + 0.05);
    const { supports, hold } = hairObstacles(t.capsules, []);
    const pulls = [far.map((): Vec3 => [0, -0.02, 0.05])];
    expect(supportedPulls(pulls, [far], [4], 8, supports, hold)).toEqual(pulls);
  });

  it('never lengthens a pull, and holds the locks in the sectors beside held hair', () => {
    const t = torso(30);
    const rigid = chainOn(t, 0.03);
    const { supports, hold } = hairObstacles(t.capsules, []);
    const hang = hangOf(rigid, undefined, [0, 0, 1]);
    const raw = rigid.map((r, k) => scale(sub(hang.eq[k]!, r), 0.6));
    const free = Array.from({ length: 5 }, (_, k): Vec3 => [0.4, 1.6 - 0.05 * k, 0.3]);
    const freePull = free.map((): Vec3 => [0, 0, -0.04]);
    const [held, beside, away] = supportedPulls([raw, freePull, freePull], [rigid, free, free], [4, 5, 7], 8, supports, hold) as [Vec3[], Vec3[], Vec3[]];
    held.forEach((g, k) => expect(Math.hypot(...g)).toBeLessThanOrEqual(Math.hypot(...raw[k]!) + 1e-12));
    expect(Math.hypot(...held[4]!)).toBeLessThan(0.1 * Math.hypot(...raw[4]!));
    expect(Math.hypot(...beside[4]!)).toBeLessThan(0.1 * 0.04);
    expect(away).toEqual(freePull);
  });
});
