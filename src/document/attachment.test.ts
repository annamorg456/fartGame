import { describe, expect, it } from 'vitest';
import { attachCharacter, detachCharacter, setAttachmentPose, setFollowTarget, setPlacement, ZERO_PATCH } from './commands/attachment.ts';
import { addEntity, duplicateEntities, removeEntities } from './commands/entities.ts';
import { snapToAnchor } from './commands/snapToAnchor.ts';
import { createCharacter, createEmptyDocument, createProp } from './factory.ts';
import { migrate } from './migrations.ts';
import { sceneDocSchema } from './schema.ts';
import { parseProject, serializeProject } from './serialize.ts';
import { createDocStore } from './store.ts';
import type { CharacterEntity } from './types.ts';
import { createAttachment } from '../interaction/attachment/model.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createProp('sofa', 'furniture.sofa', 'Sofa', [1, 0, 0]) });
  docs.dispatch(addEntity, { entity: createCharacter('c1', 'female', 'Woman') });
  docs.dispatch(addEntity, { entity: createCharacter('c2', 'male', 'Man') });
  const c = (id: string): CharacterEntity => docs.store.getState().doc.entities[id] as CharacterEntity;
  const frame = { position: [0, 0.45, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], forward: [0, 0, 1] as [number, number, number] };
  const attach = (id: string, targetId = 'sofa') =>
    docs.dispatch(attachCharacter, { id, attachment: createAttachment({ type: 'object', id: targetId }, 'sit', frame), clipId: 'clip.sit_couch' });
  return { docs, c, attach };
}

