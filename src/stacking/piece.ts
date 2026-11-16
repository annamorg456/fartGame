// Follow-up #46: the piece a stack of characters rests on (a man lying on a bed or a couch with a woman seated on him),
// for the rider's leg fit: walk down the character attachments to the lowest body and return its attachment when it
// rests on an object. Pure; no React.
import type { SceneDoc } from '../document/types.ts';
import type { Attachment } from '../interaction/attachment/model.ts';

/** The lowest character's attachment under `attachment` when it rests on a piece, else null (the floor, or a loop). */
export function stackPiece(scene: SceneDoc, attachment: Attachment): Attachment | null {
  let current: Attachment | null | undefined = attachment;
  const seen = new Set<string>();
  while (current?.target.type === 'character') {
    if (seen.has(current.target.id)) return null;
    seen.add(current.target.id);
    const below: SceneDoc['entities'][string] | undefined = scene.entities[current.target.id];
    current = below?.kind === 'character' ? below.attachment : null;
  }
  return current?.target.type === 'object' ? current : null;
}
