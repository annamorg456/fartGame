// Follow-up #44: reaction gating. Standing-authored reactions suit upright bodies only; a lying body or one shut in a box
// (the head in a head box, the body in a box) keeps its trunk and arms: only head-safe layers or the face react, in the
// pool, the nearby and release planners, the smell blocks and the smell bodies.
import { describe, expect, it } from 'vitest';
import type { AssetEntry } from '../../assets/manifest.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import type { SceneDoc } from '../../document/types.ts';
import { createAttachment } from '../../interaction/attachment/model.ts';
import { createFartEvent } from '../../particles/events.ts';
import type { SceneEvent, TimelineLayer } from '../timeline/model.ts';
import { attachmentAt, enclosureAt } from './enclosure.ts';
import { type NearbyCandidate, planBlocks, planNearbyReactions, planReleaseReactions } from './nearby.ts';
import { planSmellReactions, type SmellWorld } from './plan.ts';
import { compatibleReactions, enclosureOf, REACTIONS, reaction, reactionBlocks, reactionFit, reactionLayers } from './pool.ts';
import { smellBlocks, type SmellPlan } from './smellBlocks.ts';
import { smellFrameAt } from './sniff.ts';

const ids = (): (() => string) => {
  let n = 0;
  return () => `b${++n}`;
};
const def = (id: string) => reaction(id)!;
const ARMS: readonly TimelineLayer[] = ['upper', 'base'];
const moves = (layers: readonly TimelineLayer[] | null): boolean => (layers ?? []).some((l) => ARMS.includes(l));

describe('reaction gating (follow-up #44)', () => {
  it('upright bodies play reactions whole; lying ones never get the standing arms', () => {
    expect(reactionLayers(def('cover_nose'), 'stand')).toEqual(['upper', 'head']);
    expect(reactionLayers(def('cover_nose'), 'sit')).toEqual(['upper', 'head']);
    for (const posture of ['lie_back', 'lie_front', 'lie_side'] as const) {
      for (const r of REACTIONS.filter((x) => !x.lying)) expect(moves(reactionLayers(r, posture))).toBe(false);
      expect(reactionFit(def('cover_nose'), posture)).toBe('face');
      expect(reactionLayers(def('cough'), posture)).toEqual(['head']);
      expect(reactionLayers(def('gag'), posture)).toEqual(['head']);
      expect(reactionFit(def('look_around'), posture)).toBe('full');
    }
    // A seated-only reaction on a standing body is not made for it (the menu still offers it, marked).
    expect(reactionFit(def('jump_up'), 'stand')).toBeNull();
  });

  it('the pool offers a lying body only what still moves it: look around and the head-only cough', () => {
    expect(compatibleReactions('lie_back', true).map((r) => r.id).sort()).toEqual(['cough', 'lie_drum_floor', 'lie_fist_shake', 'lie_tap_out', 'look_around']);
    expect(compatibleReactions('lie_front').map((r) => r.id).sort()).toEqual(['cough', 'gag', 'look_around']);
    expect(compatibleReactions({ posture: null, family: 'lie_side' }).every((r) => r.layers.includes('head'))).toBe(true);
  });

  it('a box keeps the hands off the face: the crouch inside a box and an enclosed head or body', () => {
    // crouch_inside says posture kneel; its family tells.
    const crouch = { posture: 'kneel' as const, family: 'box' as const };
    expect(reactionLayers(def('cover_nose'), 'kneel')).toEqual(['upper', 'head']);
    expect(reactionFit(def('cover_nose'), crouch)).toBe('face');
    expect(reactionFit(def('laugh_point'), crouch)).toBe('face');
    expect(reactionLayers(def('look_around'), crouch)).toEqual(['head']);
    // Head through the lid hole, sitting cross-legged inside: no jump up, no faint, no arms.
    const inBox = { posture: 'sit' as const, enclosed: 'body' as const };
    for (const id of ['jump_up', 'faint', 'wave_face', 'embarrassed']) expect(reactionFit(def(id), inBox)).toBe('face');
    // Lying with the head in a head box: the cough only moves the head.
    const headBox = { posture: 'lie_back' as const, enclosed: 'head' as const };
    expect(reactionLayers(def('cough'), headBox)).toEqual(['head']);
    expect(compatibleReactions(headBox).filter((r) => !r.lying).every((r) => !moves(reactionLayers(r, headBox)))).toBe(true);
  });

  it('offers the lying reactions (hands down by the body) to a body on its back, a head box included, and nowhere else', () => {
    const lying = REACTIONS.filter((r) => r.lying);
    expect(lying.map((r) => r.id)).toEqual(['lie_tap_out', 'lie_drum_floor', 'lie_fist_shake']);
    const headBox = { posture: 'lie_back' as const, enclosed: 'head' as const };
    for (const r of lying) {
      expect(r.clipId).toBe(`clip.react_${r.id}`);
      expect(r.layers).toEqual(['upper']);
      expect(reactionFit(r, 'lie_back')).toBe('full');
      expect(reactionLayers(r, headBox)).toEqual(['upper']);
      expect(reactionFit(r, { posture: null, family: 'lie_back' })).toBe('full');
      for (const other of ['stand', 'sit', 'kneel', 'stacked', 'lie_front', 'lie_side'] as const) expect(reactionFit(r, other)).toBeNull();
      expect(reactionFit(r, { posture: 'kneel', family: 'box' })).toBeNull();
      expect(reactionFit(r, { posture: 'sit', enclosed: 'body' })).toBeNull();
      expect(reactionFit(r, { posture: null, family: 'lie_side' })).toBeNull();
    }
    expect(compatibleReactions(headBox, true).filter((r) => r.lying)).toHaveLength(3);
    expect(compatibleReactions('stand').some((r) => r.lying)).toBe(false);
    const { entries } = reactionBlocks(def('lie_drum_floor'), 1, { clipDuration: 2.6, timelineDuration: 10, newId: ids(), layers: reactionLayers(def('lie_drum_floor'), headBox)! });
    expect(entries.map((e) => e.layer)).toEqual(['upper', 'face']);
  });

  it('builds only the expression when nothing else suits', () => {
    const { entries } = reactionBlocks(def('laugh_point'), 1, { clipDuration: 2, timelineDuration: 10, newId: ids(), layers: [] });
    expect(entries.map((e) => e.layer)).toEqual(['face']);
    const cough = reactionBlocks(def('cough'), 1, { clipDuration: 2.6, timelineDuration: 10, newId: ids(), layers: ['head'] });
    expect(cough.entries.map((e) => e.layer)).toEqual(['head', 'face']);
  });
});

