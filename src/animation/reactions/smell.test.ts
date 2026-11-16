// QR7 (SPEC §43.7): exposure from a synthetic cloud (arrival, peak, confinement), the ladder (levels, personalities,
// posture-safe flee), the derived blocks (sniff check, posture-safe, extras), the sniff body and re-timing when the
// fart marker moves.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createCharacter, createEmptyDocument } from '../../document/factory.ts';
import type { SceneDoc } from '../../document/types.ts';
import { timelineSchema } from '../../document/timelineSchema.ts';
import { createFartEvent, eventAmount, eventSpec } from '../../particles/events.ts';
import { staticPath } from '../../particles/path.ts';
import type { SceneEvent } from '../timeline/model.ts';
import { blockEnvelope, performanceAt } from '../fartPerformance/rig.ts';
import { type ExposureSource, exposures, type NoseTrack } from './exposure.ts';
import { type LadderContext, personalityOf, pickReaction, RUNG_LEVELS, rungOf, smellLevel } from './ladder.ts';
import { planSmellReactions, type SmellWorld } from './plan.ts';
import { smellProfileOf, smellReactionsOf, storedSmellProfile, storedSmellReactions } from './settings.ts';
import { convertedSmell, editableSmell, isDerivedSmell, smellBlocks, type SmellPlan } from './smellBlocks.ts';
import { extraAt } from './extras.ts';
import { smellFrameAt } from './sniff.ts';

type V3 = [number, number, number];
const frame = (p: V3) => ({ position: p, quaternion: [0, 0, 0, 1] as [number, number, number, number] });

function source(o: { preset?: string; size?: number; at?: V3; t?: number; from?: number; share?: number } = {}): ExposureSource {
  const e = createFartEvent('e1', o.t ?? 1, { presetId: o.preset ?? 'big-cloud', seed: 7, sizeScale: o.size ?? 1.5 });
  return { spec: eventSpec(e), path: staticPath(frame(o.at ?? [0, 0.9, 0])), gas: eventAmount(e), from: o.from, share: o.share };
}
const nose = (id: string, p: V3): NoseTrack => ({ id, at: (_t, out) => { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out; } });

describe('exposure', () => {
  it('reaches a near nose first and stronger; a far one later and weaker or not at all', () => {
    const [near, mid, far] = exposures([source()], [nose('near', [0, 1.5, -0.5]), nose('mid', [0, 1.5, -2]), nose('far', [0, 1.5, -6])], { end: 30 });
    expect(near!.arrival).not.toBeNull();
    expect(near!.arrival!).toBeGreaterThanOrEqual(1);
    expect(near!.peak).toBeGreaterThan(mid!.peak);
    if (mid!.arrival !== null) expect(mid!.arrival).toBeGreaterThan(near!.arrival!);
    expect(far!.arrival).toBeNull();
    expect(near!.peakT).toBeGreaterThanOrEqual(near!.arrival!);
    expect(near!.dose).toBeGreaterThan(0);
  });

  it('is deterministic', () => {
    const a = exposures([source()], [nose('n', [0.3, 1.4, -0.6])], { end: 30 });
    const b = exposures([source()], [nose('n', [0.3, 1.4, -0.6])], { end: 30 });
    expect(a).toEqual(b);
  });

  it('a confined source counts from its release and only its share', () => {
    const open = exposures([source()], [nose('n', [0, 1.5, -0.5])], { end: 30 })[0]!;
    const released = exposures([source({ from: 3 })], [nose('n', [0, 1.5, -0.5])], { end: 30 })[0]!;
    const leaked = exposures([source({ share: 0.15 })], [nose('n', [0, 1.5, -0.5])], { end: 30 })[0]!;
    if (released.arrival !== null) expect(released.arrival).toBeGreaterThanOrEqual(3);
    expect(leaked.peak).toBeLessThan(open.peak * 0.2);
  });
});

const ctx = (o: Partial<LadderContext> = {}): LadderContext => ({ safe: false, canFlee: true, seated: false, ...o });
const exposure = (peak: number, duration = 1) => ({ id: 'c2', arrival: 1.2, peak, peakT: 1.5, duration, dose: peak * duration });

