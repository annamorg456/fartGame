// BLQ2 (SPEC §44.2): grab windows and constraint strength, tuck pins, pressure from the gas amount, opening detection
// from a synthetic cloth, and determinism of bakes with hands, a wrap and gas.
import { describe, expect, it } from 'vitest';
import { clothSize, bedSupport } from '../model.ts';
import { bakeAll, type Checkpoint } from './bake.ts';
import { ClothCache } from './cache.ts';
import {
  ClothGrabs, GRAB_MAX, GRAB_RADIUS, GRAB_STRENGTH, HAND_FLOATS, handGrab, mirrorWindows, steppedGrab, windowGrab,
} from './grab.ts';
import { backfillLateBodies, bakeStatic, BODY_FLOATS, BUMP_FLOATS, CAPSULE_FLOATS, CAPSULE_SLOTS, emptyInputs, MAX_BODIES, MAX_BUMPS, PARAM_FLOATS } from './inputs.ts';
import { hemOpenings, OPEN_AREA, OPENING_FLOATS, openingEvents } from './openings.ts';
import { EMPTY_AMOUNT, GAS_VOLUME, GasPockets, injectShare, POCKET_INPUT_FLOATS } from './pressure.ts';
import { tuckPins, TUCK_WEIGHT } from './tuck.ts';
import { ClothWrap, TORSO_FLOATS } from './wrap.ts';

const support = bedSupport('furniture.bed_double');

describe('grab windows', () => {
  it('ramps in and out and is zero outside', () => {
    const w = { from: 1, to: 2 };
    expect(windowGrab(w, 0.9)).toBe(0);
    expect(windowGrab(w, 2.1)).toBe(0);
    expect(windowGrab(w, 1.5)).toBe(1);
    const early = windowGrab(w, 1.05);
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(1);
  });

  it('reads each hand separately and mirrors for the right side', () => {
    const windows = [{ hand: 'r' as const, from: 0.5, to: 1.5 }];
    expect(handGrab(windows, 'r', 1)).toBe(1);
    expect(handGrab(windows, 'l', 1)).toBe(0);
    expect(handGrab(mirrorWindows(windows), 'l', 1)).toBe(1);
  });

  it('keyed grabs step on and off with a short ramp', () => {
    const keys = [{ t: 0, value: 0 }, { t: 1, value: 1 }, { t: 2, value: 0 }];
    expect(steppedGrab(keys, 0, 0.5)).toBe(0);
    expect(steppedGrab(keys, 0, 1.5)).toBe(1);
    expect(steppedGrab(keys, 0, 1.03)).toBeGreaterThan(0);
    expect(steppedGrab(keys, 0, 1.03)).toBeLessThan(1);
    expect(steppedGrab(keys, 0, 2.5)).toBe(0);
  });
});

/** A flat grid of na × nw segments at height y. */
function flat(na: number, nw: number, d: number, y = 0): Float64Array {
  const x = new Float64Array((na + 1) * (nw + 1) * 3);
  for (let i = 0; i <= na; i++) for (let j = 0; j <= nw; j++) {
    const o = (i * (nw + 1) + j) * 3;
    x[o] = j * d;
    x[o + 1] = y;
    x[o + 2] = i * d;
  }
  return x;
}

describe('grab constraints', () => {
  it('takes the nearest particles within reach and pins them to the moving hand', () => {
    const na = 10;
    const nw = 10;
    const n = (na + 1) * (nw + 1);
    const x = flat(na, nw, 0.05);
    const grabs = new ClothGrabs(2);
    const h0 = new Float64Array(2 * HAND_FLOATS);
    const h1 = new Float64Array(2 * HAND_FLOATS);
    h0.set([0.25, 0.02, 0.25, 1], 0);
    h1.set([0.25, 0.22, 0.25, 1], 0);
    const weight = new Float64Array(n);
    const from = new Float64Array(n * 3);
    const to = new Float64Array(n * 3);
    expect(grabs.update(x, n, h0, h1, weight, from, to)).toBe(1);
    const held = grabs.held(0);
    expect(held.length).toBeGreaterThan(0);
    expect(held.length).toBeLessThanOrEqual(GRAB_MAX);
    for (const p of held) {
      expect(Math.hypot(x[p * 3]! - 0.25, x[p * 3 + 1]! - 0.22, x[p * 3 + 2]! - 0.25)).toBeLessThan(GRAB_RADIUS + 0.2);
      expect(weight[p]!).toBeGreaterThan(0);
      expect(weight[p]!).toBeLessThanOrEqual(GRAB_STRENGTH);
      // The target moves up with the hand by 20 cm.
      expect(to[p * 3 + 1]! - from[p * 3 + 1]!).toBeCloseTo(0.2, 6);
    }
    expect(grabs.held(1)).toEqual([]);
    // Opening the hand lets go.
    h1[3] = 0;
    weight.fill(0);
    grabs.update(x, n, h0, h1, weight, from, to);
    expect(grabs.holding).toBe(0);
  });

  it('a weaker grab pins less, and the state round-trips through a checkpoint', () => {
    const na = 6;
    const nw = 6;
    const n = (na + 1) * (nw + 1);
    const x = flat(na, nw, 0.05);
    const hand = new Float64Array(HAND_FLOATS);
    hand.set([0.15, 0, 0.15, 0.4]);
    const a = new ClothGrabs(1);
    const weight = new Float64Array(n);
    a.update(x, n, hand, hand, weight, new Float64Array(n * 3), new Float64Array(n * 3));
    const p = a.held(0)[0]!;
    expect(weight[p]!).toBeLessThanOrEqual(GRAB_STRENGTH * 0.4 + 1e-9);
    const state = new Float64Array(a.stateSize);
    a.save(state, 0);
    const b = new ClothGrabs(1);
    b.load(state, 0);
    expect(b.held(0)).toEqual(a.held(0));
  });
});

