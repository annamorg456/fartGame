import { describe, expect, it } from 'vitest';
import { patchLayer, setLayerAction } from './commands/layers.ts';
import { addEntity } from './commands/entities.ts';
import { createCharacter, createEmptyDocument, defaultPose } from './factory.ts';
import { sceneDocSchema } from './schema.ts';
import { createDocStore } from './store.ts';
import type { CharacterEntity } from './types.ts';

describe('layer actions (L1)', () => {
  it('adds an action with defaults, clamps values and removes it', () => {
    const pose = defaultPose();
    patchLayer(pose, 'upper', { weight: 0.5 });
    expect(pose.layers.upper).toBeNull(); // no clip: nothing to start
    patchLayer(pose, 'upper', { clipId: 'clip.waving', loop: false });
    expect(pose.layers.upper).toEqual({ clipId: 'clip.waving', weight: 1, speed: 1, offset: 0, loop: false });
    patchLayer(pose, 'upper', { weight: 3, speed: 0, clipId: 'bad' });
    expect(pose.layers.upper).toMatchObject({ clipId: 'clip.waving', weight: 1, speed: 0.25 });
    patchLayer(pose, 'upper', { weight: Number.NaN });
    expect(pose.layers.upper?.weight).toBe(1);
    patchLayer(pose, 'upper', null);
    expect(pose.layers.upper).toBeNull();
  });

  it('one command per change; undo restores the previous action', () => {
    const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
    docs.dispatch(addEntity, { entity: createCharacter('c1', 'female', 'Woman') });
    const c1 = (): CharacterEntity => docs.store.getState().doc.entities.c1 as CharacterEntity;
    docs.dispatch(setLayerAction, { ids: ['c1'], layer: 'head', action: { clipId: 'clip.shake_no' } });
    docs.dispatch(setLayerAction, { ids: ['c1'], layer: 'head', action: { weight: 0.4 }, coalesce: 'w' });
    docs.dispatch(setLayerAction, { ids: ['c1'], layer: 'head', action: { weight: 0.6 }, coalesce: 'w' });
    expect(c1().pose.layers.head?.weight).toBe(0.6);
    docs.undo();
    expect(c1().pose.layers.head?.weight).toBe(1);
    docs.undo();
    expect(c1().pose.layers.head).toBeNull();
  });

  it('files without layers load with none; layers round-trip', () => {
    const doc = createEmptyDocument('Test', '2026-01-01T00:00:00.000Z');
    const c = createCharacter('c1', 'male', 'Man');
    const { layers: _, ...legacyPose } = c.pose;
    const legacy = { ...doc, entities: { c1: { ...c, pose: legacyPose } }, order: ['c1'] };
    const loaded = sceneDocSchema.parse(legacy).entities.c1 as CharacterEntity;
    expect(loaded.pose.layers).toEqual({ upper: null, head: null, additive: null });
    c.pose.layers.additive = { clipId: 'clip.idle_breathing', weight: 0.7, speed: 1, offset: 0, loop: true };
    const again = sceneDocSchema.parse({ ...doc, entities: { c1: c }, order: ['c1'] }).entities.c1 as CharacterEntity;
    expect(again.pose.layers.additive).toEqual(c.pose.layers.additive);
  });
});
