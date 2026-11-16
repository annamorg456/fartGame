// What hits a body (ANQ3, SPEC §44.6): the physical impulses of one character derived from the document, a pure
// function (the live driver adds the fart blasts in the face, which need the posed heads):
//   - landing: its own stack join lands (hop end); it sits down on furniture or on someone (the clip's `seated`
//     marker, attachment step keys);
//   - satOn: someone lands directly on it (a stack join, an attachment step key onto it);
//   - hopOn: someone lands higher up on its stack (weaker with every level between);
//   - jolt: a whoopee cushion fires under it (derived cushion events); someone leaves from on top of it; its own fart;
//   - push: its own leave hop pushes off; the base of a collapsing stack is shoved along the fall (world direction,
//     turned into the character's frame by the driver).
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { attachIntervals, type ClipLookup, type DerivedEvent, firstSeated } from '../../interaction/pranks/derivedEvents.ts';
import { clampHop } from '../../stacking/events.ts';
import { characterBelow, stackMembers } from '../../stacking/solver.ts';
import { stackDistances } from '../../stacking/events.ts';
import type { ImpulseKind, PhysicalImpulse } from './responses.ts';

/** A document impulse (directions in world: the layer turns them into the body's frame). */
export type DocImpulse = PhysicalImpulse;

const DEG = Math.PI / 180;
/** Seconds after an attachment step key that a sit-on-someone lands when the clip has no `seated` marker. */
const SIT_LAND = 0.35;

const push = (out: DocImpulse[], t: number, kind: ImpulseKind, strength: number, key: string, world?: readonly [number, number, number]): void => {
  if (!Number.isFinite(t) || t < 0 || !(strength > 0)) return;
  out.push(world ? { t, kind, strength, key, world } : { t, kind, strength, key });
};

/** The impulses of character `id` (sorted by time). `derived` = the document's derived cushion events. */
export function documentImpulses(doc: SceneDoc, id: Id, derived: readonly DerivedEvent[], clips: ClipLookup): DocImpulse[] {
  const me = doc.entities[id];
  if (me?.kind !== 'character') return [];
  const out: DocImpulse[] = [];
  const tracks = doc.timeline.tracks;

  // Its own stack events.
  for (const e of tracks[id]?.stackEvents ?? []) {
    if (e.kind === 'join') push(out, e.t + clampHop(e.duration), 'landing', 0.6 + 0.6 * Math.min(1, Math.max(0, e.height)), `join:${e.id}`);
    else if (e.kind === 'leave') push(out, e.t, 'push', 0.5, `leave:${e.id}`, yawDir(e.spot.rotationDeg[1]));
  }

  // Others landing on it or higher up on its stack, and leaving from on top of it.
  const distances = stackDistances(doc, id);
  for (const other of Object.keys(tracks)) {
    if (other === id || doc.entities[other]?.kind !== 'character') continue;
    const direct = characterBelow(doc, other) === id;
    const d = distances.get(other);
    const above = d !== undefined && isAbove(doc, other, id);
    for (const e of tracks[other]?.stackEvents ?? []) {
      if (e.kind === 'join') {
        const t = e.t + clampHop(e.duration);
        if (direct) push(out, t, 'satOn', 1, `on:${e.id}`);
        else if (above && d !== undefined) push(out, t, 'hopOn', 0.8 / Math.max(1, d - 1), `up:${e.id}`);
      } else if (direct) {
        push(out, e.t, 'jolt', 0.35, `off:${e.id}`);
      }
    }
    // Attachment step keys onto it.
    for (const key of tracks[other]?.attachKeys ?? []) {
      const target = key.value.attachment?.target;
      if (key.t > 0 && target?.type === 'character' && target.id === id) push(out, key.t + SIT_LAND, 'satOn', 0.9, `key:${other}:${key.t}`);
    }
  }

  // Sitting down (on furniture: the clip's seated marker; on someone: a fixed delay).
  for (const interval of attachIntervals(doc, me as CharacterEntity)) {
    if (interval.from <= 0) continue;
    if (interval.targetId) {
      const seated = firstSeated(me as CharacterEntity, doc, clips, interval);
      if (seated !== null && seated > 0) push(out, seated, 'landing', 0.6, `sit:${interval.from}`);
    }
  }
  for (const key of tracks[id]?.attachKeys ?? []) {
    if (key.t > 0 && key.value.attachment?.target.type === 'character') push(out, key.t + SIT_LAND, 'landing', 0.7, `siton:${key.t}`);
  }

  // Whoopee cushions under it and its own farts.
  for (const d of derived) if (d.characterId === id) push(out, d.t, 'jolt', 1.1, `cushion:${d.id}`);
  for (const e of tracks[id]?.events ?? []) {
    if (e.kind === 'fart') push(out, e.t, 'jolt', Math.min(0.4, 0.2 * Math.max(0.25, e.sizeScale)), `fart:${e.id}`);
  }

  // The base of a collapsing stack is shoved along the fall.
  const collapses = new Set<string>();
  for (const member of stackMembers(doc, id).map((m) => m.id)) {
    if (member === id || characterBelow(doc, member) !== id) continue;
    for (const e of tracks[member]?.stackEvents ?? []) {
      const c = e.collapse;
      if (e.kind !== 'fall' || !c || collapses.has(c.id)) continue;
      if ((tracks[id]?.stackEvents ?? []).some((own) => own.collapse?.id === c.id)) continue;
      collapses.add(c.id);
      push(out, c.t, 'push', c.mode === 'tip' ? 0.9 : 0.5, `collapse:${c.id}`, yawDir(c.direction));
    }
  }
  return out.sort((a, b) => a.t - b.t || a.key.localeCompare(b.key));
}

/** Unit horizontal world direction of a yaw (degrees about +Y). */
function yawDir(deg: number): [number, number, number] {
  return [Math.sin(deg * DEG), 0, Math.cos(deg * DEG)];
}

/** True when `other` rests (through any number of levels) on `id`. */
function isAbove(doc: SceneDoc, other: Id, id: Id): boolean {
  let below = characterBelow(doc, other);
  for (let i = 0; i < 16 && below; i++) {
    if (below === id) return true;
    below = characterBelow(doc, below);
  }
  return false;
}