describe('planners (follow-up #44)', () => {
  const people: NearbyCandidate[] = [
    { id: 'farter', position: [0, 0, 0], posture: 'stand' },
    { id: 'bed', position: [1, 0, 0], posture: 'lie_back' },
    { id: 'front', position: [0, 0, 1], posture: 'lie_front' },
    { id: 'boxed', position: [1, 0, 1], posture: 'kneel', family: 'box' },
    { id: 'head', position: [0.5, 0, 0.5], posture: 'lie_back', enclosed: 'head' },
  ];

  it('nearby reactions on lying and boxed characters play on the head only, or a lying reaction on the back', () => {
    const onBack = new Set(['bed', 'head']);
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const plans = planNearbyReactions(people, { sourceId: 'farter', source: [0, 0, 0], t: 1, seed });
      expect(plans.length).toBe(4);
      for (const p of plans) expect(moves(p.layers)).toBe(Boolean(p.reaction.lying));
      for (const p of plans) if (p.reaction.lying) expect(onBack.has(p.characterId) && !p.layers.includes('base')).toBe(true);
      const blocks = planBlocks(plans, { clipDuration: () => 2.5, timelineDuration: 10, newId: ids() });
      for (const b of blocks) for (const e of b.entries) if (ARMS.includes(e.layer)) expect(e.block.clipId.startsWith('clip.react_lie_')).toBe(true);
    }
  });

  it('the blanket lifter gags with the head only when lying, whole when standing', () => {
    const lying = planReleaseReactions(people, { lifterId: 'bed', source: [1, 0.6, 0], t: 2, seed: 3 });
    expect(lying[0]).toMatchObject({ characterId: 'bed', layers: ['head'] });
    const standing = planReleaseReactions(people, { lifterId: 'farter', source: [0, 0.6, 0], t: 2, seed: 3 });
    expect(standing[0]).toMatchObject({ characterId: 'farter', layers: ['upper', 'head'] });
    for (const p of lying) if (p.characterId !== 'farter') expect(moves(p.layers)).toBe(Boolean(p.reaction.lying));
  });
});

function smellPlan(o: Partial<SmellPlan>): SmellPlan {
  return {
    eventId: 'e1', characterId: 'c2', sourceId: 'c1', arrival: 1.1, start: 1.4, exposed: 2, family: 'stand', posture: 'stand',
    safe: false, seated: false, extras: [], seed: 3,
    pick: { action: 'cough', rung: 'cough', level: 3.8, intensity: 1, personality: 'sensitive', latency: 0.2 },
    ...o,
  };
}
const allClips = { hasClip: () => true, clipLength: () => 2.5, timelineDuration: 20 };