describe('tuck pins', () => {
  const size = clothSize(support);
  const grid = { na: 20, nw: 24, length: size.length, width: size.width };
  const n = (grid.na + 1) * (grid.nw + 1);

  it('pins a tucked side down the mattress side and leaves the other side free', () => {
    const weight = new Float64Array(n);
    const target = new Float64Array(n * 3);
    const count = tuckPins(support, grid, { l: true, r: false, foot: false }, 1, 0.025, { l: 1, r: 1, foot: 1 }, weight, target);
    expect(count).toBeGreaterThan(0);
    const row = grid.nw + 1;
    const i = 10;
    const left = i * row + grid.nw;
    const right = i * row;
    expect(weight[left]!).toBeCloseTo(TUCK_WEIGHT, 6);
    expect(target[left * 3]!).toBeCloseTo(support.width / 2 + 0.025, 6);
    expect(target[left * 3 + 1]!).toBeLessThan(support.top);
    expect(target[left * 3 + 1]!).toBeGreaterThan(support.top - 0.25);
    expect(weight[right]!).toBe(0);
  });

  it('a lifted side (scale 0) is not pinned, and the folded flap stays free', () => {
    const weight = new Float64Array(n);
    const target = new Float64Array(n * 3);
    expect(tuckPins(support, grid, { l: true, r: false, foot: false }, 1, 0.025, { l: 0, r: 1, foot: 1 }, weight, target)).toBe(0);
    tuckPins(support, grid, { l: true, r: true, foot: false }, 0.3, 0.025, { l: 1, r: 1, foot: 1 }, weight, target);
    // Row 0 (the head hem) is in the flap folded back at cover 0.3.
    expect(weight[grid.nw]!).toBe(0);
  });
});

describe('pressure', () => {
  const region = { halfWidth: 0.8, z0: -1, z1: 1, top: 0.5, cell: 0.05 * 0.05 };

  it('injects, leaks and vents the trapped amount', () => {
    const pockets = new GasPockets();
    const inputs = new Float32Array(4 * POCKET_INPUT_FLOATS);
    inputs.set([0, 0, 0.17, 1], 0);
    pockets.inject(inputs, 0);
    expect(pockets.amount(0)).toBeCloseTo(1, 6);
    const leaking = new GasPockets();
    leaking.inject(inputs, 0);
    pockets.decay(1, 0.1, 0);
    leaking.decay(1, 0.1, 0.1);
    expect(pockets.amount(0)).toBeGreaterThan(0.8);
    expect(pockets.amount(0)).toBeLessThan(1);
    // An open hem vents it within a fraction of a second.
    expect(leaking.amount(0)).toBeLessThan(EMPTY_AMOUNT + 1e-9);
  });

  it('lifts the cloth over the pocket in proportion to the missing volume, nothing far away', () => {
    const na = 20;
    const nw = 20;
    const n = (na + 1) * (nw + 1);
    const x = flat(na, nw, 0.05, 0.52);
    for (let p = 0; p < n; p++) {
      x[p * 3] = x[p * 3]! - 0.5;
      x[p * 3 + 2] = x[p * 3 + 2]! - 0.5;
    }
    const small = new GasPockets();
    const big = new GasPockets();
    const inputs = new Float32Array(4 * POCKET_INPUT_FLOATS);
    inputs.set([0, 0, 0.12, 0.5], 0);
    small.inject(inputs, 0);
    inputs.set([0, 0, 0.12, 2], 0);
    big.inject(inputs, 0);
    const a = new Float64Array(n);
    const b = new Float64Array(n);
    small.lift(x, n, region, a);
    big.lift(x, n, region, b);
    const center = (10 * (nw + 1) + 10);
    const corner = 0;
    expect(a[center]!).toBeGreaterThan(9.81);
    expect(b[center]!).toBeGreaterThanOrEqual(a[center]! - 1e-9);
    expect(a[corner]!).toBeLessThan(0.05);
    // Once the cloth over it holds more than the gas volume the lift lets gravity bring it back.
    const lifted = new Float64Array(x);
    for (let p = 0; p < n; p++) {
      const d2 = lifted[p * 3]! ** 2 + lifted[p * 3 + 2]! ** 2;
      lifted[p * 3 + 1] = lifted[p * 3 + 1]! + 0.4 * Math.exp(-d2 / (2 * 0.15 * 0.15));
    }
    const settled = new GasPockets();
    inputs.set([0, 0, 0.12, 0.5], 0);
    settled.inject(inputs, 0);
    settled.lift(x, n, region, new Float64Array(n));
    const c = new Float64Array(n);
    settled.lift(lifted, n, region, c);
    expect(c[center]!).toBeLessThan(a[center]!);
    expect(c[center]!).toBeLessThan(9.81);
    expect(GAS_VOLUME).toBeGreaterThan(0);
  });

  it('spreads a fart over its inflate time', () => {
    let sum = 0;
    for (let f = 1; f < 30; f++) sum += injectShare(0.1, f / 30, 1 / 30);
    expect(sum).toBeCloseTo(1, 6);
    expect(injectShare(0.1, 0.05, 1 / 30)).toBe(0);
  });
});