describe('attachment commands (ATT1)', () => {
  it('attach, change pose and detach are one undo step each', () => {
    const { docs, c, attach } = setup();
    attach('c1');
    expect(c('c1').attachment?.target).toEqual({ type: 'object', id: 'sofa' });
    expect(c('c1').pose.clipId).toBe('clip.sit_couch');
    docs.dispatch(setAttachmentPose, { id: 'c1', pose: 'lay-back', clipId: 'clip.lie_back' });
    expect(c('c1').attachment?.pose).toBe('lay-back');
    expect(c('c1').pose.clipId).toBe('clip.lie_back');
    docs.dispatch(detachCharacter, { id: 'c1', position: [2, 0.4, 1], yawDeg: 45, clipId: 'clip.idle_breathing' });
    expect(c('c1').attachment).toBeNull();
    expect(c('c1').transform.position).toEqual([2, 0, 1]);
    expect(c('c1').pose.clipId).toBe('clip.idle_breathing');
    docs.undo();
    expect(c('c1').attachment?.pose).toBe('lay-back');
    docs.undo();
    expect(c('c1').attachment?.pose).toBe('sit');
    docs.undo();
    expect(c('c1').attachment).toBeNull();
    expect(c('c1').pose.clipId).toBe('clip.idle_breathing');
  });

  it('refuses loops and missing targets', () => {
    const { docs, c } = setup();
    docs.dispatch(attachCharacter, { id: 'c1', attachment: createAttachment({ type: 'character', id: 'c2' }, 'sit'), clipId: 'clip.sit_couch' });
    docs.dispatch(attachCharacter, { id: 'c2', attachment: createAttachment({ type: 'character', id: 'c1' }, 'sit'), clipId: 'clip.sit_couch' });
    expect(c('c2').attachment).toBeNull();
    docs.dispatch(attachCharacter, { id: 'c2', attachment: createAttachment({ type: 'object', id: 'nope' }, 'sit'), clipId: 'clip.sit_couch' });
    expect(c('c2').attachment).toBeNull();
  });

  it('placement values are unbounded, coalesce per key, reset and paste', () => {
    const { docs, c, attach } = setup();
    attach('c1');
    attach('c2');
    docs.dispatch(setPlacement, { ids: ['c1'], patch: { z: 25 }, coalesce: 'placement:c1:z' });
    docs.dispatch(setPlacement, { ids: ['c1'], patch: { z: 25.5, yaw: 720, roll: Number.NaN }, coalesce: 'placement:c1:z' });
    expect(c('c1').attachment?.offset).toEqual([0, 0, 25.5]);
    expect(c('c1').attachment?.rotationDeg).toEqual({ yaw: 720, pitch: 0, roll: 0 });
    docs.dispatch(setPlacement, { ids: ['c2'], patch: { x: 0.1, y: -0.02, z: 0.3, yaw: 15, pitch: 0, roll: -5 } });
    expect(c('c2').attachment?.offset).toEqual([0.1, -0.02, 0.3]);
    docs.dispatch(setPlacement, { ids: ['c1'], patch: { ...ZERO_PATCH } });
    expect(c('c1').attachment?.offset).toEqual([0, 0, 0]);
    docs.undo();
    expect(c('c1').attachment?.offset).toEqual([0, 0, 25.5]);
  });

  it('followTarget off stores the frozen frame; on drops it', () => {
    const { docs, c, attach } = setup();
    attach('c1');
    docs.dispatch(setFollowTarget, { id: 'c1', follow: false, frozen: { position: [1, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } });
    expect(c('c1').attachment?.followTarget).toBe(false);
    expect(c('c1').attachment?.frozenFrame?.position).toEqual([1, 0, 0]);
    docs.dispatch(setFollowTarget, { id: 'c1', follow: true });
    expect(c('c1').attachment?.frozenFrame).toBeUndefined();
  });

  it('deleting the target frees the character; duplicates rest next to the original', () => {
    const { docs, c, attach } = setup();
    attach('c1');
    docs.dispatch(duplicateEntities, { pairs: [{ from: 'c1', to: 'c3' }], offset: [0.5, 0, 0] });
    expect(c('c3').attachment?.offset[0]).toBeCloseTo(0.5);
    docs.dispatch(removeEntities, { ids: ['sofa'] });
    expect(c('c1').attachment).toBeNull();
    expect(c('c1').pose.clipId).toBe('clip.idle_breathing');
    expect(sceneDocSchema.safeParse(docs.store.getState().doc).success).toBe(true);
  });

  it('round-trips through project files', () => {
    const { docs, c, attach } = setup();
    attach('c1');
    docs.dispatch(setPlacement, { ids: ['c1'], patch: { z: -0.12, pitch: 8 } });
    const loaded = parseProject(serializeProject(docs.store.getState().doc));
    expect((loaded.entities.c1 as CharacterEntity).attachment).toEqual(c('c1').attachment);
  });
});

describe('migration 2 → 3 (anchor → attachment)', () => {
  it('converts an old anchor and drops dangling attachments', () => {
    const v2 = createEmptyDocument('Old', '2026-01-01T00:00:00.000Z') as unknown as Record<string, unknown>;
    const sofa = createProp('sofa', 'furniture.sofa', 'Sofa');
    const { attachment: _a, ...seated } = createCharacter('c1', 'female', 'Woman');
    const { attachment: _b, ...lost } = createCharacter('c2', 'male', 'Man');
    const file = {
      ...v2, schemaVersion: 2,
      entities: {
        sofa,
        c1: { ...seated, pose: { ...seated.pose, clipId: 'clip.lie_back' }, anchor: { furnitureId: 'sofa', anchorId: 'seat_left' } },
        c2: { ...lost, anchor: { targetType: 'furniture', targetId: 'gone', anchorId: 'seat' } },
      },
      order: ['sofa', 'c1', 'c2'],
    };
    const migrated = migrate(file);
    expect(migrated.schemaVersion).toBe(4);
    const doc = sceneDocSchema.parse(migrated);
    const c1 = doc.entities.c1 as CharacterEntity;
    expect(c1.attachment).toMatchObject({ target: { type: 'object', id: 'sofa' }, anchor: 'seat_left', pose: 'lay-back', followTarget: true });
    expect('anchor' in c1).toBe(false);
    expect((doc.entities.c2 as CharacterEntity).attachment).toBeNull();
  });

  it('files without anchors get attachment null', () => {
    const v2 = { ...createEmptyDocument(), schemaVersion: 2 } as unknown as Record<string, unknown>;
    const { attachment: _a, ...free } = createCharacter('c1', 'female', 'Woman');
    const parsed = parseProject(JSON.stringify({ ...v2, entities: { c1: free }, order: ['c1'] }));
    expect((parsed.entities.c1 as CharacterEntity).attachment).toBeNull();
  });
});

describe('snap to anchor (B10)', () => {
  it('is one undo step and refuses an anchor another character holds', () => {
    const { docs, c } = setup();
    const seatLeft = { ...createAttachment({ type: 'object', id: 'sofa' }, 'sit', undefined, 'seat_left'), clipId: 'clip.sit_couch' };
    docs.dispatch(snapToAnchor, { id: 'c1', attachment: seatLeft, clipId: 'clip.sit_couch' });
    expect(c('c1').attachment).toMatchObject({ anchor: 'seat_left', target: { type: 'object', id: 'sofa' } });
    expect(c('c1').pose.clipId).toBe('clip.sit_couch');
    docs.dispatch(snapToAnchor, { id: 'c2', attachment: seatLeft, clipId: 'clip.sit_couch' });
    expect(c('c2').attachment).toBeNull();
    docs.undo();
    expect(c('c1').attachment).toBeNull();
  });
});
