import { describe, expect, it } from 'vitest';
import { patchPose, setPose } from './commands/pose.ts';
import { addEntity } from './commands/entities.ts';
import { createCharacter, createEmptyDocument, defaultPose, offsetFromId } from './factory.ts';
import { sceneDocSchema } from './schema.ts';
import { createDocStore } from './store.ts';
import type { CharacterEntity } from './types.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createCharacter('c1', 'female', 'Woman', [0, 0, 0], 1.25) });
  const c1 = (): CharacterEntity => docs.store.getState().doc.entities.c1 as CharacterEntity;
  return { docs, c1 };
}

describe('pose params (B9)', () => {
  it('clamps speed, twist and tilt and ignores invalid values', () => {
    const pose = defaultPose();
    patchPose(pose, { speed: 9, torsoTwist: -99, headTilt: 7, clipId: 'nope', handProp: 'phone' });
    expect(pose.speed).toBe(2);
    expect(pose.torsoTwist).toBe(-30);
    expect(pose.headTilt).toBe(7);
    expect(pose.clipId).toBe('clip.idle_breathing');
    expect(pose.handProp).toBe('phone');
    patchPose(pose, { speed: Number.NaN, lookAt: { mode: 'point', point: [1, Number.NaN, 0] } });
    expect(pose.speed).toBe(2);
    expect(pose.lookAt.mode).toBe('point');
    expect(pose.lookAt.point).toBeNull();
  });

  it('never looks at itself', () => {
    const pose = defaultPose();
    patchPose(pose, { lookAt: { mode: 'character', targetId: 'me' } }, 'me');
    expect(pose.lookAt.targetId).toBeNull();
  });

  it('new characters keep their start offset; one slider drag is one undo step', () => {
    const { docs, c1 } = setup();
    expect(c1().pose.offset).toBe(1.25);
    docs.transaction.begin('Change speed', 'pose:c1:speed');
    for (const speed of [1.1, 1.3, 1.5]) docs.dispatch(setPose, { ids: ['c1'], pose: { speed } });
    docs.transaction.commit();
    expect(c1().pose.speed).toBe(1.5);
    docs.undo();
    expect(c1().pose.speed).toBe(1);
  });

  it('the pose survives save and reopen', () => {
    const { docs } = setup();
    docs.dispatch(setPose, { ids: ['c1'], pose: { clipId: 'clip.sit_couch', lookAt: { mode: 'camera' }, headTilt: -8 } });
    const reopened = sceneDocSchema.parse(JSON.parse(JSON.stringify(docs.store.getState().doc)));
    const entity = reopened.entities.c1 as CharacterEntity;
    expect(entity.pose.clipId).toBe('clip.sit_couch');
    expect(entity.pose.lookAt.mode).toBe('camera');
    expect(entity.pose.headTilt).toBe(-8);
    expect(entity.pose.offset).toBe(1.25);
  });

  it('files saved before B9 load with idle breathing and a stable per-id offset', () => {
    const { docs } = setup();
    const raw = structuredClone(docs.store.getState().doc) as unknown as { entities: Record<string, Record<string, unknown>> };
    delete raw.entities.c1!.pose;
    const entity = sceneDocSchema.parse(raw).entities.c1 as CharacterEntity;
    expect(entity.pose.clipId).toBe('clip.idle_breathing');
    expect(entity.pose.offset).toBe(offsetFromId('c1'));
  });
});
