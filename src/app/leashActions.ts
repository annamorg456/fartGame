// Leash actions (SPEC §49.4): add a leash from Library → Pranks (cuffs on the selected character's wrists, the handle
// in the nearest other character's right hand), put the handle in a hand, tie it to a prop point or free it at the
// playhead (a step key; it moves there smoothly), re-key it after a gizmo drop, put the cuffs on someone, and edit the
// lead and link lengths. Right-click entries: "Hold leash" and "Put leash on" on characters, "Tie leash here" on props.
import { Vector3 } from 'three';
import type { AssetEntry } from '../assets/manifest.ts';
import { addEntities } from '../document/commands/entities.ts';
import { type LeashPatch, setLeash, setLeashKeys } from '../document/commands/leash.ts';
import { holdPrank } from '../document/commands/prank.ts';
import { createId, createProp } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, PropEntity, SceneDoc, Vec3 } from '../document/types.ts';
import type { HoseTarget } from '../interaction/pranks/gasMask/model.ts';
import { defaultLeash, handTarget, LEASH_BONES, sampleHandle, withHandleKey } from '../interaction/pranks/leash/model.ts';
import { defaultPrank, prankDef } from '../interaction/pranks/model.ts';
import { freeSpot } from '../interaction/placement.ts';
import { createFrame } from '../particles/path.ts';
import type { ContextMenuContext, ContextMenuItem } from '../viewport/contextMenu/registry.ts';
import { rootOf } from '../viewport/objects.ts';
import { boneFrame } from '../viewport/particles/frames.ts';
import { editor } from './editorStore.ts';
import { randomSeed } from './eventActions.ts';
import { playback } from './playback.ts';

const doc = (): SceneDoc => docs.store.getState().doc;
/** A dropped handle this close to a hand (m) goes into it. */
const HAND_SNAP = 0.18;

const v = new Vector3();

/** World position of an entity's root now (viewport), else its document position. */
function worldPosition(id: Id): Vec3 | null {
  const root = rootOf(id);
  if (root) {
    root.updateWorldMatrix(true, false);
    root.getWorldPosition(v);
    return [v.x, v.y, v.z];
  }
  const e = doc().entities[id];
  return e ? [...e.transform.position] : null;
}

/** The nearest other character to `characterId` (horizontal distance between roots), or null. */
function nearestOther(d: SceneDoc, characterId: Id | null): Id | null {
  const from = characterId ? worldPosition(characterId) : null;
  let best: Id | null = null;
  let bestD = Infinity;
  for (const id of d.order) {
    if (id === characterId || d.entities[id]?.kind !== 'character') continue;
    const p = worldPosition(id);
    if (!p) continue;
    const dist = from ? Math.hypot(p[0] - from[0], p[2] - from[2]) : 0;
    if (dist < bestD) {
      bestD = dist;
      best = id;
    }
  }
  return best;
}

/** The leash prop `id` (or null). */
export function leashOf(id: Id, d: SceneDoc = doc()): PropEntity | null {
  const e = d.entities[id];
  return e?.kind === 'prop' && e.prank?.kind === 'leash' && e.prank.leash ? e : null;
}

/** Every leash in the scene (menus). */
export function leashes(d: SceneDoc = doc()): PropEntity[] {
  return d.order.map((id) => leashOf(id, d)).filter((e): e is PropEntity => e !== null);
}

/**
 * Adds a leash (one step): the cuffs on the selected character's wrists, the handle in the nearest other character's
 * right hand; without a wearer the handle lies free (its lead on the floor).
 */
export function addLeash(asset: AssetEntry | undefined): Id {
  const d = doc();
  const id = createId();
  const def = prankDef('leash');
  const wearer = editor.get().selection.find((s) => d.entities[s]?.kind === 'character') ?? null;
  const spot = freeSpot(Object.values(d.entities).filter((e) => e.kind !== 'light').map((e) => e.transform.position));
  const base = wearer ? worldPosition(wearer) : null;
  const holder = nearestOther(d, wearer);
  const prop = createProp(id, asset?.id ?? def.assetId, asset?.name ?? def.label, base ? [base[0] + 0.4, 0.02, base[2] + 0.4] : spot);
  prop.prank = { ...defaultPrank('leash', randomSeed()), leash: defaultLeash(holder && wearer ? [{ t: 0, target: handTarget(holder) }] : []) };
  if (wearer) {
    prop.prank.holder = { characterId: wearer, socket: 'wrists' };
    prop.parentId = wearer;
  }
  docs.dispatch(addEntities, { entities: [prop], label: 'Add leash' });
  editor.select([id]);
  return id;
}

export function editLeash(id: Id, patch: LeashPatch, label: string, coalesce?: string): void {
  docs.dispatch(setLeash, { id, patch, label, ...(coalesce ? { coalesce: `${coalesce}:${id}` } : {}) });
}

