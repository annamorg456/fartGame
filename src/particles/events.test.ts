import { describe, expect, it } from 'vitest';
import { addEntity } from '../document/commands/entities.ts';
import { addEvents, addReactionBlocks, deleteEvents, moveEvents, updateEvents } from '../document/commands/timeline/events.ts';
import { newBlock } from '../document/commands/timeline/blocks.ts';
import { createCharacter, createEmptyDocument } from '../document/factory.ts';
import { parseProject, serializeProject } from '../document/serialize.ts';
import { createDocStore } from '../document/store.ts';
import { buildParticleBuffers } from './engine.ts';
import { activeEvents, createFartEvent, eventAttach, eventSpec, eventWindow } from './events.ts';
import type { EmitterPath } from './path.ts';
import { PELVIS_BONE, PELVIS_OFFSET } from './presets.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman') });
  docs.dispatch(addEntity, { entity: createCharacter('d', 'male', 'Man') });
  return { docs, doc: () => docs.store.getState().doc };
}

describe('fart events (P2, SPEC §22.2)', () => {
  it('start at the event time from the pelvis by default', () => {
    const e = createFartEvent('e1', 1.5, { seed: 7 });
    expect(eventSpec(e).start).toBe(1.5);
    expect(eventAttach(e)).toEqual({ bone: PELVIS_BONE, offset: [...PELVIS_OFFSET] });
    expect(eventAttach({ ...e, bone: 'head' }).bone).toBe('head');
    const [a, b] = eventWindow(e);
    expect(a).toBe(1.5);
    expect(b).toBeGreaterThan(2.5);
    expect(activeEvents([e], 1.4)).toHaveLength(0);
    expect(activeEvents([e], 1.6)).toHaveLength(1);
  });

  it('same event gives the same particles; the seed changes them', () => {
    const e = createFartEvent('e1', 0, { seed: 7 });
    const still: EmitterPath = (_ts, out) => out;
    const a = buildParticleBuffers(eventSpec(e), still);
    expect(buildParticleBuffers(eventSpec(e), still)).toEqual(a);
    expect(buildParticleBuffers(eventSpec({ ...e, seed: 8 }), still)).not.toEqual(a);
  });

  it('commands add, move (snapped), edit and delete markers, one undo step each, and survive save/load', () => {
    const { docs, doc } = setup();
    docs.dispatch(addEvents, { entries: [
      { id: 'c', event: createFartEvent('e1', 1, { seed: 1 }) },
      { id: 'c', event: createFartEvent('e2', 3, { seed: 2 }) },
      { id: 'c', event: createFartEvent('e3', 2, { seed: 3, presetId: 'big-cloud', palette: 'brown' }) },
    ] });
    expect(doc().timeline.tracks.c?.events?.map((e) => e.id)).toEqual(['e1', 'e3', 'e2']);
    docs.dispatch(moveEvents, { refs: [{ id: 'c', eventId: 'e1' }], delta: 0.51 });
    expect(doc().timeline.tracks.c?.events?.[0]?.t).toBeCloseTo(1.5, 6);
    docs.dispatch(updateEvents, { refs: [{ id: 'c', eventId: 'e3' }], patch: { sizeScale: 9, palette: 'mix', presetId: 'nope' } });
    expect(doc().timeline.tracks.c?.events?.find((e) => e.id === 'e3')).toMatchObject({ sizeScale: 4, palette: 'mix', presetId: 'big-cloud' });
    const reopened = parseProject(serializeProject(doc()));
    expect(reopened.timeline.tracks.c?.events).toEqual(doc().timeline.tracks.c?.events);
    docs.dispatch(deleteEvents, { refs: [{ id: 'c', eventId: 'e1' }, { id: 'c', eventId: 'e2' }, { id: 'c', eventId: 'e3' }] });
    expect(doc().timeline.tracks.c).toBeUndefined();
    docs.undo();
    expect(doc().timeline.tracks.c?.events).toHaveLength(3);
  });

  it('a reaction batch is one undo step, and a reroll replaces it in one step', () => {
    const { docs, doc } = setup();
    const first = [
      { id: 'd', layer: 'upper' as const, block: newBlock('clip.react_cough', 1, 2, false, 'r1') },
      { id: 'd', layer: 'face' as const, block: newBlock('face.expr_disgusted', 1, 2, true, 'r2') },
    ];
    docs.dispatch(addReactionBlocks, { entries: first });
    expect(doc().timeline.tracks.d?.layers?.face?.[0]?.clipId).toBe('face.expr_disgusted');
    docs.dispatch(addReactionBlocks, {
      entries: [{ id: 'd', layer: 'head', block: newBlock('clip.react_look_around', 1.2, 3, false, 'r3') }],
      replace: [{ id: 'd', blockId: 'r1' }, { id: 'd', blockId: 'r2' }],
    });
    expect(doc().timeline.tracks.d?.layers).toEqual({ head: [expect.objectContaining({ id: 'r3' })] });
    docs.undo();
    expect(doc().timeline.tracks.d?.layers?.upper?.[0]?.id).toBe('r1');
    docs.undo();
    expect(doc().timeline.tracks.d).toBeUndefined();
  });
});