describe('smell reactions (follow-up #44)', () => {
  it('a lying or boxed smeller gets the posture-safe smell body, no pool clip', () => {
    const standing = smellBlocks(smellPlan({}), allClips);
    expect(standing.upper?.[0]?.clipId).toBe('clip.react_cough');
    for (const o of [
      { family: 'lie_back' as const, posture: 'lie_back' as const, safe: true },
      { family: 'box' as const, posture: 'kneel' as const, safe: true },
      { family: 'sit' as const, posture: 'sit' as const, safe: true, enclosed: 'body' as const },
    ]) {
      for (const action of ['cough', 'fan', 'laugh', 'gag'] as const) {
        const layers = smellBlocks(smellPlan({ ...o, pick: { ...smellPlan({}).pick, action } }), allClips);
        expect(layers.upper ?? []).toHaveLength(0);
        expect(layers.head ?? []).toHaveLength(0);
        expect(layers.base ?? []).toHaveLength(0);
        expect(layers.additive?.some((b) => b.smell?.body) ?? false).toBe(true);
      }
    }
  });

  it('inside a box the smell body moves only the neck, head and shoulders', () => {
    for (const kind of ['notice', 'wrinkle', 'sniff', 'gag', 'hold', 'daze'] as const) {
      for (const x of [0.3, 0.9, 1.5, 2.2]) {
        const f = smellFrameAt({ kind, family: 'box', scale: 1.2, length: 3, seed: 1 }, x);
        expect(Object.keys(f.bones).filter((b) => b.startsWith('spine'))).toEqual([]);
        expect(f.pelvis.every((v) => Math.abs(v) < 1e-9)).toBe(true);
      }
    }
    expect(Object.keys(smellFrameAt({ kind: 'gag', family: 'sit', scale: 1, length: 2, seed: 1 }, 0.35).bones)).toContain('spine_02');
  });

  it('the planner treats a body in a box as posture-safe and inside the box family', () => {
    const doc = createEmptyDocument('t', '2026-10-30T00:00:00.000Z');
    doc.entities = { c1: createCharacter('c1', 'female', 'Ava', [0, 0, -0.6]), c2: createCharacter('c2', 'female', 'Bea', [0, 0, 0]) };
    doc.order = ['c1', 'c2'];
    doc.timeline.duration = 20;
    const event: SceneEvent = { ...createFartEvent('e1', 2, { presetId: 'big-cloud', seed: 4, sizeScale: 2 }), reactions: { seed: 11 } };
    doc.timeline.tracks = { c1: { events: [event] } };
    const world: SmellWorld = {
      place: (id) => {
        const p = doc.entities[id]!.transform.position;
        return { nose: [p[0], p[1] + 1.2, p[2] + 0.1], hips: [p[0], p[1] + 0.9, p[2] - 0.12], quaternion: [0, 0, 0, 1] };
      },
      stance: () => ({ family: 'sit', posture: 'sit', on: 'object', enclosed: 'body' }),
      confinement: () => ({ kind: 'open' }),
      masked: () => false,
      converted: () => new Set(),
      canReact: () => true,
    };
    const plan = planSmellReactions(doc, world)[0]!.plans[0]!;
    expect(plan).toMatchObject({ family: 'box', safe: true, seated: false, enclosed: 'body' });
    // The crouch inside a box (posture kneel) is known by its family alone.
    const crouched = planSmellReactions(doc, { ...world, stance: () => ({ family: 'box', posture: 'kneel', on: 'object' }) })[0]!.plans[0]!;
    expect(crouched).toMatchObject({ family: 'box', safe: true, enclosed: 'body' });
  });
});

/** The head box of follow-up #41 and a BOX1 box, as the manifest has them (trimmed). */
const HEAD_BOX = {
  id: 'prop.hollow_box_head', dimensions: [0.42, 0.42, 0.46], hollow: { rimHeight: 0.42, innerFloorHeight: 0.02 },
  openings: [{ face: 'top', center: [-0.08, 0.42, 0], radius: 0.11 }],
  anchors: [{ id: 'lie_head_in', type: 'lie_back', position: [-0.7, 0, 0], headInside: true }, { id: 'sit_hole', type: 'sit', position: [-0.08, 0.42, 0] }],
} as unknown as AssetEntry;
const BOX = {
  id: 'prop.hollow_box_single', dimensions: [0.8, 0.9, 0.8], hollow: { rimHeight: 0.9, innerFloorHeight: 0.02 },
  openings: [{ face: 'top', center: [0, 0.9, 0], radius: 0.14 }],
} as unknown as AssetEntry;

