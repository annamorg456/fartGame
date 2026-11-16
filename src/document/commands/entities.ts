// Entity commands. Ids are created by the caller (payload), so commands stay deterministic and testable.
import { current } from 'immer';
import { STANDING_IDLE_CLIP, targetId } from '../../interaction/attachment/model.ts';
import type { Command } from '../store.ts';
import type { Entity, Id, Transform } from '../types.ts';
import { dropMissingCameraTargets } from './camera.ts';
import { dropMissingLightLinks } from '../lightSchema.ts';
import { dropOrphanRigEffects } from './rig.ts';
import { dropMissingEmitterLinks } from '../emitterSchema.ts';
import { dropMissingPrankLinks } from '../prankSchema.ts';

/**
 * The item an entity belongs to and is removed with: its parent, a lamp light's lamp (LGT1), an emitter's character
 * or prop (P1).
 */
export function entityOwner(entity: Entity): Id | undefined {
  if (entity.parentId) return entity.parentId;
  if (entity.kind === 'light') return entity.practical?.propId;
  if (entity.kind === 'emitter') {
    if (entity.attach.type === 'bone') return entity.attach.characterId;
    if (entity.attach.type === 'prop') return entity.attach.propId;
  }
  return undefined;
}

export const addEntity: Command<{ entity: Entity }> = {
  type: 'entity/add',
  label: ({ entity }) => `Add ${entity.name}`,
  apply: (doc, { entity }) => {
    if (doc.entities[entity.id]) throw new Error(`Entity ${entity.id} already exists`);
    doc.entities[entity.id] = entity;
    doc.order.push(entity.id);
  },
};

/** LGT1: several entities in one step (a lamp and its practical light). */
export const addEntities: Command<{ entities: Entity[]; label: string }> = {
  type: 'entity/add-many',
  label: ({ label }) => label,
  apply: (doc, { entities }) => {
    for (const entity of entities) addEntity.apply(doc, { entity });
  },
};

export const removeEntities: Command<{ ids: Id[] }> = {
  type: 'entity/remove',
  label: ({ ids }) => (ids.length === 1 ? 'Delete item' : `Delete ${ids.length} items`),
  apply: (doc, { ids }) => {
    // Children of removed entities are removed too (e.g. a character seated on a deleted couch keeps nothing dangling).
    const doomed = new Set(ids.filter((id) => doc.entities[id]));
    let grew = true;
    while (grew) {
      grew = false;
      for (const entity of Object.values(doc.entities)) {
        const owner = entityOwner(entity);
        if (owner && doomed.has(owner) && !doomed.has(entity.id)) {
          doomed.add(entity.id);
          grew = true;
        }
      }
    }
    for (const id of doomed) delete doc.entities[id];
    doc.order = doc.order.filter((id) => !doomed.has(id));
    // ATT1: characters resting on a removed target stand free again (at their last free-standing spot, standing idle).
    for (const entity of Object.values(doc.entities)) {
      if (entity.kind !== 'character' || !entity.attachment) continue;
      const target = targetId(entity.attachment.target);
      if (target !== null && doomed.has(target)) {
        entity.attachment = null;
        entity.pose.clipId = STANDING_IDLE_CLIP;
      }
    }
    // C1: cameras drop constraints and focus targets on removed items; a removed active camera hands over to the
    // first remaining camera.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'camera') dropMissingCameraTargets(entity, doc.entities);
    // LGT1: spots aimed at a removed item shine straight again.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'light') dropMissingLightLinks(entity, doc.entities);
    // LGT2: a rig whose last light is gone gives back the lights it dimmed and the environment.
    dropOrphanRigEffects(doc);
    // P1: emitters on a removed character or prop stay in the world.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'emitter') dropMissingEmitterLinks(entity, doc.entities);
    // P4: a cushion on a removed seat lies free; a held prank prop of a removed character is dropped.
    for (const entity of Object.values(doc.entities)) {
      if (entity.kind === 'prop') {
        dropMissingPrankLinks(entity, doc.entities);
        if (entity.parentId && !doc.entities[entity.parentId]) entity.parentId = null;
      }
    }
    if (doc.activeCameraId && doomed.has(doc.activeCameraId)) {
      doc.activeCameraId = doc.order.find((id) => doc.entities[id]?.kind === 'camera') ?? null;
    }
  },
};

export const renameEntity: Command<{ id: Id; name: string }> = {
  type: 'entity/rename',
  label: ({ name }) => `Rename to "${name}"`,
  apply: (doc, { id, name }) => {
    const entity = doc.entities[id];
    const trimmed = name.trim();
    if (entity && trimmed) entity.name = trimmed;
  },
};

