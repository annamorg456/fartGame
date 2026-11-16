import { describe, expect, it } from 'vitest';
import type { AudioClip, SceneEvent } from '../animation/timeline/model.ts';
import { clipSoundKey, followShape, shapeSource } from '../audio/eventSound.ts';
import { synthSource } from '../audio/presets.ts';
import { fartAmount } from '../blanket/trappedGas.ts';
import { cleanEvent } from '../document/commands/timeline/events.ts';
import { createEmptyDocument, createProp } from '../document/factory.ts';
import { parseProject, serializeProject } from '../document/serialize.ts';
import { buildParticleBuffers, createState, particleAt } from './engine.ts';
import { curveRate, curveShare, curveTime } from './envelope.ts';
import { createFartEvent, eventPresetIds, eventSpec, eventWindow } from './events.ts';
import { floorClamp } from './floor.ts';
import { MAX_PER_EMITTER, type Vec3 } from './params.ts';
import { createFrame, type EmitterPath } from './path.ts';
import { presetValues } from './presets.ts';
import { aliveRange, particleCount, spawnTime } from './schedule.ts';
import { directionAngles, eventShape, isNeutralShape, relativeDirection, shapeParams, varyShape } from './shape.ts';

const fart = (over: Partial<SceneEvent> = {}): SceneEvent => ({ ...createFartEvent('e1', 1, { presetId: 'fart-puff', seed: 7 }), ...over });
const fixedPath = (quaternion: [number, number, number, number] = [0, 0, 0, 1]): EmitterPath => (_t, out = createFrame()) => {
  out.position = [0, 1, 0];
  out.quaternion = [...quaternion];
  return out;
};