/** A synthetic duvet on the double bed: flat on the mattress, the side and foot hems hanging 30 cm. */
function syntheticCloth(na: number, nw: number): Float32Array {
  const size = clothSize(support);
  const x = new Float32Array((na + 1) * (nw + 1) * 3);
  const hw = support.width / 2;
  const footZ = support.centerZ + support.length / 2;
  for (let i = 0; i <= na; i++) for (let j = 0; j <= nw; j++) {
    const o = (i * (nw + 1) + j) * 3;
    const w = (j / nw - 0.5) * size.width;
    const z = support.coverHeadZ + (i / na) * size.length;
    const past = Math.max(Math.abs(w) - hw, z - footZ, 0);
    x[o] = Math.max(-hw - 0.03, Math.min(hw + 0.03, w));
    x[o + 1] = support.top + 0.03 - past;
    x[o + 2] = Math.min(z, footZ + 0.03);
  }
  return x;
}

describe('openings', () => {
  const na = 20;
  const nw = 24;
  const size = clothSize(support);
  const da = size.length / na;
  const dw = size.width / nw;

  it('a hanging cloth is closed; a lifted side opens where it is lifted', () => {
    const x = syntheticCloth(na, nw);
    const out = new Float32Array(OPENING_FLOATS);
    hemOpenings(x, na, nw, da, dw, support, out);
    expect(out[0]!).toBe(0);
    expect(out[3]!).toBe(0);
    expect(out[9]!).toBe(0);
    // Lift the left hem over rows 8–14 by 40 cm above the mattress.
    for (let i = 8; i <= 14; i++) x[(i * (nw + 1) + nw) * 3 + 1] = support.top + 0.4;
    hemOpenings(x, na, nw, da, dw, support, out);
    expect(out[0]!).toBeGreaterThan(OPEN_AREA);
    const zMid = support.coverHeadZ + (11 / na) * size.length;
    expect(out[2]!).toBeCloseTo(zMid, 1);
    expect(out[1]!).toBeGreaterThan(0.5);
    expect(out[3]!).toBe(0);
  });

  it('finds the opening moment over a series, once per opening', () => {
    const frames = 20;
    const series = new Float32Array(frames * OPENING_FLOATS);
    const closed = syntheticCloth(na, nw);
    const open = syntheticCloth(na, nw);
    for (let i = 8; i <= 14; i++) open[(i * (nw + 1)) * 3 + 1] = support.top + 0.4;
    for (let f = 0; f < frames; f++) hemOpenings(f >= 8 && f < 14 ? open : closed, na, nw, da, dw, support, series, f * OPENING_FLOATS);
    const events = openingEvents(series, frames, 30);
    expect(events.length).toBe(1);
    expect(events[0]!.hem).toBe('r');
    expect(events[0]!.t).toBeCloseTo(8 / 30, 6);
  });

  it('the head hem thrown back toward the foot opens the head end', () => {
    const frames = 40;
    const series = new Float32Array(frames * OPENING_FLOATS);
    for (let f = 0; f < frames; f++) {
      const x = syntheticCloth(na, nw);
      if (f >= 20) for (let j = 0; j <= nw; j++) x[j * 3 + 2] = x[j * 3 + 2]! + 0.8;
      hemOpenings(x, na, nw, da, dw, support, series, f * OPENING_FLOATS);
    }
    const events = openingEvents(series, frames, 30);
    expect(events.some((e) => e.hem === 'head' && Math.abs(e.t - 20 / 30) < 1e-6)).toBe(true);
  });
});