describe('ladder', () => {
  it('climbs with the concentration', () => {
    expect(rungOf(-1)).toBeNull();
    expect(rungOf(0)).toBe('notice');
    expect(rungOf(RUNG_LEVELS.cough + 0.01)).toBe('cough');
    expect(rungOf(RUNG_LEVELS.faint + 1)).toBe('faint');
    expect(smellLevel({ peak: 0.4, duration: 1 }, 1)).toBeGreaterThan(smellLevel({ peak: 0.04, duration: 1 }, 1));
    expect(smellLevel({ peak: 0.001, duration: 1 }, 1)).toBeLessThan(0);
  });

  it('picks a stronger reaction for a denser cloud and none below notice', () => {
    const base = { personality: 'sensitive' as const, sensitivity: 1, strength: 1, seed: 1, characterId: 'c2', ctx: ctx() };
    const weak = pickReaction(exposure(0.012), base);
    const strong = pickReaction(exposure(0.5, 3), base);
    expect(weak).not.toBeNull();
    expect(strong).not.toBeNull();
    expect(strong!.level).toBeGreaterThan(weak!.level);
    expect(strong!.intensity).toBeGreaterThan(weak!.intensity);
    expect(pickReaction(exposure(0.001), base)).toBeNull();
    expect(pickReaction({ ...exposure(0.5), arrival: null }, base)).toBeNull();
    expect(pickReaction(exposure(0.5), { ...base, strength: 0 })).toBeNull();
  });

  it('personalities: curious sniffs to check, stoic holds the breath, safe characters never flee', () => {
    const seeds = Array.from({ length: 24 }, (_, i) => i);
    const curious = seeds.map((seed) => pickReaction(exposure(0.012), { personality: 'curious', sensitivity: 1, strength: 1, seed, characterId: 'c2', ctx: ctx() })!.action);
    expect(curious.filter((a) => a === 'investigate').length).toBeGreaterThan(10);
    const stoic = seeds.map((seed) => pickReaction(exposure(0.06), { personality: 'stoic', sensitivity: 1.5, strength: 1, seed, characterId: 'c2', ctx: ctx() })!.action);
    expect(stoic).toContain('hold');
    const flee = seeds.map((seed) => pickReaction(exposure(0.9, 4), { personality: 'sensitive', sensitivity: 1, strength: 1, seed, characterId: 'c2', ctx: ctx({ safe: true, canFlee: false }) })!.action);
    expect(flee).not.toContain('flee');
  });

  it('auto personality is stable per character', () => {
    expect(personalityOf('abc', 'auto')).toBe(personalityOf('abc', undefined));
    expect(personalityOf('abc', 'stoic')).toBe('stoic');
  });
});

function plan(o: Partial<SmellPlan> = {}): SmellPlan {
  return {
    eventId: 'e1', characterId: 'c2', sourceId: 'c1', arrival: 1.1, start: 1.4, exposed: 2, family: 'stand', posture: 'stand',
    safe: false, seated: false, extras: [], seed: 3,
    pick: { action: 'investigate', rung: 'wrinkle', level: 2, intensity: 0.8, personality: 'curious', latency: 0.3 },
    ...o,
  };
}
const allClips = { hasClip: () => true, clipLength: () => 2.5, timelineDuration: 20 };