/** Puts the cuffs on `characterId`'s wrists (one step). */
export function putLeashOn(id: Id, characterId: Id): void {
  docs.dispatch(holdPrank, { id, holder: { characterId, socket: 'wrists' } });
}

/**
 * The handle goes to `target` from `t` on (default: the playhead): a step key (it moves there smoothly). A free target
 * keeps the handle where it is now.
 */
export function holdHandleAt(id: Id, target: HoseTarget, t = playback.get().time, label = 'Move leash handle'): void {
  const leash = leashOf(id)?.prank?.leash;
  if (!leash) return;
  const keys = withHandleKey(leash.keys, t, target);
  const p = target.type === 'free' ? worldPosition(id) : null;
  docs.dispatch(setLeashKeys, { id, keys, label, ...(p ? { transform: { position: p } } : {}) });
}

/** Removes the handle key at `t` (the first key can only change its target). */
export function deleteLeashKey(id: Id, t: number): void {
  const leash = leashOf(id)?.prank?.leash;
  if (!leash) return;
  const keys = leash.keys.filter((k, i) => i === 0 || Math.abs(k.t - t) > 1e-6);
  docs.dispatch(setLeashKeys, { id, keys, label: 'Delete leash handle key' });
}

const frame = createFrame();

/**
 * After a gizmo drop of the handle (inside its transaction): near someone's hand it goes into that hand at the playhead,
 * else it becomes free where it was dropped (when it was not free at the playhead).
 */
export function dropLeashHandle(id: Id): void {
  const d = doc();
  const leash = leashOf(id, d);
  if (!leash?.prank?.leash) return;
  const t = playback.get().time;
  const p = leash.transform.position;
  const wearer = leash.prank.holder?.characterId ?? null;
  let snap: HoseTarget | null = null;
  let best = HAND_SNAP;
  for (const cid of d.order) {
    if (d.entities[cid]?.kind !== 'character' || cid === wearer) continue;
    for (const b of LEASH_BONES) {
      if (!boneFrame(cid, b.bone, [0, 0, 0], frame)) continue;
      const dist = Math.hypot(frame.position[0] - p[0], frame.position[1] - p[1], frame.position[2] - p[2]);
      if (dist < best) {
        best = dist;
        snap = handTarget(cid, b.bone === 'hand_l' ? 'hand_l' : 'hand_r');
      }
    }
  }
  const current = sampleHandle(leash.prank.leash.keys, t).target;
  const target: HoseTarget = snap ?? { type: 'free' };
  if (target.type === 'free' && current.type === 'free') return;
  docs.dispatch(setLeashKeys, { id, keys: withHandleKey(leash.prank.leash.keys, t, target), label: snap ? 'Hold leash handle' : 'Free leash handle' });
}

/** Right-click entries: "Hold leash" and "Put leash on" on a character, "Tie leash here" on a prop (the clicked point). */
export function leashMenuItems(ctx: ContextMenuContext): ContextMenuItem[] {
  const d = doc();
  const all = leashes(d);
  const id = ctx.targetId;
  if (!all.length || !id) return [];
  const target = d.entities[id];
  const name = (leash: PropEntity, text: string): string => (all.length > 1 ? `${text} (${leash.name})` : text);
  if (target?.kind === 'character') {
    return all.flatMap((leash) => [
      {
        id: `leash-hold-${leash.id}`, section: 'attach', label: name(leash, 'Hold leash'),
        children: LEASH_BONES.map((b) => ({
          id: `leash-hold-${leash.id}-${b.bone}`, section: 'leash', label: `${b.label} of ${target.name}`,
          run: () => holdHandleAt(leash.id, handTarget(id, b.bone === 'hand_l' ? 'hand_l' : 'hand_r'), undefined, 'Hold leash'),
        })),
      },
      {
        id: `leash-wear-${leash.id}`, section: 'attach', label: name(leash, `Put leash on ${target.name}'s wrists`),
        disabled: leash.prank?.holder?.characterId === id, run: () => putLeashOn(leash.id, id),
      },
    ]);
  }
  if (target?.kind === 'prop' && !target.prank) {
    const root = rootOf(id);
    let offset: Vec3 = [0, 0, 0];
    if (root && ctx.point) {
      root.updateWorldMatrix(true, false);
      const local = root.worldToLocal(new Vector3(...ctx.point));
      offset = [local.x, local.y, local.z];
    }
    return all.map((leash) => ({
      id: `leash-tie-${leash.id}`, section: 'attach', label: name(leash, 'Tie leash here'),
      run: () => holdHandleAt(leash.id, { type: 'object', id, offset }, undefined, 'Tie leash'),
    }));
  }
  return [];
}