describe('late bodies', () => {
  it('back-fills a body first recorded within the first half second, not later ones', () => {
    const inp = emptyInputs(40);
    const cs = CAPSULE_SLOTS * CAPSULE_FLOATS;
    // Body 1 first appears at frame 5, body 2 at frame 30.
    for (let f = 5; f < 40; f++) inp.capsules.set([-0.4, 0.66, -0.5, -0.4, 0.66, 0.3, 0.14], f * cs + 24 * CAPSULE_FLOATS);
    for (let f = 30; f < 40; f++) inp.capsules.set([0.4, 0.66, -0.5, 0.4, 0.66, 0.3, 0.14], f * cs + 48 * CAPSULE_FLOATS);
    expect(backfillLateBodies(inp)).toEqual([1]);
    expect(inp.capsules[24 * CAPSULE_FLOATS + 6]).toBeCloseTo(0.14, 6);
    expect(inp.capsules[48 * CAPSULE_FLOATS + 6]).toBe(0);
  });
});

describe('bakes with hands, a wrap and gas', () => {
  const statics = { ...bakeStatic(support, 'shape', undefined, { l: true, r: false, foot: true }), na: 12, nw: 14 };

  function inputs(frames: number): ReturnType<typeof emptyInputs> {
    const inp = emptyInputs(frames);
    for (let f = 0; f < frames; f++) {
      inp.params.set([0.85, 0.4, 0, 0, 0.1], f * PARAM_FLOATS);
      const o = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
      const x = Math.sin(f * 0.2) * 0.15;
      inp.capsules.set([x, 0.66, -0.6, x, 0.66, 0.5, 0.13], o);
      const g = f * MAX_BODIES * BODY_FLOATS;
      // The right hand lifts the right hem from frame 3 on.
      if (f >= 3) inp.grabs.set([-1.05, 0.3 + f * 0.01, 0, 1], g + HAND_FLOATS);
      // Wrapped from frame 6, the torso turning around the body axis.
      if (f >= 6) {
        const a = (f - 6) * 0.15;
        inp.grabs.set([x, 0.66, 0, Math.cos(a), Math.sin(a), 0, 0, 0, -1, 1], g + 2 * HAND_FLOATS);
      }
      if (f === 4) inp.bumps.set([0.1, 0, 0.17, 1.5], f * MAX_BUMPS * BUMP_FLOATS);
    }
    return inp;
  }

  it('two bakes are byte-identical and resuming mid-grab reproduces the full bake', () => {
    const inp = inputs(24);
    const checkpoints: Checkpoint[] = [];
    const a = bakeAll(statics, inp, null, undefined, (c) => checkpoints.push(c));
    const b = bakeAll(statics, inputs(24));
    expect(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer))).toBe(true);
    const at10 = checkpoints.find((c) => c.frame === 10)!;
    expect(at10.state.length).toBeGreaterThan(a.n * 6);
    const resumed = new ClothCache(24, a.n);
    bakeAll(statics, inp, at10, resumed);
    const per = a.n * 5;
    expect(Buffer.from(a.data.buffer, 11 * per * 2).equals(Buffer.from(resumed.data.buffer, 11 * per * 2))).toBe(true);
    const pos = new Float32Array(a.n * 3);
    a.readFrame(23, pos, new Float32Array(a.n * 3));
    for (let i = 0; i < pos.length; i++) expect(Number.isFinite(pos[i]!)).toBe(true);
  });

  it('the wrap captures the cloth touching the body', () => {
    const wrap = new ClothWrap(4, 1, 1);
    const x = new Float64Array([0, 0.2, 0, 0, 0.9, 0, 0.5, 0.2, 0, 0, 0.2, 0.5]);
    const torso = new Float64Array(TORSO_FLOATS);
    torso.set([0, 0, 0, 1, 0, 0, 0, 1, 0, 1]);
    const caps = new Float64Array([0, 0, -0.3, 0, 0, 0.3, 0.15]);
    const weight = new Float64Array(4);
    wrap.update(x, torso, torso, caps, 0.04, weight, new Float64Array(12), new Float64Array(12));
    expect(wrap.count(0)).toBe(1);
    expect(weight[0]!).toBeGreaterThan(0);
    expect(weight[1]!).toBe(0);
  });
});