describe('smell blocks', () => {
  it('the sniff check: a sniff body on Additive and the sniff, nostrils and recoil faces', () => {
    const layers = smellBlocks(plan(), allClips);
    const body = layers.additive?.find((b) => b.clipId === 'smell.sniff');
    expect(body?.smell?.body?.kind).toBe('sniff');
    expect(body?.smell?.body?.target).toBe('c1');
    expect(layers.face?.some((b) => b.clipId === 'face.expr_sniff')).toBe(true);
    expect(layers.face?.some((b) => b.clipId === 'face.unit.noseSneerLeft')).toBe(true);
    expect(layers.face?.some((b) => b.clipId === 'face.expr_stink_shut')).toBe(true);
    for (const list of Object.values(layers)) for (const b of list ?? []) expect(isDerivedSmell(b)).toBe(true);
  });

  it('posture-safe: fleeing on top of someone or lying never adds Base blocks', () => {
    const pick = { action: 'flee' as const, rung: 'flee' as const, level: 5.5, intensity: 1.2, personality: 'dramatic' as const, latency: 0.2 };
    const free = smellBlocks(plan({ pick }), allClips);
    expect(free.base?.length ?? 0).toBeGreaterThan(0);
    const safe = smellBlocks(plan({ pick, safe: true, posture: 'stacked', family: 'sit' }), allClips);
    expect(safe.base?.length ?? 0).toBe(0);
  });

  it('extras only when the marker allows them, as markers the runtime reads', () => {
    const pick = { action: 'cough' as const, rung: 'cough' as const, level: 3.8, intensity: 1, personality: 'sensitive' as const, latency: 0.2 };
    expect(smellBlocks(plan({ pick }), allClips).additive?.some((b) => b.clipId === 'smell.green') ?? false).toBe(false);
    const layers = smellBlocks(plan({ pick, extras: ['green', 'crossed', 'lines', 'hair', 'tears', 'daze'] }), allClips);
    const additive = layers.additive ?? [];
    expect(extraAt(additive, 'green', 3)).toBeGreaterThan(0);
    expect(extraAt(additive, 'cross', 2.2)).toBeGreaterThan(0);
    expect(extraAt(additive, 'green', 0.5)).toBe(0);
    expect(layers.hair?.[0]?.clipId).toBe('hairmove.frizz');
    expect(additive.some((b) => b.smell?.body?.kind === 'daze')).toBe(true);
  });

  it('converted blocks keep the derived ones of their event away', () => {
    const layers = smellBlocks(plan(), allClips);
    let i = 0;
    const stored = editableSmell(layers, () => `s${i++}`);
    const additive = stored.filter((e) => e.layer === 'additive').map((e) => e.block);
    expect(convertedSmell({ additive }).has('e1')).toBe(true);
    expect(convertedSmell(layers).size).toBe(0);
  });
});

describe('sniff body', () => {
  const sniff = { kind: 'sniff' as const, family: 'stand' as const, scale: 1, length: 2.9, seed: 1, target: 'c1' };
  it('leans in, then recoils, then eases off', () => {
    const lean = smellFrameAt(sniff, 0.6);
    const back = smellFrameAt(sniff, 1.9);
    const end = smellFrameAt(sniff, 2.9);
    expect(lean.bones.spine_02![0]).toBeGreaterThan(2);
    expect(lean.turn).toBeGreaterThan(0);
    expect(back.bones.head![0]).toBeLessThan(-5);
    expect(back.turn).toBeLessThan(0);
    expect(Math.abs(end.bones.head?.[0] ?? 0)).toBeLessThan(0.5);
  });

  it('lying keeps the spine (only the neck and head move); every kind is finite', () => {
    const lying = smellFrameAt({ ...sniff, family: 'lie_back' }, 1.9);
    expect(lying.bones.spine_02).toBeUndefined();
    expect(lying.bones.head).toBeDefined();
    for (const kind of ['notice', 'wrinkle', 'sniff', 'hold', 'gag', 'daze', 'swoon'] as const) {
      for (const family of ['stand', 'sit', 'kneel', 'lie_back', 'lie_front', 'lie_side', 'box'] as const) {
        for (const x of [0, 0.5, 1.2, 2, 3.5]) {
          const f = smellFrameAt({ kind, family, scale: 1.2, length: 3.5, seed: 2 }, x);
          for (const d of Object.values(f.bones)) for (const v of d) expect(Number.isFinite(v)).toBe(true);
        }
      }
    }
  });

  it('the rig sums a smell body block like a performance', () => {
    const layers = smellBlocks(plan(), allClips);
    const body = layers.additive!.find((b) => b.smell?.body)!;
    expect(blockEnvelope(body, body.start + 1)).toBeGreaterThan(0.9);
    const sum = performanceAt([body], body.start + 0.6);
    expect(sum?.bones.get('spine_02')?.[0] ?? 0).toBeGreaterThan(1);
    expect(sum?.turns[0]?.target).toBe('c1');
  });
});