describe('fart shape (P6)', () => {
  it('neutral shape gives exactly the preset (older documents render the same)', () => {
    for (const id of eventPresetIds()) {
      const base = presetValues(id, 'brown');
      const shaped = shapeParams(base, undefined, {});
      expect(shaped.params).toEqual(base.params);
      expect(shaped.mode).toEqual(base.mode);
      expect(shaped.amount).toBe(1);
      // QR12: 1.2 stays under every preset's volume cap (silent but deadly caps at about 1.29).
      const event = { ...fart({ presetId: id, palette: 'brown', sizeScale: 1.2 }) };
      delete event.shape;
      const spec = eventSpec(event);
      expect(spec.params).toEqual(base.params);
      expect(spec.mode).toEqual(base.mode);
      expect(spec.sizeScale).toBe(1.2);
      expect(spec.floor).toBeUndefined();
    }
    expect(isNeutralShape({ size: 1, strength: 1, curve: 'steady' })).toBe(true);
  });

  it('intensity brightens the self-lit cloud and opacity changes only how see-through it is (follow-up #42)', () => {
    const base = presetValues('fart-puff', 'green');
    const bright = shapeParams(base, undefined, { intensity: 2.5 });
    expect(bright.intensity).toBe(2.5);
    expect(bright.params).toEqual(base.params);
    expect(eventSpec(fart({ shape: { intensity: 2.5 } })).intensity).toBe(2.5);
    expect(eventSpec(fart()).intensity).toBeUndefined();
    const faint = shapeParams(base, undefined, { opacity: 0.5 });
    expect(faint.params.opacity).toBeCloseTo(base.params.opacity * 0.5, 6);
    expect(faint.amount).toBe(1);
    expect(shapeParams(base, undefined, { opacity: 3 }).params.opacity).toBeLessThanOrEqual(1);
    expect(isNeutralShape({ intensity: 1, opacity: 1 })).toBe(true);
  });

  it('more strength shoots farther with more gas; zero strength oozes', () => {
    const base = presetValues('fart-puff');
    const reach = (strength: number) => {
      const s = shapeParams(base, undefined, { strength });
      return { travel: s.params.speed / Math.max(1e-4, s.params.drag), count: s.params.count };
    };
    expect(reach(2).travel).toBeGreaterThan(reach(1).travel);
    expect(reach(1).travel).toBeGreaterThan(reach(0.5).travel);
    expect(reach(2).count).toBeGreaterThan(reach(1).count);
    expect(reach(0).travel).toBe(0);
  });

  it('more linger gives a longer window; speed is a time scale', () => {
    const w = (shape: SceneEvent['shape']) => {
      const [a, b] = eventWindow(fart({ shape }));
      return b - a;
    };
    expect(w({ linger: 2 })).toBeGreaterThan(w({}));
    expect(w({ linger: 0.5 })).toBeLessThan(w({}));
    expect(w({ speed: 2 })).toBeLessThan(w({}));
  });

  it('duration turns a burst into a timed emission of the same amount', () => {
    const spec = eventSpec(fart({ shape: { duration: 3 } }));
    expect(spec.mode.type).toBe('continuous');
    expect(particleCount(spec.params, spec.mode)).toBe(60);
    expect(eventWindow(fart({ shape: { duration: 3 } }))[1]).toBeGreaterThan(eventWindow(fart())[1] + 2.5);
  });

  it('caps extreme shapes at the per-event budget', () => {
    const big = eventSpec(fart({ presetId: 'big-cloud', shape: { strength: 3, density: 3 } }));
    expect(particleCount(big.params, big.mode)).toBeLessThanOrEqual(MAX_PER_EMITTER);
    const timed = eventSpec(fart({ presetId: 'silent-deadly', shape: { strength: 3, density: 3, duration: 10 } }));
    expect(particleCount(timed.params, timed.mode)).toBeLessThanOrEqual(MAX_PER_EMITTER);
  });

  it('intensity curves give deterministic, monotonic and different spawn schedules', () => {
    const times = (curve: 'buildUp' | 'fadeOut' | 'sputter') => {
      const spec = eventSpec(fart({ shape: { duration: 2, curve, sputterRate: 4 } }));
      const n = particleCount(spec.params, spec.mode);
      return Array.from({ length: n }, (_, i) => spawnTime(spec.mode, spec.start, spec.seed, i));
    };
    for (const curve of ['buildUp', 'fadeOut', 'sputter'] as const) {
      const a = times(curve);
      expect(times(curve)).toEqual(a);
      for (let i = 1; i < a.length; i++) expect(a[i]!).toBeGreaterThanOrEqual(a[i - 1]!);
      expect(a[0]!).toBeGreaterThanOrEqual(1);
      expect(a[a.length - 1]!).toBeLessThanOrEqual(3);
    }
    const late = (list: number[]) => list.filter((t) => t > 2).length;
    expect(late(times('buildUp'))).toBeGreaterThan(late(times('fadeOut')));
    // Sputter: pulses with gaps between them.
    const curve = { kind: 'sputter' as const, rate: 4 };
    const gaps = Array.from({ length: 200 }, (_, i) => curveRate(curve, (i + 0.5) / 200, 2, 7)).filter((r) => r === 0).length;
    expect(gaps).toBeGreaterThan(80);
    for (const u of [0.1, 0.4, 0.77]) expect(curveShare(curve, curveTime(curve, u, 2, 7), 2, 7)).toBeCloseTo(u, 6);
    for (const kind of ['buildUp', 'fadeOut'] as const) {
      expect(curveShare({ kind, rate: 4 }, curveTime({ kind, rate: 4 }, 0.3, 2, 7), 2, 7)).toBeCloseTo(0.3, 9);
    }
  });

  it('the alive range of a curved emission matches the spawn times', () => {
    const spec = eventSpec(fart({ shape: { duration: 2, curve: 'buildUp' } }));
    const n = particleCount(spec.params, spec.mode);
    const t = 2.2;
    const range = aliveRange(spec.mode, spec.start, n, spec.params.lifetimeMax, t, spec.seed);
    expect(range).not.toBeNull();
    const [first, last] = range!;
    expect(spawnTime(spec.mode, spec.start, spec.seed, last)).toBeLessThanOrEqual(t + 1e-9);
    if (last + 1 < n) expect(spawnTime(spec.mode, spec.start, spec.seed, last + 1)).toBeGreaterThan(t);
    expect(spawnTime(spec.mode, spec.start, spec.seed, first)).toBeGreaterThanOrEqual(t - spec.params.lifetimeMax - 1e-9);
  });

  it('direction stays in body space: turning the character turns the jet', () => {
    const event = fart({ shape: { yaw: 90, pitch: 0 }, overrides: { cone: 0, speedJitter: 0 } });
    const spec = eventSpec(event);
    const d = spec.params.direction;
    expect(directionAngles(d).yaw).toBeCloseTo(90, 5);
    const mean = (q: [number, number, number, number]): Vec3 => {
      const b = buildParticleBuffers(spec, fixedPath(q));
      const v: Vec3 = [0, 0, 0];
      for (let i = 0; i < b.count; i++) for (let k = 0; k < 3; k++) v[k] = (v[k] ?? 0) + (b.velocity[i * 3 + k] ?? 0) / b.count;
      return v;
    };
    const facing = mean([0, 0, 0, 1]);
    expect(facing[0]).toBeGreaterThan(0.1);
    // Turned 180° about Y: the jet points the other way in the world.
    const turned = mean([0, 1, 0, 0]);
    expect(turned[0]).toBeCloseTo(-facing[0], 6);
    const down = relativeDirection(presetValues('fart-puff').params.direction, 0, -90);
    expect(directionAngles(eventSpec(fart({ shape: down })).params.direction).pitch).toBeCloseTo(-90, 4);
  });

  it('floor clamp: heavy gas never goes below the floor and spreads along it', () => {
    const p: Vec3 = [0.1, -0.3, 0];
    floorClamp(p, [0, 0.2, 0], 0, 0.2, 0);
    expect(p[1]).toBeCloseTo(0.05, 9);
    expect(p[0]).toBeGreaterThan(0.1);
    const spec = eventSpec(fart({ shape: { rise: -1, linger: 3 } }));
    expect(spec.floor).toBe(0);
    const low = (out = createFrame()) => ({ ...out, position: [0, 0.2, 0] as Vec3, quaternion: [0, 0, 0, 1] as [number, number, number, number] });
    const b = buildParticleBuffers(spec, (_t, out) => Object.assign(out ?? createFrame(), low()));
    const s = createState();
    for (let t = 1; t < 12; t += 0.5) {
      for (let i = 0; i < b.count; i++) {
        particleAt(b, i, spec.params, t, s, spec.floor);
        if (s.alive) expect(s.position[1]).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it('the sizeScale migration: the size lives in sizeScale', () => {
    expect(eventShape({ sizeScale: 2 }).size).toBe(2);
    const next = cleanEvent(fart(), { shape: { size: 3, strength: 2 } }, 30, 10);
    expect(next.sizeScale).toBe(3);
    expect(next.shape).toEqual({ strength: 2 });
    const reset = cleanEvent(next, { shape: null }, 30, 10);
    expect(reset.sizeScale).toBe(1);
    expect(reset.shape).toBeUndefined();
    // A file with the size inside the shape loads with it in sizeScale.
    const doc = createEmptyDocument('P6', '2026-10-25T00:00:00.000Z');
    const prop = createProp('p1', 'prop.potted_plant_01', 'Plant');
    doc.entities = { p1: prop };
    doc.order = ['p1'];
    doc.timeline.tracks = { p1: { events: [{ ...fart(), shape: { size: 2.5, linger: 2 } as SceneEvent['shape'] }] } };
    const loaded = parseProject(serializeProject(doc));
    const e = loaded.timeline.tracks.p1?.events?.[0];
    expect(e?.sizeScale).toBe(2.5);
    expect(e?.shape).toEqual({ linger: 2 });
  });

  it('the linked sound follows the shape until it is edited', () => {
    const source = synthSource('fart.short', 3);
    expect(shapeSource(source, { duration: 2.5 }).type === 'synth' && (shapeSource(source, { duration: 2.5 }) as typeof source).params.length).toBe(2.5);
    const clip: AudioClip = { id: 'c', source, start: 1, trimIn: 0, trimOut: 0, volume: 1, fadeIn: 0, fadeOut: 0, timeBase: 'scene', linkedEventId: 'e1' };
    const a = followShape(clip, { duration: 3, strength: 2, size: 2 })!;
    expect((a.source as typeof source).params.length).toBe(3);
    expect(a.volume).toBeGreaterThan(1);
    expect((a.source as typeof source).params.pitch).toBeLessThan(source.params.pitch);
    const b = followShape(a, { duration: 1 })!;
    expect((b.source as typeof source).params.length).toBe(1);
    expect(b.volume).toBe(1);
    const edited: AudioClip = { ...b, volume: 0.4 };
    expect(clipSoundKey(edited)).not.toBe(edited.shapeFollow?.key);
    expect(followShape(edited, { duration: 4 })).toBeNull();
  });

  it('BL3 trapped amount uses the effective amount; Vary is seeded and small', () => {
    expect(fartAmount(fart({ sizeScale: 2 }))).toBeCloseTo(2, 9);
    expect(fartAmount(fart({ shape: { strength: 3 } }))).toBeGreaterThan(fartAmount(fart()));
    const v = varyShape({ strength: 2 }, 42);
    expect(varyShape({ strength: 2 }, 42)).toEqual(v);
    expect(Math.abs((v.strength ?? 2) - 2)).toBeLessThanOrEqual(0.45);
    expect(varyShape({}, 43)).not.toEqual(v);
  });
});
