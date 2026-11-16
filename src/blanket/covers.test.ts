// BL3: trapped gas, releases, "Fill the bed" and confinement under the blanket (SPEC §38).
import { describe, expect, it } from 'vitest';
import type { SceneEvent } from '../animation/timeline/model.ts';
import { confinePoint, type ConfineVolume, fieldHeight, isWisp } from '../particles/confine.ts';
import { fillBedSlots, frameOffset, spreadCenters } from './fillBed.ts';
import { bedSupport } from './model.ts';
import {
  burstScale, coverDrops, mergeOpenings, type ReleaseCandidate, releaseTimes, resolveReleases, upwardCrossings, valueOpenings,
} from './release.ts';
import { coverSlide } from './shape.ts';
import {
  type CoverState, coverEdgeZ, GAS_TAU, hipsCovered, trappedAmount, type TrappedFart, trappedFarts,
} from './trappedGas.ts';

const support = bedSupport('furniture.bed_double');
const closed: CoverState = { cover: 0.9, sideLiftL: 0, sideLiftR: 0 };
const fart = (t: number, amount = 1, id = `f${t}`): TrappedFart => ({ eventId: id, characterId: 'c', t, amount, x: 0.3, z: 0.1, palette: 'green' });
const event = (t: number, sizeScale = 1): SceneEvent => ({ id: `e${t}`, t, kind: 'fart', presetId: 'fart-puff', palette: 'green', sizeScale, seed: 1 });

describe('trapped gas', () => {
  it('counts hips under a closed cover, not past the fold, a lifted side or off the bed', () => {
    const hips = { x: 0.3, y: support.top + 0.12, z: 0.1 };
    expect(hipsCovered(support, closed, hips)).toBe(true);
    expect(hipsCovered(support, { ...closed, cover: 0.2 }, hips)).toBe(false);
    expect(hipsCovered(support, { ...closed, sideLiftL: 0.6 }, hips)).toBe(false);
    expect(hipsCovered(support, { ...closed, sideLiftR: 0.6 }, hips)).toBe(true);
    expect(hipsCovered(support, closed, { ...hips, x: 1.2 })).toBe(false);
  });

  it('decays with tau, sums several farts and resets at a release', () => {
    const farts = [fart(1), fart(3, 2)];
    expect(trappedAmount(farts, [], 0.5)).toBe(0);
    expect(trappedAmount(farts, [], 1)).toBeCloseTo(1);
    expect(trappedAmount(farts, [], 1 + GAS_TAU)).toBeCloseTo(Math.exp(-1) + 2 * Math.exp(-(GAS_TAU - 2) / GAS_TAU));
    expect(trappedAmount(farts, [], 3)).toBeGreaterThan(trappedAmount(farts, [], 2.9));
    // A release at 5 lets G(5) out (it still counts at 5) and resets it after.
    expect(trappedAmount(farts, [5], 5)).toBeGreaterThan(2.5);
    expect(trappedAmount(farts, [5], 5.01)).toBe(0);
    expect(trappedAmount([...farts, fart(6)], [5], 6)).toBeCloseTo(1);
  });

  it('keeps only the farts of covered hips', () => {
    const hipsAt = (id: string): { x: number; y: number; z: number } | null => (id === 'in' ? { x: -0.3, y: 0.66, z: 0.2 } : null);
    const list = trappedFarts(support, [{ characterId: 'in', event: event(1) }, { characterId: 'out', event: event(2) }], hipsAt, () => closed);
    expect(list.map((f) => f.characterId)).toEqual(['in']);
  });

  it('traps whoopee cushion triggers under the cover too (T1 bedtime prank)', () => {
    const cushionAt = (): { x: number; y: number; z: number } => ({ x: 0.38, y: 0.54, z: 0.02 });
    const trigger: SceneEvent = { ...event(3), id: 'c3', kind: 'prop-trigger' };
    expect(trappedFarts(support, [{ characterId: 'cushion', event: trigger }], cushionAt, () => closed).map((f) => f.eventId)).toEqual(['c3']);
    // Turned back to 0.3 (as during a get-in), the cushion lies in the open.
    expect(trappedFarts(support, [{ characterId: 'cushion', event: trigger }], cushionAt, () => ({ ...closed, cover: 0.3 }))).toEqual([]);
  });

  it('slides the cover edge past the pillows above cover 1', () => {
    expect(coverSlide(support, 1)).toBe(0);
    expect(coverSlide(support, 1.25)).toBeGreaterThan(0.4);
    expect(coverEdgeZ(support, 1.25)).toBeLessThan(support.pillowArea.minZ + 0.1);
    expect(coverEdgeZ(support, 0.5)).toBeGreaterThan(coverEdgeZ(support, 1));
  });
});