describe('settings', () => {
  it('stores only what differs and round-trips through the schema', () => {
    expect(storedSmellReactions({ seed: 5 })).toEqual({ seed: 5 });
    expect(storedSmellReactions({ seed: 5, strength: 1.5, extras: ['green'], enabled: false })).toEqual({ seed: 5, strength: 1.5, extras: ['green'], enabled: false });
    expect(smellReactionsOf({})).toBeNull();
    expect(storedSmellProfile({ personality: 'auto', sensitivity: 1, enabled: true })).toBeUndefined();
    expect(smellProfileOf({ smell: { sensitivity: 9 } }).sensitivity).toBe(2);
    const layers = smellBlocks(plan(), allClips);
    const schema = timelineSchema(z.unknown());
    const ev = { ...createFartEvent('e1', 1, { seed: 3 }), reactions: { seed: 9, extras: ['lines' as const] } };
    const parsed = schema.parse({ duration: 20, fps: 30, loop: false, tracks: { c2: { events: [ev], layers } } });
    expect(parsed.tracks.c2?.events?.[0]?.reactions).toEqual({ seed: 9, extras: ['lines'] });
    expect(parsed.tracks.c2?.layers?.additive?.find((b) => b.smell?.body)?.smell?.body?.kind).toBe('sniff');
  });
});

describe('re-timing', () => {
  function scene(farterZ: number): SceneDoc {
    const doc = createEmptyDocument('t', '2026-01-01T00:00:00.000Z');
    const a = createCharacter('c1', 'female', 'Ava', [0, 0, farterZ]);
    const b = createCharacter('c2', 'female', 'Bea', [0, 0, 0]);
    doc.entities = { c1: a, c2: b };
    doc.order = ['c1', 'c2'];
    doc.timeline.duration = 20;
    const event: SceneEvent = { ...createFartEvent('e1', 2, { presetId: 'big-cloud', seed: 4, sizeScale: 2 }), reactions: { seed: 11 } };
    doc.timeline.tracks = { c1: { events: [event] } };
    return doc;
  }
  const world = (doc: SceneDoc): SmellWorld => ({
    place: (id, _t) => {
      const p = doc.entities[id]!.transform.position;
      return { nose: [p[0], p[1] + 1.58, p[2] + 0.1], hips: [p[0], p[1] + 0.9, p[2] - 0.12], quaternion: [0, 0, 0, 1] };
    },
    stance: () => ({ family: 'stand', posture: 'stand', on: null }),
    confinement: () => ({ kind: 'open' }),
    masked: () => false,
    converted: () => new Set(),
    canReact: () => true,
  });

  it('moving the farter away delays and weakens the reaction; out of reach removes it', () => {
    const near = planSmellReactions(scene(-0.6), world(scene(-0.6)))[0]!;
    const mid = planSmellReactions(scene(-1.8), world(scene(-1.8)))[0]!;
    const far = planSmellReactions(scene(-8), world(scene(-8)))[0]!;
    expect(near.plans).toHaveLength(1);
    expect(far.plans).toHaveLength(0);
    if (mid.plans.length) {
      expect(mid.plans[0]!.arrival).toBeGreaterThan(near.plans[0]!.arrival);
      expect(mid.plans[0]!.pick.level).toBeLessThan(near.plans[0]!.pick.level);
    }
    expect(near.plans[0]!.arrival).toBeGreaterThanOrEqual(2);
  });

  it('a marker without reactions plans nothing; a masked or boxed nose smells nothing', () => {
    const doc = scene(-0.6);
    doc.timeline.tracks.c1!.events![0]!.reactions = undefined;
    expect(planSmellReactions(doc, world(doc))).toHaveLength(0);
    const on = scene(-0.6);
    expect(planSmellReactions(on, { ...world(on), masked: () => true })[0]!.plans).toHaveLength(0);
    expect(planSmellReactions(on, { ...world(on), confinement: () => ({ kind: 'mask' }) })[0]!.plans).toHaveLength(0);
  });
});