describe('enclosure (follow-up #44)', () => {
  function scene(): SceneDoc {
    const doc = createEmptyDocument('t', '2026-10-30T00:00:00.000Z');
    const head = createProp('head', HEAD_BOX.id, 'Head box');
    const box = createProp('box', BOX.id, 'Box');
    const max = createCharacter('max', 'male', 'Max');
    max.attachment = createAttachment({ type: 'object', id: head.id }, 'lay-back', undefined, 'lie_head_in');
    const rosa = createCharacter('rosa', 'female', 'Rosa');
    rosa.attachment = createAttachment({ type: 'object', id: box.id }, 'sit-cross-legged', { position: [0, 0.02, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
    const kiki = createCharacter('kiki', 'female', 'Kiki');
    kiki.attachment = createAttachment({ type: 'object', id: box.id }, 'crouch-inside', { position: [0, 0.4, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
    const sofia = createCharacter('sofia', 'female', 'Sofia');
    doc.entities = { head, box, max, rosa, kiki, sofia };
    doc.order = Object.keys(doc.entities);
    // Sofia stands free, sits on the head box's lid at 2 s and stands again at 5 s.
    const free = { position: [0, 0, 1] as [number, number, number], rotationDeg: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const seat = createAttachment({ type: 'object', id: head.id }, 'sit', undefined, 'sit_hole');
    doc.timeline.tracks.sofia = { attachKeys: [
      { t: 0, value: { attachment: null, clipId: 'clip.idle_breathing', transform: free }, easing: 'linear' },
      { t: 2, value: { attachment: seat, clipId: 'clip.sit_couch', transform: free }, easing: 'linear' },
      { t: 5, value: { attachment: null, clipId: 'clip.idle_breathing', transform: free }, easing: 'linear' },
    ] };
    return doc;
  }
  const asset = (id: string): AssetEntry | undefined => [HEAD_BOX, BOX].find((a) => a.id === id);

  it('knows a head in a head box from a body in a box, and one sitting on the lid from both', () => {
    const doc = scene();
    expect(enclosureAt(doc, 'max', 1, asset)).toBe('head');
    expect(enclosureAt(doc, 'rosa', 1, asset)).toBe('body');
    expect(enclosureAt(doc, 'kiki', 1, asset)).toBe('body');
    expect(enclosureAt(doc, 'sofia', 3, asset)).toBeNull();
    expect(attachmentAt(doc, 'sofia', 3)?.anchor).toBe('sit_hole');
    expect(attachmentAt(doc, 'sofia', 6)).toBeNull();
    expect(enclosureAt(doc, 'max', 1, () => undefined)).toBeNull();
  });

  it('an open container (no lid hole) shuts nobody in, seated or crouched; an unknown enclosure falls back to the crouch', () => {
    const doc = scene();
    const tub = { id: 'prop.bathtub', dimensions: [1.7, 0.56, 0.8], hollow: { rimHeight: 0.56, innerFloorHeight: 0.07 }, openings: [],
      anchors: [{ id: 'sit_inside', type: 'sit', position: [0, 0.07, 0] }] } as unknown as AssetEntry;
    const bath = createProp('tub', tub.id, 'Bathtub');
    const ana = createCharacter('ana', 'female', 'Ana');
    ana.attachment = createAttachment({ type: 'object', id: bath.id }, 'sit-cross-legged', undefined, 'sit_inside');
    const lea = createCharacter('lea', 'female', 'Lea');
    lea.attachment = createAttachment({ type: 'object', id: bath.id }, 'crouch-inside', { position: [0, 0.1, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
    doc.entities = { ...doc.entities, tub: bath, ana, lea };
    const withTub = (id: string): AssetEntry | undefined => (id === tub.id ? tub : asset(id));
    expect(enclosureAt(doc, 'ana', 1, withTub)).toBeNull();
    expect(enclosureAt(doc, 'lea', 1, withTub)).toBeNull();
    expect(enclosureAt(doc, 'kiki', 1, withTub)).toBe('body'); // the lidded box still shuts the crouch in
    expect(enclosureOf({ posture: 'kneel', family: 'box', enclosed: null })).toBeNull();
    expect(enclosureOf({ posture: 'kneel', family: 'box' })).toBe('body');
  });
});
