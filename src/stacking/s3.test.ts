import { describe, expect, it } from 'vitest';
import type { StackEvent } from '../animation/timeline/model.ts';
import {
  applyStackEvents, buildUpEvents, hopPlacement, onWeight, ringSpot, stackDistances, stackImpulseEvents, stackNeighbours, stackStateAt,
} from './events.ts';
import { squishBias, STRUGGLE_BONE_NAMES, struggleRotations, struggleWeight, weightAbove } from './struggle.ts';
import { DEFAULT_SWAY, impulseValue, levelGain, swayAngles, swayImpulses } from './sway.ts';

const spot = { position: [1, 0, 0] as [number, number, number], rotationDeg: [0, 90, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
const ev = (id: string, t: number, kind: StackEvent['kind']): StackEvent => ({ id, t, kind, duration: 0.5, height: 0.35, spot, clipId: 'clip.idle_breathing' });

const onChar = (id: string) => ({ kind: 'character', attachment: { target: { type: 'character' as const, id }, anchor: 'belly', pose: 'lay-front' as const, offset: [0, 0, 0] as [number, number, number], rotationDeg: { yaw: 0, pitch: 0, roll: 0 }, followTarget: true } });
const graph = {
  entities: {
    a: { kind: 'character', attachment: null },
    b: onChar('a'), c: onChar('b'), d: onChar('c'), e: onChar('d'),
  },
};

describe('stack sway (§29.5)', () => {
  it('is deterministic: the same inputs give the same angles in any sampling order', () => {
    const impulses = swayImpulses([{ t: 1, kind: 'join', key: 'j1' }, { t: 2.5, kind: 'fart', strength: 2, key: 'f1' }], 7);
    const times = [0, 0.33, 1.2, 2.7, 4.9, 2.7, 0.33];
    const first = times.map((t) => swayAngles(DEFAULT_SWAY, 4, t, impulses, 42));
    const shuffled = [...times].reverse().map((t) => swayAngles(DEFAULT_SWAY, 4, t, impulses, 42)).reverse();
    expect(shuffled).toEqual(first);
    expect(first[1]).toEqual(first[6]);
  });

  it('grows with level: the top sways more than the bottom', () => {
    expect(levelGain(0)).toBe(0);
    expect(levelGain(1)).toBeLessThan(0.1);
    expect(levelGain(6)).toBeCloseTo(1);
    let low = 0;
    let high = 0;
    for (let t = 0; t < 10; t += 0.1) {
      const a = swayAngles(DEFAULT_SWAY, 1, t, []);
      const b = swayAngles(DEFAULT_SWAY, 6, t, []);
      low = Math.max(low, Math.hypot(a.pitch, a.roll));
      high = Math.max(high, Math.hypot(b.pitch, b.roll));
    }
    expect(high).toBeGreaterThan(5 * low);
  });

  it('a bigger amount makes an impulse wobble harder; impulses decay', () => {
    const impulses = swayImpulses([{ t: 1, kind: 'fart', key: 'f' }], 3);
    const still = { ...DEFAULT_SWAY, amount: 1 };
    const wobbly = { ...DEFAULT_SWAY, amount: 2.5 };
    const at = 1.4;
    const a = swayAngles(still, 5, at, impulses);
    const b = swayAngles(wobbly, 5, at, impulses);
    expect(Math.hypot(b.pitch, b.roll)).toBeCloseTo(2.5 * Math.hypot(a.pitch, a.roll), 6);
    expect(impulseValue({ t: 1, amplitude: 5, direction: 0 }, 0.9, 0.6, 0.3)).toBe(0);
    expect(Math.abs(impulseValue({ t: 1, amplitude: 5, direction: 0 }, 30, 0.6, 0.3))).toBe(0);
  });
});

describe('stack events (§29.7)', () => {
  it('state: off before the first join, hop, on, hop back, off after the leave', () => {
    const events = [ev('j', 1, 'join'), ev('l', 3, 'leave')];
    expect(stackStateAt(events, 0.5)).toMatchObject({ on: false, off: { id: 'j' } });
    expect(stackStateAt(events, 1.25)).toMatchObject({ on: true, hop: { kind: 'join', s: 0.5 } });
    expect(stackStateAt(events, 2)).toMatchObject({ on: true, hop: null });
    expect(stackStateAt(events, 3.25)).toMatchObject({ on: true, hop: { kind: 'leave' } });
    expect(stackStateAt(events, 4)).toMatchObject({ on: false, off: { id: 'l' } });
    expect(stackStateAt([], 1)).toBeNull();
    expect(onWeight(stackStateAt(events, 1.25))).toBeCloseTo(0.5);
    expect(onWeight(null)).toBe(1);
  });

  it('a leave first means on the stack until it', () => {
    expect(stackStateAt([ev('l', 2, 'leave')], 1)).toMatchObject({ on: true });
  });

  it('hop: from the spot to the seat with a parabola peaking halfway', () => {
    expect(hopPlacement('join', 0, 0.4)).toEqual({ u: 0, rot: 0, lift: 0 });
    expect(hopPlacement('join', 0.5, 0.4).lift).toBeCloseTo(0.4);
    expect(hopPlacement('join', 1, 0.4).u).toBe(1);
    expect(hopPlacement('leave', 1, 0.4).u).toBe(0);
  });

  it('overlay: off the stack = no attachment, the spot and the clip', () => {
    const c = { kind: 'character', id: 'b', transform: { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, pose: { clipId: 'clip.lay_front' }, attachment: onChar('a').attachment };
    const doc = { timeline: { tracks: { b: { stackEvents: [ev('j', 2, 'join')] } } } };
    // any: a minimal entity stand-in for the overlay (only kind, transform, pose and attachment are read).
    const entities = { b: c } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const before = applyStackEvents(doc as never, entities, 1)['b'] as unknown as typeof c;
    expect(before.attachment).toBeNull();
    expect(before.transform.position).toEqual([1, 0, 0]);
    expect(before.pose.clipId).toBe('clip.idle_breathing');
    expect(applyStackEvents(doc as never, entities, 2.1)).toBe(entities);
  });

  it('impulses: joins at landing, leaves at push-off, farts', () => {
    const doc = { timeline: { tracks: { b: { stackEvents: [ev('j', 2, 'join')], events: [{ id: 'f', t: 3, kind: 'fart', sizeScale: 1.5 }] } } } };
    const list = stackImpulseEvents(doc as never, ['a', 'b']);
    expect(list).toEqual([{ t: 2.5, kind: 'join', key: 'j' }, { t: 3, kind: 'fart', strength: 1.5, key: 'f' }]);
  });

  it('build up: one join per member, by level, interval apart', () => {
    let n = 0;
    const plan = buildUpEvents([{ id: 'c', level: 2, spot }, { id: 'a', level: 0, spot }, { id: 'b', level: 1, spot }],
      { start: 0, interval: 1, newId: () => `e${n++}` });
    expect(plan.map((p) => [p.id, p.event.t])).toEqual([['a', 0], ['b', 1], ['c', 2]]);
  });

  it('ring spots face the center', () => {
    const s = ringSpot([0, 0, 0], 1, 0, 0, 1);
    expect(s.position).toEqual([0, 0, 1]);
    expect(Math.abs(s.rotationDeg[1])).toBeCloseTo(180);
  });

  it('neighbours are the characters directly below and on top', () => {
    expect([...stackNeighbours(graph, 'c')].sort()).toEqual(['b', 'd']);
    expect([...stackNeighbours(graph, 'a')]).toEqual(['b']);
  });

  it('stack distances count the levels in both directions (L2)', () => {
    expect(Object.fromEntries(stackDistances(graph, 'c'))).toEqual({ b: 1, d: 1, a: 2, e: 2 });
    expect(Object.fromEntries(stackDistances(graph, 'a'))).toEqual({ b: 1, c: 2, d: 3, e: 4 });
  });
});

describe('squished bottom (§29.7)', () => {
  it('struggles from 3 on top, fading in with a hopping third', () => {
    expect(weightAbove(graph, 'a')).toBe(4);
    expect(weightAbove(graph, 'c')).toBe(2);
    expect(struggleWeight(2)).toBe(0);
    expect(struggleWeight(3)).toBe(1);
    expect(struggleWeight(2.5)).toBeCloseTo(0.5);
    expect(struggleWeight(5, false)).toBe(0);
    expect(weightAbove(graph, 'a', (id) => (id === 'e' ? 0.5 : 1))).toBe(3.5);
  });

  it('moves arms and head only (no anchor bone), deterministically', () => {
    for (const bone of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'thigh_l', 'calf_r']) {
      expect(STRUGGLE_BONE_NAMES).not.toContain(bone);
    }
    expect(struggleRotations(1.3, 5, 1)).toEqual(struggleRotations(1.3, 5, 1));
    expect(struggleRotations(1.3, 5, 0)).toEqual([]);
  });

  it('presses harder with more weight on top', () => {
    expect(squishBias(1)).toBeCloseTo(0.015);
    expect(squishBias(4)).toBeGreaterThan(squishBias(2));
    expect(squishBias(20)).toBe(0.04);
  });
});
