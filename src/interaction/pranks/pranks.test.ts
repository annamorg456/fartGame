import { describe, expect, it } from 'vitest';
import { DEFAULT_POLISH } from '../../animation/polish/settings.ts';
import type { ClipBlock, Keyframe, AttachKeyValue } from '../../animation/timeline/model.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import { parseProject, serializeProject } from '../../document/serialize.ts';
import type { SceneDoc } from '../../document/types.ts';
import { pushedDistance, repulse, sprayRepulsor, sprayStrength } from '../../particles/repulsor.ts';
import { createAttachment } from '../attachment/model.ts';
import { cushionMorphs, HIDE_SQUASH, SEATED_SQUASH } from './cushion.ts';
import { cushionTimelines, type ClipLookup, deriveEvents, derivedAudioClips, prankEvent } from './derivedEvents.ts';
import { defaultPrank } from './model.ts';

const CLIPS: Record<string, { duration: number; seated?: number; loop: boolean }> = {
  'clip.idle_breathing': { duration: 4, loop: true },
  'clip.sit_couch': { duration: 4, seated: 0, loop: true },
  'clip.sit_down': { duration: 2, seated: 1.2, loop: false },
};
const clips: ClipLookup = (id) => CLIPS[id];

const block = (over: Partial<ClipBlock>): ClipBlock => ({
  id: 'b1', clipId: 'clip.sit_down', start: 2, length: 2, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: false, ...over,
});