export const setTransform: Command<{ id: Id; transform: Partial<Transform>; coalesce?: string }> = {
  type: 'entity/transform',
  label: () => 'Transform',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, transform }) => {
    const entity = doc.entities[id];
    if (!entity) return;
    if (transform.position) entity.transform.position = [...transform.position];
    if (transform.rotationDeg) entity.transform.rotationDeg = [...transform.rotationDeg];
    if (transform.scale) entity.transform.scale = [...transform.scale];
    // Free-standing characters stand on the floor (B5); height is a body slider, not a scale. (Attached characters
    // are placed by their attachment; their transform is the last free-standing one.)
    if (entity.kind === 'character' && !entity.parentId) {
      entity.transform.position[1] = 0;
      entity.transform.scale = [1, 1, 1];
    }
    // C1: a camera's frame comes from its lens, never from a scale (LGT1: nor a light's size).
    if (entity.kind === 'camera' || entity.kind === 'light' || entity.kind === 'emitter') entity.transform.scale = [1, 1, 1];
  },
};

/** B12: transforms several entities at once (multi-select gizmo drags), one history step. */
export const setTransforms: Command<{ items: Array<{ id: Id; transform: Partial<Transform> }> }> = {
  type: 'entity/transforms',
  label: ({ items }) => (items.length === 1 ? 'Transform' : `Transform ${items.length} items`),
  apply: (doc, { items }) => {
    for (const { id, transform } of items) setTransform.apply(doc, { id, transform });
  },
};

/**
 * Moves `ids` (kept in their current relative order) next to `targetId` in a document order. Pure, so the Outliner
 * reorder is testable. Unknown ids are ignored; moving relative to one of the moved ids is a no-op.
 */
export function moveInOrder(order: readonly Id[], ids: readonly Id[], targetId: Id, position: 'before' | 'after'): Id[] {
  const moving = new Set(ids.filter((id) => order.includes(id)));
  if (moving.size === 0 || moving.has(targetId) || !order.includes(targetId)) return [...order];
  const moved = order.filter((id) => moving.has(id));
  const rest = order.filter((id) => !moving.has(id));
  const index = rest.indexOf(targetId) + (position === 'after' ? 1 : 0);
  return [...rest.slice(0, index), ...moved, ...rest.slice(index)];
}

/** B12: Outliner drag reorder (SPEC §11.1). */
export const reorderEntities: Command<{ ids: Id[]; targetId: Id; position: 'before' | 'after' }> = {
  type: 'entity/reorder',
  label: ({ ids }) => (ids.length === 1 ? 'Reorder item' : `Reorder ${ids.length} items`),
  apply: (doc, { ids, targetId, position }) => {
    const next = moveInOrder(doc.order, ids, targetId, position);
    if (next.some((id, i) => id !== doc.order[i])) doc.order = next;
  },
};

export const setVisibility: Command<{ ids: Id[]; visible: boolean }> = {
  type: 'entity/visibility',
  label: ({ visible }) => (visible ? 'Show' : 'Hide'),
  apply: (doc, { ids, visible }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity) entity.visible = visible;
    }
  },
};

export const setLocked: Command<{ ids: Id[]; locked: boolean }> = {
  type: 'entity/lock',
  label: ({ locked }) => (locked ? 'Lock' : 'Unlock'),
  apply: (doc, { ids, locked }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity) entity.locked = locked;
    }
  },
};

/**
 * Duplicates entities under new ids (pairs given by the caller), offset so the copies are visible. LGT1: a copied
 * lamp's practical light (when it is in `pairs` too) follows the copy; copies of preset lights become user lights.
 */
export const duplicateEntities: Command<{ pairs: Array<{ from: Id; to: Id }>; offset: [number, number, number] }> = {
  type: 'entity/duplicate',
  label: ({ pairs }) => (pairs.length === 1 ? 'Duplicate item' : `Duplicate ${pairs.length} items`),
  apply: (doc, { pairs, offset }) => {
    for (const { from, to } of pairs) {
      const source = doc.entities[from];
      if (!source || doc.entities[to]) continue;
      const copy = structuredClone(current(source)) as Entity;
      copy.id = to;
      copy.name = `${source.name} copy`;
      copy.locked = false;
      const [x, y, z] = copy.transform.position;
      copy.transform.position = [x + offset[0], y + offset[1], z + offset[2]];
      // An attached copy rests on the same target, shifted sideways in attachment space so it is visible.
      if (copy.kind === 'character' && copy.attachment) copy.attachment.offset[0] += Math.hypot(offset[0], offset[2]);
      if (copy.kind === 'light') {
        const lamp = copy.practical ? pairs.find((p) => p.from === copy.practical?.propId) : undefined;
        if (copy.practical && lamp) {
          copy.practical.propId = lamp.to;
          copy.transform.position = [x, y, z];
        } else {
          copy.presetOwned = false;
          delete copy.presetSlot;
          delete copy.presetIndex;
          if (copy.practical) {
            delete copy.practical;
            copy.type = 'point';
          }
        }
      }
      doc.entities[to] = copy;
      const index = doc.order.indexOf(from);
      doc.order.splice(index + 1, 0, to);
    }
  },
};

export const setProjectName: Command<{ name: string }> = {
  type: 'project/rename',
  label: ({ name }) => `Rename project to "${name}"`,
  apply: (doc, { name }) => {
    const trimmed = name.trim();
    if (trimmed) doc.meta.name = trimmed;
  },
};
