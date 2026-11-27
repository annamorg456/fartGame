// The game's writes to the live scene document: Immer edits without undo history (docs.amend), so every view sees a
// normal document change (structural sharing: only what changed re-renders). The game never dispatches undoable
// commands, so amend always writes directly.
import type { Draft } from 'immer';
import { docs, type Command } from '../../document/store.ts';
import type { CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';

type Edit = (draft: Draft<SceneDoc>) => void;

const GAME_EDIT: Command<Edit> = { type: 'game', label: () => 'Game', apply: (draft, run) => run(draft) };

export function editDoc(run: Edit): void {
  docs.amend(GAME_EDIT, run);
}

export function currentDoc(): SceneDoc {
  return docs.store.getState().doc;
}

/** A character in the current document (null when it is not there). */
export function characterIn(doc: SceneDoc, id: string): CharacterEntity | null {
  const e = doc.entities[id];
  return e?.kind === 'character' ? e : null;
}

const r4 = (v: number): number => Math.round(v * 10000) / 10000;

/**
 * A character's default clip (and speed) with its current floor spot and facing, in one edit: the view re-applies the
 * document transform whenever the entity changes, so the spot the game moved it to goes in with the clip.
 */
export function setPose(id: string, clipId: string, at: Vec3, yawDeg: number, o: { speed?: number; handProp?: CharacterEntity['pose']['handProp'] } = {}): void {
  editDoc((d) => {
    const c = d.entities[id];
    if (c?.kind !== 'character') return;
    c.transform.position = [r4(at[0]), 0, r4(at[2])];
    c.transform.rotationDeg = [0, r4(yawDeg), 0];
    if (c.pose.clipId !== clipId) c.pose.clipId = clipId;
    const speed = o.speed ?? 1;
    if (c.pose.speed !== speed) c.pose.speed = speed;
    if (o.handProp && c.pose.handProp !== o.handProp) c.pose.handProp = o.handProp;
  });
}