/** A sofa with a cushion in seat_left's under slot and one character. */
function scene(opts: { attached?: boolean; anchor?: string } = {}): SceneDoc {
  const doc = createEmptyDocument('t', '2026-10-23T00:00:00.000Z');
  doc.timeline.duration = 10;
  const sofa = createProp('sofa', 'furniture.sofa', 'Sofa');
  const cushion = createProp('cush', 'prop.whoopee_cushion', 'Whoopee cushion');
  cushion.prank = { ...defaultPrank('cushion', 7), seat: { targetId: 'sofa', anchor: 'seat_left' } };
  const c = createCharacter('c', 'female', 'Ann');
  if (opts.attached !== false) {
    c.attachment = createAttachment({ type: 'object', id: 'sofa' }, 'sit', undefined, opts.anchor ?? 'seat_left');
    c.pose.clipId = 'clip.sit_couch';
  }
  for (const e of [sofa, cushion, c]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  return doc;
}

const attachKey = (t: number, value: AttachKeyValue): Keyframe<AttachKeyValue> => ({ t, value, easing: 'linear' });

describe('deriveEvents (SPEC §23.2)', () => {
  it('fires at blockStart + marker / speed for a sit-down block', () => {
    const doc = scene();
    doc.timeline.tracks.c = { layers: { base: [block({})] } };
    // The default clip (sit_couch) is seated from t = 0: the session starts seated, so no trigger.
    expect(deriveEvents(doc, clips)).toHaveLength(0);
    if (doc.entities.c?.kind === 'character') doc.entities.c.pose.clipId = 'clip.idle_breathing';
    const events = deriveEvents(doc, clips);
    expect(events.map((e) => e.t)).toEqual([3.2]);
    expect(events[0]).toMatchObject({ cushionId: 'cush', characterId: 'c' });
  });

  it('respects block speed and offset', () => {
    const doc = scene();
    if (doc.entities.c?.kind === 'character') doc.entities.c.pose.clipId = 'clip.idle_breathing';
    doc.timeline.tracks.c = { layers: { base: [block({ speed: 2 })] } };
    expect(deriveEvents(doc, clips)[0]?.t).toBeCloseTo(2.6);
    doc.timeline.tracks.c = { layers: { base: [block({ offset: 0.5 })] } };
    expect(deriveEvents(doc, clips)[0]?.t).toBeCloseTo(2.7);
  });

  it('a character snapped straight into a static sit pose fires when it becomes anchored', () => {
    const doc = scene({ attached: false });
    const c = doc.entities.c;
    if (c?.kind !== 'character') throw new Error('no character');
    const seat = createAttachment({ type: 'object', id: 'sofa' }, 'sit', undefined, 'seat_left');
    const tf = { position: [0, 0, 0] as [number, number, number], rotationDeg: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    doc.timeline.tracks.c = {
      attachKeys: [
        attachKey(0, { attachment: null, clipId: 'clip.idle_breathing', transform: tf }),
        attachKey(1.5, { attachment: seat, clipId: 'clip.sit_couch', transform: tf }),
        attachKey(4, { attachment: null, clipId: 'clip.idle_breathing', transform: tf }),
        attachKey(6, { attachment: seat, clipId: 'clip.sit_couch', transform: tf }),
      ],
    };
    // QR3: with automatic transitions on, the derived sit-down seats it at the clip's own seated marker.
    const auto = cushionTimelines(doc, clips);
    expect(auto.derived.map((d) => d.t)).toEqual([2.7, 7.2]);
    c.polish = { ...DEFAULT_POLISH, transitions: false };
    const { derived, timelines } = cushionTimelines(doc, clips);
    expect(derived.map((d) => d.t)).toEqual([1.5, 6]);
    expect(timelines.get('cush')?.pressed).toEqual([[1.5, 4], [6, Infinity]]);
  });

  it('seated from t = 0 never fires but squashes the cushion', () => {
    const doc = scene();
    const { derived, timelines } = cushionTimelines(doc, clips);
    expect(derived).toHaveLength(0);
    expect(timelines.get('cush')?.pressed).toEqual([[0, Infinity]]);
    expect(cushionMorphs(timelines.get('cush')!, 2, false).squash).toBeCloseTo(SEATED_SQUASH);
  });

  it('ignores other anchors, auto trigger off, and sessions a manual trigger took over', () => {
    const other = scene({ anchor: 'seat_right' });
    if (other.entities.c?.kind === 'character') other.entities.c.pose.clipId = 'clip.idle_breathing';
    other.timeline.tracks.c = { layers: { base: [block({})] } };
    expect(deriveEvents(other, clips)).toHaveLength(0);

    const off = scene();
    if (off.entities.c?.kind === 'character') off.entities.c.pose.clipId = 'clip.idle_breathing';
    off.timeline.tracks.c = { layers: { base: [block({})] } };
    if (off.entities.cush?.kind === 'prop' && off.entities.cush.prank) off.entities.cush.prank.autoTrigger = false;
    expect(deriveEvents(off, clips)).toHaveLength(0);

    const manual = scene();
    if (manual.entities.c?.kind === 'character') manual.entities.c.pose.clipId = 'clip.idle_breathing';
    manual.timeline.tracks.c = { layers: { base: [block({})] } };
    manual.timeline.tracks.cush = { events: [prankEvent('m1', 3.5, defaultPrank('cushion', 1))] };
    const { derived, timelines } = cushionTimelines(manual, clips);
    expect(derived).toHaveLength(0);
    expect(timelines.get('cush')?.triggers).toEqual([3.5]);
  });

  it('is deterministic: same document, same events, seeds and sounds', () => {
    const doc = scene();
    if (doc.entities.c?.kind === 'character') doc.entities.c.pose.clipId = 'clip.idle_breathing';
    doc.timeline.tracks.c = { layers: { base: [block({})] } };
    const a = deriveEvents(doc, clips);
    const b = deriveEvents(structuredClone(doc), clips);
    expect(a).toEqual(b);
    const sounds = derivedAudioClips(doc, a);
    expect(sounds).toHaveLength(1);
    expect(sounds[0]).toMatchObject({ start: 3.2, source: { type: 'synth', preset: 'fart2.cushion' } });
  });
});

describe('cushion morphs (SPEC §23.2)', () => {
  const timeline = { triggers: [2], pressed: [[2, 5]] as Array<[number, number]> };
  it('squashes in 0.08 s, then re-inflates partially while sat on', () => {
    expect(cushionMorphs(timeline, 1.9, false)).toEqual({ squash: 0, deflate: 0 });
    expect(cushionMorphs(timeline, 2.08, false).squash).toBeCloseTo(1);
    expect(cushionMorphs(timeline, 2.04, false).squash).toBeGreaterThan(0.5);
    expect(cushionMorphs(timeline, 3, false).squash).toBeCloseTo(SEATED_SQUASH);
    expect(cushionMorphs(timeline, 3, false).deflate).toBeGreaterThan(0.8);
  });
  it('puffs back up once the character leaves, and scrubbing gives the same values', () => {
    expect(cushionMorphs(timeline, 9, false)).toEqual({ squash: 0, deflate: 0 });
    expect(cushionMorphs(timeline, 5.5, false).squash).toBeGreaterThan(0);
    expect(cushionMorphs(timeline, 2.3, false)).toEqual(cushionMorphs(timeline, 2.3, false));
  });
  it('a hidden cushion keeps a slight squash', () => {
    expect(cushionMorphs({ triggers: [], pressed: [] }, 1, true).squash).toBeCloseTo(HIDE_SQUASH);
  });
});

describe('prank settings in files', () => {
  it('round-trip and drop links to missing entities', () => {
    const doc = scene();
    const text = serializeProject(doc);
    const back = parseProject(text);
    const cushion = back.entities.cush;
    expect(cushion?.kind === 'prop' && cushion.prank?.seat).toEqual({ targetId: 'sofa', anchor: 'seat_left' });
    const raw = JSON.parse(text) as { entities: Record<string, unknown>; order: string[] };
    delete raw.entities.sofa;
    raw.order = raw.order.filter((id) => id !== 'sofa');
    const dropped = parseProject(JSON.stringify(raw)).entities.cush;
    expect(dropped?.kind === 'prop' && dropped.prank?.seat).toBeNull();
  });
});

describe('repulsor (SPEC §22.5)', () => {
  it('pushes particles inside the radius outward and leaves the rest', () => {
    const r = { center: [0, 0, 0] as [number, number, number], radius: 1, strength: 1 };
    const inside = repulse([0.2, 0, 0], [r]);
    expect(inside[0]).toBeGreaterThan(0.2);
    expect(repulse([2, 0, 0], [r])).toEqual([2, 0, 0]);
    expect(repulse([0, 0, 0], [r])[1]).toBeCloseTo(1);
  });
  it('keeps the order of particles for moderate strengths and follows the spray envelope', () => {
    for (let d = 0; d < 1; d += 0.05) expect(pushedDistance(d + 0.05, 1, 0.5)).toBeGreaterThanOrEqual(pushedDistance(d, 1, 0.5));
    expect(sprayStrength(0.9, 1, 2)).toBe(0);
    expect(sprayStrength(2, 1, 2)).toBeCloseTo(1);
    expect(sprayStrength(10, 1, 2)).toBeCloseTo(0);
    expect(sprayRepulsor([0, 1, 0], [0, 0, 1], 0, 1, 2)).toBeNull();
    expect(sprayRepulsor([0, 1, 0], [0, 0, 1], 2, 1, 2)?.center[2]).toBeGreaterThan(0.3);
  });
});