describe('releases', () => {
  it('finds side lifts crossing 0.4 and fast cover drops', () => {
    const lift = (t: number): number => (t < 2 ? 0 : Math.min(1, (t - 2) / 0.5));
    const ups = upwardCrossings(lift, 0, 5);
    expect(ups).toHaveLength(1);
    expect(ups[0]).toBeCloseTo(2.2, 2);
    const cover = (t: number): number => (t < 3 ? 0.9 : Math.max(0.3, 0.9 - (t - 3) * 2));
    const drops = coverDrops(cover, 0, 6);
    expect(drops).toHaveLength(1);
    expect(drops[0]).toBeGreaterThan(3);
    expect(drops[0]).toBeLessThan(3.25);
    const slow = (t: number): number => 0.9 - t * 0.05;
    expect(coverDrops(slow, 0, 10)).toHaveLength(0);
  });

  it('merges close openings (explicit causes win) and lets manual releases replace derived ones', () => {
    const c = (t: number, cause: ReleaseCandidate['cause'], lifterId: string | null = null): ReleaseCandidate => ({ t, cause, side: 'l', lifterId });
    const merged = mergeOpenings([c(2.1, 'lift-l'), c(2, 'action', 'bob'), c(5, 'cover'), c(5.2, 'manual')]);
    expect(merged.map((m) => [m.t, m.cause, m.lifterId])).toEqual([[2, 'action', 'bob'], [5.2, 'manual', null]]);
  });

  it('sizes the release by the trapped amount: bigger after two farts than after one', () => {
    const state = (t: number): CoverState => ({ cover: 0.9, sideLiftL: t > 6 ? 1 : 0, sideLiftR: 0 });
    const openings = mergeOpenings(valueOpenings(state, 0, 10));
    const one = resolveReleases('b', support, [fart(1)], openings, state);
    const two = resolveReleases('b', support, [fart(1), fart(2)], openings, state);
    expect(one).toHaveLength(1);
    expect(two[0]!.amount).toBeGreaterThan(one[0]!.amount);
    expect(burstScale(two[0]!.amount)).toBeGreaterThan(burstScale(one[0]!.amount));
    expect(one[0]!.origin[0]).toBeGreaterThan(support.width / 2);
    // No gas: no derived release; the same document gives the same releases.
    expect(resolveReleases('b', support, [], openings, state)).toHaveLength(0);
    expect(releaseTimes(resolveReleases('b', support, [fart(1)], openings, state))).toEqual(releaseTimes(one));
  });
});

describe('fill the bed', () => {
  it('spreads bodies across the usable width, squeezing when they do not fit', () => {
    const fit = spreadCenters([0.4, 0.4], 1.5);
    expect(fit[0]).toBeCloseTo(-0.375);
    expect(fit[1]).toBeCloseTo(0.375);
    const tight = spreadCenters([0.5, 0.5, 0.5, 0.5], 1.5);
    expect(tight[0]).toBeCloseTo(-0.5625);
    expect(tight[3]).toBeCloseTo(0.5625);
  });

  it('maps a bed-space point into an anchor frame', () => {
    expect(frameOffset({ id: 'a', position: [0.38, 0.58, 0], rotationYDeg: 0 }, 0.1, 0)).toEqual([-0.28, 0, 0]);
    const side = frameOffset({ id: 'a', position: [0.38, 0.58, 0], rotationYDeg: -90 }, 0.1, 0);
    expect(side[0]).toBeCloseTo(0);
    expect(side[2]).toBeCloseTo(0.28);
  });

  it('alternates back and side, desyncs the loops and stays on the mattress', () => {
    const lie = (pose: 'lay-back' | 'lay-side', half: 'l' | 'r') => ({
      id: half === 'l' ? 'lie_left' : 'lie_right', position: [half === 'l' ? 0.38 : -0.38, 0.58, pose === 'lay-side' ? 0 : -0.15] as [number, number, number],
      rotationYDeg: pose === 'lay-side' ? -90 : 0,
    });
    const bodies = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, width: 0.46 }));
    const slots = fillBedSlots(support, bodies, { seed: 7, lie, loopLength: () => 6 });
    expect(slots).toHaveLength(4);
    expect(slots.map((s) => s.pose)).toEqual(['lay-back', 'lay-side', 'lay-back', 'lay-side']);
    expect(new Set(slots.map((s) => s.poseOffset)).size).toBeGreaterThan(1);
    for (const s of slots) expect(Math.abs(s.x)).toBeLessThan(support.width / 2);
    expect(slots[0]!.x).toBeGreaterThan(slots[3]!.x);
  });
});

describe('confinement', () => {
  const nx = 4;
  const nz = 4;
  const data = new Float32Array(nx * nz).fill(0.2);
  const volume: ConfineVolume = {
    field: { data, nx, nz, x0: -0.8, z0: -1, dx: 0.4, dz: 0.5 }, top: 0.54, thickness: 0.03,
    minX: -0.8, maxX: 0.8, minZ: -0.2, maxZ: 1, leak: 0.1,
  };

  it('samples the field bilinearly', () => {
    expect(fieldHeight(volume.field, 0, 0)).toBeCloseTo(0.2);
    expect(fieldHeight(null, 0, 0)).toBe(0);
  });

  it('keeps trapped particles below the cloth and inside the covered area, shrinking them to fit', () => {
    const under = volume.top + 0.2;
    const c = confinePoint(volume, [2, 3, -2], [0, 0.6, 0], 0.8, 0.5);
    expect(c.position[0]).toBeLessThan(volume.maxX);
    expect(c.position[2]).toBeGreaterThan(volume.minZ);
    expect(c.position[1]).toBeLessThan(under);
    expect(c.position[1] + c.size / 2).toBeLessThanOrEqual(under + 0.016);
    expect(c.alpha).toBe(1);
    expect(confinePoint(volume, [0, 0.6, 0], [0, 0.6, 0], 0.2, 0.5, 1).alpha).toBe(0);
  });

  it('lets the leak share out at the nearest hem as faint wisps', () => {
    expect(isWisp(0.05, 0.1)).toBe(true);
    expect(isWisp(0.5, 0.1)).toBe(false);
    const w = confinePoint(volume, [0.7, 0.6, 0.3], [0.7, 0.6, 0.3], 0.4, 0.05);
    expect(w.position[0]).toBeGreaterThan(volume.maxX);
    expect(w.alpha).toBeLessThan(1);
  });
});
